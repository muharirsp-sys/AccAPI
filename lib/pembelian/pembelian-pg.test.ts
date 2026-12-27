/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) pembelian. SKEMA SEKALI-PAKAI (LIKE public.* + 0062, 0069, 0075, 0077; DROP di akhir), route ASLI, sesi Better Auth dan Accurate dipalsukan.
 * Yang dijaga: harga tidak pernah sampai ke akun tanpa izin harga, saran memperhitungkan stok, pesanan, dan PO tanpa menghitung dua kali, yang diterima selalu dari LPB Accurate, selisih menjadi kasus sampai
 * pesanannya ditutup beralasan, dua orang tidak saling menimpa, dan kirim ulang tidak menggandakan. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_beli_${randomUUID().slice(0, 8)}`, ASAL = "http://accurate.uji";
const TABEL = ["user", "user_group", "group_permission", "branch", "item", "customer", "kontrol_audit_log", "sync_state", "accurate_oauth_session", "omzet_barang_hari", "omzet_hari_status", "sales_return", "retur_barang", "invoice_outbox", "invoice_outbox_event", "principal_mapping", "kasus", "kasus_bantuan", "kasus_petugas"];
type Obj = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- jawaban rute dibaca longgar di uji
type J = { kode: number; error?: string } & Record<string, any>;
let admin: Pool, pool: Pool, rute: typeof import("../../app/api/pembelian/route.ts"), gudang: typeof import("../gudang/cermin.ts"), cermin: typeof import("./cermin.ts"), sumber: typeof import("../kasus/sumber.ts");
let sesi: { id: string; name: string } | null = null;
const fetchAsli = globalThis.fetch, dok = new Map<string, Obj>(), creds = { accessToken: "t", sessionHost: ASAL, sessionId: "s" } as never;
const q = async (s: string, v: unknown[] = []) => (await pool.query(s, v)).rows;
const HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const hari = (n: number) => { const d = new Date(`${HARI}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dmy = (t: string) => t.split("-").reverse().join("/");
const sebagai = (id: string) => { sesi = { id, name: id.toUpperCase() }; };
const bungkus = async (r: Response): Promise<J> => ({ ...await r.json(), kode: r.status });
const get = async (id: string, kueri: string) => { sebagai(id); return bungkus(await rute.GET(new Request(`http://app.test/api/pembelian?${kueri}`))); };
const post = async (id: string, aksi: string, b: object = {}) => { sebagai(id); return bungkus(await rute.POST(new Request("http://app.test/api/pembelian", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ aksi, ...b }) }))); };
const ok = async (p: Promise<J>) => { const r = await p; assert.equal(r.kode, 200, r.error); return r; };
const tolak = async (p: Promise<J>, kode: number, pesan: RegExp) => { const r = await p; assert.equal(r.kode, kode, JSON.stringify(r)); assert.match(r.error ?? "", pesan); };
/** [barang, jumlah satuan terkecil, harga satuan terkecil]. */
const lpb = async (id: number, t: string, isi: [string, number, number][], pemasok = "PT PEMASOK") => { dok.set(`purchase-invoice#${id}`, { id, number: `LPB/${id}`, transDate: dmy(t), vendor: { name: pemasok }, branchId: 1, detailItem: isi.map(([no, n, h], i) => ({ id: id * 100 + i, item: { no, name: `BARANG ${no}` }, quantity: n, unitRatio: 1, quantityDefault: n, purchaseAmountBase: n * h, warehouse: { name: "GD01" } })) }); await gudang.segarkanLpb(id, false, creds); };
const po = (id: number, t: string, isi: [string, number, number][], status = "ONPROCESS") => dok.set(`purchase-order#${id}`, { id, number: `PO.${id}`, transDate: dmy(t), status, vendor: { name: "PT PEMASOK" }, detailItem: isi.map(([no, n, sisa]) => ({ item: { no, name: `BARANG ${no}` }, quantityDefault: n, remainingQuantity: sisa })) });
const saran = async (no: string, siapa = "harga") => (await ok(get(siapa, "bagian=saran&divisi=DIVISI%20A"))).rows.find((r: { no: string }) => r.no === no);
const rinci = (id: string, siapa = "harga") => ok(get(siapa, `bagian=pesanan_rinci&id=${id}`));
const pesanan = (id: string, isi: [string, number, number?][], lain: object = {}) => ({ isi: { id, divisi: "DIVISI A", pemasok: "PT PEMASOK", sumber: "portal", nomorLuar: "", tanggal: hari(-5), janji: "", catatan: "", baris: isi.map(([itemNo, dipesan, harga]) => ({ itemNo, dipesan, harga })), ...lain } });
const kasus = async () => (await sumber.SUMBER.selisih_beli(HARI)).masalah;

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) {
        await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING INDEXES)`);
        for (const { k } of (await admin.query(`SELECT column_name k FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND is_nullable = 'NO' AND column_default IS NULL`, [skema, t])).rows) await admin.query(`ALTER TABLE ${skema}."${t}" ALTER COLUMN "${k}" DROP NOT NULL`).catch(() => {});
    }
    const w = new URL(PG_URL); w.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: w.toString(), max: 3 });
    const baca = (n: string) => readFile(new URL(`../../db/migrations/${n}.sql`, import.meta.url), "utf8"), ddl = await baca("0077_pembelian");
    for (const n of ["0062_pusat_barang", "0069_stok_order", "0075_gudang"]) await pool.query(await baca(n));
    const { migrations } = await import(new URL("../../scripts/migrate-pg.mjs", import.meta.url).href) as { migrations: { nama: string; sudahAda: string; sql: string }[] }, m = migrations.find((x) => x.nama === "pembelian")!;
    assert.equal((await pool.query(m.sudahAda)).rowCount, 0, "belum ada");
    await pool.query(ddl); await pool.query(ddl); // idempoten
    assert.equal((await pool.query(m.sudahAda)).rowCount, 1);
    const rapi = (s: string) => s.slice(s.indexOf("SET lock_timeout")).replace(/\s+/g, " ").trim();
    assert.equal(rapi(m.sql), rapi(ddl), "entri migrate-pg sama dengan berkas 0077");
    await q(`INSERT INTO branch (id, name, default_branch, suspended) VALUES (1, 'DIVISI A', false, false), (2, 'DIVISI B', false, false)`);
    for (const [id, ...izin] of [["lihat", "pembelian.lihat"], ["catat", "pembelian.catat"], ["dua", "pembelian.catat"], ["kepala", "pembelian.atur"], ["harga", "pembelian.lihat", "pembelian.catat", "pembelian.atur", "pembelian.harga"], ["luar", "gudang.lihat"]]) {
        await q(`INSERT INTO "user" (id, name, email, role) VALUES ($1, upper($1), $1 || '@uji.invalid', 'staff')`, [id]); await q(`INSERT INTO user_group (user_id, group_id) VALUES ($1, $1)`, [id]);
        for (const k of izin) await q(`INSERT INTO group_permission (group_id, permission_key) VALUES ($1, $2)`, [id, k]);
    }
    const barang: [string, string, number, number | null][] = [["A", "SABUN CONTOH", 1, 48], ["B", "SAMPO CONTOH", 1, 1000], ["C", "BISKUIT CONTOH", 2, 60], ["D", "TEH CONTOH", 1, 10], ["E", "KOPI CONTOH", 1, null], ["F", "GULA CONTOH", 1, 0], ["G", "GARAM CONTOH", 1, 0]];
    await q(`INSERT INTO sync_state (module, last_sync_timestamp, status, updated_at) VALUES ('item_stock', $1, 'idle', now())`, [new Date().toISOString()]);
    for (const [i, [no, nama, cab, n]] of barang.entries()) await q(`INSERT INTO item (id, no, name, branch_id, suspended, quantity, unit1_name, unit2_name, ratio2) VALUES ($1, $2, $3, $4, false, $5, 'PCS', 'KRT', 24)`, [i + 1, no, nama, cab, n]);
    // A: 180 dalam 90 hari, 90 di antaranya 30 hari terakhir = 2,5 sehari; harga jual 2.000.
    for (const [no, n, t] of [["A", 90, -1], ["A", 90, -40], ["B", 90, -2], ["C", 90, -2], ["E", 90, -2]] as const) await q(`INSERT INTO omzet_barang_hari (tanggal, cabang, salesman_id, customer_no, item_no, dpp, qty, faktur) VALUES ($1, 'DIVISI A', 1, 'C-1', $2, $3, $4, 1)`, [hari(t), no, n * 2000, n]);
    await q(`INSERT INTO principal_mapping (principal, kind, source_code, target_code) VALUES ('P', 'item', 'PX-1', 'A'), ('P', 'item', 'PX-2', 'C')`);
    Object.assign(process.env, { DATABASE_URL: w.toString(), NODE_ENV: "development", ACCURATE_SYNC_USER_ID: "uji-beli", ACCURATE_TOKEN_ENCRYPTION_KEY: "kunci-uji-beli" });
    (globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage;
    const { auth } = await import("../auth.ts");
    Object.defineProperty(auth.api, "getSession", { configurable: true, value: async () => (sesi ? { user: { ...sesi, role: "staff", email: `${sesi.id}@uji.invalid` }, session: { id: "s" } } : null) });
    globalThis.fetch = (async (alamat: string | URL) => {
        const u = new URL(String(alamat)), jalur = u.pathname.split("/api/")[1], balas = (x: object) => new Response(JSON.stringify(x), { status: 200, headers: { "content-type": "application/json" } });
        if (u.pathname === "/orders/berjalan") return balas({ ok: true, orders: [] });
        assert.equal(u.origin, ASAL, "uji tidak boleh keluar");
        if (jalur === "purchase-order/list.do") { const d = [...dok].filter(([k]) => k.startsWith("purchase-order#")).map(([, x]) => ({ id: x.id, number: x.number, status: x.status })); return balas({ s: true, d, sp: { pageCount: 1, rowCount: d.length } }); }
        const d = dok.get(`${jalur.split("/")[0]}#${u.searchParams.get("id")}`);
        return balas(d ? { s: true, d } : { s: false, d: ["Data tidak ditemukan"] });
    }) as typeof fetch;
    process.chdir(mkdtempSync(path.join(os.tmpdir(), "uji-beli-")));
    [rute, gudang, cermin, sumber] = [await import("../../app/api/pembelian/route.ts"), await import("../gudang/cermin.ts"), await import("./cermin.ts"), await import("../kasus/sumber.ts")];
    await lpb(1, hari(-60), [["A", 48, 1000], ["B", 48, 500]]); await lpb(2, hari(-30), [["A", 48, 1000]]);
});
after(async () => { if (!PG_URL) return; globalThis.fetch = fetchAsli; await (await import("../db.ts")).pool?.end?.(); await pool.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end(); });

const P1 = randomUUID(), P2 = randomUUID();
test("izin: tiap tindakan hanya untuk bagiannya, harga hanya untuk pemegang izinnya", { skip }, async () => {
    await tolak(get("luar", "bagian=ringkas"), 403, /belum diberi izin pembelian/);
    await tolak(post("lihat", "pesanan"), 403, /petugas Pembelian/);
    await tolak(post("catat", "aturan"), 403, /Kepala Pembelian/);
    await tolak(post("kepala", "target"), 403, /Kepala Pembelian/);
    await tolak(post("harga", "constructor"), 400, /tidak dikenal/);
    await tolak(post("harga", "tutup", { id: "bukan-id" }), 400, /tidak dikenal/);
    for (const s of ["lihat", "catat"]) await tolak(get(s, "bagian=aturan"), 403, /Kepala Pembelian/);
    for (const b of ["harga", `target&bulan=${HARI.slice(0, 7)}`]) await tolak(get("catat", `bagian=${b}`), 403, /Harga beli/);
    const [a, b] = [await saran("A", "lihat"), await saran("A")];
    assert.deepEqual([a.harga, a.margin, b.harga, b.margin], [null, null, 1000, 0.5]);
});
test("salinan LPB: harga per satuan terkecil dan divisi dari nomor cabangnya", { skip }, async () => {
    assert.deepEqual(await q(`SELECT DISTINCT divisi, harga::float8 AS h FROM gudang_lpb WHERE item_no = 'A'`), [{ divisi: "DIVISI A", h: 1000 }]);
});
test("saran beli: kebutuhan dikurangi stok, PO yang masih baru dihitung dalam perjalanan", { skip }, async () => {
    // Pesan tiap 30 hari + lama kirim 21 hari + pengaman 15 hari = 66 hari x 2,5 = 165, stok 48, kurang 117 = 5 karton.
    let a = await saran("A");
    assert.deepEqual([a.perHari, a.habisHari, a.kirimHari, a.pengamanHari, a.saran, a.satuan.nama, a.keadaan, a.pemasok, a.kodePrincipal], [2.5, 19, null, 15, 120, "KRT", "beli", "PT PEMASOK", "PX-1"]);
    const { bulan } = await ok(get("lihat", "bagian=saran&divisi=DIVISI%20A"));
    assert.deepEqual([bulan.length, bulan[6], a.terjual.length, a.terjual.reduce((n: number, x: number) => n + x, 0), a.terjual[bulan.indexOf(hari(-40).slice(0, 7))] >= 90], [7, HARI.slice(0, 7), 7, 180, true]);
    // 2 sehari, stok 1.000 = 500 hari: di atas empat bulan, disisakan 90 hari = 820, 34 karton utuh.
    assert.deepEqual([a.berlebih, (await saran("B")).berlebih], [0, 816]);
    assert.deepEqual([(await saran("B")).keadaan, (await saran("D")).keadaan, (await saran("E")).keadaan, await saran("C"), await saran("F")], ["cukup", "periksa", "periksa", undefined, undefined], "stok yang belum terbaca dan barang tanpa penjualan tidak ditebak");
    po(11, hari(-3), [["A", 24, 24]]); po(12, hari(-90), [["A", 240, 240]]); po(13, hari(-90), [["A", 240, 120]], "WAITING"); po(14, hari(-1), [["A", 24, 0]], "FULLRECEIVED");
    assert.deepEqual(await cermin.cocokkanPo(creds), { dokumen: 3, gagal: 0 });
    a = await saran("A");
    assert.deepEqual([a.perjalanan, a.saran], ["1 KRT", 96], "PO lama tidak dianggap akan datang");
    assert.deepEqual((await ok(get("lihat", "bagian=po"))).rows.map((r: J) => [r.nomor, r.kelompok]), [["PO.12", "lama"], ["PO.13", "sebagian"], ["PO.11", "baru"]]);
    po(11, hari(-3), [["A", 24, 0]], "FULLRECEIVED"); await cermin.segarkanPo(11, false, creds); await cermin.segarkanPo(13, true, creds); dok.delete("purchase-order#13");
    await cermin.cocokkanPo(creds);
    assert.deepEqual((await q("SELECT nomor FROM beli_po")).map((r) => r.nomor), ["PO.12"]);
});
test("mencatat pesanan: barang harus ada di Accurate dan milik divisinya, kirim ulang tidak menggandakan", { skip }, async () => {
    await tolak(post("catat", "pesanan", pesanan(P1, [["TIDAK ADA", 5]])), 400, /tidak ada di Accurate/);
    await tolak(post("catat", "pesanan", pesanan(P1, [["C", 5]])), 400, /milik divisi DIVISI B/);
    await tolak(post("catat", "pesanan", pesanan(P1, [["A", 5]], { divisi: "ENTAH" })), 400, /Divisi tidak dikenal/);
    const isi = pesanan(P1, [["A", 48, 1000], ["G", 24, 700]], { janji: hari(-1) }), [satu, dua] = await Promise.all([ok(post("harga", "pesanan", isi)), ok(post("harga", "pesanan", isi))]);
    assert.equal(satu.nomor, `BL-${hari(-5).slice(2, 4)}${hari(-5).slice(5, 7)}-0001`); assert.equal(dua.nomor, satu.nomor);
    await tolak(post("dua", "pesanan", isi), 409, /diubah orang lain/);
    await tolak(post("harga", "pesanan", pesanan(P1, [["A", 72, 1000], ["G", 24, 700]], { janji: hari(-1) })), 409, /sudah tersimpan sebelum Anda mengubahnya/);
    await ok(post("catat", "pesanan", pesanan(P2, [["B", 24, 555]], { tanggal: hari(-4) })));
    assert.deepEqual((await q("SELECT nama, harga::float8 AS h FROM beli_baris ORDER BY pesanan_id = $1 DESC, baris", [P1])), [{ nama: "SABUN CONTOH", h: 1000 }, { nama: "GARAM CONTOH", h: 700 }, { nama: "SAMPO CONTOH", h: null }], "harga dari akun tanpa izin harga tidak disimpan");
    assert.deepEqual([(await saran("A")).perjalanan, (await saran("A")).saran], ["2 KRT", 72]);
    const d = await rinci(P1, "catat");
    assert.deepEqual([d.p.keadaan, d.p.telat, d.nilai, d.baris.map((b: J) => [b.harga, b.sisa])], ["menunggu", 1, null, [[null, "2 KRT"], [null, "1 KRT"]]]);
});
test("jawaban principal: yang dipesan tetap, dua orang tidak saling menimpa", { skip }, async () => {
    const { p: { versi } } = await rinci(P1), jawab = { id: P1, versi, janji: hari(3), nomorLuar: "SO-9", baris: [{ baris: 1, dikonfirmasi: 24 }, { baris: 2, dikonfirmasi: 24, ganti: "F" }] };
    await tolak(post("catat", "konfirmasi", { ...jawab, baris: jawab.baris.slice(0, 1) }), 409, /diubah orang lain/);
    await tolak(post("catat", "konfirmasi", { ...jawab, janji: hari(-9) }), 400, /sebelum tanggal pesan/);
    // Baris kedua ditolak: baris pertama juga tidak tersimpan.
    await tolak(post("catat", "konfirmasi", { ...jawab, baris: [{ baris: 1, dikonfirmasi: 24 }, { baris: 2, dikonfirmasi: 24, ganti: "G" }] }), 400, /harus barang lain/); assert.deepEqual((await rinci(P1)).baris.map((b: J) => b.dikonfirmasi), [null, null]);
    await ok(post("catat", "konfirmasi", jawab));
    await tolak(post("dua", "konfirmasi", jawab), 409, /diubah orang lain/);
    const d = await rinci(P1);
    assert.deepEqual([d.p.keadaan, d.p.telat, d.p.nomorLuar, d.baris.map((b: J) => [b.dipesan, b.dikonfirmasi, b.ganti?.nama ?? null])], ["dikonfirmasi", 0, "SO-9", [["2 KRT", "1 KRT", null], ["1 KRT", "1 KRT", "GULA CONTOH"]]]);
    assert.deepEqual([(await saran("A")).perjalanan, (await saran("F")).perjalanan, await saran("G")], ["1 KRT", "1 KRT", undefined], "yang ditunggu mengikuti jawaban principal, termasuk barang penggantinya");
});
test("barang datang: dipasangkan dari LPB Accurate, selisihnya menjadi kasus sampai pesanannya ditutup", { skip }, async () => {
    await lpb(3, hari(-1), [["A", 30, 1100], ["A", 2, 0], ["B", 12, 500], ["D", 5, 10]]);
    let d = await rinci(P1);
    assert.deepEqual(d.baris.map((b: J) => [b.lpb, b.bonus, b.lebih, b.sisa, b.hargaLpb, b.hargaNaik, b.keadaan]), [["1 KRT 8 PCS", "2 PCS", "6 PCS", "", 1100, true, "beda"], ["", "", "", "1 KRT", null, false, "tunggu"]]);
    assert.deepEqual([d.p.keadaan, d.p.selisih, d.lain.map((l: J) => l.itemNo), d.nilai], ["sebagian", ["lebih", "harga", "lain"], ["D"], { sesuai: 0, periksa: 33_050 }]);
    assert.deepEqual([(await rinci(P2)).p.keadaan, (await rinci(P2)).baris[0].sisa], ["sebagian", "12 PCS"], "satu LPB mengisi dua pesanan");
    d = await rinci(P1, "lihat");
    assert.deepEqual([d.p.selisih, d.baris[0].hargaLpb, d.baris[0].hargaNaik, d.nilai], [["lebih", "lain"], null, false, null]);
    assert.deepEqual((await kasus()).map((k) => [k.kunci, k.divisi, k.principal, k.dokumen.length]), [[P1, "pembelian", "DIVISI A", 3]]);
    const { p: { versi } } = await rinci(P1);
    await tolak(post("catat", "batal_sisa", { id: P1, versi, baris: 2, jumlah: 25, alasan: "tidak dikirim" }), 400, /melebihi sisa/);
    await tolak(post("catat", "batal_sisa", { id: P1, versi, baris: 2, jumlah: 24, alasan: "x" }), 400, /alasannya/);
    await ok(post("catat", "batal_sisa", { id: P1, versi, baris: 2, jumlah: 24, alasan: "principal kosong" }));
    d = await rinci(P1);
    assert.deepEqual([d.p.keadaan, d.baris[1].dibatalkan, (await ok(get("harga", "jumlah=1"))).jumlah], ["lengkap", "1 KRT", 1]);
    await tolak(post("catat", "tutup", { id: P1, versi, alasan: "sudah sepakat" }), 409, /diubah orang lain/);
    assert.equal((await ok(post("catat", "tutup", { id: P1, versi: d.p.versi, alasan: "sudah sepakat dengan principal" }))).status, "selesai");
    assert.deepEqual([(await kasus()).length, (await ok(get("harga", "jumlah=1"))).jumlah, (await rinci(P1)).p.keadaan], [0, 0, "ditutup"]);
    await tolak(post("catat", "tutup", { id: P1, versi: (await rinci(P1)).p.versi, alasan: "sekali lagi" }), 409, /sudah ditutup/);
});
test("pasangan LPB bisa ditentukan orang dan dikembalikan", { skip }, async () => {
    await tolak(post("catat", "lpb", { lpbId: 999, pesananId: P2 }), 404, /tidak ada di Accurate/);
    await ok(post("catat", "lpb", { lpbId: 3, pesananId: "" }));
    let d = await rinci(P2);
    assert.deepEqual([d.p.keadaan, d.lpb.length, d.calon.map((c: J) => [c.lpbId, c.sama])], ["menunggu", 0, [[3, 1]]]);
    await ok(post("catat", "lpb", { lpbId: 3, otomatis: true }));
    d = await rinci(P2);
    assert.deepEqual([d.p.keadaan, d.lpb.map((l: J) => [l.nomor, l.ditentukan])], ["sebagian", [["LPB/3", false]]]);
});
test("barang datang yang hitungannya berbeda tanpa pesanan ikut menjadi kasus", { skip }, async () => {
    await lpb(4, hari(-20), [["D", 7, 10]]);
    await q(`INSERT INTO gudang_datang (id, gudang, divisi, tanggal, lpb_id, lpb_no, status, oleh_id, oleh_nama, pada) VALUES ($1, 'GD01', 'DIVISI A', $2, 4, 'LPB/4', 'beda', 'x', 'X', now())`, [randomUUID(), hari(-20)]);
    assert.deepEqual((await kasus()).map((k) => [k.judul, k.dokumen[0].label]), [[`Barang datang ${dmy(hari(-20))} berbeda dengan LPB LPB/4`, "LPB/4"]]);
});
test("tempelan Excel: kode Accurate atau kode principal, satuan yang tidak dikenal tidak ditebak", { skip }, async () => {
    const d = await ok(post("catat", "tempel", { divisi: "DIVISI A", isi: "A\tSabun\t2\tKRT\nPX-1\t5\tPCS\nPX-2\t5\tPCS\nB\t3\nB\t3\tDUS\nZZ\t1\tPCS\ntanpa angka" }));
    assert.deepEqual(d.baris.map((b: J) => [b.itemNo, b.jumlah]), [["A", 53]]);
    assert.deepEqual(d.gagal.map((g: string) => g.split(":")[0]), ["tanpa angka", "PX-2", "B", "B", "ZZ"]);
});
test("aturan: barang menang atas divisi, stok pengaman disahkan tanpa mengubah isian lain", { skip }, async () => {
    await ok(post("kepala", "aturan", { jenis: "divisi", kode: "DIVISI A", kebutuhanHari: 40 })); await ok(post("kepala", "aturan", { jenis: "barang", kode: "A", kelipatan: 6 }));
    await tolak(post("kepala", "aturan", { jenis: "pemasok", kode: "TIDAK PERNAH", kirimHari: 5 }), 400, /belum pernah ada/);
    await ok(post("kepala", "pengaman", { isi: [{ itemNo: "A", hari: 4 }, { itemNo: "HILANG", hari: 9 }] }));
    // 2,5 x (40 + 21 + 4) = 162,5, stok 48, kurang 114,5 = 120 (kelipatan 6).
    const a = await saran("A");
    assert.deepEqual([a.kebutuhanHari, a.pengamanHari, a.kelipatan, a.satuan.nama, a.saran], [40, 4, 6, "PCS", 120]);
    await ok(post("kepala", "aturan", { jenis: "barang", kode: "A", berhenti: true, alasan: "diganti kemasan baru" }));
    assert.deepEqual([(await saran("A")).keadaan, (await saran("A")).saran, (await saran("A")).alasan], ["berhenti", 0, "diganti kemasan baru"]);
    await ok(post("kepala", "aturan", { jenis: "barang", kode: "A" })); await ok(post("kepala", "aturan", { jenis: "divisi", kode: "DIVISI A" }));
    assert.equal((await q("SELECT count(*)::int AS n FROM kontrol_audit_log WHERE entity = 'beli_aturan'"))[0].n, 6);
});
test("kode lama: penjualan dan sisa stoknya pindah ke kode baru; pembanding yang masih dibeli hanya untuk barang tanpa penjualan", { skip }, async () => {
    const atur = (kode: string, x: object = {}) => ok(post("kepala", "aturan", { jenis: "barang", kode, ...x }));
    await atur("A", { bandingItemNo: "B", bandingPersen: 100 }); await atur("F", { bandingItemNo: "B", bandingPersen: 50 });
    assert.deepEqual([(await saran("A")).perHari, (await saran("A")).banding, (await saran("F")).perHari, (await saran("F")).banding], [2.5, null, 1, "B"]);
    await atur("B", { berhenti: true, alasan: "ganti kode" });
    // B berstok 1.000 dan dipakai 100% oleh A, 50% oleh F: sisanya dibagi 100 : 50, tidak dihitung dua kali.
    const [a, f] = [await saran("A"), await saran("F")];
    assert.deepEqual([a.perHari, a.punya, a.habisHari, a.saran, a.banding], [4.5, 714, 158, 0, "B, kode lama, sisa stoknya yang dihitung 27 KRT 18 PCS"]); assert.deepEqual([f.perHari, f.punya], [1, 333]);
    await q("INSERT INTO stok_tahan (item_no, jenis, jumlah, alasan, dibuat_oleh, dibuat_nama, dibuat_pada) VALUES ('B', 'cadangan', 940, 'uji', 'harga', 'H', now())");
    assert.deepEqual([(await saran("A")).punya, (await saran("F")).punya, (await saran("B")).punya], [48 + 40, 20, 60 + 12], "yang ditahan tidak dianggap bisa dijual sebagai kode baru");
    await q("DELETE FROM stok_tahan WHERE item_no = 'B'");
    for (const k of ["A", "B", "F"]) await atur(k);
});
test("jumlah yang berbeda dari saran harus beralasan, dan alasannya tampil di pesanannya", { skip }, async () => {
    const id = randomUUID(), isi = (alasan: string) => ({ isi: { ...pesanan(id, [], { tanggal: HARI }).isi, baris: [{ itemNo: "G", dipesan: 48, saran: 0, alasan }, { itemNo: "B", dipesan: 24, saran: 24, alasan: "nka" }] } });
    for (const x of ["", "entah", "constructor"]) await tolak(post("catat", "pesanan", isi(x)), 400, /Baris 1: pilih alasan/);
    await ok(post("catat", "pesanan", isi("nka"))); await ok(post("catat", "pesanan", isi("nka")));
    const d = await rinci(id);
    assert.deepEqual(d.baris.map((b: J) => [b.saran, b.alasan]), [["0 PCS", "Pesanan atau promo NKA"], ["1 KRT", ""]]);
    await ok(post("catat", "tutup", { id, versi: d.p.versi, alasan: "contoh uji" }));
});
test("harga beli yang berubah dan target principal dari LPB", { skip }, async () => {
    const h = await ok(get("harga", "bagian=harga"));
    assert.deepEqual(h.rows.map((r: J) => [r.itemNo, r.nomor, r.lama, r.baru, r.satuan, r.marginLama, r.marginBaru]), [["A", "LPB/3", 24_000, 26_400, "KRT", 0.5, 0.45]]);
    const bulan = HARI.slice(0, 7), masuk = (await q(`SELECT coalesce(sum(jumlah * harga), 0)::float8 AS n FROM gudang_lpb WHERE to_char(tanggal, 'YYYY-MM') = $1`, [bulan]))[0].n;
    await tolak(post("harga", "target", { divisi: "DIVISI A", bulan: "2026-13", nilai: 5 }), 400, /bulannya/);
    await ok(post("harga", "target", { divisi: "DIVISI A", bulan, nilai: 1_000_000 }));
    // P2 masih menunggu 12 B seharga 500.
    const [t] = (await ok(get("harga", `bagian=target&bulan=${bulan}`))).rows, beli = (await saran("A")).saran * 1100;
    assert.deepEqual([t.divisi, t.target, t.datang, t.perjalanan, t.saran, t.kurang, t.lebih], ["DIVISI A", 1_000_000, masuk, 6000, beli, 1_000_000 - masuk - 6000, 1_000_000 - masuk - 6000 - beli]);
    const [d] = (await ok(get("harga", "bagian=divisi"))).rows;
    assert.deepEqual([d.divisi, d.beli, d.nilai, (await ok(get("lihat", "bagian=divisi"))).rows[0].nilai], ["DIVISI A", 1, beli, null]);
});
const konfirmasi = async (id: string, n: number) => ok(post("catat", "konfirmasi", { id, versi: (await rinci(id)).p.versi, janji: "", nomorLuar: "", baris: [{ baris: 1, dikonfirmasi: n }] }));
const datang = async (lpbId: number, no: string, n: number, status: string) => { const id = randomUUID(); await q(`INSERT INTO gudang_datang (id, gudang, divisi, tanggal, lpb_id, lpb_no, status, oleh_id, oleh_nama, pada) VALUES ($1, 'GD01', 'DIVISI A', $2, $3::bigint, 'LPB/' || $3, $4, 'x', 'X', now())`, [id, HARI, lpbId, status]); await q(`INSERT INTO gudang_datang_barang (datang_id, baris, item_no, nama, baik, masalah) VALUES ($1, 1, $2, $2, $3, 0)`, [id, no, n]); return id; };
const P3 = randomUUID(), P4 = randomUUID(), P5 = randomUUID();
test("jawaban principal sesudah pembatalan tidak dikurangi dua kali, dan pesanan yang tidak dikirim tidak disebut lengkap", { skip }, async () => {
    const tugas = async () => (await ok(get("harga", "jumlah=1"))).jumlah as number, semula = await tugas();
    await ok(post("harga", "pesanan", pesanan(P3, [["G", 48, 100]], { tanggal: hari(-2) })));
    await ok(post("catat", "batal_sisa", { id: P3, versi: (await rinci(P3)).p.versi, baris: 1, jumlah: 24, alasan: "tidak dikirim" }));
    let d = await rinci(P3);
    assert.deepEqual([d.baris[0].harapN, d.baris[0].dibatalkan], [24, "1 KRT"]);
    await konfirmasi(P3, 24); d = await rinci(P3);
    assert.deepEqual([d.p.keadaan, d.baris[0].harapN, d.baris[0].sisaN, d.baris[0].dibatalkan, await tugas()], ["dikonfirmasi", 24, 24, "", semula]);
    await konfirmasi(P3, 0);
    assert.deepEqual([(await rinci(P3)).p.keadaan, await tugas(), (await ok(get("lihat", "bagian=ringkas"))).tugas.find((t: J) => t.kunci === "nihil")?.jumlah], ["nihil", semula + 1, 1]);
    await konfirmasi(P3, 24);
});
test("kiriman berlebih lewat LPB lain bisa dipasangkan; hitungan gudang hanya untuk pesanan yang memiliki seluruh barangnya", { skip }, async () => {
    await lpb(20, hari(-1), [["G", 24, 100]]); await lpb(21, HARI, [["G", 10, 100]]); const id = await datang(20, "G", 24, "cocok");
    let d = await rinci(P3);
    assert.deepEqual([d.p.keadaan, d.baris[0].gudang, d.calon.map((c: J) => c.lpbId)], ["lengkap", "1 KRT", [21]]);
    await ok(post("catat", "lpb", { lpbId: 21, pesananId: P3 })); d = await rinci(P3);
    assert.deepEqual([d.p.selisih, d.baris[0].lebih], [["lebih"], "10 PCS"]);
    for (const p of [P4, P5]) await ok(post("harga", "pesanan", pesanan(p, [["F", 24, 100]], { tanggal: hari(-2) })));
    await lpb(22, HARI, [["F", 48, 100]]); await datang(22, "F", 48, "cocok");
    for (const p of [P4, P5]) { d = await rinci(p); assert.deepEqual([d.baris[0].lpb, d.baris[0].gudang], ["1 KRT", null], "satu LPB untuk dua pesanan: hitungan gudang per LPB tidak ditempelkan ke tiap pesanan"); }
    // Selisih hitungan gudang selalu ada di tepat satu kasus, juga sesudah pesanannya ditutup.
    const punya = async () => (await kasus()).filter((k) => k.kunci === P3 || k.kunci === `datang|${id}`).map((k) => [k.kunci, k.dokumen.length]);
    await q(`UPDATE gudang_datang SET status = 'beda' WHERE id = $1`, [id]);
    assert.deepEqual(await punya(), [[P3, 2]]);
    await ok(post("catat", "tutup", { id: P3, versi: (await rinci(P3)).p.versi, alasan: "kelebihan dibayar" }));
    assert.deepEqual(await punya(), [[`datang|${id}`, 1]]);
    const batal = randomUUID(); await ok(post("harga", "pesanan", pesanan(batal, [["G", 24]], { tanggal: HARI }))); await ok(post("catat", "tutup", { id: batal, versi: (await rinci(batal)).p.versi, alasan: "tidak jadi pesan" }));
    await tolak(post("catat", "lpb", { lpbId: 21, pesananId: batal }), 409, /sudah batal/);
});
test("nilai rupiah tidak keluar dari jawaban mana pun untuk akun tanpa izin harga, dan tidak bisa dihapus lewat aturan", { skip }, async () => {
    await ok(post("harga", "aturan", { jenis: "pemasok", kode: "PT PEMASOK", minimumNilai: 500_000 }));
    const RUPIAH = new Set(["harga", "hargaLpb", "margin", "marginLama", "marginBaru", "nilai", "minimumNilai", "lama", "baru"]), bocor = (x: unknown, jalur = ""): string[] => (x && typeof x === "object" ? Object.entries(x).flatMap(([k, y]) => (RUPIAH.has(k) && y !== null && typeof y !== "boolean" ? [`${jalur}.${k}`] : bocor(y, `${jalur}.${k}`))) : []);
    const bagian = ["ringkas", "divisi", "pilihan", "cari&cari=CONTOH", "saran&divisi=DIVISI%20A", "barang&no=A", "pesanan", `pesanan_rinci&id=${P4}`, "po"];
    for (const s of ["lihat", "catat", "kepala"]) for (const b of [...bagian, ...(s === "kepala" ? ["aturan"] : [])]) { const { kode, ...j } = await ok(get(s, `bagian=${b}`)); assert.deepEqual([kode, bocor(j), j.minimum ?? []], [200, [], []], `${s} ${b}`); }
    assert.ok(bocor(await ok(get("harga", `bagian=pesanan_rinci&id=${P4}`))).length > 0, "pemeriksanya memang menemukan rupiah untuk akun berizin");
    assert.deepEqual((await ok(post("kepala", "aturan", { jenis: "pemasok", kode: "PT PEMASOK", kirimHari: 5, minimumNilai: 1 }))).aturan.minimumNilai, null);
    assert.deepEqual((await ok(get("harga", "bagian=aturan"))).rows.map((r: J) => [r.kode, r.kirimHari, r.minimumNilai]).filter((r: unknown[]) => r[0] === "PT PEMASOK"), [["PT PEMASOK", 5, 500_000]]);
});
