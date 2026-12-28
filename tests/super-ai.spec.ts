/*
 * Tujuan: layar SuPer AI (P1.3 owner Q16, Q17, Q31, Q425, Q697, Q884, Q887, Q891): panel samping, Cari menu, halaman lengkap, ingatan, SOP, dan pemakaian; galat, kosong, izin, ponsel, keyboard.
 * Caller: Playwright lokal (LOCAL_AUTH_BYPASS=true). Dependensi: /api/super-ai* di-mock (tanpa DB, tanpa layanan AI). Data contoh generik. Side Effects: tangkapan di test-results/.
 */
import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) }), NAV = { timeout: 60_000 } as const, PADA = "2026-12-23T01:00:00.000Z", MUAT = { timeout: 30_000 } as const;
const PREFERENSI = { mode: "standar", keaktifan: "halaman", belajar: "tidak", awal: {}, diabaikan: [] };
const PEMBUKA = { preferensi: PREFERENSI, riwayat: [{ id: "c1", judul: "Apakah INV/2026/12/00001 lunas?", diubahPada: PADA }], usulan: [], tugas: { tugas: [{ jenis: "Faktur ditolak Accurate", jumlah: 3, satuan: "faktur", href: "/antrean-faktur", urut: 0 }], gagal: [] }, ai: true, peran: "Admin", kelola: true, panduan: true };
const JAWABAN = { status: "jawab", keahlian: "faktur", kalimat: ["Faktur INV/2026/12/00001 sudah ada di Accurate, atas nama TOKO CONTOH.", "Nilainya Rp 150.000, sisa tagihan Rp 50.000."], tabel: { kolom: ["Faktur", "Tanggal", "Toko", "Sisa"], baris: [["INV/2026/12/00001", "22/12/2026", "TOKO CONTOH", "Rp 50.000"]] },
    tautan: [{ label: "Buka Faktur Penjualan", href: "/faktur" }], sumber: [{ nama: "Salinan faktur Accurate", per: "22 Des, 23.15 WITA" }], peringatan: ["Salinan faktur Accurate terakhir disalin 30 jam lalu, bisa jadi sudah berubah."], bisaDijelaskan: true };
const SOP = { id: 1, kode: "GDG-01", versi: 2, judul: "Penanganan kardus basah", bagian: "Gudang", isi: "1. Pisahkan kardus basah.\n2. Foto lalu lapor.", berlakuMulai: "2026-12-01", berlakuSampai: null, bolehAi: true, status: "draf", dibuatNama: "PETUGAS A", dibuatPada: PADA, disahkanNama: null, disahkanPada: null };
const KELOLA = { setelan: { total: 1_500_000_000, hari: 365, mulai: "2026-12-14", saldo: null, batasAkun: 60, fitur: { saran: true, asisten: false, diagnosis: true } }, sisa: 1_200_000_000, persen: 72.5, tanda: 70, terpakai: 1, rataHarian: 1000, habis: "2027-10-01", akhirPaket: "2027-12-14", harian: [], kunciTerisi: true,
    fitur: [{ fitur: "saran", panggilan: 12, jadi: 10, token: 9000 }], peran: [{ peran: "Sales", panggilan: 12, jadi: 10, token: 9000 }], sebab: [{ hasil: "ai", n: 10 }, { hasil: "ditolak", n: 2 }], umpan: [{ nilai: "bermanfaat", n: 4 }] };
type Kirim = { metode: string; jalur: string; isi: Record<string, unknown> | null };
// Dokumen dari route.fulfill (beriIzin) dianggap bukan jaringan lokal oleh Edge, jadi skrip localhost diblokir. Hanya di peramban tes ini.
test.use({ launchOptions: { args: ["--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights"] } });
/** Bypass lokal hanya membawa izin admin lama ke klien; kunci super_ai.* ditambahkan ke payload halaman (pola tests/fiori-antrean-faktur.spec.ts). */
async function beriIzin(page: Page, ...kunci: string[]) {
    await page.route((u) => u.pathname === "/super-ai", async (r) => {
        const res = await r.fetch({ maxRetries: 3 }), headers = { ...res.headers() }; delete headers["content-length"]; delete headers["content-encoding"];
        const body = (await res.text()).replace(/permKeys(\\?)":\[/g, (_, e: string) => `permKeys${e}":[${kunci.map((k) => `${e}"${k}${e}"`).join(",")},`);
        await r.fulfill({ status: res.status(), headers, body });
    });
}
async function pasang(page: Page, o: { pembuka?: object | null; jawab?: (b: Record<string, unknown>) => { status: number; body: object }; tolak?: string; semua?: null } = {}) {
    const kirim: Kirim[] = [], minta: string[] = [];
    await page.route((u) => u.pathname.startsWith("/api/super-ai"), (r) => {
        const u = new URL(r.request().url()), metode = r.request().method(), sub = u.pathname.slice("/api/super-ai".length);
        minta.push(`${metode} ${sub}${u.search}`);
        if (metode !== "GET") {
            const isi = r.request().postData() ? r.request().postDataJSON() as Record<string, unknown> : null; kirim.push({ metode, jalur: sub + u.search, isi });
            if (sub === "") { const h = o.jawab?.(isi!) ?? { status: 200, body: { jawaban: JAWABAN, percakapanId: isi!.sementara ? null : "c9" } }; return r.fulfill(json(h.body, h.status)); }
            return o.tolak ? r.fulfill(json({ error: o.tolak }, 409)) : r.fulfill(json({ ok: true, versi: 1, terhapus: 1 }));
        }
        if (sub === "/panduan") return r.fulfill(json({ ok: true, berlaku: [{ id: "sop:9", judul: "Retur barang rusak", isi: "Isi berita acara.", sumber: "SOP GDG-02 versi 1 (Gudang)" }], semua: o.semua === null ? null : [SOP] }));
        if (sub === "/umpan") return r.fulfill(json({ ok: true, rows: [{ id: 4, pada: PADA, userId: "u", nama: "PETUGAS B", nilai: "keliru", keahlian: "faktur", pertanyaan: "Apakah INV-9 lunas?", jawaban: "Sudah lunas.", catatan: "Belum lunas.", status: "menunggu", ditutupNama: null, ditutupPada: null, hasil: null }] }));
        if (sub === "/kelola") return r.fulfill(json({ ok: true, ...KELOLA }));
        if (u.searchParams.get("tanda")) return r.fulfill(json({ ok: true, jumlah: 2 }));
        if (u.searchParams.get("percakapan")) return r.fulfill(json({ ok: true, id: "c1", pesan: [{ id: 1, dari: "saya", isi: "Apakah INV/2026/12/00001 lunas?", jawaban: null, halaman: "/faktur", pada: PADA }, { id: 2, dari: "ai", isi: "x", jawaban: JAWABAN, halaman: "/faktur", pada: PADA }] }));
        return o.pembuka === null ? r.fulfill(json({ error: "SuPer AI belum bisa dimuat. Coba lagi." }, 500)) : r.fulfill(json({ ok: true, ...PEMBUKA, ...o.pembuka }));
    });
    return { kirim, minta };
}
const panel = (page: Page) => page.getByRole("complementary", { name: "SuPer AI" }), tombol = (page: Page) => page.getByRole("banner").getByRole("button", { name: /^SuPer AI/ });
const buka = async (page: Page, jalur = "/kamus-kpi", lebar = 1366) => { await page.setViewportSize({ width: lebar, height: 850 }); await page.goto(jalur, NAV); await tombol(page).click(); await expect(panel(page)).toBeVisible(MUAT); return panel(page); };
const muat = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("panel: tidak meminta apa pun sebelum dibuka; pekerjaan, contoh, jawaban bersumber, laporan, dan riwayat", async ({ page }) => {
    const { kirim, minta } = await pasang(page); await page.setViewportSize({ width: 1366, height: 850 }); await page.goto("/kamus-kpi", NAV); await expect(tombol(page)).toBeVisible();
    await page.waitForTimeout(1500); expect(minta).toEqual([]);
    await tombol(page).click(); const p = panel(page); await expect(p).toBeVisible(MUAT); await expect(p.getByLabel("Pertanyaan untuk SuPer AI")).toBeFocused();
    await expect(p.getByRole("link", { name: "Faktur ditolak Accurate" })).toHaveAttribute("href", "/antrean-faktur"); await expect(p.getByText("3 faktur")).toBeVisible();
    await expect(p.getByRole("region", { name: "Contoh pertanyaan" }).getByRole("button").first()).toBeVisible();
    await p.getByLabel("Pertanyaan untuk SuPer AI").fill("Apakah INV/2026/12/00001 lunas?"); await page.keyboard.press("Enter");
    await expect(p.getByText("sisa tagihan Rp 50.000")).toBeVisible(); await expect(p.getByText("Sumber: Salinan faktur Accurate, per 22 Des, 23.15 WITA")).toBeVisible(); await expect(p.getByText(/disalin 30 jam lalu/)).toBeVisible();
    expect(kirim[0].isi).toMatchObject({ teks: "Apakah INV/2026/12/00001 lunas?", halaman: "/kamus-kpi", percakapanId: null, sementara: false, sebelumnya: null });
    await page.screenshot({ path: "test-results/super-ai-panel.png" });
    await p.getByRole("button", { name: "Kenapa?" }).click(); await expect(p.getByRole("article")).toHaveCount(2);
    expect(kirim[1].isi).toMatchObject({ teks: "Kenapa?", percakapanId: "c9", sebelumnya: { keahlian: "faktur", tanya: "Apakah INV/2026/12/00001 lunas?" } });
    const akhir = p.getByRole("article").last(); await akhir.getByRole("button", { name: "Laporkan…" }).click(); await akhir.getByLabel("Yang seharusnya").fill("Sudah lunas kemarin"); await akhir.getByRole("button", { name: "Kirim laporan" }).click();
    await expect(akhir.getByText("Laporan terkirim ke penanggung jawab panduan.")).toBeVisible(); expect(kirim.at(-1)).toMatchObject({ jalur: "/umpan", isi: { nilai: "keliru", catatan: "Sudah lunas kemarin" } });
    await p.getByRole("article").first().getByRole("button", { name: "Bermanfaat" }).click(); await expect(p.getByText("Penilaian Anda tersimpan.")).toBeVisible(); expect(JSON.stringify(kirim.at(-1)!.isi)).not.toContain("INV/2026");
    await p.getByRole("button", { name: "Mulai baru" }).click(); await p.getByText("Percakapan sebelumnya").click(); await p.getByRole("button", { name: /Apakah INV/ }).click(); await expect(p.getByRole("article")).toHaveCount(1);
    await page.keyboard.press("Escape"); // fokus ada di dalam panel
    await p.getByRole("button", { name: "Tutup SuPer AI" }).click({ timeout: 2000 }).catch(() => {}); await expect(p).toBeHidden(); await expect(tombol(page)).toBeFocused();
});
test("panel bertahan saat pindah halaman; tidak menutup isi di layar lebar", async ({ page }) => {
    await pasang(page); const p = await buka(page); await p.getByLabel("Pertanyaan untuk SuPer AI").fill("Apakah INV/2026/12/00001 lunas?"); await page.keyboard.press("Enter"); await expect(p.getByRole("article")).toHaveCount(1);
    const isi = await page.locator("#workspace-content").boundingBox(), kotak = await p.boundingBox(); expect(isi!.x + isi!.width).toBeLessThanOrEqual(kotak!.x + 1);
    await page.getByRole("navigation", { name: "Menu ruang kerja" }).getByRole("link", { name: "Cara Manual" }).click(); await expect(page).toHaveURL(/\/pemulihan/, NAV); await expect(p.getByRole("article")).toHaveCount(1);
});
test("Cari menu meneruskan pertanyaan; percakapan sementara ditandai; galat bisa dicoba lagi", async ({ page }) => {
    let gagal = true; const { kirim } = await pasang(page, { jawab: (b) => (gagal ? { status: 500, body: { error: "Pertanyaan ini belum bisa dijawab. Coba lagi." } } : { status: 200, body: { jawaban: { ...JAWABAN, kalimat: ["Terjawab."] }, percakapanId: b.sementara ? null : "c9" } }) });
    await page.setViewportSize({ width: 1366, height: 850 }); await page.goto("/kamus-kpi", NAV); await expect(tombol(page)).toBeVisible();
    await page.keyboard.press("Control+k"); await page.getByRole("searchbox", { name: "Cari menu" }).fill("faktur mana yang ditolak"); await page.keyboard.press("Enter");
    const p = panel(page); await expect(p.getByText("Pertanyaan ini belum bisa dijawab. Coba lagi.")).toBeVisible(MUAT); expect(kirim).toHaveLength(1); expect(kirim[0].isi).toMatchObject({ teks: "faktur mana yang ditolak" });
    gagal = false; await p.getByRole("button", { name: "Coba lagi" }).click(); await expect(p.getByText("Terjawab.")).toBeVisible(); await expect(p.getByRole("article")).toHaveCount(1);
    await p.getByRole("button", { name: "Mulai baru" }).click(); await p.getByLabel("Jangan simpan percakapan ini").check(); await p.getByLabel("Pertanyaan untuk SuPer AI").fill("tugas saya"); await p.getByRole("button", { name: "Tanya", exact: true }).click();
    await expect(p.getByText("Terjawab.")).toBeVisible(); expect(kirim.at(-1)!.isi).toMatchObject({ sementara: true, percakapanId: null, sebelumnya: null });
});
test("usulan kebiasaan hanya tersimpan sesudah disetujui; pembuka gagal tidak menghalangi bertanya", async ({ page }) => {
    const { kirim } = await pasang(page, { pembuka: { usulan: [{ kunci: "awal:/faktur", nilai: "faktur", kali: 6 }], tugas: null, riwayat: [], ai: false } }), p = await buka(page);
    await expect(p.getByText("Penjelasan dengan AI belum dinyalakan.")).toBeVisible(); expect(kirim).toHaveLength(0);
    await p.getByRole("button", { name: "Tampilkan itu dulu" }).click(); await expect.poll(() => kirim.at(-1)).toMatchObject({ jalur: "/ingatan", isi: { kunci: "awal:/faktur", nilai: "faktur", abaikan: false } });
    await page.unrouteAll({ behavior: "ignoreErrors" }); await pasang(page, { pembuka: null }); const q = await buka(page);
    await expect(q.getByText("Anda tetap bisa bertanya.")).toBeVisible(); await q.getByLabel("Pertanyaan untuk SuPer AI").fill("status INV-1"); await page.keyboard.press("Enter"); await expect(q.getByRole("article")).toHaveCount(1);
});
test("ingatkan saya: tanda di tombol hanya bila dipilih", async ({ page }) => {
    const { minta } = await pasang(page); await page.addInitScript(() => { for (const id of ["local", "local-dev-admin"]) localStorage.setItem(`super-ai:keaktifan:${id}`, "proaktif"); });
    await page.goto("/kamus-kpi", NAV); await expect(page.getByRole("button", { name: "SuPer AI, 2 pekerjaan menunggu" })).toBeVisible(MUAT); expect(minta).toEqual(["GET ?tanda=1"]);
});
test("halaman lengkap: percakapan dari tautan, ingatan dihapus dengan konfirmasi", async ({ page }) => {
    const { kirim } = await pasang(page, { pembuka: { preferensi: { ...PREFERENSI, awal: { "/faktur": "faktur" } } } }); await page.setViewportSize({ width: 1366, height: 850 });
    await page.goto("/super-ai?percakapan=c1", NAV); const main = page.locator("main"); await expect(main.getByRole("article")).toHaveCount(1, MUAT); await expect(panel(page)).toHaveCount(0);
    await tombol(page).click(); await expect(main.getByLabel("Pertanyaan untuk SuPer AI")).toBeFocused(); await expect(panel(page)).toHaveCount(0); await page.screenshot({ path: "test-results/super-ai-halaman.png" });
    await main.getByRole("button", { name: "Ingatan" }).click(); await main.getByRole("radio", { name: /Terpandu/ }).click(); await expect(main.getByText("Gaya jawaban: Terpandu.")).toBeVisible(); expect(kirim.at(-1)!.isi).toEqual({ kunci: "mode", nilai: "terpandu" });
    await expect(main.getByText(/dahulukan “Cari faktur”/)).toBeVisible(); await main.getByRole("button", { name: /^Lupakan pilihan di/ }).click();
    const dialog = page.getByRole("dialog"); await dialog.getByRole("button", { name: "Ya" }).click(); await expect(dialog).toHaveCount(0); expect(kirim.at(-1)).toMatchObject({ metode: "DELETE", jalur: "/ingatan?preferensi=awal%3A%2Ffaktur" });
    await main.locator("#riwayat").getByRole("button", { name: "Hapus semua…" }).click(); await expect(dialog.getByText("terhapus permanen")).toBeVisible(); await dialog.getByRole("button", { name: "Hapus", exact: true }).click(); await expect.poll(() => kirim.at(-1)!.jalur).toBe("/ingatan?percakapan=semua");
    await page.screenshot({ path: "test-results/super-ai-ingatan.png", fullPage: true });
});
test("SOP: pengesah membaca isinya; versi yang berubah ditolak; laporan ditutup dengan hasil", async ({ page }) => {
    await beriIzin(page, "super_ai.panduan"); const { kirim } = await pasang(page); await page.setViewportSize({ width: 1366, height: 850 }); await page.goto("/super-ai?lihat=panduan", NAV); const main = page.locator("main"), dialog = page.getByRole("dialog");
    await main.getByText("Retur barang rusak").click(MUAT); await expect(main.getByText("Isi berita acara.")).toBeVisible();
    await main.getByRole("button", { name: "Setujui GDG-01 versi 2" }).first().click(); await expect(dialog.getByText("Pisahkan kardus basah.")).toBeVisible(); await dialog.getByRole("button", { name: "Setujui", exact: true }).click(); await expect(main.getByText("GDG-01 versi 2: disetujui.")).toBeVisible();
    expect(kirim.at(-1)).toMatchObject({ metode: "PATCH", jalur: "/panduan", isi: { id: 1, aksi: "terbit", dilihat: PADA } });
    await main.getByRole("button", { name: "Tulis SOP…" }).click(); await dialog.getByLabel("Kode").fill("gdg-03"); await dialog.getByLabel("Judul").fill("Terima barang titipan"); await dialog.getByLabel("Bagian penanggung jawab").fill("Gudang"); await dialog.getByRole("textbox", { name: "Isi" }).fill("Catat di buku titipan, lalu minta tanda tangan."); await dialog.getByLabel("Berlaku mulai").fill("2026-12-24");
    await page.screenshot({ path: "test-results/super-ai-sop.png" }); await dialog.getByRole("button", { name: "Simpan draf" }).click(); await expect(main.getByText(/GDG-03 versi 1 tersimpan sebagai draf/)).toBeVisible(); expect(kirim.at(-1)!.isi).toMatchObject({ kode: "gdg-03", bolehAi: false, berlakuSampai: "" });
    await main.getByRole("button", { name: "Tutup laporan Apakah INV-9 lunas?" }).click(); await expect(dialog.getByRole("button", { name: "Tutup laporan" })).toBeDisabled(); await dialog.getByLabel("Hasil pemeriksaan").fill("Datanya terlambat disalin"); await dialog.getByRole("button", { name: "Tutup laporan" }).click(); await expect(dialog).toHaveCount(0);
    await page.unrouteAll({ behavior: "ignoreErrors" }); await beriIzin(page, "super_ai.panduan"); await pasang(page, { tolak: "SOP ini sudah berubah sejak Anda membukanya. Muat ulang, baca lagi, lalu putuskan." }); await page.reload(NAV); await main.getByRole("button", { name: "Setujui GDG-01 versi 2" }).first().click(MUAT); await dialog.getByRole("button", { name: "Setujui", exact: true }).click(); await expect(dialog.getByText(/sudah berubah sejak Anda membukanya/)).toBeVisible();
});
test("pemakaian: kuota, sakelar dengan akibatnya, dan sisa token", async ({ page }) => {
    await beriIzin(page, "super_ai.kelola"); const { kirim } = await pasang(page); await page.setViewportSize({ width: 1366, height: 850 }); await page.goto("/super-ai?lihat=pemakaian", NAV); const main = page.locator("main"), dialog = page.getByRole("dialog");
    await expect(main.getByText("1.200.000.000 dari 1.500.000.000 token")).toBeVisible(MUAT); await expect(main.getByText("Token terpakai 72,5%.")).toBeVisible(); await expect(main.getByRole("cell", { name: "900 token" })).toBeVisible(); await page.screenshot({ path: "test-results/super-ai-pemakaian.png", fullPage: true });
    await main.getByRole("button", { name: "Nyalakan Tanya jawab SuPer AI" }).first().click(); await expect(dialog.getByText(/sudah disamarkan/)).toBeVisible(); await dialog.getByRole("button", { name: "Nyalakan" }).click(); await expect(dialog).toHaveCount(0); expect(kirim.at(-1)!.isi).toEqual({ fitur: "asisten", aktif: true });
    await main.getByRole("button", { name: "Ubah kuota…" }).click(); await dialog.getByLabel("Sisa token di panel penyedia sekarang").fill("1.100.000.000"); await dialog.getByRole("button", { name: "Simpan" }).click(); await expect(dialog).toHaveCount(0); expect(kirim.at(-1)!.isi).toEqual({ total: 1_500_000_000, hari: 365, mulai: "2026-12-14", batasAkun: 60, saldo: 1_100_000_000 });
});
test("tanpa izin: SOP hanya dibaca, bagian Pemakaian tidak ada", async ({ page }) => {
    await pasang(page, { semua: null }); await page.goto("/super-ai?lihat=pemakaian", NAV); const main = page.locator("main"); await expect(main.getByRole("group", { name: "Bagian SuPer AI" }).getByRole("button")).toHaveText(["Percakapan", "Ingatan", "SOP"]);
    await main.getByRole("button", { name: "SOP" }).click(); await expect(main.getByText("Retur barang rusak")).toBeVisible(MUAT); await expect(main.getByRole("button", { name: /Tulis SOP|Setujui/ })).toHaveCount(0);
});
for (const lebar of [390, 360, 320]) test(`ponsel ${lebar}: panel mengisi area isi, navigasi tetap terlihat, tanpa gulir menyamping`, async ({ page }) => {
    await beriIzin(page, "super_ai.panduan", "super_ai.kelola"); await pasang(page); const p = await buka(page, "/kamus-kpi", lebar); expect(await muat(page)).toBe(true);
    const k = await p.boundingBox(), nav = await page.getByRole("navigation", { name: "Navigasi utama" }).boundingBox(); expect(Math.round(k!.width)).toBe(lebar); expect(k!.y + k!.height).toBeLessThanOrEqual(nav!.y + 1);
    await p.getByRole("region", { name: "Contoh pertanyaan" }).getByRole("button").first().click(); await expect(p.getByRole("article")).toHaveCount(1); expect(await muat(page)).toBe(true); expect(await p.evaluate((e) => [...e.querySelectorAll(".fi-asisten-gulir")].every((x) => x.scrollWidth <= x.clientWidth + 1))).toBe(true);
    await page.screenshot({ path: `test-results/super-ai-ponsel-${lebar}.png` });
    for (const lihat of ["percakapan", "ingatan", "panduan", "pemakaian"]) { await page.goto(`/super-ai?lihat=${lihat}`, NAV); await expect(page.locator("main h1")).toBeVisible(); await page.waitForTimeout(400); expect(await page.locator("main").evaluate((e) => e.scrollWidth <= e.clientWidth + 1), lihat).toBe(true); if (lebar === 390) await page.screenshot({ path: `test-results/super-ai-${lihat}-390.png`, fullPage: true }); }
});
