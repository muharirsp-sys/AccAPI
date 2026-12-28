/*
 * Tujuan: layar Summary Program (/summary/program): daftar "Baris aturan" di ponsel memakai baris baku (ListItem) — nomor surat, barang, ketentuan, dan manfaat
 *   terbaca di dalam kartu, tanpa gulir menyamping; di desktop tetap tabel lima kolom.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: endpoint di-mock page.route (tanpa FastAPI, tanpa pembaca surat). Data contoh generik.
 * Side Effects: tangkapan di test-results/.
 */
import { expect, test, type Route } from "@playwright/test";

const cors = (r: Route) => ({ "access-control-allow-origin": r.request().headers()["origin"] ?? "*", "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type, x-csrf-token", "access-control-allow-methods": "GET, POST, OPTIONS" });
const fastapi = (body: unknown) => (r: Route) => r.request().method() === "OPTIONS" ? r.fulfill({ status: 204, headers: cors(r) })
    : r.fulfill({ status: 200, headers: { ...cors(r), "content-type": "application/json" }, body: JSON.stringify(body) });
const NAV = { timeout: 60_000 } as const;
const aturan = (i: number, nama: string, min: number | null, max: number | null, satuan: string | null, teks: string) => ({
    rule_id: `P1-S1-K1-R${i}`, program_id: "P1", barang: { nama_di_surat: nama, kode_barang: ["A1", "A2"], kelompok_barang: "KELOMPOK CONTOH", gramasi: "60GR" },
    ketentuan: { min, max, satuan }, benefit: { tipe: "diskon_persen", komponen: [], bonus: null, teks_tampilan: teks }, sumber: { halaman: 1, kutipan: nama } });
const DOC = { principal: "PRINCIPLE A", programs: [{ program_id: "P1", no_surat: "0181/CONTOH/XI/26", nama_program: "PROGRAM CONTOH" }],
    item_rules: [aturan(1, "60gr all variant", 2, null, "CTN", "Rp20.000/2 CTN"), aturan(2, "Barang contoh dengan nama yang cukup panjang untuk ponsel 100ml", 10, 49, "PCS", "Beli 10 barang A + 1 barang B 150ml, gratis 1 barang B"), aturan(3, "Barang ketiga", null, null, null, "8% + 2,5%")],
    flags: [{ jenis: "ambigu", tingkat: "perlu_cek", program_id: "P1", rule_id: "P1-S1-K1-R1", pesan: "Cocokkan dengan surat" }] };

test.use({ hasTouch: true });

test("Baris aturan: isi di dalam kartu pada ponsel, tabel pada desktop", async ({ page }) => {
    test.setTimeout(180_000);
    await page.route((u) => u.pathname === "/api/me", fastapi({ csrf_token: "t" }));
    await page.route((u) => u.pathname === "/api/principles", fastapi({ ok: true, principles: { p1: { name: "PRINCIPLE A" } } }));
    await page.route((u) => u.pathname.includes("/master/load_principle/"), fastapi({ ok: true, token: "t", kelompok_list: ["K"] }));
    await page.route((u) => u.pathname.endsWith("/summary/program/ekstrak"), fastapi({ ok: true, doc: DOC }));
    await page.setViewportSize({ width: 344, height: 882 });
    await page.goto("/summary/program", NAV);
    const main = page.locator("main");
    await main.getByLabel("Principal", { exact: true }).selectOption("p1", NAV);
    await main.getByRole("button", { name: "Pakai master principal ini" }).click();
    await main.locator('input[type="file"]').setInputFiles({ name: "surat.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
    await main.getByRole("button", { name: "Baca surat" }).click();

    const kartu = main.locator("section, .fi-card").filter({ has: page.getByRole("heading", { name: /^Baris aturan/ }) }).last(), baris = kartu.locator(".fi-li");
    await expect(baris).toHaveCount(3);
    await expect(baris.first()).toContainText("0181/CONTOH/XI/26");
    await expect(baris.first()).toContainText("2 CTN · Rp20.000/2 CTN");
    await expect(baris.nth(2)).toContainText("tanpa minimum · 8% + 2,5%");
    for (const width of [320, 344, 390, 528]) {
        await page.setViewportSize({ width, height: 882 });
        await expect.poll(() => page.evaluate(() => document.body.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
        const luar = (await kartu.boundingBox())!;
        for (const teks of await baris.locator("span").filter({ hasText: /\S/ }).all()) {
            const b = (await teks.boundingBox())!;
            expect(b.x - luar.x, `kiri ${width}`).toBeGreaterThanOrEqual(12);
            expect(luar.x + luar.width - b.x - b.width, `kanan ${width}`).toBeGreaterThanOrEqual(12);
        }
        await kartu.scrollIntoViewIfNeeded();
        await page.screenshot({ path: `test-results/summary-program-${width}.png` });
    }
    await page.setViewportSize({ width: 1366, height: 900 });
    await expect(kartu.getByRole("columnheader")).toHaveCount(5);
    await expect(kartu.getByRole("row")).toHaveCount(4);
    await kartu.scrollIntoViewIfNeeded();
    await page.screenshot({ path: "test-results/summary-program-1366.png" });
});
