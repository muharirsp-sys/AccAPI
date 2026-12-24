/*
 * Tujuan: Bagian yang dipakai semua layar pengiriman: baca, kirim tindakan, lencana status, dan rincian barang yang tidak diterima.
 * Caller: ./Pengiriman, ./[id]/*, ./jalan/*, ../retur, kartu kunjungan. Dependensi: /api/pengiriman, lib/pengiriman/aturan, components/fiori.
 * Main Functions: bacaKirim, tindakKirim, LencanaJalan, LencanaHasil, BarangKurang, BarisPonsel, alasanTeks. Side Effects: HTTP.
 */
import type { ComponentProps, ReactNode } from "react";
import { ListItem, StatusBadge, type Tone } from "@/components/fiori/core";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { ALASAN_GAGAL, ALASAN_TOLAK, LABEL_HASIL, LABEL_JALAN, type HasilKirim, type StatusJalan } from "@/lib/pengiriman/aturan";

export const URL_KIRIM = "/api/pengiriman";
export const bacaKirim = <T,>(kueri: string, umum = "Data pengiriman gagal dimuat.") => baca(`${URL_KIRIM}${kueri}`, (j) => j as unknown as T, umum);
export const tindakKirim = (aksi: string, isi: Record<string, unknown>) => kirim(URL_KIRIM, { aksi, ...isi });
export const angka = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 4 });
export const rp = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`;
export const fotoKirim = (nama: string) => `${URL_KIRIM}/foto/${nama}`;
export const alasanTeks = (a: string | null) => (a ? ALASAN_GAGAL[a] ?? ALASAN_TOLAK[a] ?? a : "");

const NADA_JALAN: Record<StatusJalan, Tone> = { disusun: "neu", berangkat: "info", kembali: "warn", ditutup: "pos", dibatalkan: "neu" };
export const LencanaJalan = ({ s }: { s: StatusJalan }) => <StatusBadge tone={NADA_JALAN[s]}>{LABEL_JALAN[s]}</StatusBadge>;
const NADA_HASIL: Record<HasilKirim, Tone> = { menunggu: "neu", diterima: "pos", sebagian: "warn", gagal: "neg" };
export const LencanaHasil = ({ h }: { h: HasilKirim }) => <StatusBadge tone={NADA_HASIL[h]}>{LABEL_HASIL[h]}</StatusBadge>;

/** Baris daftar di ponsel: kotak centang (bila daftarnya bisa dipilih) dan tombol berada di dalam barisnya. */
export function BarisPonsel({ aksi, pilih, ...x }: ComponentProps<typeof ListItem> & { aksi?: ReactNode; pilih?: { label: string; set: ReadonlySet<string>; kunci: string; ganti: (next: Set<string>) => void } }) {
    const ganti = () => { if (!pilih) return; const next = new Set(pilih.set); if (!next.delete(pilih.kunci)) next.add(pilih.kunci); pilih.ganti(next); };
    return (
        <div className="fi-wl-row" style={pilih ? { gridTemplateColumns: "auto minmax(0, 1fr)", paddingLeft: 4 } : undefined}>
            {pilih && <label className="fi-check" style={{ minWidth: 44, justifyContent: "center" }}><input type="checkbox" aria-label={pilih.label} checked={pilih.set.has(pilih.kunci)} onChange={ganti} /></label>}
            <ListItem {...x} />
            {aksi && <span className="fi-btnrow" style={{ gridColumn: "1 / -1", padding: "0 16px 12px" }}>{aksi}</span>}
        </div>
    );
}

/** Barang yang tidak diterima penuh, satu kalimat per barang. */
export function BarangKurang({ barang }: { barang: readonly { nama: string; satuan: string; dikirim: number; diterima: number | null; alasan: string | null }[] }) {
    if (!barang.length) return null;
    return <ul className="fi-small" style={{ margin: "4px 0 0", paddingLeft: 18 }}>{barang.map((b, i) => <li key={i}>{b.nama}: {b.diterima === null ? "jumlah diterima belum diisi" : `diterima ${angka(b.diterima)} dari ${angka(b.dikirim)} ${b.satuan}`}{b.alasan ? `, ${alasanTeks(b.alasan).toLowerCase()}` : ""}</li>)}</ul>;
}
