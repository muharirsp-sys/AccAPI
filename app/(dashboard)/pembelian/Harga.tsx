/*
 * Tujuan: Harga beli yang berubah di LPB 30 hari terakhir dan akibatnya ke margin (owner Q464).
 * Caller: ./Pembelian (hanya pembelian.harga). Dependensi: GET /api/pembelian?bagian=harga. Main Functions: Harga (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Isian } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { rupiah } from "@/lib/laporan-harian/ui";
import type { BarisHarga } from "@/lib/pembelian/saran";
import { tanggalWita } from "@/lib/tampil";
import { angka, persen, useBeli } from "./bersama";

const Ubahan = ({ r }: { r: BarisHarga }) => <StatusBadge tone={r.persen > 0 ? "neg" : "pos"}>{`${r.persen > 0 ? "Naik" : "Turun"} ${angka(Math.abs(r.persen) * 100, 1)}%`}</StatusBadge>;
const margin = (r: BarisHarga) => (r.marginLama === null || r.marginBaru === null ? "Belum ada penjualan" : `${persen(r.marginLama)} menjadi ${persen(r.marginBaru)}`);
export default function Harga() {
    const [load, ulang] = useBeli<{ rows: BarisHarga[]; belumTerbaca: number }>({ bagian: "harga" }), d = load.data, [divisi, setDivisi] = useState(""), [arah, setArah] = useState<"" | "naik" | "turun">(""), rows = (d?.rows ?? []).filter((r) => (!divisi || r.divisi === divisi) && (!arah || (r.persen > 0) === (arah === "naik"))), s = useSebagian(rows, `${divisi}|${arah}`);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Harga beli" />;
    return (
        <Section title="Harga beli yang berubah" subtitle="LPB 30 hari terakhir dibandingkan dengan LPB barang itu sebelumnya, sebelum PPN dan sesudah potongan">
            <div className="fi-sect-in grid gap-3">
                {d.belumTerbaca > 0 && <MessageStrip tone="warn" title={`${angka(d.belumTerbaca)} baris LPB belum punya harga.`}>LPB itu masih menunggu dibaca ulang dari Accurate, jadi perubahannya belum tampil di sini.</MessageStrip>}
                <Isian><FormField label="Divisi">{(a) => <select {...a} className="fi-input" value={divisi} onChange={(e) => setDivisi(e.target.value)}><option value="">Semua divisi</option>{[...new Set(d.rows.map((r) => r.divisi))].sort().map((x) => <option key={x}>{x}</option>)}</select>}</FormField>
                    <FormField label="Perubahan">{(a) => <select {...a} className="fi-input" value={arah} onChange={(e) => setArah(e.target.value as typeof arah)}><option value="">Naik dan turun</option><option value="naik">Naik</option><option value="turun">Turun</option></select>}</FormField></Isian>
            </div>
            <ResponsiveTable title="Barang" count={rows.length} rows={s.tampil} rowKey={(r) => `${r.nomor}|${r.itemNo}`} status={load.status} error={load.error} onRetry={ulang}
                columns={[{ key: "nama", header: "Barang", cell: (r) => <>{r.nama} <span className="fi-kode">{r.itemNo}</span></> }, { key: "lama", header: "Harga sebelumnya", align: "end", cell: (r) => rupiah(r.lama) }, { key: "baru", header: "Harga baru", align: "end", cell: (r) => `${rupiah(r.baru)}${r.satuan ? ` per ${r.satuan}` : ""}` }, { key: "ubah", header: "Perubahan", cell: (r) => <Ubahan r={r} /> },
                    { key: "margin", header: "Margin sebelum promo", cell: margin }, { key: "lpb", header: "LPB", secondary: true, cell: (r) => `${r.nomor}, ${tanggalWita(r.tanggal)}` }]}
                mobileItem={(r) => <ListItem doc={r.itemNo} title={r.nama} amount={rupiah(r.baru)} meta={`dari ${rupiah(r.lama)}${r.satuan ? ` per ${r.satuan}` : ""}, margin ${margin(r).toLowerCase()}, ${r.nomor}`} badge={<Ubahan r={r} />} />}
                empty={{ title: "Tidak ada harga yang berubah", message: divisi || arah ? "Coba pilihan lain." : "Harga semua barang di LPB 30 hari terakhir sama dengan sebelumnya." }} />
            {s.lagi}
        </Section>
    );
}
