/*
 * Tujuan: Riwayat satu barang (owner Q195): stok tiap gudang, letak dan tanggalnya, penjualan per bulan, dan semua kejadian terakhirnya di satu tempat.
 * Caller: ./Gudang. Dependensi: GET /api/gudang?bagian=barang, ./bersama (CariBarang). Main Functions: Barang (default). Side Effects: HTTP; alamat halaman lewat onBarang.
 */
"use client";

import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, DaftarNilai, EmptyState, Section } from "@/components/fiori/core";
import type { RiwayatBarang } from "@/lib/gudang/persediaan";
import { tanggalWita } from "@/lib/tampil";
import { CariBarang, GARIS, POLOS, useGudang, type Dasar } from "./bersama";

const namaBulan = (b: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${b}-01T00:00:00Z`));
export default function Barang({ gudang, hak, awal, onBarang }: Dasar & { awal: string; onBarang: (no: string) => void }) {
    return awal ? <Riwayat no={awal} gudang={gudang} angka={hak.angka} onGanti={() => onBarang("")} />
        : <Section title="Cari barang"><div className="fi-sect-in"><CariBarang nilai={null} onUbah={(b) => { if (b) onBarang(b.no); }} /></div></Section>;
}
function Riwayat({ no, gudang, angka, onGanti }: { no: string; gudang: string; angka: boolean; onGanti: () => void }) {
    const [load, ulang] = useGudang<RiwayatBarang>({ bagian: "barang", no, gudang }), d = load.data, cari = <Button onClick={onGanti}>Cari barang lain</Button>;
    if (!d) return <div className="grid gap-3"><Tunggu load={load} ulang={ulang} label="Riwayat barang" /><div className="fi-btnrow">{cari}</div></div>;
    return (
        <Section title={d.nama} subtitle={[d.no, d.divisi].filter(Boolean).join(", ")} actions={cari}>
            <div className="fi-sect-in grid gap-4">
                <Tunggu load={load} ulang={ulang} label="Riwayat barang" />
                <div className="grid gap-4 sm:grid-cols-2">
                    {angka && <section aria-label="Stok di Accurate"><h3 className="fi-label">Stok di Accurate</h3>{d.stok?.length ? <DaftarNilai items={d.stok.map((s) => ({ key: s.gudang, nama: s.gudang, nilai: s.jumlah, nada: s.jumlah.startsWith("minus") ? "neg" as const : undefined }))} /> : <p className="fi-small">Kosong di semua gudang.</p>}</section>}
                    <section aria-label={`Letak di ${gudang}`}><h3 className="fi-label">Letak di {gudang}</h3>{d.isi.length ? <DaftarNilai items={d.isi.map((x) => ({ key: String(x.id), nama: x.rak ?? "Tanpa rak", ket: [x.kedaluwarsa ? `Kedaluwarsa ${tanggalWita(x.kedaluwarsa)}` : "Tanpa tanggal kedaluwarsa", x.batch && `batch ${x.batch}`].filter(Boolean).join(", "), nilai: x.sisa ?? undefined }))} /> : <p className="fi-small">Belum pernah dicatat letaknya.</p>}</section>
                    {angka && <section aria-label="Penjualan per bulan"><h3 className="fi-label">Terjual per bulan, sudah dikurangi retur</h3>{d.bulan.length ? <DaftarNilai items={d.bulan.map((b) => ({ key: b.bulan, nama: namaBulan(b.bulan), nilai: b.jumlah }))} /> : <p className="fi-small">Tidak ada penjualan dalam 6 bulan.</p>}</section>}
                    <section aria-label="Barcode"><h3 className="fi-label">Barcode</h3>{d.barcode.length ? <DaftarNilai items={d.barcode.map((b) => ({ key: b.barcode, nama: b.barcode, nilai: b.satuan ?? undefined }))} /> : <p className="fi-small">Belum ada barcode.</p>}</section>
                </div>
                <section aria-label="Kejadian terakhir"><h3 className="fi-label">Kejadian terakhir</h3>
                    {d.kejadian.length === 0 ? <EmptyState title="Belum ada kejadian yang tercatat" message="LPB, barang datang, pindah gudang, retur, dan hitung stok akan muncul di sini." />
                        : <ul style={POLOS}>{d.kejadian.map((k, i) => <li key={i} style={GARIS}><b>{k.jenis}</b> <span className="fi-small fi-muted">{tanggalWita(k.pada)}{k.oleh && `, ${k.oleh}`}</span><span style={{ display: "block", overflowWrap: "anywhere" }}>{k.teks}</span></li>)}</ul>}</section>
            </div>
        </Section>
    );
}
