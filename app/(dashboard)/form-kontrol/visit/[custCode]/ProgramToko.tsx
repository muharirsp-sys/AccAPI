/*
 * Tujuan: Program toko saat kunjungan (owner Q1092, Q217, Q1110): yang harus dilakukan toko ini, kirim foto buktinya, sisa target pembelian, dan promo dari surat yang berlaku untuk toko ini.
 * Caller: ./Kunjungan.tsx (di bawah langkah kunjungan). Dependensi: GET|POST /api/program-toko, ./FotoBukti, program-toko/bersama, ../../lapangan.
 * Main Functions: ProgramToko. Side Effects: HTTP. Butuh sinyal (tidak diantrekan) dan tidak pernah menahan langkah kunjungan.
 */
"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, MessageStrip } from "@/components/fiori/core";
import { FormField, useLoad } from "@/components/fiori/interactive";
import { LencanaProgram, URL_PROGRAM, teksBulan, teksRealisasi } from "@/app/(dashboard)/program-toko/bersama";
import { PERLU_BUKTI, type PromoToko } from "@/lib/program-toko/aturan";
import type { ProgramDiToko } from "@/lib/program-toko/db";
import { tanggalWita } from "@/lib/tampil";
import { bacaFk, kirimFk } from "../../lapangan";
import FotoBukti from "./FotoBukti";

type Kunci = { salesCode: string; custCode: string; principle: string; date: string };
type Isi = { rows: ProgramDiToko[]; promo: PromoToko[] };
const BARIS = { borderTop: "1px solid var(--line)", paddingTop: 8 };

/** `onPromo` = promo yang berlaku untuk toko ini, dipakai JawabKeberatan supaya tidak dibaca dua kali. */
export function ProgramToko({ kunci, salesName, custName, sudahCheckin, terkunci, onPromo }: { kunci: Kunci; salesName: string; custName: string; sudahCheckin: boolean; terkunci?: string; onPromo?: (promo: PromoToko[]) => void }) {
    const { salesCode, custCode, principle, date } = kunci;
    const [load, ulang] = useLoad(useCallback(() => bacaFk<Isi>(`${URL_PROGRAM}?${new URLSearchParams({ salesCode, custCode, principle, date })}`, (d) => d as unknown as Isi), [salesCode, custCode, principle, date]), { pertahankan: true });
    const [x, setX] = useState<{ id: string; programId: string; fotoUrl: string; keterangan: string } | null>(null), [galat, setGalat] = useState(""), [kabar, setKabar] = useState(""), [sibuk, setSibuk] = useState(false), d = load.data;
    useEffect(() => { if (d) onPromo?.(d.promo); }, [d, onPromo]);
    if (!d) return load.status !== "galat" ? null : (
        <section className="fi-panel grid gap-2" aria-labelledby="judul-program">
            <h2 className="fi-title-3" id="judul-program">Program toko ini</h2>
            <p className="fi-small" style={{ margin: 0 }}>Belum bisa dibaca. Langkah kunjungan tetap bisa dilanjutkan.</p>
            <div><Button onClick={ulang}>Baca program lagi</Button></div>
        </section>);
    if (d.rows.length === 0 && d.promo.length === 0) return null;
    const sebab = terkunci ?? (sudahCheckin ? undefined : "Check-in dulu di toko ini");
    async function kirim() {
        if (!x?.fotoUrl) return setGalat("Ambil fotonya dulu.");
        setSibuk(true); setGalat(""); setKabar("");
        try { const h = await kirimFk(URL_PROGRAM, { bukti: x, kunjungan: kunci }, { ulangAman: true }); setX(null); setKabar(`Bukti ${String(h.nomor)} terkirim dan menunggu pemeriksaan.`); ulang(); }
        catch (e) { setGalat(e instanceof Error ? e.message : "Bukti belum terkirim."); }
        finally { setSibuk(false); }
    }
    return (
        <section className="fi-panel grid gap-3" aria-labelledby="judul-program">
            <h2 className="fi-title-3" id="judul-program">Program toko ini</h2>
            {d.rows.map((p, i) => {
                const hasil = teksRealisasi(p, p.toko), b = p.toko.bukti, perlu = PERLU_BUKTI.includes(p.toko.status);
                return (
                    <div key={p.id} className="grid gap-2" style={i > 0 ? BARIS : undefined}>
                        <span className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0" style={{ overflowWrap: "anywhere" }}><b>{p.nama}</b><span className="fi-codes">{p.nomor}, sampai {tanggalWita(p.sampai)}</span></span><LencanaProgram s={p.toko.status} /></span>
                        <span className="fi-small" style={{ overflowWrap: "anywhere" }}>{p.kewajiban}{p.manfaat && <span style={{ display: "block" }}>Toko menerima: {p.manfaat}</span>}</span>
                        {hasil && <span className="fi-small">{hasil}.</span>}
                        {b?.status === "ditolak" && perlu && <MessageStrip tone="warn" title="Bukti sebelumnya ditolak.">{b.alasan}</MessageStrip>}
                        {perlu && (x?.programId !== p.id ? <div><Button disabled={Boolean(sebab)} disabledReason={sebab} aria-label={`Kirim bukti ${p.nama}`} onClick={() => { setGalat(""); setKabar(""); setX({ id: crypto.randomUUID(), programId: p.id, fotoUrl: "", keterangan: "" }); }}>Kirim bukti</Button></div> : (
                            <div className="grid gap-3">
                                <span className="fi-small"><b>{p.buktiMinta}</b>{p.toko.masa ? `, untuk ${teksBulan(p.toko.masa)}` : ""}</span>
                                <FotoBukti label="Ambil foto bukti" judulGagal="Foto bukti belum terkirim." akibat="Bukti belum tersimpan." existingUrl={x.fotoUrl || null} salesName={salesName} custName={custName} onPersist={async (fotoUrl) => { setGalat(""); setX((v) => v && { ...v, fotoUrl }); }} />
                                <FormField label="Keterangan" help="Boleh kosong.">{(a) => <input {...a} className="fi-input" maxLength={500} value={x.keterangan} onChange={(e) => setX({ ...x, keterangan: e.target.value })} />}</FormField>
                                <div className="flex flex-wrap gap-2"><Button variant="primary" busy={sibuk} onClick={() => void kirim()}>Kirim bukti</Button><Button variant="tertiary" disabled={sibuk} onClick={() => { setX(null); setGalat(""); }}>Batal</Button></div>
                            </div>))}
                    </div>);
            })}
            {galat && <MessageStrip tone="neg" title="Belum terkirim.">{galat}</MessageStrip>}
            {kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
            {d.promo.length > 0 && <details style={d.rows.length ? BARIS : undefined}>
                <summary><b>Promo yang berlaku untuk toko ini</b> ({d.promo.length})</summary>
                <ul className="grid gap-3" style={{ listStyle: "none", padding: 0, margin: "8px 0 0" }} aria-label="Promo yang berlaku">{d.promo.map((s) => (
                    <li key={s.surat} className="fi-small" style={{ overflowWrap: "anywhere" }}><b>{s.label || s.surat}</b><span className="fi-codes">{s.label ? `${s.surat}, ` : ""}{s.barang ? `${s.barang} barang, ` : ""}sampai {tanggalWita(s.sampai)}</span>
                        {s.syarat.map((t) => <span key={t} style={{ display: "block" }}>{t}</span>)}
                        {s.lain > 0 && <span style={{ display: "block" }}>dan {s.lain} tingkat lainnya</span>}
                        {s.poPertama && <span style={{ display: "block" }}>Hanya untuk pembelian pertama barang ini.</span>}</li>))}</ul>
                <p className="fi-small fi-muted" style={{ margin: "8px 0 0" }}>Potongannya dipastikan saat order diproses.</p>
            </details>}
        </section>
    );
}
