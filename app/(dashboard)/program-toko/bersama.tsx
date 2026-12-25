/*
 * Tujuan: Bagian yang dipakai semua layar program toko: alamat API, lencana status, kalimat masa, dan kalimat realisasi.
 * Caller: ./Program, ./Buat, visit/[custCode]/ProgramToko, pelanggan/Toko. Dependensi: components/fiori/core, lib/program-toko/aturan, lib/tampil. Main Functions: LencanaProgram, teksMasa, teksBulan, teksRealisasi. Side Effects: tidak ada.
 */
"use client";

import { StatusBadge } from "@/components/fiori/core";
import { STATUS_TOKO, jumlah, type StatusToko } from "@/lib/program-toko/aturan";
import type { Program, TokoProgram } from "@/lib/program-toko/db";
import { tanggalWita } from "@/lib/tampil";

export const URL_PROGRAM = "/api/program-toko";
export const LencanaProgram = ({ s }: { s: StatusToko }) => <StatusBadge tone={STATUS_TOKO[s].tone}>{STATUS_TOKO[s].label}</StatusBadge>;
export const teksMasa = (p: { dari: string; sampai: string }) => `${tanggalWita(p.dari)} sampai ${tanggalWita(p.sampai)}`;
export const teksBulan = (m: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));
/** Hasil dari faktur dikurangi retur; kosong untuk program yang hanya dinilai dari bukti. Barang tanpa isi karton dan retur yang barangnya belum terbaca disebut, supaya angkanya tidak dikira lengkap. */
export function teksRealisasi(p: Pick<Program, "jenis" | "target" | "satuan" | "jumlahBarang">, t: Pick<TokoProgram, "realisasi" | "barangDibeli" | "pertama" | "tanpaIsi" | "retur" | "returBelum">): string {
    if (p.jenis === "listing") return t.barangDibeli === 0 ? "Barangnya belum pernah dibeli selama program" : `${t.barangDibeli} dari ${p.jumlahBarang} barang sudah dibeli${t.pertama ? `, faktur pertama ${tanggalWita(t.pertama)}` : ""}`;
    if (p.jenis !== "pembelian" || !p.satuan || !p.target) return "";
    const kurang = p.target - t.realisasi;
    return `${jumlah(t.realisasi, p.satuan)} dari ${jumlah(p.target, p.satuan)}${kurang > 0 ? `, kurang ${jumlah(kurang, p.satuan)}` : ""}${t.tanpaIsi > 0 ? `. ${t.tanpaIsi} barang tidak ikut dihitung karena isi kartonnya belum ada` : ""}${t.retur > 0 ? `. Sudah dikurangi retur ${jumlah(t.retur, p.satuan)}` : ""}${t.returBelum > 0 ? `. ${t.returBelum} retur belum dikurangkan karena barangnya belum terbaca` : ""}`;
}
