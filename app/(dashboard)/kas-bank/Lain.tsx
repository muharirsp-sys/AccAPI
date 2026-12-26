/*
 * Tujuan: Kas dan Bank, bagian Modal kerja (owner Q313: umur persediaan, lama penagihan, jangka bayar pemasok, dan arahnya) dan Telusur (Q112: perjalanan satu dokumen sampai ke mutasi bank).
 * Caller: ./KasBank. Dependensi: GET /api/kas?bagian=modal|telusur, ./bersama. Main Functions: Modal, Telusur. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, DaftarNilai, EmptyState, ListItem, MessageStrip, ResponsiveTable, Section } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import type { BarisModal, IsiModal, IsiTelusur } from "@/lib/kas/lihat";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalWita } from "@/lib/tampil";
import { angka, useKas } from "./bersama";

const bulanTeks = (b: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${b}-01T00:00:00Z`)), hari = (n: number | null) => (n === null ? "-" : `${angka(n)} hari`);
const divisi = (r: BarisModal) => (r.divisi === "?" ? "Divisi belum diketahui" : r.divisi);
export function Modal() {
    const [load, ulang] = useKas<IsiModal>({ bagian: "modal" }), d = load.data;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Modal kerja" />;
    if (!d.bulan.length) return <Section title="Modal kerja"><EmptyState title="Belum dihitung" message="Dihitung sekali sehari di belakang layar." /></Section>;
    const [kini, lalu] = d.total, dulu = new Map(d.lalu.map((r) => [r.divisi, r])), arah = (r: BarisModal) => { const l = dulu.get(r.divisi)?.siklus ?? null; return r.siklus === null || l === null ? "" : r.siklus === l ? "Sama dengan bulan lalu" : `${r.siklus > l ? "Naik" : "Turun"} ${angka(Math.abs(r.siklus - l))} hari dari bulan lalu`; };
    const beda = (a: number | null, b: number | null | undefined) => (a === null || b === null || b === undefined ? undefined : `Bulan lalu ${angka(b)} hari`), kurang = d.cakupan.semua - d.cakupan.ada;
    return (
        <div className="grid gap-4">
            {kurang > 0 && <MessageStrip tone="warn" title={`${angka(kurang)} dari ${angka(d.cakupan.semua)} baris LPB belum punya harga beli.`}>Persediaannya masih terlalu rendah sampai harga itu selesai dibaca dari Accurate.</MessageStrip>}
            <Section title="Berapa lama uang tertahan" subtitle={`${bulanTeks(kini.bulan)}, semua divisi. Dari barang dibayar sampai uangnya diterima kembali`}>
                <div className="fi-sect-in"><DaftarNilai label="Umur modal kerja" items={[
                    { key: "stok", nama: "Umur persediaan", ket: `Persediaan ${rupiah(kini.persediaan)}`, nilai: hari(kini.stok), ketNilai: beda(kini.stok, lalu?.stok) }, { key: "tagih", nama: "Lama penagihan", ket: `Piutang ${rupiah(kini.piutang)}`, nilai: hari(kini.tagih), ketNilai: beda(kini.tagih, lalu?.tagih) },
                    { key: "bayar", nama: "Jangka bayar pemasok", ket: `Utang ${rupiah(kini.utang)}. Mengurangi lama uang tertahan`, nilai: hari(kini.bayar), ketNilai: beda(kini.bayar, lalu?.bayar) }, { key: "siklus", nama: "Uang tertahan", ket: "Umur persediaan ditambah lama penagihan, dikurangi jangka bayar", nilai: hari(kini.siklus), ketNilai: beda(kini.siklus, lalu?.siklus) }]} /></div>
            </Section>
            <Section title="Per divisi" subtitle={bulanTeks(kini.bulan)}>
                <ResponsiveTable title="Divisi" count={d.rows.length} rows={d.rows} rowKey={(r) => r.divisi}
                    columns={[{ key: "d", header: "Divisi", cell: divisi }, { key: "s", header: "Umur persediaan", align: "end", cell: (r) => hari(r.stok) }, { key: "t", header: "Lama penagihan", align: "end", cell: (r) => hari(r.tagih) }, { key: "b", header: "Jangka bayar", align: "end", cell: (r) => hari(r.bayar) }, { key: "u", header: "Uang tertahan", align: "end", cell: (r) => <><b>{hari(r.siklus)}</b>{arah(r) && <><br /><span className="fi-small fi-muted">{arah(r)}</span></>}</> },
                        { key: "p", header: "Persediaan", align: "end", secondary: true, cell: (r) => rupiah(r.persediaan) }, { key: "i", header: "Piutang", align: "end", secondary: true, cell: (r) => rupiah(r.piutang) }, { key: "h", header: "Utang", align: "end", secondary: true, cell: (r) => rupiah(r.utang) }]}
                    mobileItem={(r) => <ListItem nama={divisi(r)} amount={hari(r.siklus)} title={`Persediaan ${hari(r.stok)}, penagihan ${hari(r.tagih)}, jangka bayar ${hari(r.bayar)}`} meta={arah(r) || undefined} />} empty={{ title: "Belum ada divisi" }} />
            </Section>
            {d.total.length > 1 && <Section title="Dari bulan ke bulan"><ResponsiveTable title="Bulan" rows={d.total} rowKey={(r) => r.bulan}
                columns={[{ key: "b", header: "Bulan", cell: (r) => bulanTeks(r.bulan) }, { key: "s", header: "Umur persediaan", align: "end", cell: (r) => hari(r.stok) }, { key: "t", header: "Lama penagihan", align: "end", cell: (r) => hari(r.tagih) }, { key: "j", header: "Jangka bayar", align: "end", cell: (r) => hari(r.bayar) }, { key: "u", header: "Uang tertahan", align: "end", cell: (r) => <b>{hari(r.siklus)}</b> }]}
                mobileItem={(r) => <ListItem nama={bulanTeks(r.bulan)} amount={hari(r.siklus)} title={`Persediaan ${hari(r.stok)}, penagihan ${hari(r.tagih)}, jangka bayar ${hari(r.bayar)}`} />} empty={{ title: "Belum ada" }} /></Section>}
        </div>
    );
}

export function Telusur() {
    const [ketik, setKetik] = useState(""), [cari, setCari] = useState("");
    return (
        <Section title="Telusuri dokumen" subtitle="Dari faktur sampai uangnya terlihat di rekening bank">
            <form className="fi-sect-in" onSubmit={(e) => { e.preventDefault(); setCari(ketik.trim()); }}><div className="flex flex-wrap items-end gap-3"><div style={{ flex: "1 1 220px", maxWidth: 420 }}><FormField label="Nomor faktur penjualan atau LPB">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" value={ketik} onChange={(e) => setKetik(e.target.value)} />}</FormField></div><Button type="submit" variant="primary" disabled={ketik.trim().length < 4} disabledReason="Ketik sedikitnya 4 huruf atau angka">Telusuri</Button></div></form>
            {cari.length >= 4 ? <Hasil key={cari} cari={cari} /> : <EmptyState title="Ketik nomor dokumennya" message="Faktur, pelunasan, giro, pengajuan, pembayaran, dan mutasi banknya ditampilkan berurutan." />}
        </Section>
    );
}
function Hasil({ cari }: { cari: string }) {
    const [load, ulang] = useKas<IsiTelusur>({ bagian: "telusur", cari }), d = load.data;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Perjalanan dokumen" />;
    if (!d.temuan.length) return <EmptyState title="Dokumen tidak ditemukan" message={`Tidak ada faktur penjualan atau faktur pembelian bernomor ${cari}. Faktur pembelian yang lunas lebih dari 400 hari lalu tidak disimpan di sini.`} />;
    return <div className="fi-sect-in grid gap-5">{d.temuan.map((t) => (
        <article key={`${t.jenis}${t.judul}`}>
            <h3 style={{ margin: 0 }}>{t.pihak}</h3><p className="fi-small fi-muted" style={{ margin: "2px 0 0" }}>{t.jenis === "jual" ? "Faktur penjualan" : "Faktur pembelian"} {t.judul}. {t.sisa > 0.5 ? `Belum lunas ${rupiah(t.sisa)}` : "Lunas"}</p>
            <DaftarNilai label={`Perjalanan ${t.judul}`} items={t.langkah.map((l, i) => ({ key: String(i), nama: l.nama, ket: [l.nomor, l.ket].filter(Boolean).join(". "), nilai: rupiah(l.nilai), ketNilai: tanggalWita(l.tanggal) }))} />
            {t.ujung && <p className="fi-small" style={{ margin: "8px 0 0" }}>{t.ujung}</p>}
        </article>))}</div>;
}
