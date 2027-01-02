/*
 * Tujuan: Fiori K2b layar Kasir ↔ Incaso (/kasir, BL-59) — 6 keadaan (Default/Memuat/Kosong/Galat/Sukses/Draf), angka Incaso tidak lengkap =
 *   "belum terbaca" BUKAN Rp 0, dialog setoran (Form Kasir wajib bila > 0, bukti transfer WAJIB, Giro wajib nomor BG + jatuh tempo; "Rp 1.250.000"
 *   terkirim "1250000"; multipart; klik ganda = satu POST), 409 SETORAN_BERUBAH, koneksi putus = "belum pasti" tanpa ulang otomatis + muat ulang
 *   + banding, Tutup basi -> segarkan berjeda ≥ 6 dtk (page.clock) -> dialog -> POST sidik, segarkan 502 BACA_GAGAL = pasti, hapus_massal
 *   (kasir.buka vs bukan), pelunasan ditolak, terkunci 20.00 + Buka kembali, jelaskan selisih, ponsel 390 px.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true = izin admin; kunci dibuang lewat tanpaIzin):
 *   `npx playwright test tests/fiori-kasir.spec.ts --config playwright.fiori-local.config.ts --workers=1`.
 * Dependensi: semua endpoint Kasir di-mock page.route per docs/handover/KASIR-KONTRAK.md §7–§8 (tanpa DB, tanpa Accurate). Data contoh generik.
 * Side Effects: Tangkapan di test-results/.
 */
import { expect, test, type Page, type Route } from "@playwright/test";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NAV = { timeout: 90_000 } as const;
type Obj = Record<string, unknown>;

const jamLagi = (jam: number) => new Date(Date.now() + jam * 3_600_000).toISOString();
const menitLalu = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

const setoran = (tunai: string, transfer: string, giro = "0.00") =>
    ({ tunai, transfer, giro, total: (Number(tunai) + Number(transfer) + Number(giro)).toFixed(2) });
function orang(kode: string, nama: string, o: Obj = {}): Obj {
    return { orang: kode, nama, kode: kode ? [kode] : [], laporan: null, pelunasanPerBank: {}, setoranPerBank: {}, kejadian: [], beda: o.selisih ?? "0.00", metodeBeda: false, pelunasan: "0.00", pelunasanPerMetode: {}, jumlahFaktur: 0, setoran: null, dasar: [], setoranPerKode: [],
        setoranTerakhir: null, selisih: null, status: null, dijelaskan: false, salesmanIdTakDikenal: [], ...o };
}
const kejadian = (id: string, setoranId: number, uang: Obj, o: Obj = {}): Obj => ({ id, setoranId, pada: "2026-10-05T02:00:00.000Z", oleh: "KASIR A", bank: null,
    kiriman: null, noFormKasir: null, giroNomor: null, giroJatuhTempo: null, catatan: null, buktiUrl: null, ...uang, ...o });
const A = orang("SALES-A", "SALES A", {
    pelunasan: "12480000.00", pelunasanPerMetode: { CASH_OTHER: "4480000.00", BANK_TRANSFER: "8000000.00" }, jumlahFaktur: 9,
    setoran: setoran("4480000.00", "8000000.00"), dasar: [{ kode: "SALES-A", revisi: 1 }],
    setoranPerKode: [{ kode: "SALES-A", revisi: 1, ...setoran("4480000.00", "8000000.00") }],
    setoranTerakhir: { id: 11, kode: "SALES-A", revisi: 1, noFormKasir: "FK-0410", buktiUrl: "/api/kasir/bukti?id=11", giroNomor: null, giroJatuhTempo: null,
        catatan: null, oleh: "KASIR A", pada: "2026-10-05T02:00:00.000Z" },
    selisih: "0.00", status: "klop", dijelaskan: false,
    laporan: { ...setoran("4480000.00", "8000000.00"), kunjungan: 6, bank: { Maybank: "8000000.00" } }, setoranPerBank: { Maybank: "8000000.00" }, pelunasanPerBank: { Maybank: "8000000.00" },
    kejadian: [kejadian("k-a", 11, setoran("4480000.00", "8000000.00"), { bank: "Maybank", noFormKasir: "FK-0410", buktiUrl: "/api/kasir/bukti?id=11&kejadian=k-a" })],
});
const B = orang("SALES-B", "SALES B", {
    pelunasan: "9150050.00", pelunasanPerMetode: { CASH_OTHER: "9150050.00" }, jumlahFaktur: 7,
    setoran: setoran("8750000.00", "0.00"), dasar: [{ kode: "SALES-B", revisi: 1 }], setoranPerKode: [{ kode: "SALES-B", revisi: 1, ...setoran("8750000.00", "0.00") }],
    setoranTerakhir: { id: 12, kode: "SALES-B", revisi: 1, noFormKasir: "FK-0411", buktiUrl: null, giroNomor: null, giroJatuhTempo: null, catatan: null,
        oleh: "KASIR A", pada: "2026-10-05T02:10:00.000Z" },
    selisih: "-400050.00", status: "selisih",
    kejadian: [kejadian("k-b", 12, setoran("8750000.00", "0.00"), { noFormKasir: "FK-0411" })],
});
const C = orang("SALES-C", "SALES C", { pelunasan: "3600000.00", pelunasanPerMetode: { CASH_OTHER: "3600000.00" }, jumlahFaktur: 4, selisih: "-3600000.00", status: "belum_setor" });
const TANPA = orang("", "Tanpa salesman", { pelunasan: "250000.00", pelunasanPerMetode: { CASH_OTHER: "250000.00" }, jumlahFaktur: 1, selisih: "-250000.00", status: "belum_setor" });
const EMBER = { pelunasanId: 501, nomor: "SR/2610/0201", metode: "BANK_TRANSFER", chequeAmount: "1000000.00", jumlahInvoicePayment: "900000.00", sisa: "100000.00",
    arah: "lebih_bayar", alasan: "jumlah_invoice_payment_beda", orang: [{ orang: "SALES-A", nama: "SALES A" }], dijelaskan: false };
const BACA_LENGKAP = (o: Obj = {}) => ({ databaseId: "77", tanggal: "", status: "lengkap", aktif: false, sebab: null, pesan: null, jumlahDaftar: 9, sisaDetail: 0,
    ditolak: [], mulaiPada: menitLalu(6), selesaiPada: menitLalu(5), lengkapPada: menitLalu(5), akun: "ADMIN SINKRON", pemicu: "cron", pemicuOleh: null,
    penuhTertundaPada: null, ...o });

/** GET /api/kasir bawaan (lengkap, 4 orang + 1 ember + 1 non-kas, terhalang). `o` menimpa bagian atas. */
function hari(o: Obj = {}): Obj {
    const lengkap = (o.incaso as Obj | undefined)?.lengkap ?? true;
    return {
        ok: true, tanggal: "", sekarang: new Date().toISOString(),
        hari: { terkunci: false, sebab: null, kunciBerikutnya: jamLagi(6), bolehDiubah: true, hariKerja: true, tenggatPosting: jamLagi(48), berubahSejakDitutup: false, event: [] },
        baca: BACA_LENGKAP(), segarUntukTutup: true,
        incaso: { lengkap: true, sebab: null, pesan: null },
        kasus: [],
        total: { laporan: "12480000.00", menungguPosting: "0.00", pelunasan: "25480050.00", setoran: "21230000.00", selisih: "-4250050.00", takTeralokasi: "100000.00", takTeralokasiBelumDijelaskan: 1, nonKas: "50000.00", klop: 1, jumlahOrang: 4 },
        orang: [A, B, C, TANPA],
        takTeralokasi: [EMBER],
        nonKas: [{ pelunasanId: 601, nomor: "SR/2610/0300", metode: "OTHERS", chequeAmount: "50000.00" }],
        penghalangTutup: { bisaDitutup: false, alasan: ["Selisih SALES-B belum dijelaskan: setoran Rp 8.750.000 lawan pelunasan Rp 9.150.050 (−Rp 400.050).", "SALES-C belum setor dan belum dijelaskan: pelunasan Rp 3.600.000."] },
        sidik: "sidik-1",
        riwayat: { setoran: [
            { id: 11, kode: "SALES-A", orang: "SALES-A", revisi: 1, ...setoran("4480000.00", "8000000.00"), noFormKasir: "FK-0410", buktiUrl: "/api/kasir/bukti?id=11", giroNomor: null, giroJatuhTempo: null, catatan: null, oleh: "KASIR A", pada: "2026-10-05T02:00:00.000Z" },
            { id: 12, kode: "SALES-B", orang: "SALES-B", revisi: 1, ...setoran("8750000.00", "0.00"), noFormKasir: "FK-0411", buktiUrl: null, giroNomor: null, giroJatuhTempo: null, catatan: null, oleh: "KASIR A", pada: "2026-10-05T02:10:00.000Z" },
        ], penjelasan: [] },
        pegawai: [{ kode: "SALES-D", orang: "SALES-D", nama: "SALES D" }, { kode: "SALES-A", orang: "SALES-A", nama: "SALES A" }],
        ...o,
        ...(lengkap ? {} : {
            total: { laporan: "12480000.00", menungguPosting: null, pelunasan: null, setoran: "21230000.00", selisih: null, takTeralokasi: null, takTeralokasiBelumDijelaskan: null, nonKas: null, klop: null, jumlahOrang: 3 },
            orang: [A, B].map((x) => ({ ...x, pelunasan: null, pelunasanPerMetode: null, jumlahFaktur: null, selisih: null, status: null, beda: null, metodeBeda: null, pelunasanPerBank: null, dijelaskan: null, salesmanIdTakDikenal: null })),
            takTeralokasi: null, nonKas: null, penghalangTutup: null, sidik: null, segarUntukTutup: false,
        }),
    };
}
/** Hari siap ditutup: semua klop, tanpa ember. */
const SIAP = (o: Obj = {}) => hari({
    orang: [A], takTeralokasi: [], nonKas: [], penghalangTutup: { bisaDitutup: true, alasan: [] },
    total: { laporan: "12480000.00", menungguPosting: "0.00", pelunasan: "12480000.00", setoran: "12480000.00", selisih: "0.00", takTeralokasi: "0.00", takTeralokasiBelumDijelaskan: 0, nonKas: "0.00", klop: 1, jumlahOrang: 1 },
    ...o,
});

type Jawab = ReturnType<typeof json> | "putus";
type Opsi = {
    get?: (n: number, url: URL) => Jawab | Promise<Jawab>;
    setoran?: (n: number) => Jawab | Promise<Jawab>;
    jelaskan?: (n: number) => Jawab;
    tutup?: (n: number) => Jawab;
    buka?: (n: number) => Jawab;
    segarkan?: (n: number, body: Obj) => Jawab;
};
type Log = { get: string[]; setoran: { body: string; type: string }[]; jelaskan: Obj[]; tutup: Obj[]; buka: Obj[]; segarkan: Obj[] };

async function pasang(page: Page, o: Opsi = {}) {
    const log: Log = { get: [], setoran: [], jelaskan: [], tutup: [], buka: [], segarkan: [] };
    const jawab = async (r: Route, j: Jawab | Promise<Jawab>) => { const x = await j; return x === "putus" ? r.abort("connectionreset") : r.fulfill(x); };
    await page.route((u) => u.pathname === "/api/kasir", (r) => {
        const url = new URL(r.request().url());
        log.get.push(url.search);
        if (url.searchParams.get("orang") !== null) {
            return r.fulfill(json({ ...hari(), rincian: { orang: url.searchParams.get("orang"), pelunasan: [
                { pelunasanId: 301, nomor: "SR/2610/0127", metode: "CASH_OTHER", chequeAmount: "2400000.00", bagian: "2400000.00",
                    faktur: [{ fakturId: 9001, nomorFaktur: "INV/2610/KN01355", invoicePayment: "2400000.00" }] },
            ] } }));
        }
        return jawab(r, o.get ? o.get(log.get.filter((s) => !s.includes("orang=")).length, url) : json(hari()));
    });
    await page.route((u) => u.pathname === "/api/kasir/setoran", (r) => {
        log.setoran.push({ body: r.request().postData() ?? "", type: r.request().headers()["content-type"] ?? "" });
        return jawab(r, o.setoran ? o.setoran(log.setoran.length) : json({ ok: true, orang: "SALES-D", revisi: [{ kode: "SALES-D", revisi: 1 }], buktiUrl: null }));
    });
    await page.route((u) => u.pathname === "/api/kasir/jelaskan", (r) => {
        log.jelaskan.push(r.request().postDataJSON() as Obj);
        return jawab(r, o.jelaskan ? o.jelaskan(log.jelaskan.length) : json({ ok: true, id: 1 }));
    });
    await page.route((u) => u.pathname === "/api/kasir/tutup", (r) => {
        log.tutup.push(r.request().postDataJSON() as Obj);
        return jawab(r, o.tutup ? o.tutup(log.tutup.length) : json({ ok: true, event: { id: 1, pada: new Date().toISOString() } }));
    });
    await page.route((u) => u.pathname === "/api/kasir/buka", (r) => {
        log.buka.push(r.request().postDataJSON() as Obj);
        return jawab(r, o.buka ? o.buka(log.buka.length) : json({ ok: true, kunciBerikutnya: jamLagi(6) }));
    });
    await page.route((u) => u.pathname === "/api/kasir/segarkan", (r) => {
        const body = r.request().postDataJSON() as Obj;
        log.segarkan.push(body);
        return jawab(r, o.segarkan ? o.segarkan(log.segarkan.length, body) : json({ ok: true, status: BACA_LENGKAP() }));
    });
    return log;
}

/** Buang kunci izin dari payload RSC halaman /kasir (hanya di tes). */
async function tanpaIzin(page: Page, buang: string[]) {
    await page.route((u) => u.pathname === "/kasir", async (route) => {
        const res = await route.fetch();
        const headers = { ...res.headers() };
        delete headers["content-length"];
        delete headers["content-encoding"];
        const body = (await res.text()).replace(/permKeys(\\?)":\[([^\]]*)\]/g, (_, e: string, isi: string) =>
            `permKeys${e}":[${isi.split(",").filter((k) => !buang.some((x) => k.includes(`"${x}`))).join(",")}]`);
        return route.fulfill({ status: res.status(), headers, body });
    });
}

/** Ganti cap waktu server halaman /kasir (prop jamServerMs di payload RSC; hanya di tes) supaya "hari ini" klien = jam server palsu. */
async function jamServer(page: Page, ms: number) {
    await page.route((u) => u.pathname === "/kasir", async (route) => {
        const res = await route.fetch();
        const headers = { ...res.headers() };
        delete headers["content-length"];
        delete headers["content-encoding"];
        return route.fulfill({ status: res.status(), headers, body: (await res.text()).replace(/(jamServerMs\\?":)\d+/g, `$1${ms}`) });
    });
}

const main = (page: Page) => page.locator("main");
const footer = (page: Page) => page.locator(".fi-ftb");
const kpi = (page: Page, label: string) => main(page).getByRole("group", { name: label, exact: true });
async function noOverflow(page: Page) {
    expect(await page.evaluate(() => { const m = document.querySelector("main"); return document.documentElement.scrollWidth <= document.documentElement.clientWidth && (!m || m.scrollWidth <= m.clientWidth + 1); })).toBe(true);
}
const PNG = { name: "bukti.png", mimeType: "image/png", buffer: Buffer.from("89504e470d0a1a0a0000000d49484452", "hex") };

test.use({ launchOptions: { args: ["--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights"] } });
test.beforeEach(async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
    page.on("dialog", (d) => { throw new Error(`window.${d.type()} masih dipakai: ${d.message()}`); });
});

test("Default: KPI, daftar orang (Tanpa salesman terlihat), tak teralokasi, non-kas, rincian orang dengan aturan Rp 100, faktur, revisi", async ({ page }) => {
    const log = await pasang(page);
    await page.goto("/kasir", NAV);
    const m = main(page);
    await expect(m.getByRole("heading", { name: "Kasir dan Incaso", level: 1 })).toBeVisible(NAV);
    await expect(m.locator(".fi-page-head")).toContainText("Terbuka sampai");
    await expect(m.locator(".fi-page-head")).toContainText("Lengkap");
    await expect(m.locator(".fi-page-head")).toContainText("akun sinkron ADMIN SINKRON");
    await expect(kpi(page, "Pelunasan Incaso")).toContainText("Rp 25.480.050");
    await expect(kpi(page, "Cocok")).toContainText("1 dari 4");
    await expect(kpi(page, "Tak teralokasi")).toContainText("1 belum dijelaskan");
    const daftar = m.getByRole("list", { name: "Daftar orang" });
    await expect(daftar.getByRole("button")).toHaveCount(4);
    await expect(daftar.getByRole("button", { name: /SALES-B · SALES B/ })).toContainText("Selisih");
    await expect(daftar.getByRole("button", { name: /SALES-C/ })).toContainText("Belum setor");
    await expect(daftar.getByRole("button", { name: /Tanpa salesman/ })).toBeVisible();
    await expect(m.getByRole("list", { name: "Uang tak teralokasi" })).toContainText("Lebih bayar");
    await expect(m.getByRole("list", { name: "Pelunasan non-kas" })).toContainText("SR/2610/0300");
    // Tutup terhalang: alasan TERLIHAT di kaki, tanpa nama kunci mentah.
    await expect(page.getByRole("button", { name: "Tutup hari…" })).toBeDisabled();
    await expect(footer(page)).toContainText("2 hal belum dijelaskan: Selisih SALES-B");
    await expect(footer(page)).not.toContainText("kasir.");
    await page.screenshot({ path: `${process.env.PW_SHOT ?? "test-results"}/fiori-kasir-1-default.png`, fullPage: true });

    await daftar.getByRole("button", { name: /SALES-B/ }).click();
    const d = m.getByRole("region", { name: "Rincian orang" });
    await expect(d).toContainText("Berbeda Rp 400.050.");
    const tabel = d.getByRole("table", { name: "Sales, Kasir, dan Incaso per metode" });
    await expect(tabel.getByRole("row", { name: /^Tunai/ })).toHaveText(/Tunai\s*(—|-)\s*8\.750\.000\s*9\.150\.050/);
    await expect(d.getByRole("list", { name: "Rincian faktur" })).toContainText("INV/2610/KN01355", NAV);
    expect(log.get.some((s) => s.includes("orang=SALES-B"))).toBe(true);
    await expect(d).toContainText("Revisi 1: Tunai Rp 8.750.000");
    await expect(d.getByRole("button", { name: "Tambah setoran…" })).toBeEnabled();
    await expect(d.getByRole("list", { name: "Setoran diterima" }).getByRole("button", { name: "Koreksi…" })).toBeEnabled();
    await expect(d.getByRole("button", { name: "Jelaskan…" })).toBeEnabled();
    await daftar.getByRole("button", { name: /Tanpa salesman/ }).click();
    await expect(d.getByRole("button", { name: /setoran…|Koreksi…/ })).toHaveCount(0);
    await expect(d).toContainText("Setoran tidak bisa dicatat untuk Tanpa salesman");
});

test("Memuat lalu Kosong: belum ada pelunasan Incaso, Setoran… tetap bisa", async ({ page }) => {
    let lepas: () => void = () => {};
    const tahan = new Promise<void>((r) => { lepas = r; });
    await pasang(page, { get: async () => { await tahan; return json(SIAP({ orang: [], penghalangTutup: { bisaDitutup: true, alasan: [] },
        total: { laporan: "0.00", menungguPosting: "0.00", pelunasan: "0.00", setoran: "0.00", selisih: "0.00", takTeralokasi: "0.00", takTeralokasiBelumDijelaskan: 0, nonKas: "0.00", klop: 0, jumlahOrang: 0 } })); } });
    await page.goto("/kasir", NAV);
    await expect(main(page).getByText("Membaca pelunasan Accurate dan setoran Kasir")).toBeAttached(NAV);
    await page.screenshot({ path: `${process.env.PW_SHOT ?? "test-results"}/fiori-kasir-2-memuat.png`, fullPage: true });
    lepas();
    await expect(main(page).getByText(/Belum ada pelunasan Incaso untuk/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Setoran…" })).toBeEnabled();
    await page.screenshot({ path: `${process.env.PW_SHOT ?? "test-results"}/fiori-kasir-3-kosong.png`, fullPage: true });
});

test("Galat: GET 500 = galat (bukan kosong) + Coba lagi; Incaso belum terbaca = 'belum terbaca' bukan Rp 0, Tutup terhalang, setoran tetap bisa", async ({ page }) => {
    // Mode dev (StrictMode) memanggil GET dua kali saat pasang: gagal sampai tes menekan Coba lagi.
    let gagal = true;
    await pasang(page, { get: () => gagal ? json({ ok: false, kode: "GALAT_INTERNAL", error: "Gagal memuat hari Kasir." }, 500)
        : json(hari({ baca: null, incaso: { lengkap: false, sebab: "SESI_SINKRON", pesan: "Login Accurate untuk akun sinkron sudah habis. Minta Admin login ulang di halaman Sesi Accurate, lalu pilih database" } })) });
    await page.goto("/kasir", NAV);
    const m = main(page);
    await expect(m.getByRole("alert").filter({ hasText: "Data Kasir belum bisa ditampilkan" })).toContainText("Gagal memuat hari Kasir.", NAV);
    await expect(m.getByText("Belum ada setoran tercatat")).toHaveCount(0);
    gagal = false;
    await m.getByRole("button", { name: "Coba lagi" }).click();
    await expect(m.getByText("Angka Incaso belum terbaca.")).toBeVisible();
    await expect(m.getByRole("alert").filter({ hasText: "Angka Incaso belum terbaca." })).toContainText("Login Accurate untuk akun sinkron sudah habis");
    for (const label of ["Pelunasan Incaso", "Selisih", "Cocok", "Tak teralokasi", "Non-kas"]) {
        await expect(kpi(page, label)).toContainText("belum terbaca · bukan nol");
        await expect(kpi(page, label)).not.toContainText("Rp 0");
    }
    await expect(m.getByRole("list", { name: "Daftar orang" })).toContainText("Incaso belum terbaca");
    await expect(page.getByRole("button", { name: "Tutup hari…" })).toBeDisabled();
    await expect(footer(page)).toContainText("Accurate belum tersambung");
    await expect(page.getByRole("button", { name: "Setoran…" })).toBeEnabled();
    await page.screenshot({ path: `${process.env.PW_SHOT ?? "test-results"}/fiori-kasir-4-galat-incaso.png`, fullPage: true });
});

test("Setoran: Form Kasir / bukti transfer / Giro BG + jatuh tempo wajib; 'Rp 1.250.000' terkirim '1250000' (multipart); klik ganda = satu POST; Draf; Sukses", async ({ page }) => {
    const log = await pasang(page, { setoran: async () => { await new Promise((r) => setTimeout(r, 800)); return json({ ok: true, orang: "SALES-D", revisi: [{ kode: "SALES-D", revisi: 1 }], buktiUrl: "/api/kasir/bukti?id=20" }); } });
    await page.goto("/kasir", NAV);
    await page.getByRole("button", { name: "Setoran…" }).click(NAV);
    const dlg = page.getByRole("dialog");
    const simpan = dlg.getByRole("button", { name: "Simpan setoran" });
    await expect(simpan).toBeDisabled();
    await expect(dlg).toContainText("Pilih pegawai dulu");
    await dlg.getByLabel("Pegawai").selectOption("SALES-D");
    await dlg.getByLabel("Tunai").fill("Rp 1.250.000");
    await expect(dlg).toContainText("Draf belum disimpan");
    await expect(dlg).toContainText("Isi Nomor Form Kasir (wajib bila setoran lebih dari 0)");
    await expect(simpan).toBeDisabled();
    await dlg.getByLabel("Nomor Form Kasir").fill("FK-0415");
    await expect(simpan).toBeEnabled();
    await dlg.getByLabel("Transfer").fill("500.000,50");
    await expect(dlg).toContainText("Pilih bank penerima Transfer");
    await dlg.getByLabel("Bank penerima").selectOption("Permata");
    await expect(dlg).toContainText("Unggah bukti transfer (foto/PDF); wajib untuk setoran Transfer");
    await expect(simpan).toBeDisabled();
    await dlg.getByLabel("Bukti transfer").setInputFiles(PNG);
    await expect(simpan).toBeEnabled();
    await dlg.getByLabel("Giro").fill("100.000");
    await expect(dlg).toContainText("Isi nomor BG (wajib untuk setoran Giro)");
    await dlg.getByLabel("Nomor BG").fill("BG-0001");
    await expect(dlg).toContainText("Isi tanggal jatuh tempo Giro");
    await dlg.getByLabel("Jatuh tempo Giro").fill("2000-01-01");
    await expect(dlg).toContainText(/Jatuh tempo Giro harus antara \d{2}\/\d{2}\/\d{4} dan \d{2}\/\d{2}\/\d{4}/);
    const tgl = await page.getByLabel("Tanggal").inputValue();
    await dlg.getByLabel("Jatuh tempo Giro").fill(tgl);
    await dlg.getByLabel("Tunai").fill("1.250.000,555");
    await expect(dlg).toContainText("Maksimal 2 angka di belakang koma.");
    await dlg.getByLabel("Tunai").fill("Rp 1.250.000");
    await expect(dlg).toContainText("Total setoran");
    await expect(dlg).toContainText("Rp 1.850.000,5");
    await expect(simpan).toBeEnabled();
    await page.screenshot({ path: `${process.env.PW_SHOT ?? "test-results"}/fiori-kasir-5-draf-setoran.png`, fullPage: true });
    const nGet = log.get.length;
    await simpan.dblclick();
    await expect(dlg).toBeHidden();
    expect(log.setoran).toHaveLength(1);
    const kiriman = log.setoran[0];
    expect(kiriman.type).toContain("multipart/form-data");
    expect(kiriman.body).toContain('"tunai":"1250000"');
    expect(kiriman.body).toContain('"transfer":"500000.5"');
    expect(kiriman.body).toContain('"giro":"100000"');
    expect(kiriman.body).toContain('"bank":"Permata"');
    expect(kiriman.body).not.toContain('"ganti"');
    expect(kiriman.body).toContain('"noFormKasir":"FK-0415"');
    expect(kiriman.body).toContain('"giroNomor":"BG-0001"');
    expect(kiriman.body).toContain(`"giroJatuhTempo":"${tgl}"`);
    expect(kiriman.body).toContain('"dasar":[]');
    expect(kiriman.body).toContain('filename="bukti.png"');
    await expect(main(page).getByRole("status").filter({ hasText: "Setoran SALES-D · SALES D tersimpan (revisi 1)." })).toBeVisible();
    await expect.poll(() => log.get.length).toBeGreaterThan(nGet);
    await page.screenshot({ path: `${process.env.PW_SHOT ?? "test-results"}/fiori-kasir-6-sukses-setoran.png`, fullPage: true });
});

test("Koreksi setoran: revisi lama tampil, dasar dikirim balik; 409 SETORAN_BERUBAH = pesan + muat ulang; transfer 0 = JSON tanpa bukti", async ({ page }) => {
    const log = await pasang(page, { setoran: () => json({ ok: false, kode: "SETORAN_BERUBAH", error: "Setoran orang ini sudah berubah.",
        keadaan: { orang: "SALES-B", dasar: [{ kode: "SALES-B", revisi: 2 }], setoranPerKode: [], setoran: setoran("9150050.00", "0.00") } }, 409) });
    await page.goto("/kasir", NAV);
    await main(page).getByRole("list", { name: "Daftar orang" }).getByRole("button", { name: /SALES-B/ }).click(NAV);
    await main(page).getByRole("region", { name: "Rincian orang" }).getByRole("button", { name: "Koreksi…" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg).toContainText("Mengoreksi setoran 05/10/2026 10.00 WITA, Rp 8.750.000.");
    await expect(dlg.getByLabel("Tunai")).toHaveValue("8.750.000");
    await expect(dlg.getByLabel("Nomor Form Kasir")).toHaveValue("FK-0411");
    await dlg.getByLabel("Tunai").fill("9.150.100");
    await expect(dlg).toContainText("Cocok");
    const nGet = log.get.length;
    await dlg.getByRole("button", { name: "Simpan setoran" }).click();
    await expect(dlg.getByRole("alert")).toContainText("Setoran orang ini sudah berubah. Setoran ini belum tercatat. Data dimuat ulang");
    expect(log.setoran[0].type).toContain("application/json");
    const isi = JSON.parse(log.setoran[0].body) as Obj;
    expect(isi).toMatchObject({ orang: "SALES-B", tunai: "9150100", transfer: "0", giro: "0", ganti: "k-b", dasar: [{ kode: "SALES-B", revisi: 1 }] });
    expect(isi).not.toHaveProperty("buktiLama");
    await expect.poll(() => log.get.length).toBeGreaterThan(nGet);
});

for (const milikSendiri of [true, false]) test(`Tidak pasti: koneksi putus = 'belum pasti', TANPA ulang otomatis; muat ulang lalu cari nomor kiriman (${milikSendiri ? "ada = tersimpan" : "nominal sama milik Kasir lain = BELUM tercatat"})`, async ({ page }) => {
    let tersimpan = false;
    const log = await pasang(page, {
        setoran: () => { tersimpan = true; return "putus"; },
        get: () => {
            if (!tersimpan) return json(hari());
            const C2 = { ...C, setoran: setoran("3600000.00", "0.00"), dasar: [{ kode: "SALES-C", revisi: 1 }], setoranPerKode: [{ kode: "SALES-C", revisi: 1, ...setoran("3600000.00", "0.00") }], status: "klop", selisih: "0.00",
                kejadian: [kejadian(milikSendiri ? String((JSON.parse(log.setoran[0].body) as Obj).kiriman) : "kiriman-kasir-lain", 31, setoran("3600000.00", "0.00"))] };
            return json(hari({ orang: [A, B, C2, TANPA] }));
        },
    });
    await page.goto("/kasir", NAV);
    await main(page).getByRole("list", { name: "Daftar orang" }).getByRole("button", { name: /SALES-C/ }).click(NAV);
    await main(page).getByRole("region", { name: "Rincian orang" }).getByRole("button", { name: "Catat setoran…" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Tunai").fill("3.600.000");
    await dlg.getByLabel("Nomor Form Kasir").fill("FK-0412");
    await dlg.getByRole("button", { name: "Simpan setoran" }).click();
    await expect(dlg).toBeHidden();
    const strip = main(page).getByRole("status").filter({ hasText: "belum pasti" });
    await expect(strip).toContainText("Hasil setoran SALES-C · SALES C belum pasti.");
    await expect(strip).toContainText("Jangan catat ulang dulu");
    await expect(strip).toContainText(milikSendiri ? "Tersimpan: setoran SALES-C · SALES C yang Anda kirim sudah tercatat. Jangan catat lagi."
        : "setoran Anda belum tercatat. Periksa daftar Setoran diterima");
    await page.waitForTimeout(1500);
    expect(log.setoran).toHaveLength(1);
    await page.screenshot({ path: `${process.env.PW_SHOT ?? "test-results"}/fiori-kasir-7-tidak-pasti.png`, fullPage: true });
});

test("Tutup basi: segarkan berjeda ≥ 6 dtk (page.clock) dengan 'Membaca n/N', lalu dialog Tutup → POST sidik → toast", async ({ page }) => {
    await page.clock.install({ time: new Date() });
    let segar = false;
    const log = await pasang(page, {
        get: () => json(SIAP({ segarUntukTutup: segar, sidik: segar ? "sidik-2" : "sidik-1", baca: BACA_LENGKAP({ lengkapPada: segar ? menitLalu(0) : menitLalu(20) }) })),
        segarkan: (n) => {
            if (n === 1) return json({ ok: true, status: BACA_LENGKAP({ status: "sebagian", jumlahDaftar: 9, sisaDetail: 4, lengkapPada: menitLalu(20) }) });
            segar = true;
            return json({ ok: true, status: BACA_LENGKAP() });
        },
    });
    await page.goto("/kasir", NAV);
    const tutup = page.getByRole("button", { name: "Tutup hari…" });
    await expect(tutup).toBeEnabled(NAV);
    await tutup.click();
    await expect(main(page).getByText(/Membaca 5\/9 · percobaan 1 dari 20/)).toBeVisible();
    await page.waitForTimeout(1500);
    expect(log.segarkan).toHaveLength(1);
    expect(log.segarkan[0]).toEqual({ tanggal: await page.getByLabel("Tanggal").inputValue() });
    await page.screenshot({ path: `${process.env.PW_SHOT ?? "test-results"}/fiori-kasir-8-segarkan-berjeda.png`, fullPage: true });
    await page.clock.runFor(6_100);
    const dlg = page.getByRole("dialog");
    await expect(dlg).toContainText("Tutup hari", NAV);
    expect(log.segarkan).toHaveLength(2);
    await expect(dlg).toContainText("1 dari 1 orang");
    await expect(dlg).toContainText("Pelunasan dibaca lengkap");
    await dlg.getByRole("button", { name: "Tutup hari", exact: true }).click();
    await expect(dlg).toBeHidden();
    expect(log.tutup).toEqual([{ tanggal: log.segarkan[0].tanggal, sidik: "sidik-2" }]);
    await expect(main(page).getByRole("status").filter({ hasText: /^Hari .* ditutup\.$/ })).toBeVisible();
});

test("Segarkan: SEDANG_DIBACA diulang berjeda + Batal; 502 BACA_GAGAL = jawaban PASTI (bukan 'belum pasti')", async ({ page }) => {
    await page.clock.install({ time: new Date() });
    const log = await pasang(page, {
        segarkan: (n) => n === 1 ? json({ ok: false, kode: "SEDANG_DIBACA", error: "Pelunasan tanggal ini sedang dibaca. Coba lagi sebentar.", status: BACA_LENGKAP({ status: "berjalan", aktif: true }) }, 409)
            : json({ ok: false, kode: "BACA_GAGAL", error: "Accurate menjawab 500 untuk list.do.", status: BACA_LENGKAP({ status: "gagal", sebab: "accurate_5xx" }) }, 502),
    });
    await page.goto("/kasir", NAV);
    await page.getByRole("button", { name: "Muat ulang pelunasan", exact: true }).click(NAV);
    await expect(main(page).getByText(/Sedang dibaca orang lain/)).toBeVisible();
    await main(page).getByRole("button", { name: "Batal" }).click();
    await page.clock.runFor(7_000);
    expect(log.segarkan).toHaveLength(1);
    await page.getByRole("button", { name: "Muat ulang pelunasan", exact: true }).click();
    await expect(main(page).getByRole("alert").filter({ hasText: "Accurate menjawab 500 untuk list.do." })).toBeVisible();
    await expect(main(page)).not.toContainText("belum pasti");
    expect(log.segarkan).toHaveLength(2);
});

test("Baca penuh saat pembaca lain sedang jalan: percobaan berikutnya tetap baca penuh", async ({ page }) => {
    await page.clock.install({ time: new Date() });
    const log = await pasang(page, {
        segarkan: (n) => n === 1 ? json({ ok: false, kode: "SEDANG_DIBACA", error: "Sedang dibaca.", status: BACA_LENGKAP({ status: "berjalan", aktif: true }) }, 409) : json({ ok: true, status: BACA_LENGKAP() }),
    });
    await page.goto("/kasir", NAV);
    await page.getByRole("button", { name: "Baca ulang semua" }).click(NAV);
    await expect(main(page).getByText(/Sedang dibaca orang lain/)).toBeVisible();
    await page.clock.runFor(7_000);
    await expect.poll(() => log.segarkan.map((x) => x.penuh)).toEqual([true, true]);
});

test("Penyegaran untuk Tutup yang selesai saat setoran sedang diisi tidak membuang isiannya", async ({ page }) => {
    let lepas!: () => void; const tahan = new Promise<void>((ok) => { lepas = ok; });
    let segar = false; // mode dev memuat halaman dua kali: jawaban mengikuti kejadian, bukan hitungan GET
    const log = await pasang(page, { get: () => json(SIAP({ segarUntukTutup: segar })) });
    await page.route((u) => u.pathname === "/api/kasir/segarkan", async (r) => { await tahan; segar = true; return r.fulfill(json({ ok: true, status: BACA_LENGKAP() })); });
    await page.goto("/kasir", NAV);
    await footer(page).getByRole("button", { name: "Tutup hari…", exact: true }).click(NAV);
    await footer(page).getByRole("button", { name: "Catat setoran…", exact: true }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Tunai").fill("1.250.000"); // diketik sebelum memilih pegawai
    const sebelum = log.get.length;
    lepas();
    await expect.poll(() => log.get.length).toBeGreaterThan(sebelum);
    await expect(main(page).getByText("Memuat ulang pelunasan sebelum Tutup hari.")).toHaveCount(0);
    await dlg.getByLabel("Pegawai").selectOption("SALES-D");
    await expect(dlg.getByLabel("Tunai")).toHaveValue("1.250.000");
});

test("Satu pelunasan dengan dua sisa tak teralokasi: tiap tombol Jelaskan membawa sisanya sendiri", async ({ page }) => {
    const log = await pasang(page, { get: () => json(hari({ takTeralokasi: [{ ...EMBER, alasan: "nominal_negatif", arah: "kredit", sisa: "-70000.00" }, EMBER] })) });
    await page.goto("/kasir", NAV);
    await main(page).getByRole("list", { name: "Uang tak teralokasi" }).getByRole("button", { name: "Jelaskan…" }).nth(1).click(NAV);
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Penjelasan").fill("Lebih bayar menunggu nota retur.");
    await dlg.getByRole("button", { name: "Simpan penjelasan" }).click();
    await expect.poll(() => log.jelaskan[0]).toMatchObject({ pelunasanId: 501, angka: { sisa: "100000.00" } });
});

const MASSAL = BACA_LENGKAP({ status: "gagal", sebab: "hapus_massal", pesan: "Penghapusan massal ditahan.", ditolak: [
    { id: 1, nomor: "SR/2610/0101", sebab: "hapus_massal", pesan: "" }, { id: 2, nomor: "SR/2610/0102", sebab: "hapus_massal", pesan: "" }] });

test("Hapus massal: nomor terlihat; pemegang Buka (OM/Admin) mengonfirmasi → POST konfirmasiHapus", async ({ page }) => {
    const log = await pasang(page, { get: () => json(hari({ baca: MASSAL, incaso: { lengkap: false, sebab: "BACA_BELUM_LENGKAP", pesan: "Pelunasan Incaso gagal dibaca. Angka Incaso belum ditampilkan (bukan nol)." } })) });
    await page.goto("/kasir", NAV);
    const strip = main(page).getByRole("status").filter({ hasText: "2 pelunasan tidak ada lagi di Accurate" });
    await expect(strip).toContainText("SR/2610/0101, SR/2610/0102", NAV);
    await expect(footer(page)).toContainText("penghapusannya menunggu konfirmasi OM/Admin");
    await strip.getByRole("button", { name: "Konfirmasi hapus…" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg).toContainText("SR/2610/0101, SR/2610/0102");
    await dlg.getByRole("button", { name: "Hapus 2 pelunasan" }).click();
    await expect.poll(() => log.segarkan.length).toBe(1);
    expect(log.segarkan[0]).toMatchObject({ konfirmasiHapus: true });
});

test("Hapus massal tanpa izin Buka: 'Minta OM/Admin mengonfirmasi', tanpa tombol; tanpa izin Catat/Tutup = nonaktif beralasan", async ({ page }) => {
    await tanpaIzin(page, ["kasir.buka", "kasir.catat", "kasir.tutup"]);
    const log = await pasang(page, { get: () => json(hari({ baca: MASSAL, incaso: { lengkap: false, sebab: "BACA_BELUM_LENGKAP", pesan: "Pelunasan Incaso gagal dibaca. Angka Incaso belum ditampilkan (bukan nol)." } })) });
    await page.goto("/kasir", NAV);
    const strip = main(page).getByRole("status").filter({ hasText: "pelunasan tidak ada lagi di Accurate" });
    await expect(strip).toContainText("Minta OM/Admin mengonfirmasi", NAV);
    await expect(strip.getByRole("button")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Baca ulang semua" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Setoran…" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Tutup hari…" })).toBeDisabled();
    await expect(footer(page)).toContainText("belum berhak menutup hari Kasir");
    // Kaki memuat satu alasan (Tutup hari); alasan setoran tampil di badan halaman (No 108).
    await expect(main(page).getByText("Catat setoran: Akun Anda belum berhak mencatat setoran")).toBeVisible();
    expect(log.segarkan).toHaveLength(0);
});

test("Pelunasan DITOLAK pembaca: nomor + 'perbaiki di Accurate', Tutup terhalang, tanpa tombol jelaskan untuknya", async ({ page }) => {
    await pasang(page, { get: () => json(hari({
        baca: BACA_LENGKAP({ status: "gagal", sebab: "bentuk", pesan: "1 pelunasan ditolak.", ditolak: [{ id: 7, nomor: "SR/2610/0777", sebab: "bentuk", pesan: "invoicePayment absen" }] }),
        incaso: { lengkap: false, sebab: "BACA_BELUM_LENGKAP", pesan: "Pelunasan Incaso gagal dibaca: 1 pelunasan ditolak. Angka Incaso belum ditampilkan (bukan nol)." } })) });
    await page.goto("/kasir", NAV);
    const strip = main(page).getByRole("alert").filter({ hasText: "pelunasan tidak bisa dibaca" });
    await expect(strip).toContainText("SR/2610/0777 (invoicePayment absen)", NAV);
    await expect(strip).toContainText("Perbaiki di Accurate; hari tidak bisa ditutup");
    await expect(strip.getByRole("button")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Tutup hari…" })).toBeDisabled();
    await expect(footer(page)).toContainText("Ada pelunasan yang tidak bisa dibaca");
});

test("Terkunci 20.00 WITA (page.clock): lewat kunciBerikutnya → muat ulang sendiri, tulis terkunci beralasan; Buka kembali (alasan ≥ 15) → terbuka", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-10-05T11:59:00Z") }); // 19.59 WITA
    let terbuka = false;
    // Tanggal bawaan = hari ini menurut jam SERVER; tes memilih 5 Okt (jam peramban dipalsukan). Hitungan GET hanya untuk 5 Okt.
    let n5 = 0;
    const log = await pasang(page, {
        get: (_n, url) => url.searchParams.get("tanggal") !== "2026-10-05" ? json(hari()) : ++n5 === 1 ? json(hari({ hari: { terkunci: false, sebab: null, kunciBerikutnya: "2026-10-05T12:00:00.000Z", bolehDiubah: true, hariKerja: true, berubahSejakDitutup: false, event: [] } }))
            : json(hari({ hari: terbuka
                ? { terkunci: false, sebab: null, kunciBerikutnya: "2026-10-06T12:00:00.000Z", bolehDiubah: true, hariKerja: true, berubahSejakDitutup: false,
                    event: [{ id: 1, jenis: "kunci", alasan: null, oleh: "Sistem", pada: "2026-10-05T12:00:05.000Z" }, { id: 2, jenis: "buka", alasan: "Setoran SALES-C datang terlambat", oleh: "OM A", pada: "2026-10-05T12:05:00.000Z" }] }
                : { terkunci: true, sebab: "kunci", kunciBerikutnya: null, bolehDiubah: false, hariKerja: true, berubahSejakDitutup: false,
                    event: [{ id: 1, jenis: "kunci", alasan: null, oleh: "Sistem", pada: "2026-10-05T12:00:05.000Z" }] } })),
        buka: () => { terbuka = true; return json({ ok: true, kunciBerikutnya: "2026-10-06T12:00:00.000Z" }); },
    });
    await page.goto("/kasir", NAV);
    await expect(page.getByRole("button", { name: "Setoran…" })).toBeEnabled(NAV);
    await page.getByLabel("Tanggal").fill("2026-10-05");
    await expect(main(page).locator(".fi-page-head")).toContainText("Terbuka sampai 05/10/2026 20.00 WITA");
    await expect(page.getByRole("button", { name: "Setoran…" })).toBeEnabled();
    await page.clock.runFor(62_000);
    await expect(main(page).locator(".fi-page-head")).toContainText("Terkunci otomatis 20.00 WITA");
    expect(n5).toBeGreaterThanOrEqual(2);
    await expect(page.getByRole("button", { name: "Setoran…" })).toBeDisabled();
    await expect(footer(page)).toContainText("Hari terkunci otomatis 20.00 WITA");
    await page.screenshot({ path: `${process.env.PW_SHOT ?? "test-results"}/fiori-kasir-9-terkunci.png`, fullPage: true });
    await page.getByRole("button", { name: "Buka kembali…" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Alasan membuka").fill("terlambat");
    await expect(dlg.getByRole("button", { name: "Buka kembali" })).toBeDisabled();
    await expect(dlg).toContainText("Alasan minimal 15 karakter");
    await dlg.getByLabel("Alasan membuka").fill("Setoran SALES-C datang terlambat");
    await dlg.getByRole("button", { name: "Buka kembali" }).click();
    await expect(dlg).toBeHidden();
    expect(log.buka).toEqual([{ tanggal: "2026-10-05", alasan: "Setoran SALES-C datang terlambat" }]);
    await expect(main(page).locator(".fi-page-head")).toContainText("Dibuka kembali oleh OM A: Setoran SALES-C datang terlambat");
    await expect(page.getByRole("button", { name: "Setoran…" })).toBeEnabled();
});

test("Jelaskan selisih: minimal 15 + tindak lanjut; 409 ANGKA_BERUBAH = pesan + muat ulang; berikutnya tersimpan", async ({ page }) => {
    const log = await pasang(page, { jelaskan: (n) => n === 1 ? json({ ok: false, kode: "ANGKA_BERUBAH", error: "Angka berubah.", keadaan: { angka: { pelunasan: "9150050.00", setoran: "9000000.00" }, status: "selisih" } }, 409) : json({ ok: true, id: 5 }) });
    await page.goto("/kasir", NAV);
    await main(page).getByRole("list", { name: "Daftar orang" }).getByRole("button", { name: /SALES-B/ }).click(NAV);
    await main(page).getByRole("region", { name: "Rincian orang" }).getByRole("button", { name: "Jelaskan…" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg).toContainText("Jelaskan selisih SALES-B · SALES B · −Rp 400.050");
    const simpan = dlg.getByRole("button", { name: "Simpan penjelasan" });
    await dlg.getByLabel("Penjelasan").fill("uang kurang");
    await expect(dlg).toContainText("Penjelasan minimal 15 karakter");
    await dlg.getByLabel("Penjelasan").fill("Salesman setor susulan besok pagi");
    await expect(dlg).toContainText("Pilih tindak lanjut");
    await expect(simpan).toBeDisabled();
    await dlg.getByLabel("Tindak lanjut").selectOption("setor_susulan");
    const nGet = log.get.length;
    await simpan.click();
    await expect(dlg.getByRole("alert")).toContainText("Angka berubah. Angka sudah berubah sejak dimuat");
    await expect.poll(() => log.get.length).toBeGreaterThan(nGet);
    expect(log.jelaskan[0]).toEqual({ tanggal: log.jelaskan[0].tanggal, jenis: "selisih", orang: "SALES-B", angka: { pelunasan: "9150050.00", setoran: "8750000.00", laporan: null },
        penjelasan: "Salesman setor susulan besok pagi", tindakLanjut: "setor_susulan" });
    await simpan.click();
    await expect(dlg).toBeHidden();
    await expect(main(page).getByRole("status").filter({ hasText: "Penjelasan selisih SALES-B · SALES B tersimpan." })).toBeVisible();
});

test("Ponsel 390 px: satu kolom, tanpa gulir menyamping, detail + Kembali, kaki Setoran…/Tutup hari…", async ({ page }) => {
    await pasang(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/kasir", NAV);
    await expect(main(page).getByRole("list", { name: "Daftar orang" })).toBeVisible(NAV);
    await noOverflow(page);
    await expect(page.getByRole("button", { name: "Setoran…" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Tutup hari…" })).toBeVisible();
    await page.screenshot({ path: `${process.env.PW_SHOT ?? "test-results"}/fiori-kasir-10-ponsel.png`, fullPage: true });
    await main(page).getByRole("list", { name: "Daftar orang" }).getByRole("button", { name: /SALES-B/ }).click();
    await expect(main(page).getByRole("button", { name: "Kembali ke daftar" })).toBeVisible();
    await expect(main(page).getByRole("list", { name: "Rincian faktur" })).toBeVisible(NAV);
    await noOverflow(page);
    await page.screenshot({ path: `${process.env.PW_SHOT ?? "test-results"}/fiori-kasir-11-ponsel-detail.png`, fullPage: true });
    await main(page).getByRole("button", { name: "Kembali ke daftar" }).click();
    await expect(main(page).getByRole("list", { name: "Daftar orang" })).toBeVisible();
});

// ── Putaran 2 (tinjauan B 15 Okt): S-1 kaki, S-2 bukti tersembunyi, S-3 jam miring, R-8 celah uji ─────────────────────────────

test("Kaki: Incaso belum terbaca = bukan 'Cocok 0 … siap ditutup'; lengkap tapi lama = 'akan dimuat ulang dulu'", async ({ page }) => {
    let lengkap = false;
    await pasang(page, { get: () => lengkap
        ? json(SIAP({ segarUntukTutup: false, baca: BACA_LENGKAP({ lengkapPada: menitLalu(20) }) }))
        : json(hari({ baca: BACA_LENGKAP({ status: "sebagian", jumlahDaftar: 9, sisaDetail: 4 }), incaso: { lengkap: false, sebab: "BACA_BELUM_LENGKAP", pesan: "Pelunasan Incaso baru terbaca sebagian (5/9). Angka Incaso belum ditampilkan (bukan nol)." } })) });
    await page.goto("/kasir", NAV);
    await expect(footer(page)).toContainText("Angka Incaso belum terbaca; Tutup hari… memuat ulang pelunasan dulu.", NAV);
    await expect(footer(page)).not.toContainText("siap ditutup");
    await expect(footer(page)).not.toContainText("Cocok 0");
    await expect(page.getByRole("button", { name: "Tutup hari…" })).toBeEnabled();
    lengkap = true;
    await page.reload();
    await expect(footer(page)).toContainText("Cocok 1 dari 1 · pelunasan akan dimuat ulang dulu sebelum ditutup", NAV);
});

test("Setoran: galat bukti dari kolom Transfer yang dikosongkan tidak mengunci Simpan; berkas tidak dikirim", async ({ page }) => {
    const log = await pasang(page);
    await page.goto("/kasir", NAV);
    await footer(page).getByRole("button", { name: "Catat setoran…", exact: true }).click(NAV);
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Pegawai").selectOption("SALES-D");
    await dlg.getByLabel("Transfer", { exact: true }).fill("500.000");
    await dlg.getByLabel("Bukti transfer").setInputFiles({ name: "bukti.heic", mimeType: "image/heic", buffer: Buffer.from("00", "hex") });
    await expect(dlg).toContainText("Bukti harus foto JPG/PNG atau PDF.");
    await dlg.getByLabel("Transfer", { exact: true }).fill("");
    await dlg.getByLabel("Tunai").fill("500.000");
    await dlg.getByLabel("Nomor Form Kasir").fill("FK-0420");
    await expect(dlg.getByLabel("Bukti transfer")).toHaveCount(0);
    await dlg.getByRole("button", { name: "Simpan setoran" }).click();
    await expect(dlg).toBeHidden();
    expect(log.setoran[0].type).toContain("application/json");
    expect(JSON.parse(log.setoran[0].body)).toMatchObject({ tunai: "500000", transfer: "0" });
});

test("Jam peramban 6 menit lebih cepat dari server (page.clock): tulis TIDAK terkunci sebelum 20.00 server; terkunci sesudahnya", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-10-05T11:56:00Z") }); // peramban 19.56 WITA
    let terkunci = false;
    let nGet = 0;
    await pasang(page, { get: (_n, url) => {
        if (url.searchParams.get("tanggal") !== "2026-10-05") return json(hari());
        nGet += 1;
        // server 19.50 (GET pertama) / 19.55 (sesudahnya) / 20.00.02 (terkunci)
        return json(hari({ sekarang: terkunci ? "2026-10-05T12:00:02.000Z" : nGet === 1 ? "2026-10-05T11:50:00.000Z" : "2026-10-05T11:55:00.000Z",
            hari: terkunci ? { terkunci: true, sebab: "kunci", kunciBerikutnya: null, bolehDiubah: false, hariKerja: true, berubahSejakDitutup: false, event: [] }
                : { terkunci: false, sebab: null, kunciBerikutnya: "2026-10-05T12:00:00.000Z", bolehDiubah: true, hariKerja: true, berubahSejakDitutup: false, event: [] } }));
    } });
    await page.goto("/kasir", NAV);
    await expect(footer(page).getByRole("button", { name: "Catat setoran…", exact: true })).toBeEnabled(NAV);
    await page.getByLabel("Tanggal").fill("2026-10-05");
    await expect(main(page).locator(".fi-page-head")).toContainText("Terbuka sampai 05/10/2026 20.00 WITA");
    await page.clock.runFor(5 * 60_000); // peramban 20.01, server 19.55
    await expect(footer(page).getByRole("button", { name: "Catat setoran…", exact: true })).toBeEnabled();
    await expect(footer(page)).not.toContainText("lewat pukul 20.00 WITA");
    await page.waitForTimeout(1_000);
    expect(nGet).toBe(1); // timer dari jam SERVER: belum berbunyi, tidak ada muat ulang dini
    terkunci = true;
    await page.clock.runFor(5 * 60_000 + 2_000); // server lewat 20.00
    await expect(main(page).locator(".fi-page-head")).toContainText("Terkunci otomatis 20.00 WITA");
    await expect(footer(page).getByRole("button", { name: "Catat setoran…", exact: true })).toBeDisabled();
});

test("Belum pasti: 504 JSON tanpa kode dan 502 TIDAK_PASTI = belum pasti (bukan ditolak); tulis terkunci selama pemeriksaan", async ({ page }) => {
    let lepas: () => void = () => {};
    let tahan: Promise<void> | null = null;
    const log = await pasang(page, {
        setoran: (n) => n === 1 ? json({ ok: false, error: "Gateway timeout" }, 504) : json({ ok: false, kode: "TIDAK_PASTI", error: "Hasil belum pasti." }, 502),
        get: async () => { if (tahan) await tahan; return json(hari()); },
    });
    await page.goto("/kasir", NAV);
    for (const n of [1, 2]) {
        await main(page).getByRole("list", { name: "Daftar orang" }).getByRole("button", { name: /SALES-C/ }).click(NAV);
        await main(page).getByRole("region", { name: "Rincian orang" }).getByRole("button", { name: "Catat setoran…" }).click();
        const dlg = page.getByRole("dialog");
        await dlg.getByLabel("Tunai").fill("3.600.000");
        await dlg.getByLabel("Nomor Form Kasir").fill(`FK-04${n}`);
        tahan = new Promise<void>((r) => { lepas = r; });
        await dlg.getByRole("button", { name: "Simpan setoran" }).click();
        await expect(dlg).toBeHidden();
        const strip = main(page).getByRole("status").filter({ hasText: "belum pasti" });
        await expect(strip).toContainText("Memuat ulang untuk memeriksa…");
        await expect(footer(page).getByRole("button", { name: "Catat setoran…", exact: true })).toBeDisabled();
        await expect(footer(page)).toContainText("Hasil penyimpanan sebelumnya belum pasti");
        lepas(); tahan = null;
        await expect(strip).toContainText("Belum tersimpan: revisi setoran SALES-C · SALES C masih sama");
        await expect(footer(page).getByRole("button", { name: "Catat setoran…", exact: true })).toBeEnabled();
        await strip.getByRole("button", { name: "Tutup pesan" }).click();
    }
    expect(log.setoran).toHaveLength(2);
});

test("Belum pasti dan pemeriksaannya gagal: strip tidak bisa ditutup, setoran tetap terkunci sampai Periksa lagi berhasil", async ({ page }) => {
    let putus = false; // hanya GET pertama sesudah setoran yang putus
    await pasang(page, { setoran: () => { putus = true; return "putus"; }, get: () => { const p = putus; putus = false; return p ? "putus" : json(hari()); } });
    await page.goto("/kasir", NAV);
    await main(page).getByRole("list", { name: "Daftar orang" }).getByRole("button", { name: /SALES-C/ }).click(NAV);
    await main(page).getByRole("region", { name: "Rincian orang" }).getByRole("button", { name: "Catat setoran…" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Tunai").fill("3.600.000");
    await dlg.getByLabel("Nomor Form Kasir").fill("FK-0499");
    await dlg.getByRole("button", { name: "Simpan setoran" }).click();
    const strip = main(page).getByRole("status").filter({ hasText: "belum pasti" });
    await expect(strip).toContainText("belum bisa dimuat ulang untuk memeriksa");
    await expect(strip.getByRole("button", { name: "Tutup pesan" })).toHaveCount(0);
    await expect(footer(page).getByRole("button", { name: "Catat setoran…", exact: true })).toBeDisabled();
    await strip.getByRole("button", { name: "Periksa lagi" }).click();
    await expect(strip).toContainText("Belum tersimpan");
    await expect(footer(page).getByRole("button", { name: "Catat setoran…", exact: true })).toBeEnabled();
});

test("Bukti lama: transfer berbeda wajib unggah; transfer sama = JSON buktiLama:true", async ({ page }) => {
    const log = await pasang(page);
    await page.goto("/kasir", NAV);
    await main(page).getByRole("list", { name: "Daftar orang" }).getByRole("button", { name: /SALES-A/ }).click(NAV);
    await main(page).getByRole("region", { name: "Rincian orang" }).getByRole("button", { name: "Koreksi…" }).click();
    const dlg = page.getByRole("dialog");
    const simpan = dlg.getByRole("button", { name: "Simpan setoran" });
    await dlg.getByLabel("Transfer", { exact: true }).fill("8.000.000,01");
    await expect(dlg).toContainText("Unggah bukti transfer (foto/PDF); wajib untuk setoran Transfer");
    await expect(simpan).toBeDisabled();
    await dlg.getByLabel("Transfer", { exact: true }).fill("Rp 8.000.000,00");
    await expect(dlg).toContainText("Bukti sebelumnya dipakai lagi");
    await simpan.click();
    await expect(dlg).toBeHidden();
    expect(log.setoran[0].type).toContain("application/json");
    expect(JSON.parse(log.setoran[0].body)).toMatchObject({ orang: "SALES-A", transfer: "8000000", bank: "Maybank", ganti: "k-a", buktiLama: true, noFormKasir: "FK-0410", dasar: [{ kode: "SALES-A", revisi: 1 }] });
});

test("Form Kasir wajib juga untuk setoran Transfer saja dan Giro saja", async ({ page }) => {
    await pasang(page);
    await page.goto("/kasir", NAV);
    await footer(page).getByRole("button", { name: "Catat setoran…", exact: true }).click(NAV);
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Pegawai").selectOption("SALES-D");
    await dlg.getByLabel("Transfer", { exact: true }).fill("100.000");
    await dlg.getByLabel("Bank penerima").selectOption("BRI");
    await dlg.getByLabel("Bukti transfer").setInputFiles(PNG);
    await expect(dlg).toContainText("Isi Nomor Form Kasir (wajib bila setoran lebih dari 0)");
    await dlg.getByLabel("Transfer", { exact: true }).fill("");
    await dlg.getByLabel("Giro").fill("100.000");
    await dlg.getByLabel("Nomor BG").fill("BG-9");
    await dlg.getByLabel("Jatuh tempo Giro").fill(await page.getByLabel("Tanggal").inputValue());
    await expect(dlg).toContainText("Isi Nomor Form Kasir (wajib bila setoran lebih dari 0)");
    await expect(dlg.getByRole("button", { name: "Simpan setoran" })).toBeDisabled();
});

test("Hari aktual (owner 27 Okt, audit No 109): lewat tengah malam WITA layar di hari lama ikut pindah; dialog terbuka = strip + Pindah ke hari ini", async ({ page }) => {
    const wita = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(d);
    const hariIni = wita(new Date()); // sama dengan nilai awal server (todayWita)
    const besok = wita(new Date(Date.parse(`${hariIni}T12:00:00+08:00`) + 864e5));
    const lusa = wita(new Date(Date.parse(`${hariIni}T12:00:00+08:00`) + 2 * 864e5));
    await page.clock.install({ time: new Date(`${hariIni}T23:59:20+08:00`) });
    await jamServer(page, Date.parse(`${hariIni}T23:59:20+08:00`)); // jam server = jam peramban palsu
    const log = await pasang(page);
    await page.goto("/kasir", NAV);
    const tanggal = page.getByLabel("Tanggal");
    await expect(tanggal).toHaveValue(hariIni, NAV);
    await expect(page.getByRole("button", { name: "Setoran…" })).toBeEnabled(NAV);
    await page.clock.runFor(65_000); // pemeriksaan 30 dtk melewati 00.00 WITA
    await expect(tanggal).toHaveValue(besok, NAV);
    await expect(tanggal).toHaveAttribute("max", besok);
    await expect.poll(() => log.get.some((q) => q.includes(`tanggal=${besok}`))).toBe(true);

    // Dialog terbuka saat hari berganti lagi: tidak dipindah diam-diam.
    await page.getByRole("button", { name: "Setoran…" }).click(NAV);
    const dlg = page.getByRole("dialog");
    await expect(dlg).toBeVisible();
    await page.clock.fastForward(864e5);
    await expect(tanggal).toHaveValue(besok);
    await dlg.getByRole("button", { name: "Batal" }).click();
    const strip = main(page).getByRole("status").filter({ hasText: "Hari sudah berganti ke" });
    await expect(strip).toBeVisible(NAV);
    await strip.getByRole("button", { name: "Pindah ke hari ini" }).click();
    await expect(tanggal).toHaveValue(lusa);
    await expect(strip).toBeHidden();
});

test("Hari berganti saat hasil setoran belum pasti (tinjauan K2 S-1): strip belum pasti bertahan, layar tidak pindah diam-diam", async ({ page }) => {
    const wita = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(d);
    const hariIni = wita(new Date());
    await page.clock.install({ time: new Date(`${hariIni}T23:59:20+08:00`) });
    await jamServer(page, Date.parse(`${hariIni}T23:59:20+08:00`));
    await pasang(page, { setoran: () => "putus" });
    await page.goto("/kasir", NAV);
    const tanggal = page.getByLabel("Tanggal");
    await expect(tanggal).toHaveValue(hariIni, NAV);
    await main(page).getByRole("list", { name: "Daftar orang" }).getByRole("button", { name: /SALES-C/ }).click(NAV);
    await main(page).getByRole("region", { name: "Rincian orang" }).getByRole("button", { name: "Catat setoran…" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Tunai").fill("3.600.000");
    await dlg.getByLabel("Nomor Form Kasir").fill("FK-0412");
    await dlg.getByRole("button", { name: "Simpan setoran" }).click();
    await expect(dlg).toBeHidden();
    const ragu = main(page).getByRole("status").filter({ hasText: "Hasil setoran SALES-C · SALES C belum pasti." });
    await expect(ragu).toBeVisible(NAV);
    await page.clock.runFor(65_000); // lewat 00.00 WITA
    await expect(main(page).getByRole("status").filter({ hasText: "Hari sudah berganti ke" })).toBeVisible(NAV);
    await expect(tanggal).toHaveValue(hariIni);
    await expect(ragu).toBeVisible();
});

test("Hari dari jam server, bukan jam peramban (tinjauan K2 R-1): peramban sudah lewat 00.00, server belum = tetap hari lama sampai server lewat", async ({ page }) => {
    const wita = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(d);
    const hariIni = wita(new Date());
    const besok = wita(new Date(Date.parse(`${hariIni}T12:00:00+08:00`) + 864e5));
    await page.clock.install({ time: new Date(`${besok}T00:00:30+08:00`) }); // peramban 90 dtk lebih cepat
    await jamServer(page, Date.parse(`${hariIni}T23:59:00+08:00`));
    const log = await pasang(page);
    await page.goto("/kasir", NAV);
    const tanggal = page.getByLabel("Tanggal");
    await expect(tanggal).toHaveValue(hariIni, NAV);
    await expect(tanggal).toHaveAttribute("max", hariIni); // tanggal yang akan ditolak server tidak bisa dipilih
    await page.clock.runFor(31_000); // server 23.59.31
    await expect(tanggal).toHaveValue(hariIni);
    expect(log.get.some((q) => q.includes(`tanggal=${besok}`))).toBe(false);
    await page.clock.runFor(60_000); // server lewat 00.00
    await expect(tanggal).toHaveValue(besok, NAV);
});

// ── P0.4 tahap 3 (owner 22 Des 2026): tiga sumber, setoran berikutnya, kasus ─────────────────────────────────────────────────

const KDJ = orang("KDJ", "SALES KDJ", {
    laporan: { ...setoran("4000000.00", "1000000.00"), kunjungan: 3, bank: { Maybank: "1000000.00" } }, setoran: setoran("3000000.00", "2000000.00"),
    pelunasan: "5000000.00", pelunasanPerMetode: { CASH_OTHER: "3000000.00", BANK_TRANSFER: "2000000.00" }, jumlahFaktur: 2, pelunasanPerBank: { Maybank: "2000000.00" },
    setoranPerBank: { Maybank: "1500000.00", Permata: "500000.00" }, dasar: [{ kode: "KDJ", revisi: 2 }], setoranPerKode: [{ kode: "KDJ", revisi: 2, ...setoran("3000000.00", "2000000.00") }],
    selisih: "0.00", beda: "1000000.00", status: "metode_beda", metodeBeda: true,
    kejadian: [kejadian("k1", 21, setoran("3000000.00", "1500000.00"), { pada: "2026-10-05T01:30:00.000Z", bank: "Maybank", noFormKasir: "FK-1", buktiUrl: "/api/kasir/bukti?id=21&kejadian=k1" }),
        kejadian("k2", 21, setoran("0.00", "500000.00"), { pada: "2026-10-05T05:15:00.000Z", bank: "Permata", noFormKasir: "FK-2", buktiUrl: "/api/kasir/bukti?id=21&kejadian=k2" })],
});
const KDR = orang("KDR", "SALES KDR", { laporan: { ...setoran("6000000.00", "0.00"), kunjungan: 2, bank: {} }, setoran: setoran("6000000.00", "0.00"), pelunasan: "5000000.00",
    pelunasanPerMetode: { CASH_OTHER: "5000000.00" }, jumlahFaktur: 1, selisih: "1000000.00", beda: "1000000.00", status: "menunggu_posting", dasar: [{ kode: "KDR", revisi: 1 }],
    kejadian: [kejadian("k3", 22, setoran("6000000.00", "0.00"), { noFormKasir: "FK-3" })] });
const KASUS = { id: 1, nomor: "KASUS-2026-00001", orang: "KDR", pelunasanId: null, jenis: "posting_terlambat", nominal: "1000000.00", pic: "incaso", selesai: null };
const TIGA = () => hari({ orang: [KDJ, KDR], takTeralokasi: [], nonKas: [], penghalangTutup: { bisaDitutup: true, alasan: [] }, kasus: [KASUS],
    total: { laporan: "11000000.00", menungguPosting: "1000000.00", pelunasan: "10000000.00", setoran: "11000000.00", selisih: "1000000.00", takTeralokasi: "0.00",
        takTeralokasiBelumDijelaskan: 0, nonKas: "0.00", klop: 0, jumlahOrang: 2 } });

test("P0.4 tiga sumber: status Metode berbeda + Menunggu posting tidak wajib dijelaskan; tabel per bank; setoran kedua menambah; Tutup menyebut kasus", async ({ page }) => {
    const log = await pasang(page, { get: () => json(TIGA()), tutup: () => json({ ok: true, event: { id: 1, pada: new Date().toISOString() }, kasus: ["KASUS-2026-00002"] }) });
    await page.goto("/kasir", NAV);
    const m = main(page);
    const daftar = m.getByRole("list", { name: "Daftar orang" });
    await expect(daftar.getByRole("button", { name: /KDJ/ })).toContainText("Metode berbeda", NAV);
    await expect(daftar.getByRole("button", { name: /KDR/ })).toContainText("Sales Rp 6.000.000Kasir Rp 6.000.000Incaso Rp 5.000.000");
    await expect(kpi(page, "Laporan Sales")).toContainText("Rp 11.000.000");
    await expect(kpi(page, "Menunggu posting")).toContainText("Rp 1.000.000");
    await expect(kpi(page, "Selisih")).toContainText("0 belum dijelaskan");
    await expect(m.getByRole("list", { name: "Kasus selisih" }).getByRole("link")).toHaveAttribute("href", "/kasus-kasir?nomor=KASUS-2026-00001");
    await daftar.getByRole("button", { name: /KDJ/ }).click();
    const d = m.getByRole("region", { name: "Rincian orang" });
    await expect(d.getByRole("row", { name: /^Permata/ })).toHaveText(/Permata\s*0\s*500\.000\s*0/);
    await expect(d.getByRole("button", { name: "Jelaskan…" })).toHaveCount(0);
    const terima = d.getByRole("list", { name: "Setoran diterima" });
    await expect(terima.getByRole("listitem")).toHaveCount(2);
    await expect(terima.getByRole("link", { name: "Lihat bukti" }).nth(1)).toHaveAttribute("href", "/api/kasir/bukti?id=21&kejadian=k2");
    await page.screenshot({ path: `${process.env.PW_SHOT ?? "test-results"}/fiori-kasir-12-tiga-sumber.png`, fullPage: true });
    await d.getByRole("button", { name: "Tambah setoran…" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg).toContainText("Sudah ada 2 setoran hari ini, total Rp 5.000.000.");
    await expect(dlg.getByLabel("Tunai")).toHaveValue("");
    await expect(dlg).toContainText("Isi nominal setoran");
    await dlg.getByLabel("Tunai").fill("250.000");
    await dlg.getByLabel("Nomor Form Kasir").fill("FK-9");
    await expect(dlg).toContainText("Rp 5.250.000 (setoran ini Rp 250.000)");
    await expect(dlg).toContainText("Beda Rp 250.000 dengan laporan Sales, wajib dijelaskan sebelum Tutup");
    await expect(dlg.getByRole("list", { name: "Setoran yang sudah ada" }).getByRole("listitem")).toHaveText([/09\.30 WITA · KASIR A · Rp 4\.500\.000 · Form FK-1/, /13\.15 WITA · KASIR A · Rp 500\.000 · Form FK-2/]);
    await page.screenshot({ path: `${process.env.PW_SHOT ?? "test-results"}/fiori-kasir-13-tambah.png`, fullPage: true });
    await dlg.getByRole("button", { name: "Simpan setoran" }).click();
    await expect(dlg).toBeHidden();
    const isi = JSON.parse(log.setoran[0].body) as Obj;
    expect(isi).toMatchObject({ orang: "KDJ", tunai: "250000", dasar: [{ kode: "KDJ", revisi: 2 }] });
    expect(isi).not.toHaveProperty("ganti");
    await page.getByRole("button", { name: "Tutup hari…" }).click();
    await expect(dlg).toContainText("1 metode atau bank berbeda");
    await dlg.getByRole("button", { name: "Tutup hari", exact: true }).click();
    await expect(m.getByRole("status").filter({ hasText: "1 kasus dibuat: KASUS-2026-00002." })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await noOverflow(page);
    await page.screenshot({ path: `${process.env.PW_SHOT ?? "test-results"}/fiori-kasir-14-ponsel-tiga-sumber.png`, fullPage: true });
});

test("P0.4 perkiraan sesudah disimpan: pelunasan > setoran = wajib dijelaskan walau sama dengan laporan; pelunasan < setoran = menunggu posting; Tutup lewat tenggat menyebut terlambat diposting", async ({ page }) => {
    const lapor = { ...setoran("5000000.00", "0.00"), kunjungan: 1, bank: {} };
    const LEBIH = orang("LEB", "LEBIH", { laporan: lapor, pelunasan: "6000000.00", pelunasanPerMetode: { CASH_OTHER: "6000000.00" }, jumlahFaktur: 1, beda: "-6000000.00", status: "belum_setor" });
    const KURANG = orang("KUR", "KURANG", { laporan: lapor, pelunasan: "4000000.00", pelunasanPerMetode: { CASH_OTHER: "4000000.00" }, jumlahFaktur: 1, beda: "-5000000.00", status: "belum_setor" });
    let tutup = false;
    await pasang(page, { get: () => json(tutup ? { ...TIGA(), kasus: [], sekarang: jamLagi(96) } : { ...TIGA(), orang: [LEBIH, KURANG] }) });
    await page.goto("/kasir", NAV);
    const dlg = page.getByRole("dialog");
    for (const [kode, hasil] of [["LEB", "Beda −Rp 1.000.000 dengan pelunasan, wajib dijelaskan sebelum Tutup"], ["KUR", "Menunggu posting Rp 1.000.000"]]) {
        await main(page).getByRole("list", { name: "Daftar orang" }).getByRole("button", { name: new RegExp(kode) }).click(NAV);
        await main(page).getByRole("region", { name: "Rincian orang" }).getByRole("button", { name: "Catat setoran…" }).click();
        await dlg.getByLabel("Tunai").fill("5.000.000");
        await expect(dlg).toContainText(hasil);
        await dlg.getByLabel("Tunai").fill("");
        await dlg.getByRole("button", { name: "Batal" }).click();
    }
    tutup = true;
    await page.reload();
    await page.getByRole("button", { name: "Tutup hari…" }).click(NAV);
    await expect(dlg).toContainText("1 terlambat diposting");
});

test("P0.4 setoran kembar: 409 walau totalnya kebetulan sama = BELUM tercatat dan bisa disimpan lagi; kiriman ulang (sudahAda) = tidak dua kali", async ({ page }) => {
    const log = await pasang(page, { get: () => json(TIGA()), setoran: (n) => n === 1
        ? json({ ok: false, kode: "SETORAN_BERUBAH", error: "Setoran orang ini sudah berubah.",
            keadaan: { orang: "KDJ", dasar: [{ kode: "KDJ", revisi: 3 }], setoranPerKode: [], setoran: setoran("3250000.00", "2000000.00") } }, 409)
        : json({ ok: true, orang: "KDJ", sudahAda: true, revisi: [{ kode: "KDJ", revisi: 4 }], buktiUrl: null }) });
    await page.goto("/kasir", NAV);
    await main(page).getByRole("list", { name: "Daftar orang" }).getByRole("button", { name: /KDJ/ }).click(NAV);
    await main(page).getByRole("region", { name: "Rincian orang" }).getByRole("button", { name: "Tambah setoran…" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Tunai").fill("250.000");
    await dlg.getByLabel("Nomor Form Kasir").fill("FK-9");
    await dlg.getByRole("button", { name: "Simpan setoran" }).click();
    await expect(dlg.getByRole("alert")).toContainText("Setoran ini belum tercatat.");
    await expect(dlg.getByLabel("Tunai")).toHaveValue("250.000");
    await dlg.getByRole("button", { name: "Simpan setoran" }).click();
    await expect(main(page).getByRole("status").filter({ hasText: "sudah tercatat sebelumnya, jadi tidak dicatat dua kali." })).toBeVisible();
    const id = log.setoran.map((x) => (JSON.parse(x.body) as Obj).kiriman);
    expect(id[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(id[1]).toBe(id[0]);
});

test("P0.4 Kasus Kasir: filter, rincian + bukti, selesaikan beralasan ≥ 15, bukan penanggung jawab = hanya melihat, ponsel", async ({ page }) => {
    const dasar = { tanggal: "2026-10-05", dibuatPada: "2026-10-06T12:00:00.000Z", dibuatOleh: "Sistem", selesai: false, riwayat: [], bukti: [] };
    const angka = { status: "menunggu_posting", laporan: "6000000.00", setoran: "6000000.00", pelunasan: "5000000.00", laporanPerMetode: { tunai: "6000000.00", transfer: "0.00", giro: "0.00" },
        setoranPerMetode: { tunai: "6000000.00", transfer: "0.00", giro: "0.00" }, pelunasanPerMetode: { CASH_OTHER: "5000000.00" }, bank: { laporan: {}, setoran: {}, pelunasan: {} }, penjelasan: null };
    const daftar = [
        { ...dasar, id: 1, nomor: "KASUS-2026-00001", orang: "KDR", nama: "SALES KDR", jenis: "posting_terlambat", nominal: "1000000.00", pic: "incaso", rincian: angka, bolehTindak: true },
        { ...dasar, id: 2, nomor: "KASUS-2026-00002", orang: "KDJ", nama: "SALES KDJ", jenis: "metode_beda", nominal: "1000000.00", pic: "finance", bolehTindak: false,
            rincian: { ...angka, status: "metode_beda", bank: { laporan: { Maybank: "1000000.00" }, setoran: { Permata: "1000000.00" }, pelunasan: {} } }, bukti: [{ url: "/api/kasir/bukti?id=21&kejadian=k1", bank: "Permata", transfer: "1000000.00" }] },
        { ...dasar, id: 3, nomor: "KASUS-2026-00003", orang: "", nama: "", jenis: "tak_teralokasi", nominal: "250000.00", pic: "finance", bolehTindak: true, selesai: true,
            rincian: { nomor: "SR/9", metode: "CREDIT_CARD", chequeAmount: "250000.00" }, riwayat: [{ id: 9, jenis: "selesai_otomatis", alasan: "Angka terbaru sudah cocok.", oleh: "Sistem", pada: "2026-10-06T12:00:00.000Z" }] },
    ];
    const kirim: Obj[] = [];
    await page.route((u) => u.pathname === "/api/kasir/kasus", (r) => {
        if (r.request().method() === "POST") { kirim.push(r.request().postDataJSON() as Obj); return r.fulfill(json({ ok: true, nomor: "KASUS-2026-00001" })); }
        return r.fulfill(json({ ok: true, sekarang: new Date().toISOString(), selesaiMaks: 200, kasus: daftar }));
    });
    await page.goto("/kasus-kasir", NAV);
    const list = main(page).getByRole("list", { name: "Daftar kasus" });
    await expect(list.getByRole("button")).toHaveCount(2, NAV);
    await page.getByLabel("Penanggung jawab").selectOption("finance");
    await expect(list.getByRole("button")).toHaveCount(1);
    await list.getByRole("button").click();
    const d = main(page).getByRole("region", { name: "Rincian kasus" });
    await expect(d.getByRole("button", { name: "Selesaikan…" })).toBeDisabled();
    await expect(d).toContainText("Kasus ini ditindak Finance. Akun Anda hanya bisa melihatnya.");
    await expect(d.getByRole("link", { name: /Permata Rp 1.000.000/ })).toHaveAttribute("href", "/api/kasir/bukti?id=21&kejadian=k1");
    await page.screenshot({ path: `${process.env.PW_SHOT ?? "test-results"}/fiori-kasus-1.png`, fullPage: true });
    await page.getByLabel("Penanggung jawab").selectOption("");
    await list.getByRole("button", { name: /KASUS-2026-00001/ }).click();
    await d.getByRole("button", { name: "Selesaikan…" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Penjelasan").fill("sudah");
    await expect(dlg.getByRole("button", { name: "Selesaikan kasus" })).toBeDisabled();
    await dlg.getByLabel("Penjelasan").fill("Sudah diposting tanggal 9 Oktober");
    await dlg.getByRole("button", { name: "Selesaikan kasus" }).click();
    await expect(main(page).getByRole("status").filter({ hasText: "KASUS-2026-00001 diselesaikan." })).toBeVisible();
    expect(kirim).toEqual([{ id: 1, aksi: "selesai", alasan: "Sudah diposting tanggal 9 Oktober" }]);
    await page.goto("/kasus-kasir?nomor=KASUS-2026-00003", NAV);
    await expect(d).toContainText("Angka terbaru sudah cocok.", NAV);
    await expect(d.getByRole("button", { name: "Selesaikan…" })).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await noOverflow(page);
    await page.screenshot({ path: `${process.env.PW_SHOT ?? "test-results"}/fiori-kasus-2-ponsel.png`, fullPage: true });
});

test("P0.4 4A Giro: saring + cari, tandai cair, ditolak beralasan membuat kasus, langkah tanpa izin nonaktif, ditolak menampilkan pelunasan yang belum dibatalkan, ponsel", async ({ page }) => {
    const dasar = { nominal: "5000000.00", jatuhTempo: "2026-12-15", jatuhTempoPasti: true, kasir: [], sales: [], event: [], lewat: false, periksa: [], belumDibatalkan: [], dasar: 0, kasus: null, aksi: ["cair", "ditolak"] };
    const pel = (id: number, nomor: string, pelanggan: string) => ({ id, nomor, tanggal: "2026-12-05", nilai: "2500000.00", gabungan: false, faktur: [{ nomor: `INV/2612/${id}`, nilai: "2500000.00", pelanggan }] });
    const lembar = [
        { ...dasar, kunci: "ZX100200", nomor: "BG BCA ZX 100200", status: "diterima", lewat: true, pelunasan: [pel(1, "110104.2026.12.1", "TOKO CONTOH A"), pel(2, "110104.2026.12.2", "TOKO CONTOH A")],
            sales: [{ orang: "KDA", nama: "SALES KDA", toko: "C-A1", tanggal: "2026-12-04", nomor: "100200", jatuhTempo: "2026-12-15", nilai: "5000000.00" }] },
        { ...dasar, kunci: "ZXA500602", nomor: "", nominal: null, jatuhTempoPasti: false, status: "diterima", pelunasan: [{ ...pel(3, "110104.2026.12.3", "TOKO CONTOH B"), gabungan: true }],
            periksa: ["Ada pelunasan yang memuat beberapa giro sekaligus; pembagian nilainya tidak tercatat"] },
        { ...dasar, kunci: "ZY300400", nomor: "ZY 300400", status: "ditolak", aksi: ["batal"], pelunasan: [pel(4, "110104.2026.12.4", "TOKO CONTOH C")], belumDibatalkan: ["110104.2026.12.4"], kasus: "KASUS-2026-00004", dasar: 9,
            event: [{ id: 9, kunci: "ZY300400", jenis: "ditolak", tanggal: "2026-12-16", bank: null, alasan: "Saldo tidak cukup menurut bank", oleh: "FINANCE A", pada: "2026-12-16T02:00:00.000Z" }] },
    ];
    const kirim: Obj[] = [];
    await page.route((u) => u.pathname === "/api/kasir/giro", (r) => {
        if (r.request().method() === "POST") { const b = r.request().postDataJSON() as Obj; kirim.push(b); return r.fulfill(json({ ok: true, kasus: b.aksi === "ditolak" ? "KASUS-2026-00005" : null })); }
        return r.fulfill(json({ ok: true, hariIni: "2026-12-22", tenggang: 3, bank: ["Maybank", "BRI"], sesiSinkron: true, belumDibaca: 12, lembar }));
    });
    await page.goto("/giro", NAV);
    const list = main(page).getByRole("list", { name: "Daftar giro" });
    await expect(list.getByRole("button")).toHaveCount(2, NAV);
    await expect(main(page)).toContainText("2 lembar · Rp 5.000.000, 1 tanpa nilai");
    await main(page).getByLabel("Cari").fill("contoh b");
    await expect(list.getByRole("button")).toHaveCount(1);
    await main(page).getByLabel("Cari").fill("zx100200");
    await list.getByRole("button").click();
    const d = main(page).getByRole("region", { name: "Rincian giro" });
    await expect(d).toContainText("Belum ada kabar dari bank.");
    await expect(d.getByRole("button", { name: "Disetor ke bank…" })).toBeDisabled();
    await expect(d).toContainText("Penyetoran dicatat Kasir.");
    await page.screenshot({ path: `${process.env.PW_SHOT ?? "test-results"}/fiori-giro-1.png`, fullPage: true });
    await d.getByRole("button", { name: "Cair…" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Tanggal cair di rekening koran").fill("2026-12-17");
    await dlg.getByRole("button", { name: "Tandai cair" }).click();
    await expect(main(page).getByRole("status").filter({ hasText: "ditandai cair." })).toBeVisible();
    await d.getByRole("button", { name: "Ditolak…" }).click();
    await expect(dlg).toContainText("2 nota bisa ditagih lagi setelah Admin Incaso membatalkan pelunasannya di Accurate");
    await dlg.getByLabel("Alasan").fill("pendek");
    await expect(dlg.getByRole("button", { name: "Tandai ditolak" })).toBeDisabled();
    await dlg.getByLabel("Alasan").fill("Saldo tidak cukup menurut bank");
    await page.screenshot({ path: `${process.env.PW_SHOT ?? "test-results"}/fiori-giro-2-ditolak.png` });
    await dlg.getByRole("button", { name: "Tandai ditolak" }).click();
    await expect(main(page).getByRole("status").filter({ hasText: "KASUS-2026-00005 dibuat untuk Admin Incaso." })).toBeVisible();
    expect(kirim).toEqual([{ kunci: "ZX100200", aksi: "cair", tanggal: "2026-12-17", bank: null, alasan: null, dasar: 0 },
        { kunci: "ZX100200", aksi: "ditolak", tanggal: "2026-12-22", bank: null, alasan: "Saldo tidak cukup menurut bank", dasar: 0 }]);
    await page.goto("/giro?event=9", NAV);
    await expect(d).toContainText("Pelunasan belum dibatalkan di Accurate.", NAV);
    await expect(d.getByRole("link", { name: "KASUS-2026-00004" })).toHaveAttribute("href", "/kasus-kasir?nomor=KASUS-2026-00004");
    await expect(d.getByRole("button", { name: "Batalkan status…" })).toBeEnabled();
    await page.setViewportSize({ width: 390, height: 844 });
    await noOverflow(page);
    await page.screenshot({ path: `${process.env.PW_SHOT ?? "test-results"}/fiori-giro-3-ponsel.png`, fullPage: true });
});
