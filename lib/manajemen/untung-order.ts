/*
 * Tujuan: Tanda untung rendah saat order dibuat (owner Q301): untung tiap barang dibanding batas yang ditetapkan perusahaan. Potongan yang ditanggung principal dihitung kembali sebagai penjualan, karena uangnya diganti.
 *   Hanya tanda, tidak menahan order. Angka untung dan batasnya hanya untuk yang boleh membuka laba; pembuat order hanya tahu barang mana yang di bawah batas. Barang bonus promo tidak ikut dihitung.
 * Caller: app/api/orders/preview, app/api/orders/[id]/untung. Uji: ./manajemen-pg.test.ts. Dependensi: ./db (batas untung), item, branch, gudang_lpb (harga beli terakhir, sebelum PPN), lib/order-cabang (isi satuan). Main Functions: untungTipis. Side Effects: DB read.
 */
import { sql } from "drizzle-orm";
import { baris } from "@/lib/gudang/db";
import { rasioSatuan } from "@/lib/order-cabang";
import { muatSetelan } from "./db";

/** `untung` = bagian dari penjualan; null = dijual tanpa nilai. Keduanya hanya dikirim ke yang boleh melihat laba. */
export type TandaUntung = { code: string; unit: string; nama: string; untung?: number | null; batas?: number };
type BarisOrder = { code: string; unit: string; quantity: string | number; net: string | number };
/** `dukungan` = potongan tanggungan principal per "KODE|SATUAN", dari FastAPI. Barang tanpa batas, tanpa harga beli, atau satuannya tidak dikenal tidak dinilai. */
export async function untungTipis(lines: readonly BarisOrder[], dukungan: Readonly<Record<string, string>>, angka: boolean): Promise<TandaUntung[]> {
    const { batas } = await muatSetelan(), kode = [...new Set(lines.map((l) => l.code).filter(Boolean))];
    if (!Object.keys(batas).length || !kode.length) return [];
    const daftar = sql.join(kode.map((k) => sql`${k}`), sql`, `), barang = new Map((await baris<{ no: string; nama: string; divisi: string; harga: number } & Parameters<typeof rasioSatuan>[0]>(sql`
        SELECT DISTINCT ON (i.no) i.no, i.name AS nama, upper(btrim(b.name)) AS divisi, h.harga::float8 AS harga, i.unit1_name AS "unit1Name", i.unit2_name AS "unit2Name", i.unit3_name AS "unit3Name", i.unit4_name AS "unit4Name", i.unit5_name AS "unit5Name", i.ratio2, i.ratio3, i.ratio4, i.ratio5
        FROM item i JOIN branch b ON b.id = i.branch_id JOIN LATERAL (SELECT harga FROM gudang_lpb WHERE item_no = i.no AND harga > 0 ORDER BY tanggal DESC, lpb_id DESC LIMIT 1) h ON true WHERE i.no IN (${daftar}) ORDER BY i.no, i.suspended`)).map((b) => [b.no, b]));
    return lines.flatMap((l): TandaUntung[] => {
        const b = barang.get(l.code), isi = b && rasioSatuan(b)[l.unit.trim().toUpperCase()], minimal = b && (batas[b.divisi] ?? batas[""]);
        if (!b || !isi || minimal === undefined) return [];
        const jual = Number(l.net) + Number(dukungan[`${l.code}|${l.unit}`] ?? 0), modal = b.harga * isi * Number(l.quantity);
        if (!Number.isFinite(jual) || !(modal > 0) || (jual > 0 && (jual - modal) / jual >= minimal)) return [];
        return [{ code: l.code, unit: l.unit, nama: b.nama, ...(angka ? { untung: jual > 0 ? (jual - modal) / jual : null, batas: minimal } : {}) }];
    });
}
