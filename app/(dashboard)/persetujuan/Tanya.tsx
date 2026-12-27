/*
 * Tujuan: Pertanyaan dari yang memutuskan kepada pengajunya, supaya penjelasannya tercatat di pengajuan itu (owner Q756, Q796).
 * Caller: ./Persetujuan. Dependensi: GET ?bagian=tanya, POST jawab /api/persetujuan. Main Functions: Tanya (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Catatan } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, Section, StatusBadge } from "@/components/fiori/core";
import { JENIS_SETUJU } from "@/lib/persetujuan/aturan";
import type { BarisTanya } from "@/lib/persetujuan/lihat";
import { waktuWita } from "@/lib/tampil";
import { tindak, useSetuju, type Dasar, type DataTanya } from "./bersama";

export default function Tanya({ kabar, jaga }: Dasar) {
    const [load, ulang] = useSetuju<DataTanya>({ bagian: "tanya" }), d = load.data, [di, setDi] = useState<BarisTanya | null>(null), { tampil, lagi } = useSebagian(d?.lain ?? [], "");
    if (!d) return <Tunggu load={load} ulang={ulang} label="Pertanyaan" />;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Pertanyaan" />
            <Section title="Perlu Anda jawab" subtitle={d.perlu.length ? `${angka(d.perlu.length)} pertanyaan. Pengajuannya menunggu jawaban Anda.` : undefined}>{d.perlu.length ? <ul style={POLOS}>{d.perlu.map((t) => <Baris key={t.id} judul={t.judul} ket={`${JENIS_SETUJU[t.jenis].nama}. ${t.oleh} bertanya ${waktuWita(t.pada)} WITA`}><span style={{ overflowWrap: "anywhere" }}>{t.isi}</span><span className="fi-btnrow fi-btnrow--teks"><Button aria-label={`Jawab pertanyaan ${t.judul}`} onClick={() => setDi(t)}>Jawab</Button></span></Baris>)}</ul> : <EmptyState title="Tidak ada pertanyaan untuk Anda" message="Kalau yang memutuskan membutuhkan penjelasan tentang pengajuan Anda, pertanyaannya tampil di sini." />}</Section>
            {tampil.length > 0 && <Section title="Pertanyaan lain"><ul style={POLOS}>{tampil.map((t) => <Baris key={t.id} judul={t.judul} ket={`${JENIS_SETUJU[t.jenis].nama}. ${t.oleh} bertanya ke ${t.kepada}, ${waktuWita(t.pada)} WITA`} lencana={<StatusBadge tone={t.jawabPada ? "pos" : "neu"}>{t.jawabPada ? "Dijawab" : "Belum dijawab"}</StatusBadge>}><span style={{ overflowWrap: "anywhere" }}>{t.isi}</span>{t.jawabPada && <Catatan>{t.kepada} menjawab {waktuWita(t.jawabPada)} WITA: {t.jawab}</Catatan>}</Baris>)}</ul>{lagi}</Section>}
            {di && <Jawab t={di} jaga={jaga} onTutup={() => setDi(null)} onJadi={(x) => { setDi(null); kabar(x); ulang(); }} />}
        </div>
    );
}
function Jawab({ t, jaga, onTutup, onJadi }: Bentuk & { t: BarisTanya }) {
    const [isi, setIsi] = useState("");
    return (
        <DialogIsian jaga={jaga} terisi={isi !== ""} open onClose={onTutup} title="Jawab pertanyaan" description="Jawaban tidak bisa diubah sesudah dikirim." confirmLabel="Kirim jawaban" cancelLabel="Kembali" confirmDisabled={isi.trim() ? undefined : "Tulis jawabannya"} onConfirm={async () => { await tindak("jawab", { id: t.id, jawab: isi }); onJadi(`Jawaban dikirim ke ${t.oleh}.`); }}>
            <div className="grid gap-3"><div style={{ overflowWrap: "anywhere" }}><b>{t.judul}</b><div>{t.oleh}: {t.isi}</div></div><IsianPanjang label="Jawaban" required nilai={isi} onUbah={setIsi} baris={3} maks={1000} /></div>
        </DialogIsian>
    );
}
