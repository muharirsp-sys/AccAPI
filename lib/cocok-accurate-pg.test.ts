/* Pencocokan salinan dengan Accurate (owner 25 Des 2026) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): skema sekali-pakai, Accurate dipalsukan lewat
 * globalThis.fetch. Dibuktikan: hanya bulan/hari yang berbeda yang ditelusuri; yang terbukti tiada dibuang, yang belum ada diisi, yang pindah tanggal dibetulkan; jawaban
 * selain "tidak tepat", daftar terpotong, dan database lain tidak membuang apa pun. Data contoh generik. Tanpa env dilewati. */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_ca_${randomUUID().slice(0, 8)}`;
const CREDS = { databaseId: "db-uji-ca", sessionHost: "http://accurate.uji", sessionId: "s", apiKey: "k" };
let admin: Pool, pool: Pool, cocok: typeof import("./cocok-accurate.ts"), dbMod: typeof import("./db.ts");
const fetchAsli = globalThis.fetch, dbAsli = process.env.ACCURATE_INVOICE_DB_ID;

type Dok = { id: number; transDate?: string };
const ACC: Record<string, Dok[]> = {}, PESAN: Record<string, string> = { "sales-invoice": "Faktur Penjualan", "sales-return": "Retur Penjualan", customer: "Pelanggan", item: "Barang & Jasa" };
let diminta: string[] = [], jawabTiada: ((modul: string, id: number) => unknown) | null = null, daftarMati = false;
const rinci = (modul: string, d: Dok) => modul === "customer" ? { id: d.id, customerNo: `C-${d.id}`, name: "TOKO UJI" } : modul === "item" ? { id: d.id, no: `B-${d.id}`, name: "BARANG UJI" }
    : { id: d.id, number: `${modul === "sales-return" ? "RJN" : "INV"}/2612/UJ${d.id}`, transDate: d.transDate, customer: { customerNo: "C-1", name: "TOKO UJI" }, totalAmount: 1000, primeOwing: 0, statusName: "Lunas", lastUpdate: "05/12/2026 10:00:00", detailItem: [] };
const iso = (t: string) => t.split("/").reverse().join("-");
function palsukan() {
    globalThis.fetch = (async (alamat: string | URL) => {
        const u = new URL(String(alamat)), [, modul, aksi] = /\/([a-z-]+)\/([a-z]+)\.do$/.exec(u.pathname)!, q = u.searchParams, jawab = (x: unknown) => new Response(JSON.stringify(x), { status: 200, headers: { "content-type": "application/json" } });
        diminta.push(`${modul} ${aksi} ${q.get("id") ?? q.get("filter.transDate.val[0]") ?? ""}`.trim());
        if (aksi === "detail") { const d = ACC[modul].find((x) => x.id === Number(q.get("id"))); return jawab(d ? { s: true, d: rinci(modul, d) } : jawabTiada?.(modul, Number(q.get("id"))) ?? { s: false, d: [`${PESAN[modul]} tidak tepat`] }); }
        if (daftarMati && modul === "customer") return jawab({ s: false, d: ["Sedang sibuk"] });
        const a = q.get("filter.transDate.val[0]"), b = q.get("filter.transDate.val[1]"), isi = ACC[modul].filter((x) => !a || (iso(x.transDate!) >= iso(a) && iso(x.transDate!) <= iso(b!))), hal = Number(q.get("sp.page"));
        return jawab({ s: true, d: isi.slice((hal - 1) * 100, hal * 100).map((x) => ({ id: x.id })), sp: { page: hal, pageCount: Math.max(1, Math.ceil(isi.length / 100)), rowCount: isi.length } });
    }) as typeof fetch;
}
const jalan = (cekSaja = false) => { diminta = []; return cocok.cocokkanAccurate(CREDS, { cekSaja, tunggu: async () => {} }); };
const ids = async (t: string) => (await pool.query(`SELECT id::int AS id FROM ${t} ORDER BY id`)).rows.map((r) => r.id);

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 2 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of ["sales_invoice", "sales_invoice_line_change", "customer", "item", "branch", "sales_return", "retur_barang", "sync_state", "limit_hendra_ubah", "limit_menit_simpan"])
        await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
    const u = new URL(PG_URL);
    u.searchParams.set("options", `-c search_path=${skema},public`);
    pool = new Pool({ connectionString: u.toString(), max: 2 });
    process.env.DATABASE_URL = u.toString();
    process.env.ACCURATE_INVOICE_DB_ID = CREDS.databaseId;
    dbMod = await import("./db.ts");
    cocok = await import("./cocok-accurate.ts");
    palsukan();
});
after(async () => {
    if (!PG_URL) return;
    globalThis.fetch = fetchAsli;
    if (dbAsli === undefined) delete process.env.ACCURATE_INVOICE_DB_ID; else process.env.ACCURATE_INVOICE_DB_ID = dbAsli;
    await pool?.end(); await dbMod?.pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${skema} CASCADE`); await admin.end();
});
beforeEach(async () => {
    if (!PG_URL) return;
    jawabTiada = null;
    await pool.query("TRUNCATE sales_invoice, sales_return, retur_barang, customer, item");
    // Accurate: faktur 1–3 (1 pindah ke 3 Des, 3 belum ada di salinan); retur 11; pelanggan 21; barang 31.
    ACC["sales-invoice"] = [{ id: 1, transDate: "03/12/2026" }, { id: 2, transDate: "02/12/2026" }, { id: 3, transDate: "02/12/2026" }, { id: 5, transDate: "09/11/2026" }];
    ACC["sales-return"] = [{ id: 11, transDate: "02/12/2026" }]; ACC.customer = [{ id: 21 }]; ACC.item = [{ id: 31 }];
    await pool.query(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, total_amount) VALUES (1,'INV/1','01/12/2026','C-1',1), (2,'INV/2','02/12/2026','C-1',1), (4,'DFT.4','01/12/2026','C-1',1), (6,'DFT.6','01/12/2026','C-1',1), (5,'INV/5','09/11/2026','C-1',1)`);
    await pool.query(`INSERT INTO sales_return (id, number, trans_date, customer_no, total_amount) VALUES (11,'RJN/11','02/12/2026','C-1',1), (12,'RJN/12','02/12/2026','C-1',1)`);
    await pool.query(`INSERT INTO customer (id, "customerNo", name) VALUES (21,'C-21','TOKO'), (22,'C-22','TOKO')`);
    await pool.query(`INSERT INTO item (id, no, name) VALUES (31,'B-31','BARANG'), (32,'B-32','BARANG')`);
});

test("yang dihapus di Accurate dibuang, yang belum ada diisi, dan hanya bulan yang berbeda ditelusuri", { skip: pgSkip }, async () => {
    const h = await jalan();
    assert.equal(h.cocok, true, JSON.stringify(h));
    assert.deepEqual([await ids("sales_invoice"), await ids("sales_return"), await ids("customer"), await ids("item")], [[1, 2, 3, 5], [11], [21], [31]]);
    assert.deepEqual(h.jenis.faktur, { salinan: 4, accurate: 4, dibuang: [4, 6], diisi: [3], dibetulkan: [1], gagal: [] });
    assert.equal((await pool.query("SELECT trans_date FROM sales_invoice WHERE id = 1")).rows[0].trans_date, "03/12/2026");
    assert.equal(diminta.filter((x) => /^sales-invoice list \d\d\/11\/2026/.test(x)).length, 1, "November sama: satu panggilan saja");
    // Sudah sama: tidak ada satu pun dokumen yang dibuka.
    assert.equal((await jalan()).cocok, true);
    assert.deepEqual(diminta.filter((x) => x.includes("detail")), []);
    // Bulan yang di salinan masih kosong ikut diperiksa; yang terlalu lama untuk ditelusuri tetap dilaporkan belum cocok.
    ACC["sales-invoice"].push({ id: 7, transDate: "15/10/2026" }); assert.deepEqual((await jalan()).jenis.faktur, { salinan: 5, accurate: 5, dibuang: [], diisi: [7], dibetulkan: [], gagal: [] });
    ACC["sales-invoice"].push({ id: 8, transDate: "15/10/2019" }); const lama = await jalan(); assert.deepEqual([lama.cocok, lama.jenis.faktur], [false, { salinan: 5, accurate: 6, dibuang: [], diisi: [], dibetulkan: [], gagal: [] }]);
    // Baris tanpa tanggal ditanyakan langsung, jadi tidak menutupi dokumen yang belum ada.
    await pool.query("INSERT INTO sales_invoice (id, number, trans_date, customer_no, total_amount) VALUES (9,'DFT.9',NULL,'C-1',1)"); assert.deepEqual((await jalan()).jenis.faktur, { salinan: 5, accurate: 6, dibuang: [9], diisi: [], dibetulkan: [], gagal: [] });
    // Seratus lebih dokumen yang hanya pindah bulan dihitung sekali, jadi tetap dibetulkan.
    ACC["sales-invoice"].pop(); for (let i = 100; i < 201; i++) ACC["sales-invoice"].push({ id: i, transDate: "04/12/2026" }); await pool.query("INSERT INTO sales_invoice (id, number, trans_date, customer_no, total_amount) SELECT g, 'INV/' || g, '02/11/2026', 'C-1', 1 FROM generate_series(100, 200) g");
    const pindah = await jalan(); assert.deepEqual([pindah.cocok, (pindah.jenis.faktur as { dibetulkan: number[] }).dibetulkan.length], [true, 101]); ACC["sales-invoice"].splice(-102);
});
test("hanya memeriksa: calonnya dilaporkan, tidak ada yang berubah", { skip: pgSkip }, async () => {
    const h = await jalan(true);
    assert.equal(h.cocok, false);
    assert.deepEqual((h.jenis.faktur as { calon: unknown }).calon, { lebih: [1, 4, 6], kurang: [3, 1] });
    assert.deepEqual([await ids("sales_invoice"), await ids("item")], [[1, 2, 4, 5, 6], [31, 32]]);
});
test("jawaban yang bukan bukti hapus, daftar terpotong, dan database lain tidak membuang apa pun", { skip: pgSkip }, async () => {
    jawabTiada = () => ({ s: false, d: ["Data Session Key tidak tepat"] });
    const h = await jalan();
    assert.equal(h.cocok, false);
    assert.deepEqual([await ids("sales_return"), await ids("customer"), await ids("item")], [[11, 12], [21, 22], [31, 32]]);
    jawabTiada = null;
    await pool.query("INSERT INTO customer (id, \"customerNo\", name) SELECT g, 'C-' || g, 'TOKO' FROM generate_series(1000, 1300) g");
    const banyak = await jalan();
    assert.deepEqual(banyak.jenis.pelanggan, { salinan: 303, accurate: 1, dibuang: [], diisi: [], dibetulkan: [], gagal: [], terlaluBanyak: true }); assert.equal(banyak.cocok, false);
    assert.equal((await ids("customer")).length, 303);
    // Yang selalu gagal dibaca dicoba dua kali, dan tidak menahan yang antre di belakangnya.
    await pool.query("DELETE FROM customer WHERE id > 1010"); jawabTiada = (m, id) => (m === "customer" && id < 1006 ? { s: false, d: ["Sedang sibuk"] } : null);
    const sibuk = (await jalan()).jenis.pelanggan as { gagal: unknown[]; dibuang: number[] }; assert.deepEqual([sibuk.gagal.length, sibuk.dibuang, diminta.filter((x) => x.startsWith("customer detail")).length], [7, [1006, 1007, 1008, 1009, 1010], 12 + 7]);
    // Daftarnya pun tidak terbaca = Accurate sedang bermasalah: berhenti sesudah lima, yang lain tidak ditanyakan.
    await pool.query("INSERT INTO customer (id, \"customerNo\", name) SELECT g, 'C-' || g, 'TOKO' FROM generate_series(1006, 1010) g"); jawabTiada = (m) => { if (m === "customer") daftarMati = diminta.filter((x) => x.startsWith("customer detail")).length === 5; return { s: false, d: ["Sedang sibuk"] }; };
    const mati = await jalan(), m = mati.jenis.pelanggan as { accurate: number | null; gagal: { error: string }[] }; daftarMati = false;
    assert.deepEqual([mati.cocok, m.accurate, m.gagal.length, m.gagal.filter((g) => /^Belum diperiksa: Accurate/.test(g.error)).length, diminta.filter((x) => x.startsWith("customer detail")).length, (await ids("customer")).length], [false, null, 12, 7, 5, 13]);
    await assert.rejects(cocok.cocokkanAccurate({ ...CREDS, databaseId: "lain" }), /bukan database faktur/);
});
