/*
 * Tujuan: Data Kas dan Bank disiapkan di belakang layar: tiap jam saldo buku, pembayaran, pengajuan, dan perkiraan; faktur pembelian ikut pembacaan Pembayaran tiap 30 menit dan dibaca sendiri bila lewat 3 jam;
 *   sekali sehari kebiasaan bayar dan modal kerja. Bacaan besar (faktur dan pembayaran pembelian, pelunasan yang pembacaannya terputus, satu tanggal per putaran) menunggu di luar jam sinkron. Tiap langkah berdiri sendiri: satu gagal, yang lain tetap jalan.
 * Caller: instrumentation.ts. Uji: ./kas-pg.test.ts (putaranKas). Dependensi: ./cermin, ./ramal, ./mutasi-db, lib/accurate-session. Main Functions: putaranKas, mulaiJadwalKas.
 * Side Effects: lihat ./cermin, ./ramal, ./mutasi-db; sync_state('kas_jam', 'kas_harian').
 */
import { sql } from "drizzle-orm";
import { hariIniWita } from "@/lib/accurate-baca";
import { resolveSyncCredentials } from "@/lib/accurate-session";
import { db } from "@/lib/db";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { tandai } from "@/lib/gudang/cermin";
import { terjadwal } from "@/lib/otomatis/catat";
import { sebabGalat } from "@/lib/sebab-galat";
import { bacaAjuan, bacaBayar, bacaSaldo, bacaUtang, lengkapiPelunasan } from "./cermin";
import { cocokkanOtomatis } from "./mutasi-db";
import { hitungKebiasaan, hitungModal, hitungRamal } from "./ramal";

const JEDA_MS = 10 * 60_000, JAM = 3_600_000;
const terakhir = async (q: ReturnType<typeof sql>) => { const { rows: [r] } = await db.execute(q); return r?.t ? new Date(r.t as string).getTime() : 0; };
/** Jam sinkron besar (05.15, 11.15, 17.15, 23.15) memakai jatah permintaan Accurate yang sama. */
export const sibuk = (kini: number) => { const d = new Date(kini + 8 * JAM), jam = d.getUTCHours(); return [5, 11, 17, 23].includes(jam) || [6, 12, 18, 0].includes(jam); };
export async function putaranKas(kini = Date.now(), buka = resolveSyncCredentials): Promise<string[]> {
    const gagal: string[] = [], langkah = async (nama: string, f: () => Promise<unknown>) => { try { await f(); } catch (e) { gagal.push(nama); console.error(`[kas] ${nama} gagal`, sebabGalat(e)); } };
    const [jam, utang, bayar] = await Promise.all([terakhir(sql`SELECT last_sync_timestamp AS t FROM sync_state WHERE module = 'kas_jam'`), terakhir(sql`SELECT max(dibaca_pada) AS t FROM kas_utang`), terakhir(sql`SELECT max(dibaca_pada) AS t FROM kas_bayar`)]), hariIni = hariIniWita(), dasar = tambahHari(hariIni, -1), penuh = kini - jam >= JAM;
    // Sesi Accurate yang gagal dibuka hanya menghentikan bacaan Accurate; yang lain tetap jalan.
    const akses = await buka().catch((e) => ({ creds: null, error: sebabGalat(e) })), { creds } = akses, baca = !sibuk(kini);
    if (!creds) console.error(`[kas] Accurate dilewati: ${akses.error}`);
    if (creds && penuh) await langkah("saldo buku", () => bacaSaldo(creds));
    if (creds && baca && kini - utang >= 3 * JAM) await langkah("faktur pembelian", () => bacaUtang(creds));
    // Waktunya sendiri: yang tertunda jam sinkron dibaca begitu jamnya lewat, bukan menunggu jam berikutnya.
    if (creds && baca && kini - bayar >= JAM) await langkah("pembayaran pemasok", () => bacaBayar(creds));
    if (penuh) {
        await langkah("pengajuan pembayaran", bacaAjuan);
        await langkah("perkiraan", () => hitungRamal(dasar));
        // Dasar lama yang belum pernah dihitung dilengkapi supaya ketepatannya bisa dibandingkan sejak hari pertama; hari-hari berikutnya sudah tersimpan sendiri.
        for (const n of [7, 28]) await langkah("perkiraan lama", async () => { const d = tambahHari(dasar, -n), { rows } = await db.execute(sql`SELECT 1 FROM kas_ramal WHERE dasar = ${d}::date LIMIT 1`); if (!rows.length) await hitungRamal(d, false); });
        await langkah("pasangan mutasi", cocokkanOtomatis);
        const { rows: [h] } = await db.execute(sql`SELECT last_sync_timestamp AS t FROM sync_state WHERE module = 'kas_harian'`);
        if (String(h?.t ?? "").slice(0, 10) !== hariIni) await langkah("kebiasaan dan modal kerja", async () => { await hitungKebiasaan(dasar); await hitungModal(dasar); await tandai("kas_harian", hariIni); });
        await tandai("kas_jam", new Date(kini).toISOString());
    }
    if (creds && baca) await langkah("pelunasan yang tertinggal", async () => { const h = await lengkapiPelunasan(); if (h) console.log(`[kas] pelunasan ${h.tanggal} ${h.lengkap ? "sudah lengkap" : "dilanjutkan pada putaran berikutnya"}`); });
    return gagal;
}
const g = globalThis as { __jadwalKas?: ReturnType<typeof setInterval>; __kasJalan?: boolean };
export function mulaiJadwalKas() {
    if (g.__jadwalKas) return;
    g.__jadwalKas = setInterval(() => {
        if (g.__kasJalan) return;
        g.__kasJalan = true;
        void terjadwal("kas", () => putaranKas()).catch((e) => console.error("[kas] jadwal gagal", sebabGalat(e))).finally(() => { g.__kasJalan = false; });
    }, JEDA_MS);
    g.__jadwalKas.unref?.();
}
