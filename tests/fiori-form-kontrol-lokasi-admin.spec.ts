/*
 * Tujuan: Izin Admin check-in/check-out di luar lokasi toko (owner 12 Des 2026, form_kontrol.lokasi_bebas): GET visit `lokasiBebas` = layar tidak
 *   meminta GPS (lokasi ditolak peramban pun check-in + check-out jalan) dan tidak memeriksa radius; tanpa izin = GPS tetap wajib.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true): `PLAYWRIGHT_BASE_URL=http://localhost:3012 npx playwright test tests/fiori-form-kontrol-lokasi-admin.spec.ts`.
 * Dependensi: /api/form-kontrol/* + /api/upload/form-kontrol di-mock. Server yang menegakkan izin (app/api/form-kontrol/{checkin,checkout}).
 */
import { expect, test, type Page } from "@playwright/test";
import { lanjutTanpaStok } from "./helpers/stok";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NAV = { timeout: 60_000 } as const;
const HARI_INI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const STORE = { id: "j1", salesCode: "S-01", salesName: "SALES A", custCode: "C-01", custName: "PELANGGAN A", market: "GT", alamat: "JL. CONTOH 1", kota: "KOTA A",
    principle: "CABANG A", visitFrequency: 4, targetToko: null };
const URL_KUNJUNGAN = `/form-kontrol/visit/C-01?salesCode=S-01&principle=CABANG+A&date=${HARI_INI}`;

async function mockFk(page: Page, lokasiBebas: boolean) {
    const tulis: { jalur: string; body: Record<string, unknown> }[] = [];
    const k = { checkin: false, status: "not_visited" };
    await page.route("**/api/uploads/form-kontrol/**", (r) => r.fulfill({ status: 200, contentType: "image/png", body: PNG }));
    await page.route("**/api/upload/form-kontrol", (r) => r.fulfill(json({ url: "/api/uploads/form-kontrol/00000000-0000-4000-8000-000000000001.jpg" })));
    await page.route("**/api/form-kontrol/**", async (route) => {
        const req = route.request();
        const p = new URL(req.url()).pathname.replace("/api/form-kontrol/", "");
        if (req.method() !== "GET") {
            tulis.push({ jalur: p, body: req.postDataJSON() });
            if (p === "checkin") k.checkin = true;
            if (p === "ao-control") k.status = String(req.postDataJSON().status);
            return route.fulfill(json({ success: true, id: "a1", diajukanKeIt: false, wajah: null }));
        }
        if (p === "reasons") return route.fulfill(json({ rows: [{ id: "R01", reasonCode: "R01", label: "Stok masih cukup", category: "stok" }] }));
        if (p === "nota") return route.fulfill(json({ ok: true, nota: null, diForm: [] }));
        if (p === "visit") {
            return route.fulfill(json({ store: STORE, sumberOrder: "accapi", titik: { lat: -5.10, lng: 119.40, status: "fix" }, realisasi: null, limit: null, merch: null,
                bukanRute: null, lokasiBebas,
                ao: k.checkin ? { id: "a1", status: k.status, noOrderReasonCode: k.status === "not_order" ? "R01" : null, noOrderNote: null,
                    checkinAt: `${HARI_INI}T08:10:00+08:00`, checkinPhotoUrl: "/api/uploads/form-kontrol/in.jpg", checkoutAt: null, checkoutPhotoUrl: null,
                    invoiceNumber: null, orderRef: null, orderDicatatPada: null } : null }));
        }
        if (p === "item-super/saran") return route.fulfill(json({ wajib: [], lain: [], tersimpan: [], riwayatTerbaca: true, adaDaftar: false }));
        return route.fulfill(json({ success: true }));
    });
    return tulis;
}
async function foto(page: Page, tombol: string, dialog: string) {
    await page.locator("main").getByRole("button", { name: tombol }).click();
    const kamera = page.getByRole("dialog", { name: dialog });
    await kamera.locator('input[type="file"]').setInputFiles({ name: "foto.png", mimeType: "image/png", buffer: PNG });
    await kamera.getByRole("button", { name: /Gunakan/ }).click();
}

// Lokasi DITOLAK peramban (tanpa izin geolocation): akun berizin tetap bisa check-in + check-out.
test.use({ permissions: [] });

test("Admin berizin lokasi_bebas: tanpa GPS, check-in + status + check-out jalan; teks izin tampil", async ({ page }) => {
    const tulis = await mockFk(page, true);
    await page.goto(URL_KUNJUNGAN, NAV);
    const main = page.locator("main");
    await expect(main.getByText(/boleh check-in dan check-out di luar lokasi toko \(izin Admin\)/)).toBeVisible(NAV);
    await expect(main.getByText(/GPS ponsel wajib menyala/)).toHaveCount(0);
    await foto(page, "Ambil selfie check-in", "Selfie check-in");
    await lanjutTanpaStok(main);
    await expect(main.getByText("Langkah 4 dari 5 · Hasil kunjungan")).toBeVisible(NAV);
    await main.getByRole("radiogroup", { name: "Hasil kunjungan" }).getByText("Tidak order", { exact: true }).click();
    await main.getByLabel("Alasan tidak order").selectOption("R01");
    await main.getByRole("button", { name: "Simpan & lanjut" }).click();
    await expect(main.getByText("Langkah 5 dari 5 · Check-out")).toBeVisible(NAV);
    await foto(page, "Ambil foto check-out", "Foto Bukti Kunjungan");
    await expect(main.getByText("Kunjungan selesai.", { exact: true })).toBeVisible(NAV);
    const ci = tulis.find((x) => x.jalur === "checkin")!.body, co = tulis.find((x) => x.jalur === "checkout")!.body;
    expect([ci.lat, co.lat]).toEqual([null, null]);
});

test("Tanpa izin: GPS tetap wajib — lokasi ditolak = check-in tidak terkirim", async ({ page }) => {
    const tulis = await mockFk(page, false);
    await page.goto(URL_KUNJUNGAN, NAV);
    const main = page.locator("main");
    await expect(main.getByText(/GPS ponsel wajib menyala/)).toBeVisible(NAV);
    await foto(page, "Ambil selfie check-in", "Selfie check-in");
    await expect(main.getByText("Foto check-in belum terkirim.")).toBeVisible(NAV);
    await expect(main.getByText("Langkah 1 dari 5 · Check-in")).toBeVisible();
    expect(tulis.filter((x) => x.jalur === "checkin")).toHaveLength(0);
});
