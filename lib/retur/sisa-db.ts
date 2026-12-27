/*
 * Tujuan: Bahan hitungan sisa retur dari salinan faktur dan retur Accurate ditambah riwayat sistem sebelumnya (riwayat_lama, 0079), dan melengkapinya langsung dari Accurate untuk toko yang sedang mengajukan (owner 26 Des 2026).
 * Caller: lib/form-kontrol/retur-db.ts, lib/form-kontrol/omzet-segar.ts. Uji: ../form-kontrol/stok-pg.test.ts.
 * Dependensi: ./sisa, lib/retur-divisi, lib/form-kontrol/{omzet-barang,peluang-db}, lib/sync + lib/accurate-session (dimuat saat dipakai).
 * Main Functions: bacaSisa, lengkapiRiwayat, returRuteBelumTerbaca, returBaruBelumTerbaca. Side Effects: lengkapiRiwayat = GET Accurate detail.do + UPSERT salinan sales_invoice, sales_return, retur_barang. Tidak menulis ke Accurate.
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { jumlahBaris } from "@/lib/form-kontrol/omzet-barang";
import { kodeDasar, kunciPrincipal as P } from "@/lib/form-kontrol/peluang-db";
import type { Satuan } from "@/lib/form-kontrol/saran-stok";
import { SEJAK } from "@/lib/manajemen/aturan";
import { divisiRetur } from "@/lib/retur-divisi";
import { sebabGalat } from "@/lib/sebab-galat";
import { AKHIRAN_SISA, PEMUTUS_SISTEM, hitungSisa, type FakturBarang, type HitungRetur } from "./sisa";

type Db = Pick<typeof db, "execute">;
const baris = async <T>(q: ReturnType<typeof sql>, x: Db) => (await x.execute(q)).rows as T[];
/** Satu toko bisa tertulis dengan atau tanpa akhiran divisi. */
export const DASAR = (k: ReturnType<typeof sql>) => kodeDasar(sql`upper(btrim(${k}))`);
const TGL = sql`to_char(to_date(f.trans_date, 'DD/MM/YYYY'), 'YYYY-MM-DD')`;
/** Nilai retur berubah di Accurate = barangnya dibaca lagi. */
const ISI = sql`rb.retur_id = r.id AND abs(rb.total - coalesce(r.total_amount, 0)) < 0.01`;
/** Faktur bernomor sistem lama (urutan 4 angka) ada di Accurate hanya sebagai saldo awal piutang, tanpa barang. Barangnya ada di riwayat_lama, jadi tidak perlu dibaca dan tidak dihitung dua kali. */
const NOMOR_LAMA = "^INV/[0-9]{4}/([A-Z]+|M[12])[0-9]{4}$";
export type BahanSisa = { customerNo: string; custCode: string; principle: string; kodeBarang: string; satuan: Satuan[]; minta: number; kondisi: string };
/** Dokumen toko ini yang rinciannya belum ada di salinan kita, terbaru dulu. */
export type Belum = { retur: number[]; faktur: number[] };

/** Retur dikunci per divisi (owner 23 Des 2026): seri nomornya; retur lama tanpa seri divisi dikenali dari kode toko divisi itu. Bonus (harga nol) tidak ikut di kedua sisi. */
export async function bacaSisa(b: BahanSisa, x: Db = db): Promise<{ hitung: HitungRetur; belum: Belum }> {
    const toko = await baris<{ no: string; sama: boolean }>(sql`SELECT "customerNo" AS no, ${P(sql`branch_name`)} = ${P(sql`${b.principle}::text`)} AS sama FROM customer
        WHERE regexp_replace(upper(btrim("customerNo")), '-[^-]+$', '') = ${DASAR(sql`${b.customerNo}::text`)} OR "customerNo" IN (${b.customerNo}, ${DASAR(sql`${b.customerNo}::text`)})`, x);
    const semua = sql`${sql.param(toko.map((t) => t.no))}::text[]`, divisi = sql`${sql.param([b.customerNo, ...toko.filter((t) => t.sama).map((t) => t.no)])}::text[]`;
    const milik = (k: string) => sql`${DASAR(sql.raw(`${k}.cust_code`))} = ${DASAR(sql`${b.custCode}::text`)} AND ${P(sql.raw(`${k}.principle`))} = ${P(sql`${b.principle}::text`)} AND ${sql.raw(k)}.kode_barang = ${b.kodeBarang}`;
    const [faktur, kosong, retur, lama, jalan, tolak] = [
        await baris<FakturBarang>(sql`SELECT f.number AS nomor, ${TGL} AS tanggal, sum(${jumlahBaris(sql`d.x`)})::float8 AS jumlah FROM sales_invoice f
            CROSS JOIN LATERAL jsonb_array_elements(CASE jsonb_typeof((f.raw_data #>> '{}')::jsonb -> 'detailItem') WHEN 'array' THEN (f.raw_data #>> '{}')::jsonb -> 'detailItem' ELSE '[]' END) d(x)
            WHERE f.customer_no = ANY(${divisi}) AND f.number LIKE 'INV%' AND f.number !~ ${NOMOR_LAMA} AND strpos(f.raw_data::text, ${b.kodeBarang}) > 0 AND btrim(coalesce(d.x #>> '{item,no}', d.x ->> 'itemNo')) = ${b.kodeBarang}
            GROUP BY f.id, f.number, f.trans_date HAVING sum(${jumlahBaris(sql`d.x`)}) > 0`, x),
        await baris<{ id: number }>(sql`SELECT f.id::float8 AS id FROM sales_invoice f WHERE f.customer_no = ANY(${divisi}) AND f.number LIKE 'INV%' AND f.number !~ ${NOMOR_LAMA} AND f.jumlah_item IS NULL AND f.raw_data::text NOT LIKE '%detailItem%' ORDER BY f.id DESC`, x),
        await baris<{ id: number; qty: number | null }>(sql`SELECT r.id::float8 AS id, CASE WHEN rb.retur_id IS NOT NULL THEN coalesce((SELECT sum((v ->> 'qty')::numeric) FROM jsonb_array_elements(rb.barang) v WHERE v ->> 'no' = ${b.kodeBarang}), 0) END::float8 AS qty
            FROM sales_return r LEFT JOIN retur_barang rb ON ${ISI} WHERE r.customer_no = ANY(${semua}) AND coalesce(${divisiRetur(sql`r.number`)} = ${P(sql`${b.principle}::text`)}, r.customer_no = ANY(${divisi})) ORDER BY r.id DESC`, x),
        await baris<{ faktur: [string, string, number][]; diretur: number }>(sql`SELECT faktur, diretur::float8 AS diretur FROM riwayat_lama WHERE cust_code = ${DASAR(sql`${b.customerNo}::text`)} AND item_no = ${b.kodeBarang} AND ${P(sql`principle`)} = ${P(sql`${b.principle}::text`)}`, x),
        // Sudah tercatat di Accurate dan terbaca = sudah ada di `retur`, jadi permintaannya tidak dihitung lagi.
        await baris<{ jumlah: number; satuan: string }>(sql`SELECT coalesce(k.jumlah_disetujui, k.jumlah)::float8 AS jumlah, k.satuan FROM retur_kunjungan k WHERE ${milik("k")} AND k.status IN ('diajukan', 'disetujui', 'sebagian')
            AND NOT EXISTS (SELECT 1 FROM srb s JOIN sales_return r ON r.number = s.retur_accurate JOIN retur_barang rb ON rb.retur_id = r.id WHERE s.id = k.srb_id)`, x),
        // Penolakan Admin atas persetujuan sistem berlaku sampai Admin sendiri menyetujui barang itu lagi. Menyetujui sisa dari ajuan yang sama tidak mencabutnya.
        await baris(sql`SELECT 1 FROM retur_kunjungan k WHERE ${milik("k")} AND k.status = 'ditolak' AND k.id NOT LIKE ${`%${AKHIRAN_SISA}`} AND (k.hitung ->> 'boleh')::numeric > 0
            AND NOT EXISTS (SELECT 1 FROM retur_kunjungan y WHERE ${milik("y")} AND y.id <> k.id || ${AKHIRAN_SISA}::text AND y.status IN ('disetujui', 'sebagian') AND y.diputus_oleh <> ${PEMUTUS_SISTEM} AND y.diputus_pada > k.diputus_pada) LIMIT 1`, x),
    ];
    // Satuan yang sudah tidak ada di master dihitung sebagai yang terbesar: lebih baik diperiksa Admin daripada disetujui berlebih.
    const isi = (nama: string) => b.satuan.find((s) => s.nama === nama)?.isi ?? Math.max(1, ...b.satuan.map((s) => s.isi)), belum = { retur: retur.filter((r) => r.qty === null).map((r) => r.id), faktur: kosong.map((r) => r.id) };
    // Faktur yang barangnya terbaca di Accurate selalu menang, supaya tidak terhitung dua kali.
    const adaDiAccurate = new Set(faktur.map((f) => f.nomor)), dulu = (lama[0]?.faktur ?? []).filter(([nomor]) => !adaDiAccurate.has(nomor)).map(([nomor, tanggal, jumlah]) => ({ nomor, tanggal, jumlah })), returLama = lama[0]?.diretur ?? 0;
    return { hitung: hitungSisa({ ...b, faktur: [...dulu, ...faktur], diretur: returLama + retur.reduce((n, r) => n + (r.qty ?? 0), 0), lama: dulu.length ? { diambil: dulu.reduce((n, f) => n + f.jumlah, 0), diretur: returLama } : undefined, berjalan: jalan.reduce((n, r) => n + r.jumlah * isi(r.satuan), 0), returBelum: belum.retur.length, fakturBelum: belum.faktur.length, ditolak: tolak.length > 0 }), belum };
}

/** Sales menunggu di depan toko: tiap putaran berhenti ditunggu sesudah ini, juga bila Accurate macet. Yang sudah terbaca tersimpan, jadi pengajuan berikutnya melanjutkan. */
const BATAS_MS = 15_000, PEKERJA = 4;
export type Pengambil = (jenis: "retur" | "faktur", id: number) => Promise<unknown>;
async function dariAccurate(): Promise<Pengambil> {
    const [{ resolveSyncCredentials }, { upsertSalesInvoiceById, upsertSalesReturnById }] = await Promise.all([import("@/lib/accurate-session"), import("@/lib/sync")]), { creds, error } = await resolveSyncCredentials();
    if (!creds) throw new Error(error ?? "Sesi Accurate tidak tersedia");
    return (jenis, id) => (jenis === "retur" ? upsertSalesReturnById(id, false, creds) : upsertSalesInvoiceById(id, creds));
}
async function baca(jenis: "retur" | "faktur", ids: readonly number[], ambil?: Pengambil): Promise<void> {
    const antre = [...ids], akhir = Date.now() + BATAS_MS;
    if (!antre.length) return;
    try {
        const satu = ambil ?? await dariAccurate();
        let gagal = 0;
        const semua = Promise.all(Array.from({ length: PEKERJA }, async () => {
            for (let x = antre.shift(); x !== undefined && gagal < 3 && Date.now() < akhir; x = antre.shift()) {
                try { await satu(jenis, x); } catch (e) { gagal++; console.warn(`[sisa retur] ${jenis} ${x} belum terbaca: ${sebabGalat(e)}`); }
            }
        }));
        await Promise.race([semua, new Promise((r) => { setTimeout(r, BATAS_MS).unref(); })]);
    } catch (e) {
        console.error("[sisa retur] riwayat toko belum dilengkapi", sebabGalat(e));
    }
}
/** Retur dulu: tanpa seluruh retur toko ini tidak ada yang boleh disetujui. Faktur lama hanya dibaca bila barangnya masih kurang. Yang gagal tetap belum terbaca dan permintaannya diperiksa Admin. */
export async function lengkapiRiwayat(b: BahanSisa, ambil?: Pengambil): Promise<void> {
    let { hitung, belum } = await bacaSisa(b);
    if (belum.retur.length > 0) { await baca("retur", belum.retur, ambil); ({ hitung, belum } = await bacaSisa(b)); }
    if (hitung.returBelum === 0 && !hitung.ditolak && hitung.sisa < hitung.minta) await baca("faktur", belum.faktur, ambil);
}
/** Retur semua toko dalam 112 hari terakhir dan sejak laba dihitung (lib/manajemen) yang barangnya belum tersimpan: dasar angka retur dan untung tiap principal. */
export const returBaruBelumTerbaca = async (hariIni: string): Promise<number[]> => (await baris<{ id: number }>(sql`SELECT r.id::float8 AS id FROM sales_return r LEFT JOIN retur_barang rb ON ${ISI}
    WHERE rb.retur_id IS NULL AND to_date(r.trans_date, 'DD/MM/YYYY') >= least(${hariIni}::date - 111, ${SEJAK}::date) ORDER BY r.id DESC LIMIT 200`, db)).map((r) => r.id);
/** Retur toko rute aktif yang barangnya belum tersimpan, terbaru dulu: dilengkapi bertahap di belakang layar supaya pengajuan tidak menunggu. */
export const returRuteBelumTerbaca = async (): Promise<number[]> => (await baris<{ id: number }>(sql`SELECT r.id::float8 AS id FROM sales_return r LEFT JOIN retur_barang rb ON ${ISI}
    WHERE rb.retur_id IS NULL AND ${DASAR(sql`r.customer_no`)} IN (SELECT ${DASAR(sql`j.cust_code`)} FROM jks_master j WHERE j.is_active) ORDER BY r.id DESC LIMIT 200`, db)).map((r) => r.id);
