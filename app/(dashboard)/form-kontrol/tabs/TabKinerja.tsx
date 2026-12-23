/*
 * Tujuan: Tab Kinerja Sales (owner 22 Des 2026; Q1163–Q1169): Value, AO, EC terhadap laju hari kerja, hipotesis delapan kombinasi beserta buktinya, corong
 *   kunjungan, perubahan penugasan, perkiraan akhir bulan, penyebab omzet berubah, tindakan dari temuan (P1.4), usulan frekuensi untuk diputus SPV, dan kalender kerja.
 *   Alat bantu pembinaan, bukan penilaian dan bukan hitungan insentif.
 * Caller: ../FormKontrol.tsx. Dependensi: /api/form-kontrol/{kinerja,kalender}, lib/{kpi-sales,analisis-sales}, components/fiori, ../{lapangan,Analisis,Tindakan}.
 * Main Functions: TabKinerja. Side Effects: GET + POST putusan frekuensi, tindakan, dan ubahan kalender.
 */
"use client";

import { useCallback, useMemo, useState } from "react";
import { Button, EmptyState, ErrorState, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, Skeleton, StatusBadge, type Tone } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad, type Load } from "@/components/fiori/interactive";
import Link from "next/link";
import { DEFINISI_KPI, LABEL_STATUS, kunjunganJualan, rasioKunjungan, type Kpi, type Kunjungan, type Status, type Temuan } from "@/lib/kpi-sales";
import type { BarisFrekuensi, BarisKinerja, Kinerja, Rincian } from "@/lib/kpi-sales-db";
import type { UbahanKalender } from "@/lib/kalender-kerja";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { rupiahBulat as rupiah } from "@/lib/promo-ui";
import { useIzinFk } from "../shared";
import { ambilJson, kirimFk, sebabGagal } from "../lapangan";
import { SuperAi } from "../SuperAi";
import { barisPerkiraan, UraianOmzet } from "../Analisis";
import { BuatTindakan, DaftarTindakan } from "../Tindakan";
import { proyeksi } from "@/lib/analisis-sales";

const NADA: Record<Status, Tone> = { sesuai: "pos", perhatian: "warn", tertinggal: "neg", belum: "neu" };
const NAMA: Record<Kpi, string> = { value: "Value", ao: "AO", ec: "EC" };
const KPI = ["value", "ao", "ec"] as const;
const persen = (n: number | null) => (n === null ? "belum ada data" : `${n.toLocaleString("id-ID")}%`);
const nilai = (k: Kpi, n: number) => (k === "value" ? rupiah(n) : n.toLocaleString("id-ID"));

function SelKpi({ b, k }: { b: BarisKinerja; k: Kpi }) {
    return <div className="grid justify-items-end gap-1"><span className="fi-tnum">{nilai(k, b.nyata[k])}</span>
        <StatusBadge tone={NADA[b.status[k]]}>{b.laju[k] === null ? LABEL_STATUS.belum : `${b.laju[k]!.toLocaleString("id-ID")}% laju`}</StatusBadge></div>;
}

/** Corong kunjungan per tahap (Q1165): yang dilaporkan, yang ditemukan, dan yang menjadi faktur tidak dilebur. */
function CorongKunjungan({ k }: { k: Kunjungan }) {
    const r = rasioKunjungan(k), n = (x: number) => x.toLocaleString("id-ID");
    return (
        <>
            <KeyValues items={[["Terlaksana dari terjadwal", `${n(k.terlaksana)} dari ${n(k.terjadwal)} (${persen(r.cakupan)})`], ["Di luar jadwal", n(k.luarJadwal)], ...(k.cekOutlet ? [["Cek outlet, bukan untuk order", n(k.cekOutlet)] as [string, string]] : []),
                ["Menghasilkan order", `${n(k.menghasilkanOrder)} dari ${n(kunjunganJualan(k))} (${persen(r.konversi)})`], ["Order ditemukan di sumber resmi", `${n(k.ditemukan)} dari ${n(k.menghasilkanOrder)}`], ["Order menjadi faktur", `${n(k.difakturkan)} dari ${n(k.menghasilkanOrder)} (${persen(r.orderKeFaktur)})`],
                ["Transaksi tanpa kunjungan", n(k.tanpaKunjungan)], ...(k.digantikan.terjadwal || k.digantikan.terlaksana ? [["Dikerjakan pengganti", `${n(k.digantikan.terlaksana)} dari ${n(k.digantikan.terjadwal)}, tidak masuk angka di atas`] as [string, string]] : [])]} />
            {k.perkiraan && <p className="fi-small fi-muted" style={{ margin: "4px 0 0" }}>Kunjungan terjadwal sebagian masih perkiraan: rute hariannya belum tercatat, jadi dipakai JKS sekarang.</p>}
        </>
    );
}

function RincianKinerja({ b }: { b: BarisKinerja }) {
    const [load, ulang] = useLoad(useCallback(async (): Promise<Load<Rincian>> => {
        const r = await ambilJson(`/api/form-kontrol/kinerja?${new URLSearchParams({ salesCode: b.salesCode })}`);
        return r.status === 200 && Array.isArray(r.data?.temuan) ? { status: "siap", data: r.data as unknown as Rincian } : { status: "galat", error: sebabGagal(r.status) };
    }, [b.salesCode]));
    const [putus, setPutus] = useState<{ f: BarisFrekuensi; putusan: "disetujui" | "ditolak"; catatan: string } | null>(null);
    const [semua, setSemua] = useState(false);
    const [tugas, setTugas] = useState<{ temuan: Temuan | null } | null>(null), [muat, setMuat] = useState(0);
    const tanpaIzin = useIzinFk("submit");
    if (!load.data) return load.status === "galat" ? <ErrorState title="Rincian gagal dimuat" message={load.error} onRetry={ulang} /> : <Skeleton rows={4} label={`Memuat rincian ${b.salesName}`} />;
    const d = load.data, u = b.perubahan, kurang = putus?.putusan === "ditolak" && putus.catatan.trim().length < 5 ? "Tulis alasan penolakan (minimal 5 huruf)" : undefined;
    return (
        <div className="grid gap-4" style={{ padding: "8px 0" }}>
            <div className="grid gap-1">{b.diagnosis ? <p style={{ margin: 0 }}><b>Dugaan awal:</b> {b.diagnosis.hipotesis}</p> : <p className="fi-small fi-muted" style={{ margin: 0 }}>Target Value, AO, atau EC belum lengkap, jadi kombinasinya belum dapat dinilai. Bukti di bawah tetap bisa dipakai.</p>}
                <KeyValues items={[...KPI.map((k): [string, string] => [`${NAMA[k]} terhadap target`, b.target[k] === null ? `${nilai(k, b.nyata[k])}, target belum diisi` : `${nilai(k, b.nyata[k])} dari ${nilai(k, b.target[k]!)}${b.targetJks ? " (target JKS)" : ""}`]), ...barisPerkiraan(proyeksi(b.nyata.value, b.target.value, b.hari, "sales"))]} />
                {u && <MessageStrip tone="info" title={`Penugasan berubah, terakhir ${tanggalPendek(u.sejak)}.`}>{u.toko[0] !== u.toko[1] && `Toko di rute dari ${u.toko[0]} menjadi ${u.toko[1]}. `}{Math.abs(u.target[0] - u.target[1]) >= 1 && `Target JKS dari ${rupiah(u.target[0])} menjadi ${rupiah(u.target[1])}. `}Target sebulan memakai angka terakhir, tidak dibagi per tanggal.</MessageStrip>}</div>
            <div><h3 className="fi-title-3" style={{ margin: "0 0 4px" }}>Kunjungan</h3>
                {b.kunjungan ? <CorongKunjungan k={b.kunjungan} /> : <p className="fi-small fi-muted" style={{ margin: 0 }}>Belum ada check-in bulan ini, jadi rasio kunjungan belum dihitung.</p>}</div>
            <div><h3 className="fi-title-3" style={{ margin: "0 0 4px" }}>Kenapa omzet berubah</h3><UraianOmzet cari={new URLSearchParams({ salesCode: b.salesCode }).toString()} nama={b.salesName} /></div>
            <div><h3 className="fi-title-3" style={{ margin: "0 0 4px" }}>Yang perlu diperiksa</h3>
                {d.temuan.length === 0 ? <p className="fi-small fi-muted" style={{ margin: 0 }}>Tidak ada tanda yang perlu diperiksa dari data bulan ini.</p>
                    : <ul aria-label={`Bukti ${b.salesName}`} className="grid gap-2" style={{ margin: 0, paddingLeft: 18 }}>{d.temuan.map((t) => <li key={t.kode}><b>{t.judul}.</b> {t.isi} {t.tindakan} {t.kode !== "data" && <Button variant="tertiary" disabled={Boolean(tanpaIzin)} disabledReason={tanpaIzin} aria-label={`Buat tindakan dari ${t.judul}`} onClick={() => setTugas({ temuan: t })}>Buat tindakan</Button>}</li>)}</ul>}</div>
            {d.temuan.length > 0 && <SuperAi label="Bantu urutkan dengan SuPer AI" minta={{ jenis: "diagnosis", salesCode: b.salesCode }} />}
            <div><h3 className="fi-title-3" style={{ margin: "0 0 4px" }}>Tugas dan pendampingan</h3>
                <DaftarTindakan salesCode={b.salesCode} tanpaIzin={tanpaIzin} muat={muat} kosong="Buat dari temuan di atas, atau tulis sendiri." />
                <Button disabled={Boolean(tanpaIzin)} disabledReason={tanpaIzin} onClick={() => setTugas({ temuan: null })}>Tulis tugas lain</Button></div>
            {tugas && <BuatTindakan salesCode={b.salesCode} salesName={b.salesName} temuan={tugas.temuan} onTutup={() => setTugas(null)} onSimpan={() => { setTugas(null); setMuat((n) => n + 1); }} />}
            {d.tokoPerhatian.length > 0 && <div><h3 className="fi-title-3" style={{ margin: "0 0 4px" }}>Toko untuk dikunjungi lebih dulu</h3>
                <ul style={{ margin: 0, paddingLeft: 18 }}>{d.tokoPerhatian.map((t) => <li key={t.custCode}>{t.custName}: {t.sebab}</li>)}</ul></div>}
            <div><h3 className="fi-title-3" style={{ margin: "0 0 4px" }}>Usulan frekuensi kunjungan</h3>
                {d.frekuensi.length === 0 ? <p className="fi-small fi-muted" style={{ margin: 0 }}>Belum ada usulan. Perlu sedikitnya empat pembelian dalam 6 bulan per toko.</p> : <>
                    <p className="fi-small fi-muted" style={{ margin: 0 }}>Persetujuan mencatat keputusan Anda. Admin mengubah jadwalnya di Kontrol JKS, lalu dampaknya ditinjau sesudah satu putaran di tab Analisis Tim.</p>
                    <ul aria-label={`Usulan frekuensi ${b.salesName}`} style={{ listStyle: "none", margin: 0, padding: 0 }}>{d.frekuensi.slice(0, semua ? undefined : 8).map((f) => (
                        <li key={`${f.custCode}|${f.principle}`} className="flex flex-wrap items-center justify-between gap-2" style={{ borderTop: "1px solid var(--line)", padding: "10px 0" }}>
                            <div className="min-w-0" style={{ flex: "1 1 16rem" }}><b style={{ overflowWrap: "anywhere" }}>{f.custName}</b><span className="fi-small" style={{ display: "block" }}>{f.kalimat} {f.jenis !== "evaluasi" && `Usul ${f.sekarang}x menjadi ${f.usulan}x sebulan.`}</span></div>
                            {f.putusan ? <StatusBadge tone={f.putusan === "disetujui" ? "pos" : "neu"}>{f.putusan === "disetujui" ? "Disetujui" : "Ditolak"}</StatusBadge> : f.jenis === "evaluasi" ? <StatusBadge tone="neu">Tinjau sesudah nota lunas</StatusBadge>
                                : <span className="flex gap-2"><Button disabled={Boolean(tanpaIzin)} disabledReason={tanpaIzin} aria-label={`Setujui frekuensi ${f.custName}`} onClick={() => setPutus({ f, putusan: "disetujui", catatan: "" })}>Setujui</Button>
                                    <Button variant="tertiary" disabled={Boolean(tanpaIzin)} disabledReason={tanpaIzin} aria-label={`Tolak frekuensi ${f.custName}`} onClick={() => setPutus({ f, putusan: "ditolak", catatan: "" })}>Tolak</Button></span>}
                        </li>))}</ul>
                    {d.frekuensi.length > 8 && <Button variant="tertiary" aria-expanded={semua} onClick={() => setSemua((v) => !v)}>{semua ? "Ringkas" : `Lihat ${d.frekuensi.length - 8} usulan lain`}</Button>}</>}</div>
            <ConfirmDialog open={putus !== null} onClose={() => setPutus(null)} title={putus?.putusan === "ditolak" ? "Tolak usulan frekuensi" : "Setujui usulan frekuensi"}
                description={putus ? `${putus.f.custName}: ${putus.f.sekarang}x menjadi ${putus.f.usulan}x sebulan. ${putus.f.kalimat}` : ""} confirmLabel={putus?.putusan === "ditolak" ? "Tolak" : "Setujui"} confirmDisabled={kurang}
                onConfirm={async () => { if (!putus || kurang) return; await kirimFk("/api/form-kontrol/kinerja", { salesCode: b.salesCode, custCode: putus.f.custCode, principle: putus.f.principle, putusan: putus.putusan, catatan: putus.catatan }); setPutus(null); ulang(); }}>
                {putus && <FormField label="Catatan" required={putus.putusan === "ditolak"}>{(a) => <input {...a} className="fi-input" maxLength={300} value={putus.catatan} onChange={(e) => setPutus({ ...putus, catatan: e.target.value })} />}</FormField>}
            </ConfirmDialog>
        </div>
    );
}

type DataKalender = { rows: (UbahanKalender & { id: number })[]; bolehUbah: boolean };
function Kalender({ principal, sesudah }: { principal: string[]; sesudah: () => void }) {
    const [load, ulang] = useLoad(useCallback(async (): Promise<Load<DataKalender>> => {
        const r = await ambilJson("/api/form-kontrol/kalender");
        return r.status === 200 && Array.isArray(r.data?.rows) ? { status: "siap", data: r.data as unknown as DataKalender } : { status: "galat", error: sebabGagal(r.status) };
    }, []));
    const [x, setX] = useState<{ tanggal: string; principle: string; kerja: boolean; keterangan: string } | null>(null);
    const kurang = !x ? undefined : !x.tanggal ? "Isi tanggal" : x.keterangan.trim().length < 3 ? "Isi keterangan" : undefined;
    return (
        <Section id="kalender" title="Kalender kerja" subtitle="Senin sampai Sabtu, dikurangi libur nasional" actions={load.data?.bolehUbah && <Button onClick={() => setX({ tanggal: "", principle: "", kerja: false, keterangan: "" })}>Ubah tanggal</Button>}>
            <div className="fi-sect-in">
            {!load.data ? load.status === "galat" ? <ErrorState title="Kalender gagal dimuat" message={load.error} onRetry={ulang} /> : <Skeleton rows={2} label="Memuat kalender" />
                : load.data.rows.length === 0 ? <EmptyState title="Belum ada tanggal yang diubah" /> : (
                    <ul aria-label="Tanggal yang diubah" style={{ listStyle: "none", margin: 0, padding: 0 }}>{[...load.data.rows].reverse().map((r) => (
                        <li key={r.id} className="flex flex-wrap items-center justify-between gap-2" style={{ borderTop: "1px solid var(--line)", padding: "8px 0" }}><span><b>{tanggalPendek(r.tanggal)}</b> {r.keterangan}<span className="fi-codes">{r.principle || "Semua tim"}</span></span>
                            <StatusBadge tone={r.kerja ? "info" : "neu"}>{r.kerja ? "Hari kerja" : "Libur"}</StatusBadge></li>))}</ul>)}
            <ConfirmDialog open={x !== null} onClose={() => setX(null)} title="Ubah tanggal kerja" description="Perubahan terbaru yang berlaku. Hitungan insentif tidak ikut berubah." confirmLabel="Simpan" confirmDisabled={kurang}
                onConfirm={async () => { if (!x || kurang) return; await kirimFk("/api/form-kontrol/kalender", { ...x }); setX(null); ulang(); sesudah(); }}>
                {x && <div className="grid gap-3">
                    <FormField label="Tanggal" required>{(a) => <input {...a} type="date" className="fi-input" value={x.tanggal} onChange={(e) => setX({ ...x, tanggal: e.target.value })} />}</FormField>
                    <FormField label="Berlaku sebagai" required>{(a) => <select {...a} className="fi-input" value={x.kerja ? "kerja" : "libur"} onChange={(e) => setX({ ...x, kerja: e.target.value === "kerja" })}><option value="libur">Libur</option><option value="kerja">Hari kerja</option></select>}</FormField>
                    <FormField label="Tim">{(a) => <select {...a} className="fi-input" value={x.principle} onChange={(e) => setX({ ...x, principle: e.target.value })}><option value="">Semua tim</option>{principal.map((p) => <option key={p}>{p}</option>)}</select>}</FormField>
                    <FormField label="Keterangan" required>{(a) => <input {...a} className="fi-input" maxLength={120} value={x.keterangan} onChange={(e) => setX({ ...x, keterangan: e.target.value })} />}</FormField>
                </div>}
            </ConfirmDialog>
            </div>
        </Section>
    );
}

export default function TabKinerja() {
    const [load, ulang] = useLoad(useCallback(async (): Promise<Load<Kinerja>> => {
        const r = await ambilJson("/api/form-kontrol/kinerja");
        return r.status === 200 && Array.isArray(r.data?.baris) ? { status: "siap", data: r.data as unknown as Kinerja } : { status: "galat", error: sebabGagal(r.status) };
    }, []));
    const [principle, setPrinciple] = useState("");
    const [urut, setUrut] = useState<{ key: string; dir: "asc" | "desc" }>({ key: "value", dir: "asc" });
    const d = load.data, principal = useMemo(() => [...new Set((d?.baris ?? []).map((b) => b.principle).filter(Boolean))].sort(), [d]);
    // Laju terendah dulu; yang belum bertarget di akhir, bukan dianggap nol.
    const rows = useMemo(() => (d?.baris ?? []).filter((b) => !principle || b.principle === principle).sort((a, z) => {
        const k = urut.key as Kpi, s = urut.dir === "asc" ? 1 : -1;
        if (urut.key === "nama") return a.salesName.localeCompare(z.salesName, "id") * s;
        return a.laju[k] === null || z.laju[k] === null ? Number(a.laju[k] === null) - Number(z.laju[k] === null) || z.nyata[k] - a.nyata[k] : (a.laju[k]! - z.laju[k]!) * s;
    }), [d, principle, urut]);
    const dariJks = rows.filter((b) => b.targetJks).length;
    const tanpaTarget = rows.filter((b) => b.target.value === null).length;
    return (
        <>
            <Section id="kinerja" title="Kinerja Sales" subtitle={d ? `Faktur sampai ${tanggalPendek(d.sampai)}, hari kerja ${d.hari.lewat} dari ${d.hari.total}` : undefined}>
                <div className="fi-sect-in">
                <p className="fi-small fi-muted" style={{ margin: 0 }}>Laju 100% berarti pencapaian sebanding dengan hari kerja yang sudah lewat. </p>
                <details><summary className="fi-small">Arti Value, AO, dan EC</summary><KeyValues align="start" items={[["Value", DEFINISI_KPI.value], ["AO", DEFINISI_KPI.ao], ["EC", DEFINISI_KPI.ec]]} /><Link href="/kamus-kpi">Buka Kamus KPI</Link></details>
                {d && tanpaTarget > 0 && <MessageStrip tone="warn" title={`${tanpaTarget} dari ${rows.length} Sales belum punya target bulan ini.`}>Pencapaiannya tetap tampil, statusnya belum dapat dinilai.</MessageStrip>}
                {d && dariJks > 0 && <MessageStrip tone="info" title={`${dariJks} dari ${rows.length} Sales memakai target JKS.`}>Target resmi bulan ini belum diunggah, jadi target Value dihitung dari jumlah target toko di JKS. AO dan EC belum bertarget.</MessageStrip>}
                {d && d.fakturTanpaRincian > 0 && <MessageStrip tone="info">{d.fakturTanpaRincian} faktur bulan ini belum punya rincian barang, jadi belum masuk hitungan.</MessageStrip>}
                {principal.length > 1 && <div className="fi-formgrid"><FormField label="Principal">{(a) => <select {...a} className="fi-input" value={principle} onChange={(e) => setPrinciple(e.target.value)}><option value="">Semua principal</option>{principal.map((p) => <option key={p}>{p}</option>)}</select>}</FormField></div>}
                </div>
                <ResponsiveTable<BarisKinerja> title="Sales" count={rows.length} rows={rows} rowKey={(b) => b.salesCode} status={load.status} error={load.error} onRetry={ulang}
                    sort={urut} onSortChange={(key) => setUrut((u) => ({ key, dir: u.key === key && u.dir === "asc" ? "desc" : "asc" }))}
                    empty={{ title: "Belum ada data bulan ini", message: "Angka muncul sesudah faktur bulan ini selesai dihitung pada malam hari." }}
                    columns={[
                        { key: "nama", header: "Sales", sortable: true, cell: (b) => <><b>{b.salesName}</b><span className="fi-codes">{b.salesCode} · {b.principle}</span></> },
                        ...KPI.map((k) => ({ key: k as string, header: NAMA[k], align: "end" as const, sortable: true, cell: (b: BarisKinerja) => <SelKpi b={b} k={k} /> })),
                        { key: "dugaan", header: "Dugaan awal", secondary: true, cell: (b) => b.diagnosis?.hipotesis ?? "Belum dapat dinilai" },
                    ]}
                    mobileItem={(b) => <ListItem doc={b.salesName} amount={rupiah(b.nyata.value)} title={`${b.principle}, AO ${b.nyata.ao}, EC ${b.nyata.ec}`} meta={b.diagnosis?.hipotesis ?? ""} badge={<StatusBadge tone={NADA[b.status.value]}>{b.laju.value === null ? LABEL_STATUS.belum : `${b.laju.value.toLocaleString("id-ID")}% laju`}</StatusBadge>} />}
                    rincian={{ isi: (b) => <RincianKinerja b={b} />, nama: (b) => b.salesName }} />
            </Section>
            <Kalender principal={principal} sesudah={ulang} />
        </>
    );
}
