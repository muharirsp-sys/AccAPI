/*
 * Tujuan: Daftar aturan yang sudah berjalan di aplikasi beserta nilainya saat ini dan tempat mengubahnya (owner Q824, Q827). Nilainya dibaca dari yang benar-benar dipakai, bukan salinan.
 * Caller: ./Aturan. Dependensi: GET ?bagian=berlaku /api/aturan. Main Functions: Berlaku (default). Side Effects: HTTP.
 */
"use client";

import Link from "next/link";
import { useState } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Pilih, Tulis, daftarIsi } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { EmptyState, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { KELOMPOK, type Kelompok } from "@/lib/aturan/aturan";
import type { BarisBerlaku } from "@/lib/aturan/berlaku";
import { useAturan, type Akun } from "./bersama";

const PERBAIKAN = { label: "Usulkan perubahan", href: "/perbaikan?dari=/aturan" };
export default function Berlaku() {
    const [load, ulang] = useAturan<Akun & { isi: Record<Kelompok, BarisBerlaku[]>; gagal: string[] }>({ bagian: "berlaku" }), d = load.data, [kelompok, setKelompok] = useState(""), [cari, setCari] = useState(""), kata = cari.trim().toLowerCase();
    const isi = d ? (Object.keys(KELOMPOK) as Kelompok[]).filter((k) => !kelompok || k === kelompok).map((k) => [k, d.isi[k].filter((x) => !kata || `${x.nama} ${x.ket} ${x.nilai ?? ""}`.toLowerCase().includes(kata))] as const).filter(([, rows]) => rows.length) : [];
    return (
        <div className="grid gap-4">
            <Section title="Aturan yang sudah berjalan di aplikasi" subtitle="Nilainya dibaca langsung dari yang sedang dipakai.">
                <div className="fi-sect-in grid gap-3 sm:grid-cols-2">
                    <Pilih label="Kelompok" wajib={false} nilai={kelompok} onUbah={setKelompok} kosong="Semua kelompok" isi={daftarIsi(KELOMPOK)} />
                    <Tulis label="Cari aturan" wajib={false} nilai={cari} onUbah={setCari} help="Misalnya giro atau batas hari." />
                </div>
                <Tunggu load={load} ulang={ulang} label="Aturan yang berjalan" />
                {d && d.gagal.length > 0 && <div className="fi-sect-in"><MessageStrip tone="warn" title="Sebagian belum terbaca.">Bagian {d.gagal.join(", ")} gagal dibaca. Muat ulang layar untuk mencoba lagi.</MessageStrip></div>}
                {d && !isi.length && <EmptyState title="Tidak ada yang cocok" message="Ganti kata pencarian atau pilih semua kelompok." />}
            </Section>
            {isi.map(([k, rows]) => (
                <Section key={k} title={KELOMPOK[k]} subtitle={`${angka(rows.length)} aturan`}>
                    <ul style={POLOS}>{rows.map((x) => { const atur = x.atur ?? PERBAIKAN; return (
                        <Baris key={x.nama} judul={x.nama} ket={x.ket} lencana={x.nilai === null ? <StatusBadge tone="warn">Belum ditetapkan</StatusBadge> : <span className="fi-tnum" style={{ overflowWrap: "anywhere" }}><b>{x.nilai}</b></span>}>
                            {x.usulan && <Catatan>Angka awal dari aplikasi. Belum ditetapkan pimpinan.</Catatan>}
                            <span className="fi-btnrow fi-btnrow--teks"><Link className="fi-btn fi-btn--tertiary" href={atur.href} aria-label={`${x.atur ? `Ubah di ${atur.label}` : atur.label}: ${x.nama}`}>{x.atur ? `Ubah di ${atur.label}` : atur.label}</Link></span>
                        </Baris>
                    ); })}</ul>
                </Section>
            ))}
        </div>
    );
}
