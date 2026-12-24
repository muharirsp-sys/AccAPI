/*
 * Tujuan: Tab Tindak Lanjut (owner 22 Des 2026): Admin memutus permintaan retur per barang (Q983); SPV/Admin melihat toko yang jadwal atau datanya perlu
 *   ditinjau (Q1048) dan outlet NKA yang perlu tindakan (Q1154). SPV mengesahkan kunjungan susulan (Q975, ../Susulan.tsx). Tidak ada pelanggan yang dinonaktifkan dari sini.
 * Caller: ../FormKontrol.tsx. Dependensi: GET /api/form-kontrol/tindak-lanjut, POST /api/form-kontrol/retur, ../lapangan, ../retur-ui, components/fiori.
 * Main Functions: TabTindakLanjut. Side Effects: HTTP baca + putusan retur.
 */
"use client";

import { useCallback, useState } from "react";
import { Button, EmptyState, ErrorState, MessageStrip, Section, Skeleton, StatusBadge, Nama } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad, type Load } from "@/components/fiori/interactive";
import { BUTIR_OUTLET, labelKondisi, labelKondisiRetur, type AlasanDicek, type CekOutlet } from "@/lib/form-kontrol/saran-stok";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { ambilJson, kirimFk, sebabGagal } from "../lapangan";
import { STATUS_RETUR, type BarisRetur } from "../retur-ui";
import { SusulanSpv } from "../Susulan";
import { DaftarTindakan } from "../Tindakan";
import { useIzinFk } from "../shared";
import { PenggantiSementara } from "./PenggantiSementara";

type Toko = { salesCode: string; salesName: string; custCode: string; custName: string; principle: string; kondisi: string; kali: number; terakhir: string; catatan: string | null };
type Outlet = { salesCode: string; salesName: string; custCode: string; custName: string; principle: string; tanggal: string; isi: CekOutlet[] };
type Data = { retur: BarisRetur[]; toko: Toko[]; outlet: Outlet[]; alasan?: AlasanDicek[]; bolehPutus: boolean };

/** Kunjungan susulan (berisi uang) dimuat sendiri: tetap tampil walau daftar tindak lanjut gagal dibaca. */
export default function TabTindakLanjut() {
    return <><SusulanSpv /><TindakanTim /><DaftarTindakLanjut /></>;
}

/** P1.4: tugas dan pendampingan dari temuan Kinerja Sales. Dibuat di rincian Sales, ditinjau di sini. */
function TindakanTim() {
    return (
        <Section id="tindakan-tim" title="Tugas dan pendampingan" subtitle="Dibuat di Kinerja Sales. Yang masih berjalan lebih dulu.">
            <div className="fi-sect-in"><DaftarTindakan tanpaIzin={useIzinFk("submit")} kosong="Buka rincian Sales di tab Kinerja Sales untuk membuatnya." /></div>
        </Section>
    );
}

function DaftarTindakLanjut() {
    const [load, ulang] = useLoad(useCallback(async (): Promise<Load<Data>> => {
        const r = await ambilJson("/api/form-kontrol/tindak-lanjut");
        return r.status === 200 && Array.isArray(r.data?.retur) ? { status: "siap", data: r.data as unknown as Data } : { status: "galat", error: sebabGagal(r.status) };
    }, []));
    const [putus, setPutus] = useState<{ r: BarisRetur; jumlah: string; catatan: string } | null>(null);
    if (!load.data) return load.status === "galat" ? <ErrorState title="Tindak lanjut gagal dimuat" message={load.error} onRetry={ulang} /> : <Skeleton rows={5} label="Memuat tindak lanjut" />;
    const d = load.data, menunggu = d.retur.filter((r) => r.status === "diajukan").length;
    const n = putus && /^\d+$/.test(putus.jumlah.trim()) ? Number(putus.jumlah) : NaN;
    const salah = !putus ? undefined : Number.isNaN(n) || n > putus.r.jumlah ? `Isi 0 sampai ${putus.r.jumlah}` : n === 0 && putus.catatan.trim().length < 5 ? "Tulis alasan penolakan (minimal 5 huruf)" : undefined;
    return (
        <>
            <Section id="retur" title="Permintaan retur" subtitle={menunggu > 0 ? `${menunggu} menunggu putusan Admin` : "Tidak ada yang menunggu"}>
                <div className="fi-sect-in">
                <MessageStrip tone="info">Persetujuan di sini belum membuat SRB dan belum mengubah Accurate. Barang tetap di toko sampai pengambilan diotorisasi.</MessageStrip>
                {d.retur.length === 0 ? <EmptyState title="Belum ada permintaan retur" /> : (
                    <ul aria-label="Permintaan retur" className="grid gap-0" style={{ listStyle: "none", margin: 0, padding: 0 }}>{d.retur.map((r) => (
                        <li key={r.id} className="flex flex-wrap items-center justify-between gap-3" style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}>
                            <div className="min-w-0 grid gap-0.5" style={{ flex: "1 1 18rem" }}>
                                <b style={{ overflowWrap: "anywhere" }}>{r.namaBarang}</b>
                                <span className="fi-small">{r.jumlah} {r.satuan}, {labelKondisiRetur(r.kondisi).toLowerCase()}{r.kedaluwarsa ? `, kedaluwarsa ${tanggalPendek(r.kedaluwarsa)}` : ""}{r.batch ? `, batch ${r.batch}` : ""}</span>
                                <span className="fi-codes"><Nama>{r.custName}</Nama> · {r.principle} · {r.salesCode} · {tanggalPendek(r.tanggal)}</span>
                                {r.keterangan && <span className="fi-small">{r.keterangan}</span>}
                                <span className="fi-small fi-muted">Faktur yang memuat barang ini: {r.kandidatFaktur.join(", ") || "tidak ditemukan"}. <a href={r.fotoUrl} target="_blank" rel="noopener noreferrer">Lihat foto</a></span>
                                {r.jumlahDisetujui !== null && <span className="fi-small">Disetujui {r.jumlahDisetujui} dari {r.jumlah} {r.satuan}{r.catatanPutusan ? `. ${r.catatanPutusan}` : ""}</span>}
                            </div>
                            <div className="flex items-center gap-2"><StatusBadge tone={STATUS_RETUR[r.status]?.tone ?? "neu"}>{STATUS_RETUR[r.status]?.label ?? r.status}</StatusBadge>
                                {r.status === "diajukan" && d.bolehPutus && <Button onClick={() => setPutus({ r, jumlah: String(r.jumlah), catatan: "" })} aria-label={`Putuskan retur ${r.namaBarang} ${r.custName}`}>Putuskan</Button>}</div>
                        </li>))}</ul>
                )}
                </div>
            </Section>
            <Section id="toko-ditinjau" title="Toko perlu ditinjau" subtitle="Laporan Sales 60 hari terakhir. Pelanggan tidak dinonaktifkan otomatis.">
                <div className="fi-sect-in">
                {d.toko.length === 0 ? <EmptyState title="Tidak ada toko yang perlu ditinjau" /> : (
                    <ul aria-label="Toko perlu ditinjau" style={{ listStyle: "none", margin: 0, padding: 0 }}>{d.toko.map((t) => (
                        <li key={`${t.salesCode}|${t.custCode}|${t.principle}`} className="flex flex-wrap items-center justify-between gap-2" style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}>
                            <div className="min-w-0"><b><Nama tanpaKode>{t.custName}</Nama></b><span className="fi-codes">{t.custCode} · {t.principle} · <Nama>{t.salesName}</Nama> · {tanggalPendek(t.terakhir)}</span>{t.catatan && <span className="fi-small" style={{ display: "block" }}>{t.catatan}</span>}</div>
                            <StatusBadge tone="warn">{labelKondisi(t.kondisi)}{t.kali > 1 ? `, ${t.kali} kali` : ""}</StatusBadge>
                        </li>))}</ul>
                )}
                </div>
            </Section>
            <Section id="outlet-tindakan" title="Outlet NKA perlu tindakan" subtitle="Hasil cek outlet 60 hari terakhir.">
                <div className="fi-sect-in">
                {d.outlet.length === 0 ? <EmptyState title="Tidak ada outlet yang perlu tindakan" /> : (
                    <ul aria-label="Outlet perlu tindakan" style={{ listStyle: "none", margin: 0, padding: 0 }}>{d.outlet.map((o) => (
                        <li key={`${o.salesCode}|${o.custCode}|${o.principle}|${o.tanggal}`} style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}>
                            <b><Nama tanpaKode>{o.custName}</Nama></b><span className="fi-codes">{o.custCode} · {o.principle} · <Nama>{o.salesName}</Nama> · {tanggalPendek(o.tanggal)}</span>
                            {o.isi.filter((x) => x.hasil === "perlu_tindakan").map((x) => <p key={x.butir} className="fi-small" style={{ margin: "4px 0 0" }}>{BUTIR_OUTLET.find((b) => b.kode === x.butir)?.label}: {x.catatan}{x.fotoUrl && <> <a href={x.fotoUrl} target="_blank" rel="noopener noreferrer">Lihat foto</a></>}</p>)}
                        </li>))}</ul>
                )}
                </div>
            </Section>
            <Section id="alasan-dicek" title="Alasan perlu dicek" subtitle="Pola 30 hari terakhir untuk ditanyakan ke Sales, bukan pelanggaran.">
                <div className="fi-sect-in">
                {(d.alasan ?? []).length === 0 ? <EmptyState title="Tidak ada alasan yang perlu dicek" /> : (
                    <ul aria-label="Alasan perlu dicek" style={{ listStyle: "none", margin: 0, padding: 0 }}>{d.alasan!.map((a) => (
                        <li key={`${a.salesCode}|${a.jenis}`} style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}><b>{a.jenis}</b><span className="fi-codes"><Nama>{a.salesName}</Nama></span><span className="fi-small">{a.kalimat}</span></li>))}</ul>)}
                </div>
            </Section>
            <ConfirmDialog open={putus !== null} onClose={() => setPutus(null)} title={`Putuskan retur ${putus?.r.namaBarang ?? ""}`} description={`${putus?.r.custName ?? ""} mengajukan ${putus?.r.jumlah ?? 0} ${putus?.r.satuan ?? ""}. Isi 0 untuk menolak.`}
                confirmLabel={n === 0 ? "Tolak retur" : "Setujui retur"} confirmDisabled={salah}
                onConfirm={async () => {
                    if (!putus || salah) return;
                    await kirimFk("/api/form-kontrol/retur", { id: putus.r.id, putusan: n === 0 ? "ditolak" : n < putus.r.jumlah ? "sebagian" : "disetujui", jumlah: n, catatan: putus.catatan });
                    setPutus(null); ulang();
                }}>
                {putus && <div className="grid gap-3">
                    <FormField label={`Jumlah disetujui (${putus.r.satuan})`} required>{(a) => <input {...a} className="fi-input fi-tnum" inputMode="numeric" value={putus.jumlah} onChange={(e) => setPutus({ ...putus, jumlah: e.target.value })} />}</FormField>
                    <FormField label="Catatan" required={n === 0}>{(a) => <input {...a} className="fi-input" maxLength={300} value={putus.catatan} onChange={(e) => setPutus({ ...putus, catatan: e.target.value })} />}</FormField>
                </div>}
            </ConfirmDialog>
            <PenggantiSementara />
        </>
    );
}
