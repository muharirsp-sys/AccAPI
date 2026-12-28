/*
 * Tujuan: Kas dan Bank, bagian Hari ini (owner Q109, Q304, Q306): uang yang bisa dipakai, yang perlu diputuskan, saldo tiap akun beserta konfirmasinya, posisi lain, dan waktu pembaruan tiap sumber.
 * Caller: ./KasBank. Dependensi: GET /api/kas?bagian=riwayat, POST konfirmasi|batal_konfirmasi, ./bersama. Main Functions: HariIni (default), FormSaldo, Riwayat. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu, angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, DaftarNilai, EmptyState, ListItem, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { LABEL_AKUN, SUMBER_SALDO } from "@/lib/kas/aturan";
import type { AkunIni, Konfirmasi } from "@/lib/kas/db";
import type { IsiHariIni } from "@/lib/kas/lihat";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { IsianRupiah, angka, tindak, useKas, type Bagian, type Dasar } from "./bersama";

const kemarin = (hariIni: string) => new Date(Date.parse(hariIni) - 86_400_000).toISOString().slice(0, 10);
const Keadaan = ({ a }: { a: AkunIni }) => (a.jenis === "tidak" ? <StatusBadge tone="neu">Tidak dihitung</StatusBadge> : !a.konfirmasi ? <StatusBadge tone="neg">Belum dikonfirmasi</StatusBadge> : a.lama ? <StatusBadge tone="warn">Perlu dikonfirmasi lagi</StatusBadge> : <StatusBadge tone="pos">Dikonfirmasi</StatusBadge>);
const dasarSaldo = (a: AkunIni) => (a.konfirmasi ? `${SUMBER_SALDO[a.konfirmasi.sumber]} ${tanggalWita(a.konfirmasi.tanggal)}` : "");
export default function HariIni({ d, hak, hariIni, kabar, jaga, onBuka }: Dasar & { d: IsiHariIni }) {
    const [isi, setIsi] = useState<AkunIni | null>(null), [semua, setSemua] = useState(false), dihitung = d.akun.filter((a) => a.jenis !== "tidak"), tampil = semua ? d.akun : dihitung, kurang = d.tersedia !== null && d.minimum !== null && d.tersedia < d.minimum;
    const tombol = (a: AkunIni) => (hak.catat && a.jenis !== "tidak" ? <Button onClick={() => setIsi(a)}>Isi saldo</Button> : null);
    return (
        <div className="grid gap-4">
            <Section title="Uang yang bisa dipakai" subtitle="Saldo akhir kemarin, tanpa dana khusus">
                <div className="fi-sect-in grid gap-2">
                    {d.tersedia !== null ? <p className="fi-tile-v" data-tone={kurang ? "neg" : undefined} style={{ margin: 0 }}>{rupiah(d.tersedia)}</p> : <p style={{ margin: 0, fontWeight: 600 }}>{dihitung.length ? `Belum bisa dihitung. ${angka(d.belum.length)} dari ${angka(dihitung.length)} akun belum dikonfirmasi.` : "Belum ada akun yang dihitung."}</p>}
                    <p className="fi-small fi-muted" style={{ margin: 0 }}>{d.minimum === null ? "Saldo minimum belum ditetapkan." : kurang ? `Di bawah saldo minimum ${rupiah(d.minimum)}.` : `Saldo minimum ${rupiah(d.minimum)}.`}</p>
                </div>
            </Section>
            <Section title="Perlu diputuskan">
                {d.tugas.length === 0 ? <EmptyState title="Tidak ada yang menunggu" message="Saldo sudah dikonfirmasi, dan perkiraan kas 30 hari cukup." />
                    : <ul style={POLOS}>{d.tugas.map((t) => <li key={t.kunci}><ListItem nama={t.jumlah === undefined ? t.judul : `${t.judul} (${angka(t.jumlah)})`} title={t.ket} amount={t.nilai !== undefined ? rupiah(t.nilai) : undefined} badge={t.mendesak ? <StatusBadge tone="neg">Segera</StatusBadge> : undefined}
                        onClick={t.bagian === "hari" ? () => document.getElementById("saldo-akun")?.scrollIntoView({ block: "start" }) : () => onBuka(t.bagian as Bagian)} /></li>)}</ul>}
            </Section>
            <Section id="saldo-akun" title="Saldo tiap akun" subtitle="Sesudah dikonfirmasi, hanya pelunasan toko dan pembayaran ke pemasok yang ikut mengubah saldonya. Pindah buku dan biaya lain ikut pada konfirmasi berikutnya. Saldo buku Accurate hanya pembanding" actions={d.akun.length > dihitung.length ? <Button variant="tertiary" onClick={() => setSemua(!semua)}>{semua ? "Hanya yang dihitung" : `Semua akun (${d.akun.length})`}</Button> : undefined}>
                <ResponsiveTable title="Akun" count={tampil.length} rows={tampil} rowKey={(a) => a.akun} rincian={{ nama: (a) => a.nama, isi: (a) => <Riwayat a={a} bisa={hak.catat} kabar={kabar} /> }}
                    columns={[{ key: "nama", header: "Akun", cell: (a) => <>{a.nama} <span className="fi-kode">{a.akun}</span></> }, { key: "keadaan", header: "Keadaan", cell: (a) => <Keadaan a={a} /> },
                        { key: "dasar", header: "Dikonfirmasi", align: "end", cell: (a) => (a.konfirmasi ? <>{rupiah(a.konfirmasi.saldo)}<br /><span className="fi-small fi-muted">{dasarSaldo(a)}</span></> : "-") },
                        { key: "gerak", header: "Tercatat sesudahnya", align: "end", secondary: true, cell: (a) => (a.konfirmasi ? rupiah(a.masuk - a.keluar) : "-") }, { key: "kini", header: "Saldo akhir kemarin", align: "end", cell: (a) => (a.kini === null ? "-" : <b>{rupiah(a.kini)}</b>) },
                        { key: "buku", header: "Buku Accurate", align: "end", secondary: true, cell: (a) => rupiah(a.buku) }, ...(hak.catat ? [{ key: "aksi", header: "Tindakan", cell: tombol }] : [])]}
                    mobileItem={(a) => <div className="grid gap-2"><ListItem nama={a.nama} amount={a.kini === null ? "-" : rupiah(a.kini)} title={a.konfirmasi ? `${rupiah(a.konfirmasi.saldo)}, ${dasarSaldo(a).toLowerCase()}` : `Buku Accurate ${rupiah(a.buku)}`} meta={a.konfirmasi ? `Buku Accurate ${rupiah(a.buku)}` : a.akun} badge={<Keadaan a={a} />} />{tombol(a) && <div className="fi-btnrow" style={{ padding: "0 12px 10px" }}>{tombol(a)}</div>}</div>}
                    empty={{ title: d.akun.length ? "Belum ada akun yang dihitung" : "Akun kas dan bank belum terbaca", message: d.akun.length ? "Pilih akunnya di bagian Atur." : "Saldo buku dibaca dari Accurate tiap jam." }} />
            </Section>
            <Section title="Posisi lain" subtitle="Tidak dijumlahkan ke uang yang bisa dipakai">
                <div className="fi-sect-in"><DaftarNilai label="Posisi lain" items={d.posisi.map((p) => ({ key: p.kunci, nama: p.nama, ket: p.ket, nilai: p.nilai === null ? "Belum diketahui" : rupiah(p.nilai), ketNilai: p.jumlah !== undefined ? `${angka(p.jumlah)} ${p.kunci === "setoran" ? "hari" : p.kunci === "giro" ? "lembar" : p.kunci === "piutang" ? "faktur" : "pembayaran"}` : undefined }))} /></div>
            </Section>
            <Section title="Pembaruan data" subtitle="Dibaca di belakang layar, bukan saat layar ini dibuka">
                <div className="fi-sect-in"><DaftarNilai label="Waktu pembaruan" items={d.sumber.map((s) => ({ key: s.nama, nama: s.nama, ket: s.lama ? (s.pada ? "Lebih lama dari biasanya" : "Belum pernah terbaca") : undefined, nilai: s.pada ? waktuWita(s.pada) : "-", nada: s.lama ? "neg" as const : undefined }))} /></div>
            </Section>
            {isi && <FormSaldo a={isi} hariIni={hariIni} jaga={jaga} onTutup={() => setIsi(null)} onJadi={() => { setIsi(null); kabar(`Saldo ${isi.nama} dikonfirmasi.`); }} />}
        </div>
    );
}

function FormSaldo({ a, hariIni, jaga, onTutup, onJadi }: { a: AkunIni; hariIni: string; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: () => void }) {
    const semula = { tanggal: kemarin(hariIni), saldo: "", khusus: a.konfirmasi?.danaKhusus ? angka(a.konfirmasi.danaKhusus, 2) : "", catatan: "" };
    const [f, setF] = useState(semula), [id] = useState(() => crypto.randomUUID()), saldo = angkaIsian(f.saldo), khusus = f.khusus.trim() ? angkaIsian(f.khusus) : 0, tunai = a.jenis === "tunai";
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={`Saldo ${a.nama}`} description={tunai ? "Isi hasil hitung uang di laci pada akhir hari itu." : "Isi saldo akhir hari itu seperti yang tampil di bank, bukan saldo buku Accurate."} confirmLabel="Konfirmasi saldo"
            confirmDisabled={saldo === null ? "Isi saldonya dengan angka" : khusus === null || khusus < 0 ? "Dana khusus harus berupa angka" : khusus > Math.max(saldo, 0) ? "Dana khusus melebihi saldonya" : !f.tanggal ? "Isi tanggalnya" : undefined}
            facts={[["Saldo buku Accurate", rupiah(a.buku)], ...(saldo !== null ? [["Selisih dengan buku", rupiah(saldo - a.buku)] as [string, string]] : [])]}
            onConfirm={async () => { await tindak("konfirmasi", { id, akun: a.akun, tanggal: f.tanggal, saldo, danaKhusus: khusus, catatan: f.catatan }); onJadi(); }}>
            <Isian><FormField label="Saldo akhir tanggal" required help={f.tanggal === hariIni ? "Pengeluaran rutin bertanggal hari ini dianggap sudah keluar dari saldo ini. Bila belum dibayar, isi saldo akhir kemarin." : undefined}>{(x) => <input {...x} type="date" className="fi-input" max={hariIni} value={f.tanggal} onChange={(e) => setF({ ...f, tanggal: e.target.value })} />}</FormField>
                <IsianRupiah label="Saldo (Rp)" required nilai={f.saldo} onUbah={(v) => setF({ ...f, saldo: v })} /><IsianRupiah label="Dana khusus (Rp)" help="Bagian yang tidak boleh dipakai, misalnya titipan atau jaminan." nilai={f.khusus} onUbah={(v) => setF({ ...f, khusus: v })} />
                <FormField label="Catatan">{(x) => <input {...x} className="fi-input" maxLength={300} value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} />}</FormField></Isian>
        </DialogIsian>
    );
}

function Riwayat({ a, bisa, kabar }: { a: AkunIni; bisa: boolean; kabar: (t: string) => void }) {
    const [load, ulang] = useKas<{ rows: (Konfirmasi & { batalNama: string | null })[] }>({ bagian: "riwayat", akun: a.akun }), [batal, setBatal] = useState<Konfirmasi | null>(null), d = load.data;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Riwayat saldo" />;
    if (!d.rows.length) return <EmptyState title="Belum pernah dikonfirmasi" message={`${LABEL_AKUN[a.jenis]} ini belum punya saldo yang dikonfirmasi.`} />;
    return <>
        <ul className="fi-dn" aria-label={`Riwayat saldo ${a.nama}`}>{d.rows.map((k) => (
            <li key={k.id} className="fi-dn-aksi">
                <span className="grid" style={{ minWidth: 0 }}><span><b>{rupiah(k.saldo)}</b> pada {tanggalWita(k.tanggal)}{k.danaKhusus > 0 && `, dana khusus ${rupiah(k.danaKhusus)}`}</span>
                    <span className="fi-small fi-muted" style={{ overflowWrap: "anywhere" }}>{SUMBER_SALDO[k.sumber]}, {k.olehNama}, {waktuWita(k.pada)}{k.catatan && `. ${k.catatan}`}{k.batalNama && `. Diganti atau dibatalkan ${k.batalNama}`}</span></span>
                {bisa && !k.batalNama && k.sumber !== "rekening_koran" && <Button variant="tertiary" onClick={() => setBatal(k)}>Batalkan</Button>}
            </li>))}</ul>
        <ConfirmDialog open={batal !== null} onClose={() => setBatal(null)} title="Batalkan konfirmasi saldo ini?" description="Saldo akun kembali memakai konfirmasi sebelumnya. Catatan yang dibatalkan tetap tersimpan." facts={batal ? [["Akun", a.nama], ["Tanggal", tanggalWita(batal.tanggal)], ["Saldo", rupiah(batal.saldo)]] : []} confirmLabel="Batalkan konfirmasi" cancelLabel="Kembali" tone="negative"
            onConfirm={async () => { await tindak("batal_konfirmasi", { id: batal!.id }); setBatal(null); ulang(); kabar(`Konfirmasi saldo ${a.nama} dibatalkan.`); }} />
    </>;
}
