/*
 * Tujuan: Bagian yang dipakai semua layar Pemeriksaan: baca dan kirim (dengan atau tanpa foto), nama bagian, isian rupiah dan foto bukti, pilihan bagian perusahaan.
 * Caller: ./Pemeriksaan dan semua bagiannya. Dependensi: GET|POST /api/pemeriksaan, app/(dashboard)/pengiriman/Bukti (kamera), components/fiori. Main Functions: usePeriksa, tindak, keRupiah, IsianFoto, PilihBagian, LihatFoto. Side Effects: HTTP, kamera.
 */
"use client";

import Image from "next/image";
import { useCallback } from "react";
import type { Jaga } from "@/app/(dashboard)/gudang/bersama";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { AmbilFoto } from "@/app/(dashboard)/pengiriman/Bukti";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { FormField, useLoad } from "@/components/fiori/interactive";
import { BAGIAN_PERIKSA } from "@/lib/periksa/aturan";
import { sebabHttp } from "@/lib/tampil";

const URL_P = "/api/pemeriksaan";
export const BAGIAN = { perlu: "Perlu diperiksa", temuan: "Temuan", jadwal: "Sampel dan mendadak", risiko: "Risiko dan kewajiban", laporan: "Laporan", telusuri: "Telusuri dokumen", atur: "Batas pemeriksaan" } as const;
export type Bagian = keyof typeof BAGIAN;
export type Hak = { id: string; lihat: boolean; catat: boolean; rahasia: boolean; atur: boolean };
export type Tujuan = { bagian: Bagian; uji?: string; id?: string; q?: string };
/** `kabar` = pesan berhasil. `buka` = pindah bagian atau rincian, ditanya dulu bila ada isian yang belum disimpan. */
export type Dasar = { kabar: (teks: string) => void; jaga: Jaga; buka: (t: Tujuan) => void };
export type Foto = { blob: Blob; url: string } | null;
export async function tindak(aksi: string, isi: Record<string, unknown>, foto?: Foto): Promise<Record<string, unknown>> {
    if (!foto) return kirim(URL_P, { aksi, ...isi });
    const fd = new FormData(); fd.set("data", JSON.stringify({ aksi, ...isi })); fd.set("foto", foto.blob, "foto.jpg");
    const res = await fetch(URL_P, { method: "POST", body: fd }).catch(() => { throw new Error(sebabHttp(0)); }), j = await res.json().catch(() => ({})) as Record<string, unknown>;
    if (!res.ok) throw new Error(typeof j.error === "string" ? j.error : sebabHttp(res.status));
    return j;
}
export function usePeriksa<T>(kueri: Record<string, string>) {
    const k = new URLSearchParams(kueri).toString();
    return useLoad(useCallback(() => baca(`${URL_P}?${k}`, (j) => j as unknown as T, "Data pemeriksaan gagal dimuat."), [k]), { pertahankan: true });
}
/** Isian rupiah: kosong = belum diketahui (null), bukan angka = NaN. */
export const keRupiah = (s: string): number | null => { if (!s.trim()) return null; const n = angkaIsian(s); return n === null || n < 0 ? Number.NaN : n; };
export const IsianFoto = ({ foto, onFoto, judul }: { foto: Foto; onFoto: (f: Foto) => void; judul: string }) => <AmbilFoto foto={foto} onFoto={onFoto} judul={judul} label="Foto bukti, bila ada" wajib={false} />;
export const LihatFoto = ({ file, alt }: { file: string; alt: string }) => <a href={`${URL_P}/foto/${file}`} target="_blank" rel="noreferrer" style={{ display: "inline-block", width: "fit-content" }}><Image src={`${URL_P}/foto/${file}`} alt={alt} width={160} height={120} unoptimized style={{ objectFit: "cover", borderRadius: "var(--r-md)", background: "var(--surface-2)" }} /></a>;
export function PilihBagian({ nilai, onUbah, label = "Bagian yang terkait" }: { nilai: string; onUbah: (v: string) => void; label?: string }) {
    const daftar: string[] = [...BAGIAN_PERIKSA]; if (nilai && !daftar.includes(nilai)) daftar.push(nilai);
    return <FormField label={label} required>{(a) => <select {...a} className="fi-input" value={nilai} onChange={(e) => onUbah(e.target.value)}><option value="">Pilih bagian</option>{daftar.map((b) => <option key={b}>{b}</option>)}</select>}</FormField>;
}
