/*
 * Tujuan: Pusat Pemulihan (owner 23 Des 2026; Q959–Q979, Q1096–Q1100, Q1142–Q1145). Untuk semua akun: gangguan yang berjalan, cara kerja penggantinya, dan
 *   formulir F01–F20 kosong. Pemegang izin pemulihan: cetak bernomor, catat isi, periksa terhadap catatan yang sudah ada, kelola gangguan resmi.
 * Caller: ./page.tsx. Dependensi: GET/POST /api/pemulihan, /api/pemulihan/foto, lib/pemulihan/{aturan,formulir,formulir-pdf}, components/fiori.
 * Main Functions: Pemulihan (default). Side Effects: HTTP; unduhan PDF dibuat di peramban. Tidak menulis Accurate.
 */
"use client";

import { useCallback, useState } from "react";
import { Button, EmptyState, ErrorState, KeyValues, MessageStrip, Section, Skeleton, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad, type Load } from "@/components/fiori/interactive";
import { JENIS_GANGGUAN, JUMLAH_CETAK_MAKS, LANGKAH_PEMULIHAN, STATUS_DOKUMEN, bolehKe, formulirUntuk, galatTutup, judulFormulir, labelGangguan, unitSah, type StatusDokumen } from "@/lib/pemulihan/aturan";
import { FORMULIR } from "@/lib/pemulihan/formulir";
import type { Lembar } from "@/lib/pemulihan/formulir-pdf";
import type { BarisDokumen, BarisInsiden, Kandidat } from "@/lib/pemulihan/db";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { hariIniWita, waktuWita } from "@/lib/tampil";
import { ambilJson, kirimFk, sebabGagal } from "../form-kontrol/lapangan";

type Izin = { isi: boolean; periksa: boolean; kelola: boolean };
type Data = { insiden: BarisInsiden[]; dokumen: BarisDokumen[]; izin: Izin; jks: boolean; saya: string };
type RuteJks = { salesCode: string; salesName: string; principle: string; toko: { kode: string; nama: string }[] };

async function unduh(lembar: Lembar[], nama: string, sampul = false) {
    const { formulirPdf } = await import("@/lib/pemulihan/formulir-pdf");
    const bytes = await formulirPdf(lembar, { sampul });
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: nama });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
/** Nilai input datetime-local dianggap jam WITA, apa pun zona perangkatnya. */
const keIso = (v: string) => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) ? new Date(`${v}:00+08:00`).toISOString() : "");
const keInput = (iso: string | null) => (iso ? new Date(Date.parse(iso) + 8 * 3_600_000).toISOString().slice(0, 16) : "");
const KOSONG_CETAK = { formulir: "F02", unit: "", jumlah: "10", pemegang: "" };
const LI = { borderTop: "1px solid var(--line)", padding: "12px 0" } as const, UL = { listStyle: "none", margin: 0, padding: 0 } as const;

export default function Pemulihan({ dari }: { dari: string | null }) {
    const [load, ulang] = useLoad(useCallback(async (): Promise<Load<Data>> => {
        const r = await ambilJson("/api/pemulihan");
        return r.status === 200 && Array.isArray(r.data?.insiden) ? { status: "siap", data: r.data as unknown as Data } : { status: "galat", error: sebabGagal(r.status) };
    }, []));
    const d = load.data, izin = d?.izin, cocok = formulirUntuk(dari);
    const [galat, setGalat] = useState("");
    const jalankan = async (f: () => Promise<void>) => { setGalat(""); try { await f(); } catch (e) { setGalat(e instanceof Error ? e.message : "Gagal. Coba lagi."); } };
    const berjalan = d?.insiden.filter((i) => !i.pulih) ?? [];

    return (
        <div className="fi-page">
            <header className="fi-page-head">
                <div className="fi-page-bar"><h1>Cara manual dan pemulihan</h1>
                    <Button variant="primary" onClick={() => void jalankan(() => unduh(FORMULIR.map((f) => ({ kode: f.kode })), "paket-formulir-manual.pdf", true))}>Unduh paket lengkap</Button></div>
                <p>Pekerjaan tetap jalan saat sistem terganggu. Cetak paketnya sebelum gangguan dan simpan di tiap bagian.</p>
            </header>
            {galat && <MessageStrip tone="neg" title="Belum berhasil." onClose={() => setGalat("")}>{galat}</MessageStrip>}
            {berjalan.map((i) => <MessageStrip key={i.id} tone="warn" title={`${labelGangguan(i.jenis)} sejak ${waktuWita(i.mulai)}.`}>{JENIS_GANGGUAN[i.jenis as keyof typeof JENIS_GANGGUAN]?.cara} {i.keterangan}</MessageStrip>)}

            {/* Pekerjaan petugas di atas; daftar formulir di bawahnya. */}
            {!d ? (load.status === "galat" ? <ErrorState title="Data pemulihan gagal dimuat" message={load.error} onRetry={ulang} /> : <Skeleton rows={3} label="Memuat data pemulihan" />)
                : izin && (izin.isi || izin.periksa || izin.kelola) && <>
                    <Gangguan d={d} izin={izin} ulang={ulang} />
                    <Dokumen d={d} izin={izin} ulang={ulang} jalankan={jalankan} />
                </>}
            <Section id="formulir" title="Formulir kosong" subtitle={cocok.length > 0 ? "Yang cocok dengan halaman terakhir Anda ada di atas" : `${FORMULIR.length} formulir`}>
                <div className="fi-sect-in">
                    <ul aria-label="Formulir manual" style={UL}>{[...FORMULIR].sort((a, b) => Number(cocok.includes(b.kode)) - Number(cocok.includes(a.kode))).map((f) => (
                        <li key={f.kode} className="flex flex-wrap items-center justify-between gap-2" style={LI}>
                            <div className="min-w-0"><b>{f.kode} {f.judul}</b>{cocok.includes(f.kode) && <> <StatusBadge tone="info">Cocok</StatusBadge></>}<span className="fi-codes">{f.pemilik}</span></div>
                            <Button variant="tertiary" onClick={() => void jalankan(() => unduh([{ kode: f.kode }], `${f.kode}.pdf`))} aria-label={`Unduh ${f.kode} ${f.judul}`}>Unduh</Button>
                        </li>))}</ul>
                </div>
            </Section>
            {d?.jks && <DaftarKunjungan jalankan={jalankan} />}
            <Section id="cara" title="Cara kerja saat gangguan">
                <div className="fi-sect-in"><KeyValues align="start" items={Object.values(JENIS_GANGGUAN).map((g) => [g.label, g.cara])} />
                    <p style={{ margin: "12px 0 4px" }}><b>Sesudah pulih</b></p>
                    <ol className="fi-small" style={{ margin: 0, paddingLeft: "1.2rem" }}>{LANGKAH_PEMULIHAN.map((l) => <li key={l}>{l}</li>)}</ol></div>
            </Section>
        </div>
    );
}

/** F01 terisi dari JKS (salinan kerja sebelum aktivitas pagi; Q964). */
function DaftarKunjungan({ jalankan }: { jalankan: (f: () => Promise<void>) => Promise<void> }) {
    const [tanggal, setTanggal] = useState(hariIniWita()), [cari, setCari] = useState(""), [info, setInfo] = useState(""), [sibuk, setSibuk] = useState(false);
    return (
        <Section id="jks" title="Daftar kunjungan siap cetak" subtitle="F01 terisi dari JKS">
            <div className="fi-sect-in grid gap-3">
                <div className="flex flex-wrap items-end gap-3">
                    <FormField label="Tanggal kunjungan">{(a) => <input {...a} type="date" className="fi-input" value={tanggal} onChange={(e) => setTanggal(e.target.value)} />}</FormField>
                    <FormField label="Sales atau principal">{(a) => <input {...a} className="fi-input" placeholder="Kosong = semua" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField>
                    <Button busy={sibuk} onClick={() => { setSibuk(true); setInfo(""); void jalankan(async () => {
                        const r = await ambilJson(`/api/pemulihan?jks=${tanggal}`);
                        if (r.status !== 200 || !Array.isArray(r.data?.rows)) throw Error(typeof r.data?.error === "string" ? r.data.error : sebabGagal(r.status));
                        const q = cari.trim().toLowerCase(), rows = (r.data.rows as RuteJks[]).filter((x) => `${x.salesCode} ${x.salesName} ${x.principle}`.toLowerCase().includes(q));
                        if (rows.length === 0) { setInfo("Tidak ada jadwal kunjungan yang cocok pada tanggal itu."); return; }
                        await unduh(rows.map((x) => ({ kode: "F01", kepala: { "Divisi dan nama PIC": x.principle, "Sales dan kode": `${x.salesName} (${x.salesCode})`, "Rute dan tanggal": tanggalPendek(tanggal) },
                            baris: x.toko.map((t) => [`${t.nama} (${t.kode})`, "", "", "JKS", ""]) })), `F01-${tanggal}.pdf`);
                        setInfo(`${rows.length} Sales, ${rows.reduce((n, x) => n + x.toko.length, 0)} toko.`);
                    }).finally(() => setSibuk(false)); }}>Unduh F01</Button>
                </div>
                {info && <p role="status" className="fi-small fi-muted" style={{ margin: 0 }}>{info}</p>}
            </div>
        </Section>
    );
}

function Gangguan({ d, izin, ulang }: { d: Data; izin: Izin; ulang: () => void }) {
    const [aksi, setAksi] = useState<{ jenis: "buka" } | { jenis: "pulih" | "tutup"; i: BarisInsiden } | null>(null);
    const [f, setF] = useState({ jenis: "accapi", jam: "", keterangan: "" });
    const buka = (a: typeof aksi) => { setF({ jenis: "accapi", jam: keInput(new Date().toISOString()), keterangan: "" }); setAksi(a); };
    const salah = aksi?.jenis !== "tutup" && !keIso(f.jam) ? "Isi jamnya" : aksi?.jenis === "buka" && f.keterangan.trim().length < 5 ? "Tulis apa yang terganggu" : aksi?.jenis === "tutup" && f.keterangan.trim().length < 10 ? "Tulis penyebab dan pencegahannya" : undefined;
    return (
        <Section id="gangguan" title="Gangguan resmi" subtitle="Order pada masa gangguan tidak langsung menjadi temuan" actions={izin.kelola && <Button onClick={() => buka({ jenis: "buka" })}>Catat gangguan</Button>}>
            <div className="fi-sect-in">
                {d.insiden.length === 0 ? <EmptyState title="Belum ada gangguan tercatat" /> : (
                    <ul aria-label="Gangguan resmi" style={UL}>{d.insiden.map((i) => {
                        const tahan = i.pulih ? galatTutup(i, { dokumen: i.dokumen - i.selesai, susulan: i.susulan }) : null;
                        return (
                            <li key={i.id} className="flex flex-wrap items-start justify-between gap-3" style={LI}>
                                <div className="min-w-0 grid gap-0.5" style={{ flex: "1 1 18rem" }}>
                                    <b>{labelGangguan(i.jenis)}</b><span className="fi-small">{i.keterangan}</span>
                                    <span className="fi-codes">{waktuWita(i.mulai)} sampai {i.pulih ? waktuWita(i.pulih) : "sekarang"} · {i.dibuatNama}</span>
                                    <span className="fi-small">{i.dokumen === 0 ? "Belum ada formulir." : `${i.selesai} dari ${i.dokumen} formulir selesai.`}{i.susulan > 0 ? ` ${i.susulan} kunjungan susulan menunggu SPV.` : ""}</span>
                                    {i.evaluasi && <span className="fi-small fi-muted">Ditutup {i.ditutupNama}: {i.evaluasi}</span>}
                                </div>
                                <div className="flex items-center gap-2"><StatusBadge tone={i.ditutupPada ? "pos" : i.pulih ? "info" : "neg"}>{i.ditutupPada ? "Ditutup" : i.pulih ? "Pulih, belum ditutup" : "Berjalan"}</StatusBadge>
                                    {izin.kelola && !i.pulih && <Button onClick={() => buka({ jenis: "pulih", i })}>Isi jam pulih</Button>}
                                    {izin.kelola && i.pulih && !i.ditutupPada && <Button disabled={Boolean(tahan)} disabledReason={tahan ?? undefined} onClick={() => buka({ jenis: "tutup", i })}>Tutup gangguan</Button>}</div>
                            </li>);
                    })}</ul>
                )}
            </div>
            <ConfirmDialog open={aksi !== null} onClose={() => setAksi(null)} title={aksi?.jenis === "buka" ? "Catat gangguan" : aksi?.jenis === "pulih" ? `Kapan ${labelGangguan(aksi.i.jenis)} pulih?` : "Tutup gangguan ini?"}
                confirmLabel={aksi?.jenis === "buka" ? "Catat gangguan" : aksi?.jenis === "pulih" ? "Simpan jam pulih" : "Tutup gangguan"} confirmDisabled={salah}
                onConfirm={async () => {
                    if (!aksi) return;
                    await kirimFk("/api/pemulihan", aksi.jenis === "buka" ? { aksi: "buka", jenis: f.jenis, mulai: keIso(f.jam), keterangan: f.keterangan } : aksi.jenis === "pulih" ? { aksi: "pulih", id: aksi.i.id, pulih: keIso(f.jam) } : { aksi: "tutup", id: aksi.i.id, evaluasi: f.keterangan });
                    setAksi(null); ulang();
                }}>
                <div className="grid gap-3">
                    {aksi?.jenis === "buka" && <FormField label="Jenis" required>{(a) => <select {...a} className="fi-input" value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value })}>{Object.entries(JENIS_GANGGUAN).map(([k, g]) => <option key={k} value={k}>{g.label}</option>)}</select>}</FormField>}
                    {aksi?.jenis !== "tutup" && <FormField label={aksi?.jenis === "pulih" ? "Jam pulih (WITA)" : "Jam mulai (WITA)"} required>{(a) => <input {...a} type="datetime-local" className="fi-input" value={f.jam} onChange={(e) => setF({ ...f, jam: e.target.value })} />}</FormField>}
                    {aksi?.jenis !== "pulih" && <FormField label={aksi?.jenis === "tutup" ? "Penyebab dan pencegahan" : "Apa yang terganggu"} required>{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={500} value={f.keterangan} onChange={(e) => setF({ ...f, keterangan: e.target.value })} />}</FormField>}
                </div>
            </ConfirmDialog>
        </Section>
    );
}

type IsiCatat = { nomor: string; kejadian: string; pelaku: string; custCode: string; custName: string; referensi: string; nilai: string; isi: string; insidenId: string; foto: File | null };
const SARINGAN = { kerja: "Perlu dikerjakan", dicetak: "Belum dipakai", semua: "Semua" } as const;

function Dokumen({ d, izin, ulang, jalankan }: { d: Data; izin: Izin; ulang: () => void; jalankan: (f: () => Promise<void>) => Promise<void> }) {
    const [cetak, setCetak] = useState<typeof KOSONG_CETAK | null>(null);
    const [catat, setCatat] = useState<IsiCatat | null>(null);
    const [tandai, setTandai] = useState<{ nomor: string; status: string } | null>(null);
    const [periksa, setPeriksa] = useState<{ x: BarisDokumen; putusan: string; hasil: string; catatan: string; kandidat: Kandidat[] | null; galat?: string } | null>(null);
    const [saring, setSaring] = useState<keyof typeof SARINGAN>("kerja"), [cari, setCari] = useState("");
    const terbuka = d.insiden.filter((i) => !i.ditutupPada), q = cari.trim().toLowerCase();
    const rows = d.dokumen.filter((x) => (saring === "semua" || (saring === "dicetak" ? x.status === "dicetak" : x.status === "dicatat" || x.status === "tidak_pasti"))
        && `${x.nomor} ${x.pemegang ?? ""} ${x.pelaku ?? ""} ${x.custName ?? ""} ${x.custCode ?? ""} ${x.referensi ?? ""}`.toLowerCase().includes(q));
    const bukaCatat = (x?: BarisDokumen) => setCatat({ nomor: x?.nomor ?? "", kejadian: keInput(x?.kejadianPada ?? null), pelaku: x?.pelaku ?? x?.pemegang ?? "", custCode: x?.custCode ?? "", custName: x?.custName ?? "", referensi: x?.referensi ?? "",
        nilai: x?.nilai === null || x?.nilai === undefined ? "" : String(x.nilai), isi: x?.isi ?? "", insidenId: String(x?.insidenId ?? (terbuka.length === 1 ? terbuka[0].id : "")), foto: null });
    const bukaPeriksa = async (x: BarisDokumen) => {
        setPeriksa({ x, putusan: "", hasil: "", catatan: x.catatan ?? "", kandidat: null });
        const r = await ambilJson(`/api/pemulihan?kandidat=${encodeURIComponent(x.nomor)}`);
        setPeriksa((p) => p?.x.nomor !== x.nomor ? p : { ...p, kandidat: Array.isArray(r.data?.rows) ? r.data.rows as Kandidat[] : [], galat: r.status === 200 ? undefined : sebabGagal(r.status) });
    };
    const nCetak = Number(cetak?.jumlah), salahCetak = !cetak ? undefined : !unitSah(cetak.unit) ? "Isi kode unit" : !Number.isInteger(nCetak) || nCetak < 1 || nCetak > JUMLAH_CETAK_MAKS ? `Jumlah 1 sampai ${JUMLAH_CETAK_MAKS}` : undefined;
    const salahCatat = !catat ? undefined : !catat.nomor.trim() ? "Isi nomor formulir" : !keIso(catat.kejadian) ? "Isi jam kejadian" : !catat.pelaku.trim() ? "Isi nama petugas" : catat.nilai && !/^\d+$/.test(catat.nilai) ? "Nilai hanya angka" : undefined;
    const salahPeriksa = !periksa ? undefined : !periksa.putusan ? "Pilih hasilnya" : periksa.putusan === "tidak_pasti" ? (periksa.catatan.trim().length < 5 ? "Tulis apa yang belum pasti" : undefined) : !periksa.hasil.trim() ? "Isi nomor dokumen hasil" : undefined;
    const isian = (k: "nomor" | "pelaku" | "custCode" | "custName" | "referensi" | "nilai", label: string, wajib = false) => <FormField label={label} required={wajib}>{(a) => <input {...a} className="fi-input" inputMode={k === "nilai" ? "numeric" : undefined} maxLength={120}
        value={catat?.[k] ?? ""} onChange={(e) => catat && setCatat({ ...catat, [k]: e.target.value })} />}</FormField>;
    return (
        <Section id="dokumen" title="Formulir bernomor" subtitle={`${d.dokumen.filter((x) => x.status === "dicatat" || x.status === "tidak_pasti").length} perlu diperiksa`}
            actions={izin.isi && <><Button onClick={() => setCetak(KOSONG_CETAK)}>Cetak bernomor</Button><Button variant="primary" onClick={() => bukaCatat()}>Catat formulir</Button></>}>
            <div className="fi-sect-in grid gap-3">
                <div className="flex flex-wrap items-end gap-3">
                    <FormField label="Tampilkan">{(a) => <select {...a} className="fi-input" value={saring} onChange={(e) => setSaring(e.target.value as typeof saring)}>{Object.entries(SARINGAN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</FormField>
                    <FormField label="Cari">{(a) => <input {...a} className="fi-input" placeholder="Nomor, petugas, toko" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField>
                </div>
                {rows.length === 0 ? <EmptyState title={saring === "kerja" ? "Tidak ada formulir yang perlu dikerjakan" : "Tidak ada formulir yang cocok"} /> : (
                    <ul aria-label="Formulir bernomor" style={UL}>{rows.map((x) => { const s = STATUS_DOKUMEN[x.status as StatusDokumen]; return (
                        <li key={x.nomor} className="flex flex-wrap items-start justify-between gap-3" style={LI}>
                            <div className="min-w-0 grid gap-0.5" style={{ flex: "1 1 18rem", overflowWrap: "anywhere" }}>
                                <b className="fi-mono">{x.nomor}</b><span className="fi-small">{judulFormulir(x.formulir)}{x.pemegang ? `, dipegang ${x.pemegang}` : ""}</span>
                                {x.kejadianPada && <span className="fi-small">Kejadian {waktuWita(x.kejadianPada)}, {x.pelaku}{x.custName || x.custCode ? `, ${[x.custName, x.custCode].filter(Boolean).join(" ")}` : ""}{x.nilai !== null ? `, ${rupiah(x.nilai)}` : ""}{x.referensi ? `, sumber ${x.referensi}` : ""}</span>}
                                {x.isi && <span className="fi-small">{x.isi}</span>}
                                <span className="fi-small fi-muted">{x.dicatatPada ? `Dicatat ${x.dicatatNama} ${waktuWita(x.dicatatPada)}` : `Dicetak ${x.dicetakNama} ${waktuWita(x.dicetakPada)}`}{x.diperiksaPada ? `. Diperiksa ${x.diperiksaNama} ${waktuWita(x.diperiksaPada)}` : ""}.
                                    {x.foto && <> <a href={`/api/pemulihan/foto?nomor=${encodeURIComponent(x.nomor)}`} target="_blank" rel="noopener noreferrer">Lihat foto</a></>}</span>
                                {(x.hasilNomor || x.catatan) && <span className="fi-small">{x.hasilNomor ? <>Hasil <b>{x.hasilNomor}</b>. </> : null}{x.catatan}</span>}
                            </div>
                            <div className="flex flex-wrap items-center gap-2"><StatusBadge tone={s.nada}>{s.label}</StatusBadge>
                                {izin.isi && (bolehKe(x.status, "dicatat") || (x.status === "dicatat" && x.dicatatOleh === d.saya)) && <Button onClick={() => bukaCatat(x)} aria-label={`Catat ${x.nomor}`}>{x.status === "dicatat" ? "Perbaiki" : "Catat isi"}</Button>}
                                {izin.isi && x.status === "dicetak" && <Button variant="tertiary" onClick={() => setTandai({ nomor: x.nomor, status: "batal" })} aria-label={`Tidak dipakai ${x.nomor}`}>Tidak dipakai</Button>}
                                {izin.periksa && bolehKe(x.status, "sudah_ada") && <Button variant="primary" disabled={x.dicatatOleh === d.saya} disabledReason="Anda yang mencatat. Pemeriksanya harus orang lain." onClick={() => void bukaPeriksa(x)} aria-label={`Periksa ${x.nomor}`}>Periksa</Button>}</div>
                        </li>); })}</ul>
                )}
            </div>
            <ConfirmDialog open={cetak !== null} onClose={() => setCetak(null)} title="Cetak formulir bernomor" description="Nomor yang sudah dicetak harus dipertanggungjawabkan, termasuk yang batal, rusak, atau hilang."
                confirmLabel="Pesan nomor dan unduh" confirmDisabled={salahCetak} onConfirm={async () => {
                    if (!cetak) return;
                    const h = await kirimFk("/api/pemulihan", { aksi: "cetak", ...cetak, jumlah: nCetak }), nomor = h.nomor as string[];
                    setCetak(null); ulang();
                    await jalankan(() => unduh(nomor.map((n) => ({ kode: cetak.formulir, nomor: n })), `${nomor[0]}.pdf`));
                }}>
                {cetak && <div className="grid gap-3">
                    <FormField label="Formulir" required>{(a) => <select {...a} className="fi-input" value={cetak.formulir} onChange={(e) => setCetak({ ...cetak, formulir: e.target.value })}>{FORMULIR.map((f) => <option key={f.kode} value={f.kode}>{f.kode} {f.judul}</option>)}</select>}</FormField>
                    <FormField label="Kode unit" required help="Contoh: KINO, KASIR, GUDANG1">{(a) => <input {...a} className="fi-input" maxLength={12} value={cetak.unit} onChange={(e) => setCetak({ ...cetak, unit: e.target.value.toUpperCase() })} />}</FormField>
                    <FormField label="Jumlah lembar" required>{(a) => <input {...a} className="fi-input fi-tnum" inputMode="numeric" value={cetak.jumlah} onChange={(e) => setCetak({ ...cetak, jumlah: e.target.value })} />}</FormField>
                    <FormField label="Diserahkan kepada">{(a) => <input {...a} className="fi-input" maxLength={80} value={cetak.pemegang} onChange={(e) => setCetak({ ...cetak, pemegang: e.target.value })} />}</FormField>
                </div>}
            </ConfirmDialog>
            <ConfirmDialog open={catat !== null} onClose={() => setCatat(null)} title="Catat isi formulir" confirmLabel="Simpan" confirmDisabled={salahCatat} onConfirm={async () => {
                if (!catat) return;
                const { foto, kejadian, ...isi } = catat, h = await kirimFk("/api/pemulihan", { aksi: "catat", ...isi, kejadianPada: keIso(kejadian) }, { ulangAman: true });
                if (foto) { const fd = new FormData(); fd.append("nomor", String(h.nomor)); fd.append("file", foto); await kirimFk("/api/pemulihan/foto", fd); }
                setCatat(null); ulang();
            }}>
                {catat && <div className="grid gap-3">
                    {isian("nomor", "Nomor formulir", true)}
                    <FormField label="Jam kejadian asli (WITA)" required>{(a) => <input {...a} type="datetime-local" className="fi-input" value={catat.kejadian} onChange={(e) => setCatat({ ...catat, kejadian: e.target.value })} />}</FormField>
                    {isian("pelaku", "Petugas yang mengerjakan", true)}{isian("custCode", "Kode toko")}{isian("custName", "Nama toko")}{isian("referensi", "Nomor sumber (faktur, order, bukti bayar)")}{isian("nilai", "Nilai rupiah")}
                    <FormField label="Ringkasan isi">{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={2000} value={catat.isi} onChange={(e) => setCatat({ ...catat, isi: e.target.value })} />}</FormField>
                    {terbuka.length > 0 && <FormField label="Gangguan">{(a) => <select {...a} className="fi-input" value={catat.insidenId} onChange={(e) => setCatat({ ...catat, insidenId: e.target.value })}><option value="">Tanpa gangguan resmi</option>{terbuka.map((i) => <option key={i.id} value={i.id}>{labelGangguan(i.jenis)}, {waktuWita(i.mulai)}</option>)}</select>}</FormField>}
                    <FormField label="Foto formulir">{(a) => <input {...a} type="file" accept="image/*" className="fi-input" onChange={(e) => setCatat({ ...catat, foto: e.target.files?.[0] ?? null })} />}</FormField>
                </div>}
            </ConfirmDialog>
            <ConfirmDialog open={tandai !== null} onClose={() => setTandai(null)} title={`Formulir ${tandai?.nomor ?? ""} tidak dipakai`} confirmLabel="Simpan" reason={{ label: "Alasan", min: 5 }}
                onConfirm={async (alasan) => { if (!tandai) return; await kirimFk("/api/pemulihan", { aksi: "tandai", ...tandai, catatan: alasan }); setTandai(null); ulang(); }}>
                {tandai && <FormField label="Keadaan" required>{(a) => <select {...a} className="fi-input" value={tandai.status} onChange={(e) => setTandai({ ...tandai, status: e.target.value })}><option value="batal">Batal</option><option value="rusak">Rusak</option><option value="hilang">Hilang</option></select>}</FormField>}
            </ConfirmDialog>
            <ConfirmDialog open={periksa !== null} onClose={() => setPeriksa(null)} title={`Periksa ${periksa?.x.nomor ?? ""}`} description="Cari dulu di Accurate dan AccAPI. Yang belum ada diinput lewat alur biasa, lalu tulis nomor hasilnya di sini."
                confirmLabel="Simpan hasil" confirmDisabled={salahPeriksa} onConfirm={async () => {
                    if (!periksa) return;
                    await kirimFk("/api/pemulihan", { aksi: "putuskan", nomor: periksa.x.nomor, putusan: periksa.putusan, hasilNomor: periksa.hasil, catatan: periksa.catatan });
                    setPeriksa(null); ulang();
                }}>
                {periksa && <div className="grid gap-3">
                    <div><b className="fi-small">Catatan yang mungkin sama</b>
                        {periksa.kandidat === null ? <Skeleton rows={2} label="Mencari catatan yang mungkin sama" /> : periksa.galat ? <p className="fi-small" style={{ color: "var(--neg)", margin: 0 }}>Pencarian gagal. {periksa.galat}</p>
                            : periksa.kandidat.length === 0 ? <p className="fi-small fi-muted" style={{ margin: 0 }}>Tidak ditemukan di data AccAPI. Faktur yang baru dibuat bisa belum masuk; tetap cari di Accurate.</p>
                            : <ul className="fi-small" aria-label="Catatan yang mungkin sama" style={{ margin: 0, paddingLeft: "1.1rem", maxHeight: "12rem", overflowY: "auto" }}>{periksa.kandidat.map((k, i) => <li key={i}>{k.kuat && <StatusBadge tone="warn">Sangat mirip</StatusBadge>} {k.sumber} {k.sumber === "Retur kunjungan" ? "" : k.nomor}, {k.tanggal}{k.nilai !== null ? `, ${rupiah(k.nilai)}` : ""}{k.ket ? `, ${k.ket}` : ""}</li>)}</ul>}</div>
                    <FormField label="Hasil" required>{(a) => <select {...a} className="fi-input" value={periksa.putusan} onChange={(e) => setPeriksa({ ...periksa, putusan: e.target.value })}><option value="">Pilih hasil</option><option value="sudah_ada">Sudah ada, tidak diinput lagi</option><option value="diproses">Belum ada, sudah diinput ulang</option><option value="tidak_pasti">Belum pasti</option></select>}</FormField>
                    {periksa.putusan !== "tidak_pasti" && <FormField label="Nomor dokumen hasil" required>{(a) => <input {...a} className="fi-input" maxLength={80} value={periksa.hasil} onChange={(e) => setPeriksa({ ...periksa, hasil: e.target.value })} />}</FormField>}
                    <FormField label="Catatan" required={periksa.putusan === "tidak_pasti"}>{(a) => <input {...a} className="fi-input" maxLength={500} value={periksa.catatan} onChange={(e) => setPeriksa({ ...periksa, catatan: e.target.value })} />}</FormField>
                </div>}
            </ConfirmDialog>
        </Section>
    );
}
