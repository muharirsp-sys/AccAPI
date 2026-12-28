/*
 * Tujuan: Tab Analisis Tim (P1.4; owner Q72–Q76, Q1163, Q1169): empat kelompok ukuran per SPV dan principal, penyebab omzet berubah, simulasi, hasil program promo, dan tinjauan
 *   frekuensi sesudah satu putaran. Petunjuk untuk diperiksa SPV/SM, bukan penilaian dan bukan hitungan insentif.
 * Caller: ../FormKontrol.tsx (tab "analisis"). Dependensi: /api/form-kontrol/analisis, ../Analisis, lib/analisis-sales, lib/kpi-sales, components/fiori, ../lapangan.
 * Main Functions: TabAnalisis. Side Effects: GET + POST putusan tinjauan frekuensi.
 */
"use client";

import { useCallback, useState } from "react";
import { Button, DaftarNilai, EmptyState, ErrorState, KeyValues, ListItem, MessageStrip, Nama, ResponsiveTable, Section, Skeleton, StatusBadge, type Tone } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad, type Load } from "@/components/fiori/interactive";
import { LABEL_PROMO, type HasilPromo } from "@/lib/analisis-sales";
import type { BarisPromo, BarisTinjauan, KelompokTim, RingkasTim, TahapTinjauan } from "@/lib/analisis-sales-db";
import { LABEL_STATUS, rasioKunjungan, type Status } from "@/lib/kpi-sales";
import { namaSaja } from "@/lib/nama";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { rupiahBulat as rupiah } from "@/lib/promo-ui";
import { Bagian, barisPerkiraan, SimulasiStrategi, UraianOmzet } from "../Analisis";
import { ambilJson, kirimFk, sebabGagal } from "../lapangan";
import { hariIniWita, useIzinFk } from "../shared";

const NADA: Record<Status, Tone> = { sesuai: "pos", perhatian: "warn", tertinggal: "neg", belum: "neu" };
const n = (x: number) => x.toLocaleString("id-ID"), bagian = (a: number, b: number) => (b > 0 ? `${n(Math.round((a / b) * 1000) / 10)}%` : "belum ada data");
const namaKelompok = (k: KelompokTim) => k.kunci || (k.jenis === "spv" ? "Belum ada SPV" : k.jenis === "principal" ? "Belum ada principal" : "Semua Sales");
const Laju = ({ k }: { k: KelompokTim }) => <StatusBadge tone={NADA[k.penjualan.status]}>{k.penjualan.laju === null ? LABEL_STATUS.belum : `Pencapaian ${n(k.penjualan.laju)}%`}</StatusBadge>;
const cakupan = (k: KelompokTim) => { const r = k.aktivitas && rasioKunjungan(k.aktivitas.kunjungan); return r?.cakupan == null ? "Belum ada" : `${n(r.cakupan)}%`; };

const Blok = ({ judul, items }: { judul: string; items: [string, string][] }) => <div className="min-w-0"><h3 className="fi-title-3" style={{ margin: "0 0 4px" }}>{judul}</h3><KeyValues items={items} /></div>;
function EmpatKelompok({ k }: { k: KelompokTim }) {
    const p = k.penjualan, d = k.distribusi, a = k.aktivitas, q = k.kualitas, r = a && rasioKunjungan(a.kunjungan);
    return (
        <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 380px), 1fr))" }}>
            <Blok judul="Penjualan" items={[["Value", rupiah(p.value)], ["Target", p.target === null ? "Belum diisi" : `${rupiah(p.target)}${p.tanpaTarget ? `, ${p.tanpaTarget} Sales belum bertarget` : ""}`], ["Pencapaian", p.laju === null ? LABEL_STATUS.belum : `${n(p.laju)}%`], ...barisPerkiraan(p.proyeksi)]} />
            <Blok judul="Distribusi" items={[["Toko aktif (AO)", n(d.ao)], ["Transaksi (EC)", n(d.ec)], ["Transaksi per toko", d.ao ? n(Math.round((d.ec / d.ao) * 10) / 10) : "belum ada data"], ["Toko JKS belum membeli", `${n(d.jksBelum)} dari ${n(d.jks)} (${bagian(d.jksBelum, d.jks)})`]]} />
            <Blok judul="Aktivitas" items={!a || !r ? [["Kunjungan", "Belum ada check-in bulan ini"]] : [["Sales yang check-in", `${a.salesCheckin} dari ${k.sales}`], ["Kunjungan terlaksana", r.cakupan === null ? "belum ada data" : `${n(r.cakupan)}%`], ["Kunjungan jadi order", r.konversi === null ? "belum ada data" : `${n(r.konversi)}%`], ["Order jadi faktur", r.orderKeFaktur === null ? "belum ada data" : `${n(r.orderKeFaktur)}%`]]} />
            <Blok judul="Kualitas bisnis" items={[["Retur dari nilai faktur", `${rupiah(q.retur)} (${bagian(q.retur, q.faktur)})`], ["Nota lewat jatuh tempo", `${rupiah(q.lewatTempo)} (${bagian(q.lewatTempo, q.sisaNota)})`], ["Omzet dari 10 toko terbesar", q.sepuluh === null ? "belum ada data" : `${n(Math.round(q.sepuluh * 1000) / 10)}%`]]} />
        </div>
    );
}
function RincianKelompok({ k }: { k: KelompokTim }) {
    return (
        <div className="grid gap-4" style={{ padding: "8px 0" }}>
            {k.jenis !== "semua" && <EmpatKelompok k={k} />}
            <Bagian judul="Kenapa omzet berubah"><UraianOmzet cari={k.jenis === "semua" ? "" : new URLSearchParams({ jenis: k.jenis, kunci: k.kunci }).toString()} nama={namaKelompok(k)} /></Bagian>
            <details><summary>Simulasi strategi</summary><div style={{ paddingTop: 8 }}><SimulasiStrategi proyeksi={k.penjualan.proyeksi} nyata={k.penjualan.value} target={k.penjualan.tanpaTarget ? null : k.penjualan.target} ao={k.distribusi.ao} jksBelum={k.distribusi.jksBelum} /></div></details>
        </div>
    );
}
function Ringkasan() {
    const [load, ulang] = useLoad(useCallback(async (): Promise<Load<RingkasTim>> => {
        const r = await ambilJson("/api/form-kontrol/analisis?lihat=tim");
        return r.status === 200 && Array.isArray(r.data?.kelompok) ? { status: "siap", data: r.data as unknown as RingkasTim } : { status: "galat", error: sebabGagal(r.status) };
    }, []));
    const [per, setPer] = useState<"spv" | "principal">("spv"), d = load.data, semua = d?.kelompok.find((k) => k.jenis === "semua"), rows = (d?.kelompok ?? []).filter((k) => k.jenis === per);
    return (
        <Section id="ringkasan-tim" title="Ringkasan tim" subtitle={d ? `Faktur sampai ${tanggalPendek(d.sampai)}` : undefined}>
            <div className="fi-sect-in">
                {load.status === "galat" && !d ? <ErrorState title="Ringkasan tim gagal dimuat" message={load.error} onRetry={ulang} /> : !d ? <Skeleton rows={5} label="Memuat ringkasan tim" /> : semua ? <><EmpatKelompok k={semua} /><RincianKelompok k={semua} /></> : null}
                {d && semua && <div className="fi-formgrid"><FormField label="Rinci per">{(a) => <select {...a} className="fi-input" value={per} onChange={(e) => setPer(e.target.value as typeof per)}><option value="spv">SPV</option><option value="principal">Principal</option></select>}</FormField></div>}
            </div>
            {d && <ResponsiveTable<KelompokTim> title={per === "spv" ? "SPV" : "Principal"} count={rows.length} rows={rows} rowKey={(k) => `${k.jenis}|${k.kunci}`} status={load.status} error={load.error} onRetry={ulang}
                empty={{ title: "Belum ada data bulan ini", message: "Angka muncul beberapa menit sesudah faktur pertama bulan ini masuk." }}
                columns={[
                    { key: "nama", header: per === "spv" ? "SPV" : "Principal", cell: (k) => <><b>{namaKelompok(k)}</b><span className="fi-codes">{k.sales} Sales</span></> },
                    { key: "value", header: "Penjualan", align: "end", cell: (k) => <div className="grid justify-items-end gap-1"><span className="fi-tnum">{rupiah(k.penjualan.value)}</span><Laju k={k} /></div> },
                    { key: "ao", header: "Toko aktif", align: "end", cell: (k) => <><span className="fi-tnum">{n(k.distribusi.ao)}</span><span className="fi-codes">{bagian(k.distribusi.jksBelum, k.distribusi.jks)} JKS belum membeli</span></> },
                    { key: "aktivitas", header: "Kunjungan terlaksana", align: "end", secondary: true, cell: (k) => <span className="fi-tnum">{cakupan(k)}</span> },
                    { key: "kualitas", header: "Retur", align: "end", secondary: true, cell: (k) => <span className="fi-tnum">{bagian(k.kualitas.retur, k.kualitas.faktur)}</span> },
                ]}
                mobileItem={(k) => <ListItem nama={namaKelompok(k)} amount={rupiah(k.penjualan.value)} title={`${k.sales} Sales · ${n(k.distribusi.ao)} toko aktif`} meta={`Retur ${bagian(k.kualitas.retur, k.kualitas.faktur)}`} badge={<Laju k={k} />} />}
                rincian={{ isi: (k) => <RincianKelompok k={k} />, nama: namaKelompok }} />}
        </Section>
    );
}

const NADA_PROMO: Record<HasilPromo, Tone> = { naik: "pos", sama: "neu", turun: "warn", belum: "neu" };
const bulanMundur = () => { const [y, m] = hariIniWita().split("-").map(Number); return Array.from({ length: 4 }, (_, i) => new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7)); };
const namaBulan = (p: string) => new Date(`${p}-15T00:00:00Z`).toLocaleDateString("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });
const tanda = (x: number | null) => (x === null ? "belum ada data" : `${x > 0 ? "+" : ""}${n(x)}%`);
function Promo() {
    const [bulan] = useState(bulanMundur), [periode, setPeriode] = useState(bulan[0]);
    const [load, ulang] = useLoad(useCallback(async (): Promise<Load<{ sampai: string | null; baris: BarisPromo[] }>> => {
        const r = await ambilJson(`/api/form-kontrol/analisis?lihat=promo&periode=${periode}`);
        return r.status === 200 && Array.isArray(r.data?.baris) ? { status: "siap", data: r.data as unknown as { sampai: string | null; baris: BarisPromo[] } } : { status: "galat", error: sebabGagal(r.status) };
    }, [periode]));
    const d = load.data;
    return (
        <Section id="hasil-promo" title="Hasil program promo" subtitle={d?.sampai ? `Faktur sampai ${tanggalPendek(d.sampai)}` : undefined}>
            <div className="fi-sect-in">
                <p className="fi-small fi-muted" style={{ margin: 0 }}>Barang promo dibanding barang lain dari principal yang sama. Angka ini petunjuk, belum tentu karena promonya.</p>
                <div className="fi-formgrid"><FormField label="Bulan">{(a) => <select {...a} className="fi-input" value={periode} onChange={(e) => setPeriode(e.target.value)}>{bulan.map((b) => <option key={b} value={b}>{namaBulan(b)}</option>)}</select>}</FormField></div>
                {!d ? (load.status === "galat" ? <ErrorState title="Hasil promo gagal dimuat" message={load.error} onRetry={ulang} /> : <Skeleton rows={3} label="Memuat hasil promo" />)
                    : d.baris.length === 0 ? <EmptyState title="Tidak ada program di bulan ini" message="Program muncul di sini setelah suratnya dicatat di Master Promo." />
                    : <ul aria-label="Hasil program promo" style={{ listStyle: "none", margin: 0, padding: 0 }}>{d.baris.map((b) => (
                        <li key={`${b.principal}|${b.surat}`} className="flex flex-wrap items-start justify-between gap-2" style={{ borderTop: "1px solid var(--line)", padding: "10px 0" }}>
                            <div className="min-w-0 grid gap-1" style={{ flex: "1 1 18rem" }}><b style={{ overflowWrap: "anywhere" }}>{b.label || b.surat}</b>
                                <span className="fi-small fi-muted">{b.principal}, {b.surat}{b.channel ? `, ${b.channel}` : ""}. {tanggalPendek(b.dari)} sampai {tanggalPendek(b.sampai)}{b.barang ? `, ${b.barang} barang` : ""}.</span>
                                {b.hasil === "belum" ? <span>{b.sebab}</span> : <KeyValues items={[["Barang promo", tanda(b.persen)], ["Barang lain", tanda(b.persenLain)], ["Selisih", tanda(b.efek)], ["Toko yang beli", `${n(b.promo!.toko)}, bulan lalu ${n(b.promo!.tokoLalu)}`]]} />}</div>
                            <StatusBadge tone={NADA_PROMO[b.hasil]}>{LABEL_PROMO[b.hasil]}</StatusBadge>
                        </li>))}</ul>}
            </div>
        </Section>
    );
}

const TAHAP: Record<TahapTinjauan, [string, Tone]> = { siap: ["Siap ditinjau", "warn"], menunggu_jks: ["Menunggu Admin mengubah JKS", "info"], kembalikan_jks: ["Kembalikan di JKS", "info"], berjalan: ["28 hari belum selesai", "neu"], selesai: ["Sudah ditinjau", "pos"] };
const URUT = Object.keys(TAHAP) as TahapTinjauan[];
function Frekuensi() {
    const [load, ulang] = useLoad(useCallback(async (): Promise<Load<BarisTinjauan[]>> => {
        const r = await ambilJson("/api/form-kontrol/analisis?lihat=frekuensi");
        return r.status === 200 && Array.isArray(r.data?.rows) ? { status: "siap", data: r.data.rows as BarisTinjauan[] } : { status: "galat", error: sebabGagal(r.status) };
    }, []));
    const [putus, setPutus] = useState<{ b: BarisTinjauan; putusan: "pertahankan" | "kembalikan"; catatan: string } | null>(null), tanpaIzin = useIzinFk("submit");
    const rows = [...(load.data ?? [])].sort((a, z) => URUT.indexOf(a.tahap) - URUT.indexOf(z.tahap)), kurang = putus?.putusan === "kembalikan" && putus.catatan.trim().length < 5 ? "Tulis alasannya (minimal 5 huruf)" : undefined;
    const angka = (x: NonNullable<BarisTinjauan["sebelum"]>) => ({ nilai: rupiah(x.nilai), ket: `${n(x.kunjungan)} kunjungan, ${n(x.beli)} kali beli` });
    return (
        <Section id="tinjauan-frekuensi" title="Tinjauan frekuensi kunjungan" subtitle="Dinilai 28 hari sesudah JKS diubah">
            <div className="fi-sect-in">
                {load.data === undefined ? (load.status === "galat" ? <ErrorState title="Tinjauan frekuensi gagal dimuat" message={load.error} onRetry={ulang} /> : <Skeleton rows={3} label="Memuat tinjauan frekuensi" />)
                    : rows.length === 0 ? <EmptyState title="Belum ada usulan yang disetujui" message="Usulan frekuensi disetujui dari rincian Sales di tab Kinerja Sales." />
                    : <ul aria-label="Tinjauan frekuensi" style={{ listStyle: "none", margin: 0, padding: 0 }}>{rows.map((b) => (
                        <li key={b.id} className="flex flex-wrap items-start justify-between gap-2" style={{ borderTop: "1px solid var(--line)", padding: "10px 0" }}>
                            <div className="min-w-0 grid gap-1" style={{ flex: "1 1 18rem" }}><b style={{ overflowWrap: "anywhere" }}><Nama>{b.custName}</Nama></b>
                                <span>{b.sekarang}x jadi {b.usulan}x sebulan</span><span className="fi-small fi-muted">{namaSaja(b.salesName)}, {b.principle}. Disetujui {tanggalPendek(b.disetujui)}.</span>
                                {b.tahap === "menunggu_jks" && <span>JKS masih {b.frekuensiJks === null ? "tidak memuat toko ini" : `${b.frekuensiJks}x`}. Ubah di Kontrol JKS; 28 harinya dihitung sejak hari itu.</span>}
                                {b.tahap === "berjalan" && <span>Bisa ditinjau mulai {tanggalPendek(b.selesaiPada!)}.</span>}
                                {b.sebelum && b.sesudah && <DaftarNilai label={`Sebelum dan sesudah ${namaSaja(b.custName)}`} items={[{ key: "sebelum", nama: "28 hari sebelum", ...angka(b.sebelum) }, { key: "sesudah", nama: "28 hari sesudah", ...angka(b.sesudah) }]} />}
                                {b.penilaian && !b.putusanTinjau && <span>{b.penilaian.kalimat}</span>}
                                {b.putusanTinjau && <span>{b.putusanTinjau === "pertahankan" ? "Dipertahankan" : `Dikembalikan ke ${b.sekarang}x`}{b.catatanTinjau ? `: ${b.catatanTinjau}` : "."}</span>}</div>
                            <div className="grid justify-items-start gap-2 sm:justify-items-end"><StatusBadge tone={TAHAP[b.tahap][1]}>{TAHAP[b.tahap][0]}</StatusBadge>
                                {b.tahap === "siap" && <span className="flex flex-wrap gap-2 sm:justify-end"><Button disabled={Boolean(tanpaIzin)} disabledReason={tanpaIzin} aria-label={`Pertahankan frekuensi ${b.custName}`} onClick={() => setPutus({ b, putusan: "pertahankan", catatan: "" })}>Pertahankan</Button>
                                    <Button variant="tertiary" disabled={Boolean(tanpaIzin)} disabledReason={tanpaIzin} aria-label={`Kembalikan frekuensi ${b.custName}`} onClick={() => setPutus({ b, putusan: "kembalikan", catatan: "" })}>Kembalikan</Button></span>}</div>
                        </li>))}</ul>}
            </div>
            <ConfirmDialog open={putus !== null} onClose={() => setPutus(null)} title={putus?.putusan === "kembalikan" ? "Kembalikan frekuensi" : "Pertahankan frekuensi"} confirmLabel={putus?.putusan === "kembalikan" ? "Kembalikan" : "Pertahankan"} confirmDisabled={kurang}
                description={putus ? `${namaSaja(putus.b.custName)}: ${putus.putusan === "kembalikan" ? `kembali ke ${putus.b.sekarang}x` : `tetap ${putus.b.usulan}x`} sebulan. ${putus.b.penilaian?.kalimat ?? ""}` : ""}
                onConfirm={async () => { if (!putus || kurang) return; await kirimFk("/api/form-kontrol/analisis", { id: putus.b.id, putusan: putus.putusan, catatan: putus.catatan }); setPutus(null); ulang(); }}>
                {putus && <>{putus.putusan === "kembalikan" && <MessageStrip tone="info">Admin mengubah JKS-nya lagi di Kontrol JKS. Toko ini tampil di daftar sampai JKS sudah diubah.</MessageStrip>}
                    <FormField label="Catatan" required={putus.putusan === "kembalikan"}>{(a) => <input {...a} className="fi-input" maxLength={300} value={putus.catatan} onChange={(e) => setPutus({ ...putus, catatan: e.target.value })} />}</FormField></>}
            </ConfirmDialog>
        </Section>
    );
}

export default function TabAnalisis() {
    return <><Ringkasan /><Frekuensi /><Promo /></>;
}
