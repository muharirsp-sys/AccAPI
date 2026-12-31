/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) SuPer AI. SKEMA SEKALI-PAKAI (LIKE public.* + 0063 dan kolom SOP dari 0086; DROP di akhir). Yang dijaga: riwayat dan preferensi terpisah per akun
 * dan peran, jawaban lama tertutup sesudah izin atau cakupan dicabut, penghapusan, percakapan sementara tidak tersimpan, kuota dan batas akun, catatan token hanya bertambah, versi SOP dan
 * pengesahan serentak, laporan jawaban, cakupan data per akun, sumber yang bertentangan, data basi, dan sumber yang gagal. */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import type { Jawaban, KodeKeahlian } from "./aturan.ts";
import type { Akun } from "./db.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "", skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)", skema = `uji_ai_${randomUUID().slice(0, 8)}`;
let admin: Pool, pool: Pool, d: typeof import("./db.ts"), k: typeof import("./keahlian.ts"), rute: typeof import("../../app/api/super-ai/route.ts"), kelola: typeof import("../../app/api/super-ai/kelola/route.ts"), panduan: typeof import("../../app/api/super-ai/panduan/route.ts"), umpan: typeof import("../../app/api/super-ai/umpan/route.ts");
const TABEL = ["user", "user_group", "group_permission", "app_setting", "kontrol_audit_log", "sync_state", "sales_invoice", "invoice_outbox", "item", "branch", "sales_profile", "accurate_employee", "off_batch", "claim_workflow", "claim_submission", "insiden_gangguan",
    "principal_order_batch", "principal_order_line", "principal_mapping", "customer", "kasus", "kasus_dokumen", "kasus_event", "kasus_bantuan", "kasus_petugas", "kasus_sapuan", "jks_master", "sales_assignment", "sales_code_merge", "kalender_kerja",
    "sales_targets", "ao_control_daily", "kunjungan_luar_rute", "noo_toko", "toko_koordinat", "sales_return", "no_order_reason", "omzet_barang_hari", "omzet_hari_status", "rencana_kunjungan_hari", "pengganti_kunjungan", "usulan_frekuensi", "tawaran_item_super", "item_super", "stok_toko_kunjungan"];
const akun = (id: string, peran: string, ...izin: string[]): Akun => ({ id, nama: id.toUpperCase(), peran, role: "staff", izin: new Set(izin) });
const A = akun("a1", "Sales", "sales_history.view"), B = akun("b1", "Sales", "sales_history.view"), KINI = new Date("2026-12-23T10:00:00+08:00");
const jawab = (x: Partial<Jawaban> = {}): Jawaban => ({ status: "jawab", keahlian: "faktur", kalimat: ["Faktur uji lunas."], tautan: [], sumber: [], peringatan: [], ...x });
const jejak = { izin: ["sales_history.view"], cakupan: [] as string[] }, kode = (h: object) => ("galat" in h ? (h.galat as { status: number }).status : "ok");
const tanya = (a: Akun, kodeK: KodeKeahlian, teks: string, nomor: string[] = []) => k.KERJA[kodeK]({ akun: a, tanya: teks, nomor, halaman: "/", kueri: new URLSearchParams(), kini: KINI });
const jumlah = async (t: string) => Number((await pool.query(`SELECT count(*) FROM ${t}`)).rows[0].count);

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    const { rows } = await admin.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename = ANY($1)", [TABEL]);
    for (const { tablename: t } of rows) await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING INDEXES)`);
    const u = new URL(PG_URL); u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 3 });
    const ddl = await readFile(new URL("../../db/migrations/0063_super_ai.sql", import.meta.url), "utf8");
    await pool.query(ddl); await pool.query(ddl); // idempoten
    for (const x of (await readFile(new URL("../../db/migrations/0086_kinerja_rekrutmen_pelatihan.sql", import.meta.url), "utf8")).match(/^ALTER TABLE super_ai_panduan .+;/gm)!) await pool.query(x); // keterangan SOP
    Object.assign(process.env, { DATABASE_URL: u.toString(), NODE_ENV: "development", LOCAL_AUTH_BYPASS: "true" });
    delete process.env.ARIASETA_API_KEY; // uji ini tidak pernah memanggil layanan berbayar
    (globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage;
    d = await import("./db.ts"); k = await import("./keahlian.ts"); rute = await import("../../app/api/super-ai/route.ts"); kelola = await import("../../app/api/super-ai/kelola/route.ts"); panduan = await import("../../app/api/super-ai/panduan/route.ts"); umpan = await import("../../app/api/super-ai/umpan/route.ts");
});
after(async () => { if (!PG_URL) return; await pool.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end(); });
beforeEach(async () => {
    if (!PG_URL) return;
    await pool.query(`BEGIN; SET LOCAL session_replication_role = replica; TRUNCATE super_ai_percakapan, super_ai_pesan, super_ai_preferensi, super_ai_pemakaian, super_ai_umpan, super_ai_panduan, "user", app_setting, sync_state, sales_invoice, invoice_outbox, item, off_batch, kasus_petugas RESTART IDENTITY; COMMIT`);
    for (const id of ["a1", "b1", "local-dev-admin"]) await pool.query(`INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES ($1, $1, $1 || '@uji.invalid', true, now(), now())`, [id]);
    d.lupakanSetelan();
});

test("PG riwayat: milik satu akun, bisa dilanjutkan pemiliknya saja, dan terhapus permanen", { skip }, async () => {
    const satu = await d.simpanPesan(A, null, "Apakah INV-1 lunas?", "/faktur", jawab(), jejak), lanjut = await d.simpanPesan(A, satu.percakapanId, "Kenapa?", "/faktur", jawab(), jejak);
    assert.equal(lanjut.percakapanId, satu.percakapanId);
    assert.notEqual((await d.simpanPesan(B, satu.percakapanId, "Titip pesan", "/", jawab(), jejak)).percakapanId, satu.percakapanId, "akun lain tidak bisa menulis ke percakapan ini");
    const boleh = (a: Akun) => (j: { izin: string[]; cakupan: string[] }) => k.masihBerhak(a, j);
    assert.equal(await d.bacaPercakapan(B, satu.percakapanId, boleh(B)), null); assert.equal(await d.bacaPercakapan(A, "bukan-uuid", boleh(A)), null);
    assert.deepEqual((await d.bacaPercakapan(A, satu.percakapanId, boleh(A)))!.pesan.map((p) => [p.dari, p.isi, p.halaman]), [["saya", "Apakah INV-1 lunas?", "/faktur"], ["ai", "Faktur uji lunas.", "/faktur"], ["saya", "Kenapa?", "/faktur"], ["ai", "Faktur uji lunas.", "/faktur"]]);
    assert.equal(await d.hapusPercakapan(B, satu.percakapanId), 0); assert.equal(await d.hapusPercakapan(A, satu.percakapanId), 1);
    assert.deepEqual([(await d.daftarPercakapan(A)).length, (await d.daftarPercakapan(B)).length, await jumlah("super_ai_pesan")], [0, 1, 2]);
    await pool.query(`DELETE FROM "user" WHERE id = 'b1'`); assert.equal(await jumlah("super_ai_pesan"), 0, "akun yang dihapus tidak meninggalkan percakapan");
});
test("PG izin dicabut atau cakupan berganti: jawaban lama tertutup, pertanyaannya sendiri tetap terbaca", { skip }, async () => {
    const c = await d.simpanPesan(A, null, "Apakah INV-1 lunas?", "/faktur", jawab({ tabel: { kolom: ["a"], baris: [["RAHASIA"]] } }), jejak);
    const tanpa = { ...A, izin: new Set<string>() }, h = (await d.bacaPercakapan(tanpa, c.percakapanId, (j) => k.masihBerhak(tanpa, j)))!;
    assert.equal(h.pesan[0].isi, "Apakah INV-1 lunas?"); assert.deepEqual(h.pesan[1].jawaban, d.JAWABAN_TERTUTUP); assert.doesNotMatch(JSON.stringify(h), /RAHASIA|uji lunas/);
    const spv = { ...A, role: "supervisor", izin: new Set(["off_program_control.view", "form_kontrol.view"]) }, om = { ...spv, role: "manager" };
    assert.deepEqual([await k.masihBerhak(om, { izin: ["off_program_control.view"], cakupan: ["off:semua"] }), await k.masihBerhak(spv, { izin: ["off_program_control.view"], cakupan: ["off:semua"] })], [true, false]);
    assert.equal(await k.masihBerhak(A, { izin: [], cakupan: ["S-LAIN"] }), false, "kode Sales orang lain");
    assert.equal(await k.masihBerhak({ ...A, izin: new Set(["websales.create"]) }, { izin: ["websales.create"], cakupan: ["cabang:9"] }), false, "akun tanpa cabang tidak membuka stok cabang");
});
test("PG preferensi: terpisah per akun dan peran, usulan hanya bila belajar dinyalakan, penghapusan tuntas", { skip }, async () => {
    assert.equal(kode(await d.simpanPreferensi(A, "mode", "terpandu")), "ok"); assert.equal(kode(await d.simpanPreferensi(A, "catatan", "bebas")), 400);
    const lain = { ...A, peran: "Fakturist" };
    assert.deepEqual([(await d.bacaPreferensi(A)).mode, (await d.bacaPreferensi(lain)).mode, (await d.bacaPreferensi(B)).mode], ["terpandu", "standar", "standar"]);
    for (let i = 0; i < 5; i++) await d.simpanPesan(A, null, "faktur", "/faktur", jawab(), jejak);
    assert.deepEqual(await d.usulanPreferensi(A, await d.bacaPreferensi(A)), [], "belajar mati = tidak ada usulan");
    await d.simpanPreferensi(A, "belajar", "ya");
    const [u] = await d.usulanPreferensi(A, await d.bacaPreferensi(A)); assert.deepEqual(u, { kunci: "awal:/faktur", nilai: "faktur", kali: 5 });
    assert.deepEqual((await d.bacaPreferensi(A)).awal, {}, "belum dikonfirmasi = belum diingat");
    await d.simpanPreferensi(A, u.kunci, u.nilai, "diabaikan"); assert.deepEqual(await d.usulanPreferensi(A, await d.bacaPreferensi(A)), []);
    await d.simpanPreferensi(A, u.kunci, u.nilai); assert.deepEqual((await d.bacaPreferensi(A)).awal, { "/faktur": "faktur" });
    await d.simpanPreferensi(B, "mode", "profesional"); await d.simpanPreferensi(lain, "mode", "profesional");
    assert.equal(await d.hapusPreferensi(A, "awal:/faktur"), 1); assert.equal(await d.hapusPreferensi(A, null), 3, "semua peran akun ini");
    assert.deepEqual([(await d.bacaPreferensi(A)).mode, (await d.bacaPreferensi(B)).mode], ["standar", "profesional"]);
});
test("PG kuota: bawaan tanya jawab mati, batas harian per akun, saldo mengulang hitungan, catatan token hanya bertambah", { skip }, async () => {
    const pakai = (x: object = {}) => d.catatPakai({ fitur: "saran", keahlian: "saran_order", userId: "a1", peran: "Sales", hasil: "ai", masuk: 600, keluar: 100, ms: 5, ...x }), P = { id: "a1", peran: "Sales" };
    assert.deepEqual([await d.tahan("asisten", P), await d.tahan("saran", P)], ["mati", null]);
    assert.equal(kode(await d.simpanSetelan({ fitur: "asisten", aktif: true }, A)), "ok"); assert.equal(await d.tahan("asisten", P), null);
    for (const b of [{ fitur: "lain", aktif: true }, { fitur: "saran" }, { total: 0, hari: 1, batasAkun: 1, mulai: null }, { total: 10, hari: 1, batasAkun: 1, mulai: "31-12-2026" }, { total: 10, hari: 1, batasAkun: 1, mulai: null, saldo: 11 }]) assert.equal(kode(await d.simpanSetelan(b, A)), 400, JSON.stringify(b));
    assert.equal(kode(await d.simpanSetelan({ total: 1000, hari: 365, batasAkun: 2, mulai: null }, A)), "ok");
    await pakai(); assert.equal(await d.tahan("diagnosis", P), null, "70% belum menahan"); await pakai({ masuk: 150, keluar: 0 });
    assert.deepEqual([await d.tahan("diagnosis", P), await d.tahan("saran", P), await d.tahan("saran", { id: "b1", peran: "Sales" })], ["kuota", "batas_akun", null]);
    await pakai({ userId: "b1", hasil: "kuota", masuk: 0, keluar: 0 }); await pakai({ userId: "b1", hasil: "mati", masuk: 0, keluar: 0 }); assert.equal(await d.tahan("saran", { id: "b1", peran: "Sales" }), null, "yang tidak jadi dikirim tidak memakan jatah");
    await d.simpanSetelan({ total: 1000, hari: 365, batasAkun: 50, mulai: null, saldo: 900 }, A); const r = await d.ringkasPemakaian();
    assert.deepEqual([r.sisa, r.persen, r.terpakai, r.harian[0].token, r.fitur[0].jadi], [900, 10, 0, 850, 2]); assert.ok(!JSON.stringify(r).includes("a1"), "ringkasan tidak menyebut akun");
    await assert.rejects(pool.query("DELETE FROM super_ai_pemakaian"), /append-only/); await assert.rejects(pool.query("UPDATE super_ai_pemakaian SET masuk = 0"), /append-only/);
    await pool.query(`UPDATE app_setting SET value = '{"fitur":{"asisten":"ya"}' WHERE key = 'super_ai'`); d.lupakanSetelan(); assert.equal(await d.tahan("asisten", P), "mati", "setelan rusak tidak menyalakan AI");
});
test("PG SOP: pengesah harus sudah membaca versi terakhir, versi mendatang tidak menggantikan yang berlaku, cabut kembali ke versi sebelumnya", { skip }, async () => {
    const isi = (x: object = {}) => ({ kode: "gdg-01", judul: "Kardus basah", bagian: "Gudang", isi: "Pisahkan kardus basah lalu foto.", berlakuMulai: "2026-12-01", ...x }), baca = async (id: number) => (await d.daftarPanduan()).find((p) => p.id === id)!;
    for (const b of [{ kode: "a b" }, { judul: "x" }, { isi: "pendek" }, { berlakuMulai: "2026-13-01" }, { berlakuSampai: "2026-11-01" }]) assert.equal(kode(await d.simpanPanduan(A, isi(b))), 400, JSON.stringify(b));
    const kembar = await Promise.all([1, 2, 3].map((n) => d.simpanPanduan(A, isi({ isi: `Pisahkan kardus basah lalu foto. ${n}` })))); assert.deepEqual([kembar.map(kode), await jumlah("super_ai_panduan")], [["ok", "ok", "ok"], 1], "tiga simpan serentak = satu draf");
    const id = (kembar[0] as { id: number }).id, lama = (await baca(id)).dibuatPada.toISOString(); await new Promise((r) => setTimeout(r, 5)); await d.simpanPanduan(A, isi());
    assert.equal(kode(await d.putuskanPanduan(B, id, "terbit", lama)), 409, "draf berubah sesudah dibaca"); assert.equal(kode(await d.putuskanPanduan(B, id, "terbit")), 409);
    const lihat = (await baca(id)).dibuatPada.toISOString(), dua = await Promise.all([A, B].map((o) => d.putuskanPanduan(o, id, "terbit", lihat))); assert.deepEqual(dua.map(kode).sort(), [409, "ok"]);
    const v2 = await d.simpanPanduan(A, isi({ isi: "Versi kedua: langsung pindahkan.", berlakuMulai: "2027-01-01", berlakuSampai: "2027-01-31" })) as { id: number; versi: number }; assert.equal(v2.versi, 2);
    await d.putuskanPanduan(B, v2.id, "terbit", (await baca(v2.id)).dibuatPada.toISOString());
    const berlaku = async (t: string) => (await d.panduanBerlaku(t)).map((p) => p.isi.slice(0, 10));
    assert.deepEqual([await berlaku("2026-11-30"), await berlaku("2026-12-23"), await berlaku("2027-01-05"), await berlaku("2027-02-01")], [[], ["Pisahkan k"], ["Versi kedu"], []], "masa habis = tidak ada SOP, bukan versi lama");
    assert.match((await d.panduanBerlaku("2026-12-23"))[0].sumber, /SOP GDG-01 versi 1 \(Gudang\)/);
    assert.equal(kode(await d.putuskanPanduan(A, v2.id, "cabut")), "ok"); assert.equal(kode(await d.putuskanPanduan(A, v2.id, "cabut")), 409); assert.deepEqual(await berlaku("2027-01-05"), ["Pisahkan k"]);
});
test("PG penilaian: suka tidak menyimpan isi; laporan menyimpan dan ditutup sekali", { skip }, async () => {
    assert.equal(kode(await d.kirimUmpan(A, { nilai: "bermanfaat", keahlian: "faktur", pertanyaan: "rahasia", jawaban: "rahasia" })), "ok");
    assert.doesNotMatch(JSON.stringify((await pool.query("SELECT * FROM super_ai_umpan")).rows), /rahasia/);
    assert.deepEqual([kode(await d.kirimUmpan(A, { nilai: "lain" })), kode(await d.kirimUmpan(A, { nilai: "keliru" }))], [400, 400]);
    const l = await d.kirimUmpan(A, { nilai: "keliru", keahlian: "faktur", pertanyaan: "INV-1?", jawaban: "Lunas", catatan: "belum" }) as { id: number };
    assert.deepEqual((await d.daftarUmpan(B)).map((u) => u.pertanyaan), ["INV-1?"]); assert.equal(kode(await d.tutupUmpan(B, l.id, "ok")), 400);
    assert.deepEqual((await Promise.all([A, B].map((o) => d.tutupUmpan(o, l.id, "Sudah dibetulkan")))).map(kode).sort(), [409, "ok"]);
});
test("PG faktur: tidak ditemukan bukan nol, salinan lama diberi peringatan, antrean dan salinan bertentangan ditampilkan", { skip }, async () => {
    const F = akun("a1", "Fakturist", "sales_history.view", "order.view"), O = "INSERT INTO invoice_outbox (order_id, customer_no, order_date, state, payload, queued_by, accurate_db_id, accurate_id, accurate_number, attempts, last_error, created_at, updated_at) VALUES ($1, 'C-UJI1', '2026-12-22', $2, '{}', 'uji', '1', '', $3, 1, $4, '2026-12-22T09:00:00+08:00', now())";
    await pool.query("INSERT INTO sync_state (module, status, updated_at) VALUES ('sales_invoice', 'done', '2026-12-21T00:00:00')");
    const kosong = await tanya(F, "faktur", "INV/9", ["INV/9"]); assert.equal(kosong.status, "tidak_tahu"); assert.match(kosong.peringatan[0], /disalin 50 jam lalu/); assert.match(kosong.sumber[0].per, /21 Des/);
    await pool.query("INSERT INTO sales_invoice (id, number, trans_date, customer_no, customer_name, total_amount, outstanding, created_at) VALUES (1, 'INV/2026/12/00001', '22/12/2026', 'C-UJI1', 'TOKO UJI', 150000, 50000, now()), (2, 'INV/2026/12/00002', '22/12/2026', 'C-UJI2', 'TOKO DUA', 1, NULL, now())");
    const ada = await tanya(F, "faktur", "INV/2026/12/00001", ["INV/2026/12/00001"]); assert.match(ada.kalimat.join(" "), /TOKO UJI.*Rp 150\.000, sisa tagihan Rp 50\.000/); assert.deepEqual(ada.izin, ["sales_history.view", "order.view"]);
    assert.match((await tanya(F, "faktur", "INV/2026/12/00002", ["INV/2026/12/00002"])).kalimat[1], /belum terbaca/, "sisa kosong bukan lunas");
    await pool.query(O, ["UJI:SO-7", "posted", "INV/2026/12/00077", ""]); const beda = await tanya(F, "faktur", "SO-7", ["SO-7"]); assert.match(beda.peringatan.join(" "), /belum memuatnya\. Jangan kirim ulang/);
    await pool.query(O, ["UJI:SO-8", "unknown", "", "timeout"]); assert.match((await tanya(F, "faktur", "SO-8", ["SO-8"])).kalimat[0], /belum pasti masuk Accurate\. Jangan kirim ulang/);
    const sales = await tanya(A, "faktur", "SO-8", ["SO-8"]); assert.equal(sales.status, "tidak_tahu"); assert.doesNotMatch(JSON.stringify(sales), /timeout|antrean/i, "tanpa order.view antreannya tidak disebut");
    const antre = await tanya(F, "antrean", "antrean"); assert.match(antre.kalimat[0], /^1 faktur belum masuk/); assert.deepEqual(antre.tabel!.baris.map((b) => b[1]), ["1"]);
});
test("PG pengajuan OFF: SPV hanya melihat buatannya; barang dibaca menurut cabang akun", { skip }, async () => {
    const off = (id: string, no: string, oleh: string) => pool.query(`INSERT INTO off_batch (id, no_pengajuan, gelombang, principle_code, principle_name, bulan, tahun, supervisor_name, total_nominal, status, sm_status, claim_status, om_status, finance_status, final_status, locked, pdf_status, receipt_pdf_status, refund_status, created_by, updated_at, created_at)
        VALUES ($1, $2, '1', 'UJI', 'PRINSIPAL UJI', '12', '2026', 'x', 1, 'Submitted to SM', 'Waiting Review', '-', '-', '-', '-', false, '-', '-', '-', $3, now(), now())`, [id, no, oleh]);
    await off("1", "OFF-001", "a1"); await off("2", "OFF-002", "b1");
    const spv = { ...akun("a1", "SPV", "off_program_control.view"), role: "supervisor" }, sm = { ...akun("b1", "SM", "off_program_control.view", "off_program_control.sm_approve"), role: "manager" };
    assert.match((await tanya(spv, "pengajuan_off", "pengajuan")).kalimat[0], /^1 pengajuan OFF buatan Anda/); assert.equal((await tanya(spv, "pengajuan_off", "OFF-002", ["OFF-002"])).status, "tidak_tahu");
    const semua = await tanya(sm, "pengajuan_off", "pengajuan"); assert.match(semua.kalimat[0], /^2 pengajuan OFF masih/); assert.deepEqual(semua.cakupan, ["off:semua"]);
    assert.deepEqual((await k.tugasSaya(sm, KINI)).tugas.map((t) => [t.jenis, t.jumlah]), [["Pengajuan OFF menunggu SM", 2]]);
    const barang = await tanya(akun("a1", "Sales", "websales.create"), "barang", "stok sabun"); assert.equal(barang.status, "ditolak"); assert.match(barang.kalimat[0], /belum terhubung/);
});
test("PG pekerjaan saya: sumber yang gagal disebut belum terbaca, yang lain tetap tampil", { skip }, async () => {
    const F = akun("a1", "Fakturist", "order.view", "pelunasan.kirim"); // skema uji ini tidak punya tabel catatan pelunasan
    await pool.query("INSERT INTO invoice_outbox (order_id, customer_no, order_date, state, payload, queued_by, accurate_db_id, accurate_id, accurate_number, attempts, last_error, created_at, updated_at) VALUES ('UJI:1', 'C', '2026-12-22', 'rejected', '{}', 'u', '1', '', '', 1, 'x', now(), now())");
    const t = await k.tugasSaya(F, KINI); assert.deepEqual([t.tugas.map((x) => x.jenis), t.gagal], [["Faktur ditolak Accurate"], ["Pelunasan"]]);
    const h = await tanya(F, "tugas", "tugas saya"); assert.match(h.peringatan[0], /Pelunasan belum terbaca, jadi belum dihitung/);
});
test("PG API: percakapan sementara tidak tersimpan, isian dijaga, pertanyaan panjang ditolak", { skip }, async () => {
    const minta = async (f: (r: Request) => Promise<Response>, q = "", isi?: unknown) => { const r = await f(new Request(`http://localhost/api/super-ai${q}`, { headers: { host: "localhost", "content-type": "application/json" }, ...(isi ? { method: "POST", body: JSON.stringify(isi) } : {}) })); return { status: r.status, body: await r.json() }; };
    const s = await minta(rute.POST, "", { teks: "apa itu JKS", halaman: "/", sementara: true }); assert.equal(s.status, 200, JSON.stringify(s.body)); assert.deepEqual([s.body.jawaban.status, s.body.percakapanId, await jumlah("super_ai_pesan")], ["jawab", null, 0]);
    const n = await minta(rute.POST, "", { teks: "apa itu JKS", halaman: "/" }); assert.equal(await jumlah("super_ai_pesan"), 2);
    assert.equal((await minta(rute.GET, `?percakapan=${n.body.percakapanId}`)).body.pesan.length, 2); assert.deepEqual([(await minta(rute.GET, `?percakapan=${randomUUID()}`)).status, (await minta(rute.GET, "?percakapan=x")).status], [404, 404]);
    for (const isi of [{ teks: "a" }, { teks: "x".repeat(501) }, { teks: 5 }]) assert.equal((await minta(rute.POST, "", isi)).status, 400);
    assert.equal((await minta(kelola.POST, "/kelola", { fitur: "saran", aktif: false })).status, 200); assert.equal((await minta(kelola.GET, "/kelola")).body.setelan.fitur.saran, false);
    assert.equal((await minta(rute.GET)).body.ai, false);
    // Layar membaca lewat `baca`, yang menganggap jawaban tanpa ok: true sebagai galat.
    for (const [f, q] of [[rute.GET, ""], [rute.GET, "?tanda=1"], [rute.GET, `?percakapan=${n.body.percakapanId}`], [kelola.GET, "/kelola"], [panduan.GET, "/panduan"], [umpan.GET, "/umpan"]] as const) assert.equal((await minta(f, q)).body.ok, true, q);
});
test("PG pencapaian: Sales mendapat angkanya sendiri, temuan dan sebabnya hanya untuk SPV ke atas", { skip }, async () => {
    await pool.query(`INSERT INTO sales_profile (id, user_id, sales_code, sales_name, principle, branch, channel, sumber_order, spv_name, accurate_linked, created_at, updated_at) VALUES ('pk1', 'a1', 'S-UJI', 'SALES UJI', 'CUSSONS', 'CUSSONS', 'GT', 'accapi', 'SPV UJI', true, now(), now())`);
    await pool.query(`INSERT INTO branch (id, name, default_branch, suspended) VALUES (901, 'CUSSONS', false, false); INSERT INTO accurate_employee (id, number, name, branch_id, salesman, suspended) VALUES (901, 'S-UJI', 'SALES UJI', 901, true, false)`);
    const sales = akun("a1", "Sales", "form_kontrol.view"), spv: Akun = { ...akun("s1", "SPV", "form_kontrol.view"), nama: "SPV UJI", role: "spv" };
    const s = await tanya(sales, "kinerja", "Pencapaian saya bulan ini"), p = await tanya(spv, "kinerja", "Pencapaian S-UJI bulan ini");
    assert.deepEqual([s.cakupan, p.cakupan], [["S-UJI"], ["S-UJI"]]); assert.equal(s.kalimat[0], p.kalimat[0]); assert.deepEqual(s.tabel, p.tabel);
    assert.deepEqual([s.kalimat.length, s.fakta, p.kalimat.length, Boolean(p.fakta)], [1, undefined, 2, true]);
});
test("PG kerja harian: hitungan per toko, jadwal, dan cakupan; jadwal yang diganti hari itu tidak dinilai", { skip }, async () => {
    // KINI = Rabu 23 Des 2026 10.00 WITA. Tabel kerja harian hanya diisi uji ini dan uji cari toko, jadi dibersihkan di sini.
    const isi = async (ubahJks = "2026-12-01") => {
        await pool.query("TRUNCATE sales_profile, jks_master, ao_control_daily, kunjungan_luar_rute, rencana_kunjungan_hari, kalender_kerja");
        await pool.query(`INSERT INTO sales_profile (id, user_id, sales_code, sales_name, principle, branch, channel, sumber_order, spv_name, accurate_linked, created_at, updated_at) SELECT 'kh' || n, CASE WHEN n = 1 THEN 'a1' ELSE 'kosong' || n END, 'S-KH' || n, 'SALES KH' || n, 'PRINCIPLE A', 'CABANG', 'GT', 'accapi', CASE WHEN n = 3 THEN 'SPV LAIN' ELSE 'SPV UJI' END, false, now(), now() FROM generate_series(1, 3) n`);
        // Tiap Sales 5 toko setiap Rabu dan 1 toko Kamis; nama toko pertama dipakai uji cari toko.
        await pool.query(`INSERT INTO jks_master (id, sales_code, sales_name, cust_code, cust_name, hari_kunjungan, minggu_pattern, principle, channel, visit_frequency, is_active, created_at, updated_at) SELECT 'j' || s || t, 'S-KH' || s, 'SALES KH' || s, 'C-T' || s || t, CASE t WHEN 1 THEN 'SINAR JAYA ' || s || ', UD' WHEN 2 THEN 'NOOR JAYA ' || s ELSE 'TOKO UJI ' || s || t END, CASE WHEN t = 6 THEN 'Kamis' ELSE 'Selasa, Rabu' END, 'all', 'PRINCIPLE A', 'GT', 1, true, now(), $1::timestamp FROM generate_series(1, 3) s, generate_series(1, 6) t`, [ubahJks]);
        const ao = (id: string, sales: number, toko: string, tgl: string, x: Record<string, unknown> = {}) => { const k = { id, sales_code: `S-KH${sales}`, cust_code: toko, principle: "PRINCIPLE A", date: tgl, period_month: 12, period_year: 2026, status: "ordered", checkin_at: `${tgl} 01:00:00`, checkout_at: `${tgl} 01:10:00`, created_at: tgl, updated_at: tgl, auto_matched: false, source: "manual", ...x }; return pool.query(`INSERT INTO ao_control_daily (${Object.keys(k).join(", ")}) VALUES (${Object.keys(k).map((_, i) => `$${i + 1}`).join(", ")})`, Object.values(k)); };
        await ao("v1", 1, "C-T11", "2026-12-23", { tagih_status: "tertagih", tagih_nominal: 250000 }); await ao("v1b", 1, "C-T11", "2026-12-23", { principle: "PRINCIPLE B", status: "not_visited" }); // principal kedua di toko yang sama = kunjungan yang sama
        await ao("v2", 1, "C-T12", "2026-12-23", { status: "not_order", no_order_reason_code: "R01", checkout_at: "2026-12-23 01:02:00", tagih_status: "tidak_tertagih", tagih_alasan: "JANJI_BAYAR" }); await ao("v3", 1, "C-LUAR", "2026-12-23", { status: "not_visited", checkout_at: null });
        await pool.query(`INSERT INTO kunjungan_luar_rute (id, sales_code, principle, tanggal, cust_code, cust_name, dibuat_oleh, dibuat_pada, konfirmasi) VALUES ('l1', 'S-KH1', 'PRINCIPLE A', '2026-12-23', 'C-LUAR', 'TOKO LUAR', 'a1', now(), 'menunggu')`);
        await ao("v4", 3, "C-T31", "2026-12-23"); await ao("v5", 2, "C-T21", "2026-12-22"); await ao("v6", 1, "C-T13", "2026-12-23", { status: "priority", checkin_at: null, checkout_at: null }); // bintang tanpa check-in bukan kunjungan
        await pool.query(`INSERT INTO rencana_kunjungan_hari (tanggal, sales_code, principle, toko, terjadwal, target) SELECT '2026-12-22', 'S-KH' || n, 'PRINCIPLE A', 6, 5, 0 FROM generate_series(1, 3) n`);
    };
    const sales = akun("a1", "Sales", "form_kontrol.view"), spv: Akun = { ...akun("s1", "SPV", "form_kontrol.view"), nama: "SPV UJI", role: "spv" }, admin1: Akun = { ...akun("m1", "Admin", "form_kontrol.view"), role: "admin" };
    await isi();
    const p = await tanya(spv, "kegiatan", "Analisa hasil kerja sales selama 2 hari ini");
    assert.deepEqual(p.tabel!.baris, [["22 Des 2026", "1 dari 2", "1", "1 dari 10 (10%)", "1 (100%)", "Rp 0"], ["23 Des 2026", "1 dari 2", "3", "2 dari 10 (20%)", "1 (33%)", "Rp 250.000"]]);
    assert.deepEqual([p.cakupan, p.peringatan], [["S-KH1", "S-KH2"], []]); assert.match(p.kalimat[1], /^1 Sales belum check-in hari ini\./); assert.equal(await k.masihBerhak(sales, p), false, "jawaban tim tidak terbuka untuk Sales");
    assert.deepEqual((await tanya(spv, "kegiatan", "siapa yang belum check in")).tabel!.baris, [["SALES KH2 (S-KH2)", "SPV UJI", "5"]]);
    const s = await tanya(sales, "kegiatan", "hasil kerja saya hari ini"); assert.deepEqual([s.cakupan, s.tabel!.baris], [["S-KH1"], [["23 Des 2026", "3", "2 dari 5 (40%)", "1 (33%)", "Rp 250.000"]]]);
    const a = await tanya(admin1, "kegiatan", "hasil kerja sales hari ini"); assert.deepEqual(a.cakupan, ["*"]); assert.match(a.kalimat[0], /2 dari 3 Sales check-in, 4 kunjungan, dan 2 di antaranya order/);
    const satu = await tanya(admin1, "kegiatan", "hasil kerja S-KH3 hari ini"); assert.deepEqual(satu.cakupan, ["S-KH3"]); assert.match(satu.kalimat[0], /\(SALES KH3, S-KH3\): 1 kunjungan/);
    assert.match((await tanya(spv, "rute", "kunjungan hari ini")).kalimat[0], /1 dari 2 Sales check-in/, "atasan tanpa rute sendiri mendapat kunjungan timnya");
    // Jadwal diimpor 22 Des 17.30 WITA: rencana 22 Des yang tercatat malamnya sudah jadwal baru. Impor sebelum 08.00 WITA masih jadwal hari itu.
    await isi("2026-12-22 09:30:00"); const g = await tanya(spv, "kegiatan", "hasil kerja sales 2 hari ini"); assert.deepEqual(g.tabel!.baris.map((b) => b[3]), ["Tidak dihitung", "2 dari 10 (20%)"]); assert.match(g.peringatan[0], /Jadwal 22 Des 2026 diganti/);
    await isi("2026-12-21 23:00:00"); assert.equal((await tanya(spv, "kegiatan", "hasil kerja sales kemarin")).tabel!.baris[0][3], "1 dari 10 (10%)");
    await pool.query(`INSERT INTO kalender_kerja (tanggal, principle, kerja, keterangan, dibuat_oleh) VALUES ('2026-12-23', '', false, 'Libur uji', 'uji')`); assert.match((await tanya(spv, "kegiatan", "siapa yang belum check in")).kalimat[0], /tidak ada jadwal kunjungan/);
});
test("PG cari toko: hanya jadwal sendiri, kata pendek harus utuh, dan kunjungannya bisa dibuka bila ada di rute", { skip }, async () => {
    const sales = akun("a1", "Sales", "form_kontrol.view"), spv: Akun = { ...akun("s1", "SPV", "form_kontrol.view"), nama: "SPV UJI", role: "spv" }; // data dari uji kerja harian di atas
    const satu = await tanya(sales, "toko", "ud sinar jaya"); assert.match(satu.kalimat[0], /^SINAR JAYA 1, UD \(C-T11\) sudah selesai dikunjungi hari ini\.$/); assert.equal(satu.tautan[0].href, "/form-kontrol/visit/C-T11?salesCode=S-KH1&principle=PRINCIPLE+A&date=2026-12-23"); assert.deepEqual(satu.cakupan, ["S-KH1"]);
    const banyak = await tanya(sales, "toko", "jaya"); assert.deepEqual([banyak.status, banyak.kandidat!.map((x) => x.tanya)], ["pilih", ["Cari toko C-T12", "Cari toko C-T11"]]); assert.match((await tanya(sales, "toko", "Cari toko C-T12")).kalimat[0], /^NOOR JAYA 1 \(C-T12\) sudah selesai/);
    const lain = await tanya(sales, "toko", "toko uji 16"); assert.match(lain.kalimat[0], /tidak ada di rute hari ini\. Jadwalnya Kamis, setiap minggu\.$/); assert.match(lain.kalimat[1], /Tambah toko luar rute/); assert.equal(lain.tautan.length, 1);
    for (const x of ["noo", "sinar jaya 2", "100%", "a_b' OR 1=1"]) assert.equal((await tanya(sales, "toko", x)).status, "tidak_tahu", x);
    assert.equal((await tanya(sales, "toko", "Cari toko di jadwal saya")).status, "pilih");
    const t = await tanya(spv, "toko", "sinar jaya 2"); assert.deepEqual([t.kalimat, t.tabel!.baris], [["SINAR JAYA 2, UD (C-T21) ada di jadwal 1 Sales."], [["SALES KH2 (S-KH2)", "PRINCIPLE A", "Selasa, Rabu, setiap minggu"]]]);
    assert.equal((await tanya(spv, "toko", "sinar jaya 3")).status, "tidak_tahu", "toko tim lain tidak terlihat");
});
test("PG laporan jawaban: isi jawaban tertutup bagi pemeriksa tanpa izin datanya", { skip }, async () => {
    await d.kirimUmpan(A, { nilai: "keliru", keahlian: "faktur", pertanyaan: "INV-1 lunas?", jawaban: "RAHASIA Rp 150.000", catatan: "Sudah dibayar" });
    const [lihat] = await d.daftarUmpan(B), [tutup] = await d.daftarUmpan(akun("c1", "Panduan", "super_ai.panduan"));
    assert.match(lihat.jawaban, /RAHASIA/); assert.match(tutup.jawaban, /di luar izin/); assert.doesNotMatch(JSON.stringify(tutup), /RAHASIA/); assert.equal(tutup.catatan, "Sudah dibayar");
});
