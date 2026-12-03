/*
 * Tujuan: Pintu Robot Heinz ke DOME (DMS Heinz, dome651.sites.lcalink.com) lewat HTTP Basic Auth: laporan SLS0026, akun robot
 *   yang diisi admin di web, pemantau antrean 8 langkah (kredit → despatch), dan pintu tulis untuk lib/dome651-proses —
 *   lihat docs/ROBOT_HEINZ_DOME.md.
 * Caller: app/api/principal-order/dome (laporan), app/api/principal-order/dome/robot (akun + pantau manual),
 *   app/api/cron/dome-pantau (pantau terjadwal), lib/dome651-proses (tulis), lib/heinz-robot (ekspor invoice).
 * Dependensi: fetch bawaan, node:fs, lib/accurate-session (enkripsi AES-256-GCM yang sama dengan token Accurate);
 *   env DOME651_USER/DOME651_PASS (cadangan bila akun web belum diisi), DOME651_BASE_URL (opsional).
 * Main Functions: bacaDome, tulisDome, laluKeluar, akunDome, infoAkunDome, simpanAkunDome, pantauDome, bacaPantauan, bacaTabelLaporan,
 *   tarikLaporan, ringkasSo, eksporInvoiceDome, cariForm.
 * Side Effects: GET ke Dome lewat bacaDome (alamat di luar daftar BACA ditolak sebelum request; satu POST baca = Refresh layar load
 *   plan). TULIS: eksporInvoiceDome (POST invoiceExport; Dome menandai invoice "sudah diekspor") dan tulisDome (hanya daftar TULIS:
 *   kredit, alokasi, approve, load plan, pick list, pick slip, pick list, despatch) yang dipanggil lib/dome651-proses. Menulis
 *   data/dome-robot/ (akun terenkripsi, potret antrean, halaman contoh). Tidak menulis ke DB maupun Accurate.
 *
 * Bentuk halamannya dibaca langsung dari Dome 27 Nov 2026 (versi 0.6.11), bukan dikarang:
 *   - laporan = GET /reports/reportView?...&id=<n>&category=<k>&display_result=1
 *   - hasil = <tr class="column-title"> (judul, td>h3) lalu <tr class="even-row|odd-row">, 15 baris per halaman
 *   - halaman berikutnya = GET /reports/reportListAjaxPager/<kunci>/<nilai>/.../total_records/<N>/ajax/1/page/<p>
 *   - TANPA data, Dome tidak mengirim tabel sama sekali — hanya form laporannya (id="reportList").
 */

import { appendFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { decryptSecret, encryptSecret } from "@/lib/accurate-session";

export type BarisDome = Record<string, string>;
export type TabelDome = { kolom: string[]; baris: BarisDome[]; total: number | null };

/** Galat yang kalimatnya aman ditampilkan ke petugas (tidak memuat rahasia maupun isi halaman). */
export class GalatDome extends Error {
    constructor(message: string, readonly status = 502) { super(message); }
}

const ENTITAS: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** HTML -> teks polos: tag dibuang, entitas diurai, spasi dirapatkan. */
export const teks = (html: string) => html.replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (utuh, kode: string) => {
        if (kode[0] !== "#") return ENTITAS[kode.toLowerCase()] ?? utuh;
        const titik = kode[1].toLowerCase() === "x" ? parseInt(kode.slice(2), 16) : Number(kode.slice(1));
        return Number.isInteger(titik) && titik > 0 && titik <= 0x10ffff ? String.fromCodePoint(titik) : utuh;
    })
    .replace(/\s+/g, " ").trim();

const sel = (tr: string) => [...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((cocok) => teks(cocok[1]));

/**
 * ponytail: tabelnya dibaca dengan regex, bukan pengurai HTML — strukturnya datar (tr > td, tanpa tabel
 * bersarang) dan menambah dependensi demi satu tabel tidak sepadan. Batasnya: sel yang memuat tabel lagi
 * akan salah terbaca. Penjaganya ada di bawah: jumlah sel tiap baris WAJIB sama dengan jumlah judul, jadi
 * perubahan tata letak berhenti sebagai galat, bukan jadi angka di kolom yang salah.
 */
export function bacaTabelLaporan(html: string): TabelDome {
    const judul = /<tr\b[^>]*class="[^"]*\bcolumn-title\b[^"]*"[^>]*>([\s\S]*?)<\/tr>/i.exec(html);
    const total = /total_records\/(\d+)/.exec(html);
    if (!judul) return { kolom: [], baris: [], total: total ? Number(total[1]) : null };
    const kolom = sel(judul[1]);
    if (!kolom.length || new Set(kolom).size !== kolom.length || kolom.some((nama) => !nama)) {
        throw new GalatDome("Judul kolom laporan Dome kosong atau kembar; tata letaknya berubah, penarikan dihentikan.");
    }
    const baris: BarisDome[] = [];
    for (const cocok of html.matchAll(/<tr\b[^>]*class="[^"]*\b(?:even|odd)-row\b[^"]*"[^>]*>([\s\S]*?)<\/tr>/gi)) {
        const isi = sel(cocok[1]);
        if (isi.length !== kolom.length) {
            throw new GalatDome(`Baris laporan Dome berisi ${isi.length} sel, judulnya ${kolom.length}; tata letaknya berubah, penarikan dihentikan.`);
        }
        baris.push(Object.fromEntries(kolom.map((nama, index) => [nama, isi[index]])));
    }
    return { kolom, baris, total: total ? Number(total[1]) : null };
}

export type PermintaanLaporan = { id: number; kategori: string; dari: string; sampai: string };
/**
 * Dome punya DUA lapis login (terbukti 30 Nov 2026): pintu server (HTTP Basic Auth, popup peramban) lalu form login aplikasi
 * (sfGuard `POST /login` `signin[username]`/`signin[password]`, sesi cookie `dome651_session`). `userServer`/`passServer` kosong =
 * pintu server memakai user/password yang sama.
 */
export type AkunDome = { user: string; pass: string; userServer?: string; passServer?: string };
type Toples = { kunci: string; cookie: Map<string, string> };
/** `akun` diisi = pakai itu (uji login, tes); kosong = akun robot tersimpan, lalu env. `toples` = wadah cookie (bawaan: satu per proses). */
type Opsi = { fetch?: typeof fetch; baseUrl?: string; akun?: AkunDome; toples?: Toples; maksHalaman?: number };

const DIR = path.join(/*turbopackIgnore: true*/ process.cwd(), "data", "dome-robot");
const bacaJson = async <T>(nama: string): Promise<T | null> => {
    try { return JSON.parse(await readFile(path.join(DIR, nama), "utf8")) as T; } catch { return null; }
};
type AkunBerkas = { user: string; sandi: string; userServer?: string; sandiServer?: string; diperbarui: string; oleh: string };
// ponytail: sesi aplikasi Dome disimpan di memori proses (satu server Next.js); restart = login ulang sekali di putaran berikutnya.
const TOPLES: Toples = { kunci: "", cookie: new Map() };

/** Akun robot: yang diisi admin di web (terenkripsi) lebih dulu, lalu env DOME651_USER/PASS (dua lapis sama). */
export async function akunDome(): Promise<AkunDome | null> {
    const isi = await bacaJson<AkunBerkas>("akun.json");
    if (isi?.user && isi.sandi) {
        try {
            return { user: isi.user, pass: decryptSecret(isi.sandi),
                ...(isi.userServer && isi.sandiServer ? { userServer: isi.userServer, passServer: decryptSecret(isi.sandiServer) } : {}) };
        } catch {
            throw new GalatDome("Akun Dome tersimpan tidak bisa dibuka (kunci server berubah); isi ulang di halaman Robot Heinz", 503);
        }
    }
    const user = process.env.DOME651_USER ?? "", pass = process.env.DOME651_PASS ?? "";
    return user && pass ? { user, pass } : null;
}

/** Untuk layar: siapa akunnya, tanpa password. */
export async function infoAkunDome() {
    const isi = await bacaJson<AkunBerkas>("akun.json");
    if (isi?.user) return { user: isi.user, userServer: isi.userServer || null, diperbarui: isi.diperbarui, oleh: isi.oleh, sumber: "web" as const };
    return process.env.DOME651_USER && process.env.DOME651_PASS ? { user: process.env.DOME651_USER, userServer: null, sumber: "env" as const } : null;
}

/** Tanda halaman Dome yang sudah login aplikasi: tautan "Log out" di kepala setiap halaman. */
const SUDAH_MASUK = /href=["'][^"']*\/logout["']/i;
const FORM_MASUK = /name=["']signin\[username\]["']/i;
/** Dome hanya mengizinkan SATU sesi per user (js/sfGuardAuth/signinSuccess.js, dibaca 30 Nov 2026). */
const SESI_GANDA = /simultaneous_log_in_error/;
/** Halaman uji login = layar Administration yang memang dipakai robot. Bukan /home: akun ARI dijawab 403 di sana (30 Nov 2026). */
const HALAMAN_UJI = "/administrationSales/soList";

/**
 * Kedua lapis login diuji ke Dome dulu dengan wadah cookie baru (Daftar SO harus berisi "Log out"), lalu sesinya DITUTUP supaya
 * akun itu tidak tertahan (satu sesi per user). Hanya akun yang diterima Dome yang disimpan. Password tidak pernah dikembalikan.
 */
export async function simpanAkunDome(akun: AkunDome, oleh: string, opsi: Opsi = {}) {
    const bersih: AkunDome = { user: akun.user.trim(), pass: akun.pass,
        ...(akun.userServer?.trim() && akun.passServer ? { userServer: akun.userServer.trim(), passServer: akun.passServer } : {}) };
    if (!bersih.user || !bersih.pass) throw new GalatDome("User dan password Dome wajib diisi", 400);
    if (Boolean(akun.userServer?.trim()) !== Boolean(akun.passServer)) throw new GalatDome("Login pintu server diisi lengkap (user dan password) atau dikosongkan", 400);
    const toplesUji: Toples = { kunci: "", cookie: new Map() };
    // Bergiliran: uji login dengan user yang sama di tengah putaran robot akan menendang sesi putaran itu.
    const halaman = await bergiliran(async () => {
        try {
            return await bacaDome(HALAMAN_UJI, { ...opsi, akun: bersih, toples: toplesUji });
        } finally {
            await keluarDome(bersih, toplesUji, opsi);
        }
    });
    if (!SUDAH_MASUK.test(halaman)) throw new GalatDome("Dome tidak menampilkan halaman sesudah login; akun tidak disimpan", 502);
    await mkdir(DIR, { recursive: true });
    const isi: AkunBerkas = { user: bersih.user, sandi: encryptSecret(bersih.pass), diperbarui: new Date().toISOString(), oleh,
        ...(bersih.userServer && bersih.passServer ? { userServer: bersih.userServer, sandiServer: encryptSecret(bersih.passServer) } : {}) };
    await writeFile(path.join(DIR, "akun.json"), JSON.stringify(isi), { mode: 0o600 });
    TOPLES.kunci = "";
}

/**
 * Pintu BACA ke Dome: GET ke halaman di daftar ini saja. Alamat lain ditolak SEBELUM request — termasuk
 * confirmPickList/confirmPickSlip yang di Dome menulis lewat GET, dan semua tujuan form tulis (creditCheckUpdate, allocateSO,
 * approveSO, pickReleaseLP, despatchLP, invoiceExport). Langkah tulis punya pintunya sendiri (TULIS / tulisDome), bukan pelonggaran daftar ini.
 * Tanpa `%` dan `.` di jalur pager: `%2e%2e` dibaca URL sebagai `..` dan akan melompat ke confirmPickList (temuan tinjauan 30 Nov).
 * Satu-satunya POST: form login aplikasi di dalam bacaDome, ke `/login` saja. Satu-satunya GET di luar daftar ini: `/logout`
 * di keluarDome (menutup sesi robot sendiri).
 */
const BACA = /^\/(home|reports\/(reportView|reportListAjaxPager\/[\w/-]*)|administrationSales\/(soAllocate|soApprove|soList|soView\/id\/\d+|invoiceExportForm)|accountsApproval\/creditCheckView|warehouseOutbound\/(outLoadplan|outPickrelease|outPicking|outPickingConfirm|outDespatch|outList|lpView\/id\/\d+))$/;
/** Layar Buat load plan baru berisi SO sesudah tombol Refresh (POST, dibaca 1 Des 2026): satu-satunya POST baca, tanpa `create`. */
const BACA_POST = "/warehouseOutbound/outLoadplan";
/**
 * Pintu TULIS (owner 1 Des 2026: robot mengerjakan kredit sampai despatch) — hanya lewat tulisDome, terpisah dari daftar baca.
 * confirmPickSlip/confirmPickList = form GET di Dome yang menulis; sisanya POST.
 */
const TULIS = /^\/(accountsApproval\/creditCheckUpdate|administrationSales\/(allocateSO|approveSO)|warehouseOutbound\/(outLoadplan|pickReleaseLP|despatchLP|confirmPickSlip|confirmPickList))$/;
const TULIS_GET = /\/(confirmPickSlip|confirmPickList)$/;

/** Satu request ke Dome: Basic Auth pintu server + cookie sesi; cookie baru dari jawaban disimpan ke wadah. */
async function mintaDome(jalur: string, akun: AkunDome, toples: Toples, opsi: Opsi, body?: URLSearchParams) {
    return (await mintaDomeMentah(jalur, akun, toples, opsi, body)).teks;
}

/** Sama dengan mintaDome, ditambah byte + jenis isi jawaban (berkas zip Ekspor invoice). `alihkanBoleh` = GET tulis yang menjawab redirect. */
async function mintaDomeMentah(jalur: string, akun: AkunDome, toples: Toples, opsi: Opsi, body?: URLSearchParams, alihkanBoleh = false) {
    const base = (opsi.baseUrl ?? process.env.DOME651_BASE_URL ?? "https://dome651.sites.lcalink.com/dome651.php").replace(/\/+$/, "");
    const pintu = `${akun.userServer || akun.user}:${akun.passServer || akun.pass}`;
    const headers: Record<string, string> = { Authorization: `Basic ${Buffer.from(pintu).toString("base64")}` };
    if (toples.cookie.size) headers.Cookie = [...toples.cookie].map(([nama, nilai]) => `${nama}=${nilai}`).join("; ");
    if (body) headers["Content-Type"] = "application/x-www-form-urlencoded";
    let jawab: Response;
    try {
        jawab = await (opsi.fetch ?? fetch)(base + jalur, {
            // Layar kredit/approve ±200 KB dan simpanannya diproses Dome per SO: 30 detik terlalu pendek untuk 50 SO (1 Des 2026).
            method: body ? "POST" : "GET", headers, body, redirect: "manual", signal: AbortSignal.timeout(body || alihkanBoleh ? 180_000 : 60_000),
        });
    } catch {
        throw new GalatDome("Dome tidak dapat dihubungi atau terlalu lama menjawab");
    }
    for (const baris of jawab.headers.getSetCookie?.() ?? []) {
        const [pasangan] = baris.split(";");
        const sama = pasangan.indexOf("=");
        if (sama > 0) toples.cookie.set(pasangan.slice(0, sama).trim(), pasangan.slice(sama + 1).trim());
    }
    const isi = new Uint8Array(await jawab.arrayBuffer());
    const teks = new TextDecoder().decode(isi);
    // DUA macam 401 (terbukti 30 Nov 2026, kredensial pintu yang sama: /js/sidebar.js = 200, /dome651.php/home = 401):
    //   - pintu server Apache menolak: halaman 401 standar (±470 byte), TANPA form login;
    //   - aplikasi (symfony sfGuard) belum login: form login aplikasi DIKIRIM DENGAN STATUS 401 (±2,7 KB). Ini sebab popup peramban
    //     muncul "2x": peramban membaca 401 kedua itu sebagai pintu yang menolak.
    // Hanya yang pertama = pintu menolak; yang kedua diteruskan ke bacaDome supaya login aplikasi dijalankan.
    if (jawab.status === 401 && !FORM_MASUK.test(teks)) {
        throw new GalatDome(`Dome menolak login pintu server untuk user "${akun.userServer || akun.user}". Periksa user dan password pintu server.`);
    }
    if (jawab.status === 403) {
        throw new GalatDome(`Akun Dome "${akun.user}" tidak punya akses ke halaman ${jalur.split("?")[0]} (HTTP 403). Minta admin Dome membuka akses itu.`, 403);
    }
    // Login aplikasi menjawab redirect ke halaman tujuan; GET halaman baca yang dialihkan = bukan halaman yang diminta.
    if (!(jawab.ok || jawab.status === 401 || ((body || alihkanBoleh) && jawab.status >= 300 && jawab.status < 400))) throw new GalatDome(`Dome menjawab HTTP ${jawab.status}`);
    return { teks, isi, jenis: jawab.headers.get("content-type") ?? "", status: jawab.status };
}

/** Nilai atribut `value` sebuah <input> menurut `name`-nya (urutan atribut bebas). */
const isianTersembunyi = (html: string, nama: string) => {
    const tag = [...html.matchAll(/<input\b[^>]*>/gi)].map((cocok) => cocok[0]).find((satu) => satu.includes(`name="${nama}"`) || satu.includes(`name='${nama}'`));
    return tag ? (/value=["']([^"']*)["']/i.exec(tag)?.[1] ?? "") : "";
};

/** `refresh` = isian tombol Refresh layar Buat load plan (satu-satunya layar baca yang hanya terisi lewat POST). */
export async function bacaDome(jalur: string, opsi: Opsi = {}, refresh?: URLSearchParams): Promise<string> {
    const alamat = jalur.split("?")[0];
    if (!BACA.test(alamat)) throw new GalatDome(`Alamat Dome ${alamat.slice(0, 60)} bukan halaman baca; robot mode baca menolaknya.`, 400);
    if (refresh && (jalur !== BACA_POST || !refresh.has("refresh") || refresh.has("create"))) {
        throw new GalatDome("Hanya tombol Refresh layar Buat load plan yang boleh dibaca lewat POST.", 400);
    }
    const akun = opsi.akun ?? await akunDome();
    if (!akun?.user || !akun.pass) throw new GalatDome("Akun Dome robot belum diisi.", 503);
    const toples = opsi.toples ?? TOPLES;
    if (toples.kunci !== akun.user) { toples.kunci = akun.user; toples.cookie.clear(); }
    const pertama = await mintaDome(jalur, akun, toples, opsi, refresh);
    if (!FORM_MASUK.test(pertama)) return pertama;
    const isian = new URLSearchParams({ "signin[username]": akun.user, "signin[password]": akun.pass });
    for (const nama of ["dest_module", "dest_action", "base_url"]) isian.set(nama, isianTersembunyi(pertama, nama));
    const jawabMasuk = await mintaDome("/login", akun, toples, opsi, isian);
    const kedua = await mintaDome(jalur, akun, toples, opsi, refresh);
    if (SESI_GANDA.test(jawabMasuk) || SESI_GANDA.test(kedua)) {
        throw new GalatDome(`Akun Dome "${akun.user}" sedang dipakai di tempat lain (Dome hanya mengizinkan satu sesi per user). Log out dulu dari Dome di peramban, atau pakai akun khusus robot.`, 409);
    }
    if (FORM_MASUK.test(kedua)) throw new GalatDome(`Dome menolak login aplikasi untuk user "${akun.user}". Periksa user dan password Dome.`);
    return kedua;
}

/**
 * Menutup sesi aplikasi robot (GET /logout, alamat tetap di luar daftar baca). Dome hanya mengizinkan SATU sesi per user: sesi yang
 * ditinggal terbuka membuat login berikutnya, oleh robot sendiri atau oleh orang, ditolak "Another user ... logged onto the system".
 * Galat diabaikan; wadah cookie tetap dikosongkan dan putaran berikutnya login ulang.
 * ponytail: putaran terjadwal dan "Baca sekarang" berbagi satu wadah; bila keduanya tumpang tindih, yang satu login ulang sekali.
 */
async function keluarDome(akun: AkunDome, toples: Toples, opsi: Opsi) {
    if (!toples.cookie.size) return;
    try {
        await mintaDome("/logout", akun, toples, opsi);
    } catch {
        // Logout menjawab redirect (dianggap galat oleh mintaDome) atau Dome tak terjangkau: wadah tetap dikosongkan di bawah.
    } finally {
        toples.cookie.clear();
    }
}

let giliran: Promise<unknown> = Promise.resolve();

/**
 * Satu sesi Dome pada satu waktu di proses ini (pantau, ekspor, proses tulis, tarik laporan, simpan akun, tombol layar): Dome hanya
 * mengizinkan satu sesi per user, dan logout pekerjaan lain di tengah proses tulis membuat simpanan berikutnya mendarat di halaman
 * login. Jangan memanggil bergiliran/laluKeluar di dalam `kerja` (antrean menunggu dirinya sendiri).
 * ponytail: antrean per proses Node (satu server Next.js, sama dengan wadah cookie TOPLES); dua instans perlu kunci bersama.
 */
function bergiliran<T>(kerja: () => Promise<T>): Promise<T> {
    const jalan = giliran.then(kerja);
    giliran = jalan.catch(() => undefined);
    return jalan;
}

/** Jalankan `kerja` (bergiliran) lalu selalu tutup sesi robot, berhasil atau gagal. */
export function laluKeluar<T>(opsi: Opsi, kerja: () => Promise<T>): Promise<T> {
    return bergiliran(async () => {
        try {
            return await kerja();
        } finally {
            const akun = opsi.akun ?? await akunDome().catch(() => null);
            if (akun) await keluarDome(akun, opsi.toples ?? TOPLES, opsi);
        }
    });
}

/** Status GalatDome untuk simpanan yang SUDAH dikirim tetapi hasilnya tidak diketahui (waktu habis, galat server). */
export const TIDAK_PASTI = 504;

/**
 * Satu simpanan form ke Dome (pintu TULIS), di dalam sesi yang sudah dibuka bacaDome — form selalu dibaca dulu, jadi login sudah
 * terjadi. Tidak pernah login ulang di sini: jawaban berisi form login = sesi habis SEBELUM simpanan diproses (tidak ada yang
 * tersimpan), dilaporkan sebagai galat; mengulang simpanan diserahkan ke putaran berikutnya yang membaca layar dari awal.
 * Galat sesudah request dikirim (waktu habis, HTTP galat, pintu menolak) = TIDAK_PASTI: Dome mungkin sudah memprosesnya.
 * Berhasil atau tidaknya TIDAK dinilai dari kode HTTP; pemanggil wajib membaca ulang layarnya.
 */
export async function tulisDome(jalur: string, isian: [string, string][], opsi: Opsi = {}) {
    if (!TULIS.test(jalur)) throw new GalatDome(`Alamat Dome ${jalur.slice(0, 60)} bukan pintu tulis robot.`, 400);
    const akun = opsi.akun ?? await akunDome();
    if (!akun?.user || !akun.pass) throw new GalatDome("Akun Dome robot belum diisi.", 503);
    const toples = opsi.toples ?? TOPLES;
    if (toples.kunci !== akun.user || !toples.cookie.size) throw new GalatDome("Sesi Dome belum dibuka; layar harus dibaca dulu sebelum disimpan.", 500);
    const isi = new URLSearchParams(isian);
    const nama = jalur.split("/").pop();
    let jawab: Awaited<ReturnType<typeof mintaDomeMentah>>;
    try {
        jawab = TULIS_GET.test(jalur)
            ? await mintaDomeMentah(`${jalur}?${isi}`, akun, toples, opsi, undefined, true)
            : await mintaDomeMentah(jalur, akun, toples, opsi, isi);
    } catch (galat) {
        throw new GalatDome(`Simpanan ${nama} tidak pasti (${galat instanceof Error ? galat.message : String(galat)}).`, TIDAK_PASTI);
    }
    if (FORM_MASUK.test(jawab.teks)) throw new GalatDome(`Sesi Dome habis sebelum ${nama} tersimpan; diulang putaran berikutnya.`);
    return { status: jawab.status, teks: jawab.teks };
}

const tglDome = (ymd: string) => `${ymd.slice(8, 10)}.${ymd.slice(5, 7)}.${ymd.slice(0, 4)}`;

/**
 * SATU-SATUNYA langkah tulis robot di Dome (owner 1 Des 2026: "robot yang kerjakan semuanya … sampai masuk ke accurate"): Ekspor
 * invoice DDIF_HH_CSV, Data type Tagihan, untuk tanggal invoice `dari`..`sampai` (YYYY-MM-DD), TANPA centang "termasuk dokumen yang
 * diekspor sebelumnya". Dome menandai invoice hasil ekspor, jadi ekspor berikutnya (robot maupun admin) melewatinya — zip ini wajib
 * disimpan pemanggil SEBELUM diolah. Isian = isian peramban (ditangkap 1 Des 2026). Jawaban: byte zip, atau null bila Dome menjawab
 * "No invoice found" (tidak ada invoice baru).
 */
export async function eksporInvoiceDome(dari: string, sampai: string, opsi: Opsi = {}): Promise<Uint8Array | null> {
    if (!TANGGAL.test(dari) || !TANGGAL.test(sampai)) throw new GalatDome("Tanggal ekspor harus YYYY-MM-DD", 400);
    return laluKeluar(opsi, async () => {
        await bacaDome("/administrationSales/invoiceExportForm", opsi); // login + sesi siap
        const akun = (opsi.akun ?? await akunDome())!;
        const isian = new URLSearchParams([
            ["system_type", "master_DDIF_params_invoice.yml"], ["date_type", "invoice"],
            ["date_type_start_date", tglDome(dari)], ["date_type_end_date", tglDome(sampai)],
            ["start_invoice_number", ""], ["end_invoice_number", ""], ["start_new_period_month", "1"],
            ["start_new_period_year", sampai.slice(0, 4)], ["principal_id", "1"], ["ignore_unfulfilled_sales_order_items", "1"],
            ["unit_of_measurements", "1"], ["option", "1"], ["generate_both_export", "Export Invoices and Invoice Items"],
        ]);
        const jawab = await mintaDomeMentah("/administrationSales/invoiceExport", akun, opsi.toples ?? TOPLES, opsi, isian);
        if (/zip|force-download|octet-stream/i.test(jawab.jenis)) return jawab.isi;
        if (/No invoice found/i.test(jawab.teks)) return null;
        if (FORM_MASUK.test(jawab.teks)) throw new GalatDome("Sesi Dome habis di tengah ekspor invoice; dicoba lagi putaran berikutnya");
        throw new GalatDome(`Dome tidak memberi berkas Ekspor invoice (jawaban ${jawab.jenis || "tanpa jenis"}, ${jawab.isi.length} byte)`);
    });
}

const TANGGAL = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Seluruh baris satu laporan untuk rentang tanggal SO, semua halaman.
 *
 * Gagal tertutup di tiga tempat, karena baris yang hilang diam-diam berarti SO yang kurang isi:
 *   - halaman yang bukan halaman laporan (login, galat server) ditolak, tidak dibaca sebagai "kosong";
 *   - jumlah baris terkumpul WAJIB sama dengan `total_records` yang disebut Dome;
 *   - laporan yang lebih panjang dari `maksHalaman` ditolak utuh, tidak dipotong.
 *
 * ponytail: halaman diambil berurutan, 15 baris per permintaan (satu hari Heinz ±550 baris = 37 permintaan).
 * Ukuran halaman Dome tidak terbukti bisa diubah. Naikkan ke paralel terbatas hanya kalau terbukti terlalu lambat.
 */
export async function tarikLaporan(minta: PermintaanLaporan, opsi: Opsi = {}): Promise<TabelDome> {
    return laluKeluar(opsi, () => tarikSemuaHalaman(minta, opsi));
}

async function tarikSemuaHalaman(minta: PermintaanLaporan, opsi: Opsi): Promise<TabelDome> {
    if (!TANGGAL.test(minta.dari) || !TANGGAL.test(minta.sampai) || minta.dari > minta.sampai) {
        throw new GalatDome("Rentang tanggal tidak valid (YYYY-MM-DD, dari ≤ sampai)", 400);
    }
    const kunci: [string, string][] = [
        ["sales_start_date", minta.dari], ["sales_end_date", minta.sampai], ["principal_id", "All"],
        ["id", String(minta.id)], ["category", minta.kategori], ["display_result", "1"],
    ];
    const pertama = await bacaDome(`/reports/reportView?${new URLSearchParams([...kunci, ["execute", "View"]])}`, opsi);
    if (!/id="reportList"/.test(pertama)) throw new GalatDome("Jawaban Dome bukan halaman laporan; penarikan dihentikan.");
    const hasil = bacaTabelLaporan(pertama);
    if (hasil.total === null || hasil.baris.length >= hasil.total) return hasil;
    if (!hasil.baris.length) throw new GalatDome(`Dome menyebut ${hasil.total} baris tetapi halaman pertama kosong; penarikan dihentikan.`);

    const halaman = Math.ceil(hasil.total / hasil.baris.length);
    const maks = opsi.maksHalaman ?? 400;
    if (halaman > maks) {
        throw new GalatDome(`Laporan Dome ${hasil.total} baris (${halaman} halaman), melebihi batas ${maks} halaman; persempit rentang tanggal.`, 413);
    }
    const jalur = kunci.map(([nama, nilai]) => `${nama}/${encodeURIComponent(nilai)}`).join("/");
    for (let nomor = 2; nomor <= halaman; nomor += 1) {
        const lanjut = bacaTabelLaporan(await bacaDome(`/reports/reportListAjaxPager/${jalur}/total_records/${hasil.total}/ajax/1/page/${nomor}`, opsi));
        if (lanjut.kolom.join("|") !== hasil.kolom.join("|")) throw new GalatDome(`Kolom halaman ${nomor} laporan Dome berbeda dari halaman 1; penarikan dihentikan.`);
        hasil.baris.push(...lanjut.baris);
    }
    if (hasil.baris.length !== hasil.total) {
        throw new GalatDome(`Dome menyebut ${hasil.total} baris, terkumpul ${hasil.baris.length}; data berubah saat ditarik, ulangi penarikan.`);
    }
    return hasil;
}

/** SLS0026 — SALES AMOUNT (SLS ORD ONLY) WITH DETAILED TRANSACTION: satu baris per barang per SO. */
export const LAPORAN_SO = { id: 8, kategori: "sales" } as const;

export type BarisSoDome = { kodeProduk: string; namaProduk: string; qtyOrder: number; nilaiOrder: number; qtyKonfirmasi: number; nilaiKonfirmasi: number };
export type SoDome = {
    soNo: string; tanggal: string; status: string;
    kodeOutlet: string; namaOutlet: string; kodeSales: string; namaSales: string;
    nilaiOrder: number; baris: BarisSoDome[];
};

const KOLOM_SO = ["So date", "So number", "So status", "Retailer code", "Business name", "Sr code", "Sr name",
    "Principal stock keeping unit", "Description", "Order quantity", "Order amt", "Confirmed quantity", "Confirmed amt"] as const;

/** Dome menulis angka dengan titik desimal tanpa pemisah ribuan ("343456.533"). Selain itu = galat, bukan nol. */
function angka(nilai: string, kolom: string, soNo: string): number {
    const hasil = nilai === "" ? 0 : Number(nilai);
    if (!Number.isFinite(hasil)) throw new GalatDome(`SO ${soNo}: kolom ${kolom} berisi "${nilai.slice(0, 20)}", bukan angka; penarikan dihentikan.`);
    return hasil;
}

/**
 * Baris laporan SLS0026 -> daftar SO. Angkanya APA ADANYA dari Dome (nilai sudah termasuk pajak, satuan
 * terkecil); belum ada aturan satuan/harga/diskon di sini, jadi hasilnya belum boleh dijadikan faktur.
 */
export function ringkasSo(tabel: TabelDome): SoDome[] {
    if (!tabel.baris.length) return [];
    const hilang = KOLOM_SO.filter((nama) => !tabel.kolom.includes(nama));
    if (hilang.length) throw new GalatDome(`Kolom ${hilang.join(", ")} tidak ada di laporan Dome; tata letaknya berubah, penarikan dihentikan.`);
    const so = new Map<string, SoDome>();
    for (const baris of tabel.baris) {
        const soNo = baris["So number"];
        if (!soNo) throw new GalatDome("Ada baris laporan Dome tanpa nomor SO; penarikan dihentikan.");
        let satu = so.get(soNo);
        if (!satu) {
            satu = {
                soNo, tanggal: baris["So date"], status: baris["So status"],
                kodeOutlet: baris["Retailer code"], namaOutlet: baris["Business name"],
                kodeSales: baris["Sr code"], namaSales: baris["Sr name"], nilaiOrder: 0, baris: [],
            };
            so.set(soNo, satu);
        }
        const nilaiOrder = angka(baris["Order amt"], "Order amt", soNo);
        satu.nilaiOrder += nilaiOrder;
        satu.baris.push({
            kodeProduk: baris["Principal stock keeping unit"], namaProduk: baris.Description,
            qtyOrder: angka(baris["Order quantity"], "Order quantity", soNo), nilaiOrder,
            qtyKonfirmasi: angka(baris["Confirmed quantity"], "Confirmed quantity", soNo),
            nilaiKonfirmasi: angka(baris["Confirmed amt"], "Confirmed amt", soNo),
        });
    }
    return [...so.values()];
}

const unik = (pola: RegExp) => (form: string) => new Set([...form.matchAll(pola)].map((cocok) => cocok[1])).size;

/** Nomor dokumen Dome: "SO-240406-HH" (handheld) DAN "SO-240559" tanpa akhiran (ditemukan uji 3 Des 2026); TO-… sama bentuknya. */
export const NO_SO = String.raw`[A-Z]{2}-\d+(?:-[A-Z]+)?`;

/** Isian tombol Refresh layar Buat load plan (peramban, 1 Des 2026). Tanpa POST ini layarnya selalu kosong. */
export const REFRESH_LOADPLAN = () => new URLSearchParams({ principal_id: "1", sales_representative: "-1", transaction_type: "-1",
    base_url: "https://dome651.sites.lcalink.com/dome651.php/", refresh: "Refresh" });

/**
 * Delapan layar antrean, urut alur admin (docs/ROBOT_HEINZ_DOME.md). `form` = tujuan form TULIS di layar itu — untuk menemukan
 * form-nya dan menghitung isinya. Hitungan = jumlah dokumen (SO/LP/pick slip/pick list) unik yang menunggu, menurut nama isian
 * yang dibaca dari layar sungguhan 1 Des 2026; satu sumber dengan lib/dome651-proses yang mengerjakannya.
 */
export const LANGKAH = [
    { kode: "kredit", judul: "Cek kredit", form: "creditCheckUpdate", hitung: unik(/name=["']sales_orders\[([^\]]+)\]["']/g),
        jalur: "/accountsApproval/creditCheckView?company_principal=1_1&filter_option=-1&sales_representative=-1&Refresh=Refresh" },
    { kode: "alokasi", judul: "Alokasi SO", form: "allocateSO", hitung: unik(new RegExp(String.raw`<td>\s*(${NO_SO})\b`, "g")),
        jalur: "/administrationSales/soAllocate?company_principal=1_1&gotprinc=Refresh" },
    { kode: "approve", judul: "Approve SO", form: "approveSO", hitung: unik(/name=["']sales_orders\[(\d+)\]["']/g),
        jalur: "/administrationSales/soApprove?company_principal=1_1&sales_representative=-1&transaction_type=-1&retailer_status=&refresh=Refresh" },
    { kode: "loadplan", judul: "Buat load plan", form: "outLoadplan", hitung: unik(/name=["']salesOrderDeliveryMethods\[(\d+)\]/g),
        jalur: BACA_POST, refresh: true },
    { kode: "picklist", judul: "Buat pick list", form: "pickReleaseLP", hitung: unik(/name=["']loadPlans\[(\d+)\]["']/g),
        jalur: "/warehouseOutbound/outPickrelease?principal_id=1&Refresh=Refresh" },
    { kode: "pickslip", judul: "Konfirmasi pick slip", form: "confirmPickSlip", hitung: unik(/name=["']pickSlipIds\[\]["'][^>]*value=["'](\d+)/g),
        jalur: "/warehouseOutbound/outPicking" },
    { kode: "picklist-ok", judul: "Konfirmasi pick list", form: "confirmPickList", hitung: unik(/name=["']pickListId\[\]["'][^>]*value=["'](\d+)/g),
        jalur: "/warehouseOutbound/outPickingConfirm" },
    { kode: "despatch", judul: "Despatch load plan", form: "despatchLP", hitung: unik(/name=["']loadPlans\[\]["'][^>]*value=["'](\d+)/g),
        jalur: "/warehouseOutbound/outDespatch?principal_id=1&refresh=Refresh" },
] as const;

/** Form yang `action`-nya berakhir di `tujuan` (mis. "approveSO"), utuh sampai </form>; null bila tidak ada di halaman. */
export const cariForm = (html: string, tujuan: string) =>
    new RegExp(String.raw`<form\b[^>]*action=["'][^"']*/${tujuan}["'][^>]*>[\s\S]*?</form>`, "i").exec(html)?.[0] ?? null;

export type LangkahDome = { kode: string; judul: string; menunggu: number | null; contoh?: string; galat?: string };
/** `berhenti` = sebab putaran berhenti sebelum langkah terakhir (akun, login, Dome tak terjangkau); langkah sesudahnya TIDAK dijalankan. */
export type PantauanDome = { waktu: string; langkah: LangkahDome[]; berhenti?: string };
const MAKS_CONTOH = 3;

/** Halaman utuh disimpan saat ada antrean, paling banyak MAKS_CONTOH per langkah — bahan membangun langkah tulisnya. */
async function simpanContoh(kode: string, waktu: string, html: string) {
    const folder = path.join(DIR, "contoh");
    await mkdir(folder, { recursive: true });
    if ((await readdir(folder)).filter((nama) => nama.startsWith(`${kode}_`)).length >= MAKS_CONTOH) return undefined;
    const nama = `${kode}_${waktu.replace(/[:.]/g, "")}.html`;
    await writeFile(path.join(folder, nama), html.slice(0, 5_000_000));
    return nama;
}

/**
 * Satu putaran mode baca: buka delapan layar, hitung yang menunggu, simpan potretnya. Tidak menekan apa pun di Dome.
 * Login ditolak / Dome tak terjangkau menghentikan putaran (tujuh layar sisanya pasti gagal sama), layar yang tata letaknya
 * berubah dicatat galat tanpa menghentikan yang lain.
 */
export async function pantauDome(opsi: Opsi & { simpan?: boolean } = {}): Promise<PantauanDome> {
    const waktu = new Date().toISOString();
    const simpan = opsi.simpan !== false;
    const langkah: LangkahDome[] = [];
    let berhenti: string | undefined;
    await laluKeluar(opsi, async () => {
        for (const satu of LANGKAH) {
            const dasar = { kode: satu.kode, judul: satu.judul };
            try {
                const html = await bacaDome(satu.jalur, opsi, "refresh" in satu ? REFRESH_LOADPLAN() : undefined);
                const form = cariForm(html, satu.form);
                if (!form) {
                    langkah.push({ ...dasar, menunggu: null, galat: `Form ${satu.form} tidak ada di layar; tata letak Dome berubah atau bukan halaman Dome` });
                    continue;
                }
                const menunggu = satu.hitung(form);
                const contoh = menunggu > 0 && simpan ? await simpanContoh(satu.kode, waktu, html) : undefined;
                langkah.push({ ...dasar, menunggu, ...(contoh ? { contoh } : {}) });
            } catch (galat) {
                if (!(galat instanceof GalatDome)) throw galat;
                langkah.push({ ...dasar, menunggu: null, galat: galat.message });
                if (galat.status === 503 || /menolak login|tidak dapat dihubungi|sedang dipakai/.test(galat.message)) { berhenti = galat.message; break; }
            }
        }
    });
    const hasil: PantauanDome = { waktu, langkah, ...(berhenti ? { berhenti } : {}) };
    if (simpan) {
        await mkdir(DIR, { recursive: true });
        await writeFile(path.join(DIR, "terakhir.json"), JSON.stringify(hasil));
        // ponytail: satu baris per putaran tanpa rotasi (±90 baris/hari ≈ 10 MB/tahun); rotasi bulanan bila dipakai bertahun-tahun.
        const ringkas = Object.fromEntries(langkah.map((satu) => [satu.kode, satu.menunggu]));
        await appendFile(path.join(DIR, "riwayat.jsonl"), `${JSON.stringify({ waktu, ...ringkas, ...(berhenti ? { berhenti } : {}) })}\n`);
    }
    return hasil;
}

/** Untuk layar Robot Heinz: akun (tanpa password), potret terakhir, 30 putaran terakhir, halaman contoh yang sudah tertangkap. */
export async function bacaPantauan() {
    const riwayat = (await readFile(path.join(DIR, "riwayat.jsonl"), "utf8").catch(() => "")).trim().split("\n").filter(Boolean)
        .slice(-30).reverse().map((baris) => { try { return JSON.parse(baris) as Record<string, string | number | null>; } catch { return null; } })
        .filter(Boolean);
    return {
        akun: await infoAkunDome(),
        terakhir: await bacaJson<PantauanDome>("terakhir.json"),
        riwayat,
        contoh: (await readdir(path.join(DIR, "contoh")).catch(() => [] as string[])).sort(),
        langkah: LANGKAH.map(({ kode, judul }) => ({ kode, judul })),
    };
}
