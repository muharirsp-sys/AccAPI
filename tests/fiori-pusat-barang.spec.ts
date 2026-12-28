/*
 * Tujuan: layar Pusat Barang (/pusat-barang, P1.2 owner Q94, Q99, Q155, Q160, Q1157): mapping rusak, cek barang baru sampai barang sementara, kemasan, ganti nama
 *   (tidak bisa dijalankan sebelum semua gudang beres), katalog dan hubungan; izin, kosong, galat; ponsel tanpa gulir menyamping.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: /api/pusat-barang* di-mock (tanpa DB, tanpa Accurate). Data contoh generik. Side Effects: tangkapan di test-results/.
 */
import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NAV = { timeout: 60_000 } as const, PADA = "2026-12-23T01:00:00.000Z";
const SEMUA = ["lihat", "usul", "sahkan", "relasi", "gudang", "ganti_nama"].map((x) => `pusat_barang.${x}`);
const RINGKAS = { mapping: 2, asing: 1, sementara: 1, kemasan: 1, ganti: 2, relasi: 2, tanpaKatalog: 3, berbarcode: 40, barang: 4000 };
const ganti = (id: number, x: object = {}) => ({ id, itemNo: `A0${id}`, namaSekarang: `SHAMPOO CONTOH ${id} 70ML 48BTL`, namaLama: `SHAMPOO CONTOH ${id} 70ML 48BTL`, namaBaru: `SHAMPOO CONTOH ${id} NEW 70ML 48BTL`, alasan: "Kemasan baru dari principal", status: "menunggu_stok", catatan: "", hasil: null, dibuatNama: "PETUGAS A", dibuatPada: PADA,
    disahkanNama: "PETUGAS B", dijalankanNama: null, dijalankanPada: null, cek: [{ gudang: "GD01", sisa: 0, bersih: true, catatan: "", nama: "GUDANG A", pada: PADA }], terjual: 12, ...x });
const BAGIAN: Record<string, unknown[]> = {
    principal: ["PRINSIP A", "PRINSIP B"],
    mapping: [{ principal: "PRINSIP A", sourceCode: "K-1", targetCode: "Z99", unit: "PCS", isi: 48, masalah: "tidak_ada", namaTarget: null, namaPesanan: "SABUN CONTOH 80GR", dipakai: 3, terakhir: "2026-12-20" },
        { principal: "PRINSIP A", sourceCode: "K-2", targetCode: "A03", unit: "PCS", isi: 72, masalah: "nonaktif", namaTarget: "SABUN LAMA 80GR", namaPesanan: null, dipakai: 0, terakhir: null }],
    asing: [{ principal: "PRINSIP A", kode: "K-9", nama: "BISKUIT CONTOH 200GR", baris: 4, berkas: 1, terakhir: "2026-12-22" }],
    sementara: [{ id: 5, kode: "TEMP-PRA-00005", principal: "PRINSIP A", kodePrincipal: "K-8", nama: "KECAP CONTOH 135ML", barcode: "", satuan: "PCS", isiKarton: 24, harga: null, keterangan: "", status: "menunggu", itemNo: null, catatan: "", dibuatNama: "PETUGAS A", dibuatPada: PADA, diputusNama: null, diputusPada: null }],
    kemasan: [{ id: 7, itemNo: "A01", namaBarang: "SHAMPOO CONTOH 70ML 48BTL", principal: "PRINSIP A", kodePrincipal: "K-7", nama: "SHAMPOO CONTOH NEW 70ML 48BTL", barcode: "8990001112223", isi: 48, berlakuSejak: "2026-12-20", status: "usulan", catatan: "", satuanOrder: "PCS", isiOrder: 48, dibuatNama: "PETUGAS A", diputusNama: null }],
    ganti: [ganti(1), ganti(2, { status: "periksa", hasil: { pesan: "Nama sudah berubah, tetapi kolom lain ikut berubah: notes.", beda: ["notes"], jawaban: "", stok: [], otomatis: false } })],
    kelompok: [{ principal: "PRINSIP A", jenis: "Sampo", kategori: "Perawatan", kanal: "GT", barang: 12, usulan: 12, ditolak: 0, contoh: "SHAMPOO CONTOH 70ML" }],
    relasi: [1, 2].map((id) => ({ id, principalAsal: "PRINSIP A", jenisAsal: "Sampo", principalTujuan: "PRINSIP B", jenisTujuan: `Vitamin ${id}`, hubungan: "pelengkap", alasan: "Dipakai bersama", status: "usulan", catatan: "", diputusNama: null, barangAsal: 12, barangTujuan: 3 })),
};
type Jawab = { status: number; body: object };
async function pasang(page: Page, o: { izin?: string[]; kosong?: boolean; galat?: string; post?: (b: Record<string, unknown>) => Jawab | null; keadaan?: () => Jawab } = {}) {
    const kirim: Record<string, unknown>[] = [];
    await page.route((u) => u.pathname.startsWith("/api/pusat-barang"), (r) => {
        const u = new URL(r.request().url()), q = u.searchParams, bagian = q.get("bagian");
        if (u.pathname.endsWith("/katalog")) { kirim.push({ aksi: "unggah" }); return r.fulfill(json({ ok: true, barang: 4349, barangTakDikenal: 2, hubungan: 1060, tetap: 0, lewat: 0 })); }
        if (r.request().method() === "POST") { const b = r.request().postDataJSON(); kirim.push(b); const h = o.post?.(b) ?? { status: 200, body: { ok: true } }; return r.fulfill(json(h.body, h.status)); }
        if (q.get("barang") !== null) return r.fulfill(json({ ok: true, rows: [{ no: "A02", nama: "SABUN MAWAR 80GR 72PCS", stok: "2 KRT" }] }));
        if (q.get("keadaan")) { const h = o.keadaan?.() ?? { status: 200, body: { ok: true, namaSekarang: "SHAMPOO CONTOH 1 70ML 48BTL", stok: [{ gudang: "GD01", jumlah: 60 }, { gudang: "GKVS1", jumlah: 40 }], siap: false, kurang: ["GKVS1: belum dicek"] } }; return r.fulfill(json(h.body, h.status)); }
        if (!bagian) return r.fulfill(json({ ok: true, ringkas: o.kosong ? Object.fromEntries(Object.keys(RINGKAS).map((k) => [k, 0])) : RINGKAS, otomatis: false, izin: o.izin ?? SEMUA }));
        if (o.galat === bagian) return r.fulfill(json({ ok: false, error: "Data Pusat Barang gagal dibaca." }, 500));
        return r.fulfill(json({ ok: true, rows: o.kosong && bagian !== "principal" ? [] : BAGIAN[bagian] }));
    });
    return kirim;
}
const buka = async (page: Page, bagian = "beres") => { await page.setViewportSize({ width: 1366, height: 900 }); await page.goto(`/pusat-barang?bagian=${bagian}`, NAV); await expect(page.locator("main").getByRole("heading", { level: 1, name: "Pusat Barang" })).toBeVisible(NAV); return page.locator("main"); };

test("mapping rusak: dihubungkan ke barang yang dipilih dari pencarian, beralasan; yang nonaktif tidak bisa dihapus massal", async ({ page }) => {
    let tolak = true;
    const kirim = await pasang(page, { post: (b) => (b.aksi === "mapping_ganti" && tolak ? { status: 409, body: { ok: false, error: "Mapping ini sudah diubah orang lain. Muat ulang dulu." } } : b.aksi === "mapping_hapus" ? { status: 200, body: { ok: true, dihapus: 1 } } : null) });
    const main = await buka(page), dialog = page.getByRole("dialog");
    await expect(main.getByRole("cell", { name: "3 baris, terakhir 20/12/2026" })).toBeVisible();
    await main.getByRole("button", { name: "Hubungkan K-1" }).first().click();
    await expect(dialog.getByRole("button", { name: "Hubungkan", exact: true })).toBeDisabled();
    await dialog.getByLabel("Barang di Accurate").fill("sabun");
    await dialog.getByRole("button", { name: /SABUN MAWAR/ }).click();
    await dialog.getByLabel("Alasan").fill("Kode lama sudah diganti principal");
    await dialog.getByRole("button", { name: "Hubungkan", exact: true }).click();
    await expect(dialog.getByText("sudah diubah orang lain")).toBeVisible();
    tolak = false;
    await dialog.getByRole("button", { name: "Hubungkan", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(kirim.at(-1)).toMatchObject({ aksi: "mapping_ganti", principal: "PRINSIP A", sourceCode: "K-1", targetLama: "Z99", itemNo: "A02" });
    await expect(main.getByText("Kode K-1 sekarang menunjuk A02.")).toBeVisible();
    await expect(main.getByRole("checkbox", { name: "Pilih K-2" }).first()).toBeDisabled();
    await main.getByRole("checkbox", { name: "Pilih K-1" }).first().check();
    await main.getByRole("button", { name: "Hapus 1 mapping…" }).click();
    await dialog.getByLabel("Alasan").fill("Produk sudah tidak dijual");
    await dialog.getByRole("button", { name: "Hapus", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(kirim.at(-1)).toMatchObject({ aksi: "mapping_hapus", kode: ["K-1"] });
    await page.screenshot({ path: "test-results/pusat-barang-beres.png", fullPage: true });
});

test("barang baru: dari kode asing, dibandingkan dulu, lalu kemasan atau barang sementara; isian berubah = bandingkan lagi", async ({ page }) => {
    const hasil = { ok: true, diperiksa: 4000, berbarcode: 40, hasil: [{ no: "A04", nama: "BISKUIT CONTOH LAMA 200GR", nonaktif: false, stok: 5, tingkat: "ganti_nama", skor: 0.8, sama: ["Barcode sama"], beda: ["Harga berbeda"] }] };
    const kirim = await pasang(page, { post: (b) => (b.aksi === "cek" ? { status: 200, body: hasil } : b.aksi === "sementara_buat" ? { status: 200, body: { ok: true, kode: "TEMP-PRA-00006" } } : b.aksi === "sementara_putus" ? { status: 200, body: { ok: true, kode: "TEMP-PRA-00005", berkas: [{ id: "b1", berkas: "order-1.xlsx", baris: 2 }] } } : null) });
    const main = await buka(page), dialog = page.getByRole("dialog");
    await main.getByRole("button", { name: "Cek K-9" }).first().click();
    await expect(main.getByLabel("Kode principal")).toHaveValue("K-9");
    await main.getByLabel("Barcode").fill("8990001112223");
    await main.getByRole("button", { name: "Bandingkan" }).click();
    await expect(main.getByText("Mungkin ganti nama atau kemasan")).toBeVisible();
    await expect(main.getByText("belum berarti barangnya baru")).toBeVisible();
    await main.getByLabel("Isi per karton").fill("24");
    await expect(main.getByText("Isiannya sudah berubah.")).toBeVisible();
    await expect(main.getByRole("button", { name: "Kemasan dari A04" })).toHaveCount(0);
    await main.getByRole("button", { name: "Bandingkan" }).click();
    await main.getByRole("button", { name: "Kemasan dari A04" }).click();
    await expect(dialog.getByText("Harga berbeda")).toBeVisible();
    await dialog.getByRole("button", { name: "Batal" }).click();
    await page.screenshot({ path: "test-results/pusat-barang-baru.png", fullPage: true });
    await main.getByRole("button", { name: "Memang barang baru…" }).click();
    await dialog.getByLabel("Satuan pesanan").fill("PCS");
    await dialog.getByRole("button", { name: "Buat", exact: true }).click();
    await expect(main.getByText("Barang sementara TEMP-PRA-00006 dibuat.")).toBeVisible();
    expect(kirim.at(-1)).toMatchObject({ aksi: "sementara_buat", kodePrincipal: "K-9", isiKarton: 24, satuan: "PCS" });
    await main.getByRole("button", { name: "Hubungkan TEMP-PRA-00005" }).first().click();
    await dialog.getByLabel("Barang di Accurate").fill("sabun");
    await dialog.getByRole("button", { name: /SABUN MAWAR/ }).click();
    await dialog.getByRole("button", { name: "Hubungkan", exact: true }).click();
    await expect(main.getByRole("link", { name: "order-1.xlsx" })).toHaveAttribute("href", "/principal-order?batch=b1");
});

test("ganti nama: tertahan sampai semua gudang beres, menyebut akibatnya, dan yang perlu diperiksa ditutup manusia dengan alasan", async ({ page }) => {
    let siap = false;
    const kirim = await pasang(page, { keadaan: () => ({ status: 200, body: siap ? { ok: true, namaSekarang: "SHAMPOO CONTOH 1 70ML 48BTL", stok: [{ gudang: "GD01", jumlah: 60 }], siap: true, kurang: [] } : { ok: true, namaSekarang: "SHAMPOO CONTOH 1 70ML 48BTL", stok: [{ gudang: "GD01", jumlah: 60 }, { gudang: "GKVS1", jumlah: 40 }], siap: false, kurang: ["GKVS1: belum dicek"] } }),
        post: (b) => (b.aksi === "ganti_jalankan" ? { status: 200, body: { ok: true, status: "selesai", pesan: "Nama di Accurate sudah berubah dan kolom lain tetap sama." } } : b.aksi === "ganti_cek" ? (siap = true, null) : null) });
    const main = await buka(page, "kemasan"), dialog = page.getByRole("dialog");
    await expect(main.getByText("1 ganti nama perlu diperiksa.")).toBeVisible();
    await main.getByRole("button", { name: "Rincian A01" }).first().click();
    await expect(main.getByText("GKVS1: belum dicek").first()).toBeVisible();
    await main.getByRole("button", { name: "Ganti nama di Accurate…" }).first().click();
    await expect(dialog.getByRole("button", { name: "Ganti nama", exact: true })).toBeDisabled();
    await expect(dialog.getByText("Belum bisa: GKVS1: belum dicek")).toBeVisible();
    await dialog.getByRole("button", { name: "Batal" }).click();
    await main.getByRole("button", { name: "Catat cek gudang…" }).first().click();
    await dialog.getByLabel("Gudang").fill("GKVS1");
    await dialog.getByLabel("Sisa kemasan lama (satuan terkecil)").fill("0");
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "Simpan" }).click();
    await expect(dialog).toHaveCount(0);
    expect(kirim.at(-1)).toMatchObject({ aksi: "ganti_cek", id: 1, gudang: "GKVS1", sisa: 0, bersih: true });
    await expect(main.getByText("Siap diganti.").first()).toBeVisible();
    await main.getByRole("button", { name: "Ganti nama di Accurate…" }).first().click();
    await expect(dialog.getByText("Nama berubah untuk semua orang di Accurate")).toBeVisible();
    await page.screenshot({ path: "test-results/pusat-barang-ganti.png" });
    await dialog.getByRole("button", { name: "Ganti nama", exact: true }).click();
    await expect(main.getByText("A01: Nama di Accurate sudah berubah dan kolom lain tetap sama.")).toBeVisible();
    expect(kirim.filter((b) => b.aksi === "ganti_jalankan")).toEqual([{ aksi: "ganti_jalankan", id: 1 }]);
    await main.getByRole("button", { name: "Rincian A02" }).first().click();
    await main.getByRole("button", { name: "Tandai sudah beres…" }).first().click();
    await expect(dialog.getByText("Kolom yang ikut berubah")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Tandai beres" })).toBeDisabled();
    await dialog.getByLabel("Alasan").fill("Catatan sudah diisi kembali");
    await dialog.getByRole("button", { name: "Tandai beres" }).click();
    await expect(dialog).toHaveCount(0);
    await main.getByRole("button", { name: "Setujui SHAMPOO CONTOH NEW 70ML 48BTL" }).first().click();
    await expect(dialog.getByText("Satuan PCS, 48 per karton")).toBeVisible();
    await dialog.getByRole("button", { name: "Setujui", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(kirim.at(-1)).toMatchObject({ aksi: "kemasan_putus", id: 7, keputusan: "sah" });
});

test("katalog: unggah masuk sebagai usulan; hubungan diputus sekaligus; menolak wajib beralasan", async ({ page }) => {
    const kirim = await pasang(page, { post: (b) => ({ status: 200, body: { ok: true, jumlah: b.aksi === "relasi_putus" ? 2 : 12 } }) });
    const main = await buka(page, "katalog"), dialog = page.getByRole("dialog");
    await main.getByRole("button", { name: "Unggah katalog…" }).click();
    await dialog.getByLabel("Berkas Excel").setInputFiles({ name: "katalog.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("x") });
    await dialog.getByRole("button", { name: "Unggah", exact: true }).click();
    await expect(main.getByText("4.349 barang dan 1.060 hubungan masuk sebagai usulan. 2 kode tidak ada di Accurate.")).toBeVisible();
    await main.getByRole("checkbox", { name: "Pilih Sampo dengan Vitamin 1" }).first().check();
    await main.getByRole("checkbox", { name: "Pilih Sampo dengan Vitamin 2" }).first().check();
    await main.getByRole("button", { name: "Tolak 2…" }).click();
    await expect(dialog.getByRole("button", { name: "Tolak", exact: true })).toBeDisabled();
    await dialog.getByRole("button", { name: "Batal" }).click();
    await main.getByRole("button", { name: "Setujui 2…" }).click();
    await dialog.getByRole("button", { name: "Setujui", exact: true }).click();
    await expect(main.getByText("2 hubungan disetujui.")).toBeVisible();
    expect(kirim.at(-1)).toMatchObject({ aksi: "relasi_putus", id: [1, 2], keputusan: "sah" });
    await page.screenshot({ path: "test-results/pusat-barang-katalog.png", fullPage: true });
});

test("izin lihat saja: tanpa tombol tindakan; kosong dan galat dijelaskan; ponsel tanpa gulir menyamping", async ({ page }) => {
    await pasang(page, { izin: ["pusat_barang.lihat"], galat: "relasi" });
    const main = await buka(page);
    await expect(main.getByText("SABUN CONTOH 80GR").first()).toBeVisible();
    await expect(main.getByRole("button", { name: /Hubungkan|Hapus|Cek K-9/ })).toHaveCount(0);
    await main.getByRole("button", { name: /^Katalog/ }).click();
    await expect(main.getByText("Hubungan produk belum bisa ditampilkan")).toBeVisible();
    await expect(main.getByRole("button", { name: /Unggah|Setujui|Tolak/ })).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    for (const b of [/^Perlu dibereskan/, /^Barang baru/, /^Kemasan dan/, /^Katalog/]) {
        await main.getByRole("button", { name: b }).click();
        await page.waitForTimeout(300);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), String(b)).toBeLessThanOrEqual(0);
    }
    await page.screenshot({ path: "test-results/pusat-barang-hp.png", fullPage: true });
    await page.unrouteAll();
    await pasang(page, { kosong: true });
    await page.goto("/pusat-barang", NAV);
    await expect(main.getByText("Semua mapping menunjuk barang aktif").first()).toBeVisible(NAV);
    await expect(main.getByText("Semua kode pesanan sudah dikenal").first()).toBeVisible();
});
