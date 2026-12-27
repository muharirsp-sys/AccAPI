/*
 * Tujuan: Daftar pemasok (owner Q478, Q479, Q491): yang ada di Accurate dan yang didaftarkan di sini, keadaannya, dan kapan terakhir dipakai.
 * Caller: ./Pemasok. Dependensi: GET ?bagian=daftar /api/pemasok, ./Isian (FormPemasok). Main Functions: Daftar (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Pilih, daftarIsi } from "@/app/(dashboard)/karyawan/bersama";
import { BarisPonsel } from "@/app/(dashboard)/pengiriman/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { angka } from "@/app/(dashboard)/umum/bersama";
import { Button, MessageStrip, ResponsiveTable, StatusBadge } from "@/components/fiori/core";
import { FilterBar, FormField } from "@/components/fiori/interactive";
import { KELOMPOK_PEMASOK, STATUS_PEMASOK, type KelompokPemasok, type StatusPemasok } from "@/lib/pemasok/aturan";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { LencanaPemasok, useDaftar, type Dasar, type IsiDaftar } from "./bersama";
import { FormPemasok } from "./Isian";

type P = IsiDaftar["rows"][number];
const terakhir = (p: P) => [p.lpb ? `${angka(p.lpb)} barang datang, terakhir ${tanggalWita(p.lpbAkhir)}` : "", p.kantor ? `${angka(p.kantor)} pembelian kantor, terakhir ${tanggalWita(p.kantorAkhir)}` : ""].filter(Boolean).join(". ") || "Belum ada pembelian yang tercatat";
const accurate = (p: P) => (p.accurate.length ? p.accurate.map((x) => `${x.no}${x.hilang ? " sudah tidak ada" : x.berhenti ? " sudah dihentikan" : ""}`).join(", ") : "Belum ada");
const lencana = (p: P) => (p.sah ? p.status === "aktif" ? null : <LencanaPemasok s={p.status} /> : p.status === "mati" ? <LencanaPemasok s="mati" /> : <StatusBadge tone="warn">Belum diperiksa</StatusBadge>);
export default function Daftar({ kabar, jaga, buka }: Dasar) {
    const [load, ulang] = useDaftar(), d = load.data, [cari, setCari] = useState(""), [status, setStatus] = useState<StatusPemasok | "">(""), [kelompok, setKelompok] = useState<KelompokPemasok | "">(""), [baru, setBaru] = useState(false), q = cari.trim().toUpperCase();
    const rows = (d?.rows ?? []).filter((p) => (status ? p.status === status : p.status !== "mati") && (!kelompok || p.kelompok === kelompok) && (!q || [p.kode, p.nama, ...p.accurate.flatMap((x) => [x.no, x.nama])].some((x) => x.toUpperCase().includes(q)))), { tampil, lagi } = useSebagian(rows, `${q}|${status}|${kelompok}`);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Pemasok" />;
    const reset = () => { setCari(""); setStatus(""); setKelompok(""); }, tambah = d.hak.kelola ? <Button onClick={() => setBaru(true)}>Daftarkan pemasok</Button> : undefined, alamat = (p: P) => `/pemasok?bagian=daftar&id=${p.id}`, lihat = (p: P) => buka({ bagian: "daftar", id: p.id });
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Pemasok" />
            {!d.dibaca && <MessageStrip tone="info" title="Daftar dari Accurate belum terbaca.">Pemasok dari Accurate masuk sendiri paling lama tiga jam sesudah aplikasi menyala.</MessageStrip>}
            <FilterBar title="Pemasok" activeCount={Number(status !== "") + Number(kelompok !== "")} onReset={reset} actions={tambah}
                search={<FormField label="Cari">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" placeholder="Nama atau kode" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField>}
                fields={<><Pilih label="Keadaan" wajib={false} kosong="Semua yang masih dipakai" isi={daftarIsi(STATUS_PEMASOK)} nilai={status} onUbah={(x) => setStatus(x as StatusPemasok | "")} /><Pilih label="Kelompok" wajib={false} kosong="Semua kelompok" isi={daftarIsi(KELOMPOK_PEMASOK)} nilai={kelompok} onUbah={(x) => setKelompok(x as KelompokPemasok | "")} /></>}
                chips={[...(status ? [{ label: STATUS_PEMASOK[status], onRemove: () => setStatus("") }] : []), ...(kelompok ? [{ label: KELOMPOK_PEMASOK[kelompok], onRemove: () => setKelompok("") }] : [])]} />
            <ResponsiveTable title="Daftar pemasok" count={rows.length} rows={tampil} rowKey={(p) => p.id}
                empty={d.rows.length ? { title: "Tidak ada yang cocok", message: "Ubah kata yang dicari atau hapus filternya.", action: <Button onClick={reset}>Hapus filter</Button> } : { title: "Belum ada pemasok", message: "Pemasok dari Accurate masuk sendiri. Yang hanya dipakai untuk kebutuhan kantor didaftarkan di sini.", action: tambah }}
                columns={[
                    { key: "nama", header: "Pemasok", cell: (p) => <><a href={alamat(p)} onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); lihat(p); }}>{p.nama}</a><div className="fi-small fi-muted">{p.kode}, {KELOMPOK_PEMASOK[p.kelompok]}</div></> },
                    { key: "keadaan", header: "Keadaan", cell: (p) => <>{lencana(p) ?? <span className="fi-muted">Aktif</span>}{p.statusKet && <div className="fi-small fi-muted">{p.statusKet}</div>}</> },
                    { key: "accurate", header: "Kode di Accurate", secondary: true, cell: accurate },
                    { key: "beli", header: "Pembelian", cell: terakhir },
                ]}
                mobileItem={(p) => <BarisPonsel nama={p.nama} title={p.statusKet || terakhir(p)} meta={`${p.kode}. ${KELOMPOK_PEMASOK[p.kelompok]}`} badge={lencana(p) ?? undefined} href={alamat(p)} onClick={() => lihat(p)} />} />
            {lagi}
            {d.dibaca && <p className="fi-small fi-muted" style={{ margin: 0 }}>Dibaca dari Accurate {waktuWita(d.dibaca)} WITA.</p>}
            {baru && <FormPemasok jaga={jaga} onTutup={() => setBaru(false)} onJadi={(t, id) => { setBaru(false); jaga.isian(false); buka({ bagian: "daftar", id }); kabar(t); }} />}
        </div>
    );
}
