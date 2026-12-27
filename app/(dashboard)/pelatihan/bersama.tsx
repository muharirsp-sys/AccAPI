/*
 * Tujuan: Bagian yang dipakai layar Pelatihan dan Halaman Saya: baca dan kirim, bentuk datanya, lencana, dan isi materi.
 * Caller: ./Materi, ./RinciMateri, ./Kemampuan, ../saya/Belajar. Dependensi: GET|POST /api/pelatihan, components/fiori, lib/pelatihan/aturan. Main Functions: useLatih, tindak, LencanaMateri, LencanaBelajar, IsiMateri, izinPendek. Side Effects: HTTP.
 */
"use client";

import { useCallback } from "react";
import { Catatan, kirimHr } from "@/app/(dashboard)/karyawan/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { StatusBadge, type Tone } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { KEADAAN, STATUS_MATERI, type Keadaan, type StatusMateri } from "@/lib/pelatihan/aturan";
import { permissionKeyLabel } from "@/lib/rbac";
import type { bukaMateri, isiKemampuan, isiPelatihan, rinciMateri } from "@/lib/pelatihan/db";

const URL_P = "/api/pelatihan";
type Umum = { hariIni: string; hak: { id: string; karyawanId: string | null; kelola: boolean; sahkan: boolean } };
export type DaftarMateri = Awaited<ReturnType<typeof isiPelatihan>> & Umum;
export type SatuMateri = NonNullable<Awaited<ReturnType<typeof rinciMateri>>> & Umum;
export type DaftarKemampuan = Awaited<ReturnType<typeof isiKemampuan>> & Umum;
type Sop = NonNullable<NonNullable<Awaited<ReturnType<typeof bukaMateri>>>["sop"]>;
export const tindak = kirimHr(URL_P);
export function useLatih<T>(kueri: Record<string, string>) {
    const k = new URLSearchParams(kueri).toString();
    return useLoad(useCallback(() => baca(`${URL_P}?${k}`, (j) => j as unknown as T, "Data pelatihan gagal dimuat."), [k]), { pertahankan: true });
}
/** Nama izin tanpa penjelasan panjang per menu di dalam kurung. */
export const izinPendek = (k: string) => permissionKeyLabel(k).replace(/ \([^)]*:[^)]*\)$/, "");
const NADA_M: Record<StatusMateri, Tone> = { draf: "warn", terbit: "pos", diganti: "neu", dicabut: "neu" }, NADA_K: Record<Keadaan, Tone> = { lulus: "pos", belum: "neu", gagal: "warn", ulang: "warn", lewat: "neg" };
export const LencanaMateri = ({ status }: { status: StatusMateri }) => <StatusBadge tone={NADA_M[status]}>{STATUS_MATERI[status]}</StatusBadge>;
export const LencanaBelajar = ({ keadaan }: { keadaan: Keadaan }) => <StatusBadge tone={NADA_K[keadaan]}>{KEADAAN[keadaan]}</StatusBadge>;
const ALINEA = { margin: 0, whiteSpace: "pre-line", overflowWrap: "anywhere" } as const;
export function IsiMateri({ m, sop }: { m: { id: string; isi: string; tautan: string; berkas: boolean }; sop: Sop | null }) {
    return (
        <div className="grid gap-3">
            {m.isi && <p style={ALINEA}>{m.isi}</p>}
            {sop && <div><b>SOP {sop.judul}</b><p style={ALINEA}>{sop.isi}</p>{sop.pengecualian && <p style={ALINEA}><b>Pengecualian:</b> {sop.pengecualian}</p>}<Catatan>{sop.kode}, versi {sop.versi}{sop.pemilik && `. Penanggung jawab: ${sop.pemilik}`}{sop.dokumen && `. Dokumen aslinya: ${sop.dokumen}`}</Catatan></div>}
            {(m.berkas || m.tautan) && <span className="fi-btnrow">{m.berkas && <a className="fi-btn fi-btn--secondary" href={`${URL_P}?bagian=berkas&id=${m.id}`} target="_blank" rel="noreferrer">Buka berkas materi</a>}{m.tautan && <a className="fi-btn fi-btn--secondary" href={m.tautan} target="_blank" rel="noreferrer noopener">Buka tautan materi</a>}</span>}
        </div>
    );
}
