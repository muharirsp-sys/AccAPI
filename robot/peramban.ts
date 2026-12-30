/*
 * Tujuan: Sambungkan robot ke Chrome ASLI berprofil tetap, tempat petugas login sendiri (captcha, authenticator).
 * Caller: robot/robot.ts dan adaptor.
 * Dependensi: @playwright/test (chromium.connectOverCDP), Chrome terpasang.
 * Main Functions: sambung, halamanUntuk, tungguLogin, klikMenu, catat, potret.
 * Side Effects: Menjalankan Chrome bila belum jalan; menulis log JSONL dan tangkapan layar di FOLDER.
 *
 * Robot TIDAK pernah login: tidak menyimpan password, tidak menyimpan rahasia authenticator. Kalau sesi habis
 * ia menunggu petugas login di jendela Chrome itu, lalu lanjut; lewat batas waktu ia berhenti.
 *
 * Chrome dijalankan sebagai proses biasa lalu disambungi, bukan diluncurkan oleh Playwright, supaya jendelanya
 * tetap hidup di antara putaran robot — sesi login bertahan, dan tiap putaran cukup menyambung lalu melepas.
 * ponytail: port debug hanya terbuka di 127.0.0.1, tetapi program lain di PC yang sama bisa ikut mengendalikan
 * profil ini. Pakai PC/akun Windows khusus robot; jangan pakai profil ini untuk hal lain.
 */
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type BrowserContext, type Dialog, type Page } from "@playwright/test";

export const FOLDER = process.env.ROBOT_FOLDER || join(process.env.LOCALAPPDATA || homedir(), "accapi-robot");
const PORT = Number(process.env.ROBOT_PORT || 9333);
const CHROME = [
    process.env.ROBOT_CHROME ?? "",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];

/** Satu baris JSON per kejadian: jejak siapa-apa-kapan yang bisa dibaca ulang. Tidak pernah memuat isi form login. */
export function catat(situs: string, kejadian: string, rinci: Record<string, unknown> = {}) {
    mkdirSync(join(FOLDER, "log"), { recursive: true });
    const waktu = new Date().toISOString();
    appendFileSync(join(FOLDER, "log", `${waktu.slice(0, 10)}.jsonl`), JSON.stringify({ waktu, situs, kejadian, ...rinci }) + "\n");
    console.log(`[${waktu.slice(11, 19)}] ${situs}: ${kejadian}${Object.keys(rinci).length ? " " + JSON.stringify(rinci) : ""}`);
}

export async function potret(page: Page, situs: string, nama: string): Promise<string> {
    mkdirSync(join(FOLDER, "layar"), { recursive: true });
    const path = join(FOLDER, "layar", `${new Date().toISOString().replace(/[:.]/g, "-")}_${situs}_${nama}.png`);
    await page.screenshot({ path, fullPage: false }).catch(() => undefined);
    return path;
}

const hidup = async () => {
    try {
        return (await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1500) })).ok;
    } catch {
        return false;
    }
};

/** Sambung ke Chrome robot; jalankan dulu bila belum ada. Menutup `browser` hanya MELEPAS sambungan — Chrome tetap terbuka. */
export async function sambung(): Promise<{ browser: Browser; context: BrowserContext }> {
    if (!(await hidup())) {
        const chrome = CHROME.find((path) => path && existsSync(path));
        if (!chrome) throw new Error("Chrome tidak ditemukan; isi ROBOT_CHROME dengan lokasi chrome.exe");
        mkdirSync(join(FOLDER, "profil-chrome"), { recursive: true });
        spawn(chrome, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${join(FOLDER, "profil-chrome")}`,
            "--no-first-run", "--no-default-browser-check", "--start-maximized"], { detached: true, stdio: "ignore" }).unref();
        for (let coba = 0; coba < 40 && !(await hidup()); coba += 1) await new Promise((selesai) => setTimeout(selesai, 500));
        if (!(await hidup())) throw new Error(`Chrome robot tidak menjawab di port ${PORT}`);
    }
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
    const context = browser.contexts()[0];
    if (!context) throw new Error("Chrome robot tidak punya jendela; tutup Chrome robot lalu jalankan ulang");
    return { browser, context };
}

const GANJAL = "globalThis.__name = globalThis.__name || ((fungsi) => fungsi);";

/** Tab yang sudah membuka situs itu dipakai ulang; kalau tidak ada, buka tab baru. */
export async function halamanUntuk(context: BrowserContext, host: string): Promise<Page> {
    const ada = context.pages().find((page) => {
        try {
            return new URL(page.url()).host === host;
        } catch {
            return false;
        }
    });
    const page = ada ?? await context.newPage();
    page.setDefaultTimeout(20_000);
    // tsx (esbuild keepNames) membungkus fungsi di dalam page.evaluate dengan `__name(...)`, yang tidak ada di
    // halaman — tanpa ganjal ini setiap evaluate yang punya fungsi dalam gagal "__name is not defined".
    await page.addInitScript(GANJAL);
    await page.evaluate(GANJAL).catch(() => undefined);
    return page;
}

/**
 * Dialog bawaan browser (confirm/alert) TIDAK pernah disetujui diam-diam. Hanya pesan yang cocok dengan pola
 * yang sudah dikenal adaptor yang diterima; selain itu ditolak dan dicatat, supaya bentuknya bisa dipelajari.
 */
export function jagaDialog(page: Page, situs: string, terima: RegExp[] = []) {
    const lihat = async (dialog: Dialog) => {
        const pesan = dialog.message();
        const boleh = terima.some((pola) => pola.test(pesan));
        catat(situs, boleh ? "dialog diterima" : "dialog DITOLAK (belum dikenal)", { jenis: dialog.type(), pesan: pesan.slice(0, 300) });
        await (boleh ? dialog.accept() : dialog.dismiss()).catch(() => undefined);
    };
    page.on("dialog", lihat);
    return () => page.off("dialog", lihat);
}

/** Tunggu petugas login di jendela Chrome robot. Robot hanya memeriksa, tidak mengisi apa pun. */
export async function tungguLogin(page: Page, situs: string, sudahLogin: () => Promise<boolean>): Promise<void> {
    if (await sudahLogin().catch(() => false)) return;
    const menit = Number(process.env.ROBOT_TUNGGU_LOGIN_MENIT || 10);
    catat(situs, `belum login — silakan login di jendela Chrome robot (ditunggu ${menit} menit)`);
    await page.bringToFront().catch(() => undefined);
    const batas = Date.now() + menit * 60_000;
    while (Date.now() < batas) {
        await page.waitForTimeout(3000);
        if (await sudahLogin().catch(() => false)) {
            catat(situs, "login terdeteksi");
            return;
        }
    }
    throw new GalatLogin(`${situs}: belum login sampai ${menit} menit; robot berhenti`);
}

export class GalatLogin extends Error {}

/** Tautan menu yang teksnya PERSIS `nama`, terlihat maupun tersembunyi. */
export const tautanMenu = (page: Page, nama: string) =>
    page.locator("a").filter({ hasText: new RegExp(`^\\s*${nama.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`) });

/**
 * Klik menu berdasarkan TEKS-nya, berurutan (mis. ["Transaksi", "Order"]) — bukan berdasarkan posisi.
 *
 * Dicari di DOM, bukan di antara yang terlihat saja: terbukti 28 Nov 2026, pada jendela sempit NewsPage
 * memindahkan "Transaksi" ke bawah menu "Lainnya" dan menyembunyikannya, sehingga pencarian elemen terlihat
 * mengira petugas belum login. Yang terlihat disorot/diklik seperti orang; yang tersembunyi diklik lewat DOM.
 */
export async function klikMenu(page: Page, jalur: string[]) {
    for (const [index, nama] of jalur.entries()) {
        const semua = tautanMenu(page, nama);
        const jumlah = await semua.count();
        if (!jumlah) throw new Error(`Menu "${nama}" tidak ditemukan (jalur ${jalur.join(" > ")})`);
        const terakhir = index === jalur.length - 1;
        let kena = false;
        for (let urut = 0; urut < jumlah && !kena; urut += 1) {
            const satu = semua.nth(urut);
            if (!(await satu.isVisible())) continue;
            await (terakhir ? satu.click({ timeout: 5000 }) : satu.hover({ timeout: 5000 })).then(() => { kena = true; }, () => undefined);
        }
        if (!kena && terakhir) await semua.last().evaluate((el) => (el as HTMLElement).click());
    }
}
