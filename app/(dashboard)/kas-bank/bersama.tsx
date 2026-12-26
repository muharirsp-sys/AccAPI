/*
 * Tujuan: Bagian yang dipakai semua layar Kas dan Bank: baca dan kirim, rupiah ringkas, rentang tanggal, dan keterangan saldo yang belum dikonfirmasi. Isian dan dialognya memakai ../gudang/bersama.
 * Caller: ./KasBank dan semua bagiannya. Dependensi: GET|POST /api/kas, components/fiori. Main Functions: useKas, tindak, rupiahPendek, rentang, BelumSaldo, IsianRupiah. Side Effects: HTTP.
 */
"use client";

import { useCallback } from "react";
import type { Jaga } from "@/app/(dashboard)/gudang/bersama";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { Button, MessageStrip } from "@/components/fiori/core";
import { FormField, useLoad } from "@/components/fiori/interactive";
import { tanggalWita } from "@/lib/tampil";

const URL_KAS = "/api/kas";
export const BAGIAN = { hari: "Hari ini", arus: "Arus kas", coba: "Coba keadaan", bayar: "Pembayaran", terima: "Penerimaan", mutasi: "Mutasi bank", modal: "Modal kerja", telusur: "Telusur", atur: "Atur" } as const;
export type Bagian = keyof typeof BAGIAN;
export type Hak = { catat: boolean; atur: boolean };
/** `kabar` = pesan berhasil; angka di Hari ini ikut dimuat ulang. */
export type Dasar = { hak: Hak; hariIni: string; kabar: (teks: string) => void; jaga: Jaga; onBuka: (b: Bagian) => void };
export const tindak = (aksi: string, isi: Record<string, unknown>) => kirim(URL_KAS, { aksi, ...isi });
export function useKas<T>(kueri: Record<string, string>) {
    const k = new URLSearchParams(kueri).toString();
    return useLoad(useCallback(() => baca(`${URL_KAS}?${k}`, (j) => j as unknown as T, "Data kas dan bank gagal dimuat."), [k]), { pertahankan: true });
}
export const angka = (n: number, desimal = 0) => n.toLocaleString("id-ID", { maximumFractionDigits: desimal });
/** Rp 1,2 M, Rp 350 jt, Rp 40 rb. Hanya untuk grafik; tabelnya memakai rupiah penuh. */
export function rupiahPendek(n: number): string {
    const a = Math.abs(n), [bagi, s] = a >= 1e9 ? [1e9, " M"] : a >= 1e6 ? [1e6, " jt"] : a >= 1e3 ? [1e3, " rb"] : [1, ""];
    return `${n < 0 ? "-" : ""}Rp ${angka(a / bagi, a / bagi < 10 ? 1 : 0)}${s}`;
}
export const rentang = (dari: string, sampai: string) => (dari === sampai ? tanggalWita(dari) : `${tanggalWita(dari)} sampai ${tanggalWita(sampai)}`);

export function BelumSaldo({ belum, onBuka, akibat }: { belum: readonly string[]; onBuka: (b: Bagian) => void; akibat: string }) {
    return <MessageStrip tone="warn" title="Saldo belum dikonfirmasi.">{akibat} {belum.length > 0 && `Yang belum: ${belum.join(", ")}.`} <Button variant="tertiary" onClick={() => onBuka("hari")}>Buka daftar saldo</Button></MessageStrip>;
}
export function IsianRupiah({ label, nilai, onUbah, help, required, error }: { label: string; nilai: string; onUbah: (v: string) => void; help?: string; required?: boolean; error?: string }) {
    return <FormField label={label} help={help} required={required} error={error}>{(a) => <input {...a} inputMode="decimal" autoComplete="off" className="fi-input" value={nilai} onChange={(e) => onUbah(e.target.value)} />}</FormField>;
}
