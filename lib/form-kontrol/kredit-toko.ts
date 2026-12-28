/*
 * Tujuan: Alasan "toko masih punya tagihan" hanya sah bila Accurate memang menahan order toko itu (owner 26 Des 2026): nota lewat batas hari, piutang lewat limit, atau toko ditahan.
 * Caller: app/api/form-kontrol/{visit,order-kunjungan,merchandising}/route.ts, ./tulis.ts. Dependensi: ./db (pelangganCabang), lib/kredit/{db,aturan}.
 * Main Functions: kreditToko, tolakAlasanTagihan. Side Effects: tidak ada (baca Postgres; batas dan nota disalin dari Accurate).
 */
import type { GalatOrder } from "@/lib/order-cabang";
import { ringkasKredit, type KreditToko } from "@/lib/kredit/aturan";
import { posisiToko } from "@/lib/kredit/db";
import { sebabGalat } from "@/lib/sebab-galat";
import { pelangganCabang } from "./db";
import { isKodeNoo } from "./noo-aturan";

/** null = tidak diketahui (toko belum pelanggan cabang ini, atau data tidak terbaca): alasannya tidak dikunci. */
export async function kreditToko(custCode: string, principle: string): Promise<KreditToko | null> {
    if (isKodeNoo(custCode)) return null;
    try {
        const no = (await pelangganCabang([custCode], principle))(custCode)?.customerNo, p = no ? (await posisiToko([no])).get(no)?.sendiri : null;
        return p ? ringkasKredit(p) : null;
    } catch (e) {
        console.error("[kredit kunjungan]", sebabGalat(e));
        return null;
    }
}
/** null = alasannya boleh. Panggil hanya untuk pilihan baru; yang sudah tersimpan tidak diperiksa ulang. */
export async function tolakAlasanTagihan(custCode: string, principle: string): Promise<GalatOrder | null> {
    const k = await kreditToko(custCode, principle);
    return k && !k.tahan ? { status: 409, kode: "MASIH_BISA_ORDER", error: `${k.teks} Order masih bisa diinput, jadi pilih alasan lain.` } : null;
}
