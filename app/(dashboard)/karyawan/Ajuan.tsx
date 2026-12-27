/*
 * Tujuan: Pengajuan seluruh karyawan untuk diputuskan HRD (owner Q356, Q368-Q371), dan mengajukan bagi orang yang tidak punya akun atau sedang tidak bisa mengajukan sendiri.
 * Caller: ./Karyawan. Dependensi: GET ?bagian=ajuan dan ?bagian=susunan, ./Pengajuan. Main Functions: Ajuan (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, Section } from "@/components/fiori/core";
import { FilterBar, FormField } from "@/components/fiori/interactive";
import { JENIS_AJUAN } from "@/lib/hr/aturan";
import type { isiAjuan } from "@/lib/hr/lihat";
import type { SusunanKini } from "./Isian";
import { DaftarAjuan, FormAjuan } from "./Pengajuan";
import { Pilih, daftarIsi, tindak, useKaryawan, type Dasar, type Hak } from "./bersama";

type Isi = Awaited<ReturnType<typeof isiAjuan>> & { hariIni: string; hak: Hak };
const TAHAP = { hrd: "Menunggu HRD", atasan: "Menunggu atasan", lain: "Sudah diputuskan" } as const;
type Tahap = keyof typeof TAHAP;
const tahap = (s: Isi["rows"][number]["status"]): Tahap => (s === "hrd" || s === "dilaporkan" ? "hrd" : s === "atasan" ? "atasan" : "lain");
export default function Ajuan({ kabar, jaga }: Dasar) {
    const [semua, setSemua] = useState(false), [load, ulang] = useKaryawan<Isi>({ bagian: "ajuan", ...(semua ? { semua: "1" } : {}) }), [susunan] = useKaryawan<SusunanKini>({ bagian: "susunan" }), d = load.data;
    const [cari, setCari] = useState(""), [jenis, setJenis] = useState(""), [baru, setBaru] = useState(false), q = cari.trim().toUpperCase();
    const rows = (d?.rows ?? []).filter((a) => (!jenis || a.jenis === jenis) && (!q || `${a.nama} ${a.nomor}`.toUpperCase().includes(q))), selesai = rows.filter((a) => tahap(a.status) === "lain"), { tampil, lagi } = useSebagian(selesai, `${q}|${jenis}|${semua}`);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Pengajuan" />;
    const { hak } = d, daftar = { dampak: d.dampak, hariIni: d.hariIni, jaga, kirim: tindak, onSelesai: (x: string) => { kabar(x); ulang(); }, pihak: (a: Isi["rows"][number]) => ({ pemohon: a.karyawanId === hak.karyawanId, atasan: a.atasanId !== null && a.atasanId === hak.karyawanId, hrd: hak.kelola, wakil: hak.kelola && !a.berakun }) };
    const s = susunan.data, bagian = (t: Exclude<Tahap, "lain">, kosong: string, ket: string) => { const r = rows.filter((a) => tahap(a.status) === t); return <Section title={TAHAP[t]} subtitle={r.length ? `${angka(r.length)} pengajuan` : undefined}>{r.length ? <DaftarAjuan rows={r} {...daftar} /> : <EmptyState title={kosong} message={ket} />}</Section>; };
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Pengajuan" />
            <FilterBar title="Pengajuan" activeCount={Number(jenis !== "")} onReset={() => { setCari(""); setJenis(""); }} actions={hak.kelola ? <Button disabled={!s} disabledReason={s ? undefined : "Daftar karyawan masih dimuat"} onClick={() => setBaru(true)}>Ajukan untuk karyawan</Button> : undefined}
                search={<FormField label="Cari">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" placeholder="Nama atau nomor pengajuan" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField>}
                fields={<Pilih label="Jenis" wajib={false} kosong="Semua jenis" isi={daftarIsi(JENIS_AJUAN)} nilai={jenis} onUbah={setJenis} />} chips={jenis ? [{ label: JENIS_AJUAN[jenis as keyof typeof JENIS_AJUAN], onRemove: () => setJenis("") }] : []} />
            {bagian("hrd", "Tidak ada yang menunggu HRD", "Pengajuan yang sudah disetujui atasan, atau yang orangnya belum punya atasan, masuk ke sini.")}
            {bagian("atasan", "Tidak ada yang menunggu atasan", "HRD bisa memutuskan mewakili atasan yang sedang berhalangan, dengan menulis alasannya.")}
            <Section title={TAHAP.lain} subtitle={semua ? undefined : "Seminggu terakhir, dan yang belum lewat tanggalnya"} actions={<Button variant="tertiary" onClick={() => setSemua(!semua)}>{semua ? "Tampilkan yang baru saja" : "Tampilkan yang lama"}</Button>}>
                {selesai.length ? <DaftarAjuan rows={tampil} {...daftar} /> : <EmptyState title="Belum ada yang diputuskan" message={semua ? undefined : "Yang lebih lama ada di balik tombol di atas."} />}{lagi}
            </Section>
            {baru && s && <FormAjuan hariIni={d.hariIni} rekan={s.orang} untuk={s.orang.filter((o) => o.id !== hak.karyawanId)} jaga={jaga} kirim={tindak} onTutup={() => setBaru(false)} onJadi={(x) => { setBaru(false); kabar(x); ulang(); }} />}
        </div>
    );
}
