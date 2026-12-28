/*
 * Tujuan: Dua antrean pertama retur (owner Q983, Q1077, Q1078): permintaan lama yang masih menunggu putusan Admin (hilang sesudah habis; sejak 28 Des 2026 keputusannya otomatis), dan yang sudah disetujui tetapi belum masuk SRB (dikelompokkan per toko dan divisi).
 * Caller: ./Retur. Dependensi: POST terbit /api/retur, form-kontrol/PutusanRetur, lib/retur/aturan, components/fiori. Main Functions: Permintaan, BelumSrb. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Button, EmptyState, ResponsiveTable, Section } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { PutusanRetur, TolakRetur } from "@/app/(dashboard)/form-kontrol/PutusanRetur";
import { bisaDitarik, type BarisRetur } from "@/app/(dashboard)/form-kontrol/retur-ui";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { BarisPonsel } from "@/app/(dashboard)/pengiriman/bersama";
import { labelKondisiRetur, tambahHari } from "@/lib/form-kontrol/saran-stok";
import { HARI_BERLAKU, HARI_BERLAKU_MAKS } from "@/lib/retur/aturan";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import type { DataRetur } from "./Retur";

type Props = { d: DataRetur; berubah: (teks: string) => void };
const minta = (r: BarisRetur) => `${r.jumlah} ${r.satuan}, ${labelKondisiRetur(r.kondisi).toLowerCase()}`;
export function Permintaan({ d, berubah }: Props) {
    const [putus, setPutus] = useState<BarisRetur | null>(null), rows = d.antrean.filter((r) => r.status === "diajukan");
    const aksi = (r: BarisRetur) => (d.boleh.admin ? <Button onClick={() => setPutus(r)} aria-label={`Putuskan retur ${r.namaBarang} ${r.custName}`}>Putuskan</Button> : null);
    if (rows.length === 0) return null;
    return (
        <>
            <ResponsiveTable<BarisRetur> title="Menunggu putusan Admin" count={rows.length} rows={rows} rowKey={(r) => r.id} empty={{ title: "Tidak ada permintaan yang menunggu" }}
                columns={[{ key: "barang", header: "Barang", cell: (r) => <>{r.namaBarang}<span className="fi-codes">{r.kodeBarang}</span></> }, { key: "minta", header: "Diminta", cell: (r) => <>{minta(r)}{r.keterangan && <span className="fi-small" style={{ display: "block" }}>{r.keterangan}</span>}</> },
                    { key: "toko", header: "Toko", cell: (r) => <>{r.custName}<span className="fi-codes">{r.custCode}, {r.principle}</span></> }, { key: "tanggal", header: "Diajukan", secondary: true, cell: (r) => `${tanggalPendek(r.tanggal)}, ${r.salesCode}` }, ...(d.boleh.admin ? [{ key: "aksi", header: "Tindakan", align: "end" as const, cell: aksi }] : [])]}
                mobileItem={(r) => <BarisPonsel doc={r.kodeBarang} title={r.namaBarang} meta={`${minta(r)}. ${r.custName}, ${r.principle}`} aksi={aksi(r)} />} />
            {putus && <PutusanRetur key={putus.id} r={putus} onTutup={() => setPutus(null)} onJadi={(t) => { setPutus(null); berubah(t); }} />}
        </>
    );
}

export function BelumSrb({ d, berubah }: Props) {
    const [terbit, setTerbit] = useState<{ rows: BarisRetur[]; pilih: Set<string>; sampai: string } | null>(null), [tarik, setTarik] = useState<BarisRetur | null>(null), maks = tambahHari(d.hariIni, HARI_BERLAKU_MAKS);
    const grup = [...d.antrean.filter((r) => r.status !== "diajukan").reduce((m, r) => { const k = `${r.custCode}|${r.principle}|${r.salesCode}`; return m.set(k, [...(m.get(k) ?? []), r]); }, new Map<string, BarisRetur[]>())];
    return (
        <Section id="belum-srb" title="Disetujui, belum ada SRB" subtitle={grup.length ? `${grup.length} toko` : undefined}>
            <div className="fi-sect-in">{grup.length === 0 ? <EmptyState title="Semua yang disetujui sudah masuk SRB" /> : <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{grup.map(([k, rows]) => (
                <li key={k} className="flex flex-wrap items-center justify-between gap-2" style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}>
                    <div className="min-w-0" style={{ flex: "1 1 18rem" }}><b>{rows[0].custName}</b><span className="fi-codes">{rows[0].custCode}, {rows[0].principle}, {rows[0].salesCode}</span>{rows.map((r) => <span key={r.id} className="fi-small" style={{ display: "block" }}>{r.namaBarang}: {r.jumlahDisetujui} {r.satuan}{r.fakturAsal ? `, dari ${r.fakturAsal}` : ""}
                        {r.hitung?.ditolak && " Admin pernah menolak barang ini untuk toko ini."}
                        {d.boleh.admin && bisaDitarik(r) && <Button variant="tertiary" aria-label={`Tolak retur ${r.namaBarang} ${r.custName}`} onClick={() => setTarik(r)}>Tolak</Button>}</span>)}</div>
                    {d.boleh.admin && <Button variant="primary" aria-label={`Terbitkan SRB ${rows[0].custName}`} onClick={() => setTerbit({ rows, pilih: new Set(rows.map((r) => r.id)), sampai: tambahHari(d.hariIni, HARI_BERLAKU) })}>Terbitkan SRB</Button>}
                </li>))}</ul>}</div>
            {tarik && <TolakRetur key={tarik.id} r={tarik} onTutup={() => setTarik(null)} onJadi={() => { setTarik(null); berubah(`Retur ${tarik.namaBarang} ditolak.`); }} />}
            <ConfirmDialog open={terbit !== null} onClose={() => setTerbit(null)} title={`Terbitkan SRB untuk ${terbit?.rows[0].custName ?? ""}?`} description="SRB ini izin mengambil barang dari toko. Barang yang tidak tertulis tidak boleh diambil." confirmLabel="Terbitkan SRB"
                confirmDisabled={!terbit?.pilih.size ? "Pilih barangnya" : !terbit.sampai || terbit.sampai < d.hariIni || terbit.sampai > maks ? `Masa berlaku paling lama ${HARI_BERLAKU_MAKS} hari` : undefined}
                onConfirm={async () => { if (!terbit) return; const h = await kirim("/api/retur", { aksi: "terbit", retur: [...terbit.pilih], sampai: terbit.sampai }); setTerbit(null); berubah(`${h.nomor} terbit. SRB ikut otomatis saat tokonya dimuat ke perjalanan.`); }}>
                {terbit && <div className="grid gap-3">
                    <fieldset style={{ border: 0, margin: 0, padding: 0 }}><legend className="fi-label">Barang</legend>{terbit.rows.map((r) => <label key={r.id} className="flex items-center gap-2" style={{ minHeight: 44 }}><input type="checkbox" checked={terbit.pilih.has(r.id)} onChange={(e) => { const s = new Set(terbit.pilih); if (e.target.checked) s.add(r.id); else s.delete(r.id); setTerbit({ ...terbit, pilih: s }); }} /> <span>{r.namaBarang}: {r.jumlahDisetujui} {r.satuan}</span></label>)}</fieldset>
                    <FormField label="Berlaku sampai" required>{(a) => <input {...a} type="date" className="fi-input" min={d.hariIni} max={maks} value={terbit.sampai} onChange={(e) => setTerbit({ ...terbit, sampai: e.target.value })} />}</FormField>
                </div>}
            </ConfirmDialog>
        </Section>
    );
}
