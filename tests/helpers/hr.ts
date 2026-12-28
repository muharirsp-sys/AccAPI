/*
 * Tujuan: Alat bersama uji layar Penilaian, Rekrutmen, Pelatihan, dan bagiannya di Halaman Saya: jawaban tiruan, foto, pengukur lebar dan ukuran sentuh, dan pencatat galat halaman.
 * Caller: tests/fiori-{penilaian,rekrutmen,pelatihan,saya-kinerja,umum,pemasok,ruang,persetujuan,rapat,otomatis,perbaikan,aturan,alur}.spec.ts. Dependensi: @playwright/test. Main Functions: json, id, pasang, potret, lebih, kecil, dengar, ponsel.
 * Side Effects: tangkapan di SHOT_DIR (bawaan test-results/hr).
 */
import { expect, type Browser, type Page } from "@playwright/test";

export type Pos = { aksi: string; [k: string]: unknown };
export const NAV = { timeout: 60_000 } as const, UUID = expect.stringMatching(/^[0-9a-f-]{36}$/), PADA = new Date().toISOString(), PANJANG = "Siti Nurhaliza Rahmawati Contoh Panjang";
export const HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
export const json = (body: object, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify({ ok: status === 200, ...body }) }), id = (n: number) => `11111111-2222-4333-8444-5555555555${String(n).padStart(2, "0")}`;
/** GET dijawab `baca`, POST dicatat dan dijawab `tulis`. null dari `baca` = server gagal. */
export async function pasang(page: Page, alamat: string, baca: (q: URLSearchParams) => object | null, tulis: (x: Pos) => object = (x) => ({ id: x.id })) {
    const kirim: Pos[] = [];
    await page.route((u) => u.pathname === alamat, (r) => {
        if (r.request().method() === "POST") { const mentah = r.request().postData() ?? "", x = (mentah.startsWith("{") ? JSON.parse(mentah) : JSON.parse(/name="data"\r\n\r\n(\{.*?\})\r\n--/s.exec(mentah)![1])) as Pos; kirim.push(x); return r.fulfill(json(tulis(x))); }
        const q = new URL(r.request().url()).searchParams, isi = q.get("jumlah") ? { jumlah: 0 } : baca(q); return r.fulfill(isi ? json({ hariIni: HARI, ...isi }) : json({ error: "Datanya gagal dibaca. Coba lagi." }, 500));
    });
    return kirim;
}
const SHOT = process.env.SHOT_DIR ?? "test-results/hr";
export async function potret(page: Page, nama: string, penuh = true) {
    const v = page.viewportSize()!; if (penuh) await page.setViewportSize({ width: v.width, height: Math.min(await page.evaluate(() => Math.max(document.querySelector("main")?.scrollHeight ?? 0, document.documentElement.scrollHeight)) + 80, 5000) });
    await page.screenshot({ path: `${SHOT}/${nama}.png` }); await page.setViewportSize(v);
}
export const lebih = (page: Page) => page.evaluate(() => { const x = document.querySelector("main"), d = document.querySelector("[role=dialog]"); return Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, x ? x.scrollWidth - x.clientWidth : 0, d ? d.scrollWidth - d.clientWidth : 0); });
/** Kontrol yang tampak tetapi lebih pendek dari 44 px. Kotak centang dinilai bersama labelnya. */
export const kecil = (page: Page) => page.evaluate(() => { const akar = document.querySelector("[role=dialog]") ?? document.querySelector("main")!; return [...akar.querySelectorAll<HTMLElement>("button, a[href], summary, select, input:not([type=checkbox]):not([type=radio]):not([type=file]), textarea, label.fi-check")].filter((e) => { const k = e.getBoundingClientRect(); return k.width > 1 && k.height > 1 && k.height < 43.5 && getComputedStyle(e).visibility !== "hidden"; }).map((e) => `${e.tagName} ${(e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 40)} ${Math.round(e.getBoundingClientRect().height)}`); });
/** Kiriman pemantau galat ke luar yang kadang dibatasi bukan galat layar ini. */
export const dengar = (page: Page, keluhan: string[]) => { page.on("console", (x) => { if (x.type() === "error" && !/Failed to load resource|ingest\.us\.sentry\.io/.test(x.text())) keluhan.push(x.text().slice(0, 400)); }); page.on("pageerror", (x) => keluhan.push(x.message)); };
/** Layar ponsel dengan sentuhan. `cek` = tidak melebar dan semua kontrol cukup besar. `batal` = menutup dialog, termasuk yang sudah terisi. */
export async function ponsel(browser: Browser, lebar: number, keluhan: string[]) {
    const ctx = await browser.newContext({ viewport: { width: lebar, height: 780 }, hasTouch: true, isMobile: true, reducedMotion: "reduce", serviceWorkers: "block" }), page = await ctx.newPage(); dengar(page, keluhan);
    const cek = async (nama: string) => { expect(await lebih(page), nama).toBeLessThanOrEqual(1); expect(await kecil(page), nama).toEqual([]); if (lebar === 344) await potret(page, `hp344-${nama.replace(/[^A-Za-z0-9]+/g, "-")}`, !(await page.getByRole("dialog").count())); };
    const dialog = page.getByRole("dialog"), batal = async () => { await dialog.getByRole("button", { name: /^(Batal|Kembali)$/ }).tap(); const yakin = page.getByRole("button", { name: "Tinggalkan" }); if (await dialog.count() > 1) await yakin.tap(); await expect(dialog).toHaveCount(0); };
    return { ctx, page, cek, batal, dialog, main: page.locator("main") };
}
