/*
 * Tujuan: Daftar giro per lembar (P0.4 tahap 4A, owner 22 Des 2026): nilai, jatuh tempo, nota yang dibayar, dan status diterima -> disetor ke bank ->
 *   cair / ditolak. Kasir mencatat penyetoran, Finance mencatat kabar bank; giro ditolak membuat kasus untuk Admin Incaso.
 * Caller: app/(dashboard)/giro/page.tsx.
 * Dependensi: GET/POST /api/kasir/giro, lib/kasir/giro (aksiSah, tipe), ../kasir/bersama (kirimKasir, format), components/fiori.
 * Main Functions: Giro (default), Detail, DialogTandai.
 * Side Effects: fetch; POST penandaan (satu per klik, jawaban tidak pasti = muat ulang tanpa ulang otomatis).
 */
"use client";

import Link from "next/link";
import { useCallback, useState, type ReactNode } from "react";
import { Button, EmptyState, ErrorState, FlexibleColumnLayout, KeyValues, ListItem, MessageStrip, Section, Skeleton, StatusBadge, type Tone } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad, useUnsavedGuard } from "@/components/fiori/interactive";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { aksiSah, type AksiGiro, type StatusGiro } from "@/lib/kasir/giro";
import type { DaftarGiro } from "@/lib/kasir/giro-db";
import { KOSONG } from "@/lib/tampil";
import { kirimKasir, panjang, rp, tanggalPanjang, waktuWita } from "../kasir/bersama";

type Lembar = DaftarGiro["lembar"][number];
type Saring = "belum" | "lewat" | StatusGiro | "";
type Kabar = { tone: "pos" | "warn"; teks: string };

const STATUS: Record<StatusGiro, { label: string; tone: Tone }> = { diterima: { label: "Diterima", tone: "neu" }, disetor: { label: "Disetor ke bank", tone: "info" },
    cair: { label: "Cair", tone: "pos" }, ditolak: { label: "Ditolak bank", tone: "neg" } };
const LANGKAH: Record<AksiGiro, { tombol: string; judul: string; simpan: string; tanggal: string; hasil: string; riwayat: string; izin: string }> = {
    disetor: { tombol: "Disetor ke bank…", judul: "Catat giro disetor ke bank", simpan: "Simpan penyetoran", tanggal: "Tanggal disetor", hasil: "dicatat disetor ke bank", riwayat: "Disetor ke bank", izin: "Penyetoran dicatat Kasir" },
    cair: { tombol: "Cair…", judul: "Tandai giro cair", simpan: "Tandai cair", tanggal: "Tanggal cair di rekening koran", hasil: "ditandai cair", riwayat: "Cair", izin: "Cair dan ditolak dicatat Finance" },
    ditolak: { tombol: "Ditolak…", judul: "Tandai giro ditolak bank", simpan: "Tandai ditolak", tanggal: "Tanggal ditolak bank", hasil: "ditandai ditolak", riwayat: "Ditolak bank", izin: "Cair dan ditolak dicatat Finance" },
    batal: { tombol: "Batalkan status…", judul: "Batalkan status terakhir", simpan: "Batalkan status", tanggal: "", hasil: "dikembalikan ke status sebelumnya", riwayat: "Status dibatalkan", izin: "Status dibatalkan pencatatnya" },
};
/** ponytail: daftar tanpa penomoran halaman; lebih dari ini dipersempit lewat pencarian. */
const TAMPIL_MAKS = 200;
const muat = () => baca("/api/kasir/giro", (j) => j as unknown as DaftarGiro, "Daftar giro gagal dimuat.");
const nama = (l: Lembar) => l.nomor || (l.pelunasan[0] ? `Tanpa nomor, ${l.pelunasan[0].nomor}` : l.kunci);
const pelanggan = (l: Lembar) => {
    const p = [...new Set(l.pelunasan.flatMap((x) => x.faktur.map((f) => f.pelanggan)).filter((x): x is string => Boolean(x)))];
    const semua = p.length ? p : [...new Set(l.sales.map((s) => s.toko).filter((x): x is string => Boolean(x)))];
    return semua.length > 1 ? `${semua[0]} +${semua.length - 1} lainnya` : semua[0] ?? "Pelanggan belum diketahui";
};
const nilai = (l: Lembar) => (l.nominal === null ? "Nilai belum diketahui" : rp(l.nominal));
const tempo = (l: Lembar) => (l.jatuhTempo === null ? "Jatuh tempo belum diketahui" : l.jatuhTempoPasti ? `Jatuh tempo ${tanggalPanjang(l.jatuhTempo)}` : `Jatuh tempo belum pasti, tanggal cek ${tanggalPanjang(l.jatuhTempo)}`);
const badge = (l: Lembar) => (l.lewat ? <StatusBadge tone="warn">Lewat jatuh tempo</StatusBadge> : <StatusBadge tone={STATUS[l.status].tone}>{STATUS[l.status].label}</StatusBadge>);
const cocok = (l: Lembar, s: Saring) => (s === "" ? true : s === "belum" ? l.status === "diterima" || l.status === "disetor" : s === "lewat" ? l.lewat : l.status === s);
const rata = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, "");

export default function Giro({ kunciAwal }: { kunciAwal: string | null }) {
    const [load, muatUlang] = useLoad(useCallback(() => muat(), []));
    const [pilih, setPilih] = useState(kunciAwal);
    // Giro yang dituju tautan bisa sudah ditolak atau cair: tampilkan semua status.
    const [saring, setSaring] = useState<Saring>(kunciAwal ? "" : "belum");
    const [cari, setCari] = useState("");
    const [aksi, setAksi] = useState<AksiGiro | null>(null);
    const [kabar, setKabar] = useState<Kabar | null>(null);
    const d = load.data;
    const semua = d?.lembar ?? [];
    const q = rata(cari);
    const rows = semua.filter((l) => cocok(l, saring) && (!q || rata([l.kunci, l.nomor, ...l.pelunasan.flatMap((p) => [p.nomor, ...p.faktur.flatMap((f) => [f.nomor, f.pelanggan ?? ""])]),
        ...[...l.sales, ...l.kasir].flatMap((s) => [s.toko ?? "", s.orang, s.nama])].join("|")).includes(q)));
    // Tautan kasus memakai id penandaannya (`event:9`), lihat page.tsx.
    const l = semua.find((x) => x.kunci === pilih) ?? semua.find((x) => x.event.some((e) => `event:${e.id}` === pilih)) ?? null;
    const opsi = (s: Saring, label: string) => <option value={s}>{label} ({semua.filter((x) => cocok(x, s)).length})</option>;

    const kepala = (
        <header className="fi-page-head">
            <nav aria-label="Jejak halaman"><ol className="fi-crumb"><li><span>Keuangan</span></li><li><span aria-current="page">Giro</span></li></ol></nav>
            <div className="fi-page-bar"><h1>Giro</h1></div>
            <p>Satu baris per lembar giro, disatukan dari laporan Sales, setoran Kasir, dan pelunasan Accurate menurut nomornya. Memuat giro yang jatuh tempo sejak 1 Desember 2026.</p>
            <div className="flex flex-wrap items-end gap-3">
                <FormField label="Status">
                    {(a) => (
                        <select {...a} className="fi-input" value={saring} onChange={(e) => setSaring(e.target.value as Saring)}>
                            {opsi("belum", "Belum cair")}{opsi("lewat", "Lewat jatuh tempo")}{opsi("disetor", "Disetor ke bank")}{opsi("cair", "Cair")}{opsi("ditolak", "Ditolak bank")}{opsi("", "Semua")}
                        </select>
                    )}
                </FormField>
                <FormField label="Cari">
                    {(a) => <input {...a} type="search" className="fi-input" placeholder="Nomor giro, nota, atau toko" value={cari} onChange={(e) => setCari(e.target.value)} />}
                </FormField>
            </div>
        </header>
    );
    if (!d) {
        return <div className="fi-page">{kepala}{load.status === "galat" ? <ErrorState title="Daftar giro belum bisa ditampilkan" message={load.error} onRetry={muatUlang} />
            : <Skeleton rows={6} label="Memuat daftar giro" />}</div>;
    }
    const tahu = rows.filter((x) => x.nominal !== null);
    const daftar = (
        <Section title="Daftar giro" subtitle={`${rows.length} lembar · ${rp(tahu.reduce((a, x) => a + Number(x.nominal), 0))}${tahu.length < rows.length ? `, ${rows.length - tahu.length} tanpa nilai` : ""}`}>
            {rows.length === 0 ? <EmptyState title="Tidak ada giro" message={q ? "Tidak ada giro yang cocok dengan pencarian ini." : "Tidak ada giro dengan status ini."} /> : (
                <ul aria-label="Daftar giro" style={{ listStyle: "none", padding: 0, margin: 0 }}>
                    {rows.slice(0, TAMPIL_MAKS).map((x) => (
                        <li key={x.kunci}><ListItem current={x === l} onClick={() => setPilih(x.kunci)} doc={nama(x)} amount={nilai(x)} title={pelanggan(x)} meta={tempo(x)} badge={badge(x)} /></li>
                    ))}
                </ul>
            )}
            {rows.length > TAMPIL_MAKS && <p className="fi-small fi-muted px-3 pb-3">Menampilkan {TAMPIL_MAKS} lembar pertama. Pakai pencarian untuk mempersempit.</p>}
        </Section>
    );
    return (
        <div className="fi-page">
            {kepala}
            {kabar && <MessageStrip tone={kabar.tone} onClose={() => setKabar(null)}>{kabar.teks}</MessageStrip>}
            {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.{" "}
                <button type="button" className="fi-btn fi-btn--tertiary" onClick={muatUlang}>Coba lagi</button></MessageStrip>}
            {!d.sesiSinkron && <MessageStrip tone="warn" title="Pelunasan Accurate belum terbaca.">Sesi Accurate sinkron terputus, jadi daftar ini hanya memuat laporan Sales dan setoran Kasir.</MessageStrip>}
            {d.belumDibaca > 0 && <MessageStrip tone="info" title={`${d.belumDibaca} pelunasan giro belum terbaca nomornya.`}>Dibaca bertahap setiap malam. Sampai selesai, giro itu bisa tampil terpisah atau belum tampil.</MessageStrip>}
            <FlexibleColumnLayout list={daftar} detail={l ? <Detail l={l} tenggang={d.tenggang} onAksi={setAksi} />
                : <EmptyState title={pilih ? "Giro ini tidak ada di daftar" : "Pilih giro di daftar"} message="Nota yang dibayar, sumber catatan, dan riwayat status tampil di sini." />}
                detailOpen={l !== null} onBack={() => setPilih(null)} listLabel="Daftar giro" detailLabel="Rincian giro" />
            {l && aksi && <DialogTandai l={l} aksi={aksi} hariIni={d.hariIni} bank={d.bank} onTutup={() => setAksi(null)} onKabar={(x) => { setAksi(null); setKabar(x); muatUlang(); }} onBerubah={muatUlang} />}
        </div>
    );
}

function Detail({ l, tenggang, onAksi }: { l: Lembar; tenggang: number; onAksi: (a: AksiGiro) => void }) {
    const sah = aksiSah(l.status);
    const tertutup = [...new Set(sah.filter((a) => !l.aksi.includes(a)).map((a) => LANGKAH[a].izin))];
    const lapangan = (xs: Lembar["sales"]) => xs.map((s, i) => <span key={i} style={{ display: "block" }}>{s.orang}{s.nama ? ` · ${s.nama}` : ""}{s.toko ? `, toko ${s.toko}` : ""}, {tanggalPanjang(s.tanggal)}, {rp(s.nilai)}</span>);
    return (
        <div className="grid gap-3 pb-4">
            <header className="fi-oph">
                <div className="fi-oph-title"><h2 style={{ font: "var(--fs-title-1)", overflowWrap: "anywhere" }}>{nama(l)}</h2><StatusBadge tone={STATUS[l.status].tone}>{STATUS[l.status].label}</StatusBadge></div>
                <dl className="fi-attrs">
                    <div><dt>Nilai giro</dt><dd>{nilai(l)}</dd></div>
                    <div><dt>{l.jatuhTempoPasti ? "Jatuh tempo" : "Tanggal cek (jatuh tempo belum pasti)"}</dt><dd>{l.jatuhTempo ? tanggalPanjang(l.jatuhTempo) : KOSONG}</dd></div>
                    <div><dt>Pelanggan</dt><dd>{pelanggan(l)}</dd></div>
                </dl>
            </header>
            <div className="grid gap-3 px-3">
                {l.lewat && <MessageStrip tone="warn" title="Belum ada kabar dari bank.">Jatuh tempo sudah lewat lebih dari {tenggang} hari kerja. Periksa rekening koran.</MessageStrip>}
                {l.status === "ditolak" && <MessageStrip tone={l.belumDibatalkan.length ? "warn" : "info"} title={l.belumDibatalkan.length ? "Pelunasan belum dibatalkan di Accurate." : l.pelunasan.length ? "Pelunasannya tidak ada lagi di Accurate." : "Belum pernah diinput ke Accurate."}>
                    {l.belumDibatalkan.length ? `Menurut bacaan terakhir masih ada: ${l.belumDibatalkan.join(", ")}. Admin Incaso membatalkannya di Accurate supaya notanya bisa ditagih lagi.` : "Nota yang dibayar giro ini bisa ditagih lagi."}
                    {l.kasus && <>{" "}<Link href={`/kasus-kasir?nomor=${encodeURIComponent(l.kasus)}`}>{l.kasus}</Link></>}</MessageStrip>}
                {l.periksa.map((p) => <MessageStrip key={p} tone="info">{p}.</MessageStrip>)}
                <div className="fi-btnrow">
                    {sah.map((a) => <Button key={a} variant={a === "cair" ? "primary" : undefined} disabled={!l.aksi.includes(a)} disabledReason={l.aksi.includes(a) ? undefined : LANGKAH[a].izin} onClick={() => onAksi(a)}>{LANGKAH[a].tombol}</Button>)}
                </div>
                {tertutup.length > 0 && <p className="fi-small fi-why">{tertutup.join(". ")}.</p>}
                <Section title="Nota yang dibayar" subtitle={`${l.pelunasan.length} pelunasan Accurate`}>
                    <div className="fi-sect-in grid gap-2">
                        {l.pelunasan.length === 0 ? <p className="fi-small fi-muted">Belum diinput ke Accurate.</p>
                            : <KeyValues align="start" items={l.pelunasan.map((p): [string, ReactNode] => [p.nomor, <span key={p.id}>{rp(p.nilai)}, {tanggalPanjang(p.tanggal)}{p.gabungan ? ", memuat beberapa giro" : ""}
                                {p.faktur.map((f, i) => <span key={i} className="fi-small" style={{ display: "block" }}>{f.nomor}{f.pelanggan ? ` · ${f.pelanggan}` : ""} · {rp(f.nilai)}</span>)}</span>])} />}
                    </div>
                </Section>
                <Section title="Penerimaan" subtitle="Sales dan Kasir">
                    <div className="fi-sect-in"><KeyValues align="start" items={[["Laporan Sales", l.sales.length ? lapangan(l.sales) : "Tidak ada"], ["Setoran Kasir", l.kasir.length ? lapangan(l.kasir) : "Tidak ada"]]} /></div>
                </Section>
                <Section title="Riwayat status" subtitle={`${l.event.length}`}>
                    <div className="fi-sect-in">
                        {l.event.length === 0 ? <p className="fi-small fi-muted">Belum ada penandaan.</p> : (
                            <ul className="fi-berkas" aria-label="Riwayat status giro">
                                {l.event.map((e) => <li key={e.id} className="fi-small"><b>{LANGKAH[e.jenis].riwayat}</b>{e.bank ? ` ${e.bank}` : ""} · {tanggalPanjang(e.tanggal)}{e.alasan ? ` · ${e.alasan}` : ""} · {e.oleh}, {waktuWita(e.pada)} WITA</li>)}
                            </ul>
                        )}
                    </div>
                </Section>
            </div>
        </div>
    );
}

function DialogTandai({ l, aksi, hariIni, bank, onTutup, onKabar, onBerubah }: { l: Lembar; aksi: AksiGiro; hariIni: string; bank: string[]; onTutup: () => void; onKabar: (x: Kabar) => void; onBerubah: () => void }) {
    const [tanggal, setTanggal] = useState(hariIni);
    const [pilihBank, setBank] = useState("");
    const [alasan, setAlasan] = useState("");
    useUnsavedGuard(alasan.trim() !== "" || pilihBank !== "");
    const L = LANGKAH[aksi];
    const n = panjang(alasan);
    const wajib = aksi === "ditolak" || aksi === "batal";
    const jumlahNota = l.pelunasan.reduce((a, p) => a + p.faktur.length, 0);
    async function simpan() {
        const j = await kirimKasir("/api/kasir/giro", { kunci: l.kunci, aksi, tanggal, bank: aksi === "disetor" ? pilihBank : null, alasan: wajib ? alasan.trim() : null, dasar: l.dasar });
        if (j.jenis === "ok") {
            const kasus = typeof j.data.kasus === "string" ? ` ${j.data.kasus} dibuat untuk Admin Incaso.` : "";
            return onKabar({ tone: "pos", teks: `Giro ${nama(l)} ${L.hasil}.${kasus}` });
        }
        if (j.jenis === "ragu") return onKabar({ tone: "warn", teks: `Hasil untuk giro ${nama(l)} belum pasti; daftar dimuat ulang. Periksa riwayatnya sebelum mengulang.` });
        if (j.http === 409) onBerubah();
        throw new Error(j.pesan);
    }
    const kurang = aksi !== "batal" && (!tanggal || tanggal > hariIni) ? "Tanggal wajib diisi dan tidak melewati hari ini" : aksi === "disetor" && !pilihBank ? "Bank wajib dipilih"
        : wajib && n < 15 ? "Alasan minimal 15 karakter" : n > 1000 ? "Alasan maksimal 1000 karakter" : undefined;
    return (
        <ConfirmDialog open onClose={onTutup} tag={nama(l)} title={L.judul} confirmLabel={L.simpan} alasanTerlihat onConfirm={simpan} confirmDisabled={kurang}
            description={aksi === "ditolak" ? `Kasus dibuat untuk Admin Incaso. ${jumlahNota ? `${jumlahNota} nota bisa ditagih lagi setelah Admin Incaso membatalkan pelunasannya di Accurate; AccAPI tidak mengubah Accurate.` : "Belum ada pelunasan di Accurate, jadi notanya langsung bisa ditagih lagi."}${l.nominal === null ? " Giro ini dicatat bersama giro lain tanpa pembagian nilai, jadi Incaso perlu memeriksa nilainya." : ""}`
                : aksi === "batal" && l.status === "ditolak" ? "Kasus penolakannya ikut ditutup." : undefined}
            facts={[["Nilai", nilai(l)], ["Pelanggan", pelanggan(l)], ["Jatuh tempo", l.jatuhTempo && l.jatuhTempoPasti ? tanggalPanjang(l.jatuhTempo) : "Belum pasti"], ["Status sekarang", STATUS[l.status].label]]}>
            {aksi !== "batal" && <FormField label={L.tanggal} required>{(a) => <input {...a} className="fi-input" type="date" max={hariIni} value={tanggal} onChange={(e) => setTanggal(e.target.value)} />}</FormField>}
            {aksi === "disetor" && <FormField label="Bank penerima" required>{(a) => (
                <select {...a} className="fi-input" value={pilihBank} onChange={(e) => setBank(e.target.value)}><option value="">Pilih bank</option>{bank.map((b) => <option key={b}>{b}</option>)}</select>)}</FormField>}
            {wajib && <FormField label="Alasan" required help={`Minimal 15, maksimal 1000 karakter (${n}).`}>{(a) => <textarea {...a} className="fi-input" value={alasan} onChange={(e) => setAlasan(e.target.value)} />}</FormField>}
        </ConfirmDialog>
    );
}
