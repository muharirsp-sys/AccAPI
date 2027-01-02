/*
 * Tujuan: Fiori S6a Pembayaran (it08) — Rekaman (tile = saringan, kunci baris dari server, galat ≠ kosong, simpan PER REKAMAN dengan
 *   hasil per baris, unggah pratinjau → simpan), Keranjang (rute + tanggal WITA, rekening dicek sebelum Ajukan, submit tidak pasti →
 *   draf terpakai dikunci), Pengajuan & SPPD (daftar → detail, 404, galat), saringan rentang Tanggal aktual / Tanggal bayar pabrik.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true = izin admin):
 *   `npx playwright test tests/fiori-pembayaran.spec.ts --config playwright.fiori-local.config.ts --workers=1`.
 * Dependensi: FastAPI (dev: http://localhost:8000) di-mock dengan page.route + CORS/OPTIONS 204 + /api/me csrf.
 * Side Effects: Tangkapan di test-results/.
 */
import { expect, test, type Page, type Route } from "@playwright/test";

const NAV = { timeout: 60_000 } as const;
// Asal halaman = baseURL proyek Playwright (port bebas), dibaca saat uji berjalan — bukan port tetap.
const CORS = () => ({
    "access-control-allow-origin": new URL(test.info().project.use.baseURL ?? "http://localhost:3000").origin, "access-control-allow-credentials": "true",
    "access-control-allow-headers": "content-type, x-csrf-token", "access-control-allow-methods": "GET, POST, OPTIONS",
});
const json = (r: Route, body: unknown, status = 200) => r.fulfill({ status, headers: { ...CORS(), "content-type": "application/json" }, body: JSON.stringify(body) });
const html = (r: Route, status = 502) => r.fulfill({ status, headers: { ...CORS(), "content-type": "text/html" }, body: "<html><body>Bad Gateway</body></html>" });
const besokWita = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date(Date.now() + 864e5));

const LENGKAP = { tipe_pengajuan: "LPB", tgl_setor: "2026-10-07", tgl_invoice: "2026-10-06", jt_invoice: "2026-11-05", status_pembayaran: "", locked_reason: "" };
const REKAMAN = [
    { ...LENGKAP, record_id: "LPB-A-001", no_lpb: "LPB-A-001", principle: "PRINCIPLE A", invoice_no: "INV-A-1", nilai_invoice: "12.400.000", nilai_win: 12_400_000, nilai_win_display: "12.400.000", updated_at: "u1", tgl_terima_barang: "2026-10-05" },
    { ...LENGKAP, record_id: "LPB-A-002", no_lpb: "LPB-A-002", principle: "PRINCIPLE A", invoice_no: "INV-A-2", nilai_invoice: "18.950.000", nilai_win: 18_900_000, nilai_win_display: "18.900.000" },
    { ...LENGKAP, record_id: "CBD_1A2B3C4D", tipe_pengajuan: "CBD", no_lpb: "", principle: "PRINCIPLE B", invoice_no: "INV-B-9", nilai_invoice: "12.500.000", nilai_win: 12_500_000, tgl_invoice: "", jt_invoice: "" },
    { ...LENGKAP, record_id: "LPB-A-003", no_lpb: "LPB-A-003", principle: "PRINCIPLE A", invoice_no: "", nilai_invoice: "17.750.000", nilai_win: 17_750_000 },
    { ...LENGKAP, record_id: "LPB-B-010", no_lpb: "LPB-B-010", principle: "PRINCIPLE B", invoice_no: "INV-B-10", nilai_invoice: "18.400.000", nilai_win: 18_400_000, status_pembayaran: "Belum Transfer", submission_id: "1f2e3d4c", sppd_no: "031/SPA/PDSB/X/2026", locked_reason: "sudah diajukan; minta Finance mengembalikan (Ajukan Ulang)" },
    { ...LENGKAP, record_id: "LPB-B-007", no_lpb: "LPB-B-007", principle: "PRINCIPLE B", invoice_no: "INV-B-7", nilai_invoice: "12.600.000", nilai_win: 12_600_000, status_pembayaran: "Sudah Transfer", submission_id: "0a0b0c0d", sppd_no: "030/SPA/PDSB/X/2026", accurate_purchase_payment_number: "PP/2610/0029", locked_reason: "sudah ditransfer" },
    { ...LENGKAP, record_id: "LPB-A-004", no_lpb: "LPB-A-004", principle: "PRINCIPLE A", invoice_no: "INV-A-4", nilai_invoice: "5.000.000", nilai_win: 5_000_000, status_pembayaran: "Ajukan Ulang", submission_id: "0a0b0c0d" },
];

type Kirim = { path: string; search: string; body: unknown };

/** Mock FastAPI. `jawab` boleh mengganti jawaban per path; default = data di atas. */
async function mockFastapi(page: Page, jawab: (path: string, r: Route, kirim: Kirim[]) => Promise<void> | void | "lewat" = () => "lewat") {
    const kirim: Kirim[] = [];
    await page.route((u) => u.host === "localhost:8000", async (r) => {
        if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: CORS() });
        const url = new URL(r.request().url());
        if (r.request().method() === "POST") {
            const ct = r.request().headers()["content-type"] ?? "";
            kirim.push({ path: url.pathname, search: url.search, body: ct.includes("json") ? r.request().postDataJSON() : "berkas" });
        }
        if (url.pathname === "/api/me") return json(r, { ok: true, csrf_token: "t" });
        const hasil = await jawab(url.pathname, r, kirim);
        if (hasil !== "lewat") return;
        if (url.pathname === "/payments/data") return json(r, { ok: true, data: REKAMAN });
        return json(r, { ok: true });
    });
    return kirim;
}

async function noOverflow(page: Page) {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test("Rekaman: galat bukan kosong, tile menyaring, baris terkunci tidak bisa diubah/dihapus/dipilih, ponsel tanpa gulir samping", async ({ page }) => {
    let mode: "rusak" | "kosong" | "isi" = "rusak";
    await mockFastapi(page, (p, r) => {
        if (p !== "/payments/data") return "lewat";
        return mode === "rusak" ? html(r, 500) : json(r, { ok: true, data: mode === "kosong" ? [] : REKAMAN });
    });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/payments", NAV);
    const main = page.locator("main");
    await expect(main.getByRole("heading", { level: 1, name: "Rekaman pembayaran" })).toBeVisible(NAV);
    await expect(main.getByRole("heading", { name: "Data gagal dimuat" })).toBeVisible(NAV);
    await expect(main.getByText("Belum ada rekaman pembayaran")).toHaveCount(0);
    await expect(main.getByText("jawaban rusak")).toBeVisible();
    await expect(main.getByRole("button", { name: "Buat keranjang…" })).toHaveCount(0); // batang bawah baru muncul bila ada pilihan

    mode = "kosong";
    await main.getByRole("button", { name: "Coba lagi" }).click();
    await expect(main.getByText("Belum ada rekaman pembayaran")).toBeVisible();

    mode = "isi";
    await main.getByRole("button", { name: "Muat ulang", exact: true }).click();
    const tabel = main.getByRole("table", { name: "Rekaman" });
    await expect(tabel.getByText("LPB-A-001")).toBeVisible();
    const tiles = main.getByRole("group", { name: "Filter status" });
    // Audit 31 Des 2026: sembilan status = empat kotak, dan daftar dibuka dengan yang perlu dikerjakan saja (tanpa yang menunggu Finance atau selesai).
    await expect(tiles.getByRole("button")).toHaveCount(4);
    await expect(tiles.getByRole("button", { name: /Perlu dilengkapi\s*1\s*1 draf, belum lengkap/ })).toBeVisible();
    await expect(tiles.getByRole("button", { name: /Siap diajukan\s*4\s*3 siap diajukan · 1 ajukan ulang/ })).toBeVisible();
    await expect(tabel.getByRole("row")).toHaveCount(6); // kepala + 5 baris
    for (const id of ["LPB-B-010", "LPB-B-007"]) await expect(tabel.getByText(id, { exact: true })).toHaveCount(0);
    // Mencari nomor yang sudah selesai tetap ketemu tanpa mengubah status.
    await main.locator(".fi-fbar-fields").getByLabel("Cari").fill("LPB-B-007");
    await expect(tabel.getByRole("row")).toHaveCount(2);
    await main.locator(".fi-fbar-fields").getByLabel("Cari").fill("");
    await expect(main.getByText("Kurang: No. invoice")).toBeVisible();
    // Owner 14 Des 2026: kolom Terima barang (tanggal terima LPB; kosong = belum diisi).
    await expect(tabel.getByRole("columnheader", { name: "Terima barang" })).toBeVisible();
    await expect(tabel.getByRole("row", { name: /LPB-A-001/ }).getByText("05/10/2026", { exact: true }).first()).toBeVisible();
    await tabel.screenshot({ path: "test-results/rekaman-kolom-terima-barang.png" });

    await tiles.getByRole("button", { name: /^Selesai/ }).click();
    await expect(tiles.getByRole("button", { name: /^Selesai/ })).toHaveAttribute("aria-pressed", "true");
    await expect(tabel.getByRole("row")).toHaveCount(2); // kepala + 1 baris
    await expect(tabel.getByRole("row", { name: /LPB-B-007/ })).toContainText("Sudah transfer"); // alasan kunci lengkapnya di rincian
    await expect(tabel.getByRole("checkbox", { name: "Pilih LPB-B-007" })).toBeDisabled();

    await tabel.getByRole("button", { name: "Buka rincian LPB-B-007" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByText("Terkunci: sudah ditransfer.", { exact: true })).toBeVisible();
    await expect(dlg.getByLabel("Nilai invoice")).toHaveAttribute("readonly", "");
    await expect(dlg.getByRole("button", { name: "Hapus rekaman…" })).toBeDisabled();
    await expect(dlg.getByText("Hapus tidak bisa dipakai: Terkunci: sudah ditransfer.")).toBeVisible();
    await dlg.getByRole("button", { name: "Selesai" }).click();

    // Diajukan juga terkunci (BL-49); centang tidak tersedia.
    await tiles.getByRole("button", { name: /Menunggu Finance/ }).click();
    await expect(tabel.getByText(/Terkunci: sudah diajukan/)).toBeVisible();
    await expect(tabel.getByRole("checkbox", { name: "Pilih LPB-B-010" })).toBeDisabled();
    await page.screenshot({ path: "test-results/s6a-rekaman-desktop.png", fullPage: true });

    await page.setViewportSize({ width: 390, height: 844 });
    await tiles.getByRole("button", { name: /Menunggu Finance/ }).click();
    await expect(main.getByRole("list", { name: "Rekaman" }).getByText("LPB-A-001")).toBeVisible();
    await noOverflow(page);
    await page.screenshot({ path: "test-results/s6a-rekaman-ponsel.png", fullPage: true });
});

test("Rekaman: simpan PER REKAMAN — satu rekaman ditolak server (409 terkunci), rekaman lain tersimpan; angka rusak diblok di layar; pilihan tidak dikirim", async ({ page }) => {
    const kirim = await mockFastapi(page, (p, r) => {
        if (p !== "/payments/update") return "lewat";
        const item = (r.request().postDataJSON() as { items: Array<{ record_id: string }> }).items[0];
        // Rekaman terkunci sejak halaman dimuat (diajukan di tab lain) → 409 untuk rekaman ini saja.
        if (item.record_id === "CBD_1A2B3C4D") return json(r, { ok: false, error: "Simpan ditolak — rekaman terkunci: CBD_1A2B3C4D (sudah diajukan). Tidak ada yang diubah.", locked: [{ record_id: "CBD_1A2B3C4D", no_lpb: "", principle: "PRINCIPLE B", reason: "sudah diajukan", fields: ["nilai_invoice"] }] }, 409);
        return json(r, { ok: true, updated: 1, updated_ids: [item.record_id], skipped: 0 });
    });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/payments", NAV);
    const main = page.locator("main");
    const tabel = main.getByRole("table", { name: "Rekaman" });
    await expect(tabel.getByText("LPB-A-001")).toBeVisible(NAV);

    // Pilihan layar: dua baris siap dicentang → TIDAK ikut ke /payments/update (pilihan bukan data).
    await tabel.getByRole("checkbox", { name: "Pilih LPB-A-002" }).check();

    const ubah = async (id: string, label: string, nilai: string) => {
        await tabel.getByRole("button", { name: `Buka rincian ${id}` }).click();
        const dlg = page.getByRole("dialog");
        await dlg.getByLabel(label, { exact: true }).fill(nilai);
        return dlg;
    };
    let dlg = await ubah("LPB-A-003", "No. invoice", "INV-A-3");
    await dlg.getByRole("button", { name: "Terapkan ke draf" }).click();
    dlg = await ubah("LPB-A-001", "Nilai invoice", "17.750.00O");
    await expect(dlg.getByText("“17.750.00O” bukan angka rupiah")).toBeVisible();
    await dlg.getByRole("button", { name: "Terapkan ke draf" }).click();
    await expect(main.getByText("Perbaiki isian yang bukan angka dulu.")).toBeVisible();
    await expect(main.getByRole("button", { name: /Simpan \d perubahan/ })).toBeDisabled();
    dlg = await ubah("LPB-A-001", "Nilai invoice", "12.450.000");
    await expect(dlg.getByText("Sebelumnya: 12.400.000")).toBeVisible();
    await dlg.getByRole("button", { name: "Terapkan ke draf" }).click();
    dlg = await ubah("CBD_1A2B3C4D", "Nilai invoice", "12.600.000");
    await dlg.getByRole("button", { name: "Terapkan ke draf" }).click();
    await expect(main.getByText("3 isian di 3 rekaman belum disimpan.", { exact: false })).toBeVisible();
    await expect(main.getByText("Simpan atau batalkan perubahan isian dulu.")).toHaveCount(0); // footer simpan menggantikan footer keranjang
    await main.getByRole("button", { name: "Simpan 3 perubahan" }).click();

    await expect(main.getByText("2 dari 3 rekaman tersimpan.")).toBeVisible();
    const upd = kirim.filter((k) => k.path === "/payments/update");
    expect(upd).toHaveLength(3);
    for (const k of upd) {
        const items = (k.body as { items: Array<Record<string, unknown>> }).items;
        expect(items).toHaveLength(1);
        expect(items[0]).not.toHaveProperty("ajukan");
    }
    expect(upd.map((k) => (k.body as { items: Array<Record<string, unknown>> }).items[0])).toEqual(expect.arrayContaining([
        { record_id: "LPB-A-003", source_updated_at: "", invoice_no: "INV-A-3" },
        { record_id: "LPB-A-001", source_updated_at: "u1", nilai_invoice: "12.450.000" },
        { record_id: "CBD_1A2B3C4D", source_updated_at: "", nilai_invoice: "12.600.000" },
    ]));
    await expect(tabel.getByText("Ditolak: Simpan ditolak — rekaman terkunci: CBD_1A2B3C4D (sudah diajukan). Tidak ada yang diubah.")).toBeVisible();
    // Isian yang ditolak tetap di layar; yang tersimpan hilang dari draf.
    await expect(main.getByRole("button", { name: "Simpan 1 perubahan" })).toBeEnabled();
    await page.screenshot({ path: "test-results/s6a-rekaman-simpan-sebagian.png", fullPage: true });
});

test("Rekaman: LPB lunas di Accurate = tile sendiri & terkunci; Segarkan status Accurate; keranjang ditolak 409 lunas → baris langsung terkunci", async ({ page }) => {
    const LUNAS = { accurate_status: "lunas", accurate_lunas_tanggal: "2026-02-23", locked_reason: "sudah lunas di Accurate (23/02/2026)" };
    let data: { rows: Array<Record<string, unknown>>; meta: Record<string, unknown> | null } = {
        rows: [...REKAMAN, { ...LENGKAP, record_id: "LPB-A-009", no_lpb: "LPB-A-009", principle: "PRINCIPLE A", invoice_no: "INV-A-9", nilai_invoice: "3.000.000", nilai_win: 3_000_000, ...LUNAS }],
        meta: null,
    };
    const kirim = await mockFastapi(page, (p, r) => {
        if (p === "/payments/data") return json(r, { ok: true, data: data.rows, status_accurate: data.meta });
        if (p === "/payments/lpb/status-accurate") {
            data = { rows: data.rows, meta: { at: "2026-12-10 09:00:12", by: "betterauth|admin|uji@x.test", faktur: 3712, lunas: 2, ditutup: 0 } };
            return json(r, { ok: true, faktur: 3712, lunas: 2, belum_lunas: 3700, ditutup: 0, catatan: "" });
        }
        if (p === "/payments/cart/create") {
            data = { ...data, rows: data.rows.map((x) => (x.record_id === "LPB-A-002" ? { ...x, ...LUNAS, accurate_lunas_tanggal: "2026-12-09", locked_reason: "sudah lunas di Accurate (09/12/2026)" } : x)) };
            return json(r, { ok: false, kode: "LUNAS_DI_ACCURATE", lunas: ["LPB-A-002"], error: "Buat keranjang ditolak: 1 LPB sudah lunas di Accurate (LPB-A-002). LPB yang sudah lunas tidak bisa diajukan lagi." }, 409);
        }
        return "lewat";
    });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/payments", NAV);
    const main = page.locator("main");
    const tabel = main.getByRole("table", { name: "Rekaman" });
    await expect(tabel.getByText("LPB-A-001")).toBeVisible(NAV);
    await expect(main.getByText(/Status lunas Accurate belum pernah dimuat/)).toBeVisible();
    const tiles = main.getByRole("group", { name: "Filter status" });
    const status = main.locator(".fi-fbar-fields").getByLabel("Status");
    await expect(tiles.getByRole("button", { name: /Selesai\s*2\s*1 sudah transfer · 1 lunas di Accurate/ })).toBeVisible();
    await status.selectOption({ label: "Lunas di Accurate" });
    await expect(tabel.getByRole("row")).toHaveCount(2);
    await expect(tabel.getByRole("row", { name: /LPB-A-009/ })).toContainText("23/02/2026");
    await expect(tabel.getByRole("checkbox", { name: "Pilih LPB-A-009" })).toBeDisabled();
    await status.selectOption("");

    await main.getByRole("button", { name: "Muat ulang status Accurate" }).click();
    await expect(main.getByText("Status Accurate dimuat ulang: 3.712 faktur pembelian, 2 lunas.")).toBeVisible();
    await expect(main.getByText(/terakhir dimuat ulang 10\/12\/2026 09:00 WITA/)).toBeVisible();
    expect(kirim.filter((k) => k.path === "/payments/lpb/status-accurate")).toHaveLength(1);

    // Dilunasi di Accurate setelah layar dimuat: keranjang ditolak, alasan terlihat, baris langsung terkunci tanpa muat ulang manual.
    await tabel.getByRole("checkbox", { name: "Pilih LPB-A-002" }).check();
    await main.getByRole("button", { name: "Buat keranjang…" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByRole("radio", { name: /Non Panin/ }).check();
    await dlg.getByRole("button", { name: "Buat keranjang" }).click();
    await expect(dlg.getByText(/1 LPB sudah lunas di Accurate \(LPB-A-002\)/)).toBeVisible();
    await expect(tiles.getByRole("button", { name: /Selesai\s*3\s*1 sudah transfer · 2 lunas di Accurate/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await status.selectOption({ label: "Lunas di Accurate" });
    await expect(tabel.getByRole("row", { name: /LPB-A-002/ })).toContainText("09/12/2026");
    await expect(tabel.getByRole("checkbox", { name: "Pilih LPB-A-002" })).toBeDisabled();
    await expect(tabel.getByRole("checkbox", { name: "Pilih LPB-A-002" })).not.toBeChecked();
    await page.screenshot({ path: "test-results/lpb-lunas-accurate.png", fullPage: true });
});

test("Rekaman tahap 2: LPB dari Accurate = Belum disetor, tidak bisa dipilih; Konfirmasi disetor (hari ini WITA); rincian menampilkan barang Accurate", async ({ page }) => {
    const hariIni = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
    const DARI_ACC = { ...LENGKAP, record_id: "LPB/2612/HZ00007", no_lpb: "LPB/2612/HZ00007", principle: "PT Heinz Abc Indonesia", tgl_setor: "", sumber: "accurate",
        invoice_no: "", tgl_invoice: "", jt_invoice: "", nilai_invoice: "", nilai_win: 1_250_000, nilai_win_display: "1.250.000", tgl_win: "2026-12-01", tgl_jtempo_win: "2026-12-31", updated_at: "u9" };
    let rows: Array<Record<string, unknown>> = [...REKAMAN, DARI_ACC];
    const kirim = await mockFastapi(page, (p, r) => {
        if (p === "/payments/data") return json(r, { ok: true, data: rows, status_accurate: { at: "2026-12-10 11:00:00", by: "penjadwal", dibuat: 1 } });
        if (p === "/payments/update") {
            rows = rows.map((x) => (x.record_id === DARI_ACC.record_id ? { ...x, tgl_setor: hariIni } : x));
            return json(r, { ok: true, updated: 1, updated_ids: [DARI_ACC.record_id], skipped: 0 });
        }
        if (p === "/payments/lpb/rincian-accurate") return json(r, { ok: true, rincian: {
            number: DARI_ACC.no_lpb, vendorNo: "S-HNZ", vendorName: "PT Heinz Abc Indonesia", tanggal: "2026-12-01", jatuhTempo: "2026-12-31", total: 1_250_000, sisa: 1_250_000,
            status: "belum_lunas", noPemasok: "DO-1234", keterangan: "PO.2026.12.00001",
            barang: [{ kode: "HZ-001", nama: "ABC KECAP MANIS 135ML", jumlah: 100, satuan: "KRT", harga: 12_500, diskonPersen: "", diskon: 0, total: 1_250_000, gudang: "GD01" }],
        } });
        return "lewat";
    });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/payments", NAV);
    const main = page.locator("main");
    const tabel = main.getByRole("table", { name: "Rekaman" });
    await expect(tabel.getByText("LPB/2612/HZ00007")).toBeVisible(NAV);
    const tiles = main.getByRole("group", { name: "Filter status" });
    await expect(tiles.getByRole("button", { name: /Perlu dilengkapi\s*2\s*1 belum disetor · 1 draf, belum lengkap/ })).toBeVisible();
    await main.locator(".fi-fbar-fields").getByLabel("Status").selectOption({ label: "Belum disetor" });
    await expect(tabel.getByRole("row")).toHaveCount(2);
    await expect(tabel.getByRole("row", { name: /HZ00007/ })).toContainText("31/12/2026 (dari Accurate)"); // jatuh tempo invoice belum diisi
    await expect(tabel.getByText("LPB · dari Accurate")).toBeVisible();
    await expect(tabel.getByRole("checkbox", { name: "Pilih LPB/2612/HZ00007" })).toBeDisabled();

    // Rincian: barang dibaca langsung dari Accurate; Tanggal setor kosong bisa diisi seperti isian lain.
    await tabel.getByRole("button", { name: "Buka rincian LPB/2612/HZ00007" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByText("Dibuat otomatis dari Faktur Pembelian Accurate", { exact: false })).toBeVisible();
    await expect(dlg.getByLabel("Tanggal setor")).toHaveValue("");
    await expect(dlg.getByLabel("Tanggal terima barang")).toHaveValue(""); // Accurate tidak membawa tanggal terima: diisi admin
    // Dialog sempit = daftar (ResponsiveTable versi ponsel), bukan tabel.
    const barang = dlg.getByRole("list", { name: "Barang di Accurate" });
    await expect(barang.getByText("ABC KECAP MANIS 135ML")).toBeVisible();
    await expect(barang.getByText("100 KRT × Rp 12.500 · GD01")).toBeVisible();
    await expect(dlg.getByText("DO-1234")).toBeVisible();
    await page.screenshot({ path: "test-results/lpb-dari-accurate-rincian.png", fullPage: true });
    await dlg.getByRole("button", { name: "Tutup" }).click();

    await tabel.getByRole("button", { name: "Konfirmasi LPB/2612/HZ00007 sudah disetor" }).click();
    await expect(main.getByText(/LPB\/2612\/HZ00007 dikonfirmasi disetor/)).toBeVisible();
    const upd = kirim.filter((k) => k.path === "/payments/update").map((k) => (k.body as { items: Array<Record<string, unknown>> }).items[0]);
    expect(upd).toEqual([{ record_id: "LPB/2612/HZ00007", source_updated_at: "u9", tgl_setor: hariIni }]);
    // Sudah disetor: pindah ke Draf (isian invoice masih kurang), bukan lagi Belum disetor.
    await expect(tiles.getByRole("button", { name: /Perlu dilengkapi\s*2\s*2 draf, belum lengkap/ })).toBeVisible();
});

test("Pendamping: peringatan invoice kembar bisa ditandai sudah dicek (tersimpan di server) dan hilang selama datanya sama", async ({ page }) => {
    const KEMBAR = [
        { ...LENGKAP, record_id: "LPB-V-1", no_lpb: "LPB-V-1", principle: "PRINCIPLE V", invoice_no: "1110001509", nilai_invoice: "283.549.668", nilai_win: 283_548_986 },
        { ...LENGKAP, record_id: "LPB-V-2", no_lpb: "LPB-V-2", principle: "PRINCIPLE V", invoice_no: "1110001509", nilai_invoice: "283.549.668", nilai_win: 283_548_986 },
    ];
    let dicek: Record<string, string> = {};
    const kirim = await mockFastapi(page, (p, r) => {
        if (p === "/payments/data") return json(r, { ok: true, data: [...REKAMAN, ...KEMBAR], saran_dicek: dicek });
        if (p === "/payments/saran/dicek") {
            const b = r.request().postDataJSON() as { kunci: string; sidik: string };
            dicek = { [b.kunci]: b.sidik };
            return json(r, { ok: true });
        }
        return "lewat";
    });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/payments", NAV);
    const pend = page.locator("main").getByRole("region", { name: "Saran untuk rekaman" });
    const strip = pend.getByText(/Invoice 1110001509 PRINCIPLE V: 2 LPB bernilai sama persis di Accurate/);
    await expect(strip).toBeVisible(NAV); // yang paling berat langsung terbaca di baris ringkas
    await pend.getByRole("button", { name: "Lihat semua" }).click();
    await pend.getByRole("button", { name: "Tandai sudah dicek" }).first().click();
    const dlg = page.getByRole("dialog", { name: "Tandai peringatan ini sudah dicek?" });
    await dlg.getByLabel("Hasil pemeriksaan (catatan)").fill("Dua pengiriman berbeda, dokumen fisik dicek.");
    await dlg.getByRole("button", { name: "Tandai sudah dicek" }).click();
    await expect(page.locator("main").getByText("Peringatan ditandai sudah dicek; muncul lagi bila datanya berubah.")).toBeVisible(NAV);
    expect(kirim.filter((k) => k.path === "/payments/saran/dicek").map((k) => k.body)).toEqual([{ kunci: "kembar:PRINCIPLE V|1110001509",
        sidik: "LPB-V-1=283548986/283549668;LPB-V-2=283548986/283549668", catatan: "Dua pengiriman berbeda, dokumen fisik dicek." }]);
    await expect(strip).toHaveCount(0);
});

test("Rekaman: unggah LPB = pratinjau dulu (tanpa tulis), lalu simpan; baris baru ditandai", async ({ page }) => {
    let sesudah = false;
    const kirim = await mockFastapi(page, (p, r) => {
        const q = new URL(r.request().url()).searchParams.get("dry_run");
        if (p === "/payments/data") return json(r, { ok: true, data: sesudah ? [...REKAMAN, { ...LENGKAP, record_id: "LPB-C-100", no_lpb: "LPB-C-100", principle: "PRINCIPLE C", invoice_no: "INV-C-1", nilai_invoice: "2.000.000" }] : REKAMAN });
        if (p !== "/payments/upload") return "lewat";
        if (q === "1") return json(r, { ok: true, dry_run: true, can_apply: true, rows: 1, total_nilai_win: 2_000_000, total_nilai_invoice: 2_000_000, duplicates: [], duplicates_in_file: [], invalid: [] });
        sesudah = true;
        return json(r, { ok: true, dry_run: false, added: 1, rows: 1 });
    });
    await page.goto("/payments", NAV);
    const main = page.locator("main");
    await expect(main.getByRole("table", { name: "Rekaman" }).getByText("LPB-A-001")).toBeVisible(NAV);
    await main.getByRole("button", { name: "Unggah LPB" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Berkas LPB (.xlsx/.xls)").setInputFiles({ name: "LPB_OKT.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("x") });
    await expect(dlg.getByText("Berkas ini siap disimpan.")).toBeVisible();
    await expect(dlg.getByText("1 LPB", { exact: true })).toBeVisible();
    expect(kirim.filter((k) => k.path === "/payments/upload").map((k) => k.search)).toEqual(["?dry_run=1"]);
    await dlg.getByRole("button", { name: "Simpan 1 LPB" }).click();
    await expect(main.getByText("1 LPB dari LPB_OKT.xlsx tersimpan.", { exact: false })).toBeVisible();
    expect(kirim.filter((k) => k.path === "/payments/upload").map((k) => k.search)).toEqual(["?dry_run=1", "?dry_run=0"]);
    const baris = main.getByRole("table", { name: "Rekaman" }).getByRole("row", { name: /LPB-C-100/ });
    await expect(baris.getByText("Baru")).toBeVisible();
});

test("Rekaman: saringan rentang Tanggal aktual & Tanggal bayar pabrik — batas inklusif, format lama DD/MM/YYYY, format tak dikenal & tanpa tanggal disembunyikan, gabung saringan lama, pasangan sebaris, picker bebas, dari > sampai", async ({ page }) => {
    // [actual_date, tgl_pembayaran] per rekaman (urutan REKAMAN): batas tepat, di luar batas, format lama, kosong, tak dikenal.
    const TGL: Array<[string, string]> = [
        ["2026-10-01", "2026-10-20"], // LPB-A-001  PRINCIPLE A
        ["2026-10-31", ""], //           LPB-A-002  PRINCIPLE A — tanpa tgl bayar
        ["15/10/2026", "2026-11-01"], // CBD_1A2B3C4D PRINCIPLE B — format lama DD/MM/YYYY
        ["12", "2026-10-05"], //         LPB-A-003  PRINCIPLE A — actual tak dikenal ("12"; new Date = 2001) (draf)
        ["2026-09-30", "2026-10-10"], // LPB-B-010
        ["2026-11-01", "2026-10-31"], // LPB-B-007  sudah transfer
        ["2026-10-15", "0"], //          LPB-A-004  PRINCIPLE A — tgl bayar tak dikenal ("0"; new Date = 1 Jan 2000 ≤ s.d. mana pun)
    ];
    const data = REKAMAN.map((r, i) => ({ ...r, actual_date: TGL[i][0], tgl_pembayaran: TGL[i][1] }));
    await mockFastapi(page, (p, r) => (p === "/payments/data" ? json(r, { ok: true, data }) : "lewat"));
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/payments", NAV);
    const main = page.locator("main");
    const tabel = main.getByRole("table", { name: "Rekaman" });
    const bar = main.locator(".fi-fbar-fields");
    const tiles = main.getByRole("group", { name: "Filter status" });
    const chips = main.getByRole("list", { name: "Filter aktif" });
    await expect(tabel.getByText("LPB-A-001")).toBeVisible(NAV);
    await expect(tabel.getByRole("row")).toHaveCount(6); // bawaan: yang perlu dikerjakan
    await expect(main.getByText(/baris tanpa .* disembunyikan/)).toHaveCount(0);
    await bar.getByRole("button", { name: "Filter tanggal…" }).click();
    // Tiap pasangan dari–sampai satu sel saringan: sebaris di 1366 (tidak terpisah baris grid).
    for (const judul of ["Tanggal aktual", "Tanggal bayar pabrik"]) {
        const pasangan = bar.getByRole("group", { name: judul });
        await expect(pasangan).toBeVisible(); // gagal cepat (boundingBox menunggu sampai batas waktu uji)
        const dari = await pasangan.getByLabel(`${judul} dari`).boundingBox();
        const sampai = await pasangan.getByLabel(`${judul} sampai`).boundingBox();
        expect(dari && sampai && Math.abs(dari.y - sampai.y) < 1 && sampai.x > dari.x, `${judul}: dari & sampai sebaris`).toBe(true);
    }

    await bar.getByLabel("Tanggal aktual dari").fill("2026-10-01");
    await bar.getByLabel("Tanggal aktual sampai").fill("2026-10-31");
    await expect(tabel.getByRole("row")).toHaveCount(5); // kepala + 01/10, 31/10 (batas) + 15/10/2026 (format lama) + 15/10
    for (const id of ["LPB-A-001", "LPB-A-002", "CBD_1A2B3C4D", "LPB-A-004"]) await expect(tabel.getByText(id, { exact: true })).toBeVisible();
    for (const id of ["LPB-A-003", "LPB-B-010", "LPB-B-007"]) await expect(tabel.getByText(id, { exact: true })).toHaveCount(0);
    await expect(tabel.getByRole("row", { name: /CBD_1A2B3C4D/ })).toContainText("Tanggal aktual 15/10/2026");
    await expect(chips.getByText("Tanggal aktual: 01/10/2026–31/10/2026")).toBeVisible();
    await expect(main.getByText("baris tanpa Tanggal aktual disembunyikan", { exact: false })).toBeVisible();
    // Tile ikut saringan tanggal: draf (actual "12") & sudah transfer (01/11) keluar.
    await expect(tiles.getByRole("button", { name: /Perlu dilengkapi\s*0/ })).toBeVisible();
    await expect(tiles.getByRole("button", { name: /Selesai\s*0/ })).toBeVisible();
    await expect(tiles.getByRole("button", { name: /Siap diajukan\s*4/ })).toBeVisible();

    // Gabung saringan lama (principal) + Tanggal bayar pabrik satu sisi (s.d. 20/10, inklusif): LPB-A-002 (kosong) dan
    // LPB-A-004 ("0", dulu terbaca 1 Jan 2000) keluar.
    await bar.getByLabel("Principal").selectOption("PRINCIPLE A");
    await expect(tabel.getByRole("row")).toHaveCount(4);
    await bar.getByLabel("Tanggal bayar pabrik sampai").fill("2026-10-20");
    await expect(tabel.getByRole("row")).toHaveCount(2);
    await expect(tabel.getByText("LPB-A-001", { exact: true })).toBeVisible();
    await expect(tabel.getByRole("row", { name: /LPB-A-001/ })).toContainText("Tanggal aktual 01/10/2026 Tanggal bayar pabrik 20/10/2026");
    await expect(chips.getByText("Tanggal bayar pabrik: s.d. 20/10/2026")).toBeVisible();
    await expect(main.getByText("baris tanpa Tanggal aktual atau Tanggal bayar pabrik disembunyikan.", { exact: false })).toBeVisible();
    // Picker bebas: tidak ada min/max saling-terkait yang menonaktifkan tanggal di luar pasangannya.
    await expect(bar.getByLabel("Tanggal aktual dari")).not.toHaveAttribute("max");
    await expect(bar.getByLabel("Tanggal aktual sampai")).not.toHaveAttribute("min");
    await expect(bar.getByLabel("Tanggal bayar pabrik dari")).not.toHaveAttribute("max");
    // Label lama "Tanggal bayar pusat" hilang dari layar; rincian memakai label baru (kunci data tetap tgl_pembayaran).
    await tabel.getByRole("button", { name: "Buka rincian LPB-A-001" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByLabel("Tanggal bayar pabrik", { exact: true })).toHaveValue("2026-10-20");
    await expect(page.getByText(/bayar pusat/i)).toHaveCount(0);
    await dlg.getByRole("button", { name: "Terapkan ke draf" }).click();

    // Dari > sampai: galat di isian, tidak ada baris (bukan diam-diam semua).
    await bar.getByLabel("Tanggal aktual dari").fill("2026-11-01");
    await expect(bar.getByText("Tanggal akhir lebih awal dari tanggal awal.")).toBeVisible();
    await expect(main.getByText("Tidak ada rekaman untuk filter ini")).toBeVisible();
    await page.screenshot({ path: "test-results/pb-filter-tanggal-desktop.png", fullPage: true });

    // Hapus semua → kembali ke 5 rekaman yang perlu dikerjakan, isian tanggal kosong.
    await chips.getByRole("button", { name: "Hapus semua" }).click();
    await expect(tabel.getByRole("row")).toHaveCount(6);
    await expect(bar.getByLabel("Tanggal aktual dari")).toHaveValue("");
    await expect(bar.getByLabel("Tanggal bayar pabrik sampai")).toHaveValue("");

    // Ponsel: saringan di bottom sheet; Tanggal bayar pabrik sejak 31/10 (inklusif) → LPB-B-007 (31/10) + CBD (01/11).
    await page.setViewportSize({ width: 390, height: 844 });
    await main.getByRole("button", { name: "Filter", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Filter" });
    await sheet.getByLabel("Tanggal bayar pabrik dari").fill("2026-10-31");
    const ujung = await sheet.getByLabel("Tanggal bayar pabrik sampai").boundingBox();
    expect(ujung && ujung.x + ujung.width <= 390, "pasangan muat di lembar saringan 390").toBe(true);
    await noOverflow(page);
    await page.screenshot({ path: "test-results/pb-filter-tanggal-ponsel-lembar.png" });
    await sheet.getByRole("button", { name: "Tampilkan hasil" }).click();
    const daftar = main.getByRole("list", { name: "Rekaman" });
    await expect(daftar.getByText("LPB-B-007")).toBeVisible();
    await expect(daftar.getByText("CBD_1A2B3C4D")).toBeVisible();
    await expect(daftar.getByText("LPB-A-001")).toHaveCount(0);
    await expect(main.getByRole("button", { name: /^Filter/ })).toHaveText("Filter1");
    await noOverflow(page);
    await page.screenshot({ path: "test-results/pb-filter-tanggal-ponsel.png", fullPage: true });
});

test("Keranjang: pilih → rute + tanggal bayar besok WITA → rekening tidak ditemukan memblok Ajukan sebelum klik", async ({ page }) => {
    test.setTimeout(300_000); // navigasi klien pertama ke rute keranjang = kompilasi dev (bisa > 60 dtk)
    const kirim = await mockFastapi(page, (p, r) => {
        const u = new URL(r.request().url());
        if (p === "/payments/cart/create") return json(r, { ok: true, draft_id: "7f3c91ab" });
        if (p === "/payments/cart-info") return json(r, { ok: true, method: "BANK_PANIN", method_label: "Bank Panin", target_payment_date: besokWita(), items: [
            { no: 1, group_key: "PRINCIPLE A||LPB", principle: "PRINCIPLE A", tipe_pengajuan: "LPB", total: 12_400_000, invoice_concat: "INV-A-1", potongan: 0, nilai_pembayaran: 12_400_000, jenis_pembayaran: "", keterangan: "" },
            { no: 2, group_key: "PRINCIPLE B||CBD", principle: "PRINCIPLE B", tipe_pengajuan: "CBD", total: 12_500_000, invoice_concat: "INV-B-9", potongan: 0, nilai_pembayaran: 12_500_000, jenis_pembayaran: "", keterangan: "" },
        ] });
        if (p === "/api/bank-data/lookup") return u.searchParams.get("principle") === "PRINCIPLE A"
            ? json(r, { ok: true, status: "matched", data: { principle: "PT PRINCIPLE A", bank: "BANK A", rekening: "0213000000", penerima: "PT PRINCIPLE A", has_rekening: true } })
            : json(r, { ok: true, status: "unmatched", data: null });
        if (p === "/payments/sppd/settings") return json(r, { ok: true, settings: { last_sequence: 31 }, effective_last_sequence: 31, preview_number: "032/SPA/PDSB/X/2026" });
        return "lewat";
    });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/payments", NAV);
    const main = page.locator("main");
    const tabel = main.getByRole("table", { name: "Rekaman" });
    await expect(tabel.getByText("LPB-A-001")).toBeVisible(NAV);
    await tabel.getByRole("checkbox", { name: "Pilih LPB-A-001" }).check();
    await tabel.getByRole("checkbox", { name: "Pilih CBD_1A2B3C4D" }).check();
    await expect(main.getByText("2 dipilih")).toBeVisible();
    await expect(main.getByText("Rp 24.900.000")).toBeVisible();
    // Pilihan tidak menyeberangi saringan: sembunyikan PRINCIPLE B → hanya 1 yang ikut.
    await main.locator(".fi-fbar-fields").getByLabel("Principal").selectOption("PRINCIPLE A");
    await expect(main.getByText("1 dipilih")).toBeVisible();
    await main.locator(".fi-fbar-fields").getByLabel("Principal").selectOption("");
    await expect(main.getByText("2 dipilih")).toBeVisible();

    await main.getByRole("button", { name: "Buat keranjang…" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByRole("button", { name: "Buat keranjang" })).toBeDisabled();
    await expect(dlg.getByLabel("Tanggal bayar Finance")).toHaveValue(besokWita());
    await dlg.getByRole("radio", { name: /Bank Panin/ }).check();
    await dlg.getByRole("button", { name: "Buat keranjang" }).click();
    await expect(page).toHaveURL(/\/payments\/cart\/7f3c91ab$/, { timeout: 240_000 });
    expect(kirim.find((k) => k.path === "/payments/cart/create")?.body).toEqual({ method: "BANK_PANIN", record_ids: ["LPB-A-001", "CBD_1A2B3C4D"], target_payment_date: besokWita() });

    await expect(main.getByText("032/SPA/PDSB/X/2026").first()).toBeVisible(NAV);
    await expect(main.getByText("Rekening PRINCIPLE B tidak ditemukan di master rekening.")).toBeVisible();
    await expect(main.getByText("Rekening cocok")).toBeVisible();
    await expect(main.getByRole("button", { name: "Ajukan ke Finance…" })).toBeDisabled();
    await expect(main.locator(".fi-ftb")).toContainText("Jenis Pembayaran wajib diisi untuk semua baris.");
    await main.getByLabel("Jenis pembayaran PRINCIPLE A").selectOption("TRF");
    await main.getByLabel("Jenis pembayaran PRINCIPLE B").selectOption("VA");
    await expect(main.locator(".fi-ftb")).toContainText("Rekening PRINCIPLE B belum ditemukan di master rekening.");
    await expect(main.getByRole("button", { name: "Ajukan ke Finance…" })).toBeDisabled();
    await page.screenshot({ path: "test-results/s6a-keranjang-rekening.png", fullPage: true });
});

const CART_OK = { ok: true, method: "BANK_PANIN", method_label: "Bank Panin", target_payment_date: "2026-10-12", items: [
    { no: 1, group_key: "PRINCIPLE A||LPB", principle: "PRINCIPLE A", tipe_pengajuan: "LPB", total: 31_350_000, invoice_concat: "INV-A-1, INV-A-2", potongan: 0, nilai_pembayaran: 31_350_000, jenis_pembayaran: "", keterangan: "" },
] };
const REK_OK = { ok: true, status: "matched", data: { principle: "PT PRINCIPLE A", bank: "BANK A", rekening: "0213000000", penerima: "PT PRINCIPLE A", has_rekening: true } };

test("Keranjang: potongan ketat, Ajukan lewat dialog dengan nomor SPPD, langkah 3 berkas + Buka pengajuan", async ({ page }) => {
    const kirim = await mockFastapi(page, (p, r) => {
        if (p === "/payments/cart-info") return json(r, CART_OK);
        if (p === "/api/bank-data/lookup") return json(r, REK_OK);
        if (p === "/payments/sppd/settings") return json(r, { ok: true, settings: { last_sequence: 31 }, effective_last_sequence: 31, preview_number: "032/SPA/PDSB/X/2026" });
        if (p === "/payments/cart/submit") return json(r, { ok: true, submission_id: "c41e0d27", files: [{ label: "Invoice PRINCIPLE A (LPB)", url: "/payments/files/invoice_c41e0d27_a.xlsx" }, { label: "SPPD Bank Panin", url: "/payments/files/sppd_c41e0d27.docx" }] });
        return "lewat";
    });
    await page.goto("/payments/cart/7f3c91ab", NAV);
    const main = page.locator("main");
    await expect(main.getByRole("heading", { level: 1, name: "Keranjang pengajuan" })).toBeVisible(NAV);
    await main.getByLabel("Jenis pembayaran PRINCIPLE A").selectOption("DF");
    await main.getByLabel("Potongan klaim PRINCIPLE A").fill("9OO.000");
    await expect(main.getByText("“9OO.000” bukan angka rupiah.")).toBeVisible();
    await expect(main.getByRole("button", { name: "Ajukan ke Finance…" })).toBeDisabled();
    // Owner 15 Des 2026: klaim dan potongan pembelian boleh sekaligus; jumlahnya tidak boleh melebihi nilai invoice.
    await main.getByLabel("Potongan klaim PRINCIPLE A").fill("31.000.000");
    await main.getByLabel("Potongan pembelian PRINCIPLE A").fill("1.000.000");
    await expect(main.getByText("Potongan klaim + pembelian melebihi nilai invoice.")).toBeVisible();
    await expect(main.getByRole("button", { name: "Ajukan ke Finance…" })).toBeDisabled();
    await main.getByLabel("Potongan klaim PRINCIPLE A").fill("600.000");
    await main.getByLabel("Potongan pembelian PRINCIPLE A").fill("300.000");
    await expect(main.getByText("− potongan Rp 900.000 · nilai bayar Rp 30.450.000", { exact: false })).toBeVisible();
    await main.getByRole("article", { name: "PRINCIPLE A LPB" }).screenshot({ path: "test-results/keranjang-dua-potongan.png" });
    await main.getByRole("button", { name: "Ajukan ke Finance…" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByText("032/SPA/PDSB/X/2026 (perkiraan)")).toBeVisible();
    await expect(dlg.getByText("1 dari 1 cocok di master")).toBeVisible();
    await dlg.getByRole("button", { name: "Ajukan ke Finance" }).click();
    await expect(main.getByText("Pengajuan c41e0d27 dibuat.")).toBeVisible();
    const sub = kirim.find((k) => k.path === "/payments/cart/submit")?.body;
    expect(sub).toEqual({ draft_id: "7f3c91ab", target_payment_date: "2026-10-12", items: [{ group_key: "PRINCIPLE A||LPB", principle: "PRINCIPLE A", tipe_pengajuan: "LPB", jenis_pembayaran: "DF", potongan: 900000, nilai_pembayaran: 30450000, keterangan: "", potongan_rinci: { klaim: 600000, pembelian: 300000 } }] });
    await expect(main.getByRole("link", { name: "Buka pengajuan" })).toHaveAttribute("href", "/payments/pengajuan/c41e0d27");
    await expect(main.getByRole("list", { name: "Berkas pengajuan" }).getByRole("link", { name: "Unduh" })).toHaveCount(2);
    await page.screenshot({ path: "test-results/s6a-keranjang-sukses.png", fullPage: true });
});

test("Keranjang: jawaban Ajukan tidak pasti → muat ulang → draf terpakai (404) = terkunci, tidak diajukan dua kali", async ({ page }) => {
    let terpakai = false;
    const kirim = await mockFastapi(page, (p, r) => {
        if (p === "/payments/cart-info") return terpakai ? json(r, { ok: false, error: "Keranjang tidak ditemukan." }, 404) : json(r, CART_OK);
        if (p === "/api/bank-data/lookup") return json(r, REK_OK);
        if (p === "/payments/sppd/settings") return json(r, { ok: true, settings: { last_sequence: 31 }, effective_last_sequence: 31, preview_number: "032/SPA/PDSB/X/2026" });
        if (p === "/payments/cart/submit") { terpakai = true; return r.abort("connectionreset"); }
        return "lewat";
    });
    await page.goto("/payments/cart/7f3c91ab", NAV);
    const main = page.locator("main");
    await main.getByLabel("Jenis pembayaran PRINCIPLE A").selectOption("TRF", NAV);
    await main.getByRole("button", { name: "Ajukan ke Finance…" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByRole("button", { name: "Ajukan ke Finance" }).click();
    await expect(dlg.getByText(/Hasilnya belum pasti/)).toBeVisible();
    await dlg.getByRole("button", { name: "Batal" }).click();
    await expect(main.getByText("Draf sudah terpakai.")).toBeVisible();
    await expect(main.getByText("Keranjang tidak ditemukan atau sudah diajukan")).toBeVisible();
    await expect(main.getByRole("button", { name: "Ajukan ke Finance…" })).toHaveCount(0);
    expect(kirim.filter((k) => k.path === "/payments/cart/submit")).toHaveLength(1);
});

const SUB = { id: "1f2e3d4c", sppd_no: "031/SPA/PDSB/X/2026", created_at: "2026-10-09 02:00:00", created_at_wita: "2026-10-09 10:00:00", created_by: "betterauth|staff|staf.a@contoh.test", target_payment_date: "2026-10-10", method: "BANK_PANIN", route_label: "Bank Panin (SPPD)", record_count: 2, principles: ["PRINCIPLE A", "PRINCIPLE B"], total_invoice: 31_350_000, total_potongan: 0, total_pembayaran: 31_350_000, transfer: { "Sudah Transfer": 1, "Belum Transfer": 1 }, posting: { posted: 1, belum: 1 }, status: "sebagian", status_label: "Sebagian ditransfer", file_count: 2 };

test("Pengajuan & SPPD: galat bukan kosong, daftar → detail dengan status per baris Finance dan berkas; 404 = tidak ditemukan", async ({ page }) => {
    let rusak = true;
    await mockFastapi(page, (p, r) => {
        if (p === "/payments/submissions") return rusak ? html(r, 502) : json(r, { ok: true, data: [SUB], total: 1, limit: 50, offset: 0 });
        if (p === "/payments/submissions/1f2e3d4c") return json(r, { ok: true, data: { ...SUB, files: [{ label: "SPPD Bank Panin", name: "sppd_1f2e3d4c.docx", url: "/payments/files/sppd_1f2e3d4c.docx" }], cart_items: { "PRINCIPLE A||LPB": { principle: "PRINCIPLE A", tipe_pengajuan: "LPB", jenis_pembayaran: "TRF", potongan: 0, nilai_pembayaran: 18_950_000, keterangan: "" } }, records: [
            { record_id: "LPB-A-002", no_lpb: "LPB-A-002", tipe_pengajuan: "LPB", principle: "PRINCIPLE A", invoice_no: "INV-A-2", nilai_invoice: 18_950_000, potongan: 0, nilai_pembayaran: 18_950_000, jenis_pembayaran: "TRF", status_pembayaran: "Sudah Transfer", transfer_date: "2026-10-10", accurate_post_status: "posted", accurate_purchase_payment_number: "PP/2610/0031", locked_reason: "sudah terposting di Accurate (PP/2610/0031)" },
            { record_id: "LPB-B-010", no_lpb: "LPB-B-010", tipe_pengajuan: "LPB", principle: "PRINCIPLE B", invoice_no: "INV-B-10", nilai_invoice: 12_400_000, potongan: 0, nilai_pembayaran: 12_400_000, jenis_pembayaran: "TRF", status_pembayaran: "Belum Transfer", transfer_date: "", accurate_post_status: "", accurate_purchase_payment_number: "", locked_reason: "sudah diajukan; minta Finance mengembalikan (Ajukan Ulang)" },
        ] } });
        if (p.startsWith("/payments/submissions/")) return json(r, { ok: false, error: "Pengajuan tidak ditemukan." }, 404);
        return "lewat";
    });
    await page.goto("/payments/pengajuan", NAV);
    const main = page.locator("main");
    await expect(main.getByRole("heading", { name: "Data gagal dimuat" })).toBeVisible(NAV);
    await expect(main.getByText("Belum ada pengajuan")).toHaveCount(0);
    rusak = false;
    await main.getByRole("button", { name: "Coba lagi" }).click();
    const daftar = main.getByRole("table", { name: "Pengajuan" });
    await expect(daftar.getByRole("link", { name: "031/SPA/PDSB/X/2026" })).toBeVisible();
    await expect(daftar.getByText("Sebagian ditransfer")).toBeVisible();
    await expect(daftar.getByText("09/10/2026 10.00")).toBeVisible();
    await daftar.getByRole("link", { name: "031/SPA/PDSB/X/2026" }).click();
    await expect(page).toHaveURL(/\/payments\/pengajuan\/1f2e3d4c$/, NAV);
    await expect(main.getByRole("heading", { level: 1, name: "031/SPA/PDSB/X/2026" })).toBeVisible(NAV);
    const baris = main.getByRole("table", { name: "Baris Finance" });
    await expect(baris.getByRole("row", { name: /LPB-A-002/ }).getByText("Terposting", { exact: true })).toBeVisible();
    await expect(baris.getByRole("row", { name: /LPB-B-010/ }).getByText("Belum transfer", { exact: true })).toBeVisible();
    await expect(baris.getByText("PP/2610/0031", { exact: true })).toBeVisible();
    await expect(main.getByRole("list", { name: "Berkas pengajuan" }).getByRole("link", { name: "Unduh" })).toHaveAttribute("href", "http://localhost:8000/payments/files/sppd_1f2e3d4c.docx");
    await page.screenshot({ path: "test-results/s6a-pengajuan-detail.png", fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await noOverflow(page);

    await page.goto("/payments/pengajuan/tidakada", NAV);
    await expect(main.getByText("Pengajuan tidak ditemukan")).toBeVisible(NAV);
});

test("Owner 16 Des 2026: LPB bertanda CBD = tile sendiri & tidak bisa dipilih; admin menghubungkan dari rekaman CBD lewat pendamping", async ({ page }) => {
    const lpb = { ...LENGKAP, record_id: "LPB-B-020", no_lpb: "LPB-B-020", principle: "PRINCIPLE B", invoice_no: "INV-B-20", nilai_invoice: "12.500.000", nilai_win: 12_500_000, accurate_status: "belum_lunas", accurate_cbd: "CBD TGL 4/12/26" };
    const cbd = { ...LENGKAP, record_id: "CBD_77", tipe_pengajuan: "CBD", no_lpb: "", principle: "PRINCIPLE B", invoice_no: "PERFORMA 7", nilai_invoice: "12.500.000", nilai_win: 12_500_000, status_pembayaran: "Sudah Transfer", submission_id: "S-77", draft_id: "D-77", locked_reason: "sudah ditransfer" };
    let hubung = false;
    let tolak = true;
    const kirim = await mockFastapi(page, (p, r) => {
        if (p === "/payments/data") return json(r, { ok: true, data: [...REKAMAN, cbd, hubung ? { ...lpb, cbd_submission_id: "S-77", locked_reason: "sudah dibayar di muka lewat CBD D-77" } : lpb] });
        const satu = { record_id: "LPB-B-020", no_lpb: "LPB-B-020", principle: "PRINCIPLE B", invoice_no: "INV-B-20", tanggal: "2026-12-09", nilai: 12_500_000, cbd: "CBD TGL 4/12/26", lunas: false };
        if (p === "/payments/cbd/hubungan") return json(r, { ok: true, cbd: { submission_id: "S-77", draft_id: "D-77", principle: "PRINCIPLE B", tanggal: "2026-12-04", transfer_date: "2026-12-04", dibayar: 12_500_000, potongan: 0, performa: ["PERFORMA 7"], terkunci: "" }, terhubung: [], calon: [satu] });
        if (p === "/payments/cbd/hubungkan") {
            if (tolak) { tolak = false; return json(r, { ok: false, error: "LPB terhubung sudah diubah orang lain sejak dibuka; muat ulang lalu periksa lagi. Tidak ada yang diubah." }, 409); }
            hubung = true;
            return json(r, { ok: true, terhubung: 1 });
        }
        return "lewat";
    });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/payments", NAV);
    const main = page.locator("main");
    const tile = main.getByRole("group", { name: "Filter status" });
    await expect(tile.getByRole("button", { name: /Perlu dilengkapi/ })).toContainText("1 CBD, belum dihubungkan", NAV);
    const pendamping = main.getByRole("region", { name: "Saran untuk rekaman" });
    await expect(pendamping.getByText("1 LPB PRINCIPLE B bertanda CBD belum dihubungkan (Rp 12.500.000).")).toBeVisible();
    await pendamping.getByRole("button", { name: "Lihat semua" }).click();
    await main.locator(".fi-fbar-fields").getByLabel("Status").selectOption({ label: "CBD · belum dihubungkan" });
    await expect(main.getByRole("checkbox", { name: "Pilih LPB-B-020" })).toBeDisabled();
    await page.screenshot({ path: "test-results/pembayaran-cbd-lepas.png" });
    await pendamping.getByRole("button", { name: "Buka CBD PRINCIPLE B" }).click();
    await page.getByRole("dialog", { name: "CBD_77" }).getByRole("button", { name: "Hubungkan LPB…" }).click();
    const hub = page.getByRole("dialog", { name: "Hubungkan CBD PRINCIPLE B ke LPB?" });
    await hub.getByRole("checkbox", { name: /LPB-B-020/ }).check(NAV);
    await expect(hub.getByText("Nilai LPB cocok dengan CBD-nya.")).toBeVisible();
    await hub.getByRole("button", { name: "Simpan hubungan" }).click();
    await expect(hub.getByRole("alert")).toContainText("sudah diubah orang lain"); // ditolak = dialog tetap terbuka
    await hub.getByRole("button", { name: "Simpan hubungan" }).click();
    await expect(main.getByText("1 LPB terhubung ke CBD PRINCIPLE B.")).toBeVisible(NAV);
    expect(kirim.filter((k) => k.path === "/payments/cbd/hubungkan").at(-1)?.body).toEqual({ submission_id: "S-77", principle: "PRINCIPLE B", record_ids: ["LPB-B-020"], sebelum: [] });
    await expect(tile.getByRole("button", { name: /Selesai/ })).toContainText("1 terhubung ke CBD");
    await expect(pendamping.getByText(/bertanda CBD belum dihubungkan/)).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await noOverflow(page);
});
