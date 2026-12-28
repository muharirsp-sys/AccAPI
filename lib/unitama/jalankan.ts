/*
 * Tujuan: Laporan penjualan Unitama Sari Mas untuk portal lapdis — tarik faktur INV + retur cabang MIX NON FOOD bulan berjalan s.d.
 *   tanggal dari Accurate, susun Excel 50 kolom (TANGGAL/TGL_JT tanggal pendek), catat hasil unggah yang dilaporkan robot laptop.
 *   Unggahnya TIDAK di server: lapdis mewajibkan sertifikat klien TLS yang (sementara) hanya terpasang di laptop owner
 *   (scripts/robot-lapdis/unitama.mjs).
 * Caller: app/api/laporan-harian/unitama/route.ts.
 * Dependensi: lib/accurate-baca (jatah laju bersama ABCPI/Enigma), lib/unitama/laporan, resolveSyncCredentials, lib/email, xlsx.
 *   Konfigurasi di volume: data/unitama/config.json { "tokenRobot", "adminEmail" }.
 * Main Functions: susunUnitama, catatUnitama, pantauRobotUnitama, riwayatUnitama, tokenRobotSah.
 * Side Effects: HTTP baca Accurate; tulis data/unitama/log.jsonl; kirim email admin.
 */
import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import * as XLSX from "xlsx";
import { resolveSyncCredentials } from "@/lib/accurate-session";
import { daftar, hariIniWita, keAccurate, rincian } from "@/lib/accurate-baca";
import { samaRahasia } from "@/lib/api-security";
import { sendEmail } from "@/lib/email";
import { barisDokumen, cekPutaranRobot, kemarinDari, KOLOM_UNITAMA, lengkapi, STATUS_UNITAMA, totalDpp, type Baris, type StatusUnitama } from "./laporan";

const CABANG_MIX_NON_FOOD = "250"; // seri INV/RJN …/M2; semua faktur Unitama Nov 2026 (322) ada di cabang ini
const DIR = path.join(/*turbopackIgnore: true*/ process.cwd(), "data", "unitama");
const urai = <T>(isi: string, cadangan: T): T => { try { return JSON.parse(isi) as T; } catch { return cadangan; } };

async function konfigurasi() {
    // Pesan JSON.parse memuat potongan isi berkas (token) — jangan diteruskan ke log/email.
    return urai<{ tokenRobot?: string; adminEmail?: string }>(await readFile(path.join(DIR, "config.json"), "utf8").catch(() => ""), {});
}

/** Bearer robot laptop; fail-closed bila token belum dipasang atau terlalu pendek. */
export async function tokenRobotSah(authorization: string | null) {
    const { tokenRobot } = await konfigurasi();
    const bearer = authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
    return Boolean(tokenRobot && tokenRobot.length >= 32 && bearer && samaRahasia(bearer, tokenRobot));
}

let berjalan = false;

/** Tarik Accurate (1 bulan s.d. tanggal) → baris + Excel. Tidak mengunggah apa pun. */
export async function susunUnitama(tanggal: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || tanggal > hariIniWita()) throw new Error(`Tanggal tidak benar: ${tanggal}`);
    if (berjalan) throw new Error("Laporan Unitama sedang disusun; coba lagi beberapa menit lagi.");
    berjalan = true;
    try {
        const accurate = await resolveSyncCredentials();
        if (!accurate.creds) throw new Error(accurate.error);
        const creds = accurate.creds;
        const periode = { "filter.branchId": CABANG_MIX_NON_FOOD, "filter.transDate.op": "BETWEEN",
            "filter.transDate.val[0]": keAccurate(`${tanggal.slice(0, 8)}01`), "filter.transDate.val[1]": keAccurate(tanggal) };
        // Daftar faktur: hanya INV/ (faktur bernomor RJN = pasangan retur bernilai 0). Daftar retur: semua kecuali RSJ (retur bonus,
        // tidak ikut, sama dengan ABCPI/Enigma).
        const fakturList = (await daftar(creds, "/sales-invoice/list.do", { fields: "id,number", ...periode })).filter((r) => String(r.number).startsWith("INV/"));
        const returList = (await daftar(creds, "/sales-return/list.do", { fields: "id,number", ...periode })).filter((r) => !String(r.number).toUpperCase().startsWith("RSJ"));
        // Detail retur tidak membawa nama kategori pelanggan (JENISMARKET), hanya categoryId.
        const kategori = new Map((await daftar(creds, "/customer-category/list.do", { fields: "id,name" })).map((r) => [Number(r.id), String(r.name)]));
        const baris: Baris[] = [];
        // ponytail: detail.do semua dokumen cabang (±1.400 di akhir bulan, ±6 menit pada 4 req/dtk), 200 per potong agar memori kecil.
        for (const [dok, jalur, retur] of [[fakturList, "/sales-invoice/detail.do", false], [returList, "/sales-return/detail.do", true]] as const) {
            for (let i = 0; i < dok.length; i += 200) {
                for (const d of await rincian(creds, jalur, dok.slice(i, i + 200).map((r) => r.id))) baris.push(...barisDokumen(d, retur, kategori));
            }
        }
        lengkapi(baris);
        const kosong = baris.filter((r) => !r.KODE_CUST || !r.KODE_BARANG || !r.KODE_SALESMAN).map((r) => `${r.NO_NOTA} ${r.KODE_BARANG}`);
        const galat = kosong.length ? [`Kode pelanggan/barang/salesman kosong: ${kosong.slice(0, 20).join("; ")}${kosong.length > 20 ? " …" : ""}`] : [];
        return { baris: baris.length, dpp: totalDpp(baris), dokumen: { faktur: fakturList.length, retur: returList.length }, galat, xlsx: buku(baris) };
    } finally {
        berjalan = false;
    }
}

/** Satu sheet seperti berkas admin; TANGGAL/TGL_JT = tanggal Excel berformat bawaan 14 ("Short Date", tampil sesuai bahasa Windows). */
function buku(baris: Baris[]) {
    const ws = XLSX.utils.json_to_sheet(baris, { header: [...KOLOM_UNITAMA] });
    for (const kolom of ["TANGGAL", "TGL_JT"] as const) {
        const huruf = XLSX.utils.encode_col(KOLOM_UNITAMA.indexOf(kolom));
        baris.forEach((b, i) => {
            const [y, m, d] = String(b[kolom]).split("-").map(Number);
            ws[`${huruf}${i + 2}`] = { t: "n", v: (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000, z: "m/d/yy" };
        });
    }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
    return XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true }) as Buffer;
}

export type HasilUnitama = {
    tanggal: string; sumber: string; status: StatusUnitama;
    baris?: { sales: number }; dpp?: number; portal?: string; galat: string[]; peringatan: string[];
};

const JUDUL: Record<StatusUnitama, string> = { terkirim: "TERKIRIM", ditahan: "DITAHAN", dilewati: "DILEWATI", gagal: "GAGAL", uji: "UJI",
    diterima: "DITERIMA (Accepted)", revisi: "PERLU REVISI (Need Revise)", diperiksa: "DIPERIKSA USM", "tidak-jalan": "ROBOT TIDAK MELAPOR" };

async function kirimEmail(hasil: HasilUnitama) {
    const { adminEmail } = await konfigurasi();
    if (!adminEmail) return;
    const tgl = hasil.tanggal.split("-").reverse().join("/");
    await sendEmail({ to: adminEmail, subject: `[Lapdis Unitama] ${JUDUL[hasil.status]} ${tgl} (${hasil.sumber})`,
        text: [`Laporan penjualan Unitama Sari Mas 01–${tgl} ke lapdis.unitamasarimas.com`, `Status: ${hasil.status}`,
            hasil.baris && `Baris: ${hasil.baris.sales}`, hasil.dpp !== undefined && `Total Omset (DPP): Rp ${hasil.dpp.toLocaleString("id-ID")}`,
            hasil.portal && `Portal: ${hasil.portal}`, ...hasil.galat.map((g) => `Kesalahan: ${g}`), ...hasil.peringatan.map((p) => `Peringatan: ${p}`),
            hasil.status === "ditahan" && "Closing akhir bulan tidak diunggah otomatis. Periksa pratinjau di web-super.online/laporan-harian (bagian Laporan Unitama), lalu jalankan \"Kirim Unitama manual\" di laptop owner.",
            hasil.status === "gagal" && "Percobaan otomatis untuk laporan ini: 19.30, 20.30, 21.30, lalu 08.00 dan 10.00 besok paginya. Bila percobaan 10.00 juga gagal, jalankan \"Kirim Unitama manual\" di laptop owner.",
            hasil.status === "revisi" && "USM meminta revisi: buka lapdis menu Laporan > Detail laporan itu untuk komentar lengkap dan unggah revisi.",
            hasil.status === "tidak-jalan" && "Laptop owner mungkin mati/tidur atau robot berhenti sebelum melapor. Nyalakan laptop (robot jalan sendiri begitu laptop menyala) atau jalankan \"Kirim Unitama manual\".",
        ].filter(Boolean).join("\n") }).catch(() => undefined);
}

/**
 * Hasil satu putaran robot laptop → jejak data/unitama/log.jsonl + email admin. Owner 3 Des 2026: "apa pun hasilnya tetap
 * dilaporkan" — semua status diemail kecuali "uji" dan "dilewati" tanpa peringatan (ulangan malam/pagi untuk tanggal yang sudah
 * terkirim); "dilewati" karena belum ada data tetap diemail.
 */
export async function catatUnitama(masuk: Partial<HasilUnitama>) {
    const daftarTeks = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x).slice(0, 500)).slice(0, 20) : []);
    const hasil: HasilUnitama = {
        // "server-…" hanya ditulis server sendiri (penjaga): sumber itu dari robot akan membungkam penjaga, jadi diganti.
        tanggal: String(masuk.tanggal ?? "").slice(0, 10), sumber: String(masuk.sumber ?? "laptop").replace(/[^\w.-]/g, "").replace(/^server/i, "laptop").slice(0, 40) || "laptop",
        status: STATUS_UNITAMA.find((s) => s === masuk.status && s !== "tidak-jalan") ?? "gagal",
        baris: masuk.baris && Number.isFinite(Number(masuk.baris.sales)) ? { sales: Number(masuk.baris.sales) } : undefined,
        dpp: Number.isFinite(Number(masuk.dpp)) ? Number(masuk.dpp) : undefined, portal: masuk.portal ? String(masuk.portal).slice(0, 500) : undefined,
        galat: daftarTeks(masuk.galat), peringatan: daftarTeks(masuk.peringatan),
    };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(hasil.tanggal)) throw new Error("Tanggal tidak benar.");
    await mkdir(DIR, { recursive: true });
    await appendFile(path.join(DIR, "log.jsonl"), `${JSON.stringify({ waktu: new Date().toISOString(), ...hasil })}\n`);
    if (hasil.status !== "uji" && (hasil.status !== "dilewati" || hasil.peringatan.length)) await kirimEmail(hasil);
    return hasil;
}

/**
 * Penjaga harian (cron VPS 12.30 WITA): robot laptop wajib sudah melapor hasil final untuk kemarin — kiriman malam 19.30, atau
 * kejaran pagi bila laptop mati semalam (robot sebelum 19.00 mengirim laporan kemarin); bila tidak, admin diemail.
 */
export async function pantauRobotUnitama() {
    const tanggal = kemarinDari(hariIniWita());
    const cek = cekPutaranRobot(await riwayatUnitama(200), tanggal);
    if (cek.ok) return { tanggal, ok: true };
    const hasil: HasilUnitama = { tanggal, sumber: "server-penjaga", status: "tidak-jalan", galat: [cek.pesan], peringatan: [] };
    await mkdir(DIR, { recursive: true });
    await appendFile(path.join(DIR, "log.jsonl"), `${JSON.stringify({ waktu: new Date().toISOString(), ...hasil })}\n`);
    await kirimEmail(hasil);
    return { tanggal, ok: false, pesan: cek.pesan };
}

/** n putaran terakhir (bawaan 20, untuk riwayat di layar), terbaru dulu. */
export async function riwayatUnitama(n = 20) {
    const isi = await readFile(path.join(DIR, "log.jsonl"), "utf8").catch(() => "");
    return isi.trim().split("\n").filter(Boolean).slice(-n).reverse()
        .map((l) => urai<(HasilUnitama & { waktu: string }) | null>(l, null)).filter((r) => r !== null);
}
