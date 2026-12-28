/* Pusat Barang (P1.2; 0062) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): skema sekali-pakai, data rekaan, Accurate TIRUAN. Tanpa env dilewati. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import type { Obj } from "../accurate-baca.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const TABEL = ["app_setting", "item", "principal", "principal_alias", "principal_variant", "principal_mapping", "principal_order_batch", "principal_order_line", "omzet_barang_hari"];
const skema = `uji_barang_${randomUUID().slice(0, 8)}`, A = { id: "u1", nama: "ADMIN CONTOH" }, ALASAN = "Alasan yang cukup panjang";
let admin: Pool, pool: Pool, pb: typeof import("./db.ts");
const q = async (t: string, v?: unknown[]) => (await pool.query(t, v)).rows;
const kode = (h: object) => (h as { galat?: { kode: string } }).galat?.kode;

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) {
        await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
        const w = await admin.query(`SELECT column_name k FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND is_nullable = 'NO' AND column_default IS NULL`, [skema, t]);
        for (const { k } of w.rows) if (k !== "id") await admin.query(`ALTER TABLE ${skema}."${t}" ALTER COLUMN "${k}" DROP NOT NULL`).catch(() => {});
    }
    const u = new URL(PG_URL); u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 4 });
    for (let i = 0; i < 2; i++) await pool.query(await readFile(new URL("../../db/migrations/0062_pusat_barang.sql", import.meta.url), "utf8"));
    await q(`INSERT INTO principal (id, code, name, is_active) VALUES ('p-a', 'PRA', 'PRINSIP A', true)`);
    await q(`INSERT INTO principal_alias (id, principal_id, jenis, alias_asli, alias_norm) VALUES ('al1', 'p-a', 'nama', 'PRINSIP A', 'PRINSIP A')`);
    for (const [id, no, name, susp, upc, qty] of [[1, 'A01', 'SHAMPOO MELATI 70ML 48BTL "K-LAMA', false, "8990001112223", 100], [2, "A02", "SABUN MAWAR 80GR 72PCS", false, "", 0], [3, "A03", "SABUN LAMA 80GR 72PCS", true, null, 0], [4, "A04", "KECAP CONTOH 135ML 24BTL", false, null, 5]])
        await q(`INSERT INTO item (id, no, name, suspended, upc_no, quantity, unit1_name) VALUES ($1, $2, $3, $4, $5, $6, 'PCS')`, [id, no, name, susp, upc, qty]);
    for (const [s, t] of [["K-LAMA", "A01"], ["K-MATI", "Z99"], ["K-MATI2", "Z98"], ["K-NON", "A03"]]) await q(`INSERT INTO principal_mapping (principal, kind, source_code, target_code, unit, pack_size) VALUES ('PRINSIP A', 'item', $1, $2, 'PCS', 48)`, [s, t]);
    await q(`INSERT INTO principal_order_batch (id, principal, file_name, uploaded_at) VALUES ('b1', 'Prinsip A', 'order-1.xlsx', now()), ('b2', 'PRINSIP A', 'lama.xlsx', now() - interval '100 days')`);
    for (const [n, b, p] of [[1, "b1", "K-MATI"], [2, "b1", "K-BARU"], [3, "b1", "K-BARU"], [4, "b2", "K-KUNO"], [5, "b1", "K-LAMA"]]) await q(`INSERT INTO principal_order_line (row_number, batch_id, product_code, product_name) VALUES ($1, $2, $3, $4)`, [n, b, p, `NAMA ${p}`]);
    process.env.DATABASE_URL = u.toString();
    pb = await import("./db.ts");
});
after(async () => {
    if (!PG_URL) return;
    await (await import("../db.ts")).pool?.end?.();
    await pool?.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end();
});

test("mapping rusak dan kode asing: hanya yang benar-benar bermasalah, dengan pemakaiannya", { skip: pgSkip }, async () => {
    assert.deepEqual((await pb.mappingRusak()).map((m) => [m.sourceCode, m.masalah, m.dipakai, m.namaPesanan]), [["K-MATI", "tidak_ada", 1, "NAMA K-MATI"], ["K-MATI2", "tidak_ada", 0, null], ["K-NON", "nonaktif", 0, null]]);
    assert.deepEqual((await pb.kodeAsing()).map((k) => [k.kode, k.baris, k.berkas]), [["K-BARU", 2, 1]], "100 hari lalu tidak ikut");
    assert.equal((await pb.ringkasan()).mapping, 3);
});
test("ganti dan hapus mapping: alasan wajib, barang harus aktif, perubahan orang lain tidak ditimpa, isi lama tercatat", { skip: pgSkip }, async () => {
    const dasar = { principal: "PRINSIP A", sourceCode: "K-MATI", targetLama: "Z99", itemNo: "A02", alasan: ALASAN };
    assert.equal(kode(await pb.gantiKode({ ...dasar, alasan: "x" }, A)), "ALASAN_KURANG");
    assert.equal(kode(await pb.gantiKode({ ...dasar, itemNo: "A03" }, A)), "BARANG_NONAKTIF");
    assert.equal(kode(await pb.gantiKode({ ...dasar, itemNo: "Z97" }, A)), "BARANG_TIDAK_ADA");
    assert.equal(kode(await pb.gantiKode({ ...dasar, targetLama: "Z00" }, A)), "SUDAH_BERUBAH");
    assert.deepEqual(await pb.gantiKode(dasar, A), { itemNo: "A02" });
    assert.equal(kode(await pb.gantiKode({ ...dasar, sourceCode: "K-LAMA", targetLama: "A01", itemNo: "A04" }, A)), "MASIH_HIDUP", "mapping yang tujuannya masih aktif tidak diganti dari sini");
    // K-LAMA menunjuk barang hidup dan K-NON barang nonaktif: keduanya tidak boleh ikut terhapus walau diminta.
    assert.deepEqual(await pb.hapusMapping({ principal: "PRINSIP A", kode: ["K-MATI2", "K-LAMA", "K-NON"], alasan: ALASAN }, A), { dihapus: 1 });
    const log = await q(`SELECT aksi, sebelum->>'targetCode' AS lama, sebelum->>'packSize' AS isi FROM barang_log WHERE bagian = 'mapping' ORDER BY id`);
    assert.deepEqual(log.map((l) => [l.aksi, l.lama, Number(l.isi)]), [["ganti_kode", "Z99", 48], ["hapus", "Z98", 48]]);
    await assert.rejects(q(`DELETE FROM barang_log`), /tidak boleh|append/i);
});
test("cek barang baru: barcode dan kode principal dikenali, tidak ada yang digabung sendiri", { skip: pgSkip }, async () => {
    const cek = async (x: object) => pb.cekBarang({ principal: "PRINSIP A", nama: "", barcode: "", kodePrincipal: "", isi: null, harga: null, ...x }) as Promise<{ hasil: { no: string; tingkat: string }[]; berbarcode: number }>;
    assert.deepEqual((await cek({ nama: "MELATI SHAMPOO NEW 70ML 48BTL", barcode: "8990001112223" })).hasil.map((h) => [h.no, h.tingkat]), [["A01", "sama"]]);
    assert.equal((await cek({ nama: "WANGI ANGGREK 70ML 48BTL", kodePrincipal: "k-lama" })).hasil[0].tingkat, "ganti_nama");
    assert.deepEqual((await cek({ nama: "BISKUIT CONTOH 200GR" })).hasil, []);
    assert.equal(kode(await pb.cekBarang({ principal: "PRINSIP A", nama: "SABUN", barcode: "123", kodePrincipal: "", isi: null, harga: null })), "BARCODE_SALAH");
    assert.equal((await q(`SELECT count(*)::int AS n FROM barang_kemasan`))[0].n, 0);
});
test("barang sementara: satu per kode, terhubung sesudah diputus, dan berkas yang perlu divalidasi ulang disebut", { skip: pgSkip }, async () => {
    const isi = { principal: "prinsip a", kodePrincipal: "K-BARU", nama: "BISKUIT CONTOH 200GR", barcode: "", satuan: "", isiKarton: null, harga: null, keterangan: "" };
    const h = await pb.buatSementara(isi, A) as { kode: string };
    assert.match(h.kode, /^TEMP-PRA-\d{5}$/);
    assert.equal(kode(await pb.buatSementara(isi, A)), "SUDAH_ADA");
    assert.equal(kode(await pb.buatSementara({ ...isi, kodePrincipal: "K-LAMA" }, A)), "SUDAH_TERHUBUNG");
    assert.deepEqual(await pb.kodeAsing(), [], "yang sudah dibuatkan barang sementara tidak ditagih lagi");
    const [s] = await pb.daftarSementara(), putus = { id: s.id, keputusan: "final", itemNo: "A04", satuan: "pcs", isiKarton: 24, catatan: "" };
    assert.equal(kode(await pb.putusSementara({ ...putus, satuan: "", isiKarton: null }, A)), "ISI_KURANG");
    assert.equal((await pb.daftarSementara())[0].status, "menunggu", "gagal = tidak ada yang berubah");
    const f = await pb.putusSementara(putus, A) as { berkas: { id: string; baris: number }[] };
    assert.deepEqual(f.berkas.map((b) => [b.id, b.baris]), [["b1", 2]]);
    assert.deepEqual((await q(`SELECT target_code, unit, pack_size::float8 AS isi FROM principal_mapping WHERE source_code = 'K-BARU'`))[0], { target_code: "A04", unit: "PCS", isi: 24 });
    assert.equal(kode(await pb.putusSementara(putus, A)), "SUDAH_DIPUTUS");
});
test("kemasan: kode principal baru menunjuk barang yang sama sesudah disahkan, dan tidak menimpa kode milik barang lain", { skip: pgSkip }, async () => {
    const isi = { itemNo: "A01", principal: "PRINSIP A", kodePrincipal: "K-KEMASAN2", nama: "SHAMPOO MELATI NEW LOOK 70ML 48BTL", barcode: "8990001112230", isiKarton: 48, berlakuSejak: "2026-12-23", catatan: "" };
    const k = await pb.buatKemasan(isi, A) as { id: number };
    assert.equal(kode(await pb.buatKemasan(isi, A)), "SUDAH_ADA");
    assert.equal((await q(`SELECT count(*)::int AS n FROM principal_mapping WHERE source_code = 'K-KEMASAN2'`))[0].n, 0, "usulan belum menghubungkan apa pun");
    assert.deepEqual(await pb.putusKemasan({ id: k.id, keputusan: "sah", catatan: "" }, A), { terhubung: true, isiMapping: null });
    assert.equal((await q(`SELECT target_code AS t FROM principal_mapping WHERE source_code = 'K-KEMASAN2'`))[0].t, "A01");
    const lain = await pb.buatKemasan({ ...isi, itemNo: "A02", kodePrincipal: "K-LAMA" }, A) as { id: number };
    assert.equal(kode(await pb.putusKemasan({ id: lain.id, keputusan: "sah", catatan: "" }, A)), "KODE_TERPAKAI");
    // Kode yang sama tetapi isi kartonnya berubah: konversi yang dipakai order tidak diganti diam-diam, petugas diberi tahu.
    const isi2 = await pb.buatKemasan({ ...isi, isiKarton: 36, berlakuSejak: "2026-12-24" }, A) as { id: number };
    assert.deepEqual(await pb.putusKemasan({ id: isi2.id, keputusan: "sah", catatan: "" }, A), { terhubung: false, isiMapping: 48 });
    assert.deepEqual((await pb.cariKode("new look")).map((x) => x.no), ["A01"], "nama kemasan ikut dicari");
    assert.equal(kode(await pb.buatKemasan({ ...isi, berlakuSejak: "2026-02-31" }, A)), "ISI_KURANG", "tanggal yang tidak ada");
    // Dua usulan untuk kode yang sama ke barang berbeda, disahkan bersamaan: hanya satu yang sah, dan layar sudah menyebut hitungan yang akan ditulis.
    for (let i = 0; i < 6; i++) {
        const dua = [];
        for (const itemNo of ["A01", "A02"]) dua.push((await pb.buatKemasan({ ...isi, itemNo, kodePrincipal: `K-BALAP${i}` }, A) as { id: number }).id);
        const layar = (await pb.daftarKemasan()).filter((x) => dua.map(Number).includes(x.id));
        assert.deepEqual(layar.map((x) => [x.satuanOrder, x.isiOrder]), [["PCS", 48], ["PCS", 48]]);
        const h = await Promise.all(dua.map((id) => pb.putusKemasan({ id, keputusan: "sah", catatan: "" }, A)));
        assert.deepEqual(h.map((x) => kode(x) ?? "sah").sort(), ["KODE_TERPAKAI", "sah"]);
        assert.equal((await q(`SELECT target_code AS t FROM principal_mapping WHERE source_code = $1`, [`K-BALAP${i}`]))[0].t, ["A01", "A02"][h.findIndex((x) => !kode(x))]);
    }
});

/** Accurate tiruan: satu barang, `ulah` mengatur apa yang terjadi saat disimpan. */
function tiruan(ulah: "baik" | "tolak" | "rusak" | "putus" = "baik", stok: [string, number][] = [["GD01", 60], ["GKVS1", 40], ["Transit (AOL System)", 0]]) {
    const d: Obj = { id: 1, no: "A01", name: 'SHAMPOO MELATI 70ML 48BTL "K-LAMA', itemType: "INVENTORY", unit1Name: "PCS", itemCategory: { name: "Umum" }, notes: "catatan", optLock: 1, detailWarehouseData: stok.map(([name, balance]) => ({ name, balance })) };
    const kirim: Obj[] = []; let baca = 0;
    return { d, kirim, buka: async () => ({
        rinci: async () => { baca++; if (ulah === "putus" && kirim.length) throw new Error("ECONNRESET"); return structuredClone(d); },
        simpan: async (isi: Obj) => { kirim.push(isi); if (ulah !== "tolak") d.name = isi.name; if (ulah === "rusak") d.notes = null; d.optLock = 2; return ulah === "tolak" ? 'HTTP 200 {"s":false}' : 'HTTP 200 {"s":true}'; },
    }), get baca() { return baca; } };
}
const BARU = "SHAMPOO MELATI NEW LOOK 70ML 48BTL";
async function rencana() {
    await q(`UPDATE barang_ganti_nama SET status = 'batal' WHERE status IN ('usulan', 'menunggu_stok', 'dijalankan', 'periksa')`);
    await q(`UPDATE item SET name = 'SHAMPOO MELATI 70ML 48BTL "K-LAMA' WHERE id = 1`);
    const { id } = await pb.usulGanti({ itemNo: "A01", namaBaru: BARU, alasan: ALASAN }, A) as { id: number };
    return Number(id);
}
const status = async (id: number) => (await q(`SELECT status FROM barang_ganti_nama WHERE id = $1`, [id]))[0].status;
const cek = (id: number, gudang: string, sisa = 0, bersih = true) => pb.catatSisa({ id, gudang, sisa, bersih, catatan: "" }, A);

test("ganti nama: tidak ada yang dikirim sebelum disahkan dan semua gudang berisi dicek habis", { skip: pgSkip }, async () => {
    const id = await rencana(), t = tiruan();
    assert.equal(kode(await pb.usulGanti({ itemNo: "A01", namaBaru: "NAMA LAIN 70ML 48BTL", alasan: ALASAN }, A)), "SUDAH_ADA");
    assert.equal(kode(await cek(id, "GD01")), "STATUS_BERUBAH", "cek gudang sesudah disahkan");
    assert.equal(kode(await pb.jalankanGanti(id, A, t.buka)), "STATUS_BERUBAH");
    assert.equal(kode(await pb.putusGanti({ id, keputusan: "selesai", catatan: ALASAN }, A)), "STATUS_BERUBAH", "tidak bisa ditutup selesai tanpa dijalankan");
    assert.deepEqual(await pb.putusGanti({ id, keputusan: "sah", catatan: "" }, A), { status: "menunggu_stok" });
    assert.equal(kode(await pb.jalankanGanti(id, A, t.buka)), "BELUM_SIAP");
    await cek(id, "GD01");
    assert.equal(kode(await pb.jalankanGanti(id, A, t.buka)), "BELUM_SIAP", "GKVS1 belum dicek");
    await cek(id, "GKVS1", 3);
    assert.equal(kode(await pb.jalankanGanti(id, A, t.buka)), "BELUM_SIAP", "masih sisa 3");
    await cek(id, "gkvs1", 0, false);
    assert.equal(kode(await pb.jalankanGanti(id, A, t.buka)), "BELUM_SIAP", "retur belum diterima");
    assert.equal(kode(await cek(id, "Transit (AOL System)")), "GUDANG_SALAH");
    await cek(id, "GKVS1");
    assert.equal(kode(await pb.jalankanGanti(id, A, tiruan("baik", [["GD01", 60], ["Transit (AOL System)", 5]]).buka)), "BELUM_SIAP", "masih ada yang di jalan");
    assert.equal(kode(await pb.jalankanGanti(id, A, tiruan("baik", []).buka)), "BELUM_SIAP", "stok tidak terbaca bukan nol");
    assert.equal(t.kirim.length, 0);
    assert.equal(await status(id), "menunggu_stok");
    assert.deepEqual(await pb.jalankanGanti(id, A, t.buka), { status: "selesai", pesan: "Nama di Accurate sudah berubah dan kolom lain tetap sama." });
    assert.deepEqual(t.kirim, [{ id: 1, name: BARU, no: "A01", itemType: "INVENTORY", unit1Name: "PCS", itemCategoryName: "Umum" }]);
    assert.equal((await q(`SELECT name FROM item WHERE id = 1`))[0].name, BARU);
    assert.deepEqual((await pb.cariKode("melati 70ML 48BTL")).map((x) => x.no), ["A01"], "nama lama tetap menemukan barangnya");
    assert.equal(kode(await cek(id, "GD0BS", 12)), undefined, "retur kemasan lama sesudah ganti nama tetap dicatat");
});
test("ganti nama: hasil yang tidak pasti atau merusak kolom lain = perlu diperiksa, dan tidak dikirim ulang", { skip: pgSkip }, async () => {
    for (const [ulah, pesan, sesudahPeriksa] of [["tolak", /belum berubah/, "menunggu_stok"], ["rusak", /ikut berubah: notes/, "periksa"], ["putus", /belum pasti/, "selesai"]] as const) {
        const id = await rencana(), t = tiruan(ulah);
        await pb.putusGanti({ id, keputusan: "sah", catatan: "" }, A); await cek(id, "GD01"); await cek(id, "GKVS1");
        const h = await pb.jalankanGanti(id, A, t.buka) as { status: string; pesan: string };
        assert.equal(h.status, "periksa", ulah); assert.match(h.pesan, pesan);
        assert.equal(kode(await pb.jalankanGanti(id, A, t.buka)), "STATUS_BERUBAH"); assert.equal(t.kirim.length, 1, `${ulah}: tepat satu kiriman`);
        const l = await pb.periksaLagi(id, A, async () => ({ rinci: async () => t.d, simpan: async () => "" })) as { status: string };
        assert.equal(l.status, sesudahPeriksa, ulah);
        if (ulah === "rusak") {
            assert.equal((await q(`SELECT sebelum->>'notes' AS n FROM barang_log WHERE bagian = 'ganti_nama' AND kunci = $1 AND aksi = 'periksa'`, [String(id)]))[0].n, "catatan", "nilai lama kolom yang rusak tersimpan");
            assert.equal(kode(await pb.putusGanti({ id, keputusan: "selesai", catatan: "" }, A)), "ALASAN_KURANG");
            assert.deepEqual(await pb.putusGanti({ id, keputusan: "selesai", catatan: ALASAN }, A, t.buka), { status: "selesai" });
        }
    }
});
test("ganti nama: dua orang menekan bersamaan tetap satu kiriman; nama yang sudah diubah orang di Accurate menahan", { skip: pgSkip }, async () => {
    const id = await rencana(), t = tiruan();
    await pb.putusGanti({ id, keputusan: "sah", catatan: "" }, A); await cek(id, "GD01"); await cek(id, "GKVS1");
    const lain = tiruan(); lain.d.name = "DIUBAH MANUAL 70ML";
    assert.equal(kode(await pb.jalankanGanti(id, A, lain.buka)), "BARANG_BERUBAH");
    const h = await Promise.all([pb.jalankanGanti(id, A, t.buka), pb.jalankanGanti(id, A, t.buka)]);
    assert.equal(h.filter((x) => "status" in x && x.status === "selesai").length, 1); assert.equal(t.kirim.length, 1);
});
test("ganti nama: klaim yang terputus tidak dijalankan ulang; pengecekan basi ditolak", { skip: pgSkip }, async () => {
    const id = await rencana(), t = tiruan();
    await pb.putusGanti({ id, keputusan: "sah", catatan: "" }, A); await cek(id, "GD01"); await cek(id, "GKVS1");
    assert.equal(kode(await pb.jalankanGanti(id, A, t.buka, { kini: new Date(Date.now() + 8 * 86_400_000) })), "BELUM_SIAP");
    await q(`UPDATE barang_ganti_nama SET status = 'dijalankan', dijalankan_nama = 'X', dijalankan_pada = date_trunc('milliseconds', now()) WHERE id = $1`, [id]);
    assert.equal(kode(await pb.periksaLagi(id, A, t.buka)), "STATUS_BERUBAH", "klaim yang masih baru dibiarkan");
    await q(`UPDATE barang_ganti_nama SET dijalankan_pada = date_trunc('milliseconds', now() - interval '10 minutes') WHERE id = $1`, [id]);
    assert.equal(kode(await pb.periksaLagi(id, A, t.buka)), "STATUS_BERUBAH", "Accurate masih bisa menjawab");
    await q(`UPDATE barang_ganti_nama SET dijalankan_pada = date_trunc('milliseconds', now() - interval '30 minutes') WHERE id = $1`, [id]);
    assert.equal((await pb.periksaLagi(id, A, async () => { throw new Error("ECONNRESET"); }) as { status: string }).status, "periksa", "yang terputus selalu punya jalan keluar");
    assert.equal(kode(await pb.periksaLagi(id, A, async () => { throw new Error("ECONNRESET"); })), "ACCURATE_GAGAL");
    assert.equal((await pb.periksaLagi(id, A, t.buka) as { status: string }).status, "periksa", "tanpa catatan rincian sebelum ditulis, tidak dianggap utuh");
    assert.equal(t.kirim.length, 0);
    assert.deepEqual(await pb.putusGanti({ id, keputusan: "batal", catatan: ALASAN }, A), { status: "batal" });
});
/** Rencana yang sudah disahkan dan lolos semua cek gudang. */
async function siap() { const id = await rencana(); await pb.putusGanti({ id, keputusan: "sah", catatan: "" }, A); await cek(id, "GD01"); await cek(id, "GKVS1"); return id; }
test("ganti nama: ditandai beres hanya bila nama di Accurate memang sudah baru", { skip: pgSkip }, async () => {
    const id = await siap(), t = tiruan("tolak");
    assert.equal((await pb.jalankanGanti(id, A, t.buka) as { status: string }).status, "periksa");
    assert.equal(kode(await pb.putusGanti({ id, keputusan: "selesai", catatan: ALASAN }, A, t.buka)), "NAMA_BELUM_BERUBAH");
    assert.equal(kode(await pb.putusGanti({ id, keputusan: "selesai", catatan: ALASAN }, A, async () => { throw new Error("ECONNRESET"); })), "ACCURATE_GAGAL");
    assert.equal(await status(id), "periksa");
    assert.equal(kode(await cek(id, "GD01", 2)), undefined, "temuan gudang tetap diterima selagi diperiksa");
    t.d.name = BARU;
    assert.deepEqual(await pb.putusGanti({ id, keputusan: "selesai", catatan: ALASAN }, A, t.buka), { status: "selesai" });
    assert.equal((await q(`SELECT name FROM item WHERE id = 1`))[0].name, BARU);
});
test("ganti nama: kiriman tanpa jawaban belum boleh diantre ulang atau dibatalkan; jawaban terlambat tidak menimpa keputusan orang", { skip: pgSkip }, async () => {
    const id = await siap(), t = tiruan(), nanti = new Date(Date.now() + 30 * 60_000);
    let lepas = () => {}, mulai = () => {};
    const tahan = new Promise<void>((r) => { lepas = r; }), terkirim = new Promise<void>((r) => { mulai = r; });
    const pelan = async () => { const p = await t.buka(); return { ...p, simpan: async (isi: Obj) => { mulai(); await tahan; return p.simpan(isi); } }; };
    const jalan = pb.jalankanGanti(id, A, pelan);
    await terkirim;
    assert.equal(kode(await pb.periksaLagi(id, A, t.buka)), "STATUS_BERUBAH", "masih dijalankan");
    assert.equal(kode(await pb.putusGanti({ id, keputusan: "batal", catatan: ALASAN }, A)), "STATUS_BERUBAH");
    // Andaikan tetap terlampaui batas tunggunya: keputusan orang yang menang, tetapi nama sebenarnya tetap tercatat.
    assert.equal((await pb.periksaLagi(id, A, t.buka, nanti) as { status: string }).status, "periksa");
    assert.equal(kode(await pb.putusGanti({ id, keputusan: "batal", catatan: ALASAN }, A)), "TUNGGU_ACCURATE");
    assert.match((await pb.periksaLagi(id, A, t.buka) as { status: string; pesan: string }).pesan, /belum dijawab/);
    assert.equal(await status(id), "periksa");
    assert.deepEqual(await pb.putusGanti({ id, keputusan: "batal", catatan: ALASAN }, A, t.buka, nanti), { status: "batal" });
    lepas();
    assert.equal(kode(await jalan), "HASIL_TERLAMBAT");
    assert.equal(await status(id), "batal"); assert.equal(t.kirim.length, 1);
    assert.equal((await pb.daftarGanti()).find((g) => g.id === id)?.namaSekarang, BARU, "layar menyebut nama yang sebenarnya");
    assert.equal((await q(`SELECT count(*)::int AS n FROM barang_log WHERE kunci = $1 AND aksi = 'hasil_terlambat'`, [String(id)]))[0].n, 1);
});
test("ganti nama: pemeriksaan yang lambat tidak menilai klaim yang lebih baru, dan temuan gudang selagi dikirim disebut", { skip: pgSkip }, async () => {
    const id = await siap(), t = tiruan("tolak");
    await pb.jalankanGanti(id, A, t.buka);
    /** Accurate yang menjawab sesudah `sela` selesai. */
    const sela = (kerja: () => Promise<unknown>, d: Obj) => async () => ({ rinci: async () => { const salinan = structuredClone(d); await kerja(); return salinan; }, simpan: async () => "" });
    const putus = async () => { const p = await t.buka(); return { ...p, simpan: async (isi: Obj) => { t.kirim.push(isi); return "Tidak ada jawaban: timeout"; } }; };
    const ulangi = async () => { assert.equal((await pb.periksaLagi(id, A, t.buka) as { status: string }).status, "menunggu_stok"); assert.equal((await pb.jalankanGanti(id, A, putus) as { status: string }).status, "periksa"); };
    assert.equal(kode(await pb.periksaLagi(id, A, sela(ulangi, t.d))), "STATUS_BERUBAH");
    assert.equal(await status(id), "periksa"); assert.equal(t.kirim.length, 2);
    assert.equal(kode(await pb.putusGanti({ id, keputusan: "batal", catatan: ALASAN }, A)), "TUNGGU_ACCURATE", "jawaban klaim lama tidak menghapus batas tunggu");
    const geser = () => q(`UPDATE barang_ganti_nama SET dijalankan_pada = dijalankan_pada + interval '1 second' WHERE id = $1`, [id]);
    assert.equal(kode(await pb.putusGanti({ id, keputusan: "selesai", catatan: ALASAN }, A, sela(geser, { ...t.d, name: BARU }))), "STATUS_BERUBAH", "bukti dari klaim lain");
    const id2 = await siap(), u = tiruan();
    assert.equal(kode(await pb.putusGanti({ id: id2, keputusan: "selesai", catatan: ALASAN }, A, async () => { throw new Error("tidak boleh dibaca"); })), "STATUS_BERUBAH");
    const h = await pb.jalankanGanti(id2, A, async () => { const p = await u.buka(); return { ...p, simpan: async (isi: Obj) => { await cek(id2, "GD01", 3); return p.simpan(isi); } }; }) as { status: string; pesan: string };
    assert.equal(h.status, "selesai"); assert.match(h.pesan, /temuan gudang: GD01: masih ada 3 kemasan lama/);
});
test("otomatis: mati = diam; menyala = hanya yang siap; berhenti selama ada yang perlu diperiksa", { skip: pgSkip }, async () => {
    const id = await rencana(), t = tiruan(), siang = new Date("2026-12-24T03:00:00Z");
    await pb.putusGanti({ id, keputusan: "sah", catatan: "" }, A); await cek(id, "GD01"); await cek(id, "GKVS1");
    await q(`ALTER TABLE barang_sisa_lama DISABLE TRIGGER USER`); await q(`UPDATE barang_sisa_lama SET pada = '2026-12-23T03:00:00Z'`); await q(`ALTER TABLE barang_sisa_lama ENABLE TRIGGER USER`);
    assert.equal(await pb.putaranGantiNama(t.buka, siang), 0, "bawaan mati"); assert.equal(await pb.jadwalGantiNama(t.buka, siang), "mati");
    assert.equal(kode(await pb.aturOtomatis(true, "", A)), "ALASAN_KURANG");
    await pb.aturOtomatis(true, ALASAN, A);
    assert.equal(await pb.putaranGantiNama(t.buka, new Date("2026-12-24T18:00:00Z")), 0, "di luar jam kerja");
    await q(`INSERT INTO barang_ganti_nama (item_id, item_no, nama_lama, nama_baru, alasan, status, dibuat_oleh, dibuat_nama, disahkan_oleh, dijalankan_pada) VALUES (2, 'A02', 'SABUN MAWAR 80GR', 'SABUN MAWAR WANGI 80GR', 'alasan contoh', 'periksa', 'u1', 'X', 'u1', now())`);
    assert.equal(await pb.putaranGantiNama(t.buka, siang), 0, "ada yang perlu diperiksa"); assert.equal(t.baca, 0); assert.deepEqual(await pb.jadwalGantiNama(t.buka, siang), ["hasil yang perlu diperiksa di Pusat Barang"]);
    await q(`UPDATE barang_ganti_nama SET status = 'batal' WHERE item_id = 2`);
    // Accurate yang tidak terbaca disebut gagal, dan malamnya tidak dianggap beres.
    const malam = new Date("2026-12-24T18:00:00Z"); assert.deepEqual(await pb.jadwalGantiNama(async () => { throw new Error("putus"); }, siang), ["ganti nama barang"]); assert.equal(await pb.jadwalGantiNama(t.buka, malam), null);
    assert.equal(await pb.putaranGantiNama(t.buka, siang), 1); assert.deepEqual(await pb.jadwalGantiNama(t.buka, siang), []);
    assert.equal(await status(id), "selesai");
    assert.equal((await pb.daftarGanti()).find((g) => g.id === id)?.hasil?.otomatis, true);
    // Dimatikan selagi satu putaran berjalan: barang berikutnya tidak ikut dikirim, termasuk bila dimatikan saat Accurate sedang dibaca.
    await q(`UPDATE barang_ganti_nama SET status = 'batal' WHERE item_id = 2`);
    const a1 = await siap(), a2 = Number((await pb.usulGanti({ itemNo: "A02", namaBaru: "SABUN MAWAR WANGI 80GR 72PCS", alasan: ALASAN }, A) as { id: number }).id);
    await pb.putusGanti({ id: a2, keputusan: "sah", catatan: "" }, A); await cek(a2, "GD01"); await cek(a2, "GKVS1");
    const u = tiruan(), kini = new Date(new Date().toISOString().slice(0, 10) + "T03:00:00Z"), d2 = { ...u.d, id: 2, no: "A02", name: "SABUN MAWAR 80GR 72PCS" };
    const dua = (saat: "simpan" | "baca") => async () => { const p = await u.buka(); return { rinci: async (n: number) => { if (saat === "baca") await pb.aturOtomatis(false, ALASAN, A); return n === 2 ? d2 : p.rinci(); }, simpan: async (isi: Obj) => { await pb.aturOtomatis(false, ALASAN, A); return p.simpan(isi); } }; };
    assert.equal(await pb.putaranGantiNama(dua("baca"), kini), 0); assert.equal(u.kirim.length, 0, "dimatikan sebelum dikirim");
    await pb.aturOtomatis(true, ALASAN, A);
    assert.equal(await pb.putaranGantiNama(dua("simpan"), kini), 1);
    assert.equal(u.kirim.length, 1); assert.deepEqual([await status(a1), await status(a2)], ["selesai", "menunggu_stok"]);
});
test("katalog: masuk sebagai usulan, yang sudah diputus tidak ditimpa, kode tak dikenal dihitung", { skip: pgSkip }, async () => {
    const barang = [["A01", "Sampo"], ["A02", "Sabun"], ["Z01", "Sabun"]].map(([itemNo, jenis]) => ({ itemNo, principal: "PRINSIP A", merek: "", kategori: "Perawatan", subkategori: "", jenis, atribut: "", kanal: "" }));
    const hubungan = [{ principalAsal: "PRINSIP A", jenisAsal: "Sampo", principalTujuan: "PRINSIP A", jenisTujuan: "Sabun", hubungan: "pelengkap" as const, alasan: "Dipakai bersama" }];
    assert.deepEqual(await pb.imporKatalog({ barang, hubungan, lewat: 0 }, A), { barang: 2, barangTakDikenal: 1, hubungan: 1, tetap: 0 });
    assert.deepEqual(await pb.putusKelompok({ principal: "PRINSIP A", jenis: "Sampo", keputusan: "sah", catatan: "" }, A), { jumlah: 1 });
    const [r] = await pb.daftarRelasi();
    assert.deepEqual([r.barangAsal, r.barangTujuan, r.status], [1, 1, "usulan"]);
    assert.equal(kode(await pb.putusRelasi({ id: [r.id], keputusan: "ditolak", catatan: "" }, A)), "ALASAN_KURANG");
    assert.deepEqual(await pb.putusRelasi({ id: [r.id], keputusan: "sah", catatan: "" }, A), { jumlah: 1 });
    assert.deepEqual(await pb.imporKatalog({ barang: barang.map((b) => ({ ...b, jenis: "Lain" })), hubungan: [{ ...hubungan[0], alasan: "Diganti" }], lewat: 0 }, A), { barang: 1, barangTakDikenal: 1, hubungan: 0, tetap: 2 });
    assert.deepEqual((await pb.daftarKelompok()).map((k) => [k.jenis, k.usulan]), [["Lain", 1], ["Sampo", 0]]);
    assert.equal((await pb.daftarRelasi())[0].alasan, "Dipakai bersama");
});
