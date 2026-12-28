/*
 * Tujuan: Grafik saldo per hari (owner Q110): garis keadaan utama, daerah di antara keadaan hati-hati dan baik, dan garis saldo minimum. Pertanyaannya: kapan kas turun di bawah minimum.
 *   Semua angkanya juga ada di tabel di bawahnya. Digeser dengan jari, tetikus, atau tombol panah.
 * Caller: ./Arus. Dependensi: ./bersama. Main Functions: Grafik (default). Side Effects: tidak ada.
 */
"use client";

import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { SKENARIO, type KodeSkenario } from "@/lib/kas/aturan";
import type { HarianKas } from "@/lib/kas/lihat";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalWita } from "@/lib/tampil";
import { rupiahPendek } from "./bersama";

/** Angka bulat untuk garis bantu: 1, 2, atau 5 kali pangkat sepuluh. */
function langkahSumbu(jarak: number): number {
    const kasar = jarak / 4, p = 10 ** Math.floor(Math.log10(kasar)), r = kasar / p;
    return (r <= 1 ? 1 : r <= 2 ? 2 : r <= 5 ? 5 : 10) * p;
}
export default function Grafik({ rows, minimum }: { rows: readonly HarianKas[]; minimum: number | null }) {
    const [i, setI] = useState<number | null>(null), n = rows.length - 1, semua = rows.flatMap((r) => [r.hati, r.utama, r.baik]), [bawah, atas] = [Math.min(0, minimum ?? 0, ...semua), Math.max(0, minimum ?? 0, ...semua)];
    const l = langkahSumbu(atas - bawah || 1), dasar = Math.floor(bawah / l) * l, puncak = Math.ceil(atas / l) * l, garis = Array.from({ length: Math.round((puncak - dasar) / l) + 1 }, (_, k) => dasar + k * l);
    const x = (k: number) => (k / n) * 100, y = (v: number) => ((puncak - v) / (puncak - dasar || 1)) * 100, titik = (k: KodeSkenario) => rows.map((r, j) => `${x(j)},${y(r[k])}`), r = i === null ? null : rows[i];
    const geser = (e: PointerEvent<HTMLDivElement>) => { const b = e.currentTarget.getBoundingClientRect(); setI(Math.min(Math.max(Math.round(((e.clientX - b.left) / b.width) * n), 0), n)); };
    const tombol = (e: KeyboardEvent) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); setI((v) => Math.min(Math.max((v ?? 0) + d, 0), n)); } };
    return (
        <figure style={{ margin: 0 }}>
            <figcaption className="fi-small fi-muted" style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", marginBottom: 10 }}>
                <span className="inline-flex items-center gap-1.5"><svg width="18" height="8" aria-hidden><line x1="0" y1="4" x2="18" y2="4" stroke="var(--primary)" strokeWidth="2" /></svg> Keadaan utama</span>
                <span className="inline-flex items-center gap-1.5"><svg width="18" height="10" aria-hidden><rect width="18" height="10" rx="2" fill="var(--primary)" opacity=".16" /></svg> Antara hati-hati dan baik</span>
                {minimum !== null && <span className="inline-flex items-center gap-1.5"><svg width="18" height="8" aria-hidden><line x1="0" y1="4" x2="18" y2="4" stroke="var(--ink-muted)" strokeWidth="1.5" strokeDasharray="6 4" /></svg> Saldo minimum {rupiahPendek(minimum)}</span>}
            </figcaption>
            <div style={{ display: "grid", gridTemplateColumns: "auto minmax(0,1fr)", gap: "0 8px" }}>
                <div aria-hidden className="fi-small fi-muted" style={{ position: "relative", height: 220 }}>
                    <span style={{ visibility: "hidden", whiteSpace: "nowrap" }}>{garis.map(rupiahPendek).reduce((a, b) => (b.length > a.length ? b : a))}</span>
                    {garis.map((g) => <span key={g} style={{ position: "absolute", right: 0, top: `${y(g)}%`, transform: "translateY(-50%)", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{rupiahPendek(g)}</span>)}
                </div>
                <div role="group" tabIndex={0} aria-label="Grafik perkiraan saldo. Tekan panah kiri atau kanan untuk melihat angka tiap hari." onPointerMove={geser} onPointerDown={geser} onPointerLeave={(e) => { if (e.pointerType === "mouse") setI(null); }} onKeyDown={tombol} style={{ position: "relative", height: 220, touchAction: "pan-y", cursor: "crosshair" }}>
                    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden style={{ position: "absolute", inset: 0, width: "100%", height: "100%", overflow: "visible" }}>
                        {garis.map((g) => <line key={g} x1="0" x2="100" y1={y(g)} y2={y(g)} stroke={g === 0 ? "var(--ink-subtle)" : "var(--line-strong)"} strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
                        {minimum !== null && <line x1="0" x2="100" y1={y(minimum)} y2={y(minimum)} stroke="var(--ink-muted)" strokeWidth="1.5" strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />}
                        <polygon points={[...titik("baik"), ...titik("hati").reverse()].join(" ")} fill="var(--primary)" opacity=".16" />
                        <polyline points={titik("utama").join(" ")} fill="none" stroke="var(--primary)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                        {i !== null && <line x1={x(i)} x2={x(i)} y1="0" y2="100" stroke="var(--ink-muted)" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
                    </svg>
                    {r && i !== null && <>
                        <span aria-hidden style={{ position: "absolute", left: `${x(i)}%`, top: `${y(r.utama)}%`, width: 10, height: 10, margin: "-5px 0 0 -5px", borderRadius: "50%", background: "var(--primary)", boxShadow: "0 0 0 2px var(--surface)" }} />
                        <div role="status" style={{ position: "absolute", top: 4, [x(i) < 50 ? "right" : "left"]: 4, background: "var(--surface)", boxShadow: "var(--shadow-2)", borderRadius: 10, padding: "8px 10px", pointerEvents: "none", display: "grid", gap: 2 }}>
                            <b>{tanggalWita(r.hari)}</b>
                            {(["baik", "utama", "hati"] as const).map((k) => <span key={k} className="fi-small" style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span className="fi-muted">{SKENARIO[k].label}</span><b style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{rupiah(r[k])}</b></span>)}
                        </div></>}
                </div>
                <span /><div aria-hidden className="fi-small fi-muted" style={{ display: "flex", justifyContent: "space-between", marginTop: 6 }}><span>{tanggalWita(rows[0].hari)}</span><span>{tanggalWita(rows[n].hari)}</span></div>
            </div>
        </figure>
    );
}
