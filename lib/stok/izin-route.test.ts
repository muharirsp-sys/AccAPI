/* Izin dan isian /api/stok tanpa basis data: sesi dan grup ditiru; penolakan harus terjadi sebelum menyentuh data, FastAPI, atau Accurate. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

import { auth } from "../auth.ts";
import { db } from "../db.ts";
import { GET, POST } from "../../app/api/stok/route.ts";

let izin: string[] | null = [], keluar = 0;
const LARANG = ["transaction", "insert", "update", "delete"] as const, fetchAsli = globalThis.fetch, bypass = process.env.LOCAL_AUTH_BYPASS;
before(() => {
    delete process.env.LOCAL_AUTH_BYPASS;
    Object.defineProperty(auth.api, "getSession", { configurable: true, value: async () => (izin ? { user: { id: "u-uji", name: "CONTOH", role: "staff" }, session: { id: "s" } } : null) });
    Object.defineProperty(db, "select", { configurable: true, value: () => ({ from: () => ({ leftJoin: () => ({ where: async () => (izin ?? []).map((key) => ({ groupId: "g", key })) }) }) }) });
    for (const k of LARANG) Object.defineProperty(db, k, { configurable: true, value: () => { throw new Error("DB tidak boleh tersentuh di uji izin"); } });
    Object.defineProperty(db, "execute", { configurable: true, value: async () => ({ rows: [] }) }); // cakupan divisi: akun ini bukan Sales
    globalThis.fetch = (async () => { keluar++; throw new Error("tidak boleh keluar"); }) as typeof fetch;
});
after(() => {
    globalThis.fetch = fetchAsli; if (bypass !== undefined) process.env.LOCAL_AUTH_BYPASS = bypass;
    delete (auth.api as unknown as Record<string, unknown>).getSession; for (const k of ["select", "execute", ...LARANG]) delete (db as unknown as Record<string, unknown>)[k];
});
const kirim = async (b: unknown) => (await POST(new Request("http://app.test/api/stok", { method: "POST", body: JSON.stringify(b) }))).status;
const baca = async (q: string) => (await GET(new Request(`http://app.test/api/stok?${q}`))).status;

test("tanpa login 401; tanpa izin stok atau order 403", async () => {
    izin = null; assert.equal(await kirim({ aksi: "tahan" }), 401); assert.equal(await baca("bagian=barang"), 401);
    izin = ["faktur.view"]; assert.equal(await kirim({ aksi: "kurang_catat" }), 403); assert.equal(await baca("bagian=cek&kode=A"), 403);
});
test("menahan dan melepas butuh stok.atur; penjualan hilang dan SO lama butuh izin stok", async () => {
    for (const punya of [["stok.lihat"], ["order.view", "order.edit"]]) { izin = punya; for (const aksi of ["tahan", "tahan_lepas", "order_lepas", "order_hitung"]) assert.equal(await kirim({ aksi, id: 1 }), 403, `${punya} ${aksi}`); }
    izin = ["order.view", "order.edit"]; for (const b of ["hilang", "so_lama"]) assert.equal(await baca(`bagian=${b}`), 403, b);
});
test("isian ngawur ditolak 400, dan tidak ada panggilan keluar", async () => {
    izin = ["stok.atur"];
    for (const b of [null, {}, { aksi: "toString" }, { aksi: "tahan", jenis: "__proto__", alasan: "alasan panjang" }, { aksi: "tahan", jenis: "cadangan", alasan: "x" }, { aksi: "tahan", jenis: "cadangan", alasan: "alasan panjang", sampai: "2020-01-01" },
        { aksi: "tahan_lepas", id: 1, alasan: "" }, { aksi: "order_lepas", dokumen: "so:1", alasan: " " }, { aksi: "kurang_tutup", id: 1, status: "terbuka" }, { aksi: "kurang_tutup", id: 1, status: "batal", catatan: "x" },
        { aksi: "kurang_catat", kunci: "x", baris: [] }, { aksi: "kurang_catat", kunci: "kunci-12345", tanggal: "24/12/2026", baris: [{}] }]) assert.equal(await kirim(b), 400, JSON.stringify(b));
    for (const u of ["", "bagian=constructor", `bagian=cek&${Array.from({ length: 201 }, (_, i) => `kode=K${i}`).join("&")}`]) assert.equal(await baca(u), 400, u.slice(0, 30));
    assert.equal(keluar, 0);
});
