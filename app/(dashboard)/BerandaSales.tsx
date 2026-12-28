/*
 * Tujuan: Beranda akun Sales (owner 22 Des 2026; Q1046, Q1109, Q1110): rute hari ini, tagihan, toko berikutnya, target bulan ini, dan persiapan rute hari kerja
 *   berikutnya. Dibaca kurang dari satu menit sebelum berangkat.
 * Caller: ./Beranda.tsx (profil salesman). Dependensi: GET /api/form-kontrol/beranda, lib/form-kontrol/{peta,radius}, components/fiori, ./form-kontrol/Tindakan (tugas dari atasan, P1.4).
 * Main Functions: BerandaSales. Side Effects: GET; membaca lokasi HANYA bila izinnya sudah pernah diberikan (tidak meminta izin di Beranda).
 */
"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { MapPin, Navigation } from "lucide-react";
import { Button, EmptyState, ErrorState, MessageStrip, Skeleton, StatusBadge, type Tone, Nama } from "@/components/fiori/core";
import { useLoad, type Load } from "@/components/fiori/interactive";
import type { BerandaSales as Data, TokoHariIni, TokoRute } from "@/lib/form-kontrol/beranda-sales";
import { LABEL_STATUS, teksSampai, type Kpi, type Status } from "@/lib/kpi-sales";
import { urlPeta } from "@/lib/form-kontrol/peta";
import { haversineM } from "@/lib/supervisor-review/ringkasan";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { rupiah } from "@/lib/promo-ui";
import { ambilJson, sebabGagal } from "./form-kontrol/lapangan";
import { urlKunjungan } from "./form-kontrol/visit/[custCode]/langkah";
import { DaftarTindakan } from "./form-kontrol/Tindakan";
import { DataTersimpan } from "./form-kontrol/shared";
import { namaSaja } from "@/lib/nama";

const NADA_STATUS: Record<Status, Tone> = { sesuai: "pos", perhatian: "warn", tertinggal: "neg", belum: "neu" };
const LABEL_KPI: Record<Kpi, string> = { value: "Value", ao: "AO", ec: "EC" };
const angka = (k: Kpi, n: number) => (k === "value" ? rupiah(n) : `${n.toLocaleString("id-ID")} ${k === "ao" ? "toko" : "kunjungan"}`);
const TAMPIL = 6;

/** Jarak dari posisi ponsel; izin yang belum diputuskan tidak diminta di sini. */
function usePosisi() {
    const [p, setP] = useState<{ lat: number; lng: number } | null>(null);
    useEffect(() => {
        let hidup = true;
        navigator.permissions?.query({ name: "geolocation" }).then((s) => {
            if (s.state === "granted") navigator.geolocation.getCurrentPosition((x) => { if (hidup) setP({ lat: x.coords.latitude, lng: x.coords.longitude }); }, () => {}, { maximumAge: 120_000, timeout: 10_000 });
        }).catch(() => {});
        return () => { hidup = false; };
    }, []);
    return p;
}
const jarak = (t: TokoRute, p: { lat: number; lng: number } | null) => (p && t.lat !== null && t.lng !== null ? haversineM(p, { lat: t.lat, lng: t.lng }) : null);
const teksJarak = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toLocaleString("id-ID", { maximumFractionDigits: 1 })} km`);

function KetToko({ t }: { t: TokoRute }) {
    const bagian = [t.nota ? `${t.nota} nota ${rupiah(t.sisa ?? 0)}` : t.nota === 0 ? "tanpa nota" : null, t.terakhirBeli ? `beli terakhir ${tanggalPendek(t.terakhirBeli)}` : "belum beli 6 bulan ini",
        t.rataBeli ? `rata-rata ${rupiah(t.rataBeli).replace(" ", "\u00a0")}` : null].filter(Boolean);
    return <span className="fi-small fi-muted" style={{ display: "block" }}>{bagian.join(" · ")}</span>;
}
const Tanda = ({ t }: { t: TokoRute }) => <>{(t.lewatTempo ?? 0) > 0 && <StatusBadge tone="neg">{t.lewatTempo} nota lewat tempo</StatusBadge>}{t.repeat && <StatusBadge tone="info">Waktunya beli lagi</StatusBadge>}
    {t.turun !== null && <StatusBadge tone="warn">Turun {t.turun}%</StatusBadge>}{t.program > 0 && <StatusBadge tone="warn">{t.program} program</StatusBadge>}</>;

export default function BerandaSales() {
    const [load, ulang] = useLoad(useCallback(async (): Promise<Load<Data | null>> => {
        const r = await ambilJson("/api/form-kontrol/beranda");
        if (r.status !== 200 || !r.data) return { status: "galat", error: sebabGagal(r.status) };
        return { status: "siap", data: r.data.sales === true ? r.data as unknown as Data : null };
    }, []));
    const posisi = usePosisi();
    const [semua, setSemua] = useState(false);
    if (load.data === undefined) return load.status === "galat" ? <ErrorState title="Rute hari ini gagal dimuat" message={load.error} onRetry={ulang} /> : <Skeleton rows={5} label="Memuat rute hari ini" />;
    const d = load.data;
    if (!d) return null; // akun tanpa profil Sales: Beranda biasa saja
    const h = d.hariIni;
    // Urutan JKS dari server; toko terdekat dipakai bila posisi diketahui.
    const ber = [...d.berikutnya].sort((a, z) => (jarak(a, posisi) ?? Infinity) - (jarak(z, posisi) ?? Infinity) || 0)[0] as TokoHariIni | undefined;
    const m = ber ? jarak(ber, posisi) : null;
    const penting = [...d.besok.toko].sort((a, z) => (z.lewatTempo ?? 0) - (a.lewatTempo ?? 0) || Number(z.repeat) - Number(a.repeat) || (z.turun ?? 0) - (a.turun ?? 0));
    const n = (f: (t: TokoRute) => boolean) => d.besok.toko.filter(f).length;
    return (
        <>
            <DataTersimpan />
            {d.menggantikan.map((g) => <MessageStrip key={g.salesName} tone="info" title={`Anda menggantikan ${namaSaja(g.salesName)}`}>sampai {tanggalPendek(g.sampai)}. Tokonya ikut di angka dan rute di bawah.</MessageStrip>)}
            <section className="fi-home-blk" aria-labelledby="beranda-rute">
                <h2 id="beranda-rute" className="fi-title-3">Rute hari ini</h2>
                {h.total === 0 ? <EmptyState title="Tidak ada toko terjadwal hari ini" message="Kunjungan luar rute bisa ditambah dari Rute Hari Ini." /> : (
                    <dl className="fi-panel grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4" style={{ margin: 0 }}>
                        {([["Kunjungan", `${h.dikunjungi} / ${h.total}`, null], ["Order", `${h.order} toko`, h.tidakOrder ? `${h.tidakOrder} tidak order` : null],
                            ["Tagihan", h.notaTerbaca ? rupiah(h.sisa) : "Belum terbaca", h.notaTerbaca ? `${h.nota} nota` : null], ["Lewat tempo", h.notaTerbaca ? `${h.lewatTempo} nota` : "Belum terbaca", null]] as const).map(([l, v, k]) => (
                            <div key={l} className="min-w-0"><dt className="fi-small fi-muted">{l}</dt><dd className="fi-tnum" style={{ margin: 0, fontWeight: 600, fontSize: "1.125rem", overflowWrap: "anywhere" }}>{v}{k && <span className="fi-small fi-muted" style={{ display: "block", fontWeight: 400 }}>{k}</span>}</dd></div>))}
                    </dl>)}
                {ber && (
                    <article className="fi-panel grid gap-3" aria-label="Toko berikutnya">
                        <div className="min-w-0"><span className="fi-small fi-muted">Toko berikutnya</span><h3 className="fi-title-3" style={{ margin: 0, overflowWrap: "anywhere" }}><Nama>{ber.custName}</Nama></h3>
                            <span className="fi-small">{[m !== null ? teksJarak(m) : null, ber.principle, ber.itemSuper ? `${ber.itemSuper} item super untuk ditawarkan` : null].filter(Boolean).join(" · ")}</span>
                            <KetToko t={ber} /></div>
                        <div className="flex flex-wrap gap-2"><Tanda t={ber} /></div>
                        <div className="flex flex-wrap gap-2">
                            <Link className="fi-btn fi-btn--primary" href={urlKunjungan({ salesCode: ber.salesCode, custCode: ber.custCode, principle: ber.principle, date: d.tanggal })} prefetch={false}><MapPin className="fi-icon" aria-hidden />Check-in</Link>
                            <a className="fi-btn" href={urlPeta({ custCode: ber.custCode, lat: ber.lat, lng: ber.lng, custName: ber.custName, alamat: ber.alamat })} target="_blank" rel="noopener noreferrer"><Navigation className="fi-icon" aria-hidden />Navigasi</a>
                            <Link className="fi-btn fi-btn--tertiary" href="/form-kontrol?tab=ao" prefetch={false}>Lihat semua rute</Link>
                        </div>
                    </article>)}
            </section>
            <DaftarTindakan judul="Tugas dan pendampingan" />
            <section className="fi-home-blk" aria-labelledby="beranda-target">
                <h2 id="beranda-target" className="fi-title-3">Target bulan ini</h2>
                {!d.target ? <p className="fi-small fi-muted">Pencapaian belum terbaca.</p> : <div className="fi-panel grid gap-3">
                    {(["value", "ao", "ec"] as const).map((k) => { const t = d.target!.target[k]; return (
                        <div key={k} className="flex flex-wrap items-center justify-between gap-2"><div className="min-w-0"><b>{LABEL_KPI[k]}</b><span className="fi-small fi-tnum" style={{ display: "block" }}>{angka(k, d.target!.nyata[k])}{t === null ? ", target belum diisi" : ` dari ${angka(k, t)}${d.target!.targetJks ? " (target JKS)" : ""}`}</span></div>
                            <StatusBadge tone={NADA_STATUS[d.target!.status[k]]}>{d.target!.laju[k] === null ? LABEL_STATUS.belum : `${LABEL_STATUS[d.target!.status[k]]}, ${d.target!.laju[k]!.toLocaleString("id-ID")}%`}</StatusBadge></div>); })}
                    <p className="fi-small fi-muted" style={{ margin: 0 }}>{teksSampai(d.target, tanggalPendek)}. Bukan hitungan insentif.</p></div>}
            </section>
            <section className="fi-home-blk" aria-labelledby="beranda-besok">
                <h2 id="beranda-besok" className="fi-title-3">Siapkan rute {tanggalPendek(d.besok.tanggal)}</h2>
                {d.besok.toko.length === 0 ? <EmptyState title="Belum ada toko terjadwal" message="Bila ini keliru, minta SPV memeriksa JKS Anda." /> : (
                    <div className="fi-panel grid gap-1">
                        <p style={{ margin: 0 }}><b>{d.besok.toko.length} toko.</b> {n((t) => (t.nota ?? 0) > 0)} punya nota, {n((t) => t.repeat)} waktunya beli lagi, {n((t) => t.turun !== null)} pembeliannya turun.</p>
                        <ul aria-label="Toko rute berikutnya" style={{ listStyle: "none", margin: 0, padding: 0 }}>{penting.slice(0, semua ? undefined : TAMPIL).map((t) => (
                            <li key={`${t.salesCode}|${t.principle}|${t.custCode}`} className="grid gap-1" style={{ borderTop: "1px solid var(--line)", padding: "10px 0" }}>
                                <div className="flex flex-wrap items-center justify-between gap-2"><b className="min-w-0" style={{ overflowWrap: "anywhere" }}><Nama>{t.custName}</Nama></b><span className="flex flex-wrap gap-1"><Tanda t={t} /></span></div><KetToko t={t} /></li>))}</ul>
                        {penting.length > TAMPIL && <div><Button variant="tertiary" aria-expanded={semua} onClick={() => setSemua((v) => !v)}>{semua ? "Ringkas" : `Lihat ${penting.length - TAMPIL} toko lain`}</Button></div>}
                    </div>)}
            </section>
        </>
    );
}
