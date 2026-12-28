/*
 * Tujuan: Ruangan (owner Q535, Q536), pemesanan ruangan, kendaraan, dan barang bersama (Q537), dan pemeriksaan berkala tempat kerja (Q543). Pesanan yang bertabrakan ditolak di bawah kunci tulis, jadi dua orang yang menekan bersamaan tidak sama-sama dapat.
 * Caller: app/api/{umum,saya}, lib/rapat/db. Uji: ../pemasok/pemasok-pg.test.ts. Dependensi: ./tempat-aturan, ./dasar, ./kesiapan, ./aset (rusakBaru). Main Functions: simpanRuang, bukaPesan, pesan, pesanTx, lepasPesan, tutupPesan, simpanCek, isiCek, isiTempat, tempatSaya, cekJatuh.
 * Side Effects: tulis umum_ruang, umum_pesan, umum_cek, umum_cek_isi, umum_aset (bisa_dipesan), umum_rusak, umum_jejak, umum_berkas.
 */
import { and, eq, sql, type SQL } from "drizzle-orm";
import { umumAset, umumCek, umumCekIsi, umumPesan, umumRuang } from "@/db/schema";
import { db } from "@/lib/db";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { ASING, BERUBAH, SUDAH_ADA, TIADA, baris, isiSama, jalankan, tolak, type Isian, type Tolak } from "@/lib/hr/dasar";
import type { BerkasMasuk } from "@/lib/hr/orang";
import { waktuWita } from "@/lib/tampil";
import { rusakBaru } from "./aset";
import { TERPAKAI, type Kondisi } from "./aturan";
import { catat, karyawanAktif, kunci, siapkanBerkas, simpanBerkas, type AktorUmum } from "./dasar";
import { kesiapanKendaraan } from "./kesiapan";
import { cekBerikut, periksaPesan, uraiButir, type ButirTempat, type HasilButir } from "./tempat-aturan";

const jam = (k: SQL) => sql`to_char(${k} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`, hariWita = (k: SQL) => sql`(${k} AT TIME ZONE 'Asia/Makassar')::date`;
const waktu = (v: unknown): Date | null => { const d = typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d : null; };
const PIC = tolak(409, "Penanggung jawabnya tidak ditemukan atau sudah tidak bekerja.");

// ---------------------------------------------------------------- ruangan
export async function simpanRuang(v: Isian, a: AktorUmum, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), isi = { nama: teks(v.nama, 60), kapasitas: typeof v.kapasitas === "number" ? v.kapasitas : null, picId: idSah(v.picId) || null, bisaDipesan: v.bisaDipesan === true, ket: teks(v.ket, 600), aktif: v.aktif !== false };
    if (!id) return ASING;
    if (!isi.nama) return tolak(400, "Isi nama ruangannya.");
    if (isi.kapasitas !== null && !(Number.isInteger(isi.kapasitas) && isi.kapasitas > 0 && isi.kapasitas <= 1000)) return tolak(400, "Isi kapasitasnya dengan jumlah orang, atau kosongkan.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(umumRuang).where(eq(umumRuang.id, id)), pada = { diubahNama: a.nama, diubahPada: new Date() };
        if (v.baru === true ? ada : !ada) return ada ? (isiSama(ada, isi) ? { id } : SUDAH_ADA) : TIADA;
        if (ada && ada.diubahPada.toISOString() !== v.versi) return BERUBAH;
        if (isi.picId && isi.picId !== ada?.picId && !(await karyawanAktif(tx, isi.picId, hariIni))) return PIC;
        if (isi.aktif && (await baris(sql`SELECT 1 FROM umum_ruang WHERE aktif AND id <> ${id}::uuid AND upper(nama) = upper(${isi.nama})`, tx)).length) return tolak(409, `Ruangan ${isi.nama} sudah ada.`);
        const [{ n }] = await baris<{ n: number }>(sql`SELECT count(*)::int AS n FROM umum_pesan WHERE ruang_id = ${id}::uuid AND status = 'dipesan' AND selesai > now()`, tx);
        if (n && (!isi.aktif || !isi.bisaDipesan)) return tolak(409, `Masih ada ${n} pesanan untuk ruangan ini. Batalkan dulu, supaya pemesannya tahu.`);
        if (ada) await tx.update(umumRuang).set({ ...isi, ...pada }).where(eq(umumRuang.id, id)); else await tx.insert(umumRuang).values({ id, ...isi, ...pada });
        await catat(tx, id, ada ? `Data ruangan diubah${isi.aktif ? "" : ", tidak dipakai lagi"}` : `Ruangan ${isi.nama} didaftarkan`, a, ada ? { lama: Object.fromEntries(Object.keys(isi).map((k) => [k, ada[k as keyof typeof isi]])) } : null);
        return { id };
    });
}
/** Aset yang boleh dipesan bersama: kendaraan kantor, proyektor, dan semacamnya. */
export async function bukaPesan(v: Isian, a: AktorUmum): Promise<object | Tolak> {
    const id = idSah(v.id), bisaDipesan = v.bisaDipesan === true;
    if (!id) return ASING;
    return jalankan(async (tx) => {
        await kunci(tx);
        const [x] = await tx.select().from(umumAset).where(eq(umumAset.id, id));
        if (!x) return TIADA;
        if (x.bisaDipesan === bisaDipesan) return { id };
        if (bisaDipesan && !TERPAKAI.includes(x.kondisi)) return tolak(409, `${x.kode} sedang tidak bisa dipakai.`);
        const [{ n }] = await baris<{ n: number }>(sql`SELECT count(*)::int AS n FROM umum_pesan WHERE aset_id = ${id}::uuid AND status = 'dipesan'`, tx);
        if (n && !bisaDipesan) return tolak(409, `Masih ada ${n} pesanan untuk ${x.kode}. Selesaikan atau batalkan dulu.`);
        await tx.update(umumAset).set({ bisaDipesan, diubahPada: new Date() }).where(eq(umumAset.id, id));
        await catat(tx, id, bisaDipesan ? "Bisa dipesan bersama" : "Tidak lagi bisa dipesan bersama", a);
        return { id };
    });
}

// ---------------------------------------------------------------- pemesanan
export const pesan = (v: Isian, a: AktorUmum, hariIni: string): Promise<object | Tolak> => jalankan((tx) => pesanTx(tx, v, a, hariIni));
/** Dipakai juga oleh jadwal rapat (lib/rapat/db). `ganti` = pesanan lama yang dilepas dulu di transaksi yang sama, jadi jadwal yang digeser tidak bertabrakan dengan dirinya sendiri. */
export async function pesanTx(tx: Tx, v: Isian, a: AktorUmum, hariIni: string, ganti: string | null = null): Promise<{ id: string } | Tolak> {
    const id = idSah(v.id), ruangId = idSah(v.ruangId) || null, asetId = idSah(v.asetId) || null, mulai = waktu(v.mulai), selesai = waktu(v.selesai), keperluan = teks(v.keperluan, 200), untuk = a.hak.kelola && v.karyawanId ? idSah(v.karyawanId) : a.karyawan?.id ?? "", kini = new Date();
    if (!id) return ASING;
    if (!ruangId === !asetId) return tolak(400, "Pilih ruangan atau barang yang dipesan.");
    if (!untuk) return tolak(409, a.hak.kelola ? "Pilih karyawan yang memakainya." : "Akun Anda belum dihubungkan ke data karyawan. Hubungi HRD.");
    if (!keperluan) return tolak(400, "Isi keperluannya.");
    const salah = periksaPesan(mulai, selesai, ruangId ? "ruang" : "aset", kini);
    await kunci(tx);
    const [ada] = await tx.select().from(umumPesan).where(eq(umumPesan.id, id)), isi = { ruangId, asetId, mulai: mulai!, selesai: selesai!, keperluan, karyawanId: untuk };
    if (ada) return ada.olehId === a.id && ada.status === "dipesan" && isiSama(ada, isi) ? { id } : SUDAH_ADA;
    if (salah) return tolak(400, salah);
    if (!(await karyawanAktif(tx, untuk, hariIni))) return tolak(409, "Karyawan itu tidak ditemukan atau sudah tidak bekerja.");
    const benda = await yangDipesan(tx, ruangId, asetId, isi.mulai, isi.selesai);
    if ("galat" in benda) return benda;
    if (ganti) await lepasPesan(tx, ganti, "Diganti dengan pesanan baru", a);
    const [bentrok] = await baris<{ nama: string; mulai: string; selesai: string }>(sql`SELECT k.nama, ${jam(sql`p.mulai`)} AS mulai, ${jam(sql`p.selesai`)} AS selesai FROM umum_pesan p LEFT JOIN hr.karyawan k ON k.id = p.karyawan_id
            WHERE p.status = 'dipesan' AND ${ruangId ? sql`p.ruang_id = ${ruangId}::uuid` : sql`p.aset_id = ${asetId}::uuid`} AND p.mulai < ${isi.selesai.toISOString()}::timestamptz AND p.selesai > ${isi.mulai.toISOString()}::timestamptz ORDER BY p.mulai LIMIT 1`, tx);
    if (bentrok) return tolak(409, `${benda.nama} sudah dipesan ${bentrok.nama ?? "orang lain"} dari ${waktuWita(bentrok.mulai)} sampai ${waktuWita(bentrok.selesai)} WITA. Pilih waktu lain.`);
    await tx.insert(umumPesan).values({ id, ...isi, olehId: a.id, olehNama: a.karyawan?.nama ?? a.nama, pada: kini });
    return { id };
}
export const lepasPesan = (tx: Tx, id: string, tutupKet: string, a: { nama: string }) => tx.update(umumPesan).set({ status: "batal", tutupKet, tutupNama: a.nama, tutupPada: new Date() }).where(and(eq(umumPesan.id, id), eq(umumPesan.status, "dipesan")));
async function yangDipesan(tx: Tx, ruangId: string | null, asetId: string | null, mulai: Date, selesai: Date): Promise<{ nama: string } | Tolak> {
    if (ruangId) { const [r] = await tx.select().from(umumRuang).where(eq(umumRuang.id, ruangId)); return r?.aktif && r.bisaDipesan ? r : tolak(409, "Ruangan itu tidak bisa dipesan."); }
    const [x] = await tx.select().from(umumAset).where(eq(umumAset.id, asetId!));
    if (!x?.bisaDipesan) return tolak(409, "Barang itu tidak bisa dipesan.");
    if (!TERPAKAI.includes(x.kondisi)) return tolak(409, `${x.kode} sedang tidak bisa dipakai.`);
    if (x.kendaraanId !== null) {
        const halangan = (await kesiapanKendaraan(tx, x.kendaraanId)).get(x.kendaraanId)?.halangan;
        if (halangan) return tolak(409, halangan);
        const [antar] = await baris<{ tanggal: string }>(sql`SELECT to_char(tanggal, 'DD/MM/YYYY') AS tanggal FROM kirim_perjalanan WHERE kendaraan_id = ${x.kendaraanId} AND status IN ('disusun', 'berangkat') AND tanggal BETWEEN ${hariWita(sql`${mulai.toISOString()}::timestamptz`)} AND ${hariWita(sql`${selesai.toISOString()}::timestamptz`)} ORDER BY kirim_perjalanan.tanggal LIMIT 1`, tx);
        if (antar) return tolak(409, `${x.nama} dijadwalkan mengantar barang ${antar.tanggal}. Pilih hari lain.`);
    }
    return { nama: `${x.kode} ${x.nama}` };
}
/** Dibatalkan, atau sudah selesai dan dikembalikan. Yang selesai lebih cepat langsung bisa dipesan orang lain. */
export async function tutupPesan(v: Isian, a: AktorUmum): Promise<object | Tolak> {
    const id = idSah(v.id), status = v.status === "batal" ? "batal" as const : "kembali" as const, tutupKet = teks(v.ket, 300), tutupPada = new Date();
    if (!id) return ASING;
    return jalankan(async (tx) => {
        await kunci(tx);
        const [p] = await tx.select().from(umumPesan).where(eq(umumPesan.id, id)), milik = Boolean(p && (p.olehId === a.id || p.karyawanId === a.karyawan?.id));
        if (!p || (!milik && !a.hak.kelola)) return TIADA;
        if (p.status !== "dipesan") return p.status === status ? { id } : BERUBAH;
        if (status === "kembali" && p.mulai > tutupPada) return tolak(409, "Pemakaiannya belum mulai. Kalau tidak jadi, batalkan.");
        if (status === "batal" && p.mulai <= tutupPada && p.asetId) return tolak(409, "Pemakaiannya sudah mulai. Tekan Sudah dikembalikan.");
        if (status === "batal" && !milik && !tutupKet) return tolak(400, "Tulis alasannya, supaya pemesannya tahu.");
        await tx.update(umumPesan).set({ status, tutupKet, tutupNama: a.karyawan?.nama ?? a.nama, tutupPada }).where(eq(umumPesan.id, id));
        return { id };
    });
}

// ---------------------------------------------------------------- pemeriksaan berkala
export async function simpanCek(v: Isian, a: AktorUmum, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), butir = (Array.isArray(v.butir) ? v.butir as Record<string, unknown>[] : []).map((b): ButirTempat => ({ nama: teks(b?.nama, 80), standar: teks(b?.standar, 200) })), mulai = tanggal(v.mulai), isi = { nama: teks(v.nama, 80), lokasi: teks(v.lokasi, 60), butir, tiap: typeof v.tiap === "number" ? v.tiap : 0, mulai, picId: idSah(v.picId) || null, aktif: v.aktif !== false };
    if (!id) return ASING;
    if (!isi.nama || !isi.lokasi) return tolak(400, isi.nama ? "Isi tempatnya." : "Isi nama pemeriksaannya.");
    if (!mulai) return tolak(400, "Isi tanggal pemeriksaan pertamanya.");
    if (!(Number.isInteger(isi.tiap) && isi.tiap >= 1 && isi.tiap <= 365)) return tolak(400, "Isi berapa hari sekali diperiksa, 1 sampai 365.");
    if (!butir.length || butir.length > 40 || butir.some((b) => !b.nama)) return tolak(400, "Isi yang diperiksa, 1 sampai 40 hal.");
    if (new Set(butir.map((b) => b.nama.toUpperCase())).size !== butir.length) return tolak(400, "Ada hal yang diperiksa ditulis dua kali.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(umumCek).where(eq(umumCek.id, id)), pada = { diubahNama: a.nama, diubahPada: new Date() };
        if (v.baru === true ? ada : !ada) return ada ? (isiSama(ada, isi) ? { id } : SUDAH_ADA) : TIADA;
        if (ada && ada.diubahPada.toISOString() !== v.versi) return BERUBAH;
        if (isi.picId && isi.picId !== ada?.picId && !(await karyawanAktif(tx, isi.picId, hariIni))) return PIC;
        if (ada) await tx.update(umumCek).set({ ...isi, ...pada }).where(eq(umumCek.id, id)); else await tx.insert(umumCek).values({ id, ...isi, ...pada });
        await catat(tx, id, ada ? `Pemeriksaan ${isi.nama} diubah${isi.aktif ? "" : ", tidak dipakai lagi"}` : `Pemeriksaan ${isi.nama} dibuat`, a, ada ? { lama: { nama: ada.nama, lokasi: ada.lokasi, butir: ada.butir, tiap: ada.tiap, mulai: ada.mulai, picId: ada.picId } } : null);
        return { id };
    });
}
/** Yang bermasalah menjadi satu laporan rusak. Bila laporan dari pemeriksaan sebelumnya masih terbuka, hasil baru dicatat di laporan itu, bukan laporan kedua. */
export async function isiCek(v: Isian, f: BerkasMasuk | null, a: AktorUmum, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), cekId = idSah(v.cekId), ket = teks(v.ket, 600), bahaya = v.bahaya === true;
    if (!id || !cekId) return ASING;
    const berkas = await siapkanBerkas(f);
    if (berkas && "galat" in berkas) return berkas;
    return jalankan(async (tx) => {
        await kunci(tx);
        const [c] = await tx.select().from(umumCek).where(eq(umumCek.id, cekId));
        if (!c?.aktif || (!a.hak.kelola && c.picId !== (a.karyawan?.id ?? ""))) return c && a.hak.kelola ? tolak(409, "Pemeriksaan ini sudah tidak dipakai.") : TIADA;
        const hasil = uraiButir(v.hasil, c.butir), [ada] = await tx.select().from(umumCekIsi).where(eq(umumCekIsi.id, id));
        if (typeof hasil === "string") return tolak(400, hasil);
        if (ada) return ada.olehId === a.id && isiSama(ada, { cekId, hasil, ket }) ? { id } : SUDAH_ADA;
        const buruk = hasil.filter((h) => !h.baik), gejala = `Pemeriksaan ${c.nama}: ${buruk.map((h) => `${h.nama} (${h.ket})`).join(", ")}`.slice(0, 1000), fotoId = await simpanBerkas(tx, berkas, a);
        let rusakId: string | null = null, nomor = "";
        if (buruk.length) {
            const [buka] = await baris<{ id: string; nomor: string }>(sql`SELECT r.id, r.nomor FROM umum_cek_isi i JOIN umum_rusak r ON r.id = i.rusak_id WHERE i.cek_id = ${cekId}::uuid AND r.status IN ('dilapor', 'ditangani') ORDER BY i.pada DESC LIMIT 1`, tx);
            if (buka) { rusakId = buka.id; nomor = buka.nomor; await catat(tx, buka.id, `Masih ditemukan. ${gejala}`, a); if (bahaya) await tx.execute(sql`UPDATE umum_rusak SET bahaya = true WHERE id = ${buka.id}::uuid AND NOT bahaya`); }
            else { rusakId = crypto.randomUUID(); nomor = (await rusakBaru(tx, rusakId, { asetId: null, lokasi: c.lokasi, gejala, bahaya, berhenti: false, cadangan: false }, fotoId, a, hariIni)).nomor; }
        }
        await tx.insert(umumCekIsi).values({ id, cekId, tanggal: hariIni, hasil, fotoId, rusakId, ket, olehId: a.id, olehNama: a.karyawan?.nama ?? a.nama, pada: new Date() });
        return { id, nomor };
    });
}

// ---------------------------------------------------------------- dibaca
export type BarisCek = { id: string; nama: string; lokasi: string; butir: ButirTempat[]; tiap: number; mulai: string; picId: string | null; pic: string | null; aktif: boolean; diubah: string; terakhir: { tanggal: string; oleh: string; hasil: HasilButir[]; ket: string; fotoId: string | null; rusak: string | null; statusRusak: string | null } | null };
const daftarCek = async (hanya: SQL, hariIni: string) => (await baris<BarisCek>(sql`SELECT c.id, c.nama, c.lokasi, c.butir, c.tiap, to_char(c.mulai, 'YYYY-MM-DD') AS mulai, c.pic_id AS "picId", k.nama AS pic, c.aktif, ${jam(sql`c.diubah_pada`)} AS diubah,
    (SELECT json_build_object('tanggal', to_char(i.tanggal, 'YYYY-MM-DD'), 'oleh', i.oleh_nama, 'hasil', i.hasil, 'ket', i.ket, 'fotoId', i.foto_id, 'rusak', r.nomor, 'statusRusak', r.status) FROM umum_cek_isi i LEFT JOIN umum_rusak r ON r.id = i.rusak_id WHERE i.cek_id = c.id ORDER BY i.pada DESC LIMIT 1) AS terakhir
    FROM umum_cek c LEFT JOIN hr.karyawan k ON k.id = c.pic_id WHERE ${hanya} ORDER BY c.nama`)).map((c) => ({ ...c, ...cekBerikut(c, c.terakhir?.tanggal ?? null, hariIni) })).sort((a, b) => Number(b.aktif) - Number(a.aktif) || a.tanggal.localeCompare(b.tanggal));
export type BarisPesan = { id: string; ruangId: string | null; asetId: string | null; apa: string; mulai: string; selesai: string; siapa: string; keperluan: string; milik: boolean; mulaiSudah: boolean; lewat: boolean; /** Kendaraannya juga dijadwalkan mengantar barang di hari itu. */ antar: boolean };
/** `keperluan` hanya untuk pemesannya dan petugas; orang lain cukup tahu waktunya terpakai dan oleh siapa. */
const daftarPesan = (a: AktorUmum, hanya: SQL = sql`true`) => baris<BarisPesan>(sql`SELECT p.id, p.ruang_id AS "ruangId", p.aset_id AS "asetId", coalesce(r.nama, s.kode || ' ' || s.nama) AS apa, ${jam(sql`p.mulai`)} AS mulai, ${jam(sql`p.selesai`)} AS selesai, coalesce(k.nama, p.oleh_nama) AS siapa, m.milik, CASE WHEN m.milik OR ${a.hak.kelola}::boolean THEN p.keperluan ELSE '' END AS keperluan, p.mulai <= now() AS "mulaiSudah", (p.aset_id IS NOT NULL AND p.selesai < now()) AS lewat,
    EXISTS (SELECT 1 FROM kirim_perjalanan j WHERE j.kendaraan_id = s.kendaraan_id AND j.status IN ('disusun', 'berangkat') AND j.tanggal BETWEEN ${hariWita(sql`p.mulai`)} AND ${hariWita(sql`p.selesai`)}) AS antar
    FROM umum_pesan p LEFT JOIN umum_ruang r ON r.id = p.ruang_id LEFT JOIN umum_aset s ON s.id = p.aset_id LEFT JOIN hr.karyawan k ON k.id = p.karyawan_id CROSS JOIN LATERAL (SELECT p.oleh_id = ${a.id} OR coalesce(p.karyawan_id = ${a.karyawan?.id ?? null}::uuid, false) AS milik) m
    WHERE p.status = 'dipesan' AND (p.selesai > now() OR p.aset_id IS NOT NULL) AND ${hanya} ORDER BY p.mulai LIMIT 500`);
/** Yang bisa dipesan sekarang; aset yang rusak atau ditahan tetap tampil dengan sebabnya. */
async function bisaDipesan() {
    const [ruang, aset, siap] = await Promise.all([baris<{ id: string; nama: string; kapasitas: number | null }>(sql`SELECT id, nama, kapasitas FROM umum_ruang WHERE aktif AND bisa_dipesan ORDER BY nama`), baris<{ id: string; nama: string; kondisi: Kondisi; kendaraanId: number | null }>(sql`SELECT id, kode || ' ' || nama AS nama, kondisi, kendaraan_id::float8 AS "kendaraanId" FROM umum_aset WHERE bisa_dipesan AND kondisi NOT IN ('hilang', 'dilepas') ORDER BY kode`), kesiapanKendaraan()]);
    return { ruang, aset: aset.map((x) => ({ id: x.id, nama: x.nama, halangan: TERPAKAI.includes(x.kondisi) ? x.kendaraanId === null ? null : siap.get(x.kendaraanId)?.halangan ?? null : "Sedang rusak" })) };
}
export async function isiTempat(a: AktorUmum, hariIni: string) {
    const [ruang, pesanan, cek, pilih] = await Promise.all([
        baris<{ id: string; nama: string; kapasitas: number | null; picId: string | null; pic: string | null; bisaDipesan: boolean; ket: string; aktif: boolean; diubah: string; aset: number; rusak: number }>(sql`SELECT r.id, r.nama, r.kapasitas, r.pic_id AS "picId", k.nama AS pic, r.bisa_dipesan AS "bisaDipesan", r.ket, r.aktif, ${jam(sql`r.diubah_pada`)} AS diubah,
            (SELECT count(*)::int FROM umum_aset s WHERE upper(s.lokasi) = upper(r.nama) AND s.kondisi NOT IN ('hilang', 'dilepas')) AS aset, (SELECT count(*)::int FROM umum_rusak x LEFT JOIN umum_aset s ON s.id = x.aset_id WHERE upper(coalesce(nullif(x.lokasi, ''), s.lokasi)) = upper(r.nama) AND x.status IN ('dilapor', 'ditangani')) AS rusak
            FROM umum_ruang r LEFT JOIN hr.karyawan k ON k.id = r.pic_id ORDER BY r.aktif DESC, r.nama`),
        daftarPesan(a), daftarCek(sql`true`, hariIni), bisaDipesan(),
    ]);
    return { ruang, pesanan, cek, pilih };
}
/** Halaman Saya: yang bisa dipesan beserta jadwalnya, pesanan sendiri, dan pemeriksaan yang ditugaskan kepadanya. */
export async function tempatSaya(a: AktorUmum, hariIni: string) {
    const [pesanan, cek, pilih] = await Promise.all([daftarPesan(a), daftarCek(sql`c.aktif AND c.pic_id = ${a.karyawan?.id ?? null}::uuid`, hariIni), bisaDipesan()]);
    return { terdaftar: a.karyawan !== null, pesanan, cek, pilih };
}
/** Pemeriksaan yang sudah jatuh waktunya; `pic` null = semuanya. */
export const cekJatuh = async (pic: string | null, hariIni: string): Promise<number> => (await baris<{ n: number }>(sql`SELECT count(*)::int AS n FROM umum_cek c WHERE c.aktif AND (${pic}::uuid IS NULL OR c.pic_id = ${pic}::uuid) AND coalesce((SELECT max(i.tanggal) FROM umum_cek_isi i WHERE i.cek_id = c.id) + c.tiap, c.mulai) <= ${hariIni}::date`, db))[0].n;
