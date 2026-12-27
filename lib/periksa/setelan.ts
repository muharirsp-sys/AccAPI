/*
 * Tujuan: Batas pemeriksaan otomatis yang bisa diubah pemilik kontrol, dan pemeriksaan yang dimatikan beserta alasannya (owner Q613, Q617).
 * Caller: ./uji, ./db, ./lihat. Uji: ./periksa-pg.test.ts. Dependensi: ./aturan. Main Functions: muatSetelan, uraiSetelan. Side Effects: SELECT app_setting('periksa').
 */
import { eq } from "drizzle-orm";
import { appSetting } from "@/db/schema";
import { db } from "@/lib/db";
import type { Tx } from "@/lib/gudang/cermin";
import { UJI_SAH, batasUji, type KunciUji } from "./aturan";

export const KUNCI_SETELAN = "periksa";
export type Setelan = { batas: Partial<Record<KunciUji, number>>; mati: KunciUji[]; olehNama: string; versi: string };
export async function muatSetelan(x: Pick<Tx, "select"> = db): Promise<Setelan> {
    const [r] = await x.select().from(appSetting).where(eq(appSetting.key, KUNCI_SETELAN)), o = (r ? JSON.parse(r.value) : {}) as Partial<Setelan>;
    return { batas: Object.fromEntries(UJI_SAH.flatMap((k) => { const b = batasUji(k); return b ? [[k, o.batas?.[k] ?? b.awal]] : []; })), mati: (o.mati ?? []).filter((k) => UJI_SAH.includes(k)), olehNama: o.olehNama ?? "", versi: r?.updatedAt.toISOString() ?? "" };
}
/** Isian dari layar; null = ada yang tidak dikenal atau di luar batas. */
export function uraiSetelan(b: Record<string, unknown>): Pick<Setelan, "batas" | "mati"> | null {
    const batas: Setelan["batas"] = {}, isi = (b.batas ?? {}) as Record<string, unknown>, mati = Array.isArray(b.mati) ? [...new Set(b.mati)] : null;
    if (!mati || mati.some((k) => !UJI_SAH.includes(k as KunciUji))) return null;
    for (const k of UJI_SAH) { const a = batasUji(k), v = isi[k]; if (!a) continue; if (typeof v !== "number" || !Number.isFinite(v) || v < 1 || v > a.maks || (!a.uang && !Number.isInteger(v))) return null; batas[k] = v; }
    return { batas, mati: mati as KunciUji[] };
}
