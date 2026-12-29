/*
 * Tujuan: Uji jawaban customer/save.do. Isinya disimpan di accurate_write_attempt, jadi tidak boleh membawa NIK, dan hasilnya harus tetap terbaca runGuardedWrite.
 * Caller: npx tsx --test. Dependensi: ./accurate, lib/accurate-write-attempt.
 * Main Functions: tidak ada. Side Effects: tidak ada.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { classifyProviderReply } from "@/lib/accurate-write-attempt";
import { AccurateTidakTerbaca, ringkasJawaban, tidakTerbaca } from "./accurate";

test("jawaban pendaftaran: tanpa NIK dan tetap terbaca berhasil atau ditolak", () => {
    const nik = "7371010101010012", berhasil = ringkasJawaban(JSON.stringify({ s: true, d: ["Data disimpan"], r: { id: 77, customerNo: "C-CON013-AB", npwpNo: nik, mobilePhone: "081200000000" } }));
    assert.deepEqual(JSON.parse(berhasil), { s: true, r: { id: 77, number: "C-CON013-AB" } });
    assert.equal(classifyProviderReply({ status: 200, text: berhasil }).state, "posted");
    const ditolak = ringkasJawaban(JSON.stringify({ s: false, d: [`NIK ${nik} sudah dipakai`] }));
    assert.ok(ditolak.includes("sudah dipakai") && !ditolak.includes(nik));
    assert.notEqual(classifyProviderReply({ status: 200, text: ditolak }).state, "posted");
    for (const t of [`<html>${nik}</html>`, `"${nik}"`, "null", ""]) assert.ok(!ringkasJawaban(t).includes(nik));
});
test("Accurate tidak menjawab = 503 berkalimat; kesalahan lain tidak ditelan", () => {
    assert.equal(tidakTerbaca(new AccurateTidakTerbaca("putus")).galat.status, 503);
    assert.throws(() => tidakTerbaca(new Error("lain")), /lain/);
});
