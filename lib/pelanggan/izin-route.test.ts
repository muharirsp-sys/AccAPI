/* Izin dan isian route Pelanggan 360 (P1.6) tanpa basis data: sesi dan grup ditiru; penolakan harus terjadi sebelum menyentuh data. Cakupan divisi diuji di pelanggan-pg.test.ts. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

import { auth } from "../auth.ts";
import { db } from "../db.ts";
import { GET, POST } from "../../app/api/pelanggan/route.ts";

let izin: string[] | null = [];
const LARANG = ["transaction", "insert", "update", "delete", "execute"] as const, bypass = process.env.LOCAL_AUTH_BYPASS;
before(() => {
    delete process.env.LOCAL_AUTH_BYPASS;
    Object.defineProperty(auth.api, "getSession", { configurable: true, value: async () => (izin ? { user: { id: "u-uji", name: "CONTOH", role: "staff" }, session: { id: "s" } } : null) });
    Object.defineProperty(db, "select", { configurable: true, value: () => ({ from: () => ({ leftJoin: () => ({ where: async () => (izin ?? []).map((key) => ({ groupId: "g", key })) }) }) }) });
    for (const k of LARANG) Object.defineProperty(db, k, { configurable: true, value: () => { throw new Error("DB tidak boleh tersentuh di uji izin"); } });
});
after(() => {
    if (bypass !== undefined) process.env.LOCAL_AUTH_BYPASS = bypass;
    delete (auth.api as unknown as Record<string, unknown>).getSession; for (const k of ["select", ...LARANG]) delete (db as unknown as Record<string, unknown>)[k];
});
const kirim = async (b: unknown) => (await POST(new Request("http://app.test/api/pelanggan", { method: "POST", body: JSON.stringify(b) }))).status;
const ambil = async (q: string) => (await GET(new Request(`http://app.test/api/pelanggan?${q}`))).status;

test("tanpa login 401; tanpa izin Pelanggan 360 ditolak 403", async () => {
    izin = null; assert.deepEqual([await ambil("q=toko"), await kirim({ aksi: "grup_cocok", jumlah: 1 })], [401, 401]);
    izin = ["order.view", "report.view"]; for (const q of ["", "q=toko", "no=C-1", "daftar=ALFA", "grup=1", "hasil=1", "principal=1"]) assert.equal(await ambil(q), 403, q);
    assert.equal(await kirim({ aksi: "catatan_tambah", no: "C-1" }), 403);
});
test("kelompok toko hanya untuk petugas pengesah; hasil peluang hanya untuk izin semua divisi", async () => {
    izin = ["pelanggan.lihat", "pelanggan.semua_divisi"]; assert.equal(await ambil("grup=1"), 403);
    for (const aksi of ["grup_cocok", "grup_putus"]) assert.equal(await kirim({ aksi, jumlah: 1, keputusan: "satu_toko", toko: [] }), 403, aksi);
    izin = ["pelanggan.lihat", "pelanggan.sahkan_toko"]; assert.equal(await ambil("hasil=1"), 403);
});
test("isian ngawur ditolak 400; galat data dijawab 500 tanpa rincian", async () => {
    izin = ["pelanggan.semua_divisi", "pelanggan.sahkan_toko"];
    for (const b of [null, [], {}, { aksi: "toString" }, { aksi: "__proto__" }, { aksi: "hapus" }]) assert.equal(await kirim(b), 400);
    assert.equal(await kirim({ aksi: "peluang_usul", no: "C-1", principle: "ALFA", alasan: "hubungi 0812 3456 7890" }), 400, "nomor pribadi di alasan ditolak sebelum menyentuh data");
    const asli = console.error; console.error = () => {};
    const res = await GET(new Request("http://app.test/api/pelanggan?q=toko")).finally(() => { console.error = asli; });
    assert.deepEqual([res.status, JSON.stringify(await res.json()).includes("tersentuh")], [500, false]);
});
