/*
 * Tujuan: Status pengiriman dan retur toko ini untuk Sales saat kunjungan (owner Q1026, Q1070): nota mana yang di jalan, sudah diterima, atau bermasalah, dan retur sampai tahap mana. Baca saja.
 * Caller: ./Kunjungan.tsx (di bawah langkah kunjungan). Dependensi: GET /api/form-kontrol/pengiriman, lib/pengiriman/aturan. Main Functions: PengirimanToko. Side Effects: HTTP baca.
 * Tidak tampil bila tidak ada apa pun, juga bila gagal dibaca: kartu ini pelengkap dan tidak boleh menahan kunjungan.
 */
"use client";

import { useCallback } from "react";
import { StatusBadge, type Tone } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { LABEL_HASIL, type HasilKirim } from "@/lib/pengiriman/aturan";
import type { KirimToko } from "@/lib/pengiriman/db";
import type { ReturToko } from "@/lib/retur/db";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { alasanTeks, BarangKurang } from "@/app/(dashboard)/pengiriman/bersama";
import { bacaFk } from "../../lapangan";

type Data = { kirim: KirimToko[]; retur: ReturToko[]; hariIni: string };
const LENCANA = (k: KirimToko, hariIni: string): { tone: Tone; label: string } => {
    if (k.hasil !== "menunggu") return { tone: k.hasil === "diterima" ? "pos" : k.hasil === "gagal" ? "neg" : "warn", label: LABEL_HASIL[k.hasil as HasilKirim] };
    if (k.batas < hariIni) return { tone: "neg", label: `Terlambat, batas ${tanggalPendek(k.batas)}` };
    return k.status === "disusun" ? { tone: "neu", label: `Dijadwalkan ${tanggalPendek(k.tanggalKirim)}` } : { tone: "info", label: "Dalam pengiriman" };
};
const BARIS = { borderTop: "1px solid var(--line)", paddingTop: 8 };

export function PengirimanToko({ salesCode, custCode, principle, date }: { salesCode: string; custCode: string; principle: string; date: string }) {
    const [load] = useLoad(useCallback(() => bacaFk<Data>(`/api/form-kontrol/pengiriman?${new URLSearchParams({ salesCode, custCode, principle, date })}`, (d) => ({ kirim: d.kirim, retur: d.retur, hariIni: d.hariIni }) as Data), [salesCode, custCode, principle, date]));
    const d = load.data;
    if (!d || (!d.kirim?.length && !d.retur?.length)) return null;
    return (
        <section className="fi-panel grid gap-3" aria-labelledby="judul-pengiriman">
            <h2 className="fi-title-3" id="judul-pengiriman">Pengiriman dan retur toko ini</h2>
            {d.kirim.map((k) => { const l = LENCANA(k, d.hariIni); return (
                <div key={k.nomor} style={BARIS}>
                    <span className="flex flex-wrap items-center justify-between gap-2"><span><b>{k.nomor}</b><span className="fi-codes">Faktur {tanggalPendek(k.tanggalFaktur)}</span></span><StatusBadge tone={l.tone}>{l.label}</StatusBadge></span>
                    {k.alasan && <span className="fi-small">{alasanTeks(k.alasan)}</span>}
                    {k.hasil === "sebagian" && <BarangKurang barang={k.barang} />}
                </div>); })}
            {d.retur.map((r) => (
                <div key={r.id} style={BARIS}>
                    <span className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0"><b>Retur {r.nama}</b><span className="fi-codes">{tanggalPendek(r.tanggal)}{r.srb ? `, ${r.srb}` : ""}</span></span><StatusBadge tone={r.tahap.tone} wrap>{r.tahap.label}</StatusBadge></span>
                    <span className="fi-small">Diminta {r.jumlah} {r.satuan}{r.jumlahDisetujui !== null ? `, disetujui ${r.jumlahDisetujui}` : ""}{r.diambil ? `, sudah diambil ${r.diambil}` : ""}{r.berlakuSampai && !r.diambil ? `, SRB berlaku sampai ${tanggalPendek(r.berlakuSampai)}` : ""}{r.catatan ? `. ${r.catatan}` : ""}</span>
                </div>))}
        </section>
    );
}
