/*
 * Tujuan: Bagian yang dipakai semua layar Pusat Barang: baca satu bagian, kirim tindakan, pilih barang Accurate, daftar principal, dan tabel yang dibuka bertahap.
 * Caller: PusatBarang, Beres, CekBaru, Kemasan, Katalog; angkaIsian juga Stok, Pengiriman, Retur, Kredit. Dependensi: GET|POST /api/pusat-barang, components/fiori, lib/angka-lokal.
 * Main Functions: useBagian, tindak, angkaIsian, keIsian, PilihBarang, PilihPrincipal, useSebagian.
 * Side Effects: HTTP.
 */
"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, ErrorState, MessageStrip, Skeleton } from "@/components/fiori/core";
import { FormField, useLoad, type Load } from "@/components/fiori/interactive";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { parseLocaleNumber } from "@/lib/angka-lokal";
import type { PilihanBarang, Ringkasan } from "@/lib/pusat-barang/db";

export const URL_PB = "/api/pusat-barang";
/** `izin` = izin Pusat Barang akun ini; `berubah` = kabar sukses + ringkasan dimuat ulang. */
export type Bersama = { izin: readonly string[]; otomatis: boolean; ringkas: Ringkasan; principal: readonly string[]; berubah: (teks: string) => void };
export const tindak = (aksi: string, isi: Record<string, unknown>) => kirim(URL_PB, { aksi, ...isi });
export const useBagian = <T,>(bagian: string) => useLoad(useCallback(() => baca(`${URL_PB}?bagian=${bagian}`, (j) => j.rows as T[], "Data gagal dimuat."), [bagian]));
/** Angka dari isian: titik = pemisah ribuan ("12.500" = 12500), koma = desimal ("1,125" = 1,125); kosong atau bukan angka = null. */
export const angkaIsian = (s: string) => { const t = s.trim(), n = /^\d+,\d+$/.test(t) ? Number(t.replace(",", ".")) : parseLocaleNumber(t); return /\d/.test(t) && Number.isFinite(n) ? n : null; };
/** Kebalikan angkaIsian untuk nilai awal isian: 1.125 (angka) = "1,125", supaya titiknya tidak terbaca sebagai ribuan. */
export const keIsian = (n: number) => String(n).replace(".", ",");

/** Kerangka memuat/galat; `null` = data siap ditampilkan. */
export function Tunggu({ load, ulang, label }: { load: Load<unknown>; ulang: () => void; label: string }) {
    if (load.data === undefined) return load.status === "galat" ? <ErrorState title={`${label} belum bisa ditampilkan`} message={load.error} onRetry={ulang} /> : <Skeleton rows={6} label={`Memuat ${label.toLowerCase()}`} />;
    return load.status === "galat" ? <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip> : null;
}

export function PilihPrincipal({ daftar, nilai, onUbah, required, semua }: { daftar: readonly string[]; nilai: string; onUbah: (v: string) => void; required?: boolean; semua?: string }) {
    return <FormField label="Principal" required={required}>{(a) => <select {...a} className="fi-input" value={nilai} onChange={(e) => onUbah(e.target.value)}><option value="">{semua ?? "Pilih principal"}</option>{daftar.map((p) => <option key={p}>{p}</option>)}</select>}</FormField>;
}

/** Cari menurut kode atau nama, lalu pilih satu: kode tidak pernah diterima dari ketikan bebas. */
export function PilihBarang({ nilai, onUbah, label = "Barang di Accurate" }: { nilai: PilihanBarang | null; onUbah: (b: PilihanBarang | null) => void; label?: string }) {
    const [cari, setCari] = useState(""), [hasil, setHasil] = useState<{ q: string; load: Load<PilihanBarang[]> } | null>(null), q = cari.trim();
    useEffect(() => {
        if (q.length < 2) return;
        let hidup = true;
        const t = setTimeout(() => void baca(`${URL_PB}?barang=${encodeURIComponent(q)}`, (j) => j.rows as PilihanBarang[], "Barang gagal dicari.").then((load) => { if (hidup) setHasil({ q, load }); }), 300);
        return () => { hidup = false; clearTimeout(t); };
    }, [q]);
    if (nilai) return <div className="fi-field"><span className="fi-label">{label}</span><span className="fi-btnrow"><span><b>{nilai.no}</b> {nilai.nama}</span><Button variant="tertiary" onClick={() => onUbah(null)}>Ganti pilihan</Button></span></div>;
    const h = q.length >= 2 && hasil?.q === q ? hasil.load : null;
    return (
        <div className="grid gap-2">
            <FormField label={label} required help="Ketik kode atau sebagian nama, lalu pilih dari daftar.">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField>
            <div role="status" className="fi-small">{q.length < 2 ? "" : !h ? "Mencari…" : h.status === "galat" ? h.error : h.data?.length === 0 ? "Tidak ada barang aktif yang cocok." : `${h.data?.length} barang ditemukan.`}</div>
            {h?.data && h.data.length > 0 && <ul aria-label="Hasil pencarian barang" className="grid gap-1" style={{ listStyle: "none", padding: 0, margin: 0, maxHeight: 220, overflowY: "auto" }}>{h.data.map((b) => (
                <li key={b.no}><Button variant="tertiary" onClick={() => onUbah(b)}><span style={{ textAlign: "left", whiteSpace: "normal" }}><b>{b.no}</b> {b.nama}</span></Button></li>))}</ul>}
        </div>
    );
}

/** Tabel panjang dibuka 50 baris demi 50 baris; kembali ke awal saat `kunci` (saringan) berganti. */
export function useSebagian<T>(rows: readonly T[], kunci: string) {
    const [n, setN] = useState({ kunci, n: 50 }), batas = n.kunci === kunci ? n.n : 50;
    return { tampil: rows.slice(0, batas), lagi: rows.length > batas ? <span className="fi-btnrow" style={{ padding: "8px 12px" }}><Button onClick={() => setN({ kunci, n: batas + 50 })}>Tampilkan 50 lagi</Button><span className="fi-small fi-muted">{batas} dari {rows.length} ditampilkan</span></span> : null };
}
