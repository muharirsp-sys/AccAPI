#!/usr/bin/env node
/*
 * Tujuan: Robot laptop owner — unggah laporan penjualan Unitama Sari Mas (bulan berjalan s.d. hari ini; putaran sebelum 19.00 =
 *   s.d. kemarin) ke lapdis.unitamasarimas.com.
 *   Lapdis menolak unggahan tanpa sertifikat klien TLS (CA "USM Distributor Client CA"); sertifikat itu terpasang di Windows laptop
 *   owner (kunci tidak bisa diekspor), jadi langkah unggah dijalankan di sini lewat curl.exe Windows, data disusun server dari Accurate.
 * Caller: Penjadwal Tugas Windows "AccAPI\Lapdis Unitama" (19.30/20.30/21.30 WITA; 08.00/10.00 untuk laporan semalam yang gagal) dan "Kirim Unitama manual.cmd".
 * Dependensi: Node 22 (tanpa paket), curl.exe Windows (Schannel), GET/POST https://web-super.online/api/laporan-harian/unitama
 *   (Bearer tokenRobot). Konfigurasi: config.json di folder ini
 *   { server, tokenRobot, lapdis: { email, password }, sertifikat: { windows: "CurrentUser\MY\<thumbprint>" } }.
 * Pakai: node unitama.mjs [--kirim] [--tanggal YYYY-MM-DD] [--paksa]
 *   tanpa --kirim = uji kering: ambil Excel, login lapdis, cek header, TIDAK mengunggah.
 *   --paksa = unggah walau closing akhir bulan / tanggal itu sudah pernah terkirim.
 * Main Functions: putaran, tungguJaringan (gagal menyambung diulang, total 10 menit; unggahan tidak pernah), pantauStatus, lapor.
 * Side Effects: unggah laporan ke lapdis (hanya dengan --kirim); tulis arsip/, status/, robot.log di folder ini; lapor ke server, termasuk
 *   perubahan status laporan kiriman robot di lapdis (On Checking -> Accepted / Need Revise; status/lapdis.json).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const LAPDIS = "https://lapdis.unitamasarimas.com";
const arg = (n) => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1] ?? ""; };
const ada = (n) => process.argv.includes(n);
const KIRIM = ada("--kirim"), PAKSA = ada("--paksa");
const hariWita = (geser = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date(Date.now() + geser * 86_400_000));
// h23 + % 24: sebagian ICU mencetak tengah malam sebagai "24" dengan hour12:false, yang akan terbaca "sudah malam" (hari ini).
const jamWita = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Makassar", hour: "2-digit", hourCycle: "h23" }).format(new Date())) % 24;
// Owner 3 Des 2026: kirim malam seperti ABCPI/Marketama — jadwal 19.30 (ulang 20.30/21.30) membawa data 1 s.d. HARI INI. Putaran
// sebelum 19.00 = mengejar jadwal malam yang terlewat (laptop mati; Penjadwal Tugas StartWhenAvailable) -> laporan KEMARIN, bukan
// data separuh hari yang akan menandai hari ini "terkirim" dan membuat kiriman malamnya dilewati.
const tanggal = arg("--tanggal") || hariWita(jamWita >= 19 ? 0 : -1);
if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) { console.error(`Tanggal tidak sah: ${tanggal} (pakai YYYY-MM-DD)`); process.exit(1); }
const log = (pesan) => { const baris = `${new Date().toISOString()} ${tanggal} ${pesan}`; console.log(baris); appendFileSync(path.join(DIR, "robot.log"), `${baris}\n`); };

// Pesan JSON.parse memuat potongan isi berkas (kata sandi) — jangan dicetak.
let cfg;
try { cfg = JSON.parse(readFileSync(path.join(DIR, "config.json"), "utf8")); } catch { log("config.json tidak terbaca atau bukan JSON sah (cek tanda kutip/koma)"); process.exit(1); }
const hasil = { tanggal, sumber: KIRIM ? (PAKSA ? "laptop-manual" : "laptop") : "laptop-uji", status: "gagal", galat: [], peringatan: [] };

// ---------- tunggu jaringan ----------
// Laptop sering belum/tidak tersambung saat jadwal tiba (baru menyala, Wi-Fi/DNS putus sebentar: 14, 16, 17 Des 2026). Gagal MENYAMBUNG
// dicoba lagi tiap 30 detik, total 10 menit menunggu per putaran (menyusun akhir bulan ±10 menit; tugas Windows dihentikan paksa
// sesudah 45 menit tanpa sempat melapor). Hanya membungkus pengambilan Excel dan login; unggahan (POST /admin/laporan) tidak pernah
// diulang di sini karena bisa sudah diterima lapdis.
// Penolakan dari server/lapdis sendiri bukan gangguan jaringan, apa pun isi pesannya.
const takTersambung = (e) => !/^(Server menolak|Login lapdis ditolak)/.test(e?.message ?? "") && /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|ETIMEDOUT|curl: \([67]\)|curl: \(28\) (Failed to connect|Connection timed out|Resolving timed out)/
    .test(`${e?.code ?? ""} ${e?.message ?? e}`);
let sisaTunggu = 10 * 60_000;
async function tungguJaringan(kerja) {
    for (let coba = 1; ; coba++) {
        const mulai = Date.now();
        try { return await kerja(); } catch (e) {
            if (!takTersambung(e) || sisaTunggu <= 0) throw e;
            if (coba === 1) log(`belum tersambung (${e.message || e.code}); dicoba lagi tiap 30 detik, paling lama 10 menit`);
            await new Promise((r) => setTimeout(r, 30_000));
            sisaTunggu -= Date.now() - mulai;
        }
    }
}

// ---------- server AccAPI ----------
// node:https, bukan fetch: fetch (undici) memutus bila header jawaban belum datang dalam 5 menit, padahal menyusun akhir bulan
// (±1.400 detail.do pada 4 req/dtk) butuh ±6–10 menit sebelum server mulai menjawab (terbukti 3 Des 2026).
function keServer(metode, jalur, tubuh, batasMs) {
    return new Promise((selesai, gagal) => {
        const req = https.request(`${cfg.server}${jalur}`, { method: metode, timeout: batasMs, headers: { Authorization: `Bearer ${cfg.tokenRobot}`,
            ...(tubuh ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(tubuh) } : {}) } }, (res) => {
            const potong = [];
            res.on("data", (d) => potong.push(d));
            res.on("end", () => selesai({ status: res.statusCode, header: res.headers, isi: Buffer.concat(potong) }));
        });
        req.on("timeout", () => req.destroy(new Error(`server ${jalur.split("?")[0]}: tidak menjawab ${Math.round(batasMs / 60_000)} menit`)));
        req.on("error", gagal);
        req.end(tubuh);
    });
}

async function lapor(isi) {
    const res = await keServer("POST", "/api/laporan-harian/unitama", JSON.stringify(isi), 60_000).catch((e) => e);
    if (res instanceof Error || res.status !== 200) { log(`lapor ke server gagal: ${res instanceof Error ? res.message : `HTTP ${res.status}`}`); return false; }
    return true;
}

async function ambilExcel() {
    const res = await keServer("GET", `/api/laporan-harian/unitama?tanggal=${tanggal}`, undefined, 25 * 60_000);
    if (res.status !== 200) throw new Error(`Server menolak menyusun laporan (HTTP ${res.status}): ${res.isi.toString("utf8").slice(0, 300)}`);
    const galat = decodeURIComponent(String(res.header["x-unitama-galat"] ?? ""));
    return { buku: res.isi, baris: Number(res.header["x-unitama-baris"]), dpp: Number(res.header["x-unitama-dpp"]), galat: galat ? galat.split(" | ") : [] };
}

// ---------- lapdis (curl.exe Windows + sertifikat klien dari penyimpanan Windows + cookie Laravel) ----------
// Sertifikat USM terpasang di Windows (Personal) dengan kunci TIDAK bisa diekspor, jadi Node tidak bisa memakainya; curl.exe bawaan
// Windows (Schannel) memakainya langsung lewat --cert "CurrentUser\MY\<thumbprint>", sama seperti Chrome. Tanpa kata sandi .p12.
const CURL = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "curl.exe");
let tokenMasuk = "", kunci = null, toples = null; // toples = berkas cookie sesi lapdis, dihapus di akhir putaran

function minta(metode, jalur, { tubuh, jenis, ajax } = {}) {
    toples ??= path.join(DIR, "status", `kue-${process.pid}.txt`);
    const argumen = ["-sS", "--max-time", "180", "--cert", cfg.sertifikat.windows, "-b", toples, "-c", toples, "-X", metode,
        "-A", "AccAPI-robot-lapdis/1", "-H", `Accept: ${ajax ? "application/json" : "text/html"}`,
        ...(ajax ? ["-H", "X-Requested-With: XMLHttpRequest"] : []),
        // Isi (termasuk kata sandi login) lewat stdin, bukan argumen/berkas sementara.
        ...(tubuh ? ["-H", `Content-Type: ${jenis}`, "--data-binary", "@-"] : []),
        "-w", "%{stderr}\n@@%{http_code} %{redirect_url}", `${LAPDIS}${jalur}`];
    return new Promise((selesai, gagal) => {
        const p = spawn(CURL, argumen, { windowsHide: true });
        const keluar = [], salah = [];
        p.stdout.on("data", (d) => keluar.push(d));
        p.stderr.on("data", (d) => salah.push(d));
        p.on("error", gagal);
        p.on("close", (kode) => {
            const err = Buffer.concat(salah).toString("utf8");
            const m = err.match(/@@(\d{3}) ?(\S*)\s*$/);
            if (kode === 58) return gagal(new Error(`Sertifikat USM tidak ditemukan/terpakai di Windows (${cfg.sertifikat.windows})`));
            if (kode !== 0 || !m) return gagal(new Error(`lapdis ${jalur}: ${err.replace(/@@[\s\S]*$/, "").trim() || `curl keluar ${kode}`}`.slice(0, 300)));
            selesai({ status: Number(m[1]), lokasi: m[2], isi: Buffer.concat(keluar).toString("utf8") });
        });
        // curl bisa keluar sebelum stdin habis dibaca (koneksi/TLS putus saat unggah): EPIPE di sini tanpa penangan mematikan robot
        // sebelum sempat melapor. Galatnya diabaikan; kegagalan curl sendiri dilaporkan lewat "close" di atas.
        p.stdin.on("error", () => undefined);
        p.stdin.end(tubuh ?? undefined);
    });
}
const json = (r) => { try { return JSON.parse(r.isi); } catch { return null; } };
const teksPolos = (v) => String(v ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(); // status datatable lapdis berupa HTML
const csrf = (html) => html.match(/name="csrf-token" content="([^"]+)"/)?.[1] ?? "";
function multipart(token, nama, buku) {
    const batas = `----accapi${Date.now().toString(16)}`;
    const tubuh = Buffer.concat([
        Buffer.from(`--${batas}\r\nContent-Disposition: form-data; name="_token"\r\n\r\n${token}\r\n`),
        Buffer.from(`--${batas}\r\nContent-Disposition: form-data; name="file"; filename="${nama}"\r\nContent-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n`),
        buku, Buffer.from(`\r\n--${batas}--\r\n`)]);
    return { tubuh, jenis: `multipart/form-data; boundary=${batas}` };
}
const pesanLapdis = (r) => { const j = json(r); return j?.code === "client_cert_required" ? `sertifikat ditolak lapdis (${j.reason || j.message || "tanpa alasan"})` : j?.message || `HTTP ${r.status}`; };

async function masukLapdis() {
    const halaman = await minta("GET", "/login");
    const token = csrf(halaman.isi);
    if (!token) throw new Error(`Halaman login lapdis tidak terbaca (HTTP ${halaman.status})`);
    const isian = new URLSearchParams({ _token: token, email: cfg.lapdis.email, password: cfg.lapdis.password }).toString();
    const r = await minta("POST", "/login", { tubuh: Buffer.from(isian), jenis: "application/x-www-form-urlencoded", ajax: true });
    const cek = await minta("GET", "/admin/laporan");
    if (cek.status !== 200 || !csrf(cek.isi) || /id="formLogin"/.test(cek.isi)) throw new Error(`Login lapdis ditolak: ${pesanLapdis(r)}`);
    tokenMasuk = csrf(cek.isi);
    return tokenMasuk;
}

/** n laporan terakhir akun ini di daftar lapdis (urutan bawaan datatable: lama → baru). */
async function daftarLapdis(n) {
    const awal = json(await minta("GET", "/admin/laporan/distributor?draw=1&start=0&length=1&status=", { ajax: true }));
    const total = Number(awal?.recordsTotal ?? 0);
    const j = json(await minta("GET", `/admin/laporan/distributor?draw=2&start=${Math.max(0, total - n)}&length=${n}&status=`, { ajax: true }));
    return j?.data ?? [];
}
const laporanTerakhir = async () => (await daftarLapdis(5)).reduce((a, b) => (!a || b.id > a.id ? b : a), null);

// ---------- pantau status laporan sesudah unggah ----------
// USM memeriksa laporan sesudah diunggah: On Checking -> Accepted / Need Revise, bisa berjam-jam/berhari kemudian. Owner (3 Des 2026):
// "apa pun hasilnya tetap dilaporkan" -> tiap putaran --kirim membandingkan status laporan kiriman robot dengan catatan terakhir
// (status/lapdis.json) dan melaporkan setiap perubahan; dipantau sampai Accepted atau 45 hari.
const berkasPantau = path.join(DIR, "status", "lapdis.json");
const bacaPantau = () => (existsSync(berkasPantau) ? JSON.parse(readFileSync(berkasPantau, "utf8")) : {});
/** Ubah satu catatan pantau; galat berkas tidak boleh membatalkan putaran yang sudah berhasil mengunggah (cukup peringatan). */
function simpanPantau(id, isi) {
    try {
        const pantau = bacaPantau();
        pantau[id] = { ...pantau[id], ...isi };
        writeFileSync(berkasPantau, JSON.stringify(pantau, null, 1));
    } catch (e) {
        hasil.peringatan.push(`Catatan pantau status/lapdis.json gagal ditulis (laporan #${id} tidak dipantau): ${e instanceof Error ? e.message : e}`);
    }
}
const catatPantau = (laporan, tgl) => simpanPantau(laporan.id, { tanggal: tgl, status: teksPolos(laporan.status), sejak: new Date().toISOString() });
const JENIS_STATUS = { Accepted: "diterima", "Need Revise": "revisi" }; // selain itu (On Checking, dst.) = "diperiksa"
async function pantauStatus() {
    const pantau = bacaPantau(), batas = new Date(Date.now() - 45 * 86_400_000).toISOString();
    const terbuka = Object.entries(pantau).filter(([, v]) => v.status !== "Accepted" && v.sejak >= batas);
    if (!terbuka.length) return [];
    if (!tokenMasuk) await masukLapdis(); // tanpa menunggu jaringan: hasil putaran harus segera dilaporkan, pantau diulang putaran berikutnya
    const daftar = await daftarLapdis(30), perubahan = [];
    for (const [id, v] of terbuka) {
        const r = daftar.find((x) => String(x.id) === id);
        const sekarang = r ? teksPolos(r.status) : "";
        if (!r || sekarang === v.status) continue;
        // Komentar pemeriksa USM: riwayat terbaru yang berkomentar.
        const h = [...(r.report_histories ?? [])].sort((a, b) => b.id - a.id);
        const komentar = h.find((x) => x.comment)?.comment;
        // Catatan baru diperbarui SESUDAH server menerima laporannya (lihat penutup): lapor gagal = diulang putaran berikutnya.
        perubahan.push({ id, statusBaru: sekarang, isi: { tanggal: v.tanggal, sumber: "laptop-pantau", status: JENIS_STATUS[sekarang] ?? "diperiksa",
            galat: [], peringatan: [], dpp: h[0]?.sum_dpp ? Math.round(Number(h[0].sum_dpp)) : undefined,
            portal: `laporan #${id}: ${v.status} -> ${sekarang}${komentar ? ` · komentar USM: ${komentar}` : ""}${r.report_histories_count ? ` · revisi ke-${r.report_histories_count}` : ""}` } });
    }
    return perubahan;
}

// ---------- satu putaran ----------
async function putaran() {
    mkdirSync(path.join(DIR, "status"), { recursive: true });
    // Satu putaran per tanggal (jadwal vs "Kirim manual" bersamaan); kunci basi > 40 menit dianggap sisa putaran yang mati.
    // Status dibaca SESUDAH kunci didapat, agar "terkirim" dari putaran lain pasti terlihat.
    kunci = path.join(DIR, "status", `${tanggal}.lock`);
    if (existsSync(kunci) && Date.now() - statSync(kunci).mtimeMs < 40 * 60_000) { kunci = null; hasil.status = "dilewati"; hasil.portal = "putaran lain untuk tanggal ini sedang berjalan"; return; }
    writeFileSync(kunci, String(process.pid));
    const berkasStatus = path.join(DIR, "status", `${tanggal}.json`);
    const status = existsSync(berkasStatus) ? JSON.parse(readFileSync(berkasStatus, "utf8")) : {};
    const simpan = () => writeFileSync(berkasStatus, JSON.stringify(status, null, 1));
    const akhirBulan = new Date(`${tanggal}T00:00:00Z`).getUTCDate() === new Date(Date.UTC(+tanggal.slice(0, 4), +tanggal.slice(5, 7), 0)).getUTCDate();
    if (KIRIM && !PAKSA && status.terkirim) { hasil.status = "dilewati"; hasil.portal = `sudah terkirim ${status.terkirim}`; return; }
    if (KIRIM && !PAKSA && akhirBulan) {
        // Owner (ABCPI/Enigma 26–31 Okt 2026): closing akhir bulan tidak dikirim otomatis; admin periksa dulu lalu kirim manual.
        if (status.ditahan) { hasil.status = "dilewati"; hasil.portal = "closing sudah ditahan"; return; }
        hasil.status = "ditahan"; status.ditahan = new Date().toISOString(); simpan(); return;
    }

    const lap = await tungguJaringan(ambilExcel);
    hasil.baris = { sales: lap.baris }; hasil.dpp = lap.dpp;
    const nama = `Laporan Unitama Sari Mas ${tanggal.split("-").reverse().join("-")}.xlsx`;
    mkdirSync(path.join(DIR, "arsip", tanggal.slice(0, 7)), { recursive: true });
    writeFileSync(path.join(DIR, "arsip", tanggal.slice(0, 7), nama), lap.buku);
    if (lap.galat.length) { hasil.galat.push(...lap.galat); throw new Error("Data Accurate belum lengkap. Tidak diunggah"); }
    if (!lap.baris) { hasil.status = "dilewati"; hasil.peringatan.push("Belum ada faktur/retur Unitama bulan ini. Tidak diunggah"); return; }

    const token = await tungguJaringan(masukLapdis);
    const { tubuh, jenis } = multipart(token, nama, lap.buku);
    const cek = await minta("POST", "/admin/laporan/check-headers", { tubuh, jenis, ajax: true });
    const c = json(cek)?.data;
    if (cek.status !== 200 || !c) throw new Error(`Cek header lapdis gagal: ${pesanLapdis(cek)}`);
    if (c.locked) throw new Error(`Bulan ${c.locked_period ?? ""} sudah dikunci SDA di lapdis; laporan tidak bisa dikirim`);
    if (c.multi_month) throw new Error(`Berkas berisi beberapa bulan (${(c.months ?? []).join(", ")})`);
    if (c.match === false) throw new Error(`Header tidak sesuai template lapdis. Hilang: ${(c.missing ?? []).join(", ") || "-"}; tambahan: ${(c.extra ?? []).join(", ") || "-"}`);
    if (!KIRIM) { hasil.status = "uji"; hasil.portal = "uji kering: login + cek header lapdis lulus, tidak diunggah"; return; }

    const sebelum = await laporanTerakhir();
    // Unggahan lalu tidak pasti (jawaban hilang/putus): jangan unggah lagi kecuali laporan memang belum muncul dan admin memaksa.
    if (status.mencoba && !status.terkirim && !PAKSA) {
        const waktu = sebelum?.report_histories?.[0]?.created_at ?? sebelum?.updated_at ?? "";
        // Diakui hanya bila sesudah percobaan DAN omsetnya sama dengan susunan ini (bukan unggahan manual orang lain di sela itu).
        const omsetSama = Math.abs(Math.round(Number(sebelum?.report_histories?.[0]?.sum_dpp)) - lap.dpp) <= 1;
        if (waktu >= status.mencoba && omsetSama) {
            status.terkirim = waktu; simpan();
            hasil.status = "terkirim"; hasil.portal = `unggahan ${status.mencoba} ternyata sudah masuk: laporan #${sebelum.id} ${teksPolos(sebelum.status)}`;
            catatPantau(sebelum, tanggal);
            return;
        }
        throw new Error(`Unggahan ${status.mencoba} tidak pasti dan belum tampil di lapdis. Cek menu Laporan; bila memang belum masuk, kirim ulang lewat "Kirim Unitama manual"`);
    }
    status.mencoba = new Date().toISOString(); simpan();
    const naik = await minta("POST", "/admin/laporan", { tubuh, jenis, ajax: true });
    if (naik.status !== 200) throw new Error(`Unggah lapdis ditolak: ${pesanLapdis(naik)}`);
    status.terkirim = new Date().toISOString(); simpan();
    hasil.status = "terkirim";
    hasil.portal = `lapdis: ${json(naik)?.message ?? "diterima"}`;
    // Bukti: laporan baru muncul dengan jumlah DPP yang sama (impor lapdis berjalan di antrean; tunggu sampai 2 menit).
    for (let i = 0; i < 8; i++) {
        await new Promise((r) => setTimeout(r, 15_000));
        const baru = await laporanTerakhir().catch(() => null);
        const h = baru?.report_histories?.[0];
        if (baru && baru.id !== sebelum?.id && h?.sum_dpp) {
            const selisih = Math.round(Number(h.sum_dpp)) - lap.dpp;
            hasil.portal += ` · laporan #${baru.id} ${teksPolos(baru.status)}, ${h.total_row} baris, omset Rp ${Math.round(Number(h.sum_dpp)).toLocaleString("id-ID")}`;
            if (Math.abs(selisih) > 1) hasil.peringatan.push(`Omset lapdis beda Rp ${selisih.toLocaleString("id-ID")} dari susunan server`);
            catatPantau(baru, tanggal);
            return;
        }
    }
    hasil.peringatan.push("Laporan belum tampil di daftar lapdis sesudah 2 menit; cek manual di menu Laporan");
}

let perubahan = [];
try {
    await putaran();
} catch (e) {
    hasil.status = "gagal";
    hasil.galat.push(e instanceof Error ? e.message : String(e));
} finally {
    if (KIRIM) perubahan = await pantauStatus().catch((e) => { hasil.peringatan.push(`Pantau status lapdis gagal: ${e instanceof Error ? e.message : e}`); return []; });
    if (tokenMasuk) await minta("POST", "/logout", { tubuh: Buffer.from(`_token=${encodeURIComponent(tokenMasuk)}`), jenis: "application/x-www-form-urlencoded" }).catch(() => undefined);
    log(`${hasil.status} ${hasil.portal ?? ""} ${hasil.galat.join(" | ")} ${hasil.peringatan.join(" | ")}`.trim());
    await lapor(hasil);
    for (const p of perubahan) {
        log(`${p.isi.status} (tanggal ${p.isi.tanggal}) ${p.isi.portal}`);
        if (await lapor(p.isi)) simpanPantau(p.id, { status: p.statusBaru });
    }
    if (toples) rmSync(toples, { force: true });
    if (kunci) rmSync(kunci, { force: true });
}
process.exitCode = hasil.status === "gagal" ? 1 : 0;
