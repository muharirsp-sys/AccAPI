/*
 * Tujuan: Profil Principal, bagian Ringkasan jabatan (owner Q258): yang perlu diketahui tiap jabatan, harian, mingguan, atau bulanan, dari data yang sama dengan profil.
 * Caller: ./ProfilPrincipal. Dependensi: GET /api/profil-principal?bagian=ringkasan. Main Functions: Ringkasan (default). Side Effects: HTTP; jabatan terakhir diingat di peramban ini.
 */
"use client";

import { useState } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { EmptyState, ListItem, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { JABATAN, JANGKA, type Jabatan, type Jangka } from "@/lib/profil-principal/aturan";
import type { ButirRingkas } from "@/lib/profil-principal/lihat";
import { SampaiKapan, useProfil, type Dasar, type Kepala } from "./bersama";

const KUNCI = "accapi_ringkasan_jabatan";
const ingat = (): Jabatan => { try { const v = localStorage.getItem(KUNCI) ?? ""; return Object.hasOwn(JABATAN, v) ? v as Jabatan : "owner"; } catch { return "owner"; } };
export default function Ringkasan({ buka }: Dasar) {
    const [jabatan, setJabatan] = useState<Jabatan>(ingat), [jangka, setJangka] = useState<Jangka>("hari"), [load, ulang] = useProfil<Kepala & { periode: string; butir: ButirRingkas[]; tertutup: string[] }>({ bagian: "ringkasan", jabatan, jangka }), d = load.data;
    const pilih = (j: Jabatan) => { setJabatan(j); try { localStorage.setItem(KUNCI, j); } catch { /* peramban tanpa penyimpanan: pilihannya tidak diingat */ } };
    return (
        <div className="grid gap-4">
            <Section title={`Ringkasan ${JABATAN[jabatan].nama}`} subtitle={JANGKA[jangka].ket}>
                <div className="fi-sect-in flex-wrap items-end" style={{ display: "flex" }}>
                    <div style={{ flex: "1 1 200px", maxWidth: 300 }}><FormField label="Jabatan">{(a) => <select {...a} className="fi-input" value={jabatan} onChange={(e) => pilih(e.target.value as Jabatan)}>{(Object.keys(JABATAN) as Jabatan[]).map((j) => <option key={j} value={j}>{JABATAN[j].nama}</option>)}</select>}</FormField></div>
                    <div className="fi-segs" role="group" aria-label="Jangka waktu">{(Object.keys(JANGKA) as Jangka[]).map((j) => <button key={j} type="button" aria-pressed={jangka === j} onClick={() => setJangka(j)}>{JANGKA[j].nama}</button>)}</div>
                </div>
                {!d || load.status === "galat" ? <Tunggu load={load} ulang={ulang} label="Ringkasan" /> : null}
                {d && (d.butir.length === 0 ? <EmptyState title="Tidak ada yang perlu dilaporkan" message={d.sampai ? "Tidak ada perubahan berarti pada jangka waktu ini." : "Angka principal belum pernah dihitung."} />
                    : <ul style={POLOS} aria-busy={load.status === "memuat"}>{d.butir.map((x, i) => <li key={i}><ListItem nama={x.judul} title={x.teks} badge={x.mendesak ? <StatusBadge tone="neg">Perlu dilihat</StatusBadge> : undefined} onClick={x.code ? () => buka("daftar", x.code) : undefined} /></li>)}</ul>)}
                {d && d.tertutup.length > 0 && <p className="fi-sect-in fi-small fi-muted" style={{ margin: 0 }}>Tidak ditampilkan untuk akun ini: {d.tertutup.join(", ")}.</p>}
            </Section>
            {d && <SampaiKapan d={d} />}
        </div>
    );
}
