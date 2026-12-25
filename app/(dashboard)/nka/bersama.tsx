/*
 * Tujuan: Bagian yang dipakai semua layar toko NKA: alamat API, bentuk jawaban server, format angka, dan pilihan penanggung jawab.
 * Caller: ./Nka, ./Rincian, ./Urusan, ./Titik, ./Isian, ./Cek. Dependensi: components/fiori, lib/nka/db (tipe). Main Functions: PilihPj, useIsian, angka, rp, pesan. Side Effects: useIsian menahan halaman ditutup selagi ada isian.
 */
"use client";

import { useEffect } from "react";
import { FormField, useUnsavedGuard } from "@/components/fiori/interactive";
import type { RincianAkun } from "@/lib/nka/db";

export const URL_NKA = "/api/nka", UL = { listStyle: "none", padding: 0, margin: 0 } as const, BARIS = { borderTop: "1px solid var(--line)", padding: "10px 0" } as const;
export type Hak = { kelola: boolean; sahkan: boolean; cek: boolean };
export type Rinci = RincianAkun & { hak: Hak; /** principal yang boleh dicek akun ini */ principal: string[] };
export type Pilihan = { principal: string[]; pj: { id: string; nama: string }[]; kode: { kode: string; nama: string; alamat: string }[] };
export type Buka = { jenis: "titik" } | { jenis: "urusan"; principal?: string; barang?: { kode: string; nama: string }[] } | { jenis: "cek"; titikId: string };
export const angka = (n: number) => new Intl.NumberFormat("id-ID").format(n), rp = (n: number) => `Rp ${angka(Math.round(n))}`;
export const pesan = (e: unknown) => (e instanceof Error ? e.message : "Belum tersimpan. Coba lagi.");
/** Isian yang belum disimpan: browser bertanya sebelum halaman ditutup, dan tombol Kembali bertanya lewat `onIsi` (./Nka). */
export function useIsian(terisi: boolean, onIsi: (terisi: boolean) => void) { useUnsavedGuard(terisi); useEffect(() => { onIsi(terisi); return () => onIsi(false); }, [terisi, onIsi]); }
/** Daftar yang belum termuat tidak boleh terbaca sebagai daftar kosong. */
export const BELUM_TERMUAT = "Daftarnya belum termuat. Bila tidak muncul juga, muat ulang layar.";
export const PilihPj = ({ pj, nilai, ubah }: { pj: Pilihan["pj"] | undefined; nilai: string; ubah: (id: string) => void }) => (
    <FormField label="Penanggung jawab" required help={!pj ? BELUM_TERMUAT : pj.length === 0 ? "Belum ada akun yang diberi izin mengelola NKA." : undefined}>
        {(a) => <select {...a} className="fi-input" value={nilai} onChange={(e) => ubah(e.target.value)}><option value="">Pilih orangnya</option>{pj?.map((x) => <option key={x.id} value={x.id}>{x.nama}</option>)}</select>}
    </FormField>
);
