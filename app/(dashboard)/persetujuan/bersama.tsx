/*
 * Tujuan: Bagian yang dipakai layar Pusat Persetujuan: baca dan kirim, bentuk isinya, rincian pengajuan, dan hal yang perlu diperhatikan.
 * Caller: ./Persetujuan, ./Menunggu, ./Tanya, ./Riwayat, ./Wakil. Dependensi: GET|POST /api/persetujuan, lib/persetujuan. Main Functions: useSetuju, tindak, Rincian, Perhatian. Side Effects: HTTP.
 */
"use client";

import { useCallback } from "react";
import type { Dasar as DasarKerangka } from "@/app/(dashboard)/karyawan/Kerangka";
import { kirimHr } from "@/app/(dashboard)/karyawan/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { KeyValues } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import type { IsiBaris } from "@/lib/persetujuan/aturan";
import type { isiRiwayat, isiTanya, isiTunggu, isiWakil } from "@/lib/persetujuan/lihat";

export const URL_S = "/api/persetujuan";
export const BAGIAN = [["tunggu", "Menunggu Anda"], ["tanya", "Pertanyaan"], ["riwayat", "Riwayat"], ["wakil", "Pengganti"]] as const;
export type Dasar = DasarKerangka<(typeof BAGIAN)[number][0]>;
type Umum = { hariIni: string; kini: string };
export type DataTunggu = Awaited<ReturnType<typeof isiTunggu>> & Umum;
export type DataTanya = Awaited<ReturnType<typeof isiTanya>> & Umum;
export type DataRiwayat = Awaited<ReturnType<typeof isiRiwayat>> & Umum;
export type DataWakil = Awaited<ReturnType<typeof isiWakil>> & Umum;
export const tindak = kirimHr(URL_S);
export function useSetuju<T>(kueri: Record<string, string>) {
    const k = new URLSearchParams(kueri).toString();
    return useLoad(useCallback(() => baca(`${URL_S}?${k}`, (j) => j as unknown as T, "Daftar persetujuan gagal dimuat."), [k]), { pertahankan: true });
}
/** Label yang sama, misalnya beberapa baris jurnal, dikumpulkan di bawah satu nama. */
export function Rincian({ rinci }: { rinci: IsiBaris["rinci"] }) {
    const kumpul = new Map<string, string[]>();
    for (const [k, v] of rinci) kumpul.set(k, [...kumpul.get(k) ?? [], v]);
    return <KeyValues align="start" items={[...kumpul].map(([k, v]) => [k, v.length > 1 ? <>{v.map((x, i) => <span key={i} style={{ display: "block", overflowWrap: "anywhere" }}>{x}</span>)}</> : v[0]])} />;
}
export const Perhatian = ({ isi }: { isi: readonly string[] }) => (isi.length ? <ul className="fi-titik" style={{ margin: 0, color: "var(--warn)" }} aria-label="Perlu diperhatikan">{isi.map((x) => <li key={x} style={{ overflowWrap: "anywhere" }}>{x}</li>)}</ul> : null);
