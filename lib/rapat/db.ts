/*
 * Tujuan: Menulis rapat (owner Q764-Q773): jadwal beserta ruangannya, notulen, penerbitan oleh ketua, dan keputusan yang menjadi tugas sampai hasilnya diperiksa.
 *   Sesudah terbit isinya tidak berubah lagi; yang keliru ditambah ralat di umum_jejak.
 * Caller: app/api/rapat. Uji: ./rapat-pg.test.ts. Dependensi: ./aturan, lib/umum/{dasar,tempat}, lib/persetujuan/db (AKTIF). Main Functions: simpanRapat, simpanNotulen, terbitkan, batalkan, ralat, langkahKeputusan. Side Effects: tulis rapat, rapat_keputusan, umum_pesan, umum_jejak.
 */
import { eq, sql } from "drizzle-orm";
import { principal as tabelPrincipal, rapat, rapatKeputusan, umumJejak, umumPesan } from "@/db/schema";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { ASING, BERUBAH, SUDAH_ADA, TIADA, baris, isiSama, jalankan, tolak, type Isian, type Tolak } from "@/lib/hr/dasar";
import { AKTIF } from "@/lib/persetujuan/db";
import { catat, type AktorUmum } from "@/lib/umum/dasar";
import { lepasPesan, pesanTx } from "@/lib/umum/tempat";
import { BATAS_RAPAT, IZIN_RAPAT, JENIS_RAPAT, NOTULEN_KOSONG, jenisRapat, kurangTerbit, peranRapat, uraiAgenda, uraiNotulen, type Notulen } from "./aturan";

/** `umum` dipakai untuk memesan ruangan atas nama karyawannya. */
export type AktorRapat = { id: string; nama: string; izin: ReadonlySet<string>; umum: AktorUmum };
const R = rapat, K = rapatKeputusan, HARI = 86_400_000;
const kunci = (tx: Tx) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('rapat'))`);
const larik = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "" && x.length <= 100) : []);
/** Nama dari akunnya. Yang sudah dinonaktifkan tidak bisa ditunjuk. */
const namaAkun = async (tx: Tx, id: readonly string[]) => new Map((id.length ? await baris<{ id: string; nama: string }>(sql`SELECT u.id, coalesce(u.name, u.id) AS nama FROM "user" u WHERE u.id IN (${sql.join(id.map((x) => sql`${x}`), sql`, `)}) AND ${AKTIF}`, tx) : []).map((x) => [x.id, x.nama]));
const TUTUP = tolak(403, "Hanya ketua dan notulis rapat ini yang bisa mengubahnya."), KETUA = tolak(403, "Hanya ketua rapat ini yang bisa melakukannya.");
type Rapat = typeof rapat.$inferSelect;
async function ambil(tx: Tx, v: Isian, a: AktorRapat): Promise<{ r: Rapat; p: ReturnType<typeof peranRapat> } | Tolak> {
    const id = idSah(v.id);
    if (!id) return ASING;
    await kunci(tx);
    const [r] = await tx.select().from(R).where(eq(R.id, id)), p = r && peranRapat(r, a.id, a.izin);
    return p?.lihat ? { r, p } : TIADA;
}
const basi = (r: Rapat, v: Isian) => r.status !== "jadwal" || v.versi !== r.diubahPada.toISOString();
/** Versi selalu maju, juga bila dua simpanan jatuh pada milidetik yang sama. */
const versiBaru = (r?: Rapat) => new Date(Math.max(Date.now(), (r?.diubahPada.getTime() ?? 0) + 1));

export async function simpanRapat(v: Isian, a: AktorRapat, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), jenis = v.jenis, judul = teks(v.judul, BATAS_RAPAT.judul), mulai = typeof v.mulai === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v.mulai) ? new Date(v.mulai) : null, menit = Number(v.menit), ruangId = idSah(v.ruangId) || null, agenda = uraiAgenda(v.agenda), baru = !v.versi;
    const ketuaId = teks(v.ketuaId, 100), notulisId = teks(v.notulisId, 100), orang = [...new Set([ketuaId, notulisId, ...larik(v.peserta)])], kode = jenis === "principal" ? teks(v.principal, 20).toUpperCase() : "";
    if (!id) return ASING;
    if (!jenisRapat(jenis)) return tolak(400, "Pilih jenis rapatnya.");
    if (jenis === "principal" && !kode) return tolak(400, "Pilih principal yang dievaluasi.");
    if (!judul) return tolak(400, "Isi judul rapatnya.");
    if (!mulai || Number.isNaN(mulai.getTime()) || Math.abs(mulai.getTime() - Date.now()) > 366 * HARI) return tolak(400, "Tanggal dan jamnya belum benar.");
    if (!Number.isInteger(menit) || menit < 5 || menit > BATAS_RAPAT.menit) return tolak(400, "Lamanya 5 menit sampai 12 jam.");
    if (!ketuaId || !notulisId) return tolak(400, "Pilih ketua dan notulisnya.");
    if (orang.length > BATAS_RAPAT.peserta) return tolak(400, `Pesertanya paling banyak ${BATAS_RAPAT.peserta} orang.`);
    if (typeof agenda === "string") return tolak(400, agenda);
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(R).where(eq(R.id, id)), nama = await namaAkun(tx, orang), hilang = orang.filter((x) => !nama.has(x));
        const isi = { jenis, judul, principal: kode, mulai, menit, tempat: ruangId ? "" : teks(v.tempat, BATAS_RAPAT.tempat), ketuaId, notulisId, tamu: teks(v.tamu, BATAS_RAPAT.tamu), agenda };
        if (baru) {
            if (!a.izin.has(IZIN_RAPAT.buat)) return tolak(403, "Akun Anda belum diberi izin membuat jadwal rapat.");
            if (ada) return ada.olehId === a.id && ada.status === "jadwal" && isiSama(ada, isi) ? { id, nomor: ada.nomor } : SUDAH_ADA;
            // Yang membuat harus ikut; kalau tidak, ia tidak bisa membuka rapat yang dibuatnya sendiri.
            if (!orang.includes(a.id)) return tolak(400, "Anda sendiri belum ada di daftar. Masukkan sebagai ketua, notulis, atau peserta.");
        } else {
            const p = ada && peranRapat(ada, a.id, a.izin);
            if (!p?.lihat) return TIADA;
            if (!p.tulis) return TUTUP;
            if (basi(ada, v)) return BERUBAH;
            // Ketua yang menerbitkan notulen dan memeriksa keputusannya, jadi notulis tidak bisa menggantinya selama akun ketuanya masih aktif.
            if (ketuaId !== ada.ketuaId && !p.ketua && (await namaAkun(tx, [ada.ketuaId])).size) return tolak(403, "Hanya ketua rapat ini yang bisa menunjuk ketua lain.");
        }
        // Peserta lama yang akunnya sudah dinonaktifkan tetap tercatat; orang baru harus aktif.
        const lama = new Map(ada?.peserta.map((p) => [p.id, p.nama])), asing = hilang.filter((x) => !lama.has(x) || x === ketuaId || x === notulisId);
        if (asing.length) return tolak(409, "Salah satu akun yang dipilih tidak ditemukan atau sudah dinonaktifkan. Pilih ulang ketua, notulis, dan pesertanya.");
        if (kode && !(await tx.select({ code: tabelPrincipal.code }).from(tabelPrincipal).where(eq(tabelPrincipal.code, kode))).length) return tolak(409, "Principal itu tidak ditemukan.");
        const [pesanLama] = ada?.pesanId ? await tx.select().from(umumPesan).where(eq(umumPesan.id, ada.pesanId)) : [], pakai = pesanLama?.status === "dipesan" ? pesanLama : null, selesai = new Date(mulai.getTime() + menit * 60_000);
        let pesanId = ruangId && pakai?.ruangId === ruangId && pakai.mulai.getTime() === mulai.getTime() && pakai.selesai.getTime() === selesai.getTime() ? pakai.id : null;
        if (ruangId && !pesanId) {
            // Judul rapat hanya untuk yang diundang; petugas ruangan cukup tahu jenisnya.
            const h = await pesanTx(tx, { id: crypto.randomUUID(), ruangId, mulai: mulai.toISOString(), selesai: selesai.toISOString(), keperluan: jenis === "sales" ? JENIS_RAPAT.sales : `Rapat: ${JENIS_RAPAT[jenis]}` }, a.umum, hariIni, pakai?.id ?? null);
            if ("galat" in h) return h;
            pesanId = h.id;
        } else if (pakai && !ruangId) await lepasPesan(tx, pakai.id, "Rapatnya pindah tempat", a);
        const pada = versiBaru(ada), peserta = orang.map((x) => ({ id: x, nama: nama.get(x) ?? lama.get(x)! })), kolom = { ...isi, pesanId, ketuaNama: nama.get(ketuaId)!, notulisNama: nama.get(notulisId)!, peserta, diubahNama: a.nama, diubahPada: pada };
        if (!ada) {
            const awal = `RP-${hariIni.slice(0, 4)}-`, [{ n }] = await baris<{ n: number }>(sql`SELECT coalesce(max(substr(nomor, 9)::int), 0) + 1 AS n FROM rapat WHERE nomor LIKE ${`${awal}%`}`, tx), nomor = awal + String(n).padStart(3, "0");
            await tx.insert(R).values({ id, nomor, ...kolom, notulen: NOTULEN_KOSONG, olehId: a.id, olehNama: a.nama, pada });
            await catat(tx, id, "Dijadwalkan", a);
            return { id, nomor };
        }
        const kenal = new Set(orang), notulen: Notulen = { ...NOTULEN_KOSONG, ...ada.notulen, hadir: (ada.notulen.hadir ?? []).filter((x) => kenal.has(x)) };
        await tx.update(R).set({ ...kolom, notulen }).where(eq(R.id, id));
        await catat(tx, id, "Jadwal diubah", a, { mulai: ada.mulai, menit: ada.menit, tempat: ada.tempat, ketua: ada.ketuaNama, notulis: ada.notulisNama });
        return { id, nomor: ada.nomor };
    });
}

export async function simpanNotulen(v: Isian, a: AktorRapat): Promise<object | Tolak> {
    return jalankan(async (tx) => {
        const h = await ambil(tx, v, a);
        if ("galat" in h) return h;
        if (!h.p.tulis) return TUTUP;
        if (basi(h.r, v)) return BERUBAH;
        const n = uraiNotulen(v.notulen, h.r.peserta);
        if (typeof n === "string") return tolak(400, n);
        const nama = await namaAkun(tx, [...new Set(n.keputusan.map((k) => k.picId).filter(Boolean))]), salah = n.keputusan.findIndex((k) => k.picId && !nama.has(k.picId));
        if (salah >= 0) return tolak(409, `Penanggung jawab keputusan ${salah + 1} tidak ditemukan atau akunnya sudah dinonaktifkan.`);
        const pada = versiBaru(h.r);
        await tx.update(R).set({ notulen: { ...n, keputusan: n.keputusan.map((k) => ({ ...k, picNama: nama.get(k.picId) ?? "" })) }, diubahNama: a.nama, diubahPada: pada }).where(eq(R.id, h.r.id));
        return { versi: pada.toISOString() };
    });
}

/** Keputusan baru menjadi tugas sesudah ketuanya menerbitkan (Q769, Q770). */
export async function terbitkan(v: Isian, a: AktorRapat, hariIni: string): Promise<object | Tolak> {
    return jalankan(async (tx) => {
        const h = await ambil(tx, v, a);
        if ("galat" in h) return h;
        const { r, p } = h, n = { ...NOTULEN_KOSONG, ...r.notulen };
        if (!p.ketua) return KETUA;
        if (basi(r, v)) return BERUBAH;
        if (r.mulai > new Date()) return tolak(409, "Rapatnya belum mulai.");
        const kurang = kurangTerbit(n, r.agenda, hariIni), aktif = await namaAkun(tx, [...new Set(n.keputusan.map((k) => k.picId).filter(Boolean))]), hilang = n.keputusan.find((k) => k.picId && !aktif.has(k.picId));
        if (kurang.length) return tolak(409, `Belum bisa diterbitkan. ${kurang.join(". ")}.`);
        if (hilang) return tolak(409, `Akun ${hilang.picNama} sudah dinonaktifkan. Pilih penanggung jawab lain.`);
        const pada = versiBaru(r);
        if (n.keputusan.length) await tx.insert(K).values(n.keputusan.map((k, i) => ({ id: crypto.randomUUID(), rapatId: r.id, urut: i + 1, isi: k.isi, picId: k.picId, picNama: k.picNama, batas: k.batas, ukuran: k.ukuran, dukungan: k.dukungan, evaluasi: k.evaluasi || null })));
        await tx.update(R).set({ status: "terbit", terbitNama: a.nama, terbitPada: pada, diubahNama: a.nama, diubahPada: pada }).where(eq(R.id, r.id));
        await catat(tx, r.id, "Notulen diterbitkan", a);
        return { id: r.id, keputusan: n.keputusan.length };
    });
}

export async function batalkan(v: Isian, a: AktorRapat): Promise<object | Tolak> {
    const ket = teks(v.ket, 300);
    return jalankan(async (tx) => {
        const h = await ambil(tx, v, a);
        if ("galat" in h) return h;
        if (!h.p.tulis && h.r.olehId !== a.id) return TUTUP;
        if (h.r.status !== "jadwal") return h.r.status === "batal" ? { id: h.r.id } : tolak(409, "Notulennya sudah terbit, jadi rapatnya tidak bisa dibatalkan.");
        if (ket.length < 5) return tolak(400, "Tulis alasannya, supaya pesertanya tahu.");
        if (h.r.pesanId) await lepasPesan(tx, h.r.pesanId, "Rapatnya dibatalkan", a);
        await tx.update(R).set({ status: "batal", statusKet: ket, diubahNama: a.nama, diubahPada: versiBaru(h.r) }).where(eq(R.id, h.r.id));
        await catat(tx, h.r.id, `Dibatalkan: ${ket}`, a);
        return { id: h.r.id };
    });
}

export async function ralat(v: Isian, a: AktorRapat): Promise<object | Tolak> {
    const ralatId = idSah(v.ralatId), isi = teks(v.isi, 1000);
    if (!ralatId) return ASING;
    if (isi.length < 5) return tolak(400, "Tulis ralatnya.");
    return jalankan(async (tx) => {
        const h = await ambil(tx, v, a);
        if ("galat" in h) return h;
        if (!h.p.tulis) return TUTUP;
        if (h.r.status !== "terbit") return tolak(409, "Notulennya belum terbit. Ubah langsung isinya.");
        const [ada] = await tx.select().from(umumJejak).where(eq(umumJejak.id, ralatId));
        if (ada) return ada.refId === h.r.id && ada.olehId === a.id && (ada.isi as { ralat?: string } | null)?.ralat === isi ? { id: h.r.id } : SUDAH_ADA;
        await tx.insert(umumJejak).values({ id: ralatId, refId: h.r.id, ket: "Ralat", isi: { ralat: isi }, olehId: a.id, olehNama: a.nama, pada: new Date() });
        return { id: h.r.id };
    });
}

/** Penanggung jawab melaporkan hasilnya, ketua memeriksanya. Yang punya izin melihat semua rapat menggantikan ketua yang akunnya sudah tidak aktif. */
export async function langkahKeputusan(v: Isian, a: AktorRapat, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), langkah = v.langkah, ket = teks(v.ket, 1000), pada = new Date();
    if (!id) return ASING;
    return jalankan(async (tx) => {
        await kunci(tx);
        const [k] = await tx.select().from(K).where(eq(K.id, id)), [r] = k ? await tx.select().from(R).where(eq(R.id, k.rapatId)) : [];
        if (!k || !r) return TIADA;
        const pic = k.picId === a.id, periksa = r.ketuaId === a.id || (a.izin.has(IZIN_RAPAT.semua) && !(await namaAkun(tx, [r.ketuaId])).size), orang = { periksaId: a.id, periksaNama: a.nama, periksaPada: pada };
        if (!pic && !peranRapat(r, a.id, a.izin).lihat) return TIADA;
        const simpan = async (set: Partial<typeof rapatKeputusan.$inferInsert>, teksnya: string, isi: unknown = null) => { await tx.update(K).set(set).where(eq(K.id, id)); await catat(tx, r.id, `Keputusan ${k.urut} ${teksnya}`, a, isi); return { id }; };
        switch (langkah) {
            case "lapor":
                if (!pic) return tolak(403, "Hanya penanggung jawabnya yang bisa melaporkan hasilnya.");
                if (k.status !== "jalan") return k.status === "lapor" && k.hasil === ket ? { id } : BERUBAH;
                return ket.length < 5 ? tolak(400, "Tulis hasilnya.") : simpan({ status: "lapor", hasil: ket, laporPada: pada }, "dilaporkan selesai", { hasil: ket });
            case "selesai":
                if (!periksa) return KETUA;
                if (k.status !== "lapor") return k.status === "selesai" ? { id } : BERUBAH;
                if (pic && ket.length < 5) return tolak(400, "Anda sendiri yang mengerjakannya. Tulis buktinya.");
                return simpan({ status: "selesai", ...orang, periksaKet: ket }, "diperiksa dan selesai", ket && { ket });
            case "kembali":
                if (!periksa) return KETUA;
                if (k.status !== "lapor") return BERUBAH;
                return ket.length < 5 ? tolak(400, "Tulis yang masih kurang.") : simpan({ status: "jalan", ...orang, periksaKet: ket }, "dikembalikan ke penanggung jawab", { ket });
            case "batal":
                if (!periksa) return KETUA;
                if (k.status !== "jalan" && k.status !== "lapor") return k.status === "batal" ? { id } : BERUBAH;
                return ket.length < 5 ? tolak(400, "Tulis alasannya.") : simpan({ status: "batal", ...orang, periksaKet: ket }, "dibatalkan", { ket });
            case "ubah": {
                const picId = teks(v.picId, 100), batas = tanggal(v.batas), nama = (await namaAkun(tx, picId ? [picId] : [])).get(picId);
                if (!periksa) return KETUA;
                if (k.status !== "jalan") return BERUBAH;
                if (!nama) return tolak(409, "Penanggung jawabnya tidak ditemukan atau akunnya sudah dinonaktifkan.");
                if (!batas || batas < hariIni) return tolak(400, "Batas waktunya kosong atau sudah lewat.");
                if (k.evaluasi && k.evaluasi < batas) return tolak(400, "Batas waktunya melewati tanggal evaluasi dampaknya.");
                if (ket.length < 5) return tolak(400, "Tulis alasannya.");
                return simpan({ picId, picNama: nama, batas }, "dipindah atau dimundurkan", { pic: k.picNama, batas: k.batas, ket });
            }
            case "dampak":
                if (!periksa && !pic) return KETUA;
                if (k.status !== "selesai" || !k.evaluasi || k.dampak) return k.dampak && k.dampak === ket ? { id } : BERUBAH;
                if (k.evaluasi > hariIni) return tolak(409, "Tanggal evaluasinya belum tiba.");
                return ket.length < 5 ? tolak(400, "Tulis dampaknya.") : simpan({ dampak: ket, dampakNama: a.nama, dampakPada: pada }, "dievaluasi dampaknya", { dampak: ket });
        }
        return ASING;
    });
}
