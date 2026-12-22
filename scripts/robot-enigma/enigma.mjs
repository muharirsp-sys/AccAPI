#!/usr/bin/env node
/*
 * Tujuan: Robot laptop owner — unggah laporan Enigma (Enesis / Marketama Indah) bulan berjalan s.d. hari ini (putaran sebelum 20.00 =
 *   s.d. kemarin) ke enigma.enesis.com.
 *   Sejak 18 Des 2026 portal Enigma menjawab 404 untuk VPS (Singapura) tetapi normal dari laptop owner, jadi data disusun server dari
 *   Accurate dan langkah unggah dijalankan di sini (pola yang sama dengan scripts/robot-lapdis/unitama.mjs).
 * Caller: Penjadwal Tugas Windows "AccAPI\Enigma" (20.30/21.30/22.30 WITA; 08.15/10.30 untuk laporan semalam yang gagal) dan
 *   "Kirim Enigma manual.cmd".
 * Dependensi: Node ≥22.18 (type stripping, tanpa paket), portal.mts (= salinan lib/enigma/portal.ts), GET/POST
 *   https://web-super.online/api/laporan-harian/enigma (Bearer tokenRobot). config.json di folder ini { enigma: { id, password } };
 *   server + tokenRobot dibaca dari ../lapdis/config.json (satu laptop = satu token robot).
 * Pakai: node enigma.mjs [--kirim] [--tanggal YYYY-MM-DD] [--paksa] [--berkas <xlsx>]
 *   tanpa --kirim = uji kering: susun Excel + login portal, TIDAK mengunggah.
 *   --paksa = unggah walau closing akhir bulan / tanggal itu sudah pernah terunggah.
 *   --berkas = pakai Excel ini, tidak meminta server menyusun.
 * Side Effects: unggah laporan ke portal Enigma (hanya dengan --kirim); tulis arsip/, status/, robot.log di folder ini; lapor ke server.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import https from "node:https";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const salinan = path.join(DIR, "portal.mts");
const { cekMasukEnigma, unggahEnigma } = await import(pathToFileURL(existsSync(salinan) ? salinan : path.join(DIR, "../../lib/enigma/portal.ts")).href);

const arg = (n) => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1] ?? ""; };
const ada = (n) => process.argv.includes(n);
const KIRIM = ada("--kirim"), PAKSA = ada("--paksa"), BERKAS = arg("--berkas");
const hariWita = (geser = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date(Date.now() + geser * 86_400_000));
// h23 + % 24: sebagian ICU mencetak tengah malam sebagai "24" dengan hour12:false, yang akan terbaca "sudah malam" (hari ini).
const jamWita = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Makassar", hour: "2-digit", hourCycle: "h23" }).format(new Date())) % 24;
// Putaran sebelum 20.00 = mengejar jadwal malam yang terlewat -> laporan KEMARIN, bukan data separuh hari yang menandai hari ini selesai.
const tanggal = arg("--tanggal") || hariWita(jamWita >= 20 ? 0 : -1);
if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) { console.error(`Tanggal tidak sah: ${tanggal} (pakai YYYY-MM-DD)`); process.exit(1); }
const log = (pesan) => { const baris = `${new Date().toISOString()} ${tanggal} ${pesan}`; console.log(baris); appendFileSync(path.join(DIR, "robot.log"), `${baris}\n`); };

// Pesan JSON.parse memuat potongan isi berkas (kata sandi) — jangan dicetak.
const bacaCfg = (berkas) => { try { return JSON.parse(readFileSync(berkas, "utf8")); } catch { log(`${path.basename(path.dirname(berkas))}/config.json tidak terbaca atau bukan JSON sah`); process.exit(1); } };
const { server, tokenRobot } = bacaCfg(path.join(DIR, "../lapdis/config.json"));
const { enigma: akun } = bacaCfg(path.join(DIR, "config.json"));
if (!akun?.id || !akun?.password) { log('ID/kata sandi Enigma belum diisi (jalankan "Isi kata sandi.ps1")'); process.exit(1); }

const hasil = { tanggal, sumber: KIRIM ? (PAKSA ? "laptop-manual" : "laptop") : "laptop-uji", status: "gagal", galat: [], peringatan: [] };

// node:https, bukan fetch: fetch (undici) memutus bila header jawaban belum datang dalam 5 menit, padahal menyusun akhir bulan ±10 menit.
function keServer(metode, jalur, tubuh, batasMs) {
    return new Promise((selesai, gagal) => {
        const req = https.request(`${server}${jalur}`, { method: metode, timeout: batasMs, headers: { Authorization: `Bearer ${tokenRobot}`,
            ...(tubuh ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(tubuh) } : {}) } }, (res) => {
            const potong = [];
            res.on("data", (d) => potong.push(d));
            res.on("error", gagal);
            res.on("end", () => selesai({ status: res.statusCode, header: res.headers, isi: Buffer.concat(potong) }));
        });
        req.on("timeout", () => req.destroy(new Error(`server ${jalur.split("?")[0]}: tidak menjawab ${Math.round(batasMs / 60_000)} menit`)));
        req.on("error", gagal);
        req.end(tubuh);
    });
}

async function ambilExcel() {
    if (BERKAS) return { buku: readFileSync(BERKAS), galat: [], peringatan: [] };
    const res = await keServer("GET", `/api/laporan-harian/enigma?tanggal=${tanggal}`, undefined, 25 * 60_000);
    if (res.status !== 200) throw new Error(`Server menolak menyusun laporan (HTTP ${res.status}): ${res.isi.toString("utf8").slice(0, 300)}`);
    const daftar = (nama) => { const t = decodeURIComponent(String(res.header[nama] ?? "")); return t ? t.split(" | ") : []; };
    const [sales, faktur, retur] = String(res.header["x-enigma-baris"] ?? "").split("/").map(Number);
    return { buku: res.isi, baris: { sales, faktur, retur }, galat: daftar("x-enigma-galat"), peringatan: daftar("x-enigma-peringatan") };
}

let kunci = null;
async function putaran() {
    mkdirSync(path.join(DIR, "status"), { recursive: true });
    // Satu putaran per tanggal (jadwal vs "Kirim manual" bersamaan); kunci basi > 50 menit dianggap sisa putaran yang mati.
    kunci = path.join(DIR, "status", `${tanggal}.lock`);
    if (existsSync(kunci) && Date.now() - statSync(kunci).mtimeMs < 50 * 60_000) { kunci = null; hasil.status = "dilewati"; hasil.portal = "putaran lain untuk tanggal ini sedang berjalan"; return; }
    writeFileSync(kunci, String(process.pid));
    const berkasStatus = path.join(DIR, "status", `${tanggal}.json`);
    const status = existsSync(berkasStatus) ? JSON.parse(readFileSync(berkasStatus, "utf8")) : {};
    const simpan = () => writeFileSync(berkasStatus, JSON.stringify(status, null, 1));
    const akhirBulan = new Date(`${tanggal}T00:00:00Z`).getUTCDate() === new Date(Date.UTC(+tanggal.slice(0, 4), +tanggal.slice(5, 7), 0)).getUTCDate();
    // Sudah diterima portal (success, validation_error, atau status belum terbaca): mengulang hanya menumpuk unggahan yang sama.
    if (KIRIM && !PAKSA && status.unggah) { hasil.status = "dilewati"; hasil.portal = `sudah diunggah ${status.unggah.waktu} (${status.unggah.status})`; return; }
    if (KIRIM && !PAKSA && akhirBulan) {
        // Owner 31 Okt 2026: closing akhir bulan tidak dikirim otomatis; admin periksa dulu lalu kirim manual.
        if (status.ditahan) { hasil.status = "dilewati"; hasil.portal = "closing sudah ditahan"; return; }
        hasil.status = "ditahan"; status.ditahan = new Date().toISOString(); simpan(); return;
    }

    const lap = await ambilExcel();
    hasil.baris = lap.baris;
    hasil.peringatan.push(...lap.peringatan);
    mkdirSync(path.join(DIR, "arsip", tanggal.slice(0, 7)), { recursive: true });
    writeFileSync(path.join(DIR, "arsip", tanggal.slice(0, 7), `ENIGMA_${tanggal.replaceAll("-", "")}.xlsx`), lap.buku);
    if (lap.galat.length) { hasil.galat.push(...lap.galat); throw new Error("Isian wajib Enigma kosong. Tidak diunggah"); }
    if (lap.buku.subarray(0, 2).toString("latin1") !== "PK") throw new Error("Berkas laporan bukan Excel (.xlsx). Tidak diunggah");
    if (lap.baris && !lap.baris.sales) throw new Error("Tidak ada baris Marketama bulan ini. Tidak diunggah (cek sesi/database Accurate)");

    if (!KIRIM) {
        const riwayat = await cekMasukEnigma(akun);
        hasil.status = "uji";
        hasil.portal = `uji kering: login lulus, tidak diunggah. Unggahan terakhir di portal: ${riwayat.slice(0, 5).map((r) => `#${r.id} ${r.tanggal} ${r.status}`).join("; ") || "-"}`;
        return;
    }
    // Ditandai begitu portal menerima berkas, sebelum menunggu status: putus sesudahnya tidak memicu unggah ulang oleh jadwal berikutnya.
    const h = await unggahEnigma(akun, lap.buku, "template_enigma.xlsx", { diterima: async () => {
        hasil.portal = "berkas diterima, status belum terbaca";
        status.unggah = { waktu: new Date().toISOString(), id: 0, status: "diproses" }; simpan();
    } });
    status.unggah = { waktu: new Date().toISOString(), id: h.id, status: h.status }; simpan();
    hasil.portal = `unggahan ${h.id}: ${h.status}${h.keterangan ? ` (${h.keterangan})` : ""}`;
    hasil.log = h.log;
    hasil.status = h.status === "success" ? "terkirim" : "validation_error";
}

try {
    await putaran();
} catch (e) {
    hasil.status = "gagal";
    hasil.galat.push(e instanceof Error ? e.message : String(e));
} finally {
    log(`${hasil.status} ${hasil.portal ?? ""} ${hasil.galat.join(" | ")} ${hasil.peringatan.join(" | ")} ${(hasil.log ?? []).slice(0, 20).join(" | ")}`.trim());
    const res = await keServer("POST", "/api/laporan-harian/enigma", JSON.stringify(hasil), 60_000).catch((e) => e);
    if (res instanceof Error || res.status !== 200) log(`lapor ke server gagal: ${res instanceof Error ? res.message : `HTTP ${res.status}`}`);
    if (kunci) rmSync(kunci, { force: true });
}
process.exitCode = ["gagal", "validation_error"].includes(hasil.status) ? 1 : 0;
