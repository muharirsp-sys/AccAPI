/*
 * Tujuan: Uji batas 4 permintaan Accurate berjalan bersama di lib/accurate-baca.
 * Caller: npm test.
 * Dependensi: lib/accurate-baca (ambil, rincian); fetch dipalsukan.
 * Main Functions: dua laporan bersamaan tidak melebihi 4; galat melepas slot.
 * Side Effects: tidak ada (tanpa jaringan).
 */
/* Insiden 16 Des 2026 21.30: Enigma + Unitama membaca detail.do bersamaan (4 + 4 pekerja) -> HTTP 429 "8 proses paralel per Token",
   dua-duanya gagal. Kunci: semua laporan bersama-sama tidak pernah melebihi 4 permintaan berjalan; galat tidak membocorkan slot. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ambil, rincian } from "./accurate-baca.ts";
import type { AccurateCredentials } from "./sync.ts";

const creds: AccurateCredentials = { sessionHost: "https://uji.accurate.id", sessionId: "s", apiKey: "k", databaseId: "1" };

test("dua laporan bersamaan: paling banyak 4 permintaan Accurate berjalan, semua dokumen terbaca berurutan", async (t) => {
    let berjalan = 0, puncak = 0;
    t.mock.method(globalThis, "fetch", async (url: string | URL) => {
        puncak = Math.max(puncak, ++berjalan);
        await new Promise((r) => setTimeout(r, 2300)); // lebih lama dari 8 × jarak awal 250 ms: tanpa batas, 8 pekerja menumpuk
        berjalan--;
        return new Response(JSON.stringify({ s: true, d: { id: new URL(String(url)).searchParams.get("id") } }));
    });
    const [a, b] = await Promise.all([rincian(creds, "/sales-invoice/detail.do", [1, 2, 3, 4]), rincian(creds, "/sales-return/detail.do", [5, 6, 7, 8])]);
    assert.deepEqual([a, b].map((x) => x.map((d) => (d as { id: string }).id)), [["1", "2", "3", "4"], ["5", "6", "7", "8"]]);
    assert.equal(puncak, 4);
});

test("permintaan yang gagal melepas slotnya: sesudah 5 galat, bacaan berikutnya tetap jalan", async (t) => {
    let ok = false;
    t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(ok ? { s: true, d: 7 } : { s: false, d: ["tidak ada"] })));
    for (let i = 0; i < 5; i++) await assert.rejects(ambil(creds, "/x/detail.do", {}), /tidak ada/);
    ok = true;
    assert.equal((await ambil(creds, "/x/detail.do", {})).d, 7);
});
