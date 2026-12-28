/*
 * Tujuan: Bagian yang dipakai layar Karyawan dan Halaman Saya: baca dan kirim (dengan atau tanpa berkas), isian pilih, tulis, dan tanggal, pilihan orang, jam WITA, serta lencana kehadiran.
 * Caller: ./Karyawan dan bagiannya, ../saya. Dependensi: GET|POST /api/karyawan, components/fiori, lib/hr/aturan. Main Functions: useKaryawan, tindak, kirimHr, Pilih, Tulis, Tanggal, PilihOrang, IsianBerkas, LencanaHari. Side Effects: HTTP.
 */
"use client";

import { useCallback, type ReactNode } from "react";
import type { Jaga } from "@/app/(dashboard)/gudang/bersama";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { StatusBadge, type Tone } from "@/components/fiori/core";
import { FormField, useLoad } from "@/components/fiori/interactive";
import { HARI, STATUS_HARI, urutHari, type StatusHari } from "@/lib/hr/aturan";
import { sebabHttp, tanggalWita, waktuWita } from "@/lib/tampil";

const URL_K = "/api/karyawan";
export const BAGIAN = { karyawan: "Karyawan", ringkasan: "Ringkasan", cocokkan: "Cocokkan kode", susunan: "Susunan", hadir: "Kehadiran", ajuan: "Pengajuan", rangkaian: "Masuk, pindah, keluar", surat: "Surat", atur: "Pengaturan" } as const;
export type Bagian = keyof typeof BAGIAN;
/** `karyawanId` = karyawan milik akun ini, bila sudah dihubungkan. */
export type Hak = { id: string; karyawanId: string | null; kelola: boolean; pribadi: boolean; hadir: boolean; atur: boolean };
export type Tujuan = { bagian: Bagian; id?: string };
/** `kabar` = pesan berhasil. `buka` = pindah bagian atau profil, ditanya dulu bila ada isian yang belum disimpan. */
export type Dasar = { kabar: (teks: string) => void; jaga: Jaga; buka: (t: Tujuan) => void };
export type Kirim = (aksi: string, isi: Record<string, unknown>, berkas?: File | null) => Promise<Record<string, unknown>>;
export const kirimHr = (url: string): Kirim => async (aksi, isi, berkas) => {
    if (!berkas) return kirim(url, { aksi, ...isi });
    const fd = new FormData(); fd.set("data", JSON.stringify({ aksi, ...isi })); fd.set("berkas", berkas);
    const res = await fetch(url, { method: "POST", body: fd }).catch(() => { throw new Error(sebabHttp(0)); }), j = await res.json().catch(() => ({})) as Record<string, unknown>;
    if (!res.ok) throw new Error(typeof j.error === "string" ? j.error : sebabHttp(res.status));
    return j;
};
export const tindak = kirimHr(URL_K);
export function useKaryawan<T>(kueri: Record<string, string>) {
    const k = new URLSearchParams(kueri).toString();
    return useLoad(useCallback(() => baca(`${URL_K}?${k}`, (j) => j as unknown as T, "Data karyawan gagal dimuat."), [k]), { pertahankan: true });
}
export const uuid = () => crypto.randomUUID();
/** "07.55" menurut WITA. */
export const jam = (v: string | null) => (v ? waktuWita(v).slice(11) : "");
export const hariTanggal = (t: string) => `${HARI[urutHari(t)]}, ${tanggalWita(t)}`;
export const rentang = (dari: string | null, sampai: string | null) => (dari === sampai || !sampai ? tanggalWita(dari) : `${tanggalWita(dari)} sampai ${tanggalWita(sampai)}`);
const NADA_HARI: Record<StatusHari, Tone> = { hadir: "pos", telat: "warn", cuti: "info", izin: "info", sakit: "info", libur: "neu", menunggu: "neu", belum: "warn" };
export const LencanaHari = ({ h }: { h: { status: StatusHari; telat: number } }) => <StatusBadge tone={NADA_HARI[h.status]}>{STATUS_HARI[h.status]}{h.telat ? ` ${h.telat} menit` : ""}</StatusBadge>;
export const jamHadir = (h: { masuk: string | null; pulang: string | null; dari: string }) => (h.masuk ? `Masuk ${jam(h.masuk)}${h.pulang ? `, pulang ${jam(h.pulang)}` : ""} WITA${h.dari ? `, dari ${h.dari}` : ""}` : h.pulang ? `Pulang ${jam(h.pulang)} WITA, jam masuknya belum tercatat` : "");
/** Absen yang ditekan tanpa sinyal dan baru sampai kemudian; jamnya memakai jam ponsel. */
export const ketSusulan = (c: { susulan: string | null }) => (c.susulan ? `ditekan tanpa sinyal, sampai ${waktuWita(c.susulan)} WITA` : "");

type Bidang = { label: string; nilai: string; onUbah: (v: string) => void; wajib?: boolean; help?: string };
/** `kosong=""` = selalu ada yang terpilih, jadi tidak ada baris kosongnya. */
export const Pilih = ({ label, nilai, onUbah, wajib = true, help, isi, kosong = "Pilih" }: Bidang & { isi: readonly (readonly [string, string])[]; kosong?: string }) => <FormField label={label} required={wajib} help={help}>{(a) => <select {...a} className="fi-input" value={nilai} onChange={(e) => onUbah(e.target.value)}>{kosong && <option value="">{kosong}</option>}{isi.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>}</FormField>;
export const Tulis = ({ label, nilai, onUbah, wajib = true, help, maks = 80, mode, tipe = "text", daftar }: Bidang & { maks?: number; mode?: "numeric" | "decimal" | "tel"; tipe?: "text" | "time"; /** Saran yang muncul saat mengetik; yang tidak ada di daftar tetap boleh ditulis. */ daftar?: readonly string[] }) => <FormField label={label} required={wajib} help={help}>{(a) => <><input {...a} type={tipe} inputMode={mode} autoComplete="off" className="fi-input" maxLength={maks} value={nilai} list={daftar?.length ? `${a.id}-daftar` : undefined} onChange={(e) => onUbah(e.target.value)} />{daftar && daftar.length > 0 && <datalist id={`${a.id}-daftar`}>{daftar.map((x) => <option key={x} value={x} />)}</datalist>}</>}</FormField>;
export const Tanggal = ({ label, nilai, onUbah, wajib = true, help, dari, sampai }: Bidang & { dari?: string; sampai?: string }) => <FormField label={label} required={wajib} help={help}>{(a) => <input {...a} type="date" min={dari} max={sampai} className="fi-input" value={nilai} onChange={(e) => onUbah(e.target.value)} />}</FormField>;
export const daftarIsi = (o: Readonly<Record<string, string>>) => Object.entries(o);
/** Bilangan bulat dari isian; kosong atau bukan angka = null. */
export const bulat = (s: string) => (/^-?\d{1,4}$/.test(s.trim()) ? Number(s) : null);
export const PilihOrang = ({ orang, kecuali, ...x }: Bidang & { orang: readonly { id: string; nama: string; jabatan?: string }[]; kecuali?: string; kosong?: string }) => <Pilih {...x} isi={orang.filter((o) => o.id !== kecuali).map((o) => [o.id, o.jabatan ? `${o.nama}, ${o.jabatan}` : o.nama] as const)} />;
export function IsianBerkas({ label, berkas, onUbah, wajib = false, help = "PDF, JPG, atau PNG, paling besar 8 MB.", terima = "application/pdf,image/jpeg,image/png" }: { label: string; berkas: File | null; onUbah: (f: File | null) => void; wajib?: boolean; help?: string; terima?: string }) {
    return <FormField label={label} required={wajib} help={help} error={berkas && berkas.size > 8 * 1024 * 1024 ? "Berkasnya lebih dari 8 MB." : undefined}>{(a) => <input {...a} type="file" accept={terima} className="fi-input" onChange={(e) => onUbah(e.target.files?.[0] ?? null)} />}</FormField>;
}
export const Catatan = ({ children }: { children: ReactNode }) => <p className="fi-small fi-muted" style={{ margin: 0, overflowWrap: "anywhere" }}>{children}</p>;
