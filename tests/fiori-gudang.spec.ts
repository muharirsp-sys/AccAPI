/*
 * Tujuan: layar Isi Gudang (owner Q148-Q173): pekerjaan menurut izin, petugas tidak melihat jumlah stok, barang datang per satuan, hitung ulang oleh orang lain, isian yang belum disimpan ditanya dulu, dan barcode yang belum dikenal.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: /api/gudang di-mock page.route (tanpa DB, tanpa Accurate). Data contoh generik.
 * Side Effects: tangkapan di test-results/gudang.
 */
import { expect, test, type Page } from "@playwright/test";
import type { BarisDaftarDatang } from "../lib/gudang/datang";
import type { BarisMasalah, Temuan } from "../lib/gudang/db";
import type { BarangHitung, BarisHitung } from "../lib/gudang/hitung";
import type { Tugas } from "../lib/gudang/persediaan";

const json = (body: object, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify({ ok: status === 200, ...body }) }), NAV = { timeout: 60_000 } as const;
const U = (n: number) => `11111111-2222-4333-8444-55555555555${n}`, UUID = expect.stringMatching(/^[0-9a-f-]{36}$/), HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const SABUN: Temuan = { no: "CTH-1", nama: "SABUN CONTOH", divisi: "DIVISI A", kategori: "", rasio: { PCS: 1, KRT: 24 }, aktif: true, wajibTanggal: true, wajibBatch: false, satuan: null };
const TUGAS: Tugas[] = [{ kunci: "hitung", judul: "Barang perlu dihitung", jumlah: 3, ket: "Hitung barangnya, lalu isi jumlahnya per rak.", bagian: "hitung", mendesak: false }];
const DATANG: BarisDaftarDatang = { id: U(5), tanggal: HARI, divisi: "DIVISI B", suratJalan: "SJ-1", status: "tunggu", lpbNo: null, oleh: "PETUGAS CONTOH", barang: 2 };
const baris = (itemNo: string, x: Partial<BarangHitung>): BarangHitung => ({ itemNo, nama: `BARANG ${itemNo}`, divisi: "DIVISI A", rasio: SABUN.rasio, dasar: "Uji", status: "belum", putaran: 0, terakhir: null, terakhirSaya: false, sedang: null, rak: ["A1"], letak: [{ rakId: U(1), kedaluwarsa: null, batch: "" }], sebab: null, sebabNama: null, setujuNama: null, dokumen: null, angka: null, bolehSetuju: false, ...x });
const MASALAH = (n: number, x: Partial<BarisMasalah>) => ({ id: U(n), itemNo: `M${n}`, nama: `BARANG M${n}`, divisi: "DIVISI A", rak: "A1", jumlah: 5, teks: "5 PCS", sebab: "rusak", catatan: "", batch: "", kedaluwarsa: null, foto: null, status: "tidak_layak", tujuan: "kembali", putusNama: "KEPALA CONTOH", putusCatatan: "", dokumen: null, laporNama: "PETUGAS CONTOH", laporPada: `${HARI}T01:00:00Z`, saya: false, tungguLpb: false, tanpaDokumen: "", sebagian: false, versi: `v${n}`, ...x });
const HITUNG: BarisHitung = { id: U(7), nama: "Rak A", status: "berjalan", dibuat: HARI, oleh: "KEPALA CONTOH", barang: 3, belum: 1, ulang: 1, beda: 1, dijelaskan: 0, disetujui: 0 };

async function mock(page: Page, hak: object = {}) {
    const kirim: { aksi: string; [k: string]: unknown }[] = [];
    await page.route((u) => u.pathname === "/api/gudang", (r) => {
        if (r.request().method() === "POST") { const b = r.request().postDataJSON(); kirim.push(b); return r.fulfill(json(b.aksi === "datang" ? { status: "tunggu", lpb: null } : b.aksi === "hitung_simpan" ? { status: "ulang" } : b.aksi === "masalah_selesai" && !b.dokumen ? { sisa: "3 PCS" } : {})); }
        const q = new URL(r.request().url()).searchParams, cari = q.get("cari") ?? "", rak = [{ id: U(1), gudang: "GD01", zona: "DEPAN", kode: "A1", barang: 1 }];
        if ((q.get("bagian") ?? "ringkas") === "ringkas" && q.get("gudang") === "GD02") return r.fulfill(json({ error: "Data gudang gagal dibaca." }, 500));
        const jawab: Record<string, object> = {
            masalah: { rows: [MASALAH(1, { tungguLpb: true }), MASALAH(2, { tanpaDokumen: "2 PCS", sebagian: true }), MASALAH(3, {})] },
            ringkas: { gudang: ["GD01", "GD02"], untuk: q.get("gudang") || "GD01", tugas: TUGAS, hak: { angka: true, catat: true, atur: true, setuju: true, ...hak } }, pilihan: { rak, divisi: ["DIVISI A", "DIVISI B"], sementara: [] }, rak: { rak }, isi: { rows: [] },
            cari: { rows: /^\d+$/.test(cari) ? [] : [SABUN], barcode: false }, datang: { rows: [DATANG], lpb: [] }, hitung: { rows: [HITUNG] }, datang_rinci: { d: { ...DATANG, status: "tunggu", olehNama: "PETUGAS CONTOH", pada: `${HARI}T01:00:00Z`, catatan: "" }, barang: [], banding: [], kandidat: [] },
            hitung_rinci: { h: { id: U(7), nama: "Rak A", status: "berjalan", dibuatNama: "KEPALA CONTOH" }, rows: [baris("B1", {}), baris("B2", { status: "ulang", terakhirSaya: true }), baris("B3", { status: "beda", angka: { selisih: "Kurang 5 PCS", hitungan: [{ oleh: "SATU", jumlah: "19 PCS", disiapkan: "", seharusnya: "1 KRT" }] } })] },
        };
        return r.fulfill(json(jawab[q.get("bagian") ?? "ringkas"] ?? { rows: [] }));
    });
    return kirim;
}
const potret = (page: Page, nama: string) => page.screenshot({ path: `test-results/gudang/${nama}.png`, fullPage: true });
const rapi = async (page: Page) => expect(await page.evaluate(() => { const m = document.querySelector("main"); return Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, m ? m.scrollWidth - m.clientWidth : 0); })).toBeLessThanOrEqual(1);
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" }); });

test("petugas: pekerjaannya di depan, bagian yang memuat jumlah stok dan aturan tidak tampil", async ({ page }) => {
    await mock(page, { angka: false, atur: false, setuju: false }); await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/gudang?bagian=tanggal", NAV);
    const main = page.locator("main"), bagian = main.getByRole("combobox", { name: "Bagian" });
    await expect(main.getByRole("button", { name: /Barang perlu dihitung/ })).toBeVisible(NAV); await expect(bagian).toHaveValue("kerja"); await expect(bagian.locator("option")).toHaveText(["Perlu dikerjakan", "Barang datang", "Rak", "Barang bermasalah", "Hitung stok", "Pindah gudang", "Cari barang"]);
    await potret(page, "petugas"); await rapi(page);
    await main.getByRole("button", { name: /Barang perlu dihitung/ }).click(); await expect(main.getByRole("button", { name: /Rak A/ })).toBeVisible(); await expect(main.getByRole("button", { name: "Buat hitungan" })).toHaveCount(0); await expect(page).toHaveURL(/bagian=hitung/);
});

test("barang datang: karton dan pcs dijumlah, tanggal wajib menurut aturan, isian yang belum disimpan ditanya dulu", async ({ page }) => {
    const kirim = await mock(page); await page.setViewportSize({ width: 1366, height: 900 }); await page.goto("/gudang?bagian=datang", NAV);
    const main = page.locator("main"), dialog = page.getByRole("dialog"), tambah = main.getByRole("button", { name: "Tambah ke daftar" });
    await main.getByRole("button", { name: "Catat barang datang" }).click(NAV); await main.getByLabel(/^Divisi/).selectOption("DIVISI A"); await main.getByRole("searchbox", { name: /^Barang berikutnya/ }).fill("sabun"); await page.keyboard.press("Enter"); await main.getByRole("button", { name: /SABUN CONTOH/ }).click();
    await main.getByLabel("Jumlah yang baik, KRT").fill("2"); await main.getByLabel("Jumlah yang baik, PCS").fill("3"); await expect(tambah).toHaveAttribute("title", "Divisi ini wajib mengisi tanggal kedaluwarsa"); await main.getByLabel(/^Tanggal kedaluwarsa/).fill("2027-12-31");
    await main.getByLabel(/Ada yang rusak/).check(); await main.getByLabel("Jumlah bermasalah, PCS").fill("1"); await main.getByLabel(/^Masalahnya/).selectOption("rusak"); await tambah.click(); await expect(main.getByRole("region", { name: "Barang yang sudah diisi" })).toContainText("Baik 2 KRT 3 PCS, rusak 1 PCS");
    const simpan = main.getByRole("button", { name: "Simpan barang datang" }), cari = main.getByRole("searchbox", { name: /^Barang berikutnya/ }); await cari.fill("sabun"); await page.keyboard.press("Enter"); await main.getByRole("button", { name: /^SABUN CONTOH/ }).click();
    await expect(simpan).toBeDisabled(); await expect(simpan).toHaveAttribute("title", /belum masuk daftar/); await main.getByLabel(/^Nomor batch/).fill("LAMA"); await main.getByRole("button", { name: "Ganti" }).click(); await expect(simpan).toBeEnabled();
    await cari.fill("sabun"); await page.keyboard.press("Enter"); await main.getByRole("button", { name: /^SABUN CONTOH/ }).click(); await expect(main.getByLabel(/^Nomor batch/)).toHaveValue(""); await main.getByRole("button", { name: "Batalkan barang ini" }).click(); await expect(simpan).toBeEnabled();
    for (const lain of [main.getByRole("button", { name: /DIVISI B/ }), main.getByRole("button", { name: "Rak", exact: true })]) { await lain.click(); await expect(dialog).toContainText("Tinggalkan isian ini?"); await dialog.getByRole("button", { name: "Lanjut mengisi" }).click(); }
    await potret(page, "datang"); await rapi(page); await simpan.click(); await expect(main.getByText("Dicocokkan otomatis begitu LPB-nya dibuat di Accurate.")).toBeVisible();
    expect(kirim).toEqual([{ aksi: "datang", isi: expect.objectContaining({ id: UUID, gudang: "GD01", divisi: "DIVISI A", tanggal: HARI, barang: [expect.objectContaining({ itemNo: "CTH-1", baik: 51, masalah: 1, sebab: "rusak", kedaluwarsa: "2027-12-31" })] }) }]);
    await main.getByRole("button", { name: "Rak", exact: true }).click(); await expect(dialog).toHaveCount(0);
});

test("hitung stok: yang menghitung terakhir tidak mengulang sendiri, 0 harus ditulis, selisih diberi sebab", async ({ page }) => {
    const kirim = await mock(page); await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/gudang?bagian=hitung", NAV);
    const main = page.locator("main"), dialog = page.getByRole("dialog"), daftar = main.getByRole("list", { name: "Barang di hitungan ini" });
    await main.getByRole("button", { name: /Rak A/ }).click(NAV); await expect(daftar.getByRole("button", { name: "Hitung BARANG B2" })).toHaveAttribute("title", /orang lain yang mengulang/); await expect(daftar).toContainText("Kurang 5 PCS"); await potret(page, "hitung"); await rapi(page);
    await expect(main.getByRole("button", { name: "Tutup hitungan" })).toHaveAttribute("title", "1 barang berselisih belum selesai"); await daftar.getByRole("button", { name: "Tulis sebab selisih BARANG B3" }).click(); await dialog.getByLabel(/^Sebab/).fill("Tertinggal di rak lama"); await dialog.getByRole("button", { name: "Kirim ke Accounting" }).click(); await expect(main.getByText("menunggu persetujuan Accounting.")).toBeVisible();
    await daftar.getByRole("button", { name: "Hitung BARANG B1" }).click(); await main.getByRole("button", { name: "Tambah tempat lain" }).click(); await main.getByLabel("Jumlah, KRT").first().fill("1");
    const simpan = main.getByRole("button", { name: "Simpan hitungan" }); await expect(simpan).toHaveAttribute("title", /Tulis 0 bila tidak ada/); await main.getByLabel("Jumlah, PCS").nth(1).fill("0"); await simpan.click(); await expect(main.getByText("Perlu dihitung sekali lagi oleh orang lain.")).toBeVisible();
    expect([...new Set(kirim.map((k) => k.aksi))]).toEqual(["hitung_sebab", "hitung_mulai", "hitung_simpan"]); expect(kirim.at(-1)).toEqual(expect.objectContaining({ id: UUID, itemNo: "B1", disiapkan: 0, rincian: [{ rakId: U(1), kedaluwarsa: "", batch: "", jumlah: 24 }, { rakId: "", kedaluwarsa: "", batch: "", jumlah: 0 }] }));
});

test("barcode yang belum dikenal: dicari menurut nama lalu diusulkan dengan satuannya", async ({ page }) => {
    const kirim = await mock(page); await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/gudang?bagian=rak", NAV);
    const main = page.locator("main"), dialog = page.getByRole("dialog"), cari = dialog.getByRole("searchbox", { name: /^Barang/ });
    await main.getByRole("button", { name: "Catat letak barang" }).click(NAV); await cari.fill("8990000000001"); await cari.press("Enter"); await expect(dialog.getByRole("status")).toContainText("belum dikenal"); await cari.fill("sabun"); await cari.press("Enter"); await dialog.getByRole("button", { name: /SABUN CONTOH/ }).click();
    await expect(dialog.getByText("Barcode 8990000000001 belum terdaftar.")).toBeVisible(); await dialog.getByRole("button", { name: "KRT", exact: true }).click(); await expect(dialog.getByText("Bisa dipakai sesudah disetujui Kepala Gudang.")).toBeVisible(); await potret(page, "barcode");
    const tanya = page.getByRole("dialog", { name: "Tinggalkan isian ini?" }); await dialog.getByLabel(/^Rak/).selectOption(U(1));
    for (let i = 0; i < 3; i++) await page.keyboard.press("Escape"); // browser menutup paksa dialog pada Escape berikutnya; pertanyaannya tetap harus di atas formulir
    await expect(tanya).toBeVisible(); await tanya.getByRole("button", { name: "Lanjut mengisi" }).click(); await expect(tanya).toHaveCount(0); await dialog.getByRole("button", { name: "Simpan letak" }).click(); await expect(main.getByText("Letak SABUN CONTOH tersimpan.")).toBeVisible();
    expect(kirim).toEqual([{ aksi: "barcode_usul", barcode: "8990000000001", itemNo: "CTH-1", satuan: "KRT" }, { aksi: "letak", id: UUID, gudang: "GD01", itemNo: "CTH-1", rakId: U(1), jumlah: null, kedaluwarsa: "", batch: "" }]);
});

test("barang tidak layak: dikeluarkan menurut LPB-nya, keputusan bisa diganti, dan gudang yang gagal dimuat bisa dicoba lagi", async ({ page }) => {
    const kirim = await mock(page); await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/gudang?bagian=masalah", NAV);
    const main = page.locator("main"), dialog = page.getByRole("dialog"), brg = (n: number) => main.getByRole("list", { name: "Barang bermasalah" }).getByRole("listitem").filter({ hasText: `BARANG M${n}` }), keluar = (n: number) => brg(n).getByRole("button", { name: "Sudah dikeluarkan" });
    await expect(keluar(1)).toBeDisabled(NAV); await expect(keluar(1)).toHaveAttribute("title", /LPB barang datangnya belum ada/); await potret(page, "masalah"); await rapi(page);
    await keluar(2).click(); await expect(dialog).toContainText("2 PCS dari barang ini tidak tertulis di LPB"); await dialog.getByRole("button", { name: "Sudah dikeluarkan" }).click(); await expect(main.getByText("Masih 3 PCS yang harus dikeluarkan.")).toBeVisible();
    await keluar(3).click(); await dialog.getByLabel(/^Nomor/).fill("rp.1"); await dialog.getByRole("button", { name: "Cocokkan dan tutup" }).click(); await expect(main.getByText("BARANG M3 selesai dengan RP.1.")).toBeVisible();
    await brg(3).getByRole("button", { name: "Ubah keputusan" }).click(); const pilih = dialog.getByLabel(/^Keputusan/); await expect(pilih.locator("option")).toHaveCount(4); await pilih.selectOption("musnah"); await dialog.getByRole("button", { name: "Simpan keputusan" }).click(); await expect(dialog).toHaveCount(0);
    expect(kirim).toEqual([{ aksi: "masalah_selesai", id: U(2), dilihat: "v2" }, { aksi: "masalah_selesai", id: U(3), dilihat: "v3", dokumen: "rp.1" }, { aksi: "masalah_putus", id: U(3), dilihat: "v3", layak: false, tujuan: "musnah", catatan: "", ubah: true }]);
    await main.getByRole("combobox", { name: "Bagian" }).selectOption("kerja"); await main.getByRole("combobox", { name: "Gudang" }).selectOption("GD02"); await expect(main.getByRole("button", { name: /Coba lagi/ })).toBeVisible(); await expect(main.getByText("hasil sebelumnya")).toHaveCount(0);
});
