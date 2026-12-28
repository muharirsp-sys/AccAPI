/*
 * Tujuan: Tombol tulis Rekapan Nota selalu memberi kabar. Dulu koneksi putus melempar "Failed to fetch" yang tidak ditangkap (tombol diam) dan
 *   jawaban 504 tampil sebagai "tidak tersimpan" padahal mungkin sudah tersimpan.
 * Caller: npm test. Dependensi: app/(dashboard)/rekapan-nota/kirim. Side Effects: fetch dipalsukan selama uji.
 */
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";
import { kirimJson } from "../../app/(dashboard)/rekapan-nota/kirim.ts";

const asli = globalThis.fetch;
const coba = async (jawab: (init?: RequestInit) => Promise<Response>, body: unknown = { a: 1 }) => {
    globalThis.fetch = ((_: string, init?: RequestInit) => jawab(init)) as typeof fetch;
    try { return await kirimJson("/api/x", "POST", body); } finally { globalThis.fetch = asli; }
};

test("putus, 504, dan badan bukan JSON = belum pasti dengan kalimat, tidak melempar", async () => {
    for (const jawab of [async () => { throw new TypeError("Failed to fetch"); }, async () => new Response("<html>", { status: 504 }), async () => new Response("<html>", { status: 200 })]) {
        const r = await coba(jawab);
        assert.deepEqual([r.ok, r.pasti], [false, false]);
        assert.match(r.payload.error ?? "", /belum pasti/);
    }
});

test("penolakan server memakai kalimat server; sukses membawa isinya; FormData tidak diubah", async () => {
    const tolak = await coba(async () => Response.json({ error: "Wave sudah dirilis", ditolak: ["A"] }, { status: 409 }));
    assert.deepEqual([tolak.ok, tolak.pasti, tolak.status, tolak.payload], [false, true, 409, { error: "Wave sudah dirilis", ditolak: ["A"] }]);
    assert.deepEqual((await coba(async () => Response.json({ masuk: ["A"] }))).payload, { masuk: ["A"] });
    const form = new FormData();
    let init: RequestInit | undefined;
    await coba(async (i) => { init = i; return Response.json({}); }, form);
    assert.equal(init?.body, form);
    assert.equal(init?.headers, undefined);
});

test("tidak ada layar Rekapan Nota yang menulis lewat fetch sendiri", () => {
    for (const f of globSync("app/(dashboard)/rekapan-nota/**/*.tsx")) assert.doesNotMatch(readFileSync(f, "utf8"), /\bfetch\(/, f);
});
