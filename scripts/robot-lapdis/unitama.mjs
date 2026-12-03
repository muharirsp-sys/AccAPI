#!/usr/bin/env node
/*
 * Tujuan: Robot laptop owner — unggah laporan penjualan Unitama Sari Mas (bulan berjalan s.d. kemarin) ke lapdis.unitamasarimas.com.
 *   Lapdis menolak unggahan tanpa sertifikat klien TLS (CA "USM Distributor Client CA"); sertifikat .p12 itu sementara hanya ada di
 *   laptop owner, jadi langkah unggah dijalankan di sini, sedangkan data disusun server dari Accurate.
 * Caller: Penjadwal Tugas Windows "AccAPI\Lapdis Unitama" (07.00/09.00/11.00 WITA) dan "Kirim Unitama manual.cmd".
 * Dependensi: Node 22 (tanpa paket), GET/POST https://web-super.online/api/laporan-harian/unitama (Bearer tokenRobot).
 *   Konfigurasi: config.json di folder ini { server, tokenRobot, lapdis: { email, password }, sertifikat: { berkas, password } }.
 * Pakai: node unitama.mjs [--kirim] [--tanggal YYYY-MM-DD] [--paksa]
 *   tanpa --kirim = uji kering: ambil Excel, login lapdis, cek header, TIDAK mengunggah.
 *   --paksa = unggah walau closing akhir bulan / tanggal itu sudah pernah terkirim.
 * Side Effects: unggah laporan ke lapdis (hanya dengan --kirim); tulis arsip/, status/, robot.log di folder ini; lapor ke server.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const LAPDIS = "https://lapdis.unitamasarimas.com";
const arg = (n) => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1] ?? ""; };
const ada = (n) => process.argv.includes(n);
const KIRIM = ada("--kirim"), PAKSA = ada("--paksa");
const hariWita = (geser = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date(Date.now() + geser * 86_400_000));
const tanggal = arg("--tanggal") || hariWita(-1);
if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) { console.error(`Tanggal tidak sah: ${tanggal} (pakai YYYY-MM-DD)`); process.exit(1); }
const log = (pesan) => { const baris = `${new Date().toISOString()} ${tanggal} ${pesan}`; console.log(baris); appendFileSync(path.join(DIR, "robot.log"), `${baris}\n`); };

// Pesan JSON.parse memuat potongan isi berkas (kata sandi) — jangan dicetak.
let cfg;
try { cfg = JSON.parse(readFileSync(path.join(DIR, "config.json"), "utf8")); } catch { log("config.json tidak terbaca atau bukan JSON sah (cek tanda kutip/koma)"); process.exit(1); }
const hasil = { tanggal, sumber: KIRIM ? (PAKSA ? "laptop-manual" : "laptop") : "laptop-uji", status: "gagal", galat: [], peringatan: [] };

// ---------- server AccAPI ----------
async function lapor() {
    const res = await fetch(`${cfg.server}/api/laporan-harian/unitama`, { method: "POST", signal: AbortSignal.timeout(60_000),
        headers: { Authorization: `Bearer ${cfg.tokenRobot}`, "Content-Type": "application/json" }, body: JSON.stringify(hasil) }).catch((e) => e);
    if (res instanceof Error || !res.ok) log(`lapor ke server gagal: ${res instanceof Error ? res.message : `HTTP ${res.status}`}`);
}

async function ambilExcel() {
    const res = await fetch(`${cfg.server}/api/laporan-harian/unitama?tanggal=${tanggal}`, { headers: { Authorization: `Bearer ${cfg.tokenRobot}` },
        signal: AbortSignal.timeout(25 * 60_000) });
    if (!res.ok) throw new Error(`Server menolak menyusun laporan (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`);
    const galat = decodeURIComponent(res.headers.get("x-unitama-galat") ?? "");
    return { buku: Buffer.from(await res.arrayBuffer()), baris: Number(res.headers.get("x-unitama-baris")), dpp: Number(res.headers.get("x-unitama-dpp")),
        galat: galat ? galat.split(" | ") : [] };
}

// ---------- lapdis (HTTPS + sertifikat klien + cookie Laravel) ----------
let agen = null, tokenMasuk = "", kunci = null; // agen dibuat saat dipakai: berkas .p12 hilang = galat yang dilaporkan, bukan crash diam
const kue = new Map();

function minta(metode, jalur, { tubuh, jenis, ajax } = {}) {
    agen ??= new https.Agent({ pfx: readFileSync(cfg.sertifikat.berkas), passphrase: cfg.sertifikat.password, keepAlive: true });
    return new Promise((selesai, gagal) => {
        const req = https.request(`${LAPDIS}${jalur}`, { method: metode, agent: agen, timeout: 180_000, headers: {
            Cookie: [...kue].map(([k, v]) => `${k}=${v}`).join("; "), "User-Agent": "AccAPI-robot-lapdis/1",
            Accept: ajax ? "application/json" : "text/html", ...(ajax ? { "X-Requested-With": "XMLHttpRequest" } : {}),
            ...(tubuh ? { "Content-Type": jenis, "Content-Length": tubuh.length } : {}),
        } }, (res) => {
            for (const c of res.headers["set-cookie"] ?? []) { const [kv] = c.split(";"); const i = kv.indexOf("="); kue.set(kv.slice(0, i), kv.slice(i + 1)); }
            const potong = [];
            res.on("data", (d) => potong.push(d));
            res.on("end", () => selesai({ status: res.statusCode, lokasi: res.headers.location ?? "", isi: Buffer.concat(potong).toString("utf8") }));
        });
        req.on("timeout", () => req.destroy(new Error(`lapdis ${jalur}: tidak menjawab 3 menit`)));
        req.on("error", (e) => gagal(/mac verify|bad decrypt|PKCS12/i.test(e.message) ? new Error("Kata sandi sertifikat .p12 salah atau berkas rusak") : e));
        if (tubuh) req.write(tubuh);
        req.end();
    });
}
const json = (r) => { try { return JSON.parse(r.isi); } catch { return null; } };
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

/** Laporan terakhir akun ini di daftar lapdis (urutan bawaan: lama → baru). */
async function laporanTerakhir() {
    const awal = json(await minta("GET", "/admin/laporan/distributor?draw=1&start=0&length=1&status=", { ajax: true }));
    const total = Number(awal?.recordsTotal ?? 0);
    const j = json(await minta("GET", `/admin/laporan/distributor?draw=2&start=${Math.max(0, total - 5)}&length=5&status=`, { ajax: true }));
    return (j?.data ?? []).reduce((a, b) => (!a || b.id > a.id ? b : a), null);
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

    const lap = await ambilExcel();
    hasil.baris = { sales: lap.baris }; hasil.dpp = lap.dpp;
    const nama = `Laporan Unitama Sari Mas ${tanggal.split("-").reverse().join("-")}.xlsx`;
    mkdirSync(path.join(DIR, "arsip", tanggal.slice(0, 7)), { recursive: true });
    writeFileSync(path.join(DIR, "arsip", tanggal.slice(0, 7), nama), lap.buku);
    if (lap.galat.length) { hasil.galat.push(...lap.galat); throw new Error("Data Accurate belum lengkap. Tidak diunggah"); }
    if (!lap.baris) { hasil.status = "dilewati"; hasil.peringatan.push("Belum ada faktur/retur Unitama bulan ini. Tidak diunggah"); return; }

    const token = await masukLapdis();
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
        if (waktu >= status.mencoba) {
            status.terkirim = waktu; simpan();
            hasil.status = "terkirim"; hasil.portal = `unggahan ${status.mencoba} ternyata sudah masuk: laporan #${sebelum.id} ${sebelum.status}`;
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
            hasil.portal += ` · laporan #${baru.id} ${baru.status}, ${h.total_row} baris, omset Rp ${Math.round(Number(h.sum_dpp)).toLocaleString("id-ID")}`;
            if (Math.abs(selisih) > 1) hasil.peringatan.push(`Omset lapdis beda Rp ${selisih.toLocaleString("id-ID")} dari susunan server`);
            return;
        }
    }
    hasil.peringatan.push("Laporan belum tampil di daftar lapdis sesudah 2 menit; cek manual di menu Laporan");
}

try {
    await putaran();
} catch (e) {
    hasil.status = "gagal";
    hasil.galat.push(e instanceof Error ? e.message : String(e));
} finally {
    if (tokenMasuk) await minta("POST", "/logout", { tubuh: Buffer.from(`_token=${encodeURIComponent(tokenMasuk)}`), jenis: "application/x-www-form-urlencoded" }).catch(() => undefined);
    log(`${hasil.status} ${hasil.portal ?? ""} ${hasil.galat.join(" | ")} ${hasil.peringatan.join(" | ")}`.trim());
    await lapor();
    agen?.destroy();
    if (kunci) rmSync(kunci, { force: true });
}
process.exitCode = hasil.status === "gagal" ? 1 : 0;
