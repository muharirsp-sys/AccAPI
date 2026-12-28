/*
 * Tujuan: Data Manajemen disiapkan di belakang layar. Tiap 10 menit, di luar jam sinkron, paling banyak tiga tanggal dibaca dari Accurate; harga pokok tanggal itu dibagi ke barangnya; lalu angka laba dan perkiraan dihitung ulang bila datanya berubah atau harinya berganti.
 *   Sekali semalam jumlahnya dibandingkan dengan saldo akun di Accurate. Tiap langkah berdiri sendiri: satu gagal, yang lain tetap jalan.
 * Caller: instrumentation.ts. Uji: ./manajemen-pg.test.ts (putaranManajemen). Dependensi: ./cermin, ./hitung, lib/kas/jadwal (sibuk), lib/accurate-session. Main Functions: putaranManajemen, mulaiJadwalManajemen. Side Effects: lihat ./cermin dan ./hitung.
 */
import { sql } from "drizzle-orm";
import { hariIniWita } from "@/lib/accurate-baca";
import { resolveSyncCredentials } from "@/lib/accurate-session";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { baris } from "@/lib/gudang/db";
import { sibuk } from "@/lib/kas/jadwal";
import { terjadwal } from "@/lib/otomatis/catat";
import { sebabGalat } from "@/lib/sebab-galat";
import { SEJAK } from "./aturan";
import { bacaAkun, bacaHari, cocokkanSaldo, hariBaca } from "./cermin";
import { hitungAngka, hitungBarang, hitungRamal } from "./hitung";

const JEDA_MS = 10 * 60_000, HITUNG_MS = 3 * 3_600_000, MAKS_HARI = 3;
export async function putaranManajemen(kini = Date.now(), buka = resolveSyncCredentials): Promise<string[]> {
    const gagal: string[] = [], hariIni = hariIniWita(), dasar = tambahHari(hariIni, -1), langkah = async <T>(nama: string, f: () => Promise<T>): Promise<T | undefined> => { try { return await f(); } catch (e) { gagal.push(nama); console.error(`[manajemen] ${nama} gagal`, sebabGalat(e)); } };
    const [s] = await baris<{ akun: string | null; ramal: string | null; dasar: string | null; hari: number; semalam: boolean }>(sql`SELECT (SELECT max(dibaca_pada) FROM laba_akun) AS akun, (SELECT max(dihitung_pada) FROM ramal_jual) AS ramal, (SELECT max(dasar)::text FROM ramal_jual) AS dasar,
        (SELECT count(*) FROM laba_hari WHERE kurang = 0 AND tanggal < ${hariIni}::date AND (tanggal < ${dasar}::date OR (dibaca_pada AT TIME ZONE 'Asia/Makassar')::date = ${hariIni}::date))::int AS hari, EXISTS (SELECT 1 FROM laba_cocok WHERE tanggal = ${dasar}::date) AS semalam`), lama = (t: string | null) => !t || kini - new Date(t).getTime() >= HITUNG_MS;
    if (!sibuk(kini)) {
        const { creds, error } = await buka().catch((e) => ({ creds: null, error: sebabGalat(e) }));
        if (!creds) console.error(`[manajemen] Accurate dilewati: ${error}`);
        else {
            // Saldo hanya berguna dibandingkan bila semua tanggal sampai kemarin sudah terbaca sesudah harinya selesai, dan sebelum faktur baru dibuat pagi hari.
            const lengkap = s.hari >= Math.round((Date.parse(hariIni) - Date.parse(SEJAK)) / 86_400_000), jam = new Date(kini + 8 * 3_600_000).getUTCHours();
            if (!s.akun || lama(s.akun) || (lengkap && !s.semalam && jam < 5)) await langkah("daftar akun", async () => { const saldo = await bacaAkun(creds); if (lengkap && !s.semalam && jam < 5) await cocokkanSaldo(saldo, dasar); });
            for (const t of await langkah("tanggal jurnal", () => hariBaca(hariIni, MAKS_HARI, new Date(kini))) ?? []) await langkah(`jurnal ${t}`, () => bacaHari(creds, t));
        }
    }
    // Dibagi ulang bila tanggalnya dibaca lagi atau rincian barang returnya baru datang.
    for (const { t } of await langkah("tanggal barang", () => baris<{ t: string }>(sql`SELECT h.tanggal::text AS t FROM laba_hari h LEFT JOIN (SELECT s.trans_date AS t, max(b.diambil_pada) AS pada FROM retur_barang b JOIN sales_return s ON s.id = b.retur_id GROUP BY 1) r ON r.t = to_char(h.tanggal, 'DD/MM/YYYY')
        WHERE h.barang_pada IS NULL OR h.barang_pada < h.dibaca_pada OR h.barang_pada < r.pada ORDER BY 1 DESC LIMIT 20`)) ?? []) await langkah(`barang ${t}`, () => hitungBarang(t));
    await langkah("angka laba", () => hitungAngka(dasar));
    if (s.dasar !== dasar || lama(s.ramal)) await langkah("perkiraan penjualan", () => hitungRamal(hariIni));
    return gagal;
}
const g = globalThis as { __jadwalManajemen?: ReturnType<typeof setInterval>; __manajemenJalan?: boolean };
export function mulaiJadwalManajemen() {
    if (g.__jadwalManajemen) return;
    g.__jadwalManajemen = setInterval(() => {
        if (g.__manajemenJalan) return;
        g.__manajemenJalan = true;
        void terjadwal("laba", () => putaranManajemen()).catch((e) => console.error("[manajemen] jadwal gagal", sebabGalat(e))).finally(() => { g.__manajemenJalan = false; });
    }, JEDA_MS);
    g.__jadwalManajemen.unref?.();
}
