/* Master Barang (owner 29 Des 2026; 0096) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): skema sekali-pakai, data rekaan. Dari membuat master, mengunggah form, mengubah dan membuang barang,
 * sampai finalisasi yang menunggu temuan terhadap Accurate dipastikan. Tanpa env dilewati. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Pool } from "pg";
import type { SourceItem } from "./engine.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "", skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const TABEL = ["app_setting", "item", "principal", "principal_alias", "principal_variant", "principal_mapping", "master_barang", "master_barang_source", "master_barang_audit"];
const skema = `uji_master_${randomUUID().slice(0, 8)}`;
let admin: Pool, pool: Pool, mb: typeof import("./service.ts"), simpan = "";
const barang = (kodePcpl: string, sub: string, aroma: string, o: Partial<SourceItem> = {}): SourceItem => ({ kodePcpl, namaBarang: `MELATIKU ${sub} ${aroma} 7ML`, klp: "MELATIKU", subKlp: sub, aroma, gramasi: "7 ML", kemasan: "SCH", isiCtn: "144", namaPcpl: "", confidence: 1, ...o });
const unggah = (masterId: string, isi: string, items: SourceItem[], sourceKind = "form") => mb.appendSource({ masterId, fileName: `${isi}.xlsx`, mimeType: "x", bytes: Buffer.from(isi), sourceKind, extractedItems: sourceKind === "form" ? items.map((x) => ({ kode: {}, ...x })) : items, extraction: {} }, "u1");
const nama = (m: Awaited<ReturnType<typeof unggah>>) => m!.formRows.map((r) => r.namaWin);

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 }); await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
    for (const { k } of (await admin.query(`SELECT column_name k FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'item' AND is_nullable = 'NO' AND column_default IS NULL`, [skema])).rows) if (k !== "id") await admin.query(`ALTER TABLE ${skema}.item ALTER COLUMN "${k}" DROP NOT NULL`);
    const u = new URL(PG_URL); u.searchParams.set("options", `-c search_path=${skema}`); pool = new Pool({ connectionString: u.toString(), max: 2 });
    await pool.query(await readFile(new URL("../../db/migrations/0062_pusat_barang.sql", import.meta.url), "utf8"));
    await pool.query(`INSERT INTO principal (id, code, name, is_active) VALUES ('p-a', 'MLT', 'MELATIKU', true)`);
    await pool.query(`INSERT INTO principal_alias (id, principal_id, jenis, alias_asli, alias_norm, sumber) VALUES ('a1', 'p-a', 'nama', 'MELATIKU', 'MELATIKU', 'uji'), ('a2', 'p-a', 'kode_master_barang', 'Z1', 'Z1', 'uji')`);
    process.env.DATABASE_URL = u.toString(); process.env.MASTER_BARANG_STORAGE_DIR = simpan = await mkdtemp(path.join(tmpdir(), "master-pg-"));
    mb = await import("./service.ts");
});
after(async () => {
    if (!PG_URL) return;
    await (await import("../db.ts")).pool.end().catch(() => undefined); await pool?.end(); await admin.query(`DROP SCHEMA IF EXISTS ${skema} CASCADE`); await admin.end(); await rm(simpan, { recursive: true, force: true });
});

test("PG form yang diperbaiki lalu diunggah lagi menggantikan barang yang sama; sumber lain tidak menimpa; satu barang bisa diubah dan dibuang", { skip }, async () => {
    const m = (await mb.createMaster({ principleName: "MELATIKU", principleCode: "Z1", awalan: " mlt " }, "u1"))!;
    assert.equal(m.awalan, "MLT");
    assert.deepEqual(nama(await unggah(m.id, "v1", [barang("77001", "FW", "BRIGHT"), barang("77002", "MOIST", "ACNE", { namaBarang: "MELATIKU FW ACNE 7ML" })])), ["MELATIKU FW BRIGHT 7 ML X 144 SCH", "MELATIKU MOIST ACNE 7 ML X 144 SCH"]);
    await assert.rejects(unggah(m.id, "v1", []), /sudah pernah diunggah/);
    let k = (await unggah(m.id, "v2", [barang("77002", "FW", "ACNE")]))!;
    assert.deepEqual(nama(k), ["MELATIKU FW BRIGHT 7 ML X 144 SCH", "MELATIKU FW ACNE 7 ML X 144 SCH"]);
    k = (await unggah(m.id, "harga", [barang("77002", "LAIN", "LAIN")], "xlsx"))!;
    assert.equal(k.formRows.length, 2, "daftar harga tidak menimpa isian form");
    const revisi = k.revision;
    k = (await mb.updateItem(m.id, { revision: revisi, no: 2, ubah: { aroma: "calm", isiCtn: "72" } }, "u1"))!;
    assert.equal(k.formRows[1].namaWin, "MELATIKU FW CALM 7 ML X 72 SCH");
    assert.ok(!k.codebook.some((x) => x.name === "ACNE" || x.name === "MOIST"), "kode yang tidak dipakai lagi dilepas");
    await assert.rejects(mb.updateItem(m.id, { revision: revisi, no: 2, ubah: { aroma: "X" } }, "u2"), /baru saja diubah orang lain/);
    await assert.rejects(mb.updateItem(m.id, { revision: k.revision, no: 2, ubah: { isiCtn: "0" } }, "u1"), /Isi per karton/);
    await assert.rejects(mb.updateItem(m.id, { revision: k.revision, no: 9, ubah: null }, "u1"), /tidak ditemukan/);
    k = (await mb.updateItem(m.id, { revision: k.revision, no: 2, ubah: null }, "u1"))!;
    assert.deepEqual(nama(k), ["MELATIKU FW BRIGHT 7 ML X 144 SCH"]);
    assert.deepEqual((await pool.query(`SELECT action FROM master_barang_audit WHERE action LIKE 'item.%' ORDER BY created_at`)).rows.map((x) => x.action), ["item.update", "item.delete"]);
});

test("PG unggah ulang form: barang lain berkode principal sama tidak ikut terbuang; konfirmasi nama batal bila barangnya diganti barang lain", { skip }, async () => {
    const [{ id }] = (await pool.query("SELECT id FROM master_barang")).rows;
    await unggah(id, "keluarga", [barang("88", "GEL", "ROSE"), barang("88", "GEL", "LILY", { isiCtn: "72" }), barang("88", "GEL", "MINT", { isiCtn: "48" })]);
    let k = (await unggah(id, "keluarga2", [barang("88", "GEL", "LILY", { isiCtn: "72", kemasan: "BTL" })]))!;
    assert.deepEqual(nama(k), ["MELATIKU FW BRIGHT 7 ML X 144 SCH", "MELATIKU GEL ROSE 7 ML X 144 SCH", "MELATIKU GEL MINT 7 ML X 48 SCH", "MELATIKU GEL LILY 7 ML X 72 BTL"]);
    k = (await unggah(id, "keluarga3", [barang("88", "GEL", "PEAR"), barang("88", "GEL", "PLUM", { isiCtn: "36" }), barang("88", "GEL", "KIWI", { isiCtn: "24" })]))!;
    assert.equal(k.formRows.length, 7, "form tambahan sebanyak barang lama tidak menghapus barang lama");
    assert.equal(k.qc.issues.find((x) => x.code === "KODE_PCPL_GANDA")?.row, 2);
    k = (await unggah(id, "daftar", [{ kodePcpl: "55", namaBarang: "MELATIKU MASK ROSE 9 ML", isiCtn: 12, klp: "MELATIKU", subKlp: "MASK", aroma: "ROSE", confidence: 1 }, { kodePcpl: "55", namaBarang: "MELATIKU MASK LILY 9 ML", isiCtn: 24, klp: "MELATIKU", subKlp: "MASK", aroma: "LILY", confidence: 1 }], "xlsx"))!;
    k = (await mb.updateItem(id, { revision: k.revision, no: 8, ubah: { isiCtn: "24" } }, "u1"))!;
    assert.deepEqual([k.formRows.length, k.qc.issues.filter((x) => x.code === "KODE_PCPL_GANDA").map((x) => x.row)], [9, [2, 8]], "mengubah satu barang tidak membuang barang lain");
    k = (await mb.updateCodebook(id, k.codebook, "u1"))!; assert.equal(k.formRows.length, 9, "menyimpan Kamus Kode juga tidak");
    k = (await unggah(id, "kembar", [{ kodePcpl: "55", namaBarang: "MELATIKU MASK ROSE 9 ML", isiCtn: 24, confidence: 1 }], "xlsx"))!; assert.equal(k.formRows.length, 9, "berkas berikutnya tidak menambah yang sudah ada");
    const tanpaKode = (sub: string) => barang("", "BALM", sub, { namaBarang: "MELATIKU BALM 7ML" });
    await unggah(id, "tanpa1", [tanpaKode("ROSE"), tanpaKode("LILY")]);
    assert.equal((await unggah(id, "tanpa2", [tanpaKode("MINT")]))!.formRows.length, 12, "satu barang tidak menggantikan dua");
    k = (await unggah(id, "tanpa3", [tanpaKode("ROSE")]))!; assert.equal(k.formRows.length, 12, "barang yang sama persis tidak menjadi dua");
    assert.equal((await mb.ringkasMaster(id))!.jumlah, 12, "jumlah ringkas = jumlah barang");
    for (let i = 0; i < 3; i++) await mb.confirmMasterOverride(id, "nama", "u1");
    k = (await mb.updateItem(id, { revision: k.revision, no: k.qc.issues.find((x) => x.code === "KODE_PCPL_GANDA")!.row! + 1, ubah: { isiCtn: "7" } }, "u1"))!;
    assert.equal(k.confirmationState.nama?.count, 0, "barang kedua yang berkode principal sama berubah = dipastikan ulang");
    const manual = (n: string) => unggah(id, n, [{ namaBarang: `MELATIKU ${n} 9 ML`, isiCtn: 12, confidence: 1 }], "manual");
    k = (await manual("KRIM"))!;
    for (let i = 0; i < 3; i++) await mb.confirmMasterOverride(id, "nama", "u1");
    assert.equal((await mb.getMasterDetail(id))!.confirmationState.nama?.complete, true);
    await mb.updateItem(id, { revision: k.revision, no: k.formRows.length, ubah: null }, "u1"); k = (await manual("SERUM"))!;
    assert.deepEqual([k.qc.issues.filter((x) => x.code === "DARI_NAMA").length, k.confirmationState.nama?.count], [1, 0], "jumlah temuannya sama, barangnya lain");
    while (k.formRows.length > 1) k = (await mb.updateItem(id, { revision: k.revision, no: k.formRows.length, ubah: null }, "u1"))!;
});

test("PG finalisasi: kode yang dipakai Accurate ditolak, barang mirip harus dipastikan 3 kali, barang Accurate baru membatalkannya", { skip }, async () => {
    const [{ id }] = (await pool.query("SELECT id FROM master_barang")).rows, kode = (await mb.getMasterDetail(id))!.formRows[0].kodeBarangWin2;
    await pool.query(`INSERT INTO item (id, no, name, suspended) VALUES (1, $1, 'BARANG LAIN 100 GR X 12 PCS', false)`, [kode]);
    assert.deepEqual((await mb.getMasterDetail(id))!.qc.issues.map((x) => x.code), ["KODE_DIPAKAI"]);
    await assert.rejects(mb.finalizeMaster(id, "u1"), /1 kesalahan/);
    await pool.query(`UPDATE item SET no = 'LAMA1', name = 'MELATIKU FW BRIGHTT 7ML X 144 SCH'`);
    assert.equal((await mb.getMasterDetail(id))!.qc.perluPasti, 1);
    await assert.rejects(mb.finalizeMaster(id, "u1"), /belum dipastikan/);
    for (let i = 1; i <= 3; i++) assert.equal((await mb.confirmMasterOverride(id, "nama", "u1")).count, i);
    assert.equal((await mb.getMasterDetail(id))!.confirmationState.nama?.complete, true);
    await pool.query(`INSERT INTO item (id, no, name, suspended) VALUES (2, 'BARU2', 'MELATIKU FW BRIGHTS 7ML X 144 SCH', false)`);
    assert.equal((await mb.getMasterDetail(id))!.confirmationState.nama?.count, 0, "temuan baru = dipastikan ulang");
    await assert.rejects(mb.finalizeMaster(id, "u1"), /belum dipastikan/);
    await pool.query("DELETE FROM item WHERE id = 2");
    for (let i = 0; i < 3; i++) await mb.confirmMasterOverride(id, "nama", "u1").catch(() => undefined);
    await mb.finalizeMaster(id, "u1");
    assert.equal((await mb.getMasterDetail(id))!.status, "ready");
});
