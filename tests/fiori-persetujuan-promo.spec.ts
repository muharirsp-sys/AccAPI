/*
 * Tujuan: layar Persetujuan Promo (/persetujuan-promo, owner Q795A-C): SM melihat uji otomatis, tabrakan, beda, dampak, lalu menyetujui dengan alasan;
 *   tombol hanya yang dikirim server; penolakan server tetap di dialog; tautan ?id=; keadaan memuat/kosong/galat; ponsel tanpa gulir menyamping.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: endpoint di-mock page.route (tanpa DB, tanpa Accurate). Data contoh generik.
 * Side Effects: tangkapan di test-results/.
 */
import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NAV = { timeout: 60_000 } as const, PADA = "2026-12-23T01:00:00.000Z";
const baris = (o: object = {}) => ({ id: 7, draftId: "d1", principal: "PRINCIPLE A", surat: ["SURAT-A/12"], namaProgram: "Program A", versi: 2, status: "menunggu_sm", mulai: "2026-12-01", akhir: "2026-12-31", jumlahAturan: 3, diajukanNama: "Admin Promo", diajukanPada: PADA, giliranSaya: true, ...o });
const LAIN = baris({ id: 5, surat: ["SURAT-B/12"], namaProgram: "Program B", versi: 1, status: "disetujui", giliranSaya: false });
const rinci = (o: object = {}) => ({
    ok: true, ...baris(), riwayat: [{ aksi: "ajukan", oleh: "a", nama: "Admin Promo", pada: PADA, catatan: "persen naik" }],
    simulasi: { ok: true, suratProgram: "SURAT-A/12", ruleCount: 3, groups: [], refused: [], notes: [], warnings: [], trial: { lines: 10, explained: 10, noDiscount: 0, unexplained: [] } },
    ujiPeriode: [{ surat: "SURAT-A/12", mulai: "2026-12-01", akhir: "2026-12-31", galat: null, kasus: [{ nama: "Hari pertama", tanggal: "2026-12-01", harus: true, jadi: true }, { nama: "Tanggal kosong", tanggal: "", harus: false, jadi: false }] }],
    ujiAmbang: [{ surat: "SURAT-A/12", kelompok: "G", ambang: "12 PCS", galat: null }],
    konflik: [{ suratLain: "SURAT-B/12", dari: "2026-12-10", sampai: "2026-12-31", baru: "DISC_PCT:3", lain: "DISC_PCT:5", barang: ["A-001", "A-002"] }],
    dampak: { mulai: "2026-12-01", baris: 1200, nilai: 45_000_000, toko: 80, barang: 3 },
    perubahan: { baru: 1, hilang: 0, sama: 1, berubah: [{ kode: "A-001", nama: "BARANG 1", apa: "manfaat", dari: "DISC_PCT:2", jadi: "DISC_PCT:3" }] },
    suratMilik: ["SURAT-A/12"], peserta: [{ nama: "SURAT-A/12", toko: 95 }], pesertaBerubah: { tambah: 0, kurang: 0 }, bukti: { nama: "ttd.pdf", sama: true, dinyatakan: "Admin Promo" }, aksi: ["setujui", "kembalikan"], ...o,
});
async function pasang(page: Page, o: { daftar?: object[]; rincian?: object; post?: (b: Record<string, unknown>) => { status: number; body: object } } = {}) {
    const kirim: Record<string, unknown>[] = [];
    await page.route((u) => u.pathname === "/api/promo-rule/pengajuan", (r) => {
        if (r.request().method() === "POST") { const b = r.request().postDataJSON(); kirim.push(b); const h = o.post?.(b) ?? { status: 200, body: { ok: true, status: "menunggu_accounting" } }; return r.fulfill(json(h.body, h.status)); }
        return r.fulfill(json(new URL(r.request().url()).searchParams.get("id") ? rinci(o.rincian) : { ok: true, rows: o.daftar ?? [baris(), LAIN] }));
    });
    return kirim;
}

test("SM: hanya yang menunggu dirinya tampil dulu; tabrakan wajib alasan; penolakan server tetap di dialog", async ({ page }) => {
    let tolak = true;
    const kirim = await pasang(page, { post: () => tolak ? { status: 409, body: { error: "Daftar toko peserta berubah sejak diajukan." } } : { status: 200, body: { ok: true, status: "menunggu_accounting" } } });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/persetujuan-promo", NAV);
    const main = page.locator("main"), daftar = main.getByRole("list", { name: "Daftar pengajuan" });
    await expect(daftar.getByRole("listitem")).toHaveCount(1, NAV);
    await daftar.getByRole("button").first().click();
    await expect(page).toHaveURL(/\?id=7$/);
    await expect(main.getByRole("list", { name: "Surat yang bentrok" })).toContainText("SURAT-B/12 memberi 5%, surat ini 3%");
    await expect(main.getByRole("region", { name: "Uji otomatis" })).toContainText("2 kelompok lulus");
    await expect(main.getByRole("list", { name: "Isi yang berubah" })).toContainText("2% menjadi 3%");
    await expect(main.getByRole("region", { name: "Faktur yang sudah terbit di periode ini" })).toContainText("tidak ada faktur yang diubah");
    await expect(main.getByRole("button", { name: "Hentikan program…" })).toHaveCount(0);
    await page.screenshot({ path: "test-results/persetujuan-promo.png", fullPage: true });
    await main.getByRole("button", { name: "Setujui…" }).click();
    const dlg = page.getByRole("dialog"), ok = dlg.getByRole("button", { name: "Setujui", exact: true });
    await expect(dlg).toContainText("belum berlaku");
    await expect(ok).toBeDisabled();
    await dlg.getByLabel("Alasan").fill("surat B selesai lebih awal");
    await ok.click();
    await expect(dlg.getByRole("alert")).toContainText("Daftar toko peserta berubah sejak diajukan.");
    await expect(dlg.getByLabel("Alasan")).toHaveValue("surat B selesai lebih awal");
    tolak = false;
    await ok.click();
    await expect(dlg).toBeHidden();
    expect(kirim.at(-1)).toEqual({ id: 7, aksi: "setujui", catatan: "surat B selesai lebih awal" });
    await expect(main.getByText("SURAT-A/12 diteruskan ke Accounting.")).toBeVisible();
});

test("Accounting: langkah terakhir menyebut akibatnya; tanpa tabrakan catatan boleh kosong; bukti berubah diberi tahu", async ({ page }) => {
    const kirim = await pasang(page, { daftar: [baris({ status: "menunggu_accounting" })], rincian: { status: "menunggu_accounting", konflik: [], perubahan: null, dampak: null, bukti: { nama: "ttd.pdf", sama: false, dinyatakan: "Admin Promo" }, pesertaBerubah: { tambah: 2, kurang: 1 } }, post: () => ({ status: 200, body: { ok: true, status: "disetujui", aturan: 3 } }) });
    await page.goto("/persetujuan-promo?id=7", NAV);
    const main = page.locator("main");
    await expect(main.getByText("Bukti atau pernyataan berubah sejak diajukan.")).toBeVisible(NAV);
    await expect(main.getByText("2 toko ditambah, 1 dikurangi")).toBeVisible();
    await main.getByRole("button", { name: "Setujui…" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg).toContainText("3 aturan langsung dipakai pemeriksaan faktur");
    await dlg.getByRole("button", { name: "Setujui", exact: true }).click();
    await expect(main.getByText("SURAT-A/12 disetujui. 3 aturan dipakai pemeriksaan faktur.")).toBeVisible();
    expect(kirim).toEqual([{ id: 7, aksi: "setujui", catatan: "" }]);
});

test("tanpa giliran: tombol tidak ada dan sebabnya tertulis; yang disetujui tampil sebagai berlaku atau selesai menurut tanggal", async ({ page }) => {
    await pasang(page, { daftar: [baris({ giliranSaya: false }), LAIN, baris({ id: 4, surat: ["SURAT-C/20"], status: "disetujui", mulai: "2020-01-01", akhir: "2020-01-31", giliranSaya: false })], rincian: { aksi: [] } });
    await page.goto("/persetujuan-promo", NAV);
    const main = page.locator("main"), daftar = main.getByRole("list", { name: "Daftar pengajuan" });
    await daftar.getByRole("button").first().click(NAV);
    await expect(main.getByText("Yang mengajukan tidak bisa menyetujui pengajuannya sendiri")).toBeVisible();
    await expect(main.getByRole("button", { name: "Setujui…" })).toHaveCount(0);
    await main.getByLabel("Tampilkan").selectOption("berlaku");
    await expect(daftar.getByRole("listitem")).toHaveCount(2);
    await expect(daftar.getByRole("listitem").filter({ hasText: "SURAT-C/20" })).not.toContainText("Berlaku");
});

test("kosong dan galat dibedakan; ponsel tanpa gulir menyamping", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await pasang(page, { daftar: [] });
    await page.goto("/persetujuan-promo", NAV);
    const main = page.locator("main");
    await expect(main.getByText("Belum ada pengajuan")).toBeVisible(NAV);
    await page.unrouteAll();
    await page.route((u) => u.pathname === "/api/promo-rule/pengajuan", (r) => r.fulfill(json({ error: "Database sibuk" }, 503)));
    await page.reload();
    await expect(main.getByText("Daftar pengajuan belum bisa ditampilkan")).toBeVisible(NAV);
    await page.unrouteAll();
    await pasang(page);
    await main.getByRole("button", { name: "Coba lagi" }).click();
    await main.getByRole("list", { name: "Daftar pengajuan" }).getByRole("button").first().click();
    await expect(main.getByRole("list", { name: "Surat yang bentrok" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: "test-results/persetujuan-promo-ponsel.png", fullPage: true });
});

test("hentikan menyebut surat yang berhenti dan yang sudah memakai versi lain", async ({ page }) => {
    const dua = { surat: ["SURAT-A/12", "SURAT-B/13"], status: "disetujui" };
    await pasang(page, { daftar: [baris({ ...dua, giliranSaya: false })], rincian: { ...dua, suratMilik: ["SURAT-B/13"], aksi: ["hentikan"] } });
    await page.goto("/persetujuan-promo", NAV);
    const main = page.locator("main");
    await main.getByLabel("Tampilkan").selectOption("semua");
    await main.getByRole("list", { name: "Daftar pengajuan" }).getByRole("button").first().click(NAV);
    await main.getByRole("button", { name: "Hentikan program…" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Hentikan SURAT-B/13?");
    await expect(dialog).toContainText("SURAT-A/12: sudah memakai versi lain");
});
