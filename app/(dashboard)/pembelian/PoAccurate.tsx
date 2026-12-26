/*
 * Tujuan: PO di Accurate yang belum selesai (owner Q466): mana yang masih ditunggu dan mana yang perlu ditutup di Accurate. Hanya menampilkan; menutupnya di Accurate.
 * Caller: ./Pembelian. Dependensi: GET /api/pembelian?bagian=po. Main Functions: PoAccurate (default). Side Effects: HTTP.
 */
"use client";

import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { DaftarNilai, ListItem, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { KELOMPOK_PO } from "@/lib/pembelian/aturan";
import type { BarisDaftarPo } from "@/lib/pembelian/saran";
import { tanggalWita } from "@/lib/tampil";
import { angka, useBeli } from "./bersama";

const Lencana = ({ r }: { r: BarisDaftarPo }) => <StatusBadge tone={KELOMPOK_PO[r.kelompok].tone}>{KELOMPOK_PO[r.kelompok].label}</StatusBadge>;
const Isi = ({ r }: { r: BarisDaftarPo }) => <div className="grid gap-2"><p className="fi-small">{KELOMPOK_PO[r.kelompok].ket}{r.keterangan && ` Keterangan di Accurate: ${r.keterangan}`}</p><DaftarNilai label={`Sisa barang ${r.nomor}`} items={r.barang.map((b, i) => ({ key: String(i), nama: b.nama, ket: b.itemNo, nilai: `${angka(b.sisa, 4)} dari ${angka(b.jumlah, 4)}`, ketNilai: "satuan terkecil" }))} /></div>;
export default function PoAccurate() {
    const [load, ulang] = useBeli<{ rows: BarisDaftarPo[] }>({ bagian: "po" }), d = load.data, s = useSebagian(d?.rows ?? [], "");
    if (!d) return <Tunggu load={load} ulang={ulang} label="PO di Accurate" />;
    return (
        <Section title="PO yang belum selesai di Accurate" subtitle="Dibaca ulang tiap 3 jam dan setiap PO-nya berubah">
            <ResponsiveTable title="PO" count={d.rows.length} rows={s.tampil} rowKey={(r) => String(r.id)} status={load.status} error={load.error} onRetry={ulang} rincian={{ isi: (r) => <Isi r={r} />, nama: (r) => r.nomor }}
                columns={[{ key: "nomor", header: "Nomor", cell: (r) => <b>{r.nomor}</b> }, { key: "pemasok", header: "Pemasok", cell: (r) => r.pemasok }, { key: "tanggal", header: "Tanggal", cell: (r) => tanggalWita(r.tanggal) }, { key: "umur", header: "Umur", align: "end", cell: (r) => `${angka(r.umur)} hari` }, { key: "sisa", header: "Barang tersisa", align: "end", cell: (r) => r.barang.length }, { key: "kelompok", header: "Keadaan", cell: (r) => <Lencana r={r} /> }]}
                mobileItem={(r) => <ListItem nama={r.pemasok} title={r.nomor} amount={`${angka(r.umur)} hari`} meta={`${tanggalWita(r.tanggal)}, ${r.barang.length} barang tersisa`} badge={<Lencana r={r} />} />}
                empty={{ title: "Tidak ada PO yang belum selesai", message: "Semua PO di Accurate sudah diterima atau ditutup." }} />
            {s.lagi}
        </Section>
    );
}
