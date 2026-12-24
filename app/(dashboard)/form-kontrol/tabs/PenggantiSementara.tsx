/*
 * Tujuan: Bagian "Pengganti sementara" di tab Tindak Lanjut (owner 22 Des 2026; Q1043, Q1111): SPV, SM, atau Admin menugaskan Sales pengganti untuk rute Sales
 *   yang berhalangan, melihat yang berjalan, dan mengakhirinya.
 * Caller: ./TabTindakLanjut.tsx. Dependensi: /api/form-kontrol/pengganti, lib/form-kontrol/pengganti, components/fiori, ../lapangan.
 * Main Functions: PenggantiSementara. Side Effects: GET + POST /api/form-kontrol/pengganti.
 */
"use client";

import { useCallback, useState } from "react";
import { Button, EmptyState, ErrorState, MessageStrip, Section, Skeleton, StatusBadge, Nama } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad, type Load } from "@/components/fiori/interactive";
import { ALASAN_PENGGANTI, MAKS_HARI_PENGGANTI, labelAlasanPengganti } from "@/lib/form-kontrol/pengganti";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { useIzinFk } from "../shared";
import { ambilJson, kirimFk, sebabGagal } from "../lapangan";

type Baris = { id: string; salesCode: string; salesName: string; petugasNama: string; petugasKode: string; dari: string; sampai: string; alasan: string; kunjungan: number };
type Data = { rows: Baris[]; sales: { kode: string; nama: string; akun: boolean }[]; hariIni: string };
type Isian = { salesCode: string; petugasKode: string; dari: string; sampai: string; alasan: string };

export function PenggantiSementara() {
    const [load, ulang] = useLoad(useCallback(async (): Promise<Load<Data>> => {
        const r = await ambilJson("/api/form-kontrol/pengganti");
        return r.status === 200 && Array.isArray(r.data?.rows) && Array.isArray(r.data?.sales) ? { status: "siap", data: r.data as unknown as Data } : { status: "galat", error: sebabGagal(r.status) };
    }, []));
    const [isian, setIsian] = useState<Isian | null>(null);
    const [akhiri, setAkhiri] = useState<Baris | null>(null);
    const tanpaIzin = useIzinFk("submit");
    const d = load.data;
    const kurang = !isian ? undefined : !isian.salesCode ? "Pilih Sales yang berhalangan" : !isian.petugasKode ? "Pilih Sales pengganti" : !isian.alasan ? "Pilih alasan"
        : !isian.dari || !isian.sampai || isian.sampai < isian.dari ? "Periksa tanggal mulai dan selesai" : undefined;
    const set = (p: Partial<Isian>) => setIsian((v) => v && { ...v, ...p });
    return (
        <Section id="pengganti" title="Pengganti sementara" subtitle={d?.rows.length ? `${d.rows.length} penugasan berjalan atau terjadwal` : undefined}
            actions={d && <Button variant="primary" disabled={Boolean(tanpaIzin)} disabledReason={tanpaIzin} onClick={() => setIsian({ salesCode: "", petugasKode: "", dari: d.hariIni, sampai: d.hariIni, alasan: "" })}>Tugaskan pengganti</Button>}>
            <div className="fi-sect-in">
            <MessageStrip tone="info">Pelanggan dan nota tetap milik Sales asal; nota pindah hanya lewat Incaso. Bila tidak ada pengganti, SPV mencatat kunjungan dengan akunnya sendiri.</MessageStrip>
            {!d ? load.status === "galat" ? <ErrorState title="Daftar pengganti gagal dimuat" message={load.error} onRetry={ulang} /> : <Skeleton rows={2} label="Memuat pengganti" />
                : d.rows.length === 0 ? <EmptyState title="Tidak ada penggantian" /> : (
                    <ul aria-label="Pengganti sementara" style={{ listStyle: "none", margin: 0, padding: 0 }}>{d.rows.map((r) => (
                        <li key={r.id} className="flex flex-wrap items-center justify-between gap-3" style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}>
                            <div className="min-w-0" style={{ flex: "1 1 16rem" }}><b><Nama>{r.petugasNama}</Nama></b> <span className="fi-small">menggantikan <Nama>{r.salesName}</Nama></span>
                                <span className="fi-codes">{tanggalPendek(r.dari)} s/d {tanggalPendek(r.sampai)} · {labelAlasanPengganti(r.alasan)} · {r.kunjungan} kunjungan dicatat</span></div>
                            <div className="flex items-center gap-2"><StatusBadge tone={r.dari > d.hariIni ? "neu" : "info"}>{r.dari > d.hariIni ? "Terjadwal" : "Berjalan"}</StatusBadge>
                                <Button disabled={Boolean(tanpaIzin)} disabledReason={tanpaIzin} aria-label={`Akhiri penggantian ${r.salesName}`} onClick={() => setAkhiri(r)}>Akhiri</Button></div>
                        </li>))}</ul>
                )}
            <ConfirmDialog open={isian !== null} onClose={() => setIsian(null)} title="Tugaskan pengganti" description={`Paling lama ${MAKS_HARI_PENGGANTI} hari. Akses berakhir sendiri sesudah tanggal selesai.`}
                confirmLabel="Tugaskan" confirmDisabled={kurang}
                onConfirm={async () => { if (!isian || kurang) return; await kirimFk("/api/form-kontrol/pengganti", { ...isian }); setIsian(null); ulang(); }}>
                {isian && d && <div className="grid gap-3">
                    <FormField label="Sales berhalangan" required>{(a) => <select {...a} className="fi-input" value={isian.salesCode} onChange={(e) => set({ salesCode: e.target.value })}>
                        <option value="">Pilih Sales</option>{d.sales.map((s) => <option key={s.kode} value={s.kode}>{s.nama} ({s.kode})</option>)}</select>}</FormField>
                    <FormField label="Sales pengganti" required>{(a) => <select {...a} className="fi-input" value={isian.petugasKode} onChange={(e) => set({ petugasKode: e.target.value })}>
                        <option value="">Pilih Sales</option>{d.sales.filter((s) => s.akun && s.kode !== isian.salesCode).map((s) => <option key={s.kode} value={s.kode}>{s.nama} ({s.kode})</option>)}</select>}</FormField>
                    <div className="grid grid-cols-2 gap-3">
                        <FormField label="Mulai" required>{(a) => <input {...a} type="date" className="fi-input" min={d.hariIni} value={isian.dari} onChange={(e) => set({ dari: e.target.value })} />}</FormField>
                        <FormField label="Selesai" required>{(a) => <input {...a} type="date" className="fi-input" min={isian.dari} value={isian.sampai} onChange={(e) => set({ sampai: e.target.value })} />}</FormField>
                    </div>
                    <FormField label="Alasan" required>{(a) => <select {...a} className="fi-input" value={isian.alasan} onChange={(e) => set({ alasan: e.target.value })}>
                        <option value="">Pilih alasan</option>{ALASAN_PENGGANTI.map((x) => <option key={x.kode} value={x.kode}>{x.label}</option>)}</select>}</FormField>
                </div>}
            </ConfirmDialog>
            <ConfirmDialog open={akhiri !== null} onClose={() => setAkhiri(null)} title={`Akhiri penggantian ${akhiri?.salesName ?? ""}`} description={`${akhiri?.petugasNama ?? ""} tidak bisa lagi membuka rute ini. Kunjungan yang sudah dicatat tetap tersimpan.`}
                confirmLabel="Akhiri" onConfirm={async () => { if (!akhiri) return; await kirimFk("/api/form-kontrol/pengganti", { id: akhiri.id, akhiri: true }); setAkhiri(null); ulang(); }} />
            </div>
        </Section>
    );
}
