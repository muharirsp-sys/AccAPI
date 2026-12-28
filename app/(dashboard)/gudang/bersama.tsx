/*
 * Tujuan: Bagian yang dipakai semua layar gudang: baca dan kirim, cari barang (ketik, alat pemindai, atau kamera), jumlah per satuan, dan pilihan rak.
 * Caller: ./Gudang dan semua bagiannya. Dependensi: GET|POST /api/gudang, components/fiori, ./Pindai. Main Functions: useGudang, useIsian, DialogIsian, tindak, CariBarang, JumlahSatuan, totalJumlah, PilihRak.
 * Side Effects: HTTP; kamera lewat ./Pindai.
 */
"use client";

import { useCallback, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { ScanBarcode } from "lucide-react";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, MessageStrip } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad, useUnsavedGuard } from "@/components/fiori/interactive";
import type { Rak, Temuan } from "@/lib/gudang/db";
import Pindai, { bisaPindai } from "./Pindai";

export const URL_GUDANG = "/api/gudang";
export type Hak = { angka: boolean; catat: boolean; atur: boolean; setuju: boolean };
/** `kabar` = pesan berhasil; angka di Perlu dikerjakan ikut dimuat ulang. */
export type Dasar = { gudang: string; hak: Hak; kabar: (teks: string) => void; jaga: Jaga };
/** Isian yang belum disimpan: pindah bagian, gudang, atau catatan ditanya dulu (dialognya di ./Gudang). */
export type Jaga = { isian: (terisi: boolean) => void; tanya: (lanjut: () => void) => void };
export function useIsian(jaga: Jaga, terisi: boolean) {
    useUnsavedGuard(terisi);
    useEffect(() => { jaga.isian(terisi); return () => jaga.isian(false); }, [jaga, terisi]);
}
/** Formulir di dalam dialog: Batal dan Escape bertanya dulu bila sudah ada yang diisi. */
export function DialogIsian({ jaga, terisi, onClose, ...dialog }: ComponentProps<typeof ConfirmDialog> & { jaga: Jaga; terisi: boolean }) {
    useIsian(jaga, terisi);
    return <ConfirmDialog {...dialog} onClose={() => jaga.tanya(onClose)} />;
}
export type Pilihan = { rak: Rak[]; divisi: string[]; sementara: { id: number; kode: string; nama: string; principal: string; satuan: string }[] };
export const POLOS = { listStyle: "none", padding: 0, margin: 0 } as const, GARIS = { borderTop: "1px solid var(--line)", padding: "10px 0" } as const;
export const pesan = (e: unknown) => (e instanceof Error ? e.message : "Belum tersimpan. Coba lagi.");
export const tindak = (aksi: string, isi: Record<string, unknown>) => kirim(URL_GUDANG, { aksi, ...isi });
const muat = <T,>(kueri: string) => baca(`${URL_GUDANG}?${kueri}`, (j) => j as unknown as T, "Data gudang gagal dimuat.");
export function useGudang<T>(kueri: Record<string, string>) {
    const k = new URLSearchParams(kueri).toString();
    return useLoad(useCallback(() => muat<T>(k), [k]), { pertahankan: true });
}

// ---------------------------------------------------------------- jumlah per satuan
export type IsiJumlah = Record<string, string>;
/** Satuan terbesar dulu, seperti orang gudang menghitung: karton, lalu sisanya. Satuan yang belum diketahui = satu isian angka. */
const satuanUrut = (rasio: Readonly<Record<string, number>>): [string, number][] => { const s = Object.entries(rasio).sort((a, b) => b[1] - a[1]); return s.length ? s : [["", 1]]; };
/** null = belum diisi atau ada yang bukan angka. */
export function totalJumlah(isi: IsiJumlah, rasio: Readonly<Record<string, number>>): number | null {
    let n = 0, ada = false;
    for (const [satuan, kali] of satuanUrut(rasio)) {
        const t = isi[satuan]?.trim();
        if (!t) continue;
        const x = angkaIsian(t);
        if (x === null || x < 0) return null;
        n += x * kali; ada = true;
    }
    return ada ? Math.round(n * 1e4) / 1e4 : null;
}
export function JumlahSatuan({ label, rasio, isi, onUbah, help, required }: { label: string; rasio: Readonly<Record<string, number>>; isi: IsiJumlah; onUbah: (isi: IsiJumlah) => void; help?: string; required?: boolean }) {
    const satuan = satuanUrut(rasio), kecil = satuan[satuan.length - 1][0];
    return (
        <fieldset className="fi-field" style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            <legend className="fi-label" style={{ padding: 0 }}>{label}{required && <span className="fi-req" aria-hidden>*</span>}</legend>
            <div className="flex flex-wrap gap-2">{satuan.map(([s, kali]) => (
                <label key={s} className="flex items-center gap-2"><input className="fi-input fi-tnum" style={{ width: 88, textAlign: "right" }} inputMode="decimal" autoComplete="off" aria-label={`${label}${s ? `, ${s}` : ""}`} value={isi[s] ?? ""} onChange={(e) => onUbah({ ...isi, [s]: e.target.value })} />
                    {s && <span className="fi-small">{s}{kali > 1 && <span className="fi-muted"> isi {kali} {kecil}</span>}</span>}</label>))}</div>
            {help && <p className="fi-help">{help}</p>}
        </fieldset>
    );
}

// ---------------------------------------------------------------- rak
export function PilihRak({ rak, nilai, onUbah, label = "Rak", kosong = "Belum ditentukan", required, help }: { rak: readonly Rak[] | undefined; nilai: string; onUbah: (id: string) => void; label?: string; kosong?: string; required?: boolean; help?: string }) {
    const zona = [...new Set(rak?.map((r) => r.zona))];
    return (
        <FormField label={label} required={required} help={rak?.length === 0 ? "Gudang ini belum punya rak. Kepala Gudang menambahkannya di bagian Rak." : help}>
            {(a) => <select {...a} className="fi-input" value={nilai} onChange={(e) => onUbah(e.target.value)}><option value="">{kosong}</option>{zona.map((z) => <optgroup key={z} label={z}>{rak!.filter((r) => r.zona === z).map((r) => <option key={r.id} value={r.id}>{r.kode}</option>)}</optgroup>)}</select>}
        </FormField>
    );
}

// ---------------------------------------------------------------- cari barang
/**
 * Satu isian untuk tiga cara (Q153): ketik kode atau nama, tembak dengan alat pemindai (mengetik lalu Enter), atau kamera ponsel.
 * Barcode yang belum dikenal diingat sampai barangnya dipilih menurut nama, lalu ditawarkan untuk diusulkan.
 */
export function CariBarang({ nilai, onUbah, label = "Barang", bolehUsul }: { nilai: Temuan | null; onUbah: (b: Temuan | null) => void; label?: string; bolehUsul?: boolean }) {
    const [ketik, setKetik] = useState(""), [hasil, setHasil] = useState<Temuan[] | null>(null), [ket, setKet] = useState(""), [sibuk, setSibuk] = useState(false), [kamera, setKamera] = useState(false), [asing, setAsing] = useState("");
    async function cari(teks: string) {
        const q = teks.trim();
        if (q.length < 3) { setHasil(null); setKet("Ketik sedikitnya 3 huruf."); return; }
        setSibuk(true); setKet("");
        const h = await muat<{ rows: Temuan[]; barcode: boolean }>(new URLSearchParams({ bagian: "cari", cari: q }).toString());
        setSibuk(false);
        if (!h.data) { setKet(h.error ?? "Barang gagal dicari."); return; }
        const { rows, barcode } = h.data, angka = /^\d{8,14}$/.test(q);
        if (rows.length === 1 && (barcode || rows[0].no.toUpperCase() === q.toUpperCase())) { setHasil(null); setKetik(""); setAsing(""); onUbah(rows[0]); return; }
        setHasil(rows);
        if (angka && rows.length === 0) { setAsing(q); setKetik(""); setKet(`Barcode ${q} belum dikenal. Cari barangnya menurut nama.`); }
        else setKet(barcode ? "Barcode ini dipakai lebih dari satu barang. Pilih yang benar, lalu laporkan ke pembuat master barang." : rows.length === 0 ? "Tidak ada barang aktif yang cocok." : `${rows.length} barang ditemukan.`);
    }
    if (nilai) return (
        <div className="grid gap-2">
            <div className="fi-field"><span className="fi-label">{label}</span><span className="fi-btnrow"><span style={{ overflowWrap: "anywhere" }}><b>{nilai.nama}</b> <span className="fi-kode">{nilai.no}</span></span><Button variant="tertiary" onClick={() => { onUbah(null); setAsing(""); }}>Ganti</Button></span></div>
            {asing && bolehUsul && <UsulBarcode key={asing} barcode={asing} barang={nilai} onSelesai={() => setAsing("")} />}
        </div>
    );
    return (
        <div className="grid gap-2">
            {/* Bukan <form>: isian ini sering berada di dalam dialog atau formulir lain. */}
            <FormField label={label} required help="Kode, sebagian nama, atau barcode.">{(a) => <input {...a} type="search" enterKeyHint="search" autoComplete="off" className="fi-input" value={ketik} onChange={(e) => setKetik(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void cari(ketik); } }} />}</FormField>
            <div className="fi-btnrow"><Button busy={sibuk} onClick={() => void cari(ketik)}>Cari</Button>{bisaPindai() && <Button icon={<ScanBarcode className="fi-icon" aria-hidden />} onClick={() => setKamera(true)}>Pindai barcode</Button>}</div>
            <div role="status" className="fi-small">{ket}</div>
            {hasil && hasil.length > 0 && <ul aria-label="Barang yang ditemukan" style={{ ...POLOS, maxHeight: 260, overflowY: "auto" }}>{hasil.map((b) => (
                <li key={b.no}><Button variant="tertiary" onClick={() => { setHasil(null); setKet(""); onUbah(b); }}><span style={{ textAlign: "left", whiteSpace: "normal" }}>{b.nama} <span className="fi-kode">{b.no}</span></span></Button></li>))}</ul>}
            {kamera && <Pindai onTutup={() => setKamera(false)} onKode={(k) => { setKamera(false); void cari(k); }} />}
        </div>
    );
}
function UsulBarcode({ barcode, barang, onSelesai }: { barcode: string; barang: Temuan; onSelesai: () => void }) {
    const [ket, setKet] = useState<{ ok: boolean; teks: string } | null>(null), [sibuk, setSibuk] = useState(false);
    async function usul(satuan: string) {
        setSibuk(true);
        try { await tindak("barcode_usul", { barcode, itemNo: barang.no, satuan }); setKet({ ok: true, teks: "Barcode diusulkan. Bisa dipakai sesudah disetujui Kepala Gudang." }); } catch (e) { setKet({ ok: false, teks: pesan(e) }); }
        setSibuk(false);
    }
    if (ket?.ok) return <MessageStrip tone="pos" onClose={onSelesai}>{ket.teks}</MessageStrip>;
    return (
        <MessageStrip tone="info" title={`Barcode ${barcode} belum terdaftar.`} onClose={onSelesai}>
            {ket?.teks ?? "Barcode ini menempel di satuan apa?"} <span className="fi-btnrow">{Object.keys(barang.rasio).map((s) => <Button key={s} disabled={sibuk} onClick={() => void usul(s)}>{s}</Button>)}</span>
        </MessageStrip>
    );
}

/** Kelompok isian di dalam satu bagian. */
export const Isian = ({ children }: { children: ReactNode }) => <div className="grid gap-3 sm:grid-cols-2">{children}</div>;
