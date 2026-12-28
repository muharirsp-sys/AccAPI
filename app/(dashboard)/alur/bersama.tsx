/*
 * Tujuan: Bagian yang dipakai semua layar Alur Kerja: baca dan kirim, nama bagian, daftar langkah dalam tulisan, dan lencana keadaan pekerjaan.
 * Caller: ./Alur dan semua bagiannya. Dependensi: GET|POST /api/alur, components/fiori, lib/alur/aturan. Main Functions: useAlur, tindak, LencanaKerja, DaftarLangkah, Butir. Side Effects: HTTP.
 */
"use client";

import { useCallback } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import type { Dasar as DasarKerangka } from "@/app/(dashboard)/karyawan/Kerangka";
import { Catatan, kirimHr } from "@/app/(dashboard)/karyawan/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { Baris } from "@/app/(dashboard)/tutup-buku/bersama";
import { StatusBadge, type Tone } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { STATUS_KERJA, TUNGGU, asalLangkah, lanjutnya, namaPetugas, type Langkah, type StatusKerja } from "@/lib/alur/aturan";

const URL_A = "/api/alur";
export const BAGIAN = [["tugas", "Tugas saya"], ["kerja", "Pekerjaan"], ["alur", "Alur yang disusun"], ["bersama", "Langkah bersama"]] as const;
export const BAGIAN_SENDIRI = [["tugas", "Tugas saya"], ["kerja", "Pekerjaan"], ["alur", "Tanggung jawab saya"]] as const;
/** Pengganti nomor pengenal di alamat halaman saat menyusun alur baru. */
export const BARU = "baru";
export type Dasar = DasarKerangka<(typeof BAGIAN)[number][0]>;
export type Akun = { hariIni: string; hak: { id: string; lihat: boolean; susun: boolean; sahkan: boolean } };

export const tindak = kirimHr(URL_A);
export function useAlur<T>(kueri: Record<string, string>) {
    const k = new URLSearchParams(kueri).toString();
    return useLoad(useCallback(() => baca(`${URL_A}?${k}`, (j) => j as unknown as T, "Data alur kerja gagal dimuat."), [k]), { pertahankan: true });
}
const NADA: Record<StatusKerja, Tone> = { jalan: "info", selesai: "pos", henti: "neu" };
export const LencanaKerja = ({ s }: { s: StatusKerja }) => <StatusBadge tone={NADA[s]}>{STATUS_KERJA[s]}</StatusBadge>;
export const panjang = { whiteSpace: "pre-wrap", overflowWrap: "anywhere" } as const;
export const Butir = ({ isi, label }: { isi: readonly string[]; label: string }) => <ul className="fi-titik" aria-label={label}>{isi.map((x) => <li key={x}>{x}</li>)}</ul>;
/** Isi gambarnya dalam tulisan: petugas, batas waktu, syarat membuka, dan ke mana tiap hasil berlanjut. */
export function DaftarLangkah({ langkah }: { langkah: readonly Langkah[] }) {
    return <ol style={POLOS}>{langkah.map((l, i) => { const asal = asalLangkah(langkah, l.kode); return (
        <Baris key={l.kode} judul={`${i + 1}. ${l.nama}`} ket={`${namaPetugas(l.petugas)}, paling lama ${l.jam} jam kerja`}>
            <p style={{ margin: 0, ...panjang }}>{l.tugas}</p>
            <Butir label={`Hasil langkah ${l.nama}`} isi={l.hasil.map((h) => `${h.nama}: ${lanjutnya(h, langkah)}`)} />
            {asal.length > 1 && <Catatan>Dituju {asal.map((x) => x.nama).join(", ")}. {l.tunggu.jenis === "jumlah" ? `${l.tunggu.n} di antaranya cukup, sisanya tetap berjalan` : TUNGGU[l.tunggu.jenis]}.</Catatan>}
        </Baris>
    ); })}</ol>;
}
