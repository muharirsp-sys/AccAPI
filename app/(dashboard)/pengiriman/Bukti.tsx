/*
 * Tujuan: Isian bukti dari toko (Q182-Q185, Q1078): hasil satu nota, dan pengambilan barang retur satu SRB. Dipakai driver di ponsel dan petugas yang mencatatkan.
 * Caller: ./jalan/JalanHariIni (masuk antrean ponsel), ./[id]/Rincian (langsung dikirim). Dependensi: lib/pengiriman/aturan, components/form-kontrol/camera-capture, lib/image/compress.
 * Main Functions: HasilNota, AmbilRetur, AmbilFoto. Side Effects: kamera; meminta lokasi saat disimpan. Pengiriman ke server dilakukan pemanggil lewat onSimpan.
 */
"use client";

import Image from "next/image";
import { useState } from "react";
import { Camera } from "lucide-react";
import { Button, MessageStrip } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import CameraCapture from "@/components/form-kontrol/camera-capture";
import { angkaIsian, keIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { getCurrentCoords } from "@/lib/form-kontrol/location";
import { compressEvidencePhoto } from "@/lib/image/compress";
import { ALASAN_GAGAL, ALASAN_TOLAK, LABEL_COD, fotoWajib, type IsianHasil, type MetodeCod } from "@/lib/pengiriman/aturan";
import type { NotaRinci, SrbJalan } from "@/lib/pengiriman/db";
import { angka, rp } from "./bersama";

/** Satu laporan siap kirim: `data` diperiksa ulang server (uraiHasil / uraiAmbil). */
export type Laporan = { jenis: "nota" | "srb"; acuan: number; judul: string; data: Record<string, unknown>; foto: Blob | null };
type Foto = { blob: Blob; url: string } | null;

/** Dikecilkan di ponsel supaya hemat kuota; gagal dikecilkan = foto asli yang dipakai. */
const kecilkan = async (b: Blob) => { try { const r = await compressEvidencePhoto(b, "kondisi"); return r.ok ? r.blob : b; } catch { return b; } };
export function AmbilFoto({ foto, onFoto, judul, label, wajib }: { foto: Foto; onFoto: (f: Foto) => void; judul: string; label: string; wajib: boolean }) {
    const [buka, setBuka] = useState(false);
    return (
        <div className="fi-field">
            <span className="fi-label">{label}{wajib && <span className="fi-req" aria-hidden>*</span>}</span>
            {foto && <Image src={foto.url} alt={label} width={320} height={240} unoptimized style={{ width: "100%", maxHeight: 220, objectFit: "contain", borderRadius: "var(--r-md)", background: "var(--surface-2)" }} />}
            <span className="fi-btnrow"><Button icon={<Camera className="fi-icon" aria-hidden />} onClick={() => setBuka(true)}>{foto ? "Ambil ulang" : "Ambil foto"}</Button></span>
            <CameraCapture open={buka} judul={judul} onClose={() => setBuka(false)} onCapture={async (b) => { const blob = await kecilkan(b); if (foto) URL.revokeObjectURL(foto.url); onFoto({ blob, url: URL.createObjectURL(blob) }); }} />
        </div>
    );
}

const letak = async () => { const c = await getCurrentCoords(6000); return { lat: c?.lat ?? null, lng: c?.lng ?? null }; };
const rupiah = (s: string) => (/\d/.test(s) ? Number(s.replace(/\D/g, "")) : null);
const HASIL = { diterima: "Diterima semua", sebagian: "Sebagian", gagal: "Gagal kirim" } as const;

export function HasilNota({ nota, tiba, onTutup, onSimpan }: { nota: NotaRinci; tiba?: string | null; onTutup: () => void; onSimpan: (l: Laporan) => Promise<void> }) {
    const [hasil, setHasil] = useState<IsianHasil["hasil"] | "">(""), [penerima, setPenerima] = useState(""), [alasan, setAlasan] = useState(""), [catatan, setCatatan] = useState(""), [foto, setFoto] = useState<Foto>(null);
    const [barang, setBarang] = useState<Record<number, { diterima: string; alasan: string }>>({}), [ditahan, setDitahan] = useState(false), [ketNota, setKetNota] = useState(""), [uang, setUang] = useState(""), [metode, setMetode] = useState<MetodeCod>("tunai");
    const isi = nota.barang.map((b) => { const x = barang[b.baris], n = x ? angkaIsian(x.diterima) : b.dikirim; return { b, n, teks: x?.diterima ?? keIsian(b.dikirim), alasan: x?.alasan ?? "", kurang: n !== null && n < b.dikirim }; }), kurang = isi.filter((x) => x.kurang);
    const wajib = hasil !== "" && fotoWajib({ hasil, alasan }), sampai = hasil === "diterima" || hasil === "sebagian", cod = nota.cod && sampai, nominal = rupiah(uang);
    const perluCatatan = (hasil === "gagal" && alasan === "lain") || (hasil === "sebagian" && (isi.length === 0 || kurang.some((x) => x.alasan === "lain")));
    const salah = !hasil ? "Pilih hasil pengirimannya" : sampai && penerima.trim().length < 2 ? "Tulis nama penerima" : hasil === "gagal" && !alasan ? "Pilih alasan gagal kirim"
        : hasil === "sebagian" && isi.some((x) => x.n === null || x.n < 0 || x.n > x.b.dikirim) ? "Jumlah diterima harus 0 sampai jumlah yang dikirim" : hasil === "sebagian" && isi.length > 0 && !kurang.length ? "Isi barang yang tidak diterima penuh"
        : hasil === "sebagian" && isi.length > 0 && isi.every((x) => x.n === 0) ? "Tidak ada yang diterima: pilih Gagal kirim" : hasil === "sebagian" && kurang.some((x) => !x.alasan) ? "Pilih alasan tiap barang yang kurang"
        : perluCatatan && catatan.trim().length < 5 ? "Tulis catatan (minimal 5 huruf)" : cod && nominal === null ? "Isi uang yang diterima, 0 bila belum dibayar" : wajib && !foto ? "Ambil foto buktinya" : undefined;
    const ubah = (baris: number, x: { diterima: string; alasan: string }) => setBarang({ ...barang, [baris]: x });
    const simpan = async () => {
        if (salah || !hasil) return;
        await onSimpan({ jenis: "nota", acuan: nota.id, judul: `${nota.nomor}, ${nota.toko}`, foto: foto?.blob ?? null, data: { jenis: "nota", notaId: nota.id, judul: nota.nomor, hasil, alasan: hasil === "gagal" ? alasan : null, catatan: catatan.trim() || null, penerima: sampai ? penerima.trim() : null,
            barang: hasil === "sebagian" ? isi.map((x) => ({ baris: x.b.baris, diterima: x.n, alasan: x.kurang ? x.alasan : null })) : [], nota: sampai && ditahan ? "ditahan_toko" : "dibawa", notaCatatan: ketNota.trim() || null, cod: cod ? { nominal, metode } : null,
            tiba: tiba ?? null, pada: new Date().toISOString(), ...await letak() } });
    };
    return (
        <ConfirmDialog open onClose={onTutup} title={`Hasil ${nota.nomor}`} description={<>{nota.toko}, {rp(nota.nilai)}</>} confirmLabel="Simpan hasil" confirmDisabled={salah} onConfirm={simpan}>
            <div className="grid gap-3">
                <div className="fi-segs" role="group" aria-label="Hasil pengiriman">{(Object.keys(HASIL) as (keyof typeof HASIL)[]).map((h) => <button key={h} type="button" aria-pressed={hasil === h} onClick={() => setHasil(h)}>{HASIL[h]}</button>)}</div>
                {hasil === "gagal" && <FormField label="Alasan gagal" required>{(a) => <select {...a} className="fi-input" value={alasan} onChange={(e) => setAlasan(e.target.value)}><option value="">Pilih alasan</option>{Object.entries(ALASAN_GAGAL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</FormField>}
                {hasil === "sebagian" && (isi.length === 0 ? <MessageStrip tone="warn" title="Rincian barang belum terbaca.">Tulis barang yang ditolak di catatan. Petugas melengkapi jumlahnya nanti.</MessageStrip>
                    : <ul aria-label="Barang di nota ini" style={{ listStyle: "none", margin: 0, padding: 0 }}>{isi.map(({ b, teks, alasan: al, kurang: k }) => (
                        <li key={b.baris} className="grid gap-2" style={{ borderTop: "1px solid var(--line)", padding: "10px 0" }}>
                            <b style={{ overflowWrap: "anywhere" }}>{b.nama}</b>
                            <span className="fi-btnrow"><span className="fi-small">Dikirim {angka(b.dikirim)} {b.satuan}, diterima</span>
                                <input className="fi-input fi-tnum" style={{ width: 96 }} inputMode="decimal" aria-label={`Diterima ${b.nama}`} value={teks} onChange={(e) => ubah(b.baris, { diterima: e.target.value, alasan: al })} /></span>
                            {k && <select className="fi-input" aria-label={`Alasan ${b.nama}`} value={al} onChange={(e) => ubah(b.baris, { diterima: teks, alasan: e.target.value })}><option value="">Pilih alasan tidak diterima</option>{Object.entries(ALASAN_TOLAK).map(([key, v]) => <option key={key} value={key}>{v}</option>)}</select>}
                        </li>))}</ul>)}
                {sampai && <FormField label="Nama penerima di toko" required>{(a) => <input {...a} className="fi-input" maxLength={100} autoComplete="off" value={penerima} onChange={(e) => setPenerima(e.target.value)} />}</FormField>}
                {cod && <>
                    <FormField label="Uang yang diterima" required help={nominal ? rp(nominal) : `Nilai nota ${rp(nota.nilai)}. Isi 0 bila toko belum membayar.`}>{(a) => <input {...a} className="fi-input fi-tnum" inputMode="numeric" value={uang} onChange={(e) => setUang(e.target.value)} />}</FormField>
                    {nominal !== 0 && <FormField label="Cara bayar">{(a) => <select {...a} className="fi-input" value={metode} onChange={(e) => setMetode(e.target.value as MetodeCod)}>{Object.entries(LABEL_COD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</FormField>}
                </>}
                {sampai && !nota.cod && <p className="fi-small fi-muted" style={{ margin: 0 }}>Nota ini tidak diizinkan menerima uang.</p>}
                {sampai && <label className="flex items-center gap-2" style={{ minHeight: 44 }}><input type="checkbox" checked={ditahan} onChange={(e) => setDitahan(e.target.checked)} /> Nota asli ditinggal di toko</label>}
                {sampai && ditahan && <FormField label="Keterangan nota" help="Misalnya kapan boleh diambil.">{(a) => <input {...a} className="fi-input" maxLength={300} value={ketNota} onChange={(e) => setKetNota(e.target.value)} />}</FormField>}
                {hasil && <FormField label="Catatan" required={perluCatatan}>{(a) => <textarea {...a} className="fi-input" rows={2} maxLength={500} value={catatan} onChange={(e) => setCatatan(e.target.value)} />}</FormField>}
                {hasil && <AmbilFoto foto={foto} onFoto={setFoto} judul={`Bukti ${nota.nomor}`} label={hasil === "gagal" ? "Foto keadaan di lokasi" : "Foto nota yang sudah ditandatangani"} wajib={wajib} />}
            </div>
        </ConfirmDialog>
    );
}

export function AmbilRetur({ srb, perjalananId, onTutup, onSimpan }: { srb: SrbJalan; perjalananId: number; onTutup: () => void; onSimpan: (l: Laporan) => Promise<void> }) {
    const [isi, setIsi] = useState<Record<string, { jumlah: string; beda: boolean }>>({}), [catatan, setCatatan] = useState(""), [foto, setFoto] = useState<Foto>(null);
    const baris = srb.baris.map((b) => { const sisa = Math.max(0, b.disetujui - b.diambil), x = isi[b.returId] ?? { jumlah: keIsian(sisa), beda: false }; return { b, sisa, ...x, n: angkaIsian(x.jumlah) }; }).filter((x) => x.sisa > 0), diambil = baris.filter((x) => (x.n ?? 0) > 0);
    const salah = baris.some((x) => x.n === null || !Number.isInteger(x.n) || x.n < 0) ? "Jumlah harus angka bulat" : baris.some((x) => x.n! > x.sisa) ? "Jumlah melebihi yang tertulis di SRB" : !diambil.length ? "Isi jumlah barang yang diambil"
        : diambil.some((x) => x.beda) && catatan.trim().length < 5 ? "Tulis perbedaan kondisinya (minimal 5 huruf)" : !foto ? "Ambil foto barangnya" : undefined;
    return (
        <ConfirmDialog open onClose={onTutup} title={`Ambil retur ${srb.nomor}`} description="Ambil hanya barang yang tertulis di sini. Barang lain perlu permintaan retur baru." confirmLabel="Simpan pengambilan" confirmDisabled={salah}
            onConfirm={async () => { if (salah) return; await onSimpan({ jenis: "srb", acuan: srb.id, judul: `${srb.nomor}, ${srb.toko}`, foto: foto?.blob ?? null, data: { jenis: "srb", srbId: srb.id, perjalananId, judul: srb.nomor, catatan: catatan.trim() || null, pada: new Date().toISOString(),
                baris: diambil.map((x) => ({ returId: x.b.returId, jumlah: x.n, kondisi: x.beda ? "beda_kondisi" : "sesuai" })), ...await letak() } }); }}>
            <div className="grid gap-3">
                <ul aria-label="Barang di SRB" style={{ listStyle: "none", margin: 0, padding: 0 }}>{baris.map(({ b, sisa, jumlah, beda }) => (
                    <li key={b.returId} className="grid gap-1" style={{ borderTop: "1px solid var(--line)", padding: "10px 0" }}>
                        <b style={{ overflowWrap: "anywhere" }}>{b.nama}</b>
                        <span className="fi-btnrow"><span className="fi-small">Boleh diambil {angka(sisa)} {b.satuan}, diambil</span>
                            <input className="fi-input fi-tnum" style={{ width: 96 }} inputMode="numeric" aria-label={`Diambil ${b.nama}`} value={jumlah} onChange={(e) => setIsi({ ...isi, [b.returId]: { jumlah: e.target.value, beda } })} /></span>
                        <label className="flex items-center gap-2" style={{ minHeight: 44 }}><input type="checkbox" checked={beda} onChange={(e) => setIsi({ ...isi, [b.returId]: { jumlah, beda: e.target.checked } })} /> Kondisinya berbeda dari yang diajukan</label>
                    </li>))}</ul>
                <FormField label="Catatan" required={diambil.some((x) => x.beda)}>{(a) => <textarea {...a} className="fi-input" rows={2} maxLength={500} value={catatan} onChange={(e) => setCatatan(e.target.value)} />}</FormField>
                <AmbilFoto foto={foto} onFoto={setFoto} judul={`Retur ${srb.nomor}`} label="Foto barang yang diambil" wajib />
            </div>
        </ConfirmDialog>
    );
}

/** Kirim langsung ke server (petugas); `kiriman` membuat pengulangan sesudah jaringan putus tidak tercatat dua kali. */
export const formLaporan = (l: Laporan, kiriman: string) => { const fd = new FormData(); fd.append("data", JSON.stringify({ ...l.data, kiriman })); if (l.foto) fd.append("foto", new File([l.foto], "bukti.jpg", { type: l.foto.type || "image/jpeg" })); return fd; };
