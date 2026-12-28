/*
 * Tujuan: Bagian yang dipakai semua layar Tutup Buku: baca dan kirim, nama bagian, angka, dan baris berjudul.
 * Caller: ./TutupBuku dan semua bagiannya. Dependensi: GET|POST /api/tutup-buku, components/fiori. Main Functions: useBuku, tindak, uang, Baris, IsianPanjang. Side Effects: HTTP.
 */
"use client";

import { useCallback, type ReactNode } from "react";
import type { Jaga } from "@/app/(dashboard)/gudang/bersama";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { FormField, useLoad } from "@/components/fiori/interactive";
import { uangTeks } from "@/lib/manajemen/aturan";

const URL_B = "/api/tutup-buku";
export const BAGIAN = { masa: "Penutupan", cocok: "Cocokkan saldo", akun: "Akun", jurnal: "Jurnal", ubahan: "Sesudah ditutup", atur: "Pengaturan" } as const;
export type Bagian = keyof typeof BAGIAN;
export type Hak = { catat: boolean; setuju: boolean; atur: boolean; id: string };
export type Tujuan = { bagian: Bagian; masa?: string; akun?: string };
/** `kabar` = pesan berhasil. `buka` = pindah bagian atau masa, ditanya dulu bila ada isian yang belum disimpan. */
export type Dasar = { masa: string; kabar: (teks: string) => void; jaga: Jaga; buka: (t: Tujuan) => void };
export const tindak = (aksi: string, isi: Record<string, unknown>) => kirim(URL_B, { aksi, ...isi });
export function useBuku<T>(kueri: Record<string, string>) {
    const k = new URLSearchParams(kueri).toString();
    return useLoad(useCallback(() => baca(`${URL_B}?${k}`, (j) => j as unknown as T, "Data tutup buku gagal dimuat."), [k]), { pertahankan: true });
}
export const angka = (n: number) => n.toLocaleString("id-ID");
export const uang = (n: number | null | undefined) => (n === null || n === undefined ? "-" : uangTeks(n));

/** Satu hal di dalam daftar: nama dan keterangannya di kiri, lencana di kanan, isi dan tombol di bawahnya. */
export function Baris({ judul, ket, lencana, children }: { judul: ReactNode; ket?: ReactNode; lencana?: ReactNode; children?: ReactNode }) {
    return (
        <li className="fi-sect-in" style={{ borderTop: "1px solid var(--line)", gap: 10 }}>
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "start", gap: "6px 16px" }}><div style={{ flex: "1 1 220px", minWidth: 0, overflowWrap: "anywhere" }}><b>{judul}</b>{ket && <div className="fi-small fi-muted">{ket}</div>}</div>{lencana}</div>
            {children}
        </li>
    );
}
export function IsianPanjang({ label, nilai, onUbah, help, required, baris = 2, maks = 500 }: { label: string; nilai: string; onUbah: (v: string) => void; help?: string; required?: boolean; baris?: number; maks?: number }) {
    return <FormField label={label} required={required} help={help}>{(a) => <textarea {...a} className="fi-input" rows={baris} maxLength={maks} value={nilai} onChange={(e) => onUbah(e.target.value)} />}</FormField>;
}
