/*
 * Tujuan: Mode luring kunjungan Form Kontrol (owner 12 Des 2026: kunjungan saja, terkirim otomatis saat ada sinyal, hari yang sama) —
 *   (1) check-in + tagih per nota (nota dari data sinkron) + check-out tanpa sinyal = antre di ponsel, langkah maju; sinyal kembali = terkirim
 *   BERURUTAN, foto diunggah dulu (jam perangkat ikut) dan penanda "luring:" diganti url; (2) layar dibuka ulang tanpa sinyal tetap di langkah
 *   yang sudah diisi; kiriman ditolak server tampil + Buang dan ulangi / Kirim ke SPV; server bilang harinya lewat = otomatis jadi kunjungan susulan; (3) radius titik toko diperiksa di ponsel saat tanpa sinyal.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true): `PLAYWRIGHT_BASE_URL=http://localhost:3011 npx playwright test tests/fiori-form-kontrol-luring.spec.ts`.
 * Dependensi: /api/form-kontrol/* + /api/upload/form-kontrol di-mock; "tanpa sinyal" = permintaan tulis + nota langsung dibatalkan
 *   (internetdisconnected). Service worker tidak aktif di dev (GET dilayani mock = salinan cache).
 * Side Effects: Tangkapan di test-results/luring.
 */
import { expect, test, type Page } from "@playwright/test";
import { lanjutTanpaStok } from "./helpers/stok";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NAV = { timeout: 60_000 } as const;
const HARI_INI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const SCOPE = { role: "salesman", salesCode: "S-01", salesName: "SALES A", spvName: "SPV A", allowedSalesCodes: ["S-01"], principles: ["CABANG A"] };
const STORE = { id: "j1", salesCode: "S-01", salesName: "SALES A", custCode: "C-01", custName: "PELANGGAN A", market: "GT", alamat: "JL. CONTOH 1", kota: "KOTA A",
    principle: "CABANG A", visitFrequency: 4, targetToko: null };
const URL_KUNJUNGAN = `/form-kontrol/visit/C-01?salesCode=S-01&principle=CABANG+A&date=${HARI_INI}`;
const NOTA = {
    sumber: "sinkron", dibacaPada: `${HARI_INI}T07:00:00+08:00`, dicocokkan: `${HARI_INI}T05:00:00+08:00`, terpotong: false,
    nota: [{ id: 11, nomor: "INV/2610/KN0001", tanggal: "2026-10-02", jatuhTempo: "2026-11-01", nilai: 2_000_000, tertagih: 500_000, sisa: 1_500_000, umur: 45, lewatTempo: 15 }],
    ringkas: { jumlah: 1, nilai: 2_000_000, tertagih: 500_000, sisa: 1_500_000, umurMaks: 45, lewatTempo: 1 }, bayar: [],
};

type Server = { sinyal: boolean; tolakCheckin?: string; /** Server galat 500 saat menerima susulan. */ rusak?: boolean; /** Foto ditolak server (400). */ tolakFoto?: boolean; titik?: unknown; /** Toko yang baru terdaftar di divisi lain. */ divisiLain?: boolean; terkirim: { jalur: string; body: unknown }[]; nUnggah: number };

async function mockFk(page: Page, sv: Server) {
    await page.route("**/api/uploads/form-kontrol/**", (r) => r.fulfill({ status: 200, contentType: "image/png", body: PNG }));
    await page.route("**/api/upload/form-kontrol", (r) => {
        if (!sv.sinyal) return r.abort("internetdisconnected");
        if (sv.tolakFoto) return r.fulfill(json({ error: "Ukuran file maksimal 5MB." }, 400));
        sv.nUnggah++;
        sv.terkirim.push({ jalur: "upload", body: r.request().postData() ?? "" });
        return r.fulfill(json({ url: `/api/uploads/form-kontrol/00000000-0000-4000-8000-00000000000${sv.nUnggah}.jpg` }));
    });
    await page.route("**/api/form-kontrol/**", async (route) => {
        const req = route.request();
        const u = new URL(req.url());
        const p = u.pathname.replace("/api/form-kontrol/", "");
        if (req.method() !== "GET") {
            if (!sv.sinyal) return route.abort("internetdisconnected");
            if (p === "checkin" && sv.tolakCheckin) {
                return route.fulfill(json({ kode: sv.tolakCheckin, error: "Toko ini tidak ada di rute hari ini." }, 409));
            }
            if (p === "susulan" && sv.rusak) return route.fulfill(json({ error: "Kunjungan susulan belum tersimpan." }, 500));
            sv.terkirim.push({ jalur: p, body: req.postDataJSON() });
            if (p === "luar-rute/daftar") return route.fulfill(json({ ok: true, customerNo: "C-01-CBA", baru: true }, 201));
            return route.fulfill(json({ success: true, id: "a1", diajukanKeIt: false, wajah: null }));
        }
        if (p === "my-scope") return route.fulfill(json(SCOPE));
        if (p === "reasons") return route.fulfill(json({ rows: [{ id: "R01", reasonCode: "R01", label: "Stok masih cukup", category: "stok" }] }));
        // Nota langsung (Accurate) butuh sinyal; salinan data sinkron (disiapkan di ponsel) selalu ada.
        if (p === "nota") return u.searchParams.get("sumber") === "sinkron" ? route.fulfill(json({ ok: true, nota: sv.divisiLain ? { ...NOTA, nota: [], ringkas: { jumlah: 0, nilai: 0, tertagih: 0, sisa: 0, umurMaks: 0, lewatTempo: 0 } } : NOTA, diForm: [], susulan: { 11: 250_000 } })) : route.abort("internetdisconnected");
        if (p === "visit") return route.fulfill(json({ store: STORE, sumberOrder: "accapi", titik: sv.titik ?? null, realisasi: null, limit: null, merch: null, bukanRute: null, ao: null, ...(sv.divisiLain ? { statusPelanggan: { status: "divisi_lain", divisi: ["CABANG B"] } } : {}) }));
        if (p === "item-super/saran") return route.fulfill(json({ wajib: [], lain: [], tersimpan: [], riwayatTerbaca: true, adaDaftar: false }));
        return route.fulfill(json({ success: true }));
    });
}

async function foto(page: Page, tombol: string, dialog: string) {
    await page.locator("main").getByRole("button", { name: tombol }).click();
    const kamera = page.getByRole("dialog", { name: dialog });
    await kamera.locator('input[type="file"]').setInputFiles({ name: "foto.png", mimeType: "image/png", buffer: PNG });
    await kamera.getByRole("button", { name: /Gunakan/ }).click();
}
const sinyalKembali = (page: Page, sv: Server) => { sv.sinyal = true; return page.evaluate(() => window.dispatchEvent(new Event("online"))); };

test.use({ permissions: ["geolocation"], geolocation: { latitude: -5.147665, longitude: 119.432732 } });
test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
    page.on("dialog", (d) => { throw new Error(`window.${d.type()} masih dipakai: ${d.message()}`); });
});

test("Tanpa sinyal di toko divisi lain: hasil Order terkirim saat sinyal kembali, lalu tokonya langsung didaftarkan ke divisi Sales", async ({ page }) => {
    const sv: Server = { sinyal: false, terkirim: [], nUnggah: 0, divisiLain: true };
    await mockFk(page, sv);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(URL_KUNJUNGAN, NAV);
    const main = page.locator("main");
    await foto(page, "Ambil selfie check-in", "Selfie check-in");
    await lanjutTanpaStok(main);
    await main.getByRole("radiogroup", { name: "Hasil kunjungan" }).getByText("Order", { exact: true }).click();
    await main.getByRole("button", { name: "Simpan & lanjut" }).click();
    const belum = main.getByRole("status").filter({ hasText: "Toko belum terdaftar di CABANG A." });
    await expect(belum).toContainText("Didaftarkan otomatis begitu isian di ponsel terkirim.", NAV);
    await expect(belum.getByRole("button", { name: "Daftarkan ke Accurate" })).toBeDisabled();
    await sinyalKembali(page, sv);
    await expect(main.getByRole("status").filter({ hasText: "Toko sudah terdaftar di CABANG A." })).toContainText("Kodenya C-01-CBA.", NAV);
    expect(sv.terkirim.map((x) => x.jalur)).toEqual(["upload", "checkin", "stok", "ao-control", "luar-rute/daftar"]);
    expect(sv.terkirim.at(-1)!.body).toEqual({ salesCode: "S-01", custCode: "C-01", principle: "CABANG A", date: HARI_INI });
});

test("Tanpa sinyal: check-in, tagih per nota + foto, check-out antre di ponsel; sinyal kembali = terkirim berurutan dengan foto terunggah", async ({ page }) => {
    const sv: Server = { sinyal: false, terkirim: [], nUnggah: 0 };
    await mockFk(page, sv);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(URL_KUNJUNGAN, NAV);
    const main = page.locator("main");
    await expect(main.getByText("Langkah 1 dari 5 · Check-in")).toBeVisible(NAV);

    await foto(page, "Ambil selfie check-in", "Selfie check-in");
    await lanjutTanpaStok(main);
    await expect(main.getByText("Langkah 4 dari 5 · Hasil kunjungan")).toBeVisible(NAV);
    await expect(main.getByText("2 langkah tersimpan di ponsel, menunggu sinyal.")).toBeVisible();
    await expect(main.getByText("tersimpan di ponsel · terkirim saat ada sinyal").first()).toBeVisible();
    // Nota dari salinan data sinkron.
    await expect(main.getByText("1 nota belum lunas · sisa")).toBeVisible(NAV);
    await main.getByText("1 nota belum lunas · sisa").click();
    await expect(main.getByText(/tanpa sinyal\. Ini data .* 07\.00 WITA, dicocokkan dengan Accurate .* 05\.00 WITA, jadi bisa belum yang terbaru/).first()).toBeVisible();

    await expect(main.getByText(/Uang Rp.?250\.000 sudah dilaporkan di kunjungan susulan, menunggu SPV\./)).toBeVisible();

    await main.getByRole("radiogroup", { name: "Hasil kunjungan" }).getByText("Tidak order", { exact: true }).click();
    await main.getByLabel("Alasan tidak order").selectOption("R01");
    await main.getByRole("radiogroup", { name: "Hasil tagih nota" }).getByText("Tertagih", { exact: true }).click();
    await main.getByLabel("Nota INV/2610/KN0001 dibayar").check();
    await main.getByLabel(/Nominal dibayar INV\/2610\/KN0001/).fill("500.000");
    await main.getByRole("button", { name: "+ Tunai" }).click();
    await foto(page, "Ambil foto bukti bayar", "Foto Bukti Kunjungan");
    await expect(main.getByText("Tersimpan di ponsel · terkirim saat ada sinyal", { exact: true })).toBeVisible(NAV);
    await main.getByRole("button", { name: "Simpan & lanjut" }).click();
    await expect(main.getByText("Langkah 5 dari 5 · Check-out")).toBeVisible(NAV);
    await expect(main.getByText("3 langkah tersimpan di ponsel, menunggu sinyal.")).toBeVisible();

    await foto(page, "Ambil foto check-out", "Foto Bukti Kunjungan");
    await expect(main.getByText("Kunjungan selesai di ponsel.")).toBeVisible(NAV);
    await expect(main.getByText("4 langkah tersimpan di ponsel, menunggu sinyal.")).toBeVisible();
    await page.screenshot({ path: "test-results/luring/selesai-di-ponsel-390.png", fullPage: true });
    expect(sv.terkirim).toHaveLength(0);

    await sinyalKembali(page, sv);
    await expect(main.getByText(/langkah tersimpan di ponsel/)).toHaveCount(0, NAV);
    await expect(main.getByText("Kunjungan selesai.", { exact: true })).toBeVisible();
    expect(sv.terkirim.map((x) => x.jalur)).toEqual(["upload", "checkin", "stok", "upload", "ao-control", "upload", "checkout"]);
    for (const isi of ['name="salesName"', 'name="lat"']) expect(String(sv.terkirim[0].body)).toContain(isi); // cap foto check-in
    const [u1, ci, st, u2, ao, , co] = sv.terkirim.map((x) => x.body) as [string, Record<string, unknown>, Record<string, unknown>, string, Record<string, unknown>, string, Record<string, unknown>];
    expect(u1).toContain('name="waktuPerangkat"');
    expect(u2).toContain('name="waktuPerangkat"');
    expect(ci).toMatchObject({ salesCode: "S-01", custCode: "C-01", principle: "CABANG A", date: HARI_INI, photoUrl: "/api/uploads/form-kontrol/00000000-0000-4000-8000-000000000001.jpg" });
    expect(st).toMatchObject({ custCode: "C-01", stok: [], lewat: null });
    expect(typeof ci.waktuPerangkat).toBe("string");
    expect(ao).toMatchObject({ tertunda: true, status: "not_order", noOrderReasonCode: "R01", tagihan: { status: "tertagih", nominal: 500_000, cara: "tunai",
        nota: [{ fakturId: 11, nomor: "INV/2610/KN0001", nominal: 500_000 }], fotoUrl: "/api/uploads/form-kontrol/00000000-0000-4000-8000-000000000002.jpg" } });
    expect("waktuPerangkat" in ao).toBe(false);
    expect(co).toMatchObject({ photoUrl: "/api/uploads/form-kontrol/00000000-0000-4000-8000-000000000003.jpg" });
    expect(typeof co.waktuPerangkat).toBe("string");
    expect(JSON.stringify(sv.terkirim)).not.toContain("luring:");
});

test("Dibuka ulang tanpa sinyal = langkah dari antrean; ditolak server = Buang dan ulangi kembali ke Check-in", async ({ page }) => {
    const sv: Server = { sinyal: false, terkirim: [], nUnggah: 0 };
    await mockFk(page, sv);
    await page.goto(URL_KUNJUNGAN, NAV);
    const main = page.locator("main");
    await foto(page, "Ambil selfie check-in", "Selfie check-in");
    await lanjutTanpaStok(main);
    await expect(main.getByText("Langkah 4 dari 5 · Hasil kunjungan")).toBeVisible(NAV);
    await page.reload(NAV);
    await expect(main.getByText("Langkah 4 dari 5 · Hasil kunjungan")).toBeVisible(NAV);
    await expect(main.getByText("2 langkah tersimpan di ponsel, menunggu sinyal.")).toBeVisible();

    sv.tolakCheckin = "BUKAN_RUTE_HARI_INI";
    await sinyalKembali(page, sv);
    await expect(main.getByText("Kiriman tanpa sinyal ditolak server.")).toBeVisible(NAV);
    await expect(main.getByText(/Toko ini tidak ada di rute hari ini\. Langkah sesudahnya/)).toBeVisible();
    await page.screenshot({ path: "test-results/luring/ditolak.png", fullPage: true });
    await main.getByRole("button", { name: "Buang dan ulangi" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Buang dan ulangi" }).click();
    await expect(main.getByText("Langkah 1 dari 5 · Check-in")).toBeVisible(NAV);
    await expect(main.getByText(/tersimpan di ponsel|ditolak server/)).toHaveCount(0);
});

test("Ditolak server lalu Kirim ke SPV: semua langkah sekali kirim, foto terunggah, ponsel kosong", async ({ page }) => {
    const sv: Server = { sinyal: false, terkirim: [], nUnggah: 0, tolakCheckin: "BUKAN_RUTE_HARI_INI" };
    await mockFk(page, sv);
    await page.goto(URL_KUNJUNGAN, NAV);
    const main = page.locator("main");
    await foto(page, "Ambil selfie check-in", "Selfie check-in");
    await lanjutTanpaStok(main);
    await sinyalKembali(page, sv);
    await main.getByRole("button", { name: "Kirim ke SPV" }).click(NAV);
    await page.getByRole("dialog").getByRole("button", { name: "Kirim ke SPV" }).click();
    await expect(main.getByText(/tersimpan di ponsel|ditolak server/)).toHaveCount(0, NAV);
    const s = sv.terkirim.filter((x) => x.jalur === "susulan");
    expect(s).toHaveLength(1);
    const b = s[0].body as { date: string; custCode: string; langkah: { jalur: string; tolak?: string }[] };
    expect(b).toMatchObject({ date: HARI_INI, custCode: "C-01", salesCode: "S-01", principle: "CABANG A" });
    expect(b.langkah.map((l) => l.jalur)).toEqual(["checkin", "stok"]);
    expect(b.langkah[0].tolak).toContain("tidak ada di rute");
    expect(JSON.stringify(b)).not.toContain("luring:");
});

test("Server menyatakan harinya sudah lewat: kunjungan dikirim sendiri sebagai susulan, tanpa tindakan Sales", async ({ page }) => {
    const sv: Server = { sinyal: false, terkirim: [], nUnggah: 0, tolakCheckin: "TANGGAL_BUKAN_HARI_INI" };
    await mockFk(page, sv);
    await page.goto(URL_KUNJUNGAN, NAV);
    const main = page.locator("main");
    await foto(page, "Ambil selfie check-in", "Selfie check-in");
    await lanjutTanpaStok(main);
    await sinyalKembali(page, sv);
    await expect(main.getByText(/langkah tersimpan di ponsel|ditolak server/)).toHaveCount(0, NAV);
    await expect.poll(() => sv.terkirim.filter((x) => x.jalur === "susulan").length, NAV).toBe(1);
});

test("Server bermasalah saat menerima susulan: isian tetap di ponsel dan dicoba lagi sendiri", async ({ page }) => {
    const sv: Server = { sinyal: false, terkirim: [], nUnggah: 0, tolakCheckin: "TANGGAL_BUKAN_HARI_INI", rusak: true };
    await mockFk(page, sv);
    await page.goto(URL_KUNJUNGAN, NAV);
    const main = page.locator("main");
    await foto(page, "Ambil selfie check-in", "Selfie check-in");
    await expect(main.getByText("1 langkah tersimpan di ponsel, menunggu sinyal.")).toBeVisible(NAV);
    await sinyalKembali(page, sv);
    await expect(main.getByText("Server belum bisa menerima kunjungan ini.")).toBeVisible(NAV);
    await expect(main.getByRole("button", { name: "Hapus dari ponsel" })).toHaveCount(0);
    sv.rusak = false;
    await sinyalKembali(page, sv);
    await expect(main.getByText(/tersimpan di ponsel|belum bisa menerima/)).toHaveCount(0, NAV);
    const s = sv.terkirim.filter((x) => x.jalur === "susulan");
    expect(s).toHaveLength(1);
    expect((s[0].body as { langkah: { tolak?: string; fotoHilang?: boolean }[] }).langkah[0]).toMatchObject({ tolak: "Toko ini tidak ada di rute hari ini." });
    expect(sv.nUnggah).toBe(1); // foto yang sudah terunggah tidak diunggah lagi
});

test("Foto ditolak server: tetap di ponsel sampai Sales sendiri memilih mengirim tanpa foto", async ({ page }) => {
    const sv: Server = { sinyal: false, terkirim: [], nUnggah: 0, tolakFoto: true };
    await mockFk(page, sv);
    await page.goto(URL_KUNJUNGAN, NAV);
    const main = page.locator("main");
    await foto(page, "Ambil selfie check-in", "Selfie check-in");
    await expect(main.getByText("1 langkah tersimpan di ponsel, menunggu sinyal.")).toBeVisible(NAV);
    await sinyalKembali(page, sv);
    await expect(main.getByText(/Foto tidak diterima server .* Fotonya masih ada di ponsel\./)).toBeVisible(NAV);
    await main.getByRole("button", { name: "Kirim ke SPV" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Kirim ke SPV" }).click();
    await expect(dialog.getByText(/Foto tidak diterima server/)).toBeVisible();
    await dialog.getByRole("button", { name: "Batal" }).click();
    await page.screenshot({ path: "test-results/luring/foto-ditolak.png", fullPage: true });
    expect(sv.terkirim).toHaveLength(0);
    await main.getByRole("button", { name: "Kirim tanpa foto" }).click();
    await dialog.getByRole("button", { name: "Kirim tanpa foto" }).click();
    await expect(main.getByText(/tersimpan di ponsel|ditolak server/)).toHaveCount(0, NAV);
    const b = sv.terkirim.find((x) => x.jalur === "susulan")?.body as { langkah: { fotoHilang?: boolean; body: { photoUrl: string } }[] };
    expect([b.langkah[0].fotoHilang, b.langkah[0].body.photoUrl]).toEqual([true, ""]);
});

test("Kunjungan KEMARIN yang ditolak: sebab dan tombolnya ada di layar Rute, karena layar kunjungan hari lampau tidak bisa dibuka lagi", async ({ page }) => {
    const KEMARIN = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date(Date.now() - 86_400_000)), [y, m, d] = KEMARIN.split("-");
    const sv: Server = { sinyal: true, terkirim: [], nUnggah: 0, tolakFoto: true };
    await mockFk(page, sv);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/form-kontrol?tab=ao", NAV);
    // Antrean yang tertinggal di ponsel sejak kemarin: check-in berfoto + hasil kunjungan beruang.
    await page.evaluate(async ({ tgl, png }) => {
        const db = await new Promise<IDBDatabase>((ok, gagal) => { const r = indexedDB.open("fk-luring", 1); r.onsuccess = () => ok(r.result); r.onerror = () => gagal(r.error);
            r.onupgradeneeded = () => { r.result.createObjectStore("antrean", { keyPath: "id" }); r.result.createObjectStore("foto", { keyPath: "id" }); }; });
        const t = db.transaction(["antrean", "foto"], "readwrite"), kunci = `S-01|C-01|CABANG A|${tgl}`, k = { salesCode: "S-01", custCode: "C-01", principle: "CABANG A", date: tgl }, id = "11111111-1111-4111-8111-111111111111";
        t.objectStore("foto").put({ id, blob: new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], { type: "image/png" }), isian: { salesName: "SALES A" }, dibuat: Date.now() });
        const simpan = (n: number, jalur: string, body: object) => t.objectStore("antrean").put({ id: `000000000${n}-kemarin`, kunci, jalur, namaToko: "PELANGGAN A", dibuatPada: `${tgl}T02:0${n}:00.000Z`, body: { ...k, ...body } });
        simpan(1, "checkin", { photoUrl: `luring:${id}`, lat: -5.1, lng: 119.4, waktuPerangkat: `${tgl}T02:01:00.000Z` });
        simpan(2, "ao-control", { status: "not_order", noOrderReasonCode: "R01", tagihan: { status: "tertagih", nominal: 400_000, cara: "tunai", nota: [{ fakturId: 11, nomor: "INV/2610/KN0001", nominal: 400_000 }] } });
        await new Promise((ok) => { t.oncomplete = ok; });
        db.close();
    }, { tgl: KEMARIN, png: PNG.toString("base64") });
    await page.reload(NAV);
    const main = page.locator("main"), toko = `PELANGGAN A (${d}/${m}/${y})`;
    await expect(main.getByText(`${toko}: Kiriman tanpa sinyal ditolak server.`)).toBeVisible(NAV);
    await expect(main.getByText(/Foto tidak diterima server/)).toBeVisible();
    await expect(main.getByRole("button", { name: /Buang dan ulangi/ })).toHaveCount(0); // beruang dan sudah lewat hari
    await expect(main.getByRole("button", { name: `Hapus dari ponsel: ${toko}` })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: "test-results/luring/kemarin-ditolak-390.png" });
    await main.getByRole("button", { name: `Kirim tanpa foto: ${toko}` }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Kirim tanpa foto" }).click();
    await expect(main.getByText(/ditolak server/)).toHaveCount(0, NAV);
    const b = sv.terkirim.find((x) => x.jalur === "susulan")?.body as { date: string; langkah: { jalur: string; fotoHilang?: boolean; body: { tagihan?: { nominal: number } } }[] };
    expect([b.date, b.langkah.map((x) => x.jalur), b.langkah[0].fotoHilang, b.langkah[1].body.tagihan?.nominal]).toEqual([KEMARIN, ["checkin", "ao-control"], true, 400_000]);
});

test("Tanpa sinyal + di luar radius titik toko: diperiksa di ponsel, alasan untuk IT ikut antrean", async ({ page }) => {
    const sv: Server = { sinyal: false, titik: { lat: -5.10, lng: 119.40, status: "fix" }, terkirim: [], nUnggah: 0 };
    await mockFk(page, sv);
    await page.goto(URL_KUNJUNGAN, NAV);
    const main = page.locator("main");
    await foto(page, "Ambil selfie check-in", "Selfie check-in");
    await expect(main.getByText(/Diperiksa di ponsel karena tanpa sinyal\./)).toBeVisible(NAV);
    await expect(main.getByText("Langkah 1 dari 5 · Check-in")).toBeVisible();
    await main.getByLabel(/Kenapa lokasi Anda jauh/).fill("titik toko di peta salah, toko di belakang pasar");
    await main.getByRole("button", { name: "Ajukan ke IT & lanjutkan" }).click();
    await lanjutTanpaStok(main);
    await expect(main.getByText("Langkah 4 dari 5 · Hasil kunjungan")).toBeVisible(NAV);
    await expect(main.getByText("Diajukan ke IT.")).toBeVisible();
    await sinyalKembali(page, sv);
    await expect(main.getByText(/langkah tersimpan di ponsel/)).toHaveCount(0, NAV);
    expect(sv.terkirim.find((x) => x.jalur === "checkin")?.body).toMatchObject({ alasanLuarRadius: "titik toko di peta salah, toko di belakang pasar" });
});
