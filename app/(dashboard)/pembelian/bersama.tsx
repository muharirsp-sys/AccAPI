/*
 * Tujuan: Bagian yang dipakai semua layar pembelian: baca dan kirim, jumlah per satuan, cari barang satu divisi, dan unduh Excel. Isian dan dialognya memakai ../gudang/bersama.
 * Caller: ./Pembelian dan semua bagiannya. Dependensi: GET|POST /api/pembelian, components/fiori, xlsx. Main Functions: useBeli, tindak, isiJumlah, tulisJumlah, satuanBesar, CariBarangBeli, unduhExcel. Side Effects: HTTP; unduhan berkas.
 */
"use client";

import { useCallback, useState } from "react";
import type { IsiJumlah, Jaga } from "@/app/(dashboard)/gudang/bersama";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { keIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button } from "@/components/fiori/core";
import { FormField, useLoad } from "@/components/fiori/interactive";
import type { Barang } from "@/lib/gudang/db";

const URL_BELI = "/api/pembelian";
export type Hak = { catat: boolean; atur: boolean; harga: boolean };
/** `kabar` = pesan berhasil; angka di Perlu dikerjakan ikut dimuat ulang. */
export type Dasar = { hak: Hak; kabar: (teks: string) => void; jaga: Jaga };
export type PilihanBeli = { divisi: string[]; pemasok: { divisi: string; pemasok: string }[]; sementara: { id: number; kode: string; nama: string; principal: string; satuan: string }[] };
export const tindak = (aksi: string, isi: Record<string, unknown>) => kirim(URL_BELI, { aksi, ...isi });
const muat = <T,>(kueri: string) => baca(`${URL_BELI}?${kueri}`, (j) => j as unknown as T, "Data pembelian gagal dimuat.");
export function useBeli<T>(kueri: Record<string, string>) {
    const k = new URLSearchParams(kueri).toString();
    return useLoad(useCallback(() => muat<T>(k), [k]), { pertahankan: true });
}
export const angka = (n: number, desimal = 0) => n.toLocaleString("id-ID", { maximumFractionDigits: desimal });
export const persen = (n: number | null) => (n === null ? "-" : `${angka(n * 100, 1)}%`);

type Rasio = Readonly<Record<string, number>>;
const urut = (rasio: Rasio) => Object.entries(rasio).sort((a, b) => b[1] - a[1]);
export const satuanBesar = (rasio: Rasio) => { const [s] = urut(rasio); return s ? { nama: s[0], isi: s[1] } : { nama: "", isi: 1 }; };
/** 53 dengan karton isi 24 = { KRT: "2", PCS: "5" }. */
export function isiJumlah(n: number, rasio: Rasio): IsiJumlah {
    const isi: IsiJumlah = {}, s = urut(rasio);
    if (!s.length) return { "": keIsian(n) };
    let sisa = n;
    for (const [i, [nama, kali]] of s.entries()) {
        const x = i === s.length - 1 ? Math.round((sisa / kali) * 1e4) / 1e4 : Math.floor(sisa / kali + 1e-9);
        if (x > 0) { isi[nama] = keIsian(x); sisa = Math.round((sisa - x * kali) * 1e4) / 1e4; }
    }
    return Object.keys(isi).length ? isi : { [s[s.length - 1][0]]: "0" };
}
export const tulisJumlah = (n: number, rasio: Rasio) => Object.entries(isiJumlah(n, rasio)).map(([s, x]) => `${x} ${s}`.trim()).join(" ");

/** Barang yang akan ditulis di satu pesanan. `harga` = per satuan terkecil, null = tidak diketahui atau akun ini tidak boleh melihatnya. */
export type BarisDraf = { itemNo: string | null; sementaraId: number | null; kodePrincipal?: string; nama: string; rasio: Rasio; jumlah: number; saran: number | null; harga: number | null };
export type Draf = { divisi: string; pemasok: string; baris: BarisDraf[] };

export function CariBarangBeli({ divisi, nilai, onUbah, label = "Barang" }: { divisi: string; nilai: Pick<Barang, "no" | "nama"> | null; onUbah: (b: Barang | null) => void; label?: string }) {
    const [ketik, setKetik] = useState(""), [hasil, setHasil] = useState<Barang[] | null>(null), [ket, setKet] = useState(""), [sibuk, setSibuk] = useState(false);
    async function cari() {
        if (ketik.trim().length < 3) { setHasil(null); setKet("Ketik sedikitnya 3 huruf."); return; }
        setSibuk(true);
        const h = await muat<{ rows: Barang[] }>(new URLSearchParams({ bagian: "cari", cari: ketik.trim(), divisi }).toString());
        setSibuk(false); setHasil(h.data?.rows ?? null);
        setKet(!h.data ? h.error ?? "Barang gagal dicari." : h.data.rows.length ? `${h.data.rows.length} barang ditemukan.` : divisi ? `Tidak ada barang aktif ${divisi} yang cocok.` : "Tidak ada barang aktif yang cocok.");
    }
    if (nilai) return <div className="fi-field"><span className="fi-label">{label}</span><span className="fi-btnrow"><span style={{ overflowWrap: "anywhere" }}><b>{nilai.nama}</b> <span className="fi-kode">{nilai.no}</span></span><Button variant="tertiary" onClick={() => onUbah(null)}>Ganti</Button></span></div>;
    return (
        <div className="grid gap-2">
            {/* Bukan <form>: isian ini berada di dalam formulir lain. */}
            <FormField label={label} help="Kode atau sebagian nama.">{(a) => <input {...a} type="search" enterKeyHint="search" autoComplete="off" className="fi-input" value={ketik} onChange={(e) => setKetik(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void cari(); } }} />}</FormField>
            <div className="fi-btnrow"><Button busy={sibuk} onClick={() => void cari()}>Cari</Button><span role="status" className="fi-small">{ket}</span></div>
            {hasil && hasil.length > 0 && <ul aria-label="Barang yang ditemukan" style={{ ...POLOS, maxHeight: 260, overflowY: "auto" }}>{hasil.map((b) => (
                <li key={b.no}><Button variant="tertiary" onClick={() => { setHasil(null); setKet(""); setKetik(""); onUbah(b); }}><span style={{ textAlign: "left", whiteSpace: "normal" }}>{b.nama} <span className="fi-kode">{b.no}</span></span></Button></li>))}</ul>}
        </div>
    );
}

/** Daftar pesanan untuk dikirim ke principal, dengan kolom yang sama seperti lembar FINAL PO: kode principal, barang, jumlah karton, dan jumlah satuan terkecil. */
export async function unduhExcel(nama: string, baris: readonly BarisDraf[], denganHarga: boolean) {
    const XLSX = await import("xlsx"), wb = XLSX.utils.book_new();
    const rows = baris.map((b, i) => {
        const s = urut(b.rasio), [satuan, isi] = s.find(([, x]) => Number.isInteger(Math.round((b.jumlah / x) * 1e4) / 1e4)) ?? ["", 1], harga = b.harga === null ? null : Math.round(b.harga * isi);
        return { No: i + 1, "Kode principal": b.kodePrincipal ?? "", "Kode Accurate": b.itemNo ?? "", Barang: b.nama, Jumlah: Math.round((b.jumlah / isi) * 1e4) / 1e4, Satuan: satuan, "Isi per satuan": isi, "Total satuan terkecil": b.jumlah, "Satuan terkecil": s.at(-1)?.[0] ?? "", ...(denganHarga && { "Harga sebelum PPN": harga ?? "", Nilai: harga === null ? "" : Math.round(b.jumlah * b.harga!) }) };
    });
    const ws = XLSX.utils.json_to_sheet(rows);
    ws["!cols"] = [{ wch: 5 }, { wch: 16 }, { wch: 18 }, { wch: 46 }, { wch: 10 }, { wch: 9 }, { wch: 14 }, { wch: 20 }, { wch: 15 }, { wch: 18 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, ws, "Pesanan");
    XLSX.writeFile(wb, `${nama.replace(/[^\w .-]+/g, " ").replace(/\s+/g, " ").trim()}.xlsx`);
}
