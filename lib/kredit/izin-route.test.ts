/* Izin dan isian /api/kredit tanpa basis data: sesi dan grup ditiru; penolakan harus terjadi sebelum menyentuh data atau server lain. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

import { auth } from "../auth.ts";
import { db } from "../db.ts";
import { GET, POST } from "../../app/api/kredit/route.ts";
import { GET as BUKTI } from "../../app/api/kredit/bukti/route.ts";

let izin: string[] | null = [], keluar = 0;
const LARANG = ["transaction", "insert", "update", "delete"] as const, fetchAsli = globalThis.fetch, bypass = process.env.LOCAL_AUTH_BYPASS, U = "http://app.test/api/kredit";
before(() => {
    delete process.env.LOCAL_AUTH_BYPASS;
    Object.defineProperty(auth.api, "getSession", { configurable: true, value: async () => (izin ? { user: { id: "u-uji", name: "CONTOH", role: "staff" }, session: { id: "s" } } : null) });
    Object.defineProperty(db, "select", { configurable: true, value: () => ({ from: () => ({ leftJoin: () => ({ where: async () => (izin ?? []).map((key) => ({ groupId: "g", key })) }) }) }) });
    for (const k of LARANG) Object.defineProperty(db, k, { configurable: true, value: () => { throw new Error("DB tidak boleh tersentuh di uji izin"); } });
    Object.defineProperty(db, "execute", { configurable: true, value: async () => ({ rows: [] }) });
    globalThis.fetch = (async () => { keluar++; throw new Error("tidak boleh keluar"); }) as typeof fetch;
});
after(() => {
    globalThis.fetch = fetchAsli; if (bypass !== undefined) process.env.LOCAL_AUTH_BYPASS = bypass;
    delete (auth.api as unknown as Record<string, unknown>).getSession; for (const k of ["select", "execute", ...LARANG]) delete (db as unknown as Record<string, unknown>)[k];
});
const kirim = async (b: unknown) => (await POST(new Request(U, { method: "POST", body: JSON.stringify(b) }))).status, baca = async (q: string) => (await GET(new Request(`${U}?${q}`))).status;
const isi = { aksi: "ajukan", sebab: "sudah_bayar", catatan: "keterangan cukup", buktiRef: "TRF-1", buktiNominal: 1000, buktiTanggal: "2026-01-02", customerNo: "C-1" };

test("tanpa login 401; akun tanpa kaitan kredit 403", async () => {
    izin = null; assert.deepEqual([await kirim({ aksi: "ajukan" }), await baca("bagian=pengajuan"), (await BUKTI(new Request(`${U}/bukti?id=1`))).status], [401, 401, 401]);
    izin = ["faktur.view"]; assert.deepEqual([await kirim({ aksi: "ajukan" }), await baca("bagian=pengajuan")], [403, 403]);
});
test("piutang principal lain hanya Credit Control; Admin Order hanya tanda risiko; Sales tidak keduanya", async () => {
    const RINCI = ["bagian=order", "bagian=toko", "bagian=rinci&no=C-1", "bagian=pengecualian"], TANDA = ["bagian=antre", "bagian=cek&ref=a&no=C-1"];
    for (const punya of [["order.view", "order.edit"], ["websales.create"], ["kasir.catat", "pelunasan.kirim"], ["kredit.periksa_bukti"]]) { izin = punya; for (const b of RINCI) assert.equal(await baca(b), 403, `${punya} ${b}`); }
    izin = ["websales.create"]; for (const b of TANDA) assert.equal(await baca(b), 403, b);
    for (const punya of [["kredit.lihat"], ["kredit.putus"]]) { izin = punya; assert.equal(await baca("bagian=toko"), 200, String(punya)); }
});
test("meneruskan hanya Credit Control; mengajukan hanya Sales, Admin Order, dan Credit Control", async () => {
    for (const punya of [["order.edit"], ["kredit.lihat"], ["kredit.periksa_bukti"]]) { izin = punya; assert.equal(await kirim({ aksi: "teruskan", orderRef: "A:1" }), 403, String(punya)); }
    for (const punya of [["kasir.catat"], ["kredit.periksa_bukti"], ["order.view"]]) { izin = punya; assert.equal(await kirim(isi), 403, String(punya)); }
});
test("isian ngawur ditolak 400 atau 413, dan tidak ada panggilan keluar", async () => {
    izin = ["kredit.putus"];
    for (const b of [null, [], {}, { aksi: "toString" }, { ...isi, sebab: "__proto__" }, { ...isi, buktiNominal: "1000" }, { ...isi, buktiTanggal: "2999-01-01" }, { ...isi, catatan: "x" }, { ...isi, sebab: "lintas" }]) assert.equal(await kirim(b), 400, JSON.stringify(b));
    for (const q of ["", "bagian=constructor", "bagian=satu&id=0", "bagian=satu&id=abc"]) assert.equal(await baca(q), 400, q);
    const fd = new FormData(); fd.set("data", JSON.stringify(isi)); fd.set("bukti", new File(["bukan gambar"], "a.jpg", { type: "image/jpeg" }));
    assert.equal((await POST(new Request(U, { method: "POST", body: fd }))).status, 400, "isi berkas diperiksa, bukan namanya");
    assert.equal((await POST(new Request(U, { method: "POST", body: new Uint8Array(12 * 1024 * 1024) }))).status, 413);
    assert.equal((await BUKTI(new Request(`${U}/bukti?id=../x`))).status, 404); assert.equal(keluar, 0);
});
