/*
 * Tujuan: Fiori S6a Format SPPD (it08) — setelan gagal dimuat = Simpan terkunci (AM-019), nomor SPPD tidak boleh turun (D-05, validasi
 *   layar), Simpan hanya mengirim nomor bila diubah (+ expected_last_sequence), Restore backup pratinjau → pulihkan, ganti nama
 *   principal pratinjau → terapkan (terkunci dilewati, mapping Finance), Excel SPPD dengan baris terkunci tidak bisa diterapkan,
 *   master rekening kosong = EmptyState. Pendamping & Word SPPD: kesehatan rekening + 1-klik Samakan nama, Tes unduh contoh Word dari
 *   isian layar (tanpa tulis), Keranjang (1-klik hari ini/potongan, TRF tanpa rekening diblok, pratinjau surat A4, DF/VA dicentang
 *   sadar, Unduh Word SPPD), Pengajuan (Buat ulang Word SPPD nomor sama), Rekaman (1-klik pilih kelompok, sorot selisih/kembar).
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true = izin admin):
 *   `npx playwright test tests/fiori-pembayaran-sppd.spec.ts --config playwright.fiori-local.config.ts --workers=1`.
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
const html = (r: Route, status = 500) => r.fulfill({ status, headers: { ...CORS(), "content-type": "text/html" }, body: "<html>Internal Server Error</html>" });
const tahun = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date()).slice(0, 4);
// Owner 14 Des 2026: nomor SPPD per bulan — teks layar menyebut bulan & tahun WITA hari ini.
const bulanIni = `${["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"][Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar", month: "2-digit" }).format(new Date())) - 1]} ${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar", year: "numeric" }).format(new Date())}`;

const SETELAN = { last_sequence: 31, sequence_year: Number(tahun), number_template: "{seq:03d}/SPA/PDSB/{roman_month}/{year}", fixed_jaminan_date: "2026-02-19", maturity_months: 6, items_per_page: 7, updated_by: "betterauth|admin|admin.a@contoh.test" };
const BANK = [{ principle: "PT PRINCIPLE A", bank: "BANK A", rekening: "0213000000", penerima: "PT PRINCIPLE A", has_rekening: true }];
const LAPORAN = { matched: [{ web_name: "PRINCIPLE A", excel_name: "PT PRINCIPLE A", bank: "BANK A", rekening: "0213000000", penerima: "PT PRINCIPLE A" }], unmatched: ["PRINCIPLE C"], ambiguous: [], empty_rekening: [] };
type Kirim = { path: string; search: string; body: unknown };

async function mock(page: Page, ganti: (p: string, r: Route) => Promise<void> | void | "lewat" = () => "lewat") {
    const kirim: Kirim[] = [];
    await page.route((u) => u.host === "localhost:8000", async (r) => {
        if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: CORS() });
        const url = new URL(r.request().url());
        if (r.request().method() === "POST") {
            const ct = r.request().headers()["content-type"] ?? "";
            kirim.push({ path: url.pathname, search: url.search, body: ct.includes("json") ? r.request().postDataJSON() : "berkas" });
        }
        if (url.pathname === "/api/me") return json(r, { ok: true, csrf_token: "t" });
        if ((await ganti(url.pathname, r)) !== "lewat") return;
        if (url.pathname === "/payments/sppd/settings") return json(r, { ok: true, settings: SETELAN, next_sequence: 32, effective_last_sequence: 31, preview_number: "032/SPA/PDSB/X/2026" });
        if (url.pathname === "/api/bank-data") return json(r, { ok: true, items: BANK });
        if (url.pathname === "/api/bank-data/match-report") return json(r, { ok: true, report: LAPORAN });
        return json(r, { ok: true });
    });
    return kirim;
}

test("Format SPPD: gagal muat = Simpan terkunci; nomor tidak boleh turun; Simpan mengirim nomor hanya bila diubah", async ({ page }) => {
    let rusak = true;
    const kirim = await mock(page, (p, r) => {
        if (p === "/payments/sppd/settings" && r.request().method() === "GET" && rusak) return html(r);
        if (p === "/payments/sppd/settings" && r.request().method() === "POST") {
            const b = r.request().postDataJSON() as { maturity_months: number; last_sequence?: number };
            return json(r, { ok: true, settings: { ...SETELAN, maturity_months: b.maturity_months, last_sequence: b.last_sequence ?? 31 }, effective_last_sequence: b.last_sequence ?? 31, preview_number: b.last_sequence ? `0${b.last_sequence + 1}/SPA/PDSB/X/2026` : "032/SPA/PDSB/X/2026" });
        }
        return "lewat";
    });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/payments/sppd", NAV);
    const main = page.locator("main");
    await expect(main.getByRole("heading", { level: 1, name: "Format SPPD Bank Panin" })).toBeVisible(NAV);
    await expect(main.getByText("Setelan SPPD gagal dimuat")).toBeVisible(NAV);
    await expect(main.getByText("Simpan belum bisa dipakai agar nomor tidak mundur.", { exact: false })).toBeVisible();
    await expect(main.getByRole("button", { name: "Simpan…" })).toHaveCount(0); // batang bawah baru muncul bila ada isian yang berubah
    await expect(main.getByLabel("Nomor surat terakhir")).toHaveCount(0); // nilai bawaan tidak ditampilkan sebagai nilai tersimpan

    rusak = false;
    await main.getByRole("button", { name: "Coba lagi" }).click();
    const nomor = main.getByLabel("Nomor surat terakhir");
    await expect(nomor).toHaveValue("31");
    await expect(main.locator(".fi-attrs")).toContainText("032/SPA/PDSB/X/2026");

    await nomor.fill("28");
    await expect(main.getByText(`Nomor urut SPPD tidak boleh turun di dalam satu bulan: nomor terakhir ${bulanIni} adalah 031.`, { exact: false })).toBeVisible();
    await expect(main.locator(".fi-ftb")).toContainText("Perbaiki isian yang ditandai dulu.");
    await expect(main.getByRole("button", { name: "Simpan…" })).toBeDisabled();
    await page.screenshot({ path: "test-results/s6a-format-turun.png", fullPage: true });

    await nomor.fill("31");
    await main.getByLabel("Jatuh tempo bank (bulan)").fill("25");
    await expect(main.getByText("Jatuh tempo bank 1–24 bulan.")).toBeVisible();
    await main.getByLabel("Jatuh tempo bank (bulan)").fill("9");
    await main.getByRole("button", { name: "Simpan…" }).click();
    let dlg = page.getByRole("dialog");
    await expect(dlg.getByText("6 → 9")).toBeVisible();
    await dlg.getByRole("button", { name: "Simpan" }).click();
    await expect(main.getByText("Format SPPD tersimpan.")).toBeVisible();
    await expect(main.getByText("Jatuh tempo bank (bulan) 6 → 9", { exact: false })).toBeVisible();
    const pertama = kirim.filter((k) => k.path === "/payments/sppd/settings")[0].body as Record<string, unknown>;
    expect(pertama).toEqual({ number_template: SETELAN.number_template, fixed_jaminan_date: "2026-02-19", maturity_months: 9, items_per_page: 7 });

    await nomor.fill("35");
    await expect(main.locator(".fi-attrs")).toContainText(/036\/SPA\/PDSB\/[IVX]+\//); // pratinjau lokal dari templat
    await main.getByRole("button", { name: "Simpan…" }).click();
    dlg = page.getByRole("dialog");
    await expect(dlg.getByText("Nomor 032–035 tidak akan terbit.")).toBeVisible();
    await dlg.getByRole("button", { name: "Simpan" }).click();
    await expect(main.getByText("Nomor surat terakhir 31 → 35", { exact: false })).toBeVisible();
    const kedua = kirim.filter((k) => k.path === "/payments/sppd/settings")[1].body as Record<string, unknown>;
    expect(kedua).toMatchObject({ last_sequence: 35, expected_last_sequence: 31 });
});

test("Format SPPD: restore backup pratinjau → pulihkan (nomor naik); ganti nama pratinjau → terapkan; Excel dengan baris terkunci tidak bisa diterapkan", async ({ page }) => {
    const kirim = await mock(page, (p, r) => {
        const dry = new URL(r.request().url()).searchParams.get("dry_run");
        if (p === "/payments/sppd/restore-backup") return dry === "1"
            ? json(r, { ok: true, dry_run: true, can_apply: true, records: 3, submissions: 1, new_submissions: 1, draft_records: 1, sppd: { year: 2026, last_sequence_before: 30, max_restored: 45, last_sequence_after: 45, next_number: "046/SPA/PDSB/X/2026" }, conflicts: [] })
            : json(r, { ok: true, dry_run: false, mode: "restore_backup", added: 3, sppd: { last_sequence_before: 30, last_sequence_after: 45, next_number: "046/SPA/PDSB/X/2026" } });
        if (p === "/api/bank-data/replace-principle-name") {
            const b = r.request().postDataJSON() as { dry_run: number };
            return json(r, { ok: true, dry_run: b.dry_run === 1, matched: 2, replaced: 1, locked_skipped: 1, locked: [{ record_id: "LPB-B-007", reason: "sudah ditransfer" }], per_status: { Draf: 1, "Sudah Transfer": 1 }, finance_mapping: { old_name_has_mapping: true, new_name_has_mapping: false, needs_remap: true }, samples: ["LPB-C-1"] });
        }
        if (p === "/payments/sppd/upload") return json(r, { ok: true, dry_run: true, can_apply: false, updated: 1, unchanged: 0, changes: [{ record_id: "LPB-B-007", no_lpb: "LPB-B-007", principle: "PRINCIPLE B", fields: [{ field: "nilai_invoice", old: 1000, new: 1500 }] }], locked: [{ record_id: "LPB-B-007", no_lpb: "LPB-B-007", reason: "sudah ditransfer" }], not_found: [], errors: [], blocked_columns: ["AJUKAN"] });
        return "lewat";
    });
    await page.goto("/payments/sppd", NAV);
    const main = page.locator("main");
    await expect(main.getByLabel("Nomor surat terakhir")).toHaveValue("31", NAV);

    await main.getByRole("button", { name: "Pulihkan cadangan…" }).click();
    let dlg = page.getByRole("dialog");
    await expect(dlg.getByRole("button", { name: "Pulihkan" })).toBeDisabled();
    await dlg.getByLabel("Berkas cadangan PAYMENTS (.xlsx)").setInputFiles({ name: "backup_payments.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("x") });
    await expect(dlg.getByText("terakhir 30 → 45 (tertinggi di berkas 45); berikutnya 046/SPA/PDSB/X/2026; tidak pernah turun")).toBeVisible();
    expect(kirim.filter((k) => k.path === "/payments/sppd/restore-backup").map((k) => k.search)).toEqual(["?dry_run=1"]);
    await dlg.getByRole("button", { name: "Pulihkan 3 rekaman" }).click();
    await expect(main.getByText("Cadangan dipulihkan: 3 rekaman ditambahkan.")).toBeVisible();
    expect(kirim.filter((k) => k.path === "/payments/sppd/restore-backup").map((k) => k.search)).toEqual(["?dry_run=1", "?dry_run=0"]);

    await main.getByRole("button", { name: "Samakan nama…" }).click();
    dlg = page.getByRole("dialog");
    await expect(dlg.getByLabel("Nama lama (di rekaman)")).toHaveValue("PRINCIPLE C");
    await dlg.getByLabel("Nama baru (sesuai master rekening)").fill("PT PRINCIPLE C");
    await expect(dlg.getByRole("button", { name: "Terapkan" })).toBeDisabled();
    await dlg.getByRole("button", { name: "Pratinjau" }).click();
    await expect(dlg.getByText("1 rekaman terkunci (diajukan/ditransfer/terposting)")).toBeVisible();
    await expect(dlg.getByText("tersimpan dengan nama lama; atur ulang di Finance setelah ini")).toBeVisible();
    await dlg.getByRole("button", { name: "Terapkan ke 1 rekaman" }).click();
    await expect(main.getByText("1 rekaman diganti dari “PRINCIPLE C” menjadi “PT PRINCIPLE C”.")).toBeVisible();
    const ganti = kirim.filter((k) => k.path === "/api/bank-data/replace-principle-name").map((k) => k.body);
    expect(ganti).toEqual([{ old_name: "PRINCIPLE C", new_name: "PT PRINCIPLE C", dry_run: 1 }, { old_name: "PRINCIPLE C", new_name: "PT PRINCIPLE C", dry_run: 0 }]);

    await main.getByRole("button", { name: "Unggah Excel data SPPD…" }).click();
    dlg = page.getByRole("dialog");
    await dlg.getByLabel("Berkas Excel data SPPD (.xlsx/.xls)").setInputFiles({ name: "Data_SPPD_Okt.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("x") });
    await expect(dlg.getByText("LPB-B-007 (sudah ditransfer)")).toBeVisible();
    await expect(dlg.getByText("Nilai invoice Rp 1.000 → Rp 1.500", { exact: false })).toBeVisible();
    await expect(dlg.getByRole("button", { name: "Terapkan 1 perubahan" })).toBeDisabled();
    expect(kirim.filter((k) => k.path === "/payments/sppd/upload").map((k) => k.search)).toEqual(["?dry_run=1"]);
    await page.screenshot({ path: "test-results/s6a-format-excel-terkunci.png", fullPage: true });
});

test("Format SPPD: master rekening kosong = EmptyState (bukan galat), galat rekening = ErrorState; ponsel tanpa gulir samping", async ({ page }) => {
    let kosong = true;
    await mock(page, (p, r) => {
        if (p === "/api/bank-data") return kosong ? json(r, { ok: true, items: [] }) : html(r, 502);
        return "lewat";
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/payments/sppd", NAV);
    const main = page.locator("main");
    await expect(main.getByText("Data rekening tidak ditemukan")).toBeVisible(NAV);
    await expect(main.getByRole("button", { name: /upload|unggah master/i })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: "test-results/s6a-format-ponsel.png", fullPage: true });
    kosong = false;
    await main.getByRole("button", { name: "Muat ulang", exact: true }).click();
    await expect(main.getByText("Data rekening gagal dimuat")).toBeVisible();
    await expect(main.getByText("Data rekening tidak ditemukan")).toHaveCount(0);
});

// ── Pendamping & Word SPPD ──
const hariIni = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const tglId = (ymd: string) => { const [y, m, d] = ymd.split("-").map(Number); return `${d} ${BULAN[m - 1]} ${y}`; };
const tambahBulan = (ymd: string, n: number) => {
    const [y, m, d] = ymd.split("-").map(Number);
    const t = y * 12 + m - 1 + n, yy = Math.floor(t / 12), mm = t % 12, akhir = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
    return `${yy}-${String(mm + 1).padStart(2, "0")}-${String(Math.min(d, akhir)).padStart(2, "0")}`;
};

test("Format SPPD: pendamping kesehatan rekening (1-klik Samakan nama, 6 per halaman) + Tes unduh contoh Word dari isian layar tanpa tulis", async ({ page }) => {
    const kirim = await mock(page, (p, r) => (p === "/api/bank-data/match-report"
        ? json(r, { ok: true, report: { ...LAPORAN, ambiguous: ["PT D"], empty_rekening: [{ principle: "PT E", reason: "rekening kosong" }] } }) : "lewat"));
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/payments/sppd", NAV);
    const main = page.locator("main");
    const pendamping = main.getByRole("region", { name: "Pemeriksaan data rekening SPPD" });
    // Satu ringkasan di atas; tombol Samakan nama hanya di daftar per principal (dulu masalah yang sama tampil dua kali).
    const ringkas = pendamping.getByText("1 principal di rekaman tidak cocok dengan master rekening. 1 principal cocok dengan lebih dari satu rekening. 1 principal tanpa nomor rekening di master.", { exact: false });
    await expect(ringkas).toBeVisible(NAV);
    await expect(main.getByRole("button", { name: /^Samakan nama/ })).toHaveCount(2);
    await page.screenshot({ path: "test-results/sppd-format-pendamping.png", fullPage: true });

    await main.locator("#rekening .fi-page-bar").filter({ hasText: "PRINCIPLE C" }).getByRole("button", { name: "Samakan nama…" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByLabel("Nama lama (di rekaman)")).toHaveValue("PRINCIPLE C");
    await dlg.getByRole("button", { name: "Batal" }).click();

    await pendamping.getByRole("button", { name: "Pakai 6 per halaman" }).click();
    await expect(main.getByLabel("Transfer per halaman")).toHaveValue("6");
    await expect(pendamping.getByText("Halaman 1 hanya muat", { exact: false })).toHaveCount(0);

    const satu = main.getByRole("link", { name: "Tes unduh contoh Word (1 lembar)" });
    const url = new URL((await satu.getAttribute("href"))!);
    expect(url.origin + url.pathname).toBe("http://localhost:8000/payments/sppd/preview-docx");
    expect(Object.fromEntries(url.searchParams)).toEqual({ halaman: "1", date: hariIni(), number_template: SETELAN.number_template, fixed_jaminan_date: "2026-02-19", maturity_months: "6", items_per_page: "6" });
    expect(new URL((await main.getByRole("link", { name: "Tes unduh contoh Word (multi-halaman)" }).getAttribute("href"))!).searchParams.get("halaman")).toBe("multi");
    await main.getByText("Ubah pola nomor surat").click();
    await main.getByLabel("Pola nomor surat").fill("SPPD/{year}");
    await expect(main.getByRole("button", { name: "Tes unduh contoh Word (1 lembar)" })).toBeDisabled();
    expect(kirim.filter((k) => k.path !== "/api/me")).toEqual([]); // pratinjau & pendamping tidak menulis apa pun
});

const CART_A4 = { ok: true, method: "BANK_PANIN", method_label: "Bank Panin", target_payment_date: "2026-01-05", items: [
    { no: 1, group_key: "PRINCIPLE A||LPB", principle: "PRINCIPLE A", tipe_pengajuan: "LPB", total: 31_350_000, invoice_concat: "INV-A-1", potongan: 0, nilai_pembayaran: 31_350_000, jenis_pembayaran: "", keterangan: "", gap_nilai: -900_000 },
    { no: 2, group_key: "PRINCIPLE K||LPB", principle: "PRINCIPLE K", tipe_pengajuan: "LPB", total: 5_000_000, invoice_concat: "INV-K-1", potongan: 0, nilai_pembayaran: 5_000_000, jenis_pembayaran: "", keterangan: "", gap_nilai: 0 },
] };

test("Keranjang: pendamping 1-klik (hari ini, potongan), TRF tanpa rekening diblok, pratinjau surat A4, DF/VA wajib dicentang, Unduh Word SPPD", async ({ page }) => {
    const kirim = await mock(page, (p, r) => {
        const u = new URL(r.request().url());
        if (p === "/payments/cart-info") return json(r, CART_A4);
        if (p === "/api/bank-data/lookup") return u.searchParams.get("principle") === "PRINCIPLE A"
            ? json(r, { ok: true, status: "matched", data: { principle: "PT PRINCIPLE A", bank: "Bank Central Asia", rekening: "0012345678", penerima: "PT Principle A Nusantara Sejahtera Abadi Makmur Indonesia Timur Tbk", has_rekening: true } })
            : json(r, { ok: true, status: "matched", data: { principle: "PT PRINCIPLE K", bank: "DF", rekening: "", penerima: "PT PRINCIPLE K", has_rekening: false } });
        if (p === "/payments/sppd/settings") return json(r, { ok: true, settings: SETELAN, effective_last_sequence: 31, preview_number: u.searchParams.get("date") === "2031-01-02" ? "001/SPA/PDSB/I/2031" : "032/SPA/PDSB/XII/2026" });
        if (p === "/payments/cart/submit") return json(r, { ok: true, submission_id: "c41e0d27", files: [{ label: "Invoice PRINCIPLE A (LPB)", url: "/payments/files/invoice_c41e0d27_a.xlsx" }, { label: "SPPD Bank Panin", url: "/payments/files/sppd_c41e0d27.docx" }] });
        if (p === "/payments/submissions/c41e0d27") return json(r, { ok: true, data: { total_pembayaran: 35_450_000 } });
        return "lewat";
    });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/payments/cart/7f3c91ab", NAV);
    const main = page.locator("main");
    const pendamping = main.getByRole("region", { name: "Saran untuk keranjang" });
    await expect(pendamping.getByText("Tanggal bayar sudah lewat (05/01/2026).")).toBeVisible(NAV);
    await pendamping.getByRole("button", { name: "Pakai hari ini (WITA)" }).click();
    await expect(main.getByLabel("Tanggal bayar Finance")).toHaveValue(hariIni());
    await expect(pendamping.getByText("Tanggal bayar sudah lewat", { exact: false })).toHaveCount(0);
    await expect(pendamping.getByText("PRINCIPLE A: potongan Rp 0 padahal nilai di Accurate lebih kecil Rp 900.000 dari invoice.")).toBeVisible();
    await expect(pendamping.getByRole("button", { name: "Isi potongan klaim Rp 900.000" })).toBeVisible();
    await pendamping.getByRole("button", { name: "Isi potongan pembelian Rp 900.000" }).click();
    await expect(main.getByLabel("Potongan pembelian PRINCIPLE A")).toHaveValue("900000");
    await expect(main.getByLabel("Potongan klaim PRINCIPLE A")).toHaveValue("");

    await main.getByLabel("Jenis pembayaran PRINCIPLE A").selectOption("TRF");
    await main.getByLabel("Jenis pembayaran PRINCIPLE K").selectOption("TRF");
    await expect(pendamping.getByText("PRINCIPLE K: nomor rekening kosong di master, jenis TRF.")).toBeVisible();
    await expect(pendamping.getByRole("link", { name: "Buka data rekening" })).toHaveAttribute("href", "/payments/sppd#rekening");
    await expect(main.locator(".fi-ftb")).toContainText("Nomor rekening PRINCIPLE K kosong di master; jenis TRF akan mencetak SPPD tanpa rekening.");
    await expect(main.getByRole("button", { name: "Ajukan ke Finance…" })).toBeDisabled();

    await main.getByRole("button", { name: "Pratinjau surat SPPD (A4)…" }).click();
    const surat = page.getByRole("dialog");
    const lembar = surat.getByRole("document");
    await expect(lembar.getByText(`Makassar, ${tglId(hariIni())}`)).toBeVisible();
    await expect(lembar.getByText("032/SPA/PDSB/XII/2026 (perkiraan)")).toBeVisible();
    await expect(lembar.getByText("19 Februari 2026")).toBeVisible();
    await expect(lembar.getByText(tglId(tambahBulan(hariIni(), 6)), { exact: false }).last()).toBeVisible(); // jatuh tempo tanpa huruf besar
    await expect(lembar.getByText(": PT Principle A Nusantara Sejahtera Abadi Makmur Indonesia Timur Tbk")).toBeVisible();
    await expect(lembar.getByText(": 0012345678")).toBeVisible();
    await expect(lembar.getByText(": Rp 30.450.000")).toBeVisible();
    await expect(lembar.locator("dd[data-kosong=true]")).toHaveText(": (kosong)");
    await expect(surat.getByText("1 lembar A4 · 2 penerima")).toBeVisible();
    expect(await lembar.locator(".fi-a4").evaluate((el) => el.getBoundingClientRect().height / el.getBoundingClientRect().width)).toBeCloseTo(297 / 210, 1);
    await page.waitForTimeout(400); // animasi masuk dialog selesai sebelum tangkapan
    await lembar.screenshot({ path: "test-results/sppd-keranjang-a4.png" });
    await surat.getByRole("button", { name: "Tutup" }).click();
    // Owner 16 Des 2026: surat bertanggal BAYAR; bulan nomor dan jatuh tempo bank mengikuti tanggal itu.
    await main.getByLabel("Tanggal bayar Finance").fill("2031-01-02");
    await main.getByRole("button", { name: "Pratinjau surat SPPD (A4)…" }).click();
    await expect(lembar.getByText("Makassar, 2 Januari 2031")).toBeVisible();
    await expect(lembar.getByText("001/SPA/PDSB/I/2031 (perkiraan)")).toBeVisible();
    await expect(lembar.getByText("2 Juli 2031", { exact: false })).toBeVisible();
    await surat.getByRole("button", { name: "Tutup" }).click();
    await main.getByLabel("Tanggal bayar Finance").fill(hariIni());

    await main.getByLabel("Jenis pembayaran PRINCIPLE K").selectOption("DF");
    await expect(pendamping.getByText("PRINCIPLE K: DF tanpa nomor rekening.")).toBeVisible();
    await main.getByRole("button", { name: "Ajukan ke Finance…" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByRole("button", { name: "Ajukan ke Finance" })).toBeDisabled();
    await expect(dlg.getByText("Centang dulu bahwa SPPD memuat rekening kosong untuk DF.")).toBeVisible();
    await dlg.getByRole("checkbox", { name: /Saya sadar baris Nomor Rekening di SPPD kosong untuk PRINCIPLE K/ }).check();
    await dlg.getByRole("button", { name: "Ajukan ke Finance" }).click();
    await expect(main.getByText("Pengajuan c41e0d27 dibuat.")).toBeVisible();
    expect(kirim.find((k) => k.path === "/payments/cart/submit")?.body).toMatchObject({ target_payment_date: hariIni(), items: [
        { group_key: "PRINCIPLE A||LPB", jenis_pembayaran: "TRF", potongan: 900000, nilai_pembayaran: 30450000, potongan_rinci: { klaim: 0, pembelian: 900000 } },
        { group_key: "PRINCIPLE K||LPB", jenis_pembayaran: "DF", potongan: 0, nilai_pembayaran: 5000000 },
    ] });
    await expect(main.getByRole("link", { name: "Unduh Word SPPD (A4)" })).toHaveAttribute("href", "http://localhost:8000/payments/files/sppd_c41e0d27.docx");
    await expect(main.getByRole("list", { name: "Berkas pengajuan" }).getByRole("link", { name: "Unduh" })).toHaveCount(2);
});

const DETAIL = { id: "1f2e3d4c", sppd_no: "031/SPA/PDSB/X/2026", created_at: "2026-10-09 02:00:00", created_at_wita: "2026-10-09 10:00:00", created_by: "betterauth|staff|staf.a@contoh.test",
    target_payment_date: "2026-10-10", method: "BANK_PANIN", route_label: "Bank Panin (SPPD)", record_count: 0, principles: [], total_invoice: 0, total_potongan: 0, total_pembayaran: 0,
    transfer: {}, posting: {}, status: "kosong", status_label: "Tanpa rekaman", file_count: 2, records: [], cart_items: {} };

test("Pengajuan: Buat ulang Word SPPD — berkas hilang, nomor sama, perubahan master tampil, lalu Unduh Word muncul", async ({ page }) => {
    let ada = false;
    const kirim = await mock(page, (p, r) => {
        if (p === "/payments/submissions/1f2e3d4c") return json(r, { ok: true, data: { ...DETAIL, files: ada ? [{ label: "SPPD Bank Panin", name: "sppd_1f2e3d4c.docx", url: "/payments/files/sppd_1f2e3d4c.docx" }] : [] } });
        if (p === "/payments/submissions/1f2e3d4c/regenerate-sppd") {
            ada = true;
            return json(r, { ok: true, sppd_no: "031/SPA/PDSB/X/2026", sppd_date: "2026-10-09", settings_tercatat: true, changes: [{ principle: "PT ABC", field: "penerima", old: "PT Typo", new: "PT Benar" }], file: { name: "sppd_1f2e3d4c.docx" } });
        }
        return "lewat";
    });
    await page.goto("/payments/pengajuan/1f2e3d4c", NAV);
    const main = page.locator("main");
    await expect(main.getByText("Berkas Word SPPD tidak ditemukan; buat ulang dengan nomor yang sama.")).toBeVisible(NAV);
    await expect(main.getByRole("link", { name: "Unduh Word SPPD (A4)" })).toHaveCount(0);
    await main.getByRole("button", { name: "Buat ulang Word SPPD…" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByText("031/SPA/PDSB/X/2026 (tetap; urutan tidak naik)")).toBeVisible();
    await expect(dlg.getByText("dari master rekening saat ini")).toBeVisible();
    await page.waitForTimeout(400);
    await page.screenshot({ path: "test-results/sppd-buat-ulang-dialog.png" });
    await dlg.getByRole("button", { name: "Buat ulang" }).click();
    await expect(main.getByText("Word SPPD 031/SPA/PDSB/X/2026 dibuat ulang dengan nomor yang sama.")).toBeVisible();
    await expect(main.getByText("PT ABC atas nama PT Typo → PT Benar", { exact: false })).toBeVisible();
    await expect(main.getByRole("link", { name: "Unduh Word SPPD (A4)" })).toHaveAttribute("href", "http://localhost:8000/payments/files/sppd_1f2e3d4c.docx");
    expect(kirim.filter((k) => k.path.endsWith("/regenerate-sppd")).length).toBe(1);
    await page.screenshot({ path: "test-results/sppd-buat-ulang-hasil.png", fullPage: true });
});

const SIAP = { tipe_pengajuan: "LPB", tgl_setor: "2026-11-02", tgl_invoice: "2026-11-01", status_pembayaran: "", locked_reason: "", nilai_invoice: "10.000.000", nilai_win: 10_000_000 };
const REKAMAN_P = [
    { ...SIAP, record_id: "LPB-A-1", no_lpb: "LPB-A-1", principle: "PRINCIPLE A", invoice_no: "INV-A-1", jt_invoice: "2026-11-20", tgl_pembayaran: "2026-12-01" },
    { ...SIAP, record_id: "LPB-A-2", no_lpb: "LPB-A-2", principle: "PRINCIPLE A", invoice_no: "INV-A-2", jt_invoice: "2026-11-25", tgl_pembayaran: "2026-12-01", nilai_win: 9_250_000 },
    { ...SIAP, record_id: "LPB-A-3", no_lpb: "LPB-A-3", principle: "PRINCIPLE A", invoice_no: "INV-A-3", jt_invoice: "2026-12-01", tgl_pembayaran: "2026-12-01" },
    { ...SIAP, record_id: "LPB-B-1", no_lpb: "LPB-B-1", principle: "PRINCIPLE B", invoice_no: "INV-B-1", jt_invoice: "2026-12-20", tgl_pembayaran: "2026-12-20" },
    { ...SIAP, record_id: "LPB-B-2", no_lpb: "LPB-B-2", principle: "PRINCIPLE B", invoice_no: "", jt_invoice: "2026-12-20", tgl_pembayaran: "2026-12-20" },
];

test("Rekaman: pendamping — 1-klik pilih kelompok principal + tanggal bayar pabrik, sorot selisih dengan Accurate, lengkapi rekaman kurang 1 isian", async ({ page }) => {
    await mock(page, (p, r) => (p === "/payments/data" ? json(r, { ok: true, data: REKAMAN_P }) : "lewat"));
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/payments", NAV);
    const main = page.locator("main");
    const pendamping = main.getByRole("region", { name: "Saran untuk rekaman" });
    await expect(pendamping.getByText("1 rekaman siap punya selisih dengan Accurate ≥ Rp 1.000.")).toBeVisible(NAV);
    await expect(pendamping.getByRole("status")).toHaveCount(1); // diringkas satu baris
    await pendamping.getByRole("button", { name: "Lihat semua" }).click();
    await expect(pendamping.getByText("3 rekaman PRINCIPLE A tanggal bayar pabrik 01/12/2026 siap diajukan bersama.")).toBeVisible();
    await page.screenshot({ path: "test-results/sppd-rekaman-pendamping.png", fullPage: true });

    await pendamping.getByRole("button", { name: "Pilih kelompok ini" }).click();
    await expect(main.getByText("Saran: 3 rekaman")).toBeVisible();
    await expect(main.getByText("3 dipilih")).toBeVisible();
    await expect(main.getByRole("table", { name: "Rekaman" }).getByText("LPB-B-1")).toHaveCount(0);
    await expect(main.getByRole("button", { name: "Buat keranjang…" })).toBeEnabled();
    await expect(pendamping.getByText("3 rekaman PRINCIPLE A tanggal bayar pabrik", { exact: false })).toHaveCount(0); // sudah terpilih utuh

    await pendamping.getByRole("button", { name: "Tampilkan yang berselisih" }).click();
    await expect(main.getByText("Saran: 1 rekaman")).toBeVisible();
    await expect(main.getByRole("table", { name: "Rekaman" }).getByText("LPB-A-2")).toBeVisible();
    await expect(main.getByRole("table", { name: "Rekaman" }).getByText("LPB-A-1")).toHaveCount(0);

    await pendamping.getByRole("button", { name: "Lengkapi LPB-B-2" }).click();
    await expect(page.getByRole("dialog").getByRole("heading", { name: "LPB-B-2" })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

const FMT = "PT. FORISA NUSAPERSADA (MT)";
const CART_VA = { ok: true, method: "BANK_PANIN", method_label: "Bank Panin", target_payment_date: "2099-01-05", items: [
    { no: 1, group_key: `${FMT}||LPB`, principle: FMT, tipe_pengajuan: "LPB", total: 3_500_000, invoice_concat: "INV-F1, INV-F2", potongan: 0, nilai_pembayaran: 3_500_000, jenis_pembayaran: "", keterangan: "", gap_nilai: 0,
        rekaman: [
            { record_id: "LPB/2612/FRMT0001", no_lpb: "LPB/2612/FRMT0001", invoice_no: "INV-F1", nilai_invoice: 1_000_000, nomor_va: "" },
            { record_id: "LPB/2612/FRMT0002", no_lpb: "LPB/2612/FRMT0002", invoice_no: "INV-F2", nilai_invoice: 2_500_000, nomor_va: "" },
        ] },
] };

test("Keranjang VA per transaksi (Forisa MT): wajib VA, No. VA per invoice (wajib, angka), satu VA untuk beberapa invoice = satu transfer, tanpa potongan, SPPD per VA", async ({ page }) => {
    const kirim = await mock(page, (p, r) => {
        if (p === "/payments/cart-info") return json(r, CART_VA);
        if (p === "/api/bank-data/lookup") return json(r, { ok: true, status: "matched", data: { principle: FMT, bank: "BANK PERMATA", rekening: "0000000009", penerima: "PT FORISA NUSAPERSADA", has_rekening: true, va_per_transaksi: true } });
        if (p === "/payments/sppd/settings") return json(r, { ok: true, settings: SETELAN, effective_last_sequence: 31, preview_number: "032/SPA/PDSB/XII/2026" });
        if (p === "/payments/cart/submit") return json(r, { ok: true, submission_id: "va000001", files: [{ label: "SPPD Bank Panin", url: "/payments/files/sppd_va000001.docx" }] });
        if (p === "/payments/submissions/va000001") return json(r, { ok: true, data: { total_pembayaran: 3_500_000 } });
        return "lewat";
    });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/payments/cart/7f3c91ab", NAV);
    const main = page.locator("main");
    const pendamping = main.getByRole("region", { name: "Saran untuk keranjang" });
    await expect(main.getByText("VA per transaksi", { exact: true })).toBeVisible(NAV);
    await expect(pendamping.getByText(`${FMT} dibayar ke virtual account yang berbeda tiap transaksi.`)).toBeVisible();
    await pendamping.getByRole("button", { name: "Ubah ke VA" }).click();
    await expect(main.getByLabel(`Jenis pembayaran ${FMT}`)).toHaveValue("VA");
    const va1 = main.getByLabel("No. VA INV-F1"), va2 = main.getByLabel("No. VA INV-F2");
    await expect(pendamping.getByText(`${FMT}: 2 invoice belum punya No. VA yang sah.`)).toBeVisible();
    await expect(main.locator(".fi-ftb")).toContainText("Isi No. VA yang sah untuk setiap invoice berjenis VA.");
    // Owner 19 Des 2026: satu VA untuk beberapa invoice = satu transfer sebesar jumlahnya, di layar dan di surat.
    await va1.fill("8001 0000 0000 0001");
    await main.getByRole("button", { name: "Pakai VA 8001000000000001 untuk 1 invoice yang kosong" }).click();
    await expect(va2).toHaveValue("8001000000000001");
    await expect(main.getByText(/^1 transfer: VA 8001000000000001 · 2 invoice · Rp\s3\.500\.000$/)).toBeVisible();
    await expect(pendamping.getByText(/belum punya No\. VA yang sah/)).toHaveCount(0);
    await main.getByRole("button", { name: "Pratinjau surat SPPD (A4)…" }).click();
    const gabung = page.getByRole("dialog").getByRole("document");
    await expect(gabung.getByText(": 8001000000000001")).toHaveCount(1);
    await expect(gabung.getByText(": Rp 3.500.000")).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Tutup" }).click();
    await va2.fill("12ab");
    await expect(main.getByText("No. VA harus 8–30 digit angka.")).toBeVisible();
    await va2.fill("8001-0000-0000-0002");
    await main.getByLabel(`Potongan klaim ${FMT}`).fill("60");
    await main.getByLabel(`Potongan pembelian ${FMT}`).fill("40");
    await expect(pendamping.getByText(`${FMT}: potongan tidak bisa dipakai untuk VA.`)).toBeVisible();
    await expect(main.locator(".fi-ftb")).toContainText("VA menagih nominal persis tiap invoice.");
    await pendamping.getByRole("button", { name: "Kosongkan potongan" }).click();
    await expect(main.getByLabel(`Potongan klaim ${FMT}`)).toHaveValue("");
    await expect(main.getByLabel(`Potongan pembelian ${FMT}`)).toHaveValue("");

    await main.getByRole("button", { name: "Pratinjau surat SPPD (A4)…" }).click();
    const lembar = page.getByRole("dialog").getByRole("document");
    await expect(lembar.getByText(": 8001000000000001")).toBeVisible();
    await expect(lembar.getByText(": 8001000000000002")).toBeVisible();
    await expect(lembar.getByText(": Rp 1.000.000")).toBeVisible();
    await expect(lembar.getByText(": Rp 2.500.000")).toBeVisible();
    await expect(lembar.getByText("0000000009")).toHaveCount(0);
    await page.waitForTimeout(400);
    await lembar.screenshot({ path: "test-results/sppd-va-a4.png" });
    await page.getByRole("dialog").getByRole("button", { name: "Tutup" }).click();

    await main.getByRole("button", { name: "Ajukan ke Finance…" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Ajukan ke Finance" }).click();
    await expect(main.getByText("Pengajuan va000001 dibuat.")).toBeVisible();
    expect(kirim.find((k) => k.path === "/payments/cart/submit")?.body).toMatchObject({
        items: [{ group_key: `${FMT}||LPB`, jenis_pembayaran: "VA", potongan: 0 }],
        nomor_va: { "LPB/2612/FRMT0001": "8001000000000001", "LPB/2612/FRMT0002": "8001000000000002" },
    });
});

test("Keranjang VA Non Panin (URC): baris transfer menulis nilai sesudah potongan, per No. VA; potongan salah = tanda kosong", async ({ page }) => {
    const URC = "PT CONTOH VA TETAP";
    const inv = (n: number, nilai: number) => ({ record_id: `LPB-V${n}`, no_lpb: `LPB-V${n}`, invoice_no: `INV-V${n}`, nilai_invoice: nilai, nomor_va: "7000000000000001" });
    await mock(page, (p, r) => (p === "/payments/cart-info" ? json(r, { ok: true, method: "NON_PANIN", method_label: "Non Panin", target_payment_date: "2099-01-05", items: [
        { no: 1, group_key: `${URC}||LPB`, principle: URC, tipe_pengajuan: "LPB", total: 10_000_000, invoice_concat: "INV-V1, INV-V2, INV-V3", potongan: 0, nilai_pembayaran: 10_000_000, jenis_pembayaran: "VA", keterangan: "", gap_nilai: 0,
            rekaman: [inv(1, 4_000_000), inv(2, 1_000_000), inv(3, 5_000_000)] },
    ] }) : "lewat"));
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/payments/cart/7f3c91ab", NAV);
    const main = page.locator("main");
    const potongan = main.getByLabel(`Potongan klaim ${URC}`);
    await expect(main.getByText(/^1 transfer: VA 7000000000000001 · 3 invoice · Rp\s10\.000\.000$/)).toBeVisible(NAV);
    await potongan.fill("7500000");
    await expect(main.getByText(/^1 transfer: VA 7000000000000001 · 3 invoice · Rp\s2\.500\.000$/)).toBeVisible();
    await page.screenshot({ path: "test-results/sppd-transfer-sesudah-potongan.png", fullPage: true });
    await main.getByLabel("No. VA INV-V3").fill("7000000000000002");
    await expect(main.getByText(/^2 transfer: VA 7000000000000001 · 2 invoice · Rp\s1\.250\.000; VA 7000000000000002 · 1 invoice · Rp\s1\.250\.000$/)).toBeVisible();
    await potongan.fill("abc");
    await expect(main.getByText(/^2 transfer: VA 7000000000000001 · 2 invoice · -; VA 7000000000000002 · 1 invoice · -$/)).toBeVisible();
});
