/*
 * Tujuan: Bagian yang dipakai semua layar Pusat Aturan: baca dan kirim, nama bagian, lencana keadaan, isi satu catatan, dan pencarian catatan.
 * Caller: ./Aturan dan semua bagiannya. Dependensi: GET|POST /api/aturan, components/fiori, lib/aturan/aturan. Main Functions: useAturan, tindak, Lencana, IsiCatatanTeks, NamaCatatan, CariCatatan. Side Effects: HTTP.
 */
"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useState } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import type { Dasar as DasarKerangka } from "@/app/(dashboard)/karyawan/Kerangka";
import { Catatan, Tulis, kirimHr } from "@/app/(dashboard)/karyawan/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { Button, MessageStrip, StatusBadge, type Tone } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { KOLOM, OBJEK, STATUS_ATURAN, teksNilai, type IsiCatatan, type KeadaanAturan, type Objek } from "@/lib/aturan/aturan";

const URL_A = "/api/aturan";
export const BAGIAN = [["tugas", "Tugas saya"], ["berlaku", "Yang berlaku"], ["buatan", "Aturan yang disusun"]] as const;
export const BAGIAN_SENDIRI = [["tugas", "Tugas saya"], ["buatan", "Tanggung jawab saya"]] as const;
/** Pengganti nomor pengenal di alamat halaman saat menyusun aturan baru. */
export const BARU = "baru";
export type Dasar = DasarKerangka<(typeof BAGIAN)[number][0]>;
export type Akun = { hariIni: string; hak: { id: string; lihat: boolean; susun: boolean; sahkan: boolean } };
/** Akun ini boleh membuka Pelanggan 360. */
export const KonteksToko = createContext(false);

export const tindak = kirimHr(URL_A);
export function useAturan<T>(kueri: Record<string, string>) {
    const k = new URLSearchParams(kueri).toString();
    return useLoad(useCallback(() => baca(`${URL_A}?${k}`, (j) => j as unknown as T, "Data aturan gagal dimuat."), [k]), { pertahankan: true });
}
export const NAMA_KEADAAN: Record<KeadaanAturan, string> = { ...STATUS_ATURAN, berlaku: "Berlaku", nanti: "Belum mulai", habis: "Masa berlakunya selesai" };
const NADA: Record<KeadaanAturan, Tone> = { berlaku: "pos", nanti: "info", ajukan: "warn", draf: "neu", habis: "neu", henti: "neu", batal: "neu" };
export const Lencana = ({ k }: { k: KeadaanAturan }) => <StatusBadge tone={NADA[k]}>{NAMA_KEADAAN[k]}</StatusBadge>;

/** Tulisan orang yang disambung kalimat lain. */
export const titik = (s: string) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);
/** Isi satu catatan, hanya data yang diperiksa aturannya. */
export const isiTeks = (o: Objek, isi: IsiCatatan, kolom: readonly string[]) => [...new Set(kolom)].map((k) => `${KOLOM[o][k].nama} ${teksNilai(KOLOM[o][k], isi[k] ?? null)}`).join(", ");
export function NamaCatatan({ objek, kunci, nama }: { objek: Objek; kunci: string; nama: string }) {
    const boleh = useContext(KonteksToko);
    return objek === "toko" && boleh ? <Link className="fi-link" href={`/pelanggan?no=${encodeURIComponent(kunci)}`}>{nama}</Link> : <>{nama}</>;
}
export type Temuan = { kunci: string; nama: string; isi: IsiCatatan };
/** Mencari catatan yang benar-benar ada di data. */
export function CariCatatan({ objek, label, help, onPilih }: { objek: Objek; label: string; help?: string; onPilih: (c: Temuan) => void }) {
    const [kata, setKata] = useState(""), [hasil, setHasil] = useState<{ kata: string; rows: Temuan[] } | null>(null), [galat, setGalat] = useState(""), [sibuk, setSibuk] = useState(false), dicari = kata.trim(), pendek = dicari.length < 3;
    const cari = async () => { if (pendek || sibuk) return; setSibuk(true); setGalat(""); const r = await baca(`${URL_A}?${new URLSearchParams({ cari: objek, kata: dicari })}`, (j) => j.rows as Temuan[], "Data gagal dicari."); setSibuk(false); if (r.data === undefined) setGalat(r.error ?? "Data gagal dicari."); else setHasil({ kata: dicari, rows: r.data }); };
    return (
        <div className="grid gap-2" onKeyDown={(e) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") { e.preventDefault(); void cari(); } }}>
            <Tulis label={label} wajib={false} nilai={kata} onUbah={setKata} maks={100} help={help ?? "Tulis paling sedikit tiga huruf dari nama atau kodenya."} />
            <span className="fi-btnrow"><Button onClick={() => void cari()} busy={sibuk} disabled={pendek} disabledReason={pendek ? "Tulis paling sedikit tiga huruf" : undefined}>Cari</Button></span>
            {galat && <MessageStrip tone="neg" title="Belum bisa dicari.">{galat}</MessageStrip>}
            {hasil && (hasil.rows.length ? <ul style={POLOS} aria-label={`Hasil pencarian ${OBJEK[objek][1]}`}>{hasil.rows.map((c) => <li key={c.kunci} className="fi-btnrow" style={{ borderTop: "1px solid var(--line)", padding: "6px 0", justifyContent: "space-between" }}><span style={{ flex: "1 1 180px", minWidth: 0, overflowWrap: "anywhere" }}>{c.nama}<span className="fi-codes">{c.kunci}</span></span><Button aria-label={`Pilih ${c.nama} ${c.kunci}`} onClick={() => { onPilih(c); setHasil(null); setKata(""); }}>Pilih</Button></li>)}</ul> : <Catatan>Tidak ada yang cocok dengan &quot;{hasil.kata}&quot;.</Catatan>)}
        </div>
    );
}
