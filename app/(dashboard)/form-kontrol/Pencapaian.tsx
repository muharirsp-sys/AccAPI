/*
 * Tujuan: Kartu "Pencapaian hari ini" di Laporan Kunjungan (owner 29 Des 2026): satu layar ponsel yang tinggal di-screenshot Sales. Kolom, nama, dan hitungannya
 *   sama dengan Supervisor Review (faktur Accurate, sebelum PPN), ditambah Value, AO, EC bulan berjalan terhadap target. Rincian per toko dibuka bila perlu.
 * Caller: ./tabs/TabLaporan.tsx. Dependensi: GET /api/form-kontrol/pencapaian, ../supervisor-review/{bersama,Rincian}, ./BarisTarget, ./lapangan (bacaFk), components/fiori.
 * Main Functions: Pencapaian. Side Effects: HTTP GET.
 */
"use client";

import { useCallback, useId } from "react";
import { RefreshCw } from "lucide-react";
import { Button, ErrorState, MessageStrip, Skeleton } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import type { Pencapaian as Data } from "@/lib/form-kontrol/pencapaian";
import { namaSaja } from "@/lib/nama";
import { tanggalPanjang } from "@/lib/rekapan-nota/ui";
import { waktuWita } from "@/lib/tampil";
import { angka, KOLOM, rp } from "../supervisor-review/bersama";
import { DaftarKunjungan, LabelStatus } from "../supervisor-review/Rincian";
import { TargetRingkas } from "./BarisTarget";
import { bacaFk } from "./lapangan";

/** Tiga kolom: kunjungan, hasil, isi order, lalu yang labelnya dua baris. Nilai Order dan Omzet/EC sudah ditulis besar di atasnya. */
const KECIL = (["callPlan", "callRute", "callNonRute", "ec", "ecFaktur", "noo", "quantity", "itemPerEc", "registeredOutlet", "orderMenunggu", "jamDiToko", "jamPerjalanan"] as const).map((key) => KOLOM.find((k) => k.key === key)!);

/** Dipasang ulang per tanggal (`key` dari pemanggil), jadi angka kemarin tidak pernah tampil di bawah judul hari ini. */
export function Pencapaian({ salesCode, tanggal, judul }: { salesCode: string; tanggal: string; judul: string }) {
    const id = useId();
    const [load, muatUlang] = useLoad(useCallback(() => bacaFk(`/api/form-kontrol/pencapaian?${new URLSearchParams({ salesCode, date: tanggal })}`, (d) => d as unknown as Data), [salesCode, tanggal]));
    const d = load.data;
    if (!d) return load.status === "galat" ? <ErrorState title="Pencapaian gagal dimuat" message={load.error} onRetry={muatUlang} /> : <Skeleton rows={5} label="Memuat pencapaian" />;
    const b = d.baris;
    if (!b) return <MessageStrip tone="warn" title="Pencapaian belum bisa ditampilkan.">Kode {salesCode} belum ada di Struktur Tim. Hubungi admin.</MessageStrip>;
    return (
        <>
            <section className="fi-panel grid gap-3" aria-labelledby={id} aria-busy={load.status === "memuat" || undefined}>
                <div className="grid">
                    <div className="flex items-center justify-between gap-2"><h3 id={id} className="fi-title-3">{judul}</h3><LabelStatus status={b.status} /></div>
                    <span className="fi-small"><b>{namaSaja(b.nama)}</b> <span className="fi-mono">{b.salesCode}</span></span>
                    <span className="fi-small fi-muted">{b.cabang} · {tanggalPanjang(d.tanggal)}</span>
                </div>
                <dl className="flex items-end justify-between gap-3" style={{ margin: 0 }}>
                    <div className="grid"><dt className="fi-caption">Nilai Order</dt><dd className="fi-tnum" style={{ margin: 0, font: "var(--fs-title-1)", fontSize: "clamp(1.125rem, 5.8vw, 1.5rem)" }}>{rp(b.nilaiOrder)}</dd></div>
                    <div className="grid"><dt className="fi-caption">Omzet/EC</dt><dd className="fi-tnum" style={{ margin: 0, fontWeight: 600 }}>{rp(b.omzetPerEc)}</dd></div>
                </dl>
                <dl className="grid grid-cols-3 gap-x-3 gap-y-2" style={{ margin: 0, borderTop: "1px solid var(--line)", paddingTop: 12 }}>
                    {KECIL.map((k) => (
                        <div key={k.key} className="grid min-w-0" style={{ alignContent: "start" }}>
                            <dt className="fi-caption">{k.header}</dt><dd className="fi-tnum" style={{ margin: 0, fontWeight: 600 }}>{k.teks(b)}</dd>
                        </div>
                    ))}
                </dl>
                <div className="grid gap-1" style={{ borderTop: "1px solid var(--line)", paddingTop: 12 }}>
                    {d.target ? <TargetRingkas target={d.target} /> : <p className="fi-small fi-muted" style={{ margin: 0 }}>Target bulan ini belum terbaca.</p>}
                </div>
                <div className="flex items-center justify-between gap-2" style={{ borderTop: "1px solid var(--line)", paddingTop: 8 }}>
                    <p className="fi-caption" style={{ margin: 0 }}>
                        Faktur Accurate, sebelum PPN. Data per {waktuWita(d.diperbaruiPada)} WITA.
                        {b.orderMenunggu > 0 && ` ${angka(b.orderMenunggu)} order belum difakturkan, jadi belum masuk nilai.`}
                        {d.belumTerbaca > 0 && ` ${angka(d.belumTerbaca)} faktur ${b.cabang} belum terbaca rinciannya, nilai bisa bertambah.`}
                    </p>
                    <Button variant="icon" aria-label="Muat ulang pencapaian" title="Muat ulang pencapaian" busy={load.status === "memuat"} icon={<RefreshCw className="fi-icon" aria-hidden />} onClick={muatUlang} />
                </div>
                {load.status === "galat" && <p className="fi-small fi-why" role="alert" style={{ margin: 0 }}>{load.error} Yang tampil adalah hasil sebelumnya.</p>}
            </section>
            {d.kunjungan.length > 0 && (
                <details className="fi-panel">
                    <summary style={{ cursor: "pointer", minHeight: 44, alignContent: "center" }}>Rincian {angka(d.kunjungan.length)} toko</summary>
                    <DaftarKunjungan rows={d.kunjungan} kartu />
                </details>
            )}
        </>
    );
}
