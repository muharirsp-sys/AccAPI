/*
 * Tujuan: Data Pelanggan 360 (P1.6; owner Q10, Q63-Q66, Q1158-Q1159): cari toko, isi satu toko, daftar yang perlu ditindaklanjuti, catatan lapangan, dan pengesahan kelompok toko.
 *   Setiap kueri disaring divisi akun: baris divisi lain tidak dibaca, bukan disembunyikan di layar.
 * Caller: app/api/pelanggan/route.ts. Dependensi: lib/db, ./aturan, lib/form-kontrol/{scope,peluang-db,nota,saran-stok}, lib/retur-divisi, lib/pemulihan/jejak, tabel customer, omzet_barang_hari, sales_invoice, sales_return, ao_control_daily, jks_master.
 * Main Functions: cakupanPelanggan, cariToko, bolehToko, bacaToko, tindakLanjut, tambahCatatan, tarikCatatan, usulPeluang, daftarGrup, putusGrup, sahkanCocok.
 * Side Effects: tulis toko_grup (beserta kontrol_audit_log dalam satu transaksi) dan toko_catatan. Tidak memanggil Accurate dan tidak mengubah pelanggan.
 * ponytail: kondisi toko dihitung saat dibuka dari omzet_barang_hari, tidak disimpan; bila daftar per divisi melambat, simpan hasilnya di jadwal malam.
 */
import { sql, TransactionRollbackError, type SQL } from "drizzle-orm";
import { catatanAturan, type CatatanAturan } from "@/lib/aturan/lihat";
import { db } from "@/lib/db";
import { resolveScope } from "@/lib/form-kontrol/scope";
import { daftarPeluang, usulkanPeluang, kodeDasar, kunciPrincipal as P, namaRapi, type BarisPeluang } from "@/lib/form-kontrol/peluang-db";
import { notaDariBaris, ringkasNota, type Nota, type RingkasanNota } from "@/lib/form-kontrol/nota";
import { selisihHari, tambahHari } from "@/lib/form-kontrol/saran-stok";
import type { HariBeli } from "@/lib/form-kontrol/pola-beli";
import { polaLike, type GalatOrder } from "@/lib/order-cabang";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import type { JenisKeluhan, StatusKeluhan } from "@/lib/keluhan/aturan";
import { divisiRetur } from "@/lib/retur-divisi";
import { batasRisiko, IZIN_PEL, JENIS_BERSAMA, kondisiToko, periksaCatatan, sebabMungkin, type HasilKondisi, type JenisCatatan, type Kondisi } from "./aturan";

const daftar = (x: readonly string[]) => sql`${sql.param([...x])}::text[]`;
const baca = async <T>(q: SQL): Promise<T[]> => (await db.execute(q)).rows as T[];
const tolak = (status: number, kode: string, error: string): { galat: GalatOrder } => ({ galat: { status, kode, error } });
export type Aktor = { id: string; nama: string };

// ── Cakupan ──────────────────────────────────────────────────────────────────
/** null = semua. `divisi` = nama divisi (kunciPrincipal) yang datanya boleh dibaca; `kode` = Sales yang ditugaskan, untuk daftar tindak lanjut. */
export type Cakupan = { divisi: string[] | null; kode: string[] | null };
export async function cakupanPelanggan(session: Parameters<typeof resolveScope>[0], izin: ReadonlySet<string>): Promise<Cakupan> {
    if (izin.has(IZIN_PEL.semua)) return { divisi: null, kode: null };
    if (!izin.has(IZIN_PEL.lihat)) return { divisi: [], kode: [] }; // hanya mengesahkan kelompok
    const kode = (await resolveScope(session)).allowedSalesCodes;
    if (kode === null) return { divisi: null, kode: null };
    if (!kode.length) return { divisi: [], kode: [] };
    const r = await baca<{ d: string }>(sql`SELECT ${P(sql`b.name`)} AS d FROM sales_profile sp JOIN accurate_employee e ON upper(btrim(e.number)) = upper(btrim(sp.sales_code)) JOIN branch b ON b.id = e.branch_id
            WHERE sp.sales_code = ANY(${daftar(kode)}) AND sp.accurate_linked AND e.salesman AND e.suspended IS NOT TRUE AND b.suspended IS NOT TRUE
        UNION SELECT ${P(sql`principle`)} FROM jks_master WHERE is_active AND sales_code = ANY(${daftar(kode)}) ORDER BY 1`);
    return { divisi: r.map((x) => x.d).filter(Boolean), kode };
}
const DIVISI = P(sql`coalesce(b.name, c.branch_name)`), NM = namaRapi(sql`c.name`), TOKO = kodeDasar(sql`c."customerNo"`);
const dalam = (c: Cakupan) => (c.divisi === null ? sql`true` : sql`${DIVISI} = ANY(${daftar(c.divisi)})`);
const PELANGGAN = sql`customer c LEFT JOIN branch b ON b.id = c.branch_id LEFT JOIN toko_grup g ON g.kode_toko = ${TOKO}`;
/** Baris transaksi disaring menurut cabang FAKTURnya, bukan hanya kode pelanggannya: satu kode kadang difakturkan di dua divisi. */
export const cabangBoleh = (k: SQL, divisi: readonly string[] | null) => (divisi === null ? sql`true` : sql`${k} IN (SELECT name FROM branch WHERE ${P(sql`name`)} = ANY(${daftar(divisi)}))`);
const AKTIF = sql`NOT coalesce(c.suspended, false) AND NOT coalesce(b.suspended, false)`;
/** Anggota kelompok yang sudah disahkan. Nama yang berubah sesudah disahkan keluar sendiri sampai diperiksa lagi. */
const SAH = sql`coalesce(g.keputusan = 'satu_toko' AND ${NM} = ANY(g.nama_sah), false)`;

export async function daftarDivisi(c: Cakupan): Promise<string[]> {
    return c.divisi ?? (await baca<{ d: string }>(sql`SELECT DISTINCT ${P(sql`name`)} AS d FROM branch WHERE NOT coalesce(suspended, false) AND name <> 'Kantor Pusat' ORDER BY 1`)).map((x) => x.d);
}
/** Tanggal terakhir yang penjualannya sudah dihitung (hari ini ikut, lib/form-kontrol/omzet-segar). */
export async function sampaiData(hariIni: string): Promise<string | null> {
    return (await baca<{ t: string | null }>(sql`SELECT to_char(max(tanggal), 'YYYY-MM-DD') AS t FROM omzet_hari_status WHERE tanggal <= ${hariIni}::date`))[0]?.t ?? null;
}

// ── Cari ─────────────────────────────────────────────────────────────────────
export type HasilCari = { no: string; nama: string; alamat: string | null; kategori: string | null; divisi: string[] };
export async function cariToko(q: string, c: Cakupan): Promise<HasilCari[]> {
    const t = q.trim().slice(0, 80);
    if (t.length < 3 || c.divisi?.length === 0) return [];
    return baca<HasilCari>(sql`WITH x AS (SELECT c."customerNo" AS no, btrim(c.name) AS nama, c.alamat, c.category_name AS kategori, ${DIVISI} AS divisi, CASE WHEN ${SAH} THEN ${TOKO} ELSE c."customerNo" END AS kunci
            FROM ${PELANGGAN} WHERE ${AKTIF} AND ${dalam(c)} AND (c.name ILIKE ${polaLike(t)} OR c."customerNo" ILIKE ${polaLike(t)}))
        SELECT min(no) AS no, min(nama) AS nama, min(alamat) AS alamat, min(kategori) AS kategori, array_agg(DISTINCT divisi) AS divisi
        FROM x GROUP BY kunci ORDER BY (upper(kunci) = upper(${t}) OR bool_or(upper(no) = upper(${t}))) DESC, min(nama), min(no) LIMIT 30`);
}

export const bolehToko = async (no: string, c: Cakupan) => c.divisi?.length !== 0 && (await baca(sql`SELECT 1 FROM ${PELANGGAN} WHERE c."customerNo" = ${no} AND ${dalam(c)} LIMIT 1`)).length > 0;

// ── Satu toko ────────────────────────────────────────────────────────────────
export type Anggota = { no: string; nama: string; divisi: string; kategori: string | null; alamat: string | null; nonaktif: boolean; kondisi: HasilKondisi; dpp90: number; nota: RingkasanNota | null };
export type Produk = { kode: string; nama: string; divisi: string; kali: number; dpp90: number; terakhir: string; kosong: boolean; /** sudah melewati jarak beli biasanya untuk barang itu */ berhenti: boolean };
export type Kunjungan = { tanggal: string; divisi: string; sales: string; status: string; alasan: string | null; kondisi: string | null; tujuan: string | null };
export type Catatan = { id: number; jenis: JenisCatatan; isi: string; sumber: string; olehNama: string; pada: string; milik: boolean };
export type DataToko = {
    no: string; nama: string; kodeToko: string; alamat: string | null; kategori: string | null;
    /** sah = beberapa divisi ditampilkan bersama; berubah = pernah disahkan tetapi nama divisi ini berbeda dari yang disahkan; null = akun ini hanya melihat satu divisi, jadi tidak diberi tahu ada divisi lain */
    grup: "sah" | "belum" | "beda" | "berubah" | null;
    sampai: string | null; anggota: Anggota[]; kondisi: HasilKondisi; sebab: string[];
    omzet: { bulanIni: number; bulanLalu: number; hari90: number; barang30: number }; nota: { ringkas: RingkasanNota; baris: (Nota & { divisi: string })[] };
    produk: Produk[]; faktur: { nomor: string; tanggal: string; total: number; sisa: number; divisi: string }[]; retur: { nomor: string; tanggal: string; total: number; divisi: string }[];
    kunjungan: Kunjungan[]; jadwal: { sales: string; divisi: string; hari: string | null; minggu: string; frekuensi: number }[]; tertunda: { tanggal: string; status: string; divisi: string }[];
    peluang: BarisPeluang[]; catatan: Catatan[];
    /** Dari aturan usaha yang berlaku (Q824). */ aturan: CatatanAturan[];
    keluhan: { id: string; nomor: string; jenis: JenisKeluhan; status: StatusKeluhan; divisi: string; uraian: string; tanggal: string }[];
};
const TGL = (k: SQL) => sql`CASE WHEN ${k} ~ '^\\d{2}/\\d{2}/\\d{4}$' THEN to_date(${k}, 'DD/MM/YYYY') END`;
const nol = { kini: 0, dulu: 0 };

export async function bacaToko(no: string, c: Cakupan, hariIni: string, aktor: Aktor): Promise<{ galat: GalatOrder } | { toko: DataToko }> {
    // Divisi di luar cakupan dijawab sama dengan toko yang tidak ada, supaya keberadaannya tidak ikut terbaca.
    const [utama] = c.divisi?.length === 0 ? [] : await baca<{ no: string; toko: string; sah: boolean; keputusan: string | null }>(sql`SELECT c."customerNo" AS no, ${TOKO} AS toko, ${SAH} AS sah, g.keputusan
        FROM ${PELANGGAN} WHERE upper(c."customerNo") = upper(${no.trim()}) AND ${dalam(c)} ORDER BY coalesce(c.suspended, false) LIMIT 1`);
    if (!utama) return tolak(404, "TOKO_TIDAK_ADA", "Toko tidak ditemukan di divisi yang boleh Anda lihat.");
    // Kode yang nonaktif di Accurate tetap ikut (ditandai), supaya nota lamanya yang belum lunas tidak hilang dari halaman ini.
    const [anggota, sampai] = await Promise.all([baca<{ no: string; nama: string; nm: string; divisi: string; kategori: string | null; alamat: string | null; nonaktif: boolean }>(sql`SELECT c."customerNo" AS no, btrim(c.name) AS nama, ${NM} AS nm, ${DIVISI} AS divisi, c.category_name AS kategori, c.alamat, NOT (${AKTIF}) AS nonaktif
        FROM ${PELANGGAN} WHERE ${dalam(c)} AND (c."customerNo" = ${utama.no}${utama.sah ? sql` OR (${TOKO} = ${utama.toko} AND ${SAH})` : sql``}) ORDER BY 7, 4, 1`), sampaiData(hariIni)]);
    const dibuka = anggota.find((a) => a.no === utama.no)!, boleh = (k: SQL) => cabangBoleh(k, c.divisi);
    const nos = daftar(anggota.map((a) => a.no)), per = new Map(anggota.map((a) => [a.no, a.divisi])), div = daftar([...new Set(anggota.map((a) => a.divisi))]), akhir = sampai ?? hariIni, dari = tambahHari(akhir, -182);
    // JKS dan kunjungan bisa menyimpan kode lengkap atau kode tanpa akhiran divisi; divisinya tetap disaring.
    const kodeKunjungan = daftar([...anggota.map((a) => a.no), utama.toko]);
    // Faktur yang cabangnya belum terbaca (rincian belum disalin) dianggap milik divisi kode pelanggannya. Hanya INV: tabel faktur juga menyimpan salinan retur (RJN, SRT).
    const FAKTUR = sql`number LIKE 'INV%' AND (btrim(coalesce(cabang_faktur, '')) = '' OR ${boleh(sql`btrim(cabang_faktur)`)})`, milik = (x: { no: string; divisi: string }) => x.divisi || (per.get(x.no) ?? "");
    const [hari, jenis, barang, terbuka, faktur, retur, kunjungan, jadwal, tertunda, kodeLain, catatan, keluhan, peluang, aturan] = await Promise.all([
        baca<HariBeli & { no: string; divisi: string }>(sql`SELECT customer_no AS no, ${P(sql`cabang`)} AS divisi, to_char(tanggal, 'YYYY-MM-DD') AS tanggal, sum(dpp)::float8 AS dpp FROM omzet_barang_hari WHERE customer_no = ANY(${nos}) AND ${boleh(sql`cabang`)} AND tanggal BETWEEN ${dari}::date AND ${akhir}::date GROUP BY 1, 2, 3 ORDER BY 3`),
        baca<{ no: string; divisi: string } & typeof nol>(sql`SELECT no, divisi, coalesce(max(n) FILTER (WHERE w = 0), 0)::int AS kini, coalesce(sum(n) FILTER (WHERE w > 0), 0)::float8 / 3 AS dulu FROM (SELECT customer_no AS no, ${P(sql`cabang`)} AS divisi, (${akhir}::date - tanggal) / 30 AS w, count(DISTINCT item_no) AS n
            FROM omzet_barang_hari WHERE customer_no = ANY(${nos}) AND ${boleh(sql`cabang`)} AND dpp > 0 AND tanggal > ${tambahHari(akhir, -120)}::date AND tanggal <= ${akhir}::date GROUP BY 1, 2, 3) x GROUP BY 1, 2`),
        baca<Omit<Produk, "berhenti"> & { pertama: string }>(sql`SELECT ${P(sql`o.cabang`)} AS divisi, o.item_no AS kode, coalesce(max(i.name), o.item_no) AS nama, count(DISTINCT o.tanggal)::int AS kali, to_char(min(o.tanggal), 'YYYY-MM-DD') AS pertama, to_char(max(o.tanggal), 'YYYY-MM-DD') AS terakhir,
                coalesce(sum(o.dpp) FILTER (WHERE o.tanggal > ${tambahHari(akhir, -90)}::date), 0)::float8 AS dpp90, coalesce(max(i.quantity), 1) <= 0 AS kosong
            FROM omzet_barang_hari o LEFT JOIN item i ON i.no = o.item_no WHERE o.customer_no = ANY(${nos}) AND ${boleh(sql`o.cabang`)} AND o.dpp > 0 AND o.tanggal BETWEEN ${dari}::date AND ${akhir}::date GROUP BY 1, 2 ORDER BY 7 DESC, 6 DESC`),
        baca<Record<string, unknown> & { no: string; divisi: string }>(sql`SELECT customer_no AS no, ${P(sql`cabang_faktur`)} AS divisi, id, number, trans_date AS "transDate", due_date AS "dueDate", total_amount AS "totalAmount", outstanding AS "primeOwing" FROM sales_invoice WHERE customer_no = ANY(${nos}) AND ${FAKTUR} AND outstanding > 0.5`),
        baca<{ no: string; divisi: string; nomor: string; tanggal: string; total: number; sisa: number }>(sql`SELECT customer_no AS no, ${P(sql`cabang_faktur`)} AS divisi, number AS nomor, to_char(${TGL(sql`trans_date`)}, 'YYYY-MM-DD') AS tanggal, coalesce(total_amount, 0) AS total, coalesce(outstanding, 0) AS sisa
            FROM sales_invoice WHERE customer_no = ANY(${nos}) AND ${FAKTUR} ORDER BY ${TGL(sql`trans_date`)} DESC NULLS LAST, id DESC LIMIT 10`),
        // Dikunci menurut divisi returnya sendiri, bukan divisi kode tokonya; yang tidak menyebut divisi hanya untuk akun semua divisi.
        baca<DataToko["retur"][number]>(sql`SELECT coalesce(${divisiRetur(sql`number`)}, '') AS divisi, number AS nomor, to_char(${TGL(sql`trans_date`)}, 'YYYY-MM-DD') AS tanggal, coalesce(total_amount, 0) AS total
            FROM sales_return WHERE customer_no = ANY(${nos}) AND number IS NOT NULL AND number NOT LIKE 'RSJ%' AND ${c.divisi === null ? sql`true` : sql`${divisiRetur(sql`number`)} = ANY(${daftar(c.divisi)})`} ORDER BY ${TGL(sql`trans_date`)} DESC NULLS LAST, id DESC LIMIT 30`),
        baca<Kunjungan>(sql`SELECT a.date AS tanggal, ${P(sql`a.principle`)} AS divisi, coalesce((SELECT s.sales_name FROM sales_profile s WHERE s.sales_code = a.sales_code LIMIT 1), a.sales_code) AS sales, a.status,
                coalesce((SELECT r.label FROM no_order_reason r WHERE r.reason_code = a.no_order_reason_code LIMIT 1), a.no_order_reason_code) AS alasan, a.kondisi_toko AS kondisi, a.tujuan
            FROM ao_control_daily a WHERE a.cust_code = ANY(${kodeKunjungan}) AND ${P(sql`a.principle`)} = ANY(${div}) AND a.is_visited ORDER BY a.date DESC, a.checkin_at DESC NULLS LAST LIMIT 15`),
        baca<DataToko["jadwal"][number]>(sql`SELECT DISTINCT sales_name AS sales, ${P(sql`principle`)} AS divisi, hari_kunjungan AS hari, minggu_pattern AS minggu, visit_frequency AS frekuensi FROM jks_master
            WHERE is_active AND cust_code = ANY(${kodeKunjungan}) AND ${P(sql`principle`)} = ANY(${div}) ORDER BY 2, 1`),
        baca<{ no: string; divisi: string; tanggal: string; status: string }>(sql`SELECT o.customer_no AS no, ${P(sql`b.name`)} AS divisi, to_char(o.order_date, 'YYYY-MM-DD') AS tanggal, o.state AS status FROM invoice_outbox o LEFT JOIN branch b ON b.id::text = o.payload->>'branchId'
            WHERE o.customer_no = ANY(${nos}) AND (b.name IS NULL OR ${boleh(sql`b.name`)}) AND o.state <> 'posted' AND o.order_date > ${tambahHari(hariIni, -30)}::date ORDER BY o.order_date DESC LIMIT 20`),
        // Kode outlet berganti: pelanggan lain bernama sama di divisi yang sama, masih membeli 60 hari terakhir.
        baca<{ no: string }>(sql`SELECT c."customerNo" AS no FROM ${PELANGGAN} WHERE ${dalam(c)} AND ${AKTIF} AND ${NM} = ANY(${daftar([...new Set(anggota.map((a) => a.nm))])}) AND ${DIVISI} = ANY(${div}) AND NOT c."customerNo" = ANY(${nos})
            AND EXISTS (SELECT 1 FROM omzet_barang_hari o WHERE o.customer_no = c."customerNo" AND ${boleh(sql`o.cabang`)} AND o.dpp > 0 AND o.tanggal > ${tambahHari(akhir, -60)}::date) ORDER BY 1 LIMIT 3`),
        baca<Omit<Catatan, "milik"> & { oleh: string }>(sql`SELECT id::int, jenis, isi, sumber, oleh, oleh_nama AS "olehNama", to_char(dibuat_pada AT TIME ZONE 'Asia/Makassar', 'YYYY-MM-DD') AS pada FROM toko_catatan
            WHERE status = 'aktif' AND kode_toko = ${utama.toko} AND (customer_no = ANY(${nos}) OR (${utama.sah} AND jenis = ANY(${daftar(JENIS_BERSAMA)}) AND EXISTS (SELECT 1 FROM ${PELANGGAN} WHERE c."customerNo" = toko_catatan.customer_no AND ${SAH}))) ORDER BY id DESC LIMIT 50`),
        // Keluhan pelayanan Sales hanya di halaman Keluhan, untuk yang menanganinya.
        baca<DataToko["keluhan"][number]>(sql`SELECT id::text AS id, nomor, jenis, status, divisi, uraian, to_char(dibuat_pada AT TIME ZONE 'Asia/Makassar', 'YYYY-MM-DD') AS tanggal FROM keluhan
            WHERE kode_toko = ${utama.toko} AND customer_no = ANY(${kodeKunjungan}) AND divisi = ANY(${div}) AND (jenis <> 'pelayanan_sales' OR pelapor_id = ${aktor.id}) ORDER BY (ditutup_pada IS NULL) DESC, dibuat_pada DESC LIMIT 20`),
        daftarPeluang(null, hariIni, { toko: utama.toko, divisi: c.divisi, no: anggota.map((a) => a.no), nama: [...new Set(anggota.map((a) => a.nm))] }),
        catatanAturan("toko", anggota.map((a) => a.no)),
    ]);
    const pemilik = new Map(terbuka.map((t) => [Number(t.id), { no: t.no, divisi: milik(t) }])), nota = notaDariBaris(terbuka, hariIni).map((n) => ({ ...n, no: pemilik.get(n.id)!.no, divisi: pemilik.get(n.id)!.divisi }));
    // Satu transaksi masuk tepat satu baris divisi, supaya jumlah barisnya selalu sama dengan totalnya: kode + divisi faktur, lalu divisi fakturnya, lalu kodenya.
    const baris = (x: { no: string; divisi: string }) => (anggota.find((a) => a.no === x.no && a.divisi === x.divisi) ?? anggota.find((a) => a.divisi === x.divisi) ?? anggota.find((a) => a.no === x.no))?.no;
    const jumlahJenis = jenis.reduce((n, j) => ({ kini: n.kini + j.kini, dulu: n.dulu + j.dulu }), nol);
    const gabung = new Map<string, number>(); for (const h of hari) gabung.set(h.tanggal, (gabung.get(h.tanggal) ?? 0) + h.dpp);
    const total = [...gabung].map(([tanggal, dpp]) => ({ tanggal, dpp })), rentang = (a: string, z: string) => Math.round(total.reduce((n, x) => (x.tanggal >= a && x.tanggal <= z ? n + x.dpp : n), 0));
    const produk = barang.map(({ pertama, ...b }): Produk => ({ ...b, berhenti: b.kali >= 4 && selisihHari(b.terakhir, akhir) > batasRisiko(selisihHari(pertama, b.terakhir) / (b.kali - 1)) }));
    const rutin = produk.filter((p) => p.kali >= 3), awalLalu = tambahHari(`${akhir.slice(0, 8)}01`, -1).slice(0, 8), tanpaOrder = kunjungan.findIndex((k) => k.status !== "not_order" || k.tujuan !== null);
    const kondisi = kondisiToko({ hari: total, hariIni: akhir, barangKini: jumlahJenis.kini, barangDulu: jumlahJenis.dulu }), ringkas = ringkasNota(nota), batas60 = tambahHari(akhir, -60);
    return { toko: {
        no: utama.no, nama: dibuka.nama, kodeToko: utama.toko, alamat: dibuka.alamat ?? anggota.find((a) => a.alamat)?.alamat ?? null, kategori: dibuka.kategori,
        grup: c.divisi !== null && anggota.length === 1 ? null : utama.sah ? "sah" : utama.keputusan === "beda_toko" ? "beda" : utama.keputusan === "satu_toko" ? "berubah" : "belum", sampai,
        anggota: anggota.map(({ no, nama, divisi, kategori, alamat, nonaktif }) => { const a = { no, nama, divisi, kategori, alamat, nonaktif }, punya = (x: { no: string; divisi: string }) => baris(x) === no, n = nota.filter(punya), h = hari.filter(punya), j = jenis.filter(punya).reduce((s, x) => ({ kini: s.kini + x.kini, dulu: s.dulu + x.dulu }), nol);
            return { ...a, kondisi: kondisiToko({ hari: h, hariIni: akhir, barangKini: j.kini, barangDulu: j.dulu }), dpp90: Math.round(h.reduce((s, x) => (x.tanggal > tambahHari(akhir, -90) ? s + x.dpp : s), 0)), nota: n.length ? ringkasNota(n) : null }; }),
        kondisi,
        sebab: ["berisiko", "perhatian", "tidak_aktif", "kurang"].includes(kondisi.kondisi) ? sebabMungkin({ hariData: sampai ? selisihHari(sampai, hariIni) : null, barangKosong: rutin.filter((p) => p.kosong).length, barangRutin: rutin.length,
            retur60: retur.reduce((n, r) => (r.tanggal > batas60 ? n + r.total : n), 0), beli60: rentang(tambahHari(batas60, 1), akhir), kodeLain: kodeLain.map((k) => k.no), notaLewat: ringkas.lewatTempo, kunjunganTanpaOrder: tanpaOrder < 0 ? kunjungan.length : tanpaOrder, tertunda: tertunda.length }) : [],
        omzet: { bulanIni: rentang(`${akhir.slice(0, 8)}01`, akhir), bulanLalu: rentang(`${awalLalu}01`, `${awalLalu}${akhir.slice(8)}`), hari90: rentang(tambahHari(akhir, -89), akhir), barang30: jumlahJenis.kini },
        nota: { ringkas, baris: nota }, produk: [...produk.filter((p) => p.berhenti).slice(0, 15), ...produk.filter((p) => !p.berhenti).slice(0, 25)],
        faktur: faktur.map(({ no: n, ...f }) => ({ ...f, divisi: milik({ no: n, divisi: f.divisi }) })), retur: retur.slice(0, 10), kunjungan, jadwal,
        tertunda: tertunda.map(({ no: n, ...t }) => ({ ...t, divisi: milik({ no: n, divisi: t.divisi }) })), peluang, keluhan, aturan, catatan: catatan.map(({ oleh, ...x }) => ({ ...x, milik: oleh === aktor.id })),
    } };
}

// ── Perlu ditindaklanjuti (Q65) ──────────────────────────────────────────────
export type BarisTindak = { no: string; nama: string; kategori: string | null; kondisi: Kondisi; kembali: boolean; alasan: string; terakhir: string | null; biasa: number; kunjungan: string | null };
export type Tindak = { divisi: string; sampai: string | null; jumlah: Partial<Record<Kondisi, number>>; kembali: number; rows: BarisTindak[] };
export const MAKS_TINDAK = 300;
/** Satu divisi. Sales dan SPV: hanya toko di JKS tugasnya; cakupan semua: seluruh pelanggan divisi yang membeli 6 bulan terakhir. `biasa` = nilai belanja biasa per 30 hari, untuk urutan. */
export async function tindakLanjut(divisi: string, c: Cakupan, hariIni: string): Promise<{ galat: GalatOrder } | Tindak> {
    const d = divisi.trim().toUpperCase().replace(/\s+/g, " ");
    if (!d || (c.divisi !== null && !c.divisi.includes(d))) return tolak(404, "DIVISI_TIDAK_ADA", "Divisi ini tidak termasuk tugas Anda.");
    const sampai = await sampaiData(hariIni), akhir = sampai ?? hariIni;
    const r = await baca<{ no: string; nama: string; kategori: string | null; hari: [string, number][]; kini: number; dulu: number; kunjungan: string | null }>(sql`WITH c AS MATERIALIZED (SELECT c."customerNo" AS no, btrim(c.name) AS nama, c.category_name AS kategori, ${TOKO} AS toko
                FROM customer c LEFT JOIN branch b ON b.id = c.branch_id WHERE ${AKTIF} AND ${DIVISI} = ${d}
                ${c.kode === null ? sql`` : sql`AND EXISTS (SELECT 1 FROM jks_master j WHERE j.is_active AND j.sales_code = ANY(${daftar(c.kode)}) AND j.cust_code IN (c."customerNo", ${TOKO}) AND ${P(sql`j.principle`)} = ${d})`}),
            o AS MATERIALIZED (SELECT customer_no AS no, tanggal, item_no, dpp FROM omzet_barang_hari WHERE tanggal BETWEEN ${tambahHari(akhir, -182)}::date AND ${akhir}::date AND ${cabangBoleh(sql`cabang`, [d])} AND customer_no = ANY(ARRAY(SELECT no FROM c))),
            h AS (SELECT no, json_agg(json_build_array(to_char(tanggal, 'YYYY-MM-DD'), dpp) ORDER BY tanggal) AS hari FROM (SELECT no, tanggal, sum(dpp)::float8 AS dpp FROM o GROUP BY 1, 2) x GROUP BY 1),
            i AS (SELECT no, coalesce(max(n) FILTER (WHERE w = 0), 0)::int AS kini, coalesce(sum(n) FILTER (WHERE w > 0), 0)::float8 / 3 AS dulu FROM (SELECT no, (${akhir}::date - tanggal) / 30 AS w, count(DISTINCT item_no) AS n FROM o WHERE dpp > 0 AND tanggal > ${tambahHari(akhir, -120)}::date GROUP BY 1, 2) x GROUP BY 1),
            k AS (SELECT cust_code, max(date) AS t FROM ao_control_daily WHERE is_visited AND ${P(sql`principle`)} = ${d} GROUP BY 1)
        SELECT c.no, c.nama, c.kategori, h.hari, coalesce(i.kini, 0) AS kini, coalesce(i.dulu, 0) AS dulu, (SELECT max(t) FROM k WHERE k.cust_code IN (c.no, c.toko)) AS kunjungan FROM c JOIN h USING (no) LEFT JOIN i USING (no)`);
    const jumlah: Tindak["jumlah"] = {}; let kembali = 0;
    const semua = r.map((x): BarisTindak => {
        const hari = x.hari.map(([tanggal, dpp]) => ({ tanggal, dpp })), h = kondisiToko({ hari, hariIni: akhir, barangKini: x.kini, barangDulu: x.dulu });
        jumlah[h.kondisi] = (jumlah[h.kondisi] ?? 0) + 1; if (h.kembali) kembali++;
        const awal = hari.find((y) => y.dpp > 0)?.tanggal, lama = awal ? Math.max(30, selisihHari(awal, h.pola.terakhir ?? awal) + 1) : 30;
        return { no: x.no, nama: x.nama, kategori: x.kategori, kondisi: h.kondisi, kembali: h.kembali, alasan: h.alasan, terakhir: h.pola.terakhir, biasa: Math.round((h.pola.rata * h.pola.kali * 30) / lama), kunjungan: x.kunjungan };
    }).sort((a, z) => z.biasa - a.biasa || a.no.localeCompare(z.no));
    // Tiap kondisi mendapat jatahnya sendiri supaya kelompok besar tidak menghabiskan daftar.
    const n: Partial<Record<Kondisi, number>> = {};
    return { divisi: d, sampai, jumlah, kembali, rows: semua.filter((x) => (x.kembali || ["berisiko", "perhatian", "tidak_aktif"].includes(x.kondisi)) && (n[x.kondisi] = (n[x.kondisi] ?? 0) + 1) <= MAKS_TINDAK) };
}

// ── Catatan lapangan (Q66) ───────────────────────────────────────────────────
export async function tambahCatatan(p: { no: string; jenis: string; isi: string; sumber: string }, c: Cakupan, a: Aktor): Promise<{ galat: GalatOrder } | { id: number }> {
    const salah = periksaCatatan(p);
    if (salah) return tolak(400, "CATATAN_TIDAK_VALID", salah);
    // Satu INSERT ... SELECT: tokonya harus ada di divisi akun ini.
    const [r] = c.divisi?.length === 0 ? [] : await baca<{ id: number }>(sql`INSERT INTO toko_catatan (kode_toko, customer_no, jenis, isi, sumber, oleh, oleh_nama)
        SELECT ${TOKO}, c."customerNo", ${p.jenis}, ${p.isi.trim()}, ${p.sumber}, ${a.id}, ${a.nama} FROM ${PELANGGAN} WHERE c."customerNo" = ${p.no.trim()} AND ${dalam(c)} LIMIT 1 RETURNING id::int`);
    return r ?? tolak(404, "TOKO_TIDAK_ADA", "Toko tidak ditemukan di divisi yang boleh Anda lihat.");
}
/** Ditarik, bukan dihapus. Pembuatnya sendiri, atau petugas pengesah kelompok toko. */
export async function tarikCatatan(id: number, sahkan: boolean, a: Aktor): Promise<{ galat: GalatOrder } | { id: number }> {
    const [r] = await baca<{ id: number }>(sql`UPDATE toko_catatan SET status = 'ditarik', ditarik_nama = ${a.nama}, ditarik_pada = now() WHERE id = ${id} AND status = 'aktif' AND (${sahkan} OR oleh = ${a.id}) RETURNING id::int`);
    return r ?? tolak(409, "CATATAN_BERUBAH", "Catatan ini sudah ditarik atau bukan milik Anda.");
}

// ── Usulan peluang (Q1161) ───────────────────────────────────────────────────
/** Hanya dari toko yang boleh dibuka akun ini, dan hanya untuk principal di luar tugasnya sendiri. Alasannya dibaca Sales principal lain, jadi diperiksa seperti catatan toko. */
export async function usulPeluang(p: { no: string; principle: string; alasan: string }, c: Cakupan, a: Aktor, hariIni: string): Promise<{ galat: GalatOrder } | { tercatat: boolean }> {
    const salah = periksaCatatan({ jenis: "lainnya", isi: p.alasan, sumber: "lainnya" });
    if (salah) return tolak(400, "ALASAN_TIDAK_VALID", salah);
    if (c.divisi?.includes(p.principle.trim().toUpperCase().replace(/\s+/g, " "))) return tolak(400, "PRINCIPAL_SENDIRI", "Principal ini tugas Anda sendiri. Tawarkan langsung saat kunjungan.");
    if (!(await bolehToko(p.no, c))) return tolak(404, "TOKO_TIDAK_ADA", "Toko tidak ditemukan di divisi yang boleh Anda lihat.");
    return usulkanPeluang({ customerNo: p.no, principle: p.principle, alasan: p.alasan, oleh: a.id, olehNama: a.nama }, hariIni);
}

// ── Kelompok toko (Q10, Q1158) ───────────────────────────────────────────────
export type MasalahGrup = "nama_beda" | "jenis_beda" | "nama_berubah" | "beda_toko";
export type BarisGrup = { kode: string; masalah: MasalahGrup; anggota: { no: string; nama: string; divisi: string; kategori: string | null; alamat: string | null }[]; nama: string[]; catatan: string | null; olehNama: string | null };
export type Grup = { cocok: number; sah: number; rows: BarisGrup[] };
const CALON = sql`c AS MATERIALIZED (SELECT ${TOKO} AS toko, c."customerNo" AS no, btrim(c.name) AS nama, ${NM} AS nm, ${DIVISI} AS divisi, c.category_name AS kategori, c.alamat FROM customer c LEFT JOIN branch b ON b.id = c.branch_id WHERE ${AKTIF}),
    k AS MATERIALIZED (SELECT toko, count(*) AS n, count(DISTINCT nm) AS nama, count(DISTINCT upper(btrim(kategori))) AS jenis, array_agg(DISTINCT nm ORDER BY nm) AS nms FROM c GROUP BY 1)`;
const COCOK = sql`k.n > 1 AND k.nama = 1 AND k.jenis <= 1 AND btrim(k.nms[1]) <> ''`;
export async function daftarGrup(): Promise<Grup> {
    const [[j], rows] = await Promise.all([
        baca<{ cocok: number; sah: number }>(sql`WITH ${CALON} SELECT (SELECT count(*) FROM k WHERE ${COCOK} AND NOT EXISTS (SELECT 1 FROM toko_grup g WHERE g.kode_toko = k.toko))::int AS cocok, (SELECT count(*) FROM toko_grup WHERE keputusan = 'satu_toko')::int AS sah`),
        baca<BarisGrup>(sql`WITH ${CALON}, m AS (SELECT k.toko, k.nms, g.catatan, g.oleh_nama, CASE WHEN g.keputusan = 'beda_toko' THEN 'beda_toko' WHEN g.keputusan = 'satu_toko' AND NOT k.nms <@ g.nama_sah THEN 'nama_berubah'
                WHEN g.keputusan IS NULL AND k.nama > 1 THEN 'nama_beda' WHEN g.keputusan IS NULL AND k.jenis > 1 THEN 'jenis_beda' END AS masalah FROM k LEFT JOIN toko_grup g ON g.kode_toko = k.toko WHERE k.n > 1)
            SELECT m.toko AS kode, m.masalah, m.nms AS nama, m.catatan, m.oleh_nama AS "olehNama", json_agg(json_build_object('no', c.no, 'nama', c.nama, 'divisi', c.divisi, 'kategori', c.kategori, 'alamat', c.alamat) ORDER BY c.no) AS anggota
            FROM m JOIN c ON c.toko = m.toko WHERE m.masalah IS NOT NULL GROUP BY 1, 2, 3, 4, 5 ORDER BY array_position(ARRAY['nama_berubah', 'nama_beda', 'jenis_beda', 'beda_toko'], m.masalah), m.toko LIMIT 1000`),
    ]);
    return { ...j, sah: j.sah - rows.filter((r) => r.masalah === "nama_berubah").length, rows };
}
/** `nama` = nama rapi yang dilihat petugas; bila salah satunya sudah berubah di Accurate, putusan itu tidak disimpan. */
export async function putusGrup(p: { toko: { kode: string; nama: string[] }[]; keputusan: string; catatan: string }, a: Aktor): Promise<{ galat: GalatOrder } | { jumlah: number; lewat: number }> {
    const catatan = p.catatan.trim().slice(0, 300);
    if (p.keputusan !== "satu_toko" && p.keputusan !== "beda_toko") return tolak(400, "KEPUTUSAN_SALAH", "Keputusan tidak dikenal.");
    if (!p.toko.length || p.toko.length > 200) return tolak(400, "ISI_KURANG", "Pilih 1 sampai 200 toko.");
    if (catatan.length < 5) return tolak(400, "ALASAN_KURANG", "Tulis dasar keputusannya (minimal 5 huruf).");
    const isi = JSON.stringify(p.toko.map((t) => ({ kode: t.kode, nama: [...new Set(t.nama)].sort().join("|") })));
    return db.transaction(async (tx) => {
        const { rows: r } = await tx.execute(sql`WITH ${CALON} INSERT INTO toko_grup (kode_toko, keputusan, nama_sah, catatan, oleh, oleh_nama) SELECT k.toko, ${p.keputusan}, k.nms, ${catatan}, ${a.id}, ${a.nama} FROM k
        JOIN (SELECT DISTINCT kode, nama FROM jsonb_to_recordset(${isi}::jsonb) AS x(kode text, nama text)) x ON x.kode = k.toko AND (SELECT string_agg(n, '|' ORDER BY n COLLATE "C") FROM unnest(k.nms) n) = x.nama WHERE k.n > 1
        ON CONFLICT (kode_toko) DO UPDATE SET keputusan = excluded.keputusan, nama_sah = excluded.nama_sah, catatan = excluded.catatan, oleh = excluded.oleh, oleh_nama = excluded.oleh_nama, pada = now() RETURNING kode_toko`);
        if (!r.length) return tolak(409, "SUDAH_BERUBAH", "Nama toko di Accurate sudah berubah. Muat ulang daftarnya dulu.");
        const h = { jumlah: r.length, lewat: p.toko.length - r.length };
        // Putusan baru menimpa baris yang lama, jadi riwayatnya hanya ada di jejak ini.
        await tulisJejak(tx, "toko_grup", p.toko.map((t) => t.kode).join(",").slice(0, 200), "grup_putus", a, { keputusan: p.keputusan, catatan: p.catatan, ...h });
        return h;
    });
}
/** Semua toko yang kode, nama, dan jenisnya sama di setiap divisi. `jumlah` = angka yang dilihat petugas saat menyetujui. */
export async function sahkanCocok(jumlah: number, a: Aktor): Promise<{ galat: GalatOrder } | { jumlah: number }> {
    return db.transaction(async (tx) => {
        const r = await tx.execute(sql`WITH ${CALON} INSERT INTO toko_grup (kode_toko, keputusan, nama_sah, catatan, oleh, oleh_nama) SELECT k.toko, 'satu_toko', k.nms, 'Kode, nama, dan jenis toko sama di semua divisi', ${a.id}, ${a.nama} FROM k WHERE ${COCOK} ON CONFLICT (kode_toko) DO NOTHING RETURNING kode_toko`);
        if (r.rows.length !== jumlah) tx.rollback();
        await tulisJejak(tx, "toko_grup", "semua", "grup_cocok", a, { jumlah: r.rows.length });
        return { jumlah: r.rows.length };
    }).catch((e: unknown) => { if (e instanceof TransactionRollbackError) return tolak(409, "SUDAH_BERUBAH", "Jumlah toko yang cocok sudah berubah. Muat ulang dulu."); throw e; });
}
