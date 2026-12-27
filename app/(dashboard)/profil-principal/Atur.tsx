/*
 * Tujuan: Profil Principal, bagian Cara membagi biaya (owner Q250): persen biaya distribusi dan penyimpanan yang disahkan Kepala Finance; tanpa itu untung bersih tidak ditampilkan.
 * Caller: ./ProfilPrincipal. Dependensi: GET /api/profil-principal?bagian=atur, POST biaya. Main Functions: Atur (default), Form. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian } from "@/app/(dashboard)/gudang/bersama";
import { IsianRupiah } from "@/app/(dashboard)/kas-bank/bersama";
import { Tunggu, angkaIsian, keIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, EmptyState, KeyValues, Section } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import type { Biaya } from "@/lib/profil-principal/aturan";
import { waktuWita } from "@/lib/tampil";
import { tindak, useProfil, type Dasar } from "./bersama";

type Isi = (Biaya & { versi: string }) | null;
const tulis = (n: number | null, dari: string) => (n === null ? "Belum ditetapkan" : `${n.toLocaleString("id-ID", { maximumFractionDigits: 3 })}% ${dari}`);
export default function Atur({ hak, kabar, jaga }: Dasar) {
    const [load, ulang] = useProfil<{ biaya: Isi }>({ bagian: "atur" }), d = load.data, [ubah, setUbah] = useState(false), tombol = hak.atur ? <Button variant="primary" onClick={() => setUbah(true)}>{d?.biaya ? "Ubah" : "Tetapkan"}</Button> : undefined;
    return (
        <Section title="Cara membagi biaya" subtitle="Dipakai untuk memperkirakan untung bersih tiap principal" actions={d?.biaya ? tombol : undefined}>
            {!d ? <Tunggu load={load} ulang={ulang} label="Pembagian biaya" /> : !d.biaya ? <EmptyState title="Belum ditetapkan" message={hak.atur ? "Untung bersih belum ditampilkan sampai Anda menetapkan persennya dari laporan biaya." : "Untung bersih belum ditampilkan. Kepala Finance yang menetapkan persennya."} action={tombol} />
                : <div className="fi-sect-in"><KeyValues align="start" items={[["Biaya distribusi", tulis(d.biaya.distribusi, "dari penjualan")], ["Biaya penyimpanan", tulis(d.biaya.simpan, "dari nilai stok tiap 30 hari")], ["Dasar hitungan", d.biaya.dasar], ["Disahkan", `${d.biaya.oleh}, ${waktuWita(d.biaya.pada)}`]]} /></div>}
            {ubah && d && <Form awal={d.biaya} jaga={jaga} onTutup={() => setUbah(false)} onJadi={() => { setUbah(false); ulang(); kabar("Cara membagi biaya tersimpan."); }} />}
        </Section>
    );
}
function Form({ awal, jaga, onTutup, onJadi }: { awal: Isi; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: () => void }) {
    const semula = { distribusi: awal?.distribusi == null ? "" : keIsian(awal.distribusi), simpan: awal?.simpan == null ? "" : keIsian(awal.simpan), dasar: awal?.dasar ?? "" }, [f, setF] = useState(semula), n = (v: string) => (v.trim() ? angkaIsian(v) : null), sah = (v: string) => !v.trim() || (n(v) !== null && n(v)! >= 0 && n(v)! <= 100);
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title="Cara membagi biaya" description="Ambil dari laporan biaya perusahaan. Yang dikosongkan disebut belum ditetapkan, bukan dianggap nol." confirmLabel="Sahkan" confirmDisabled={!sah(f.distribusi) || !sah(f.simpan) ? "Isi persen antara 0 dan 100" : !f.dasar.trim() ? "Tulis dasar hitungannya" : undefined}
            onConfirm={async () => { await tindak("biaya", { distribusi: n(f.distribusi), simpan: n(f.simpan), dasar: f.dasar, versi: awal?.versi ?? "" }); onJadi(); }}>
            <Isian><IsianRupiah label="Biaya distribusi (%)" help="Dari penjualan. Kirim, solar, sopir, dan sales." nilai={f.distribusi} onUbah={(v) => setF({ ...f, distribusi: v })} /><IsianRupiah label="Biaya penyimpanan (%)" help="Dari nilai stok tiap 30 hari. Sewa gudang, listrik, dan bunga." nilai={f.simpan} onUbah={(v) => setF({ ...f, simpan: v })} /></Isian>
            <FormField label="Dasar hitungan" required help="Laporan dan bulan yang dipakai, supaya bisa diperiksa lagi.">{(a) => <textarea {...a} className="fi-input" rows={2} maxLength={500} value={f.dasar} onChange={(e) => setF({ ...f, dasar: e.target.value })} />}</FormField>
        </DialogIsian>
    );
}
