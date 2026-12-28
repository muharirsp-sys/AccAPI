/*
 * Tujuan: Daftar materi pelatihan (owner Q414, Q416, Q428): yang berlaku dan yang menunggu pengesahan, beserta berapa orang yang sudah lulus dan yang lewat batasnya.
 * Caller: ./Pelatihan. Dependensi: GET ?bagian=materi /api/pelatihan, ./FormMateri. Main Functions: Materi (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Catatan } from "@/app/(dashboard)/karyawan/bersama";
import { BarisPonsel } from "@/app/(dashboard)/pengiriman/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { tanggalWita } from "@/lib/tampil";
import FormMateri from "./FormMateri";
import { LencanaMateri, useLatih, type DaftarMateri } from "./bersama";

type M = DaftarMateri["rows"][number];
export default function Materi({ kabar, jaga, onBuka }: { kabar: (t: string) => void; jaga: Jaga; onBuka: (id: string) => void }) {
    const [load, ulang] = useLatih<DaftarMateri>({ bagian: "materi" }), d = load.data, [cari, setCari] = useState(""), [baru, setBaru] = useState(false), q = cari.trim().toUpperCase();
    const rows = (d?.rows ?? []).filter((m) => !q || `${m.kode} ${m.judul}`.toUpperCase().includes(q)), { tampil, lagi } = useSebagian(rows, q);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Materi pelatihan" />;
    const nama = new Map(d.jabatan.map((j) => [j.id, j.nama])), untuk = (m: M) => (m.jabatan.length ? m.jabatan.length > 2 ? `${m.jabatan.length} jabatan` : m.jabatan.map((j) => nama.get(j) ?? "Jabatan lama").join(", ") : "Semua karyawan"), buka = (m: M) => <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Buka ${m.judul}`} onClick={() => onBuka(m.id)}>Buka</Button></span>;
    const lulus = (m: M) => (m.hitung ? `${m.hitung.lulus} dari ${m.hitung.orang}` : "-"), lencana = (m: M) => <><LencanaMateri status={m.status} />{m.sopBaru && <div style={{ marginTop: 4 }}><StatusBadge tone="warn">SOP sudah berganti</StatusBadge></div>}{m.hitung && m.hitung.lewat > 0 && <div style={{ marginTop: 4 }}><StatusBadge tone="neg">{m.hitung.lewat} orang lewat batas</StatusBadge></div>}</>;
    const ket = (m: M) => [`${m.kode} versi ${m.versi}`, m.wajib ? "wajib" : "", m.soal ? `${m.soal} soal` : "tanpa soal"].filter(Boolean).join(", "), tombol = d.hak.kelola && <Button variant="primary" onClick={() => setBaru(true)}>Tulis materi</Button>;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Materi pelatihan" />
            {d.rows.length > 10 && <div style={{ maxWidth: 360 }}><FormField label="Cari materi">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField></div>}
            <ResponsiveTable title="Materi" count={rows.length} actions={tombol || undefined} rows={tampil} rowKey={(m) => m.id} empty={d.rows.length ? { title: "Tidak ada yang cocok", message: "Ubah kata yang dicari.", action: <Button onClick={() => setCari("")}>Tampilkan semua</Button> } : { title: "Belum ada materi", message: "Materi bisa berupa tulisan, berkas, tautan, atau SOP yang sudah berlaku." }}
                columns={[{ key: "judul", header: "Materi", cell: (m) => <>{m.judul}<div className="fi-small fi-muted">{ket(m)}</div></> }, { key: "untuk", header: "Untuk", secondary: true, cell: untuk }, { key: "lulus", header: "Sudah lulus", align: "end", cell: lulus }, { key: "status", header: "Keadaan", cell: lencana }, { key: "aksi", header: "Tindakan", cell: buka }]}
                mobileItem={(m) => <BarisPonsel nama={m.judul} amount={m.hitung ? `${lulus(m)} lulus` : undefined} title={ket(m)} meta={`Untuk ${m.jabatan.length ? untuk(m) : "semua karyawan"}`} badge={lencana(m)} aksi={buka(m)} />} />
            {lagi}
            {d.lama.length > 0 && <Section title="Ditolak atau tidak dipakai lagi"><ul style={POLOS}>{d.lama.map((m) => <Baris key={m.id} judul={m.judul} ket={[`${m.kode} versi ${m.versi}`, m.oleh && `${m.oleh}, ${tanggalWita(m.pada)}`].filter(Boolean).join(". ")}>{m.alasan && <Catatan>{m.alasan}</Catatan>}<span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Buka ${m.judul} versi ${m.versi}`} onClick={() => onBuka(m.id)}>Buka</Button></span></Baris>)}</ul></Section>}
            {baru && <FormMateri d={d} jaga={jaga} onTutup={() => setBaru(false)} onJadi={(t) => { setBaru(false); kabar(t); ulang(); }} />}
        </div>
    );
}
