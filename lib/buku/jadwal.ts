/*
 * Tujuan: Data Tutup Buku disiapkan di belakang layar, tiap 10 menit di luar jam sinkron: jurnal yang baru dibuat atau diubah, dokumen yang bertanggal sesudah hari ini, akun jurnal yang dibuat orang, dan saldo semua akun tiap 3 jam.
 *   Sekali semalam (pukul 1 sampai 5 WITA, saat tidak ada transaksi) saldo hari sebelumnya disimpan lalu dibandingkan dengan rinciannya; diulang tiap setengah jam sampai piutang dan utangnya sama-sama jadi. Daftar jurnal per tanggal dibaca bersama Manajemen (lib/manajemen/cermin). Tiap langkah berdiri sendiri: satu gagal, yang lain tetap jalan.
 * Caller: instrumentation.ts. Uji: ./buku-pg.test.ts (putaranBuku). Dependensi: ./cermin, ./cocok, ./isi, lib/kas/jadwal (sibuk), lib/accurate-session. Main Functions: putaranBuku, mulaiJadwalBuku. Side Effects: lihat ./cermin, ./cocok, ./isi.
 */
import { sql } from "drizzle-orm";
import { hariIniWita } from "@/lib/accurate-baca";
import { resolveSyncCredentials } from "@/lib/accurate-session";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { baris } from "@/lib/gudang/db";
import { sibuk } from "@/lib/kas/jadwal";
import { terjadwal } from "@/lib/otomatis/catat";
import { sebabGalat } from "@/lib/sebab-galat";
import { bacaPemasok, salinMendatang, salinSaldo, salinUbahan } from "./cermin";
import { hitungCocok } from "./cocok";
import { lengkapiIsi } from "./isi";

const JEDA_MS = 10 * 60_000, SALDO_MS = 3 * 3_600_000, ULANG_MS = 30 * 60_000;
export async function putaranBuku(kini = Date.now(), buka = resolveSyncCredentials): Promise<string[]> {
    const gagal: string[] = [], langkah = async (nama: string, f: () => Promise<unknown>) => { try { await f(); } catch (e) { gagal.push(nama); console.error(`[buku] ${nama} gagal`, sebabGalat(e)); } };
    if (sibuk(kini)) return gagal;
    const { creds, error } = await buka().catch((e) => ({ creds: null, error: sebabGalat(e) }));
    if (!creds) { console.error(`[buku] Accurate dilewati: ${error}`); return gagal; }
    const hariIni = hariIniWita(), kemarin = tambahHari(hariIni, -1), malam = new Date(kini + 8 * 3_600_000).getUTCHours() < 5;
    const [s] = await baris<{ saldo: string | null; semalam: string | null; final: boolean; cocok: boolean }>(sql`SELECT (SELECT max(dibaca_pada) FROM akun_saldo) AS saldo, (SELECT max(dibaca_pada) FROM akun_saldo WHERE tanggal = ${kemarin}::date) AS semalam, (SELECT count(*) = 2 FROM cocok_buku WHERE tanggal = ${kemarin}::date AND kunci = '' AND jenis IN ('piutang', 'utang') AND (dihitung_pada AT TIME ZONE 'Asia/Makassar')::date = ${hariIni}::date) AS final, EXISTS (SELECT 1 FROM cocok_buku) AS cocok`);
    await langkah("jurnal yang berubah", () => salinUbahan(creds, new Date(kini)));
    const lama = (t: string | null, ms: number) => !t || kini - new Date(t).getTime() >= ms;
    if (malam ? !s.final && lama(s.semalam, ULANG_MS) : lama(s.saldo, SALDO_MS)) {
        const tanggal = malam ? kemarin : hariIni;
        await langkah("saldo akun", async () => {
            await salinSaldo(creds, tanggal, new Date(kini));
            // Siang hari faktur dan saldonya terus bergerak, jadi dibandingkan hanya malam; kecuali belum pernah, supaya layarnya tidak kosong pada hari pertama.
            if (malam || !s.cocok) await hitungCocok(tanggal, await bacaPemasok(creds).catch((e) => { gagal.push("saldo pemasok"); console.error("[buku] saldo pemasok gagal", sebabGalat(e)); return null; }), new Date(kini));
        });
        await langkah("dokumen bertanggal sesudah hari ini", () => salinMendatang(creds, hariIni, new Date(kini)));
    }
    await langkah("akun jurnal", () => lengkapiIsi(creds));
    return gagal;
}
const g = globalThis as { __jadwalBuku?: ReturnType<typeof setInterval>; __bukuJalan?: boolean };
export function mulaiJadwalBuku() {
    if (g.__jadwalBuku) return;
    g.__jadwalBuku = setInterval(() => {
        if (g.__bukuJalan) return;
        g.__bukuJalan = true;
        void terjadwal("buku", () => putaranBuku()).catch((e) => console.error("[buku] jadwal gagal", sebabGalat(e))).finally(() => { g.__bukuJalan = false; });
    }, JEDA_MS);
    g.__jadwalBuku.unref?.();
}
