/*
 * Tujuan: Bagian yang dipakai layar Pemasok: baca dan kirim, bentuk isinya, lencana keadaan, dan kalimat satu usulan.
 * Caller: ./Pemasok, ./Daftar, ./Usulan, ./Rinci, ./Isian. Dependensi: GET|POST /api/pemasok, lib/pemasok/aturan. Main Functions: usePemasok, tindak, LencanaPemasok, isiUsul. Side Effects: HTTP.
 */
"use client";

import { useCallback } from "react";
import type { Dasar as DasarKerangka } from "@/app/(dashboard)/karyawan/Kerangka";
import { kirimHr } from "@/app/(dashboard)/karyawan/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { StatusBadge, type Tone } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import type { JenisDokumen, StatusDokumen } from "@/lib/dokumen/aturan";
import { JENIS_USUL, STATUS_PEMASOK, type HakPemasok, type StatusPemasok } from "@/lib/pemasok/aturan";
import type { isiPemasok, rinciPemasok } from "@/lib/pemasok/lihat";
import { tanggalWita } from "@/lib/tampil";

const URL_P = "/api/pemasok";
export const BAGIAN = [["daftar", "Daftar pemasok"], ["usulan", "Menunggu diperiksa"], ["sama", "Perlu ditinjau"]] as const;
export type Dasar = DasarKerangka<(typeof BAGIAN)[number][0]>;
export type Hak = HakPemasok & { id: string };
type Umum = { hariIni: string; hak: Hak };
export type IsiDaftar = Awaited<ReturnType<typeof isiPemasok>> & Umum;
export type IsiRinci = NonNullable<Awaited<ReturnType<typeof rinciPemasok>>> & Umum & { dokumen: { id: string; nomor: string; judul: string; jenis: JenisDokumen; sampai: string | null; tanpaBatas: boolean; status: StatusDokumen }[]; bukaDokumen: boolean };
export type Usul = IsiDaftar["usul"][number];
export const tindak = kirimHr(URL_P);
export function usePemasok<T>(kueri: Record<string, string>) {
    const k = new URLSearchParams(kueri).toString();
    return useLoad(useCallback(() => baca(`${URL_P}?${k}`, (j) => j as unknown as T, "Data pemasok gagal dimuat."), [k]), { pertahankan: true });
}
export const useDaftar = () => usePemasok<IsiDaftar>({ bagian: "daftar" });
const NADA: Record<StatusPemasok, Tone> = { aktif: "pos", evaluasi: "info", terbatas: "warn", tahan: "neg", mati: "neu" };
export const LencanaPemasok = ({ s }: { s: StatusPemasok }) => <StatusBadge tone={NADA[s]}>{STATUS_PEMASOK[s]}</StatusBadge>;
/** "Rekening BANK CONTOH •••• 1234 atas nama PT Contoh, mulai 01/02/2027". */
export function isiUsul(u: Usul): string {
    const r = u.isi.rekening;
    if (r) return `${r.gantiId ? "Ganti rekening menjadi" : "Tambah rekening"} ${r.bank} ${r.nomor} atas nama ${r.atasNama}, mulai ${tanggalWita(r.mulai)}`;
    return u.isi.gabung ? `Digabung ke ${u.isi.gabung.keNama}` : `${JENIS_USUL[u.jenis]}${u.isi.periksa?.kurang.length ? `, belum ada: ${u.isi.periksa.kurang.join(", ")}` : ""}`;
}
export const berkasDokumen = (id: string) => `/api/dokumen/berkas/${id}`;
