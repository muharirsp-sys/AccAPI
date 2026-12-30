/*
 * Tujuan: NOO — toko baru dari kunjungan salesman (owner 13 Okt 2026) di layar: salesman 390 px (formulir di Rute hari ini: isian, foto toko
 *   + KTP lewat kamera, GPS wajib + izin ditolak dijelaskan, kirim multipart ber-id tetap, duplikat → "minta konfirmasi SPV: pemilik sama",
 *   kartu NOO di rute tanpa ORDER), SPV 390 px (rincian, NIK tersamar, Lihat KTP lewat POST + hilang saat ditutup, setujui duplikat WAJIB
 *   centang, tolak beralasan), SM pengganti (setujui + KTP), Admin (antrean, Salin, saran + cari, tautkan), Dashboard SPV bertanda NOO.
 *   Putaran 2 (peninjau B): galat daftar/rincian/cari = galat (bukan kosong, aksi dikunci) [T1, S6]; kirim ganda = 1 POST [S7]; pindah tab
 *   saat formulir terisi ditanya dulu [S1]; galat per isian + "Ke isian" [S2]; fokus kembali ke "Lihat KTP" [S3]; lencana + strip NOO
 *   menunggu [S4]; selesai terpotong diberitahukan; batal kunjungan NOO tidak membatalkan pengajuan [R3].
 *   Owner 29 Des 2026: "Periksa toko" sebelum KTP (toko sama langsung dikunjungi / dinyatakan berbeda), SPV wajib mencentang semua butir, tahap Tax
 *   (KTP dibetulkan lalu diteruskan), Admin mendaftarkan ke Accurate atau menolak.
 *   Data generik (TOKO BARU A, PEMILIK A, CABANG A, PRINCIPLE A).
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true): `npx playwright test tests/fiori-form-kontrol-noo.spec.ts --config playwright.fiori-local.config.ts`.
 * Dependensi: /api/form-kontrol/* di-mock (page.route). Tidak menyentuh DB.
 * Side Effects: Tangkapan di test-results/noo.
 */
import { expect, test, type Page, type Request, type Route } from "@playwright/test";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NAV = { timeout: 60_000 } as const;
const HARI_INI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const NIK = "7371010101010012";

const SALESMAN = { role: "salesman", salesCode: "S-01", salesName: "SALES A", spvName: "SPV A", allowedSalesCodes: ["S-01"], principles: ["PRINCIPLE A"],
    principalCabang: null, alasanCabang: null };
const SPV = { role: "spv", salesName: "SPV A", spvName: "SPV A", allowedSalesCodes: ["S-01"], principles: ["PRINCIPLE A"] };
const ADMIN = { role: "admin", allowedSalesCodes: null, principles: ["PRINCIPLE A"] };
const baris = (custCode: string, custName: string, over: Record<string, unknown> = {}) => ({ id: `r-${custCode}`, salesCode: "S-01", custCode, custName,
    principle: "PRINCIPLE A", aoStatus: null, monthlyOrderCount: 0, needsAttention: false, checkinAt: null, checkoutAt: null, luarRute: false, ...over });
const BOLEH = { putuskan: false, pajak: false, ktp: false, tautkan: false, kunjungi: false };
const TAX = { role: "staff", allowedSalesCodes: [], principles: [] };
const DIVISI = { nama: "CABANG A", akhiran: "CBA", TT: { limit: 300000, umur: 21 }, MT: { limit: 500000, umur: 30 } };
const noo = (over: Record<string, unknown> = {}) => ({
    id: "n-1", kode: "NOO-7K3Q9ZTA", salesCode: "S-01", salesName: "SALES A", principle: "PRINCIPLE A", branchId: 50, branchName: "CABANG A", tanggal: HARI_INI,
    namaToko: "TOKO BARU A", alamat: "JL. CONTOH 1", status: "menunggu_spv", gpsFlag: null, duplikatDengan: null, dibuatOlehNama: "Sales A",
    dibuatPada: `${HARI_INI}T09:00:00+08:00`, diputuskanOlehNama: null, diputuskanPada: null, alasanTolak: null, customerNo: null, ditautkanOlehNama: null,
    ditautkanPada: null, boleh: BOLEH, namaPemilik: "PEMILIK A", noHp: "081234567890", namaKtp: "PEMILIK A", nikTersamar: "7371••••••••0012",
    lat: -5.1477, lng: 119.4327, akurasi: 15, alasanDuplikat: null, duplikatDikonfirmasi: false, fotoToko: "/api/form-kontrol/noo/n-1/foto-toko",
    kota: "MAKASSAR", pajakOlehNama: null, pajakPada: null, ditolakTahap: null, ditolakOlehNama: null, ditolakPada: null, mirip: [], alasanBeda: null,
    duplikat: Boolean(over.duplikatDengan), ...over,
});

/** hook: true = permintaan sudah dijawab hook (galat/tunda buatan), false = lanjut ke mock biasa. */
type Hook = (route: Route, req: Request, p: string, url: URL) => Promise<boolean> | boolean;
type Opsi = { scope?: unknown; rute?: Record<string, unknown>[]; daftar?: Record<string, unknown>[]; rinci?: Record<string, Record<string, unknown>>;
    saran?: unknown[]; sama?: { toko: unknown[]; ajuan: unknown[] }; serupa?: unknown; nooPost?: { status: number; body: unknown }[]; spv?: unknown; hook?: Hook; terpotong?: boolean };

async function mockFk(page: Page, opsi: Opsi) {
    const baca: URL[] = [];
    const tulis: Request[] = [];
    await page.route("**/api/form-kontrol/**", async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const p = url.pathname.replace("/api/form-kontrol/", "");
        if (req.method() === "GET") baca.push(url); else tulis.push(req);
        if (opsi.hook && (await opsi.hook(route, req, p, url))) return;
        if (p === "my-scope") return route.fulfill(json(opsi.scope ?? SALESMAN));
        if (p === "reasons") return route.fulfill(json({ rows: [{ id: "R01", reasonCode: "R01", label: "Stok masih cukup", category: "stok" }] }));
        if (p === "ao-control" && req.method() === "GET") return route.fulfill(json({ rows: opsi.rute ?? [], summary: {}, date: url.searchParams.get("date") }));
        if (p === "noo" && req.method() === "GET") {
            const st = url.searchParams.get("status")?.split(",");
            // Daftar mengikuti aksi yang sudah dikirim (rinci[id] = keadaan terbaru) — lencana "N menunggu" bisa turun sesudah Setujui.
            const rows = (opsi.daftar ?? []).map((r) => ({ ...r, ...(opsi.rinci?.[String(r.id)] ?? {}) }));
            return route.fulfill(json({ ok: true, rows: rows.filter((r) => !st || st.includes(String(r.status))), selesaiTerpotong: Boolean(opsi.terpotong), batasSelesai: 300 }));
        }
        if (p === "noo" && req.method() === "POST") {
            const j = opsi.nooPost?.shift();
            if (j) return route.fulfill(json(j.body, j.status));
            opsi.rute = [...(opsi.rute ?? []), baris("NOO-7K3Q9ZTA", "TOKO BARU A", { id: "l-noo", luarRute: true })];
            return route.fulfill(json({ ok: true, baru: true, row: noo() }, 201));
        }
        if (p === "noo/periksa") return route.fulfill(json({ ok: true, ...(opsi.sama ?? { toko: [], ajuan: [] }) }));
        const satu = p.match(/^noo\/([^/]+)(\/ktp|\/foto-toko)?$/);
        if (satu) {
            const [, id, sub] = satu;
            if (sub === "/foto-toko") return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
            if (sub === "/ktp") return route.fulfill(json({ ok: true, kode: "NOO-7K3Q9ZTA", nik: NIK, namaKtp: "PEMILIK A", alamatKtp: "JL. KTP 1", foto: `data:image/png;base64,${PNG.toString("base64")}` }));
            if (req.method() === "GET") {
                const row = opsi.rinci?.[id] ?? noo();
                const cari = url.searchParams.get("cari");
                return route.fulfill(json({ ok: true, row, pembanding: row.duplikatDengan ? { kode: row.duplikatDengan, namaToko: "TOKO LAMA A", status: "terdaftar",
                    salesCode: "S-02", alamat: "JL. CONTOH 9", customerNo: "C-100009-CBA" } : null,
                    saran: (row.boleh as typeof BOLEH).tautkan ? (cari ? [{ id: 14, customerNo: "C-200014-CBA", name: "TOKO HASIL CARI", alamat: null, skor: null }] : opsi.saran ?? []) : null,
                    serupa: opsi.serupa ?? null, divisi: (row.boleh as typeof BOLEH).tautkan ? DIVISI : null }));
            }
            const b = req.postDataJSON() as Record<string, unknown>;
            const lama = opsi.rinci?.[id] ?? noo();
            const baru = b.aksi === "setujui" ? { status: "menunggu_tax", boleh: { ...BOLEH, ktp: true } } : b.aksi === "setujui_tax" ? { status: "disetujui", boleh: BOLEH }
                : String(b.aksi).startsWith("tolak") ? { status: "ditolak", alasanTolak: b.alasan, ditolakTahap: { tolak: "spv", tolak_tax: "tax", tolak_admin: "admin" }[String(b.aksi)], ditolakOlehNama: "Pemeriksa A", boleh: BOLEH }
                : b.aksi === "daftarkan" ? { status: "terdaftar", customerNo: "C-BAR001-CBA", boleh: BOLEH }
                : b.aksi === "tautkan" ? { status: "terdaftar", customerNo: "C-200011-CBA", boleh: BOLEH } : {};
            opsi.rinci = { ...opsi.rinci, [id]: { ...lama, ...baru } };
            return route.fulfill(json({ ok: true, row: opsi.rinci[id], ...(b.aksi === "daftarkan" ? { beda: [] } : {}) }));
        }
        if (p === "visit") return route.fulfill(json({
            store: { id: "l-noo", salesCode: "S-01", salesName: "SALES A", custCode: "NOO-7K3Q9ZTA", custName: "TOKO BARU A", market: null, alamat: "JL. CONTOH 1",
                kota: null, principle: "PRINCIPLE A", visitFrequency: 0, luarRute: true },
            ao: { id: "a1", status: "not_visited", noOrderReasonCode: null, noOrderNote: null, checkinAt: `${HARI_INI}T09:00:00+08:00`,
                checkinPhotoUrl: "/api/uploads/form-kontrol/in.jpg", checkoutAt: null, checkoutPhotoUrl: null },
            merch: null,
        }));
        if (p === "spv-dashboard") return route.fulfill(json(opsi.spv ?? { rows: [], spvName: "SPV A" }));
        if (p === "sales-profiles") return route.fulfill(json({ rows: [] }));
        return route.fulfill(json({ success: true, id: "x" }));
    });
    await page.route("**/api/uploads/form-kontrol/**", (r) => r.fulfill({ status: 200, contentType: "image/png", body: PNG }));
    return { baca, tulis };
}
const postKe = (tulis: Request[], akhir: string) => tulis.filter((r) => new URL(r.url()).pathname.endsWith(akhir));

async function noOverflow(page: Page) {
    expect(await page.evaluate(() => { const m = document.querySelector("main"); return document.documentElement.scrollWidth <= innerWidth && (!m || m.scrollWidth <= m.clientWidth + 1); })).toBe(true);
}
type Isian = { nik?: string; foto?: boolean };
async function ambil(page: Page, f: ReturnType<Page["getByRole"]>, tombol: string, judul: string) {
    await f.getByRole("button", { name: tombol }).click();
    // Peninjau B R1: judul kamera sesuai fotonya (bukan "Foto Bukti Kunjungan").
    const kamera = page.getByRole("dialog", { name: judul });
    await kamera.locator('input[type="file"]').setInputFiles({ name: "foto.png", mimeType: "image/png", buffer: PNG });
    await kamera.getByRole("button", { name: /Gunakan/ }).click();
    await expect(kamera).toBeHidden();
}
/** Bagian pertama: toko, lokasi, foto. */
async function isiToko(page: Page, f: ReturnType<Page["getByRole"]>) {
    await f.getByLabel("Nama toko").fill("TOKO BARU A");
    await f.getByLabel("Alamat toko").fill("JL. CONTOH 1");
    await f.getByLabel("Kota atau kabupaten").selectOption("MAKASSAR");
    await f.getByLabel("No. HP pemilik").fill("0812-3456-7890");
    await f.getByRole("button", { name: "Ambil lokasi" }).click();
    await expect(f.getByRole("status").filter({ hasText: "-5.147700, 119.432700" })).toBeVisible();
    await ambil(page, f, "Ambil foto toko", "Foto toko");
}
/** Bagian kedua: pemilik dan KTP, tampil sesudah "Periksa toko". */
async function isiPemilik(page: Page, f: ReturnType<Page["getByRole"]>, o: Isian = {}) {
    await f.getByLabel("Nama pemilik").fill("PEMILIK A");
    await f.getByLabel("NIK (16 angka)").fill(o.nik ?? NIK);
    await f.getByLabel("Nama sesuai KTP").fill("PEMILIK A");
    await f.getByLabel("Alamat sesuai KTP").fill("JL. KTP 1");
    await ambil(page, f, "Ambil foto KTP", "Foto KTP");
}
/** Isi formulir NOO lengkap (foto lewat kamera → berkas). */
async function isiFormulir(page: Page, f: ReturnType<Page["getByRole"]>, o: Isian = {}) {
    await isiToko(page, f);
    await f.getByRole("button", { name: "Periksa toko" }).click();
    await expect(f.getByText("Tidak ada toko yang sama.")).toBeVisible(NAV);
    await isiPemilik(page, f, o);
}
/** SPV wajib membuka KTP sebelum Setujui terbuka (owner 29 Des 2026). */
async function bukaKtp(page: Page, rinci: ReturnType<Page["getByRole"]>) {
    await expect(rinci.getByRole("button", { name: "Setujui" })).toBeDisabled(NAV);
    await expect(rinci).toContainText("Buka Lihat KTP dulu, baru bisa menyetujui.");
    await rinci.getByRole("button", { name: "Lihat KTP" }).click();
    const ktp = page.getByRole("dialog", { name: /^KTP NOO-/ });
    await expect(ktp.getByRole("img", { name: /Foto KTP/ })).toBeVisible(NAV);
    await ktp.getByRole("button", { name: "Tutup" }).click();
    await expect(rinci.getByRole("button", { name: "Setujui" })).toBeEnabled();
}
const centangSemua = async (d: ReturnType<Page["getByRole"]>) => { for (const c of await d.getByRole("checkbox").all()) await c.check(); };

test.describe.configure({ timeout: 150_000 });
test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
    page.on("dialog", (d) => { throw new Error(`window.${d.type()} masih dipakai: ${d.message()}`); });
});

test.describe("salesman ponsel 390 px", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, permissions: ["geolocation"], geolocation: { latitude: -5.1477, longitude: 119.4327, accuracy: 15 } });

    test("formulir NOO: validasi terlihat, GPS + 2 foto wajib, kirim multipart → kartu NOO di rute (tanpa ORDER), tidak masuk daftar Order Sales", async ({ page }) => {
        const m = await mockFk(page, { rute: [baris("C-100001", "PELANGGAN A")] });
        await page.goto("/form-kontrol?tab=ao", NAV);
        const r = page.getByRole("region", { name: "Rute hari ini" });
        await expect(r.getByRole("list", { name: "Toko di rute" }).getByRole("listitem")).toHaveCount(1, NAV);
        const sek = r.getByRole("region", { name: "Toko baru (NOO)" });
        await sek.getByRole("button", { name: "Tambah toko baru" }).click();
        const f = sek.getByRole("form", { name: "Formulir toko baru" });
        await expect(f.getByRole("button", { name: "Periksa toko" })).toBeDisabled();
        await expect(f).toContainText("Nama toko wajib diisi.");
        await expect(f.getByLabel("NIK (16 angka)"), "KTP baru diminta sesudah tokonya diperiksa").toHaveCount(0);
        await isiFormulir(page, f, { nik: "737101010101" });
        await expect(f).toContainText("NIK harus tepat 16 angka sesuai KTP.");
        const kirim = f.getByRole("button", { name: "Ajukan toko baru" });
        await expect(kirim).toBeDisabled();
        await f.getByLabel("NIK (16 angka)").fill(NIK);
        await expect(kirim).toBeEnabled();
        expect(postKe(m.tulis, "/noo/periksa").map((q) => q.postDataJSON())).toEqual([{ salesCode: "S-01", namaToko: "TOKO BARU A", alamat: "JL. CONTOH 1", kota: "MAKASSAR", noHp: "0812-3456-7890", lat: -5.1477, lng: 119.4327, akurasi: 15 }]);
        await noOverflow(page);
        await page.screenshot({ path: "test-results/noo/salesman-formulir.png", fullPage: true });
        await kirim.click();

        await expect(sek.getByText(/TOKO BARU A diajukan sebagai toko baru NOO-7K3Q9ZTA/)).toBeVisible(NAV);
        const post = postKe(m.tulis, "/api/form-kontrol/noo");
        expect(post).toHaveLength(1);
        expect(post[0].headers()["content-type"]).toMatch(/^multipart\/form-data/);
        const isi = post[0].postDataBuffer()!.toString("latin1");
        for (const [k, v] of [["salesCode", "S-01"], ["principle", "PRINCIPLE A"], ["nik", NIK], ["noHp", "0812-3456-7890"], ["kota", "MAKASSAR"], ["alamatKtp", "JL. KTP 1"], ["lat", "-5.1477"], ["lng", "119.4327"]]) {
            expect(isi, k).toContain(`name="${k}"\r\n\r\n${v}`);
        }
        expect(isi).toMatch(/name="id"\r\n\r\n[0-9a-f-]{36}/);
        expect(isi).toContain('name="fotoToko"; filename="toko.jpg"');
        expect(isi).toContain('name="fotoKtp"; filename="ktp.jpg"');
        expect(isi).not.toContain('name="pemilikSama"');
        expect(isi).not.toContain('name="beda"');
        // Kartu NOO di rute: penanda, tautan kunjungan; daftar toko Order Sales (sessionStorage) tanpa NOO.
        const kartu = r.getByRole("list", { name: "Toko di rute" }).getByRole("listitem").filter({ hasText: "TOKO BARU A" });
        await expect(kartu).toContainText("Toko baru (NOO) · tanpa order", NAV);
        const tersimpan = await page.evaluate(() => sessionStorage.getItem("fk-rute-hari-ini"));
        expect(JSON.parse(tersimpan!).toko.map((t: { kode: string }) => t.kode)).toEqual(["C-100001"]);
        await expect(f).toBeHidden();
        await noOverflow(page);
        await page.screenshot({ path: "test-results/noo/salesman-rute-noo.png", fullPage: true });
    });

    test("duplikat: 409 NOO_DUPLIKAT → pembanding tampil; kirim ulang hanya sebagai 'pemilik sama' + alasan, id SAMA", async ({ page }) => {
        const m = await mockFk(page, { nooPost: [{ status: 409, body: { ok: false, kode: "NOO_DUPLIKAT", error: "KTP atau nomor HP ini sudah dipakai toko lain.",
            pembanding: [{ kode: "NOO-AAAA1111", namaToko: "TOKO LAMA A", status: "terdaftar", cocok: ["NIK"] }], pelanggan: [{ kode: "C-LAM001-CBB", nama: "TOKO LAMA B" }], lain: [{ cocok: ["No. HP"] }] } }] });
        await page.goto("/form-kontrol?tab=ao", NAV);
        const sek = page.getByRole("region", { name: "Toko baru (NOO)" });
        await sek.getByRole("button", { name: "Tambah toko baru" }).click(NAV);
        const f = sek.getByRole("form", { name: "Formulir toko baru" });
        await isiFormulir(page, f);
        await f.getByRole("button", { name: "Ajukan toko baru" }).click();
        const dipakai = f.getByRole("status").filter({ hasText: "KTP atau nomor HP ini sudah dipakai toko lain." });
        await expect(dipakai).toContainText("TOKO LAMA A (NOO-AAAA1111), NIK sama", NAV);
        await expect(dipakai).toContainText("TOKO LAMA B (C-LAM001-CBB), KTP sama");
        await expect(dipakai).toContainText("1 pengajuan Sales lain, No. HP sama");
        const kirim = f.getByRole("button", { name: "Ajukan toko baru" });
        await expect(kirim).toBeDisabled();
        await f.getByRole("checkbox", { name: "Saya menyatakan pemilik toko-toko ini memang orang yang sama" }).check();
        await expect(f).toContainText("Tulis penjelasan pemilik sama");
        await f.getByLabel("Penjelasan pemilik sama").fill("Pemilik membuka toko kedua di pasar.");
        await expect(kirim).toBeEnabled();
        await noOverflow(page);
        await page.screenshot({ path: "test-results/noo/salesman-duplikat.png", fullPage: true });
        await kirim.click();
        await expect(sek.getByText(/diajukan sebagai toko baru/)).toBeVisible(NAV);
        const isi = postKe(m.tulis, "/api/form-kontrol/noo").map((q) => q.postDataBuffer()!.toString("latin1"));
        expect(isi).toHaveLength(2);
        const id = (s: string) => s.match(/name="id"\r\n\r\n([0-9a-f-]{36})/)![1];
        expect(id(isi[1])).toBe(id(isi[0]));
        expect(isi[1]).toContain('name="pemilikSama"\r\n\r\nya');
        expect(isi[1]).toContain('name="alasanDuplikat"\r\n\r\nPemilik membuka toko kedua di pasar.');
    });

    const SAMA = {
        toko: [{ kode: "C-LAM001", nama: "TOKO BARU AA", alamat: "JL. CONTOH 2", sebab: ["namanya mirip", "jaraknya 40 meter"], divisi: ["CABANG B"], disini: null },
            { kode: "C-LAM002", nama: "TOKO BARU AB", alamat: null, sebab: ["nomor HP sama"], divisi: ["CABANG A"], disini: { customerNo: "C-LAM002-CBA", aktif: false } }],
        ajuan: [{ kode: "NOO-LAIN2222", namaToko: "TOKO BARU A", tanggal: HARI_INI, status: "menunggu_tax", milikSendiri: false, divisi: "CABANG A" }],
    };
    test("Periksa toko: toko yang sudah ada langsung dikunjungi tanpa pengajuan; yang diajukan Sales lain dan yang tidak aktif diberi tahu", async ({ page }) => {
        const m = await mockFk(page, { sama: SAMA });
        await page.goto("/form-kontrol?tab=ao", NAV);
        const sek = page.getByRole("region", { name: "Toko baru (NOO)" });
        await sek.getByRole("button", { name: "Tambah toko baru" }).click(NAV);
        const f = sek.getByRole("form", { name: "Formulir toko baru" });
        await isiToko(page, f);
        await f.getByRole("button", { name: "Periksa toko" }).click();
        const daftar = f.getByRole("list", { name: "Toko yang tampak sama" });
        await expect(daftar.getByRole("listitem")).toHaveCount(3, NAV);
        await expect(daftar).toContainText("namanya mirip, jaraknya 40 meter · terdaftar di CABANG B");
        await expect(daftar).toContainText("sudah diajukan Sales CABANG A pada");
        await expect(daftar).toContainText("Menunggu Tax. Tunggu sampai selesai didaftarkan");
        await expect(daftar.getByRole("listitem").filter({ hasText: "TOKO BARU AB" })).toContainText("sedang tidak aktif di Accurate");
        await expect(daftar.getByRole("button")).toHaveCount(1);
        await expect(f.getByLabel("Nama pemilik")).toHaveCount(0);
        await expect(f).toContainText("Pilih tokonya, atau centang bahwa ini toko yang berbeda.");
        await noOverflow(page);
        await page.screenshot({ path: "test-results/noo/salesman-toko-sama.png", fullPage: true });
        await daftar.getByRole("button", { name: "Ini tokonya: TOKO BARU AA" }).click();
        await expect(sek.getByText(/TOKO BARU AA \(C-LAM001\) masuk kunjungan hari ini\. Bila hasilnya Order, toko langsung didaftarkan ke divisi Anda\./)).toBeVisible(NAV);
        await expect(f).toBeHidden();
        expect(postKe(m.tulis, "/luar-rute").map((q) => q.postDataJSON())).toEqual([{ salesCode: "S-01", principle: "PRINCIPLE A", date: HARI_INI, customerNo: "C-LAM001", divisiLain: true, alasan: "TOKO_POTENSI" }]);
        expect(postKe(m.tulis, "/api/form-kontrol/noo")).toHaveLength(0);
    });

    test("Periksa toko: menyatakan berbeda wajib beralasan, alasannya ikut terkirim; isian toko diubah = diperiksa lagi", async ({ page }) => {
        const m = await mockFk(page, { sama: SAMA });
        await page.goto("/form-kontrol?tab=ao", NAV);
        const sek = page.getByRole("region", { name: "Toko baru (NOO)" });
        await sek.getByRole("button", { name: "Tambah toko baru" }).click(NAV);
        const f = sek.getByRole("form", { name: "Formulir toko baru" });
        await isiToko(page, f);
        await f.getByRole("button", { name: "Periksa toko" }).click();
        await f.getByRole("checkbox", { name: "Ini toko yang berbeda dari semua toko di atas" }).check();
        await isiPemilik(page, f);
        await expect(f.getByRole("button", { name: "Ajukan toko baru" })).toBeDisabled();
        await expect(f).toContainText("Tulis kenapa ini toko yang berbeda (minimal 10 huruf).");
        await f.getByLabel("Kenapa berbeda").fill("Lapaknya di seberang jalan, pemiliknya lain.");
        await noOverflow(page);
        await f.getByLabel("Nama toko").fill("TOKO BARU ABC");
        await expect(f.getByRole("button", { name: "Ajukan toko baru" })).toHaveCount(0);
        await f.getByRole("button", { name: "Periksa toko" }).click();
        await f.getByRole("checkbox", { name: "Ini toko yang berbeda dari semua toko di atas" }).check();
        await expect(f.getByLabel("NIK (16 angka)"), "isian pemilik tidak hilang").toHaveValue(NIK);
        await f.getByRole("button", { name: "Ajukan toko baru" }).click();
        await expect(sek.getByText(/diajukan sebagai toko baru/)).toBeVisible(NAV);
        const isi = postKe(m.tulis, "/api/form-kontrol/noo")[0].postDataBuffer()!.toString("latin1");
        expect(isi).toContain('name="beda"\r\n\r\nC-LAM001,C-LAM002,NOO-LAIN2222');
        expect(isi).toContain('name="alasanBeda"\r\n\r\nLapaknya di seberang jalan, pemiliknya lain.');
        expect(postKe(m.tulis, "/noo/periksa")).toHaveLength(2);
    });

    test("kunjungan NOO: hanya Tidak order + penjelasan; header Toko baru (NOO)", async ({ page }) => {
        const m = await mockFk(page, {});
        await page.goto(`/form-kontrol/visit/NOO-7K3Q9ZTA?salesCode=S-01&principle=PRINCIPLE+A&date=${HARI_INI}`, NAV);
        await expect(page.getByRole("heading", { name: "TOKO BARU A" })).toBeVisible(NAV);
        await expect(page.getByText("Toko baru (NOO)", { exact: true })).toBeVisible();
        await expect(page.getByRole("radio", { name: "Order", exact: true })).toHaveCount(0);
        await expect(page.getByText("Toko baru (NOO), belum terdaftar di Accurate:")).toBeVisible();
        await page.getByRole("radio", { name: "Tidak order" }).check();
        await page.getByLabel("Alasan tidak order").selectOption("R01");
        await page.getByRole("button", { name: "Simpan & lanjut" }).click();
        await expect.poll(() => postKe(m.tulis, "/ao-control").map((q) => q.postDataJSON().status)).toEqual(["not_order"]);
        await noOverflow(page);
        await page.screenshot({ path: "test-results/noo/salesman-kunjungan-noo.png", fullPage: true });
    });
});

test.describe("izin lokasi ditolak (390 px)", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, permissions: [] });
    test("Ambil lokasi ditolak → cara menyalakan izin; kirim tetap terkunci", async ({ page, context }) => {
        await context.clearPermissions();
        await page.addInitScript(() => {
            Object.defineProperty(navigator, "geolocation", { configurable: true, value: {
                getCurrentPosition: (_ok: unknown, gagal: (e: { code: number }) => void) => setTimeout(() => gagal({ code: 1 }), 10),
            } });
        });
        await mockFk(page, {});
        await page.goto("/form-kontrol?tab=ao", NAV);
        const sek = page.getByRole("region", { name: "Toko baru (NOO)" });
        await sek.getByRole("button", { name: "Tambah toko baru" }).click(NAV);
        const f = sek.getByRole("form", { name: "Formulir toko baru" });
        await f.getByLabel("Nama toko").fill("TOKO BARU A");
        await f.getByLabel("Alamat toko").fill("JL. CONTOH 1");
        await f.getByLabel("Kota atau kabupaten").selectOption("MAKASSAR");
        await f.getByLabel("No. HP pemilik").fill("0812-3456-7890");
        await f.getByRole("button", { name: "Ambil lokasi" }).click();
        await expect(f.getByRole("alert").filter({ hasText: "Izin lokasi ditolak" })).toContainText("Izin situs → Lokasi → Izinkan");
        await expect(f.getByRole("button", { name: "Periksa toko" })).toBeDisabled();
        await expect(f).toContainText("Lokasi GPS toko wajib");
        await noOverflow(page);
    });
});

test.describe("SPV ponsel 390 px", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test("rincian: NIK tersamar, Lihat KTP (POST, NIK penuh hanya di dialog, hilang saat ditutup); duplikat WAJIB centang; tolak beralasan", async ({ page }) => {
        const dup = noo({ id: "n-2", kode: "NOO-DUPL2222", namaToko: "TOKO BARU A CABANG 2", duplikatDengan: "NOO-AAAA1111", alasanDuplikat: "Pemilik membuka toko kedua.",
            boleh: { ...BOLEH, putuskan: true, ktp: true } });
        const biasa = noo({ id: "n-3", kode: "NOO-BIASA333", namaToko: "TOKO BARU B", boleh: { ...BOLEH, putuskan: true, ktp: true } });
        const m = await mockFk(page, { scope: SPV, daftar: [dup, biasa], rinci: { "n-2": dup, "n-3": biasa },
            serupa: { toko: [{ kode: "C-LAM001", nama: "TOKO LAMA B", alamat: "JL. CONTOH 2", sebab: ["namanya mirip"], divisi: ["CABANG B"], disini: null }], ajuan: [] } });
        await page.goto("/form-kontrol?tab=noo", NAV);
        const daftar = page.getByRole("list", { name: "Menunggu SPV" });
        await expect(daftar.getByRole("listitem")).toHaveCount(2, NAV);
        await expect(daftar).toContainText("kemungkinan pemilik sama");
        await daftar.getByRole("button", { name: /TOKO BARU A CABANG 2/ }).click();
        const rinci = page.getByRole("region", { name: "Rincian toko baru" });
        await expect(rinci.getByText("7371••••••••0012")).toBeVisible(NAV);
        await expect(rinci).toContainText("KTP atau nomor HP sama dengan NOO-AAAA1111.");
        await expect(rinci).toContainText("TOKO LAMA A");
        await expect(rinci.getByRole("list", { name: "Toko yang tampak sama" })).toContainText("TOKO LAMA B");
        await expect(rinci).toContainText("Toko ini baru terlihat sesudah pengajuan dikirim, jadi Sales belum menjelaskannya.");
        await expect(rinci.getByRole("img", { name: "Foto toko TOKO BARU A CABANG 2" })).toBeVisible();
        await expect(rinci.getByRole("link", { name: "Buka di peta" })).toHaveAttribute("href", "https://www.google.com/maps?q=-5.1477,119.4327");
        expect(await page.content()).not.toContain(NIK);
        await noOverflow(page);
        await page.screenshot({ path: "test-results/noo/spv-rincian.png", fullPage: true });

        await expect(rinci.getByRole("button", { name: "Setujui" })).toBeDisabled();
        await rinci.getByRole("button", { name: "Setujui" }).scrollIntoViewIfNeeded();
        await page.screenshot({ path: "test-results/noo/spv-ktp-dulu.png" });
        await rinci.getByRole("button", { name: "Lihat KTP" }).click();
        const ktp = page.getByRole("dialog", { name: "KTP NOO-DUPL2222" });
        await expect(ktp).toContainText(NIK, NAV);
        await expect(ktp.getByRole("img", { name: /Foto KTP/ })).toBeVisible();
        expect(postKe(m.tulis, "/n-2/ktp").length).toBeGreaterThanOrEqual(1);
        expect(m.baca.some((u) => u.pathname.endsWith("/ktp")), "KTP tidak pernah lewat GET").toBe(false);
        await page.screenshot({ path: "test-results/noo/spv-ktp.png", fullPage: true });
        await ktp.getByRole("button", { name: "Tutup" }).click();
        await expect(ktp).toBeHidden();
        expect(await page.content(), "NIK penuh dibuang dari DOM sesudah dialog ditutup").not.toContain(NIK);

        await rinci.getByRole("button", { name: "Setujui" }).click();
        const setuju = page.getByRole("dialog", { name: /Setujui toko baru/ });
        const tombol = setuju.getByRole("button", { name: "Setujui" });
        await expect(tombol).toBeDisabled();
        await expect(setuju).toContainText("Centang semua yang sudah diperiksa");
        for (const b of ["Foto dan lokasi tokonya sesuai", "Pemilik atau nomor HP-nya sudah dihubungi", "Ini memang toko yang belum terdaftar"]) await setuju.getByRole("checkbox", { name: b }).check();
        await expect(tombol).toBeDisabled();
        await expect(setuju).toContainText("Centang konfirmasi pemilik sama dulu");
        await noOverflow(page);
        await page.screenshot({ path: "test-results/noo/spv-setujui.png" });
        await setuju.getByRole("checkbox", { name: /Pemilik toko memang sama dengan NOO-AAAA1111/ }).check();
        await tombol.click();
        await expect(setuju).toBeHidden(NAV);
        expect(postKe(m.tulis, "/noo/n-2").map((q) => q.postDataJSON())).toEqual([{ aksi: "setujui", butir: ["lokasi", "pemilik", "baru"], konfirmasiPemilikSama: true }]);
        await expect(rinci).toContainText("NOO-DUPL2222 disetujui, diteruskan ke Tax.");

        await page.getByRole("button", { name: "Kembali ke daftar" }).click();
        await daftar.getByRole("button", { name: /TOKO BARU B/ }).click();
        await rinci.getByRole("button", { name: "Tolak…" }).click();
        const tolak = page.getByRole("dialog", { name: /Tolak toko baru/ });
        await tolak.getByLabel("Alasan penolakan").fill("abc");
        await expect(tolak.getByRole("button", { name: "Tolak" })).toBeDisabled();
        await tolak.getByLabel("Alasan penolakan").fill("Lokasi tidak sesuai foto.");
        await tolak.getByRole("button", { name: "Tolak" }).click();
        await expect(tolak).toBeHidden(NAV);
        expect(postKe(m.tulis, "/noo/n-3").map((q) => q.postDataJSON())).toEqual([{ aksi: "tolak", alasan: "Lokasi tidak sesuai foto." }]);
        await noOverflow(page);
    });

    test("SM pengganti: setujui + Lihat KTP (owner 13 Okt malam); Manager: lihat tanpa KTP & tanpa aksi", async ({ page }) => {
        const r = noo({ boleh: { ...BOLEH, putuskan: true, ktp: true } });
        await mockFk(page, { scope: { role: "sm", smName: "SM A", salesName: "SM A", allowedSalesCodes: ["S-01"], principles: ["PRINCIPLE A"] }, daftar: [r], rinci: { "n-1": r } });
        await page.goto("/form-kontrol?tab=noo", NAV);
        await page.getByRole("list", { name: "Menunggu SPV" }).getByRole("button", { name: /TOKO BARU A/ }).click(NAV);
        const rinci = page.getByRole("region", { name: "Rincian toko baru" });
        await expect(rinci.getByRole("button", { name: "Setujui" })).toBeVisible(NAV);
        await expect(rinci.getByRole("button", { name: "Lihat KTP" })).toBeVisible();
    });

    test("Admin di tahap SPV: tidak bisa menyetujui, hanya menolak; dijelaskan siapa yang bisa", async ({ page }) => {
        const r = noo({ boleh: { ...BOLEH, tolak: true, ktp: true } });
        const m = await mockFk(page, { scope: ADMIN, daftar: [r], rinci: { "n-1": r } });
        await page.goto("/form-kontrol?tab=noo", NAV);
        await page.getByRole("list", { name: "Menunggu SPV" }).getByRole("button", { name: /TOKO BARU A/ }).click(NAV);
        const rinci = page.getByRole("region", { name: "Rincian toko baru" });
        await expect(rinci).toContainText("Hanya SPV atau SM Sales ini yang bisa menyetujui.", NAV);
        await expect(rinci.getByRole("button", { name: "Setujui" })).toHaveCount(0);
        await rinci.getByRole("button", { name: "Tolak…" }).click();
        const d = page.getByRole("dialog", { name: /Tolak toko baru/ });
        await d.getByLabel("Alasan penolakan").fill("Sales belum punya SPV.");
        await d.getByRole("button", { name: "Tolak" }).click();
        await expect(d).toBeHidden(NAV);
        expect(postKe(m.tulis, "/noo/n-1").map((q) => q.postDataJSON())).toEqual([{ aksi: "tolak", alasan: "Sales belum punya SPV." }]);
        await noOverflow(page);
    });

    test("Manager: rincian tanpa Lihat KTP, tanpa Setujui/Tautkan", async ({ page }) => {
        const r = noo({ status: "disetujui", diputuskanOlehNama: "SPV A (SPV)", diputuskanPada: `${HARI_INI}T10:00:00+08:00`, boleh: BOLEH });
        await mockFk(page, { scope: { role: "manager", allowedSalesCodes: null, principles: ["PRINCIPLE A"] }, daftar: [r], rinci: { "n-1": r } });
        await page.goto("/form-kontrol?tab=noo", NAV);
        await page.getByRole("list", { name: "Menunggu Admin" }).getByRole("button", { name: /TOKO BARU A/ }).click(NAV);
        const rinci = page.getByRole("region", { name: "Rincian toko baru" });
        await expect(rinci).toContainText("KTP lengkap hanya bisa dibuka SPV/SM tim, Tax, dan Admin.", NAV);
        await expect(rinci).toContainText("Menunggu Admin mendaftarkan toko ini di Accurate");
        for (const t of ["Lihat KTP", "Setujui", "Hubungkan…"]) await expect(rinci.getByRole("button", { name: t })).toHaveCount(0);
    });

    test("Dashboard SPV: kunjungan NOO bertanda Toko baru (NOO)", async ({ page }) => {
        await mockFk(page, { scope: SPV, spv: { spvName: "SPV A", rows: [{ salesCode: "S-01", salesName: "SALES A", totalRoute: 1, ordered: 0, notOrder: 1, notVisited: 0, checkedIn: 1,
            checkedOut: 1, submittedAt: null, tindakLanjut: null, spvAck: false, spvAckAt: null, totalFieldMinutes: 10, periodMonth: 10, periodYear: 2026,
            visits: [{ custCode: "NOO-7K3Q9ZTA", custName: "TOKO BARU A", luarRute: true, status: "not_order", checkinAt: `${HARI_INI}T09:00:00+08:00`,
                checkoutAt: `${HARI_INI}T09:10:00+08:00`, durationMinutes: 10, gpsFlag: null, durFlag: null, checkinPhotoUrl: null, checkoutPhotoUrl: null,
                merchDone: 0, merchTotal: 6, merchStepPhotos: null }] }] } });
        await page.goto("/form-kontrol/spv-dashboard", NAV);
        await page.getByText("Detail kunjungan (1)").click(NAV);
        await expect(page.getByRole("listitem").filter({ hasText: "TOKO BARU A" })).toContainText("Toko baru (NOO)", NAV);
        await noOverflow(page);
    });
});

test.describe("Admin", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    const siap = (over: Record<string, unknown> = {}) => noo({ status: "disetujui", diputuskanOlehNama: "SPV A (SPV)", diputuskanPada: `${HARI_INI}T10:00:00+08:00`, pajakOlehNama: "Tax A", pajakPada: `${HARI_INI}T11:00:00+08:00`,
        boleh: { ...BOLEH, ktp: true, tautkan: true }, ...over });
    test("Admin mendaftarkan ke Accurate: batas piutang dan kode dari server ditampilkan, termin wajib, lalu terdaftar", async ({ page }) => {
        const r = siap(), m = await mockFk(page, { scope: ADMIN, daftar: [r], rinci: { "n-1": r } });
        await page.goto("/form-kontrol?tab=noo", NAV);
        await page.getByRole("list", { name: "Menunggu Admin" }).getByRole("button", { name: /TOKO BARU A/ }).click(NAV);
        const rinci = page.getByRole("region", { name: "Rincian toko baru" }), sek = rinci.getByRole("region", { name: "Daftarkan ke Accurate" });
        await expect(sek.getByLabel("Nama di Accurate")).toHaveValue("TOKO BARU A", NAV);
        await expect(rinci).toContainText("Tax A");
        const daftarkan = sek.getByRole("button", { name: "Daftarkan…" });
        await expect(daftarkan).toBeDisabled();
        await expect(sek).toContainText("Pilih termin pembayaran");
        await sek.getByLabel("Termin").selectOption("net 10");
        await sek.getByLabel("Golongan toko").selectOption({ index: 1 });
        await expect(sek).toContainText("Golongan dan wilayah diisi dua-duanya");
        await sek.getByLabel("Golongan toko").selectOption("");
        await expect(sek).toContainText("Limit Rp 300.000 dan umur piutang 21 hari");
        await sek.getByLabel("Tipe toko").selectOption("MT");
        await expect(sek).toContainText("Limit Rp 500.000 dan umur piutang 30 hari");
        await sek.getByLabel("Tipe toko").selectOption("TT");
        await noOverflow(page);
        await page.screenshot({ path: "test-results/noo/admin-daftarkan.png", fullPage: true });
        await daftarkan.click();
        const d = page.getByRole("dialog", { name: "Daftarkan TOKO BARU A ke Accurate?" });
        await expect(d).toContainText("C-BAR… CBA, nomornya urut otomatis");
        await noOverflow(page);
        await page.screenshot({ path: "test-results/noo/admin-daftarkan-tanya.png" });
        await d.getByRole("button", { name: "Daftarkan" }).click();
        await expect(d).toBeHidden(NAV);
        expect(postKe(m.tulis, "/noo/n-1").map((q) => q.postDataJSON())).toEqual([{ aksi: "daftarkan", nama: "TOKO BARU A", alamat: "JL. CONTOH 1", kota: "MAKASSAR", tipe: "TT", golongan: "", wilayah: "", termin: "net 10" }]);
        await expect(rinci).toContainText("Terdaftar sebagai C-BAR001-CBA.", NAV);
        await expect(rinci).toContainText("NOO-7K3Q9ZTA terdaftar di Accurate sebagai C-BAR001-CBA.");
    });

    test("Admin: Accurate menolak = kalimatnya tampil di dialog dan bisa diulang; Tolak beralasan mencatat tahap Admin", async ({ page }) => {
        const r = siap(); let tolak = true;
        const m = await mockFk(page, { scope: ADMIN, daftar: [r], rinci: { "n-1": r }, hook: async (route, req, p) => {
            if (p !== "noo/n-1" || req.method() !== "POST" || !tolak) return false;
            tolak = false;
            await route.fulfill(json({ ok: false, kode: "ACCURATE_BELUM_MENERIMA", error: "Accurate belum menerima toko ini: Termin tidak ditemukan." }, 409));
            return true;
        } });
        await page.goto("/form-kontrol?tab=noo", NAV);
        await page.getByRole("list", { name: "Menunggu Admin" }).getByRole("button", { name: /TOKO BARU A/ }).click(NAV);
        const rinci = page.getByRole("region", { name: "Rincian toko baru" }), sek = rinci.getByRole("region", { name: "Daftarkan ke Accurate" });
        await sek.getByLabel("Termin").selectOption("net 10", NAV);
        await sek.getByRole("button", { name: "Daftarkan…" }).click();
        const d = page.getByRole("dialog", { name: "Daftarkan TOKO BARU A ke Accurate?" });
        await d.getByRole("button", { name: "Daftarkan" }).click();
        await expect(d).toContainText("Termin tidak ditemukan.", NAV);
        await d.getByRole("button", { name: /Batal|Tutup/ }).first().click();
        await expect(sek.getByLabel("Termin"), "isian Admin tidak hilang").toHaveValue("net 10");
        await sek.getByRole("button", { name: "Tolak…" }).click();
        const t = page.getByRole("dialog", { name: /Tolak toko baru/ });
        await t.getByLabel("Alasan penolakan").fill("Tokonya sudah tutup.");
        await t.getByRole("button", { name: "Tolak" }).click();
        await expect(t).toBeHidden(NAV);
        expect(postKe(m.tulis, "/noo/n-1").map((q) => q.postDataJSON().aksi)).toEqual(["daftarkan", "tolak_admin"]);
        await expect(rinci).toContainText("Ditolak Admin (Pemeriksa A).", NAV);
    });

    test("Tax: hanya tab Toko Baru; KTP dibuka, salah ketik dibetulkan, semua butir dicentang, lalu diteruskan ke Admin", async ({ page }) => {
        const r = noo({ status: "menunggu_tax", boleh: { ...BOLEH, pajak: true, ktp: true } });
        const m = await mockFk(page, { scope: TAX, daftar: [r], rinci: { "n-1": r } });
        await page.goto("/form-kontrol?tab=noo", NAV);
        await page.getByRole("list", { name: "Menunggu Tax" }).getByRole("button", { name: /TOKO BARU A/ }).click(NAV);
        const rinci = page.getByRole("region", { name: "Rincian toko baru" });
        await expect(page.getByRole("navigation", { name: "Modul Form Kontrol" })).toHaveCount(0);
        await expect(page.getByText("Akun Anda belum terhubung ke data sales.")).toHaveCount(0);
        await rinci.getByRole("button", { name: "Periksa KTP" }).click(NAV);
        const d = page.getByRole("dialog", { name: "Periksa KTP TOKO BARU A" });
        const nik = d.getByLabel("NIK", { exact: false }).first();
        await expect(nik).toHaveValue(NIK, NAV);
        await expect(d.getByRole("img", { name: /Foto KTP/ })).toBeVisible();
        await expect(d).toContainText("Menurut NIK:");
        const terus = d.getByRole("button", { name: "Teruskan ke Admin" });
        await expect(terus).toBeDisabled();
        await centangSemua(d);
        await expect(terus).toBeEnabled();
        await d.getByLabel("Alamat sesuai KTP").fill("JL. KTP 2");
        await expect(terus, "isian diubah = centang lagi").toBeDisabled();
        await centangSemua(d);
        await noOverflow(page);
        await page.screenshot({ path: "test-results/noo/tax-periksa.png" });
        await terus.click();
        await expect(d).toBeHidden(NAV);
        expect(postKe(m.tulis, "/noo/n-1").map((q) => q.postDataJSON())).toEqual([{ aksi: "setujui_tax", nik: NIK, namaKtp: "PEMILIK A", alamatKtp: "JL. KTP 2", butir: ["cocok", "jelas"] }]);
        await expect(rinci).toContainText("KTP NOO-7K3Q9ZTA sesuai, diteruskan ke Admin.", NAV);
        expect(await page.content(), "NIK penuh dibuang sesudah dialog ditutup").not.toContain(NIK);
    });

    test("antrean disetujui: data siap salin, saran + cari, tautkan lewat dialog → terdaftar", async ({ page, context }) => {
        await context.grantPermissions(["clipboard-read", "clipboard-write"]);
        const r = noo({ status: "disetujui", diputuskanOlehNama: "SPV A (SPV)", diputuskanPada: `${HARI_INI}T10:00:00+08:00`, boleh: { ...BOLEH, ktp: true, tautkan: true } });
        const m = await mockFk(page, { scope: ADMIN, daftar: [r], rinci: { "n-1": r },
            saran: [{ id: 11, customerNo: "C-200011-CBA", name: "TOKO BARU A", alamat: "JL. CONTOH 1", skor: 0.83 }] });
        await page.goto("/form-kontrol?tab=noo", NAV);
        const daftar = page.getByRole("list", { name: "Menunggu Admin" });
        await daftar.getByRole("button", { name: /TOKO BARU A/ }).click(NAV);
        const rinci = page.getByRole("region", { name: "Rincian toko baru" });
        await rinci.getByRole("button", { name: "Salin nomor HP" }).click(NAV);
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("081234567890");
        await expect(rinci.getByRole("radio", { name: /C-200011-CBA TOKO BARU A · JL. CONTOH 1 · kemiripan 83%/ })).toBeVisible();
        await rinci.getByLabel("Cari nama atau kode pelanggan").fill("hasil");
        await rinci.getByRole("button", { name: "Cari" }).click();
        await expect(rinci.getByRole("radio", { name: /C-200014-CBA TOKO HASIL CARI/ })).toBeVisible(NAV);
        expect(m.baca.some((u) => u.pathname.endsWith("/noo/n-1") && u.searchParams.get("cari") === "hasil")).toBe(true);
        const tautkan = rinci.getByRole("button", { name: "Hubungkan…" });
        await expect(tautkan).toBeDisabled();
        await rinci.getByRole("radio", { name: /C-200014-CBA/ }).check();
        await noOverflow(page);
        await page.screenshot({ path: "test-results/noo/admin-tautkan.png", fullPage: true });
        await tautkan.click();
        const d = page.getByRole("dialog", { name: "Hubungkan NOO-7K3Q9ZTA ke C-200014-CBA?" });
        await d.getByRole("button", { name: "Hubungkan" }).click();
        await expect(d).toBeHidden(NAV);
        expect(postKe(m.tulis, "/noo/n-1").map((q) => q.postDataJSON())).toEqual([{ aksi: "tautkan", customerId: 14 }]);
        await expect(rinci).toContainText("Terdaftar sebagai C-200011-CBA.", NAV);
    });
});

// ============================================================================ putaran 2 (peninjau B 13 Okt)

test.describe("putaran 2 — salesman 390 px", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, permissions: ["geolocation"], geolocation: { latitude: -5.1477, longitude: 119.4327, accuracy: 15 } });

    test("S7 kirim ganda: dblclick + Enter berulang = 1 POST; tombol terkunci + aria-busy selama kirim", async ({ page }) => {
        const m = await mockFk(page, { hook: async (_route, req, p) => {
            if (p === "noo" && req.method() === "POST") await new Promise((r) => setTimeout(r, 1500));
            return false;
        } });
        await page.goto("/form-kontrol?tab=ao", NAV);
        const sek = page.getByRole("region", { name: "Toko baru (NOO)" });
        await sek.getByRole("button", { name: "Tambah toko baru" }).click(NAV);
        const f = sek.getByRole("form", { name: "Formulir toko baru" });
        await isiFormulir(page, f);
        const kirim = f.getByRole("button", { name: "Ajukan toko baru" });
        await expect(kirim).toBeEnabled();
        await kirim.dblclick();
        await f.getByLabel("Nama toko").press("Enter").catch(() => {});
        await expect(kirim).toHaveAttribute("aria-busy", "true");
        await expect(kirim).toBeDisabled();
        await f.getByLabel("Nama toko").press("Enter").catch(() => {});
        await expect(sek.getByText(/diajukan sebagai toko baru/)).toBeVisible(NAV);
        expect(postKe(m.tulis, "/api/form-kontrol/noo")).toHaveLength(1);
    });

    test("S2 galat per isian: aria-invalid + pesan di isian sesudah disentuh; galat pertama = isian salah paling atas; 'Ke isian' memfokuskan", async ({ page }) => {
        await mockFk(page, {});
        await page.goto("/form-kontrol?tab=ao", NAV);
        const sek = page.getByRole("region", { name: "Toko baru (NOO)" });
        await sek.getByRole("button", { name: "Tambah toko baru" }).click(NAV);
        const f = sek.getByRole("form", { name: "Formulir toko baru" });
        const hp = f.getByLabel("No. HP pemilik");
        await expect(hp).not.toHaveAttribute("aria-invalid", "true");
        await f.getByLabel("Nama toko").fill("TOKO BARU A");
        await f.getByLabel("Alamat toko").fill("JL. CONTOH 1");
        await f.getByLabel("Kota atau kabupaten").selectOption("MAKASSAR");
        await hp.fill("0211234567");
        await f.getByLabel("Alamat toko").focus(); // keluar dari HP = disentuh
        await expect(hp).toHaveAttribute("aria-invalid", "true");
        const pesanHp = page.locator(`#${(await hp.getAttribute("aria-describedby"))!.split(" ")[0]}`);
        await expect(pesanHp).toHaveText("No. HP pemilik harus nomor seluler Indonesia (08…, +62…), 10–13 angka.");
        // Lokasi dan foto kosong juga, tetapi yang disebut di bawah tombol = HP (lebih atas).
        await expect(f.locator(".fi-why")).toContainText("No. HP pemilik harus nomor seluler Indonesia");
        await f.getByRole("button", { name: "Ke isian yang belum benar" }).click();
        await expect(hp).toBeFocused();
        await expect(f.getByRole("button", { name: "Ambil foto toko" })).toHaveAttribute("aria-invalid", "true");
        await noOverflow(page);
    });

    test("S1 pindah tab saat formulir terisi: ditanya dulu; 'Tetap di sini' = isian + foto utuh; 'Buang' = pindah tab", async ({ page }) => {
        await mockFk(page, {});
        await page.goto("/form-kontrol?tab=ao", NAV);
        const sek = page.getByRole("region", { name: "Toko baru (NOO)" });
        await sek.getByRole("button", { name: "Tambah toko baru" }).click(NAV);
        const f = sek.getByRole("form", { name: "Formulir toko baru" });
        await isiFormulir(page, f);
        const tabNoo = page.getByRole("navigation", { name: "Modul Form Kontrol" }).getByRole("link", { name: /Toko Baru \(NOO\)/ });
        await tabNoo.click();
        const tanya = page.getByRole("dialog", { name: "Buang isian toko baru?" });
        await expect(tanya).toBeVisible(NAV);
        await tanya.getByRole("button", { name: "Tetap di sini" }).click();
        await expect(tanya).toBeHidden();
        await expect(page).toHaveURL(/tab=ao/);
        await expect(f.getByLabel("Nama toko")).toHaveValue("TOKO BARU A");
        await expect(f.getByRole("img", { name: "Pratinjau foto KTP" })).toBeVisible();
        await tabNoo.click();
        await page.getByRole("dialog", { name: "Buang isian toko baru?" }).getByRole("button", { name: "Buang isian dan pindah" }).click();
        await expect(page).toHaveURL(/tab=noo/, NAV);
        await expect(page.getByRole("region", { name: "Toko baru", exact: true })).toBeVisible(NAV);
    });

    test("R3 batalkan kunjungan NOO: dialog menyebut pengajuan tetap menunggu SPV + jalan kembali", async ({ page }) => {
        await mockFk(page, { rute: [baris("NOO-7K3Q9ZTA", "TOKO BARU A", { id: "l-noo", luarRute: true })] });
        await page.goto("/form-kontrol?tab=ao", NAV);
        await page.getByRole("button", { name: "Batalkan kunjungan TOKO BARU A" }).click(NAV);
        const d = page.getByRole("dialog", { name: "Batalkan kunjungan TOKO BARU A?" });
        await expect(d).toContainText("Pengajuan toko barunya tetap menunggu SPV");
        await expect(d).toContainText("Toko baru (NOO) · hari ini");
        await expect(d).not.toContainText("Luar rute · hari ini");
    });
});

test.describe("putaran 2 — SPV/Admin 390 px", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test("S6 galat daftar 500 / putus / 403 = ErrorState (bukan kosong); muat ulang berhasil → daftar", async ({ page }) => {
        let mode = 1;
        const r = noo({ boleh: { ...BOLEH, putuskan: true, ktp: true } });
        await mockFk(page, { scope: SPV, daftar: [r], rinci: { "n-1": r }, hook: async (route, req, p) => {
            if (p !== "noo" || req.method() !== "GET" || mode === 0) return false;
            if (mode === 2) await route.abort("failed");
            else await route.fulfill(mode === 1 ? json({ ok: false, error: "Internal server error" }, 500) : json({ ok: false, kode: "LUAR_CAKUPAN", error: "Akun Anda tidak bisa melihat daftar toko baru ini." }, 403));
            return true;
        } });
        await page.goto("/form-kontrol?tab=noo", NAV);
        const tab = page.getByRole("region", { name: "Toko baru", exact: true });
        for (const md of [1, 2, 3]) {
            mode = md;
            if (md > 1) await tab.getByRole("button", { name: /Coba lagi|Muat ulang/ }).first().click();
            await expect(tab.getByText("Toko baru belum bisa ditampilkan")).toBeVisible(NAV);
            await expect(tab.getByText("Daftar toko baru gagal dimuat.", { exact: false })).toBeVisible();
            await expect(tab.getByText("Belum ada pengajuan toko baru")).toHaveCount(0);
        }
        mode = 0;
        await tab.getByRole("button", { name: "Muat ulang" }).first().click();
        await expect(tab.getByRole("list", { name: "Menunggu SPV" }).getByRole("listitem")).toHaveCount(1, NAV);
    });

    test("B T1 rincian: muat ulang gagal sesudah Setujui = strip galat + aksi dikunci (bukan status lama tanpa tanda); foto toko 404 = kalimat + muat ulang", async ({ page }) => {
        let rinciGagal = false;
        const r = noo({ boleh: { ...BOLEH, putuskan: true, ktp: true } });
        await mockFk(page, { scope: SPV, daftar: [r], rinci: { "n-1": r }, hook: async (route, req, p) => {
            if (p === "noo/n-1" && req.method() === "GET" && rinciGagal) { await route.fulfill(json({ ok: false, error: "Internal server error" }, 500)); return true; }
            if (p === "noo/n-1/foto-toko") { await route.fulfill({ status: 404, contentType: "application/json", body: "{}" }); return true; }
            return false;
        } });
        await page.goto("/form-kontrol?tab=noo", NAV);
        await page.getByRole("list", { name: "Menunggu SPV" }).getByRole("button", { name: /TOKO BARU A/ }).click(NAV);
        const rinci = page.getByRole("region", { name: "Rincian toko baru" });
        await expect(rinci.getByRole("status").filter({ hasText: "Foto toko gagal dimuat." })).toBeVisible(NAV);
        await expect(rinci.getByRole("button", { name: "Muat ulang foto" })).toBeVisible();
        await bukaKtp(page, rinci);
        rinciGagal = true;
        await rinci.getByRole("button", { name: "Setujui" }).click();
        const d = page.getByRole("dialog", { name: /Setujui toko baru/ });
        await centangSemua(d);
        await d.getByRole("button", { name: "Setujui" }).click();
        await expect(d).toBeHidden(NAV);
        await expect(rinci.getByRole("alert").filter({ hasText: "Gagal memuat ulang rincian." })).toBeVisible(NAV);
        await expect(rinci.getByRole("button", { name: "Setujui" })).toBeDisabled();
        await expect(rinci.getByRole("button", { name: "Tolak…" })).toBeDisabled();
        await noOverflow(page);
    });

    test("B T1 Admin cari: 500 / putus = galat (tanpa 'Hasil …' maupun 'Belum ada pelanggan cocok'), Tautkan dikunci; cari berhasil sesudahnya", async ({ page }) => {
        let cari = "";
        const r = noo({ status: "disetujui", diputuskanOlehNama: "SPV A (SPV)", diputuskanPada: `${HARI_INI}T10:00:00+08:00`, boleh: { ...BOLEH, ktp: true, tautkan: true } });
        await mockFk(page, { scope: ADMIN, daftar: [r], rinci: { "n-1": r }, saran: [{ id: 11, customerNo: "C-200011-CBA", name: "TOKO BARU A", alamat: "JL. CONTOH 1", skor: 0.83 }],
            hook: async (route, req, p, url) => {
                cari = url.searchParams.get("cari") ?? "";
                if (p !== "noo/n-1" || req.method() !== "GET") return false;
                if (cari === "galat") { await route.fulfill(json({ ok: false, error: "Internal server error" }, 500)); return true; }
                if (cari === "putus") { await route.abort("failed"); return true; }
                return false;
            } });
        await page.goto("/form-kontrol?tab=noo", NAV);
        await page.getByRole("list", { name: "Menunggu Admin" }).getByRole("button", { name: /TOKO BARU A/ }).click(NAV);
        const rinci = page.getByRole("region", { name: "Rincian toko baru" });
        await rinci.getByRole("radio", { name: /C-200011-CBA/ }).check(NAV);
        for (const q of ["galat", "putus"]) {
            await rinci.getByLabel("Cari nama atau kode pelanggan").fill(q);
            await rinci.getByRole("button", { name: "Cari" }).click();
            await expect(rinci.getByRole("alert").filter({ hasText: "Gagal memuat ulang rincian." })).toBeVisible(NAV);
            await expect(rinci).toContainText(`Pencarian "${q}" gagal dimuat. Itu bukan berarti pelanggan belum ada.`);
            await expect(rinci.getByText(/Belum ada pelanggan yang cocok/)).toHaveCount(0);
            await expect(rinci.getByText(/^Hasil "/)).toHaveCount(0);
            await expect(rinci.getByRole("radio")).toHaveCount(0);
            await expect(rinci.getByRole("button", { name: "Hubungkan…" })).toBeDisabled();
        }
        await rinci.getByLabel("Cari nama atau kode pelanggan").fill("hasil");
        await rinci.getByRole("button", { name: "Cari" }).click();
        await expect(rinci.getByText('Hasil "hasil" di cabang CABANG A:')).toBeVisible(NAV);
        await expect(rinci.getByRole("alert")).toHaveCount(0);
        await expect(rinci.getByRole("radio", { name: /C-200014-CBA TOKO HASIL CARI/ })).toBeVisible();
    });

    test("S3 Lihat KTP: fokus kembali ke tombol sesudah Escape maupun Tutup; NIK tidak tersisa di DOM", async ({ page }) => {
        const r = noo({ boleh: { ...BOLEH, putuskan: true, ktp: true } });
        await mockFk(page, { scope: SPV, daftar: [r], rinci: { "n-1": r } });
        await page.goto("/form-kontrol?tab=noo", NAV);
        await page.getByRole("list", { name: "Menunggu SPV" }).getByRole("button", { name: /TOKO BARU A/ }).click(NAV);
        const rinci = page.getByRole("region", { name: "Rincian toko baru" });
        const lihat = rinci.getByRole("button", { name: "Lihat KTP" });
        for (const tutup of ["Escape", "Tutup"]) {
            await lihat.click(NAV);
            const ktp = page.getByRole("dialog", { name: "KTP NOO-7K3Q9ZTA" });
            await expect(ktp).toContainText(NIK, NAV);
            if (tutup === "Escape") await page.keyboard.press("Escape"); else await ktp.getByRole("button", { name: "Tutup" }).click();
            await expect(ktp).toBeHidden();
            await expect(lihat).toBeFocused();
            expect(await page.content(), `NIK penuh dibuang sesudah ${tutup}`).not.toContain(NIK);
        }
    });

    test("S4 lencana tab Toko Baru = NOO menunggu keputusan akun ini; Dashboard SPV memberi strip + tautan", async ({ page }) => {
        const bisa = noo({ boleh: { ...BOLEH, putuskan: true, ktp: true } });
        const lain = noo({ id: "n-2", kode: "NOO-LAIN2222", namaToko: "TOKO BARU B", boleh: BOLEH });
        await mockFk(page, { scope: SPV, daftar: [bisa, lain] });
        await page.goto("/form-kontrol?tab=ao", NAV);
        const tabNoo = page.getByRole("navigation", { name: "Modul Form Kontrol" }).getByRole("link", { name: /Toko Baru \(NOO\)/ });
        await expect(tabNoo).toHaveAccessibleName("Toko Baru (NOO) (1 menunggu Anda)", NAV);
        await page.goto("/form-kontrol/spv-dashboard", NAV);
        const strip = page.getByRole("status").filter({ hasText: "1 toko baru (NOO) menunggu persetujuan Anda." });
        await expect(strip).toBeVisible(NAV);
        await expect(strip.getByRole("link", { name: "Buka Toko Baru (NOO)" })).toHaveAttribute("href", "/form-kontrol?tab=noo");
        await noOverflow(page);
    });

    test("selesai terpotong: kelompok Terdaftar/ditolak memberi tahu hanya 300 terbaru; aktif tetap tampil", async ({ page }) => {
        const tolak = noo({ id: "n-9", kode: "NOO-TOLAK999", namaToko: "TOKO DITOLAK", status: "ditolak", alasanTolak: "Uji.", diputuskanOlehNama: "SPV A", diputuskanPada: `${HARI_INI}T10:00:00+08:00` });
        await mockFk(page, { scope: ADMIN, daftar: [noo(), tolak], terpotong: true });
        await page.goto("/form-kontrol?tab=noo", NAV);
        const tab = page.getByRole("region", { name: "Toko baru", exact: true });
        await expect(tab.getByRole("list", { name: "Menunggu SPV" }).getByRole("listitem")).toHaveCount(1, NAV);
        await expect(tab).toContainText("1 toko (300 terbaru)");
        await expect(tab).toContainText("Hanya 300 toko terdaftar/ditolak terbaru yang tampil. Yang masih menunggu tampil semua.");
    });
});

// ============================================================================ putaran 3 (verifikasi delta 14 Okt)

test.describe("putaran 3 — 390 px", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, permissions: ["geolocation"], geolocation: { latitude: -5.1477, longitude: 119.4327, accuracy: 15 } });

    test("S-b1 tombol Kembali saat formulir terisi: ditanya dulu; Tetap = isian utuh; Buang = mundur; formulir dibuang = Kembali biasa", async ({ page }) => {
        await mockFk(page, {});
        await page.goto("/form-kontrol?tab=noo", NAV);
        await expect(page.getByRole("region", { name: "Toko baru", exact: true })).toBeVisible(NAV);
        await page.goto("/form-kontrol?tab=ao", NAV);
        const sek = page.getByRole("region", { name: "Toko baru (NOO)" });
        const buka = async () => {
            await sek.getByRole("button", { name: "Tambah toko baru" }).click(NAV);
            await sek.getByRole("form", { name: "Formulir toko baru" }).getByLabel("Nama toko").fill("TOKO BARU A");
        };
        await buka();
        const f = sek.getByRole("form", { name: "Formulir toko baru" });
        const tanya = page.getByRole("dialog", { name: "Buang isian toko baru?" });
        await page.goBack({ waitUntil: "commit" });
        await expect(tanya).toBeVisible(NAV);
        await expect(page).toHaveURL(/tab=ao/);
        await tanya.getByRole("button", { name: "Tetap di sini" }).click();
        await expect(tanya).toBeHidden();
        await expect(f.getByLabel("Nama toko")).toHaveValue("TOKO BARU A");
        await page.goBack({ waitUntil: "commit" });
        await expect(tanya).toBeVisible(NAV);
        await tanya.getByRole("button", { name: "Buang isian dan pindah" }).click();
        await expect(page).toHaveURL(/tab=noo/, NAV);
        // Batal pada formulir terisi minta konfirmasi (audit desain 001 No 70): Tetap di sini = isian utuh; Buang = formulir dibuang.
        await page.goto("/form-kontrol?tab=ao", NAV);
        await buka();
        await f.getByRole("button", { name: "Batal" }).click();
        await expect(tanya).toBeVisible();
        await tanya.getByRole("button", { name: "Tetap di sini" }).click();
        await expect(tanya).toBeHidden();
        await expect(f.getByLabel("Nama toko")).toHaveValue("TOKO BARU A");
        await f.getByRole("button", { name: "Batal" }).click();
        await tanya.getByRole("button", { name: "Buang isian", exact: true }).click();
        // Formulir dibuang → penjaga dilepas: satu kali Kembali langsung ke halaman sebelumnya, tanpa dialog.
        await expect(f).toBeHidden();
        await page.goBack({ waitUntil: "commit" });
        await expect(page).toHaveURL(/tab=noo/, NAV);
        await expect(tanya).toHaveCount(0);
    });

    test("R-b3 galat isian diumumkan (aria-live) + galat foto/GPS terhubung ke tombolnya (aria-describedby)", async ({ page }) => {
        await mockFk(page, {});
        await page.goto("/form-kontrol?tab=ao", NAV);
        const sek = page.getByRole("region", { name: "Toko baru (NOO)" });
        await sek.getByRole("button", { name: "Tambah toko baru" }).click(NAV);
        const f = sek.getByRole("form", { name: "Formulir toko baru" });
        const live = f.locator('[aria-live="polite"][data-uji="galat-live"]');
        await expect(live).toContainText("Nama toko wajib diisi.");
        await f.getByLabel("Nama toko").fill("TOKO BARU A");
        await expect(live).toContainText("Alamat wajib diisi.");
        await f.getByRole("button", { name: "Ke isian yang belum benar" }).click();
        for (const [tombol, pesan] of [["Ambil foto toko", "Ambil foto toko dulu."], ["Ambil lokasi", "Lokasi GPS toko wajib"]]) {
            const b = f.getByRole("button", { name: tombol });
            await expect(b).toHaveAttribute("aria-invalid", "true");
            const id = await b.getAttribute("aria-describedby");
            expect(id, tombol).toBeTruthy();
            await expect(page.locator(`[id="${id}"]`)).toContainText(pesan);
        }
    });

    test("R-b1 + R-b2: lencana turun sesudah Setujui tanpa muat ulang halaman; tab Toko Baru berlencana tergulir ke layar", async ({ page }) => {
        const r = noo({ boleh: { ...BOLEH, putuskan: true, ktp: true } });
        await mockFk(page, { scope: SPV, daftar: [r], rinci: { "n-1": r } });
        await page.goto("/form-kontrol?tab=noo", NAV);
        const nav = page.getByRole("navigation", { name: "Modul Form Kontrol" });
        const tabNoo = nav.getByRole("link", { name: /Toko Baru \(NOO\)/ });
        await expect(tabNoo).toHaveAccessibleName("Toko Baru (NOO) (1 menunggu Anda)", NAV);
        await expect.poll(() => tabNoo.evaluate((a) => { const n = a.closest("nav")!.getBoundingClientRect(), t = a.getBoundingClientRect();
            return t.left >= n.left - 1 && t.right <= n.right + 1; })).toBe(true);
        expect(await nav.evaluate((n) => n.scrollLeft)).toBeGreaterThan(0);
        await page.getByRole("list", { name: "Menunggu SPV" }).getByRole("button", { name: /TOKO BARU A/ }).click();
        const rinci = page.getByRole("region", { name: "Rincian toko baru" });
        await bukaKtp(page, rinci);
        await rinci.getByRole("button", { name: "Setujui" }).click(NAV);
        const d = page.getByRole("dialog", { name: /Setujui toko baru/ });
        await centangSemua(d);
        await d.getByRole("button", { name: "Setujui" }).click();
        await expect(d).toBeHidden(NAV);
        await expect(tabNoo).toHaveAccessibleName("Toko Baru (NOO)", NAV);
        await expect(tabNoo.locator(".fi-count")).toHaveCount(0);
    });
});
