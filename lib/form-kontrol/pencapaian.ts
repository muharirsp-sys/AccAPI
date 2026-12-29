/*
 * Tujuan: Pencapaian satu Sales pada satu tanggal untuk Laporan Kunjungan (owner 29 Des 2026: "seperti Supervisor Review, Sales tinggal screenshot"). Hitungannya
 *   memakai pemuat Supervisor Review dan Kinerja Sales, jadi angka Sales selalu sama dengan yang dilihat SPV. Faktur dan omzet berasal dari cache Accurate.
 * Caller: app/api/form-kontrol/pencapaian/route.ts, app/(dashboard)/form-kontrol/Pencapaian.tsx (tipe).
 * Dependensi: lib/supervisor-review/db (muatSupervisorReview), lib/kpi-sales-db (kinerjaSales), ./beranda-sales (targetBulan).
 * Main Functions: muatPencapaian. Side Effects: hanya SELECT.
 */
import { kinerjaSales } from "@/lib/kpi-sales-db";
import { muatSupervisorReview } from "@/lib/supervisor-review/db";
import type { BarisSalesman, Kunjungan } from "@/lib/supervisor-review/kontrak";
import { targetBulan, type TargetBulan } from "./beranda-sales";

export type Pencapaian = {
    tanggal: string;
    /** ISO waktu jawaban dibuat. */
    diperbaruiPada: string;
    /** null = kode ini belum ada di Struktur Tim. */
    baris: Omit<BarisSalesman, "waUrl"> | null;
    kunjungan: Kunjungan[];
    /** Faktur cabang Sales ini yang rincian Accurate-nya belum terbaca: nilainya masih bisa bertambah. */
    belumTerbaca: number;
    target: TargetBulan | null;
};

export async function muatPencapaian(salesCode: string, tanggal: string): Promise<Pencapaian> {
    // Target gagal dibaca tidak menahan angka hari ini; layar menyebutnya "belum terbaca".
    const [sr, kinerja] = await Promise.all([muatSupervisorReview({ role: "salesman", allowedSalesCodes: [salesCode] }, { tanggal }), kinerjaSales([salesCode], tanggal, true).catch(() => null)]);
    const b = sr.salesman[0], baris = b ? { ...b, waUrl: undefined } : null;
    return { tanggal, diperbaruiPada: sr.diperbaruiPada, baris, kunjungan: sr.kunjungan, belumTerbaca: sr.fakturBelumTerbaca.reduce((n, f) => n + f.jumlah, 0), target: targetBulan(kinerja) };
}
