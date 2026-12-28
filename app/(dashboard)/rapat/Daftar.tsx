/*
 * Tujuan: Daftar rapat yang diikuti akun ini: yang akan datang, dan arsip notulennya (owner Q764).
 * Caller: ./Rapat. Dependensi: GET ?bagian=datang|lalu /api/rapat, ./Jadwal. Main Functions: Daftar (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, Section } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { JENIS_RAPAT } from "@/lib/rapat/aturan";
import type { BarisRapat } from "@/lib/rapat/lihat";
import { LencanaRapat, ringkasLanjut, useRapat, waktuRapat, type Dasar, type DataDaftar } from "./bersama";
import Jadwal from "./Jadwal";

export default function Daftar({ di, kabar, jaga, buka }: Dasar) {
    const lalu = di.bagian === "lalu", [tulis, setTulis] = useState(""), [cari, setCari] = useState(""), [load, ulang] = useRapat<DataDaftar>({ bagian: di.bagian, cari }), d = load.data, [baru, setBaru] = useState(false), { tampil, lagi } = useSebagian(d?.rows ?? [], cari);
    const tombol = d?.buat && !lalu ? <Button variant="primary" onClick={() => setBaru(true)}>Jadwalkan rapat</Button> : undefined;
    return (
        <Section title={lalu ? "Arsip rapat" : "Rapat Anda"} subtitle={d?.rows.length ? `${angka(d.rows.length)}${d.penuh ? " teratas" : ""} rapat` : undefined} actions={d?.rows.length ? tombol : undefined}>
            {(lalu || cari) && <form className="fi-sect-in" onSubmit={(e) => { e.preventDefault(); setCari(tulis.trim()); }}><FormField label="Cari judul, nomor, atau principal">{(a) => <span style={{ display: "flex", gap: 8, maxWidth: 520 }}><input {...a} type="search" className="fi-input" style={{ minWidth: 0 }} maxLength={80} value={tulis} onChange={(e) => setTulis(e.target.value)} /><Button type="submit">Cari</Button></span>}</FormField></form>}
            <Tunggu load={load} ulang={ulang} label="Rapat" />
            {d && (tampil.length ? <><ul style={POLOS}>{tampil.map((r) => <Satu key={r.id} r={r} onBuka={() => buka({ bagian: di.bagian, id: r.id })} />)}</ul>{lagi}{d.penuh && <div className="fi-sect-in"><Catatan>Hanya 200 rapat yang tampil. {lalu ? "Cari judul atau nomornya untuk melihat yang lain." : ""}</Catatan></div>}</>
                : <EmptyState title={cari ? "Tidak ada yang cocok" : lalu ? "Belum ada notulen yang terbit" : "Belum ada rapat"} message={cari ? "Ubah kata pencariannya." : lalu ? "Rapat yang notulennya sudah terbit atau yang dibatalkan tersimpan di sini." : "Rapat yang mengundang Anda tampil di sini."} action={cari ? undefined : tombol} />)}
            {baru && <Jadwal jaga={jaga} onTutup={() => setBaru(false)} onJadi={(teks, id) => { setBaru(false); jaga.isian(false); buka({ bagian: "datang", id }); kabar(teks); }} />}
        </Section>
    );
}
const Satu = ({ r, onBuka }: { r: BarisRapat; onBuka: () => void }) => (
    <Baris judul={r.judul} ket={`${JENIS_RAPAT[r.jenis]}${r.principal ? ` ${r.principal}` : ""}. ${waktuRapat(r)}${r.tempat ? `, ${r.tempat}` : ""}`} lencana={<LencanaRapat r={r} />}>
        <Catatan>{r.nomor}. Ketua {r.ketua}, notulis {r.notulis}, {angka(r.peserta)} peserta{r.lanjut.semua ? `. ${ringkasLanjut(r.lanjut)}` : ""}{r.statusKet ? `. Alasan: ${r.statusKet}` : ""}</Catatan>
        <span className="fi-btnrow fi-btnrow--teks"><Button variant={r.lewat && r.tulis ? "secondary" : "tertiary"} aria-label={`Buka ${r.nomor} ${r.judul}`} onClick={onBuka}>{r.status === "terbit" ? "Baca notulen" : r.lewat && r.tulis ? "Tulis notulen" : "Buka"}</Button></span>
    </Baris>
);
