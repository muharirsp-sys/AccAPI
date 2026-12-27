/*
 * Tujuan: Bagian yang dipakai layar Rekrutmen: baca dan kirim, bentuk datanya, lencana, dan isi uraian jabatan.
 * Caller: ./Daftar, ./Rinci, ./Kandidat, ./Uraian, ./Hasil. Dependensi: GET|POST /api/rekrutmen, components/fiori, lib/rekrutmen/aturan. Main Functions: useRekrutmen, tindak, LencanaButuh, LencanaKandidat, IsiUraian, nilaiTeks. Side Effects: HTTP.
 */
"use client";

import { useCallback } from "react";
import { kirimHr } from "@/app/(dashboard)/karyawan/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { StatusBadge, type Tone } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { STATUS_BUTUH, STATUS_KANDIDAT, TAHAP, TAHAP_NILAI, tahapKecil, type StatusButuh, type StatusKandidat, type Tahap, type Uraian } from "@/lib/rekrutmen/aturan";
import type { hasilAsal, isiRekrutmen, isiUraian, rinciButuh, rinciKandidat } from "@/lib/rekrutmen/db";

const URL_R = "/api/rekrutmen";
type Umum = { hariIni: string; hak: { id: string; ajukan: boolean; kelola: boolean; sahkan: boolean } };
export type IsiDaftar = Awaited<ReturnType<typeof isiRekrutmen>> & Umum;
export type IsiButuh = NonNullable<Awaited<ReturnType<typeof rinciButuh>>> & Umum;
export type IsiKandidat = NonNullable<Awaited<ReturnType<typeof rinciKandidat>>> & Umum;
export type DaftarUraian = Awaited<ReturnType<typeof isiUraian>> & Umum;
export type IsiHasil = Awaited<ReturnType<typeof hasilAsal>> & Umum;
export const tindak = kirimHr(URL_R);
export const alamatBerkas = (id: string) => `${URL_R}?bagian=berkas&id=${id}`;
export function useRekrutmen<T>(kueri: Record<string, string>) {
    const k = new URLSearchParams(kueri).toString();
    return useLoad(useCallback(() => baca(`${URL_R}?${k}`, (j) => j as unknown as T, "Data rekrutmen gagal dimuat."), [k]), { pertahankan: true });
}
const NADA_B: Record<StatusButuh, Tone> = { diajukan: "warn", disetujui: "info", ditolak: "neg", terpenuhi: "pos", batal: "neu" }, NADA_K: Record<StatusKandidat, Tone> = { berjalan: "info", diterima: "pos", berhenti: "neu", mundur: "neu" };
export const LencanaButuh = ({ status }: { status: StatusButuh }) => <StatusBadge tone={NADA_B[status]}>{STATUS_BUTUH[status]}</StatusBadge>;
/** Yang masih berjalan menampilkan tahapnya, supaya terlihat siapa yang harus bertindak. */
export const LencanaKandidat = ({ status, tahap }: { status: StatusKandidat; tahap: Tahap }) => <StatusBadge tone={NADA_K[status]}>{status === "berjalan" ? TAHAP[tahap] : STATUS_KANDIDAT[status]}</StatusBadge>;
export const rataTeks = (rata: number | null) => (rata === null ? "Belum dinilai" : `${rata.toLocaleString("id-ID")} dari 5`);
const GARIS_BARU = { margin: 0, whiteSpace: "pre-line", overflowWrap: "anywhere" } as const;
export function IsiUraian({ isi }: { isi: Uraian }) {
    return (
        <div className="grid gap-3">
            <div><b>Tanggung jawab</b><p style={GARIS_BARU}>{isi.tanggung}</p></div>
            <div><b>Syarat</b><p style={GARIS_BARU}>{isi.syarat}</p></div>
            {TAHAP_NILAI.filter((t) => isi.ukuran.some((u) => u.tahap === t)).map((t) => <div key={t}><b>Yang dinilai di {tahapKecil(t)}</b><ul className="fi-titik">{isi.ukuran.filter((u) => u.tahap === t).map((u) => <li key={u.id}>{u.nama}{u.tanya && <span className="fi-muted" style={{ display: "block", whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{u.tanya}</span>}</li>)}</ul></div>)}
        </div>
    );
}
