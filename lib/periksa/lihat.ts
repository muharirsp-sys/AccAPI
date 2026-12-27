/*
 * Tujuan: Isi layar Pemeriksaan (owner Q587-Q631): ringkasan pemeriksaan otomatis dan daftar per pemeriksaan, temuan, sampel, risiko beserta angka yang dipantau, kewajiban, laporan bulanan, dan urutan kejadian satu dokumen (Q627).
 *   Hasil otomatis selalu berarti "perlu diperiksa". Laporan tidak pernah memuat temuan rahasia. Pemeriksaan mendadak tidak terlihat selain oleh pemeriksa sampai tanggalnya (Q590).
 * Caller: app/api/pemeriksaan(+foto), app/api/cron/cleanup-uploads, app/(dashboard)/page.tsx lewat API. Uji: ./periksa-pg.test.ts. Dependensi: ./aturan, ./db (terlihat), ./setelan, ./uji (modulUji), lib/buku/aturan, lib/gudang/db.
 * Main Functions: isiUji, daftarHasil, isiTemuan, rinciTemuan, isiJadwal, rinciJadwal, isiRisiko, isiLaporan, hitungLaporan, sidikLaporan, telusuri, jumlahPeriksa, fotoTerbuka, fotoBukti. Side Effects: SELECT saja.
 */
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { BULAN_AWAL, JENIS_JURNAL, bulanGeser, type JenisJurnal } from "@/lib/buku/aturan";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { baris } from "@/lib/gudang/db";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalWita } from "@/lib/tampil";
import { STATUS_TEMUAN, UJI, UJI_SAH, langkahTemuan, type JenisPeriksa, type KunciUji, type Putusan, type StatusPeriksa, type StatusTemuan, type UkuranRisiko, type Ulang } from "./aturan";
import { daftarPic, tentangSaya, terlihat, type Aktor } from "./db";
import { muatSetelan } from "./setelan";
import { modulUji } from "./uji";

const ISO = (k: string) => sql.raw(`to_char(${k} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`), WITA = (k: string) => sql.raw(`to_char(${k} AT TIME ZONE 'Asia/Makassar', 'YYYY-MM-DD')`);
/** Putusan terakhir tiap hasil; berlaku selama isinya masih sama. */
const PUTUS = sql`LEFT JOIN LATERAL (SELECT p.* FROM uji_putusan p WHERE p.uji = h.uji AND p.kunci = h.kunci ORDER BY p.pada DESC LIMIT 1) p ON p.sidik = h.sidik`;

// ---------------------------------------------------------------- pemeriksaan otomatis
export type RingkasUji = { uji: KunciUji; nama: string; bagian: string; jumlah: number; belum: number; nilai: number; tertua: string | null; /** Kapan terakhir berhasil dijalankan; null = belum pernah. */ dibaca: string | null; mati: boolean };
export async function isiUji(hariIni: string) {
    const [setelan, rows, waktu, [salin]] = await Promise.all([muatSetelan(),
        baris<{ uji: KunciUji; n: number; belum: number; nilai: number; tertua: string | null }>(sql`SELECT h.uji, count(*)::int AS n, (count(*) FILTER (WHERE p.id IS NULL))::int AS belum, coalesce(sum(h.nilai) FILTER (WHERE p.id IS NULL), 0)::float8 AS nilai, ${WITA("min(h.pertama) FILTER (WHERE p.id IS NULL)")} AS tertua FROM uji_hasil h ${PUTUS} GROUP BY h.uji`),
        baris<{ m: string; t: string }>(sql`SELECT module AS m, last_sync_timestamp AS t FROM sync_state WHERE module LIKE 'uji:%'`),
        // Kemarin baru dibaca pagi ini, jadi belum disebut kurang.
        baris<{ n: number }>(sql`SELECT count(*)::int AS n FROM generate_series(greatest(${`${BULAN_AWAL}-01`}::date, ${tambahHari(hariIni, -90)}::date), ${tambahHari(hariIni, -2)}::date, interval '1 day') d WHERE NOT EXISTS (SELECT 1 FROM jurnal_hari h WHERE h.tanggal = d::date)`)]);
    const isi = new Map(rows.map((r) => [r.uji, r])), kapan = new Map(waktu.map((r) => [r.m, r.t]));
    return { setelan, /** Hari yang jurnalnya belum terbaca, jadi pemeriksaan jurnal belum lengkap. */ jurnalKurang: salin.n, uji: UJI_SAH.map((k): RingkasUji => { const r = isi.get(k); return { uji: k, nama: UJI[k].nama, bagian: UJI[k].bagian, jumlah: r?.n ?? 0, belum: r?.belum ?? 0, nilai: r?.nilai ?? 0, tertua: r?.tertua ?? null, dibaca: kapan.get(modulUji(k)) ?? null, mati: setelan.mati.includes(k) }; }) };
}
export type BarisHasil = { kunci: string; judul: string; rincian: string; nilai: number | null; tanggal: string; tautan: string | null; sidik: string; pertama: string; putusan: { hasil: Putusan; alasan: string; oleh: string; pada: string; temuanId: string | null } | null; /** Pernah diputus, tetapi isinya berubah sesudahnya. */ berubah: boolean };
export async function daftarHasil(uji: string, a: Aktor) {
    if (!UJI_SAH.includes(uji as KunciUji)) return null;
    const [setelan, [waktu], rows] = await Promise.all([muatSetelan(), baris<{ t: string }>(sql`SELECT last_sync_timestamp AS t FROM sync_state WHERE module = ${modulUji(uji as KunciUji)}`), baris<BarisHasil>(sql`SELECT h.kunci, h.judul, h.rincian, h.nilai::float8 AS nilai, h.tanggal::text AS tanggal, h.tautan, h.sidik, ${WITA("h.pertama")} AS pertama, p.id IS NULL AND EXISTS (SELECT 1 FROM uji_putusan x WHERE x.uji = h.uji AND x.kunci = h.kunci) AS berubah,
            CASE WHEN p.id IS NOT NULL THEN jsonb_build_object('hasil', p.hasil, 'alasan', CASE WHEN p.temuan_id IS NULL OR t.id IS NOT NULL THEN p.alasan ELSE '' END, 'oleh', p.oleh_nama, 'pada', ${ISO("p.pada")}, 'temuanId', t.id) END AS putusan
        FROM uji_hasil h ${PUTUS} LEFT JOIN temuan t ON t.id = p.temuan_id AND ${terlihat(a)} WHERE h.uji = ${uji} ORDER BY p.id IS NOT NULL, h.nilai DESC NULLS LAST, h.tanggal DESC, h.kunci LIMIT 500`)]);
    return { uji: uji as KunciUji, batas: setelan.batas[uji as KunciUji] ?? null, dibaca: waktu?.t ?? null, mati: setelan.mati.includes(uji as KunciUji), rows };
}

// ---------------------------------------------------------------- temuan
export type BarisTemuan = { id: string; nomor: string; judul: string; bagian: string; status: StatusTemuan; rahasia: boolean; picId: string | null; picNama: string; pemeriksaNama: string; target: string | null; lewat: boolean; kemungkinan: number | null; terbukti: number | null; kembali: number | null; dibuat: string; ditutup: string | null; berulang: boolean; /** Hasil serupa yang baru muncul sesudah temuan ditutup (Q595). */ munculLagi: number; /** Tentang akun yang sedang membuka, jadi diputus pemeriksa lain. */ diri: boolean; giliranSaya: boolean };
export async function isiTemuan(a: Aktor, hariIni: string, semua: boolean) {
    const rows = await baris<Omit<BarisTemuan, "giliranSaya">>(sql`SELECT t.id::text AS id, t.nomor, t.judul, t.bagian, t.status, t.rahasia, t.pic_id AS "picId", t.pic_nama AS "picNama", t.pemeriksa_nama AS "pemeriksaNama", t.target::text AS target, coalesce(t.target < ${hariIni}::date AND t.status NOT IN ('selesai', 'bukan'), false) AS lewat, t.kemungkinan::float8 AS kemungkinan, t.terbukti::float8 AS terbukti, t.kembali::float8 AS kembali,
            ${WITA("t.dibuat_pada")} AS dibuat, ${WITA("t.ditutup_pada")} AS ditutup, t.sebelum_id IS NOT NULL AS berulang, CASE WHEN t.status = 'selesai' AND t.sumber NOT LIKE 'butir|%' AND t.sumber <> '' THEN (SELECT count(*) FROM uji_hasil h WHERE h.uji = split_part(t.sumber, '|', 1) AND h.pertama > t.ditutup_pada)::int ELSE 0 END AS "munculLagi", ${tentangSaya(a)} AS diri
        FROM temuan t WHERE ${terlihat(a)} AND (${semua} OR t.status NOT IN ('selesai', 'bukan')) ORDER BY t.status IN ('selesai', 'bukan'), t.target NULLS FIRST, t.nomor DESC LIMIT 500`);
    return { rows: rows.map((r): BarisTemuan => ({ ...r, giliranSaya: langkahTemuan(r, a).length > 0 })) };
}
export type EventTemuan = { id: string; jenis: string; catatan: string; isi: Record<string, unknown> | null; foto: string | null; oleh: string; pada: string };
export async function rinciTemuan(id: string, a: Aktor, hariIni: string) {
    const [t] = await baris<BarisTemuan & { uraian: string; terkait: string[]; sumber: string; transaksi: number | null; selisih: number | null; hasil: string | null; versi: string; sebelum: { id: string; nomor: string; judul: string } | null }>(sql`SELECT t.id::text AS id, t.nomor, t.judul, t.uraian, t.bagian, t.terkait, t.sumber, t.status, t.rahasia, t.pic_id AS "picId", t.pic_nama AS "picNama", t.pemeriksa_nama AS "pemeriksaNama", t.target::text AS target, coalesce(t.target < ${hariIni}::date AND t.status NOT IN ('selesai', 'bukan'), false) AS lewat,
            t.nilai_transaksi::float8 AS transaksi, t.nilai_selisih::float8 AS selisih, t.kemungkinan::float8 AS kemungkinan, t.terbukti::float8 AS terbukti, t.kembali::float8 AS kembali, t.hasil, ${WITA("t.dibuat_pada")} AS dibuat, ${WITA("t.ditutup_pada")} AS ditutup, ${ISO("t.diubah_pada")} AS versi, t.sebelum_id IS NOT NULL AS berulang, 0 AS "munculLagi", ${tentangSaya(a)} AS diri
        FROM temuan t WHERE t.id = ${id}::uuid AND ${terlihat(a)}`);
    if (!t) return null;
    // Catatan khusus pemeriksa dan perubahan nilai tidak ditampilkan kepada yang hanya menjawab.
    const [riwayat, kaitan, sebelum, pic] = await Promise.all([
        baris<EventTemuan>(sql`SELECT id::text AS id, jenis, catatan, isi, foto, oleh_nama AS oleh, ${ISO("pada")} AS pada FROM temuan_event WHERE temuan_id = ${id}::uuid AND (${a.lihat} OR (jenis NOT IN ('ubah', 'kaitkan') AND isi ->> 'dalam' IS NULL)) ORDER BY temuan_event.pada, id`),
        a.lihat ? baris<{ uji: KunciUji; kunci: string; judul: string | null; rincian: string | null }>(sql`SELECT p.uji, p.kunci, h.judul, h.rincian FROM uji_putusan p LEFT JOIN uji_hasil h ON h.uji = p.uji AND h.kunci = p.kunci WHERE p.temuan_id = ${id}::uuid ORDER BY p.pada`) : [],
        baris<{ id: string; nomor: string; judul: string }>(sql`SELECT t.id::text AS id, t.nomor, t.judul FROM temuan t WHERE t.id = (SELECT sebelum_id FROM temuan WHERE id = ${id}::uuid) AND ${terlihat(a)}`), a.catat ? daftarPic() : []]);
    return { temuan: { ...t, sebelum: sebelum[0] ?? null }, riwayat, kaitan, pic, langkah: langkahTemuan(t, a), bolehUbah: a.catat && !t.diri && t.picId !== a.id && t.status !== "bukan" };
}
export type Rinci = NonNullable<Awaited<ReturnType<typeof rinciTemuan>>>;
/** Foto hanya dibuka bila catatannya boleh dilihat. */
export async function fotoTerbuka(file: string, a: Aktor): Promise<boolean> {
    return (await baris(sql`SELECT 1 FROM temuan_event e JOIN temuan t ON t.id = e.temuan_id WHERE e.foto = ${file} AND ${terlihat(a)} AND (${a.lihat} OR e.isi ->> 'dalam' IS NULL) UNION ALL SELECT 1 FROM periksa_butir WHERE foto = ${file} AND ${a.lihat} LIMIT 1`)).length > 0;
}

/** Foto yang menjadi bukti, dilewati pembersihan foto lama. */
export const fotoBukti = async () => new Set((await baris<{ f: string }>(sql`SELECT foto AS f FROM temuan_event WHERE foto IS NOT NULL UNION SELECT foto FROM periksa_butir WHERE foto IS NOT NULL`)).map((r) => r.f));

// ---------------------------------------------------------------- sampel dan pemeriksaan mendadak
export type BarisJadwal = { id: string; jenis: JenisPeriksa; judul: string; lingkup: string; bagian: string; jadwal: string; status: StatusPeriksa; ringkasan: string; dibuat: string; selesai: string | null; jumlah: number; belum: number; tidak: number };
const bukaJadwal = (a: Aktor, hariIni: string) => sql`(${a.catat || a.rahasia} OR p.jenis <> 'mendadak' OR (p.jadwal <= ${hariIni}::date AND p.status <> 'rencana'))`;
const JADWAL = sql`p.id::text AS id, p.jenis, p.judul, p.lingkup, p.bagian, p.jadwal::text AS jadwal, p.status, p.ringkasan, p.dibuat_nama AS dibuat, p.selesai_nama AS selesai, (SELECT count(*) FROM periksa_butir b WHERE b.periksa_id = p.id)::int AS jumlah, (SELECT count(*) FROM periksa_butir b WHERE b.periksa_id = p.id AND b.hasil = 'belum')::int AS belum, (SELECT count(*) FROM periksa_butir b WHERE b.periksa_id = p.id AND b.hasil = 'tidak')::int AS tidak`;
export async function isiJadwal(a: Aktor, hariIni: string) {
    const [rows, divisi] = await Promise.all([baris<BarisJadwal>(sql`SELECT ${JADWAL} FROM periksa p WHERE ${bukaJadwal(a, hariIni)} ORDER BY p.status IN ('selesai', 'batal'), p.jadwal DESC, p.dibuat_pada DESC LIMIT 200`), baris<{ d: string }>(sql`SELECT DISTINCT upper(btrim(name)) AS d FROM branch WHERE btrim(coalesce(name, '')) <> '' ORDER BY 1`)]);
    return { rows, divisi: divisi.map((x) => x.d) };
}
export type BarisButir = { id: string; urut: number; rujukan: string; keterangan: string; nilai: number | null; alasan: string; hasil: "belum" | "sesuai" | "tidak"; catatan: string; foto: string | null; oleh: string | null; pada: string | null; temuan: string | null };
export async function rinciJadwal(id: string, a: Aktor, hariIni: string) {
    const [p] = await baris<BarisJadwal>(sql`SELECT ${JADWAL} FROM periksa p WHERE p.id = ${id}::uuid AND ${bukaJadwal(a, hariIni)}`);
    return p ? { jadwal: p, butir: await baris<BarisButir>(sql`SELECT b.id::text AS id, b.urut, b.rujukan, b.keterangan, b.nilai::float8 AS nilai, b.alasan, b.hasil, b.catatan, b.foto, b.oleh_nama AS oleh, ${ISO("b.pada")} AS pada, (SELECT t.nomor FROM temuan t WHERE t.sumber = 'butir|' || b.id::text AND ${terlihat(a)} LIMIT 1) AS temuan FROM periksa_butir b WHERE b.periksa_id = ${id}::uuid ORDER BY b.urut`) } : null;
}

// ---------------------------------------------------------------- risiko dan kewajiban
const TGL = (k: string) => sql.raw(`to_date(${k}, 'DD/MM/YYYY')`), bagi = (a: number | null, b: number | null) => (a !== null && b ? (100 * a) / b : null);
/** Angka yang dipantau dari data; null = datanya belum terbaca. */
export async function hitungUkuran(hariIni: string): Promise<Record<UkuranRisiko, number | null>> {
    const d90 = tambahHari(hariIni, -90), d30 = tambahHari(hariIni, -30);
    const [r] = await baris<Record<string, number | null>>(sql`SELECT
        (SELECT sum(outstanding) FROM sales_invoice WHERE outstanding > 0)::float8 AS piutang, (SELECT sum(outstanding) FROM sales_invoice WHERE outstanding > 0 AND due_date <> '' AND ${TGL("due_date")} < ${hariIni}::date)::float8 AS lewat,
        (SELECT sum(n) FROM (SELECT sum(outstanding) AS n FROM sales_invoice WHERE outstanding > 0 GROUP BY customer_no ORDER BY 1 DESC LIMIT 10) x)::float8 AS toko, (SELECT sum(total_amount) FROM sales_invoice WHERE number LIKE 'INV%' AND ${TGL("trans_date")} > ${d90}::date)::float8 AS jual,
        (SELECT max(n) FROM (SELECT sum(total_amount) AS n FROM sales_invoice WHERE number LIKE 'INV%' AND ${TGL("trans_date")} > ${d90}::date GROUP BY cabang_faktur) x)::float8 AS divisi, (SELECT sum(nilai) FROM kas_utang WHERE nilai > 0 AND tanggal > ${d90}::date)::float8 AS beli,
        (SELECT max(n) FROM (SELECT sum(nilai) AS n FROM kas_utang WHERE nilai > 0 AND tanggal > ${d90}::date GROUP BY pemasok) x)::float8 AS pemasok, (SELECT sum(total_amount) FROM sales_invoice WHERE number LIKE 'INV%' AND ${TGL("trans_date")} > ${d30}::date)::float8 AS "jual30",
        (SELECT coalesce(sum(total_amount), 0) FROM sales_return WHERE ${TGL("trans_date")} > ${d30}::date)::float8 AS retur, (SELECT count(*) FILTER (WHERE quantity <= 0) FROM item WHERE NOT coalesce(suspended, false) AND branch_id IS NOT NULL HAVING count(*) > 0)::int AS kosong,
        (SELECT count(*) FROM temuan WHERE NOT rahasia AND target < ${hariIni}::date AND status NOT IN ('selesai', 'bukan'))::int AS temuan`);
    return { piutang_lewat: bagi(r.lewat ?? 0, r.piutang), toko_besar: bagi(r.toko, r.piutang), divisi_besar: bagi(r.divisi, r.jual), pemasok_besar: bagi(r.pemasok, r.beli), retur: bagi(r.retur, r.jual30), stok_kosong: r.kosong, temuan_lewat: r.temuan };
}
export type BarisRisiko = { id: string; kategori: string; uraian: string; akibat: string; pic: string; peluang: number; dampak: number; tindakan: string; sisaPeluang: number; sisaDampak: number; ukuran: UkuranRisiko | ""; batas: number | null; tinjau: string; status: "aktif" | "selesai"; catatan: string; versi: string; diubah: string };
export type BarisKewajiban = { id: string; kategori: string; nama: string; jatuhTempo: string; ulang: Ulang; ingatHari: number; pic: string; rujukan: string; tahan: boolean; status: "aktif" | "selesai"; catatan: string; versi: string; diubah: string };
export async function isiRisiko(hariIni: string) {
    const [risiko, kewajiban, ukuran] = await Promise.all([
        baris<BarisRisiko>(sql`SELECT id::text AS id, kategori, uraian, akibat, pic, peluang, dampak, tindakan, sisa_peluang AS "sisaPeluang", sisa_dampak AS "sisaDampak", ukuran, batas::float8 AS batas, tinjau::text AS tinjau, status, catatan, ${ISO("diubah_pada")} AS versi, diubah_nama AS diubah FROM risiko ORDER BY status, sisa_peluang * sisa_dampak DESC, peluang * dampak DESC, uraian LIMIT 300`),
        baris<BarisKewajiban>(sql`SELECT id::text AS id, kategori, nama, jatuh_tempo::text AS "jatuhTempo", ulang, ingat_hari AS "ingatHari", pic, rujukan, tahan, status, catatan, ${ISO("diubah_pada")} AS versi, diubah_nama AS diubah FROM kewajiban ORDER BY status, jatuh_tempo, nama LIMIT 500`), hitungUkuran(hariIni)]);
    return { risiko, kewajiban, ukuran };
}

// ---------------------------------------------------------------- laporan (Q630, Q631, Q633)
const ANGKA_LAPORAN = ["baru", "ditutup", "terbuka", "lewat", "berulang", "tanpaPic", "hariTutup", "kemungkinan", "terbukti", "kembali", "diperiksa", "tidakSesuai", "diputus", "ubahTutup"] as const;
export type AngkaLaporan = Record<(typeof ANGKA_LAPORAN)[number], number | null> & { /** false = Pemeriksaan belum dipakai pada bulan itu, jadi angkanya kosong, bukan nol. */ dicatat: boolean; /** null = belum satu hari pun terbaca. */ transaksi: number | null; hariTerbaca: number; /** Hari yang mestinya terbaca. */ hari: number };
export type IsiLaporan = { bulan: string; dihitung: string; kini: AngkaLaporan; lalu: AngkaLaporan; temuan: { nomor: string; judul: string; bagian: string; status: StatusTemuan; pic: string; target: string | null; lewat: boolean; kemungkinan: number | null; terbukti: number | null; kembali: number | null; penjelasan: string }[]; bagian: { bagian: string; terbuka: number; lewat: number }[]; uji: { nama: string; bagian: string; belum: number; nilai: number; dibaca: string | null; mati: boolean }[]; periksa: { judul: string; lingkup: string; jumlah: number; tidak: number; ringkasan: string }[] };
/** Keadaan temuan dihitung pada akhir bulan itu, jadi laporan bulan lalu tidak berubah karena kejadian bulan ini. Nilainya memakai catatan terakhir. */
async function angkaBulan(bulan: string, hariIni: string): Promise<AngkaLaporan> {
    const dari = `${bulan}-01`, sampai = `${bulanGeser(bulan, 1)}-01`, batas = sampai > hariIni ? hariIni : sampai, w = (k: string) => sql`(${sql.raw(k)} AT TIME ZONE 'Asia/Makassar')`, dalam = (k: string) => sql`${w(k)} >= ${dari}::date AND ${w(k)} < ${sampai}::date`, terbuka = sql`${w("dibuat_pada")} < ${sampai}::date AND (ditutup_pada IS NULL OR ${w("ditutup_pada")} >= ${sampai}::date)`;
    const [{ mulai, ...r }] = await baris<Omit<AngkaLaporan, "dicatat"> & { mulai: string | null }>(sql`SELECT t.*, b.*, j.*, greatest(${batas}::date - ${dari}::date, 0) AS hari, (SELECT min(p AT TIME ZONE 'Asia/Makassar')::date::text FROM (SELECT min(dibuat_pada) AS p FROM temuan UNION ALL SELECT min(pada) FROM uji_putusan UNION ALL SELECT min(dibuat_pada) FROM periksa) m) AS mulai, (SELECT count(*) FROM uji_putusan WHERE ${dalam("pada")})::int AS diputus, (SELECT count(*) FROM jurnal_ubah WHERE ${dalam("dilihat_pada")})::int AS "ubahTutup" FROM
        (SELECT (count(*) FILTER (WHERE ${dalam("dibuat_pada")}))::int AS baru, (count(*) FILTER (WHERE status = 'selesai' AND ${dalam("ditutup_pada")}))::int AS ditutup, (count(*) FILTER (WHERE ${terbuka}))::int AS terbuka, (count(*) FILTER (WHERE ${terbuka} AND target < ${batas}::date))::int AS lewat, (count(*) FILTER (WHERE sebelum_id IS NOT NULL AND ${dalam("dibuat_pada")}))::int AS berulang,
            (count(*) FILTER (WHERE ${terbuka} AND status <> 'indikasi' AND pic_id IS NULL))::int AS "tanpaPic", (avg(extract(epoch FROM ditutup_pada - dibuat_pada) / 86400) FILTER (WHERE status = 'selesai' AND ${dalam("ditutup_pada")}))::float8 AS "hariTutup", coalesce(sum(kemungkinan) FILTER (WHERE ${terbuka}), 0)::float8 AS kemungkinan, coalesce(sum(terbukti) FILTER (WHERE ${w("dibuat_pada")} < ${sampai}::date), 0)::float8 AS terbukti, coalesce(sum(kembali) FILTER (WHERE ${w("dibuat_pada")} < ${sampai}::date), 0)::float8 AS kembali FROM temuan WHERE NOT rahasia AND status <> 'bukan') t,
        (SELECT count(*)::int AS diperiksa, (count(*) FILTER (WHERE hasil = 'tidak'))::int AS "tidakSesuai" FROM periksa_butir WHERE hasil <> 'belum' AND ${dalam("pada")}) b,
        (SELECT sum(jumlah)::int AS transaksi, count(*)::int AS "hariTerbaca" FROM jurnal_hari WHERE tanggal >= ${dari}::date AND tanggal < ${sampai}::date) j`);
    const dicatat = bulan === hariIni.slice(0, 7) || (mulai !== null && mulai < sampai);
    return { ...r, ...(dicatat ? {} : Object.fromEntries(ANGKA_LAPORAN.map((k) => [k, null]))), dicatat };
}
export async function hitungLaporan(bulan: string, hariIni: string): Promise<IsiLaporan> {
    const sampai = `${bulanGeser(bulan, 1)}-01`, [kini, lalu, temuan, uji, periksa] = await Promise.all([angkaBulan(bulan, hariIni), angkaBulan(bulanGeser(bulan, -1), hariIni),
        baris<IsiLaporan["temuan"][number]>(sql`SELECT t.nomor, t.judul, t.bagian, t.status, t.pic_nama AS pic, t.target::text AS target, coalesce(t.target < ${hariIni}::date AND t.status NOT IN ('selesai', 'bukan'), false) AS lewat, t.kemungkinan::float8 AS kemungkinan, t.terbukti::float8 AS terbukti, t.kembali::float8 AS kembali, coalesce((SELECT e.catatan FROM temuan_event e WHERE e.temuan_id = t.id AND e.jenis = 'jelaskan' ORDER BY e.pada DESC LIMIT 1), '') AS penjelasan
            FROM temuan t WHERE NOT t.rahasia AND t.status <> 'bukan' AND (t.dibuat_pada AT TIME ZONE 'Asia/Makassar') < ${sampai}::date AND (t.ditutup_pada IS NULL OR (t.ditutup_pada AT TIME ZONE 'Asia/Makassar') >= ${`${bulan}-01`}::date) ORDER BY t.status = 'selesai', coalesce(t.terbukti, t.kemungkinan, 0) DESC, t.nomor LIMIT 200`),
        isiUji(hariIni), baris<IsiLaporan["periksa"][number]>(sql`SELECT p.judul, p.lingkup, p.ringkasan, (SELECT count(*) FROM periksa_butir b WHERE b.periksa_id = p.id)::int AS jumlah, (SELECT count(*) FROM periksa_butir b WHERE b.periksa_id = p.id AND b.hasil = 'tidak')::int AS tidak FROM periksa p WHERE p.status = 'selesai' AND to_char(p.selesai_pada AT TIME ZONE 'Asia/Makassar', 'YYYY-MM') = ${bulan} ORDER BY p.selesai_pada LIMIT 100`)]);
    const bagian = new Map<string, { terbuka: number; lewat: number }>();
    for (const t of temuan) { if (!STATUS_TEMUAN[t.status].giliran) continue; const b = bagian.get(t.bagian) ?? { terbuka: 0, lewat: 0 }; bagian.set(t.bagian, { terbuka: b.terbuka + 1, lewat: b.lewat + (t.lewat ? 1 : 0) }); }
    return { bulan, dihitung: new Date().toISOString(), kini, lalu, temuan, bagian: [...bagian].map(([k, v]) => ({ bagian: k, ...v })).sort((x, y) => y.lewat - x.lewat || y.terbuka - x.terbuka), uji: uji.uji.filter((u) => u.belum || u.mati || !u.dibaca).map(({ nama, bagian: b, belum, nilai, dibaca, mati }) => ({ nama, bagian: b, belum, nilai, dibaca, mati })), periksa };
}
/** Penanda angka yang tampil; kapan dihitung dan kapan pemeriksaannya berjalan tidak ikut. */
export const sidikLaporan = (l: IsiLaporan) => createHash("md5").update(JSON.stringify({ ...l, dihitung: "", uji: l.uji.map((u) => ({ ...u, dibaca: u.dibaca !== null })) })).digest("hex");
export type Terbitan = { id: string; bulan: string; catatan: string; oleh: string; pada: string };
/** Rancangan hanya untuk pemeriksa; yang lain membaca laporan yang sudah disahkan. */
export async function isiLaporan(bulan: string, terbitId: string | null, a: Aktor, hariIni: string) {
    const terbit = await baris<Terbitan>(sql`SELECT id::text AS id, bulan, catatan, oleh_nama AS oleh, ${ISO("pada")} AS pada FROM laporan_periksa ORDER BY laporan_periksa.pada DESC LIMIT 60`);
    const [pilih] = terbitId ? await baris<{ isi: IsiLaporan }>(sql`SELECT isi FROM laporan_periksa WHERE id = ${terbitId}::uuid`) : [];
    const laporan = terbitId ? pilih?.isi ?? null : a.catat ? await hitungLaporan(bulan, hariIni) : null;
    return { bulan, terbit, laporan, sidik: laporan && !terbitId ? sidikLaporan(laporan) : "" };
}

// ---------------------------------------------------------------- urutan kejadian satu dokumen (Q627)
export type Kejadian = { /** Tanggal saja atau tanggal dan jam (ISO). */ pada: string; apa: string; rincian: string; sumber: "Accurate" | "Aplikasi ini" };
export async function telusuri(q: string, a: Aktor) {
    const no = q.toUpperCase();
    const [jurnal, faktur, order, bayar, kirim, ajuan, ubah, hasil, butir, temuan] = await Promise.all([
        baris<{ jenis: JenisJurnal; nomor: string; t: string; dibuat: string | null; diubah: string | null; divisi: string; ket: string; total: number }>(sql`SELECT jenis, nomor, tanggal::text AS t, ${ISO("dibuat_pada")} AS dibuat, ${ISO("diubah_pada")} AS diubah, divisi, ket, total::float8 AS total FROM jurnal_daftar WHERE nomor = ${no} LIMIT 5`),
        baris<{ t: string; dibuat: string | null; toko: string; total: number; sisa: number | null }>(sql`SELECT ${TGL("trans_date")}::text AS t, ${ISO("created_at")} AS dibuat, coalesce(customer_name, customer_no, '') AS toko, total_amount AS total, outstanding AS sisa FROM sales_invoice WHERE number = ${no} LIMIT 1`),
        baris<{ dibuat: string; oleh: string }>(sql`SELECT ${ISO("created_at")} AS dibuat, queued_by AS oleh FROM invoice_outbox WHERE accurate_number = ${no} LIMIT 3`),
        baris<{ t: string; nomor: string; metode: string; nilai: number }>(sql`SELECT p.tanggal::text AS t, p.nomor, p.metode, f.invoice_payment::float8 AS nilai FROM kasir_pelunasan_faktur f JOIN kasir_pelunasan p ON p.database_id = f.database_id AND p.pelunasan_id = f.pelunasan_id WHERE f.nomor_faktur = ${no} OR p.nomor = ${no} ORDER BY p.tanggal LIMIT 60`),
        baris<{ t: string; hasil: string; penerima: string | null; alasan: string | null }>(sql`SELECT ${ISO("coalesce(kejadian_pada, masuk_pada)")} AS t, hasil, penerima, alasan FROM kirim_nota WHERE nomor = ${no} AND masuk_pada IS NOT NULL ORDER BY id LIMIT 10`),
        baris<{ t: string; nomor: string; principal: string; nilai: number; sppd: string; bayar: string; transfer: boolean }>(sql`SELECT tanggal::text AS t, nomor, principal, nilai::float8 AS nilai, sppd, bayar_nomor AS bayar, ditransfer AS transfer FROM kas_ajuan WHERE nomor = ${no} OR bayar_nomor = ${no} LIMIT 20`),
        baris<{ t: string; jenis: string; semula: number | null; menjadi: number | null }>(sql`SELECT ${ISO("dilihat_pada")} AS t, jenis, semula::float8 AS semula, menjadi::float8 AS menjadi FROM jurnal_ubah WHERE nomor = ${no} ORDER BY id LIMIT 50`),
        baris<{ t: string; uji: KunciUji; rincian: string }>(sql`SELECT ${ISO("pertama")} AS t, uji, rincian FROM uji_hasil WHERE strpos(kunci, ${no}) > 0 OR strpos(judul, ${no}) > 0 OR strpos(rincian, ${no}) > 0 ORDER BY pertama LIMIT 20`),
        baris<{ t: string; hasil: string; catatan: string; oleh: string; judul: string }>(sql`SELECT ${ISO("b.pada")} AS t, b.hasil, b.catatan, b.oleh_nama AS oleh, p.judul FROM periksa_butir b JOIN periksa p ON p.id = b.periksa_id WHERE b.rujukan = ${no} AND b.hasil <> 'belum' LIMIT 20`),
        baris<{ t: string; nomor: string; judul: string; status: StatusTemuan }>(sql`SELECT ${ISO("t.dibuat_pada")} AS t, t.nomor, t.judul, t.status FROM temuan t WHERE ${terlihat(a)} AND (t.nomor = ${no} OR t.terkait @> ${JSON.stringify([no])}::jsonb OR strpos(upper(t.uraian), ${no}) > 0) LIMIT 20`)]);
    const x: Kejadian[] = [], isi = (pada: string | null | undefined, apa: string, rincian: string, sumber: Kejadian["sumber"]) => { if (pada) x.push({ pada, apa, rincian, sumber }); };
    for (const o of order) isi(o.dibuat, "Order dikirim dari Form Order", o.oleh, "Aplikasi ini");
    for (const j of jurnal) { const nama = JENIS_JURNAL[j.jenis] ?? "Dokumen"; isi(j.dibuat ?? j.t, `${nama} dibuat`, [`bertanggal ${tanggalWita(j.t)}`, rupiah(j.total), j.divisi, j.ket].filter(Boolean).join(", "), "Accurate"); // Accurate menulis jam diubah satu-dua detik sesudah jam dibuat walau dokumennya tidak pernah diubah.
        if (j.diubah && (!j.dibuat || Date.parse(j.diubah) - Date.parse(j.dibuat) >= 60_000)) isi(j.diubah, `${nama} terakhir diubah`, "Accurate hanya menyimpan waktu perubahan terakhir", "Accurate"); }
    if (!jurnal.length) for (const f of faktur) isi(f.dibuat ?? f.t, "Faktur penjualan dibuat", `${f.toko}, ${rupiah(f.total)}`, "Accurate");
    for (const k of kirim) isi(k.t, k.hasil === "terkirim" ? "Barang diterima toko" : "Hasil pengiriman dicatat", [k.penerima && `penerima ${k.penerima}`, k.alasan].filter(Boolean).join(", "), "Aplikasi ini");
    for (const b of bayar) isi(b.t, "Pelunasan", `${b.nomor}, ${rupiah(b.nilai)}`, "Accurate");
    for (const p of ajuan) isi(p.t, "Masuk pengajuan pembayaran", [p.principal, rupiah(p.nilai), p.sppd && `SPPD ${p.sppd}`, p.transfer ? "sudah ditransfer" : "belum ditransfer", p.bayar && `dibukukan ${p.bayar}`].filter(Boolean).join(", "), "Aplikasi ini");
    const UBAH: Record<string, string> = { masuk: "Baru masuk sesudah bulannya ditutup", ubah: "Berubah sesudah bulannya ditutup", pindah: "Pindah tanggal sesudah bulannya ditutup", hapus: "Hilang sesudah bulannya ditutup" };
    for (const u of ubah) isi(u.t, UBAH[u.jenis] ?? u.jenis, [u.semula !== null && `semula ${rupiah(u.semula)}`, u.menjadi !== null && `menjadi ${rupiah(u.menjadi)}`].filter(Boolean).join(", "), "Accurate");
    for (const h of hasil) isi(h.t, `Perlu diperiksa: ${UJI[h.uji]?.nama ?? h.uji}`, h.rincian, "Aplikasi ini");
    for (const b of butir) isi(b.t, b.hasil === "sesuai" ? "Diperiksa, sesuai" : "Diperiksa, tidak sesuai", [b.judul, b.catatan, b.oleh].filter(Boolean).join(", "), "Aplikasi ini");
    for (const t of temuan) isi(t.t, `Masuk temuan ${t.nomor}`, `${t.judul}. ${STATUS_TEMUAN[t.status].label}`, "Aplikasi ini");
    return { q: no, faktur: faktur[0] ?? null, kejadian: x.sort((p, r) => p.pada.localeCompare(r.pada)) };
}

/** Untuk Beranda: temuan yang menunggu akun ini, dan hasil otomatis yang belum diputus (hanya untuk pemeriksa). */
export async function jumlahPeriksa(a: Aktor, hariIni: string): Promise<{ temuan: number; lewat: number; hasil: number }> {
    const { rows } = await isiTemuan(a, hariIni, false), saya = rows.filter((r) => r.giliranSaya);
    return { temuan: saya.length, lewat: saya.filter((r) => r.lewat).length, hasil: a.catat ? (await isiUji(hariIni)).uji.reduce((s, u) => s + u.belum, 0) : 0 };
}
