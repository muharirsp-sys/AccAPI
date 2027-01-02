/*
 * Tujuan: Mengunci aturan status kunjungan di constants.ts: bintang prioritas, "Belum ada hasil", dan "Tidak dikunjungi".
 * Caller: npm test. Dependensi: ./constants (pure). Main Functions: test. Side Effects: Tidak ada.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { belumAdaHasil, statusBintang, tidakDikunjungi } from "./constants";

test("bintang: prioritas ↔ tidak dikunjungi; hasil kunjungan tidak tertimpa", () => {
    assert.equal(statusBintang("not_visited"), "priority");
    assert.equal(statusBintang("priority"), "not_visited");
    for (const hasil of ["ordered", "active", "not_order"]) assert.equal(statusBintang(hasil), hasil);
});

test("sudah check-in = bukan 'tidak dikunjungi' (owner 31 Des 2026); satu toko tidak pernah masuk dua hitungan", () => {
    const hitung = (status: string, checkinAt: Date | string | null) => [tidakDikunjungi({ status, checkinAt }), belumAdaHasil({ status, checkinAt })];
    assert.deepEqual(hitung("not_visited", null), [true, false], "Kirim status tanpa check-in");
    for (const jam of [new Date(), "2026-12-31T01:22:00.000Z"]) assert.deepEqual(hitung("not_visited", jam), [false, true], "baru check-in");
    assert.deepEqual(hitung("priority", new Date()), [false, true], "bintang tetap 'priority' sesudah check-in");
    assert.deepEqual(hitung("priority", null), [false, false], "bintang saja belum berarti apa-apa");
    for (const hasil of ["ordered", "active", "not_order"]) assert.deepEqual(hitung(hasil, new Date()), [false, false], hasil);
});
