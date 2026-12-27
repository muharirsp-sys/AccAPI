/*
 * Tujuan: Rekrutmen (owner Q406-Q414): uraian jabatan, permintaan karyawan, kandidat beserta hasil tiap tahap, dan penerimaan kandidat menjadi karyawan dalam satu transaksi.
 *   Data pelamar hanya untuk HRD, yang menyetujui, dan kepala bagian yang meminta. Tidak ada kandidat yang gugur otomatis, dan lamarannya tidak dikirim ke layanan mana pun (Q410).
 * Caller: app/api/rekrutmen. Uji: lib/hr/kinerja-pg.test.ts. Dependensi: ./aturan, lib/hr/{dasar,orang,rangkaian,usulan}, lib/pelatihan/db (wajibOrang). Main Functions: akunRekrut, isiUraian, simpanUraian, putusUraian, simpanButuh, langkahButuh, simpanKandidat, putusKandidat, terima, isiRekrutmen, rinciButuh, rinciKandidat, berkasKandidat, hasilAsal.
 * Side Effects: tulis hr.uraian_jabatan, butuh, kandidat(_tahap), berkas_isi, jejak; terima juga menulis hr.karyawan, masa_kerja, tugas, rangkaian. Tidak membuat akun aplikasi, tidak memberi izin, dan tidak menulis ke Accurate.
 */
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { hrBagian, hrButuh, hrJabatan, hrKandidat, hrKandidatTahap, hrKaryawan, hrUraianJabatan } from "@/db/schema";
import { db } from "@/lib/db";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { IZIN_HR } from "@/lib/hr/aturan";
import { ASING, BERUBAH, SUDAH_ADA, TIADA, baris, catat, isiSama, jalankan, kunci, muatKaryawan, tolak, type Isian, type Tolak } from "@/lib/hr/dasar";
import { HP, catatMasa, catatTugas, daftarkanSatu, simpanIsi, uraiMasa, uraiTugas, type BerkasMasuk } from "@/lib/hr/orang";
import { susunRangkaian } from "@/lib/hr/rangkaian";
import { paragraf } from "@/lib/hr/setelan";
import { bacaPutusan, isiPutusan, periksaPutusan, terakhirDitolak } from "@/lib/hr/usulan";
import { wajibOrang } from "@/lib/pelatihan/db";
import { tanggalWita } from "@/lib/tampil";
import { ASAL, IZIN_REKRUT, LANGKAH_BUTUH, TAHAP, alurButuh, alurKandidat, berikutnya, bolehTahap, hasilRekrutmen, nilaiKandidat, tahapKecil, uraiNilai, uraiUraian, type LangkahButuh, type NilaiUkuran, type PihakRekrut, type Putusan, type Tahap, type Uraian } from "./aturan";

/** `data` = boleh mendaftarkan karyawan; dibutuhkan untuk menerima kandidat. */
export type AktorRekrut = { id: string; nama: string; ajukan: boolean; kelola: boolean; sahkan: boolean; data: boolean };
export function akunRekrut(session: { user: { id: string; name?: string | null } }, izin: ReadonlySet<string>): AktorRekrut {
    return { id: session.user.id, nama: session.user.name ?? session.user.id, ajukan: izin.has(IZIN_REKRUT.ajukan), kelola: izin.has(IZIN_REKRUT.kelola), sahkan: izin.has(IZIN_REKRUT.sahkan), data: izin.has(IZIN_HR.kelola) };
}
const rupiah = (v: unknown) => (v === null || v === undefined || v === "" ? null : typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1e12 ? v : -1);
type Butuh = typeof hrButuh.$inferSelect;
type Kandidat = typeof hrKandidat.$inferSelect;
const pihak = (b: Pick<Butuh, "olehId">, a: AktorRekrut): PihakRekrut => ({ kelola: a.kelola, sahkan: a.sahkan, pemohon: b.olehId === a.id });
const bolehLihat = (b: Pick<Butuh, "olehId">, a: AktorRekrut) => a.kelola || a.sahkan || b.olehId === a.id;

// ---------------------------------------------------------------- uraian jabatan (Q408, Q411, Q412)
export async function isiUraian() {
    const [jabatan, rows] = await Promise.all([db.select({ id: hrJabatan.id, nama: hrJabatan.nama, bagian: hrBagian.nama }).from(hrJabatan).innerJoin(hrBagian, eq(hrBagian.id, hrJabatan.bagianId)).where(eq(hrJabatan.aktif, true)).orderBy(hrBagian.nama, hrJabatan.nama), db.select().from(hrUraianJabatan).where(inArray(hrUraianJabatan.status, ["sah", "usul", "tolak", "batal"])).orderBy(desc(hrUraianJabatan.putusPada), desc(hrUraianJabatan.urut))]);
    const isi = (u: typeof rows[number]) => ({ id: u.id, isi: u.isi, alasan: u.alasan, olehId: u.olehId, olehNama: u.olehNama, pada: u.pada.toISOString(), putusNama: u.putusNama, putusPada: u.putusPada?.toISOString() ?? null, putusAlasan: u.putusAlasan }), ringkas = (u: typeof rows[number] | undefined) => (u ? isi(u) : null);
    return { jabatan: jabatan.map((j) => ({ ...j, sah: ringkas(rows.find((u) => u.jabatanId === j.id && u.status === "sah")), usul: ringkas(rows.find((u) => u.jabatanId === j.id && u.status === "usul")), ditolak: terakhirDitolak(rows.filter((u) => u.jabatanId === j.id), isi) })) };
}
export async function simpanUraian(v: Isian, a: AktorRekrut): Promise<object | Tolak> {
    const id = idSah(v.id), jabatanId = idSah(v.jabatanId), isi = uraiUraian(v.isi), alasan = teks(v.alasan, 300);
    if (!id || !jabatanId) return ASING;
    if (typeof isi === "string") return tolak(400, isi);
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(hrUraianJabatan).where(eq(hrUraianJabatan.id, id)), [j] = await tx.select().from(hrJabatan).where(eq(hrJabatan.id, jabatanId)), lain = await tx.select({ status: hrUraianJabatan.status }).from(hrUraianJabatan).where(and(eq(hrUraianJabatan.jabatanId, jabatanId), inArray(hrUraianJabatan.status, ["usul", "sah"])));
        if (ada) return isiSama(ada, { jabatanId, isi, alasan }) ? { id } : SUDAH_ADA;
        if (!j?.aktif) return BERUBAH;
        if (lain.some((x) => x.status === "usul")) return tolak(409, `Masih ada usulan uraian ${j.nama} yang belum diputuskan. Tarik dulu usulan itu.`);
        if (lain.length && !alasan) return tolak(400, "Tulis alasan mengganti uraian yang sudah ada.");
        await tx.insert(hrUraianJabatan).values({ id, jabatanId, isi, alasan, olehId: a.id, olehNama: a.nama, pada: new Date() });
        return { id };
    });
}
export async function putusUraian(v: Isian, a: AktorRekrut): Promise<object | Tolak> {
    const id = idSah(v.id), p = bacaPutusan(v);
    if (!id || !p) return ASING;
    return jalankan(async (tx) => {
        await kunci(tx);
        const [u] = await tx.select({ u: hrUraianJabatan, jabatan: hrJabatan.nama }).from(hrUraianJabatan).innerJoin(hrJabatan, eq(hrJabatan.id, hrUraianJabatan.jabatanId)).where(eq(hrUraianJabatan.id, id)), salah = u ? periksaPutusan(u.u, p.putus, a, p.alasan) : TIADA;
        if (salah) return salah;
        await tx.update(hrUraianJabatan).set({ status: p.putus, ...isiPutusan(a, p.alasan) }).where(eq(hrUraianJabatan.id, id));
        await catat(tx, null, "uraian", `${{ sah: "Mengesahkan", tolak: "Menolak", batal: "Menarik" }[p.putus]} uraian jabatan ${u.jabatan}${p.alasan ? `. ${p.alasan}` : ""}`, a, { isi: { uraianId: id } });
        return { id };
    });
}

// ---------------------------------------------------------------- permintaan karyawan (Q407)
export async function simpanButuh(v: Isian, a: AktorRekrut, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), jabatanId = idSah(v.jabatanId), jumlah = typeof v.jumlah === "number" && Number.isInteger(v.jumlah) && v.jumlah >= 1 && v.jumlah <= 100 ? v.jumlah : 0, alasan = paragraf(v.alasan, 1000), kemampuan = paragraf(v.kemampuan, 1000), sebelum = tanggal(v.sebelum), mendesak = v.mendesak === true, anggaran = rupiah(v.anggaran);
    if (!id || !jabatanId) return tolak(400, id ? "Pilih jabatannya." : "Isian ini tidak dikenal. Muat ulang layar.");
    if (!jumlah || anggaran === -1) return tolak(400, jumlah ? "Anggarannya harus angka bulat." : "Isi jumlah orangnya, 1 sampai 100.");
    if (!alasan || !kemampuan) return tolak(400, alasan ? "Tulis kemampuan yang dibutuhkan." : "Tulis alasan membutuhkan karyawan baru.");
    if (!sebelum || sebelum < hariIni) return tolak(400, "Isi tanggal dibutuhkannya, paling cepat hari ini.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const isi = { jabatanId, jumlah, alasan, kemampuan, sebelum, mendesak, anggaran }, [ada] = await tx.select().from(hrButuh).where(eq(hrButuh.id, id)), [j] = await tx.select().from(hrJabatan).where(eq(hrJabatan.id, jabatanId));
        if (ada) return ada.olehId === a.id && isiSama(ada, isi) ? { id, nomor: ada.nomor } : SUDAH_ADA;
        if (!j?.aktif) return BERUBAH;
        const awal = `PK-${hariIni.slice(0, 4)}-`, [{ n }] = await baris<{ n: number }>(sql`SELECT coalesce(max(substr(nomor, 9)::int), 0) + 1 AS n FROM hr.butuh WHERE nomor LIKE ${`${awal}%`}`, tx), nomor = `${awal}${String(n).padStart(3, "0")}`;
        await tx.insert(hrButuh).values({ id, nomor, ...isi, olehId: a.id, olehNama: a.nama, pada: new Date() });
        await catat(tx, null, "butuh", `Permintaan ${nomor}: ${jumlah} ${j.nama} sebelum ${tanggalWita(sebelum)}`, a, { isi: { butuhId: id } });
        return { id, nomor };
    });
}
const muatButuh = async (tx: Pick<Tx, "select">, id: string) => (await tx.select({ b: hrButuh, jabatan: hrJabatan.nama }).from(hrButuh).innerJoin(hrJabatan, eq(hrJabatan.id, hrButuh.jabatanId)).where(eq(hrButuh.id, id)))[0];
export async function langkahButuh(v: Isian, a: AktorRekrut): Promise<object | Tolak> {
    const id = idSah(v.id), langkah = teks(v.langkah, 10) as LangkahButuh, alasan = teks(v.alasan, 300);
    if (!id || !Object.hasOwn(LANGKAH_BUTUH, langkah)) return ASING;
    return jalankan(async (tx) => {
        await kunci(tx);
        const x = await muatButuh(tx, id);
        if (!x || !bolehLihat(x.b, a)) return TIADA;
        const berjalan = (await tx.select({ id: hrKandidat.id }).from(hrKandidat).where(and(eq(hrKandidat.butuhId, id), eq(hrKandidat.status, "berjalan")))).length, salah = alurButuh({ status: x.b.status, berjalan }, langkah, pihak(x.b, a), alasan);
        if (salah) return tolak(409, salah);
        await tx.update(hrButuh).set({ status: LANGKAH_BUTUH[langkah].ke, ...isiPutusan(a, alasan), ...(langkah === "setuju" ? {} : { ditutupPada: new Date() }) }).where(eq(hrButuh.id, id));
        await catat(tx, null, "butuh", `Permintaan ${x.b.nomor} (${x.jabatan}) ${{ setuju: "disetujui", tolak: "ditolak", batal: "dibatalkan" }[langkah]}${alasan ? `. ${alasan}` : ""}`, a, { isi: { butuhId: id } });
        return { id };
    });
}

// ---------------------------------------------------------------- kandidat (Q409, Q410, Q412)
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export async function simpanKandidat(v: Isian, f: BerkasMasuk | null, a: AktorRekrut, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), butuhId = idSah(v.butuhId), nama = teks(v.nama, 120), noHp = teks(v.noHp, 30), email = teks(v.email, 120), asal = teks(v.asal, 60), melamar = tanggal(v.melamar), biaya = rupiah(v.biaya) ?? 0;
    if (!id || !butuhId) return ASING;
    if (!nama || (noHp && !HP.test(noHp)) || (email && !EMAIL.test(email))) return tolak(400, !nama ? "Isi nama kandidatnya." : noHp && !HP.test(noHp) ? "Nomor ponsel hanya berisi angka." : "Alamat emailnya belum benar.");
    if (!(ASAL as readonly string[]).includes(asal) || !melamar || melamar > hariIni || biaya < 0) return tolak(400, biaya < 0 ? "Biayanya harus angka bulat." : !melamar || melamar > hariIni ? "Isi tanggal melamarnya, paling lambat hari ini." : "Pilih dari mana kandidat ini datang.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const x = await muatButuh(tx, butuhId), [ada] = await tx.select().from(hrKandidat).where(eq(hrKandidat.id, id));
        if (!x || (ada && ada.butuhId !== butuhId)) return BERUBAH;
        if (ada ? ada.status !== "berjalan" : x.b.status !== "disetujui") return tolak(409, ada ? "Kandidat ini sudah diputuskan, jadi datanya tidak bisa diubah." : "Permintaannya belum disetujui atau sudah ditutup.");
        let uraianId = x.b.uraianId;
        if (!uraianId) {
            uraianId = (await tx.select({ id: hrUraianJabatan.id }).from(hrUraianJabatan).where(and(eq(hrUraianJabatan.jabatanId, x.b.jabatanId), eq(hrUraianJabatan.status, "sah"))).orderBy(desc(hrUraianJabatan.putusPada), desc(hrUraianJabatan.urut)).limit(1))[0]?.id ?? null;
            if (!uraianId) return tolak(409, `Sahkan dulu uraian jabatan ${x.jabatan}, supaya semua kandidat dinilai dengan ukuran yang sama.`);
            await tx.update(hrButuh).set({ uraianId }).where(eq(hrButuh.id, butuhId));
        }
        const [kembar] = noHp ? await tx.select({ nama: hrKandidat.nama }).from(hrKandidat).where(and(eq(hrKandidat.butuhId, butuhId), ne(hrKandidat.id, id), sql`regexp_replace(${hrKandidat.noHp}, '[^0-9]', '', 'g') = ${noHp.replace(/[^0-9]/g, "")}`)) : [];
        if (kembar) return tolak(409, `Nomor itu sudah dipakai kandidat ${kembar.nama} di permintaan ini.`);
        const baru = f ? await simpanIsi(tx, f, a) : null, pada = new Date();
        if (baru && "galat" in baru) return baru;
        const isi = { nama, noHp, email, asal, melamar, biaya, diubahPada: pada, ...(baru ? { berkasId: baru.id } : {}) };
        if (ada) await tx.update(hrKandidat).set(isi).where(eq(hrKandidat.id, id));
        else await tx.insert(hrKandidat).values({ id, butuhId, ...isi, olehId: a.id, olehNama: a.nama, pada });
        return { id };
    });
}
const muatKandidat = async (tx: Pick<Tx, "select">, id: string): Promise<{ k: Kandidat; b: Butuh; jabatan: string; uraian: Uraian | null } | undefined> => (await tx.select({ k: hrKandidat, b: hrButuh, jabatan: hrJabatan.nama, uraian: hrUraianJabatan.isi }).from(hrKandidat).innerJoin(hrButuh, eq(hrButuh.id, hrKandidat.butuhId)).innerJoin(hrJabatan, eq(hrJabatan.id, hrButuh.jabatanId)).leftJoin(hrUraianJabatan, eq(hrUraianJabatan.id, hrButuh.uraianId)).where(eq(hrKandidat.id, id)))[0];
/** Beberapa orang boleh menilai satu tahap: nilai yang dikirim dengan `catatan` tersimpan tanpa memindahkan tahapnya. */
export async function putusKandidat(v: Isian, a: AktorRekrut): Promise<object | Tolak> {
    const id = idSah(v.id), kandidatId = idSah(v.kandidatId), tahap = teks(v.tahap, 20) as Tahap, putusan = teks(v.putusan, 10) as Putusan, catatan = paragraf(v.catatan, 2000), isi = Array.isArray(v.nilai) ? v.nilai : [];
    if (!id || !kandidatId || !Object.hasOwn(TAHAP, tahap) || !["lanjut", "berhenti", "mundur", "catatan"].includes(putusan)) return ASING;
    return jalankan(async (tx) => {
        await kunci(tx);
        const x = await muatKandidat(tx, kandidatId), [ada] = await tx.select().from(hrKandidatTahap).where(eq(hrKandidatTahap.id, id));
        if (!x || !bolehLihat(x.b, a)) return TIADA;
        if (!ada && x.k.tahap !== tahap && putusan !== "catatan") return tolak(409, `Kandidat ini sudah di tahap ${tahapKecil(x.k.tahap)}. Muat ulang layar.`);
        const p = pihak(x.b, a), ukuran = (x.uraian?.ukuran ?? []).filter((u) => u.tahap === tahap), nilai = isi.length ? uraiNilai(isi, ukuran) : [];
        if (typeof nilai === "string") return tolak(400, nilai);
        if (ada) return ada.olehId === a.id && isiSama(ada, { kandidatId, tahap, putusan, catatan, nilai }) ? { id } : SUDAH_ADA;
        if (putusan === "lanjut" && x.b.status !== "disetujui") return tolak(409, "Permintaan karyawannya sudah ditutup. Kandidat yang tersisa tinggal dihentikan.");
        if (nilai.length && (x.k.status !== "berjalan" || x.k.tahap !== tahap || !(p.kelola || p.pemohon))) return tolak(403, "Nilai hanya bisa diisi HRD atau kepala bagian yang meminta, pada tahap yang sedang berjalan.");
        const lama = await tx.select({ nilai: hrKandidatTahap.nilai }).from(hrKandidatTahap).where(and(eq(hrKandidatTahap.kandidatId, kandidatId), eq(hrKandidatTahap.tahap, tahap))), sudah = new Set([...lama.flatMap((y) => y.nilai), ...nilai].map((n) => n.id));
        const salah = alurKandidat({ tahap: x.k.tahap, status: x.k.status, kurang: ukuran.filter((u) => !sudah.has(u.id)).length }, putusan, p, catatan || (putusan === "catatan" && nilai.length ? "nilai" : ""));
        if (salah) return tolak(409, salah);
        const pada = new Date(), ke = putusan === "lanjut" ? berikutnya(tahap)! : x.k.tahap;
        await tx.insert(hrKandidatTahap).values({ id, kandidatId, tahap, putusan, nilai, catatan, olehId: a.id, olehNama: a.nama, pada });
        if (putusan !== "catatan") await tx.update(hrKandidat).set({ tahap: ke, diubahPada: pada, ...(putusan === "lanjut" ? {} : { status: putusan, alasan: catatan }) }).where(eq(hrKandidat.id, kandidatId));
        return { id, tahap: ke };
    });
}
/** Kandidat menjadi karyawan sekali jadi: data karyawan, masa kerja, penugasan, dan daftar pekerjaannya tersimpan bersama atau tidak sama sekali. Yang pernah atau masih bekerja di sini memakai nomor karyawan lamanya. */
export async function terima(v: Isian, a: AktorRekrut, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), kandidatId = idSah(v.kandidatId), lamaId = v.lamaId ? idSah(v.lamaId) : "", karyawanId = lamaId || idSah(v.karyawanId), nama = teks(v.nama, 120), noHp = teks(v.noHp, 30), mulai = tanggal(v.mulai);
    if (!a.kelola || !a.data) return tolak(403, "Menerima kandidat memerlukan izin mengelola rekrutmen dan data karyawan.");
    if (!id || !kandidatId || !karyawanId || (v.lamaId && !lamaId)) return ASING;
    if (!mulai || (!lamaId && (!nama || (noHp && !HP.test(noHp))))) return tolak(400, !mulai ? "Isi hari pertama bekerja." : !nama ? "Isi nama karyawannya." : "Nomor ponsel hanya berisi angka.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const x = await muatKandidat(tx, kandidatId);
        if (!x) return TIADA;
        if (x.k.status === "diterima") return x.k.karyawanId === karyawanId ? { id: karyawanId } : BERUBAH;
        if (x.k.status !== "berjalan" || x.k.tahap !== "penawaran" || x.b.status !== "disetujui") return tolak(409, x.b.status !== "disetujui" ? "Permintaan karyawannya sudah ditutup." : "Kandidat ini belum sampai tahap penawaran kerja.");
        if (lamaId ? !await muatKaryawan(lamaId, tx) : (await tx.select({ id: hrKaryawan.id }).from(hrKaryawan).where(eq(hrKaryawan.id, karyawanId))).length) return BERUBAH;
        const daftar = lamaId ? null : await daftarkanSatu(tx, { id: karyawanId, nama, noHp, userId: null, kode: [] }, a);
        if (daftar && "galat" in daftar) return daftar;
        const [aktif] = lamaId ? await baris<{ n: number }>(sql`SELECT count(*)::int AS n FROM hr.masa_kerja WHERE karyawan_id = ${lamaId}::uuid AND batal_alasan = '' AND selesai IS NULL`, tx) : [{ n: 0 }], alasan = `Diterima lewat permintaan ${x.b.nomor}`;
        // Karyawan yang masih bekerja hanya pindah jabatan; ikatan kerjanya tidak berubah.
        if (!aktif.n) { const m = uraiMasa({ id: v.masaId, karyawanId, ikatan: v.ikatan, mulai, ikatanSampai: v.ikatanSampai, sebab: alasan }), r = "galat" in m ? m : await catatMasa(tx, m, a); if ("galat" in r) return r; }
        const t = uraiTugas({ id: v.tugasId, karyawanId, jenis: "utama", jabatanId: x.b.jabatanId, divisi: v.divisi, area: v.area, atasanId: v.atasanId, mulai, alasan }), r = "galat" in t ? t : await catatTugas(tx, t, a, hariIni);
        if ("galat" in r) return r;
        if (!aktif.n) await susunRangkaian(tx, { karyawanId, jenis: "masuk", tanggal: mulai, keterangan: alasan }, a);
        const pada = new Date(), jadi = (await tx.select({ id: hrKandidat.id }).from(hrKandidat).where(and(eq(hrKandidat.butuhId, x.b.id), eq(hrKandidat.status, "diterima")))).length + 1;
        await tx.insert(hrKandidatTahap).values({ id, kandidatId, tahap: "penawaran", putusan: "lanjut", catatan: `Diterima, mulai ${tanggalWita(mulai)}`, olehId: a.id, olehNama: a.nama, pada });
        await tx.update(hrKandidat).set({ tahap: "diterima", status: "diterima", karyawanId, diubahPada: pada }).where(eq(hrKandidat.id, kandidatId));
        if (jadi >= x.b.jumlah) await tx.update(hrButuh).set({ status: "terpenuhi", ditutupPada: pada }).where(eq(hrButuh.id, x.b.id));
        return { id: karyawanId, terpenuhi: jadi >= x.b.jumlah };
    });
}

// ---------------------------------------------------------------- membaca
export async function isiRekrutmen(a: AktorRekrut) {
    const rows = await baris<{ id: string; nomor: string; jabatan: string; bagian: string; jumlah: number; sebelum: string; mendesak: boolean; status: Butuh["status"]; oleh: string; olehId: string; pada: string; berjalan: number; diterima: number; uraian: boolean }>(sql`SELECT b.id, b.nomor, j.nama AS jabatan, g.nama AS bagian, b.jumlah::int AS jumlah, to_char(b.sebelum, 'YYYY-MM-DD') AS sebelum, b.mendesak, b.status, b.oleh_nama AS oleh, b.oleh_id AS "olehId", to_char(b.pada AT TIME ZONE 'Asia/Makassar', 'YYYY-MM-DD') AS pada,
            (SELECT count(*)::int FROM hr.kandidat k WHERE k.butuh_id = b.id AND k.status = 'berjalan') AS berjalan, (SELECT count(*)::int FROM hr.kandidat k WHERE k.butuh_id = b.id AND k.status = 'diterima') AS diterima, (b.uraian_id IS NOT NULL OR EXISTS (SELECT 1 FROM hr.uraian_jabatan u WHERE u.jabatan_id = b.jabatan_id AND u.status = 'sah')) AS uraian
        FROM hr.butuh b JOIN hr.jabatan j ON j.id = b.jabatan_id JOIN hr.bagian g ON g.id = j.bagian_id WHERE ${a.kelola || a.sahkan ? sql`true` : sql`b.oleh_id = ${a.id}`} ORDER BY (b.status IN ('diajukan', 'disetujui')) DESC, b.mendesak DESC, b.sebelum, b.nomor DESC LIMIT 300`);
    const jabatan = await baris<{ id: string; nama: string; bagian: string }>(sql`SELECT j.id, j.nama, b.nama AS bagian FROM hr.jabatan j JOIN hr.bagian b ON b.id = j.bagian_id WHERE j.aktif ORDER BY b.nama, j.nama`);
    return { rows, jabatan };
}
const nilaiPer = async (ids: readonly string[]) => { const m = new Map<string, NilaiUkuran[]>(); if (ids.length) for (const t of await db.select({ k: hrKandidatTahap.kandidatId, nilai: hrKandidatTahap.nilai }).from(hrKandidatTahap).where(inArray(hrKandidatTahap.kandidatId, [...ids]))) m.set(t.k, [...(m.get(t.k) ?? []), ...t.nilai]); return m; };
export async function rinciButuh(id: string, a: AktorRekrut) {
    const x = id ? await muatButuh(db, id) : undefined;
    if (!x || !bolehLihat(x.b, a)) return null;
    const [kandidat, [uraian]] = await Promise.all([db.select().from(hrKandidat).where(eq(hrKandidat.butuhId, id)).orderBy(hrKandidat.melamar, hrKandidat.nama), x.b.uraianId ? db.select({ isi: hrUraianJabatan.isi }).from(hrUraianJabatan).where(eq(hrUraianJabatan.id, x.b.uraianId)) : db.select({ isi: hrUraianJabatan.isi }).from(hrUraianJabatan).where(and(eq(hrUraianJabatan.jabatanId, x.b.jabatanId), eq(hrUraianJabatan.status, "sah"))).orderBy(desc(hrUraianJabatan.putusPada), desc(hrUraianJabatan.urut)).limit(1)]), nilai = await nilaiPer(kandidat.map((k) => k.id));
    const b = x.b;
    return { butuh: { ...b, jabatan: x.jabatan, pada: b.pada.toISOString(), putusPada: b.putusPada?.toISOString() ?? null, ditutupPada: b.ditutupPada?.toISOString() ?? null }, uraian: uraian?.isi ?? null, pihak: pihak(x.b, a),
        kandidat: kandidat.map((k) => ({ id: k.id, nama: k.nama, asal: k.asal, melamar: k.melamar, tahap: k.tahap, status: k.status, alasan: k.alasan, giliran: k.status === "berjalan" && bolehTahap(k.tahap, pihak(x.b, a)), ...nilaiKandidat(nilai.get(k.id) ?? []) })) };
}
export async function rinciKandidat(id: string, a: AktorRekrut) {
    const x = id ? await muatKandidat(db, id) : undefined;
    if (!x || !bolehLihat(x.b, a)) return null;
    const angka = x.k.noHp.replace(/[^0-9]/g, "").slice(-9), [tahap, lama] = await Promise.all([db.select().from(hrKandidatTahap).where(eq(hrKandidatTahap.kandidatId, id)).orderBy(hrKandidatTahap.pada),
        // Mungkin orang yang sama pernah bekerja di sini: hanya petunjuk, HRD yang memastikan.
        a.kelola && a.data ? baris<{ id: string; nama: string; nomor: string; bekerja: boolean }>(sql`SELECT k.id, k.nama, k.nomor, EXISTS (SELECT 1 FROM hr.masa_kerja m WHERE m.karyawan_id = k.id AND m.batal_alasan = '' AND m.selesai IS NULL) AS bekerja FROM hr.karyawan k WHERE k.digabung_ke IS NULL AND (upper(k.nama) = upper(${x.k.nama}) OR (${angka.length === 9} AND right(regexp_replace(k.no_hp, '[^0-9]', '', 'g'), 9) = ${angka})) ORDER BY k.nama LIMIT 5`) : []]);
    const { berkasId, ...k } = x.k;
    return { kandidat: { ...k, berkas: Boolean(berkasId), pada: k.pada.toISOString(), diubahPada: k.diubahPada.toISOString() }, butuh: { id: x.b.id, nomor: x.b.nomor, jabatanId: x.b.jabatanId, jabatan: x.jabatan, status: x.b.status }, uraian: x.uraian, pihak: pihak(x.b, a), giliran: k.status === "berjalan" && bolehTahap(k.tahap, pihak(x.b, a)), bisaTerima: a.kelola && a.data, lama,
        tahap: tahap.map(({ id: tid, tahap: t, putusan, nilai, catatan, olehNama, pada }) => ({ id: tid, tahap: t, putusan, nilai, catatan, olehNama, pada: pada.toISOString() })), ...nilaiKandidat(tahap.flatMap((t) => t.nilai)) };
}
export async function berkasKandidat(id: string, a: AktorRekrut): Promise<string | null> { const x = id ? await muatKandidat(db, id) : undefined; return x && bolehLihat(x.b, a) ? x.k.berkasId : null; }
/** Hanya jumlah per asal lamaran, tanpa nama (Q413). */
export async function hasilAsal(hariIni: string) {
    const rows = await db.select({ k: hrKandidat, diminta: hrButuh.pada }).from(hrKandidat).innerJoin(hrButuh, eq(hrButuh.id, hrKandidat.butuhId)), jadi = rows.flatMap((r) => (r.k.karyawanId ? [r.k.karyawanId] : [])), latih = jadi.length ? await wajibOrang(jadi, hariIni) : new Map<string, { wajib: number; lulus: number }>(), wita = (d: Date) => new Date(d.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
    return { rows: hasilRekrutmen(rows.map(({ k, diminta }) => ({ asal: k.asal, melamar: k.melamar, status: k.status, diterima: k.status === "diterima" ? wita(k.diubahPada) : null, diminta: wita(diminta), biaya: k.biaya, ...(latih.get(k.karyawanId ?? "") ?? { wajib: 0, lulus: 0 }) }))) };
}
/** Yang menunggu pemilik akun: permintaan yang harus disetujui, dan kandidat yang gilirannya. */
export async function jumlahRekrutmen(a: AktorRekrut): Promise<number> {
    const [r] = await baris<{ n: number }>(sql`SELECT (SELECT count(*) FROM hr.butuh WHERE status = 'diajukan' AND ${a.sahkan})::int + (SELECT count(*) FROM hr.uraian_jabatan WHERE status = 'usul' AND ${a.sahkan})::int
        + (SELECT count(*) FROM hr.kandidat k JOIN hr.butuh b ON b.id = k.butuh_id WHERE k.status = 'berjalan' AND CASE k.tahap WHEN 'persetujuan' THEN ${a.sahkan} WHEN 'wawancara_user' THEN b.oleh_id = ${a.id} ELSE ${a.kelola} END)::int AS n`);
    return r.n;
}
