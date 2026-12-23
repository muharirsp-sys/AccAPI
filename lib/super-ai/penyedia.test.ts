// Pintu penyedia AI: sakelar, kuota, batas akun, isi keluar, layanan putus, dan pencatatan token. Layanan tiruan, tanpa jaringan.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BATAS, panggil, type CatatanPakai, type Pintu } from "./penyedia";

const P = { fitur: "asisten", keahlian: "tanya", pemakai: { id: "u1", peran: "Sales" }, sistem: "s", isi: '{"a":1}', rahasia: [], baca: (t: string) => (t.startsWith("ya") ? t : null) } as const;
function alat(tahan: Awaited<ReturnType<Pintu["tahan"]>> | Error = null, jawab: () => Promise<Response> | Response = () => new Response(JSON.stringify({ choices: [{ message: { content: "ya" } }], usage: { prompt_tokens: 120, completion_tokens: 30 } }))) {
    const catatan: CatatanPakai[] = [], kirim: string[] = [];
    return { catatan, kirim, l: { kunci: "k", pintu: { tahan: async () => { if (tahan instanceof Error) throw tahan; return tahan; }, catat: async (c: CatatanPakai) => { catatan.push(c); } }, ambil: (async (_u: string, o: RequestInit) => { kirim.push(String(o.body)); return jawab(); }) as unknown as typeof fetch } };
}
test("berhasil: jawaban dipakai, token dari penyedia dicatat, satu baris", async () => {
    const a = alat(); assert.equal(await panggil({ ...P }, a.l), "ya");
    assert.deepEqual(a.catatan.map((c) => [c.hasil, c.masuk, c.keluar, c.userId, c.peran]), [["ai", 120, 30, "u1", "Sales"]]);
    assert.equal(JSON.parse(a.kirim[0]).max_tokens, BATAS.token);
});
test("tanpa kunci: tidak memanggil dan tidak mencatat", async () => { const a = alat(); assert.equal(await panggil({ ...P }, { ...a.l, kunci: "" }), null); assert.equal(a.kirim.length + a.catatan.length, 0); });
for (const sebab of ["mati", "kuota", "batas_akun"] as const) test(`${sebab}: layanan tidak dipanggil, sebabnya tercatat`, async () => { const a = alat(sebab); assert.equal(await panggil({ ...P }, a.l), null); assert.equal(a.kirim.length, 0); assert.deepEqual(a.catatan.map((c) => [c.hasil, c.masuk]), [[sebab, 0]]); });
test("setelan tidak terbaca = dianggap mati", async () => { const a = alat(new Error("db")); assert.equal(await panggil({ ...P }, a.l), null); assert.equal(a.kirim.length, 0); });
test("isi bernominal, bernama, atau kepanjangan tidak pernah keluar", async () => {
    for (const x of [{ isi: "Rp 5.000" }, { isi: "stok SABUN", rahasia: ["sabun"] }, { isi: "a".repeat(BATAS.isi + 1) }]) { const a = alat(); assert.equal(await panggil({ ...P, ...x }, a.l), null); assert.equal(a.kirim.length, 0); assert.equal(a.catatan[0].hasil, "ditahan"); }
});
test("layanan putus, menolak, atau menjawab aneh = null, dan pencatatan yang gagal tidak menggagalkan jawaban", async () => {
    const putus = alat(null, () => { throw new Error("jaringan"); }); assert.equal(await panggil({ ...P }, putus.l), null); assert.equal(putus.catatan[0].hasil, "gagal");
    const r429 = alat(null, () => new Response("penuh", { status: 429 })); assert.equal(await panggil({ ...P }, r429.l), null); assert.equal(r429.catatan[0].hasil, "gagal");
    const aneh = alat(null, () => new Response(JSON.stringify({ choices: [{ message: { content: "tidak" } }] }))); assert.equal(await panggil({ ...P }, aneh.l), null);
    assert.equal(aneh.catatan[0].hasil, "ditolak"); assert.ok(aneh.catatan[0].masuk > 0 && aneh.catatan[0].keluar > 0, "token ditaksir bila tidak dilaporkan");
    const a = alat(); a.l.pintu.catat = async () => { throw new Error("db"); }; assert.equal(await panggil({ ...P }, a.l), "ya");
});
test("batas bersamaan: kelebihan langsung memakai jawaban aturan, dan slot kembali sesudah selesai", async () => {
    let lepas = () => {}; const tunggu = new Promise<void>((r) => { lepas = r; }), a = alat(null, async () => { await tunggu; return new Response(JSON.stringify({ choices: [{ message: { content: "ya" } }] })); });
    const jalan = Array.from({ length: BATAS.bersamaan }, () => panggil({ ...P }, a.l)); await new Promise((r) => setTimeout(r, 20));
    assert.equal(await panggil({ ...P }, a.l), null); assert.equal(a.catatan.at(-1)?.hasil, "sibuk");
    lepas(); assert.deepEqual(await Promise.all(jalan), Array(BATAS.bersamaan).fill("ya"));
    assert.equal(await panggil({ ...P }, alat().l), "ya");
});
test("isi yang sama tidak dibayar dua kali, kecuali fiturnya dimatikan", async () => {
    const a = alat(); await panggil({ ...P, simpan: "x1" }, a.l); assert.equal(await panggil({ ...P, simpan: "x1" }, a.l), "ya"); assert.equal(a.kirim.length, 1);
    assert.equal(await panggil({ ...P, simpan: "x1" }, alat("mati").l), null);
});
