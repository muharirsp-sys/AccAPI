/*
 * Tujuan: Bagian yang dipakai semua layar Usulan Perbaikan: baca dan kirim, nama bagian, nama menu, lencana keadaan, dan angka ukuran.
 * Caller: ./Perbaikan dan semua bagiannya. Dependensi: GET|POST /api/perbaikan, components/fiori, lib/perbaikan/aturan. Main Functions: usePerbaikan, tindak, namaMenu, Lencana, angkaUkur. Side Effects: HTTP.
 */
"use client";

import { createContext, useCallback } from "react";
import type { Dasar as DasarKerangka } from "@/app/(dashboard)/karyawan/Kerangka";
import { kirimHr } from "@/app/(dashboard)/karyawan/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { StatusBadge, type Tone } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { WORKSPACE_GROUPS } from "@/config/workspace-navigation";
import { HASIL_PERBAIKAN, STATUS_PERBAIKAN, type HasilPerbaikan, type StatusPerbaikan } from "@/lib/perbaikan/aturan";
import type { BarisUsulan } from "@/lib/perbaikan/lihat";
import { tanggalWita } from "@/lib/tampil";

const URL_P = "/api/perbaikan";
export const BAGIAN = [["saya", "Usulan saya"], ["jalan", "Sedang dikerjakan"], ["selesai", "Selesai"], ["nilai", "Perlu dinilai"], ["tahap", "Lama tiap tahap"], ["laporan", "Laporan bulanan"]] as const;
export type Bagian = (typeof BAGIAN)[number][0];
export type Dasar = DasarKerangka<Bagian>;
export type Akun = { hariIni: string; nilai: boolean; semua: boolean };
export type DataDaftar = Akun & { rows: BarisUsulan[]; penuh: boolean };
/** Menu yang bisa dibuka akun ini, dan menu asal bila isian usulan dibuka dari layar lain. */
export type Awal = { menu: readonly (readonly [string, string])[]; dari: string; usulkan: boolean };
export const KonteksAwal = createContext<Awal>({ menu: [], dari: "", usulkan: false });

export const tindak = kirimHr(URL_P);
export function usePerbaikan<T>(kueri: Record<string, string>) {
    const k = new URLSearchParams(kueri).toString();
    return useLoad(useCallback(() => baca(`${URL_P}?${k}`, (j) => j as unknown as T, "Data usulan perbaikan gagal dimuat."), [k]), { pertahankan: true });
}
const NAMA = new Map<string, string>([["/", "Beranda"], ...WORKSPACE_GROUPS.flatMap((g) => g.items.map((i) => [i.href, i.name] as [string, string]))]);
export const namaMenu = (href: string) => NAMA.get(href) ?? href;
export const angkaUkur = (nilai: number, satuan: string) => `${angka(nilai)} ${satuan}`;

const STATUS: Record<StatusPerbaikan, Tone> = { usul: "warn", jalan: "info", terap: "info", selesai: "pos", tolak: "neu", gabung: "neu", batal: "neu" }, HASIL: Record<HasilPerbaikan, Tone> = { terbukti: "pos", ulang: "warn", kurang: "neu" };
export const telat = (r: Pick<BarisUsulan, "status" | "batas">, hariIni: string) => r.status === "jalan" && r.batas !== null && r.batas < hariIni;
export const Lencana = ({ r, hariIni }: { r: BarisUsulan; hariIni: string }) => telat(r, hariIni) ? <StatusBadge tone="neg">Lewat {tanggalWita(r.batas!)}</StatusBadge> : r.hasil ? <StatusBadge tone={HASIL[r.hasil]}>{HASIL_PERBAIKAN[r.hasil]}</StatusBadge> : <StatusBadge tone={STATUS[r.status]}>{STATUS_PERBAIKAN[r.status]}</StatusBadge>;
