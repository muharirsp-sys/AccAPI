/*
 * Tujuan: Bagian yang dipakai layar Dokumen dan Halaman Saya: baca dan kirim, lencana keadaan, kalimat masa berlaku, dan tautan berkasnya.
 * Caller: ./Dokumen dan bagiannya, ../saya/Ruang. Dependensi: GET|POST /api/dokumen, lib/dokumen/aturan. Main Functions: useDokumen, tindak, LencanaDokumen, LencanaMasa, masa, Berkas. Side Effects: HTTP.
 */
"use client";

import { useCallback } from "react";
import type { Dasar as DasarKerangka } from "@/app/(dashboard)/karyawan/Kerangka";
import { kirimHr } from "@/app/(dashboard)/karyawan/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { StatusBadge, type Tone } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { BERMASA, STATUS_DOKUMEN, sisaHari, tahapIngat, type HakDokumen, type JenisDokumen, type StatusDokumen } from "@/lib/dokumen/aturan";
import type { isiDokumen, pilihanDokumen, rinciDokumen } from "@/lib/dokumen/lihat";
import type { isiLuar } from "@/lib/dokumen/luar";
import { tanggalWita } from "@/lib/tampil";

const URL_D = "/api/dokumen";
export const BAGIAN = [["daftar", "Semua dokumen"], ["perlu", "Perlu ditindak"]] as const;
export type Bagian = (typeof BAGIAN)[number][0];
export type Dasar = DasarKerangka<Bagian>;
export type Hak = HakDokumen & { id: string };
type Umum = { hariIni: string; hak: Hak };
export type IsiDaftar = { rows: Awaited<ReturnType<typeof isiDokumen>> } & Umum;
export type IsiRinci = NonNullable<Awaited<ReturnType<typeof rinciDokumen>>> & { luar: Awaited<ReturnType<typeof isiLuar>> } & Umum;
export type IsiPilihan = Awaited<ReturnType<typeof pilihanDokumen>>;
export type D = IsiRinci["d"];
export const tindak = kirimHr(URL_D);
export function useDokumen<T>(kueri: Record<string, string>) {
    const k = new URLSearchParams(kueri).toString();
    return useLoad(useCallback(() => baca(`${URL_D}?${k}`, (j) => j as unknown as T, "Data dokumen gagal dimuat."), [k]), { pertahankan: true });
}
const NADA: Record<StatusDokumen, Tone> = { diterima: "warn", berlaku: "pos", diganti: "neu", berakhir: "neu", ditolak: "neg", batal: "neu" };
export const LencanaDokumen = ({ s }: { s: StatusDokumen }) => <StatusBadge tone={NADA[s]}>{STATUS_DOKUMEN[s]}</StatusBadge>;
type Masa = { jenis: JenisDokumen; mulai?: string | null; sampai: string | null; tanpaBatas: boolean };
export const masa = (d: Masa) => (d.sampai ? `Sampai ${tanggalWita(d.sampai)}` : d.tanpaBatas ? "Tanpa batas waktu" : BERMASA.includes(d.jenis) ? "Belum diisi" : "Tidak ada");
/** "01/01/2027 sampai 31/12/2027". */
export const masaPenuh = (d: Masa) => (d.mulai ? `${tanggalWita(d.mulai)}${d.sampai ? ` sampai ${tanggalWita(d.sampai)}` : `. ${masa(d)}`}` : masa(d));
/** Kosong = belum perlu diingatkan. */
export function sisaTeks(sampai: string | null, hariIni: string): string {
    const n = sisaHari(sampai, hariIni);
    return n === null || tahapIngat(sampai, hariIni) === null ? "" : n < 0 ? `Sudah lewat ${-n} hari` : n === 0 ? "Berakhir hari ini" : `Tinggal ${n} hari`;
}
export function LencanaMasa({ sampai, hariIni }: { sampai: string | null; hariIni: string }) {
    const t = sisaTeks(sampai, hariIni);
    return t ? <StatusBadge tone={sampai! <= hariIni ? "neg" : "warn"}>{t}</StatusBadge> : null;
}
export const Berkas = ({ id, untuk, label = "Buka berkas" }: { id: string | null; untuk: string; label?: string }) => (id ? <a className="fi-btn fi-btn--tertiary" href={`/api/dokumen/berkas/${id}`} target="_blank" rel="noreferrer" aria-label={`${label} ${untuk}`}>{label}</a> : null);
