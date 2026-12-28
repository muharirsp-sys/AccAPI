/*
 * Tujuan: Tab Kinerja Sales (owner 22 Des 2026; Q1163–Q1169): Value, AO, EC terhadap laju hari kerja, hipotesis delapan kombinasi beserta buktinya, corong
 *   kunjungan, perubahan penugasan, perkiraan akhir bulan, penyebab omzet berubah, tindakan dari temuan (P1.4), usulan frekuensi untuk diputus SPV, dan kalender kerja.
 *   Alat bantu pembinaan, bukan penilaian dan bukan hitungan insentif.
 * Caller: ../FormKontrol.tsx. Dependensi: /api/form-kontrol/{kinerja,kalender}, lib/{kpi-sales,analisis-sales}, components/fiori, ../{lapangan,Analisis,Tindakan}.
 * Main Functions: TabKinerja. Side Effects: GET + POST putusan frekuensi, tindakan, dan ubahan kalender.
 */
"use client";

import { useCallback, useMemo, useState } from "react";
import { Button, DaftarNilai, EmptyState, ErrorState, KeyValues, ListItem, MessageStrip, Nama, ResponsiveTable, Section, Skeleton, StatusBadge, type Tone } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad, type Load } from "@/components/fiori/interactive";
import Link from "next/link";
import { DEFINISI_KPI, LABEL_STATUS, kunjunganJualan, rasioKunjungan, teksSampai, type Kpi, type Kunjungan, type Status, type Temuan } from "@/lib/kpi-sales";
import type { BarisFrekuensi, BarisKinerja, Kinerja, Rincian } from "@/lib/kpi-sales-db";
import type { UbahanKalender } from "@/lib/kalender-kerja";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { rupiahBulat as rupiah } from "@/lib/promo-ui";
import { useIzinFk } from "../shared";
import { ambilJson, kirimFk, sebabGagal } from "../lapangan";
import { SuperAi } from "../SuperAi";
import { Bagian, barisPerkiraan, UraianOmzet } from "../Analisis";
import { BuatTindakan, DaftarTindakan } from "../Tindakan";
import { proyeksi } from "@/lib/analisis-sales";
import { namaSaja } from "@/lib/nama";

const NADA: Record<Status, Tone> = { sesuai: "pos", perhatian: "warn", tertinggal: "neg", belum: "neu" };
const NAMA: Record<Kpi, string> = { value: "Value", ao: "AO", ec: "EC" };
const KPI = ["value", "ao", "ec"] as const;
const persen = (n: number | null) => (n === null ? "belum ada data" : `${n.toLocaleString("id-ID")}%`);
const teksLaju = (l: number | null) => (l === null ? LABEL_STATUS.belum : `Pencapaian ${l.toLocaleString("id-ID")}%`);
const nilai = (k: Kpi, n: number) => (k === "value" ? rupiah(n) : n.toLocaleString("id-ID"));

function SelKpi({ b, k }: { b: BarisKinerja; k: Kpi }) {
    return <div className="grid justify-items-end gap-1"><span className="fi-tnum">{nilai(k, b.nyata[k])}</span>
        <StatusBadge tone={NADA[b.status[k]]}>{teksLaju(b.laju[k])}</StatusBadge></div>;
}

/** Corong kunjungan per tahap (Q1165): yang dilaporkan, yang ditemukan, dan yang menjadi faktur tidak dilebur. */
function CorongKunjungan({ k }: { k: Kunjungan }) {
    const r = rasioKunjungan(k), n = (x: number) => x.toLocaleString("id-ID");
    return (
        <>
            <KeyValues items={[["Kunjungan terlaksana", `${n(k.terlaksana)} dari ${n(k.terjadwal)} (${persen(r.cakupan)})`], ["Di luar jadwal", n(k.luarJadwal)], ...(k.cekOutlet ? [["Cek outlet, bukan jualan", n(k.cekOutlet)] as [string, string]] : []),
                ["Kunjungan jadi order", `${n(k.menghasilkanOrder)} dari ${n(kunjunganJualan(k))} (${persen(r.konversi)})`], ["Order tercatat di sistem", `${n(k.ditemukan)} dari ${n(k.menghasilkanOrder)}`], ["Order jadi faktur", `${n(k.difakturkan)} dari ${n(k.menghasilkanOrder)} (${persen(r.orderKeFaktur)})`],
                ["Transaksi tanpa kunjungan", n(k.tanpaKunjungan)], ...(k.digantikan.terjadwal || k.digantikan.terlaksana ? [["Dikerjakan pengganti", `${n(k.digantikan.terlaksana)} dari ${n(k.digantikan.terjadwal)}, tidak masuk angka di atas`] as [string, string]] : [])]} />
            {k.perkiraan && <p className="fi-small fi-muted" style={{ margin: "4px 0 0" }}>Jumlah terjadwal sebagian masih perkiraan dari JKS sekarang.</p>}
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
            <Bagian judul="Pencapaian">{!b.diagnosis && <p className="fi-small fi-muted" style={{ margin: 0 }}>Dugaan awal muncul sesudah target Value, AO, dan EC lengkap.</p>}
                <KeyValues items={[...KPI.map((k): [string, string] => [NAMA[k], b.target[k] === null ? `${nilai(k, b.nyata[k])}, belum ada target` : `${nilai(k, b.nyata[k])} dari ${nilai(k, b.target[k]!)}${b.targetJks ? " (target JKS)" : ""}`]), ...barisPerkiraan(proyeksi(b.nyataTuntas.value, b.target.value, b.hari, "sales", undefined, b.nyata.value))]} />
                {u && <MessageStrip tone="info" title={`Rute atau target berubah, terakhir ${tanggalPendek(u.sejak)}.`}>{u.toko[0] !== u.toko[1] && `Toko di rute dari ${u.toko[0]} menjadi ${u.toko[1]}. `}{Math.abs(u.target[0] - u.target[1]) >= 1 && `Target JKS dari ${rupiah(u.target[0])} menjadi ${rupiah(u.target[1])}. `}Target sebulan memakai angka terakhir.</MessageStrip>}</Bagian>
            <Bagian judul="Kunjungan">
                {b.kunjungan ? <CorongKunjungan k={b.kunjungan} /> : <p className="fi-small fi-muted" style={{ margin: 0 }}>Belum ada check-in bulan ini.</p>}</Bagian>
            <Bagian judul="Kenapa omzet berubah"><UraianOmzet cari={new URLSearchParams({ salesCode: b.salesCode }).toString()} nama={b.salesName} /></Bagian>
            <Bagian judul="Yang perlu diperiksa">
                {d.temuan.length === 0 ? <p className="fi-small fi-muted" style={{ margin: 0 }}>Tidak ada tanda yang perlu diperiksa dari data bulan ini.</p>
                    : <ul aria-label={`Bukti ${b.salesName}`} className="fi-dn">{d.temuan.map((t) => <li key={t.kode} className="fi-dn-aksi"><div><b>{t.judul}</b><span>{t.isi}</span><span className="fi-small fi-muted">{t.tindakan}</span></div>{t.kode !== "data" && <Button disabled={Boolean(tanpaIzin)} disabledReason={tanpaIzin} aria-label={`Buat tindakan dari ${t.judul}`} onClick={() => setTugas({ temuan: t })}>Buat tindakan</Button>}</li>)}</ul>}
                {d.temuan.length > 0 && <SuperAi label="Bantu urutkan dengan SuPer AI" minta={{ jenis: "diagnosis", salesCode: b.salesCode }} />}</Bagian>
            <Bagian judul="Tugas dan pendampingan">
                <DaftarTindakan salesCode={b.salesCode} tanpaIzin={tanpaIzin} muat={muat} kosong="Buat dari temuan di atas, atau tulis sendiri." />
                <Button disabled={Boolean(tanpaIzin)} disabledReason={tanpaIzin} onClick={() => setTugas({ temuan: null })}>Tulis tugas lain</Button></Bagian>
            {tugas && <BuatTindakan salesCode={b.salesCode} salesName={b.salesName} temuan={tugas.temuan} onTutup={() => setTugas(null)} onSimpan={() => { setTugas(null); setMuat((n) => n + 1); }} />}
            {d.tokoPerhatian.length > 0 && <Bagian judul="Toko untuk dikunjungi lebih dulu"><DaftarNilai label="Toko untuk dikunjungi lebih dulu" items={d.tokoPerhatian.map((t) => ({ key: t.custCode, nama: t.custName, ket: t.sebab }))} /></Bagian>}
            <Bagian judul="Usulan frekuensi kunjungan">
                {d.frekuensi.length === 0 ? <p className="fi-small fi-muted" style={{ margin: 0 }}>Belum ada usulan. Perlu sedikitnya empat pembelian dalam 6 bulan per toko.</p> : <>
                    <p className="fi-small fi-muted" style={{ margin: 0 }}>Usulan yang disetujui diubah Admin di Kontrol JKS, lalu dinilai 28 hari kemudian di tab Analisis Tim.</p>
                    <ul aria-label={`Usulan frekuensi ${b.salesName}`} className="fi-dn">{d.frekuensi.slice(0, semua ? undefined : 8).map((f) => (
                        <li key={`${f.custCode}|${f.principle}`} className="fi-dn-aksi">
                            <div><b><Nama>{f.custName}</Nama></b>{f.jenis !== "evaluasi" && <span>{f.sekarang}x jadi {f.usulan}x sebulan</span>}<span className="fi-small fi-muted">{f.kalimat}</span></div>
                            {f.putusan ? <StatusBadge tone={f.putusan === "disetujui" ? "pos" : "neu"}>{f.putusan === "disetujui" ? "Disetujui" : "Ditolak"}</StatusBadge> : f.jenis === "evaluasi" ? <StatusBadge tone="neu">Tinjau sesudah nota lunas</StatusBadge>
                                : <span className="flex gap-2"><Button disabled={Boolean(tanpaIzin)} disabledReason={tanpaIzin} aria-label={`Setujui frekuensi ${f.custName}`} onClick={() => setPutus({ f, putusan: "disetujui", catatan: "" })}>Setujui</Button>
                                    <Button variant="tertiary" disabled={Boolean(tanpaIzin)} disabledReason={tanpaIzin} aria-label={`Tolak frekuensi ${f.custName}`} onClick={() => setPutus({ f, putusan: "ditolak", catatan: "" })}>Tolak</Button></span>}
                        </li>))}</ul>
                    {d.frekuensi.length > 8 && <Button variant="tertiary" aria-expanded={semua} onClick={() => setSemua((v) => !v)}>{semua ? "Ringkas" : `Lihat ${d.frekuensi.length - 8} usulan lain`}</Button>}</>}</Bagian>
            <ConfirmDialog open={putus !== null} onClose={() => setPutus(null)} title={putus?.putusan === "ditolak" ? "Tolak usulan frekuensi" : "Setujui usulan frekuensi"}
                description={putus ? `${namaSaja(putus.f.custName)}: ${putus.f.sekarang}x menjadi ${putus.f.usulan}x sebulan. ${putus.f.kalimat}` : ""} confirmLabel={putus?.putusan === "ditolak" ? "Tolak" : "Setujui"} confirmDisabled={kurang}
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
            <Section id="kinerja" title="Kinerja Sales" subtitle={d ? teksSampai(d, tanggalPendek) : undefined}>
                <div className="fi-sect-in">
                                <details><summary>Arti Pencapaian, Value, AO, dan EC</summary><KeyValues align="start" items={[["Pencapaian", "Hasil dibanding target sampai kemarin, menurut hari kerja yang sudah lewat. 100% berarti sesuai target."], ["Value", DEFINISI_KPI.value], ["AO", DEFINISI_KPI.ao], ["EC", DEFINISI_KPI.ec]]} /><Link href="/kamus-kpi">Buka Kamus KPI</Link></details>
                {d && tanpaTarget > 0 && <MessageStrip tone="warn" title={`${tanpaTarget} dari ${rows.length} Sales belum punya target bulan ini.`}>Statusnya belum dapat dinilai.</MessageStrip>}
                {d && dariJks > 0 && <MessageStrip tone="info" title={`${dariJks} dari ${rows.length} Sales memakai target JKS.`}>Target resmi bulan ini belum diunggah; AO dan EC belum bertarget.</MessageStrip>}
                {d && d.fakturTanpaRincian > 0 && <MessageStrip tone="info" title={`${d.fakturTanpaRincian.toLocaleString("id-ID")} faktur bulan ini belum dihitung.`}>Rincian barangnya sedang diambil dari Accurate.</MessageStrip>}
                {principal.length > 1 && <div className="fi-formgrid"><FormField label="Principal">{(a) => <select {...a} className="fi-input" value={principle} onChange={(e) => setPrinciple(e.target.value)}><option value="">Semua principal</option>{principal.map((p) => <option key={p}>{p}</option>)}</select>}</FormField></div>}
                </div>
                <ResponsiveTable<BarisKinerja> title="Sales" count={rows.length} rows={rows} rowKey={(b) => b.salesCode} status={load.status} error={load.error} onRetry={ulang}
                    sort={urut} onSortChange={(key) => setUrut((u) => ({ key, dir: u.key === key && u.dir === "asc" ? "desc" : "asc" }))}
                    empty={{ title: "Belum ada data bulan ini", message: "Angka muncul beberapa menit sesudah faktur pertama bulan ini masuk." }}
                    columns={[
                        { key: "nama", header: "Sales", sortable: true, cell: (b) => <><b><Nama tanpaKode>{b.salesName}</Nama></b><span className="fi-codes">{b.salesCode} · {b.principle}</span></> },
                        ...KPI.map((k) => ({ key: k as string, header: NAMA[k], align: "end" as const, sortable: true, cell: (b: BarisKinerja) => <SelKpi b={b} k={k} /> })),
                        { key: "dugaan", header: "Dugaan awal", secondary: true, cell: (b) => b.diagnosis?.hipotesis ?? "Belum dapat dinilai" },
                    ]}
                    mobileItem={(b) => <ListItem nama={b.salesName} amount={rupiah(b.nyata.value)} title={b.diagnosis ? `Dugaan awal: ${b.diagnosis.hipotesis}` : undefined} meta={`${b.principle} · AO ${nilai("ao", b.nyata.ao)} · EC ${nilai("ec", b.nyata.ec)}`} badge={<StatusBadge tone={NADA[b.status.value]}>{teksLaju(b.laju.value)}</StatusBadge>} />}
                    rincian={{ isi: (b) => <RincianKinerja b={b} />, nama: (b) => b.salesName }} />
            </Section>
            <Kalender principal={principal} sesudah={ulang} />
        </>
    );
}
