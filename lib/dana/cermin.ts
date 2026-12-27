/*
 * Tujuan: Salinan dokumen Accurate yang menjadi jejak uang klaim (owner Q241, Q249): kwitansi promo yang dipotong dari tagihan toko (akun 110512 di pelunasan) dan klaim yang dipotong dari pembayaran ke pemasok (110507, 710005).
 *   Daftar pelunasan sudah menyebut jumlah potongannya, jadi hanya yang ada potongannya yang dibuka (±25 per hari dari ±900). Satu dokumen yang gagal dibaca membiarkan salinan lamanya apa adanya, tidak menghentikan
 *   yang lain, dan dicoba lagi dengan jeda yang makin panjang; harinya baru dianggap selesai bila semua dokumennya terbaca.
 * Caller: ./jadwal. Uji: ./dana-pg.test.ts. Dependensi: lib/accurate-{401,baca}, lib/profil-principal/peta. Main Functions: potonganToko, potonganBeli, bacaToko, bacaBeli, hariToko.
 * Side Effects: HTTP GET Accurate; tulis dana_baris, dana_baca. Tidak menulis ke Accurate.
 */
import { and, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import { danaBaca, danaBaris } from "@/db/schema";
import { SesiAccurateHabis, TokenAccurateMati } from "@/lib/accurate-401";
import { daftar, keAccurate, rincian, type Obj } from "@/lib/accurate-baca";
import { db } from "@/lib/db";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { iso } from "@/lib/gudang/cermin";
import { baris } from "@/lib/gudang/db";
import { muatPeta, type Peta } from "@/lib/profil-principal/peta";
import { sebabGalat } from "@/lib/sebab-galat";
import type { AccurateCredentials } from "@/lib/sync";

export const AKUN_TOKO = ["110512"] as const, AKUN_BELI = ["110507", "710005"] as const;
/** Dokumen dibaca sampai sekian hari ke belakang. */
export const SEJAK_HARI = 120;
const MIN_POTONGAN = 100;
type Baris = Omit<typeof danaBaris.$inferInsert, "dibacaPada">;
const teks = (o: unknown, k: string) => String((o as Obj | null)?.[k] ?? "").replace(/\s+/g, " ").trim(), rapi = (n: number) => Math.round(n * 100) / 100;

/** detail.do -> satu baris per potongan berakun `akun`. null = bentuknya tidak dikenal, jadi salinan lama dibiarkan. */
function potongan(d: Obj, jenis: Baris["jenis"], akun: readonly string[], pihak: string): Baris[] | null {
    const tanggal = iso(d.transDate), nomor = teks(d, "number"), dokumenId = Number(d.id);
    if (!tanggal || !nomor || !(dokumenId > 0) || !Array.isArray(d.detailInvoice)) return null;
    const hasil: Baris[] = [];
    let urut = 0;
    for (const f of d.detailInvoice as Obj[]) for (const x of Array.isArray(f.detailDiscount) ? f.detailDiscount as Obj[] : []) {
        const no = teks(x.account, "no"), nilai = x.amount;
        if (typeof nilai !== "number" || !no) return null;
        urut++;
        if (akun.includes(no) && nilai !== 0) hasil.push({ jenis, dokumenId, urut, nomor, tanggal, pihak, faktur: teks(f.invoice, "number") || teks(f, "invoiceNo"), akun: no, nilai: rapi(nilai), ket: [teks(x, "discountNotes"), teks(d, "description")].filter((t, i, a) => t && a.indexOf(t) === i).join(" · ").slice(0, 300) });
    }
    return hasil;
}
export const potonganToko = (d: Obj) => potongan(d, "toko", AKUN_TOKO, teks(d.customer, "name"));
export const potonganBeli = (d: Obj) => potongan(d, "beli", AKUN_BELI, teks(d.vendor, "name"));

/** Principal kwitansi toko = principal yang barangnya paling banyak di faktur itu; satu faktur bisa milik divisi campuran. */
async function principalFaktur(nomor: readonly string[]): Promise<Map<string, string>> {
    if (!nomor.length) return new Map();
    const r = await baris<{ nomor: string; code: string }>(sql`WITH f AS MATERIALIZED (SELECT number, (raw_data #>> '{}')::jsonb AS j FROM sales_invoice WHERE number = ANY(${`{${nomor.map((n) => JSON.stringify(n)).join(",")}}`}::text[]) AND cabang_faktur IS NOT NULL),
        isi AS (SELECT f.number, a.code, sum(coalesce((x ->> 'dppAmount')::numeric, 0)) AS dpp FROM f CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(f.j -> 'detailItem') = 'array' THEN f.j -> 'detailItem' ELSE '[]'::jsonb END) x
            JOIN (SELECT upper(btrim(a.alias_asli)) AS k, p.code FROM principal_alias a JOIN principal p ON p.id = a.principal_id WHERE a.jenis = 'kode_master_barang') a ON a.k = upper(left(btrim(coalesce(x -> 'item' ->> 'no', x ->> 'itemNo')), 2)) GROUP BY 1, 2)
        SELECT DISTINCT ON (number) number AS nomor, code FROM isi ORDER BY number, dpp DESC, code`);
    return new Map(r.map((x) => [x.nomor, x.code]));
}
/** Yang gagal dibaca ditunda 20 menit, lalu dua kali lipat tiap gagal lagi, paling lama 12 jam. Ingatan proses: sesudah aplikasi menyala ulang semuanya dicoba lagi. */
const tunda = new Map<string, { gagal: number; lagi: number }>();
const gagalBaca = (kunci: string, kini: number) => { const gagal = (tunda.get(kunci)?.gagal ?? 0) + 1; tunda.set(kunci, { gagal, lagi: kini + Math.min(10 * 2 ** gagal, 720) * 60_000 }); };
const ditunda = (jenis: Baris["jenis"], kini: number) => `{${[...tunda].flatMap(([k, t]) => (k.startsWith(`${jenis}|`) && t.lagi > kini ? [JSON.stringify(k.slice(jenis.length + 1))] : [])).join(",")}}`;
/** Buka tiap dokumen, 4 sekaligus. Login Accurate yang habis menghentikan semuanya; kegagalan lain hanya mengenai dokumennya sendiri, kecuali enam kali berturut-turut: Accuratenya yang terganggu, jadi sisanya menunggu giliran berikutnya. */
async function buka(creds: AccurateCredentials, jalur: string, ids: readonly number[], urai: (d: Obj) => Baris[] | null): Promise<{ isi: Baris[]; gagal: number[]; /** Belum sempat dicoba. */ belum: number[]; sebab: string }> {
    const hasil = { isi: [] as Baris[], gagal: [] as number[], belum: [] as number[], sebab: "" };
    let i = 0, beruntun = 0;
    await Promise.all(Array.from({ length: 4 }, async () => {
        for (let k = i++; k < ids.length; k = i++) {
            try {
                const b = urai((await rincian(creds, jalur, [ids[k]]))[0] as Obj);
                if (!b) throw new Error("bentuk rinciannya tidak dikenal");
                hasil.isi.push(...b); beruntun = 0;
            } catch (e) {
                if (e instanceof TokenAccurateMati || e instanceof SesiAccurateHabis) { i = ids.length; throw e; }
                hasil.gagal.push(ids[k]); hasil.sebab ||= sebabGalat(e) ?? "sebabnya tidak diketahui";
                if (++beruntun >= 6) { hasil.belum.push(...ids.slice(i)); i = ids.length; }
            }
        }
    }));
    return hasil;
}
/** `dokumen` = yang terbaca; `gagal` = salinan lamanya dibiarkan walaupun tanggalnya `hari`. */
async function simpan(jenis: Baris["jenis"], dokumen: readonly number[], hari: string | null, gagal: readonly number[], isi: readonly Baris[], baca: { kunci: string; nilai: number | null }[], pada: Date) {
    await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`dana_baris|${jenis}`}))`);
        const milik = or(...(dokumen.length ? [inArray(danaBaris.dokumenId, [...dokumen])] : []), ...(hari ? [and(eq(danaBaris.tanggal, hari), ...(gagal.length ? [notInArray(danaBaris.dokumenId, [...gagal])] : []))] : []));
        if (milik) await tx.delete(danaBaris).where(and(eq(danaBaris.jenis, jenis), milik));
        if (isi.length) await tx.insert(danaBaris).values(isi.map((b) => ({ ...b, dibacaPada: pada })));
        for (const b of baca) await tx.insert(danaBaca).values({ jenis, ...b, dibacaPada: pada }).onConflictDoUpdate({ target: [danaBaca.jenis, danaBaca.kunci], set: { nilai: b.nilai, dibacaPada: pada } });
    });
}

/** Tanggal pelunasan yang perlu dibaca, yang paling perlu lebih dulu: hari ini tiap jam, tiga hari terakhir tiap 6 jam, dua minggu terakhir tiap hari, sisanya seminggu sekali (pelunasan lama masih bisa diubah). Tanggal yang baru gagal menunggu gilirannya lagi, supaya tidak menahan tanggal lain. */
export async function hariToko(hariIni: string, maks: number, kini = new Date()): Promise<string[]> {
    return (await baris<{ t: string }>(sql`SELECT t::text AS t FROM (SELECT d::date AS t, ${hariIni}::date - d::date AS umur, b.dibaca_pada AS b FROM generate_series(${hariIni}::date - ${SEJAK_HARI}::int, ${hariIni}::date, interval '1 day') d LEFT JOIN dana_baca b ON b.jenis = 'toko' AND b.kunci = d::date::text) x
        WHERE t::text <> ALL(${ditunda("toko", kini.getTime())}::text[]) AND (b IS NULL OR b < ${kini.toISOString()}::timestamptz - CASE WHEN umur = 0 THEN interval '1 hour' WHEN umur <= 3 THEN interval '6 hours' WHEN umur <= 14 THEN interval '1 day' ELSE interval '7 days' END) ORDER BY umur > 3, b IS NOT NULL, umur LIMIT ${maks}`)).map((x) => x.t);
}
export async function bacaToko(creds: AccurateCredentials, tanggal: string): Promise<number> {
    try { const n = await bacaHari(creds, tanggal); tunda.delete(`toko|${tanggal}`); return n; } catch (e) { if (!(e instanceof TokenAccurateMati || e instanceof SesiAccurateHabis)) gagalBaca(`toko|${tanggal}`, Date.now()); throw e; }
}
async function bacaHari(creds: AccurateCredentials, tanggal: string): Promise<number> {
    const pada = new Date(), semua = await daftar(creds, "/sales-receipt/list.do", { fields: "id,number,transDate,totalDiscount", "filter.transDate.op": "EQUAL", "filter.transDate.val": keAccurate(tanggal) });
    // Tanpa jumlah potongan, dokumen yang berpotongan tidak bisa dipilih: lebih baik gagal daripada mencatat hari itu kosong.
    if (semua.length && semua.every((r) => typeof r.totalDiscount !== "number")) throw new Error("daftar pelunasan tanpa jumlah potongan");
    const id = semua.filter((r) => Math.abs(Number(r.totalDiscount ?? 0)) > MIN_POTONGAN).map((r) => Number(r.id)), { isi: b, sebab, ...sisa } = await buka(creds, "/sales-receipt/detail.do", id, potonganToko), gagal = [...sisa.gagal, ...sisa.belum];
    const p = await principalFaktur([...new Set(b.map((x) => x.faktur).filter(Boolean))]);
    await simpan("toko", id.filter((x) => !gagal.includes(x)), tanggal, gagal, b.map((x) => ({ ...x, principal: p.get(x.faktur) ?? "" })), gagal.length ? [] : [{ kunci: tanggal, nilai: null }], pada);
    if (gagal.length) throw new Error(`${gagal.length} dari ${id.length} pelunasan belum terbaca: ${sebab}`);
    return b.length;
}

/** Pembayaran pemasok dari salinan kas_bayar: yang belum pernah dibuka, nilainya berubah, atau sudah seminggu. Hasil = jumlah yang terbaca; yang gagal ditunda dan disebut lewat galat sesudah yang lain tersimpan. */
export async function bacaBeli(creds: AccurateCredentials, hariIni: string, maks: number): Promise<number> {
    const perlu = await baris<{ id: number; nilai: number }>(sql`SELECT k.id::float8 AS id, k.nilai::float8 AS nilai FROM kas_bayar k LEFT JOIN dana_baca b ON b.jenis = 'beli' AND b.kunci = k.id::text
        WHERE k.tanggal >= ${tambahHari(hariIni, -SEJAK_HARI)}::date AND k.id::text <> ALL(${ditunda("beli", Date.now())}::text[]) AND (b.kunci IS NULL OR b.nilai IS DISTINCT FROM k.nilai OR b.dibaca_pada < now() - interval '7 days') ORDER BY b.kunci IS NOT NULL, k.tanggal DESC LIMIT ${maks}`);
    await buangHilang(hariIni);
    if (!perlu.length) return 0;
    const pada = new Date(), peta: Peta = await muatPeta(), { isi, sebab, ...sisa } = await buka(creds, "/purchase-payment/detail.do", perlu.map((x) => x.id), potonganBeli), gagal = [...sisa.gagal, ...sisa.belum], jadi = perlu.filter((x) => !gagal.includes(x.id));
    if (jadi.length) await simpan("beli", jadi.map((x) => x.id), null, [], isi.map((b) => ({ ...b, principal: peta.kode(b.pihak) ?? "" })), jadi.map((x) => ({ kunci: String(x.id), nilai: x.nilai })), pada);
    for (const x of jadi) tunda.delete(`beli|${x.id}`);
    for (const x of sisa.gagal) gagalBaca(`beli|${x}`, Date.now());
    if (gagal.length) throw new Error(`${gagal.length} dari ${perlu.length} pembayaran pemasok belum terbaca: ${sebab}`);
    return perlu.length;
}
/** Pembayaran yang sudah dihapus dari Accurate ikut hilang dari salinannya. Hanya bila kas_bayar memang terisi. */
const buangHilang = (hariIni: string) => db.execute(sql`DELETE FROM dana_baris d WHERE jenis = 'beli' AND tanggal >= ${tambahHari(hariIni, -SEJAK_HARI)}::date AND EXISTS (SELECT 1 FROM kas_bayar) AND NOT EXISTS (SELECT 1 FROM kas_bayar k WHERE k.id = d.dokumen_id)`);
