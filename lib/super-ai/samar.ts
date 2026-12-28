/*
 * Tujuan: Penyamaran sebelum apa pun dikirim ke penyedia AI (owner Q3: nama, dokumen asli, dan nominal rinci tetap di AccAPI). Pertanyaan disaring dengan DAFTAR IZIN: hanya kata
 *   umum yang dikenal yang boleh keluar, sisanya (nama toko, nama orang, kode, angka) menjadi sandi [N1], [K1]. Isi yang sudah jadi diperiksa sekali lagi tepat sebelum dikirim.
 * Caller: lib/super-ai/{asisten,penyedia}. Dependensi: ./kata-umum. Main Functions: buatKosakata, samarkan, satukanAngka, pasangKembali, adaAngkaKarangan, periksaKeluar. Side Effects: tidak ada (murni). Uji: ./samar.test.ts.
 */
import { KATA_UMUM, LAZIM_NAMA } from "./kata-umum";

/** Kata dari panduan bawaan yang ditulis HURUF BESAR (nama principal, singkatan) tidak ikut: hanya bentuk huruf kecilnya yang dianggap kata umum. */
export function buatKosakata(teks: readonly string[]): Set<string> {
    const s = new Set(KATA_UMUM);
    for (const t of teks) for (const k of t.match(/(?<![\p{L}\d])\p{Ll}{2,}(?![\p{L}\d])/gu) ?? []) s.add(k);
    for (const k of LAZIM_NAMA) s.delete(k);
    return s;
}
const AKHIRAN = /(nya|kah|lah|pun)$/;
export function samarkan(tanya: string, kosakata: ReadonlySet<string>): { teks: string; ganti: Record<string, string> } {
    const ganti: Record<string, string> = {}, sandi = new Map<string, string>(), n = { N: 0, K: 0 };
    const teks = tanya.replace(/[\p{L}\p{N}](?:[\p{L}\p{N}]|[./_@'-](?=[\p{L}\p{N}]))*/gu, (k) => {
        const kecil = k.toLowerCase();
        if (/^\p{L}+$/u.test(k) && (kosakata.has(kecil) || kosakata.has(kecil.replace(AKHIRAN, "")))) return kecil;
        const jenis = /\p{N}/u.test(k) ? "K" : "N", ada = sandi.get(kecil);
        if (ada) return ada;
        const s = `[${jenis}${++n[jenis]}]`;
        sandi.set(kecil, s); ganti[s] = k;
        return s;
    });
    return { teks, ganti };
}
export const pasangKembali = (teks: string, ganti: Record<string, string>) => teks.replace(/\[[NK]\d+\]|\bB\d+\b/g, (s) => ganti[s] ?? s);
/** Semua angka sudah menjadi sandi sebelum dikirim, jadi angka biasa atau sandi yang tidak dikenal di jawabannya adalah karangan. */
export const adaAngkaKarangan = (teks: string, ganti: Record<string, string>) => /\p{N}/u.test(teks.replace(/\[[NK]\d+\]/g, (s) => (Object.hasOwn(ganti, s) ? "" : s)));

const KALI: Record<string, number> = { juta: 1e6, jt: 1e6, ribu: 1e3, rb: 1e3, miliar: 1e9, milyar: 1e9 };
/** "7,5 juta" ditulis utuh menjadi 7.500.000 sebelum disamarkan: penyamaran memecah di koma dan menyembunyikan kata "juta", jadi bilangannya akan terbaca lain. Persen dan lama waktu berkoma memakai titik. */
export const satukanAngka = (t: string) => t.replace(/(?<![\d.,])(\d+(?:\.\d{3})*)(?:[.,](\d{1,2}))?\s*(juta|jt|ribu|rb|miliar|milyar)(?![\p{L}\d])/giu, (_, bulat: string, pecah: string | undefined, s: string) => Math.round(Number(`${bulat.replace(/\./g, "")}.${pecah ?? 0}`) * KALI[s.toLowerCase()]).toLocaleString("id-ID"))
    .replace(/(\d),(\d{1,2}(?=\s*(?:persen|%))|\d(?=\s*(?:jam|hari|minggu|bulan)))/gi, "$1.$2");
/** Pemeriksaan terakhir atas isi yang akan dikirim. `rahasia` = nilai asli yang disamarkan (nama barang, toko, kode). null = aman. */
export function periksaKeluar(isi: string, rahasia: readonly string[]): "nominal" | "kontak" | "nama" | null {
    if (/\bRp\b|\d{1,3}(?:[.,]\d{3}){1,}|\d{5,}/i.test(isi.replace(/\d{4}-\d{2}-\d{2}/g, ""))) return "nominal";
    if (/[\w.+-]+@[\w-]+\.\w+|\+62|\b08\d{2}/.test(isi)) return "kontak";
    // Dicocokkan per kata utuh: "kena" bukan bagian dari "kenapa".
    const rata = (x: string) => ` ${x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `, kecil = rata(isi);
    return rahasia.some((r) => r.trim().length >= 4 && kecil.includes(rata(r))) ? "nama" : null;
}
