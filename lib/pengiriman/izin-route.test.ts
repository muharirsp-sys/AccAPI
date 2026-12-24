/* Izin dan isian route pengiriman, retur, dan status kirim untuk Sales tanpa basis data: sesi dan grup ditiru; penolakan harus terjadi sebelum menyentuh data. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

import { auth } from "../auth.ts";
import { db } from "../db.ts";
import * as kirimRoute from "../../app/api/pengiriman/route.ts";
import * as hasilRoute from "../../app/api/pengiriman/hasil/route.ts";
import * as cetakRoute from "../../app/api/pengiriman/cetak/route.ts";
import * as fotoRoute from "../../app/api/pengiriman/foto/[file]/route.ts";
import * as returRoute from "../../app/api/retur/route.ts";

let izin: string[] | null = [];
const LARANG = ["transaction", "insert", "update", "delete", "execute", "selectDistinct"] as const, bypass = process.env.LOCAL_AUTH_BYPASS;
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
const U = "http://app.test/api/";
const pos = async (r: { POST: (q: Request) => Promise<Response> }, jalur: string, b: unknown) => (await r.POST(new Request(U + jalur, { method: "POST", body: JSON.stringify(b) }))).status;
const ambil = async (r: { GET: (q: Request) => Promise<Response> }, jalur: string) => (await r.GET(new Request(U + jalur))).status;
const foto = async () => (await fotoRoute.GET(new Request(`${U}pengiriman/foto/a.jpg`), { params: Promise.resolve({ file: "a.jpg" }) })).status;
const laporan = async (data: unknown) => { const f = new FormData(); f.set("data", JSON.stringify(data)); return (await hasilRoute.POST(new Request(`${U}pengiriman/hasil`, { method: "POST", body: f }))).status; };

test("tanpa login 401 dan tanpa izin 403 di semua pintu", async () => {
    izin = null;
    assert.deepEqual([await ambil(kirimRoute, "pengiriman"), await pos(kirimRoute, "pengiriman", { aksi: "berangkat", id: 1 }), await laporan({}), await ambil(cetakRoute, "pengiriman/cetak?perjalanan=1"), await foto(), await ambil(returRoute, "retur"), await pos(returRoute, "retur", { aksi: "terbit" })], [401, 401, 401, 401, 401, 401, 401]);
    izin = ["order.view", "report.view"];
    for (const q of ["", "?jumlah=1", "?jalan=1", "?id=1", "?bagian=uang", "?bagian=tindak", "?bagian=susun", "?faktur=2026-12-24"]) assert.equal(await ambil(kirimRoute, `pengiriman${q}`), 403, q);
    assert.deepEqual([await ambil(returRoute, "retur"), await ambil(returRoute, "retur?telusur=x"), await pos(returRoute, "retur", { aksi: "terbit", retur: ["x"] }), await ambil(cetakRoute, "pengiriman/cetak?srb=1"), await ambil(cetakRoute, "pengiriman/cetak?perjalanan=1")], [403, 403, 403, 404, 404]);
});
test("tiap tindakan hanya oleh bagiannya: driver, gudang, Kasir, Incaso, dan pelihat saja", async () => {
    const TINDAKAN = ["kendaraan", "simpan", "muat", "keluarkan", "cod", "srb", "batalkan", "batal_hasil", "isi_terima", "tutup", "tindak", "terima_gudang", "terima_kasir", "terima_incaso"];
    const boleh = async (kunci: string) => { izin = [kunci]; const r: string[] = []; const asli = console.error; console.error = () => {}; try { for (const aksi of TINDAKAN) if (await pos(kirimRoute, "pengiriman", { aksi, id: 1, nota: [1], alasan: "alasan yang cukup" }) !== 403) r.push(aksi); } finally { console.error = asli; } return r; };
    assert.deepEqual(await boleh("pengiriman.lihat"), []);
    assert.deepEqual(await boleh("pengiriman.driver"), []);
    assert.deepEqual(await boleh("pengiriman.gudang"), ["terima_gudang"]);
    assert.deepEqual(await boleh("kasir.catat"), ["terima_kasir"]);
    assert.deepEqual(await boleh("pelunasan.kirim"), ["terima_incaso"]);
    assert.deepEqual((await boleh("pengiriman.atur")).filter((x) => x.startsWith("terima_k") || x === "terima_incaso"), [], "penyusun tidak menerima uang atau nota atas nama Kasir dan Incaso");
});
test("Kasir dan Incaso tidak membuka rincian perjalanan; hanya penyusun yang membaca daftar faktur", async () => {
    izin = ["kasir.catat", "pelunasan.kirim"];
    for (const q of ["?id=1", "?bagian=tindak", "?bagian=susun", "?faktur=ulang", "?jalan=1"]) assert.equal(await ambil(kirimRoute, `pengiriman${q}`), 403, q);
    izin = ["pengiriman.lihat", "pengiriman.gudang"];
    for (const q of ["?bagian=susun", "?faktur=2026-12-24"]) assert.equal(await ambil(kirimRoute, `pengiriman${q}`), 403, q);
});
test("isian ngawur ditolak sebelum menyentuh data; galat data tidak membocorkan rincian", async () => {
    izin = ["pengiriman.atur", "pengiriman.gudang", "pengiriman.driver", "form_kontrol.manage"];
    for (const b of [null, {}, { aksi: "__proto__" }, { aksi: "toString" }, { aksi: "hapus" }]) assert.equal(await pos(kirimRoute, "pengiriman", b), 400);
    assert.equal(await ambil(kirimRoute, "pengiriman?faktur=24-12-2026"), 400);
    assert.deepEqual([await laporan({}), await laporan({ jenis: "nota", kiriman: "x" }), await laporan({ jenis: "srb", kiriman: "00000000-0000", srbId: 1, baris: [] })], [400, 400, 400]);
    const asli = console.error; console.error = () => {};
    const res = await kirimRoute.GET(new Request(`${U}pengiriman`)).finally(() => { console.error = asli; });
    assert.deepEqual([res.status, JSON.stringify(await res.json()).includes("tersentuh")], [500, false]);
});
