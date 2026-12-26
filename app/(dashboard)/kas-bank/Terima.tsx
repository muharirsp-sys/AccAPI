/*
 * Tujuan: Kas dan Bank, bagian Penerimaan (owner Q309): tagihan tiap toko, jatuh tempo resminya, dan perkiraan bayarnya menurut kebiasaan toko itu, ditulis terpisah.
 * Caller: ./KasBank. Dependensi: GET /api/kas?bagian=terima|toko, ./bersama. Main Functions: Terima (default), Toko. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, DaftarNilai, ListItem, ResponsiveTable, Section } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { labelAlasanTagih } from "@/lib/form-kontrol/constants";
import type { BarisTerima, IsiTerima, IsiToko } from "@/lib/kas/lihat";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalWita } from "@/lib/tampil";
import { angka, useKas } from "./bersama";

const kebiasaan = (r: BarisTerima) => (r.umur === null ? "Belum cukup riwayat" : `Umur ${r.umur} hari, paling lama ${r.umurAkhir} hari`);
const kira = (r: BarisTerima) => (r.kira ? tanggalWita(r.kira) : r.umur === null ? "Belum cukup riwayat" : "Sudah lewat dari kebiasaannya");
export default function Terima() {
    const [ketik, setKetik] = useState(""), [cari, setCari] = useState(""), [load, ulang] = useKas<IsiTerima>({ bagian: "terima", cari }), d = load.data, s = useSebagian(d?.rows ?? [], cari);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Penerimaan" />;
    return (
        <Section title="Tagihan per toko" subtitle={`${angka(d.semua)} toko${d.semua > d.rows.length ? `, ${angka(d.rows.length)} tagihan terbesar ditampilkan` : ""}. Jatuh tempo resmi dan perkiraan bayar ditulis terpisah`}>
            <form className="fi-sect-in" onSubmit={(e) => { e.preventDefault(); setCari(ketik.trim()); }}><div className="flex flex-wrap items-end gap-3"><div style={{ flex: "1 1 220px", maxWidth: 420 }}><FormField label="Cari toko (kode atau nama)">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" value={ketik} onChange={(e) => { setKetik(e.target.value); if (!e.target.value) setCari(""); }} />}</FormField></div><Button type="submit" busy={load.status === "memuat"}>Cari</Button></div></form>
            <ResponsiveTable title="Toko" count={d.rows.length} rows={s.tampil} rowKey={(r) => r.kode} status={load.status} error={load.error} onRetry={ulang} rincian={{ nama: (r) => r.nama, isi: (r) => <Toko kode={r.kode} /> }}
                columns={[{ key: "nama", header: "Toko", cell: (r) => <>{r.nama} <span className="fi-kode">{r.kode}</span></> }, { key: "sisa", header: "Belum lunas", align: "end", cell: (r) => <>{rupiah(r.sisa)}<br /><span className="fi-small fi-muted">{angka(r.faktur)} faktur</span></> }, { key: "lewat", header: "Lewat jatuh tempo", align: "end", cell: (r) => (r.lewat ? rupiah(r.lewat) : "-") },
                    { key: "tempo", header: "Jatuh tempo terdekat", cell: (r) => tanggalWita(r.tempo) }, { key: "kira", header: "Perkiraan bayar terdekat", cell: kira }, { key: "biasa", header: "Kebiasaan bayar", secondary: true, cell: kebiasaan }]}
                mobileItem={(r) => <ListItem doc={r.kode} title={r.nama} amount={rupiah(r.sisa)} meta={`${angka(r.faktur)} faktur${r.lewat ? `, lewat ${rupiah(r.lewat)}` : ""}. Jatuh tempo ${tanggalWita(r.tempo)}. Perkiraan bayar: ${kira(r).toLowerCase()}`} />}
                empty={{ title: cari ? "Toko tidak ditemukan" : "Tidak ada tagihan", message: cari ? "Periksa ejaannya, atau cari dengan kodenya. Toko tanpa tagihan tidak tampil." : "Semua faktur sudah lunas." }} />
            {s.lagi}
        </Section>
    );
}
function Toko({ kode }: { kode: string }) {
    const [load, ulang] = useKas<IsiToko>({ bagian: "toko", kode }), d = load.data;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Tagihan toko" />;
    return (
        <div className="grid gap-4 md:grid-cols-2">
            <div><h3 className="fi-small fi-muted" style={{ margin: 0 }}>Faktur belum lunas</h3><DaftarNilai label="Faktur belum lunas" items={d.faktur.map((f) => ({ key: String(f.id), nama: f.nomor, ket: `Jatuh tempo ${tanggalWita(f.tempo)}`, nilai: rupiah(f.sisa), ketNilai: f.kira ? `Diperkirakan ${tanggalWita(f.kira)}` : d.kebiasaan ? "Lewat dari kebiasaannya" : "" }))} /></div>
            <div className="grid gap-4" style={{ alignContent: "start" }}>
                <div><h3 className="fi-small fi-muted" style={{ margin: 0 }}>Kebiasaan bayar</h3>{d.kebiasaan ? <p style={{ margin: "8px 0 0" }}>Dari {angka(d.kebiasaan.faktur)} faktur yang sudah dibayar: biasanya umur {d.kebiasaan.umur} hari, paling cepat {d.kebiasaan.awal}, paling lama {d.kebiasaan.akhir}. {d.kebiasaan.lewat > 0 ? `Biasanya ${d.kebiasaan.lewat} hari lewat jatuh tempo.` : "Biasanya tidak lewat jatuh tempo."}</p> : <p style={{ margin: "8px 0 0" }}>Belum cukup riwayat. Perkiraannya memakai kebiasaan divisinya.</p>}</div>
                <div><h3 className="fi-small fi-muted" style={{ margin: 0 }}>Hasil tagihan kunjungan 60 hari</h3>{d.tagih.length ? <DaftarNilai label="Hasil tagihan" items={d.tagih.map((t) => ({ key: t.tanggal, nama: tanggalWita(t.tanggal), ket: t.status === "tertagih" ? undefined : `${labelAlasanTagih(t.alasan)}${t.catatan ? `. ${t.catatan}` : ""}`, nilai: t.status === "tertagih" ? rupiah(t.nominal ?? 0) : "Tidak tertagih" }))} /> : <p style={{ margin: "8px 0 0" }}>Belum ada catatan tagihan dari kunjungan Sales.</p>}</div>
            </div>
        </div>
    );
}
