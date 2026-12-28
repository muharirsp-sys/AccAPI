/*
 * Tujuan: layar Pekerjaan Otomatis (owner Q834-Q843): yang gagal dan terlambat di atas, sebabnya terbaca, jeda beralasan sampai tanggal tertentu, penanggung jawab, kosong, gagal dimuat, dan ponsel.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: /api/otomatis di-mock (tanpa DB), ./helpers/hr. Semua nama, tanggal, dan sebab contoh.
 * Side Effects: tangkapan di SHOT_DIR.
 */
import { expect, test, type Page } from "@playwright/test";
import { geser } from "../lib/hr/aturan";
import { DI_SERVER, KERJA_SAH, type KodeKerja } from "../lib/otomatis/aturan";
import type { BarisKerja, DaftarKerja, RincianKerja } from "../lib/otomatis/db";
import { HARI, NAV, PADA, PANJANG, dengar, json, pasang, ponsel, potret, type Pos } from "./helpers/hr";

const lalu = (jam: number) => new Date(Date.now() - jam * 3_600_000).toISOString(), SEBAB = "Laporan harian ditolak portal: login ditolak atau halaman unggah tidak ditemukan";
const k = (kode: KodeKerja, x: Partial<BarisKerja> = {}): BarisKerja => ({ kode, keadaan: "sehat", berhasil: 12, gagal: 0, berhasilPada: PADA, gagalPada: null, sebab: "", lamaMs: 4200, pemilikId: "", pemilik: "", picId: "", pic: "", jeda: null, bisaJeda: false, versi: "", ...x });
const ROWS = [k("enigma", { keadaan: "gagal", berhasil: 0, gagal: 3, berhasilPada: lalu(200), gagalPada: PADA, sebab: SEBAB, bisaJeda: true, versi: "v1" }), k("sinkron", { keadaan: "telat", berhasil: 0, berhasilPada: lalu(30) }), k("abcpi", { keadaan: "jeda", bisaJeda: true, pemilikId: "u1", pemilik: PANJANG.toUpperCase(), picId: "u2", pic: "BENI CONTOH", jeda: { sejak: PADA, sampai: geser(HARI, 3), alasan: "Portal principal sedang diperbaiki", nama: "BENI CONTOH" }, versi: "v2" }), k("dome", { keadaan: "mati", berhasil: 0, berhasilPada: null, lamaMs: 0 }), ...KERJA_SAH.filter((x) => !["enigma", "sinkron", "abcpi", "dome"].includes(x)).map((x) => k(x, x === "kasus" ? { pemilikId: "u1", pemilik: "AYU CONTOH", picId: "u2", pic: "BENI CONTOH" } : {}))];
const DAFTAR: DaftarKerja = { rows: ROWS, server: DI_SERVER, atur: true, calon: [{ id: "u1", nama: PANJANG.toUpperCase() }, { id: "u2", nama: "BENI CONTOH" }] };
const RINCI: RincianKerja = { hari: [{ tanggal: HARI, berhasil: 0, gagal: 3, dijeda: 0, sebab: SEBAB, lamaMs: 900 }, { tanggal: geser(HARI, -1), berhasil: 1, gagal: 0, dijeda: 0, sebab: "", lamaMs: 65_000 }, { tanggal: geser(HARI, -2), berhasil: 0, gagal: 0, dijeda: 3, sebab: "", lamaMs: 0 }], riwayat: [{ id: "r1", ket: "Dijalankan lagi", oleh: "BENI CONTOH", pada: PADA }] };
const layani = (page: Page, x: Partial<DaftarKerja> = {}, tulis?: (p: Pos) => object) => pasang(page, "/api/otomatis", (q) => (q.has("kode") ? RINCI : { ...DAFTAR, ...x }), tulis);
let keluhan: string[] = [];
test.beforeEach(async ({ page }) => { keluhan = []; dengar(page, keluhan); await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" }); await page.setViewportSize({ width: 1366, height: 900 }); });
test.afterEach(() => expect(keluhan).toEqual([]));

test("daftar: yang gagal dan terlambat disebut, rinciannya terbaca, dan jeda butuh alasan serta tanggal", async ({ page }) => {
    const kirim = await layani(page); await page.goto("/otomatis", NAV); const main = page.locator("main"), dialog = page.getByRole("dialog");
    await expect(main.getByText("2 pekerjaan perlu dilihat.")).toBeVisible(NAV); await expect(main.getByText("Laporan harian Enesis, Salin data Accurate.")).toBeVisible(); await expect(main.getByText("Cadangan data")).toBeVisible(); await expect(main.getByText(`${KERJA_SAH.length - 2} pekerjaan belum punya pemilik atau penanggung jawab.`)).toBeVisible(); await potret(page, "otomatis-daftar");
    await main.getByRole("button", { name: "Laporan harian Enesis" }).filter({ visible: true }).click(); await expect(main.getByText("Putaran terakhirnya gagal.")).toBeVisible(); await expect(main.getByText(SEBAB).first()).toBeVisible(); await expect(main.getByText("Dilewati")).toBeVisible(); await expect(page).toHaveURL(/id=enigma/); await potret(page, "otomatis-rinci");
    await main.getByRole("button", { name: "Jeda", exact: true }).click(); const jeda = dialog.getByRole("button", { name: "Jeda", exact: true }); await expect(jeda).toHaveAttribute("aria-disabled", "true"); await dialog.getByLabel(/^Dijeda sampai/).fill(geser(HARI, 5)); await expect(jeda).toHaveAttribute("aria-disabled", "true"); await dialog.getByLabel(/^Alasan/).fill("Portal pindah alamat"); await jeda.click(); await expect.poll(() => kirim[0]).toEqual({ aksi: "jeda", kode: "enigma", versi: "v1", alasan: "Portal pindah alamat", sampai: geser(HARI, 5) }); await expect(dialog).toHaveCount(0);
    await main.getByRole("button", { name: "Atur penanggung jawab" }).click(); const simpan = dialog.getByRole("button", { name: "Simpan" }); await expect(simpan).toHaveAttribute("aria-disabled", "true"); await dialog.getByRole("combobox", { name: "Pemilik", exact: true }).selectOption("u1"); await dialog.getByRole("combobox", { name: "Penanggung jawab saat gagal", exact: true }).selectOption("u2"); await simpan.click(); await expect.poll(() => kirim[1]).toEqual({ aksi: "pemilik", kode: "enigma", versi: "v1", pemilikId: "u1", picId: "u2" });
    await main.getByRole("button", { name: "Kembali ke daftar" }).click(); await main.getByRole("button", { name: "Laporan harian ABCPI" }).filter({ visible: true }).click(); await expect(main.getByText("Portal principal sedang diperbaiki", { exact: false })).toBeVisible(); await main.getByRole("button", { name: "Jalankan lagi" }).click(); await dialog.getByRole("button", { name: "Jalankan lagi" }).click(); await expect.poll(() => kirim[2]).toEqual({ aksi: "lanjut", kode: "abcpi", versi: "v2" });
});

test("tanpa izin mengatur tidak ada tombolnya, semua sehat, dan kegagalan bisa dicoba lagi", async ({ page }) => {
    await layani(page, { atur: false, calon: [], rows: [k("sinkron")] }); await page.goto("/otomatis?bagian=daftar&id=sinkron", NAV); const main = page.locator("main"); await expect(main.getByText("Tidak, karena pekerjaan ini menjaga data tetap benar")).toBeVisible(NAV); for (const n of ["Jeda", "Atur penanggung jawab"]) await expect(main.getByRole("button", { name: n, exact: true })).toHaveCount(0);
    await main.getByRole("button", { name: "Kembali ke daftar" }).click(); await expect(main.getByText("Tidak ada pekerjaan yang gagal atau terlambat.")).toBeVisible();
    let gagal = true; await page.route((u) => u.pathname === "/api/otomatis", (x) => (gagal ? x.fulfill(json({ error: "Data pekerjaan otomatis gagal dibaca." }, 500)) : x.fallback())); await page.goto("/otomatis", NAV); await expect(main.getByText("Data pekerjaan otomatis gagal dibaca.")).toBeVisible(NAV); gagal = false; await main.getByRole("button", { name: "Coba lagi" }).click(); await expect(main.getByText("Tidak ada pekerjaan yang gagal atau terlambat.")).toBeVisible();
});

for (const lebar of [320, 344, 390]) test(`ponsel ${lebar}: daftar, rincian, jeda, dan penanggung jawab tidak melebar`, async ({ browser }) => {
    const { ctx, page, cek, batal, main } = await ponsel(browser, lebar, keluhan); await layani(page); await page.goto("/otomatis", NAV); await expect(main.getByText("2 pekerjaan perlu dilihat.")).toBeVisible(NAV); await cek("otomatis daftar");
    await page.goto("/otomatis?bagian=daftar&id=enigma", NAV); await expect(main.getByText("Putaran terakhirnya gagal.")).toBeVisible(NAV); await cek("otomatis rinci"); await main.getByRole("button", { name: "Jeda", exact: true }).tap(); await page.getByRole("dialog").getByLabel(/^Alasan/).fill("Portal principal sedang diperbaiki sampai minggu depan"); await cek("otomatis jeda"); await batal();
    await main.getByRole("button", { name: "Atur penanggung jawab" }).tap(); await page.getByRole("dialog").getByRole("combobox", { name: "Pemilik", exact: true }).selectOption("u1"); await cek("otomatis pemilik"); await batal(); await ctx.close();
});
