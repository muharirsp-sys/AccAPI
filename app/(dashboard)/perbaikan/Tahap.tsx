/*
 * Tujuan: Lama tiap tahap order, faktur, dan kasus (owner Q855): 28 hari terakhir dibandingkan 28 hari sebelumnya, dari catatan waktu di aplikasi.
 * Caller: ./Perbaikan. Dependensi: GET ?bagian=tahap /api/perbaikan. Main Functions: Tahap (default), lamaTeks. Side Effects: HTTP.
 */
"use client";

import { Catatan } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { ListItem, MessageStrip, ResponsiveTable } from "@/components/fiori/core";
import type { BarisTahap, LamaTahap } from "@/lib/perbaikan/tahap";
import { tanggalWita } from "@/lib/tampil";
import { usePerbaikan, type Akun } from "./bersama";

const satu = (n: number) => angka(Math.round(n * 10) / 10);
export const lamaTeks = (menit: number) => (menit < 1 ? "kurang dari 1 menit" : menit < 120 ? `${satu(menit)} menit` : menit < 2880 ? `${satu(menit / 60)} jam` : `${satu(menit / 1440)} hari`);
const banding = ({ kini: k, lalu: l }: BarisTahap) => {
    if (!k.jumlah || !l.jumlah) return "Belum bisa dibandingkan";
    const beda = l.tengah ? Math.round(((k.tengah - l.tengah) / l.tengah) * 100) : k.tengah ? 100 : 0;
    return Math.abs(beda) < 1 ? "Tetap" : `${angka(Math.abs(beda))}% lebih ${beda < 0 ? "cepat" : "lama"}`;
};
function Tabel({ judul, rows, kosong }: { judul: string; rows: BarisTahap[]; kosong: string }) {
    const isi = (r: BarisTahap, x: number) => (r.kini.jumlah ? lamaTeks(x) : "-");
    return <ResponsiveTable title={judul} rows={rows} rowKey={(r) => r.kode} status="siap"
        columns={[
            { key: "nama", header: "Tahap", cell: (r) => r.nama },
            { key: "tengah", header: "Biasanya", align: "end", cell: (r) => isi(r, r.kini.tengah) },
            { key: "lama", header: "Yang paling lama", align: "end", cell: (r) => isi(r, r.kini.lama) },
            { key: "jumlah", header: "Jumlah", align: "end", cell: (r) => `${angka(r.kini.jumlah)} ${r.satuan}` },
            { key: "lalu", header: "28 hari sebelumnya", align: "end", cell: (r) => (r.lalu.jumlah ? `${lamaTeks(r.lalu.tengah)}, ${angka(r.lalu.jumlah)} ${r.satuan}` : "Belum ada") },
            { key: "beda", header: "Perubahan", cell: banding },
        ]}
        mobileItem={(r) => <ListItem nama={r.nama} title={r.kini.jumlah ? `Biasanya ${lamaTeks(r.kini.tengah)}` : "Belum ada catatan"} meta={r.kini.jumlah ? `${angka(r.kini.jumlah)} ${r.satuan}. Yang paling lama ${isi(r, r.kini.lama)}. ${banding(r)}${r.lalu.jumlah ? `, sebelumnya ${lamaTeks(r.lalu.tengah)}` : ""}` : undefined} />}
        empty={{ title: "Belum ada catatan", message: kosong }} />;
}
export default function Tahap() {
    const [load, ulang] = usePerbaikan<Akun & LamaTahap>({ bagian: "tahap" }), d = load.data;
    // Yang paling banyak memakan waktu bila lamanya dikalikan jumlahnya.
    const berat = d && [...d.rows].filter((r) => r.kini.jumlah).sort((a, b) => b.kini.rata * b.kini.jumlah - a.kini.rata * a.kini.jumlah)[0];
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Lama tiap tahap" />
            {d && <>
                {berat && <MessageStrip tone="info" title={`Waktu tunggu terbesar: ${berat.nama}.`}>{angka(berat.kini.jumlah)} {berat.satuan}, rata-rata {lamaTeks(berat.kini.rata)}. Waktu tunggu belum tentu waktu kerja; malam dan hari libur ikut terhitung.</MessageStrip>}
                <Tabel judul={`${tanggalWita(d.kini.dari)} sampai ${tanggalWita(d.kini.sampai)}`} rows={d.rows} kosong="Catatan waktunya belum ada." />
                <Tabel judul="Kasus menurut jenisnya" rows={d.jenis} kosong="Belum ada kasus yang selesai dalam 56 hari terakhir." />
                <div><Catatan>Biasanya = separuh pekerjaan selesai lebih cepat dari angka ini. Yang paling lama = satu dari sepuluh pekerjaan lebih lama dari angka ini. Dihitung saat tahapnya selesai, dari waktu yang tercatat di aplikasi. Order yang berkasnya tidak diunggah lewat Order Principal tidak ikut di tahap unggahan.</Catatan></div>
            </>}
        </div>
    );
}
