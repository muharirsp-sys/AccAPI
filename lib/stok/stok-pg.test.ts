/* Stok yang bisa dipesan (0069) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): skema sekali pakai, data rekaan, FastAPI dan Accurate TIRUAN. Tanpa env dilewati. */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import type { Obj } from "../accurate-baca.ts";
import type { AccurateCredentials } from "../sync.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "", skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const TABEL = ["item", "branch", "customer", "invoice_outbox", "invoice_outbox_event", "omzet_barang_hari", "sync_state", "item_selling_price", "sales_profile", "user", "app_setting"];
const skema = `uji_sisa_${randomUUID().slice(0, 8)}`, HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date()), mundur = (n: number) => new Date(Date.parse(HARI) - n * 86_400_000).toISOString().slice(0, 10), jam = (menit: number) => new Date(Date.now() - menit * 60_000).toISOString();
const SEMUA = { semua: true } as const, akun = (id: string, ...izin: string[]) => ({ id, nama: id.toUpperCase(), izin: new Set(izin) }), P = akun("petugas", "stok.atur"), S = akun("sales", "websales.create"), ALASAN = "alasan yang cukup";
const keAccurate = (iso: string) => iso.split("-").reverse().join("/"); // lib/accurate-baca membuka lib/db sebelum skema uji siap
const creds = { sessionHost: "https://accurate.uji", sessionId: "s", apiKey: "k", databaseId: "1" } as unknown as AccurateCredentials;
const fetchAsli = globalThis.fetch, kode = (h: object) => (h as { galat?: { kode: string; status: number } }).galat?.status;
let admin: Pool, pool: Pool, st: typeof import("./db.ts"), so: typeof import("./so.ts");
const q = async (t: string, v?: unknown[]) => (await pool.query(t, v)).rows;

type Pesan = { id: string; minta?: string; jenis?: string; tanggal?: string; pada?: string; isi: [string, string, string][] };
let web: Pesan[] = [], webRusak = false, kursor: string[] = [];
let detail: Record<number, Obj | "gagal"> = {}, dibaca: string[] = [];
const balas = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
async function tiruan(url: string | URL | Request): Promise<Response> {
    const u = new URL(String(url));
    if (u.pathname === "/orders/berjalan") {
        kursor.push(u.searchParams.get("sesudah")!);
        return webRusak ? balas({}, 503) : balas({ ok: true, orders: web.filter((o) => o.jenis === "permintaan" || (o.pada ?? jam(60)) >= u.searchParams.get("sesudah")!).map((o) => ({ id: o.id, jenis: o.jenis ?? "order", outlet: `TOKO ${o.id}`, customer_no: "C-1", order_date: o.tanggal ?? HARI,
            created_at: o.pada ?? jam(60), minta: o.minta ?? "", pada: o.minta ? jam(90) : o.pada ?? jam(60), lines: o.isi.map(([code, unit, quantity]) => ({ code, unit, quantity })) })) });
    }
    dibaca.push(`${u.pathname.split("/api")[1]}${u.search}`);
    if (u.pathname.endsWith("/detail.do")) { const d = detail[Number(u.searchParams.get("id"))]; return d === "gagal" ? balas({ s: false, d: "galat uji" }) : balas({ s: true, d }); }
    const status = u.searchParams.get("filter.status.val"), rows = Object.entries(detail).filter(([, d]) => (d as Obj).status === status || (d === "gagal" && status === "QUEUE")).map(([id, d]) => ({ id: Number(id), number: (d as Obj).number, transDate: (d as Obj).transDate, percentShipped: 0, customer: (d as Obj).customer, branch: { name: "DIVISI A" } }));
    return balas({ s: true, d: rows, sp: { pageCount: 1, rowCount: rows.length } });
}
const dok = (nomor: string, status: string, isi: [string, number, number][], tanggal = HARI): Obj => ({ number: nomor, transDate: keAccurate(tanggal), status, customer: { customerNo: "C-1", name: "TOKO SO" }, detailItem: isi.map(([no, pesan, kirim], i) => ({ id: i + 1, item: { no }, quantityDefault: pesan, shipQuantity: kirim, warehouse: { name: "GD01" } })) });
const bisa = async (no: string, untuk?: string) => { await st.alokasiBerjalan(true); return (await st.tersedia([no], SEMUA, untuk)).barang[no]?.bisa; };

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) {
        await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
        const w = await admin.query(`SELECT column_name k FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND is_nullable = 'NO' AND column_default IS NULL`, [skema, t]);
        for (const { k } of w.rows) await admin.query(`ALTER TABLE ${skema}."${t}" ALTER COLUMN "${k}" DROP NOT NULL`).catch(() => {});
    }
    const u = new URL(PG_URL); u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 4 });
    await pool.query(await readFile(new URL("../../db/migrations/0062_pusat_barang.sql", import.meta.url), "utf8")); // pencarian membaca nama lama/baru dan kemasan
    await pool.query(await readFile(new URL("../../db/migrations/0075_gudang.sql", import.meta.url), "utf8")); // barang bermasalah ikut mengurangi
    for (let i = 0; i < 2; i++) await pool.query(await readFile(new URL("../../db/migrations/0069_stok_order.sql", import.meta.url), "utf8")); // idempoten
    const { migrations } = await import(new URL("../../scripts/migrate-pg.mjs", import.meta.url).href) as { migrations: { nama: string; sudahAda: string; sql: string }[] }, m = migrations.find((x) => x.nama === "stok bisa dipesan")!;
    assert.equal((await pool.query(m.sudahAda)).rowCount, 1, "entri migrate-pg mengenali tabel yang sudah ada"); await pool.query(m.sql);
    await q(`INSERT INTO branch (id, name, default_branch, suspended) VALUES (1, 'DIVISI A', false, false), (2, 'DIVISI B', false, false)`);
    await q(`INSERT INTO customer (id, "customerNo", name, branch_id, branch_name, suspended, price_category_id) VALUES (1, 'C-1', 'TOKO SATU', 1, 'DIVISI A', false, 5), (2, 'C-2', 'TOKO DUA', 2, 'DIVISI B', false, 5)`);
    await q(`INSERT INTO item (id, no, name, suspended, branch_id, quantity, unit1_name, unit2_name, ratio2, unit1_id, unit2_id) VALUES (1, 'A', 'SABUN CONTOH', false, 1, 240, 'PCS', 'KRT', 24, 50, 51), (2, 'B', 'SAMPO CONTOH', false, 1, 100, 'PCS', NULL, NULL, 50, NULL),
        (3, 'C', 'BISKUIT CONTOH', false, 2, 10, 'PCS', NULL, NULL, 50, NULL), (4, 'D', 'TEH CONTOH', false, 1, NULL, 'PCS', NULL, NULL, 50, NULL)`);
    await q(`INSERT INTO item_selling_price (item_no, item_id, price_category_id, unit_name, branch_id, branch_name, price, effective_date) VALUES ('A', 1, 5, 'KRT', 1, 'DIVISI A', 48000, '2026-01-01')`);
    process.env.DATABASE_URL = u.toString();
    globalThis.fetch = tiruan as typeof fetch;
    st = await import("./db.ts"); so = await import("./so.ts");
});
after(async () => {
    globalThis.fetch = fetchAsli;
    if (!PG_URL) return;
    await (await import("../db.ts")).pool?.end?.();
    await pool?.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end();
});
beforeEach(async () => {
    if (!PG_URL) return;
    web = []; webRusak = false; detail = {}; dibaca = []; st.lupakan();
    await q(`TRUNCATE stok_so, stok_tahan, stok_lepas, stok_kurang, stok_kosong, invoice_outbox, invoice_outbox_event, omzet_barang_hari, sync_state`);
    await q(`UPDATE item SET quantity = CASE no WHEN 'A' THEN 240 WHEN 'B' THEN 100 WHEN 'C' THEN 10 END`);
});
const isiSo = (id: number, no: string, sisa: number, x: { tanggal?: string; gudang?: string; dibaca?: string } = {}) => q(`INSERT INTO stok_so (so_id, baris_id, so_no, tanggal, toko, item_no, gudang, sisa, dibaca_pada) VALUES ($1, 1, $2, $3, 'TOKO SO', $4, $5, $6, $7)`, [id, `SO.${id}`, x.tanggal ?? HARI, no, x.gudang ?? "GD01", sisa, x.dibaca ?? jam(0)]);
const antre = (id: string, state: string, isi: object[] = []) => q(`INSERT INTO invoice_outbox (order_id, customer_no, order_date, state, payload) VALUES ($1, 'C-1', $2, $3, $4)`, [id, HARI, state, JSON.stringify({ detailItem: isi })]);

test("PG sisa = stok dikurangi SO, order web, antrean faktur, dan tahanan; faktur jadi dan yang dibuang tidak dihitung dua kali", { skip }, async () => {
    assert.equal(await bisa("A"), 240);
    await isiSo(1, "A", 24); await isiSo(2, "A", 24, { tanggal: mundur(14), gudang: "" }); await isiSo(3, "A", 24, { tanggal: mundur(15) }); await isiSo(4, "A", 24, { gudang: "GUDANG LAIN" });
    assert.equal(await bisa("A"), 192, "lewat 14 hari dan gudang lain tidak ikut");
    web = [{ id: "order-0001", isi: [["A", "KRT", "2"], ["A", "PCS", "2"]] }, { id: "order-0002", isi: [["A", "KRT", "1"]] }, { id: "order-0003", isi: [["A", "KRT", "1"]] }, { id: "minta-0001", jenis: "permintaan", isi: [["A", "KRT", "1"]] }];
    assert.equal(await bisa("A"), 192 - 48 - 2 - 24 * 3);
    await antre("order-0001", "queued"); await antre("order-0002", "posted"); await q(`INSERT INTO invoice_outbox_event (order_id, jenis) VALUES ('order-0003', 'buang')`);
    assert.equal(await bisa("A"), 192 - 50 - 24, "di antrean tetap dihitung sekali; sudah jadi faktur dan dibuang tidak");
    await antre("PRINSIP:SO-9", "queued", [{ itemNo: "A", quantity: 1, itemUnitId: 51 }]); await antre("PRINSIP:SO-8", "posted", [{ itemNo: "A", quantity: 9, itemUnitId: 51 }]);
    assert.equal(await bisa("A"), 192 - 50 - 24 - 24);
    assert.deepEqual(await st.tambahTahan({ itemNo: "A", jenis: "pemeriksaan", jumlah: 1, satuan: "krt", alasan: ALASAN, sampai: "" }, P), { id: 1 });
    await st.tambahTahan({ itemNo: "A", jenis: "cadangan", jumlah: 4, satuan: "PCS", alasan: ALASAN, sampai: HARI }, P);
    const { barang: { A: a } } = await st.tersedia(["A"], SEMUA);
    assert.deepEqual([a.stok, a.dipesan, a.pemeriksaan, a.cadangan, a.bisa, a.teks], [240, 146, 24, 4, 66, "2 KRT 18 PCS"]);
    assert.equal(kode(await st.tambahTahan({ itemNo: "A", jenis: "cadangan", jumlah: 1, satuan: "LUSIN", alasan: ALASAN, sampai: "" }, P)), 400);
    await st.lepasTahan(1, ALASAN, P); assert.equal(kode(await st.lepasTahan(1, ALASAN, P)), 409); assert.equal(await bisa("A"), 90);
    await q(`UPDATE stok_tahan SET sampai = $1`, [mundur(1)]); assert.equal(await bisa("A"), 94, "tahanan yang lewat tanggalnya berhenti sendiri");
    assert.equal(await bisa("D"), null, "stok yang belum terbaca tidak ditebak");
});
test("PG dua order berebut stok terakhir: yang lebih dulu cukup, yang kedua kurang; dilepas = kembali cukup", { skip }, async () => {
    await q(`UPDATE item SET quantity = 24 WHERE no = 'A'`);
    web = [{ id: "order-dulu", pada: jam(10), isi: [["A", "KRT", "1"]] }, { id: "order-nanti", pada: jam(5), isi: [["A", "KRT", "1"]] }];
    assert.deepEqual([await bisa("A", "web:order-dulu"), await bisa("A", "web:order-nanti"), await bisa("A")], [24, 0, -24]);
    assert.deepEqual(await st.aturLepas({ dokumen: "web:order-dulu", aktif: true, alasan: ALASAN }, P), { dokumen: "web:order-dulu" });
    assert.deepEqual([await bisa("A", "web:order-dulu"), await bisa("A", "web:order-nanti")], [undefined, 24], "order yang dilepas tidak dinilai lagi");
    assert.equal(kode(await st.aturLepas({ dokumen: "web:order-dulu", aktif: true, alasan: ALASAN }, P)), 409);
    const r = await st.rinciBarang("A", SEMUA, true) as import("./db.ts").RinciStok; assert.deepEqual([r.order.map((o) => o.dokumen), r.dilepas.map((o) => [o.dokumen, o.alasan])], [["web:order-nanti"], [["web:order-dulu", ALASAN]]]);
    await st.aturLepas({ dokumen: "web:order-dulu", aktif: false, alasan: ALASAN }, P); assert.equal(await bisa("A"), -24);
    web.push({ id: "minta-0009", jenis: "permintaan", isi: [["A", "KRT", "1"]] }); assert.equal(kode(await st.aturLepas({ dokumen: "web:minta-0009", aktif: true, alasan: ALASAN }, P)), 409, "akan menjadi order bernomor lain");
});
test("PG order web: hanya yang baru diminta ulang; FastAPI mati = tetap dijawab dengan peringatan", { skip }, async () => {
    web = [{ id: "order-lama", pada: jam(30), isi: [["B", "PCS", "10"]] }]; await bisa("B"); kursor = [];
    web = [...web, { id: "order-baru", pada: jam(1), isi: [["B", "PCS", "5"], ["B", "DUS", "1"]] }];
    await st.alokasiBerjalan(true); const h = await st.tersedia(["B"], SEMUA);
    assert.equal(h.barang.B.dipesan, 15); assert.match(h.peringatan!, /1 baris order bersatuan tidak dikenal/); assert.ok(kursor[0] > jam(40), "kursor maju, bukan dari awal");
    webRusak = true; await st.alokasiBerjalan(true); const rusak = await st.tersedia(["B"], SEMUA);
    assert.deepEqual([rusak.barang.B.bisa, /Order Sales belum terbaca/.test(rusak.peringatan!)], [100, true]);
});
test("PG cakupan: Sales hanya divisinya, tanpa toko pemesan lain dan tanpa rincian gudang", { skip }, async () => {
    await isiSo(1, "A", 24); await isiSo(2, "C", 5); await st.alokasiBerjalan(true);
    const A = { semua: false, branchId: 1, branchName: "DIVISI A" } as Parameters<typeof st.tersedia>[1];
    assert.deepEqual(Object.keys((await st.tersedia(["A", "C"], A)).barang), ["A"]);
    assert.deepEqual([(await st.daftarBarang("", A)).rows.map((r) => r.no), (await st.daftarBarang("", SEMUA)).rows.map((r) => r.no), (await st.daftarBarang("contoh", A)).rows.map((r) => r.no)], [["A"], ["C", "A"], ["A", "B", "D"]]);
    const r = await st.rinciBarang("A", A, false) as import("./db.ts").RinciStok; assert.deepEqual([r.barang.dipesan, r.order, r.tahan], [24, [], []]); assert.equal(kode(await st.rinciBarang("C", A, false)), 404);
    const pintu = (async () => ({ rinci: async () => ({ detailWarehouseData: [{ name: "GD01", balance: 9 }, { name: "GUDANG DUA", balance: 48 }, { name: "GUDANG TIGA", balance: 0 }] }) })) as unknown as Parameters<typeof st.gudangLain>[3];
    assert.deepEqual([await st.gudangLain("A", A, false, pintu), await st.gudangLain("A", SEMUA, true, pintu)], [{ ada: true, gudang: [] }, { ada: true, gudang: [{ nama: "GUDANG DUA", teks: "2 KRT" }] }]);
    assert.equal(kode(await st.gudangLain("A", A, false, (async () => { throw new Error("putus"); }) as unknown as typeof pintu)), 502);
});
test("PG barang kurang: sekali per order, dibatasi jumlah pesanan, dan hanya petugas atau pencatatnya yang menutup", { skip }, async () => {
    const x = (o: object = {}, b: object = {}) => ({ kunci: "order-kunci-1", orderRef: "order-1", customerNo: "C-1", tanggal: HARI, baris: [{ code: "A", unit: "KRT", quantity: "3", kurang: 48, pilihan: "menyusul", ...b }], ...o });
    assert.deepEqual([await st.catatKurang(x(), SEMUA, S), await st.catatKurang(x(), SEMUA, S)], [{ dicatat: 1 }, { dicatat: 0 }], "kiriman ulang tidak dobel");
    for (const [salah, status] of [[x({}, { kurang: 73 }), 400], [x({}, { pilihan: "toString" }), 400], [x({}, { pilihan: "ganti" }), 400], [x({}, { pilihan: "ganti", ganti: "C" }), 400], [x({}, { code: "C" }), 400], [x({ customerNo: "C-9" }), 409]] as const) assert.equal(kode(await st.catatKurang(salah, SEMUA, S)), status);
    assert.equal(kode(await st.catatKurang(x({ customerNo: "C-2" }), { semua: false, branchId: 1, branchName: "DIVISI A" } as Parameters<typeof st.catatKurang>[1], S)), 403, "toko divisi lain");
    await st.catatKurang(x({ kunci: "order-kunci-2", orderRef: "" }, { pilihan: "batal", kurang: 72 }), SEMUA, S); await st.catatKurang(x({ kunci: "order-kunci-3" }, { pilihan: "ganti", ganti: "B" }), SEMUA, P);
    assert.deepEqual(await q(`SELECT kunci, status, kurang::int, harga::int, ganti_item, order_ref FROM stok_kurang ORDER BY kunci`), [{ kunci: "order-kunci-1", status: "terbuka", kurang: 48, harga: 2000, ganti_item: null, order_ref: "order-1" },
        { kunci: "order-kunci-2", status: "batal", kurang: 72, harga: 2000, ganti_item: null, order_ref: "" }, { kunci: "order-kunci-3", status: "diganti", kurang: 48, harga: 2000, ganti_item: "B", order_ref: "order-1" }]);
    await st.alokasiBerjalan(true);
    const { rows: [k] } = await st.daftarKurang(true, false, S); assert.deepEqual([k.pesan, k.kurang, k.cukup, k.order, k.bisa, k.bolehTutup], ["3 KRT", "2 KRT", true, null, "10 KRT", true]);
    assert.deepEqual([(await st.daftarKurang(true, false, akun("lain", "websales.create"))).rows.length, (await st.daftarKurang(false, true, P)).rows.length], [0, 2]);
    await q(`UPDATE item SET quantity = 47 WHERE no = 'A'`); assert.equal((await st.daftarKurang(true, true, P)).rows[0].cukup, false);
    assert.equal(kode(await st.tutupKurang({ id: k.id, status: "dipenuhi", catatan: "" }, akun("lain", "websales.create"))), 403);
    assert.deepEqual(await st.tutupKurang({ id: k.id, status: "dipenuhi", catatan: "" }, S), { id: k.id }); assert.equal(kode(await st.tutupKurang({ id: k.id, status: "batal", catatan: ALASAN }, P)), 409);
});
test("PG menunggu barang: cukup hanya bila stoknya benar ada, dan perlu order baru tidak pernah untuk order yang berjalan, sudah difakturkan, atau tidak diketahui nasibnya", { skip }, async () => {
    const x = (orderRef: string) => ({ kunci: "isian-0001", orderRef, customerNo: "C-1", tanggal: HARI, baris: [{ code: "A", unit: "KRT", quantity: "3", kurang: 72, pilihan: "tunggu" }] });
    const nilai = async (stok: number, order: Pesan[]) => { await q(`UPDATE item SET quantity = $1 WHERE no = 'A'`, [stok]); web = order; st.lupakan(); const { rows: [k] } = await st.daftarKurang(true, true, P); return [k.cukup, k.order]; };
    await st.catatKurang(x("minta-0001"), SEMUA, S);
    const minta: Pesan = { id: "minta-0001", jenis: "permintaan", isi: [["A", "KRT", "3"]] }, ditarik: Pesan = { id: "order-0001", minta: "minta-0001", isi: [["A", "KRT", "3"]] };
    assert.deepEqual([await nilai(0, [minta]), await nilai(72, [minta]), await nilai(48, [ditarik]), await nilai(72, [ditarik])], [[false, "berjalan"], [true, "berjalan"], [false, "berjalan"], [true, "berjalan"]]);
    assert.deepEqual([await nilai(0, []), await nilai(24, []), await nilai(72, [])], [[false, "periksa"], [false, "periksa"], [true, "periksa"]], "order sudah berhenti: stok nol bukan cukup");
    await antre("order-0001", "posted");
    assert.deepEqual([await nilai(0, [ditarik]), await nilai(72, [ditarik])], [[false, "difakturkan"], [false, "difakturkan"]], "barangnya sudah keluar lewat faktur: tidak ditawarkan lagi"); await q(`TRUNCATE invoice_outbox CASCADE`);
    web = [{ ...ditarik, pada: jam(1) }, { id: "order-0002", pada: jam(5), isi: [["A", "KRT", "1"]] }]; st.lupakan();
    assert.deepEqual([await bisa("A", "web:order-0001"), await bisa("A", "web:order-0002")], [72, 0], "urutan mengikuti jam Sales mengirim, bukan jam ditarik");
});
test("PG kiriman ulang dari isian yang sama mengganti catatan yang belum pasti: tidak hilang, tidak dobel, dan tidak menyentuh yang sudah pasti atau sudah ditutup", { skip }, async () => {
    const b = (code: string, pilihan = "menyusul", quantity = "3") => ({ code, unit: code === "B" ? "PCS" : "KRT", quantity, kurang: code === "B" ? 2 : 24, pilihan });
    const catat = async (kunci: string, orderRef: string, baris: ReturnType<typeof b>[], siapa = S, customerNo = "C-1") => (await st.catatKurang({ kunci, orderRef, customerNo, tanggal: HARI, baris }, SEMUA, siapa) as { dicatat: number }).dicatat;
    const isi = async (kunci: string) => (await q(`SELECT item_no || ' ' || pilihan || ' ' || pesan::int || ' ' || order_ref AS t FROM stok_kurang WHERE kunci = $1 ORDER BY order_ref, baris`, [kunci])).map((r) => (r as { t: string }).t);
    await catat("isian-0001", "", [b("A", "tunggu")]); await catat("isian-0001", "order-2", [b("B", "batal"), b("A", "tunggu", "5")]); assert.deepEqual(await isi("isian-0001"), ["B batal 3 order-2", "A tunggu 120 order-2"]);
    assert.deepEqual([await catat("isian-0001", "order-2", [b("B", "batal"), b("A", "tunggu", "5")]), await catat("isian-0001", "", [b("A", "tunggu")])], [0, 0], "kiriman ulang, dan catatan lama yang tiba terlambat"); assert.equal((await isi("isian-0001")).length, 2);
    await catat("isian-0002", "", [b("B", "batal")]); await catat("isian-0002", "", [b("A", "batal")]); assert.deepEqual(await isi("isian-0002"), ["A batal 72 "]);
    assert.equal(await catat("isian-0002", "order-3", []), 0); assert.deepEqual(await isi("isian-0002"), [], "diurungkan sebelum dikirim ulang: tidak terhitung penjualan hilang");
    await catat("isian-0003", "", [b("A")]); await catat("isian-0003", "", [b("A")], P); assert.equal((await isi("isian-0003")).length, 1, "bukan pencatatnya");
    const [{ id }] = await q(`SELECT id::int FROM stok_kurang WHERE kunci = 'isian-0003'`) as { id: number }[]; await st.tutupKurang({ id, status: "dipenuhi", catatan: "" }, P);
    assert.equal(await catat("isian-0003", "", [b("A")]), 0); assert.deepEqual(await q(`SELECT status FROM stok_kurang WHERE kunci = 'isian-0003'`), [{ status: "dipenuhi" }], "yang sudah ditutup petugas tidak terbuka lagi");
    assert.equal(await catat("isian-0003", "", [b("B", "batal"), b("A")]), 1); assert.deepEqual(await isi("isian-0003"), ["A menyusul 72 ", "B batal 3 "], "barang lain di isian yang sama tetap tercatat, yang sudah ditutup tidak dobel");
    await catat("isian-0003", "order-4", [b("B", "batal"), b("A")]); assert.deepEqual(await isi("isian-0003"), ["A menyusul 72 ", "B batal 3 order-4"]);
});
test("PG Sales Order yang lama tidak terbaca disebut, bukan diam-diam dianggap tidak ada", { skip }, async () => {
    const pesan = async (menit: number | null) => { await q(`TRUNCATE sync_state`); if (menit !== null) await q(`INSERT INTO sync_state (module, last_sync_timestamp, status, updated_at) VALUES ('so_terbuka', $1, 'idle', now())`, [jam(menit)]); st.lupakan(); return (await st.tersedia(["A"], SEMUA)).peringatan; };
    assert.match((await pesan(null))!, /Sales Order Accurate belum terbaca lengkap/); assert.match((await pesan(300))!, /Sales Order/); assert.equal(await pesan(200), null);
});
test("PG cermin SO: dicocokkan ke Accurate, sisa pengiriman sebagian, yang selesai dibuang, yang gagal dibaca dibiarkan", { skip }, async () => {
    detail = { 11: dok("SO.11", "QUEUE", [["A", 48, 0], ["B", 5, 5]]), 12: dok("SO.12", "WAITING", [["A", 48, 24]]), 13: "gagal" };
    await isiSo(13, "B", 7, { dibaca: jam(200) }); await isiSo(14, "B", 9, { dibaca: jam(200) });
    assert.deepEqual(await so.cocokkanSo(creds), { so: 3, gagal: 1 });
    assert.deepEqual((await q(`SELECT so_no n, item_no i, sisa::int s FROM stok_so ORDER BY so_id`)).map((r) => [r.n, r.i, r.s]), [["SO.11", "A", 48], ["SO.12", "A", 24], ["SO.13", "B", 7]]);
    assert.ok(dibaca[0].includes(encodeURIComponent(keAccurate(mundur(14)))), "hanya SO dalam masa berlaku yang dibaca"); assert.equal((await q(`SELECT module FROM sync_state`))[0].module, "so_terbuka");
    detail[11] = dok("SO.11", "PROCEED", [["A", 48, 48]]); await so.segarkanSo(11, false, creds); await so.segarkanSo(12, true, creds);
    assert.deepEqual((await q(`SELECT so_id::int id FROM stok_so`)).map((r) => r.id), [13]);
    await assert.rejects(so.segarkanSo(13, false, creds)); assert.equal((await q(`SELECT count(*)::int n FROM stok_so`))[0].n, 1);
    detail = { 21: dok("SO.21", "QUEUE", [["A", 1, 0]], mundur(40)) }; assert.deepEqual((await so.soLama(creds)).map((s) => [s.nomor, s.tanggal, s.toko, s.divisi]), [["SO.21", mundur(40), "TOKO SO", "DIVISI A"]]);
});
test("PG barang kosong dan perkiraan penjualan hilang: hanya barang laku, rentang tidak dobel, catatan batal terpisah", { skip }, async () => {
    await q(`INSERT INTO omzet_barang_hari (tanggal, cabang, salesman_id, customer_no, item_no, dpp, qty, faktur) VALUES ($1, 'DIVISI A', 1, 'C-1', 'A', 1600000, 800, 1), ($1, 'DIVISI A', 1, 'C-1', 'B', 1000, 10, 1)`, [mundur(20)]);
    await q(`UPDATE item SET quantity = 0 WHERE no IN ('A', 'C')`);
    assert.deepEqual([await so.sapuKosong(), await so.sapuKosong()], [{ mulai: 1, selesai: 0 }, { mulai: 0, selesai: 0 }], "C tidak pernah laku, jadi tidak dicatat");
    assert.deepEqual((await st.penjualanHilang()).rows, [], "belum sehari");
    await q(`UPDATE stok_kosong SET mulai = now() - interval '10 days'`); await st.catatKurang({ kunci: "order-kunci-7", orderRef: "", customerNo: "C-1", tanggal: HARI, baris: [{ code: "B", unit: "PCS", quantity: "4", kurang: 4, pilihan: "batal" }] }, SEMUA, S);
    const h = await st.penjualanHilang(); // 10 hari kosong x (800 / 80 hari ada) = 100 PCS x Rp 2.000
    assert.deepEqual(h.rows.map((r) => [r.itemNo, r.hari, r.kini, r.perkiraan, r.perkiraanRp, r.catatan, r.catatanRp]), [["A", 10, true, "4 KRT 4 PCS", 200000, "", 0], ["B", 0, false, "", 0, "4 PCS", 0]]); assert.ok(h.sejak);
    await q(`UPDATE item SET quantity = 5 WHERE no = 'A'`); assert.deepEqual(await so.sapuKosong(), { mulai: 0, selesai: 1 }); assert.equal((await st.penjualanHilang()).rows[0].kini, false);
});
