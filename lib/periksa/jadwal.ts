/*
 * Tujuan: Pemeriksaan otomatis dijalankan di belakang layar tiap 3 jam di luar jam sinkron, supaya daftarnya sudah siap sebelum dibuka (owner Q587). Yang gagal dicoba lagi pada putaran berikutnya.
 * Caller: instrumentation.ts. Uji: ./periksa-pg.test.ts (putaranPeriksa). Dependensi: ./uji, lib/kas/jadwal (sibuk). Main Functions: putaranPeriksa, mulaiJadwalPeriksa. Side Effects: lihat ./uji.
 */
import { sql } from "drizzle-orm";
import { hariIniWita } from "@/lib/accurate-baca";
import { baris } from "@/lib/gudang/db";
import { sibuk } from "@/lib/kas/jadwal";
import { terjadwal } from "@/lib/otomatis/catat";
import { sebabGalat } from "@/lib/sebab-galat";
import { UJI_SAH } from "./aturan";
import { jalankanUji, modulUji } from "./uji";

const JEDA_MS = 10 * 60_000, UMUR_MS = 3 * 3_600_000;
export async function putaranPeriksa(kini = Date.now()): Promise<string[]> {
    if (sibuk(kini)) return [];
    const kapan = new Map((await baris<{ m: string; t: string }>(sql`SELECT module AS m, last_sync_timestamp AS t FROM sync_state WHERE module LIKE 'uji:%'`)).map((r) => [r.m, Date.parse(r.t)]));
    return jalankanUji(hariIniWita(), UJI_SAH.filter((k) => !(kini - (kapan.get(modulUji(k)) ?? 0) < UMUR_MS)), new Date(kini));
}
const g = globalThis as { __jadwalPeriksa?: ReturnType<typeof setInterval>; __periksaJalan?: boolean };
export function mulaiJadwalPeriksa() {
    if (g.__jadwalPeriksa) return;
    g.__jadwalPeriksa = setInterval(() => {
        if (g.__periksaJalan) return;
        g.__periksaJalan = true;
        void terjadwal("periksa", () => putaranPeriksa()).catch((e) => console.error("[periksa] jadwal gagal", sebabGalat(e))).finally(() => { g.__periksaJalan = false; });
    }, JEDA_MS);
    g.__jadwalPeriksa.unref?.();
}
