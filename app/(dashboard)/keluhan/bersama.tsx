/*
 * Tujuan: Bagian yang dipakai semua layar keluhan: alamat API, lencana status, pilihan jenis dan nota, serta kalimat keputusan.
 * Caller: ./Keluhan, ./Catat, visit/[custCode]/KeluhanToko, pelanggan/Toko. Dependensi: components/fiori, lib/keluhan/aturan, lib/tampil. Main Functions: LencanaKeluhan, PilihJenis, PilihNota. Side Effects: tidak ada.
 */
"use client";

import { StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { JENIS_KELUHAN, JENIS_KELUHAN_SAH, STATUS_KELUHAN, type JenisKeluhan, type StatusKeluhan } from "@/lib/keluhan/aturan";
import type { Transaksi } from "@/lib/keluhan/db";
import { rupiah } from "@/lib/promo-ui";
import { tanggalWita } from "@/lib/tampil";

export const URL_KELUHAN = "/api/keluhan";
export const LencanaKeluhan = ({ s }: { s: StatusKeluhan }) => <StatusBadge tone={STATUS_KELUHAN[s].tone}>{STATUS_KELUHAN[s].label}</StatusBadge>;

export const PilihJenis = ({ nilai, ubah }: { nilai: JenisKeluhan | ""; ubah: (j: JenisKeluhan | "") => void }) => (
    <FormField label="Jenis keluhan" required>{(a) => (
        <select {...a} className="fi-input" value={nilai} onChange={(e) => ubah(e.target.value as JenisKeluhan | "")}><option value="">Pilih jenis</option>
            {JENIS_KELUHAN_SAH.map((j) => <option key={j} value={j}>{JENIS_KELUHAN[j].label}</option>)}</select>)}</FormField>
);

/** Faktur, retur, dan SRB toko ini 120 hari terakhir. `nilai` = nomornya. */
export function PilihNota({ label, bantuan, transaksi, nilai, ubah, kosong, wajib }: { label: string; bantuan?: string; transaksi: readonly Transaksi[]; nilai: string; ubah: (nomor: string) => void; kosong: string; wajib?: boolean }) {
    const isi = (jenis: Transaksi["jenis"], judul: string) => {
        const t = transaksi.filter((x) => x.jenis === jenis);
        return t.length > 0 && <optgroup label={judul}>{t.map((x) => <option key={x.nomor} value={x.nomor}>{[x.nomor, x.tanggal && tanggalWita(x.tanggal), x.total !== null && rupiah(Math.round(x.total))].filter(Boolean).join(", ")}</option>)}</optgroup>;
    };
    return <FormField label={label} help={bantuan} required={wajib}>{(a) => <select {...a} className="fi-input" value={nilai} onChange={(e) => ubah(e.target.value)}><option value="">{kosong}</option>{isi("faktur", "Faktur")}{isi("retur", "Retur dan SRB")}</select>}</FormField>;
}
