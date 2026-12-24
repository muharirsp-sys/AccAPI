/* Nominal OPC: satu pembaca rupiah id-ID untuk layar dan server (berdesimal tidak membesar; yang tidak terbaca ditolak, bukan menjadi 0),
 * dan nilai fix verifikasi final: kosong = sama dengan dibayar, 0 = nol. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { galatNominalItem, parseCurrency } from "./helpers.ts";
import { fixDari, payloadSelesai, perkiraanSelisih } from "../../app/(dashboard)/off-program-control/opc/peran/KlaimFinal.tsx";

test("nominal ketikan: ribuan dan desimal id-ID terbaca benar", () => {
    for (const [teks, angka] of [
        ["1500000,50", 1_500_000.5], ["Rp 750,5", 750.5], ["1.500.000,50", 1_500_000.5], ["1.500.000", 1_500_000], ["Rp 1.500.000", 1_500_000],
        ["1500000", 1_500_000], ["", 0], [null, 0], [1234.5, 1234.5],
    ] as const) assert.equal(parseCurrency(teks), angka, String(teks));
});

test("nominal yang tidak terbaca disebut nomor itemnya; kosong dan angka lolos", () => {
    assert.equal(galatNominalItem([{ nominal: "1.500.000" }, { nominal: "" }, { nominal: 12.5 }, {}]), undefined);
    for (const salah of ["1.500.00", "500.00", "abc", "-5"]) {
        assert.match(galatNominalItem([{ nominal: "1000" }, { nominal: salah }]) ?? "", /^Nominal item 2 /, salah);
    }
});

test("nilai fix: kosong = sama dengan dibayar, 0 = nol dan seluruh pembayaran menjadi selisih", () => {
    const data = { batch: {}, items: [] } as never;
    const isian = (nilaiFix: string) => ({ refs: {}, ceklis: {}, catatan: "", nilaiFix });
    const badan = (nilaiFix: string) => JSON.parse(JSON.stringify(payloadSelesai(data, isian(nilaiFix), ""))) as { verifiedAmount?: number };
    assert.equal("verifiedAmount" in badan(""), false);
    assert.equal(badan("0").verifiedAmount, 0);
    assert.equal(badan("1250000.5").verifiedAmount, 1_250_000.5);
    assert.deepEqual(["", "0", "400000", "2000000"].map((v) => perkiraanSelisih(1_000_000, v)), [0, 1_000_000, 600_000, 0]);
    assert.deepEqual([fixDari(" "), fixDari("0"), fixDari("400000")], [null, 0, 400_000]);
});
