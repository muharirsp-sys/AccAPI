/*
 * Tujuan: Satu hak insentif hanya punya satu jalur pembayaran (owner Q378, Q404): yang dimasukkan ke gaji tidak bisa dibayar di Insentif Sales, dan sebaliknya. Kedua sisi mengambil kunci yang sama sebelum memeriksa.
 * Caller: app/api/insentif-sales/payments, ./insentif, ./periode. Uji: ./gaji-pg.test.ts, lib/insentif-payment-pg.test.ts. Dependensi: ./dasar. Main Functions: kunciHak, tolakJalurGaji, kunciHakSama. Side Effects: advisory lock sampai transaksi selesai.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/lib/gudang/cermin";
import { kunciBulan, namaBulan } from "./dasar";

export type KunciHak = { kode: string; principle: string; tahun: number; bulan: number };
export const kunciHakSama = (h: KunciHak) => `${h.kode}|${h.principle}|${kunciBulan(h.tahun, h.bulan)}`;
export const kunciHak = (x: Pick<Tx, "execute">, h: KunciHak) => x.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`insentif_hak|${kunciHakSama(h)}`}))`);
/** Dipanggil di transaksi yang akan menulis incentive_payments. null = boleh. Yang sudah lunas dijaga aturan Insentif Sales sendiri. */
export async function tolakJalurGaji(x: Pick<Tx, "execute">, h: KunciHak): Promise<string | null> {
    await kunciHak(x, h);
    const [r] = (await x.execute(sql`SELECT p.bulan, bool_or(h.status = 'gaji') AS menunggu FROM hr.insentif_hak h JOIN hr.gaji_periode p ON p.id = h.periode_id WHERE h.sales_code = ${h.kode} AND h.principle = ${h.principle} AND h.tahun = ${h.tahun} AND h.bulan = ${h.bulan} AND h.status <> 'lepas' AND NOT EXISTS (SELECT 1 FROM incentive_payments b WHERE b.sales_code = h.sales_code AND b.principle = h.principle AND b.period_year = h.tahun AND b.period_month = h.bulan AND b.payment_status = 'lunas') GROUP BY p.bulan ORDER BY p.bulan LIMIT 1`)).rows as { bulan: string; menunggu: boolean }[];
    return r ? `Insentif ini dibayar lewat gaji ${namaBulan(r.bulan)}, jadi tidak bisa dicatat di sini.${r.menunggu ? " Keluarkan dulu dari gaji bila mau dibayar terpisah." : ""}` : null;
}
