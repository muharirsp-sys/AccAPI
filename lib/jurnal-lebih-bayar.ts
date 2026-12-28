/**
 * Tujuan: Jurnal Umum untuk kelebihan transfer pelunasan pembelian (owner 16 Des 2026): debit utang usaha pemasok, kredit rekening
 *   bank, sebesar uang yang ditransfer di atas nilai Purchase Payment-nya. Keputusan murni, tanpa HTTP dan tanpa DB.
 * Caller: app/api/finance/jurnal-lebih-bayar/route.ts, app/api/finance/purchase-payment/{route,attempts/route}.ts, jurnal-lebih-bayar.test.ts.
 * Dependensi: lib/finance-ui (AKUN_UTANG, BATAS_LEBIH_BAYAR, rpPersis).
 * Main Functions: bacaLebihBayar, lebihTercatat, nomorJurnal, jurnalSubject, susunJurnal.
 * Side Effects: Tidak ada.
 */
import { AKUN_UTANG, BATAS_LEBIH_BAYAR, rpPersis } from "@/lib/finance-ui";

export const JURNAL_OPERATION = "journal-voucher/lebih-bayar";

const mikro = (x: number) => Math.round(x * 1e6) / 1e6;

/** Kelebihan yang dikirim peramban bersama Purchase Payment. undefined = tidak sah; 0 = pas (tidak ada jurnal). */
export function bacaLebihBayar(nilai: unknown, jumlahFaktur: number): number | undefined {
    if (nilai === undefined || nilai === null) return 0;
    if (typeof nilai !== "number" || !Number.isFinite(nilai) || nilai < 0 || nilai > BATAS_LEBIH_BAYAR * jumlahFaktur) return undefined;
    return nilai >= 0.01 ? mikro(nilai) : 0;
}

/** Kelebihan yang tersimpan di percobaan Purchase Payment (`outcome.lebih_bayar`); 0 = tidak ada, termasuk percobaan sebelum fitur ini. */
export const lebihTercatat = (outcome: unknown): number => {
    const n = Number((outcome as { lebih_bayar?: unknown } | null)?.lebih_bayar ?? 0);
    return Number.isFinite(n) && n >= 0.01 ? n : 0;
};

/** Nomor jurnal diturunkan dari nomor Purchase Payment, bukan penomoran otomatis: satu pembayaran = satu jurnal, bisa dicari pasti di
 *  Accurate sesudah jawaban hilang, dan kiriman kedua bernomor sama. */
export const nomorJurnal = (nomorPembayaran: string) => `LB.${nomorPembayaran.trim()}`;

export const jurnalSubject = (databaseId: string, nomorPembayaran: string) => `${databaseId}|${nomorPembayaran.trim().toUpperCase()}`;

/** Purchase Payment seperti yang TERSIMPAN di Accurate (purchase-payment/list.do). */
export type PembayaranAccurate = { number: string; transDate: string; bankNo: string; vendorNo: string; branchId: number };

/** Isi journal-voucher/bulk-save.do: tanggal, cabang, rekening, dan pemasok = milik Purchase Payment-nya di Accurate. */
export function susunJurnal(p: PembayaranAccurate, lebih: number, keterangan: string) {
    if (!/^\d{2}\/\d{2}\/\d{4}$/.test(p.transDate) || !p.bankNo || !p.vendorNo || !(p.branchId > 0)) {
        return { error: `Tanggal, rekening, pemasok, atau cabang pembayaran ${p.number} di Accurate tidak terbaca` };
    }
    if (!(lebih >= 0.01)) return { error: "Tidak ada kelebihan bayar yang perlu dijurnal" };
    return {
        item: {
            number: nomorJurnal(p.number), transDate: p.transDate, branchId: p.branchId,
            description: `LEBIH BAYAR ${rpPersis(lebih)} atas ${p.number}${keterangan ? ` | ${keterangan}` : ""}`.slice(0, 250),
            detailJournalVoucher: [
                { accountNo: AKUN_UTANG.no, amount: mikro(lebih), amountType: "DEBIT", subsidiaryType: "VENDOR", vendorNo: p.vendorNo },
                { accountNo: p.bankNo, amount: mikro(lebih), amountType: "CREDIT" },
            ],
        },
    };
}
