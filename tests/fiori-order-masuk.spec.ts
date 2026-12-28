/*
 * Tujuan: Fiori S6d Order Masuk (it06) — List Report (kartu = saringan, status sampai faktur dari Antrean Faktur, nomor faktur menaut ke
 *   Faktur Penjualan, galat ≠ kosong, status antrean gagal ≠ belum antre, Tarik + jawaban tidak pasti, koneksi lewat dialog), Order baru
 *   (harga terisi dari master + sumbernya, harga diubah ditandai, simpan lewat dialog, galat server apa adanya, simpan tidak pasti
 *   mengunci), Object Page (harga order vs master, Antrekan WAJIB salesman — C7: payload pratinjau & antre membawa salesman, antre tidak
 *   pasti → belum pasti + muat ulang + kunci, tidak ditemukan ≠ galat, Butuh harga terkunci), ponsel 390 px tanpa gulir menyamping.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true = izin admin):
 *   `npx playwright test tests/fiori-order-masuk.spec.ts --config playwright.fiori-local.config.ts --workers=1 --output=test-results/order-masuk`.
 * O2: Order baru memakai pencarian pelanggan/barang per cabang; Antrekan memuat salesman cabang pelanggan (`?branchId=`). Skenario cabang
 *   lengkap di tests/fiori-order-cabang.spec.ts.
 * Dependensi: FastAPI order (dev: http://localhost:8000) di-mock dengan header CORS; /api/orders/*, /api/customers/search, /api/items/search
 *   di-mock (tests/helpers/order-cabang-mock.ts) dengan page.route. Tidak menyentuh DB maupun Accurate.
 * Side Effects: Tangkapan di test-results/order-masuk.
 */
import { expect, test, type Page, type Route } from "@playwright/test";
import { mockOrderCabang, pilihBarang, pilihPelanggan, type OpsiMock } from "./helpers/order-cabang-mock";

const NAV = { timeout: 60_000 } as const;
const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const HTML_502 = "<html><body><h1>502 Bad Gateway</h1></body></html>";
/** Asal halaman Next = baseURL config (port TIDAK ditulis keras); diisi beforeEach. */
let ASAL = "";
test.beforeEach(({ baseURL }) => { ASAL = new URL(String(baseURL)).origin; });
const cors = () => ({ "access-control-allow-origin": ASAL, "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type, x-csrf-token", "access-control-allow-methods": "GET, POST, OPTIONS" });
const fa = (r: Route, body: unknown, status = 200, html?: string) => r.request().method() === "OPTIONS"
    ? r.fulfill({ status: 204, headers: cors() })
    : r.fulfill({ status, headers: { ...cors(), "content-type": html ? "text/html" : "application/json" }, body: html ?? JSON.stringify(body) });

const ID_A = "8f1c0000-aaaa-4bbb-8ccc-000000000001";
const ID_B = "8f310000-aaaa-4bbb-8ccc-000000000002";
const ID_C = "8e910000-aaaa-4bbb-8ccc-000000000003";
const ID_D = "8f2a0000-aaaa-4bbb-8ccc-000000000004";
const HASIL_A = {
    gross: "3480000.00", discount: "68400.00", net: "3411600.00",
    lines: [
        { code: "BRG-A1", unit: "KRT", quantity: "5", gross: "2280000.00", net: "2211600.00", percents: ["3"], cash: "0" },
        { code: "BRG-A2", unit: "LSN", quantity: "10", gross: "1100000.00", net: "1100000.00" },
    ],
    applications: [{ program_id: "P-A", minimum: "1000000", discount: "68400" }], bonuses: [],
};
const baris = (id: string, outlet: string, extra: Record<string, unknown> = {}) => ({
    id, owner: "PETUGAS A", outlet, channel: "GT", order_date: "2026-10-06", status: "draft", result: HASIL_A,
    request_id: null, customer_no: `C-${outlet.slice(-1)}001-KN`, created_at: "2026-10-06T01:31:00Z", ...extra,
});
const ORDERS = [
    baris(ID_A, "TOKO A"),
    baris(ID_B, "TOKO B", { status: "needs_price", result: { pending_price: true, lines: [{ code: "BRG-A1", unit: "KRT", quantity: "2", price: "" }] }, request_id: "10390000-ffff-4fff-8fff-000000000001" }),
    baris(ID_C, "TOKO C"),
    baris(ID_D, "TOKO D"),
];
const OUTBOX = [
    { orderId: ID_C, state: "posted", accurateNumber: "INV/2610/KN01412", lastError: null, updatedAt: "2026-10-06T02:12:00Z" },
    { orderId: ID_D, state: "queued", accurateNumber: null, lastError: null, updatedAt: "2026-10-06T02:00:00Z" },
];
const DETAIL_A = {
    ...ORDERS[0], note: "", sources: [{ draft_id: "d1d1d1d1-0000", revision: 3 }], rules: [{ id: "d1d1d1d1:P-A", name: "PRINCIPLE A Okt 2026 · diskon 3%" }],
    lines: [{ code: "BRG-A1", unit: "KRT", quantity: "5", price: "456000" }, { code: "BRG-A2", unit: "LSN", quantity: "10", price: "110000" }],
};

/** Harga master tiruan untuk kode lama BRG-* (halaman order membandingkan harga order dengan master lewat pratinjau); kode lain memakai katalog cabang. */
const MASTER: Record<string, number> = { "BRG-A1|KRT": 456000, "BRG-A2|LSN": 120000 };
const hargaLama = (code: string, unit: string) => ({ code, unit, price: MASTER[`${code}|${unit}`] ?? null, source: "tier", priceCategoryName: "Grosir", branchName: "CABANG A", effectiveDate: "2026-10-01", knownUnits: null });
const pratinjauLama: NonNullable<OpsiMock["preview"]> = (b) => {
    if (!b.lines.every((l) => l.code.startsWith("BRG-"))) return undefined;
    const net = b.lines.reduce((t, l) => t + (MASTER[`${l.code}|${l.unit}`] ?? 0) * Number(l.quantity), 0);
    return { body: { ok: true, prices: b.lines.map((l) => hargaLama(l.code, l.unit)), lines: b.lines, result: { gross: String(net), discount: "0", net: String(net), lines: [], bonuses: [] }, suggestions: [] } };
};

type Opsi = {
    list?: (scope: string) => { body?: unknown; status?: number; html?: string };
    status?: { body?: unknown; status?: number };
    /** Ditunggu sebelum status antrean daftar dijawab (keadaan "memuat"). */
    tundaStatus?: () => Promise<void>;
    koneksi?: unknown;
    koneksiPost?: () => { body?: unknown; status?: number; html?: string };
    /** Ditunggu sebelum GET status koneksi dijawab. */
    tundaKoneksi?: () => Promise<void>;
    /** Opsi mock pencarian pelanggan/barang/pratinjau per cabang (peran bawaan petugas). */
    cabang?: OpsiMock;
    pull?: { body?: unknown; status?: number; html?: string };
    detail?: Record<string, { body?: unknown; status?: number; html?: string }>;
    simpan?: Array<{ body?: unknown; status?: number; html?: string }>;
    /** Jawaban GET status antrean satu order — fungsi (bukan urutan): efek dev StrictMode memuat dua kali. */
    invoiceGet?: () => { body?: unknown; status?: number };
    invoicePost?: (body: Record<string, unknown>) => { body?: unknown; status?: number; html?: string };
};
type Log = {
    listCalls: number; statusUrls: string[]; pullCalls: number; koneksi: unknown[]; simpan: Record<string, unknown>[]; invoiceGets: number; invoicePosts: Record<string, unknown>[];
    cabang: Awaited<ReturnType<typeof mockOrderCabang>>;
};

async function pasang(page: Page, opsi: Opsi = {}): Promise<Log> {
    const cabang = await mockOrderCabang(page, { preview: pratinjauLama, ...opsi.cabang });
    const log: Log = { listCalls: 0, statusUrls: [], pullCalls: 0, koneksi: [], simpan: [], invoiceGets: 0, invoicePosts: [], cabang };
    const simpan = [...(opsi.simpan ?? [])];
    await page.route((u) => u.host === "localhost:8000", async (r) => {
        const req = r.request();
        const u = new URL(req.url());
        const m = req.method();
        if (m === "OPTIONS") return fa(r, {});
        if (u.pathname === "/api/me") return fa(r, { csrf_token: "t" });
        if (u.pathname === "/orders" && m === "GET") {
            log.listCalls += 1;
            const scope = u.searchParams.get("scope") ?? "mine";
            const x = opsi.list?.(scope) ?? { body: { ok: true, scope, orders: ORDERS } };
            return fa(r, x.body, x.status, x.html);
        }
        if (u.pathname === "/orders" && m === "POST") {
            log.simpan.push(req.postDataJSON());
            const x = simpan.shift() ?? { body: { ok: true, order: { ...DETAIL_A } } };
            return fa(r, x.body, x.status, x.html);
        }
        if (u.pathname === "/orders/connection") {
            if (m === "POST") {
                log.koneksi.push(req.postDataJSON());
                const x = opsi.koneksiPost?.() ?? { body: { ok: true, connection: { enabled: true, owner: "PETUGAS A" }, pending: 0 } };
                return fa(r, x.body, x.status, x.html);
            }
            await opsi.tundaKoneksi?.();
            return fa(r, opsi.koneksi ?? { ok: true, pending: 3, connection: { enabled: false, owner: "", updated_by: "", updated_at: "", last_run_at: "", last_result: null } });
        }
        if (u.pathname === "/orders/pull") {
            log.pullCalls += 1;
            const x = opsi.pull ?? { body: { ok: true, imported: [], already_imported: [], failed: [] } };
            return fa(r, x.body, x.status, x.html);
        }
        const id = u.pathname.replace("/orders/", "");
        const x = opsi.detail?.[id] ?? (id === ID_A ? { body: { ok: true, order: DETAIL_A } } : { body: { detail: "Order tidak ditemukan" }, status: 404 });
        return fa(r, x.body, x.status, x.html);
    });
    await page.route((u) => u.pathname === "/api/orders/invoice-status", async (r) => {
        log.statusUrls.push(r.request().url());
        await opsi.tundaStatus?.();
        const x = opsi.status ?? { body: { ok: true, outbox: OUTBOX } };
        return r.fulfill(json(x.body, x.status));
    });
    await page.route((u) => /^\/api\/orders\/[^/]+\/untung$/.test(u.pathname), (r) => r.fulfill(json({ ok: true, rows: [{ code: "BRG-A2", unit: "KRT", nama: "BARANG A2", untung: 0.031, batas: 0.08 }] })));
    await page.route((u) => /^\/api\/orders\/[^/]+\/invoice$/.test(u.pathname), (r) => {
        const req = r.request();
        if (req.method() === "GET") {
            log.invoiceGets += 1;
            const x = opsi.invoiceGet?.() ?? { body: { ok: true, outbox: null } };
            return r.fulfill(json(x.body, x.status));
        }
        const body = req.postDataJSON() as Record<string, unknown>;
        log.invoicePosts.push(body);
        const x = opsi.invoicePost?.(body) ?? { body: pratinjau(body) };
        return x.html ? r.fulfill({ status: x.status ?? 502, contentType: "text/html", body: x.html }) : r.fulfill(json(x.body, x.status));
    });
    return log;
}

/** Jawaban pratinjau/antre /api/orders/[id]/invoice: payload membawa salesman bila dipilih (bentuk buildInvoicePayload). */
function pratinjau(body: Record<string, unknown>) {
    const sales = typeof body.salesman === "string" && body.salesman ? body.salesman : "";
    const perBaris = sales ? { salesmanListNumber: [sales] } : {};
    const payload = {
        customerNo: "C-A001-KN", transDate: "06/10/2026", typeAutoNumber: 7, taxable: true, inclusiveTax: false, branchId: 50,
        detailItem: [{ itemNo: "BRG-A1", quantity: 5, unitPrice: 456000, itemUnitId: 100, itemDiscPercent: "3", itemCashDiscount: 0, ...perBaris }],
        ...(sales ? { masterSalesmanId: 4652 } : {}),
    };
    if (body.queue === true) return { ok: true, queued: true, payload, salesman: { number: sales, id: 4652, name: "SALES A" } };
    return { ok: true, dry_run: true, payload, branch: { branchId: 50, branchName: "CABANG A", autoNumberId: 7 }, salesman: sales ? { number: sales, id: 4652, name: "SALES A" } : null };
}

const main = (page: Page) => page.locator("main");
const tanpaGulirSamping = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

test("List Report: kartu = saringan, status sampai faktur dari antrean (satu permintaan), nomor faktur menaut ke Faktur Penjualan", async ({ page }) => {
    const log = await pasang(page);
    await page.goto("/orders");
    await expect(page).toHaveURL(/\/orders$/, NAV);
    const m = main(page);
    await expect(m.getByRole("heading", { name: "Order Masuk", level: 1 })).toBeVisible(NAV);
    const kartu = m.getByRole("group", { name: "Filter menurut status" });
    await expect(kartu.getByRole("button", { name: /Semua order\s*4/ })).toBeVisible();
    await expect(kartu.getByRole("button", { name: /Butuh harga\s*1/ })).toBeVisible();
    await expect(kartu.getByRole("button", { name: /Siap masuk antrean\s*1/ })).toBeVisible();
    await expect(kartu.getByRole("button", { name: /Di antrean\s*1/ })).toBeVisible();
    await expect(kartu.getByRole("button", { name: /Difakturkan\s*1/ })).toBeVisible();
    // Status antrean untuk semua order yang tampil dibaca dengan SATU permintaan.
    expect(log.statusUrls).toHaveLength(1);
    for (const id of [ID_A, ID_B, ID_C, ID_D]) expect(decodeURIComponent(log.statusUrls[0])).toContain(id);
    const tabel = m.locator("table");
    await expect(tabel.getByRole("link", { name: "INV/2610/KN01412" })).toHaveAttribute("href", "/faktur?q=INV%2F2610%2FKN01412");
    await expect(tabel.locator("tr", { hasText: "TOKO C" })).toContainText("Difakturkan");
    await expect(tabel.locator("tr", { hasText: "TOKO D" })).toContainText("Di antrean");
    await expect(tabel.locator("tr", { hasText: "TOKO B" })).toContainText("Butuh harga");
    await expect(tabel.locator("tr", { hasText: "TOKO B" })).toContainText("Order Sales #10390000");
    await expect(tabel.getByRole("link", { name: "Order 8f1c0000" })).toHaveAttribute("href", `/orders/${ID_A}`);
    await kartu.getByRole("button", { name: /Butuh harga/ }).click();
    await expect(tabel.locator("tbody tr")).toHaveCount(1);
    await expect(tabel).toContainText("TOKO B");
    await page.screenshot({ path: "test-results/order-masuk/list-default.png", fullPage: true });
});

test("List Report: galat ≠ kosong; kosong; status antrean gagal ≠ belum antre", async ({ page }) => {
    let mode: "galat" | "kosong" | "ok" = "galat";
    await pasang(page, {
        list: (scope) => mode === "galat" ? { status: 502, html: HTML_502 } : { body: { ok: true, scope, orders: mode === "kosong" ? [] : ORDERS } },
        status: { body: { ok: false, error: "Gagal membaca antrean" }, status: 500 },
    });
    await page.goto("/orders");
    const m = main(page);
    await expect(m.getByText(/Daftar order gagal dimuat/)).toBeVisible(NAV);
    await expect(m.getByText(/Order yang sudah tersimpan tidak hilang/)).toBeVisible();
    await expect(m.getByText("Belum ada order milik Anda")).toHaveCount(0);
    await expect(m.getByText(/502 Bad Gateway/)).toHaveCount(0);

    mode = "kosong";
    await m.getByRole("button", { name: "Coba lagi" }).click();
    await expect(m.getByText("Belum ada order milik Anda")).toBeVisible();

    mode = "ok";
    await page.reload();
    await expect(m.getByText("Status Antrean Faktur gagal dimuat.")).toBeVisible(NAV);
    await expect(m.locator("table tr", { hasText: "TOKO A" })).toContainText("status antrean belum terbaca");
    await expect(m.locator("table tr", { hasText: "TOKO A" })).not.toContainText("Siap masuk antrean");
    const kartuGalat = m.getByRole("group", { name: "Filter menurut status" });
    await expect(kartuGalat.getByRole("button", { name: /Difakturkan\s*-\s*gagal dimuat/ })).toBeVisible();
    // Order tersimpan yang status antreannya tidak terbaca TIDAK dihitung Siap masuk antrean.
    await expect(kartuGalat.getByRole("button", { name: /Siap masuk antrean\s*-\s*gagal dimuat/ })).toBeVisible();
});

test("List Report: selama status antrean dimuat kartu antrean bertanda “–” (bukan 0) dan order tidak tampil Siap masuk antrean", async ({ page }) => {
    let lepas: () => void = () => {};
    const tahan = new Promise<void>((ok) => { lepas = ok; });
    await pasang(page, { tundaStatus: () => tahan });
    await page.goto("/orders");
    const m = main(page);
    const kartu = m.getByRole("group", { name: "Filter menurut status" });
    await expect(kartu.getByRole("button", { name: /Siap masuk antrean\s*-\s*memuat…/ })).toBeVisible(NAV);
    await expect(kartu.getByRole("button", { name: /Di antrean\s*-\s*memuat…/ })).toBeVisible();
    await expect(m.locator("table tr", { hasText: "TOKO A" })).toContainText("Memeriksa Antrean Faktur…");
    lepas();
    await expect(kartu.getByRole("button", { name: /Siap masuk antrean\s*1$/ })).toBeVisible();
    await expect(m.locator("table tr", { hasText: "TOKO A" })).toContainText("Siap masuk antrean");
});

/** Tarik sekarang membuka dialog (audit desain 001 No 15); POST /orders/pull baru terkirim sesudah "Tarik permintaan". */
async function tarikLewatDialog(page: Page) {
    await main(page).getByRole("button", { name: "Tarik sekarang…" }).click(NAV);
    const dlg = page.getByRole("dialog", { name: "Tarik permintaan Order Sales sekarang?" });
    await expect(dlg).toContainText("permintaan yang sudah pernah masuk tidak digandakan");
    await dlg.getByRole("button", { name: "Tarik permintaan" }).click();
    await expect(dlg).toBeHidden();
}

test("Tarik Order Sales: hasil tarikan tampil; jawaban tidak pasti = belum pasti; koneksi lewat dialog", async ({ page }) => {
    let pull: Opsi["pull"] = { body: { ok: true, imported: [{ request_id: "a", order_id: "x" }, { request_id: "b", order_id: "y" }], already_imported: [], failed: [{ request_id: "c0c0c0c0-1", error: "Order serupa sudah ada", kode: "ORDER_GANDA", duplicate: true },
        { request_id: "d1d1d1d1-2", error: "Barang bukan barang cabang CABANG A milik pelanggan ini: B-1 (cabang CABANG B)", kode: "BARANG_BEDA_CABANG" }],
        rejected: [{ request_id: "e2e2e2e2-3", kode: "PRATINJAU_BERUBAH", error: "Harga atau promo berubah sejak pratinjau" }] } };
    const log = await pasang(page, { get pull() { return pull; } });
    await page.goto("/orders");
    const m = main(page);
    await expect(m.getByRole("button", { name: "Tarik sekarang" })).toBeEnabled(NAV);
    const sebelum = log.listCalls;
    await tarikLewatDialog(page);
    await expect(m.getByText("2 order baru ditarik dari Order Sales.")).toBeVisible();
    await expect(m.getByText(/2 tertahan: #c0c0c0c0: Diduga order ganda\. Order serupa sudah ada .*; #d1d1d1d1: Barang bukan milik cabang pelanggan\. Barang bukan barang cabang CABANG A/)).toBeVisible();
    // Putaran 1 peninjau #2: ORDER_GANDA pada permintaan TERTAHAN tidak punya dialog konfirmasi di layar tarik — tindakannya khusus konteks tarik.
    await expect(m.getByText(/Permintaan ini tetap menunggu keputusan Anda\. Periksa order serupa di daftar ini/)).toBeVisible();
    await expect(m.getByText(/centang konfirmasinya, lalu simpan lagi/)).toHaveCount(0);
    await expect(m.getByText(/Hapus barang itu, lalu cari barang yang milik cabang pelanggan\./)).toBeVisible(); // kode O1 -> kalimat + tindakan
    await expect(m.getByText(/BARANG_BEDA_CABANG/)).toHaveCount(0);
    // O1 putaran 1: `rejected` = DITOLAK PERMANEN (tidak dicoba lagi), terpisah dari `failed` (ditahan), dengan kalimat dari kodenya.
    await expect(m.getByText(/1 ditolak dan tidak dicoba lagi \(sales perlu mengirim ulang\): #e2e2e2e2: Hitungan berubah sejak pratinjau\./)).toBeVisible();
    await expect(m.getByText(/PRATINJAU_BERUBAH/)).toHaveCount(0);
    await expect.poll(() => log.listCalls).toBeGreaterThan(sebelum);

    pull = { status: 502, html: HTML_502 };
    await tarikLewatDialog(page);
    await expect(m.getByText("Hasil tarik belum pasti.")).toBeVisible();
    await expect(m.getByText(/502 Bad Gateway/)).toHaveCount(0);

    await m.getByRole("button", { name: "Nyalakan tarik otomatis…" }).click();
    const dlg = page.getByRole("dialog", { name: "Nyalakan tarik otomatis Order Sales?" });
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText("3 permintaan");
    await dlg.getByRole("button", { name: "Nyalakan" }).click();
    await expect(dlg).toBeHidden();
    expect(log.koneksi).toEqual([{ enabled: true }]);
});

test("Tarik Order Sales: 503 KONFIGURASI_SERVER = galat konfigurasi (tarikan berhenti, tidak ada yang ditolak) — bukan 'belum pasti' dan bukan 'sesi berakhir'", async ({ page }) => {
    await pasang(page, { pull: { status: 503, body: { ok: false, detail: "CRON_SECRET belum di-set", kode: "KONFIGURASI_SERVER" } } });
    await page.goto("/orders");
    const m = main(page);
    await tarikLewatDialog(page);
    const galat = m.getByRole("alert").filter({ hasText: "Tarik Order Sales gagal." });
    await expect(galat).toBeVisible(NAV);
    await expect(galat).toContainText("Pengaturan server bermasalah.");
    await expect(galat).toContainText("Order belum tersimpan. Hubungi Admin, lalu coba lagi.");
    await expect(m.getByText("Hasil tarik belum pasti.")).toHaveCount(0);
    await expect(m.getByText(/sesi login berakhir/i)).toHaveCount(0);
});

test("Koneksi Order Sales: jawaban tidak pasti → dialog tertutup, pesan belum pasti tetap di halaman, status dibaca ulang", async ({ page }) => {
    let bacaKoneksi = 0;
    let tunda = false;
    let lepas: () => void = () => {};
    const tahan = new Promise<void>((ok) => { lepas = ok; });
    const log = await pasang(page, { koneksiPost: () => ({ status: 504, html: HTML_502 }), tundaKoneksi: () => (tunda ? tahan : Promise.resolve()) });
    page.on("request", (q) => { if (q.method() === "GET" && new URL(q.url()).pathname === "/orders/connection") bacaKoneksi += 1; });
    await page.goto("/orders");
    const m = main(page);
    await m.getByRole("button", { name: "Nyalakan tarik otomatis…" }).click(NAV);
    const dlg = page.getByRole("dialog", { name: "Nyalakan tarik otomatis Order Sales?" });
    const sebelum = bacaKoneksi;
    tunda = true;
    await dlg.getByRole("button", { name: "Nyalakan" }).click();
    await expect(dlg).toBeHidden();
    await expect(m.getByText("Koneksi Order Sales belum pasti berubah.")).toBeVisible();
    await expect(m.getByText(/Bad Gateway|504/)).toHaveCount(0);
    await expect.poll(() => bacaKoneksi).toBeGreaterThan(sebelum);
    // Selama status koneksi dibaca ulang: tombol terkunci dan alasannya tampil sebagai TEKS.
    await expect(m.getByRole("button", { name: "Nyalakan tarik otomatis…" })).toBeDisabled();
    await expect(m.getByText("Koneksi belum bisa diubah: status koneksi belum termuat.")).toBeVisible();
    lepas();
    await expect(m.getByRole("button", { name: "Nyalakan tarik otomatis…" })).toBeEnabled();
    expect(log.koneksi).toEqual([{ enabled: true }]);
});

test("Order baru: harga master baca-saja + sumbernya; harga petugas hanya baris tanpa master; simpan membawa sidik lalu ke halaman order", async ({ page }) => {
    const log = await pasang(page);
    await page.goto("/orders/baru");
    const m = main(page);
    const simpanBtn = page.getByRole("button", { name: "Simpan order…" });
    await expect(simpanBtn).toBeDisabled(NAV);
    await expect(simpanBtn).toHaveAttribute("title", "Cari dan pilih pelanggan, lalu minimal satu barang");
    await pilihPelanggan(m, "PELANGGAN A", "PELANGGAN A");
    await expect(m.getByLabel("Outlet")).toHaveValue("PELANGGAN A");
    await expect(m.getByRole("group", { name: "Pelanggan terpilih" })).toContainText("Channel GT");
    const b1 = m.getByRole("listitem", { name: "Barang 1" });
    await pilihBarang(b1, "A-1", "BARANG A\\b.*KRT");
    await b1.getByLabel("Satuan").selectOption("KRT");
    await b1.getByLabel("Jumlah").fill("5");
    await expect(b1.getByLabel("Harga")).toHaveValue("576000", NAV);
    await expect(b1.getByLabel("Harga")).toHaveAttribute("readonly", ""); // master baca-saja
    await expect(b1).toContainText("GROSIR · CABANG A · berlaku 01/10/2026");
    await m.getByRole("button", { name: "Tambah barang" }).click();
    const b2 = m.getByRole("listitem", { name: "Barang 2" });
    await pilihBarang(b2, "A-4", "BARANG A4");
    await b2.getByLabel("Jumlah").fill("10");
    await expect(b2.getByLabel("Harga")).toHaveValue("120000", NAV);
    await expect(b2.getByLabel("Harga")).toHaveAttribute("readonly", "");
    await m.getByRole("button", { name: "Tambah barang" }).click();
    const b3 = m.getByRole("listitem", { name: "Barang 3" });
    await pilihBarang(b3, "A-2", "BARANG A2");
    await expect(b3).toContainText("Harga master belum ada. Isi harga petugas (lebih dari 0).");
    await b3.getByLabel("Harga").fill("15000");
    await expect(b3).toContainText("Harga petugas", NAV);
    await expect(m.locator(".fi-strip").getByText("1 barang memakai harga petugas (harga master belum ada).")).toBeVisible();
    await expect(simpanBtn).toBeEnabled();
    await simpanBtn.click();
    const dlg = page.getByRole("dialog", { name: "Simpan order untuk PELANGGAN A?" });
    await expect(dlg).toContainText("1 barang (harga master belum ada)");
    await dlg.getByRole("button", { name: "Simpan order" }).click();
    await expect(page).toHaveURL(new RegExp(`/orders/${ID_A}\\?baru=1$`), NAV);
    expect(log.simpan).toHaveLength(1);
    expect(log.simpan[0]).toMatchObject({ outlet: "PELANGGAN A", channel: "GT", customer_no: "C-01", sidik: log.cabang.log.sidik.at(-1) });
    // Harga HANYA untuk baris tanpa master; baris master tidak membawa price (server menolaknya).
    expect(log.simpan[0].lines).toEqual([{ code: "A-1", unit: "KRT", quantity: "5" }, { code: "A-4", unit: "LSN", quantity: "10" }, { code: "A-2", unit: "LSN", quantity: "1", price: "15000" }]);
    await expect(main(page).getByText("Order tersimpan. Promonya tidak berubah lagi.")).toBeVisible(NAV);
});

test("Order baru: sesudah tersimpan Simpan terkunci sampai halaman order terbuka — tidak tersimpan dua kali", async ({ page }) => {
    const log = await pasang(page);
    let lepas: () => void = () => {};
    const tahan = new Promise<void>((ok) => { lepas = ok; });
    // Tahan navigasi ke halaman order (host Next saja, bukan FastAPI) supaya keadaan "sudah tersimpan, belum pindah" bisa diuji.
    await page.route((u) => u.origin === ASAL && u.pathname === `/orders/${ID_A}`, async (r) => { await tahan; await r.continue(); });
    await page.goto("/orders/baru");
    const m = main(page);
    await pilihPelanggan(m, "PELANGGAN A", "PELANGGAN A");
    const b1 = m.getByRole("listitem", { name: "Barang 1" });
    await pilihBarang(b1, "A-1", "BARANG A\\b.*KRT");
    await b1.getByLabel("Satuan").selectOption("KRT");
    await expect(b1.getByLabel("Harga")).toHaveValue("576000", NAV);
    await page.getByRole("button", { name: "Simpan order…" }).click();
    const simpan = page.getByRole("dialog").getByRole("button", { name: "Simpan order", exact: true });
    await simpan.click();
    await expect.poll(() => log.simpan.length).toBe(1);
    await expect(simpan).toBeDisabled();
    await expect(simpan).toHaveAttribute("title", "Order sudah tersimpan; membuka halaman order…");
    await simpan.click({ force: true });
    lepas();
    await expect(page).toHaveURL(new RegExp(`/orders/${ID_A}\\?baru=1$`), NAV);
    expect(log.simpan).toHaveLength(1);
});

test("Order baru: galat server tampil di dialog apa adanya; penolakan berkode jadi kalimat + tindakan; simpan tidak pasti mengunci Simpan", async ({ page }) => {
    await pasang(page, { simpan: [
        { status: 422, body: { detail: "Channel outlet C-01 menurut master MT, bukan GT" } },
        { status: 409, body: { ok: false, detail: "Barang bukan barang cabang CABANG A milik pelanggan ini: A-1 (cabang CABANG B)", kode: "BARANG_BEDA_CABANG" } },
        { status: 502, html: HTML_502 },
    ] });
    await page.goto("/orders/baru");
    const m = main(page);
    await pilihPelanggan(m, "PELANGGAN A", "PELANGGAN A");
    const b1 = m.getByRole("listitem", { name: "Barang 1" });
    await pilihBarang(b1, "A-1", "BARANG A\\b.*KRT");
    await b1.getByLabel("Satuan").selectOption("KRT");
    await expect(b1.getByLabel("Harga")).toHaveValue("576000", NAV);
    const simpanBtn = page.getByRole("button", { name: "Simpan order…" });
    await simpanBtn.click();
    const dlg = page.getByRole("dialog");
    await dlg.getByRole("button", { name: "Simpan order" }).click();
    await expect(dlg.getByRole("alert")).toHaveText("Channel outlet C-01 menurut master MT, bukan GT");
    await dlg.getByRole("button", { name: "Simpan order" }).click();
    await expect(dlg.getByRole("alert")).toContainText("Barang bukan milik cabang pelanggan. Barang bukan barang cabang CABANG A");
    await expect(dlg.getByRole("alert")).toContainText("Hapus barang itu, lalu cari barang yang milik cabang pelanggan.");
    await expect(dlg.getByRole("alert")).not.toContainText("BARANG_BEDA_CABANG");
    await dlg.getByRole("button", { name: "Simpan order" }).click();
    await expect(dlg).toBeHidden();
    await expect(m.getByText("Hasil simpan belum pasti.")).toBeVisible();
    await expect(simpanBtn).toBeDisabled();
    await expect(simpanBtn).toHaveAttribute("title", /Periksa Order Masuk dulu/);
});

test("Order baru: harga petugas wajib sah (> 0) untuk baris tanpa master; satuan salah → satuan diperbaiki dulu", async ({ page }) => {
    const log = await pasang(page);
    let salah = false;
    log.cabang.opsi.preview = (b) => (salah && b.lines.some((l) => l.code === "A-2")
        ? { status: 409, body: { ok: false, kode: "SATUAN_SALAH", error: "Satuan LSN tidak ada untuk A-2 di Accurate (yang ada: PCS)", wrong_unit: [{ code: "A-2", unit: "LSN", known_units: ["PCS"] }] } }
        : undefined);
    await page.goto("/orders/baru");
    const m = main(page);
    await pilihPelanggan(m, "PELANGGAN A", "PELANGGAN A");
    const b1 = m.getByRole("listitem", { name: "Barang 1" });
    await pilihBarang(b1, "A-1", "BARANG A\\b.*KRT");
    await b1.getByLabel("Satuan").selectOption("KRT");
    await expect(b1.getByLabel("Harga")).toHaveValue("576000", NAV);
    const simpan = page.getByRole("button", { name: "Simpan order…" });
    await expect(simpan).toBeEnabled();

    await m.getByRole("button", { name: "Tambah barang" }).click();
    const b2 = m.getByRole("listitem", { name: "Barang 2" });
    await pilihBarang(b2, "A-2", "BARANG A2");
    await expect(b2).toContainText("Harga master belum ada", NAV);
    await expect(simpan).toHaveAttribute("title", "Isi harga barang 2 (harga master belum ada)");
    await b2.getByLabel("Harga").fill("0");
    await expect(simpan).toBeDisabled();
    await expect(simpan).toHaveAttribute("title", "Harga barang 2 harus angka lebih dari 0 (desimal pakai titik, maksimal 4 digit)");
    await b2.getByLabel("Harga").fill("-5");
    await expect(simpan).toHaveAttribute("title", "Harga barang 2 harus angka lebih dari 0 (desimal pakai titik, maksimal 4 digit)");
    await b2.getByLabel("Harga").fill("15000");
    await expect(simpan).toBeEnabled(NAV);

    salah = true;
    await b2.getByLabel("Jumlah").fill("2"); // memicu pratinjau ulang
    await expect(b2).toContainText("Satuan LSN tidak ada untuk A-2. Pilih PCS.", NAV);
    await expect(simpan).toBeDisabled();
    await expect(simpan).toHaveAttribute("title", "Perbaiki satuan barang 2");
});

test("Jawaban putus (tanpa sinyal) pada Simpan dan Antrekan = hasilnya belum pasti, bukan galat biasa", async ({ page }) => {
    const log = await pasang(page);
    await page.route((u) => u.host === "localhost:8000" && u.pathname === "/orders", (r) => (r.request().method() === "POST" ? r.abort("connectionreset") : r.fallback()));
    await page.goto("/orders/baru");
    const m = main(page);
    await pilihPelanggan(m, "PELANGGAN A", "PELANGGAN A");
    const b1 = m.getByRole("listitem", { name: "Barang 1" });
    await pilihBarang(b1, "A-1", "BARANG A\\b.*KRT");
    await b1.getByLabel("Satuan").selectOption("KRT");
    await expect(b1.getByLabel("Harga")).toHaveValue("576000", NAV);
    await page.getByRole("button", { name: "Simpan order…" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Simpan order", exact: true }).click();
    await expect(m.getByText("Hasil simpan belum pasti.")).toBeVisible();
    expect(log.simpan).toHaveLength(0); // diputus sebelum mock FastAPI mencatat

    await page.route((u) => /^\/api\/orders\/[^/]+\/invoice$/.test(u.pathname), (r) => {
        const b = r.request().method() === "POST" ? r.request().postDataJSON() as Record<string, unknown> | null : null;
        return b?.queue === true ? r.abort("connectionreset") : r.fallback();
    });
    await page.goto(`/orders/${ID_A}`);
    await page.getByRole("button", { name: "Masukkan ke antrean…" }).click(NAV);
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Salesman").selectOption("M-SLA", NAV);
    await dlg.getByRole("button", { name: "Masukkan ke antrean", exact: true }).click();
    await expect(dlg).toBeHidden();
    await expect(main(page).getByText("Belum pasti masuk antrean.")).toBeVisible();
});

test("Order baru: tanggal order dibekukan lewat tengah malam WITA — petugas yang memilih tanggal baru", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-10-06T15:59:30Z") }); // 23.59.30 WITA
    await pasang(page);
    await page.goto("/orders/baru");
    const m = main(page);
    const tanggal = m.getByLabel("Tanggal order");
    await expect(tanggal).toHaveValue("2026-10-06", NAV);
    await page.clock.runFor(61_000); // lewat 00.00 WITA; pemeriksa hari tiap 30 dtk
    await expect(m.getByText("Hari sudah berganti.")).toBeVisible();
    await expect(tanggal).toHaveValue("2026-10-06");
    await m.getByRole("button", { name: "Pakai 07/10/2026" }).click();
    await expect(tanggal).toHaveValue("2026-10-07");
});

test("Object Page: harga order vs master; Antrekan WAJIB salesman dan payload membawa salesman di setiap baris (C7)", async ({ page }) => {
    let antre = false;
    const log = await pasang(page, {
        invoiceGet: () => ({ body: { ok: true, outbox: antre ? { state: "queued", accurateNumber: null, lastError: null, updatedAt: "2026-10-06T01:52:00Z" } : null } }),
        invoicePost: (b) => { if (b.queue === true) antre = true; return { body: pratinjau(b) }; },
    });
    await page.goto(`/orders/${ID_A}`);
    const m = main(page);
    await expect(m.getByRole("heading", { name: "Order 8f1c0000", level: 1 })).toBeVisible(NAV);
    await expect(m.locator(".fi-oph")).toContainText("Siap masuk antrean");
    await expect(m.locator("table tr", { hasText: "BRG-A2" })).toContainText("Beda master");
    await expect(m.locator("table tr", { hasText: "BRG-A1" })).toContainText("Sama dengan master");
    await expect(m.getByText("1 barang beda dari master (tetap bisa masuk antrean)")).toBeVisible();
    await expect(m.getByText("Untung 1 barang di bawah batas perusahaan.")).toBeVisible(); await expect(m.getByText("BARANG A2 (KRT): untung 3,1%, batasnya 8%")).toBeVisible();
    await page.getByRole("button", { name: "Masukkan ke antrean…" }).click();
    const dlg = page.getByRole("dialog", { name: "Masukkan faktur Order 8f1c0000 ke antrean?" });
    const tombolAntre = dlg.getByRole("button", { name: "Masukkan ke antrean", exact: true });
    await expect(tombolAntre).toBeDisabled();
    await expect(tombolAntre).toHaveAttribute("title", "Pilih salesman dulu");
    await expect(dlg).toContainText("CABANG A · seri faktur cabang ini");
    // O2: daftar salesman = cabang PELANGGAN order (cabangnya dari pratinjau), bukan semua salesman Accurate.
    await expect(dlg.getByLabel("Salesman").locator("option")).toHaveText(["Pilih salesman", "M-SLA · SALES A", "M-SLB · SALES B"], NAV);
    await expect(dlg).toContainText("Hanya salesman cabang CABANG A (cabang pelanggan order ini).");
    expect(log.cabang.log.salesmen.map((u) => u.search)).toEqual(["?branchId=50"]);
    await expect(dlg).toContainText("06/10/2026 (tanggal order; bisa diganti saat Kirim)");
    await expect(dlg).toContainText("Netto Rp 3.411.600 + PPN 11% = Rp 3.786.876 (estimasi)");
    await expect(dlg).toContainText("1 barang beda dari master");
    await dlg.getByLabel("Salesman").selectOption("M-SLA");
    await expect(dlg).toContainText("M-SLA · SALES A, di setiap baris faktur");
    await expect(tombolAntre).toBeEnabled();
    expect(log.invoicePosts.at(-1)).toEqual({ queue: false, salesman: "M-SLA" });
    await tombolAntre.click();
    await expect(dlg).toBeHidden();
    expect(log.invoicePosts.at(-1)).toEqual({ queue: true, salesman: "M-SLA" });
    await expect(m.getByText("Order 8f1c0000 masuk Antrean Faktur.")).toBeVisible();
    await expect(m.locator(".fi-oph")).toContainText("Di antrean");
    await expect(page.getByRole("button", { name: "Masukkan ke antrean…" })).toBeDisabled();
    await page.screenshot({ path: "test-results/order-masuk/detail-antre.png", fullPage: true });
});

test("Antrekan: salesman cabang lain ditolak server = kalimat yang menyebut sebabnya + Antrekan terkunci; daftar kosong/gagal = penjelasan, bukan semua salesman", async ({ page }) => {
    let tolakSalesman = true;
    const log = await pasang(page, {
        invoicePost: (b) => (b.queue !== true && b.salesman === "M-SLA" && tolakSalesman
            ? { status: 409, body: { ok: false, kode: "SALESMAN_BEDA_CABANG", error: "Salesman M-SLA (CABANG B) bukan salesman cabang pelanggan (CABANG A)." } }
            : { body: pratinjau(b) }),
    });
    await page.goto(`/orders/${ID_A}`);
    await page.getByRole("button", { name: "Masukkan ke antrean…" }).click(NAV);
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Salesman").selectOption("M-SLA", NAV);
    await expect(dlg.getByRole("alert").filter({ hasText: "Salesman ini tidak bisa dipakai." })).toBeVisible(NAV);
    await expect(dlg.getByRole("alert")).toContainText("Salesman bukan dari cabang pelanggan. Salesman M-SLA (CABANG B) bukan salesman cabang pelanggan (CABANG A).");
    await expect(dlg.getByRole("alert")).toContainText("Pilih salesman dari daftar (hanya salesman cabang pelanggan).");
    await expect(dlg.getByRole("alert")).not.toContainText("SALESMAN_BEDA_CABANG");
    await expect(dlg.getByRole("button", { name: "Masukkan ke antrean", exact: true })).toBeDisabled();
    await dlg.getByLabel("Salesman").selectOption("M-SLB");
    await expect(dlg.getByRole("button", { name: "Masukkan ke antrean", exact: true })).toBeEnabled(NAV);
    expect(log.cabang.log.salesmen.every((u) => u.searchParams.get("branchId") === "50")).toBe(true);
    await dlg.getByRole("button", { name: "Batal" }).click();

    // Daftar salesman cabang itu kosong: penjelasan yang menyebut cabangnya, bukan daftar semua cabang.
    tolakSalesman = false;
    await page.route((u) => u.pathname === "/api/orders/salesmen", (r) => r.fulfill(json({ ok: true, salesmen: [] })));
    await page.getByRole("button", { name: "Masukkan ke antrean…" }).click();
    await expect(dlg.getByText("Belum ada salesman aktif di cabang CABANG A.")).toBeVisible(NAV);
    await expect(dlg).toContainText("Faktur harus memakai salesman cabang pelanggan. Tambahkan atau aktifkan karyawan itu di Accurate");
    await expect(dlg.getByRole("button", { name: "Masukkan ke antrean", exact: true })).toBeDisabled();
    await dlg.getByRole("button", { name: "Batal" }).click();

    // Daftar gagal dimuat: galat + Coba lagi, bukan kosong.
    let gagal = true;
    await page.route((u) => u.pathname === "/api/orders/salesmen", (r) => (gagal ? r.fulfill(json({ ok: false, error: "Gagal membaca master pegawai" }, 500)) : r.fulfill(json({ ok: true, salesmen: [{ number: "M-SLA", name: "SALES A", branchId: 50 }] }))));
    await page.getByRole("button", { name: "Masukkan ke antrean…" }).click();
    await expect(dlg.getByRole("alert").filter({ hasText: "Daftar salesman gagal dimuat." })).toBeVisible(NAV);
    await expect(dlg.getByText("Belum ada salesman aktif")).toHaveCount(0);
    gagal = false;
    await dlg.getByRole("button", { name: "Coba lagi" }).click();
    await expect(dlg.getByLabel("Salesman").locator("option")).toHaveText(["Pilih salesman", "M-SLA · SALES A"], NAV);
});

test("Antrekan: cabang pelanggan tak terbaca (pratinjau gagal) = daftar salesman TIDAK dimuat tanpa batas cabang", async ({ page }) => {
    const log = await pasang(page, { invoicePost: () => ({ status: 409, body: { ok: false, error: "Pelanggan C-A001-KN belum punya cabang di Accurate, jadi cabang fakturnya belum bisa ditentukan" } }) });
    await page.goto(`/orders/${ID_A}`);
    await page.getByRole("button", { name: "Masukkan ke antrean…" }).click(NAV);
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByRole("alert").filter({ hasText: "Daftar salesman gagal dimuat." })).toBeVisible(NAV);
    await expect(dlg).toContainText("Cabang pelanggan order ini belum terbaca, jadi salesman cabangnya belum bisa dimuat.");
    await expect(dlg.getByRole("button", { name: "Masukkan ke antrean", exact: true })).toBeDisabled();
    expect(log.cabang.log.salesmen).toHaveLength(0);
});

test("Object Page: ditolak tampil di dialog; antre tidak pasti → belum pasti + muat ulang + kunci", async ({ page }) => {
    let jawab: "tolak" | "ragu" = "tolak";
    let galatBaca = false;
    const log = await pasang(page, {
        invoiceGet: () => galatBaca ? { body: { ok: false, error: "Gagal membaca antrean" }, status: 500 } : { body: { ok: true, outbox: null } },
        invoicePost: (b) => b.queue !== true ? { body: pratinjau(b) }
            : jawab === "tolak" ? { status: 409, body: { ok: false, error: "Satuan LSN tidak ada di master satuan Accurate" } } : { status: 504, html: HTML_502 },
    });
    await page.goto(`/orders/${ID_A}`);
    const m = main(page);
    await page.getByRole("button", { name: "Masukkan ke antrean…" }).click(NAV);
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Salesman").selectOption("M-SLB");
    const antre = dlg.getByRole("button", { name: "Masukkan ke antrean", exact: true });
    await expect(antre).toBeEnabled();
    const getSebelumTolak = log.invoiceGets;
    await antre.click();
    await expect(dlg.getByRole("alert")).toHaveText("Satuan LSN tidak ada di master satuan Accurate");
    // 409 = keadaan server berbeda dari layar → status antrean halaman dibaca ulang.
    await expect.poll(() => log.invoiceGets).toBeGreaterThan(getSebelumTolak);
    jawab = "ragu";
    galatBaca = true;
    const getSebelum = log.invoiceGets;
    await antre.click();
    await expect(dlg).toBeHidden();
    await expect(m.getByText("Belum pasti masuk antrean.")).toBeVisible();
    await expect(m.getByText(/504|Bad Gateway/)).toHaveCount(0);
    await expect.poll(() => log.invoiceGets).toBeGreaterThan(getSebelum);
    const tombol = page.getByRole("button", { name: "Masukkan ke antrean…" });
    await expect(tombol).toBeDisabled();
    await expect(tombol).toHaveAttribute("title", "Status Antrean Faktur belum terbaca; muat ulang dulu");
});

test("Object Page: tidak ditemukan ≠ galat; Butuh harga terkunci beralasan", async ({ page }) => {
    await pasang(page, { detail: {
        [ID_C]: { status: 502, html: HTML_502 },
        [ID_B]: { body: { ok: true, order: { ...ORDERS[1], note: "", sources: [], rules: [], lines: [{ code: "BRG-A1", unit: "KRT", quantity: "2", price: "" }] } } },
    } });
    await page.goto(`/orders/${ID_D}`);
    const m = main(page);
    await expect(m.getByText("Order tidak ditemukan")).toBeVisible(NAV);
    await page.goto(`/orders/${ID_C}`);
    await expect(m.getByRole("heading", { name: "Order gagal dimuat" })).toBeVisible(NAV);
    await expect(m.getByText(/bukan berarti ordernya tidak ada/)).toBeVisible();
    await expect(m.getByText("Order tidak ditemukan")).toHaveCount(0);
    await page.goto(`/orders/${ID_B}`);
    await expect(m.locator(".fi-oph")).toContainText("Butuh harga", NAV);
    const tombol = page.getByRole("button", { name: "Masukkan ke antrean…" });
    await expect(tombol).toBeDisabled();
    await expect(tombol).toHaveAttribute("title", /Butuh harga/);
});

test("Object Page: status antrean belum terbaca → tidak ada langkah tahap yang disorot sebagai posisi order", async ({ page }) => {
    await pasang(page, { invoiceGet: () => ({ body: { ok: false, error: "Gagal membaca antrean" }, status: 500 }) });
    await page.goto(`/orders/${ID_A}`);
    const m = main(page);
    await expect(m.getByText("Status Antrean Faktur belum terbaca.")).toBeVisible(NAV);
    const tahap = m.getByRole("list", { name: "Tahap order" });
    await expect(tahap.locator('[aria-current="step"]')).toHaveCount(0);
    await expect(m.locator(".fi-oph")).toContainText("status antrean belum terbaca");
});

test("Ponsel 390 px: daftar, Order baru, dan halaman order tanpa gulir menyamping", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await pasang(page);
    await page.goto("/orders");
    await expect(main(page).getByRole("heading", { name: "Order Masuk", level: 1 })).toBeVisible(NAV);
    await expect(main(page).getByRole("list", { name: /^Order/ }).first()).toBeVisible();
    await tanpaGulirSamping(page);
    await page.goto("/orders/baru");
    await expect(main(page).getByRole("heading", { name: "Order baru", level: 1 })).toBeVisible(NAV);
    await tanpaGulirSamping(page);
    await page.goto(`/orders/${ID_A}`);
    await expect(main(page).getByRole("heading", { name: "Order 8f1c0000", level: 1 })).toBeVisible(NAV);
    await tanpaGulirSamping(page);
    await page.screenshot({ path: "test-results/order-masuk/detail-390.png", fullPage: true });
});
