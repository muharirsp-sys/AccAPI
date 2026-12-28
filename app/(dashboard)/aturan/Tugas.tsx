/*
 * Tujuan: Tugas yang lahir dari aturan usaha untuk akun ini (owner Q825, Q831): apa yang kena, apa yang harus dilakukan, dan menandainya sudah ditangani.
 * Caller: ./Aturan. Dependensi: GET ?bagian=tugas, POST tangani /api/aturan. Main Functions: Tugas (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, Section } from "@/components/fiori/core";
import type { TugasAturan } from "@/lib/aturan/lihat";
import { waktuWita } from "@/lib/tampil";
import { NamaCatatan, isiTeks, useAturan, type Akun, type Dasar } from "./bersama";
import { Menangani } from "./Langkah";

export default function Tugas({ kabar, jaga }: Dasar) {
    const [load, ulang] = useAturan<Akun & { rows: TugasAturan[]; jumlah: number }>({ bagian: "tugas" }), d = load.data, { tampil, lagi } = useSebagian(d?.rows ?? [], "tugas"), [pilih, setPilih] = useState<TugasAturan | null>(null);
    return (
        <Section title="Tugas dari aturan" subtitle={d?.jumlah ? `${angka(d.jumlah)} menunggu Anda${d.jumlah > d.rows.length ? `. Ditampilkan ${angka(d.rows.length)} yang paling lama` : ""}` : undefined}>
            <Tunggu load={load} ulang={ulang} label="Tugas dari aturan" />
            {d && (tampil.length ? <><ul style={POLOS}>{tampil.map((t) => (
                <Baris key={`${t.kode}|${t.kunci}`} judul={<NamaCatatan objek={t.objek} kunci={t.kunci} nama={t.nama} />} ket={isiTeks(t.objek, t.isi, t.kolom)}>
                    <p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{t.pesan}</p>
                    <Catatan>{t.nomor}, {t.aturan}. Kena sejak {waktuWita(t.sejak)} WITA.</Catatan>
                    <span className="fi-btnrow"><Button aria-label={`Tandai ${t.nama} sudah ditangani`} onClick={() => setPilih(t)}>Tandai sudah ditangani</Button></span>
                </Baris>
            ))}</ul>{lagi}</> : <EmptyState title="Tidak ada tugas dari aturan" message="Tugas muncul di sini saat ada data yang kena aturan dan Anda penerimanya. Pemeriksaannya berjalan tiap jam." />)}
            {pilih && <Menangani t={pilih} jaga={jaga} onTutup={() => setPilih(null)} onJadi={(x) => { setPilih(null); ulang(); kabar(x); }} />}
        </Section>
    );
}
