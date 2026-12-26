/*
 * Tujuan: Tab Tindak Lanjut (owner 22 Des 2026): Admin memutus permintaan retur per barang (Q983); SPV/Admin melihat toko yang jadwal atau datanya perlu
 *   ditinjau (Q1048), stok yang jauh di atas pembelian tokonya (owner 26 Des 2026), dan outlet NKA yang perlu tindakan (Q1154). SPV mengesahkan kunjungan susulan (Q975, ../Susulan.tsx). Tidak ada pelanggan yang dinonaktifkan dari sini.
 * Caller: ../FormKontrol.tsx. Dependensi: GET /api/form-kontrol/tindak-lanjut, ../PutusanRetur, ../lapangan, ../retur-ui, components/fiori.
 * Main Functions: TabTindakLanjut. Side Effects: HTTP baca + putusan retur + hasil pemeriksaan stok.
 */
"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { Button, EmptyState, ErrorState, MessageStrip, Section, Skeleton, StatusBadge, Nama } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad, type Load } from "@/components/fiori/interactive";
import type { StokDicek } from "@/lib/form-kontrol/stok-cek-db";
import { BUTIR_OUTLET, CEK_STOK, labelKondisi, labelKondisiRetur, type AlasanDicek, type CekOutlet } from "@/lib/form-kontrol/saran-stok";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { ambilJson, kirimFk, sebabGagal } from "../lapangan";
import { PEMUTUS_SISTEM } from "@/lib/retur/sisa";
import { PutusanRetur } from "../PutusanRetur";
import { STATUS_RETUR, type BarisRetur } from "../retur-ui";
import { SusulanSpv } from "../Susulan";
import { DaftarTindakan } from "../Tindakan";
import { useIzinFk } from "../shared";
import { PenggantiSementara } from "./PenggantiSementara";

type Toko = { salesCode: string; salesName: string; custCode: string; custName: string; principle: string; kondisi: string; kali: number; terakhir: string; catatan: string | null };
type Outlet = { salesCode: string; salesName: string; custCode: string; custName: string; principle: string; tanggal: string; isi: CekOutlet[] };
type Data = { retur: BarisRetur[]; toko: Toko[]; outlet: Outlet[]; alasan?: AlasanDicek[]; bolehPutus: boolean; stok?: StokDicek[]; bolehCek?: boolean };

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
    const [putus, setPutus] = useState<BarisRetur | null>(null), [tarik, setTarik] = useState<BarisRetur | null>(null), [cek, setCek] = useState<StokDicek | null>(null);
    if (!load.data) return load.status === "galat" ? <ErrorState title="Tindak lanjut gagal dimuat" message={load.error} onRetry={ulang} /> : <Skeleton rows={5} label="Memuat tindak lanjut" />;
    const d = load.data, menunggu = d.retur.filter((r) => r.status === "diajukan").length;
    return (
        <>
            <Section id="retur" title="Permintaan retur" subtitle={menunggu > 0 ? `${menunggu} menunggu keputusan Admin` : "Tidak ada yang menunggu"}>
                <div className="fi-sect-in">
                <MessageStrip tone="info">Sesudah disetujui, barang diambil dengan SRB. SRB, pemeriksaan gudang, dan nomor retur Accurate ada di <Link href="/retur">Retur dan SRB</Link>.</MessageStrip>
                {d.retur.length === 0 ? <EmptyState title="Belum ada permintaan retur" /> : (
                    <ul aria-label="Permintaan retur" className="grid gap-0" style={{ listStyle: "none", margin: 0, padding: 0 }}>{d.retur.map((r) => (
                        <li key={r.id} className="flex flex-wrap items-center justify-between gap-3" style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}>
                            <div className="min-w-0 grid gap-0.5" style={{ flex: "1 1 18rem" }}>
                                <b style={{ overflowWrap: "anywhere" }}>{r.namaBarang}</b>
                                <span className="fi-small">{r.jumlah} {r.satuan}, {labelKondisiRetur(r.kondisi).toLowerCase()}{r.kedaluwarsa ? `, kedaluwarsa ${tanggalPendek(r.kedaluwarsa)}` : ""}{r.batch ? `, batch ${r.batch}` : ""}</span>
                                <span className="fi-codes"><Nama>{r.custName}</Nama> · {r.principle} · {r.salesCode} · {tanggalPendek(r.tanggal)}</span>
                                {r.keterangan && <span className="fi-small">{r.keterangan}</span>}
                                <span className="fi-small fi-muted">{r.fakturAsal ? `Faktur asal ${r.fakturAsal}` : `Faktur yang memuat barang ini: ${r.kandidatFaktur.join(", ") || "belum ditemukan"}`}. <a href={r.fotoUrl} target="_blank" rel="noopener noreferrer">Lihat foto</a></span>
                                {r.jumlahDisetujui !== null && <span className="fi-small">Disetujui {r.jumlahDisetujui} dari {r.jumlah} {r.satuan}{r.catatanPutusan ? `. ${r.catatanPutusan}` : ""}</span>}
                            </div>
                            <div className="flex items-center gap-2"><StatusBadge tone={STATUS_RETUR[r.status]?.tone ?? "neu"}>{STATUS_RETUR[r.status]?.label ?? r.status}</StatusBadge>
                                {r.status === "diajukan" && d.bolehPutus && <Button onClick={() => setPutus(r)} aria-label={`Putuskan retur ${r.namaBarang} ${r.custName}`}>Putuskan</Button>}
                                {r.status === "disetujui" && r.diputusOleh === PEMUTUS_SISTEM && !r.srbId && d.bolehPutus && <Button onClick={() => setTarik(r)} aria-label={`Tolak retur ${r.namaBarang} ${r.custName}`}>Tolak</Button>}</div>
                        </li>))}</ul>
                )}
                </div>
            </Section>
            <Section id="stok-dicek" title="Stok yang perlu diperiksa" subtitle="Stok yang dicatat Sales jauh di atas pembelian tokonya. Bisa salah isi, atau barang dari pihak lain yang kelak diminta retur.">
                <div className="fi-sect-in">
                {(d.stok ?? []).length === 0 ? <EmptyState title="Tidak ada stok yang perlu diperiksa" /> : (
                    <ul aria-label="Stok yang perlu diperiksa" style={{ listStyle: "none", margin: 0, padding: 0 }}>{d.stok!.map((s) => (
                        <li key={s.id} className="flex flex-wrap items-center justify-between gap-2" style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}>
                            <div className="min-w-0" style={{ flex: "1 1 18rem" }}><b style={{ overflowWrap: "anywhere" }}>{s.namaBarang}</b><span className="fi-small" style={{ display: "block" }}>{kalimatStok(s)}</span>
                                <span className="fi-codes"><Nama tanpaKode>{s.custName}</Nama> · {s.custCode} · {s.principle} · <Nama>{s.salesName}</Nama> · {tanggalPendek(s.tanggal)}</span></div>
                            {d.bolehCek && <Button onClick={() => setCek(s)} aria-label={`Periksa stok ${s.namaBarang} ${s.custName}`}>Periksa</Button>}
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
            {putus && <PutusanRetur key={putus.id} r={putus} onTutup={() => setPutus(null)} onJadi={() => { setPutus(null); ulang(); }} />}
            {tarik && <TolakRetur key={tarik.id} r={tarik} onTutup={() => setTarik(null)} onJadi={() => { setTarik(null); ulang(); }} />}
            {cek && <CekStok key={cek.id} s={cek} onTutup={() => setCek(null)} onJadi={() => { setCek(null); ulang(); }} />}
            <PenggantiSementara />
        </>
    );
}

/** Retur yang langsung disetujui dari hitungan faktur, sebelum SRB-nya terbit. */
function TolakRetur({ r, onTutup, onJadi }: { r: BarisRetur; onTutup: () => void; onJadi: () => void }) {
    const [catatan, setCatatan] = useState("");
    return (
        <ConfirmDialog open onClose={onTutup} title={`Tolak retur ${r.namaBarang}`} description={`${r.jumlah} ${r.satuan} dari ${r.custName} sudah disetujui karena jumlahnya cukup di faktur. Sales mungkin sudah memberi tahu toko, jadi alasannya tampil di layar Sales.`}
            confirmLabel="Tolak retur" confirmDisabled={catatan.trim().length < 5 ? "Tulis alasannya (minimal 5 huruf)" : undefined}
            onConfirm={async () => { await kirimFk("/api/form-kontrol/retur", { id: r.id, putusan: "ditolak", catatan }); onJadi(); }}>
            <FormField label="Alasan penolakan" required>{(a) => <input {...a} className="fi-input" maxLength={300} value={catatan} onChange={(e) => setCatatan(e.target.value)} />}</FormField>
        </ConfirmDialog>
    );
}

const kalimatStok = (s: StokDicek) => `Dicatat ${s.diisi}. ${s.terbanyak ? `Paling banyak membeli ${s.terbanyak} dalam sebulan.` : "Tidak tercatat membeli barang ini dalam 6 bulan terakhir."}`;
/** Hasilnya tercatat atas nama pemeriksa; angka stok yang dicatat Sales tidak berubah. */
function CekStok({ s, onTutup, onJadi }: { s: StokDicek; onTutup: () => void; onJadi: () => void }) {
    const [hasil, setHasil] = useState(""), [catatan, setCatatan] = useState(""), ada = hasil === "memang_ada";
    return (
        <ConfirmDialog open onClose={onTutup} title={`Periksa stok ${s.namaBarang}`} description={kalimatStok(s)} confirmLabel="Simpan hasil"
            confirmDisabled={!hasil ? "Pilih hasilnya" : ada && catatan.trim().length < 5 ? "Tulis dari mana barangnya (minimal 5 huruf)" : undefined}
            onConfirm={async () => { await kirimFk("/api/form-kontrol/tindak-lanjut", { id: s.id, hasil, catatan }); onJadi(); }}>
            <div className="grid gap-3">
                <fieldset style={{ border: 0, margin: 0, padding: 0 }}><legend className="fi-label">Hasil pemeriksaan<span className="fi-req" aria-hidden>*</span></legend>
                    {CEK_STOK.map((x) => <label key={x.kode} className="flex items-center gap-2" style={{ minHeight: 44 }}><input type="radio" name="cek-stok" style={{ width: 20, height: 20, minHeight: 0, minWidth: 0, margin: 0 }} checked={hasil === x.kode} onChange={() => setHasil(x.kode)} />{x.label}</label>)}</fieldset>
                <FormField label={ada ? "Dari mana barangnya" : "Catatan"} required={ada}>{(a) => <input {...a} className="fi-input" maxLength={300} value={catatan} onChange={(e) => setCatatan(e.target.value)} />}</FormField>
            </div>
        </ConfirmDialog>
    );
}
