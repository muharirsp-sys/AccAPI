/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) kasus antarbagian. SKEMA SEKALI-PAKAI (LIKE public.* + 0060; DROP di akhir). Yang dijaga: satu
 * sebab = satu kasus walau disapu berulang dan bersamaan, hasil sebagian, tutup dan buka lagi, sumber gagal tidak menutup apa pun, petugas dan pengganti cuti,
 * serah terima, bantuan, jeda menunggu, eskalasi sekali per tingkat, pengecualian bukan oleh penanggung jawab, izin per divisi. */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { IZIN_ATUR, izinDivisi, type Aksi, type Masalah } from "./aturan.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_kasus_${randomUUID().slice(0, 8)}`;
let admin: Pool, pool: Pool, k: typeof import("./db.ts"), rute: typeof import("../../app/api/kasus/route.ts"), atur: typeof import("../../app/api/kasus/atur/route.ts");
const orang = (id: string, ...izin: string[]) => ({ id, nama: id.toUpperCase(), punya: (x: string) => izin.includes(x) });
const M1 = orang("m1", izinDivisi("master")), M2 = orang("m2", izinDivisi("master")), O1 = orang("o1", izinDivisi("order")), BOS = orang("bos", IZIN_ATUR), BOS2 = orang("bos2", IZIN_ATUR, izinDivisi("master"));
/** Waktu WITA. 21 Des 2026 = Senin; 25 Des libur. */
const w = (hari: number, jam: string) => new Date(`2026-12-${String(hari).padStart(2, "0")}T${jam}:00+08:00`);
const TABEL = ["principal_order_batch", "principal_order_line", "principal_mapping", "invoice_outbox", "idempotency_log", "kasir_kasus", "kasir_kasus_event", "jks_master", "customer", "branch", "sales_profile", "accurate_employee", "item",
    "ao_control_daily", "sales_invoice", "kalender_kerja", "kontrol_audit_log", "user", "user_group", "group_permission", "tawaran_item_super", "toko_koordinat", "pengajuan_lokasi", "insiden_gangguan", "sales_code_merge", "super_ai_panduan"];

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING INDEXES)`);
    const u = new URL(PG_URL);
    u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 3 });
    const ddl = await readFile(new URL("../../db/migrations/0060_kasus.sql", import.meta.url), "utf8");
    await pool.query(ddl); await pool.query(ddl); // idempoten
    Object.assign(process.env, { DATABASE_URL: u.toString(), NODE_ENV: "development", LOCAL_AUTH_BYPASS: "true" });
    (globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage;
    k = await import("./db.ts"); rute = await import("../../app/api/kasus/route.ts"); atur = await import("../../app/api/kasus/atur/route.ts");
});
after(async () => { if (!PG_URL) return; await pool.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end(); });
beforeEach(async () => {
    if (!PG_URL) return;
    // Riwayat menolak TRUNCATE; peran replika hanya untuk membersihkan antar uji.
    await pool.query(`BEGIN; SET LOCAL session_replication_role = replica; TRUNCATE kasus, kasus_dokumen, kasus_event, kasus_bantuan, kasus_petugas, kasus_sapuan, "user", user_group, group_permission, principal_order_batch, principal_order_line, principal_mapping, invoice_outbox, idempotency_log, kasir_kasus, kasir_kasus_event, jks_master, sales_profile, ao_control_daily, sales_invoice, item, customer, accurate_employee, insiden_gangguan, super_ai_panduan RESTART IDENTITY; COMMIT`);
    for (const [id, izin] of [["m1", "master"], ["m2", "master"], ["o1", "order"]]) {
        await pool.query(`INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES ($1, upper($1), $1 || '@uji.invalid', true, now(), now())`, [id]);
        await pool.query("INSERT INTO user_group (user_id, group_id, assigned_at) VALUES ($1, $1, now())", [id]);
        await pool.query("INSERT INTO group_permission (group_id, permission_key) VALUES ($1, $2)", [id, `kasus.${izin}`]);
    }
});
const m = (kunci: string, refs: string[], x: Partial<Masalah> = {}): Masalah => ({ kunci, judul: `Sebab ${kunci}`, divisi: "master", principal: "PRINSIPAL A", dasar: "normal", dokumen: refs.map((ref) => ({ ref, label: ref, rincian: "", tautan: null })), ...x });
const sapu = async (masalah: Masalah[], kini: Date) => { const h = await k.sapu("order_ditahan", kini, async () => ({ masalah })); assert.ok(!("galat" in h), JSON.stringify(h)); return h; };
const kode = (h: object) => ("galat" in h ? (h.galat as { status: number }).status : "ok");
const buat = (id: number, aksi: Aksi, a: Parameters<typeof k.tindakKasus>[3], b: Record<string, unknown> = {}, kini = w(21, "10:00")) => k.tindakKasus(id, aksi, { catatan: "keterangan uji", ...b }, a, kini);
const baris = async (id = 1) => (await pool.query("SELECT * FROM kasus WHERE id = $1", [id])).rows[0];
const jejak = async (id = 1) => (await pool.query("SELECT jenis FROM kasus_event WHERE kasus_id = $1 ORDER BY id", [id])).rows.map((r) => r.jenis);
const petugas = async (x: Record<string, unknown>, kini = w(21, "09:00")) => { const h = await k.simpanPetugas({ divisi: "master", principal: "", userId: "m1", ...x }, BOS, kini); return h; };

test("PG kasus: 100 SO satu sebab = satu kasus; disapu ulang dan bersamaan tidak menggandakan; sebagian beres; tutup; kambuh", { skip }, async () => {
    const seratus = Array.from({ length: 100 }, (_, i) => `SO-${i}`);
    assert.deepEqual(await sapu([m("a", seratus), m("b", ["SO-1"])], w(21, "09:00")), { baru: 2, dokumen: 101, selesai: 0, dibukaLagi: 0 });
    let a = await baris();
    assert.deepEqual([a.nomor, a.prioritas, a.status, a.pic_id], ["KA-2026-00001", "tinggi", "terbuka", null]);
    assert.deepEqual([a.tenggat_respons, a.tenggat_selesai], [w(21, "10:00"), w(22, "09:00")]);
    const dua = await Promise.all([1, 2, 3].map(() => k.sapu("order_ditahan", w(21, "09:15"), async () => ({ masalah: [m("a", seratus), m("b", ["SO-1"]), m("c", ["SO-9"])] }))));
    assert.ok(dua.some((h) => !("galat" in h)));
    assert.equal(Number((await pool.query("SELECT count(*) FROM kasus")).rows[0].count), 3);
    assert.equal(Number((await pool.query("SELECT count(*) FROM kasus_dokumen")).rows[0].count), 102);
    assert.deepEqual(await jejak(), ["dibuat"], "sapuan tanpa perubahan tidak menambah riwayat");
    await buat(1, "ambil", M1);
    await sapu([m("a", seratus.slice(40))], w(21, "11:00"));
    assert.deepEqual([(await baris()).status, (await baris(2)).status], ["dikerjakan", "selesai"]);
    assert.equal((await k.daftarKasus(M1, false, w(21, "11:00")))[0].masalah, 60, "sisa 60 dari 100");
    await sapu([], w(21, "12:00"));
    assert.deepEqual([(await baris()).status, await jejak()], ["selesai", ["dibuat", "ambil", "diperiksa", "selesai"]]);
    assert.deepEqual(await sapu([m("a", ["SO-1", "SO-200"])], w(22, "09:00")), { baru: 0, dokumen: 1, selesai: 0, dibukaLagi: 1 });
    a = await baris();
    assert.deepEqual([a.status, a.dibuka_ke, a.pic_id, a.prioritas, a.direspons_pada, a.tenggat_respons], ["terbuka", 2, null, "normal", null, w(22, "13:00")], "tanpa petugas resmi kembali ke antrean, bukan ke orang terakhir");
    assert.equal((await pool.query("SELECT kali FROM kasus_dokumen WHERE kasus_id = 1 AND ref = 'SO-1'")).rows[0].kali, 2);
});

test("PG kasus: sumber gagal, banjir, dan dokumen di luar jangkauan tidak menutup atau membuat apa pun", { skip }, async () => {
    await sapu([m("a", ["2026-10-01|S|C", "2026-12-20|S|C"])], w(21, "09:00"));
    await assert.rejects(k.sapu("order_ditahan", w(21, "10:00"), async () => { throw new Error("sumber mati"); }));
    assert.deepEqual([(await baris()).status, (await pool.query("SELECT galat, ok_pada FROM kasus_sapuan")).rows[0]], ["terbuka", { galat: "sumber mati", ok_pada: w(21, "09:00") }]);
    await assert.rejects(k.sapu("order_ditahan", w(21, "11:00"), async () => ({ masalah: Array.from({ length: 201 }, (_, i) => m(`x${i}`, ["d"])) })), /201 masalah baru/);
    assert.equal(Number((await pool.query("SELECT count(*) FROM kasus")).rows[0].count), 1);
    await k.sapu("order_ditahan", w(21, "12:00"), async () => ({ masalah: [], terjangkau: (ref) => ref >= "2026-11-16" }));
    assert.deepEqual([(await baris()).status, (await k.daftarKasus(BOS))[0].masalah], ["terbuka", 1]);
    assert.equal((await pool.query("SELECT galat FROM kasus_sapuan")).rows[0].galat, null);
});

test("PG kasus: petugas resmi, pengganti selama cuti, dan pergantian petugas (Q40, Q41)", { skip }, async () => {
    assert.equal(kode(await petugas({ userId: "o1" })), 400, "bukan pemegang izin divisi");
    assert.equal(kode(await petugas({ penggantiId: "o1", dari: "2026-12-21", sampai: "2026-12-22" })), 400, "pengganti tidak mendapat hak baru");
    assert.equal(kode(await petugas({ penggantiId: "m2", dari: "2026-12-22", sampai: "2026-12-21" })), 400);
    await sapu([m("a", ["d"])], w(21, "08:30"));
    assert.equal(kode(await petugas({})), "ok");
    assert.equal((await baris()).pic_id, "m1", "kasus tanpa petugas langsung terbagi");
    assert.equal(kode(await buat(1, "ambil", M2)), 409);
    await petugas({ penggantiId: "m2", dari: "2026-12-22", sampai: "2026-12-23" });
    assert.equal(kode(await buat(1, "ambil", M2, {}, w(21, "10:00"))), 409, "belum masa penggantinya");
    assert.equal((await k.daftarKasus(M2, false, w(22, "09:00")))[0].untuk, "kerja");
    assert.equal(kode(await buat(1, "ambil", M2, {}, w(22, "09:00"))), "ok");
    await sapu([m("a", ["d"]), m("b", ["d"])], w(22, "10:00"));
    assert.deepEqual([(await baris()).pic_id, (await baris(2)).pic_id], ["m2", "m2"], "kasus baru saat cuti ke pengganti");
    await sapu([m("a", ["d"]), m("b", ["d"]), m("c", ["d"])], w(24, "10:00"));
    assert.equal((await baris(3)).pic_id, "m1", "sesudah cuti kembali ke petugas asal");
    await petugas({ userId: "m2" }, w(24, "11:00"));
    assert.deepEqual([(await baris(3)).pic_id, (await baris(1)).pic_id], ["m2", "m2"], "yang belum disentuh pindah ke petugas baru");
    // Izin petugas dicabut: yang belum diambil kembali ke antrean, bukan tertahan di orang yang tidak bisa membukanya.
    await pool.query("DELETE FROM user_group WHERE user_id = 'm2'");
    await sapu([m("a", ["d"]), m("b", ["d"]), m("c", ["d"])], w(24, "12:00"));
    assert.deepEqual([(await baris(3)).pic_id, (await baris(1)).pic_id], [null, "m2"]);
    await pool.query("INSERT INTO user_group (user_id, group_id, assigned_at) VALUES ('m2', 'm2', now())");
    await sapu([m("a", ["d"]), m("b", ["d"]), m("c", ["d"])], w(24, "13:00"));
    assert.equal((await baris(3)).pic_id, "m2");
    const atur = await k.dataAtur(BOS, w(24, "13:00")), [p] = atur.petugas;
    assert.deepEqual(atur.beban.map((b) => [b.nama, b.terbuka]), [["M2", 3]]);
    assert.equal(kode(await k.hapusPetugas(p.id, BOS)), "ok");
    assert.equal(kode(await k.hapusPetugas(p.id, BOS)), 404);
    assert.equal((await baris(3)).pic_id, null);
});

test("PG kasus: kasus yang belum diambil kembali ke petugas asal sesudah masa penggantinya habis; penyerahan bisa ditarik; riwayat tidak bisa diubah", { skip }, async () => {
    await petugas({ penggantiId: "m2", dari: "2026-12-21", sampai: "2026-12-22" });
    await sapu([m("a", ["d"]), m("b", ["d"])], w(21, "10:00"));
    assert.deepEqual([(await baris(1)).pic_id, (await baris(2)).pic_id], ["m2", "m2"]);
    assert.equal(kode(await buat(2, "ambil", M2)), "ok");
    await sapu([m("a", ["d"]), m("b", ["d"])], w(23, "10:00"));
    assert.deepEqual([(await baris(1)).pic_id, (await baris(2)).pic_id], ["m1", "m2"], "yang sudah dikerjakan tetap padanya");
    assert.equal(kode(await buat(2, "serahkan", M2, { divisi: "order" })), "ok");
    assert.equal(kode(await buat(2, "tarik_serah", M1)), 403);
    assert.equal(kode(await buat(2, "tarik_serah", M2)), "ok");
    assert.equal((await baris(2)).serah, null);
    assert.deepEqual((await jejak(1)).at(-1), "ditempatkan", "perpindahan otomatis tertulis di riwayat");
    // Pilihan kepala bagian bertahan, walau orangnya bekas pengganti atau dilepas dari daftar petugas.
    assert.equal(kode(await buat(1, "tugaskan", BOS, { userId: "m2" }, w(23, "11:00"))), "ok");
    await sapu([m("a", ["d"]), m("b", ["d"])], w(23, "12:00"));
    assert.equal((await baris(1)).pic_id, "m2");
    assert.equal(kode(await petugas({}, w(23, "13:00"))), "ok");
    assert.equal((await baris(1)).pic_id, "m2");
    // Pilihannya kehilangan hak: penempatan otomatis lagi, dan tandanya tidak menempel pada orang berikutnya.
    const sapuLagi = async (n: Date) => { await sapu([m("a", ["d"]), m("b", ["d"])], n); return (await baris(1)).pic_id; };
    await pool.query("DELETE FROM user_group WHERE user_id = 'm2'");
    assert.equal(await sapuLagi(w(23, "14:00")), "m1");
    await pool.query("INSERT INTO user_group (user_id, group_id, assigned_at) VALUES ('m2', 'm2', now())");
    assert.equal(kode(await petugas({ userId: "m2" }, w(23, "15:00"))), "ok");
    assert.equal((await baris(1)).pic_id, "m2");
    assert.equal(kode(await petugas({ userId: "m1", penggantiId: "m2", dari: "2026-12-23", sampai: "2026-12-24" }, w(23, "15:10"))), "ok");
    assert.deepEqual([await sapuLagi(w(24, "10:00")), await sapuLagi(w(25, "10:00"))], ["m2", "m1"], "pengganti hanya selama masanya");
    for (const q of ["UPDATE kasus_event SET isi = 'x'", "DELETE FROM kasus_event", "TRUNCATE kasus_event"]) await assert.rejects(pool.query(q), /append-only/);
});

test("PG kasus: penempatan petugas tetap berjalan saat pemeriksaannya dijeda atau gagal", { skip }, async () => {
    await petugas({ penggantiId: "m2", dari: "2026-12-21", sampai: "2026-12-22" });
    await sapu([m("a", ["d"]), m("b", ["d"])], w(21, "10:00"));
    assert.equal(kode(await buat(2, "ambil", M2)), "ok");
    assert.equal(kode(await k.aturSapuan("order_ditahan", false, "sumbernya rusak", BOS, w(21, "11:00"))), "ok");
    assert.deepEqual(await k.putaranKasus(w(22, "09:00")), []);
    assert.equal((await baris(1)).pic_id, "m2", "masih masa penggantinya");
    assert.deepEqual(await k.putaranKasus(w(23, "07:05")), []);
    assert.deepEqual([(await baris(1)).pic_id, (await baris(2)).pic_id], ["m1", "m2"], "yang belum diambil kembali; yang sudah dikerjakan tetap");
    assert.equal(kode(await buat(1, "ambil", M1, {}, w(23, "08:00"))), "ok");
    // Petugas resmi kehilangan hak: penggantinya yang sedang bertugas tetap menerima, bukan antrean.
    await sapu([m("a", ["d"]), m("b", ["d"]), m("c", ["d"])], w(23, "09:00"));
    await petugas({ penggantiId: "m2", dari: "2026-12-23", sampai: "2026-12-24" }, w(23, "10:00"));
    await pool.query("DELETE FROM user_group WHERE user_id = 'm1'");
    await k.putaranKasus(w(23, "10:05"));
    assert.equal((await baris(3)).pic_id, "m2");
    await k.putaranKasus(w(28, "10:05"));
    assert.equal((await baris(3)).pic_id, null, "masanya habis dan petugas resminya tanpa hak: antrean");
});

test("PG kasus: petugas yang dihapus saat pemeriksaan berjalan tidak mendapat kasus barunya", { skip }, async () => {
    await petugas({});
    await sapu([m("a", ["d"])], w(21, "09:00"));
    const c = await pool.connect();
    try {
        await c.query("BEGIN; SELECT 1 FROM kasus WHERE id = 1 FOR UPDATE"); // menahan pemeriksaan tepat sebelum kasus barunya ditulis
        const jalan = sapu([m("a", ["d"]), m("b", ["d"])], w(21, "10:00"));
        await new Promise((r) => setTimeout(r, 300));
        const hapus = k.dataAtur(BOS).then((d) => k.hapusPetugas(d.petugas[0].id, BOS, w(21, "10:00")));
        await new Promise((r) => setTimeout(r, 300));
        await c.query("COMMIT");
        assert.equal(kode(await hapus), "ok"); await jalan;
    } finally { c.release(); }
    assert.deepEqual([(await baris(1)).pic_id, (await baris(2)).pic_id], [null, null]);
});

test("PG kasus: serah terima, bantuan, menunggu, dan izin", { skip }, async () => {
    await sapu([m("a", ["d1", "d2"])], w(21, "09:00"));
    assert.deepEqual((await k.daftarKasus(O1)).length, 0);
    assert.equal(kode(await k.rincianKasus(1, O1)), 404);
    assert.equal(kode(await buat(1, "catatan", O1)), 404);
    const rebut = await Promise.all([buat(1, "ambil", M1), buat(1, "ambil", M2)]);
    assert.deepEqual(rebut.map(kode).sort(), [409, "ok"], "dua orang mengambil bersamaan: satu yang dapat");
    const [A, B] = (await baris()).pic_id === "m1" ? [M1, M2] : [M2, M1];
    assert.equal(kode(await buat(1, "catatan", B, { catatan: "x" })), 400);
    assert.equal(kode(await buat(1, "minta_bantuan", A, { divisi: "master" })), 400);
    assert.equal(kode(await buat(1, "minta_bantuan", A, { divisi: "order" })), "ok");
    assert.equal(kode(await buat(1, "minta_bantuan", A, { divisi: "order" })), 409);
    const r = await k.rincianKasus(1, O1, w(21, "11:00"));
    assert.ok(!("galat" in r));
    assert.deepEqual([r.kasus.untuk, r.aksi, r.kasus.picId], ["jawab", ["catatan", "jawab_bantuan"], A.id], "penanggung jawab tidak berpindah");
    assert.equal(kode(await buat(1, "jawab_bantuan", O1, { bantuanId: r.bantuan[0].id })), "ok");
    assert.equal(kode(await buat(1, "jawab_bantuan", O1, { bantuanId: r.bantuan[0].id })), 404, "sudah dijawab");
    // Menunggu pihak luar dari Senin 11.00 sampai Selasa 10.00 = 480 menit kerja; tenggat selesainya ikut mundur.
    const awal = (await baris()).tenggat_selesai as Date;
    assert.equal(kode(await buat(1, "tunggu", A, { pihak: "eksternal", siapa: "Principal A", tindakLanjut: "2026-12-20" }, w(21, "11:00"))), 400);
    assert.equal(kode(await buat(1, "tunggu", A, { pihak: "eksternal", siapa: "Principal A", tindakLanjut: "2026-12-23" }, w(21, "11:00"))), "ok");
    assert.equal(kode(await buat(1, "lanjut", A, {}, w(22, "10:00"))), "ok");
    const b = await baris();
    assert.deepEqual([awal, b.tenggat_selesai, b.tunggu_eksternal, b.tunggu_internal, b.tunggu_sejak], [w(23, "09:00"), w(23, "17:00"), 480, 0, null]);
    assert.equal(kode(await buat(1, "serahkan", A, { divisi: "order" })), "ok");
    assert.deepEqual([(await baris()).divisi, kode(await buat(1, "terima_serah", B))], ["master", 403]);
    assert.equal(kode(await buat(1, "terima_serah", O1)), "ok");
    const s = await baris();
    assert.deepEqual([s.divisi, s.pic_id, s.status, s.serah], ["order", "o1", "dikerjakan", null]);
    assert.equal(kode(await buat(1, "catatan", A)), 404, "sesudah berpindah divisi lama tidak lagi memegangnya");
});

test("PG kasus: hambatan antar bagian dihitung dari bantuan, penyerahan, dan pihak luar (Q763)", { skip }, async () => {
    await sapu([m("a", ["d1"]), m("b", ["d2"])], w(21, "09:00")); for (const n of [1, 2]) assert.equal(kode(await buat(n, "ambil", M1)), "ok");
    assert.deepEqual(await k.hambatan(w(21, "11:00")), []);
    assert.equal(kode(await buat(1, "minta_bantuan", M1, { divisi: "order" }, w(21, "10:00"))), "ok"); const r = await k.rincianKasus(1, O1, w(21, "11:00")); assert.ok(!("galat" in r));
    assert.equal(kode(await buat(1, "jawab_bantuan", O1, { bantuanId: r.bantuan[0].id }, w(21, "12:00"))), "ok"); assert.equal(kode(await buat(2, "minta_bantuan", M1, { divisi: "order" }, w(21, "12:00"))), "ok");
    assert.equal(kode(await buat(1, "tunggu", M1, { pihak: "eksternal", siapa: "Principal A", tindakLanjut: "2026-12-23" }, w(21, "13:00"))), "ok"); assert.equal(kode(await buat(2, "serahkan", M1, { divisi: "finance" }, w(21, "15:00"))), "ok");
    const h = (x: Awaited<ReturnType<typeof k.hambatan>>) => x.map((y) => [y.dari, y.ke, y.kasus, y.buka, y.rata, y.lama.nomor]);
    assert.deepEqual(h(await k.hambatan(w(21, "16:00"))), [["master", "order", 2, 1, 180, "KA-2026-00002"], ["master", "luar", 1, 1, 180, "KA-2026-00001"], ["master", "finance", 1, 1, 60, "KA-2026-00002"]]);
    // Kasus yang selesai sebelum bantuannya dijawab tidak dihitung sebagai jawaban yang cepat atau lambat.
    await sapu([m("a", ["d1"])], w(21, "16:30")); assert.deepEqual(h(await k.hambatan(w(22, "10:00"))), [["master", "luar", 1, 1, 360, "KA-2026-00001"], ["master", "order", 1, 0, 120, "KA-2026-00001"]]);
    assert.deepEqual(h(await k.hambatan(new Date("2027-05-03T10:00:00+08:00"))).map((x) => [x[1], x[3]]), [["luar", 1]], "yang masih ditunggu tetap tampil walau sudah lama");
});

test("PG kasus: panduan diusulkan sekali dari kasus yang selesai, tersimpan sebagai rancangan (Q745)", { skip }, async () => {
    await sapu([m("a", ["d1"])], w(21, "09:00")); const usul = (a: typeof M1, x: object = {}) => k.usulPanduan(1, { judul: "Kode barang baru", isi: "Petakan kodenya di Mapping, lalu periksa ulang.", ...x }, a, w(22, "09:00")), panduan = async (a: typeof M1) => { const r = await k.rincianKasus(1, a); assert.ok(!("galat" in r)); return r.panduan; };
    assert.deepEqual([kode(await usul(M1)), await panduan(M1)], [409, null], "belum selesai"); await sapu([], w(21, "10:00"));
    assert.deepEqual([kode(await usul(O1)), await panduan(M1), await panduan(BOS)], [404, "bisa", "bisa"]); assert.equal(kode(await usul(M1, { isi: "pendek" })), 400);
    assert.deepEqual((await Promise.all([usul(M1), usul(BOS)])).map(kode).sort(), [409, "ok"], "dua usulan bersamaan: satu yang tersimpan"); assert.equal(await panduan(M1), "sudah");
    assert.deepEqual((await pool.query("SELECT kode, versi, status, bagian, boleh_ai, berlaku_mulai::text AS mulai, dokumen, disahkan_nama FROM super_ai_panduan")).rows, [{ kode: "KA-2026-00001", versi: 1, status: "draf", bagian: "Admin Master", boleh_ai: false, mulai: "2026-12-22", dokumen: "Kasus KA-2026-00001", disahkan_nama: null }]);
});

test("PG kasus: kepala bagian menugaskan, mengecualikan, membatalkan; eskalasi dicatat sekali per tingkat", { skip }, async () => {
    await sapu([m("a", ["d1", "d2"])], w(21, "09:00"));
    assert.equal(await k.catatEskalasi(w(21, "09:10")), 0);
    assert.deepEqual([await k.catatEskalasi(w(21, "13:30")), await k.catatEskalasi(w(21, "13:45")), await k.catatEskalasi(w(22, "15:00"))], [1, 0, 1], "lewat, tetap, lewat sehari kerja");
    assert.deepEqual((await jejak()).filter((x) => x === "eskalasi").length, 2);
    assert.deepEqual([(await k.daftarKasus(BOS, false, w(22, "15:00")))[0].untuk, await k.jumlahUntukSaya(BOS)], ["awasi", 1]);
    assert.equal(kode(await buat(1, "tugaskan", BOS, { userId: "o1" })), 400);
    assert.equal(kode(await buat(1, "tugaskan", BOS, { userId: "m1" })), "ok");
    assert.equal(kode(await buat(1, "ambil", M1)), "ok");
    assert.equal(kode(await buat(1, "prioritas", BOS, { prioritas: "rendah" })), "ok");
    await sapu([m("a", ["d1", "d2", ...Array.from({ length: 20 }, (_, i) => `x${i}`)])], w(21, "11:00"));
    assert.equal((await baris()).prioritas, "rendah", "pilihan kepala bagian tidak ditimpa");
    await sapu([m("a", ["d1", "d2"])], w(21, "12:00"));
    assert.equal(kode(await buat(1, "kecualikan", M1, { ref: "d1" })), 403);
    assert.equal(kode(await buat(1, "kecualikan", BOS, { ref: "d1" })), "ok");
    assert.equal(kode(await buat(1, "kecualikan", BOS, { ref: "d1" })), 409);
    assert.equal(kode(await buat(1, "kecualikan", BOS, { ref: "d2" })), "ok");
    assert.equal((await baris()).status, "dikerjakan", "pengecualian saja tidak menutup kasus");
    await sapu([m("a", ["d1", "d2"])], w(21, "13:00"));
    assert.equal((await baris()).status, "selesai", "ditutup pemeriksaan berikutnya, dan tidak dibuka lagi olehnya");
    assert.equal(kode(await buat(1, "batal_kecuali", BOS, { ref: "d1" })), "ok");
    assert.deepEqual([(await baris()).status, (await baris()).dibuka_ke, (await k.daftarKasus(BOS))[0].masalah], ["terbuka", 2, 1], "dinilai lagi, walau dokumennya sudah lewat jendela");
    await sapu([m("a", ["d2"])], w(21, "14:00"));
    assert.equal((await baris()).status, "selesai");
    // Kepala bagian yang pernah mengerjakan kasusnya tidak mengecualikan dokumennya, juga sesudah kasusnya dipindahkan.
    await sapu([m("a", ["d2"]), m("z", ["d9"])], w(21, "15:00"));
    assert.equal(kode(await buat(2, "ambil", BOS2)), "ok");
    assert.equal(kode(await buat(2, "tugaskan", BOS2, { userId: "m1" })), "ok");
    assert.equal(kode(await buat(2, "kecualikan", BOS2, { ref: "d9" })), 403);
    const r = await k.rincianKasus(2, BOS2);
    assert.ok(!("galat" in r) && !r.aksi.includes("kecualikan"));
    // Memegang kasus yang sedang dikerjakan sudah terhitung, walau tidak menekan apa pun; kepala bagian yang hanya mengatur tidak terhitung.
    await sapu([m("a", ["d2"]), m("z", ["d9"]), m("y", ["d8"])], w(21, "16:00"));
    await pool.query("INSERT INTO \"user\" (id, name, email, \"emailVerified\", \"createdAt\", \"updatedAt\") VALUES ('bos2', 'BOS2', 'bos2@uji.invalid', true, now(), now()) ON CONFLICT DO NOTHING");
    await pool.query("INSERT INTO user_group (user_id, group_id, assigned_at) VALUES ('bos2', 'm1', now()) ON CONFLICT DO NOTHING");
    for (const [aksi, a, b] of [["ambil", M1, {}], ["tugaskan", BOS, { userId: "bos2" }], ["tunggu", BOS, { pihak: "eksternal", siapa: "Principal A", tindakLanjut: "2026-12-23" }], ["tugaskan", BOS, { userId: "m2" }]] as const) assert.equal(kode(await buat(3, aksi, a, b)), "ok", aksi);
    assert.equal(kode(await buat(3, "kecualikan", BOS2, { ref: "d8" })), 403);
    assert.equal(kode(await buat(3, "kecualikan", BOS, { ref: "d8" })), "ok");
});

test("PG kasus: enam pembaca berjalan di skema asli; order tertahan dan pelunasan menjadi kasus dan tertutup dari datanya", { skip }, async () => {
    const kosong = await Promise.all((["order_ditahan", "faktur_antrean", "pelunasan_tidak_pasti", "selisih_kasir", "order_tanpa_faktur"] as const).map((j) => k.pratinjau(j)));
    assert.ok(kosong.every((x) => x.baru === 0));
    await assert.rejects(k.pratinjau("toko_rute"), /JKS aktif kosong/);
    const isiMaster = `INSERT INTO item (id, no, name) VALUES (1, 'K-LAIN', 'BARANG'); INSERT INTO customer (id, "customerNo", name) VALUES (1, 'C-LAIN', 'TOKO LAIN'); INSERT INTO accurate_employee (id, number, name) VALUES (1, 'S-1', 'SALES A')`;
    await pool.query(`INSERT INTO principal_order_batch (id, principal, file_name, file_hash, uploaded_at, validated_at) VALUES ('b1', 'PRINSIPAL A', 'a.xls', 'h1', now() - interval '2 hours', now()), ('b2', 'PRINSIPAL A', 'b.xls', 'h2', now(), now())`);
    const isi = (batch: string, no: number, so: string, status: string, findings: string[], sts = "SHIPMENT") => pool.query(`INSERT INTO principal_order_line (batch_id, row_number, so_no, so_status, customer_code, product_code, salesman_code, status, findings) VALUES ($1, $2, $3, $4, 'O1', 'P1', 'S1', $5, $6)`, [batch, no, so, sts, status, JSON.stringify(findings)]);
    const belum = ["Kode produk P1 belum ada di mapping principal."];
    await isi("b1", 1, "SO-1", "review", belum); await isi("b1", 2, "SO-1", "ok", []); await isi("b1", 3, "SO-2", "review", belum); await isi("b1", 4, "SO-3", "review", belum); await isi("b1", 5, "SO-4", "review", belum);
    await isi("b2", 1, "SO-2", "ok", []); await isi("b2", 2, "SO-4", "review", belum, "CANCELLED");
    await pool.query(`INSERT INTO invoice_outbox (order_id, customer_no, order_date, state, payload) VALUES ('PRINSIPAL-A:SO-3', 'C-1', '2026-12-21', 'unknown', '{}')`);
    await pool.query("INSERT INTO principal_mapping (principal, kind, source_code, target_code) VALUES ('PRINSIPAL A', 'customer', 'O1', 'C-1'), ('PRINSIPAL A', 'salesman', 'S1', 'M-1')");
    await assert.rejects(k.pratinjau("order_ditahan"), /master Accurate kosong/, "master yang kosong bukan kode yang hilang");
    await pool.query(isiMaster);
    const h = await k.pratinjau("order_ditahan");
    assert.deepEqual([h.baru, h.dokumen, h.contoh[0].judul], [1, 1, "Kode barang P1 belum ada di mapping"], "yang sudah lolos di unggahan baru, sudah di antrean, atau batal tidak ikut");
    assert.equal(Number((await pool.query("SELECT count(*) FROM kasus")).rows[0].count), 0, "pratinjau tidak menulis");
    assert.equal(kode(await k.sapu("order_ditahan")), "ok");
    await pool.query("INSERT INTO principal_mapping (principal, kind, source_code, target_code) VALUES ('PRINSIPAL A', 'item', 'P1', 'K-1')");
    await k.sapu("order_ditahan");
    assert.deepEqual((await pool.query("SELECT split_part(kunci, '|', 1) AS a, status FROM kasus ORDER BY id")).rows, [{ a: "mapping", status: "selesai" }, { a: "validasi", status: "terbuka" }]);
    assert.equal((await k.pratinjau("faktur_antrean")).contoh[0].prioritas, "kritis");
    // Dikirim ulang bukan beres: kasusnya menunggu sampai fakturnya tercatat.
    const faktur = async (state: string) => { await pool.query("UPDATE invoice_outbox SET state = $1", [state]); await k.sapu("faktur_antrean"); return (await pool.query("SELECT status FROM kasus WHERE jenis = 'faktur_antrean' ORDER BY id")).rows.map((r) => r.status); };
    assert.deepEqual([await faktur("rejected"), await faktur("queued"), await faktur("sending"), await faktur("posted")], [["terbuka"], ["terbuka"], ["terbuka"], ["selesai"]]);
    await pool.query(`INSERT INTO idempotency_log (key, status, "transDate", "databaseId", amount, "createdAt", "updatedAt") VALUES ('k1', 'UNKNOWN', '21/12/2026', '1', 1000, now(), now()), ('k2', 'SENDING', '21/12/2026', '1', 1000, now(), now()), ('k3', 'SUCCESS', '21/12/2026', '1', 1000, now(), now())`);
    assert.deepEqual(((x) => [x.baru, x.dokumen])(await k.pratinjau("pelunasan_tidak_pasti")), [1, 1], "kiriman yang sedang berjalan tidak ikut");
    const lunas = async (status: string) => { await pool.query(`UPDATE idempotency_log SET status = $1, "updatedAt" = now() WHERE key = 'k1'`, [status]); await k.sapu("pelunasan_tidak_pasti"); return (await pool.query("SELECT status FROM kasus WHERE jenis = 'pelunasan_tidak_pasti'")).rows.map((r) => r.status); };
    assert.deepEqual([await lunas("UNKNOWN"), await lunas("SENDING"), await lunas("SUCCESS")], [["terbuka"], ["terbuka"], ["selesai"]]);
    await pool.query(`INSERT INTO jks_master (id, sales_code, sales_name, principle, cust_code, cust_name, is_active, created_at, updated_at) SELECT id, sales, sales, 'PRINSIPAL A', 'C-ZZ1', 'TOKO A', true, now(), now() FROM (VALUES ('j1', 'S-1'), ('j2', 'S-2')) x(id, sales)`);
    assert.deepEqual(((x) => [x.baru, x.dokumen, x.contoh[0].judul])(await k.pratinjau("toko_rute")), [1, 1, "Toko rute PRINSIPAL A: tidak ada di accurate"]);
});

test("PG kasus: order tanpa faktur dinilai lintas bulan, juga toko di luar JKS; yang tidak bisa dipastikan tidak dianggap beres", { skip }, async () => {
    const pesan = (id: string, sales: string, toko: string, tanggal: string) => pool.query(`INSERT INTO ao_control_daily (id, sales_code, cust_code, principle, date, status, period_month, period_year, created_at, updated_at) VALUES ($1, $2, $3, 'PRINSIPAL A', $4::text, 'ordered', split_part($4, '-', 2)::int, 2026, now(), now())`, [id, sales, toko, tanggal]);
    const nota = (id: number, toko: string, tanggal: string) => pool.query("INSERT INTO sales_invoice (id, number, customer_no, trans_date, total_amount) VALUES ($1::int, 'INV-' || $1::int, $2, $3, 1000)", [id, toko, tanggal]);
    const kasus = async () => (await pool.query("SELECT judul, status FROM kasus ORDER BY kunci")).rows.map((r) => `${r.judul.slice(26, 36)} ${r.status}`);
    await pesan("a1", "S-1", "C-ZZ1", "2026-11-30"); await pesan("a2", "S-1", "C-ZZ1", "2026-12-02"); await pesan("a3", "S-1", "C-LUAR", "2026-12-02");
    await assert.rejects(k.sapu("order_tanpa_faktur", w(3, "10:00")), /Salinan faktur Accurate kosong/);
    await nota(1, "C-LAIN", "01/12/2026"); await nota(2, "C-LUAR", "02/12/2026");
    await k.sapu("order_tanpa_faktur", w(3, "10:00"));
    assert.deepEqual(await kasus(), ["30/11/2026 terbuka", "02/12/2026 terbuka"]);
    assert.equal(Number((await pool.query("SELECT count(*) FROM kasus_dokumen")).rows[0].count), 2, "toko di luar JKS yang sudah berfaktur tidak ikut");
    // Gangguan resmi yang dicatat belakangan dan belum ditutup: belum beres, belum hilang.
    await pool.query(`INSERT INTO insiden_gangguan (jenis, mulai, keterangan, dibuat_oleh, dibuat_nama) VALUES ('accurate', '2026-12-02T08:00:00+08:00', 'uji', 'bos', 'BOS')`);
    await k.sapu("order_tanpa_faktur", w(4, "10:00"));
    assert.deepEqual(await kasus(), ["30/11/2026 terbuka", "02/12/2026 terbuka"]);
    await pool.query("UPDATE kasus_dokumen SET status = 'dikecualikan', pengecualian = '{}'"); // tanpa dokumen terbuka, hanya gangguannya yang melebarkan jendela
    await pool.query("UPDATE insiden_gangguan SET pulih = '2026-12-02T12:00:00+08:00', ditutup_pada = '2026-12-20T09:00:00+08:00', ditutup_oleh = 'bos', ditutup_nama = 'BOS'");
    await pesan("a4", "S-9", "C-ZZ9", "2026-12-02");
    await pool.query("INSERT INTO insiden_gangguan (jenis, mulai, keterangan, dibuat_oleh, dibuat_nama) VALUES ('ai', '2026-12-01T08:00:00+08:00', 'uji', 'bos', 'BOS')"); // tidak memengaruhi order, jadi tidak melebarkan jendela
    const lama = await k.pratinjau("order_tanpa_faktur", w(21, "10:00"));
    assert.deepEqual([lama.dokumen, (await k.pratinjau("order_tanpa_faktur", w(30, "10:00"))).dokumen], [1, 0], "order hari gangguan dinilai sesudah gangguannya ditutup, walau lewat 7 hari dan Salesnya tanpa profil");
    await pool.query("DELETE FROM ao_control_daily WHERE id = 'a4'"); await pool.query("UPDATE kasus_dokumen SET status = 'bermasalah', pengecualian = NULL");
    await pool.query("DELETE FROM insiden_gangguan");
    await nota(3, "C-ZZ1", "01/12/2026");
    await k.sapu("order_tanpa_faktur", w(28, "10:00"));
    assert.deepEqual(await kasus(), ["30/11/2026 selesai", "02/12/2026 terbuka"], "26 hari kemudian yang terbuka masih dinilai; faktur susulan menutup");
    await pool.query("UPDATE ao_control_daily SET status = 'visited' WHERE id = 'a2'");
    await k.sapu("order_tanpa_faktur", w(28, "11:00"));
    assert.deepEqual(await kasus(), ["30/11/2026 selesai", "02/12/2026 selesai"], "ordernya dicabut dari laporan");
});

test("PG kasus: periksa ulang menolak pemeriksaan yang dijeda; banjir hanya lewat pratinjau yang dilihat kepala bagian (Q840-Q842)", { skip }, async () => {
    await pool.query(`INSERT INTO item (id, no, name) VALUES (1, 'K-LAIN', 'BARANG'); INSERT INTO customer (id, "customerNo", name) VALUES (1, 'C-LAIN', 'TOKO LAIN'); INSERT INTO accurate_employee (id, number, name) VALUES (1, 'S-1', 'SALES A');
        INSERT INTO principal_order_batch (id, principal, file_name, file_hash, uploaded_at, validated_at) VALUES ('b1', 'PRINSIPAL A', 'a.xls', 'h1', now(), now());
        INSERT INTO principal_order_line (batch_id, row_number, so_no, so_status, customer_code, product_code, salesman_code, status, findings) SELECT 'b1', n, 'SO-' || n, 'SHIPMENT', 'O1', 'P' || n, 'S1', 'review', jsonb_build_array('Kode produk P' || n || ' belum ada di mapping principal.') FROM generate_series(1, 201) n`);
    await pool.query("INSERT INTO principal_mapping (principal, kind, source_code, target_code) VALUES ('PRINSIPAL A', 'customer', 'O1', 'C-1'), ('PRINSIPAL A', 'salesman', 'S1', 'M-1')");
    assert.equal((await k.pratinjau("order_ditahan")).baru, 201);
    assert.equal(kode(await k.aturSapuan("order_ditahan", true, "", BOS, w(21, "09:00"))), 502, "tanpa melihat jumlahnya tetap ditahan");
    assert.match((await k.dataAtur(BOS)).sapuan.find((s) => s.jenis === "order_ditahan")!.galat!, /201 masalah baru/);
    assert.equal(kode(await k.aturSapuan("order_ditahan", true, "", BOS, w(21, "09:10"), 201)), "ok");
    assert.equal(kode(await k.aturSapuan("order_ditahan", false, "sumbernya rusak", BOS, w(21, "09:20"))), "ok");
    await pool.query("DELETE FROM principal_order_line");
    const h = await k.periksaUlang(1, M1, w(21, "09:30"));
    assert.ok("galat" in h && h.galat.status === 409 && h.galat.error.includes("sumbernya rusak"), JSON.stringify(h));
    assert.equal((await baris()).status, "terbuka");
    const r = await k.rincianKasus(1, M1);
    assert.ok(!("galat" in r) && !r.pemeriksaan.aktif);
    await k.aturSapuan("order_ditahan", true, "", BOS, w(21, "09:40"));
    assert.equal((await baris()).status, "selesai");
});

test("PG kasus: route menolak isian ngawur, pemeriksaan mati sampai dinyalakan, jeda wajib alasan (Q841, Q842)", { skip }, async () => {
    const minta = async (f: (r: Request) => Promise<Response>, q = "", isi?: unknown) => { const r = await f(new Request(`http://localhost/api/kasus${q}`, isi === undefined ? { headers: { host: "localhost" } } : { method: "POST", headers: { host: "localhost", "content-type": "application/json" }, body: JSON.stringify(isi) })); return { status: r.status, body: await r.json() as Record<string, unknown> }; };
    assert.deepEqual(await k.putaranKasus(w(21, "09:00")), [], "belum ada yang dinyalakan");
    assert.equal((await minta(atur.POST, "/atur", { apa: "sapuan", jenis: "selisih_kasir", aktif: true })).status, 200);
    assert.equal((await minta(atur.POST, "/atur", { apa: "sapuan", jenis: "selisih_kasir", aktif: false, alasan: "" })).status, 400);
    await pool.query("UPDATE kasus_sapuan SET coba_pada = $1", [w(21, "09:00")]);
    assert.deepEqual([await k.putaranKasus(w(21, "09:10")), await k.putaranKasus(w(21, "22:00")), await k.putaranKasus(w(21, "09:16"))], [[], [], ["selisih_kasir"]]);
    assert.equal((await minta(atur.POST, "/atur", { apa: "sapuan", jenis: "selisih_kasir", aktif: false, alasan: "sumber diperbaiki" })).status, 200);
    assert.deepEqual(await k.putaranKasus(w(22, "09:16")), []);
    for (const isi of [{}, { id: "1", aksi: "ambil" }, { id: 1, aksi: "hapus" }, { id: 1.5, aksi: "ambil" }]) assert.equal((await minta(rute.POST, "", isi)).status, 400);
    assert.deepEqual([(await minta(rute.POST, "", { id: 99, aksi: "ambil" })).status, (await minta(rute.GET, "?id=99")).status, (await minta(rute.GET, "?id=x")).status, (await minta(rute.GET)).body.rows], [404, 404, 400, []]);
    assert.deepEqual([(await minta(rute.GET, "?hambatan=1")).body.rows, (await minta(rute.POST, "", { id: 99, aksi: "panduan" })).status], [[], 404]);
    assert.deepEqual([(await minta(rute.GET, "?jumlah=1")).body.jumlah, (await minta(atur.GET, "/atur?pratinjau=zz")).status, (await minta(atur.GET, "/atur?pratinjau=selisih_kasir")).body.baru], [0, 400, 0]);
    const data = (await minta(atur.GET, "/atur")).body as Awaited<ReturnType<typeof k.dataAtur>>;
    assert.deepEqual([data.sapuan.length, data.calon.master.map((x) => x.id)], [8, ["m1", "m2"]]);
});
