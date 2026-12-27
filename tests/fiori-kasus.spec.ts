/*
 * Tujuan: layar Kasus Antarbagian (/kasus, P1.5 owner Q37-Q53): yang perlu ditindak tampil dulu, tombol hanya yang dikirim server, penolakan server tetap di
 *   dialog, periksa ulang, pengecualian per dokumen; usulan panduan dari kasus selesai dan bagian yang saling menunggu (Q745, Q763); pengaturan: menyalakan lewat pratinjau, petugas dan pengganti; kosong/galat; ponsel tanpa gulir menyamping.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: endpoint di-mock page.route (tanpa DB, tanpa Accurate). Data contoh generik.
 * Side Effects: tangkapan di test-results/.
 */
import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NAV = { timeout: 60_000 } as const, PADA = "2026-12-23T01:00:00.000Z";
const baris = (o: object = {}) => ({ id: 7, nomor: "KA-2026-00007", jenis: "order_ditahan", judul: "Kode barang P-1 BARANG CONTOH belum dipetakan", divisi: "master", principal: "PRINCIPLE A", prioritas: "tinggi", status: "dikerjakan", picId: "saya",
    picNama: "PETUGAS A", dibukaKe: 1, tungguSiapa: null, dibukaPada: PADA, selesaiPada: null, tenggat: "2026-12-23T09:00:00.000Z", tingkat: 2, masalah: 25, dokumen: 30, serahKe: null, bantuanKe: [], untuk: "kerja", ...o });
const LAIN = baris({ id: 8, nomor: "KA-2026-00008", judul: "Toko rute PRINCIPLE B: belum di divisi ini", jenis: "toko_rute", divisi: "jks", prioritas: "rendah", status: "terbuka", picId: null, picNama: null, tingkat: 0, untuk: null, masalah: 3, dokumen: 3 });
const dok = (i: number, o: object = {}) => ({ ref: `SO-${i}`, label: `SO ${i} · TOKO CONTOH`, rincian: "", tautan: "/principal-order?batch=b1", status: "bermasalah", kali: 1, munculPada: PADA, pengecualian: null, ...o });
const rinci = (o: Record<string, unknown> = {}, k: object = {}) => ({ ok: true, kasus: { ...baris(k), tungguPihak: null, tindakLanjut: null, serah: null, umur: "3 jam kerja", menungguInternal: "0 menit", menungguEksternal: "2 jam kerja" },
    dokumen: [...Array.from({ length: 25 }, (_, i) => dok(i + 1)), dok(99, { status: "beres" })], riwayat: [{ id: 1, jenis: "dibuat", isi: "30 dokumen terdampak.", nama: "Sistem", pada: PADA }],
    bantuan: [{ id: 3, divisi: "order", permintaan: "Mohon cek harga lama", pemintaNama: "PETUGAS A", status: "diminta", jawaban: null, penjawabNama: null, dimintaPada: PADA, bisaJawab: false }], aksi: ["catatan", "minta_bantuan", "serahkan", "tunggu"], calon: [], pemeriksaan: { aktif: true, okPada: PADA, galat: null }, panduan: null, ...o });
const HAMBATAN = [{ dari: "master", ke: "order", kasus: 18, buka: 3, rata: 120, rataTeks: "2 jam kerja", lama: { id: 7, nomor: "KA-2026-00007", selesai: false, teks: "1 hari kerja" } }, { dari: "distribusi", ke: "luar", kasus: 7, buka: 0, rata: 1620, rataTeks: "3 hari kerja", lama: { id: 8, nomor: "KA-2026-00008", selesai: true, teks: "6 hari kerja" } }];
const ATUR = { ok: true, petugas: [{ id: 1, divisi: "master", principal: "", userId: "u1", nama: "PETUGAS A", penggantiId: null, penggantiNama: null, penggantiDari: null, penggantiSampai: null }],
    calon: { jks: [], master: [{ id: "u1", nama: "PETUGAS A" }, { id: "u2", nama: "PETUGAS B" }], order: [], promo: [], incaso: [], finance: [], distribusi: [], sales: [], pembelian: [] }, principal: ["PRINCIPLE A"], beban: [{ nama: "PETUGAS A", terbuka: 4, lewat: 1, menunggu: 0 }],
    sapuan: [{ jenis: "order_ditahan", aktif: false, okPada: null, galat: null, ubah: null }, { jenis: "toko_rute", aktif: true, okPada: PADA, galat: "sumber mati", ubah: null }] };
async function pasang(page: Page, o: { daftar?: object[]; atur?: boolean; rincian?: () => object; post?: (b: Record<string, unknown>) => { status: number; body: object } } = {}) {
    const kirim: Record<string, unknown>[] = [];
    await page.route((u) => u.pathname === "/api/kasus" || u.pathname === "/api/kasus/atur", (r) => {
        const u = new URL(r.request().url()), atur = u.pathname.endsWith("/atur");
        if (r.request().method() === "POST") { const b = r.request().postDataJSON(); kirim.push(b); const h = o.post?.(b) ?? { status: 200, body: { ok: true } }; return r.fulfill(json(h.body, h.status)); }
        if (atur) return r.fulfill(json(u.searchParams.get("pratinjau") ? { ok: true, baru: 2, dokumen: 101, selesai: 0, dibukaLagi: 0, contoh: [{ judul: "Kode barang P-1 belum dipetakan", divisi: "master", prioritas: "tinggi", dokumen: 100 }] } : ATUR));
        if (u.searchParams.get("hambatan")) return r.fulfill(json({ ok: true, rows: HAMBATAN }));
        return r.fulfill(json(u.searchParams.get("id") ? o.rincian?.() ?? rinci() : { ok: true, rows: o.daftar ?? [baris(), LAIN], atur: o.atur ?? false }));
    });
    return kirim;
}
const menyamping = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("petugas: kasusnya sendiri dulu; tombol dari server; penolakan tetap di dialog; periksa ulang", async ({ page }) => {
    let tolak = true;
    const kirim = await pasang(page, { post: (b) => b.aksi === "periksa" ? { status: 200, body: { ok: true, selesai: true } } : tolak ? { status: 409, body: { error: "Permintaan ke Admin Order masih menunggu jawaban." } } : { status: 200, body: { ok: true } } });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/kasus", NAV);
    const main = page.locator("main"), daftar = main.getByRole("list", { name: "Daftar kasus" });
    await expect(daftar.getByRole("listitem")).toHaveCount(1, NAV);
    await expect(main.getByRole("button", { name: "Petugas dan pemeriksaan" })).toHaveCount(0);
    await daftar.getByRole("button").first().click();
    await expect(page).toHaveURL(/\?id=7$/);
    const dokumen = main.getByRole("list", { name: "Dokumen terdampak" });
    await expect(dokumen.getByRole("listitem")).toHaveCount(20);
    await expect(dokumen.getByRole("link").first()).toHaveAttribute("href", "/principal-order?batch=b1");
    await main.getByRole("button", { name: "Tampilkan 26 dokumen" }).click();
    await expect(dokumen.getByRole("listitem")).toHaveCount(26);
    await main.getByRole("heading", { level: 1 }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: "test-results/kasus.png" });
    await expect(main.getByRole("button", { name: /Kecualikan|Tugaskan|Ubah prioritas|Jawab/ })).toHaveCount(0);
    
    await main.getByRole("button", { name: "Minta bantuan…" }).click();
    const dlg = page.getByRole("dialog"), ok = dlg.getByRole("button", { name: "Minta bantuan", exact: true });
    await expect(dlg.getByLabel("Divisi").getByRole("option", { name: "Admin Master" })).toHaveCount(0);
    await dlg.getByLabel("Divisi").selectOption("order");
    await expect(ok).toBeDisabled();
    await dlg.getByLabel("Keterangan").fill("mohon cek harga satuannya");
    await ok.click();
    await expect(dlg.getByRole("alert")).toContainText("masih menunggu jawaban");
    tolak = false;
    await ok.click();
    await expect(dlg).toBeHidden();
    expect(kirim.at(-1)).toEqual({ id: 7, aksi: "minta_bantuan", catatan: "mohon cek harga satuannya", divisi: "order" });
    await main.getByRole("button", { name: "Tandai menunggu…" }).click();
    await dlg.getByLabel("Nama yang ditunggu").fill("Principal A");
    await dlg.getByLabel("Tanggal tindak lanjut").fill("2026-12-28");
    await dlg.getByLabel("Keterangan").fill("menunggu kode resmi");
    await dlg.getByRole("button", { name: "Tandai menunggu", exact: true }).click();
    await expect(dlg).toBeHidden();
    expect(kirim.at(-1)).toEqual({ id: 7, aksi: "tunggu", catatan: "menunggu kode resmi", pihak: "eksternal", siapa: "Principal A", tindakLanjut: "2026-12-28" });
    await main.getByRole("button", { name: "Periksa ulang" }).click();
    await expect(main.getByText("KA-2026-00007 selesai: masalahnya tidak ditemukan lagi.")).toBeVisible();
});

test("divisi yang diminta bantuan menjawab; kepala bagian mengecualikan satu dokumen dan menugaskan", async ({ page }) => {
    const kirim = await pasang(page, { atur: true, rincian: () => rinci({ bantuan: [3, 4].map((id) => ({ id, divisi: id === 3 ? "order" : "promo", permintaan: "Mohon cek harga lama", pemintaNama: "PETUGAS A", status: "diminta", jawaban: null, penjawabNama: null, dimintaPada: PADA, bisaJawab: id === 3 })), aksi: ["catatan", "jawab_bantuan", "tugaskan", "kecualikan"], calon: [{ id: "saya", nama: "PETUGAS A" }, { id: "u2", nama: "PETUGAS B" }] }) });
    await page.goto("/kasus?id=7", NAV);
    const main = page.locator("main"), dlg = page.getByRole("dialog");
    await main.getByRole("button", { name: "Jawab…" }).click(NAV);
    await dlg.getByLabel("Keterangan").fill("harga sudah dibetulkan");
    await dlg.getByRole("button", { name: "Jawab bantuan", exact: true }).click();
    await expect(dlg).toBeHidden();
    expect(kirim.at(-1)).toEqual({ id: 7, aksi: "jawab_bantuan", catatan: "harga sudah dibetulkan", bantuanId: 3 });
    await main.getByRole("button", { name: "Kecualikan SO 1 · TOKO CONTOH" }).click();
    await dlg.getByLabel("Keterangan").fill("sudah difakturkan manual");
    await dlg.getByRole("button", { name: "Kecualikan dokumen", exact: true }).click();
    await expect(dlg).toBeHidden();
    expect(kirim.at(-1)).toEqual({ id: 7, aksi: "kecualikan", catatan: "sudah difakturkan manual", ref: "SO-1" });
    await main.getByRole("button", { name: "Tugaskan…" }).click();
    await expect(dlg.getByLabel("Petugas").getByRole("option", { name: "PETUGAS A" })).toHaveCount(0);
    await dlg.getByLabel("Petugas").selectOption("u2");
    await dlg.getByRole("button", { name: "Tugaskan", exact: true }).click();
    await expect(dlg).toBeHidden();
    expect(kirim.at(-1)).toEqual({ id: 7, aksi: "tugaskan", catatan: "", userId: "u2" });
});

test("pengaturan: menyalakan hanya lewat pratinjau; pemeriksaan gagal terbaca; petugas dengan pengganti", async ({ page }) => {
    const kirim = await pasang(page, { atur: true });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/kasus", NAV);
    const main = page.locator("main"), dlg = page.getByRole("dialog");
    await main.getByRole("button", { name: "Petugas dan pemeriksaan" }).click(NAV);
    await expect(page).toHaveURL(/lihat=atur$/);
    const cek = main.getByRole("list", { name: "Pemeriksaan otomatis" });
    await expect(cek).toContainText("Belum dinyalakan");
    await expect(cek).toContainText("Sebab: sumber mati.");
    await expect(main.getByText("Belum ada akun untuk divisi ini:")).toBeVisible();
    await page.screenshot({ path: "test-results/kasus-atur.png", fullPage: true });
    await cek.getByRole("button", { name: "Lihat dampak Order principal tertahan" }).click();
    await expect(dlg.getByRole("list", { name: "Kasus yang akan dibuat" })).toContainText("Kode barang P-1 belum dipetakan");
    await dlg.getByRole("button", { name: "Nyalakan" }).click();
    await expect(dlg).toBeHidden();
    expect(kirim.at(-1)).toEqual({ apa: "sapuan", jenis: "order_ditahan", aktif: true, dilihat: 2 });
    await expect(main.getByRole("region", { name: "Beban kerja" })).toContainText("4 kasus, 1 lewat batas waktu");
    await expect(cek.getByRole("button", { name: "Lihat dampak Toko atau Sales di rute" })).toHaveText("Lihat dampak dan periksa lagi…");
    await main.getByRole("button", { name: "Tambah petugas…" }).click();
    await dlg.getByLabel("Divisi").selectOption("master");
    await dlg.getByRole("combobox", { name: "Petugas", exact: true }).selectOption("u1");
    await dlg.getByLabel("Pengganti selama cuti").selectOption("u2");
    await expect(dlg.getByRole("button", { name: "Simpan" })).toBeDisabled();
    await dlg.getByLabel("Mulai menggantikan").fill("2026-12-28");
    await dlg.getByLabel("Terakhir menggantikan").fill("2026-12-30");
    await dlg.getByRole("button", { name: "Simpan" }).click();
    await expect(dlg).toBeHidden();
    expect(kirim.at(-1)).toEqual({ apa: "petugas", divisi: "master", principal: "", userId: "u1", penggantiId: "u2", dari: "2026-12-28", sampai: "2026-12-30" });
});

test("pemeriksaan dijeda: tombol periksa ulang hilang dan sebabnya tertulis", async ({ page }) => {
    await pasang(page, { rincian: () => rinci({ pemeriksaan: { aktif: false, okPada: PADA, galat: null } }) });
    await page.goto("/kasus?id=7", NAV);
    const main = page.locator("main");
    await expect(main.getByText("Pemeriksaannya sedang dijeda.")).toBeVisible(NAV);
    await expect(main.getByRole("button", { name: "Periksa ulang" })).toHaveCount(0);
});

test("ponsel, kosong, dan galat", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await pasang(page);
    await page.goto("/kasus?id=7", NAV);
    await expect(page.locator("main").getByRole("region", { name: "Dokumen terdampak" })).toBeVisible(NAV);
    expect(await menyamping(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: "test-results/kasus-ponsel.png", fullPage: true });
    await page.goto("/kasus?lihat=atur", NAV);
    await expect(page.locator("main").getByRole("list", { name: "Pemeriksaan otomatis" })).toBeVisible(NAV);
    expect(await menyamping(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: "test-results/kasus-atur-ponsel.png", fullPage: true });
    await page.unroute((u) => u.pathname === "/api/kasus").catch(() => undefined);
    await pasang(page, { daftar: [] });
    await page.goto("/kasus", NAV);
    await expect(page.getByText("Tidak ada kasus terbuka")).toBeVisible(NAV);
    await page.route((u) => u.pathname === "/api/kasus", (r) => r.fulfill(json({ error: "Kasus gagal dibaca." }, 500)));
    await page.goto("/kasus", NAV);
    await expect(page.getByRole("alert").filter({ hasText: "Daftar kasus belum bisa ditampilkan" })).toBeVisible(NAV);
});

test("kepala bagian: bagian yang saling menunggu terbaca dan membuka kasus terlamanya; petugas biasa tidak melihat pilihannya", async ({ page }) => {
    await pasang(page, { atur: true }); await page.setViewportSize({ width: 1366, height: 900 }); await page.goto("/kasus", NAV); const main = page.locator("main"), tampilkan = main.getByLabel("Tampilkan");
    await tampilkan.selectOption("hambatan"); const tabel = main.getByRole("table"); await expect(tabel.getByRole("row").nth(1)).toContainText("Admin MasterAdmin Order183 masih menunggu2 jam kerja"); await expect(tabel.getByRole("row").nth(2)).toContainText("Pihak luar"); await page.screenshot({ path: `${process.env.SHOT_DIR ?? "test-results"}/kasus-hambatan.png` });
    await tabel.getByRole("button", { name: "Buka KA-2026-00007" }).click(); await expect(page).toHaveURL(/\?id=7$/); await expect(main.getByRole("heading", { level: 2, name: "Kode barang P-1 BARANG CONTOH belum dipetakan" })).toBeVisible();
    await page.unrouteAll(); await pasang(page); await page.goto("/kasus", NAV); await expect(tampilkan.getByRole("option", { name: "Bagian yang saling menunggu" })).toHaveCount(0);
});

test("kasus selesai: panduan disusun dari catatannya, diusulkan sekali, dan muat di ponsel", async ({ page }) => {
    let sudah = false; const selesai = { status: "selesai", selesaiPada: PADA, untuk: null }, kirim = await pasang(page, { daftar: [baris(selesai)], rincian: () => rinci({ aksi: [], panduan: sudah ? "sudah" : "bisa", riwayat: [{ id: 3, jenis: "selesai", isi: "Tidak ditemukan lagi.", nama: "Sistem", pada: PADA }, { id: 2, jenis: "catatan", isi: "Kode dipetakan di Mapping", nama: "PETUGAS A", pada: PADA }] }, selesai), post: () => { sudah = true; return { status: 200, body: { ok: true } }; } });
    await page.setViewportSize({ width: 344, height: 780 }); await page.goto("/kasus?id=7", NAV); const main = page.locator("main"), dialog = page.getByRole("dialog"); await main.getByRole("button", { name: "Usulkan panduan…" }).click(NAV); const isi = dialog.getByLabel(/^Isi panduan/); await expect(isi).toHaveValue(/Masalah: Kode barang P-1[^]*Cara menyelesaikan:\n1\. Kode dipetakan di Mapping$/); expect(await menyamping(page)).toBeLessThanOrEqual(1); await page.screenshot({ path: `${process.env.SHOT_DIR ?? "test-results"}/kasus-panduan-344.png` });
    await isi.fill("pendek"); await expect(dialog.getByRole("button", { name: "Kirim usulan" })).toHaveAttribute("aria-disabled", "true"); await isi.fill("Petakan kodenya di Mapping, lalu periksa ulang."); await dialog.getByRole("button", { name: "Kirim usulan" }).click(); await expect.poll(() => kirim[0]).toEqual({ id: 7, aksi: "panduan", judul: "Kode barang P-1 BARANG CONTOH belum dipetakan", isi: "Petakan kodenya di Mapping, lalu periksa ulang." }); await expect(main.getByText("Sudah diusulkan.", { exact: false })).toBeVisible(); await expect(main.getByRole("button", { name: "Usulkan panduan…" })).toHaveCount(0);
});
