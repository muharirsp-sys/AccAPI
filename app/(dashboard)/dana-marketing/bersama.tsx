/*
 * Tujuan: Bagian yang dipakai semua layar Dana Marketing: baca dan kirim, pilihan principal, serta tanda masa pakai. Isian dan dialognya memakai ../gudang/bersama.
 * Caller: ./DanaMarketing dan semua bagiannya. Dependensi: GET|POST /api/dana, components/fiori. Main Functions: useDana, tindak, PilihKode, TandaMasa, uang. Side Effects: HTTP.
 */
"use client";

import { useCallback } from "react";
import type { Jaga } from "@/app/(dashboard)/gudang/bersama";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { StatusBadge } from "@/components/fiori/core";
import { FormField, useLoad } from "@/components/fiori/interactive";
import { MASA, type Masa } from "@/lib/dana/aturan";
import type { IsiDana } from "@/lib/dana/lihat";
import { rupiah } from "@/lib/laporan-harian/ui";

const URL_DANA = "/api/dana";
export const BAGIAN = { sumber: "Saldo dana", dokumen: "Sumber tiap dokumen", pindah: "Pindah dana", pilihan: "Pilihan pemakaian" } as const;
export type Bagian = keyof typeof BAGIAN;
export type Hak = { catat: boolean; setuju: boolean; id: string };
export type Tempat = { principal?: string; sumber?: string };
/** `kabar` = pesan berhasil; saldonya ikut dimuat ulang. `principal` = kode yang sedang dipilih, kosong = semua. */
export type Dasar = { d: IsiDana; hak: Hak; hariIni: string; principal: string; kabar: (teks: string) => void; jaga: Jaga; buka: (b: Bagian, t?: Tempat) => void };
export const tindak = (aksi: string, isi: Record<string, unknown>) => kirim(URL_DANA, { aksi, ...isi });
export function useDana<T>(kueri: Record<string, string>) {
    const k = new URLSearchParams(kueri).toString();
    return useLoad(useCallback(() => baca(`${URL_DANA}?${k}`, (j) => j as unknown as T, "Data Dana Marketing gagal dimuat."), [k]), { pertahankan: true });
}
export const angka = (n: number) => n.toLocaleString("id-ID");
/** Uang masuk dan keluar dibedakan dengan kata, bukan hanya tanda minus. */
export const arah = (n: number) => `${n < 0 ? "Keluar" : "Masuk"} ${rupiah(Math.abs(n))}`;
export const TandaMasa = ({ masa, aktif = true }: { masa: Masa; aktif?: boolean }) => (aktif ? <StatusBadge tone={MASA[masa].tone}>{MASA[masa].label}</StatusBadge> : <StatusBadge tone="neu">Ditutup</StatusBadge>);
export function PilihKode({ daftar, nilai, onUbah, semua, required, disabled }: { daftar: readonly { code: string; nama: string }[]; nilai: string; onUbah: (v: string) => void; semua?: string; required?: boolean; disabled?: boolean }) {
    return <FormField label="Principal" required={required}>{(a) => <select {...a} className="fi-input" disabled={disabled} value={nilai} onChange={(e) => onUbah(e.target.value)}><option value="">{semua ?? "Pilih principal"}</option>{daftar.map((p) => <option key={p.code} value={p.code}>{p.nama}</option>)}</select>}</FormField>;
}
