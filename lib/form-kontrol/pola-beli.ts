/*
 * Tujuan: Pola pembelian satu toko untuk satu principal dari omzet_barang_hari (owner 22 Des 2026): kartu toko (Q1046), "berpotensi repeat order" dan
 *   "turun pembelian" (Q1110), serta usulan frekuensi kunjungan (Q1169).
 * Caller: lib/form-kontrol/beranda-sales.ts, lib/kpi-sales-db.ts. Dependensi: ./saran-stok (selisihHari). Main Functions: polaBeli, usulanFrekuensi.
 * Side Effects: tidak ada (murni).
 */
import { selisihHari } from "./saran-stok";

export type HariBeli = { tanggal: string; dpp: number };
export type PolaBeli = { terakhir: string | null; hariSejak: number | null; kali: number; rata: number;
    /** Median jarak antarpembelian (hari); null = kurang dari 3 interval. */
    interval: number | null; repeat: boolean;
    /** Penurunan 30 hari terakhir terhadap rata-rata per 30 hari pada 90 hari sebelumnya (persen); null = data kurang atau tidak turun ≥ 30%. */
    turun: number | null };
export const AMBANG_TURUN = 30, MIN_INTERVAL = 3;
const median = (x: number[]) => { const s = [...x].sort((a, b) => a - b), t = s.length >> 1; return s.length % 2 ? s[t] : (s[t - 1] + s[t]) / 2; };

/** `hari` = satu baris per tanggal pembelian (dpp > 0), urut tanggal naik, ±180 hari ke belakang. */
export function polaBeli(hari: readonly HariBeli[], hariIni: string): PolaBeli {
    const h = hari.filter((x) => x.dpp > 0 && x.tanggal <= hariIni), akhir = h.at(-1)?.tanggal ?? null;
    const jarak = h.slice(1).map((x, i) => selisihHari(h[i].tanggal, x.tanggal));
    const interval = jarak.length >= MIN_INTERVAL ? median(jarak) : null, sejak = akhir ? selisihHari(akhir, hariIni) : null;
    const jumlah = (a: number, b: number) => h.filter((x) => { const n = selisihHari(x.tanggal, hariIni); return n >= a && n < b; });
    const dulu = jumlah(30, 120), kini = jumlah(0, 30).reduce((n, x) => n + x.dpp, 0), dasar = dulu.reduce((n, x) => n + x.dpp, 0) / 3;
    const turun = dulu.length >= 2 && dasar > 0 ? Math.round((1 - kini / dasar) * 100) : 0;
    return { terakhir: akhir, hariSejak: sejak, kali: h.length, rata: h.length ? Math.round(h.reduce((n, x) => n + x.dpp, 0) / h.length) : 0, interval,
        repeat: interval !== null && sejak !== null && sejak >= interval && sejak <= interval * 3, turun: turun >= AMBANG_TURUN ? turun : null };
}

export type UsulanFrekuensi = { sekarang: number; usulan: number; jenis: "tingkatkan" | "kurangi" | "evaluasi"; kalimat: string };
/**
 * Pola JKS yang ada: 1, 2, atau 4 kunjungan per bulan (28, 14, 7 hari). Null = tidak cukup bukti atau sudah sesuai. Kurangi hanya bila tidak ada nota
 * belum lunas (Q1113–Q1114: penagihan tetap), dan jarak kunjungan usulan tidak lebih panjang dari pola belinya.
 */
export function usulanFrekuensi(perBulan: number, p: PolaBeli, adaNota: boolean): UsulanFrekuensi | null {
    if (p.interval === null || !(perBulan > 0)) return null;
    const jarak = Math.round(28 / perBulan), cocok = p.interval >= 25 ? 1 : p.interval >= 12 ? 2 : 4, beli = Math.round(p.interval);
    if (cocok > perBulan) return { sekarang: perBulan, usulan: cocok, jenis: "tingkatkan", kalimat: `Toko membeli tiap ±${beli} hari, dikunjungi tiap ${jarak} hari.` };
    if (cocok < perBulan && jarak * 1.7 <= p.interval) {
        return { sekarang: perBulan, usulan: adaNota ? perBulan : cocok, jenis: adaNota ? "evaluasi" : "kurangi",
            kalimat: `Toko membeli tiap ±${beli} hari, dikunjungi tiap ${jarak} hari.${adaNota ? " Masih ada nota belum lunas, jadi frekuensi belum diusulkan turun." : ""}` };
    }
    return null;
}
