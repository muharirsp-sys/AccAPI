/**
 * Tujuan: Konsol — satu baris tidak pernah dikirim dua kali bila Accurate sudah menyimpannya, dan jumlah "terkirim" hanya baris yang tersimpan.
 *   Memakai accurateFetch ASLI dengan jawaban /api/proxy tiruan. Dulu amplop s:false berisi campuran = semua baris dikirim ulang, dan
 *   amplop s:true berisi satu penolakan = "2 data terkirim" tanpa log galat.
 * Caller: npm test (tsx --test). Side Effects: mengganti sementara globalThis.window dan globalThis.fetch.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { kirimMassal } from "../app/(dashboard)/api-wrapper/kirim-massal.ts";

const g = globalThis as { window?: unknown; fetch: unknown };
const asli = { window: g.window, fetch: g.fetch };
afterEach(() => { g.window = asli.window; g.fetch = asli.fetch; });

const ok = (id: number) => ({ s: true, d: "Berhasil", r: { id, number: `DOK/${id}` } });
const tolak = (d = "Kuantitas melebihi stok") => ({ s: false, d: [d] });

async function jalan(jumlah: number, jawab: (baris: number[], ke: number) => unknown, status = 200) {
    const kiriman: number[][] = [];
    g.window = {};
    g.fetch = async (_url: string, o: { body: string }) => {
        const baris = (JSON.parse(o.body).payload as Array<{ no: number }>).map((r) => r.no);
        kiriman.push(baris);
        const isi = jawab(baris, kiriman.length);
        return { ok: status < 400, status, json: async () => isi };
    };
    const rows = Array.from({ length: jumlah }, (_, i) => ({ no: i + 1 }));
    const diam = console.error;
    console.error = () => {};
    const { hasil, dihentikan } = await kirimMassal(rows, { path: "/api/purchase-return/bulk-save.do", method: "POST" }, () => {}).finally(() => { console.error = diam; });
    return { kiriman, status: hasil.map((h) => h.status), pesan: hasil.map((h) => h.pesan), dihentikan };
}

test("amplop menolak berisi campuran: hanya baris yang ditolak yang dikirim ulang, baris yang tersimpan tidak", async () => {
    const r = await jalan(3, (baris, ke) => ke === 1 ? { s: false, d: [ok(1), tolak(), ok(3)] } : { s: true, d: [ok(baris[0])] });
    assert.deepEqual(r.kiriman, [[1, 2, 3], [2]]);
    assert.deepEqual(r.status, ["masuk", "masuk", "masuk"]);
});

test("satu baris tidak jelas nasibnya (s:true tanpa dokumen): paket tidak dikirim ulang sama sekali", async () => {
    const r = await jalan(3, () => ({ s: false, d: [ok(1), tolak(), { s: true, d: "?" }] }));
    assert.deepEqual(r.kiriman, [[1, 2, 3]]);
    assert.deepEqual(r.status, ["masuk", "ditolak", "tidak_pasti"]);
});

test("jumlah jawaban tidak sama dengan jumlah baris dan ada yang tersimpan: semua tidak pasti, tidak dikirim ulang", async () => {
    const r = await jalan(3, () => ({ s: false, d: [ok(1), tolak()] }));
    assert.deepEqual([r.kiriman.length, r.status], [1, ["tidak_pasti", "tidak_pasti", "tidak_pasti"]]);
    // Hanya baris yang gagal yang disebut: tiga baris lain bisa saja sudah tersimpan, jadi tidak ada yang dikirim ulang.
    const g = await jalan(5, () => ({ s: false, d: [tolak(), tolak()] }));
    assert.deepEqual([g.kiriman.length, new Set(g.status)], [1, new Set(["tidak_pasti"])]);
});

for (const [nama, bentuk] of [["amplop s:true", (d: unknown[]) => ({ s: true, d })], ["array", (d: unknown[]) => d]] as const) {
    test(`${nama} dengan satu baris ditolak: hanya baris tersimpan yang dihitung, tidak ada kirim ulang`, async () => {
        const r = await jalan(2, () => bentuk([ok(1), tolak()]));
        assert.deepEqual([r.kiriman, r.status, r.pesan[1]], [[[1, 2]], ["masuk", "ditolak"], "Kuantitas melebihi stok"]);
    });
}

test("seluruh paket ditolak dengan satu pesan: dikirim ulang per baris (perilaku lama), alasan per baris tercatat", async () => {
    const r = await jalan(3, (baris, ke) => ke === 1 ? { s: false, d: ["Barang tidak ditemukan"] } : baris[0] === 2 ? { s: false, d: [tolak("Barang X tidak ditemukan")] } : { s: true, d: [ok(baris[0])] });
    assert.deepEqual(r.kiriman, [[1, 2, 3], [1], [2], [3]]);
    assert.deepEqual([r.status, r.pesan[1]], [["masuk", "ditolak", "masuk"], "Barang X tidak ditemukan"]);
});

test("sukses tanpa hasil per baris: seluruh paket tersimpan; satu baris yang ditolak tidak dikirim ulang", async () => {
    assert.deepEqual((await jalan(2, () => ({ s: true, d: ["Proses berhasil"] }))).status, ["masuk", "masuk"]);
    const satu = await jalan(1, () => ({ s: false, d: ["Tanggal salah"] }));
    assert.deepEqual([satu.kiriman.length, satu.status, satu.pesan], [1, ["ditolak"], ["Tanggal salah"]]);
});

test("tanpa jawaban Accurate (504): tidak pasti, tidak dikirim ulang; ditahan sebelum terkirim (403 sent:false): berhenti di tahap itu", async () => {
    const lama = await jalan(2, () => ({ error: "Gateway Timeout" }), 504);
    assert.deepEqual([lama.kiriman.length, lama.status], [1, ["tidak_pasti", "tidak_pasti"]]);
    const tahan = await jalan(150, () => ({ error: "Tidak ada izin.", sent: false }), 403);
    assert.deepEqual([tahan.kiriman.length, new Set(tahan.status), tahan.status.length], [1, new Set(["tidak_terkirim"]), 150]);
    assert.match(tahan.dihentikan, /Tahap 1 sampai 2 tidak terkirim/);
});
