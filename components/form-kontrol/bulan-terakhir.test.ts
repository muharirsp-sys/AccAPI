/*
 * Tujuan: pilihan bulan Kontrol Frekuensi tidak hilang saat tahun berganti.
 * Caller: npm test. Dependensi: app/(dashboard)/form-kontrol/shared. Main Functions: uji. Side Effects: tidak ada.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { bulanTerakhir } from "@/app/(dashboard)/form-kontrol/shared";

test("1 Januari: Desember tahun lalu tetap bisa dipilih, 12 bulan ke belakang", () => {
    const b = bulanTerakhir("2027-01-01");
    assert.deepEqual([b[0], b[1], b.at(-1)], [{ nilai: "2027-01", label: "Jan 2027" }, { nilai: "2026-12", label: "Des 2026" }, { nilai: "2026-01", label: "Jan 2026" }]);
    assert.deepEqual(bulanTerakhir("2026-12-31").slice(0, 2).map((x) => x.nilai), ["2026-12", "2026-11"]);
});
