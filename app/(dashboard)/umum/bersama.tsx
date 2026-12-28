/*
 * Tujuan: Bagian yang dipakai layar Urusan Umum dan bagian Barang di Halaman Saya: baca dan kirim (foto dikecilkan dulu), jumlah dan uang, lencana keadaan, foto, dan riwayat.
 * Caller: semua berkas di folder ini, ../saya/Barang. Dependensi: GET|POST /api/umum, components/fiori, lib/umum/aturan. Main Functions: useUmum, tindak, denganFoto, IsianFoto, Foto, Riwayat, lencana. Side Effects: HTTP.
 */
"use client";

import { useCallback } from "react";
import type { Dasar as DasarKerangka } from "@/app/(dashboard)/karyawan/Kerangka";
import { kirimHr, type Kirim } from "@/app/(dashboard)/karyawan/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { DaftarNilai, Section, StatusBadge, type Tone } from "@/components/fiori/core";
import { FormField, useLoad } from "@/components/fiori/interactive";
import { kecilkanFoto } from "@/lib/image/compress";
import { uangTeks } from "@/lib/manajemen/aturan";
import { waktuWita } from "@/lib/tampil";
import { KONDISI, PRIORITAS, STATUS_BELI, STATUS_GANTI, STATUS_LEPAS, STATUS_MINTA, STATUS_RUSAK, type HakUmum, type Kondisi, type Prioritas, type StatusBeli, type StatusGanti, type StatusLepas, type StatusMinta, type StatusRusak } from "@/lib/umum/aturan";
import type { isiAset, isiBarang, isiHitung, isiPermintaan, isiRusak, pilihanUmum, rinciAset, rinciBarang, rinciHitung, rinciRusak } from "@/lib/umum/lihat";
import type { daftarRutin, pilihanRutin } from "@/lib/umum/rutin";
import type { isiTempat } from "@/lib/umum/tempat";

const URL_U = "/api/umum";
export const BAGIAN = [["permintaan", "Permintaan"], ["barang", "Barang kantor"], ["aset", "Aset"], ["perbaikan", "Perbaikan"], ["hitung", "Hitung aset"], ["ruang", "Ruangan"], ["rutin", "Biaya rutin"], ["atur", "Pengaturan"]] as const;
export type Dasar = DasarKerangka<(typeof BAGIAN)[number][0]>;
export type Satu = Dasar & { id: string; onKembali: () => void };
export type Hak = HakUmum & { id: string; karyawanId: string | null };
type Umum = { hariIni: string; hak: Hak };
type Hasil<F extends (...a: never[]) => Promise<unknown>> = NonNullable<Awaited<ReturnType<F>>>;
export type IsiPermintaan = Hasil<typeof isiPermintaan> & Umum;
export type IsiBarang = { rows: Hasil<typeof isiBarang> } & Umum;
export type IsiGerak = { rows: Hasil<typeof rinciBarang> };
export type IsiAset = { rows: Hasil<typeof isiAset> } & Umum;
export type IsiRinciAset = Hasil<typeof rinciAset> & Umum;
export type IsiPerbaikan = { rows: Hasil<typeof isiRusak> } & Umum;
export type IsiRinciRusak = Hasil<typeof rinciRusak> & Umum;
export type IsiHitung = { rows: Hasil<typeof isiHitung> } & Umum;
export type IsiRinciHitung = Hasil<typeof rinciHitung> & Umum;
export type IsiPilihan = Hasil<typeof pilihanUmum> & Umum;
export type IsiTempat = Hasil<typeof isiTempat> & Umum;
export type IsiRutin = Hasil<typeof daftarRutin> & Umum;
export type IsiPilihanRutin = Hasil<typeof pilihanRutin>;

/** Foto dari kamera ponsel dikecilkan sebelum dikirim, jadi tidak tertahan batas 8 MB. */
export const denganFoto = (k: Kirim): Kirim => async (aksi, isi, f) => k(aksi, isi, f?.type.startsWith("image/") ? new File([await kecilkanFoto(f)], "foto.jpg", { type: "image/jpeg" }) : f);
export const tindak = denganFoto(kirimHr(URL_U));
export function useUmum<T>(kueri: Record<string, string>) {
    const k = new URLSearchParams(kueri).toString();
    return useLoad(useCallback(() => baca(`${URL_U}?${k}`, (j) => j as unknown as T, "Data Urusan Umum gagal dimuat."), [k]), { pertahankan: true });
}
export const usePilihan = () => useUmum<IsiPilihan>({ bagian: "pilihan" });

export const angka = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 2 });
export const uang = (n: number | null | undefined) => (n === null || n === undefined ? "Belum diisi" : uangTeks(n));
export const jml = (n: number, satuan: string) => [angka(n), satuan].filter(Boolean).join(" ");
/** Jumlah lebih dari nol dengan paling banyak dua angka di belakang koma; selain itu null. */
export const jumlahIsian = (s: string) => { const n = angkaIsian(s); return n !== null && n > 0 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6 ? n : null; };
/** Kilometer: bilangan bulat, titik ribuan boleh. */
export const kmIsian = (s: string) => { const n = angkaIsian(s); return n !== null && n >= 0 && Number.isInteger(n) ? n : null; };
export const fotoUmum = (id: string) => `/api/umum/berkas/${id}`;

const NADA_MINTA: Record<StatusMinta, Tone> = { diajukan: "warn", dibeli: "info", diserahkan: "info", selesai: "pos", ditolak: "neg", batal: "neu" };
const NADA_BELI: Record<StatusBeli, Tone> = { menunggu: "warn", disetujui: "info", datang: "pos", ditolak: "neg", batal: "neu" };
const NADA_GANTI: Record<StatusGanti, Tone> = { diajukan: "warn", dibayar: "pos", ditolak: "neg" };
const NADA_RUSAK: Record<StatusRusak, Tone> = { dilapor: "warn", ditangani: "info", selesai: "info", ditutup: "pos", batal: "neu" };
const NADA_LEPAS: Record<StatusLepas, Tone> = { menunggu: "warn", disetujui: "info", selesai: "neu", ditolak: "neg", batal: "neu" };
const NADA_KONDISI: Record<Kondisi, Tone> = { baik: "pos", kurang: "warn", rusak: "neg", hilang: "neg", dilepas: "neu" };
export const LencanaMinta = ({ s }: { s: StatusMinta }) => <StatusBadge tone={NADA_MINTA[s]}>{STATUS_MINTA[s]}</StatusBadge>;
export const LencanaBeli = ({ s }: { s: StatusBeli }) => <StatusBadge tone={NADA_BELI[s]}>{STATUS_BELI[s]}</StatusBadge>;
export const LencanaGanti = ({ s }: { s: StatusGanti }) => <StatusBadge tone={NADA_GANTI[s]}>{STATUS_GANTI[s]}</StatusBadge>;
export const LencanaRusak = ({ s }: { s: StatusRusak }) => <StatusBadge tone={NADA_RUSAK[s]}>{STATUS_RUSAK[s]}</StatusBadge>;
export const LencanaLepas = ({ s }: { s: StatusLepas }) => <StatusBadge tone={NADA_LEPAS[s]}>{STATUS_LEPAS[s]}</StatusBadge>;
export const LencanaKondisi = ({ s }: { s: Kondisi }) => <StatusBadge tone={NADA_KONDISI[s]} wrap>{KONDISI[s]}</StatusBadge>;
/** Yang biasa tidak diberi lencana, supaya yang didahulukan terlihat. */
export const LencanaPrioritas = ({ p }: { p: Prioritas }) => (p === "biasa" ? null : <StatusBadge tone={p === "darurat" ? "neg" : "warn"}>{PRIORITAS[p]}</StatusBadge>);

export function IsianFoto({ label = "Foto", berkas, onUbah, wajib = false, help = "Foto (JPG atau PNG) atau PDF." }: { label?: string; berkas: File | null; onUbah: (f: File | null) => void; wajib?: boolean; help?: string }) {
    const besar = berkas && !berkas.type.startsWith("image/") && berkas.size > 8 * 1024 * 1024;
    return <FormField label={label} required={wajib} help={help} error={besar ? "Berkasnya lebih dari 8 MB." : undefined}>{(a) => <input {...a} type="file" accept="image/jpeg,image/png,application/pdf" className="fi-input" onChange={(e) => onUbah(e.target.files?.[0] ?? null)} />}</FormField>;
}
/** Tautan ke foto atau nota; dibuka di tab baru karena bisa berupa PDF. */
export const Foto = ({ id, label = "Lihat foto", untuk }: { id: string | null; label?: string; untuk: string }) => (id ? <a className="fi-btn fi-btn--tertiary" href={fotoUmum(id)} target="_blank" rel="noreferrer" aria-label={`${label} ${untuk}`}>{label}</a> : null);
export function Riwayat({ rows, title = "Riwayat" }: { rows: readonly { id: string; ket: string; oleh: string; pada: string }[]; title?: string }) {
    return rows.length > 0 && <Section title={title}><div className="fi-sect-in"><DaftarNilai label={title} items={rows.map((r) => ({ key: r.id, nama: r.ket, ket: `${r.oleh}, ${waktuWita(r.pada)} WITA` }))} /></div></Section>;
}
