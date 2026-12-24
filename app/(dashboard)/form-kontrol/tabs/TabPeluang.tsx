/*
 * Tujuan: Tab Peluang (owner 22 Des 2026; Q1157–Q1161): toko yang rutin belanja tetapi belum atau berhenti membeli principal ini. Sales mencatat hasil penawaran,
 *   BD/Admin menentukan Sales bila pemiliknya tidak jelas. Principal lain tidak disebut dan tidak ada nominal.
 * Caller: ../FormKontrol.tsx. Dependensi: /api/form-kontrol/peluang, lib/form-kontrol/peluang (label), components/fiori. Main Functions: TabPeluang.
 * Side Effects: GET + POST hasil penawaran, putusan BD, dan hitung bulan ini.
 */
"use client";

import { useCallback, useMemo, useState } from "react";
import { Button, EmptyState, ErrorState, MessageStrip, Section, Skeleton, StatusBadge, type Tone, Nama } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad, type Load } from "@/components/fiori/interactive";
import type { BarisPeluang } from "@/lib/form-kontrol/peluang-db";
import { STATUS_PELUANG, type StatusPeluang } from "@/lib/form-kontrol/peluang";
import { useIzinFk } from "../shared";
import { ambilJson, kirimFk, sebabGagal } from "../lapangan";
import { namaSaja } from "@/lib/nama";

type Data = { rows: BarisPeluang[]; bd: boolean; sales: { kode: string; nama: string }[] };
const NADA: Record<StatusPeluang, Tone> = { menunggu_bd: "warn", diteruskan: "info", ditawarkan: "info", berhasil: "pos", ditolak: "neu", dibuang: "neu" };
const JUDUL: Record<string, string> = { diteruskan: "Teruskan ke Sales", ditawarkan: "Catat sudah ditawarkan", ditolak: "Toko menolak", dibuang: "Buang peluang" };
const TAMPIL = 20;

export default function TabPeluang() {
    const [load, ulang] = useLoad(useCallback(async (): Promise<Load<Data>> => {
        const r = await ambilJson("/api/form-kontrol/peluang");
        return r.status === 200 && Array.isArray(r.data?.rows) ? { status: "siap", data: r.data as unknown as Data } : { status: "galat", error: sebabGagal(r.status) };
    }, []));
    const tanpaIzin = useIzinFk("submit");
    const [principle, setPrinciple] = useState(""), [status, setStatus] = useState(""), [batas, setBatas] = useState(TAMPIL), [hitung, setHitung] = useState(false), [galat, setGalat] = useState("");
    const [aksi, setAksi] = useState<{ p: BarisPeluang; status: string; catatan: string; salesCode: string } | null>(null);
    const d = load.data, principal = useMemo(() => [...new Set((d?.rows ?? []).map((r) => r.principle))].sort(), [d]);
    if (!d) return load.status === "galat" ? <ErrorState title="Peluang gagal dimuat" message={load.error} onRetry={ulang} /> : <Skeleton rows={5} label="Memuat peluang" />;
    const rows = d.rows.filter((r) => (!principle || r.principle === principle) && (!status || r.status === status));
    const kurang = !aksi ? undefined : (aksi.status === "ditolak" || aksi.status === "dibuang") && aksi.catatan.trim().length < 5 ? "Tulis alasannya (minimal 5 huruf)" : aksi.status === "diteruskan" && !aksi.salesCode ? "Pilih Sales" : undefined;
    const tombol = (p: BarisPeluang, s: string, label: string, utama = false) => <Button key={s} variant={utama ? "secondary" : "tertiary"} disabled={Boolean(tanpaIzin)} disabledReason={tanpaIzin} aria-label={`${label} ${p.custName} ${p.principle}`} onClick={() => setAksi({ p, status: s, catatan: "", salesCode: "" })}>{label}</Button>;
    const hitungUlang = async () => { setHitung(true); setGalat(""); try { await kirimFk("/api/form-kontrol/peluang", { hitung: true }); ulang(); } catch (e) { setGalat(e instanceof Error ? e.message : "Daftar peluang belum berhasil dihitung."); } setHitung(false); };
    return (
        <Section id="peluang" title="Peluang jual" subtitle={`${d.rows.length} toko bulan ini`} actions={d.bd && <Button busy={hitung} onClick={() => void hitungUlang()}>Lengkapi bulan ini</Button>}>
            <div className="fi-sect-in">
                <p className="fi-small fi-muted" style={{ margin: 0 }}>Toko aktif yang belum membeli principal ini dalam 90 hari. Status berhasil terisi sendiri sesudah ada fakturnya.</p>
                {galat && <MessageStrip tone="neg" title="Belum berhasil.">{galat}</MessageStrip>}
                {d.rows.length > 0 && <div className="fi-formgrid">
                    {principal.length > 1 && <FormField label="Principal">{(a) => <select {...a} className="fi-input" value={principle} onChange={(e) => { setPrinciple(e.target.value); setBatas(TAMPIL); }}><option value="">Semua principal</option>{principal.map((p) => <option key={p}>{p}</option>)}</select>}</FormField>}
                    <FormField label="Status">{(a) => <select {...a} className="fi-input" value={status} onChange={(e) => { setStatus(e.target.value); setBatas(TAMPIL); }}><option value="">Semua status</option>{Object.entries(STATUS_PELUANG).filter(([k]) => d.rows.some((r) => r.status === k)).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}</FormField></div>}
                {rows.length === 0 ? <EmptyState title={d.rows.length ? "Tidak ada yang sesuai filter" : "Belum ada peluang bulan ini"} message={d.rows.length ? undefined : "Daftar dibuat otomatis di awal bulan."} /> : (
                    <ul aria-label="Daftar peluang" style={{ listStyle: "none", margin: 0, padding: 0 }}>{rows.slice(0, batas).map((p) => (
                        <li key={p.id} className="grid gap-2" style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}>
                            <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><b style={{ overflowWrap: "anywhere" }}><Nama tanpaKode>{p.custName}</Nama></b><span className="fi-codes">{p.kodeToko} · {p.principle}{p.salesName ? ` · ${namaSaja(p.salesName)}` : ""}</span></div>
                                <StatusBadge tone={NADA[p.status]}>{STATUS_PELUANG[p.status]}</StatusBadge></div>
                            <p className="fi-small" style={{ margin: 0 }}>{p.kalimat}{p.pengusul === null && ` Skor ${p.skor} dari 100.`}</p>
                            <p className="fi-small" style={{ margin: 0 }}><b>Tawarkan:</b> {p.barang.length ? p.barang.map((b) => b.nama).join(", ") : "lihat Item Super principal ini"}</p>
                            {p.catatan && <p className="fi-small fi-muted" style={{ margin: 0 }}>Catatan: {p.catatan}</p>}
                            <div className="flex flex-wrap gap-2">
                                {d.bd && p.status === "menunggu_bd" && tombol(p, "diteruskan", "Teruskan", true)}
                                {p.status === "diteruskan" && tombol(p, "ditawarkan", "Sudah ditawarkan", true)}
                                {(p.status === "diteruskan" || p.status === "ditawarkan") && tombol(p, "ditolak", "Toko menolak")}
                                {d.bd && (p.status === "menunggu_bd" || p.status === "diteruskan") && tombol(p, "dibuang", "Buang")}
                            </div>
                        </li>))}</ul>)}
                {rows.length > batas && <div><Button variant="tertiary" onClick={() => setBatas((n) => n + TAMPIL)}>Tampilkan {Math.min(TAMPIL, rows.length - batas)} lagi</Button></div>}
            </div>
            <ConfirmDialog open={aksi !== null} onClose={() => setAksi(null)} title={aksi ? JUDUL[aksi.status] : ""} description={aksi ? `${namaSaja(aksi.p.custName)}, ${aksi.p.principle}` : ""} confirmLabel="Simpan" confirmDisabled={kurang}
                onConfirm={async () => { if (!aksi || kurang) return; await kirimFk("/api/form-kontrol/peluang", { id: aksi.p.id, status: aksi.status, salesCode: aksi.salesCode, catatan: aksi.catatan }); setAksi(null); ulang(); }}>
                {aksi && <div className="grid gap-3">
                    {aksi.status === "diteruskan" && <FormField label="Sales" required>{(a) => <select {...a} className="fi-input" value={aksi.salesCode} onChange={(e) => setAksi({ ...aksi, salesCode: e.target.value })}><option value="">Pilih Sales</option>{d.sales.map((s) => <option key={s.kode} value={s.kode}>{s.nama} ({s.kode})</option>)}</select>}</FormField>}
                    <FormField label="Catatan" required={aksi.status === "ditolak" || aksi.status === "dibuang"}>{(a) => <input {...a} className="fi-input" maxLength={300} value={aksi.catatan} onChange={(e) => setAksi({ ...aksi, catatan: e.target.value })} />}</FormField>
                </div>}
            </ConfirmDialog>
        </Section>
    );
}
