/*
 * Tujuan: pemeriksaan kredit lintas principal (owner Q1025, Q1037, Q1038, Q1061-Q1063): layar Credit Control (pengajuan, order berisiko, toko, pengecualian), layar Sales (lapor toko sudah bayar), dan tandanya di
 *   Antrean Faktur dan Order Masuk. Admin Order tidak pernah melihat principal atau angka piutang lain.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: tests/helpers/order-cabang-mock.ts; /api/kredit, /api/invoice-outbox, dan FastAPI di-mock page.route (tanpa DB, tanpa Accurate). Data contoh generik.
 * Side Effects: tangkapan di test-results/kredit.
 */
import { expect, test, type Page } from "@playwright/test";
import { json, mockOrderCabang, pilihPelanggan } from "./helpers/order-cabang-mock";

const NAV = { timeout: 60_000 } as const, PADA = "2026-12-24T01:30:00.000Z", CC = { rincian: true, putus: true, petugas: true, ajukan: true, periksa: false }, SALES = { rincian: false, putus: false, petugas: false, ajukan: true, periksa: false }, ADMIN = { ...SALES, petugas: true };
const divisi = (no: string, nama: string, x: object = {}) => ({ no, nama: "TOKO MELATI CONTOH", divisi: nama, nonaktif: false, nota: 2, piutang: 4_250_000, umur: 12, lewat: 0, sebab: [], berat: false, npl: false, batas: { hari: 30, nominal: 10_000_000 }, ...x });
const SENDIRI = divisi("C-1-A", "PRINCIPAL SATU"), MENUNGGAK = divisi("C-1-B", "PRINCIPAL DUA", { piutang: 7_800_000, umur: 96, lewat: 6_100_000, sebab: ["hari"], berat: true }), DITAHAN = divisi("C-1-C", "PRINCIPAL TIGA", { piutang: 900_000, umur: 210, lewat: 900_000, sebab: ["ditahan"], berat: true, batas: { hari: 1, nominal: 1 } });
const pengajuan = (id: number, x: object = {}) => ({ id, sebab: "lintas", status: "putusan", customerNo: "C-1-A", toko: "TOKO MELATI CONTOH", divisi: "PRINCIPAL SATU", orderRef: "PRINCIPAL-SATU:SO-1001", nilai: 2_400_000, catatan: "Toko minta dikirim minggu ini", bukti: null, pengaju: "ADMIN ORDER", pada: PADA, menit: 95, lewat: true,
    pesan: "", pemutus: null, diputusPada: null, alasan: "", izin: null, milik: false, aksi: ["putus"], ...x });
const BAYAR = pengajuan(2, { sebab: "sudah_bayar", status: "putusan", orderRef: "", nilai: null, menit: 10, lewat: false, catatan: "Toko sudah transfer kemarin", bukti: { ref: "TRF-0091", nominal: 6_100_000, tanggal: "2026-12-23", berkas: true, hasil: "cocok" } });
const berisiko = (ref: string, x: object = {}) => ({ ref, customerNo: "C-1-A", toko: "TOKO MELATI CONTOH", divisi: "PRINCIPAL SATU", tanggal: "2026-12-24", nilai: 2_400_000, ditolak: false, memenuhi: true, sah: false, sendiri: SENDIRI, lain: [MENUNGGAK, DITAHAN], ...x });
const toko = (sah: boolean) => ({ kode: "C-1", nama: "TOKO MELATI CONTOH", kategori: "GT", sah, divisi: [MENUNGGAK, DITAHAN, SENDIRI], total: sah ? { piutang: 12_950_000, lewat: 7_000_000 } : null, nota: Array.from({ length: 11 }, (_, i) => ({ nomor: `INV/2609/${1000 + i}`, divisi: "PRINCIPAL DUA", tanggal: "2026-09-19", umur: 96 - i, sisa: 550_000 })),
    bayar: [{ divisi: "PRINCIPAL SATU", faktur: 14, hari: 28 }], riwayat: [pengajuan(1, { status: "diteruskan", menit: null })] });
type Opsi = { izin?: object; rows?: object[]; sah?: boolean; cek?: object; antre?: object; tolak?: string };
async function mockKredit(page: Page, o: Opsi = {}) {
    const kirim: Record<string, unknown>[] = [], izin = o.izin ?? CC;
    await page.route((u) => u.pathname === "/api/kredit", async (r) => {
        if (r.request().method() === "POST") {
            const mentah = r.request().postData() ?? "", form = /name="data"\r\n\r\n([^\r]*)/.exec(mentah), b = JSON.parse(form ? form[1] : mentah) as Record<string, unknown>;
            kirim.push({ ...b, ...(form ? { berkas: /filename="([^"]*)"/.exec(mentah)?.[1] ?? null } : {}) });
            return o.tolak ? r.fulfill(json({ ok: false, kode: "DITOLAK", error: o.tolak }, 409)) : r.fulfill(json({ ok: true, id: 9, status: "putusan" }));
        }
        const q = new URL(r.request().url()).searchParams, rows = o.rows ?? [pengajuan(1), BAYAR];
        switch (q.get("bagian")) {
            case "pengajuan": return r.fulfill(json({ ok: true, izin, rows: q.get("selesai") ? [pengajuan(3, { status: "diteruskan", menit: null, lewat: false, aksi: [] })] : rows }));
            case "satu": { const p = (rows as { id: number; nilai: number | null }[]).find((x) => String(x.id) === q.get("id"))!, rinci = izin === CC; return r.fulfill(json({ ok: true, pengajuan: p, jejak: [{ aksi: "ajukan", status: "putusan", isi: "Toko minta dikirim minggu ini", nama: "ADMIN ORDER", pada: PADA }],
                posisi: rinci ? { kode: "C-1", nama: "TOKO MELATI CONTOH", kategori: "GT", sah: false, sendiri: SENDIRI, lain: [MENUNGGAK, DITAHAN] } : null, memenuhi: rinci && p.nilai !== null ? true : null, antre: true, versi: 41, pernah: p.id === 2 ? [{ id: 1, status: "diteruskan", pada: "2026-12-10T01:30:00.000Z" }] : [] })); }
            case "order": return r.fulfill(json({ ok: true, izin, rows: [berisiko("PRINCIPAL-SATU:SO-1002"), berisiko("PRINCIPAL-SATU:SO-1003", { toko: "TOKO KENANGA CONTOH", memenuhi: false })] }));
            case "toko": return r.fulfill(json({ ok: true, izin, rows: q.get("cari") ? [] : [{ no: "C-1-B", nama: "TOKO MELATI CONTOH", kode: "C-1", sah: false, divisi: 3, bermasalah: ["PRINCIPAL DUA", "PRINCIPAL TIGA"], berat: 2, terbesar: 6_100_000, divisiTerbesar: "PRINCIPAL DUA", umur: 210 }] }));
            case "rinci": return r.fulfill(json({ ok: true, toko: toko(o.sah ?? false) }));
            case "pengecualian": { const z = (id: number, keadaan: string, kini: object) => ({ id, customerNo: "C-1-A", toko: "TOKO MELATI CONTOH", divisi: "PRINCIPAL SATU", orderRef: "", nilai: 5_000_000, sampai: "2026-12-20", pemutus: "CREDIT CONTROL", alasan: "Bukti transfer sudah cocok", asal: { hari: 30, nominal: 10_000_000 }, kini, keadaan });
                return r.fulfill(json({ ok: true, izin, rows: [z(1, "kembalikan", { hari: 60, nominal: 15_000_000 }), z(2, "belum_dibuka", { hari: 30, nominal: 10_000_000 })] })); }
            case "antre": return r.fulfill(json({ ok: true, izin, periksa: {}, risiko: [], ...o.antre }));
            default: return r.fulfill(json({ ok: true, izin, periksa: null, risiko: true, ...o.cek }));
        }
    });
    return kirim;
}
const potret = (page: Page, nama: string) => page.screenshot({ path: `test-results/kredit/${nama}.png`, fullPage: true });
const rapi = async (page: Page) => expect(await page.evaluate(() => { const m = document.querySelector("main"); return Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, m ? m.scrollWidth - m.clientWidth : 0); })).toBeLessThanOrEqual(1);
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" }); });

test("Credit Control memutus pengajuan: piutang tiap principal terlihat, pengecualian butuh nilai, tanggal, dan alasan", async ({ page }) => {
    const kirim = await mockKredit(page);
    await page.setViewportSize({ width: 1366, height: 900 }); await page.goto("/kredit", NAV);
    const main = page.locator("main"), daftar = main.getByRole("region", { name: "Daftar pengajuan" });
    await expect(daftar.getByText("menunggu 1 jam kerja")).toBeVisible(NAV);
    await daftar.getByText("Bukti TRF-0091").click();
    const rinci = main.getByRole("region", { name: "Rincian pengajuan" });
    await expect(rinci.getByText("Bukti TRF-0091")).toBeVisible(); await expect(rinci.getByText("Uangnya masuk")).toBeVisible(); await expect(rinci.getByText("Nomor bukti ini pernah diajukan 10/12/2026: diteruskan.")).toBeVisible();
    await expect(rinci.getByRole("list", { name: "Piutang per principal" })).toContainText("PRINCIPAL DUA"); await expect(rinci.getByRole("list", { name: "Piutang per principal" })).toContainText("Ditahan di Accurate");
    await potret(page, "pengajuan"); await rapi(page);
    await rinci.getByRole("button", { name: "Putuskan" }).click();
    const d = page.getByRole("dialog");
    await expect(d.getByRole("button", { name: "Simpan" })).toBeDisabled(); await d.getByRole("button", { name: "Beri pengecualian" }).first().click();
    await expect(d.getByText("Isi nilai paling banyak")).toBeVisible(); await d.getByLabel("Nilai paling banyak").fill("5.000.000");
    const besok = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10); await d.getByLabel("Berlaku sampai").fill(besok);
    await d.getByLabel("Alasan").fill("Bukti transfer sudah cocok"); await d.getByLabel("Pesan untuk yang mengajukan").fill("Toko boleh order lagi"); await potret(page, "putuskan");
    await d.getByRole("button", { name: "Beri pengecualian" }).last().click();
    await expect(main.getByText("Pengecualian dicatat. Buka batas tokonya di Accurate.")).toBeVisible();
    expect(kirim).toEqual([{ aksi: "putus", id: 2, versi: 41, keputusan: "pengecualian", alasan: "Bukti transfer sudah cocok", pesan: "Toko boleh order lagi", nilai: 5_000_000, sampai: besok }]);
});
test("tunggakan di principal lain tidak bisa diberi pengecualian; penolakan server tampil di dialognya", async ({ page }) => {
    await mockKredit(page, { tolak: "Pengajuan ini sudah pindah langkah. Muat ulang dulu." }); await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/kredit?id=1", NAV);
    const main = page.locator("main"); await main.getByRole("button", { name: "Putuskan" }).click(NAV); await potret(page, "ponsel-putuskan");
    const d = page.getByRole("dialog"); await expect(d.getByRole("group", { name: "Keputusan" }).getByRole("button")).toHaveText(["Teruskan", "Tahan"]);
    await d.getByRole("group", { name: "Keputusan" }).getByRole("button", { name: "Tahan" }).click(); await expect(d.getByText("Tulis kebijakan perusahaan yang menahannya.")).toBeVisible();
    await d.getByLabel("Alasan").fill("Kebijakan direksi 12 Desember"); await d.getByRole("button", { name: "Tahan" }).last().click();
    await expect(d.getByText("Pengajuan ini sudah pindah langkah. Muat ulang dulu.")).toBeVisible();
});
test("order berisiko: yang memenuhi batasnya bisa diteruskan, yang tidak hanya bisa diajukan", async ({ page }) => {
    const kirim = await mockKredit(page); await page.setViewportSize({ width: 1366, height: 900 }); await page.goto("/kredit?bagian=order", NAV);
    const main = page.locator("main"); await main.getByText("TOKO KENANGA CONTOH").click(NAV);
    await expect(main.getByRole("button", { name: "Ajukan pemeriksaan kredit" })).toBeVisible(); await expect(main.getByRole("button", { name: "Teruskan sesuai aturan" })).toHaveCount(0);
    await main.getByRole("region", { name: "Order berisiko" }).getByText("Order SO-1002").click(); await main.getByRole("button", { name: "Teruskan sesuai aturan" }).click(); await potret(page, "order-berisiko");
    await page.getByRole("dialog").getByRole("button", { name: "Teruskan" }).click(); await expect(main.getByText("Order SO-1002 diteruskan.")).toBeVisible();
    await main.getByRole("region", { name: "Order berisiko" }).getByText("Order SO-1003").click(); await main.getByRole("button", { name: "Ajukan pemeriksaan kredit" }).click();
    const d = page.getByRole("dialog"); await expect(d.getByLabel("Alasan")).toHaveValue("batas"); await d.getByLabel("Keterangan").fill("Toko minta kelonggaran"); await d.getByRole("button", { name: "Ajukan" }).click();
    await expect(main.getByText("Order SO-1003 menunggu pemeriksaan.")).toBeVisible();
    expect(kirim).toEqual([{ aksi: "teruskan", orderRef: "PRINCIPAL-SATU:SO-1002" }, { aksi: "ajukan", sebab: "batas", catatan: "Toko minta kelonggaran", buktiRef: "", buktiNominal: null, buktiTanggal: "", customerNo: "", orderRef: "PRINCIPAL-SATU:SO-1003", berkas: null }]);
});
for (const [sah, lebar] of [[false, 390], [true, 1366]] as const) test(`toko ${sah ? "yang disahkan dijumlahkan" : "yang belum disahkan tidak dijumlahkan"}, lebar ${lebar}`, async ({ page }) => {
    await mockKredit(page, { sah }); await page.setViewportSize({ width: lebar, height: 900 }); await page.goto("/kredit?bagian=toko", NAV);
    const main = page.locator("main"); await main.getByText("TOKO MELATI CONTOH").first().click(NAV);
    await expect(main.getByRole("list", { name: "Piutang per principal" })).toContainText("nota tertua 96 hari");
    await expect(main.getByText("Jumlah semua principal")).toHaveCount(sah ? 1 : 0); await expect(main.getByText("belum disetujui sebagai satu toko")).toHaveCount(sah ? 0 : 1);
    await main.getByRole("button", { name: "Tampilkan 11 nota" }).click(); await expect(main.getByText("INV/2609/1010")).toBeVisible(); await potret(page, `toko-${lebar}`); await rapi(page);
});
test("pengecualian yang lewat tanggal menagih pengembalian batas", async ({ page }) => {
    await mockKredit(page); await page.setViewportSize({ width: 1366, height: 900 }); await page.goto("/kredit?bagian=pengecualian", NAV);
    const main = page.locator("main"); await expect(main.getByText("1 batas toko belum dikembalikan.")).toBeVisible(NAV); await expect(main.getByRole("table").getByText("60 hari, Rp 15.000.000, semula 30 hari, Rp 10.000.000")).toBeVisible(); await potret(page, "pengecualian"); await rapi(page);
    await page.setViewportSize({ width: 390, height: 844 }); await expect(main.getByText("Kembalikan batasnya").last()).toBeVisible(); await potret(page, "ponsel-pengecualian"); await rapi(page);
});

test("Sales melaporkan toko sudah bayar dengan foto, dan hanya melihat pengajuannya sendiri tanpa piutang lain", async ({ page }) => {
    await mockOrderCabang(page, { peran: "sales" });
    const kirim = await mockKredit(page, { izin: SALES, rows: [{ ...BAYAR, milik: true, status: "ditahan", menit: null, pesan: "Uangnya belum masuk. Minta bukti lain ke toko.", aksi: [], bukti: { ...BAYAR.bukti, hasil: "tidak_cocok" } }] });
    await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/kredit", NAV);
    const main = page.locator("main"); await main.getByText("TOKO MELATI CONTOH").click(NAV); await expect(main.getByText("Uangnya belum masuk. Minta bukti lain ke toko.")).toBeVisible();
    await expect(main.getByText("Piutang per principal")).toHaveCount(0); await expect(main.getByText("PRINCIPAL DUA")).toHaveCount(0); await expect(page.getByRole("group", { name: "Bagian" })).toHaveCount(0); await potret(page, "sales-hasil"); await rapi(page);
    await main.getByRole("button", { name: "Toko sudah bayar" }).click();
    const d = page.getByRole("dialog"); await expect(d.getByText("Pilih tokonya dulu")).toBeVisible(); await pilihPelanggan(d, "PELANG", "PELANGGAN A");
    await d.getByLabel("Nomor bukti bayar").fill("TRF-77"); await d.getByLabel("Nominal").fill("1.250.000"); await d.getByLabel("Tanggal bayar").fill("2026-12-20"); await d.getByLabel("Foto bukti").setInputFiles({ name: "bukti.png", mimeType: "image/png", buffer: Buffer.from("89504e470d0a1a0a", "hex") });
    await d.getByLabel("Keterangan").fill("Dibayar lewat transfer toko"); await potret(page, "sales-lapor"); await d.getByRole("button", { name: "Ajukan" }).click();
    await expect(main.getByText("Pengajuan terkirim.")).toBeVisible();
    expect(kirim).toHaveLength(1); expect(kirim[0]).toMatchObject({ aksi: "ajukan", sebab: "sudah_bayar", buktiRef: "TRF-77", buktiNominal: 1_250_000, buktiTanggal: "2026-12-20", orderRef: "", berkas: "bukti.png" }); expect(kirim[0].customerNo).toBeTruthy();
});
test("tautan dari kunjungan membuka formulir dengan tokonya terisi", async ({ page }) => {
    await mockOrderCabang(page, { peran: "sales" }); const kirim = await mockKredit(page, { izin: SALES, rows: [] }); await page.setViewportSize({ width: 390, height: 844 });
    const pel = page.waitForResponse((r) => r.url().includes("/api/customers/search"), NAV); await page.goto("/kredit?lapor=C-01", NAV); const j = await (await pel).json() as { items: { customerNo: string; name: string }[] };
    const d = page.getByRole("dialog"); await expect(d.getByText(j.items.some((x) => x.customerNo === "C-01") ? j.items.find((x) => x.customerNo === "C-01")!.name : /C-01/).first()).toBeVisible(NAV);
    // Sesudah terkirim alamatnya tetap yang boleh dibuka selama kunjungan belum check-out, jadi kabarnya terbaca.
    if (await d.getByText("Pilih tokonya dulu").isVisible()) await pilihPelanggan(d, "PELANG", "PELANGGAN A");
    await d.getByLabel("Nomor bukti bayar").fill("TRF-78"); await d.getByLabel("Nominal").fill("250.000"); await d.getByLabel("Tanggal bayar").fill("2026-12-20"); await d.getByLabel("Foto bukti").setInputFiles({ name: "bukti.png", mimeType: "image/png", buffer: Buffer.from("89504e470d0a1a0a", "hex") }); await d.getByLabel("Keterangan").fill("Dibayar lewat transfer"); await d.getByRole("button", { name: "Ajukan" }).click();
    await expect(page.locator("main").getByText("Pengajuan terkirim.")).toBeVisible(); expect(kirim).toHaveLength(1); expect(new URL(page.url()).searchParams.get("lapor")).toBe("C-01");
});

test("Antrean Faktur: order yang diperiksa tidak bisa dikirim; order ditolak karena piutang bisa diajukan", async ({ page }) => {
    const baris = (id: string, state: string, x: object = {}) => ({ orderId: `PRINCIPAL-SATU:${id}`, soNo: id, source: "laporan principal", customerNo: "C-1-A", outlet: `TOKO ${id}`, salesman: "SALES A", orderDate: "2026-12-24", state, attempts: 0, lastError: "", accurateNumber: "", queuedBy: "admin", createdAt: PADA, updatedAt: PADA, ageMinutes: 30, overdue: false, tahanKredit: false, ...x });
    const kirim = await mockKredit(page, { izin: ADMIN, antre: { periksa: { "PRINCIPAL-SATU:SO-1": { id: 1, status: "putusan" } }, risiko: ["PRINCIPAL-SATU:SO-2"] } });
    await page.route((u) => u.pathname === "/api/invoice-verify", (r) => r.fulfill(json({ ok: true, checked: 0, summary: {}, rows: [] })));
    await page.route((u) => u.pathname === "/api/invoice-outbox", (r) => r.fulfill(json({ ok: true, escalateAfterMinutes: 120, summary: { queued: 3, rejected: 1 }, ditahanKredit: 1, overdue: 0, overdueQueue: 0, overdueBatches: 0, reviewLinesOverdue: 0, pendingBatches: [],
        rows: [baris("SO-1", "queued", { tahanKredit: true }), baris("SO-2", "queued"), baris("SO-3", "queued"), baris("SO-4", "rejected", { lastError: "[\"Pelanggan ini sudah melewati batas piutang lebih dari 30 hari\"]" })] })));
    await page.setViewportSize({ width: 1366, height: 900 }); await page.goto("/antrean-faktur", NAV);
    const main = page.locator("main"); const tabel = main.getByRole("table"); await expect(tabel.getByText("Diperiksa Credit Control")).toBeVisible(NAV); await expect(tabel.getByText("Tokonya perlu dilihat Credit Control")).toHaveCount(1);
    await expect(tabel.getByRole("checkbox", { name: "Pilih SO SO-1" })).toBeDisabled(); await expect(tabel.getByRole("checkbox", { name: "Pilih SO SO-2" })).toBeEnabled(); await expect(main.getByRole("button", { name: "Kirim 2 faktur…" })).toBeVisible(); await potret(page, "antrean"); await rapi(page);
    await expect(tabel.getByRole("button", { name: /Ajukan pemeriksaan kredit/ })).toHaveCount(2); await expect(tabel.getByRole("button", { name: "Ajukan pemeriksaan kredit SO SO-2" })).toBeInViewport({ ratio: 1 }); await tabel.getByRole("button", { name: "Ajukan pemeriksaan kredit SO SO-4" }).click();
    const d = page.getByRole("dialog"); await expect(d.getByLabel("Alasan")).toHaveValue("batas"); await d.getByLabel("Keterangan").fill("Toko minta kelonggaran"); await d.getByRole("button", { name: "Ajukan" }).click();
    await expect(main.getByText("Order SO-4 menunggu pemeriksaan.")).toBeVisible(); expect(kirim[0]).toMatchObject({ sebab: "batas", orderRef: "PRINCIPAL-SATU:SO-4" }); await page.setViewportSize({ width: 390, height: 844 }); await potret(page, "ponsel-antrean"); await rapi(page);
});
test("Order Masuk: Admin Order tahu ada risiko tanpa nama principal dan angka; sesudah diajukan ordernya ditandai", async ({ page }) => {
    const ID = "8f1c0000-aaaa-4bbb-8ccc-000000000001", cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, x-csrf-token" };
    const o: Opsi = { izin: ADMIN }, kirim = await mockKredit(page, o);
    await page.route((u) => u.host === "localhost:8000", (r) => r.fulfill({ status: 200, headers: { ...cors, "access-control-allow-origin": r.request().headers()["origin"] ?? "*", "access-control-allow-credentials": "true" }, contentType: "application/json", body: JSON.stringify(r.request().url().includes(ID)
        ? { ok: true, order: { id: ID, owner: "PETUGAS A", outlet: "TOKO A", channel: "GT", order_date: "2026-12-24", status: "draft", request_id: null, customer_no: "C-1-A", created_at: PADA, note: "", sources: [], rules: [], lines: [], result: { gross: "100", discount: "0", net: "100", lines: [], applications: [], bonuses: [] } } } : { csrf_token: "t" }) }));
    await page.route((u) => u.pathname === `/api/orders/${ID}/invoice`, (r) => r.fulfill(json({ ok: true, outbox: null })));
    await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`/orders/${ID}`, NAV);
    const main = page.locator("main"); await expect(main.getByText("Toko ini perlu dilihat Credit Control.")).toBeVisible(NAV); await expect(main.getByText(/PRINCIPAL (DUA|TIGA)|menunggak|tunggakan/i)).toHaveCount(0); await potret(page, "order-risiko"); await rapi(page);
    await main.getByRole("button", { name: "Ajukan pemeriksaan kredit" }).click(); const d = page.getByRole("dialog"); await d.getByLabel("Keterangan").fill("Toko punya nota lama");
    o.cek = { periksa: { id: 9, status: "putusan" }, risiko: true }; await d.getByRole("button", { name: "Ajukan" }).click();
    await expect(main.getByText("Order ini sedang diperiksa Credit Control.")).toBeVisible(); await expect(main.getByRole("link", { name: "Buka pengajuannya" })).toHaveAttribute("href", "/kredit?id=9"); expect(kirim[0]).toMatchObject({ sebab: "lintas", orderRef: ID });
});
