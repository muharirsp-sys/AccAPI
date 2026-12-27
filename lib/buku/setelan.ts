/*
 * Tujuan: Setelan Tutup Buku: akun perantara beserta batas umurnya, penanggung jawab dan batas waktu tiap syarat, dan syarat yang dinyatakan orang (owner Q566, Q579).
 * Caller: ./cocok, ./syarat, ./db, ./lihat. Uji: ./buku-pg.test.ts. Dependensi: ./aturan, lib/gudang/aturan. Main Functions: muatSetelan, uraiSetelan. Side Effects: SELECT app_setting('buku').
 */
import { eq } from "drizzle-orm";
import { appSetting } from "@/db/schema";
import { db } from "@/lib/db";
import { teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { BAGIAN_BUKU, PERANTARA_BAWAAN, SYARAT, SYARAT_ORANG_BAWAAN, UMUR_PERANTARA, type BagianBuku, type KunciSyarat, type SyaratOrang } from "./aturan";

export const KUNCI_SETELAN = "buku";
export type AturSyarat = { pic: string; hari: number };
export type Setelan = { perantara: Record<string, { pic: string; hari: number }>; syarat: Record<KunciSyarat, AturSyarat>; orang: SyaratOrang[]; olehNama: string; versi: string };
export async function muatSetelan(x: Pick<Tx, "select"> = db): Promise<Setelan> {
    const [r] = await x.select().from(appSetting).where(eq(appSetting.key, KUNCI_SETELAN)), o = (r ? JSON.parse(r.value) : {}) as Partial<Setelan>;
    return {
        perantara: o.perantara ?? Object.fromEntries(PERANTARA_BAWAAN.map((a) => [a, { pic: "", hari: UMUR_PERANTARA }])),
        syarat: Object.fromEntries((Object.keys(SYARAT) as KunciSyarat[]).map((k) => [k, { pic: o.syarat?.[k]?.pic ?? "", hari: o.syarat?.[k]?.hari ?? SYARAT[k].hari }])) as Setelan["syarat"],
        orang: o.orang ?? [...SYARAT_ORANG_BAWAAN], olehNama: o.olehNama ?? "", versi: r?.updatedAt.toISOString() ?? "",
    };
}
const hariSah = (v: unknown, maks: number) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= maks ? v as number : null);
/** Isian dari layar; null = ada yang tidak dikenal atau di luar batas. Akun perantara hanya boleh akun yang saldonya pernah terbaca. */
export function uraiSetelan(b: Record<string, unknown>, akun: ReadonlySet<string>): Pick<Setelan, "perantara" | "syarat" | "orang"> | null {
    const p = Object.entries((b.perantara ?? {}) as Record<string, { pic?: unknown; hari?: unknown }>), s = (b.syarat ?? {}) as Record<string, { pic?: unknown; hari?: unknown }>, orang = b.orang;
    if (p.length > 60 || !Array.isArray(orang) || orang.length > 30) return null;
    const perantara: Setelan["perantara"] = {}, syarat = {} as Setelan["syarat"], daftar: SyaratOrang[] = [];
    for (const [a, v] of p) { const hari = hariSah(v?.hari, 365); if (!akun.has(a) || hari === null) return null; perantara[a] = { pic: teks(v.pic, 80), hari }; }
    for (const k of Object.keys(SYARAT) as KunciSyarat[]) { const hari = hariSah(s[k]?.hari, 28); if (hari === null) return null; syarat[k] = { pic: teks(s[k].pic, 80), hari }; }
    for (const v of orang as Record<string, unknown>[]) {
        const kunci = teks(v?.kunci, 40), nama = teks(v?.nama, 160), bagian = teks(v?.bagian, 20), hari = hariSah(v?.hari, 28);
        if (!/^[a-z0-9-]{2,40}$/.test(kunci) || Object.hasOwn(SYARAT, kunci) || !nama || !Object.hasOwn(BAGIAN_BUKU, bagian) || hari === null || daftar.some((x) => x.kunci === kunci)) return null;
        daftar.push({ kunci, nama, bagian: bagian as BagianBuku, pic: teks(v.pic, 80), hari });
    }
    return { perantara, syarat, orang: daftar };
}
