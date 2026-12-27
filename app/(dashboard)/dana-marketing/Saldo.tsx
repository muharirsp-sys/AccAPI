/*
 * Tujuan: Dana Marketing, bagian Saldo dana (owner Q241, Q243, Q244): dana yang masih bisa dipakai, yang perlu diputuskan, dan daftar sumber dana.
 * Caller: ./DanaMarketing. Dependensi: ./bersama, ./FormSumber, lib/dana/aturan (jumlahBuku). Main Functions: Saldo (default). Side Effects: HTTP lewat ./FormSumber.
 */
"use client";

import { useState } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Button, DaftarNilai, EmptyState, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge, type BarisNilai } from "@/components/fiori/core";
import { JENIS_SUMBER, jumlahBuku, type Buku } from "@/lib/dana/aturan";
import type { BarisSumber } from "@/lib/dana/lihat";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalWita } from "@/lib/tampil";
import FormSumber from "./FormSumber";
import { PilihKode, TandaMasa, angka, type Dasar } from "./bersama";

export const diterima = (b: Buku) => b.awal + b.masuk + b.koreksi + b.pindahMasuk - b.pindahKeluar;
/** Dari dana yang diterima sampai yang tersisa. Baris yang nol tidak ditulis, kecuali yang selalu ditanyakan. */
export const susunan = (b: Buku): BarisNilai[] => [
    { key: "awal", nama: "Saldo awal", nilai: rupiah(b.awal) }, { key: "masuk", nama: "Dana masuk", nilai: rupiah(b.masuk) },
    ...(b.koreksi ? [{ key: "koreksi", nama: "Koreksi", nilai: rupiah(b.koreksi) }] : []), ...(b.pindahMasuk || b.pindahKeluar ? [{ key: "pindah", nama: "Pemindahan", ket: `Masuk ${rupiah(b.pindahMasuk)}, keluar ${rupiah(b.pindahKeluar)}`, nilai: rupiah(b.pindahMasuk - b.pindahKeluar) }] : []),
    { key: "pakai", nama: "Sudah terpakai", ket: "Sudah dibayar", nilai: rupiah(-b.realisasi) }, { key: "cadang", nama: "Dicadangkan", ket: "Disetujui OM, belum dibayar", nilai: rupiah(-b.cadang) }, ...(b.kembali ? [{ key: "kembali", nama: "Dikembalikan ke principal", nilai: rupiah(-b.kembali) }] : []),
];
export const proyeksi = (b: Buku) => (b.rencana ? `Menjadi ${rupiah(b.proyeksi)} bila pengajuan senilai ${rupiah(b.rencana)} yang masih menunggu disetujui semua.` : "Tidak ada pengajuan yang menunggu persetujuan.");

export default function Saldo({ d, hak, principal, kabar, jaga, buka }: Dasar) {
    const [tambah, setTambah] = useState(false), [tutup, setTutup] = useState(false), milik = d.sumber.filter((s) => !principal || s.principal === principal), aktif = milik.filter((s) => s.aktif), tampil = tutup ? milik : aktif, b = principal ? jumlahBuku(aktif.map((s) => s.buku)) : d.total;
    const ada = [...new Map(d.sumber.map((s) => [s.principal, { code: s.principal, nama: s.namaPrincipal }])).values()].sort((x, y) => x.nama.localeCompare(y.nama)), pilih = principal && !ada.some((x) => x.code === principal) ? [...ada, { code: principal, nama: d.principal.find((x) => x.code === principal)?.nama ?? principal }] : ada;
    const tugas = d.tugas.filter((t) => !principal || !t.sumberId || milik.some((s) => s.id === t.sumberId)), tombol = hak.catat ? <Button variant="primary" onClick={() => setTambah(true)}>Tambah sumber dana</Button> : undefined;
    const sisa = (s: BarisSumber) => <b style={{ color: s.buku.tersedia < 0 ? "var(--neg)" : undefined }}>{rupiah(s.buku.tersedia)}</b>, batas = (s: BarisSumber) => [s.cabang, s.area, s.merek, s.program].filter(Boolean).join(", ");
    return (
        <div className="grid gap-4">
            {pilih.length > 1 && <div style={{ maxWidth: 360 }}><PilihKode daftar={pilih} nilai={principal} semua="Semua principal" onUbah={(v) => buka("sumber", { principal: v })} /></div>}
            {aktif.length > 0 && <Section title="Dana yang bisa dipakai" subtitle={`Dari ${angka(aktif.length)} sumber dana yang masih dibuka`}>
                <div className="fi-sect-in grid gap-3">
                    <p className="fi-tile-v" data-tone={b.tersedia < 0 ? "neg" : undefined} style={{ margin: 0 }}>{rupiah(b.tersedia)}</p>
                    <p className="fi-small fi-muted" style={{ margin: 0 }}>{proyeksi(b)}</p>
                    <DaftarNilai label="Susunan dana" items={susunan(b)} />
                </div>
            </Section>}
            {d.sumber.length > 0 && <Section title="Perlu diputuskan">
                {tugas.length === 0 ? <EmptyState title="Tidak ada yang menunggu" message="Tidak ada dana yang kurang, hampir berakhir, atau menunggu keputusan." />
                    : <ul style={POLOS}>{tugas.map((t) => <li key={t.kode}><ListItem nama={t.judul} title={t.ket} badge={t.mendesak ? <StatusBadge tone="neg">Segera</StatusBadge> : undefined} onClick={() => { const s = d.sumber.find((x) => x.id === t.sumberId); buka(t.bagian, { ...(s ? { principal: s.principal } : {}), sumber: t.bagian === "sumber" || t.bagian === "pilihan" ? t.sumberId : undefined }); }} /></li>)}</ul>}
            </Section>}
            <Section title="Sumber dana" subtitle="Satu sumber untuk satu surat atau perjanjian, supaya masa pakainya tidak tercampur" actions={<>{milik.length > aktif.length && <Button variant="tertiary" onClick={() => setTutup(!tutup)}>{tutup ? "Hanya yang dibuka" : `Termasuk yang ditutup (${angka(milik.length - aktif.length)})`}</Button>}{milik.length > 0 && tombol}</>}>
                <ResponsiveTable title="Sumber dana" count={tampil.length} rows={tampil} rowKey={(s) => s.id}
                    columns={[{ key: "nama", header: "Nama sumber dana", cell: (s) => <><b>{s.nama}</b><br /><span className="fi-small fi-muted">{[s.namaPrincipal, JENIS_SUMBER[s.jenis], batas(s)].filter(Boolean).join(", ")}</span></> }, { key: "masa", header: "Berakhir", cell: (s) => <span className="grid gap-1" style={{ justifyItems: "start" }}><TandaMasa masa={s.masa} aktif={s.aktif} />{tanggalWita(s.berakhir)}</span> },
                        { key: "terima", header: "Diterima", align: "end", secondary: true, cell: (s) => rupiah(diterima(s.buku)) }, { key: "pakai", header: "Terpakai", align: "end", secondary: true, cell: (s) => rupiah(s.buku.realisasi) }, { key: "cadang", header: "Dicadangkan", align: "end", secondary: true, cell: (s) => rupiah(s.buku.cadang) }, { key: "sisa", header: "Bisa dipakai", align: "end", cell: sisa },
                        { key: "aksi", header: "Tindakan", cell: (s) => <Button variant="tertiary" aria-label={`Buka buku ${s.nama}`} onClick={() => buka("sumber", { principal, sumber: s.id })}>Buka buku</Button> }]}
                    mobileItem={(s) => <ListItem nama={s.nama} amount={sisa(s)} title={`${s.namaPrincipal}, berakhir ${tanggalWita(s.berakhir)}`} meta={`Terpakai ${rupiah(s.buku.realisasi)}, dicadangkan ${rupiah(s.buku.cadang)}`} badge={<TandaMasa masa={s.masa} aktif={s.aktif} />} onClick={() => buka("sumber", { principal, sumber: s.id })} />}
                    empty={{ title: milik.length ? "Semua sumber dananya sudah ditutup" : "Belum ada sumber dana", message: milik.length ? undefined : hak.catat ? "Tambah sumber dana dari surat atau perjanjian principal, lalu catat saldo awalnya. Pengajuan OFF Program berbeban DM dihitung sendiri sesudah itu." : "Petugas Promo mencatatnya dari surat atau perjanjian principal.", action: milik.length ? undefined : tombol }} />
            </Section>
            {d.sumber.length > 0 && !d.klaim.lengkap && <MessageStrip tone="info" title="Accurate masih dibaca.">Kwitansi promo toko dan penggantian principal baru terbaca {angka(d.klaim.hari)} dari {angka(d.klaim.semua)} hari terakhir. Sisanya menyusul sendiri di belakang layar.</MessageStrip>}
            {tambah && <FormSumber awal={null} principal={principal} daftar={d.principal} jaga={jaga} onTutup={() => setTambah(false)} onJadi={(id, nama, kode) => { setTambah(false); jaga.isian(false); buka("sumber", { principal: kode, sumber: id }); kabar(`${nama} tersimpan. Catat saldo awalnya.`); }} />}
        </div>
    );
}
