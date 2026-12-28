/*
 * Tujuan: stok yang bisa dipesan (owner Q168, Q169, Q326, Q1064, Q1065, Q1067; Audit A36): formulir Order Sales dan Order baru meminta keputusan saat stok kurang, dua pesanan yang berebut
 *   stok terakhir, pencatatan yang gagal lalu diulang, stok yang tidak terbaca tidak menahan order, dan halaman /stok (sisa, tahan, lepas, barang kurang, penjualan hilang, SO lama).
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: tests/helpers/order-cabang-mock.ts, /api/stok di-mock page.route (tanpa DB, tanpa Accurate). Data contoh generik. Side Effects: tangkapan di test-results/stok.
 */
import { expect, test, type Page } from "@playwright/test";
import { ID_ORDER_BARU, ID_WEBSALES, json, mockOrderCabang, mockOrdersInternal, mockWebsales, pilihBarang, pilihPelanggan, type OpsiWebsales } from "./helpers/order-cabang-mock";

const NAV = { timeout: 60_000 } as const, PADA = "2026-12-20T01:30:00.000Z", IZIN = { khusus: true, atur: true, petugas: true };
const barang = (no: string, bisa: number | null, o: object = {}) => ({ no, nama: `BARANG ${no}`, divisi: "CABANG A", rasio: no === "A-4" ? { LSN: 12, PCS: 1 } : { KRT: 24, PCS: 1 }, stok: 288, dipesan: 288 - (bisa ?? 0), pemeriksaan: 0, cadangan: 0, bisa,
    teks: bisa === null ? null : no === "A-4" ? `${Math.floor(bisa / 12)} LSN` : `${Math.floor(bisa / 24)} KRT`, ...o });
type Opsi = { bisa?: Record<string, number | null>; rusak?: boolean; catat?: () => { status: number; body: object }; izin?: object };
async function mockStok(page: Page, o: Opsi = {}) {
    const kirim: Record<string, unknown>[] = [], cek: URL[] = [];
    await page.route((u) => u.pathname === "/api/stok", (r) => {
        if (r.request().method() === "POST") { const b = r.request().postDataJSON() as Record<string, unknown>; kirim.push(b); const h = b.aksi === "kurang_catat" && o.catat ? o.catat() : { status: 200, body: { ok: true, dicatat: 1, id: 1 } }; return r.fulfill(json(h.body, h.status)); }
        const u = new URL(r.request().url()), q = u.searchParams;
        if (o.rusak) return r.fulfill(json({ ok: false, error: "Data stok gagal dibaca. Coba lagi." }, 500));
        const baris = (no: string, bisa: number, lain: object = {}) => ({ ...barang(no, bisa), stokTeks: "12 KRT", dipesanTeks: "10 KRT", tahanTeks: "", ...lain });
        switch (q.get("bagian")) {
            case "cek": cek.push(u); return r.fulfill(json({ ok: true, peringatan: null, barang: Object.fromEntries(q.getAll("kode").filter((k) => o.bisa && k in o.bisa).map((k) => [k, barang(k, o.bisa![k])])) }));
            case "barang": return r.fulfill(json({ ok: true, peringatan: null, izin: o.izin ?? IZIN, rows: q.get("cari") === "ZZZ" ? [] : [baris("A-1", -24, { nama: "SABUN MELATI CONTOH 80 G ISI 72" }), baris("A-4", 48, { dipesanTeks: "20 LSN", tahanTeks: "2 LSN", stokTeks: "26 LSN" })] }));
            case "rinci": return r.fulfill(json({ ok: true, peringatan: null, barang: { ...baris("A-1", 48), nama: "SABUN MELATI CONTOH 80 G ISI 72", pemeriksaan: 24, tahanTeks: "1 KRT" }, dilepas: [], order: [{ dokumen: "so:1", jenis: "so", nomor: "SO.2026.12.00001", tanggal: "2026-12-20", pada: PADA, toko: "TOKO SATU", itemNo: "A-1", qty: 120, teks: "5 KRT" },
                { dokumen: "web:m1", jenis: "permintaan", nomor: "3f2a9c1e", tanggal: "2026-12-22", pada: PADA, toko: "TOKO DUA", itemNo: "A-1", qty: 120, teks: "5 KRT" }], tahan: [{ id: 4, jenis: "Dalam pemeriksaan", teks: "1 KRT", alasan: "Dus basah", sampai: null, nama: "PETUGAS A", pada: PADA }] }));
            case "gudang": return r.fulfill(json({ ok: true, ada: true, gudang: [{ nama: "GUDANG DUA", teks: "3 KRT" }] }));
            case "kurang": { const k = (id: number, x: object = {}) => ({ id, itemNo: "A-1", nama: "SABUN MELATI CONTOH", divisi: "CABANG A", toko: "TOKO SATU", pesan: "5 KRT", kurang: "3 KRT", pilihan: "Kirim yang ada, sisanya menyusul", ganti: null, orderRef: "o1", status: "terbuka", oleh: "SALES A", pada: PADA, ditutup: null, catatan: "", cukup: false, order: null, bisa: "1 KRT", bolehTutup: true, ...x });
                return r.fulfill(json({ ok: true, rows: q.get("selesai") ? [k(9, { status: "diganti", pilihan: "Kirim yang ada, sisanya diganti barang lain", ganti: "SAMPO CONTOH", bolehTutup: false, ditutup: "SALES A" })] : [k(1, { cukup: true, bisa: "9 KRT" }), k(2, { toko: "TOKO DUA", bolehTutup: false }), k(3, { toko: "TOKO TIGA", pilihan: "Tunggu barang datang", cukup: true, order: "berjalan", bolehTutup: false }), k(4, { toko: "TOKO EMPAT", pilihan: "Tunggu barang datang", order: "difakturkan", bolehTutup: false })], peringatan: null })); }
            case "hilang": return r.fulfill(json({ ok: true, sejak: PADA, rows: [{ itemNo: "A-1", nama: "SABUN MELATI CONTOH", divisi: "CABANG A", hari: 6, kini: true, perkiraan: "14 KRT", perkiraanRp: 8064000, catatan: "3 KRT", catatanRp: 1728000 }] }));
            default: return r.fulfill(json({ ok: true, rows: [{ id: 1, nomor: "SO.2026.08.00012", tanggal: "2026-08-12", toko: "TOKO SATU", divisi: "CABANG A", terkirim: 40 }] }));
        }
    });
    return { kirim, cek };
}
const potret = (page: Page, nama: string) => page.screenshot({ path: `test-results/stok/${nama}.png`, fullPage: true });
const rapi = async (page: Page) => expect(await page.evaluate(() => { const m = document.querySelector("main"); return Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, m ? m.scrollWidth - m.clientWidth : 0); })).toBeLessThanOrEqual(1);
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" }); });

/** Order Sales di ponsel, sudah berisi pelanggan A dan BARANG A sebanyak `jumlah` KRT. */
async function isiSales(page: Page, jumlah: string, o: Opsi, wsOpsi: OpsiWebsales = {}, lebar = 390) {
    const { opsi } = await mockOrderCabang(page, { peran: "sales" }); wsOpsi.cabang = opsi; const ws = await mockWebsales(page, wsOpsi), stok = await mockStok(page, o);
    await page.setViewportSize({ width: lebar, height: 1900 }); // tinggi: tangkapan memuat seluruh formulir
    await page.goto("/sales", NAV);
    const main = page.locator("main");
    await pilihPelanggan(main, "PELANG", "PELANGGAN A");
    const b1 = main.getByRole("listitem", { name: "Barang 1" });
    await pilihBarang(b1, "BARANG", "BARANG A\\b");
    await b1.getByLabel("Satuan").selectOption("KRT"); await b1.getByLabel("Jumlah", { exact: true }).fill(jumlah);
    return { main, b1, ws, ...stok };
}

test("Order Sales: stok kurang mengunci Kirim sampai dipilih; menyusul menurunkan jumlah, bisa diurungkan, dan dicatat sesudah order tersimpan", async ({ page }) => {
    const { main, b1, ws, kirim } = await isiSales(page, "5", { bisa: { "A-1": 48 } }), tombol = main.getByRole("button", { name: "Kirim order…" });
    await expect(b1.getByText("Stok hanya cukup untuk 2 KRT.")).toBeVisible(NAV);
    await expect(b1.getByText("Sebagian stoknya sudah dipesan di order lain.")).toBeVisible();
    await expect(b1.getByText("Bisa dipesan: 2 KRT")).toBeVisible();
    await expect(b1).toContainText("Harga ada", NAV);
    await expect(tombol).toBeDisabled(); await expect(main).toContainText("Stok barang 1 tidak cukup; pilih penyelesaiannya");
    await potret(page, "sales-kurang"); await rapi(page);
    const pilihan = b1.getByLabel("Kekurangan barang 1");
    await pilihan.selectOption({ label: "Kirim yang ada, sisanya menyusul" });
    await expect(b1.getByLabel("Jumlah", { exact: true })).toHaveValue("2");
    const catatan = main.getByRole("region", { name: "Kekurangan yang dicatat" }); await expect(catatan).toContainText("3 KRT, menyusul");
    await potret(page, "sales-menyusul"); await rapi(page);
    await catatan.getByRole("button", { name: "Urungkan BARANG A" }).click(); await expect(b1.getByLabel("Jumlah", { exact: true })).toHaveValue("5"); await expect(catatan).toHaveCount(0);
    await pilihan.selectOption({ label: "Kirim yang ada, sisanya menyusul" });
    await expect(tombol).toBeEnabled(NAV); await tombol.click();
    await page.getByRole("dialog").getByRole("button", { name: "Kirim order" }).click(); await expect(page.getByRole("dialog")).toBeHidden();
    expect(ws.kirim).toHaveLength(1); expect(ws.kirim[0].lines).toEqual([{ code: "A-1", unit: "KRT", quantity: "2" }]);
    await expect.poll(() => kirim).toEqual([{ aksi: "kurang_catat", kunci: expect.stringMatching(/^[\w-]{36}$/), orderRef: ID_WEBSALES, customerNo: "C-01", tanggal: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), baris: [{ code: "A-1", unit: "KRT", quantity: "5", kurang: 72, pilihan: "menyusul" }] }]);
    await expect(main.getByText("Kekurangan barang belum tercatat.")).toHaveCount(0);
});

test("dua pesanan berebut stok terakhir: stok dibaca ulang tepat sebelum kirim, pesanan yang kalah diberi pilihan, tidak terkirim diam-diam", async ({ page }) => {
    const o: Opsi = { bisa: { "A-1": 48 } }, { main, b1, ws } = await isiSales(page, "2", o), tombol = main.getByRole("button", { name: "Kirim order…" });
    await expect(b1).toContainText("Harga ada", NAV); await expect(tombol).toBeEnabled(NAV); await expect(b1.getByLabel("Kekurangan barang 1")).toHaveCount(0);
    await tombol.click(); o.bisa = { "A-1": 24 }; // Sales lain mengirim lebih dulu
    const dlg = page.getByRole("dialog"); await dlg.getByRole("button", { name: "Kirim order" }).click();
    await expect(dlg).toContainText("Stok BARANG A baru saja berubah: tinggal 1 KRT"); expect(ws.kirim).toHaveLength(0);
    await potret(page, "sales-kalah-cepat");
    await dlg.getByRole("button", { name: "Batal" }).click();
    await expect(b1.getByText("Stok hanya cukup untuk 1 KRT.")).toBeVisible(); await expect(tombol).toBeDisabled();
    await b1.getByLabel("Kekurangan barang 1").selectOption({ label: "Minta cek gudang lain" });
    await expect(b1).toContainText("Ada di GUDANG DUA (3 KRT)"); await expect(b1.getByLabel("Jumlah", { exact: true })).toHaveValue("2"); await expect(tombol).toBeEnabled();
});

test("barang habis: diganti hanya dengan barang yang dipilih orang, atau dibatalkan dan dicatat tanpa order", async ({ page }) => {
    const { main, b1, ws, kirim } = await isiSales(page, "2", { bisa: { "A-1": 0, "A-4": 120 } });
    await expect(b1.getByText("Stok barang ini habis.")).toBeVisible(NAV);
    const pilihan = b1.getByLabel("Kekurangan barang 1"); await expect(pilihan.locator("option")).toHaveText(["Pilih penyelesaian", "Tunggu barang datang", "Minta cek gudang lain", "Keluarkan dari order, kirim menyusul", "Ganti barang lain", "Batalkan barang ini"]);
    await pilihan.selectOption({ label: "Ganti barang lain" }); await expect(b1.getByLabel("Jumlah", { exact: true })).toHaveValue("2"); // belum berubah sebelum penggantinya dipilih
    await b1.getByLabel("Cari pengganti barang 1").fill("BARANG"); await b1.getByRole("list", { name: "Hasil pencarian barang" }).getByRole("button", { name: /BARANG A4/ }).click(NAV);
    await expect(b1.getByRole("group", { name: "Barang 1 terpilih" })).toContainText("BARANG A4"); await expect(b1.getByLabel("Jumlah", { exact: true })).toHaveValue(""); // satuannya lain: jumlah diisi orang
    const catatan = main.getByRole("region", { name: "Kekurangan yang dicatat" }); await expect(catatan).toContainText("2 KRT, diganti BARANG A4"); await potret(page, "sales-diganti"); await rapi(page);
    await catatan.getByRole("button", { name: "Urungkan BARANG A" }).click();
    await main.getByRole("button", { name: /Hapus barang 1/ }).click();
    await b1.getByLabel("Kekurangan barang 1").selectOption({ label: "Batalkan barang ini" });
    await catatan.getByRole("button", { name: "Catat tanpa order" }).click();
    await expect(main.getByText("Kekurangan barang dicatat. Tidak ada order yang dikirim.")).toBeVisible(); expect(ws.kirim).toHaveLength(0);
    await expect.poll(() => kirim.length).toBe(1); expect(kirim[0]).toMatchObject({ aksi: "kurang_catat", orderRef: "", baris: [{ code: "A-1", unit: "KRT", quantity: "2", kurang: 48, pilihan: "batal" }] }); expect(String(kirim[0].kunci).length).toBeGreaterThan(20);
});

test("stok tidak terbaca tidak menahan order; pencatatan yang gagal tersimpan di perangkat dan bisa diulang", async ({ page }) => {
    const o: Opsi = { rusak: true }, { main, b1, ws, kirim } = await isiSales(page, "5", o), tombol = main.getByRole("button", { name: "Kirim order…" });
    await expect(b1).toContainText("Harga ada", NAV); await expect(tombol).toBeEnabled(NAV); await expect(b1.getByLabel("Kekurangan barang 1")).toHaveCount(0);
    let gagal = true; o.catat = () => (gagal ? { status: 500, body: { ok: false, error: "Perubahan stok gagal disimpan. Coba lagi." } } : { status: 200, body: { ok: true, dicatat: 1 } });
    o.rusak = false; o.bisa = { "A-1": 48 }; await tombol.click(); const dlg = page.getByRole("dialog"); await dlg.getByRole("button", { name: "Kirim order" }).click(); await expect(dlg).toContainText("tinggal 2 KRT"); await dlg.getByRole("button", { name: "Batal" }).click();
    await b1.getByLabel("Kekurangan barang 1").selectOption({ label: "Tunggu barang datang" }); await expect(tombol).toBeEnabled(NAV); await tombol.click(); await dlg.getByRole("button", { name: "Kirim order" }).click(); await expect(dlg).toBeHidden();
    expect(ws.kirim[0].lines).toEqual([{ code: "A-1", unit: "KRT", quantity: "5" }]);
    await expect(main.getByText("Kekurangan barang belum tercatat.")).toBeVisible(); await expect(main.getByRole("button", { name: "Buang catatan" })).toHaveCount(0); expect(ws.kirim).toHaveLength(1); await potret(page, "sales-belum-tercatat");
    await page.reload(NAV); await expect(main.getByText("Kekurangan barang belum tercatat.")).toBeVisible(NAV);
    gagal = false; await main.getByRole("button", { name: "Coba lagi" }).click(); await expect(main.getByText("Kekurangan barang belum tercatat.")).toHaveCount(0);
    expect(new Set(kirim.map((k) => k.kunci)).size).toBe(1); expect(kirim.at(-1)).toMatchObject({ orderRef: ID_WEBSALES, baris: [{ quantity: "5", kurang: 72, pilihan: "tunggu" }] });
});

test("kekurangan milik tokonya: ganti toko tidak membawanya; urungkan sesudah jumlah diubah tidak membuat baris kembar", async ({ page }) => {
    const { main, b1 } = await isiSales(page, "5", { bisa: { "A-1": 48 } }), pilihan = b1.getByLabel("Kekurangan barang 1"), jumlah = b1.getByLabel("Jumlah", { exact: true }), catatan = main.getByRole("region", { name: "Kekurangan yang dicatat" });
    await pilihan.selectOption({ label: "Kirim yang ada, sisanya batal" }, NAV); await expect(jumlah).toHaveValue("2"); await jumlah.fill("1");
    await catatan.getByRole("button", { name: "Urungkan BARANG A" }).click(); await expect(jumlah).toHaveValue("4"); await expect(main.getByRole("listitem", { name: /^Barang \d/ })).toHaveCount(1);
    await pilihan.selectOption({ label: "Kirim yang ada, sisanya batal" }); await expect(catatan).toContainText("2 KRT, batal");
    await main.getByRole("button", { name: "Ganti pelanggan" }).click(); await pilihPelanggan(main, "PELANG", "PELANGGAN B");
    await expect(catatan).toHaveCount(0); const kabar = main.getByText("1 kekurangan barang untuk toko sebelumnya tidak ikut dicatat."); await expect(kabar).toBeVisible(); await expect(jumlah).toHaveValue("2"); await potret(page, "sales-ganti-toko"); await rapi(page);
    await main.getByRole("button", { name: "Ganti pelanggan" }).click(); await pilihPelanggan(main, "PELANG", "PELANGGAN A"); await expect(catatan).toContainText("2 KRT, batal"); await expect(kabar).toHaveCount(0);
});

test("draf yang dipulihkan: barang habis yang dikeluarkan bisa diurungkan, tidak hilang", async ({ page }) => {
    const { main, b1 } = await isiSales(page, "2", { bisa: { "A-1": 0 } }), catatan = main.getByRole("region", { name: "Kekurangan yang dicatat" });
    page.on("dialog", (d) => void d.accept()); // beforeunload
    await b1.getByLabel("Kekurangan barang 1").selectOption({ label: "Keluarkan dari order, kirim menyusul" }, NAV); await expect(catatan).toContainText("2 KRT, menyusul"); await expect(main.getByText("Tersimpan sebagai draf di ponsel ini")).toBeVisible();
    await page.reload(NAV); await main.getByRole("button", { name: "Pulihkan draf" }).click(NAV); await expect(catatan).toContainText("2 KRT, menyusul", NAV);
    await catatan.getByRole("button", { name: "Urungkan BARANG A" }).click(NAV); await expect(b1.getByRole("group", { name: "Barang 1 terpilih" })).toContainText("BARANG A"); await expect(b1.getByLabel("Jumlah", { exact: true })).toHaveValue("2"); await expect(catatan).toHaveCount(0);
});

test("hasil kirim belum pasti: kekurangannya tetap dicatat, dan kiriman ulang memakai catatan yang sama", async ({ page }) => {
    const wsOpsi: OpsiWebsales = { postTidakPasti: true }, { main, b1, ws, kirim } = await isiSales(page, "5", { bisa: { "A-1": 48 } }, wsOpsi), tombol = main.getByRole("button", { name: "Kirim order…" }), dlg = page.getByRole("dialog");
    await b1.getByLabel("Kekurangan barang 1").selectOption({ label: "Kirim yang ada, sisanya menyusul" }, NAV); await expect(tombol).toBeEnabled(NAV); await tombol.click(); await dlg.getByRole("button", { name: "Kirim order" }).click();
    await expect(main.getByText("Hasil kirim belum pasti.")).toBeVisible(); await expect.poll(() => kirim.map((k) => k.orderRef)).toEqual([""]);
    wsOpsi.postTidakPasti = false; await main.getByRole("button", { name: "Kirim lagi…" }).click(); await dlg.getByRole("button", { name: /^Kirim/ }).click(); await expect(main.getByText(/Order terkirim/)).toBeVisible();
    await expect.poll(() => kirim.map((k) => k.orderRef)).toEqual(["", ID_WEBSALES]); expect(kirim[1].kunci).toBe(kirim[0].kunci); expect(ws.kirim).toHaveLength(2);
});

const kirimSekarang = async (page: Page) => { const t = page.locator("main").getByRole("button", { name: "Kirim order…" }); await expect(t).toBeEnabled(NAV); await t.click(); await page.getByRole("dialog").getByRole("button", { name: "Kirim order" }).click(); };
test("sesudah hasil belum pasti: yang diurungkan ikut terhapus dari catatan", async ({ page }) => {
    const wsOpsi: OpsiWebsales = { postTidakPasti: true }, { main, b1, kirim } = await isiSales(page, "5", { bisa: { "A-1": 48 } }, wsOpsi);
    await b1.getByLabel("Kekurangan barang 1").selectOption({ label: "Kirim yang ada, sisanya batal" }, NAV); await kirimSekarang(page); await expect.poll(() => kirim.length).toBe(1);
    await main.getByRole("button", { name: "Urungkan BARANG A" }).click(); await b1.getByLabel("Jumlah", { exact: true }).fill("2"); wsOpsi.postTidakPasti = false; await kirimSekarang(page); await expect(main.getByText(/Order terkirim/)).toBeVisible();
    await expect.poll(() => kirim.length).toBe(2); expect(kirim[1]).toMatchObject({ kunci: kirim[0].kunci, orderRef: ID_WEBSALES, baris: [] });
});
test("sesudah hasil belum pasti: order yang ternyata sudah masuk tidak tertimpa order berikutnya", async ({ page }) => {
    const wsOpsi: OpsiWebsales = { postTidakPasti: true }, { main, b1, kirim } = await isiSales(page, "5", { bisa: { "A-1": 48 } }, wsOpsi), pilihan = b1.getByLabel("Kekurangan barang 1");
    await pilihan.selectOption({ label: "Tunggu barang datang" }, NAV); await kirimSekarang(page); await expect.poll(() => kirim.length).toBe(1);
    await main.getByRole("button", { name: "Sudah masuk…" }).click(); await page.getByRole("dialog").getByRole("button", { name: "Kosongkan isian" }).click(); await expect(main.getByText("Hasil kirim belum pasti.")).toHaveCount(0); wsOpsi.postTidakPasti = false; await pilihBarang(b1, "BARANG A", "BARANG A\\b"); await b1.getByLabel("Satuan").selectOption("KRT"); await b1.getByLabel("Jumlah", { exact: true }).fill("5");
    await pilihan.selectOption({ label: "Tunggu barang datang" }, NAV); await kirimSekarang(page); await expect.poll(() => kirim.length).toBe(2); expect(kirim[1].kunci).not.toBe(kirim[0].kunci); expect(kirim[1].orderRef).toBe(ID_WEBSALES);
});
test("kiriman terputus karena halaman tertutup: kekurangannya baru dicatat saat Sales memastikan ordernya sudah masuk", async ({ page }) => {
    const { main, b1, kirim } = await isiSales(page, "5", { bisa: { "A-1": 48 } });
    await b1.getByLabel("Kekurangan barang 1").selectOption({ label: "Kirim yang ada, sisanya menyusul" }, NAV); await expect(main.getByRole("button", { name: "Kirim order…" })).toBeEnabled(NAV);
    let sampai = false; await page.route((u) => u.pathname === "/websales/orders", (r) => { if (r.request().method() === "POST") { sampai = true; return; } return r.fallback(); }); // server tidak pernah menjawab
    await kirimSekarang(page); await expect.poll(() => sampai).toBe(true); expect(kirim).toHaveLength(0);
    // Ponsel mati mendadak: yang tersisa hanya isi penyimpanan pada saat kiriman masih berjalan.
    const simpanan = await page.evaluate(() => JSON.stringify({ ...localStorage })); page.on("dialog", (d) => void d.accept()); await page.reload(NAV);
    await page.evaluate((s) => { localStorage.clear(); for (const [k, v] of Object.entries(JSON.parse(s) as Record<string, string>)) localStorage.setItem(k, v); }, simpanan); await page.reload(NAV); kirim.length = 0;
    await main.getByRole("button", { name: "Pulihkan draf" }).click();
    await main.getByRole("button", { name: "Sudah masuk…" }).click(); await page.getByRole("dialog").getByRole("button", { name: "Kosongkan isian" }).click();
    await expect.poll(() => kirim.length).toBe(1); expect(kirim[0]).toMatchObject({ orderRef: "", baris: [{ code: "A-1", pilihan: "menyusul", quantity: "5" }] }); await expect(main.getByText("Sinyal terputus saat order ini dikirim")).toHaveCount(0);
});

test("Order baru petugas: keputusan yang sama, lalu order tersimpan dan rinciannya menyebut stok yang tidak cukup", async ({ page }) => {
    await mockOrderCabang(page); const int = await mockOrdersInternal(page);
    const baris = [{ code: "A-1", unit: "KRT", quantity: "5", price: "576000", sumber_harga: "master" }], order = { id: ID_ORDER_BARU, outlet: "PELANGGAN A", customer_no: "C-01", channel: "GT", order_date: "2026-12-24", status: "draft", note: "", created_by: "petugas@contoh", created_at: PADA, request_id: null, lines: baris, rules: [], sources: [], result: { gross: "2880000", discount: "0", net: "2880000", lines: [], bonuses: [], programs: [] } };
    await page.route((u) => u.host === "localhost:8000" && u.pathname === `/orders/${ID_ORDER_BARU}`, (r) => r.fulfill({ ...json({ ok: true, order }), headers: { "access-control-allow-origin": r.request().headers()["origin"] ?? "*", "access-control-allow-credentials": "true" } }));
    await page.route((u) => u.host !== "localhost:8000" && u.pathname === `/orders/${ID_ORDER_BARU}`, (r) => r.continue());
    const { kirim, cek } = await mockStok(page, { bisa: { "A-1": 48 } });
    await page.setViewportSize({ width: 1366, height: 900 }); await page.goto("/orders/baru", NAV);
    const main = page.locator("main"); await pilihPelanggan(main, "PELANG", "PELANGGAN A"); const b1 = main.getByRole("listitem", { name: "Barang 1" }); await pilihBarang(b1, "BARANG", "BARANG A\\b"); await b1.getByLabel("Satuan").selectOption("KRT"); await b1.getByLabel("Jumlah", { exact: true }).fill("5");
    await expect(b1.getByText("Stok hanya cukup untuk 2 KRT.")).toBeVisible(NAV); const simpan = main.getByRole("button", { name: /^Simpan order/ }); await expect(simpan).toBeDisabled(); await potret(page, "petugas-kurang");
    await b1.getByLabel("Kekurangan barang 1").selectOption({ label: "Tunggu barang datang" }); await expect(simpan).toBeEnabled(NAV); await simpan.click();
    await page.getByRole("dialog").getByRole("button", { name: /^Simpan/ }).click(); await expect(page).toHaveURL(new RegExp(ID_ORDER_BARU), NAV);
    expect(int.simpan).toHaveLength(1); await expect.poll(() => kirim.map((k) => [k.aksi, k.orderRef])).toEqual([["kurang_catat", ID_ORDER_BARU]]);
    await expect(main.getByText("Stok tidak cukup untuk order ini.")).toBeVisible(NAV); expect(cek.at(-1)!.searchParams.get("untuk")).toBe(`web:${ID_ORDER_BARU}`); await potret(page, "order-tersimpan");
});

test("halaman Stok: sisa per barang, order yang mengurangi, tahan, lepas, dan gudang lain", async ({ page }) => {
    const { kirim } = await mockStok(page); await page.setViewportSize({ width: 1366, height: 900 }); await page.goto("/stok", NAV);
    const main = page.locator("main"), daftar = main.getByRole("region", { name: "Daftar barang" }); await expect(daftar).toContainText("Dipesan melebihi stok", NAV); await expect(daftar).toContainText("Stok 26 LSN, dipesan 20 LSN, ditahan 2 LSN");
    await daftar.getByRole("button", { name: /SABUN MELATI/ }).click(); await expect(page).toHaveURL(/barang=A-1$/);
    const rinci = main.getByRole("region", { name: "Rincian barang" }); await expect(rinci.getByRole("region", { name: "Order yang mengurangi stok" })).toContainText("TOKO SATU", NAV); await expect(rinci).toContainText("Dus basah. PETUGAS A");
    await expect(rinci.getByRole("button", { name: /tidak jadi$/ })).toHaveCount(1); // permintaan Sales belum bernomor tetap
    await rinci.getByRole("button", { name: "Cek gudang lain" }).click(); await expect(rinci).toContainText("GUDANG DUA"); await potret(page, "stok-rinci"); await rapi(page);
    await rinci.getByRole("button", { name: "Tahan barang" }).click(); const dlg = page.getByRole("dialog"), ya = dlg.getByRole("button", { name: "Tahan barang" }); await expect(ya).toBeDisabled();
    await dlg.getByLabel("Sebab").selectOption("cadangan"); await dlg.getByLabel("Jumlah").fill("2"); await dlg.getByLabel("Satuan").selectOption("KRT"); await dlg.getByLabel("Alasan").fill("Untuk pameran"); await potret(page, "stok-tahan"); await ya.click(); await expect(main.getByText("SABUN MELATI CONTOH 80 G ISI 72 ditahan.")).toBeVisible();
    await rinci.getByRole("button", { name: "Order SO.2026.12.00001 tidak jadi" }).click(); await dlg.getByLabel("Alasan").fill("Toko batal"); await dlg.getByRole("button", { name: "Lepas stoknya" }).click(); await expect(dlg).toBeHidden();
    expect(kirim).toEqual([{ aksi: "tahan", itemNo: "A-1", jenis: "cadangan", jumlah: 2, satuan: "KRT", alasan: "Untuk pameran", sampai: "" }, { aksi: "order_lepas", alasan: "Toko batal", dokumen: "so:1" }]);
    await main.getByLabel("Cari barang").fill("ZZZ"); await expect(daftar).toContainText('Tidak ada barang "ZZZ"');
});

test("halaman Stok: barang kurang ditutup dengan alasan, penjualan hilang tidak dijumlahkan, SO lama; Sales hanya dua bagian", async ({ page }) => {
    const o: Opsi = {}, { kirim } = await mockStok(page, o); await page.setViewportSize({ width: 1366, height: 900 }); await page.goto("/stok?bagian=kurang", NAV);
    const main = page.locator("main"), t = main.getByRole("table", { name: "Menunggu" }); await expect(t).toContainText("Stok sudah cukup", NAV); await expect(main).toContainText("2 permintaan sekarang bisa dipenuhi."); await expect(t.getByRole("row", { name: /TOKO SATU/ })).toContainText("Perlu order baru"); await expect(t.getByRole("row", { name: /TOKO TIGA/ })).toContainText("Ordernya sudah ada"); await expect(t.getByRole("row", { name: /TOKO EMPAT/ })).toContainText("Sudah difakturkan"); await expect(t.getByRole("row", { name: /TOKO EMPAT/ })).not.toContainText("Perlu order baru"); await expect(t.getByRole("button", { name: /^Batalkan/ })).toHaveCount(1); await potret(page, "kurang"); await rapi(page);
    await t.getByRole("button", { name: /^Batalkan/ }).click(); const dlg = page.getByRole("dialog"); await expect(dlg.getByRole("button", { name: "Batalkan permintaan" })).toBeDisabled(); await dlg.getByLabel("Alasan").fill("Toko sudah beli lain"); await dlg.getByRole("button", { name: "Batalkan permintaan" }).click();
    await expect(main.getByText("Permintaan SABUN MELATI CONTOH ditutup.")).toBeVisible(); expect(kirim).toEqual([{ aksi: "kurang_tutup", id: 1, status: "batal", catatan: "Toko sudah beli lain" }]);
    await main.getByRole("button", { name: "Selesai, 30 hari terakhir" }).click(); await expect(main.getByRole("table", { name: "Selesai" })).toContainText("SAMPO CONTOH");
    await main.getByRole("button", { name: "Penjualan hilang" }).click(); await expect(main.getByRole("table", { name: "Penjualan yang mungkin hilang" })).toContainText("6 hari, masih kosong"); await expect(main).toContainText("jangan dijumlahkan"); await potret(page, "hilang"); await rapi(page);
    await main.getByRole("button", { name: "Sales Order lama" }).click(); await expect(main.getByRole("table", { name: "Masih terbuka di Accurate" })).toContainText("40% sudah difakturkan"); await potret(page, "so-lama");
    o.izin = { khusus: false, atur: false, petugas: false }; await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/stok?bagian=hilang", NAV);
    await expect(main.getByRole("group", { name: "Bagian" }).getByRole("button")).toHaveText(["Sisa barang", "Barang kurang"], NAV); await potret(page, "ponsel-daftar"); await rapi(page);
    await main.getByRole("button", { name: /SABUN MELATI/ }).click(); await expect(main.getByText("Perhitungan").or(main.getByText("Stok gudang", { exact: true })).first()).toBeVisible(); await expect(main.getByRole("button", { name: "Tahan barang" })).toHaveCount(0); await potret(page, "ponsel-rinci"); await rapi(page);
    await main.getByRole("button", { name: "Barang kurang" }).click(); await expect(main.getByText("Kurang 3 KRT").first()).toBeVisible(); await potret(page, "ponsel-kurang"); await rapi(page);
});
