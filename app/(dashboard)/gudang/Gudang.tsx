/*
 * Tujuan: Layar isi gudang (owner Q148, Q149): pilih gudang, lalu pekerjaan akun ini lebih dulu; bagian lain dibuka dari daftar pekerjaan atau tombol bagian.
 * Caller: ./page.tsx. Dependensi: GET /api/gudang?bagian=ringkas, ./bersama, tiap bagian. Main Functions: Gudang (default), Kerja. Side Effects: HTTP, alamat halaman.
 */
"use client";

import { useMemo, useRef, useState } from "react";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { EmptyState, ListItem, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import type { Tugas } from "@/lib/gudang/persediaan";
import Atur from "./Atur";
import Barang from "./Barang";
import Datang from "./Datang";
import Hitung from "./Hitung";
import Masalah from "./Masalah";
import Pindah from "./Pindah";
import RakIsi from "./RakIsi";
import Tanggal from "./Tanggal";
import { useGudang, type Dasar, type Hak, type Jaga } from "./bersama";

const BAGIAN = { kerja: "Perlu dikerjakan", datang: "Barang datang", rak: "Rak", masalah: "Barang bermasalah", hitung: "Hitung stok", pindah: "Pindah gudang", tanggal: "Kedaluwarsa", barang: "Cari barang", barcode: "Barcode dan aturan" } as const;
type Bagian = keyof typeof BAGIAN;
type Ringkas = { gudang: string[]; /** Gudang yang pekerjaannya ada di jawaban ini. */ untuk: string; tugas: Tugas[]; hak: Hak };
const TANPA_HAK: Hak = { angka: false, catat: false, atur: false, setuju: false };

export default function Gudang({ bagianAwal, gudangAwal, barangAwal }: { bagianAwal: string; gudangAwal: string; barangAwal: string }) {
    const [gudang, setGudang] = useState(gudangAwal), [pilih, setPilih] = useState<Bagian>(barangAwal ? "barang" : Object.hasOwn(BAGIAN, bagianAwal) ? bagianAwal as Bagian : "kerja"), [teks, setTeks] = useState(""), [no, setNo] = useState(barangAwal);
    const [load, ulang] = useGudang<Ringkas>({ bagian: "ringkas", ...(gudang && { gudang }) }), d = load.data, hak = d?.hak ?? TANPA_HAK, ini = gudang || d?.gudang[0] || "";
    const boleh = (Object.keys(BAGIAN) as Bagian[]).filter((b) => (b === "tanggal" ? hak.angka : b === "barcode" ? hak.atur : true)), bagian = boleh.includes(pilih) ? pilih : "kerja";
    const alamat = (b: Bagian, g: string, barang = "") => window.history.replaceState(null, "", `/gudang?${new URLSearchParams({ bagian: b, ...(g && { gudang: g }), ...(barang && { barang }) })}`);
    const terisi = useRef(false), [lanjut, setLanjut] = useState<(() => void) | null>(null);
    const jaga = useMemo<Jaga>(() => ({ isian: (x) => { terisi.current = x; }, tanya: (f) => { if (terisi.current) setLanjut(() => f); else f(); } }), []);
    const pindah = (b: Bagian, barang = "") => { if (b !== bagian || barang !== no) jaga.tanya(() => { setPilih(b); setNo(barang); setTeks(""); alamat(b, gudang, barang); }); };
    const dasar: Dasar = { gudang: ini, hak, kabar: (t) => { setTeks(t); ulang(); }, jaga };
    return (
        <div className="fi-page">
            <header className="fi-page-head">
                <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Gudang</span></li><li><span aria-current="page">Isi Gudang</span></li></ol></nav>
                <div className="fi-page-bar"><h1>Isi Gudang</h1></div>
                <p>Catatan petugas tentang barang di gudang. Jumlah resminya tetap di Accurate.</p>
                {d && <div className="flex flex-wrap items-end gap-3">
                    {d.gudang.length > 1 && <div style={{ flex: "0 1 140px" }}><FormField label="Gudang">{(a) => <select {...a} className="fi-input" value={ini} onChange={(e) => { const g = e.target.value; jaga.tanya(() => { setGudang(g); setTeks(""); alamat(bagian, g); }); }}>{d.gudang.map((g) => <option key={g}>{g}</option>)}</select>}</FormField></div>}
                    <div className="sm:hidden" style={{ flex: "1 1 180px" }}><FormField label="Bagian">{(a) => <select {...a} className="fi-input" value={bagian} onChange={(e) => pindah(e.target.value as Bagian)}>{boleh.map((b) => <option key={b} value={b}>{BAGIAN[b]}</option>)}</select>}</FormField></div>
                    <div className="hidden sm:block"><div className="fi-segs" role="group" aria-label="Bagian">{boleh.map((b) => <button key={b} type="button" aria-pressed={bagian === b} onClick={() => pindah(b)}>{BAGIAN[b]}</button>)}</div></div>
                </div>}
            </header>
            {teks && <MessageStrip tone="pos" onClose={() => setTeks("")}>{teks}</MessageStrip>}
            <Tunggu load={bagian === "kerja" && d?.untuk !== ini ? { ...load, data: undefined } : load} ulang={ulang} label="Isi gudang" />
            {d && <div key={ini}>
                {bagian === "kerja" && d.untuk === ini && <Kerja tugas={d.tugas} onBuka={pindah} />}
                {bagian === "datang" && <Datang {...dasar} />}
                {bagian === "rak" && <RakIsi {...dasar} />}
                {bagian === "masalah" && <Masalah {...dasar} />}
                {bagian === "hitung" && <Hitung {...dasar} />}
                {bagian === "pindah" && <Pindah {...dasar} />}
                {bagian === "tanggal" && <Tanggal {...dasar} onBarang={(x) => pindah("barang", x)} />}
                {bagian === "barang" && <Barang key={no} {...dasar} awal={no} onBarang={(x) => { setNo(x); alamat("barang", gudang, x); }} />}
                {bagian === "barcode" && <Atur {...dasar} />}
            </div>}
            {/* Selalu terpasang: saat ditutup, fokus kembali ke isian yang ditinggalkan. */}
            <ConfirmDialog open={lanjut !== null} onClose={() => setLanjut(null)} title="Tinggalkan isian ini?" description="Yang sudah diisi belum disimpan dan akan hilang." confirmLabel="Tinggalkan" cancelLabel="Lanjut mengisi" tone="negative" onConfirm={() => { setLanjut(null); lanjut?.(); }} />
        </div>
    );
}

function Kerja({ tugas, onBuka }: { tugas: Tugas[]; onBuka: (b: Bagian) => void }) {
    return (
        <Section title="Perlu dikerjakan" subtitle={tugas.length ? "Menurut izin akun Anda, di gudang ini" : undefined}>
            {tugas.length === 0 ? <EmptyState title="Tidak ada yang menunggu Anda di gudang ini" message="Pekerjaan baru muncul di sini. Bagian lain tetap bisa dibuka dari tombol di atas." />
                : <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>{tugas.map((t) => <li key={t.kunci}><ListItem nama={t.judul} title={t.ket} amount={<StatusBadge tone={t.mendesak ? "neg" : "warn"}>{t.jumlah}</StatusBadge>} onClick={() => onBuka(t.bagian)} /></li>)}</ul>}
        </Section>
    );
}
