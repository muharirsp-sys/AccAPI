/*
 * Tujuan: Satu kalender kerja untuk web (owner 22 Des 2026, Q1166; Kasir dan Giro ikut sejak 31 Des 2026): dasar Senin–Sabtu, dikurangi libur nasional, ditambah ubahan (libur perusahaan atau hari kerja
 *   pengganti) per tim. Untuk laju pencapaian, rute besok, diagnosis, dan tenggat Kasir, Giro, kasus. TIDAK dipakai hitungan insentif (lib/insentif-sales getWorkdayProgress tetap).
 * Caller: lib/kpi-sales-db, lib/form-kontrol/beranda-sales, app/api/kpi-sales, lib/kasir/*, lib/kasus, lib/pengiriman, lib/hr, lib/buku. Dependensi: lib/off-program-control/holidays.
 * Main Functions: hariKerja, progresBulan, hariKerjaBerikutnya. Side Effects: tidak ada (murni).
 */
import { isNationalHoliday } from "./off-program-control/holidays";

/** Ubahan yang berlaku, urut lama ke baru; `principle` kosong = semua tim. */
export type UbahanKalender = { tanggal: string; principle: string; kerja: boolean; keterangan: string };
const tgl = (t: string) => new Date(`${t}T12:00:00`);
const teks = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const sama = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();

/** Ubahan tim mengalahkan ubahan semua tim; di tingkat yang sama yang terbaru berlaku. */
export function hariKerja(tanggal: string, ubahan: readonly UbahanKalender[] = [], principle = ""): boolean {
    const hari = ubahan.filter((u) => u.tanggal === tanggal);
    const pilih = (principle ? hari.filter((u) => u.principle && sama(u.principle, principle)) : []).at(-1) ?? hari.filter((u) => !u.principle).at(-1);
    if (pilih) return pilih.kerja;
    const d = tgl(tanggal);
    return d.getDay() !== 0 && !isNationalHoliday(d);
}
/** Hari kerja bulan itu: `lewat` = sudah berjalan sampai `tanggal` (termasuk). */
export function progresBulan(tanggal: string, ubahan: readonly UbahanKalender[] = [], principle = ""): { lewat: number; total: number } {
    const [y, m, h] = tanggal.split("-").map(Number), n = new Date(y, m, 0).getDate();
    let lewat = 0, total = 0;
    for (let i = 1; i <= n; i++) if (hariKerja(`${tanggal.slice(0, 8)}${String(i).padStart(2, "0")}`, ubahan, principle)) { total++; if (i <= h) lewat++; }
    return { lewat, total };
}
export function hariKerjaBerikutnya(tanggal: string, ubahan: readonly UbahanKalender[] = [], principle = ""): string {
    const d = tgl(tanggal);
    for (let i = 0; i < 31; i++) { d.setDate(d.getDate() + 1); if (hariKerja(teks(d), ubahan, principle)) break; }
    return teks(d);
}
