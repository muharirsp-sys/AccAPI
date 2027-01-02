/*
 * Tujuan: Uji berkas bukti transfer bank OFF Program: tersimpan, terbaca kembali, tidak menimpa, dan berkas palsu ditolak.
 * Caller: npm test. Dependensi: ./bukti-bank, sharp. Main Functions: test. Side Effects: berkas di folder sementara.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";
import { bacaBuktiBank, denganBuktiBank, hapusBuktiBank, siapkanBuktiBank, simpanBuktiBank, tempatBuktiBank } from "./bukti-bank.ts";

tempatBuktiBank.dir = path.join(mkdtempSync(path.join(tmpdir(), "bukti-bank-")), "dalam");
after(() => rmSync(path.dirname(tempatBuktiBank.dir), { recursive: true, force: true }));
const PDF = new Blob(["%PDF-1.4 contoh"], { type: "application/pdf" });

test("PDF disimpan apa adanya, gambar menjadi jpg, dan keduanya bisa dibuka lagi", async () => {
    const pdf = await siapkanBuktiBank(PDF);
    await simpanBuktiBank("bayar-1", pdf!);
    assert.equal(Buffer.from((await bacaBuktiBank("bayar-1"))!.isi).toString(), "%PDF-1.4 contoh");
    const png = await sharp({ create: { width: 20, height: 10, channels: 3, background: "#ffffff" } }).png().toBuffer();
    await simpanBuktiBank("bayar-2", (await siapkanBuktiBank(new Blob([new Uint8Array(png)])))!);
    assert.equal((await bacaBuktiBank("bayar-2"))!.jenis, "jpg");
    assert.deepEqual((await denganBuktiBank([{ id: "bayar-1" }, { id: "bayar-3" }])).map((p) => p.bankProofUrl), ["/api/off-program-control/payments/bayar-1/proof?berkas=bank", null]);
});

test("Berkas yang hanya mengaku PDF ditolak, berkas lama tidak ditimpa, dan id aneh tidak pernah menjadi lokasi berkas", async () => {
    assert.equal(await siapkanBuktiBank(new Blob(["<html>"], { type: "application/pdf" })), null);
    assert.equal(await siapkanBuktiBank(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0, 1, 2])], { type: "image/jpeg" })), null);
    await assert.rejects(simpanBuktiBank("bayar-1", (await siapkanBuktiBank(PDF))!), { code: "EEXIST" });
    await assert.rejects(bacaBuktiBank("../../rahasia"), /tidak sah/);
    await hapusBuktiBank("bayar-1");
    assert.equal(await bacaBuktiBank("bayar-1"), null);
});
