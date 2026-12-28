/* Izin dan isian route Pusat Barang (P1.2) tanpa basis data: sesi dan grup ditiru; penolakan harus terjadi sebelum menyentuh data atau Accurate. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

import { auth } from "../auth.ts";
import { db } from "../db.ts";
import { GET, POST } from "../../app/api/pusat-barang/route.ts";
import * as katalog from "../../app/api/pusat-barang/katalog/route.ts";

let izin: string[] | null = [], keluar = 0;
const LARANG = ["transaction", "insert", "update", "delete", "execute"] as const, fetchAsli = globalThis.fetch, bypass = process.env.LOCAL_AUTH_BYPASS;
before(() => {
    delete process.env.LOCAL_AUTH_BYPASS;
    Object.defineProperty(auth.api, "getSession", { configurable: true, value: async () => (izin ? { user: { id: "u-uji", name: "CONTOH", role: "staff" }, session: { id: "s" } } : null) });
    Object.defineProperty(db, "select", { configurable: true, value: () => ({ from: () => ({ leftJoin: () => ({ where: async () => (izin ?? []).map((key) => ({ groupId: "g", key })) }) }) }) });
    for (const k of LARANG) Object.defineProperty(db, k, { configurable: true, value: () => { throw new Error("DB tidak boleh tersentuh di uji izin"); } });
    globalThis.fetch = (async () => { keluar++; throw new Error("tidak boleh keluar"); }) as typeof fetch;
});
after(() => {
    globalThis.fetch = fetchAsli; if (bypass !== undefined) process.env.LOCAL_AUTH_BYPASS = bypass;
    delete (auth.api as unknown as Record<string, unknown>).getSession; for (const k of ["select", ...LARANG]) delete (db as unknown as Record<string, unknown>)[k];
});
const kirim = async (b: unknown) => (await POST(new Request("http://app.test/api/pusat-barang", { method: "POST", body: JSON.stringify(b) }))).status;

test("tanpa login 401; tanpa izin Pusat Barang 403", async () => {
    izin = null; assert.equal(await kirim({ aksi: "ganti_jalankan", id: 1 }), 401);
    izin = ["order.view"]; assert.equal(await kirim({ aksi: "ganti_jalankan", id: 1 }), 403);
    assert.equal((await GET(new Request("http://app.test/api/pusat-barang?bagian=ganti"))).status, 403);
});
test("tiap tindakan butuh izinnya sendiri; izin lain di modul ini tidak cukup", async () => {
    const perlu: [string, string][] = [["mapping_ganti", "sahkan"], ["mapping_hapus", "sahkan"], ["sementara_buat", "usul"], ["sementara_putus", "sahkan"], ["kemasan_buat", "usul"], ["kemasan_putus", "sahkan"], ["ganti_usul", "usul"], ["ganti_putus", "sahkan"],
        ["ganti_cek", "gudang"], ["ganti_jalankan", "ganti_nama"], ["ganti_periksa", "ganti_nama"], ["ganti_otomatis", "ganti_nama"], ["kelompok_putus", "relasi"], ["relasi_putus", "relasi"]];
    const semua = ["lihat", "usul", "sahkan", "relasi", "gudang", "ganti_nama"];
    for (const [aksi, butuh] of perlu) { izin = semua.filter((x) => x !== butuh).map((x) => `pusat_barang.${x}`); assert.equal(await kirim({ aksi, id: 1 }), 403, aksi); }
    izin = semua.filter((x) => x !== "relasi").map((x) => `pusat_barang.${x}`);
    assert.equal((await katalog.POST(new Request("http://app.test/api/pusat-barang/katalog", { method: "POST", body: new FormData() }))).status, 403);
});
test("isian ngawur ditolak 400, dan tidak ada panggilan keluar", async () => {
    izin = ["pusat_barang.lihat", "pusat_barang.relasi"];
    for (const b of [null, {}, { aksi: "toString" }, { aksi: "__proto__" }, { aksi: "hapus_semua" }]) assert.equal(await kirim(b), 400);
    for (const u of ["bagian=constructor", "keadaan=1;drop"]) assert.equal((await GET(new Request(`http://app.test/api/pusat-barang?${u}`))).status, 400, u);
    const f = new FormData(); f.append("file", new File(["bukan excel"], "x.xlsx"));
    for (const body of [new FormData(), f]) assert.equal((await katalog.POST(new Request("http://app.test/api/pusat-barang/katalog", { method: "POST", body }))).status, 400);
    assert.equal(keluar, 0);
});
