/* Kredit lintas principal (0070) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): skema sekali pakai, data rekaan, Accurate TIRUAN. Tanpa env dilewati. */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import type { AccurateTarget } from "../accurate-sync-queue.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "", skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const TABEL = ["branch", "customer", "sales_invoice", "invoice_outbox", "invoice_outbox_event", "kasir_pelunasan", "kasir_pelunasan_faktur", "kalender_kerja", "toko_grup", "user", "user_group", "group_permission"];
const skema = `uji_kredit_${randomUUID().slice(0, 8)}`, HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date()), hari = (n: number) => new Date(Date.parse(HARI) + n * 86_400_000).toISOString().slice(0, 10);
const tglAccurate = (umur: number) => hari(-umur).split("-").reverse().join("/");
const akun = (id: string, ...izin: string[]) => ({ id, nama: id.toUpperCase(), izin: new Set(izin) }), SEMUA = { semua: true } as const, ALASAN = "alasan yang cukup panjang";
const CC = akun("cc", "kredit.putus"), CC2 = akun("cc2", "kredit.putus"), ADMIN = akun("admin", "order.view", "order.edit"), SALES = akun("sales", "websales.create"), AC = akun("ac", "kredit.periksa_bukti"), KASIR = akun("kasir", "kasir.catat");
const sales = (branchId: number) => ({ semua: false, branchId, branchName: "DIVISI", salesCode: "S1" }) as const;
let admin: Pool, pool: Pool, kr: typeof import("./db.ts"), outbox: typeof import("../invoice-outbox-actions.ts"), pengirim: typeof import("../invoice-sender.ts"), db: typeof import("../db.ts").db;
const q = async (t: string, v?: unknown[]) => (await pool.query(t, v)).rows, status = (h: object) => (h as { galat?: { status: number } }).galat?.status, id = (h: object) => (h as { id: number }).id;
const versi = async (n: number) => Number((await q("SELECT max(id) v FROM kredit_periksa_jejak WHERE periksa_id = $1", [n]))[0].v ?? 0);
type Tindak = typeof import("./db.ts").tindak;
/** Bertindak atas keadaan terbaru, seperti layar yang baru dimuat. */
const tindak = async (n: number, aksi: Parameters<Tindak>[1], x: Omit<Parameters<Tindak>[2], "versi">, a: Parameters<Tindak>[3]) => kr.tindak(n, aksi, { ...x, versi: await versi(n) }, a);

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) {
        await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
        const w = await admin.query(`SELECT column_name k FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND is_nullable = 'NO' AND column_default IS NULL`, [skema, t]);
        for (const { k } of w.rows) await admin.query(`ALTER TABLE ${skema}."${t}" ALTER COLUMN "${k}" DROP NOT NULL`).catch(() => {});
    }
    await admin.query(`ALTER TABLE ${skema}.invoice_outbox DROP COLUMN tahan_kredit`); // seperti produksi sebelum migrasi
    const u = new URL(PG_URL); u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 4 });
    for (let i = 0; i < 2; i++) await pool.query(await readFile(new URL("../../db/migrations/0070_kredit_periksa.sql", import.meta.url), "utf8")); // idempoten
    const { migrations } = await import(new URL("../../scripts/migrate-pg.mjs", import.meta.url).href) as { migrations: { nama: string; sudahAda: string; sql: string }[] }, m = migrations.find((x) => x.nama === "kredit periksa")!;
    assert.equal((await pool.query(m.sudahAda)).rowCount, 1, "entri migrate-pg mengenali tabel yang sudah ada"); await pool.query(m.sql);
    await q(`INSERT INTO branch (id, name, default_branch, suspended) VALUES (1, 'DIVISI A', false, false), (2, 'DIVISI B', false, false), (3, 'DIVISI C', false, false)`);
    await q(`INSERT INTO "user" (id, name, email) VALUES ('cc', 'CC', 'cc@uji'), ('cc2', 'CC2', 'cc2@uji'), ('ac', 'AC', 'ac@uji'), ('kasir', 'KASIR', 'kasir@uji')`);
    await q(`INSERT INTO user_group (user_id, group_id) VALUES ('cc', 'g-cc'), ('cc2', 'g-cc'), ('ac', 'g-ac'), ('kasir', 'g-kasir')`); await q(`INSERT INTO group_permission (group_id, permission_key) VALUES ('g-cc', 'kredit.putus'), ('g-ac', 'kredit.periksa_bukti'), ('g-kasir', 'kasir.catat')`);
    process.env.DATABASE_URL = u.toString();
    ({ db } = await import("../db.ts")); kr = await import("./db.ts"); outbox = await import("../invoice-outbox-actions.ts"); pengirim = await import("../invoice-sender.ts");
});
after(async () => {
    if (!PG_URL) return;
    await (await import("../db.ts")).pool?.end?.();
    await pool?.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end();
});
type Batas = [hari: number | null, nominal: number | null];
let urut = 0;
const pelanggan = (no: string, nama: string, cabang: number, [h, n]: Batas, nonaktif = false) => q(`INSERT INTO customer (id, "customerNo", name, branch_id, branch_name, suspended, credit_age_limit_enabled, credit_age_limit_days, credit_limit_enabled, credit_limit_amount) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [++urut, no, nama, cabang, `DIVISI ${"ABC"[cabang - 1]}`, nonaktif, h !== null, h ?? 0, n !== null, n ?? 0]);
const nota = async (no: string, umur: number, sisa: number, awalan = "INV") => { await q(`INSERT INTO sales_invoice (id, number, customer_no, trans_date, outstanding, total_amount) VALUES ($1, $2, $3, $4, $5, 1000000)`, [++urut, `${awalan}.${urut}`, no, tglAccurate(umur), sisa]); return urut; };
const payload = (no: string, nilai: number) => ({ customerNo: no, transDate: tglAccurate(0), charField1: "SO", detailItem: [{ itemNo: "X", quantity: 1, unitPrice: nilai, itemUnitName: "PCS" }] });
const antre = (ref: string, no: string, nilai = 100_000, state = "queued") => q(`INSERT INTO invoice_outbox (order_id, customer_no, order_date, state, payload, queued_by) VALUES ($1, $2, $3, $4, $5, 'uji')`, [ref, no, HARI, state, JSON.stringify(payload(no, nilai))]);
const ditahan = async (ref: string) => (await q(`SELECT tahan_kredit t FROM invoice_outbox WHERE order_id = $1`, [ref]))[0]?.t;
const minta = (sebab: string, x: Partial<import("./db.ts").MintaPeriksa> = {}) => ({ sebab, catatan: ALASAN, buktiRef: "", buktiNominal: null, buktiTanggal: "", customerNo: "", orderRef: "", berkas: null, ...x });
const bayar = (x: Partial<import("./db.ts").MintaPeriksa> = {}) => minta("sudah_bayar", { customerNo: "C-1-A", buktiRef: "TRF-001", buktiNominal: 500_000, buktiTanggal: HARI, ...x });
beforeEach(async () => {
    if (!PG_URL) return;
    await q(`TRUNCATE customer, sales_invoice, invoice_outbox, invoice_outbox_event, kredit_periksa, kredit_periksa_jejak, kasir_pelunasan, kasir_pelunasan_faktur, kalender_kerja, toko_grup RESTART IDENTITY CASCADE`);
    // Satu toko di tiga divisi: A sehat, B menunggak lama, C lewat batas tetapi baru sehari.
    await pelanggan("C-1-A", "TOKO CONTOH SATU", 1, [30, 5_000_000]); await pelanggan("C-1-B", "TOKO CONTOH SATU", 2, [30, 5_000_000]); await pelanggan("C-1-C", "TOKO CONTOH SATU", 3, [30, null]);
    await nota("C-1-A", 5, 400_000); await nota("C-1-B", 90, 700_000); await nota("C-1-B", 10, 300_000); await nota("C-1-C", 31, 200_000);
    await nota("C-1-B", 200, 9_000_000, "SRT"); // salinan retur bukan piutang
});

test("posisi satu toko di semua divisinya: piutang, umur, sebab, dan yang berat; toko bernama lain tidak ikut", { skip }, async () => {
    await pelanggan("C-1-D", "TOKO BERBEDA", 1, [30, null]); await nota("C-1-D", 300, 5_000_000);
    await pelanggan("C-1-E", "TOKO CONTOH SATU", 1, [30, null], true); // nonaktif tanpa nota: tidak tampil
    const k = (await kr.posisiToko(["C-1-A"])).get("C-1-A")!;
    assert.deepEqual([k.sah, k.sendiri.piutang, k.sendiri.sebab, k.sendiri.nota], [false, 400_000, [], 1]);
    assert.deepEqual(k.lain.map((d) => [d.divisi, d.piutang, d.umur, d.lewat, d.sebab, d.berat]), [["DIVISI B", 1_000_000, 90, 700_000, ["hari"], true], ["DIVISI C", 200_000, 31, 200_000, ["hari"], false]]);
    await q(`UPDATE customer SET suspended = true WHERE "customerNo" = 'C-1-C'`);
    assert.equal((await kr.posisiToko(["C-1-A"])).get("C-1-A")!.lain.find((d) => d.divisi === "DIVISI C")?.nonaktif, true, "nonaktif yang masih bersisa tetap tampil");
});
test("kelompok toko: disahkan menggabungkan nama berbeda dan membuka total; 'beda toko' memisahkan nama yang sama", { skip }, async () => {
    assert.equal(("toko" in await kr.rinciToko("C-1-A", CC)) && (await kr.rinciToko("C-1-A", CC) as { toko: { total: unknown } }).toko.total, null, "belum disahkan: tanpa total");
    await pelanggan("C-1-D", "TK CONTOH 1", 1, [30, null]); await nota("C-1-D", 1, 50_000);
    await q(`INSERT INTO toko_grup (kode_toko, keputusan, nama_sah, oleh, oleh_nama) SELECT 'C-1', 'satu_toko', array_agg(DISTINCT x), 'u', 'U' FROM (SELECT regexp_replace(upper(name), '[^A-Z0-9]', '', 'g') x FROM customer) t`);
    const t = (await kr.rinciToko("C-1-A", CC) as { toko: { sah: boolean; divisi: { no: string }[]; total: { piutang: number; lewat: number } } }).toko;
    assert.deepEqual([t.sah, t.divisi.length, t.total], [true, 4, { piutang: 1_650_000, lewat: 900_000 }]);
    await q(`UPDATE toko_grup SET keputusan = 'beda_toko', nama_sah = '{}'`);
    assert.equal((await kr.posisiToko(["C-1-A"])).get("C-1-A")!.lain.length, 0);
});
test("order antre: peringatan hanya bila divisi LAIN berat; kode kedua di divisi yang sama dan toko sehat tidak", { skip }, async () => {
    await antre("KINO:SO-1", "C-1-A"); await antre("KINO:SO-2", "C-1-B"); await antre("KINO:SO-3", "C-1-A", 100_000, "posted"); await antre("KINO:SO-4", "C-1-A", 9_000_000);
    const h = await kr.orderAntre();
    assert.deepEqual(h.berisiko.map((o) => [o.ref, o.memenuhi, o.lain.map((d) => d.divisi)]), [["KINO:SO-1", true, ["DIVISI B"]], ["KINO:SO-4", false, ["DIVISI B"]]]);
    assert.deepEqual(await kr.cekOrder("KINO:SO-1", "C-1-A", SEMUA), { periksa: null, risiko: true }); assert.equal((await kr.cekOrder("KINO:SO-2", "C-1-B", SEMUA)).risiko, false);
    assert.equal(await ditahan("KINO:SO-1"), false, "peringatan tidak menahan order");
});
test("tanda risiko order: Sales hanya untuk toko divisinya", { skip }, async () => {
    assert.deepEqual([(await kr.cekOrder("web-1", "C-1-A", sales(1))).risiko, (await kr.cekOrder("web-1", "C-1-A", sales(2))).risiko, (await kr.cekOrder("web-1", "TIDAK-ADA", sales(1))).risiko], [true, false, false]);
});
test("daftar toko: urutan, sebab, dan berat sama dengan hitungan per toko; pencarian butuh 3 huruf", { skip }, async () => {
    await pelanggan("C-2-A", "TOKO DITAHAN", 1, [1, 1]); await nota("C-2-A", 2, 10_000); await pelanggan("C-3-A", "TOKO NILAI", 1, [null, 100_000]); await nota("C-3-A", 2, 150_000); await pelanggan("C-4-A", "TOKO SEHAT", 1, [30, null]); await nota("C-4-A", 2, 1);
    const rows = await kr.daftarToko("");
    assert.deepEqual(rows.map((r) => [r.no, r.bermasalah, r.berat, r.terbesar]), [["C-1-B", ["DIVISI B", "DIVISI C"], 1, 700_000], ["C-2-A", ["DIVISI A"], 1, 10_000], ["C-3-A", ["DIVISI A"], 0, 0]]);
    for (const r of rows) { const k = (await kr.posisiToko([r.no])).get(r.no)!, semua = [k.sendiri, ...k.lain]; assert.deepEqual([[...new Set(semua.filter((d) => d.sebab.length).map((d) => d.divisi))].sort(), semua.filter((d) => d.berat).length], [r.bermasalah, r.berat], r.no); }
    assert.deepEqual([(await kr.daftarToko("sehat")).map((r) => r.no), await kr.daftarToko("to")], [["C-4-A"], []]);
});
test("rincian toko: nota yang lewat batas dan kebiasaan bayar dari pelunasan yang tersimpan", { skip }, async () => {
    const f = await nota("C-1-B", 50, 0);
    await q(`INSERT INTO kasir_pelunasan (database_id, pelunasan_id, nomor, tanggal, metode, cheque_amount) VALUES ('1', 1, 'P1', $1, 'TUNAI', 1), ('1', 2, 'P2', $2, 'TUNAI', 1)`, [hari(-20), hari(-10)]);
    await q(`INSERT INTO kasir_pelunasan_faktur (database_id, pelunasan_id, faktur_id, invoice_payment) VALUES ('1', 1, $1, 1), ('1', 2, $1, 1)`, [f]);
    const t = (await kr.rinciToko("C-1-A", CC) as { toko: import("./db.ts").RinciToko }).toko;
    assert.deepEqual(t.nota.map((n) => [n.divisi, n.umur, n.sisa]), [["DIVISI B", 90, 700_000], ["DIVISI C", 31, 200_000]]);
    assert.deepEqual(t.bayar, [{ divisi: "DIVISI B", faktur: 1, hari: 40 }]);
    assert.equal(status(await kr.rinciToko("TIDAK-ADA", CC)), 404);
});

test("teruskan sesuai aturan: order tidak pernah ditahan, tercatat, dan peringatannya hilang; yang melewati batasnya sendiri ditolak", { skip }, async () => {
    await antre("KINO:SO-1", "C-1-A"); await antre("KINO:SO-2", "C-1-A", 9_000_000);
    assert.equal(status(await kr.teruskan("KINO:SO-1", ADMIN)), 403); assert.equal(status(await kr.teruskan("KINO:SO-2", CC)), 409); assert.equal(status(await kr.teruskan("TIDAK-ADA", CC)), 404);
    assert.ok(id(await kr.teruskan("KINO:SO-1", CC)) > 0); assert.equal(status(await kr.teruskan("KINO:SO-1", CC)), 409);
    const h = await kr.orderAntre();
    assert.deepEqual([h.berisiko.map((o) => o.ref), h.periksa["KINO:SO-1"]?.status, await ditahan("KINO:SO-1")], [["KINO:SO-2"], "diteruskan", false]);
    assert.equal(status(await kr.teruskan("KINO:SO-1", CC2)), 409);
});
test("ajukan menahan order, putusan melepasnya; ditahan tetap menahan sampai diputus ulang; pengaju tidak memutus", { skip }, async () => {
    await antre("KINO:SO-1", "C-1-A");
    const h = await kr.ajukan(minta("lintas", { orderRef: "KINO:SO-1" }), null, SEMUA, ADMIN);
    assert.equal(await ditahan("KINO:SO-1"), true); assert.equal(status(await kr.ajukan(minta("lintas", { orderRef: "KINO:SO-1" }), null, SEMUA, CC)), 409, "satu order satu pengajuan");
    assert.equal(status(await kr.teruskan("KINO:SO-1", CC)), 409, "yang sedang diperiksa tidak bisa dilewati lewat jalan pintas");
    assert.equal(status(await tindak(id(h), "putus", { keputusan: "diteruskan", alasan: ALASAN }, ADMIN)), 409);
    assert.deepEqual(await tindak(id(h), "putus", { keputusan: "ditahan", alasan: ALASAN, pesan: "Tunggu kabar" }, CC), { status: "ditahan" });
    assert.equal(await ditahan("KINO:SO-1"), true);
    assert.deepEqual(await tindak(id(h), "putus", { keputusan: "diteruskan", alasan: ALASAN }, CC2), { status: "diteruskan" });
    assert.equal(await ditahan("KINO:SO-1"), false);
    assert.deepEqual((await q(`SELECT aksi, status FROM kredit_periksa_jejak ORDER BY id`)).map((r) => `${r.aksi}:${r.status}`), ["ajukan:putusan", "putus:ditahan", "putus:diteruskan"]);
    const milik = (await kr.daftarPengajuan(true, ADMIN))[0], cc = (await kr.daftarPengajuan(true, CC))[0];
    assert.deepEqual([milik.alasan, cc.alasan], ["", ALASAN], "alasan kredit tidak dibuka ke Admin Order");
    await antre("KINO:SO-9", "C-1-A", 1, "sending"); assert.equal(status(await kr.ajukan(minta("lintas", { orderRef: "KINO:SO-9" }), null, SEMUA, ADMIN)), 409, "yang sedang dikirim tidak bisa ditahan");
    await antre("KINO:SO-5", "C-1-A"); const b = await kr.ajukan(minta("lintas", { orderRef: "KINO:SO-5" }), null, SEMUA, ADMIN);
    assert.equal(status(await tindak(id(b), "batal", { alasan: ALASAN }, CC)), 409); await tindak(id(b), "batal", { alasan: ALASAN }, ADMIN); assert.equal(await ditahan("KINO:SO-5"), false);
});
test("toko sudah bayar: Sales, Admin Collection, Kasir, Credit Control; satu orang satu langkah; Sales hanya melihat miliknya", { skip }, async () => {
    assert.equal(status(await kr.ajukan(bayar(), null, sales(2), SALES)), 403, "toko divisi lain"); assert.equal(status(await kr.ajukan(minta("batas", { customerNo: "C-1-A" }), null, sales(1), SALES)), 403);
    assert.equal(status(await kr.ajukan(bayar({ buktiNominal: null }), null, sales(1), SALES)), 400);
    const n = id(await kr.ajukan(bayar(), null, sales(1), SALES));
    assert.equal(status(await kr.ajukan(bayar({ buktiRef: "trf-001" }), null, SEMUA, ADMIN)), 409, "nomor bukti yang sama untuk toko itu");
    assert.equal(status(await tindak(n, "verifikasi", { cocok: true, alasan: "" }, KASIR)), 404, "belum gilirannya"); assert.equal(status(await tindak(n, "putus", { keputusan: "diteruskan", alasan: ALASAN }, CC)), 409);
    assert.deepEqual([(await kr.daftarPengajuan(false, AC)).length, (await kr.daftarPengajuan(false, KASIR)).length, (await kr.daftarPengajuan(false, SALES)).length, (await kr.daftarPengajuan(false, akun("lain", "websales.create"))).length], [1, 0, 1, 0]);
    const rangkap = akun("rangkap", "kredit.periksa_bukti", "kasir.catat", "kredit.putus");
    assert.deepEqual(await tindak(n, "bukti", { cocok: true, alasan: "" }, rangkap), { status: "verifikasi" }); assert.equal(status(await tindak(n, "verifikasi", { cocok: true, alasan: "" }, rangkap)), 409);
    assert.deepEqual((await kr.daftarPengajuan(false, KASIR))[0].aksi, ["verifikasi"]);
    await tindak(n, "verifikasi", { cocok: true, alasan: "" }, KASIR);
    assert.equal(status(await tindak(n, "putus", { keputusan: "pengecualian", alasan: ALASAN, nilai: 1_000_000, sampai: hari(60) }, CC)), 409, "paling lama 30 hari");
    assert.deepEqual(await tindak(n, "putus", { keputusan: "pengecualian", alasan: ALASAN, nilai: 1_000_000, sampai: hari(3), pesan: "Boleh order lagi" }, CC), { status: "pengecualian" });
    const r = await kr.rinciPengajuan(n, SALES) as import("./db.ts").RinciPengajuan;
    assert.deepEqual([r.posisi, r.pengajuan.alasan, r.pengajuan.pesan, r.jejak.map((j) => j.isi)], [null, "", "Boleh order lagi", [ALASAN, "", "", ""]]);
    assert.equal(status(await kr.rinciPengajuan(n, akun("lain", "websales.create"))), 404); assert.equal(await kr.berkasBukti(n, akun("lain", "order.view")), null);
});
test("bukti tidak cocok sampai ke Credit Control tanpa bisa diberi pengecualian", { skip }, async () => {
    const n = id(await kr.ajukan(bayar(), null, SEMUA, ADMIN));
    assert.equal(status(await tindak(n, "bukti", { cocok: false, alasan: "" }, AC)), 409); assert.deepEqual(await tindak(n, "bukti", { cocok: false, alasan: ALASAN }, AC), { status: "putusan" });
    assert.equal(status(await tindak(n, "putus", { keputusan: "pengecualian", alasan: ALASAN, nilai: 1, sampai: HARI }, CC)), 409);
    await assert.rejects(q(`UPDATE kredit_periksa SET status = 'pengecualian', diputus_oleh = 'x', diputus_pada = now(), izin_nilai = 1, izin_sampai = now(), batas_asal = '{}' WHERE id = $1`, [n]), /kredit_periksa_izin/, "dijaga basis data juga");
});
test("pengecualian: belum dibuka, berjalan, harus dikembalikan, selesai, mengikuti batas pelanggan yang terbaca", { skip }, async () => {
    const n = id(await kr.ajukan(minta("batas", { customerNo: "C-1-B" }), null, SEMUA, ADMIN)), keadaan = async () => (await kr.daftarPengecualian()).map((x) => x.keadaan);
    await tindak(n, "putus", { keputusan: "pengecualian", alasan: ALASAN, nilai: 2_000_000, sampai: hari(1) }, CC);
    assert.deepEqual(await keadaan(), ["belum_dibuka"]);
    await q(`UPDATE customer SET credit_age_limit_days = 120 WHERE "customerNo" = 'C-1-B'`); assert.deepEqual(await keadaan(), ["berjalan"]);
    await q(`UPDATE kredit_periksa SET izin_sampai = $1`, [hari(-40)]); assert.deepEqual(await keadaan(), ["kembalikan"], "tetap tampil selama batasnya belum kembali");
    await q(`UPDATE customer SET credit_age_limit_days = 30 WHERE "customerNo" = 'C-1-B'`); assert.deepEqual(await keadaan(), []);
    await q(`UPDATE kredit_periksa SET izin_sampai = $1`, [hari(-2)]); assert.deepEqual(await keadaan(), ["selesai"]);
});

test("dua Credit Control dengan layar yang sama: yang kedua ditolak, tahanan yang baru dipasang tidak tertimpa", { skip }, async () => {
    await antre("KINO:SO-1", "C-1-A"); const n = id(await kr.ajukan(minta("lintas", { orderRef: "KINO:SO-1" }), null, SEMUA, ADMIN)), v = await versi(n);
    const dua = await Promise.all([kr.tindak(n, "putus", { keputusan: "ditahan", alasan: ALASAN, versi: v }, CC), kr.tindak(n, "putus", { keputusan: "ditahan", alasan: ALASAN, versi: v }, CC2)]);
    assert.deepEqual(dua.map((h) => status(h) ?? 200).sort(), [200, 409]);
    assert.equal(status(await kr.tindak(n, "putus", { keputusan: "diteruskan", alasan: ALASAN, versi: v }, CC2)), 409, "layar lama tidak melepas tahanan"); assert.equal(await ditahan("KINO:SO-1"), true);
    const kini = (await kr.rinciPengajuan(n, CC2) as import("./db.ts").RinciPengajuan).versi; assert.deepEqual(await kr.tindak(n, "putus", { keputusan: "diteruskan", alasan: ALASAN, versi: kini }, CC2), { status: "diteruskan" });
});
test("pengecualian di bawah nilai order ditolak dan ordernya tetap ditahan", { skip }, async () => {
    await antre("KINO:SO-1", "C-1-B", 9_000_000); const n = id(await kr.ajukan(minta("batas", { orderRef: "KINO:SO-1" }), null, SEMUA, ADMIN)), nilai = Number((await q("SELECT nilai FROM kredit_periksa WHERE id = $1", [n]))[0].nilai);
    assert.equal(status(await tindak(n, "putus", { keputusan: "pengecualian", alasan: ALASAN, nilai: nilai - 1, sampai: hari(1) }, CC)), 409); assert.equal(await ditahan("KINO:SO-1"), true);
    assert.deepEqual(await tindak(n, "putus", { keputusan: "pengecualian", alasan: ALASAN, nilai, sampai: hari(1) }, CC), { status: "pengecualian" }); assert.equal(await ditahan("KINO:SO-1"), false);
});
test("order dibuang lalu diantrekan ulang lebih besar: nilai terbaru yang dibandingkan dan ditampilkan", { skip }, async () => {
    await antre("KINO:SO-1", "C-1-B"); const n = id(await kr.ajukan(minta("batas", { orderRef: "KINO:SO-1" }), null, SEMUA, ADMIN));
    await q(`DELETE FROM invoice_outbox`); await antre("KINO:SO-1", "C-1-B", 90_000_000); await q(`UPDATE invoice_outbox SET tahan_kredit = true`);
    const r = await kr.rinciPengajuan(n, CC) as import("./db.ts").RinciPengajuan; assert.ok(r.pengajuan.nilai! >= 90_000_000);
    assert.equal(status(await tindak(n, "putus", { keputusan: "pengecualian", alasan: ALASAN, nilai: 111_000, sampai: hari(1) }, CC)), 409); assert.equal(await ditahan("KINO:SO-1"), true);
    assert.deepEqual(await tindak(n, "putus", { keputusan: "pengecualian", alasan: ALASAN, nilai: r.pengajuan.nilai!, sampai: hari(1) }, CC), { status: "pengecualian" });
});
test("tanpa Credit Control atau Admin Collection lain, order tidak ditahan: tidak ada yang bisa memutusnya", { skip }, async () => {
    await antre("KINO:SO-1", "C-1-A"); await q(`UPDATE "user" SET banned = true WHERE id = 'cc2'`);
    assert.equal(status(await kr.ajukan(minta("lintas", { orderRef: "KINO:SO-1" }), null, SEMUA, CC)), 409, "pengaju tidak memutus pengajuannya sendiri"); assert.equal(await ditahan("KINO:SO-1"), false);
    await q(`UPDATE "user" SET banned = false WHERE id = 'cc2'`); await q(`UPDATE "user" SET banned = true WHERE id = 'ac'`);
    assert.match((await kr.ajukan(bayar(), null, SEMUA, ADMIN) as { galat: { error: string } }).galat.error, /Admin Collection/); await q(`UPDATE "user" SET banned = false WHERE id = 'ac'`);
    // Satu orang memegang dua langkah terakhir: buktinya bisa diperiksa, tetapi tidak ada yang tersisa untuk memutus.
    await q(`UPDATE "user" SET banned = true WHERE id IN ('cc', 'cc2')`); await q(`INSERT INTO group_permission (group_id, permission_key) VALUES ('g-kasir', 'kredit.putus')`);
    assert.match((await kr.ajukan(bayar(), null, SEMUA, ADMIN) as { galat: { error: string } }).galat.error, /orang yang berbeda/);
    await q(`DELETE FROM group_permission WHERE group_id = 'g-kasir' AND permission_key = 'kredit.putus'`); assert.match((await kr.ajukan(bayar(), null, SEMUA, ADMIN) as { galat: { error: string } }).galat.error, /Credit Control/);
    // Akun tanpa grup memakai izin role lama: admin tidak otomatis Credit Control, finance tetap bisa memastikan uangnya masuk.
    await q(`INSERT INTO "user" (id, name, email, role) VALUES ('bos', 'BOS', 'bos@uji', 'admin')`); assert.equal(status(await kr.ajukan(minta("lintas", { orderRef: "KINO:SO-1" }), null, SEMUA, ADMIN)), 409);
    await q(`UPDATE "user" SET banned = false WHERE id IN ('cc', 'cc2')`); await q(`UPDATE "user" SET banned = true WHERE id IN ('kasir', 'bos')`);
    assert.match((await kr.ajukan(bayar(), null, SEMUA, ADMIN) as { galat: { error: string } }).galat.error, /Kasir atau Finance/);
    await q(`UPDATE "user" SET banned = false, role = 'finance' WHERE id = 'bos'`); assert.equal(status(await kr.ajukan(bayar(), null, SEMUA, ADMIN)), undefined);
    await q(`DELETE FROM "user" WHERE id = 'bos'`); await q(`UPDATE "user" SET banned = false`); assert.equal(status(await kr.ajukan(minta("lintas", { orderRef: "KINO:SO-1" }), null, SEMUA, CC)), undefined);
});
test("salinan pelanggan berkode kembar tidak menggandakan piutang", { skip }, async () => {
    const baca = async () => { const k = (await kr.posisiToko(["C-1-A"])).get("C-1-A")!; return [k.sendiri, ...k.lain].map((d) => [d.no, d.piutang, d.nota]); }, asal = await baca(), toko = await kr.daftarToko("");
    await q(`INSERT INTO customer SELECT (jsonb_populate_record(c, jsonb_build_object('id', c.id + 900000, 'suspended', true))).* FROM customer c WHERE c."customerNo" IN ('C-1-A', 'C-1-B')`);
    assert.deepEqual(await baca(), asal); assert.deepEqual(await kr.daftarToko(""), toko);
});
test("nomor bukti yang pernah dipakai toko itu terlihat oleh pemeriksanya", { skip }, async () => {
    const n = id(await kr.ajukan(bayar(), null, SEMUA, ADMIN)); await tindak(n, "bukti", { cocok: true, alasan: "" }, AC); await tindak(n, "verifikasi", { cocok: true, alasan: "" }, KASIR); await tindak(n, "putus", { keputusan: "diteruskan", alasan: ALASAN }, CC);
    const m = id(await kr.ajukan(bayar({ buktiRef: "trf-001" }), null, SEMUA, ADMIN)), r = await kr.rinciPengajuan(m, AC) as import("./db.ts").RinciPengajuan; assert.deepEqual(r.pernah.map((x) => [x.id, x.status]), [[n, "diteruskan"]]);
    const o = id(await kr.ajukan(bayar({ customerNo: "C-1-B" }), null, sales(2), SALES)); assert.deepEqual((await kr.rinciPengajuan(o, SALES) as import("./db.ts").RinciPengajuan).pernah, [], "Sales tidak tahu pengajuan orang lain");
});

const sesi = { sessionHost: "https://accurate.uji", sessionId: "s", accessToken: "t" } as unknown as AccurateTarget;
test("pengirim melewati order yang ditahan, termasuk yang diajukan di sela pratinjau dan kirim", { skip }, async () => {
    await antre("KINO:SO-1", "C-1-A"); await antre("KINO:SO-2", "C-1-A");
    await kr.ajukan(minta("lintas", { orderRef: "KINO:SO-1" }), null, SEMUA, ADMIN);
    assert.deepEqual((await pengirim.pratinjauKirim(db, { limit: 50 })).orders.map((o) => o.orderId), ["KINO:SO-2"]);
    const asli = globalThis.fetch, simpan: string[] = []; let sekali = true;
    globalThis.fetch = (async (url: string | URL | Request) => {
        if (String(url).includes("save.do")) simpan.push(String(url));
        if (sekali) { sekali = false; await kr.ajukan(minta("lintas", { orderRef: "KINO:SO-2" }), null, SEMUA, ADMIN); }
        return new Response(JSON.stringify({ s: true, d: [], sp: { pageCount: 1, rowCount: 0 } }));
    }) as typeof fetch;
    try {
        const h = await pengirim.sendQueuedInvoices(sesi, { targetDb: "DB-UJI", limit: 50, actor: "petugas" }, { db, refresh: async () => undefined });
        assert.deepEqual([h.results.map((r) => [r.orderId, r.state]), simpan], [[["KINO:SO-2", "dilewati"]], []]); assert.match(h.results[0].error!, /Credit Control/);
        // Dipilih petugas, lalu ditahan sebelum klik Kirim: tetap ada keterangannya.
        const pilih = await pengirim.sendQueuedInvoices(sesi, { targetDb: "DB-UJI", limit: 50, orderIds: ["KINO:SO-1"], actor: "petugas" }, { db, refresh: async () => undefined });
        assert.deepEqual([pilih.sent, pilih.results.map((r) => [r.orderId, r.state]), simpan], [0, [["KINO:SO-1", "dilewati"]], []]); assert.match(pilih.results[0].error!, /Credit Control/);
    } finally { globalThis.fetch = asli; }
});
test("order yang diajukan sebelum masuk antrean masuk dalam keadaan ditahan; sesudah diputus masuk biasa", { skip }, async () => {
    const calon = (orderId: string) => ({ orderId, customerNo: "C-1-A", orderDate: HARI, payload: payload("C-1-A", 100_000) }) as unknown as Parameters<typeof outbox.antrekan>[1]["entries"][number];
    assert.equal(status(await kr.ajukan(minta("lintas", { orderRef: "web-1" }), null, SEMUA, ADMIN)), 404, "order tidak dikenal");
    const n = id(await kr.ajukan(minta("lintas", { orderRef: "web-1" }), { customerNo: "C-1-A", nilai: 100_000 }, SEMUA, ADMIN)); await kr.ajukan(minta("lintas", { orderRef: "web-2" }), { customerNo: "C-1-A", nilai: 1 }, SEMUA, ADMIN);
    await tindak(n, "putus", { keputusan: "diteruskan", alasan: ALASAN }, CC);
    await outbox.antrekan(db, { entries: [calon("web-1"), calon("web-2"), calon("web-3")], actor: "petugas", targetDb: "", cari: null });
    assert.deepEqual([await ditahan("web-1"), await ditahan("web-2"), await ditahan("web-3")], [false, true, false]);
    // Bersamaan: pengajuan menunggu transaksi antre yang belum selesai, jadi salah satu urutan selalu berakhir ditahan.
    await Promise.all([outbox.antrekan(db, { entries: [calon("web-4")], actor: "petugas", targetDb: "", cari: null }), kr.ajukan(minta("lintas", { orderRef: "web-4" }), { customerNo: "C-1-A", nilai: 1 }, SEMUA, ADMIN)]);
    assert.equal(await ditahan("web-4"), true);
});
