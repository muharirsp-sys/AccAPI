/*
 * Tujuan: Yang dipakai bersama bagian Rapat: alamat API, tipe, pembaca, waktu rapat, dan lencananya.
 * Caller: ./Rapat dan semua bagiannya. Dependensi: GET|POST /api/rapat, ../karyawan/{Kerangka,bersama}. Main Functions: useRapat, tindak, waktuRapat, LencanaRapat, ringkasLanjut. Side Effects: HTTP.
 */
"use client";

import { useCallback } from "react";
import type { Dasar as DasarKerangka } from "@/app/(dashboard)/karyawan/Kerangka";
import { kirimHr } from "@/app/(dashboard)/karyawan/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { StatusBadge } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { STATUS_RAPAT, type StatusRapat, type hitungLanjut } from "@/lib/rapat/aturan";
import type { BahanRapat, IsiRapat, IsianRapat, daftarRapat, tugasRapat, usulanAgenda } from "@/lib/rapat/lihat";
import { waktuWita } from "@/lib/tampil";

export const URL_R = "/api/rapat";
export const BAGIAN = [["datang", "Akan datang"], ["tugas", "Tugas rapat"], ["lalu", "Arsip"]] as const;
export type Dasar = DasarKerangka<(typeof BAGIAN)[number][0]>;
type Umum = { hariIni: string };
export type DataDaftar = Awaited<ReturnType<typeof daftarRapat>> & Umum;
export type DataTugas = Awaited<ReturnType<typeof tugasRapat>> & Umum;
export type DataRapat = IsiRapat & Umum;
export type DataUsulan = NonNullable<Awaited<ReturnType<typeof usulanAgenda>>> & Umum;
export type DataBahan = BahanRapat & Umum;
export type DataIsian = IsianRapat & Umum;
export const tindak = kirimHr(URL_R);
export function useRapat<T>(kueri: Record<string, string>) {
    const k = new URLSearchParams(kueri).toString();
    return useLoad(useCallback(() => baca(`${URL_R}?${k}`, (j) => j as unknown as T, "Data rapat gagal dimuat."), [k]), { pertahankan: true });
}
/** "28/12/2026 09.00 sampai 10.30 WITA"; lewat tengah malam = keduanya bertanggal. */
export const waktuRapat = (r: { mulai: string; menit: number }) => { const a = waktuWita(r.mulai), b = waktuWita(new Date(Date.parse(r.mulai) + r.menit * 60_000).toISOString()); return `${a} sampai ${a.slice(0, 10) === b.slice(0, 10) ? b.slice(11) : b} WITA`; };
export const LencanaRapat = ({ r }: { r: { status: StatusRapat; lewat: boolean } }) => (r.lewat ? <StatusBadge tone="warn">Notulen belum terbit</StatusBadge> : <StatusBadge tone={r.status === "terbit" ? "pos" : r.status === "batal" ? "neu" : "info"}>{STATUS_RAPAT[r.status]}</StatusBadge>);
export const ringkasLanjut = (h: ReturnType<typeof hitungLanjut>) => [`${h.semua} keputusan`, h.selesai && `${h.selesai} selesai`, h.proses && `${h.proses} dikerjakan`, h.terlambat && `${h.terlambat} terlambat`].filter(Boolean).join(", ");
