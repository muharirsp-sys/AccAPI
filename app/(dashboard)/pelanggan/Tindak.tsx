/*
 * Tujuan: Toko yang perlu ditindaklanjuti di satu divisi (P1.6, owner Q64-Q65): berisiko berhenti, menurun, tidak aktif, dan yang baru kembali membeli; urut nilai belanja biasanya.
 * Caller: ./Pelanggan. Dependensi: GET /api/pelanggan?daftar=, components/fiori. Main Functions: Tindak (default). Side Effects: HTTP, alamat halaman (?divisi=).
 */
"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { ErrorState, ListItem, ResponsiveTable, Section, Skeleton } from "@/components/fiori/core";
import { FormField, useLoad } from "@/components/fiori/interactive";
import { useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { KONDISI, type Kondisi } from "@/lib/pelanggan/aturan";
import type { BarisTindak, Tindak as Data } from "@/lib/pelanggan/db";
import { tanggalWita } from "@/lib/tampil";
import { alamatToko, angka, Lencana, rp, URL_PEL } from "./bersama";

type Pilihan = Kondisi | "kembali";
const PILIHAN: Pilihan[] = ["berisiko", "perhatian", "tidak_aktif", "kembali"];
export default function Tindak({ divisi, awal }: { divisi: string[]; awal: string }) {
    const [d, setD] = useState(divisi.includes(awal) ? awal : divisi[0]), [pilih, setPilih] = useState<Pilihan>("berisiko");
    const [load, ulang] = useLoad(useCallback(() => baca(`${URL_PEL}?daftar=${encodeURIComponent(d)}`, (j) => j as unknown as Data, "Daftar toko gagal dimuat."), [d]));
    const t = load.data?.divisi === d ? load.data : undefined, rows = (t?.rows ?? []).filter((r) => (pilih === "kembali" ? r.kembali : r.kondisi === pilih)), { tampil, lagi } = useSebagian<BarisTindak>(rows, `${d}|${pilih}`);
    const jumlah = (p: Pilihan) => (p === "kembali" ? t?.kembali : t?.jumlah[p]) ?? 0;
    return (
        <Section id="tindak" title="Perlu ditindaklanjuti" subtitle={t ? `${angka(Object.values(t.jumlah).reduce((n, x) => n + x, 0))} toko membeli dalam 6 bulan terakhir` : undefined}>
            <div className="fi-sect-in">
                <p className="fi-small fi-muted" style={{ margin: 0 }}>Tiap toko dibandingkan dengan kebiasaannya sendiri. Daftar ini untuk urutan kunjungan, bukan penilaian kredit.</p>
                <FormField label="Divisi">{(a) => <select {...a} className="fi-input" value={d} onChange={(e) => { setD(e.target.value); window.history.replaceState(null, "", `/pelanggan?lihat=tindak&divisi=${encodeURIComponent(e.target.value)}`); }}>{divisi.map((x) => <option key={x} value={x}>{x}</option>)}</select>}</FormField>
                {t && <div><div className="fi-segs" role="group" aria-label="Kondisi">{PILIHAN.map((p) => <button key={p} type="button" aria-pressed={pilih === p} onClick={() => setPilih(p)}>{p === "kembali" ? "Kembali membeli" : KONDISI[p].label} ({angka(jumlah(p))})</button>)}</div></div>}
            </div>
            {!t ? load.status === "galat" ? <ErrorState title="Daftar toko belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={6} label="Memuat daftar toko" />
                : <>
                    <ResponsiveTable<BarisTindak> title={pilih === "kembali" ? "Kembali membeli" : KONDISI[pilih].label} count={jumlah(pilih)} rows={tampil} rowKey={(r) => r.no} empty={{ title: "Tidak ada toko di kelompok ini" }}
                        columns={[{ key: "toko", header: "Toko", cell: (r) => <><Link href={alamatToko(r.no)}>{r.nama}</Link><span className="fi-codes">{r.no}{r.kategori ? `, ${r.kategori}` : ""}</span></> },
                            { key: "alasan", header: "Yang terjadi", cell: (r) => r.alasan }, { key: "kunjungan", header: "Kunjungan terakhir", secondary: true, cell: (r) => (r.kunjungan ? tanggalWita(r.kunjungan) : "Belum tercatat") },
                            { key: "biasa", header: "Belanja biasa per 30 hari", align: "end", cell: (r) => <span className="fi-tnum">{rp(r.biasa)}</span> }]}
                        mobileItem={(r) => <ListItem href={alamatToko(r.no)} nama={r.nama} amount={rp(r.biasa)} title={r.alasan} meta={r.no} badge={pilih === "kembali" ? <Lencana k={r.kondisi} /> : undefined} />} />
                    {lagi}
                    {rows.length < jumlah(pilih) && <p className="fi-small fi-muted" style={{ margin: 0, padding: "0 12px 12px" }}>Yang dimuat {angka(rows.length)} toko dengan belanja terbesar.</p>}
                </>}
        </Section>
    );
}
