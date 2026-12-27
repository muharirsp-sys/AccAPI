/*
 * Tujuan: Aturan murni ruangan, pemesanan fasilitas bersama, pemeriksaan berkala, dan biaya rutin (owner Q535-Q540, Q543).
 * Caller: lib/umum/{tempat,rutin}, app/api/umum, app/(dashboard)/{umum,saya}, db/schema (tipe). Uji: ./tempat-aturan.test.ts. Dependensi: lib/hr/aturan (geser, selisihHari).
 * Main Functions: periksaPesan, cekBerikut, uraiButir, awalPeriode, bulanJatuh, tanggalJatuh, nilaiRutin. Side Effects: tidak ada.
 */
import { geser, selisihHari } from "../hr/aturan";

// ---------------------------------------------------------------- pemesanan (Q536, Q537)
export const STATUS_PESAN = { dipesan: "Dipesan", batal: "Dibatalkan", kembali: "Sudah selesai" } as const;
export type StatusPesan = keyof typeof STATUS_PESAN;
export const PESAN_DEPAN = 90, PESAN_LAMA_JAM = { ruang: 16, aset: 24 * 14 } as const;
const JAM = 3_600_000;
/** Kalimat = tidak bisa dipesan. `mulai` boleh paling lama satu jam yang lalu, supaya ruangan yang langsung dipakai tetap tercatat. */
export function periksaPesan(mulai: Date | null, selesai: Date | null, jenis: "ruang" | "aset", kini: Date): string | null {
    if (!mulai || !selesai) return "Isi waktu mulai dan selesainya.";
    if (selesai <= mulai) return "Waktu selesainya harus sesudah waktu mulai.";
    if (mulai.getTime() < kini.getTime() - JAM) return "Waktu mulainya sudah lewat.";
    if (mulai.getTime() > kini.getTime() + PESAN_DEPAN * 24 * JAM) return `Pemesanan paling jauh ${PESAN_DEPAN} hari ke depan.`;
    return selesai.getTime() - mulai.getTime() > PESAN_LAMA_JAM[jenis] * JAM ? jenis === "ruang" ? "Ruangan dipesan paling lama 16 jam sekali pesan." : "Barang dipesan paling lama 14 hari sekali pesan." : null;
}

// ---------------------------------------------------------------- pemeriksaan berkala (Q543)
export type ButirTempat = { nama: string; standar: string };
export type HasilButir = { nama: string; baik: boolean; ket: string };
/** Yang pertama jatuh di tanggal mulai; berikutnya dihitung dari pemeriksaan terakhir, jadi yang terlambat tidak menumpuk. */
export function cekBerikut(c: { mulai: string; tiap: number }, terakhir: string | null, hariIni: string): { tanggal: string; telat: number } {
    const tanggal = terakhir ? geser(terakhir, c.tiap) : c.mulai;
    return { tanggal, telat: Math.max(0, selisihHari(tanggal, hariIni)) };
}
/** Kalimat = belum lengkap. */
export function uraiButir(v: unknown, butir: readonly ButirTempat[]): HasilButir[] | string {
    const isi = new Map((Array.isArray(v) ? v as Record<string, unknown>[] : []).map((x) => [String(x?.nama ?? ""), x])), hasil: HasilButir[] = [];
    for (const b of butir) {
        const x = isi.get(b.nama), ket = typeof x?.ket === "string" ? x.ket.replace(/\s+/g, " ").trim().slice(0, 200) : "";
        if (typeof x?.baik !== "boolean") return `Isi hasil ${b.nama}.`;
        if (!x.baik && !ket) return `Tulis masalahnya di ${b.nama}.`;
        hasil.push({ nama: b.nama, baik: x.baik, ket });
    }
    return hasil;
}

// ---------------------------------------------------------------- biaya rutin (Q538, Q539)
export const KELOMPOK_RUTIN = { listrik: "Listrik dan air", komunikasi: "Internet dan telepon", fasilitas: "Kebersihan dan keamanan", sewa: "Sewa", langganan: "Langganan digital", perawatan: "Perawatan berkala", administrasi: "Administrasi" } as const;
export type KelompokRutin = keyof typeof KELOMPOK_RUTIN;
export const TIAP = { 1: "Setiap bulan", 2: "Dua bulan sekali", 3: "Tiga bulan sekali", 6: "Enam bulan sekali", 12: "Setahun sekali" } as const;
const urutBulan = (b: string) => Number(b.slice(0, 4)) * 12 + Number(b.slice(5, 7)) - 1;
export type JadwalRutin = { tiap: number; tanggal: number; mulai: string; sampai: string | null };
/** Bulan tagihan yang menanggung `bulan`; null = di luar masanya. Tagihan tiga bulanan yang dibayar terlambat sebulan tetap masuk tagihannya sendiri. */
export function awalPeriode(r: JadwalRutin, bulan: string): string | null {
    const n = urutBulan(bulan) - urutBulan(r.mulai.slice(0, 7)), u = urutBulan(bulan) - (n % r.tiap);
    return n < 0 || (r.sampai && bulan > r.sampai.slice(0, 7)) ? null : `${Math.floor(u / 12)}-${String(u % 12 + 1).padStart(2, "0")}`;
}
/** Bulan ini ada tagihannya atau tidak. */
export function bulanJatuh(r: JadwalRutin, bulan: string): boolean {
    const n = urutBulan(bulan) - urutBulan(r.mulai.slice(0, 7));
    return n >= 0 && n % r.tiap === 0 && (!r.sampai || bulan <= r.sampai.slice(0, 7));
}
/** Tanggal 31 di bulan yang lebih pendek jatuh di hari terakhirnya. */
export function tanggalJatuh(bulan: string, tanggal: number): string {
    const akhir = new Date(Date.UTC(Number(bulan.slice(0, 4)), Number(bulan.slice(5, 7)), 0)).getUTCDate();
    return `${bulan}-${String(Math.min(tanggal, akhir)).padStart(2, "0")}`;
}
export const NAIK_RUTIN = 20, BULAN_BANDING = 6, TENGGANG_CATAT = 10;
export type BulanRutin = { bulan: string; nilai: number | null; pakai: number | null; /** Banyaknya faktur penjualan bulan itu; null = belum diketahui. */ faktur: number | null };
export type NilaiRutin = { /** Bulan terakhir yang sudah ada nilainya. */ akhir: BulanRutin | null; biasa: number | null; naik: number | null; naikPakai: number | null; naikFaktur: number | null; periksa: boolean; /** Bulan yang seharusnya sudah tercatat tetapi belum ada nilainya. */ belum: string[] };
const tengah = (x: readonly number[]) => { const s = [...x].sort((a, b) => a - b), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const beda = (kini: number | null, lalu: readonly (number | null)[]) => { const t = lalu.filter((x): x is number => x !== null && x > 0), b = t.length >= 2 ? tengah(t) : null; return kini !== null && b ? Math.round((kini / b - 1) * 100) : null; };
/**
 * Bulan terakhir dibanding nilai tengah sampai enam tagihan sebelumnya. Diajak memeriksa bila naiknya lebih dari 20% dan kegiatan penjualannya tidak naik sebanyak setengahnya.
 * Bulan berjalan tidak dinilai: tagihannya bisa belum lengkap.
 */
export function nilaiRutin(r: JadwalRutin, isi: readonly BulanRutin[], hariIni: string): NilaiRutin {
    const kini = hariIni.slice(0, 7), jatuh = isi.filter((b) => bulanJatuh(r, b.bulan)).sort((a, b) => a.bulan.localeCompare(b.bulan)), ada = jatuh.filter((b) => b.bulan < kini && b.nilai !== null && b.nilai > 0), akhir = ada.at(-1) ?? null, lalu = ada.slice(0, -1).slice(-BULAN_BANDING);
    const naik = akhir ? beda(akhir.nilai, lalu.map((b) => b.nilai)) : null, naikPakai = akhir ? beda(akhir.pakai, lalu.map((b) => b.pakai)) : null, naikFaktur = akhir ? beda(akhir.faktur, lalu.map((b) => b.faktur)) : null;
    const terbesar = Math.max(naik ?? 0, naikPakai ?? 0);
    return { akhir, biasa: akhir ? tengah(lalu.flatMap((b) => (b.nilai ? [b.nilai] : []))) : null, naik, naikPakai, naikFaktur, periksa: terbesar > NAIK_RUTIN && (naikFaktur ?? 0) < terbesar / 2, belum: jatuh.filter((b) => !b.nilai && geser(tanggalJatuh(b.bulan, r.tanggal), TENGGANG_CATAT) < hariIni).map((b) => b.bulan) };
}
