/*
 * Tujuan: Divisi pemilik satu dokumen retur Accurate (owner 23 Des 2026: "data retur harus dikunci per divisi"). Salinan sales_return tidak menyimpan cabang dan
 *   satu kode toko kadang diretur di divisi lain, jadi divisinya dibaca dari seri nomor returnya: di Accurate tiap divisi punya penomoran sendiri ("Retur Penjualan Heinz" = RJN/2612/HZ…).
 * Caller: lib/pelanggan/db, lib/kpi-sales-db, lib/kpi/db. Dependensi: drizzle-orm.
 * Main Functions: SERI_DIVISI, divisiRetur. Side Effects: tidak ada.
 * ponytail: peta tetap, dicocokkan 23 Des 2026 dengan 135 ribu faktur berseri sama yang cabangnya tersimpan (2 beda). Divisi baru = tambah satu baris di sini; selama
 *   belum ditambah, returnya tidak terlihat oleh akun yang dibatasi divisi. Retur lama SRT (sampai April 2026) juga tidak menyebut divisi.
 */
import { sql, type SQL } from "drizzle-orm";

export const SERI_DIVISI: Record<string, string> = {
    AB: "ABC", CL: "PRIMARASA", CS: "CUSSONS", DL: "DOLPHIN", EN: "ENERGIZER", FR: "FORISA", FRMT: "FORISA - MT", GD: "GODREJ", HZ: "HEINZ", KN: "KINO NON FOOD", M1: "MIX FOOD",
    M2: "MIX NON FOOD", MS: "MOTASA", MSM: "MSM", MT: "MONTISS", PT: "PURATOS", RB: "RECKITT", RC: "URC", SZ: "SHINZUI", UN: "UNIBIS", VI: "VINDA",
};
/** Nama divisi (huruf besar, sama dengan kunciPrincipal) dari kolom nomor retur; NULL = nomornya tidak menyebut divisi, jangan ditebak untuk akun yang dibatasi divisi. */
export const divisiRetur = (nomor: SQL) => sql`(${JSON.stringify(SERI_DIVISI)}::jsonb ->> substring(${nomor} from '^RJN/[0-9]+/(M[0-9]|[A-Z]+)[0-9]'))`;
