/*
 * Tujuan: layar Penutupan Hari (/tutup-hari, P0.4 4B): daftar hari dengan yang menunggu akun, kelima bagian dengan yang menahannya, angka belum terbaca bukan nol,
 *   berubah sejak selesai, tombol hanya yang dikirim server, pernyataan dan isian pengecualian wajib, penolakan server tetap di dialog, jawaban tidak pasti, ponsel, galat.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: endpoint di-mock page.route (tanpa DB, tanpa Accurate). Data contoh generik.
 * Side Effects: tangkapan di test-results/.
 */
import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const NAV = { timeout: 60_000 } as const, D = "2026-10-05", PADA = "2026-10-05T12:30:00.000Z";
const LABEL = ["sales", "kasir", "incaso", "finance", "accounting"];
const syarat = (kunci: string, label: string, satuan: string, jumlah: number | null = 0, o: object = {}) => ({ kunci, label, satuan, jumlah, nilai: null, rincian: [], jumlahRincian: 0, tautan: null, ...o });
const bagian = (b: string, status: string, s: object[], o: object = {}) => ({ bagian: b, status, terlambat: false, lewatTarget: false, tenggat: "2026-10-06T12:00:00.000Z", perubahan: [], sidik: `sidik-${b}`, syarat: s, pengajuan: null, berlaku: null, aksi: [], ...o });
const ISI = { risiko: "Uang tertahan di toko", bukti: "Foto nota", penanggungJawab: "SPV A", tindakLanjut: "Ditagih ulang besok", target: "2026-10-07" };
const rinci = (o: Record<string, object> = {}, x: object = {}) => ({ ok: true, tanggal: D, hariIni: "2026-10-06", sekarang: PADA, terkunci: true, lengkap: true, bukaKasir: true, bank: [{ bank: "BANK A", laporan: "8000000.00", setoran: "8000000.00", pelunasan: null }],
    bagian: [bagian("sales", "sedang", [syarat("kunjungan_ada", "Kunjungan tercatat di aplikasi", "hari"), syarat("kunjungan_selesai", "Hasil kunjungan dilaporkan", "kunjungan", 3, { jumlahRincian: 2, rincian: [{ teks: "SALES A: 2 belum check-out", nilai: null }, { teks: "SALES B: 1 belum check-out", nilai: null }] }),
        syarat("uang_disetor", "Uang yang dilaporkan sudah disetor", "Sales", 1, { nilai: "400000.00", jumlahRincian: 1, rincian: [{ teks: "SALES B", nilai: "400000.00" }], tautan: `/kasir?tanggal=${D}` })], { terlambat: true, ...o.sales }),
        bagian("kasir", "pengecualian", [syarat("kasir_tutup", "Hari sudah ditutup Kasir", "hari")], o.kasir), bagian("incaso", "sedang", [syarat("kasir_tutup", "Hari sudah ditutup Kasir", "hari"), syarat("menunggu_posting", "Setoran sudah diinput ke Accurate", "Sales", null)], o.incaso),
        bagian("finance", "sedang", [syarat("kasus_finance", "Kasus Finance selesai", "kasus")], o.finance), bagian("accounting", "belum_mulai", [syarat("bagian_sales", "Sales selesai", "bagian", 1)], o.accounting)],
    riwayat: [{ id: "k1", bagian: "kasir", jenis: "tutup", alasan: null, oleh: "KASIR A", pada: PADA, angka: { laporan: "8400000.00", setoran: "8000000.00", pelunasan: "8000000.00" } }], ...x });
const hari = (tanggal: string, selesai: string[], tugas: string[] = [], terlambat = false, target: string[] = []) => ({ tanggal, tugas, bagian: LABEL.map((b) => ({ bagian: b, status: selesai.includes(b) ? "selesai" : "sedang", selesai: selesai.includes(b), terlambat, lewatTarget: target.includes(b) })) });
const DAFTAR = { ok: true, hariIni: "2026-10-06", jumlah: 1, hari: [hari("2026-10-06", []), hari(D, ["kasir"], ["incaso"]), hari("2026-10-03", ["kasir"], [], true), hari("2026-10-02", LABEL), hari("2026-09-08", LABEL, [], false, ["sales"])] };

async function pasang(page: Page, o: { rincian?: () => object; post?: () => { status: number; body: object } | "putus"; daftar?: () => { status: number; body: object } } = {}) {
    const kirim: Record<string, unknown>[] = [];
    await page.route((u) => u.pathname === "/api/tutup-hari", (r) => {
        if (r.request().method() === "POST") { kirim.push(r.request().postDataJSON()); const h = o.post?.() ?? { status: 200, body: { ok: true, id: 1 } }; return h === "putus" ? r.abort() : r.fulfill(json(h.body, h.status)); }
        if (new URL(r.request().url()).searchParams.get("tanggal")) return r.fulfill(json(o.rincian?.() ?? rinci()));
        const d = o.daftar?.() ?? { status: 200, body: DAFTAR };
        return r.fulfill(json(d.body, d.status));
    });
    return kirim;
}
const menyamping = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("daftar dan rincian: yang menunggu akun, yang menahan tiap bagian, belum terbaca bukan nol, tanpa tombol di luar izin", async ({ page }) => {
    await pasang(page);
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/tutup-hari", NAV);
    const main = page.locator("main"), daftar = main.getByRole("list", { name: "Hari kerja terakhir dan yang tertunda" });
    await expect(daftar.getByRole("listitem")).toHaveCount(5, NAV);
    await expect(daftar.getByRole("listitem").nth(1)).toContainText("Menunggu Anda: Incaso");
    await expect(daftar.getByRole("listitem").nth(2)).toContainText("Lewat batas waktu");
    await expect(daftar.getByRole("listitem").nth(3)).toContainText("Kelima bagian selesai");
    await expect(daftar.getByRole("listitem").nth(4)).toContainText("Target pengecualian lewat: Sales");
    await daftar.getByRole("button").nth(1).click();
    await expect(page).toHaveURL(/\?tanggal=2026-10-05$/);
    const sales = main.getByRole("region", { name: "Sales", exact: true });
    await expect(sales).toContainText("Lewat batas waktu.");
    await expect(sales).toContainText("3 kunjungan");
    await expect(sales).toContainText("Rp 400.000");
    await expect(sales.getByRole("link", { name: "Buka Kasir" })).toHaveAttribute("href", `/kasir?tanggal=${D}`);
    await sales.getByText("Lihat 2 rincian").click();
    await expect(sales).toContainText("SALES A: 2 belum check-out");
    await expect(main.getByRole("region", { name: "Incaso", exact: true })).toContainText("Belum terbaca");
    await expect(main.getByRole("region", { name: "Kasir", exact: true })).toContainText("Selesai dengan pengecualian");
    await expect(main.getByRole("table", { name: "Transfer per bank" }).getByRole("row").nth(1)).toHaveText(/BANK A8\.000\.0008\.000\.000[^0]/);
    await expect(main.getByRole("button", { name: /Nyatakan|Ajukan|Setujui|Tolak|Batalkan|Minta/ })).toHaveCount(0);
    await page.screenshot({ path: "test-results/tutup-hari.png", fullPage: true });
});

test("selesai: pernyataan wajib, sidik ikut terkirim, penolakan angka berubah tetap di dialog lalu dibuka ulang", async ({ page }) => {
    let tolak = true, ke = 0;
    const kirim = await pasang(page, { rincian: () => rinci({ finance: { aksi: ["selesai"], sidik: `s${ke++}` } }), post: () => tolak ? { status: 409, body: { ok: false, kode: "ANGKA_BERUBAH", error: "Angka bagian ini berubah sejak halaman dimuat." } } : { status: 200, body: { ok: true, id: 9 } } });
    await page.goto(`/tutup-hari?tanggal=${D}`, NAV);
    const tombol = page.getByRole("button", { name: "Nyatakan Finance selesai…" }), dlg = page.getByRole("dialog"), ok = dlg.getByRole("button", { name: "Nyatakan selesai" });
    await tombol.click(NAV);
    await expect(ok).toBeDisabled();
    await dlg.getByRole("checkbox").check();
    await ok.click();
    await expect(dlg.getByRole("alert")).toContainText("berubah sejak halaman dimuat");
    await dlg.getByRole("button", { name: "Batal" }).click();
    tolak = false;
    await tombol.click();
    await dlg.getByRole("checkbox").check();
    await ok.click();
    await expect(page.getByText("Finance dinyatakan selesai.")).toBeVisible();
    expect(kirim.map((k) => [k.tanggal, k.bagian, k.aksi, k.pernyataan])).toEqual([[D, "finance", "selesai", true], [D, "finance", "selesai", true]]);
    expect(kirim[0].sidik).not.toBe(kirim[1].sidik);
});

test("pengecualian: kelima isian wajib; pejabat melihat isinya dan menyetujui; pengaju hanya bisa menarik; jawaban putus = belum pasti", async ({ page }) => {
    let tahap = 0, putus = false;
    const pengajuan = { alasan: "Toko tutup lebih awal", oleh: "PETUGAS A", pada: PADA, sendiri: false, pengecualian: ISI };
    const kirim = await pasang(page, { post: () => (putus ? "putus" : { status: 200, body: { ok: true, id: 1 } }), rincian: () => rinci({ sales: [{ aksi: ["ajukan"] }, { status: "menunggu", pengajuan, aksi: ["setuju", "tolak"] }, { status: "menunggu", pengajuan: { ...pengajuan, sendiri: true }, aksi: ["tolak"] }][tahap] }) });
    await page.goto(`/tutup-hari?tanggal=${D}`, NAV);
    const sales = page.locator("main").getByRole("region", { name: "Sales", exact: true }), dlg = page.getByRole("dialog");
    await sales.getByRole("button", { name: "Ajukan pengecualian…" }).click(NAV);
    const ok = dlg.getByRole("button", { name: "Ajukan", exact: true });
    await dlg.getByLabel("Alasan").fill("Toko tutup lebih awal");
    for (const [label, isi] of [["Risiko", ISI.risiko], ["Bukti", ISI.bukti], ["Penanggung jawab", ISI.penanggungJawab], ["Tindak lanjut", ISI.tindakLanjut]]) { await expect(ok).toBeDisabled(); await dlg.getByLabel(label).fill(isi); }
    await expect(ok).toBeDisabled();
    await dlg.getByLabel("Target selesai").fill(ISI.target);
    await page.screenshot({ path: "test-results/tutup-hari-ajukan.png" });
    tahap = 1;
    await ok.click();
    await expect(sales).toContainText("Penanggung jawabSPV A");
    expect(kirim[0]).toMatchObject({ bagian: "sales", aksi: "ajukan", sidik: "sidik-sales", pengecualian: ISI });
    await sales.getByRole("button", { name: "Setujui pengecualian…" }).click();
    await expect(dlg).toContainText("Uang tertahan di toko");
    putus = true; tahap = 2;
    await dlg.getByRole("button", { name: "Setujui", exact: true }).click();
    await expect(page.getByText("Hasilnya belum pasti")).toBeVisible();
    await expect(sales.getByRole("button", { name: "Tarik pengajuan…" })).toBeVisible();
    await expect(sales.getByRole("button", { name: /Setujui|Tolak/ })).toHaveCount(0);
});

test("ponsel: tanpa gulir menyamping, kembali ke daftar, berubah sejak selesai; daftar gagal bisa dicoba lagi", async ({ page }) => {
    let mati = true;
    await pasang(page, { daftar: () => mati ? { status: 500, body: { ok: false, error: "Penutupan hari gagal dimuat. Coba lagi." } } : { status: 200, body: DAFTAR },
        rincian: () => rinci({ sales: { status: "pengecualian", berlaku: ISI, lewatTarget: true, aksi: ["ajukan"] }, incaso: { status: "selesai", aksi: ["buka"], perubahan: [{ label: "Pelunasan Incaso", sebelum: "8000000.00", sesudah: "8250000.00", uang: true }] } }, { lengkap: false, bukaKasir: false }) });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/tutup-hari", NAV);
    const main = page.locator("main");
    await expect(main.getByText("Daftar hari belum bisa ditampilkan")).toBeVisible(NAV);
    mati = false;
    await main.getByRole("button", { name: /Coba lagi/ }).click();
    await main.getByRole("list", { name: "Hari kerja terakhir dan yang tertunda" }).getByRole("button").nth(1).click();
    const incaso = main.getByRole("region", { name: "Incaso", exact: true });
    await expect(incaso).toContainText("Pelunasan IncasoRp 8.000.000 jadi Rp 8.250.000");
    await expect(main.getByRole("region", { name: "Sales", exact: true })).toContainText("Target selesainya sudah lewat.");
    await expect(main.getByText("Pelunasan Accurate belum terbaca lengkap.")).toBeVisible();
    await expect(main.getByText("Minta Kasir atau OM memuat ulang layar Kasir")).toBeVisible();
    expect(await menyamping(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: "test-results/tutup-hari-ponsel.png", fullPage: true });
    await main.getByRole("button", { name: "Kembali ke daftar" }).click();
    await expect(main.getByRole("list", { name: "Hari kerja terakhir dan yang tertunda" })).toBeVisible();
});

test("tautan ke Tagihan Kunjungan membuka Form Tagihan tanggalnya; tanggal yang tidak ada = hari ini, tab biasa", async ({ page }) => {
    const minta: string[] = [];
    await page.route((u) => u.pathname.startsWith("/api/form-kontrol/tagihan"), (r) => { const u = new URL(r.request().url()); minta.push(`${u.pathname.split("/").at(-1)} ${u.searchParams.get("tanggal")}`); return r.fulfill(json({ ok: false, error: "uji" }, 500)); });
    await page.goto("/tagihan-kunjungan?tanggal=2026-12-01", NAV);
    await expect(page.locator("main").getByRole("button", { name: "Form Tagihan" })).toHaveAttribute("aria-pressed", "true", NAV);
    await expect.poll(() => minta).toContain("form 2026-12-01");
    await page.goto("/tagihan-kunjungan?tanggal=2026-02-30", NAV);
    await expect(page.locator("main").getByRole("button", { name: "Hasil kunjungan" })).toHaveAttribute("aria-pressed", "true");
});
