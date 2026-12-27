/*
 * Tujuan: Bagian yang dipakai semua layar Gaji: baca dan kirim, nama bagian, isian rupiah, lencana keadaan, pilihan centang, dan kalimat cara hitung.
 * Caller: ./Gaji dan bagiannya. Dependensi: GET|POST /api/gaji, components/fiori, lib/gaji/aturan. Main Functions: useGaji, tindak, Uang, angkaUang, Centang, LencanaGaji, kalimatAturan, nilaiTeks. Side Effects: HTTP.
 */
"use client";

import { useCallback } from "react";
import type { Jaga } from "@/app/(dashboard)/gudang/bersama";
import { kirimHr } from "@/app/(dashboard)/karyawan/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { StatusBadge, type Tone } from "@/components/fiori/core";
import { FormField, useLoad } from "@/components/fiori/interactive";
import { HARI_HITUNG, STATUS_GAJI, type Aturan, type Cara, type StatusGaji } from "@/lib/gaji/aturan";

const URL_G = "/api/gaji";
export const BAGIAN = { gajian: "Gajian", komponen: "Komponen dan nilai", insentif: "Insentif", simulasi: "Simulasi", tanya: "Pertanyaan" } as const;
export type Bagian = keyof typeof BAGIAN;
/** `karyawan` = data karyawan pemakainya; penghasilannya sendiri selalu dikerjakan orang lain. */
export type Hak = { id: string; karyawan: string | null; kelola: boolean; periksa: boolean; sahkan: boolean; unduh: boolean; bayar: boolean };
export type Umum = { hariIni: string; hak: Hak };
export type Tujuan = { bagian: Bagian; id?: string; orang?: string; bulan?: string };
/** `kabar` = pesan berhasil. `buka` = pindah bagian, gajian, atau orang; ditanya dulu bila ada isian yang belum disimpan. */
export type Dasar = { kabar: (teks: string) => void; jaga: Jaga; buka: (t: Tujuan) => void };
export type Bentuk = { jaga: Jaga; onTutup: () => void; onJadi: (teks: string) => void };
export const tindak = kirimHr(URL_G);
export const bacaGaji = <T,>(kueri: string) => baca(`${URL_G}?${kueri}`, (j) => j as unknown as T, "Data gaji gagal dimuat.");
export function useGaji<T>(kueri: Record<string, string>) {
    const k = new URLSearchParams(kueri).toString();
    return useLoad(useCallback(() => bacaGaji<T>(k), [k]), { pertahankan: true });
}
export const beda = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
/** Rupiah bulat dari isian: "1.500.000" atau "1500000"; kosong atau bukan angka = null. */
export const angkaUang = (s: string) => { const n = angkaIsian(s); return n !== null && n >= 0 && Number.isInteger(n) ? n : null; };
/** "Naik Rp 50.000" atau "Turun Rp 50.000". */
export const naikTurun = (n: number) => `${n > 0 ? "Naik" : "Turun"} ${uang(Math.abs(n))}`;
type Bidang = { label: string; nilai: string; onUbah: (v: string) => void; wajib?: boolean; help?: string };
/** Isian angka; di bawahnya terbaca ulang sebagai rupiah supaya kelebihan nol terlihat. `satuan` persen tidak dibaca sebagai rupiah. */
export function Uang({ label, nilai, onUbah, wajib = true, help, satuan = "rupiah" }: Bidang & { satuan?: "rupiah" | "persen" }) {
    const n = satuan === "rupiah" ? angkaUang(nilai) : angkaIsian(nilai);
    return <FormField label={label} required={wajib} help={nilai.trim() && n !== null && satuan === "rupiah" ? uang(n) : help} error={nilai.trim() && n === null ? (satuan === "rupiah" ? "Isi dengan angka bulat, misalnya 1.500.000." : "Isi dengan angka, misalnya 2,5.") : undefined}>{(a) => <input {...a} type="text" inputMode="decimal" autoComplete="off" className="fi-input fi-tnum" maxLength={20} value={nilai} onChange={(e) => onUbah(e.target.value)} />}</FormField>;
}
/** Beberapa pilihan sekaligus. Daftar panjang digulung di dalam kotaknya. */
export function Centang({ label, isi, nilai, onUbah, help }: { label: string; isi: readonly (readonly [string, string])[]; nilai: readonly string[]; onUbah: (v: string[]) => void; help?: string }) {
    return (
        <fieldset className="fi-field" style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            <legend className="fi-label" style={{ padding: 0 }}>{label}</legend>
            <div className="flex flex-wrap gap-x-4" style={{ maxHeight: 220, overflowY: "auto" }}>{isi.map(([k, n]) => <label key={k} className="fi-check"><input type="checkbox" checked={nilai.includes(k)} onChange={(e) => onUbah(e.target.checked ? [...nilai, k] : nilai.filter((x) => x !== k))} /> {n}</label>)}</div>
            {help && <p className="fi-help">{help}</p>}
        </fieldset>
    );
}
const NADA: Record<StatusGaji, Tone> = { draf: "neu", diperiksa: "info", disetujui: "info", siap: "pos", proses: "warn", bank: "warn", gagal: "neg", terbayar: "pos" };
export const LencanaGaji = ({ status }: { status: StatusGaji }) => <StatusBadge tone={NADA[status]}>{STATUS_GAJI[status]}</StatusBadge>;

const angka = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 4 });
const PER: Partial<Record<Cara, string>> = { hari: " per hari", telat: " per menit", lembur: " per jam", tetap: " sebulan", angsuran: " sebulan" };
export const nilaiTeks = (n: { nilai: number | null; pokok: number | null }, cara: Cara | undefined) => (n.nilai === null ? "Berhenti, kembali ke nilai umumnya" : cara === "persen" ? `${angka(n.nilai)}%` : `${uang(n.nilai)}${(cara && PER[cara]) ?? ""}${n.pokok ? `, seluruhnya ${uang(n.pokok)}` : ""}`);
/** Cara hitung satu komponen dalam satu kalimat, sama untuk usulan dan yang sudah berlaku. */
export function kalimatAturan(cara: Cara, a: Aturan, nama: (id: string) => string): string {
    if (a.berhenti) return "Tidak dipakai lagi";
    const dari = (a.dari ?? []).map(nama).join(", "), kali = (a.kali ?? []).map((k, i, s) => (s.length === 1 ? `${angka(k.kali)} kali` : k.sampai === null ? `selebihnya ${angka(k.kali)} kali` : `sampai jam ke-${angka(k.sampai)} ${angka(k.kali)} kali`)).join(", ");
    const isi: Record<Cara, string> = {
        tetap: a.bagi ? "Nilai tetap sebulan, dihitung sesuai hari kerjanya bila masuk atau keluar di tengah periode" : "Nilai tetap sebulan, selalu penuh",
        hari: `Per hari, untuk hari ${(a.hari ?? []).map((h) => HARI_HITUNG[h].toLowerCase()).join(", ")}`, telat: "Per menit terlambat",
        lembur: `Per jam lembur, ${dari ? `upahnya ${dari} dibagi ${angka(a.pembagi ?? 0)}` : "upah per jamnya diisi sebagai nilai"}${kali ? `; ${kali}` : ""}`,
        persen: `Persen dari ${dari}${a.batas ? `, paling banyak dari ${uang(a.batas)}` : ""}`, isian: a.wajib ? "Diisi tiap bulan dan tidak boleh kosong" : "Diisi tiap bulan bila ada",
        angsuran: "Angsuran tiap bulan, berhenti sendiri saat jumlahnya tercapai", insentif: "Hak yang dimasukkan dari bagian Insentif, beserta PPh-nya",
    };
    return `${isi[cara]}${a.jabatan?.length ? `. Untuk jabatan ${a.jabatan.map(nama).join(", ")}` : ""}`;
}
