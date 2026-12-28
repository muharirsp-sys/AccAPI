/*
 * Tujuan: Data Dana Marketing dan Profil Principal disiapkan di belakang layar. Tiap 3 jam, atau begitu harinya berganti, angka principal dihitung ulang dari salinan penjualan, retur, LPB, dan stok; pengajuan yang hanya punya satu
 *   pilihan sumber dana dipasangkan; potongan pembayaran pemasok dan kwitansi toko dibaca dari Accurate sedikit demi sedikit di luar jam sinkron. Tiap langkah berdiri sendiri: satu gagal, yang lain tetap jalan.
 * Caller: instrumentation.ts. Uji: ./dana-pg.test.ts (putaranDana). Dependensi: ./cermin, ./db, lib/profil-principal/hitung, lib/kas/jadwal (sibuk), lib/accurate-session. Main Functions: putaranDana, mulaiJadwalDana.
 * Side Effects: lihat ./cermin, ./db kaitkanOtomatis, lib/pemasok/cermin salinPemasok, dan lib/profil-principal/hitung.
 */
import { sql } from "drizzle-orm";
import { hariIniWita } from "@/lib/accurate-baca";
import { resolveSyncCredentials } from "@/lib/accurate-session";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { baris } from "@/lib/gudang/db";
import { sibuk } from "@/lib/kas/jadwal";
import { hitungPrincipal } from "@/lib/profil-principal/hitung";
import { terjadwal } from "@/lib/otomatis/catat";
import { sebabGalat } from "@/lib/sebab-galat";
import { bacaBeli, bacaToko, hariToko } from "./cermin";
import { salinPemasok } from "@/lib/pemasok/cermin";
import { kaitkanOtomatis } from "./db";

const JEDA_MS = 10 * 60_000, HITUNG_MS = 3 * 3_600_000, /** Tanggal pelunasan dan pembayaran pemasok yang dibaca tiap putaran. */ MAKS = { hari: 3, bayar: 40 };
export async function putaranDana(kini = Date.now(), buka = resolveSyncCredentials): Promise<string[]> {
    const gagal: string[] = [], hariIni = hariIniWita(), dasar = tambahHari(hariIni, -1), langkah = async (nama: string, f: () => Promise<unknown>) => { try { await f(); } catch (e) { gagal.push(nama); console.error(`[dana] ${nama} gagal`, sebabGalat(e)); } };
    await langkah("angka principal", async () => {
        const [r] = await baris<{ pada: string | null; sampai: string | null }>(sql`SELECT max(dihitung_pada) AS pada, max(sampai)::text AS sampai FROM principal_angka`);
        if (!r?.pada || r.sampai !== dasar || kini - new Date(r.pada).getTime() >= HITUNG_MS) await hitungPrincipal(dasar);
    });
    await langkah("sumber dana otomatis", () => kaitkanOtomatis(hariIni));
    if (sibuk(kini)) return gagal;
    const { creds, error } = await buka().catch((e) => ({ creds: null, error: sebabGalat(e) }));
    if (!creds) { console.error(`[dana] Accurate dilewati: ${error}`); return gagal; }
    await langkah("daftar pemasok", async () => {
        const [r] = await baris<{ pada: string | null }>(sql`SELECT max(dibaca_pada) AS pada FROM pemasok_accurate`);
        if (!r?.pada || kini - new Date(r.pada).getTime() >= HITUNG_MS) await salinPemasok(creds, new Date(kini));
    });
    await langkah("potongan pembayaran pemasok", () => bacaBeli(creds, hariIni, MAKS.bayar));
    for (const t of await hariToko(hariIni, MAKS.hari).catch((e) => { gagal.push("tanggal kwitansi"); console.error("[dana] tanggal kwitansi gagal", sebabGalat(e)); return []; })) await langkah(`kwitansi toko ${t}`, () => bacaToko(creds, t));
    return gagal;
}
const g = globalThis as { __jadwalDana?: ReturnType<typeof setInterval>; __danaJalan?: boolean };
export function mulaiJadwalDana() {
    if (g.__jadwalDana) return;
    g.__jadwalDana = setInterval(() => {
        if (g.__danaJalan) return;
        g.__danaJalan = true;
        void terjadwal("dana", () => putaranDana()).catch((e) => console.error("[dana] jadwal gagal", sebabGalat(e))).finally(() => { g.__danaJalan = false; });
    }, JEDA_MS);
    g.__jadwalDana.unref?.();
}
