/*
 * Tujuan: Pertanyaan karyawan atas slipnya dan jawabannya (owner Q382). Caller: ./Gaji, ./Orang (FormJawab). Dependensi: GET ?bagian=tanya, POST jawab /api/gaji. Main Functions: Tanya (default), FormJawab. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, Section } from "@/components/fiori/core";
import type { isiTanya } from "@/lib/gaji/lihat";
import { waktuWita } from "@/lib/tampil";
import { FormTeks } from "./Orang";
import { tindak, useGaji, type Bentuk, type Dasar, type Umum } from "./bersama";

type Satu = Awaited<ReturnType<typeof isiTanya>>[number];
export default function Tanya({ kabar, jaga, buka }: Dasar) {
    const [load, ulang] = useGaji<{ rows: Satu[] } & Umum>({ bagian: "tanya" }), d = load.data, [di, setDi] = useState<Satu | null>(null), [lama, setLama] = useState(false);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Pertanyaan" />;
    const belum = d.rows.filter((t) => !t.jawab), sudah = d.rows.filter((t) => t.jawab), satu = (t: Satu) => <Baris key={t.id} judul={t.tanya} ket={`${t.nama}, gaji ${t.bulan}. ${waktuWita(t.pada)} WITA`}>{t.jawab && <Catatan>{t.jawabNama}: {t.jawab}</Catatan>}<span className="fi-btnrow fi-btnrow--teks">{!t.jawab && (t.karyawanId === d.hak.karyawan ? <span className="fi-small fi-muted">Pertanyaan Anda sendiri dijawab orang lain</span> : <Button aria-label={`Jawab pertanyaan ${t.nama}`} onClick={() => setDi(t)}>Jawab</Button>)}<Button variant="tertiary" aria-label={`Buka gaji ${t.nama} ${t.bulan}`} onClick={() => buka({ bagian: "gajian", id: t.periodeId, orang: t.karyawanId })}>Buka gajinya</Button></span></Baris>;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Pertanyaan" />
            <Section title="Belum dijawab" subtitle={belum.length ? `${angka(belum.length)} pertanyaan` : undefined}>{!belum.length ? <EmptyState title="Tidak ada pertanyaan yang menunggu" message="Karyawan bertanya dari slipnya di Halaman Saya, dan pertanyaannya tampil di sini." /> : <ul style={POLOS}>{belum.map(satu)}</ul>}</Section>
            {sudah.length > 0 && <Section title="Sudah dijawab" actions={<Button variant="tertiary" aria-expanded={lama} onClick={() => setLama(!lama)}>{lama ? "Sembunyikan" : `Lihat ${angka(sudah.length)} pertanyaan`}</Button>}>{lama && <ul style={POLOS}>{sudah.map(satu)}</ul>}</Section>}
            {di && <FormJawab id={di.id} tanya={di.tanya} jaga={jaga} onTutup={() => setDi(null)} onJadi={(x) => { setDi(null); kabar(x); ulang(); }} />}
        </div>
    );
}
export const FormJawab = ({ id, tanya, ...x }: Bentuk & { id: string; tanya: string }) => <FormTeks {...x} judul="Jawab pertanyaan" ket={tanya} label="Jawaban" semula="" tombol="Kirim jawaban" maks={1000} kirim={async (jawab) => { await tindak("jawab", { id, jawab }); return "Jawabannya sudah terkirim dan bisa dibaca di slipnya."; }} />;
