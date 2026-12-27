/*
 * Tujuan: Salinan jurnal Accurate yang menentukan laba (owner Q296): harga pokok tiap faktur dan retur, serta biaya. Harga pokok faktur tidak perlu membuka jurnalnya satu per satu:
 *   jurnal faktur berisi penjualan kotor + PPN di satu sisi dan harga pokok di sisi yang sama, jadi harga pokok = nilai jurnal - nilai kotor - PPN menurut salinan fakturnya (23 Des 2026: 898 faktur, selisih Rp 2 dari rincian jurnalnya).
 *   Rumus itu hanya benar bila salinan fakturnya sama dengan Accurate, jadi totalnya dicocokkan dulu dengan daftar faktur Accurate; yang berbeda diambil ulang, dan yang bentuknya lain (uang muka, harga termasuk PPN, biaya tambahan) disebut belum dihitung.
 *   Yang dibuka hanya jurnal retur, biaya, dan penerimaan yang berpotongan; jurnal yang nilainya tidak berubah tidak dibuka lagi sampai 30 hari. Satu dokumen yang gagal tidak menghapus salinan lama dan tidak menahan yang lain.
 *   Daftar jurnal tanggal itu sekaligus disalin untuk Tutup Buku (lib/buku/cermin).
 * Caller: ./jadwal, lib/buku/isi (buka). Uji: ./manajemen-pg.test.ts. Dependensi: lib/accurate-{401,baca,invoice}, lib/buku/cermin, lib/sync, lib/form-kontrol/omzet-barang, lib/retur-divisi, ./aturan. Main Functions: bacaAkun, hariBaca, bacaHari, uraiRetur, uraiLain, cocokkanSaldo.
 * Side Effects: HTTP GET Accurate; tulis laba_akun, laba_faktur, laba_jurnal, laba_baris, laba_hari, laba_cocok; untuk faktur tanpa rincian juga sales_invoice dan omzet_barang_hari. Tidak menulis ke Accurate.
 */
import { sql } from "drizzle-orm";
import { labaAkun, labaBaris, labaJurnal } from "@/db/schema";
import { SesiAccurateHabis, TokenAccurateMati } from "@/lib/accurate-401";
import { daftar, keAccurate, rincian, type Obj } from "@/lib/accurate-baca";
import { parseDiubahDokumen } from "@/lib/accurate-invoice";
import { catatJurnal } from "@/lib/buku/cermin";
import { db } from "@/lib/db";
import { hitungHari } from "@/lib/form-kontrol/omzet-barang";
import { baris } from "@/lib/gudang/db";
import { SERI_DIVISI } from "@/lib/retur-divisi";
import { sebabGalat } from "@/lib/sebab-galat";
import { upsertSalesInvoiceById, type AccurateCredentials } from "@/lib/sync";
import { POKOK, SEJAK, kelompokAkun } from "./aturan";

const /** Potongan penerimaan sekecil ini hanya pembulatan. */ MIN_POTONGAN = 100, BUKA_ULANG_HARI = 30, /** Faktur yang diambil ulang satu per satu tiap kali satu tanggal dibaca. */ MAKS_AMBIL = 40;
const teks = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim(), rapi = (n: number) => Math.round(n * 100) / 100, larik = (x: readonly (string | number)[]) => `{${x.map((v) => JSON.stringify(String(v))).join(",")}}`;

/** Daftar akun yang bisa dibukukan, untuk mengenali baris biaya dan pilihan anggaran. */
export async function bacaAkun(creds: AccurateCredentials): Promise<Obj[]> {
    const rows = await daftar(creds, "/glaccount/list.do", { fields: "id,no,name,accountType,balance", "filter.leafOnly": "true" }), isi = rows.map((r) => ({ no: teks(r.no), nama: teks(r.name), jenis: teks(r.accountType) })).filter((a) => a.no && kelompokAkun(a.no, a.jenis));
    if (!isi.some((a) => a.no === POKOK)) throw new Error("daftar akun Accurate tanpa akun harga pokok");
    const pada = new Date();
    await db.transaction(async (tx) => { await tx.delete(labaAkun); await tx.insert(labaAkun).values(isi.map((a) => ({ ...a, dibacaPada: pada }))); });
    return rows;
}

type BarisJurnal = { akun: string; nilai: number };
/** Baris rincian jurnal; debit positif. null = bentuknya tidak dikenal, jadi salinan lama dibiarkan. */
export function uraiJurnal(d: Obj | null): BarisJurnal[] | null {
    if (!Array.isArray(d?.detailJournalVoucher)) return null;
    const h: BarisJurnal[] = [];
    for (const b of d.detailJournalVoucher as Obj[]) {
        const akun = teks((b.glAccount as Obj | null)?.no), nilai = b.primeAmount, arah = b.amountType;
        if (!akun || typeof nilai !== "number" || (arah !== "DEBIT" && arah !== "CREDIT")) return null;
        h.push({ akun, nilai: arah === "DEBIT" ? nilai : -nilai });
    }
    return h;
}
const pada = (b: readonly BarisJurnal[], akun: string) => b.reduce((t, x) => t + (x.akun === akun ? x.nilai : 0), 0);
/** Retur: penjualan kembali (400002), diskon yang ikut batal (400003), dan harga pokok yang kembali ke stok (5101). Semuanya ditulis positif. */
export const uraiRetur = (b: readonly BarisJurnal[]) => ({ bruto: rapi(pada(b, "400002")), dpp: rapi(pada(b, "400002") + pada(b, "400003")), pokok: rapi(-pada(b, POKOK)) });

/** Yang gagal dibaca ditunda 20 menit, lalu dua kali lipat tiap gagal lagi, paling lama 12 jam. */
const tunda = new Map<string, { gagal: number; lagi: number }>();
/** Tanggal yang perlu dibaca, yang paling perlu lebih dulu: kemarin tiap 3 jam, tiga hari terakhir tiap 6 jam, dua minggu terakhir tiap hari, sisanya seminggu sekali. Hari ini tidak dibaca karena fakturnya belum lengkap. */
export async function hariBaca(hariIni: string, maks: number, kini = new Date()): Promise<string[]> {
    const nanti = [...tunda].flatMap(([k, t]) => (t.lagi > kini.getTime() ? [k] : []));
    return (await baris<{ t: string }>(sql`SELECT t::text AS t FROM (SELECT d::date AS t, ${hariIni}::date - d::date AS umur, h.dibaca_pada AS b, coalesce(h.kurang, 0) AS kurang, j.tanggal IS NOT NULL AS tersalin FROM generate_series(${SEJAK}::date, ${hariIni}::date - 1, interval '1 day') d LEFT JOIN laba_hari h ON h.tanggal = d::date LEFT JOIN jurnal_hari j ON j.tanggal = d::date) x
        WHERE t::text <> ALL(${larik(nanti)}::text[]) AND (b IS NULL OR kurang > 0 OR NOT tersalin OR b < ${kini.toISOString()}::timestamptz - CASE WHEN umur = 1 THEN interval '3 hours' WHEN umur <= 3 THEN interval '6 hours' WHEN umur <= 14 THEN interval '1 day' ELSE interval '7 days' END)
        ORDER BY umur > 3, b IS NOT NULL, tersalin, umur LIMIT ${maks}`)).map((x) => x.t);
}
type Buka = { id: number; nomor: string; total: number; ket: string };
/** Buka jurnal 4 sekaligus. Login Accurate yang habis menghentikan semuanya; kegagalan lain hanya mengenai dokumennya sendiri, kecuali enam kali berturut-turut. */
export async function buka(creds: AccurateCredentials, x: readonly Buka[], taruh: (b: Buka, d: Obj, isi: BarisJurnal[]) => void): Promise<{ gagal: number; sebab: string }> {
    let i = 0, beruntun = 0, jadi = 0, sebab = "";
    await Promise.all(Array.from({ length: 4 }, async () => {
        for (let k = i++; k < x.length; k = i++) {
            try {
                const d = (await rincian(creds, "/journal-voucher/detail.do", [x[k].id]))[0] as Obj, isi = uraiJurnal(d);
                if (!isi) throw new Error("bentuk jurnalnya tidak dikenal");
                taruh(x[k], d, isi); jadi++; beruntun = 0;
            } catch (e) {
                if (e instanceof TokenAccurateMati || e instanceof SesiAccurateHabis) { i = x.length; throw e; }
                sebab ||= sebabGalat(e) ?? "sebabnya tidak diketahui";
                if (++beruntun >= 6) i = x.length;
            }
        }
    }));
    return { gagal: x.length - jadi, sebab };
}
export type HasilHari = { faktur: number; retur: number; lain: number; /** Faktur yang rinciannya belum tersimpan di sini. */ belum: number };
/** Sebagian sudah terbaca dan sisanya menyusul, jadi jedanya tidak makin panjang seperti bacaan yang gagal. */
class Bertahap extends Error {}
export async function bacaHari(creds: AccurateCredentials, tanggal: string): Promise<HasilHari> {
    try { const h = await bacaSatu(creds, tanggal); tunda.delete(tanggal); return h; } catch (e) {
        if (!(e instanceof TokenAccurateMati || e instanceof SesiAccurateHabis)) { const gagal = e instanceof Bertahap ? 1 : (tunda.get(tanggal)?.gagal ?? 0) + 1; tunda.set(tanggal, { gagal, lagi: Date.now() + Math.min(10 * 2 ** gagal, 720) * 60_000 }); }
        throw e;
    }
}
async function bacaSatu(creds: AccurateCredentials, tanggal: string): Promise<HasilHari> {
    const waktu = new Date(), pilih = { "filter.transDate.op": "EQUAL", "filter.transDate.val": keAccurate(tanggal) };
    const semua = await daftar(creds, "/journal-voucher/list.do", { fields: "id,number,transNumber,totalAmount,description,branch,createDate,lastUpdate", ...pilih }), terima = await daftar(creds, "/sales-receipt/list.do", { fields: "id,number,totalDiscount", ...pilih });
    if (semua.some((r) => typeof r.totalAmount !== "number") || (terima.length && terima.every((r) => typeof r.totalDiscount !== "number"))) throw new Error("daftar jurnal atau penerimaan tanpa nilai");
    // Salinan jurnal untuk Tutup Buku disimpan lebih dulu, jadi tetap lengkap walau langkah laba di bawah ini gagal; bila salinannya yang gagal, laba tetap dihitung dan kegagalannya disebut di akhir.
    const jurnalGagal = await catatJurnal(tanggal, semua, new Set(terima.map((r) => teks(r.number))), waktu).then(() => null, (e: unknown) => ({ e }));
    // Total menurut Accurate saat ini, supaya salinan faktur yang tertinggal ketahuan.
    const dagang = new Map((await daftar(creds, "/sales-invoice/list.do", { fields: "id,number,totalAmount,lastUpdate", ...pilih })).map((r) => [teks(r.number), { id: Number(r.id), total: typeof r.totalAmount === "number" ? r.totalAmount : NaN, ubah: parseDiubahDokumen(r.lastUpdate)?.toISOString() ?? null }]));
    if ([...dagang.values()].some((r) => !Number.isFinite(r.total))) throw new Error("daftar faktur tanpa nilai");
    const potong = new Map(terima.map((r) => [teks(r.number), Math.abs(Number(r.totalDiscount ?? 0))])), jual = new Map<string, number>(), retur: Buka[] = [], lain: Buka[] = [];
    for (const r of semua) {
        const nomor = teks(r.transNumber) || teks(r.number), total = Number(r.totalAmount), x = { id: Number(r.id), nomor, total: rapi(total), ket: teks(r.description).slice(0, 300) };
        if (/^INV/.test(nomor)) jual.set(nomor, (jual.get(nomor) ?? 0) + total);
        // Satu retur punya jurnal kedua bernilai nol; yang dipakai yang bernilai.
        else if (Math.abs(total) < 0.005) continue;
        else if (/^RJN/.test(nomor)) retur.push(x);
        else if ((potong.get(nomor) ?? Infinity) > MIN_POTONGAN) lain.push(x);
    }
    const lama = sql`${waktu.toISOString()}::timestamptz - make_interval(days => ${BUKA_ULANG_HARI})`;
    const [adaRetur, adaLain, akun] = await Promise.all([
        baris<{ k: string; v: number }>(sql`SELECT nomor AS k, jurnal::float8 AS v FROM laba_faktur WHERE jenis = 'retur' AND tanggal = ${tanggal}::date AND customer_no <> '' AND dibaca_pada > ${lama}`),
        baris<{ k: string; v: number }>(sql`SELECT id::text AS k, total::float8 AS v FROM laba_jurnal WHERE tanggal = ${tanggal}::date AND dibaca_pada > ${lama}`),
        baris<{ no: string; jenis: string }>(sql`SELECT no, jenis FROM laba_akun`)]);
    if (!akun.length) throw new Error("daftar akun belum terbaca");
    const ada = (x: readonly { k: string; v: number }[], k: string, v: number) => x.some((y) => y.k === k && Math.abs(y.v - v) < 0.01), jenis = new Map(akun.map((a) => [a.no, a.jenis]));
    const dipakai = (no: string) => kelompokAkun(no, jenis.get(no) ?? null) !== null;
    const isiRetur: { nomor: string; divisi: string; jurnal: number; bruto: number; dpp: number; pokok: number }[] = [], isiLain: { b: Buka; baris: (typeof labaBaris.$inferInsert)[] }[] = [], cabang = (d: Obj) => teks((d.branch as Obj | null)?.name).toUpperCase();
    const g1 = await buka(creds, retur.filter((x) => !ada(adaRetur, x.nomor, x.total)), (x, d, b) => {
        const seri = /^RJN\/[0-9]+\/(M[0-9]|[A-Z]+)[0-9]/.exec(x.nomor)?.[1], n = uraiRetur(b), sama = isiRetur.find((r) => r.nomor === x.nomor);
        if (sama) { sama.jurnal += x.total; sama.bruto += n.bruto; sama.dpp += n.dpp; sama.pokok += n.pokok; } else isiRetur.push({ nomor: x.nomor, divisi: (seri && SERI_DIVISI[seri]) || cabang(d), jurnal: x.total, ...n });
    });
    const g2 = await buka(creds, lain.filter((x) => !ada(adaLain, String(x.id), x.total)), (x, d, b) => isiLain.push({ b: x, baris: b.flatMap((y, urut) => (dipakai(y.akun) && Math.abs(y.nilai) >= 0.005 ? [{ jurnalId: x.id, urut, tanggal, nomor: x.nomor, divisi: cabang(d), akun: y.akun, nilai: rapi(y.nilai), ket: x.ket }] : [])) }));
    const faktur = [...jual].map(([nomor, jurnal]): Dagang => ({ nomor, jurnal: rapi(jurnal), id: dagang.get(nomor)?.id ?? null, total: dagang.get(nomor)?.total ?? null, ubah: dagang.get(nomor)?.ubah ?? null })), segar: number[] = [];
    // Faktur yang belum ada, belum berincian, atau totalnya berbeda dari Accurate diambil ulang di sini; pengisi hariannya (lib/form-kontrol/omzet-segar) hanya menjangkau sampai bulan lalu.
    const basi = await baris<{ id: number }>(sql`WITH d AS MATERIALIZED (SELECT d.*, i.id AS ada, coalesce(i.total_amount, 0)::numeric AS salinan, btrim(coalesce(i.cabang_faktur, '')) AS cabang FROM ${dagangSql(faktur)} AS d(nomor text, jurnal numeric, id bigint, total numeric, ubah timestamptz) LEFT JOIN sales_invoice i ON i.id = d.id WHERE d.id IS NOT NULL)
        SELECT d.id::float8 AS id FROM d LEFT JOIN laba_faktur f ON f.nomor = d.nomor WHERE CASE WHEN d.ada IS NULL OR d.cabang = '' OR abs(d.salinan - d.total) >= 0.01 THEN true WHEN f.jurnal = d.jurnal AND f.total = round(d.total, 2) THEN false
            -- Jurnalnya berubah dan fakturnya disentuh sesudah dihitung: harga dan potongannya bisa berubah tanpa mengubah total, jadi rinciannya dibaca lagi.
            WHEN ${DISENTUH} THEN true
            ELSE abs(coalesce((SELECT ((i.raw_data #>> '{}')::jsonb ->> 'totalAmount')::numeric FROM sales_invoice i WHERE i.id = d.id), 0) - d.total) >= 0.01 END ORDER BY (d.ada IS NULL OR d.cabang = '' OR abs(d.salinan - d.total) >= 0.01) DESC, (${DISENTUH}) IS TRUE DESC, random() LIMIT ${MAKS_AMBIL}`);
    for (const { id } of basi) await upsertSalesInvoiceById(id, creds).then(() => segar.push(id)).catch((e) => { if (e instanceof TokenAccurateMati || e instanceof SesiAccurateHabis) throw e; console.error(`[manajemen] rincian faktur ${id} belum terbaca`, sebabGalat(e)); });
    if (basi.length) await hitungHari(tanggal);
    const { hasil, sisa } = await simpan(tanggal, waktu, faktur, segar, retur, isiRetur, lain, isiLain, g1.gagal + g2.gagal, basi.length >= MAKS_AMBIL);
    if (g1.gagal + g2.gagal) throw new Error(`${g1.gagal + g2.gagal} dari ${retur.length + lain.length} jurnal belum terbaca: ${g1.sebab || g2.sebab}`);
    if (sisa) throw new (segar.length ? Bertahap : Error)(`${sisa} faktur belum sama dengan Accurate, dilanjutkan di bacaan berikutnya`);
    if (jurnalGagal) throw new Error(`salinan jurnal belum tersimpan: ${sebabGalat(jurnalGagal.e)}`);
    return hasil;
}
const JSONB = (v: unknown) => sql`${JSON.stringify(v)}::jsonb`;
/** Satu faktur menurut Accurate: nilai jurnalnya, dan nomor dalam, total, serta waktu ubahnya dari daftar faktur. null = fakturnya tidak ada di daftar itu. */
type Dagang = { nomor: string; jurnal: number; id: number | null; total: number | null; ubah: string | null };
const dagangSql = (x: readonly Dagang[]) => sql`jsonb_to_recordset(${JSONB(x)})`;
/** Jurnalnya berubah dan fakturnya diubah di Accurate sesudah terakhir dihitung (`f` = hitungan lama, `d` = menurut Accurate). Jurnal yang berubah karena harga pokoknya saja tidak menyentuh fakturnya. */
const DISENTUH = sql`(f.jurnal <> d.jurnal AND coalesce(d.ubah >= f.dibaca_pada - interval '1 minute', true))`;
/** Jumlah satu kolom di semua baris faktur. */
const jumlahBaris = (kolom: ReturnType<typeof sql>) => sql`(SELECT coalesce(sum(${kolom}), 0) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(w.j -> 'detailItem') = 'array' THEN w.j -> 'detailItem' ELSE '[]'::jsonb END) x)`;
async function simpan(tanggal: string, waktu: Date, jual: readonly Dagang[], segar: readonly number[], retur: readonly Buka[], isiRetur: readonly object[], lain: readonly Buka[], isiLain: readonly { b: Buka; baris: (typeof labaBaris.$inferInsert)[] }[], gagal: number, penuh: boolean): Promise<{ hasil: HasilHari; /** Faktur yang harus dilanjutkan di bacaan berikutnya. */ sisa: number }> {
    const kini = sql`${waktu.toISOString()}::timestamptz`, /** Rinciannya belum berhasil diambil ulang: hitungan lamanya dipertahankan sampai terbaca, supaya jurnal baru tidak dipasangkan dengan rincian lama. */ tahan = sql`(f.tanggal = ${tanggal}::date AND abs(f.total - d.total) < 0.01 AND ${DISENTUH} AND d.id::text <> ALL(${larik(segar)}::text[]))`;
    return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('laba_hari'), hashtext(${tanggal}))`);
        // Dokumen yang sudah dihapus atau pindah tanggal di Accurate ikut hilang dari tanggal ini.
        await tx.execute(sql`DELETE FROM laba_faktur WHERE tanggal = ${tanggal}::date AND nomor <> ALL(${larik([...jual, ...retur].map((r) => r.nomor))}::text[])`);
        await tx.execute(sql`DELETE FROM laba_jurnal WHERE tanggal = ${tanggal}::date AND id::text <> ALL(${larik(lain.map((x) => x.id))}::text[])`);
        // Hanya faktur yang baru atau berubah yang rinciannya dibongkar; satu hari penuh memakan beberapa detik. Faktur tanpa PPN tidak punya DPP, jadi penjualannya = totalnya.
        await tx.execute(sql`WITH w AS MATERIALIZED (SELECT d.nomor, d.jurnal, d.total, upper(btrim(i.cabang_faktur)) AS divisi, btrim(coalesce(i.customer_no, '')) AS customer_no, (i.raw_data #>> '{}')::jsonb AS j FROM ${dagangSql(jual)} AS d(nomor text, jurnal numeric, id bigint, total numeric, ubah timestamptz) JOIN sales_invoice i ON i.id = d.id LEFT JOIN laba_faktur f ON f.nomor = d.nomor
                WHERE btrim(i.cabang_faktur) <> '' AND ${tahan} IS NOT TRUE AND (f.nomor IS NULL OR f.tanggal <> ${tanggal}::date OR f.jurnal <> d.jurnal OR abs(f.total - d.total) >= 0.01 OR abs(f.dpp - coalesce(nullif(i.dpp, 0), i.total_amount::numeric, 0)) >= 0.02 OR f.divisi <> upper(btrim(i.cabang_faktur)) OR f.customer_no <> btrim(coalesce(i.customer_no, '')))),
            h AS (SELECT w.*, ${jumlahBaris(sql`coalesce((x ->> 'grossAmount')::numeric, (x ->> 'unitPrice')::numeric * (x ->> 'quantity')::numeric, 0)`)} AS bruto, ${jumlahBaris(sql`(x ->> 'dppAmount')::numeric`)} AS dpp, coalesce((w.j ->> 'tax1Amount')::numeric, 0) AS ppn FROM w)
            INSERT INTO laba_faktur (nomor, jenis, tanggal, divisi, salesman_id, customer_no, jurnal, total, bruto, dpp, pokok, dibaca_pada)
            SELECT nomor, 'jual', ${tanggal}::date, divisi, CASE WHEN (j ->> 'masterSalesmanId') ~ '^[0-9]{1,15}$' THEN (j ->> 'masterSalesmanId')::bigint ELSE 0 END, customer_no, jurnal, round(total, 2), round(bruto, 2), round(CASE WHEN dpp = 0 THEN total - ppn ELSE dpp END, 2), round(jurnal - bruto - ppn, 2), ${kini} FROM h
                WHERE jurnal - bruto - ppn > -1 AND abs(coalesce((j ->> 'totalAmount')::numeric, 0) - total) < 0.01 AND (dpp = 0 OR abs(total - dpp - ppn) < 1) AND coalesce(j ->> 'inclusiveTax', '') <> 'true' AND coalesce(j ->> 'invoiceDp', '') <> 'true' AND coalesce((j ->> 'totalExpense')::numeric, 0) = 0
            ON CONFLICT (nomor) DO UPDATE SET jenis = excluded.jenis, tanggal = excluded.tanggal, divisi = excluded.divisi, salesman_id = excluded.salesman_id, customer_no = excluded.customer_no, jurnal = excluded.jurnal, total = excluded.total, bruto = excluded.bruto, dpp = excluded.dpp, pokok = excluded.pokok, dibaca_pada = excluded.dibaca_pada`);
        // Faktur yang berubah di Accurate tetapi belum bisa dihitung lagi tidak memakai angka lamanya; ia masuk hitungan "belum".
        await tx.execute(sql`DELETE FROM laba_faktur f USING ${dagangSql(jual)} AS d(nomor text, jurnal numeric, id bigint, total numeric, ubah timestamptz) WHERE f.nomor = d.nomor AND ${tahan} IS NOT TRUE AND (f.jurnal <> d.jurnal OR abs(f.total - coalesce(d.total, -1)) >= 0.01)`);
        // Jurnal retur tidak menyebut toko maupun Sales: tokonya dari salinan retur, Salesnya yang terakhir menjual divisi itu ke toko itu.
        if (isiRetur.length) await tx.execute(sql`INSERT INTO laba_faktur (nomor, jenis, tanggal, divisi, salesman_id, customer_no, jurnal, total, bruto, dpp, pokok, dibaca_pada)
            SELECT x.nomor, 'retur', ${tanggal}::date, x.divisi, coalesce(o.salesman_id, 0), coalesce(r.customer_no, ''), x.jurnal, coalesce(r.total, 0), x.bruto, x.dpp, x.pokok, ${kini} FROM jsonb_to_recordset(${JSONB(isiRetur)}) AS x(nomor text, divisi text, jurnal numeric, bruto numeric, dpp numeric, pokok numeric)
            LEFT JOIN LATERAL (SELECT btrim(customer_no) AS customer_no, round(total_amount::numeric, 2) AS total FROM sales_return WHERE number = x.nomor ORDER BY id DESC LIMIT 1) r ON true
            LEFT JOIN LATERAL (SELECT salesman_id FROM omzet_barang_hari WHERE customer_no = r.customer_no AND upper(cabang) = x.divisi AND tanggal <= ${tanggal}::date AND salesman_id <> 0 ORDER BY tanggal DESC LIMIT 1) o ON true
            ON CONFLICT (nomor) DO UPDATE SET jenis = excluded.jenis, tanggal = excluded.tanggal, divisi = excluded.divisi, salesman_id = coalesce(nullif(excluded.salesman_id, 0), laba_faktur.salesman_id), customer_no = excluded.customer_no, jurnal = excluded.jurnal, total = excluded.total, bruto = excluded.bruto, dpp = excluded.dpp, pokok = excluded.pokok, dibaca_pada = excluded.dibaca_pada`);
        for (let i = 0; i < isiLain.length; i += 200) {
            const x = isiLain.slice(i, i + 200), isi = x.flatMap((y) => y.baris);
            await tx.execute(sql`DELETE FROM laba_jurnal WHERE id::text = ANY(${larik(x.map((y) => y.b.id))}::text[])`);
            await tx.insert(labaJurnal).values(x.map((y) => ({ id: y.b.id, tanggal, total: y.b.total, dibacaPada: waktu })));
            if (isi.length) await tx.insert(labaBaris).values(isi);
        }
        const [{ n, tertahan }] = (await tx.execute(sql`SELECT count(*)::int AS n, count(*) FILTER (WHERE f.jurnal <> d.jurnal)::int AS tertahan FROM laba_faktur f LEFT JOIN ${dagangSql(jual)} AS d(nomor text, jurnal numeric) ON d.nomor = f.nomor WHERE f.tanggal = ${tanggal}::date AND f.jenis = 'jual'`)).rows as { n: number; tertahan: number }[], hasil = { faktur: jual.length, retur: retur.length, lain: lain.length, belum: jual.length - n }, /** Faktur yang belum kebagian diambil ulang membuat tanggalnya dibaca lagi, bukan menunggu seminggu. */ sisa = tertahan + (penuh ? hasil.belum : 0), kurang = gagal + sisa;
        // Jurnal yang gagal dibaca dicatat jumlahnya: tanggalnya tetap dibagi ke barang supaya semua tingkat berjumlah sama, tetapi dihitung belum selesai dan dibaca lagi.
        await tx.execute(sql`INSERT INTO laba_hari (tanggal, faktur, retur, lain, belum, kurang, dibaca_pada) VALUES (${tanggal}::date, ${hasil.faktur}, ${hasil.retur}, ${hasil.lain}, ${hasil.belum}, ${kurang}, ${kini})
            ON CONFLICT (tanggal) DO UPDATE SET faktur = excluded.faktur, retur = excluded.retur, lain = excluded.lain, belum = excluded.belum, kurang = excluded.kurang, dibaca_pada = excluded.dibaca_pada`);
        return { hasil, sisa };
    });
}

/** Akun yang saldonya bisa dibandingkan langsung dengan jumlah di sini, ditulis menurut tanda saldo di Accurate. */
const COCOK = { "400001": sql`(SELECT sum(bruto) FROM laba_faktur WHERE jenis = 'jual')`, "400002": sql`-(SELECT sum(bruto) FROM laba_faktur WHERE jenis = 'retur')`, "400003": sql`(SELECT sum(CASE jenis WHEN 'jual' THEN dpp - bruto ELSE bruto - dpp END) FROM laba_faktur)`, [POKOK]: sql`(SELECT sum(CASE jenis WHEN 'jual' THEN pokok ELSE -pokok END) FROM laba_faktur)` } as const;
/** Simpan saldo Accurate dan jumlah di sini pada malam yang sama (Q296). Saldo Accurate menumpuk sejak awal pembukuan, jadi yang dibandingkan perubahannya antarmalam, bukan angkanya. */
export async function cocokkanSaldo(saldo: readonly Obj[], tanggal: string): Promise<void> {
    for (const [no, kita] of Object.entries(COCOK)) {
        const a = saldo.find((r) => teks(r.no) === no);
        if (typeof a?.balance !== "number") continue;
        await db.execute(sql`INSERT INTO laba_cocok (tanggal, akun, accurate, kita) SELECT ${tanggal}::date, ${no}, round(${a.balance}::numeric, 2), round(coalesce(${kita}, 0) + (SELECT coalesce(sum(CASE WHEN ${no === POKOK} THEN nilai ELSE -nilai END), 0) FROM laba_baris WHERE akun = ${no}), 2)
            ON CONFLICT (tanggal, akun) DO UPDATE SET accurate = excluded.accurate, kita = excluded.kita`);
    }
}
