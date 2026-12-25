/*
 * Tujuan: layar bantuan menjawab keberatan toko (owner Q61): halaman Materi Jualan (tulis, sahkan, tolak) dan kartu "Toko keberatan?" di layar kunjungan Sales.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: /api/materi-jualan, /api/program-toko, /api/form-kontrol/* di-mock page.route (tanpa DB, tanpa AI, tanpa Accurate). Data contoh generik.
 * Side Effects: tangkapan di test-results/keberatan-toko.
 */
import { expect, test, type Page } from "@playwright/test";
import type { BarisMateri } from "../lib/keberatan/db";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) }), NAV = { timeout: 60_000 } as const;
const ID1 = "11111111-2222-4333-8444-555555555551", ID2 = "11111111-2222-4333-8444-555555555552", PADA = "2026-12-24T01:30:00.000Z";
const materi = (id: string, x: Partial<BarisMateri> = {}): BarisMateri => ({ id, principal: "PRINCIPAL SATU", keberatan: ["mahal"], judul: "Isinya lebih banyak", isi: "Satu bungkus isinya 90 gram menurut brosur.", sumber: "Brosur contoh Desember", dari: "2026-12-01", sampai: null, status: "berlaku", berakhir: false,
    mengganti: null, menggantiJudul: null, dibuatNama: "PENULIS CONTOH", dibuatPada: PADA, diputusNama: "PENGESAH CONTOH", diputusPada: PADA, alasan: "", milikSaya: false, ...x });
const TUNGGU = { status: "menunggu" as const, judul: "Laku di toko sejenis", keberatan: ["kurang_laku" as const], diputusNama: null, diputusPada: null };
const potret = (page: Page, nama: string) => page.screenshot({ path: `test-results/keberatan-toko/${nama}.png`, fullPage: true });
const rapi = async (page: Page) => expect(await page.evaluate(() => { const m = document.querySelector("main"); return Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, m ? m.scrollWidth - m.clientWidth : 0); })).toBeLessThanOrEqual(1);
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" }); });

async function mockMateri(page: Page, rows: BarisMateri[]) {
    const kirim: Record<string, unknown>[] = [];
    await page.route((u) => u.pathname === "/api/materi-jualan", (r) => {
        if (r.request().method() === "POST") { const b = r.request().postDataJSON() as Record<string, unknown>; kirim.push(b); if (b.aksi === "sahkan") Object.assign(rows.find((x) => x.id === b.id)!, { status: "berlaku", diputusNama: "SAYA", diputusPada: PADA }); return r.fulfill(json({ ok: true, id: ID1 })); }
        return r.fulfill(json({ ok: true, rows: new URL(r.request().url()).searchParams.has("lama") ? [] : rows, principal: ["PRINCIPAL SATU", "PRINCIPAL DUA"], bisaTulis: true, bisaSahkan: true }));
    });
    return kirim;
}
test("kantor: mengesahkan materi orang lain, menolak perlu alasan", async ({ page }) => {
    const kirim = await mockMateri(page, [materi(ID2, TUNGGU), materi(ID1)]);
    await page.goto("/materi-jualan", NAV);
    await page.getByRole("button", { name: /Laku di toko sejenis/ }).click();
    const isi = page.getByRole("region", { name: "Laku di toko sejenis" }); await expect(isi).toContainText("Brosur contoh Desember"); await potret(page, "materi-1440"); await rapi(page);
    await isi.getByRole("button", { name: "Tolak" }).click(); await expect(page.getByRole("dialog").getByRole("button", { name: "Tolak materi" })).toHaveAttribute("aria-disabled", "true"); await page.keyboard.press("Escape");
    await isi.getByRole("button", { name: "Sahkan" }).click(); await page.getByRole("dialog").getByRole("button", { name: "Sahkan materi" }).click();
    await expect(page.getByText("Laku di toko sejenis: disahkan.")).toBeVisible(); expect(kirim).toEqual([{ id: ID2, aksi: "sahkan", alasan: "", semula: "menunggu" }]);
});
test("kantor: penulis tidak melihat tombol sahkan untuk tulisannya, dan menulis pengganti mulai dari isi lama", async ({ page }) => {
    const kirim = await mockMateri(page, [materi(ID2, { ...TUNGGU, milikSaya: true }), materi(ID1)]);
    await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/materi-jualan", NAV);
    await page.getByRole("button", { name: /Laku di toko sejenis/ }).click();
    await expect(page.getByText("jadi harus disahkan orang lain")).toBeVisible(); await expect(page.getByRole("button", { name: "Sahkan" })).toHaveCount(0); await rapi(page);
    await page.getByRole("button", { name: /Kembali/ }).first().click(); await page.getByRole("button", { name: /Isinya lebih banyak/ }).click(); await page.getByRole("button", { name: "Tulis pengganti" }).click();
    await expect(page.getByLabel("Principal")).toBeDisabled(); await page.getByLabel("Jawaban").fill("Pendek"); await page.getByRole("button", { name: "Simpan materi" }).click(); await expect(page.getByText(/Tulis isinya, 20 sampai/)).toBeVisible();
    await page.getByLabel("Jawaban").fill("Satu bungkus isinya 100 gram menurut brosur baru."); await potret(page, "tulis-390"); await rapi(page); await page.getByRole("button", { name: "Simpan materi" }).click();
    await expect(page.getByText("Materi tersimpan dan menunggu disahkan orang lain.")).toBeVisible(); expect(kirim[0]).toMatchObject({ baru: { mengganti: ID1, principal: "PRINCIPAL SATU", keberatan: ["mahal"], isi: "Satu bungkus isinya 100 gram menurut brosur baru." } });
});

const TGL = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date()), URL_VISIT = `/form-kontrol/visit/C-01?salesCode=S-01&principle=PRINCIPAL%20SATU&date=${TGL}`;
const KRT = { nama: "KRT", isi: 12 }, brg = (kode: string, nama: string, x: object = {}) => ({ kode, nama, satuan: [{ nama: "PCS", isi: 1 }, KRT], pesan: KRT, harian: 2, terakhirBeli: "2026-12-10", utama: true, tanda: [], harga: 1000, stokGudang: 500, perjalanan: 0, stok: null, ...x });
async function mockKunjungan(page: Page, o: { materi?: number; ao?: object; stok?: boolean } = {}) {
    const ai: Record<string, unknown>[] = [];
    await page.route((u) => u.pathname === "/api/program-toko", (r) => r.fulfill(json({ ok: true, rows: [], promo: [{ surat: "SP-1", label: "Potongan 5%", sampai: "2026-12-31", barang: 2, poPertama: false, syarat: ["Beli 3 karton."], lain: 0 }] })));
    await page.route((u) => u.pathname.startsWith("/api/form-kontrol/") || u.pathname === "/api/keluhan", (r) => {
        const p = new URL(r.request().url()).pathname.replace("/api/form-kontrol/", "");
        if (p === "super-ai") { ai.push(r.request().postDataJSON() as Record<string, unknown>); return r.fulfill(json({ sumber: "ai", poin: ["Tunjukkan bahwa SABUN CONTOH hampir habis."] })); }
        if (p === "keberatan") return r.fulfill(o.materi ? json({ error: "x" }, o.materi) : json({ rows: [{ id: ID1, principal: "PRINCIPAL SATU", keberatan: ["mahal", "stok"], judul: "Isinya lebih banyak", isi: "Satu bungkus isinya 90 gram menurut brosur.", sumber: "Brosur contoh Desember", dari: "2026-12-01", sampai: null }] }));
        if (p === "my-scope") return r.fulfill(json({ role: "salesman", salesCode: "S-01", izin: { submit: true, export: false, setup: false }, menggantikan: [] }));
        if (p === "reasons") return r.fulfill(json({ rows: [{ reasonCode: "R01", label: "Stok toko masih cukup" }, { reasonCode: "R07", label: "Tagihan OD" }] }));
        if (p === "stok") return r.fulfill(o.stok === false ? json({ error: "x" }, 500) : json({ siap: true, alasan: null, barang: [brg("A", "SABUN CONTOH", { stok: 4 }), brg("B", "SAMPO CONTOH", { stok: 240 })], program: [], berikutnya: { hari: 7, tanggal: null }, peringatan: null }));
        if (p === "visit") return r.fulfill(json({ store: { id: "1", salesCode: "S-01", salesName: "SALES CONTOH", custCode: "C-01", custName: "TOKO MELATI CONTOH", market: null, alamat: null, kota: null, principle: "PRINCIPAL SATU", visitFrequency: 4 },
            ao: { id: "a", status: "not_visited", noOrderReasonCode: null, noOrderNote: null, checkinAt: PADA, checkinPhotoUrl: "/x.jpg", checkoutAt: null, checkoutPhotoUrl: null, stokDicatatPada: PADA, ...o.ao }, merch: null, pelanggan: { ada: true }, limit: null, reasons: [] }));
        if (p === "nota") return r.fulfill(json({ ok: true, nota: null, diForm: [] }));
        if (p === "pengiriman") return r.fulfill(json({ kirim: [], retur: [], hariIni: TGL }));
        return r.fulfill(json({ ok: true, rows: [] }));
    });
    return ai;
}
test("Sales: alasan stok cukup membuka jawabannya, dengan barang yang habis, materi resmi, dan draf pesan", async ({ page }) => {
    const ai = await mockKunjungan(page); await page.setViewportSize({ width: 390, height: 844 }); await page.goto(URL_VISIT, NAV);
    const kartu = page.getByRole("region", { name: "Toko keberatan?" }); await expect(kartu).toBeVisible(); await expect(kartu.getByText("Tanyakan dulu")).toHaveCount(0);
    await page.getByText("Tidak order", { exact: true }).click(); await page.getByLabel("Alasan tidak order").selectOption("R01");
    await expect(kartu.getByLabel("Yang dikatakan toko")).toHaveValue("stok"); await expect(kartu).toContainText("1 dari 2 barang yang diketahui pemakaian hariannya masih cukup");
    await expect(kartu.getByRole("list", { name: "Barang yang bisa ditawarkan" })).toHaveText(/SABUN CONTOH2 KRT/); await expect(kartu).toContainText("Sumber: Brosur contoh Desember");
    await kartu.getByRole("button", { name: /SuPer AI/ }).click(); await expect(kartu.getByText("Tunjukkan bahwa SABUN CONTOH hampir habis.")).toBeVisible(); expect(ai[0]).toMatchObject({ jenis: "keberatan", keberatan: "stok", custCode: "C-01" });
    await kartu.getByRole("button", { name: "Buat pesan penawaran" }).click(); await expect(kartu.getByLabel("Pesan untuk toko")).toHaveValue(/SABUN CONTOH: 2 KRT, Rp 24\.000[\s\S]*Potongan 5%: Beli 3 karton/); await rapi(page); await potret(page, "kunjungan-390");
    await page.getByRole("button", { name: "Kembali" }).last().click(); await kartu.getByLabel("Yang dikatakan toko").selectOption("stok");
    await page.getByLabel("Stok SABUN CONTOH dalam PCS").fill("0"); await page.getByLabel("Stok SAMPO CONTOH dalam KRT").fill("0"); await expect(kartu).toContainText("Hitungannya sudah berubah."); await kartu.getByRole("button", { name: "Susun ulang pesan" }).click(); await expect(kartu.getByLabel("Pesan untuk toko")).toHaveValue(/SAMPO CONTOH: 2 KRT/);
    await expect(kartu).toContainText("SABUN CONTOH (kosong)"); await expect(kartu.getByRole("button", { name: /SuPer AI/ })).toHaveCount(0);
});
test("Sales: promo merek lain tidak memakai AI; keberatan tanpa materi melarang janji", async ({ page }) => {
    await mockKunjungan(page); await page.goto(URL_VISIT, NAV); const kartu = page.getByRole("region", { name: "Toko keberatan?" });
    await kartu.getByLabel("Yang dikatakan toko").selectOption("promo_lain"); await expect(kartu).toContainText("Promo yang berlaku: Potongan 5%"); await expect(kartu).toContainText("Belum ada materi resmi"); await expect(kartu.getByRole("button", { name: /SuPer AI/ })).toHaveCount(0);
});
test("Sales: materi dan stok gagal dibaca tidak menahan kunjungan", async ({ page }) => {
    await mockKunjungan(page, { materi: 500, stok: false, ao: { stokDicatatPada: PADA } }); await page.goto(URL_VISIT, NAV); const kartu = page.getByRole("region", { name: "Toko keberatan?" });
    await kartu.getByLabel("Yang dikatakan toko").selectOption("mahal"); await expect(kartu).toContainText("Riwayat barang toko ini belum terbaca"); await expect(kartu.getByRole("button", { name: "Baca lagi" })).toBeVisible();
    await page.getByText("Tidak order", { exact: true }).click(); await expect(page.getByLabel("Alasan tidak order")).toBeEnabled();
});
