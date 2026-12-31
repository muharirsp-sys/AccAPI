/*
 * Tujuan: Aturan MURNI pembagian Incaso (owner 26 Des 2026: "setiap Incaso menangani sales yang berbeda"). Toko khusus (jaringan, CLT, NKA) menang atas
 *   sales: berkas kerja Incaso Desember 2026 menunjukkan toko itu dipegang satu Incaso, siapa pun salesnya.
 * Caller: ./incaso-db dan ./incaso-akun (server), app/(dashboard)/tagihan-kunjungan/{TagihanKunjungan,FormTagihan,PembagianIncaso}.tsx. Uji: ./incaso.test.ts.
 * Dependensi: ./constants (kodeJksUntuk). Main Functions: pencariIncaso, uraiTempelan, rapikanNama. Side Effects: tidak ada.
 */
import { kodeJksUntuk } from "./constants";

export type Bagian = { jenis: "sales" | "toko"; kode: string; nama: string; incaso: string | null };
/** Akun yang bisa dibatasi ke satu Incaso; incaso null = melihat semua (./incaso-akun). */
export type AkunIncaso = { id: string; nama: string; email: string; incaso: string | null };
/** Pilihan layar: null = semua, "" = yang belum dibagi, selain itu nama Incaso. */
export type PilihanIncaso = string | null;
export const PANJANG_NAMA = 40;

export const rapikanNama = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();

/**
 * Incaso yang memegang satu nota: toko khusus dulu, lalu sales yang membawanya. null = belum dibagi. Nota yang ditambah lewat nomor dan kunjungan luar rute membawa
 * kode pelanggan Accurate (berakhiran divisi), jadi kode dasarnya ikut dicari; yang tersimpan selalu kode dasar (./incaso-db kenaliKode).
 */
export function pencariIncaso(bagian: readonly { jenis: string; kode: string; incaso: string | null }[]) {
    const peta = new Map(bagian.filter((b) => b.incaso).map((b) => [`${b.jenis}|${b.kode}`, b.incaso!]));
    return (custCode: string | null, salesCode: string): string | null => kodeJksUntuk(custCode ?? "").map((k) => peta.get(`toko|${k}`)).find(Boolean) || peta.get(`sales|${salesCode}`) || null;
}
export const cocokPilihan = (pilih: PilihanIncaso, incaso: string | null) => pilih === null || (incaso ?? "") === pilih;

/** Dua kolom pertama dari Excel: kode (sales atau toko), lalu nama Incaso; kolom berikutnya diabaikan. Baris judul dan baris kosong dilewati; nama kosong atau "-" = dilepas. */
export function uraiTempelan(teks: string): { rows: { kode: string; incaso: string | null }[]; ganda: string[] } {
    const per = new Map<string, string | null>(), ganda = new Set<string>();
    for (const baris of teks.split(/\r?\n/)) {
        const [kode, incasoBaris] = baris.split(baris.includes("\t") ? "\t" : /[;,]/), k = rapikanNama(kode).toUpperCase();
        if (!k || /^KODE\b/.test(k)) continue;
        const nama = rapikanNama(incasoBaris), incaso = nama === "" || nama === "-" ? null : nama;
        if (per.has(k) && per.get(k) !== incaso) ganda.add(k);
        per.set(k, incaso);
    }
    return { rows: [...per].map(([kode, incaso]) => ({ kode, incaso })), ganda: [...ganda] };
}
