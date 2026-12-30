/*
 * Tujuan: Alur toko NKA di Postgres (owner Q1154, Q1153, Q1160, Q1162): jaringan toko, gudang pusat dan outletnya, hubungan kode Accurate, urusan kantor pusat, cek outlet, dan peluang listing.
 *   Transaksi hanya dibaca dari hubungan yang sudah disahkan orang lain. Hasil cek outlet dari kunjungan Sales (cek_outlet_kunjungan) ikut dibaca bila kode tokonya sudah disahkan.
 * Caller: app/api/nka/{route,foto/route}.ts. Uji: ./nka-pg.test.ts. Dependensi: ./aturan, db/schema, lib/pelanggan/db (cakupan divisi), lib/form-kontrol/{peluang-db,omzet-barang,saran-stok,gps}, lib/pengiriman/db (pemegangIzin), lib/retur-divisi, lib/pemulihan/jejak.
 * Main Functions: akunNka, daftarAkun, rincianAkun, fakturTitik, peluangListing, pilihanNka, cariBarang, riwayatUrusan, simpanAkun, simpanTitik, ubahTitik, hubungkan, putusHubungan, simpanUrusan, ubahUrusan, simpanCek, fotoCek.
 * Side Effects: INSERT/UPDATE nka_*; INSERT kontrol_audit_log. Tidak memanggil Accurate dan tidak mengubah JKS.
 */
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { db } from "@/lib/db";
import { nkaAkun as NA, nkaCek as NC, nkaHubungan as NH, nkaTitik as NT, nkaUrusan as NU } from "@/db/schema";
import { periksaGps } from "@/lib/form-kontrol/gps";
import { hariTeks } from "@/lib/form-kontrol/omzet-barang";
import { kodeDasar, kunciPrincipal as P } from "@/lib/form-kontrol/peluang-db";
import { periksaCekOutlet, tambahHari } from "@/lib/form-kontrol/saran-stok";
import type { resolveScope } from "@/lib/form-kontrol/scope";
import { polaLike } from "@/lib/order-cabang";
import { IZIN_PEL } from "@/lib/pelanggan/aturan";
import { cabangBoleh, cakupanPelanggan, daftarDivisi } from "@/lib/pelanggan/db";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import { pemegangIzin } from "@/lib/pengiriman/db";
import { divisiRetur } from "@/lib/retur-divisi";
import { haversineM } from "@/lib/supervisor-review/ringkasan";
import { ALASAN_MIN, FOTO, HARI, ID, IZIN_NKA, HUBUNGAN_MAKS, NAMA_MAKS, bandingLama, pantauListing, periksaHubungan, periksaUrusan, teks, type AksiHubungan, type AksiUrusan, type IsianAkun, type IsianTitik, type IsianUrusan, type JenisTitik, type JenisUrusan, type Pantauan, type RingkasAkun, type StatusUrusan } from "./aturan";

type Tolak = { galat: { status: number; error: string } };
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const tolak = (status: number, error: string): Tolak => ({ galat: { status, error } });
const TIDAK_ADA = "Data ini tidak ada lagi. Muat ulang layar.", BERUBAH = "Data ini baru saja diubah orang lain. Muat ulang layar.";
const larik = (x: readonly string[]) => sql`${sql.param([...x])}::text[]`;
const baca = async <T>(q: SQL, x: Pick<typeof db, "execute"> = db): Promise<T[]> => (await x.execute(q)).rows as T[];
const TGL = (k: SQL) => sql`to_char(${k}, 'YYYY-MM-DD')`, JAM = (k: SQL) => sql`to_char(${k} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const VERSI = sql`(extract(epoch FROM u.diubah_pada) * 1000)::bigint::text`;
const sebut = (x: readonly string[]) => `${x.slice(0, 10).join(", ")}${x.length > 10 ? `, dan ${x.length - 10} lagi` : ""}`;

// ---- hak akun
/** `divisi` null = semua. Pengelola dan pengesah bekerja lintas principal; yang hanya melihat atau mengecek terkunci di divisinya. */
export type Akun = { id: string; nama: string; kelola: boolean; sahkan: boolean; cek: boolean; divisi: string[] | null };
export async function akunNka(session: Parameters<typeof resolveScope>[0], izin: ReadonlySet<string>): Promise<Akun | null> {
    const [kelola, sahkan, cek] = [IZIN_NKA.kelola, IZIN_NKA.sahkan, IZIN_NKA.cek].map((k) => izin.has(k));
    if (!kelola && !sahkan && !cek && !izin.has(IZIN_NKA.lihat)) return null;
    const divisi = kelola || sahkan ? null : (await cakupanPelanggan(session, new Set([...izin, IZIN_PEL.lihat]))).divisi;
    return { id: session.user.id, nama: session.user.name ?? session.user.id, kelola, sahkan, cek, divisi };
}
type Divisi = readonly string[] | null;
const dalam = (k: SQL, d: Divisi) => (d === null ? sql`true` : sql`${k} = ANY(${larik(d)})`);
const milik = (k: SQL, akunId: string | null) => (akunId === null ? sql`true` : sql`${k} = ${akunId}::uuid`);

// ---- potongan query
/** Kode pelanggan Accurate (semua divisi) milik titik yang hubungannya sudah disahkan. Satu nomor satu baris: `customerNo` tidak dijamin unik, dan baris kembar menggandakan fakturnya. */
const KODE = (akunId: string | null) => sql`kode AS MATERIALIZED (SELECT DISTINCT ON (c."customerNo") t.akun_id, t.id AS titik_id, c."customerNo" AS no, ${P(sql`coalesce(b.name, c.branch_name)`)} AS divisi FROM nka_hubungan h JOIN nka_titik t ON t.id = h.titik_id AND t.aktif
        JOIN customer c ON upper(${kodeDasar(sql`c."customerNo"`)}) = h.kode_toko LEFT JOIN branch b ON b.id = c.branch_id WHERE h.jenis = 'kode' AND h.status = 'sah' AND ${milik(sql`t.akun_id`, akunId)} ORDER BY c."customerNo", coalesce(c.suspended, false), c.id DESC)`;
/** Semua cek outlet: dari halaman ini, dan dari kunjungan Sales untuk toko yang kodenya sudah disahkan. */
const SEMUA_CEK = (akunId: string | null, d: Divisi) => sql`semua AS (SELECT x.*, t.akun_id FROM (
        SELECT c.id::text AS id, 'cek' AS sumber, c.titik_id, c.principal, c.tanggal, c.isi, c.oleh_nama AS oleh, c.pada FROM nka_cek c
        UNION ALL SELECT k.id, 'kunjungan', h.titik_id, ${P(sql`k.principle`)}, k.tanggal::date, k.isi, coalesce((SELECT s.sales_name FROM sales_profile s WHERE s.sales_code = k.sales_code LIMIT 1), k.sales_code), k.diperbarui_pada
            FROM cek_outlet_kunjungan k JOIN nka_hubungan h ON h.jenis = 'kode' AND h.status = 'sah' AND h.kode_toko = upper(${kodeDasar(sql`k.cust_code`)})) x
        JOIN nka_titik t ON t.id = x.titik_id AND t.aktif AND t.jenis = 'outlet' AND ${milik(sql`t.akun_id`, akunId)} WHERE ${dalam(sql`x.principal`, d)})`;
/** Hasil terakhir tiap butir. "Tidak bisa dicek" tidak dihitung sebagai pemeriksaan, jadi temuan baru beres sesudah hasil berikutnya sesuai. */
const BUTIR = sql`butir AS (SELECT DISTINCT ON (s.titik_id, s.principal, b->>'butir') s.id, s.sumber, s.akun_id, s.titik_id, s.principal, s.tanggal, s.oleh, b->>'butir' AS butir, b->>'hasil' AS hasil, b->>'catatan' AS catatan, coalesce(b->>'fotoUrl', '') <> '' AS berfoto
        FROM semua s CROSS JOIN LATERAL jsonb_array_elements(s.isi) b WHERE b->>'hasil' IN ('sesuai', 'perlu_tindakan') ORDER BY s.titik_id, s.principal, b->>'butir', s.tanggal DESC, s.pada DESC)`;
const JALAN = sql`u.status IN ('dikerjakan', 'menunggu')`;

// ---- daftar jaringan
export type BarisAkun = { id: string; nama: string; pjId: string; pjNama: string } & RingkasAkun;
async function ringkas(akunId: string | null, a: Akun, hariIni: string): Promise<BarisAkun[]> {
    const lama = tambahHari(hariIni, -HARI.cek), d = a.divisi;
    type U = { id: string; urusan: number; urusanLewat: number; kontrakHabis: number };
    const [akun, urusan, cek, beli, listing] = await Promise.all([
        baca<Omit<BarisAkun, "belumCek" | "temuan" | "tanpaFaktur" | "listingBelum" | keyof Omit<U, "id">>>(sql`SELECT k.id::text AS id, k.nama, k.pj_id AS "pjId", k.pj_nama AS "pjNama", count(DISTINCT t.id) FILTER (WHERE t.jenis = 'outlet')::int AS outlet, count(DISTINCT t.id) FILTER (WHERE t.jenis = 'gudang')::int AS gudang,
                count(DISTINCT h.id)::int AS "hubunganMenunggu" FROM nka_akun k LEFT JOIN nka_titik t ON t.akun_id = k.id AND t.aktif LEFT JOIN nka_hubungan h ON h.titik_id = t.id AND h.status = 'menunggu' WHERE ${milik(sql`k.id`, akunId)} GROUP BY k.id ORDER BY k.nama`),
        // Kontrak yang penggantinya sedang diurus atau sudah lebih panjang tidak diingatkan lagi.
        baca<U>(sql`SELECT u.akun_id::text AS id, count(*) FILTER (WHERE ${JALAN})::int AS urusan, count(*) FILTER (WHERE ${JALAN} AND u.batas < ${hariIni}::date)::int AS "urusanLewat",
                count(*) FILTER (WHERE ${HABIS(hariIni)})::int AS "kontrakHabis" FROM nka_urusan u WHERE ${milik(sql`u.akun_id`, akunId)} AND ${dalam(sql`u.principal`, d)} GROUP BY 1`),
        baca<{ id: string; belumCek: number; temuan: number }>(sql`WITH ${SEMUA_CEK(akunId, d)}, ${BUTIR}, per AS (SELECT titik_id, max(tanggal) AS terakhir, count(*) FILTER (WHERE hasil = 'perlu_tindakan') AS temuan FROM butir GROUP BY 1)
            SELECT t.akun_id::text AS id, count(*) FILTER (WHERE p.terakhir IS NULL OR p.terakhir < ${lama}::date)::int AS "belumCek", coalesce(sum(p.temuan), 0)::int AS temuan FROM nka_titik t LEFT JOIN per p ON p.titik_id = t.id
            WHERE t.aktif AND t.jenis = 'outlet' AND ${milik(sql`t.akun_id`, akunId)} GROUP BY 1`),
        baca<{ id: string; tanpaFaktur: number }>(sql`WITH ${KODE(akunId)}, per AS (SELECT k.akun_id, k.titik_id, max(o.tanggal) AS terakhir FROM kode k JOIN omzet_barang_hari o ON o.customer_no = k.no WHERE o.dpp > 0 AND ${cabangBoleh(sql`o.cabang`, d)} GROUP BY 1, 2)
            SELECT akun_id::text AS id, count(*) FILTER (WHERE terakhir < ${tambahHari(hariIni, -HARI.tanpaFaktur)}::date)::int AS "tanpaFaktur" FROM per GROUP BY 1`),
        baca<{ id: string; listingBelum: number }>(sql`WITH ${KODE(akunId)} SELECT u.akun_id::text AS id, count(*)::int AS "listingBelum" FROM nka_urusan u CROSS JOIN LATERAL unnest(u.barang) b WHERE u.jenis = 'listing' AND u.status = 'disetujui' AND u.putus_tanggal < ${tambahHari(hariIni, -30)}::date
                AND ${milik(sql`u.akun_id`, akunId)} AND ${dalam(sql`u.principal`, d)} AND EXISTS (SELECT 1 FROM kode k WHERE k.akun_id = u.akun_id)
                AND NOT EXISTS (SELECT 1 FROM kode k JOIN omzet_barang_hari o ON o.customer_no = k.no WHERE k.akun_id = u.akun_id AND o.item_no = b AND o.dpp > 0 AND o.tanggal >= u.putus_tanggal) GROUP BY 1`),
    ]);
    const cari = <T extends { id: string }>(x: T[], id: string) => x.find((v) => v.id === id);
    return akun.map((k) => { const u = cari(urusan, k.id), c = cari(cek, k.id); return { ...k, urusan: u?.urusan ?? 0, urusanLewat: u?.urusanLewat ?? 0, kontrakHabis: u?.kontrakHabis ?? 0, belumCek: c?.belumCek ?? 0, temuan: c?.temuan ?? 0, tanpaFaktur: cari(beli, k.id)?.tanpaFaktur ?? 0, listingBelum: cari(listing, k.id)?.listingBelum ?? 0 }; });
}
const HABIS = (hariIni: string) => sql`(u.jenis = 'kontrak' AND u.status = 'disetujui' AND u.berlaku_sampai <= ${tambahHari(hariIni, HARI.kontrak)}::date AND NOT EXISTS (SELECT 1 FROM nka_urusan b WHERE b.akun_id = u.akun_id AND b.jenis = 'kontrak' AND b.principal = u.principal AND b.id <> u.id
        AND (b.status IN ('dikerjakan', 'menunggu') OR (b.status = 'disetujui' AND b.berlaku_sampai > u.berlaku_sampai))))`;
/** Hasil kerja bulan ini per orang: outlet dinilai dari pemeriksaan, kantor pusat dari urusan yang selesai (Q1154). */
export type Kerja = { nama: string; outlet: number; temuan: number; disetujui: number; ditolak: number };
export async function daftarAkun(a: Akun, hariIni: string): Promise<{ rows: BarisAkun[]; kerja: Kerja[]; belum: number }> {
    if (a.divisi?.length === 0) return { rows: [], kerja: [], belum: 0 };
    const awal = `${hariIni.slice(0, 7)}-01`, atur = a.kelola || a.sahkan;
    const [rows, kerja, belum] = await Promise.all([
        ringkas(null, a, hariIni),
        !atur ? [] : baca<Kerja>(sql`WITH ${SEMUA_CEK(null, null)} SELECT nama, sum(outlet)::int AS outlet, sum(temuan)::int AS temuan, sum(disetujui)::int AS disetujui, sum(ditolak)::int AS ditolak FROM (
                SELECT s.oleh AS nama, count(DISTINCT (s.titik_id, s.tanggal)) AS outlet, sum((SELECT count(*) FROM jsonb_array_elements(s.isi) b WHERE b->>'hasil' = 'perlu_tindakan')) AS temuan, 0 AS disetujui, 0 AS ditolak
                    FROM semua s WHERE s.tanggal BETWEEN ${awal}::date AND ${hariIni}::date AND EXISTS (SELECT 1 FROM jsonb_array_elements(s.isi) b WHERE b->>'hasil' IN ('sesuai', 'perlu_tindakan')) GROUP BY 1
                UNION ALL SELECT pj_nama, 0, 0, count(*) FILTER (WHERE status = 'disetujui'), count(*) FILTER (WHERE status = 'ditolak') FROM nka_urusan WHERE status IN ('disetujui', 'ditolak') AND putus_tanggal BETWEEN ${awal}::date AND ${hariIni}::date GROUP BY 1) x
            GROUP BY 1 ORDER BY 1`),
        a.kelola ? kodeBelum() : [],
    ]);
    return { rows, kerja, belum: belum.length };
}

// ---- satu jaringan
export type Hubungan = { id: string; status: "menunggu" | "sah"; label: string; /** nama dan alamat di Accurate, untuk dicocokkan pengesah */ ket: string; dibuatNama: string; /** yang mengganti nama titiknya sesudah dihubungkan */ gantiNama: string | null; milikSaya: boolean };
export type Beli = { titikId: string; faktur: number; nilai: number; retur: number; nilaiRetur: number; terakhir: string | null; so: number; soDari: string | null; menunggu: number; diterima: number; sebagian: number; gagal: number };
/** Dua cek terakhir satu outlet berjarak lebih dari ini = lokasinya ditandai berpindah. Lepas dari radius check-in Sales. */
const LOMPAT_M = 100;
export type Titik = { id: string; jenis: JenisTitik; nama: string; alamat: string; aktif: boolean; kode: Hubungan | null; gudang: (Hubungan & { gudangId: string }) | null; beli: Beli | null; cekTerakhir: string | null; cekOleh: string | null; /** jauhnya lokasi dua cek terakhir, bila lebih dari LOMPAT_M */ lompatM: number | null };
export type ButirCek = { id: string; sumber: "cek" | "kunjungan"; titikId: string; principal: string; tanggal: string; oleh: string; butir: string; hasil: "sesuai" | "perlu_tindakan"; catatan: string | null; berfoto: boolean };
export type Urusan = { id: string; jenis: JenisUrusan; principal: string; judul: string; pjId: string; pjNama: string; batas: string; status: StatusUrusan; catatan: string; dokumen: string; putusTanggal: string | null; berlakuSampai: string | null; habis: boolean; dibuatNama: string; dibuatPada: string; versi: string; barang: { kode: string; nama: string; pantau: Pantauan | null }[] };
export type RincianAkun = { akun: BarisAkun; titik: Titik[]; cek: ButirCek[]; urusan: Urusan[] };

export async function rincianAkun(id: string, a: Akun, hariIni: string): Promise<Tolak | RincianAkun> {
    const [akun] = a.divisi?.length === 0 ? [] : await ringkas(id, a, hariIni);
    if (!akun) return tolak(404, "Jaringan toko tidak ditemukan.");
    const d = a.divisi, awal = `${hariIni.slice(0, 7)}-01`, bulan = hariTeks(awal, hariIni), DIV = P(sql`coalesce(nullif(btrim(i.cabang_faktur), ''), k.divisi)`);
    const hub = (h: SQL, label: SQL, ket: SQL) => sql`CASE WHEN ${h}.id IS NOT NULL THEN jsonb_build_object('id', ${h}.id, 'status', ${h}.status, 'label', ${label}, 'ket', ${ket}, 'gudangId', ${h}.gudang_id, 'dibuatNama', ${h}.dibuat_nama, 'gantiNama', ${h}.ganti_nama, 'milikSaya', ${a.id} IN (${h}.dibuat_id, coalesce(${h}.ganti_id, ''))) END`;
    type B = Partial<Beli> & { titikId: string };
    const [titik, cek, lokasi, urusan, faktur, retur, so, kirim, terakhir, pantau] = await Promise.all([
        baca<Omit<Titik, "beli" | "cekTerakhir" | "cekOleh" | "lompatM">>(sql`SELECT t.id::text AS id, t.jenis, t.nama, t.alamat, t.aktif, ${hub(sql`k`, sql`k.kode_toko`, sql`(SELECT concat_ws(', ', min(btrim(c.name)), nullif(min(btrim(c.alamat)), '')) FROM customer c WHERE upper(${kodeDasar(sql`c."customerNo"`)}) = k.kode_toko)`)} AS kode, ${hub(sql`g`, sql`(SELECT x.nama FROM nka_titik x WHERE x.id = g.gudang_id)`, sql`''`)} AS gudang FROM nka_titik t
            LEFT JOIN nka_hubungan k ON k.titik_id = t.id AND k.jenis = 'kode' AND k.status IN ('menunggu', 'sah') LEFT JOIN nka_hubungan g ON g.titik_id = t.id AND g.jenis = 'gudang' AND g.status IN ('menunggu', 'sah') WHERE t.akun_id = ${id}::uuid ORDER BY t.aktif DESC, t.jenis, t.nama`),
        baca<ButirCek>(sql`WITH ${SEMUA_CEK(id, d)}, ${BUTIR} SELECT id, sumber, titik_id::text AS "titikId", principal, ${TGL(sql`tanggal`)} AS tanggal, oleh, butir, hasil, catatan, berfoto FROM butir ORDER BY tanggal DESC, principal`),
        baca<{ titikId: string; lat: number; lng: number; n: number }>(sql`SELECT * FROM (SELECT c.titik_id::text AS "titikId", c.lat, c.lng, row_number() OVER (PARTITION BY c.titik_id ORDER BY c.pada DESC)::int AS n FROM nka_cek c JOIN nka_titik t ON t.id = c.titik_id WHERE t.akun_id = ${id}::uuid AND ${dalam(sql`c.principal`, d)}) x WHERE n <= 2`),
        baca<Omit<Urusan, "barang"> & { barang: string[] }>(sql`SELECT u.id::text AS id, u.jenis, u.principal, u.judul, u.barang, u.pj_id AS "pjId", u.pj_nama AS "pjNama", ${TGL(sql`u.batas`)} AS batas, u.status, u.catatan, u.dokumen, ${TGL(sql`u.putus_tanggal`)} AS "putusTanggal", ${TGL(sql`u.berlaku_sampai`)} AS "berlakuSampai",
                ${HABIS(hariIni)} AS habis, u.dibuat_nama AS "dibuatNama", ${JAM(sql`u.dibuat_pada`)} AS "dibuatPada", ${VERSI} AS versi FROM nka_urusan u WHERE u.akun_id = ${id}::uuid AND ${dalam(sql`u.principal`, d)} ORDER BY (${JALAN}) DESC, CASE WHEN ${JALAN} THEN u.batas END, u.putus_tanggal DESC, u.id LIMIT 300`),
        baca<B>(sql`WITH ${KODE(id)} SELECT k.titik_id::text AS "titikId", count(*)::int AS faktur, coalesce(sum(i.total_amount), 0)::float8 AS nilai FROM kode k JOIN sales_invoice i ON i.customer_no = k.no WHERE i.trans_date = ANY(${bulan}) AND i.number LIKE 'INV%' AND ${dalam(DIV, d)} GROUP BY 1`),
        // Retur dikunci menurut divisi returnya sendiri, bukan divisi kode tokonya.
        baca<B>(sql`WITH ${KODE(id)} SELECT k.titik_id::text AS "titikId", count(*)::int AS retur, coalesce(sum(r.total_amount), 0)::float8 AS "nilaiRetur" FROM kode k JOIN sales_return r ON r.customer_no = k.no WHERE r.trans_date = ANY(${bulan}) AND r.number NOT LIKE 'RSJ%' AND ${dalam(divisiRetur(sql`r.number`), d)} GROUP BY 1`),
        baca<B>(sql`WITH ${KODE(id)} SELECT k.titik_id::text AS "titikId", count(DISTINCT s.so_id)::int AS so, ${TGL(sql`min(s.tanggal)`)} AS "soDari" FROM kode k JOIN stok_so s ON s.customer_no = k.no WHERE s.sisa > 0 AND ${dalam(sql`k.divisi`, d)} GROUP BY 1`),
        baca<B>(sql`WITH ${KODE(id)} SELECT k.titik_id::text AS "titikId", count(*) FILTER (WHERE n.hasil = 'menunggu')::int AS menunggu, count(*) FILTER (WHERE n.hasil = 'diterima')::int AS diterima, count(*) FILTER (WHERE n.hasil = 'sebagian')::int AS sebagian, count(*) FILTER (WHERE n.hasil = 'gagal')::int AS gagal
            FROM kode k JOIN kirim_nota n ON n.customer_no = k.no WHERE n.aktif AND n.tanggal_faktur >= ${awal}::date AND ${dalam(P(sql`n.divisi`), d)} GROUP BY 1`),
        baca<B>(sql`WITH ${KODE(id)} SELECT k.titik_id::text AS "titikId", ${TGL(sql`max(o.tanggal)`)} AS terakhir FROM kode k JOIN omzet_barang_hari o ON o.customer_no = k.no WHERE o.dpp > 0 AND ${cabangBoleh(sql`o.cabang`, d)} GROUP BY 1`),
        baca<{ id: string; kode: string; beli: string[] }>(sql`WITH ${KODE(id)} SELECT u.id::text AS id, o.item_no AS kode, (array_agg(DISTINCT ${TGL(sql`o.tanggal`)}))[1:2] AS beli FROM nka_urusan u JOIN kode k ON k.akun_id = u.akun_id JOIN omzet_barang_hari o ON o.customer_no = k.no AND o.item_no = ANY(u.barang) AND o.tanggal >= u.putus_tanggal
            WHERE u.jenis = 'listing' AND u.status = 'disetujui' AND ${dalam(sql`u.principal`, d)} AND o.dpp > 0 GROUP BY 1, 2`),
    ]);
    const nama = new Map((await namaBarang(urusan.flatMap((u) => u.barang))).map((b) => [b.kode, b.nama]));
    const adaKode = titik.some((t) => t.aktif && t.kode?.status === "sah"), nol = { faktur: 0, nilai: 0, retur: 0, nilaiRetur: 0, terakhir: null, so: 0, soDari: null, menunggu: 0, diterima: 0, sebagian: 0, gagal: 0 };
    return { akun, cek,
        titik: titik.map((t) => {
            const c = cek.find((x) => x.titikId === t.id), [l1, l2] = [1, 2].map((n) => lokasi.find((x) => x.titikId === t.id && x.n === n)), jauh = l1 && l2 ? Math.round(haversineM(l1, l2)) : 0;
            return { ...t, cekTerakhir: c?.tanggal ?? null, cekOleh: c?.oleh ?? null, lompatM: jauh > LOMPAT_M ? jauh : null, beli: t.aktif && t.kode?.status === "sah" ? Object.assign({ ...nol, titikId: t.id }, ...[faktur, retur, so, kirim, terakhir].map((x) => x.find((v) => v.titikId === t.id) ?? {})) as Beli : null };
        }),
        urusan: urusan.map((u) => ({ ...u, barang: u.barang.map((kode) => ({ kode, nama: nama.get(kode) ?? kode, pantau: u.status === "disetujui" && adaKode ? pantauListing(u.putusTanggal!, pantau.find((p) => p.id === u.id && p.kode === kode)?.beli ?? [], hariIni) : null })) })) };
}
const namaBarang = async (kode: readonly string[]) => (kode.length === 0 ? [] : baca<{ kode: string; nama: string }>(sql`SELECT no AS kode, name AS nama FROM item WHERE no = ANY(${larik([...new Set(kode)])})`));

/** Faktur 60 hari terakhir satu titik. Nomor PO tiap jaringan ditulis di keterangan faktur dengan bentuk berbeda, jadi ditampilkan apa adanya. */
export type FakturNka = { nomor: string; tanggal: string; principal: string; nilai: number; keterangan: string; kirim: "menunggu" | "diterima" | "sebagian" | "gagal" | null };
export const fakturTitik = (titikId: string, a: Akun, hariIni: string) => baca<FakturNka>(sql`WITH ${KODE(null)} SELECT i.number AS nomor, ${TGL(sql`to_date(i.trans_date, 'DD/MM/YYYY')`)} AS tanggal, ${P(sql`coalesce(nullif(btrim(i.cabang_faktur), ''), k.divisi)`)} AS principal, coalesce(i.total_amount, 0)::float8 AS nilai,
        left(btrim(coalesce((CASE jsonb_typeof(i.raw_data) WHEN 'string' THEN (i.raw_data #>> '{}')::jsonb ELSE i.raw_data END)->>'description', '')), 160) AS keterangan, (SELECT n.hasil FROM kirim_nota n WHERE n.faktur_id = i.id AND n.aktif LIMIT 1) AS kirim
    FROM kode k JOIN sales_invoice i ON i.customer_no = k.no WHERE k.titik_id = ${titikId}::uuid AND i.number LIKE 'INV%' AND i.trans_date = ANY(${hariTeks(tambahHari(hariIni, -60), hariIni)}) AND ${dalam(P(sql`coalesce(nullif(btrim(i.cabang_faktur), ''), k.divisi)`), a.divisi)}
    ORDER BY to_date(i.trans_date, 'DD/MM/YYYY') DESC, i.id DESC LIMIT 50`);

// ---- peluang listing untuk BD (Q1154, Q1160)
export type Peluang = { kode: string; nama: string; principal: string; jaringan: number; terakhir: string; kosong: boolean };
/** Barang yang dibeli sedikitnya dua jaringan lain 90 hari terakhir, tetapi belum pernah dibeli jaringan ini selama data penjualan tersimpan. */
export async function peluangListing(akunId: string, a: Akun, hariIni: string): Promise<{ sejak: string | null; siap: boolean; rows: Peluang[] }> {
    const [[data], rows] = await Promise.all([
        baca<{ sejak: string | null; siap: boolean }>(sql`SELECT (SELECT ${TGL(sql`min(tanggal)`)} FROM omzet_hari_status) AS sejak, EXISTS (SELECT 1 FROM nka_hubungan h JOIN nka_titik t ON t.id = h.titik_id AND t.aktif WHERE t.akun_id = ${akunId}::uuid AND h.jenis = 'kode' AND h.status = 'sah') AS siap`),
        baca<Peluang>(sql`WITH ${KODE(null)}, punya AS (SELECT DISTINCT o.item_no FROM kode k JOIN omzet_barang_hari o ON o.customer_no = k.no WHERE k.akun_id = ${akunId}::uuid AND o.dpp > 0
                UNION SELECT unnest(barang) FROM nka_urusan WHERE akun_id = ${akunId}::uuid AND jenis = 'listing' AND status IN ('dikerjakan', 'menunggu', 'disetujui'))
            SELECT o.item_no AS kode, max(i.name) AS nama, ${P(sql`o.cabang`)} AS principal, count(DISTINCT k.akun_id)::int AS jaringan, ${TGL(sql`max(o.tanggal)`)} AS terakhir, coalesce(max(i.quantity), 1) <= 0 AS kosong
            FROM kode k JOIN omzet_barang_hari o ON o.customer_no = k.no JOIN item i ON i.no = o.item_no AND NOT i.suspended WHERE k.akun_id <> ${akunId}::uuid AND o.dpp > 0 AND o.tanggal > ${tambahHari(hariIni, -HARI.pantau)}::date AND ${cabangBoleh(sql`o.cabang`, a.divisi)}
                AND NOT EXISTS (SELECT 1 FROM punya p WHERE p.item_no = o.item_no) GROUP BY 1, 3 HAVING count(DISTINCT k.akun_id) >= 2 ORDER BY 4 DESC, sum(o.dpp) DESC, 1 LIMIT 1000`),
    ]);
    return { ...data, rows: data.siap ? rows : [] };
}

// ---- pilihan isian
/** Kode NKA di Accurate yang belum dihubungkan. Satu toko punya beberapa kode divisi; yang dihubungkan kode tanpa akhiran divisinya. */
const kodeBelum = (x?: Tx) => baca<{ kode: string; nama: string; alamat: string }>(sql`SELECT upper(${kodeDasar(sql`c."customerNo"`)}) AS kode, min(btrim(c.name)) AS nama, coalesce(min(btrim(c.alamat)), '') AS alamat FROM customer c WHERE upper(btrim(c.category_name)) = 'NKA' AND NOT coalesce(c.suspended, false)
        AND NOT EXISTS (SELECT 1 FROM nka_hubungan h WHERE h.jenis = 'kode' AND h.status IN ('menunggu', 'sah') AND h.kode_toko = upper(${kodeDasar(sql`c."customerNo"`)})) GROUP BY 1 ORDER BY 2, 1`, x);
export const pilihanNka = async () => { const [principal, pj, kode] = await Promise.all([daftarDivisi({ divisi: null, kode: null }), pemegangIzin(IZIN_NKA.kelola), kodeBelum()]); return { principal, pj, kode }; };
export const cariBarang = (principal: string, cari: string) => baca<{ kode: string; nama: string }>(sql`SELECT i.no AS kode, i.name AS nama FROM item i JOIN branch b ON b.id = i.branch_id WHERE NOT i.suspended AND ${P(sql`b.name`)} = ${principal} AND (i.name ILIKE ${polaLike(cari)} OR i.no ILIKE ${polaLike(cari)}) ORDER BY i.name, i.no LIMIT 30`);
const pjSah = async (id: string) => (await pemegangIzin(IZIN_NKA.kelola)).find((x) => x.id === id) ?? null;
const PJ_SALAH = "Penanggung jawab harus akun yang diberi izin mengelola NKA.";

export type Riwayat = { id: string; aksi: string; nama: string; pada: string; isi: Record<string, unknown> };
export async function riwayatUrusan(id: string, a: Akun): Promise<Tolak | { riwayat: Riwayat[] }> {
    const [u] = await baca(sql`SELECT 1 FROM nka_urusan u WHERE u.id = ${id}::uuid AND ${dalam(sql`u.principal`, a.divisi)}`);
    return u ? { riwayat: await baca<Riwayat>(sql`SELECT id, action AS aksi, actor_name AS nama, to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS pada, payload AS isi FROM kontrol_audit_log WHERE entity = 'nka_urusan' AND entity_id = ${id} ORDER BY created_at DESC, id LIMIT 100`) } : tolak(404, TIDAK_ADA);
}

// ---- tulis: jaringan, gudang, outlet
const kunciAkun = (tx: Tx, id: string) => tx.select().from(NA).where(eq(NA.id, id)).for("update").then((x) => x[0]);
/** Menyimpan jaringan baru, atau mengubah nama dan penanggung jawab yang sudah ada. */
export async function simpanAkun(isi: IsianAkun, semula: unknown, a: Akun, kini = new Date()): Promise<Tolak | { id: string }> {
    const pj = await pjSah(isi.pjId);
    if (!pj) return tolak(400, PJ_SALAH);
    return db.transaction(async (tx): Promise<Tolak | { id: string }> => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('nka_akun'))`);
        const [kembar] = await tx.select({ id: NA.id }).from(NA).where(sql`upper(${NA.nama}) = ${isi.nama} AND ${NA.id} <> ${isi.id}::uuid`), lama = await kunciAkun(tx, isi.id);
        if (kembar) return tolak(409, `Jaringan ${isi.nama} sudah terdaftar.`);
        const banding = lama && bandingLama({ nama: lama.nama, pjId: lama.pjId }, { nama: isi.nama, pjId: isi.pjId }, semula);
        if (banding === "sama") return { id: isi.id };
        if (banding === "berubah") return tolak(409, semula || lama?.dibuatId !== a.id ? BERUBAH : `Jaringan ini sudah tersimpan dengan nama ${lama.nama}. Tutup isian ini, lalu ubah dari daftarnya.`);
        if (lama) await tx.update(NA).set({ nama: isi.nama, pjId: pj.id, pjNama: pj.nama }).where(eq(NA.id, isi.id));
        else await tx.insert(NA).values({ id: isi.id, nama: isi.nama, pjId: pj.id, pjNama: pj.nama, dibuatId: a.id, dibuatNama: a.nama, dibuatPada: kini });
        await tulisJejak(tx, "nka_akun", isi.id, lama ? "diubah" : "dibuat", a, { nama: isi.nama, pj: pj.nama });
        return { id: isi.id };
    });
}
/** Baris gudangnya dikunci, supaya gudang yang sedang ditutup orang lain tidak ikut dihubungkan. */
const gudangSah = async (tx: Tx, id: string, akunId: string) => (await tx.select({ nama: NT.nama }).from(NT).where(and(eq(NT.id, id), eq(NT.akunId, akunId), eq(NT.jenis, "gudang"), eq(NT.aktif, true))).for("share"))[0];
async function hubungkanTx(tx: Tx, titikId: string, akunId: string, isi: { kodeToko: string } | { gudangId: string }, a: Akun, kini: Date): Promise<Tolak | null> {
    if ("kodeToko" in isi) {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('nka_kode:' || ${isi.kodeToko}))`);
        if (!(await kodeBelum(tx)).some((k) => k.kode === isi.kodeToko)) return tolak(409, `Kode ${isi.kodeToko} tidak ada di daftar NKA Accurate, atau sudah dihubungkan.`);
    } else if (!await gudangSah(tx, isi.gudangId, akunId)) return tolak(409, "Gudang pemasok itu tidak ada lagi di jaringan ini.");
    const baru = { id: randomUUID(), titikId, jenis: "kodeToko" in isi ? "kode" as const : "gudang" as const, ...isi, dibuatId: a.id, dibuatNama: a.nama, dibuatPada: kini };
    await tx.insert(NH).values(baru);
    await tulisJejak(tx, "nka_hubungan", baru.id, "dibuat", a, { titikId, ...isi });
    return null;
}
/** Membatalkan seluruh transaksi sambil membawa jawabannya keluar. */
class Batal extends Error { constructor(readonly jawab: Tolak) { super(jawab.galat.error); } }
const jalankan = <T>(f: (tx: Tx) => Promise<Tolak | T>) => db.transaction(async (tx) => { const h = await f(tx); if (h && typeof h === "object" && "galat" in h) throw new Batal(h as Tolak); return h as T; }).catch((e): Tolak => { if (e instanceof Batal) return e.jawab; throw e; });
const hubunganHidup = (tx: Tx, titikIds: string[]) => tx.select().from(NH).where(and(inArray(NH.titikId, titikIds), inArray(NH.status, ["menunggu", "sah"])));
export const simpanTitik = (isi: IsianTitik, a: Akun, kini = new Date()) => jalankan(async (tx): Promise<Tolak | { jumlah: number }> => {
    if (!await kunciAkun(tx, isi.akunId)) return tolak(404, TIDAK_ADA);
    const ada = await tx.select().from(NT).where(inArray(NT.id, isi.titik.map((t) => t.id)));
    if (ada.length) { // kirim ulang: hanya dijawab tersimpan bila seluruh isinya memang sama
        const hub = await hubunganHidup(tx, ada.map((x) => x.id)), kode = (id: string, j: string) => { const h = hub.find((x) => x.titikId === id && x.jenis === j); return h?.kodeToko ?? h?.gudangId ?? ""; };
        const sama = ada.length === isi.titik.length && ada.every((x) => x.dibuatId === a.id && x.akunId === isi.akunId && x.jenis === isi.jenis && isi.titik.some((t) => t.id === x.id && t.nama === x.nama && t.alamat === x.alamat) && kode(x.id, "kode") === isi.kodeToko && kode(x.id, "gudang") === isi.gudangId);
        return sama ? { jumlah: ada.length } : tolak(409, `Sudah tersimpan sebelumnya dengan isi yang berbeda: ${sebut(ada.map((x) => x.nama))}. Muat ulang layar, lalu ubah dari daftarnya.`);
    }
    const kembar = await tx.select({ nama: NT.nama }).from(NT).where(and(eq(NT.akunId, isi.akunId), eq(NT.aktif, true), inArray(sql`upper(${NT.nama})`, isi.titik.map((t) => t.nama))));
    if (kembar.length) return tolak(409, `Sudah terdaftar di jaringan ini: ${sebut(kembar.map((x) => x.nama))}.`);
    await tx.insert(NT).values(isi.titik.map((t) => ({ ...t, akunId: isi.akunId, jenis: isi.jenis, dibuatId: a.id, dibuatNama: a.nama, dibuatPada: kini })));
    for (const t of isi.titik) for (const h of [...(isi.kodeToko ? [{ kodeToko: isi.kodeToko }] : []), ...(isi.gudangId ? [{ gudangId: isi.gudangId }] : [])]) { const g = await hubungkanTx(tx, t.id, isi.akunId, h, a, kini); if (g) return g; }
    await tulisJejak(tx, "nka_akun", isi.akunId, "titik_ditambah", a, { jenis: isi.jenis, nama: isi.titik.map((t) => t.nama) });
    return { jumlah: isi.titik.length };
});
/**
 * Mengubah nama dan alamat, atau menutup titik. Menutup juga melepas hubungan datanya, supaya kodenya bisa dipakai lagi.
 * Yang disahkan adalah kecocokan namanya, jadi nama baru = hubungannya diajukan lagi, dan diperiksa selain penghubungnya dan yang mengganti namanya.
 */
export const ubahTitik = (id: string, v: { nama: unknown; alamat: unknown; semula: unknown; tutup: boolean; alasan: unknown }, a: Akun, kini = new Date()) => jalankan(async (tx): Promise<Tolak | { id: string }> => {
    const [t] = await tx.select().from(NT).where(eq(NT.id, id)).for("update"), alasan = teks(v.alasan), nama = teks(v.nama, NAMA_MAKS).toUpperCase(), alamat = teks(v.alamat, 300);
    if (!t?.aktif) return tolak(409, TIDAK_ADA);
    if (v.tutup) {
        if (alasan.length < ALASAN_MIN) return tolak(400, `Tulis alasannya, minimal ${ALASAN_MIN} huruf.`);
        await tx.update(NT).set({ aktif: false }).where(eq(NT.id, id));
        // Dikunci berurutan id seperti putusHubungan, supaya mengesahkan banyak sekaligus tidak saling menunggu dengan penutupan ini.
        await tx.select({ id: NH.id }).from(NH).where(and(sql`(${NH.titikId} = ${id}::uuid OR ${NH.gudangId} = ${id}::uuid)`, inArray(NH.status, ["menunggu", "sah"]))).orderBy(NH.id).for("update");
        await tx.update(NH).set({ status: "dilepas", alasan: `Ditutup: ${alasan}`, diputusId: a.id, diputusNama: a.nama, diputusPada: kini }).where(and(sql`(${NH.titikId} = ${id}::uuid OR ${NH.gudangId} = ${id}::uuid)`, inArray(NH.status, ["menunggu", "sah"])));
    } else {
        if (nama.length < 3) return tolak(400, "Tiap nama minimal 3 huruf.");
        if ((await tx.select({ id: NT.id }).from(NT).where(sql`${NT.akunId} = ${t.akunId}::uuid AND upper(${NT.nama}) = ${nama} AND ${NT.id} <> ${id}::uuid AND ${NT.aktif}`)).length) return tolak(409, `Sudah terdaftar di jaringan ini: ${nama}.`);
        const banding = bandingLama({ nama: t.nama, alamat: t.alamat }, { nama, alamat }, v.semula);
        if (banding === "sama") return { id };
        if (banding === "berubah") return tolak(409, BERUBAH);
        await tx.update(NT).set({ nama, alamat }).where(eq(NT.id, id));
        // Gudang pemasoknya dikunci dulu, sama urutannya dengan yang menutup gudang; terbalik = saling menunggu.
        const pemasok = nama === t.nama ? [] : (await hubunganHidup(tx, [id])).flatMap((h) => h.gudangId ?? []);
        if (pemasok.length) await tx.select({ id: NT.id }).from(NT).where(inArray(NT.id, pemasok)).for("share");
        const lama = nama === t.nama ? [] : await tx.update(NH).set({ status: "dilepas", alasan: `Nama diganti menjadi ${nama}`, diputusId: a.id, diputusNama: a.nama, diputusPada: kini }).where(and(eq(NH.titikId, id), inArray(NH.status, ["menunggu", "sah"]))).returning();
        for (const h of lama) { const baru = { id: randomUUID(), titikId: id, jenis: h.jenis, kodeToko: h.kodeToko, gudangId: h.gudangId, dibuatId: h.dibuatId, dibuatNama: h.dibuatNama, dibuatPada: kini, gantiId: a.id, gantiNama: a.nama }; await tx.insert(NH).values(baru); await tulisJejak(tx, "nka_hubungan", baru.id, "dibuat", a, { titikId: id, kodeToko: h.kodeToko, gudangId: h.gudangId, pengganti: h.id }); }
    }
    await tulisJejak(tx, "nka_titik", id, v.tutup ? "ditutup" : "diubah", a, v.tutup ? { alasan } : { dari: { nama: t.nama, alamat: t.alamat }, nama, alamat });
    return { id };
});
export const hubungkan = (titikId: string, isi: { kodeToko: string } | { gudangId: string }, a: Akun, kini = new Date()) => jalankan(async (tx): Promise<Tolak | { id: string }> => {
    const [t] = await tx.select().from(NT).where(eq(NT.id, titikId)).for("update"), jenis = "kodeToko" in isi ? "kode" : "gudang";
    if (!t?.aktif) return tolak(409, TIDAK_ADA);
    if (jenis === "gudang" && t.jenis !== "outlet") return tolak(400, "Gudang pemasok hanya diisi untuk outlet.");
    if ((await tx.select({ id: NH.id }).from(NH).where(and(eq(NH.titikId, titikId), eq(NH.jenis, jenis), inArray(NH.status, ["menunggu", "sah"])))).length) return tolak(409, "Sudah ada hubungannya. Lepas dulu yang lama.");
    return await hubungkanTx(tx, titikId, t.akunId, isi, a, kini) ?? { id: titikId };
});
/** Semua diputuskan atau tidak satu pun, supaya daftar yang dilihat di layar sama dengan yang tersimpan. */
export const putusHubungan = (ids: readonly string[], aksi: AksiHubungan, sebab: unknown, a: Akun, kini = new Date()) => jalankan(async (tx): Promise<Tolak | { jumlah: number }> => {
    const alasan = teks(sebab), unik = [...new Set(ids)];
    if (unik.length > HUBUNGAN_MAKS) return tolak(400, `Paling banyak ${HUBUNGAN_MAKS} hubungan sekali simpan.`);
    const rows = unik.length ? await tx.select().from(NH).where(inArray(NH.id, unik)).orderBy(NH.id).for("update") : [];
    if (rows.length === 0 || rows.length !== unik.length) return tolak(404, TIDAK_ADA);
    for (const h of rows) { const salah = periksaHubungan(h, aksi, alasan, a); if (salah) return { galat: salah }; }
    await tx.update(NH).set({ status: aksi === "sahkan" ? "sah" : aksi === "tolak" ? "ditolak" : "dilepas", alasan, diputusId: a.id, diputusNama: a.nama, diputusPada: kini }).where(inArray(NH.id, unik));
    for (const h of rows) await tulisJejak(tx, "nka_hubungan", h.id, aksi, a, { titikId: h.titikId, kodeToko: h.kodeToko, gudangId: h.gudangId, semula: h.status, alasan });
    return { jumlah: rows.length };
});

// ---- tulis: urusan
export async function simpanUrusan(isi: IsianUrusan, a: Akun, kini = new Date()): Promise<Tolak | { id: string }> {
    const [pj, principal, barang] = await Promise.all([pjSah(isi.pjId), daftarDivisi({ divisi: null, kode: null }), namaBarang(isi.barang)]);
    if (!pj) return tolak(400, PJ_SALAH);
    if (isi.principal && !principal.includes(isi.principal)) return tolak(400, "Principal itu tidak ada di daftar.");
    if (barang.length !== isi.barang.length) return tolak(400, `Barang tidak ada di Accurate: ${sebut(isi.barang.filter((k) => !barang.some((b) => b.kode === k)))}.`);
    return jalankan(async (tx): Promise<Tolak | { id: string }> => {
        if (!await kunciAkun(tx, isi.akunId)) return tolak(404, TIDAK_ADA);
        const baru = await tx.insert(NU).values({ ...isi, pjNama: pj.nama, dibuatId: a.id, dibuatNama: a.nama, dibuatPada: kini, diubahPada: kini }).onConflictDoNothing({ target: NU.id }).returning({ id: NU.id });
        if (baru.length) await tulisJejak(tx, "nka_urusan", isi.id, "dibuat", a, { judul: isi.judul, pj: pj.nama, batas: isi.batas });
        else { const [ada] = await tx.select().from(NU).where(eq(NU.id, isi.id)); if (ada?.dibuatId !== a.id || !(Object.keys(isi) as (keyof IsianUrusan)[]).every((k) => isDeepStrictEqual(ada[k], isi[k]))) return tolak(409, "Urusan ini sudah tersimpan sebelumnya dengan isi yang berbeda. Muat ulang layar, lalu ubah lewat Tulis perkembangan."); }
        return { id: isi.id };
    });
}
/** `versi` = keadaan yang dilihat di layar; bila sudah berubah, tindakannya ditolak supaya tidak menimpa pekerjaan orang lain. */
export async function ubahUrusan(id: string, aksi: AksiUrusan, v: Record<string, unknown>, versi: string, a: Akun, hariIni: string, kini = new Date()): Promise<Tolak | { id: string }> {
    const pj = aksi === "catat" || aksi === "buka" ? await pjSah(teks(v.pjId)) : null;
    return jalankan(async (tx): Promise<Tolak | { id: string }> => {
        const [u] = await tx.select().from(NU).where(eq(NU.id, id)).for("update");
        if (!u) return tolak(404, TIDAK_ADA);
        if (String(u.diubahPada.getTime()) !== versi) return tolak(409, BERUBAH);
        const h = periksaUrusan(u, aksi, v, hariIni);
        if ("galat" in h) return h;
        if (h.ubah.pjId && !pj) return tolak(400, PJ_SALAH);
        await tx.update(NU).set({ ...h.ubah, ...(pj ? { pjNama: pj.nama } : {}), diubahPada: new Date(Math.max(kini.getTime(), u.diubahPada.getTime() + 1)) }).where(eq(NU.id, id));
        await tulisJejak(tx, "nka_urusan", id, aksi, a, { semula: u.status, ...h.ubah, ...(pj ? { pj: pj.nama } : {}) });
        return { id };
    });
}

// ---- cek outlet
export async function simpanCek(v: Record<string, unknown>, a: Akun, hariIni: string, kini = new Date()): Promise<Tolak | { id: string }> {
    const id = teks(v.id).toLowerCase(), titikId = teks(v.titikId).toLowerCase(), principal = teks(v.principal, 80).toUpperCase(), gps = periksaGps(v, "check-in"), isi = periksaCekOutlet(v.isi);
    if (!ID.test(id) || !ID.test(titikId)) return tolak(400, "Isian tidak terbaca. Muat ulang layar.");
    if (!(await daftarDivisi({ divisi: a.divisi, kode: null })).includes(principal)) return tolak(403, "Pilih principal yang menjadi tugas Anda.");
    if ("error" in isi) return tolak(400, isi.error);
    if (isi.baris.some((b) => b.fotoUrl && !FOTO.test(b.fotoUrl))) return tolak(400, "Foto tidak terbaca. Ambil ulang fotonya.");
    if ("galat" in gps) return tolak(400, "Lokasi belum terbaca. Nyalakan lokasi ponsel dan izinkan untuk situs ini, lalu coba lagi.");
    return jalankan(async (tx): Promise<Tolak | { id: string }> => {
        const [t] = await tx.select().from(NT).where(eq(NT.id, titikId));
        if (!t?.aktif || t.jenis !== "outlet") return tolak(409, "Outlet ini sudah tidak ada di daftar. Muat ulang layar.");
        const baru = await tx.insert(NC).values({ id, titikId, principal, tanggal: hariIni, isi: isi.baris, lat: gps.titik.lat, lng: gps.titik.lng, akurasi: gps.titik.accuracy, olehId: a.id, olehNama: a.nama, pada: kini }).onConflictDoNothing({ target: NC.id }).returning({ id: NC.id });
        if (baru.length) return { id };
        const [ada] = await tx.select().from(NC).where(eq(NC.id, id));
        return ada?.olehId === a.id && ada.titikId === titikId && ada.principal === principal && isDeepStrictEqual(ada.isi, isi.baris) ? { id } : tolak(409, "Hasil cek ini sudah tersimpan dengan isi yang berbeda. Muat ulang layar.");
    });
}
/** Alamat foto satu butir, hanya bila principal cek itu di divisi yang boleh dilihat. */
export async function fotoCek(sumber: string, id: string, butir: string, a: Akun): Promise<string | null> {
    const [x] = await baca<{ url: string | null }>(sql`WITH ${SEMUA_CEK(null, a.divisi)} SELECT b->>'fotoUrl' AS url FROM semua s CROSS JOIN LATERAL jsonb_array_elements(s.isi) b WHERE s.sumber = ${sumber} AND s.id = ${id} AND b->>'butir' = ${butir} LIMIT 1`);
    return x?.url && FOTO.test(x.url) ? x.url : null;
}
