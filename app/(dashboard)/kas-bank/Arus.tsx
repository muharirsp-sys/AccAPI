/*
 * Tujuan: Kas dan Bank, bagian Arus kas (owner Q110, Q308-Q311): tiga keadaan, kapan dan berapa kas kurang beserta sebab dan langkahnya, rincian sumber, dan seberapa tepat perkiraan yang lalu.
 * Caller: ./KasBank. Dependensi: GET /api/kas?bagian=arus, ./Grafik, ./bersama. Main Functions: Arus (default), Kekurangan. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { DaftarNilai, EmptyState, ListItem, MessageStrip, ResponsiveTable, Section } from "@/components/fiori/core";
import { HORIZON, type Sebab } from "@/lib/kas/aturan";
import type { IsiArus, Kelompok } from "@/lib/kas/lihat";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalWita } from "@/lib/tampil";
import Grafik from "./Grafik";
import { BelumSaldo, angka, rentang, useKas, type Dasar } from "./bersama";

type Kurang = { mulai: string; nilai: number; pada: string };
const lamaSisih = (u: Kelompok) => (u.n ? `${angka(u.n)} faktur pembelian lama senilai ${rupiah(u.nilai)} tidak ikut dihitung.` : "");
const Angka = ({ label, n }: { label: string; n: number }) => <><span className="fi-small fi-muted">{label}</span> {rupiah(n)}</>;
export default function Arus({ onBuka }: Dasar) {
    const [hari, setHari] = useState(30), [load, ulang] = useKas<IsiArus>({ bagian: "arus", hari: String(hari) }), d = load.data;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Arus kas" />;
    const ada = d.saldo !== null, u = d.skenario.find((s) => s.kode === "utama")!, hati = d.skenario.find((s) => s.kode === "hati")!, r = d.rincian;
    return (
        <div className="grid gap-4" aria-busy={load.status === "memuat"} style={load.status === "memuat" ? { opacity: 0.6 } : undefined}>
            <Tunggu load={load} ulang={ulang} label="Arus kas" />
            <div className="fi-segs" role="group" aria-label="Jangka waktu" style={{ flexWrap: "wrap", justifySelf: "start" }}>{HORIZON.map((h) => <button key={h.hari} type="button" aria-pressed={hari === h.hari} onClick={() => setHari(h.hari)}>{h.label}</button>)}</div>
            {!ada && <BelumSaldo belum={d.belum} onBuka={onBuka} akibat="Uang masuk dan keluar sudah bisa dilihat, tetapi saldo dan kekurangannya belum bisa dihitung." />}
            {!d.adaRencana && <MessageStrip tone="warn" title="Pengeluaran rutin belum diisi.">Gaji, sewa, pajak, dan cicilan belum ikut dihitung, jadi perkiraan ini masih terlalu longgar. Isi di bagian Atur.</MessageStrip>}
            {ada && (u.kurang || hati.kurang) && <Kekurangan judul={u.kurang ? "Kas diperkirakan kurang" : "Kas kurang bila keadaannya lebih buruk"} ket={u.kurang ? "Menurut keadaan utama" : "Menurut keadaan hati-hati. Pada keadaan utama kas masih cukup"} kurang={(u.kurang ?? hati.kurang)!} sebab={d.sebab} langkah={d.langkah} />}
            <Section title="Perkiraan saldo" subtitle={`${rentang(d.rows[0].dari, d.sampai)}, dibanding ${d.minimum === null ? "nol karena saldo minimum belum ditetapkan" : `saldo minimum ${rupiah(d.minimum)}`}`}>
                {ada && d.harian.length > 1 && <div className="fi-sect-in"><Grafik key={d.sampai} rows={d.harian} minimum={d.minimum} /></div>}
                <ResponsiveTable title="Keadaan" rows={d.skenario} rowKey={(s) => s.kode}
                    columns={[{ key: "nama", header: "Keadaan", cell: (s) => <><b>{s.label}</b><br /><span className="fi-small fi-muted">{s.ket}</span></> }, { key: "masuk", header: "Uang masuk", align: "end", cell: (s) => rupiah(s.masuk) }, { key: "keluar", header: "Uang keluar", align: "end", cell: (s) => rupiah(s.keluar) },
                        ...(ada ? [{ key: "akhir", header: "Saldo akhir", align: "end" as const, cell: (s: (typeof d.skenario)[number]) => <b>{rupiah(s.akhir)}</b> }, { key: "rendah", header: "Saldo terendah", align: "end" as const, cell: (s: (typeof d.skenario)[number]) => <>{rupiah(s.terendah.saldo)}<br /><span className="fi-small fi-muted">{tanggalWita(s.terendah.hari)}</span></> }]
                            : [{ key: "akhir", header: "Selisih", align: "end" as const, cell: (s: (typeof d.skenario)[number]) => rupiah(s.masuk - s.keluar) }])]}
                    mobileItem={(s) => <ListItem nama={s.label} title={s.ket} amount={<Angka label={ada ? "Akhir" : "Selisih"} n={ada ? s.akhir : s.masuk - s.keluar} />} meta={`Masuk ${rupiah(s.masuk)}, keluar ${rupiah(s.keluar)}${ada ? `, terendah ${rupiah(s.terendah.saldo)} pada ${tanggalWita(s.terendah.hari)}` : ""}`} />} empty={{ title: "Belum ada perkiraan" }} />
            </Section>
            <Section title="Dari mana angkanya" subtitle="Keadaan utama">
                <div className="fi-sect-in grid gap-4 md:grid-cols-2">
                    <div><h3 className="fi-small fi-muted" style={{ margin: 0 }}>Uang masuk</h3><DaftarNilai label="Uang masuk" items={[
                        { key: "lama", nama: "Tagihan yang sudah ada", ket: "Menurut kebiasaan bayar tiap toko", nilai: rupiah(r.lama) }, { key: "baru", nama: "Penjualan berikutnya", ket: "Rata-rata penjualan 90 hari, sudah dikurangi retur", nilai: rupiah(r.baru) }, { key: "pasti", nama: "Giro dan penerimaan lain", ket: "Pada tanggal cairnya", nilai: rupiah(r.pasti) }]} /></div>
                    <div><h3 className="fi-small fi-muted" style={{ margin: 0 }}>Uang keluar</h3><DaftarNilai label="Uang keluar" items={[
                        { key: "utang", nama: "Faktur pembelian dan pengajuan", ket: "Tanggal pengajuan, atau jatuh temponya", nilai: rupiah(r.utang) }, { key: "beli", nama: "Pembelian berikutnya", ket: "Rata-rata pembelian 90 hari menurut jangka bayarnya", nilai: rupiah(r.beli) }, { key: "rencana", nama: "Pengeluaran rutin", ket: "Yang diisi di bagian Atur", nilai: rupiah(r.rencana) }]} /></div>
                </div>
                {(d.info?.takFaktur || d.utangLama.n > 0) && <div className="fi-sect-in fi-small fi-muted">{d.info?.takFaktur ? `${angka(d.info.takFaktur)} tagihan toko senilai ${rupiah(d.info.takNilai)} sudah lebih tua dari kebiasaan bayarnya, jadi tidak diperkirakan masuk. ` : ""}{lamaSisih(d.utangLama)}</div>}
            </Section>
            <Section title={hari <= 30 ? "Per hari" : hari === 91 ? "Per minggu" : "Per bulan"} subtitle="Keadaan utama">
                <ResponsiveTable title="Arus kas" rows={d.rows} rowKey={(x) => x.dari}
                    columns={[{ key: "hari", header: "Tanggal", cell: (x) => rentang(x.dari, x.sampai) }, { key: "masuk", header: "Masuk", align: "end", cell: (x) => rupiah(x.masuk) }, { key: "keluar", header: "Keluar", align: "end", cell: (x) => rupiah(x.keluar) }, { key: "saldo", header: ada ? "Saldo akhir" : "Selisih berjalan", align: "end", cell: (x) => <b>{rupiah(x.saldo.utama)}</b> },
                        ...(ada ? [{ key: "hati", header: "Saldo bila hati-hati", align: "end" as const, secondary: true, cell: (x: IsiArus["rows"][number]) => rupiah(x.saldo.hati) }] : [])]}
                    mobileItem={(x) => <ListItem nama={rentang(x.dari, x.sampai)} amount={<Angka label={ada ? "Saldo" : "Selisih"} n={x.saldo.utama} />} title={`Masuk ${rupiah(x.masuk)}, keluar ${rupiah(x.keluar)}`} />} empty={{ title: "Belum ada perkiraan" }} />
            </Section>
            <Section title="Seberapa tepat" subtitle="Perkiraan yang lalu dibandingkan dengan uang yang benar diterima">
                {d.ketepatan.length === 0 ? <EmptyState title="Belum bisa dibandingkan" message="Perkiraan pertama baru bisa dibandingkan sesudah tujuh hari." />
                    : <div className="fi-sect-in"><DaftarNilai label="Ketepatan perkiraan" items={d.ketepatan.map((k) => ({ key: k.dari, nama: rentang(k.dari, k.sampai), ket: `Diperkirakan ${rupiah(k.perkiraan)}, diterima ${rupiah(k.nyata)}`, nilai: k.nyata > 0 ? `${k.perkiraan >= k.nyata ? "Terlalu tinggi" : "Terlalu rendah"} ${angka(Math.abs(k.perkiraan / k.nyata - 1) * 100)}%` : "Belum ada penerimaan" }))} /></div>}
            </Section>
        </div>
    );
}

/** Susunan Q310: kapan, berapa, sebabnya, lalu langkah yang bisa diambil. Keputusannya tetap di pejabatnya. */
export function Kekurangan({ judul, ket, kurang, sebab, langkah }: { judul: string; ket: string; kurang: Kurang; sebab: readonly Sebab[]; langkah: readonly { teks: string; nilai: number }[] }) {
    return (
        <Section title={judul} subtitle={ket}>
            <div className="fi-sect-in grid gap-3">
                <p style={{ margin: 0 }}>Kurang <b>{rupiah(kurang.nilai)}</b> pada {tanggalWita(kurang.pada)}. Mulai di bawah batas {tanggalWita(kurang.mulai)}.</p>
                <div className="grid gap-4 md:grid-cols-2">
                    {sebab.length > 0 && <div><h3 className="fi-small fi-muted" style={{ margin: 0 }}>Penyebab terbesar</h3><DaftarNilai label="Penyebab terbesar" items={sebab.map((s, i) => ({ key: String(i), nama: s.teks, nilai: rupiah(s.nilai) }))} /></div>}
                    {langkah.length > 0 && <div><h3 className="fi-small fi-muted" style={{ margin: 0 }}>Yang bisa dilakukan, paling banyak sebesar</h3><DaftarNilai label="Yang bisa dilakukan" items={langkah.map((s, i) => ({ key: String(i), nama: s.teks, nilai: rupiah(s.nilai) }))} /></div>}
                </div>
            </div>
        </Section>
    );
}
