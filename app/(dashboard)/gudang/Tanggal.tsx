/*
 * Tujuan: Persediaan yang perlu dilihat (owner Q158, Q159, Q192): dekat tanggal kedaluwarsa, tidak akan habis sebelum tanggalnya, tidak terjual, menumpuk, atau minus.
 * Caller: ./Gudang (hanya yang boleh melihat jumlah stok). Dependensi: GET /api/gudang?bagian=tanggal. Main Functions: Tanggal (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { ListItem, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { PERSEDIAAN, type Persediaan } from "@/lib/gudang/aturan";
import type { BarisPersediaan, HasilPersediaan } from "@/lib/gudang/persediaan";
import { tanggalWita } from "@/lib/tampil";
import { Isian, useGudang, type Dasar } from "./bersama";

const hari = (n: number) => new Intl.NumberFormat("id-ID").format(n);
const ket = (r: BarisPersediaan) => [r.tanggal && `${r.jumlahTanggal} bertanggal ${tanggalWita(r.tanggal)}`, r.takHabis && `perkiraan sisa ${r.takHabis} saat tanggalnya tiba`, r.akhir ? `terakhir terjual ${tanggalWita(r.akhir)}` : "tidak terjual dalam 90 hari"].filter(Boolean).join(", ");
const Lencana = ({ r }: { r: BarisPersediaan }) => <span className="flex flex-wrap gap-1">{r.masalah.map((m) => <StatusBadge key={m} tone={PERSEDIAAN[m].tone}>{PERSEDIAAN[m].label}</StatusBadge>)}</span>;
export default function Tanggal({ gudang, onBarang }: Dasar & { onBarang: (no: string) => void }) {
    const [load, ulang] = useGudang<HasilPersediaan>({ bagian: "tanggal", gudang }), [jenis, setJenis] = useState<Persediaan | "">(""), [divisi, setDivisi] = useState(""), d = load.data;
    const rows = (d?.rows ?? []).filter((r) => (!jenis || r.masalah.includes(jenis)) && (!divisi || r.divisi === divisi)), sebagian = useSebagian(rows, `${jenis}|${divisi}`), belum = (d?.belumTanggal ?? []).filter((r) => !divisi || r.divisi === divisi), sebagianBelum = useSebagian(belum, divisi);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Kedaluwarsa dan stok lama" />;
    return (
        <div className="grid gap-4">
            <Section title="Kedaluwarsa dan stok lama" subtitle="Dihitung dari stok sekarang dan penjualan 90 hari terakhir">
                <div className="fi-sect-in"><Isian>
                    <FormField label="Tampilkan">{(a) => <select {...a} className="fi-input" value={jenis} onChange={(e) => setJenis(e.target.value as Persediaan | "")}><option value="">Semua ({d.rows.length})</option>{(Object.keys(PERSEDIAAN) as Persediaan[]).map((k) => <option key={k} value={k}>{PERSEDIAAN[k].label} ({d.jumlah[k]})</option>)}</select>}</FormField>
                    <FormField label="Divisi">{(a) => <select {...a} className="fi-input" value={divisi} onChange={(e) => setDivisi(e.target.value)}><option value="">Semua divisi</option>{[...new Set([...d.rows, ...d.belumTanggal].map((r) => r.divisi).filter(Boolean))].sort().map((x) => <option key={x}>{x}</option>)}</select>}</FormField>
                </Isian></div>
                <ResponsiveTable title="Barang yang perlu dilihat" count={rows.length} rows={sebagian.tampil} rowKey={(r) => r.itemNo} status={load.status} error={load.error} onRetry={ulang}
                    columns={[{ key: "nama", header: "Barang", cell: (r) => <><button type="button" className="fi-link" style={{ textAlign: "left" }} onClick={() => onBarang(r.itemNo)}>{r.nama}</button> <span className="fi-kode">{r.itemNo}</span></> },
                        { key: "keadaan", header: "Keadaan", cell: (r) => <Lencana r={r} /> }, { key: "stok", header: "Stok", align: "end", cell: (r) => r.stok }, { key: "cukup", header: "Cukup untuk", align: "end", cell: (r) => (r.cukupHari === null ? "-" : `${hari(r.cukupHari)} hari`) }, { key: "ket", header: "Keterangan", secondary: true, cell: ket }]}
                    mobileItem={(r) => <ListItem doc={r.itemNo} title={r.nama} amount={r.stok} meta={[r.cukupHari !== null && `cukup ${hari(r.cukupHari)} hari`, ket(r)].filter(Boolean).join(", ")} badge={<Lencana r={r} />} onClick={() => onBarang(r.itemNo)} />}
                    empty={{ title: "Tidak ada barang yang perlu dilihat", message: jenis || divisi ? "Coba pilihan lain." : "Semua barang berstok masih terjual, dan tidak ada yang dekat tanggal kedaluwarsa." }} />
                {sebagian.lagi}
            </Section>
            {belum.length > 0 && <Section title="Tanggal kedaluwarsanya belum lengkap" subtitle={`${belum.length} barang di divisi yang wajib bertanggal`}>
                <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>{sebagianBelum.tampil.map((r) => <li key={r.itemNo}><ListItem doc={r.itemNo} title={r.nama} meta={r.divisi} amount={`${r.kurang} belum bertanggal`} onClick={() => onBarang(r.itemNo)} /></li>)}</ul>
                {sebagianBelum.lagi}
            </Section>}
        </div>
    );
}
