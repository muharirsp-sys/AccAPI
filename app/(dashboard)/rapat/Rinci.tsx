/*
 * Tujuan: Satu rapat (owner Q764-Q773): jadwal dan pesertanya, tindak lanjut rapat sebelumnya, agenda, bahan angka, notulen yang sudah terbit beserta ralatnya, dan riwayatnya. Menulis notulen membuka isian sendiri.
 * Caller: ./Rapat. Dependensi: GET ?bagian=rapat, POST batal|ralat /api/rapat, ./{Jadwal,Agenda,Bahan,Notulen,Putusan}. Main Functions: Rinci (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Catatan, uuid } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Riwayat } from "@/app/(dashboard)/umum/bersama";
import { Button, EmptyState, KeyValues, MessageStrip, Section } from "@/components/fiori/core";
import { geser } from "@/lib/hr/aturan";
import { ISI_NOTULEN, JENIS_RAPAT, KUNCI_WIDGET, NOTULEN_KOSONG, TANYA_WIDGET } from "@/lib/rapat/aturan";
import { hariIniWita, waktuWita } from "@/lib/tampil";
import Agenda from "./Agenda";
import Bahan from "./Bahan";
import { LencanaRapat, ringkasLanjut, tindak, useRapat, waktuRapat, type Dasar, type DataRapat } from "./bersama";
import Jadwal from "./Jadwal";
import Notulen from "./Notulen";
import { DaftarPutusan } from "./Putusan";

type Di = "jadwal" | "berikut" | "batal" | "ralat";
export default function Rinci({ di: tujuan, kabar, jaga, buka }: Dasar) {
    const id = tujuan.id!, [load, ulang] = useRapat<DataRapat>({ bagian: "rapat", id }), d = load.data, [di, setDi] = useState<Di | null>(null), [tulis, setTulis] = useState(false), kembali = () => buka({ bagian: tujuan.bagian });
    if (!d) return load.status === "galat" ? <><Tunggu load={load} ulang={ulang} label="Rapat" /><Button onClick={kembali}>Kembali ke daftar</Button></> : <Tunggu load={load} ulang={ulang} label="Rapat" />;
    const { rapat: r, peran } = d, jadwal = r.status === "jadwal", tutup = () => setDi(null), jadi = (t: string) => { tutup(); kabar(t); ulang(); }, form = { jaga, onTutup: tutup, onJadi: jadi };
    if (tulis) return <Notulen d={d} jaga={jaga} onTutup={() => jaga.tanya(() => { setTulis(false); ulang(); })} onTerbit={(t) => { setTulis(false); jadi(t); }} />;
    return (
        <div className="grid gap-4">
            <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={kembali}>Kembali ke daftar</Button></span>
            <Tunggu load={load} ulang={ulang} label="Rapat" />
            {r.ruangBatal && <MessageStrip tone="warn" title="Ruangannya sudah dilepas.">{r.ruangBatal}. {peran.tulis ? "Ubah jadwalnya untuk memilih tempat lain." : "Tanyakan tempatnya kepada ketua atau notulis."}</MessageStrip>}
            {r.status === "batal" && <MessageStrip tone="info" title="Rapat ini dibatalkan.">{r.statusKet}</MessageStrip>}
            <Section title={r.judul} subtitle={<LencanaRapat r={{ status: r.status, lewat: d.lewat }} />} actions={jadwal && peran.tulis && d.mulaiSudah ? <Button variant="primary" onClick={() => setTulis(true)}>Tulis notulen</Button> : r.status === "terbit" && d.buat ? <Button onClick={() => setDi("berikut")}>Jadwalkan berikutnya</Button> : undefined}>
                <div className="fi-sect-in grid gap-3">
                    <KeyValues align="start" items={[["Nomor", r.nomor], ["Jenis", `${JENIS_RAPAT[r.jenis]}${r.principal ? `, ${r.principal}` : ""}`], ["Waktu", waktuRapat(r)], ["Tempat", r.tempat || "Belum ditentukan"], ["Ketua", r.ketua], ["Notulis", r.notulis], ["Peserta", r.peserta.map((p) => p.nama).join(", ")], ...(r.tamu ? [["Tamu dari luar", r.tamu] as [string, string]] : []), ...(r.terbit ? [["Notulen terbit", `${waktuWita(r.terbit)} WITA, oleh ${r.terbitOleh}`] as [string, string]] : [])]} />
                    {jadwal && (peran.tulis || peran.batal) && <span className="fi-btnrow fi-btnrow--teks">{peran.tulis && !d.mulaiSudah && <Button variant="tertiary" onClick={() => setTulis(true)}>Siapkan notulen</Button>}{peran.tulis && <Button variant="tertiary" onClick={() => setDi("jadwal")}>Ubah jadwal</Button>}{peran.batal && <Button variant="tertiary" onClick={() => setDi("batal")}>Batalkan rapat</Button>}</span>}
                </div>
            </Section>
            {d.lanjut && <Section title="Tindak lanjut rapat sebelumnya" subtitle={`${d.lanjut.dari.nomor}, ${waktuWita(d.lanjut.dari.mulai).slice(0, 10)}. ${ringkasLanjut(d.lanjut.hitung)}`}>{d.lanjut.rows.length ? <DaftarPutusan rows={d.lanjut.rows} dari jaga={jaga} onSelesai={jadi} label="Keputusan rapat sebelumnya" /> : <EmptyState title="Rapat sebelumnya tidak menghasilkan keputusan" />}</Section>}
            <Agenda r={r} ubah={jadwal && peran.tulis} jaga={jaga} onJadi={jadi} />
            {jadwal && <Bahan id={id} />}
            {r.status === "terbit" ? <Terbit d={d} jaga={jaga} jadi={jadi} onRalat={() => setDi("ralat")} /> : jadwal && !peran.tulis && <Section title="Notulen"><EmptyState title="Belum diterbitkan" message={`${r.notulis} menulisnya, lalu ${r.ketua} memeriksa dan menerbitkannya.`} /></Section>}
            <Riwayat rows={d.jejak} title="Riwayat perubahan" />
            {di === "jadwal" && <Jadwal rapat={r} ketua={peran.ketua} jaga={jaga} onTutup={tutup} onJadi={jadi} />}
            {di === "berikut" && <Jadwal rapat={r} berikut={r.jenis === "harian" || r.jenis === "mingguan" ? geser(hariIniWita(new Date(r.mulai)), r.jenis === "harian" ? 1 : 7) : ""} jaga={jaga} onTutup={tutup} onJadi={(t, baru) => { tutup(); jaga.isian(false); buka({ bagian: "datang", id: baru }); kabar(t); }} />}
            {di === "batal" && <Satu id={id} aksi="batal" {...form} />}
            {di === "ralat" && <Satu id={id} aksi="ralat" {...form} />}
        </div>
    );
}
const Teks = ({ children }: { children: string }) => <p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{children}</p>;
function Terbit({ d, jaga, jadi, onRalat }: { d: DataRapat; jaga: Bentuk["jaga"]; jadi: (t: string) => void; onRalat: () => void }) {
    const { rapat: r } = d, n = { ...NOTULEN_KOSONG, ...r.notulen }, hadir = new Set(n.hadir), ralat = d.jejak.filter((j) => j.ralat).reverse(), absen = r.peserta.filter((p) => !hadir.has(p.id)), isi = (Object.keys(ISI_NOTULEN) as (keyof typeof ISI_NOTULEN)[]).filter((k) => n[k]), tanya = KUNCI_WIDGET.filter((k) => n.widget?.[k]);
    return <>
        {ralat.length > 0 && <Section title="Ralat notulen"><div className="fi-sect-in"><ul style={{ ...POLOS, display: "grid", gap: 12 }}>{ralat.map((j) => <li key={j.id}><Teks>{j.ralat!}</Teks><Catatan>{j.oleh}, {waktuWita(j.pada)} WITA</Catatan></li>)}</ul></div></Section>}
        <Section title="Notulen" actions={d.peran.tulis ? <Button variant="tertiary" onClick={onRalat}>Tambah ralat</Button> : undefined}>
            <div className="fi-sect-in grid gap-4">
                <div><b>Hadir</b><Teks>{r.peserta.filter((p) => hadir.has(p.id)).map((p) => p.nama).join(", ")}</Teks>{absen.length > 0 && <Catatan>Tidak hadir: {absen.map((p) => p.nama).join(", ")}</Catatan>}</div>
                {isi.map((k) => <div key={k}><b>{ISI_NOTULEN[k]}</b><Teks>{n[k]}</Teks></div>)}
                {tanya.map((k) => <div key={k}><b>{TANYA_WIDGET[k]}</b><Teks>{n.widget![k]}</Teks></div>)}
            </div>
        </Section>
        <Section title="Keputusan" subtitle={d.keputusan.length ? `${d.keputusan.length} keputusan` : undefined}>{d.keputusan.length ? <DaftarPutusan rows={d.keputusan} jaga={jaga} onSelesai={jadi} label="Keputusan rapat ini" /> : <EmptyState title="Rapat ini tidak menghasilkan keputusan" />}</Section>
    </>;
}
const SATU = { batal: ["Batalkan rapat ini?", "Alasan", "Batalkan rapat", "Rapatnya dibatalkan.", "Ruangan yang dipesan ikut dilepas."], ralat: ["Tambah ralat", "Yang keliru dan yang benar", "Simpan ralat", "Ralatnya ditambahkan.", "Isi notulen yang terbit tidak berubah. Ralatnya tampil di atasnya."] } as const;
function Satu({ id, aksi, jaga, onTutup, onJadi }: Bentuk & { id: string; aksi: keyof typeof SATU }) {
    const [judul, label, kirim, kabar, ket] = SATU[aksi], [isi, setIsi] = useState(""), [ralatId] = useState(uuid);
    return <DialogIsian jaga={jaga} terisi={isi !== ""} open onClose={onTutup} title={judul} description={ket} cancelLabel="Kembali" tone={aksi === "batal" ? "negative" : "primary"} confirmLabel={kirim} confirmDisabled={isi.trim().length < 5 ? "Tulis penjelasannya dulu" : undefined} onConfirm={async () => { await tindak(aksi, aksi === "batal" ? { id, ket: isi } : { id, ralatId, isi }); onJadi(kabar); }}><IsianPanjang label={label} required nilai={isi} onUbah={setIsi} baris={3} maks={aksi === "batal" ? 300 : 1000} /></DialogIsian>;
}
