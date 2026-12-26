/*
 * Tujuan: Bagian yang dipakai semua layar Profil Principal: baca dan kirim, persen, tanda penilaian, dan tabel umum untuk isi tiap bagian.
 * Caller: ./ProfilPrincipal dan semua bagiannya. Dependensi: GET|POST /api/profil-principal, components/fiori. Main Functions: useProfil, tindak, persen, TandaNilai, TabelIsi, SampaiKapan. Side Effects: HTTP.
 */
"use client";

import { useCallback } from "react";
import type { Jaga } from "@/app/(dashboard)/gudang/bersama";
import { useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { ListItem, MessageStrip, ResponsiveTable, StatusBadge } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { NILAI, type Sehat } from "@/lib/profil-principal/aturan";
import type { Hak, Tabel } from "@/lib/profil-principal/lihat";
import { tanggalWita, waktuWita } from "@/lib/tampil";

const URL_PROFIL = "/api/profil-principal";
export const BAGIAN = { daftar: "Semua principal", banding: "Perbandingan", ringkasan: "Ringkasan jabatan", kesepakatan: "Kesepakatan", atur: "Cara membagi biaya" } as const;
export type Bagian = keyof typeof BAGIAN;
export type { Hak };
export type Kepala = { sampai: string | null; pada: string | null; klaim: { lengkap: boolean; hari: number; semua: number } };
/** `kabar` = pesan berhasil. `buka` dengan kode = profil principal itu. */
export type Dasar = { hak: Hak; hariIni: string; kabar: (teks: string) => void; jaga: Jaga; buka: (b: Bagian, code?: string) => void };
export const tindak = (aksi: string, isi: Record<string, unknown>) => kirim(URL_PROFIL, { aksi, ...isi });
export function useProfil<T>(kueri: Record<string, string>) {
    const k = new URLSearchParams(kueri).toString();
    return useLoad(useCallback(() => baca(`${URL_PROFIL}?${k}`, (j) => j as unknown as T, "Data principal gagal dimuat."), [k]), { pertahankan: true });
}
export const angka = (n: number) => n.toLocaleString("id-ID");
export const persen = (n: number | null, desimal = 1) => (n === null ? "-" : `${(n * 100).toLocaleString("id-ID", { maximumFractionDigits: desimal })}%`);
/** Naik dan turun ditulis dengan kata, supaya terbaca tanpa warna. */
export const naik = (n: number | null) => (n === null ? "Belum bisa dibandingkan" : Math.abs(n) < 0.0005 ? "Tetap" : `${n > 0 ? "Naik" : "Turun"} ${persen(Math.abs(n))}`);
export const TandaNilai = ({ s }: { s: Pick<Sehat, "nilai"> }) => <StatusBadge tone={NILAI[s.nilai].tone}>{NILAI[s.nilai].label}</StatusBadge>;

export function SampaiKapan({ d }: { d: Kepala }) {
    return <>
        <p className="fi-small fi-muted" style={{ margin: 0 }}>{d.sampai ? `Penjualan dan retur sampai ${tanggalWita(d.sampai)}, dihitung ${d.pada ? waktuWita(d.pada) : "belum diketahui"}.` : ""}</p>
        {!d.klaim.lengkap && <MessageStrip tone="info" title="Accurate masih dibaca.">Kwitansi promo toko dan penggantian principal baru terbaca {angka(d.klaim.hari)} dari {angka(d.klaim.semua)} hari terakhir. Untung dan klaim baru dinilai sesudah lengkap.</MessageStrip>}
    </>;
}
/** Tabel yang susunannya datang dari server. Kolom pertama menjadi judul baris di ponsel, kolom angka terakhir nilainya. */
export function TabelIsi({ t }: { t: Tabel }) {
    const { tampil, lagi } = useSebagian(t.baris, t.judul), akhir = t.kanan[t.kanan.length - 1], lain = (b: string[]) => b.flatMap((x, i) => (i === 0 || i === akhir || x === "-" || x === "" ? [] : [`${t.kolom[i]}: ${x}`]));
    const baris = tampil.map((isi, i) => ({ i, isi }));
    return <div>
        <ResponsiveTable title={t.judul} count={t.baris.length + (t.sisa ?? 0)} rows={baris} rowKey={(b) => String(b.i)} columns={t.kolom.map((k, i) => ({ key: String(i), header: k, align: t.kanan.includes(i) ? "end" as const : undefined, cell: (b: { isi: string[] }) => <span style={{ overflowWrap: "anywhere" }}>{b.isi[i]}</span> }))}
            mobileItem={(b) => <ListItem nama={b.isi[0]} amount={akhir ? b.isi[akhir] : undefined} title={lain(b.isi).join(", ") || undefined} meta={akhir ? t.kolom[akhir] : undefined} />} empty={{ title: "Tidak ada data" }} />
        {lagi}{!lagi && t.sisa ? <p className="fi-small fi-muted" style={{ margin: "8px 12px 0" }}>{angka(t.baris.length)} teratas ditampilkan dari {angka(t.baris.length + t.sisa)}.</p> : null}
    </div>;
}
