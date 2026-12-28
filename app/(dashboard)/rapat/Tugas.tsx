/*
 * Tujuan: Yang menunggu akun ini dari rapat: keputusan yang dikerjakannya, hasil yang harus diperiksanya sebagai ketua, dan notulen yang belum terbit (owner Q769, Q770).
 * Caller: ./Rapat. Dependensi: GET ?bagian=tugas /api/rapat, ./Putusan. Main Functions: Tugas (default). Side Effects: HTTP.
 */
"use client";

import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, Section } from "@/components/fiori/core";
import { waktuWita } from "@/lib/tampil";
import { useRapat, type Dasar, type DataTugas } from "./bersama";
import { DaftarPutusan } from "./Putusan";

export default function Tugas({ kabar, jaga, buka }: Dasar) {
    const [load, ulang] = useRapat<DataTugas>({ bagian: "tugas" }), d = load.data, selesai = (t: string) => { kabar(t); ulang(); };
    if (!d) return <Tunggu load={load} ulang={ulang} label="Tugas rapat" />;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Tugas rapat" />
            <Section title="Anda kerjakan" subtitle="Keputusan rapat yang penanggung jawabnya Anda">{d.milik.length ? <DaftarPutusan rows={d.milik} dari jaga={jaga} onSelesai={selesai} label="Keputusan yang Anda kerjakan" /> : <EmptyState title="Tidak ada keputusan yang Anda kerjakan" message="Keputusan rapat yang menunjuk Anda tampil di sini sesudah notulennya terbit." />}</Section>
            {d.periksa.length > 0 && <Section title="Anda periksa" subtitle="Hasil dari rapat yang Anda pimpin"><DaftarPutusan rows={d.periksa} dari jaga={jaga} onSelesai={selesai} label="Hasil yang Anda periksa" /></Section>}
            {d.notulen.length > 0 && <Section title="Notulen belum terbit"><ul style={POLOS}>{d.notulen.map((r) => <Baris key={r.id} judul={r.judul} ket={`${r.nomor}, ${waktuWita(r.mulai)} WITA`}><span className="fi-btnrow fi-btnrow--teks"><Button aria-label={`Buka notulen ${r.nomor}`} onClick={() => buka({ bagian: "datang", id: r.id })}>{r.ketua ? "Periksa dan terbitkan" : "Tulis notulen"}</Button></span></Baris>)}</ul></Section>}
        </div>
    );
}
