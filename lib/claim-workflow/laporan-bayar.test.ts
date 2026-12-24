/*
 * Uji laporan klaim (CSV aman dan berbahasa Indonesia, batas hari WITA) dan pembayaran klaim yang jawabannya putus.
 * Jalankan: npx tsx --test lib/claim-workflow/laporan-bayar.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { SUMMARY_REPORT_COLUMNS, batasHariWita, rowsToCsv } from "./reports";
import { kirimPasti } from "../../app/(dashboard)/claim-workflow/[id]/klaim";

const baris = (csv: string) => csv.replace(/^\uFEFF/, "").trim().split("\r\n").slice(1);

test("CSV: teks yang diawali = + - @ tidak menjadi rumus, angka minus tetap angka", () => {
    const kolom = [{ key: "a", label: "A" }, { key: "b", label: "B" }] as const;
    assert.deepEqual(baris(rowsToCsv(kolom, [
        { a: "=1+1", b: -500 }, { a: "+62", b: 1 }, { a: "-x", b: 2 }, { a: "@x", b: 3 }, { a: "\t=1", b: 4 }, { a: '=A("x",1)', b: 5 }, { a: "Toko A-B", b: 6 },
    ])), ["'=1+1,-500", "'+62,1", "'-x,2", "'@x,3", "'\t=1,4", `"'=A(""x"",1)",5`, "Toko A-B,6"]);
});

test("CSV: status dan lingkup memakai kata yang sama dengan layar, waktu menurut WITA", () => {
    const pilih = SUMMARY_REPORT_COLUMNS.filter((k) => ["submissionStatus", "workflowAggregateStatus", "scope", "closedAt", "createdAt", "totalClaim"].includes(k.key));
    const isi = { scope: "per_toko", submissionStatus: "Partially Paid", workflowAggregateStatus: null, totalClaim: 1500000, closedAt: null, createdAt: "2026-11-30T17:30:00.000Z" };
    assert.deepEqual(baris(rowsToCsv(pilih, [isi])), ["Per toko,Dibayar sebagian,,1500000,,2026-12-01 01:30"]);
});

test("saringan tanggal laporan memakai hari WITA", () => {
    assert.equal(batasHariWita("2026-12-01", "awal")?.toISOString(), "2026-11-30T16:00:00.000Z");
    assert.equal(batasHariWita("2026-12-01", "akhir")?.toISOString(), "2026-12-01T15:59:59.999Z");
    assert.equal(batasHariWita("01/12/2026", "awal"), null);
    assert.equal(batasHariWita(null, "akhir"), null);
});

test("pembayaran klaim: jawaban putus, 5xx, atau terpotong = belum pasti; tolakan 4xx tetap tolakan", async (t) => {
    const asli = globalThis.fetch;
    t.after(() => { globalThis.fetch = asli; });
    const jawab = (f: () => Promise<Response>) => { globalThis.fetch = f as typeof fetch; return kirimPasti("/x", {}); };
    assert.equal(await jawab(async () => { throw new TypeError("putus"); }), null);
    assert.equal(await jawab(async () => new Response('{"ok":false,"error":"Gagal"}', { status: 500 })), null);
    assert.equal(await jawab(async () => new Response("<html>504</html>", { status: 504 })), null);
    assert.equal(await jawab(async () => new Response('{"ok":tr', { status: 201 })), null);
    assert.equal((await jawab(async () => new Response('{"ok":true}', { status: 201 })))?.data.ok, true);
    await assert.rejects(jawab(async () => new Response('{"ok":false,"error":"Melebihi sisa"}', { status: 409 })), /Melebihi sisa/);
});
