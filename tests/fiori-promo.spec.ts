/*
 * Tujuan: Fiori S4a Promo — Rekap (kartu, tak bertuan → Normalisasi, galat bukan nol), Normalisasi (kelompok, dialog Golongkan/Batalkan),
 *   Aturan (status, detail + artinya, BL-52, Hapus dan Impor lewat dialog, Daftar outlet), Summary (draf, siklus, Terbitkan dengan centang, gerbang faktur).
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true = izin admin): `npx playwright test tests/fiori-promo.spec.ts`.
 * Dependensi: /api/* di-mock dengan page.route; FastAPI Summary (dev: http://localhost:8000) di-mock dengan header CORS.
 * Side Effects: Tangkapan di test-results/.
 */
import { expect, test, type Page, type Route } from "@playwright/test";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const path = (p: string) => (url: URL) => url.pathname === p;
const NAV = { timeout: 60_000 } as const;
const cors = (r: Route) => ({ "access-control-allow-origin": r.request().headers()["origin"] ?? "*", "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type, x-csrf-token", "access-control-allow-methods": "GET, POST, PUT, OPTIONS" });
const fastapi = (r: Route, body: unknown, status = 200) => r.request().method() === "OPTIONS"
    ? r.fulfill({ status: 204, headers: cors(r) })
    : r.fulfill({ status, headers: { ...cors(r), "content-type": "application/json" }, body: JSON.stringify(body) });

const ATURAN = [
    { id: 405, suratProgram: "BP2610009096", promoGroup: "SLEEK BABY", promoLabel: "Sleek Oktober", benefitType: "DISC_PCT", benefitValue: "3", benefitBeban: "PRINCIPAL", itemCode: "SBB200", itemName: "SLEEK BABY BATH 200 ML", customerCode: "", periodStart: "2026-10-01", periodEnd: "2026-10-31", tierNo: 1, outletList: "", outletListMode: "" },
];
const ROWS = [
    { bucket: "unowned", invoiceNo: "INV/2610/KN01388", invoiceId: "i1", lineKey: "l1", transDate: "2026-10-06", branchName: "KINO", customerNo: "C-1", customerName: "TK SINAR JAYA", itemCode: "SBB200", itemName: "SLEEK BABY BATH 200 ML", positions: "1", percent: 3, amount: 12735, suratProgram: "", promoGroup: "", reason: "Tidak ada aturan principal di posisi 1", calonAturan: { principal: [405], distributor: [] } },
    { bucket: "unowned", invoiceNo: "INV/2610/KN01391", invoiceId: "i2", lineKey: "l2", transDate: "2026-10-06", branchName: "KINO", customerNo: "C-2", customerName: "ALFAMART PETTARANI", itemCode: "SBB200", itemName: "SLEEK BABY BATH 200 ML", positions: "1", percent: 3, amount: 5000, suratProgram: "", promoGroup: "", reason: "Nominal berubah sesudah diputuskan", calonAturan: { principal: [405], distributor: [] }, bekasNormalisasi: "principal" },
    { bucket: "principal", invoiceNo: "INV/2610/KN01387", invoiceId: "i3", lineKey: "l3", transDate: "2026-10-05", branchName: "KINO", customerNo: "C-3", customerName: "UD MAJU", itemCode: "SBB200", itemName: "SLEEK", positions: "1", percent: 3, amount: 9000, suratProgram: "BP2610009096", promoGroup: "SLEEK BABY", reason: "", aturanId: 405 },
];
const RECAP = {
    ok: true, from: "2026-10-01", to: "2026-10-31", principal: "", principals: ["KINO NON FOOD"], invoicesInRange: 612, invoicesWithoutDetail: 3, rules: 128, webInvoiceIds: ["i1"], aturan: ATURAN,
    recap: { invoices: 609, lines: 4812, gross: 1_920_000_000, distributor: 2_500_000, principal: 18_250_000.5, unowned: 17735, rows: ROWS,
        programs: [{ key: "BP2610009096|SLEEK BABY", suratProgram: "BP2610009096", promoLabel: "Sleek Oktober", promoGroup: "SLEEK BABY", amount: 9000, lines: 1, invoices: 1, normalisasi: 9000, normalisasiBaris: 1 }],
        tarifMenganggur: [{ customerCode: "C-AL0063", tierNo: 4, benefitValue: "2.25", benefitBeban: "PRINCIPAL", suratProgram: "TARIF", promoLabel: "Alfamart", outletBertransaksi: true }],
        outletTanpaAturan: [{ customerNo: "C-2", customerName: "ALFAMART PETTARANI", amount: 5000, lines: 1, positions: ["1"], percents: [3] }] },
};
const hari = new Date(); const ymd = (d: Date) => d.toISOString().slice(0, 10);
const RULES = [
    { id: 412, principal: "KINO NON FOOD", suratProgram: "BP2610009097", promoLabel: "", promoGroup: "ESKULIN", itemCode: "ESK100", itemName: "ESKULIN COLOGNE", customerCode: "", periodStart: ymd(new Date(hari.getTime() - 5 * 864e5)), periodEnd: ymd(new Date(hari.getTime() + 20 * 864e5)), active: true, tierNo: 1, triggerQty: "30", triggerUnit: "PCS", benefitType: "BONUS_QTY", benefitValue: "1", benefitUnit: "", benefitBeban: "PRINCIPAL", channel: "", outletList: "LOYALTY", outletListMode: "INCLUDE", note: "", importedBy: "maya@x", source: "surat", sourceRef: "6ea38247" },
    { id: 420, principal: "KINO NON FOOD", suratProgram: "BP2610009096", promoLabel: "", promoGroup: "SLEEK", itemCode: "SBB200", itemName: "SLEEK BABY BATH 200 ML", customerCode: "", periodStart: null, periodEnd: null, active: false, tierNo: 1, triggerQty: "12", triggerUnit: "PCS", benefitType: "DISC_PCT", benefitValue: "1.5", benefitUnit: "%", benefitBeban: "PRINCIPAL", channel: "GT", outletList: "", outletListMode: "", note: "", importedBy: "maya@x", source: "manual", sourceRef: "" },
    { id: 377, principal: "KINO NON FOOD", suratProgram: "TARIF", promoLabel: "", promoGroup: "", itemCode: "", itemName: "", customerCode: "C-AL0063", periodStart: null, periodEnd: null, active: true, tierNo: 4, triggerQty: "0", triggerUnit: "PCS", benefitType: "DISC_PCT", benefitValue: "2.25", benefitUnit: "%", benefitBeban: "PRINCIPAL", channel: "", outletList: "", outletListMode: "", note: "", importedBy: "x", source: "excel", sourceRef: "" },
];

async function noOverflow(page: Page) {
    expect(await page.evaluate(() => { const m = document.querySelector("main"); return document.documentElement.scrollWidth <= innerWidth && (!m || m.scrollWidth <= m.clientWidth + 1); })).toBe(true);
}
test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
    page.on("dialog", (d) => { throw new Error(`window.${d.type()} masih dipakai: ${d.message()}`); });
});

test("Rekap: kartu beban, Tak bertuan menuju Normalisasi dengan periode, rincian; galat tidak tampil sebagai nol", async ({ page }) => {
    let gagal = false;
    await page.route(path("/api/promo-recap"), (r) => gagal ? r.fulfill(json({ ok: false, error: "statement timeout" }, 500)) : r.fulfill(json(RECAP)));
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/rekap-promo", NAV);
    const main = page.locator("main");
    await expect(main.getByRole("button", { name: /Klaim principal/ })).toContainText("Rp 18.250.000,50", NAV);
    await expect(main.getByRole("button", { name: /Beban distributor/ })).toContainText("Rp 2.500.000");
    const tak = main.getByRole("link", { name: /Belum dikenali/ });
    await expect(tak).toHaveAttribute("href", /\/normalisasi-diskon\?from=\d{4}-\d{2}-\d{2}&to=/);
    await expect(main.getByText("Rp 17.735 potongan belum bisa dipertanggungjawabkan.")).toBeVisible();
    await expect(main.getByRole("region", { name: "Tarif yang tidak terpakai" })).toContainText("2,25% di kolom 4"); // kolom setengah lebar: tabel tampil sebagai daftar
    await main.getByRole("button", { name: "Lihat rincian", exact: true }).click();
    await expect(main.getByRole("region", { name: "Rincian Belum dikenali" })).toContainText("2 baris");
    await page.screenshot({ path: "test-results/fiori-rekap-promo.png", fullPage: true });
    gagal = true;
    await page.reload();
    await expect(main.getByRole("alert")).toContainText("Rekap gagal dimuat", NAV);
    await expect(main.getByText("Rp 0")).toHaveCount(0);
});

test("Normalisasi: tiga kelompok, Golongkan lewat dialog mengirim aturan dasar; Batalkan lewat dialog", async ({ page }) => {
    const kirim: unknown[] = [];
    await page.route(path("/api/promo-recap"), (r) => r.fulfill(json(RECAP)));
    await page.route(path("/api/promo-recap/normalisasi"), (r) => { kirim.push({ m: r.request().method(), b: r.request().postDataJSON() }); return r.fulfill(json({ ok: true, disimpan: 1, dicabut: 1 })); });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/normalisasi-diskon?from=2026-10-01&to=2026-10-31", NAV);
    const main = page.locator("main");
    const segs = main.getByRole("group", { name: "Kelompok potongan" });
    await expect(segs).toContainText("Belum dikenali 1", NAV);
    await expect(segs).toContainText("Perlu diputuskan ulang 1");
    await expect(segs).toContainText("Sudah digolongkan 1");
    const tabel = main.getByRole("table", { name: "Belum dikenali" });
    await expect(tabel).toContainText("web");
    await tabel.getByRole("checkbox", { name: /Pilih i1|Pilih unowned/ }).or(tabel.locator("tbody input[type=checkbox]").first()).first().check();
    await main.getByRole("button", { name: "Golongkan…" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByRole("button", { name: "Golongkan" })).toBeDisabled();
    await dlg.getByLabel("Beban").selectOption("principal");
    await dlg.getByLabel(/Aturan promo dasar/).selectOption("BP2610009096");
    await page.screenshot({ path: "test-results/fiori-normalisasi-dialog.png" });
    await dlg.getByRole("button", { name: "Golongkan sebagai Klaim principal" }).click();
    await expect(dlg).toBeHidden();
    expect(kirim[0]).toMatchObject({ m: "POST", b: { bucket: "principal", rows: [{ promoRuleId: 405, lineKey: "l1" }] } });
    await expect(main.getByRole("status").filter({ hasText: "digolongkan sebagai Klaim principal" })).toBeVisible();
    await segs.getByRole("button", { name: /Sudah digolongkan/ }).click();
    await main.getByRole("table", { name: "Sudah digolongkan" }).locator("tbody input[type=checkbox]").first().check();
    await main.getByRole("button", { name: /Batalkan 1 penggolongan/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Batalkan penggolongan" }).click();
    expect(kirim[1]).toMatchObject({ m: "DELETE", b: { keys: [{ lineKey: "l3", positions: "1" }] } });
});

test("Aturan: status tersaring, detail + artinya, BL-52, Hapus dan Impor lewat dialog (principal wajib, pratinjau dulu)", async ({ page }) => {
    const hapus: string[] = []; const impor: string[] = [];
    await page.route(path("/api/promo-rule"), (r) => {
        if (r.request().method() === "DELETE") { hapus.push(r.request().url()); return r.fulfill(json({ ok: true, deleted: 1 })); }
        return r.fulfill(json({ ok: true, rules: RULES, principals: ["KINO NON FOOD"], total: 3, truncated: 0 }));
    });
    await page.route(path("/api/promo-recap"), async (r) => {
        const body = r.request().postDataBuffer()?.toString("latin1") ?? "";
        impor.push(body);
        return r.fulfill(json({ ok: true, rows: 22, programs: 4, tingkatFaktur: 0, tarifOutlet: 0, outlet: 0, issues: [] }));
    });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/aturan-promo", NAV);
    const main = page.locator("main");
    const daftar = main.getByRole("list", { name: "Daftar aturan" });
    await expect(daftar.getByRole("button")).toHaveCount(2, NAV); // nonaktif #420 tersembunyi di saringan bawaan
    await main.getByLabel("Status").selectOption("semua");
    await expect(daftar.getByRole("button", { name: /#420/ })).toContainText("Nonaktif");
    await daftar.getByRole("button", { name: /#412/ }).click();
    const detail = main.getByRole("region", { name: "Detail aturan" });
    await expect(detail.getByRole("heading", { name: "Aturan #412" })).toBeVisible();
    await expect(detail).toContainText("peserta LOYALTY");
    await expect(detail).toContainText("klaim principal");
    await detail.getByLabel("Minimal belanja").fill("24");
    await expect(detail.getByText("Mengubah aturan asal surat menjadikannya aturan manual.")).toBeVisible();
    await expect(detail.getByLabel("Usulan BL-52")).toBeVisible();
    await page.screenshot({ path: "test-results/fiori-aturan-promo.png", fullPage: true });
    await detail.getByRole("button", { name: "Batal" }).click();
    await detail.getByRole("button", { name: "Hapus…" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Hapus aturan" }).click();
    expect(hapus[0]).toContain("ids=412");

    await main.getByRole("button", { name: "Impor Excel…" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByRole("button", { name: "Pratinjau" })).toBeDisabled();
    await dlg.getByLabel("Principal").fill("godrej");
    await dlg.getByLabel("Berkas Excel").setInputFiles({ name: "aturan.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("x") });
    await dlg.getByRole("button", { name: "Pratinjau" }).click();
    await expect(dlg).toContainText("22 baris · 4 program");
    await dlg.getByRole("button", { name: "Muat aturan" }).click();
    await expect(dlg).toBeHidden();
    expect(impor[0]).toContain("GODREJ"); expect(impor[0]).toMatch(/name="apply"\r\n\r\nfalse/);
    expect(impor[1]).toMatch(/name="apply"\r\n\r\ntrue/);
});

test("Daftar outlet: tali daftar terlihat; keluarkan anggota lewat dialog", async ({ page }) => {
    let dihapus = "";
    await page.route(path("/api/promo-rule"), (r) => r.fulfill(json({ ok: true, rules: RULES, principals: [], total: 3 })));
    await page.route(path("/api/promo-outlet"), (r) => {
        if (r.request().method() === "DELETE") { dihapus = r.request().url(); return r.fulfill(json({ ok: true, deleted: 1 })); }
        return r.fulfill(json({ ok: true, distCode: "1201671", programs: [], lists: [{ name: "LOYALTY", members: 1, tiers: {}, linked: [{ suratProgram: "BP2610009097", mode: "INCLUDE", rules: 3 }] }, { name: "MSG", members: 0, tiers: {}, linked: [] }],
            members: [{ id: 7, listName: "LOYALTY", customerCode: "C-WIN013", customerName: "TK WINDA", tier: "", sourceCode: "22160031402", periodStart: "2026-10-01", periodEnd: "2026-12-31", active: true, note: "", importedBy: "x" }] }));
    });
    await page.goto("/aturan-promo", NAV);
    const main = page.locator("main");
    await main.getByRole("group", { name: "Bagian" }).getByRole("button", { name: "Daftar outlet peserta" }).click(NAV);
    const chips = main.getByRole("list", { name: "Daftar dan aturan yang memakainya" });
    await expect(chips).toContainText("BP2610009097 (hanya)");
    await expect(chips).toContainText("belum dipakai aturan");
    // Nama daftar awal = daftar pertama dari server, bukan nama bawaan literal (owner 27 Okt, audit No 79).
    await expect(main.getByLabel("Nama daftar (berkas terpisah)")).toHaveValue("LOYALTY");
    await main.getByRole("table", { name: "Anggota daftar" }).getByRole("button", { name: "Keluarkan C-WIN013" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Keluarkan" }).click();
    expect(dihapus).toContain("ids=7");
});

test("Daftar outlet: unggah dua langkah (pilih berkas lalu dialog dengan berkas, kode distributor, daftar); batal tidak mengirim", async ({ page }) => {
    const kirim: string[] = [];
    await page.route(path("/api/promo-rule"), (r) => r.fulfill(json({ ok: true, rules: RULES, principals: [], total: 3 })));
    await page.route(path("/api/promo-outlet"), (r) => {
        if (r.request().method() === "POST") { kirim.push(r.request().postDataBuffer()?.toString("latin1") ?? ""); return r.fulfill(json({ ok: true, ditambah: 4, diminta: 4, listName: "DAFTAR A", kembar: 0, ditolak: [] })); }
        return r.fulfill(json({ ok: true, distCode: "0000001", programs: [], lists: [{ name: "DAFTAR A", members: 0, tiers: {}, linked: [] }], members: [] }));
    });
    await page.goto("/aturan-promo", NAV);
    const main = page.locator("main");
    await main.getByRole("group", { name: "Bagian" }).getByRole("button", { name: "Daftar outlet peserta" }).click(NAV);
    const berkas = main.getByLabel("Unggah surat / berkas");
    await berkas.setInputFiles({ name: "peserta-a.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("x") });
    // Memilih berkas belum menulis apa pun: dialog menyebut berkas, kode distributor, dan akibatnya.
    let dlg = page.getByRole("dialog");
    await expect(dlg.getByRole("heading", { name: "Muat peserta-a.xlsx ke daftar outlet?" })).toBeVisible(NAV);
    await expect(dlg).toContainText("0000001");
    await expect(dlg).toContainText("DAFTAR A, dipakai bila berkas bukan surat"); // daftar pertama dari server (No 79)
    await expect(dlg).toContainText("semua aturan surat itu memakai daftar ini");
    expect(kirim).toEqual([]);
    await dlg.getByRole("button", { name: "Batal" }).click();
    expect(kirim).toEqual([]);
    await berkas.setInputFiles({ name: "peserta-a.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("x") });
    dlg = page.getByRole("dialog");
    await dlg.getByRole("button", { name: "Muat daftar" }).click();
    await expect(dlg).toBeHidden();
    expect(kirim).toHaveLength(1);
    expect(kirim[0]).toContain('name="distCode"');
    expect(kirim[0]).toContain("peserta-a.xlsx");
    expect(kirim[0]).toContain('name="listName"' + String.fromCharCode(13, 10, 13, 10) + 'DAFTAR A');
    await expect(main.getByRole("status").filter({ hasText: "4 outlet masuk daftar DAFTAR A" })).toBeVisible();
});

test("Gerbang faktur: pengajuan yang ditolak server tetap di dialog dengan sebabnya, daftar yang ditolak ada di strip halaman", async ({ page }) => {
    const entri = { draft_id: "lain1", title: "Principal A Okt", published_at: "2026-10-02", surat_program: "SURAT-A/10", principal: "PRINCIPLE A", nama_program: "Program A", kelompok: "", period: { start: "2026-10-01", end: "2026-10-31" }, programs: 3, codes: ["A"], sudahDimuat: false };
    await page.route((u) => u.host === "localhost:8000", (r) => fastapi(r, { ok: true, principles: {}, drafts: [] }));
    await page.route(path("/api/promo-rule/from-summary"), (r) => {
        if (r.request().method() === "POST") return r.fulfill(json({ ok: false, error: "Surat ini punya aturan yang diketik manual.", ditolak: ["Program rafaksi tidak bisa dinyatakan utuh"] }, 409));
        if (new URL(r.request().url()).searchParams.get("simulate")) return r.fulfill(json({ ok: true, simulasi: { ok: true, suratProgram: "SURAT-A/10", ruleCount: 3, groups: [], refused: [], notes: [], warnings: [], trial: { lines: 10, explained: 10, noDiscount: 0, unexplained: [] } },
            persetujuan: { dicentang: true, dicentangOleh: "Maya", dicentangPada: "2026-10-06T02:00:00Z", catatan: "", buktiNama: "ttd.pdf", buktiUkuran: 20480, buktiOleh: "Maya", buktiPada: "2026-10-06T02:00:00Z" } }));
        return r.fulfill(json({ ok: true, published: [entri] }));
    });
    await page.goto("/summary", NAV);
    const gerbang = page.locator("main").getByRole("region", { name: "Langkah berikutnya: persetujuan" });
    await gerbang.getByRole("table", { name: "Publikasi Summary" }).getByRole("button", { name: "Simulasikan" }).click(NAV);
    await gerbang.getByRole("button", { name: "Ajukan ke SM…" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByRole("button", { name: "Ajukan", exact: true }).click();
    await expect(dlg.getByRole("alert")).toContainText("Surat ini punya aturan yang diketik manual.");
    await expect(dlg).toBeVisible(); // konteks tidak hilang
    await expect(gerbang.getByText("Program rafaksi tidak bisa dinyatakan utuh").first()).toBeVisible();
});

test("Summary: buka draf, siklus, Terbitkan butuh centang; gerbang faktur menunggu bukti dan pernyataan", async ({ page }) => {
    const publish: unknown[] = [];
    const draft = { id: "6ea38247aa", revision: 3, status: "draft", title: "Summary KINO NON FOOD Oktober", content: { rows: [{ id: "r1", no: "1", principle: "KINO NON FOOD", surat_program: "BP2610009096", nama_program: "Sleek", kelompok: "SLEEK BABY", variant: "", gramasi: "", kemasan: "", ketentuan: "12", benefit_type: "DISC_PCT", benefit: "3", periode_start: "2026-10-01", periode_end: "2026-10-31" }], extraction: { warnings: ["angka 3% terbaca dari halaman 2 yang buram"] }, period: ["2026-10-01", "2026-10-31"] } };
    const rules = [{ id: "p1", name: "SLEEK BABY", channel: "GT", start: "2026-10-01", end: "2026-10-31", unit: "PCS", codes: ["SBB200"], mix: false, stacking: false, threshold: "qty", tiers: [{ minimum: "12", percentages: ["3"], rupiah: "0" }] }];
    await page.route((u) => u.host === "localhost:8000", (r) => {
        const p = new URL(r.request().url()).pathname;
        if (p === "/api/principles") return fastapi(r, { ok: true, principles: { k1: { name: "KINO NON FOOD", filename: "kino.xlsx" } } });
        if (p === "/api/me") return fastapi(r, { csrf_token: "t" });
        if (p === "/summary/library") return fastapi(r, { ok: true, drafts: [{ id: draft.id, title: draft.title, status: "draft", revision: 3, updated_at: "2026-10-05T08:02:00Z" }] });
        if (p === `/summary/library/${draft.id}`) return fastapi(r, { ok: true, draft, programs: rules, issues: [] });
        if (p === `/summary/library/${draft.id}/publish`) { if (r.request().method() === "POST") publish.push(r.request().postDataJSON()); return fastapi(r, { ok: true, draft: { ...draft, status: "published", revision: 4 }, programs: rules, issues: [] }); }
        return fastapi(r, { ok: true });
    });
    await page.route(path("/api/promo-rule/from-summary"), (r) => new URL(r.request().url()).searchParams.get("simulate")
        ? r.fulfill(json({ ok: true, simulasi: { ok: true, suratProgram: "BP2610009096", ruleCount: 22, groups: [], refused: [], notes: [], warnings: [], trial: { lines: 612, explained: 609, noDiscount: 0, unexplained: [] } }, persetujuan: { dicentang: false, dicentangOleh: "", dicentangPada: null, catatan: "", buktiNama: "", buktiUkuran: 0, buktiOleh: "", buktiPada: null } }))
        : r.fulfill(json({ ok: true, published: [{ draft_id: "lain1", title: "Godrej Okt", published_at: "2026-10-02", surat_program: "GDI/10", principal: "GODREJ", nama_program: "Hit", kelompok: "", period: { start: "2026-10-01", end: "2026-10-31" }, programs: 3, codes: ["A"], sudahDimuat: false }] })));
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/summary", NAV);
    const main = page.locator("main");
    await expect(main.getByText("Belum ada draf Summary")).toBeVisible(NAV);
    await main.getByLabel("Buka draf tersimpan").selectOption(draft.id);
    await expect(main.getByRole("heading", { level: 1, name: draft.title })).toBeVisible();
    await expect(main.getByRole("list", { name: "Tahapan Summary" }).locator('[aria-current="step"]')).toContainText("Terbit");
    await expect(main.getByText("1 catatan pembacaan:")).toBeVisible();
    // Urutan bagian mengikuti siklus (Surat di atas Gerbang faktur) dan hanya aksi tahap aktif yang primary (Terbitkan di footer).
    const yAtas = async (nama: string) => (await main.getByRole("region", { name: nama }).boundingBox())!.y;
    expect(await yAtas("Surat")).toBeLessThan(await yAtas("Langkah berikutnya: persetujuan"));
    expect(await yAtas("Aturan tersusun")).toBeLessThan(await yAtas("Dipakai di mana"));
    await expect(main.locator("button.fi-btn--primary:visible")).toHaveCount(1);
    await expect(main.getByRole("table", { name: "Aturan tersusun" })).toContainText("diskon 3%");
    await expect(main.getByLabel("Usulan BL-51")).toBeVisible();
    await page.screenshot({ path: "test-results/fiori-summary.png", fullPage: true });
    await main.locator(".fi-ftb").getByRole("button", { name: "Terbitkan…" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByRole("button", { name: "Terbitkan" })).toBeDisabled();
    await dlg.getByLabel("Saya sudah membandingkan draf dengan PDF sumber").check();
    await dlg.getByRole("button", { name: "Terbitkan" }).click();
    await expect(dlg).toBeHidden();
    expect(publish[0]).toMatchObject({ reviewed: true, revision: 3 });
    await expect(main.getByRole("status").filter({ hasText: "terbit" }).first()).toContainText("sesudah disetujui SM dan Accounting");
    await expect(main.locator(".fi-ftb").getByRole("button", { name: "Cabut publikasi…" })).toBeVisible();

    const gerbang = main.getByRole("region", { name: "Langkah berikutnya: persetujuan" });
    await gerbang.getByRole("table", { name: "Publikasi Summary" }).getByRole("button", { name: "Simulasikan" }).click();
    await expect(gerbang).toContainText("Diuji dengan faktur nyata");
    const muat = gerbang.getByRole("button", { name: "Ajukan ke SM…" });
    await expect(muat).toBeDisabled();
    await expect(muat).toHaveAttribute("title", "Lengkapi bukti tanda tangan dan pernyataan");
    // BL-53 (pemeriksa kedua) selesai lewat Persetujuan Promo; tinggal BL-51 (audit No 80), hanya Admin (tinjauan K2).
    await expect(gerbang.getByLabel("Usulan BL-51")).toContainText("jalur terbit sendiri");
    await expect(main.getByRole("complementary")).toHaveCount(1);
});

test("Summary: Cabut publikasi (owner 8 Okt) — alasan wajib ≥ 5 karakter, payload { revision, alasan }; galat server tampil di dialog", async ({ page }) => {
    const withdraw: unknown[] = [];
    let tolak = true;
    const draft = { id: "draf-a-01", revision: 4, status: "published", title: "Summary PRINCIPLE A Oktober", content: { rows: [{ id: "r1", no: "1", principle: "PRINCIPLE A", surat_program: "SURAT-A/10", nama_program: "Program A", kelompok: "KELOMPOK A", variant: "", gramasi: "", kemasan: "", ketentuan: "12", benefit_type: "DISC_PCT", benefit: "3", periode_start: "2026-10-01", periode_end: "2026-10-31" }], extraction: { warnings: [] }, period: ["2026-10-01", "2026-10-31"] } };
    const rules = [{ id: "p1", name: "KELOMPOK A", channel: "GT", start: "2026-10-01", end: "2026-10-31", unit: "PCS", codes: ["A-001"], mix: false, stacking: false, threshold: "qty", tiers: [{ minimum: "12", percentages: ["3"], rupiah: "0" }] }];
    await page.route((u) => u.host === "localhost:8000", (r) => {
        const p = new URL(r.request().url()).pathname;
        if (p === "/api/principles") return fastapi(r, { ok: true, principles: { a1: { name: "PRINCIPLE A", filename: "a.xlsx" } } });
        if (p === "/api/me") return fastapi(r, { csrf_token: "t" });
        if (p === "/summary/library") return fastapi(r, { ok: true, drafts: [{ id: draft.id, title: draft.title, status: "published", revision: 4, updated_at: "2026-10-05T08:02:00Z" }] });
        if (p === `/summary/library/${draft.id}`) return fastapi(r, { ok: true, draft, programs: rules, issues: [] });
        if (p === `/summary/library/${draft.id}/withdraw` && r.request().method() === "POST") {
            withdraw.push(r.request().postDataJSON());
            if (tolak) { tolak = false; return fastapi(r, { detail: "Alasan cabut publikasi wajib diisi (minimal 5 karakter)" }, 400); }
            return fastapi(r, { ok: true, draft: { ...draft, status: "withdrawn", revision: 5 }, programs: rules, issues: [] });
        }
        return fastapi(r, { ok: true });
    });
    await page.route(path("/api/promo-rule/from-summary"), (r) => r.fulfill(json({ ok: true, published: [] })));
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/summary", NAV);
    const main = page.locator("main");
    await main.getByLabel("Buka draf tersimpan").selectOption(draft.id, NAV);
    await main.locator(".fi-ftb").getByRole("button", { name: "Cabut publikasi…" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByRole("heading", { name: "Cabut publikasi versi 4?" })).toBeVisible();
    await expect(dlg).toContainText("Alasan, nama Anda, dan waktunya tersimpan di draf");
    await expect(dlg.getByText(/tidak menyimpan alasan/)).toHaveCount(0);
    const tombol = dlg.getByRole("button", { name: "Cabut publikasi" });
    const alasan = dlg.getByLabel("Alasan cabut publikasi");
    await expect(tombol).toBeDisabled();
    await alasan.fill("ab  ");
    await expect(tombol).toHaveAttribute("title", "Alasan cabut publikasi minimal 5 karakter");
    expect(withdraw).toHaveLength(0);
    await alasan.fill("Principal merevisi surat program");
    await tombol.click();
    await expect(dlg.getByRole("alert")).toContainText("Alasan cabut publikasi wajib diisi (minimal 5 karakter)");
    await expect(alasan).toHaveValue("Principal merevisi surat program");
    await page.screenshot({ path: "test-results/fiori-summary-cabut.png" });
    await tombol.click();
    await expect(dlg).toBeHidden();
    expect(withdraw).toEqual([{ revision: 4, alasan: "Principal merevisi surat program" }, { revision: 4, alasan: "Principal merevisi surat program" }]);
    await expect(main.getByRole("status").filter({ hasText: "Publikasi dicabut" })).toBeVisible();
});

test("Gerbang faktur: bukti + pernyataan lengkap → Ajukan lewat dialog; hasil dan daftar ditolak tetap tampil, bukti terkunci selama diperiksa", async ({ page }) => {
    let pengajuan: { id: number; versi: number; status: string } | null = null; const kirim: unknown[] = [];
    const entri = { draft_id: "lain1", title: "Godrej Okt", published_at: "2026-10-02", surat_program: "GDI/10", principal: "GODREJ", nama_program: "Hit", kelompok: "", period: { start: "2026-10-01", end: "2026-10-31" }, programs: 3, codes: ["A"] };
    await page.route((u) => u.host === "localhost:8000", (r) => fastapi(r, { ok: true, principles: {}, drafts: [] }));
    await page.route(path("/api/promo-rule/from-summary"), (r) => {
        if (r.request().method() === "POST") { kirim.push(r.request().postDataJSON()); pengajuan = { id: 7, versi: 1, status: "menunggu_sm" }; return r.fulfill(json({ ok: true, id: 7, versi: 1, status: "menunggu_sm", aturan: 3, suratProgram: "GDI/10", ditolak: ["Program rafaksi tidak bisa dinyatakan utuh"], catatan: [] })); }
        if (new URL(r.request().url()).searchParams.get("simulate")) return r.fulfill(json({ ok: true, simulasi: { ok: true, suratProgram: "GDI/10", ruleCount: 3, groups: [], refused: ["Program rafaksi tidak bisa dinyatakan utuh"], notes: ["Satuan KRT dibaca dari master"], warnings: [], trial: { lines: 10, explained: 10, noDiscount: 0, unexplained: [] } },
            persetujuan: { dicentang: true, dicentangOleh: "Maya", dicentangPada: "2026-10-06T02:00:00Z", catatan: "", buktiNama: "ttd.pdf", buktiUkuran: 20480, buktiOleh: "Maya", buktiPada: "2026-10-06T02:00:00Z" } }));
        return r.fulfill(json({ ok: true, published: [{ ...entri, sudahDimuat: false, pengajuan }] }));
    });
    await page.goto("/summary", NAV);
    const gerbang = page.locator("main").getByRole("region", { name: "Langkah berikutnya: persetujuan" });
    await gerbang.getByRole("table", { name: "Publikasi Summary" }).getByRole("button", { name: "Simulasikan" }).click(NAV);
    await expect(gerbang.getByText("Satuan KRT dibaca dari master")).toBeVisible();
    await gerbang.getByRole("button", { name: "Ajukan ke SM…" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Catatan untuk pemeriksa").fill("persen naik dari surat lama");
    await dlg.getByRole("button", { name: "Ajukan", exact: true }).click();
    await expect(dlg).toBeHidden();
    expect(kirim).toEqual([{ draftId: "lain1", catatan: "persen naik dari surat lama" }]);
    await expect(gerbang.getByText("3 aturan surat GDI/10 diajukan sebagai versi 1.")).toBeVisible();
    await expect(gerbang.getByText("Program rafaksi tidak bisa dinyatakan utuh").first()).toBeVisible();
    await expect(gerbang.getByRole("button", { name: "Ajukan versi baru ke SM…" })).toBeDisabled();
    await expect(gerbang.getByRole("button", { name: "Cabut pernyataan…" })).toBeDisabled();
    await expect(gerbang.getByRole("link", { name: "Buka pengajuan versi 1" })).toHaveAttribute("href", "/persetujuan-promo?id=7");
});

test("ponsel: empat layar Promo tanpa gulir menyamping", async ({ page }) => {
    await page.route(path("/api/promo-recap"), (r) => r.fulfill(json(RECAP)));
    await page.route(path("/api/promo-rule"), (r) => r.fulfill(json({ ok: true, rules: RULES, principals: [], total: 3 })));
    await page.route(path("/api/promo-rule/from-summary"), (r) => r.fulfill(json({ ok: true, published: [] })));
    await page.route((u) => u.host === "localhost:8000", (r) => fastapi(r, { ok: true, principles: {}, drafts: [] }));
    await page.setViewportSize({ width: 390, height: 844 });
    for (const p of ["/rekap-promo", "/normalisasi-diskon", "/aturan-promo", "/summary"]) {
        await page.goto(p, NAV);
        await expect(page.locator("main h1")).toBeVisible(NAV);
        await noOverflow(page);
        await page.screenshot({ path: `test-results/fiori-s4a${p.replace(/\//g, "-")}-ponsel.png`, fullPage: true });
    }
});
