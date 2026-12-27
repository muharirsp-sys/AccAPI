/*
 * Tujuan: Bagian yang dipakai layar Penilaian dan Halaman Saya: baca dan kirim, pilihan masa, lencana keadaan, dan isi satu penilaian yang dibaca penilai maupun orangnya.
 * Caller: ./Daftar, ./Rinci, ./Susunan, ../saya/Kinerja. Dependensi: GET|POST /api/penilaian, components/fiori, lib/kinerja/aturan. Main Functions: usePenilaian, tindak, pilihanMasa, LencanaNilai, besar, ketButir, IsiPenilaian, DaftarKeberatan. Side Effects: HTTP.
 */
"use client";

import { useCallback, type ReactNode } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, kirimHr } from "@/app/(dashboard)/karyawan/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { Baris } from "@/app/(dashboard)/tutup-buku/bersama";
import { Section, StatusBadge, type Tone } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { LINGKUP, STATUS_NILAI, namaMasa, rentangMasa, type ButirNilai, type StatusNilai } from "@/lib/kinerja/aturan";
import type { isiKinerja, isiSusunan, rinciNilai } from "@/lib/kinerja/db";
import { tanggalWita } from "@/lib/tampil";

const URL_N = "/api/penilaian";
export type Hak = { id: string; karyawanId: string | null; lihat: boolean; kelola: boolean; sahkan: boolean };
type Umum = { hariIni: string; hak: Hak };
export type IsiDaftar = Awaited<ReturnType<typeof isiKinerja>> & Umum;
export type IsiSusunan = Awaited<ReturnType<typeof isiSusunan>> & Umum;
type Rinci = NonNullable<Awaited<ReturnType<typeof rinciNilai>>>;
export type IsiRinci = Omit<Rinci, "hak"> & { hariIni: string; hak: Hak & Rinci["hak"] };
export const tindak = kirimHr(URL_N);
export function usePenilaian<T>(kueri: Record<string, string>) {
    const k = new URLSearchParams(kueri).toString();
    return useLoad(useCallback(() => baca(`${URL_N}?${k}`, (j) => j as unknown as T, "Data penilaian gagal dimuat."), [k]), { pertahankan: true });
}
/** Hanya masa yang sudah selesai: 12 bulan, 4 kuartal, dan 2 tahun terakhir. */
export function pilihanMasa(hariIni: string): [string, string][] {
    const y = Number(hariIni.slice(0, 4)), b = Number(hariIni.slice(5, 7)), dua = (n: number) => String(n).padStart(2, "0");
    const bulan = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(y, b - 1 - i, 1))).map((d) => `${d.getUTCFullYear()}-${dua(d.getUTCMonth() + 1)}`), kuartal = Array.from({ length: 5 }, (_, i) => y * 4 + Math.floor((b - 1) / 3) - i).map((n) => `${Math.floor(n / 4)}-K${(n % 4) + 1}`), tahun = [y, y - 1, y - 2].map(String);
    return [...bulan, ...kuartal, ...tahun].filter((m) => rentangMasa(m).sampai < hariIni && m >= "2020").map((m) => [m, namaMasa(m)]);
}
const NADA: Record<StatusNilai, Tone> = { draf: "neu", dikirim: "info", selesai: "pos", batal: "neu" };
/** `ditanggapi` = karyawannya sudah membalas, jadi yang ditunggu sekarang penilainya. */
export const LencanaNilai = ({ status, ditanggapi = false }: { status: StatusNilai | null; ditanggapi?: boolean }) => (!status ? <StatusBadge tone="warn">Belum dibuat</StatusBadge> : status === "dikirim" && ditanggapi ? <StatusBadge tone="warn">Sudah ditanggapi</StatusBadge> : <StatusBadge tone={NADA[status]}>{STATUS_NILAI[status]}</StatusBadge>);
export const angka = (n: number | null) => (n === null ? "-" : n.toLocaleString("id-ID", { maximumFractionDigits: 2 }));
/** "92%", "Rp 1.500.000", atau "12 faktur". */
export const besar = (n: number | null, satuan: string) => (n === null ? "Belum ada" : satuan === "%" ? `${angka(n)}%` : /^rp\.?$|^rupiah$/i.test(satuan) ? `Rp ${angka(n)}` : [angka(n), satuan].filter(Boolean).join(" "));
type Butir = ButirNilai & { skor: number | null };
/** Target, bobot, asal angkanya, dan pembetulannya: semua yang dibutuhkan orangnya untuk memeriksa sendiri (Q393). */
export function ketButir(b: Butir): string {
    return [`Target ${b.arah === "turun" ? "paling banyak " : ""}${besar(b.target, b.satuan)}, bobot ${b.bobot}`, LINGKUP[b.lingkup], b.dasar.replace(/\.$/, "")].filter(Boolean).join(". ").replaceAll("Rp ", "Rp\u00a0");
}
/** Ukuran beserta angkanya, untuk dibaca. `aksi` = tombol di tiap ukuran. */
export function DaftarButir({ butir, aksi }: { butir: readonly Butir[]; aksi?: (b: Butir) => ReactNode }) {
    return (
        <ul style={POLOS}>{butir.map((b) => (
            <Baris key={b.id} judul={b.nama} ket={ketButir(b)} lencana={<span><b className="fi-tnum">{besar(b.nyata, b.satuan)}</b> <span className="fi-small fi-muted">{b.keluar ? "tidak dihitung" : b.skor === null ? "" : `nilai ${angka(b.skor)}`}</span></span>}>
                {b.keluar && <Catatan>Tidak dihitung: {b.keluar}</Catatan>}
                {b.catatan && <Catatan>{b.asli !== null && b.nyata !== b.asli ? `Dibetulkan dari ${besar(b.asli, b.satuan)}: ` : ""}{b.catatan}</Catatan>}
                {b.ket && <Catatan>{b.ket}</Catatan>}
                {aksi?.(b)}
            </Baris>))}</ul>
    );
}
type Keberatan = IsiRinci["keberatan"][number];
export function DaftarKeberatan({ rows, satuan, aksi }: { rows: readonly Keberatan[]; satuan: (butir: string) => string; aksi?: (k: Keberatan) => ReactNode }) {
    return rows.length > 0 && (
        <Section title="Keberatan">
            <ul style={POLOS}>{rows.map((k) => (
                <Baris key={k.id} judul={k.nama} ket={`Diajukan ${tanggalWita(k.pada)}`} lencana={k.jawab === null ? <StatusBadge tone="warn">Belum dijawab</StatusBadge> : <StatusBadge tone="neu">Sudah dijawab</StatusBadge>}>
                    <span style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{k.isi}</span>
                    {k.jawab !== null && <Catatan>{k.jawabNama}: {k.jawab}{k.baru !== null && ` Angkanya dibetulkan dari ${besar(k.lama, satuan(k.butir))} menjadi ${besar(k.baru, satuan(k.butir))}.`}</Catatan>}
                    {k.jawab === null && aksi?.(k)}
                </Baris>))}</ul>
        </Section>
    );
}
export const Alinea = ({ judul, isi }: { judul: string; isi: string }) => (isi ? <div><b>{judul}</b><p style={{ margin: 0, whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{isi}</p></div> : null);
