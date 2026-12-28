/*
 * Tujuan: Rak dan letak barang (owner Q150, Q151): cari barang ada di rak mana, catat letaknya beserta tanggal kedaluwarsa, pindah antar rak, dan daftar rak milik Kepala Gudang.
 * Caller: ./Gudang. Dependensi: GET /api/gudang?bagian=rak|isi, POST rak|rak_tutup|letak|pindah_rak. Main Functions: RakIsi (default). Side Effects: HTTP.
 */
"use client";

import { useEffect, useRef, useState } from "react";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, EmptyState, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import type { BarisIsi, Rak, Temuan } from "@/lib/gudang/db";
import { tanggalWita } from "@/lib/tampil";
import { CariBarang, DialogIsian, GARIS, Isian, JumlahSatuan, PilihRak, POLOS, tindak, totalJumlah, useGudang, type Dasar, type IsiJumlah, type Jaga } from "./bersama";

type Aksi = { jenis: "letak" } | { jenis: "rak" } | { jenis: "tutup"; rak: Rak } | { jenis: "pindah"; isi: BarisIsi };
export default function RakIsi({ gudang, hak, kabar, jaga }: Dasar) {
    const [ketik, setKetik] = useState(""), [cari, setCari] = useState(""), [rakId, setRakId] = useState(""), [aksi, setAksi] = useState<Aksi | null>(null), petugas = hak.catat || hak.atur;
    useEffect(() => { const t = setTimeout(() => setCari(ketik.trim()), 300); return () => clearTimeout(t); }, [ketik]);
    const [rak, ulangRak] = useGudang<{ rak: Rak[] }>({ bagian: "rak", gudang }), [isi, ulangIsi] = useGudang<{ rows: BarisIsi[] }>({ bagian: "isi", gudang, cari, rak: rakId }), rows = isi.data?.rows ?? [], sebagian = useSebagian(rows, `${cari}|${rakId}`);
    const selesai = (t: string) => { setAksi(null); ulangRak(); ulangIsi(); kabar(t); }, tutup = () => setAksi(null);
    return (
        <div className="grid gap-4">
            <Section title="Letak barang" subtitle={isi.data ? `${rows.length} catatan` : undefined} actions={petugas ? <Button variant="primary" onClick={() => setAksi({ jenis: "letak" })}>Catat letak barang</Button> : undefined}>
                <div className="fi-sect-in grid gap-3">
                    <Isian>
                        <FormField label="Cari di gudang ini" help="Kode, nama barang, rak, atau nomor batch.">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" value={ketik} onChange={(e) => setKetik(e.target.value)} />}</FormField>
                        <PilihRak rak={rak.data?.rak} nilai={rakId} onUbah={setRakId} kosong="Semua rak" />
                    </Isian>
                    <Tunggu load={isi} ulang={ulangIsi} label="Letak barang" />
                    {isi.data && (rows.length === 0 ? <EmptyState title={cari || rakId ? "Tidak ada catatan yang cocok" : "Belum ada barang yang dicatat letaknya"} message={cari || rakId ? "Coba kata yang lebih pendek atau rak lain." : "Letak barang muncul dari barang datang, hitung stok, atau tombol Catat letak barang."} />
                        : <ul aria-label="Letak barang" style={POLOS}>{sebagian.tampil.map((r) => (
                            <li key={r.id} className="flex items-start justify-between gap-3" style={GARIS}>
                                <span className="min-w-0" style={{ overflowWrap: "anywhere" }}>{r.nama} <span className="fi-kode">{r.itemNo}</span>
                                    <span className="fi-small fi-muted" style={{ display: "block" }}>{[r.kedaluwarsa && `Kedaluwarsa ${tanggalWita(r.kedaluwarsa)}`, r.batch && `batch ${r.batch}`, r.belumLpb && "belum ada LPB", `dicatat ${r.oleh}, ${tanggalWita(r.masuk)}`].filter(Boolean).join(", ")}</span>
                                    {petugas && <Button variant="tertiary" style={{ marginLeft: "calc(-1 * var(--ctl-px))" }} onClick={() => setAksi({ jenis: "pindah", isi: r })} aria-label={`Pindah rak ${r.nama}`}>Pindah rak</Button>}</span>
                                <span style={{ textAlign: "right", whiteSpace: "nowrap" }}><b>{r.rak ?? "Tanpa rak"}</b>{r.sisa && <span className="fi-tnum" style={{ display: "block" }}>{r.sisa}</span>}</span>
                            </li>))}</ul>)}
                    {sebagian.lagi}
                    {rows.length === 500 && <p className="fi-small fi-muted">Hanya 500 catatan pertama yang ditampilkan. Persempit dengan mencari barang atau memilih rak.</p>}
                </div>
            </Section>
            <Section title="Daftar rak" subtitle={rak.data ? `${rak.data.rak.length} rak` : undefined} actions={hak.atur ? <Button onClick={() => setAksi({ jenis: "rak" })}>Tambah rak</Button> : undefined}>
                <div className="fi-sect-in">
                    <Tunggu load={rak} ulang={ulangRak} label="Daftar rak" />
                    {rak.data && (rak.data.rak.length === 0 ? <EmptyState title="Gudang ini belum punya rak" message={hak.atur ? "Tambahkan zona dan kode raknya." : "Kepala Gudang yang menambahkannya."} />
                        : <ul style={POLOS}>{[...new Set(rak.data.rak.map((r) => r.zona))].map((z) => (
                            <li key={z} style={GARIS}><b>{z}</b><span className="flex flex-wrap gap-2" style={{ paddingTop: 6 }}>{rak.data!.rak.filter((r) => r.zona === z).map((r) => (
                                <span key={r.id} className="flex items-center gap-1"><Button variant={rakId === r.id ? "primary" : "secondary"} aria-label={`Lihat isi rak ${r.kode}`} count={r.barang || undefined} onClick={() => { setRakId(rakId === r.id ? "" : r.id); }}>{r.kode}</Button>
                                    {hak.atur && rakId === r.id && <Button variant="tertiary" disabled={r.barang > 0} disabledReason="Rak ini masih berisi barang" onClick={() => setAksi({ jenis: "tutup", rak: r })}>Hapus rak {r.kode}</Button>}</span>))}</span></li>))}</ul>)}
                </div>
            </Section>
            {aksi?.jenis === "letak" && <FormLetak jaga={jaga} gudang={gudang} rak={rak.data?.rak} rakAwal={rakId} onTutup={tutup} onJadi={selesai} />}
            {aksi?.jenis === "rak" && <FormRak jaga={jaga} gudang={gudang} onTutup={tutup} onJadi={selesai} />}
            {aksi?.jenis === "pindah" && <FormPindahRak jaga={jaga} r={aksi.isi} rak={rak.data?.rak} onTutup={tutup} onJadi={selesai} />}
            {aksi?.jenis === "tutup" && <ConfirmDialog open onClose={tutup} title={`Hapus rak ${aksi.rak.kode}?`} description="Rak ini tidak bisa dipilih lagi. Riwayat barangnya tetap tersimpan." confirmLabel="Hapus rak" tone="negative"
                onConfirm={async () => { await tindak("rak_tutup", { id: aksi.rak.id }); setRakId(""); selesai(`Rak ${aksi.rak.kode} dihapus.`); }} />}
        </div>
    );
}

type Form = { jaga: Jaga; onTutup: () => void; onJadi: (teks: string) => void };
function FormLetak({ jaga, gudang, rak, rakAwal, onTutup, onJadi }: Form & { gudang: string; rak: Rak[] | undefined; rakAwal: string }) {
    const [b, setB] = useState<Temuan | null>(null), [rakId, setRakId] = useState(rakAwal), [isi, setIsi] = useState<IsiJumlah>({}), [tgl, setTgl] = useState(""), [batch, setBatch] = useState(""), n = b ? totalJumlah(isi, b.rasio) : null, terisi = Object.values(isi).some((x) => x.trim()), id = useRef("");
    const kurang = !b ? "Pilih barangnya dulu" : terisi && !n ? "Jumlahnya belum terbaca" : !terisi && (tgl || batch) ? "Isi jumlah barang yang bertanggal ini" : !terisi && !rakId ? "Pilih raknya" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={b !== null || rakId !== rakAwal} open onClose={onTutup} title="Catat letak barang" description="Jumlah dan tanggal boleh dikosongkan bila hanya mencatat raknya." confirmLabel="Simpan letak" confirmDisabled={kurang}
            onConfirm={async () => { id.current ||= crypto.randomUUID(); await tindak("letak", { id: id.current, gudang, itemNo: b!.no, rakId, jumlah: n, kedaluwarsa: tgl, batch }); onJadi(`Letak ${b!.nama} tersimpan.`); }}>
            <CariBarang nilai={b} onUbah={(x) => { setB(x); setIsi({}); setTgl(""); setBatch(""); }} bolehUsul />
            <PilihRak rak={rak} nilai={rakId} onUbah={setRakId} />
            {b && <><JumlahSatuan label="Jumlah di rak ini" rasio={b.rasio} isi={isi} onUbah={setIsi} />
                <Isian><FormField label="Tanggal kedaluwarsa">{(a) => <input {...a} type="date" className="fi-input" value={tgl} onChange={(e) => setTgl(e.target.value)} />}</FormField>
                    <FormField label="Nomor batch">{(a) => <input {...a} className="fi-input" maxLength={60} value={batch} onChange={(e) => setBatch(e.target.value)} />}</FormField></Isian></>}
        </DialogIsian>
    );
}
function FormRak({ jaga, gudang, onTutup, onJadi }: Form & { gudang: string }) {
    const [zona, setZona] = useState(""), [kode, setKode] = useState("");
    return (
        <DialogIsian jaga={jaga} terisi={Boolean(zona.trim() || kode.trim())} open onClose={onTutup} title={`Tambah rak di ${gudang}`} confirmLabel="Simpan rak" confirmDisabled={!zona.trim() || !kode.trim() ? "Isi zona dan kode raknya" : undefined}
            onConfirm={async () => { const h = await tindak("rak", { gudang, zona, kode }); onJadi(`${h.rak} rak disimpan di zona ${zona.trim().toUpperCase()}.`); }}>
            <FormField label="Zona" required help="Misalnya nama divisi atau bagian gudang.">{(a) => <input {...a} className="fi-input" maxLength={60} value={zona} onChange={(e) => setZona(e.target.value)} />}</FormField>
            <FormField label="Kode rak" required help="Boleh beberapa sekaligus, pisahkan dengan spasi: A1 A2 A3.">{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={2000} value={kode} onChange={(e) => setKode(e.target.value)} />}</FormField>
        </DialogIsian>
    );
}
function FormPindahRak({ jaga, r, rak, onTutup, onJadi }: Form & { r: BarisIsi; rak: Rak[] | undefined }) {
    const [ke, setKe] = useState(""), [sebagian, setSebagian] = useState(false), [isi, setIsi] = useState<IsiJumlah>({}), hanyaLetak = !r.berjumlah, n = sebagian ? totalJumlah(isi, r.rasio) : null, kirimId = useRef("");
    return (
        <DialogIsian jaga={jaga} terisi={Object.values(isi).some((x) => x.trim())} open onClose={onTutup} title={`Pindah rak: ${r.nama}`} description={`Sekarang di ${r.rak ?? "tanpa rak"}${r.kedaluwarsa ? `, kedaluwarsa ${tanggalWita(r.kedaluwarsa)}` : ""}.`} confirmLabel={!ke && hanyaLetak ? "Hapus dari rak ini" : "Pindahkan"}
            confirmDisabled={!ke && !hanyaLetak ? "Pilih rak tujuannya" : sebagian && !n ? "Isi jumlah yang dipindah" : undefined}
            onConfirm={async () => { kirimId.current ||= crypto.randomUUID(); await tindak("pindah_rak", { id: r.id, rakId: ke, jumlah: n, kirimId: kirimId.current }); onJadi(ke ? `${r.nama} dipindah.` : `${r.nama} tidak lagi tercatat di ${r.rak}.`); }}>
            <PilihRak rak={rak?.filter((x) => x.id !== r.rakId)} nilai={ke} onUbah={setKe} label="Pindah ke" kosong={hanyaLetak ? "Sudah tidak ada di rak ini" : "Pilih rak"} required={!hanyaLetak} />
            {r.berjumlah && <label className="fi-check"><input type="checkbox" checked={sebagian} onChange={(e) => { setSebagian(e.target.checked); setIsi({}); }} /> Hanya sebagian yang dipindah</label>}
            {sebagian && <JumlahSatuan label="Jumlah yang dipindah" rasio={r.rasio} isi={isi} onUbah={setIsi} required />}
            {r.belumLpb && <StatusBadge tone="info">Barang ini belum ada LPB</StatusBadge>}
        </DialogIsian>
    );
}
