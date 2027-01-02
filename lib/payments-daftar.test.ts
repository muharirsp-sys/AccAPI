/*
 * Tujuan: Uji isi bawaan, empat kelompok, dan urutan daftar Rekaman pembayaran.
 * Caller: npm test. Dependensi: ./payments-daftar, ./payments-ui. Main Functions: test. Side Effects: Tidak ada.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { KELOMPOK_REKAMAN, jatuhTempo, lolosStatus, rincianKelompok, urutKerja } from "./payments-daftar.ts";
import { STATUS_REKAMAN, type Rekaman, type StatusRekaman } from "./payments-ui.ts";

const SEMUA = Object.keys(STATUS_REKAMAN) as StatusRekaman[];

test("Tiap status masuk tepat satu kelompok, dan daftar dibuka tanpa yang selesai atau sedang menunggu Finance", () => {
    assert.deepEqual(Object.values(KELOMPOK_REKAMAN).flatMap((k) => k.isi).sort(), [...SEMUA].sort());
    assert.deepEqual(SEMUA.filter((s) => lolosStatus(s, null, false)).sort(), ["cbd_lepas", "draf", "setor", "siap", "ulang"]);
    assert.deepEqual(SEMUA.filter((s) => lolosStatus(s, null, true)), SEMUA, "mencari nomor yang sudah lunas tetap ketemu");
    assert.deepEqual(SEMUA.filter((s) => lolosStatus(s, "selesai", true)).sort(), ["cbd", "lunas", "transfer"]);
    assert.deepEqual(SEMUA.filter((s) => lolosStatus(s, "lunas", false)), ["lunas"]);
});

test("Urut: baru, jatuh tempo terdekat, tanpa tanggal, lalu selesai dari yang terbaru", () => {
    const r = (record_id: string, x: Partial<Rekaman> = {}): Rekaman => ({ record_id, no_lpb: record_id, tgl_setor: "2026-12-01", ...x });
    const lunas = { accurate_status: "lunas" } as const;
    const rows = [r("tanpa"), r("jauh", { jt_invoice: "2027-02-01" }), r("lunas-lama", { ...lunas, jt_invoice: "2026-01-01" }), r("accurate", { tgl_jtempo_win: "2027-01-05" }),
        r("lunas-baru", { ...lunas, jt_invoice: "2026-12-01" }), r("dekat", { jt_invoice: "2026-12-31" }), r("unggahan")];
    assert.deepEqual(urutKerja(rows, new Set(["unggahan"])).map((x) => x.record_id), ["unggahan", "dekat", "accurate", "jauh", "tanpa", "lunas-baru", "lunas-lama"]);
    assert.deepEqual(jatuhTempo(rows[3]), { tanggal: "2027-01-05", dariAccurate: true });
});

test("Rincian kotak menyebut status yang ada isinya saja", () => {
    const n = Object.fromEntries(SEMUA.map((s) => [s, 0])) as Record<StatusRekaman, number>;
    assert.equal(rincianKelompok("lengkapi", n), "tidak ada yang kurang");
    assert.equal(rincianKelompok("lengkapi", { ...n, setor: 1200, draf: 3 }), "1.200 belum disetor · 3 draf, belum lengkap");
    assert.equal(rincianKelompok("selesai", { ...n, lunas: 2, cbd: 1 }), "1 terhubung ke CBD · 2 lunas di Accurate");
});
