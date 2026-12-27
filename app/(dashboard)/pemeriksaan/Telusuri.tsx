/*
 * Tujuan: Pemeriksaan, bagian Telusuri dokumen (owner Q627): satu nomor dokumen, semua kejadiannya berurutan dari order sampai pelunasan, beserta dari mana tiap baris berasal.
 * Caller: ./Pemeriksaan, tombol Telusuri di Temuan dan Sampel. Dependensi: GET /api/pemeriksaan?bagian=telusuri, ./bersama. Main Functions: Telusuri (default), Hasil. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, angka, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, Section } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import type { telusuri } from "@/lib/periksa/lihat";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { usePeriksa, type Dasar } from "./bersama";

export default function Telusuri({ q, buka }: Dasar & { q: string }) {
    const [cari, setCari] = useState(q), pendek = cari.trim().length < 4;
    return (
        <div className="grid gap-4">
            <Section title="Telusuri dokumen" subtitle="Faktur, pelunasan, jurnal, LPB, SPPD, atau nomor temuan">
                <form className="fi-sect-in" onSubmit={(e) => { e.preventDefault(); if (!pendek) buka({ bagian: "telusuri", q: cari.trim() }); }}><div className="flex flex-wrap items-end gap-3">
                    <div style={{ flex: "1 1 220px", maxWidth: 420, minWidth: 0 }}><FormField label="Nomor dokumen lengkap">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" maxLength={80} value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField></div>
                    <Button type="submit" variant="primary" disabled={pendek} disabledReason={pendek ? "Tulis nomor lengkapnya" : undefined}>Telusuri</Button>
                </div></form>
            </Section>
            {q && <Hasil q={q} />}
        </div>
    );
}
function Hasil({ q }: { q: string }) {
    const [load, ulang] = usePeriksa<Awaited<ReturnType<typeof telusuri>>>({ bagian: "telusuri", q }), d = load.data;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Kejadian dokumen" />;
    return (
        <Section title={d.q} subtitle={d.kejadian.length ? `${angka(d.kejadian.length)} kejadian, dari yang paling awal${d.faktur ? `. ${d.faktur.toko}, sisa ${uang(d.faktur.sisa)}` : ""}` : undefined}>
            {!d.kejadian.length ? <EmptyState title="Nomor itu tidak ditemukan" message="Tulis nomornya persis seperti di Accurate. Dokumen sebelum jurnalnya dibaca di sini tidak ikut tercari." /> : <ol style={POLOS}>{d.kejadian.map((k, i) => <Baris key={`${k.pada}|${i}`} judul={k.apa} ket={`${k.pada.length > 10 ? waktuWita(k.pada) : tanggalWita(k.pada)}, dari ${k.sumber}`}>{k.rincian && <p style={{ margin: 0, overflowWrap: "anywhere" }}>{k.rincian}</p>}</Baris>)}</ol>}
        </Section>
    );
}
