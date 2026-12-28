/*
 * Tujuan: Lewati langkah Stok kunjungan (owner 22 Des 2026) di uji yang mock-nya tanpa daftar barang. Caller: tests/fiori-form-kontrol-*.spec.ts.
 * Dependensi: @playwright/test. Main Functions: lanjutTanpaStok. Side Effects: klik di layar uji.
 */
import { expect, type Locator } from "@playwright/test";

export async function lanjutTanpaStok(main: Locator) {
    await expect(main.getByText("Langkah 2 dari 5 · Stok")).toBeVisible({ timeout: 60_000 });
    await main.getByRole("button", { name: "Lanjut tanpa stok" }).click();
}
