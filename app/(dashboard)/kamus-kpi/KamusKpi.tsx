/*
 * Tujuan: Kamus KPI (P0.6, owner Q285, Q287, Q678): arti, rumus, sumber, pengecualian, dan pengesahan tiap indikator. Penanggung jawabnya mengesahkan atau meminta
 *   perbaikan di sini; angka rekonsiliasinya di ./Rekonsiliasi.
 * Caller: ./page.tsx. Dependensi: GET|POST /api/kpi, lib/kpi/kamus, components/fiori. Main Functions: KamusKpi (default). Side Effects: HTTP, alamat halaman.
 */
"use client";

import { useCallback, useState } from "react";
import { Button, ErrorState, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, Skeleton, StatusBadge, type Tone } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { CATATAN_MIN, IZIN_KPI, KELOMPOK, LABEL_DEFINISI, PEMILIK, type Kelompok, type StatusDefinisi } from "@/lib/kpi/kamus";
import type { BarisKamus } from "@/lib/kpi/db";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import Rekonsiliasi from "./Rekonsiliasi";

const NADA: Record<StatusDefinisi, Tone> = { disahkan: "pos", ditolak: "neg", menunggu: "neu", berubah: "warn" };
type Data = { rows: BarisKamus[]; izin: string[] };

export default function KamusKpi({ angkaAwal }: { angkaAwal: boolean }) {
    const [load, ulang] = useLoad(useCallback(() => baca("/api/kpi", (j) => j as unknown as Data, "Kamus KPI gagal dimuat."), []));
    const [angka, setAngka] = useState(angkaAwal), [cari, setCari] = useState(""), [kabar, setKabar] = useState("");
    const [putus, setPutus] = useState<{ d: BarisKamus; keputusan: "disahkan" | "ditolak" } | null>(null);
    const d = load.data, bolehAngka = d?.izin.includes(IZIN_KPI.lihat) ?? false, boleh = (x: BarisKamus) => d?.izin.includes(IZIN_KPI[x.pemilik]) ?? false;
    const pindah = (ke: boolean) => { setAngka(ke); window.history.replaceState(null, "", ke ? "/kamus-kpi?lihat=angka" : "/kamus-kpi"); };
    const q = cari.trim().toLowerCase(), rows = d?.rows.filter((x) => !q || `${x.nama} ${x.kode} ${x.arti}`.toLowerCase().includes(q)) ?? [];
    const sah = d?.rows.filter((x) => x.status === "disahkan").length ?? 0, tugas = d?.rows.filter((x) => x.status !== "disahkan" && x.status !== "ditolak" && boleh(x)).length ?? 0;

    const kepala = (
        <header className="fi-page-head">
            <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Operasional Sales</span></li><li><span aria-current="page">Kamus KPI</span></li></ol></nav>
            <div className="fi-page-bar"><h1>{angka ? "Rekonsiliasi KPI" : "Kamus KPI"}</h1>{(bolehAngka || angka) && <Button onClick={() => pindah(!angka)}>{angka ? "Lihat kamus" : "Lihat angka"}</Button>}</div>
            <p>{angka ? "Nilai penjualan dari tiap sumber, selisihnya, dan dokumen asalnya." : "Arti resmi setiap indikator: rumus, sumber, dan apa yang tidak dihitung."}</p>
        </header>
    );
    if (angka) return <div className="fi-page">{kepala}<Rekonsiliasi /></div>;
    if (!d) return <div className="fi-page">{kepala}{load.status === "galat" ? <ErrorState title="Kamus KPI belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={8} label="Memuat kamus KPI" />}</div>;
    return (
        <div className="fi-page">
            {kepala}
            {kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
            {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
            {tugas > 0 && <MessageStrip tone="info" title={`${tugas} indikator menunggu persetujuan Anda.`}>Buka rinciannya, cocokkan dengan cara kerja yang berlaku, lalu setujui atau minta perbaikan.</MessageStrip>}
            <FormField label="Cari indikator" help={`${sah} dari ${d.rows.length} indikator sudah disetujui.`}>{(a) => <input {...a} type="search" className="fi-input" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField>
            {rows.length === 0 && <MessageStrip tone="info">Tidak ada indikator yang cocok dengan pencarian ini.</MessageStrip>}
            {(Object.keys(KELOMPOK) as Kelompok[]).map((k) => { const isi = rows.filter((x) => x.kelompok === k); return isi.length > 0 && (
                <Section key={k} id={k} title={KELOMPOK[k]} subtitle={`${isi.length} indikator`}>
                    <ResponsiveTable<BarisKamus> title={KELOMPOK[k]} rows={isi} rowKey={(x) => x.kode} empty={{ title: "Tidak ada indikator" }}
                        columns={[
                            { key: "nama", header: "Indikator", cell: (x) => <><b>{x.nama}</b><span className="fi-small" style={{ display: "block" }}>{x.arti}</span></> },
                            { key: "pemilik", header: "Penanggung jawab", secondary: true, cell: (x) => PEMILIK[x.pemilik] },
                            { key: "status", header: "Status", cell: (x) => <StatusBadge tone={NADA[x.status]}>{LABEL_DEFINISI[x.status]}</StatusBadge> },
                        ]}
                        mobileItem={(x) => <ListItem nama={x.nama} title={x.arti} meta={PEMILIK[x.pemilik]} badge={<StatusBadge tone={NADA[x.status]}>{LABEL_DEFINISI[x.status]}</StatusBadge>} />}
                        rincian={{ nama: (x) => x.nama, isi: (x) => (
                            <div className="grid gap-3" style={{ padding: "8px 0" }}>
                                <KeyValues align="start" items={[["Rumus", x.rumus], ["Sumber", x.sumber], ["Periode", x.periode], ["Diperbarui", x.pembaruan], ["Pengecualian", x.pengecualian], ["Dipakai di", x.dipakai], ["Versi", `${x.versi}, berlaku ${tanggalWita(x.berlaku)}`],
                                    ...(x.putusan ? [[x.status === "ditolak" ? "Diminta perbaikan oleh" : "Disetujui oleh", `${x.putusan.nama}, ${waktuWita(x.putusan.pada)}${x.putusan.catatan ? `. ${x.putusan.catatan}` : ""}`] as [string, string]] : [])]} />
                                {boleh(x) && <span className="fi-btnrow">{x.status !== "disahkan" && <Button variant="primary" aria-label={`Setujui ${x.nama}`} onClick={() => setPutus({ d: x, keputusan: "disahkan" })}>Setujui</Button>}
                                    {x.status !== "ditolak" && <Button aria-label={`Minta perbaikan ${x.nama}`} onClick={() => setPutus({ d: x, keputusan: "ditolak" })}>Minta perbaikan…</Button>}</span>}
                            </div>) }} />
                </Section>); })}
            {putus && <ConfirmDialog open onClose={() => setPutus(null)} title={putus.keputusan === "disahkan" ? `Setujui definisi ${putus.d.nama}?` : `Minta perbaikan ${putus.d.nama}?`} factsAlign="start"
                facts={[["Rumus", putus.d.rumus], ["Pengecualian", putus.d.pengecualian], ["Akibat", putus.keputusan === "disahkan" ? "Definisi ini menjadi acuan resmi. Angkanya tidak berubah" : "Definisi ditandai perlu diperbaiki sampai versi barunya disetujui"]]}
                reason={putus.keputusan === "ditolak" ? { label: "Yang perlu diperbaiki", min: CATATAN_MIN } : undefined} confirmLabel={putus.keputusan === "disahkan" ? "Setujui" : "Minta perbaikan"}
                onConfirm={async (catatan) => { await kirim("/api/kpi", { kode: putus.d.kode, versi: putus.d.versi, keputusan: putus.keputusan, catatan }); setKabar(`${putus.d.nama}: ${putus.keputusan === "disahkan" ? "disetujui" : "perbaikan diminta"}.`); setPutus(null); ulang(); }} />}
        </div>
    );
}
