/*
 * Tujuan: Manajemen, bagian Batas untung (owner Q297, Q301): untung paling sedikit tiap divisi, dan cara biaya kantor pusat dibagi ke divisi.
 * Caller: ./Manajemen. Dependensi: GET /api/manajemen?bagian=atur, POST setelan, ./bersama. Main Functions: Atur (default), Form. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu, angkaIsian, keIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, KeyValues, Section } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { CARA_BAGI, KELOMPOK, type CaraBagi, type Kelompok } from "@/lib/manajemen/aturan";
import type { Setelan } from "@/lib/manajemen/db";
import { waktuWita } from "@/lib/tampil";
import { SAMAR_DULU, tindak, useManajemen, useSamar, type Dasar, type Hak } from "./bersama";

type Isi = { hak: Hak; setelan: Setelan; divisi: string[] };
const KEL = Object.keys(KELOMPOK) as Kelompok[];
export default function Atur({ kabar, jaga }: Dasar) {
    const [load, ulang] = useManajemen<Isi>({ bagian: "atur" }), d = load.data, [ubah, setUbah] = useState(false), { bagian, samar } = useSamar();
    if (!d) return <Tunggu load={load} ulang={ulang} label="Batas untung" />;
    const s = d.setelan, khusus = d.divisi.filter((x) => s.batas[x] !== undefined);
    return (
        <Section title="Batas untung dan pembagian biaya" subtitle={s.oleh ? `Terakhir diubah ${s.oleh}, ${waktuWita(s.versi)}` : "Masih memakai pembagian awal, dan batas untungnya belum ditetapkan"} actions={d.hak.atur ? <Button variant="primary" disabled={samar} disabledReason={SAMAR_DULU} onClick={() => setUbah(true)}>Ubah</Button> : undefined}>
            <div className="fi-sect-in"><h3 style={{ margin: 0 }}>Untung kotor paling sedikit, dari penjualan</h3><KeyValues items={[["Semua divisi", s.batas[""] === undefined ? "Belum ditetapkan" : bagian(s.batas[""])], ...khusus.map((x) => [x, bagian(s.batas[x])] as [string, string])]} />
                <h3 style={{ margin: "8px 0 0" }}>Biaya kantor pusat dibagi ke divisi</h3><KeyValues items={KEL.map((k) => [KELOMPOK[k], CARA_BAGI[s.bagi[k]]])} /><p className="fi-small fi-muted" style={{ margin: 0 }}>Biaya yang di Accurate sudah dicatat pada satu divisi langsung menjadi biaya divisi itu.</p></div>
            {ubah && <Form d={d} jaga={jaga} onTutup={() => setUbah(false)} onJadi={() => { setUbah(false); ulang(); kabar("Batas untung dan pembagian biaya tersimpan."); }} />}
        </Section>
    );
}
function Form({ d, jaga, onTutup, onJadi }: { d: Isi; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: () => void }) {
    const semula = { batas: Object.fromEntries(Object.entries(d.setelan.batas).map(([k, v]) => [k, keIsian(Math.round(v * 1e4) / 100)])) as Record<string, string>, bagi: d.setelan.bagi }, [f, setF] = useState(semula), n = (k: string) => (f.batas[k]?.trim() ? angkaIsian(f.batas[k]) : null), salah = (k: string) => (f.batas[k]?.trim() && (n(k) === null || n(k)! < 0 || n(k)! > 90) ? "Isi 0 sampai 90" : undefined), kunci = ["", ...d.divisi];
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title="Batas untung dan pembagian biaya" description="Divisi yang untungnya di bawah batas ditandai perlu ditangani di Ringkasan." confirmLabel="Simpan" confirmDisabled={kunci.some((k) => salah(k)) ? "Ada persen yang belum benar" : undefined}
            onConfirm={async () => { await tindak("setelan", { batas: Object.fromEntries(kunci.flatMap((k) => (n(k) === null ? [] : [[k, Math.round(n(k)! * 100) / 1e4]]))), bagi: f.bagi, versi: d.setelan.versi }); onJadi(); }}>
            <Isian>{kunci.map((k) => <FormField key={k} label={k ? `${k} (%)` : "Semua divisi (%)"} help={k ? undefined : "Dipakai untuk divisi yang dikosongkan."} error={salah(k)}>{(a) => <input {...a} inputMode="decimal" autoComplete="off" className="fi-input" value={f.batas[k] ?? ""} onChange={(e) => setF({ ...f, batas: { ...f.batas, [k]: e.target.value } })} />}</FormField>)}</Isian>
            <h3 style={{ margin: "8px 0 0" }}>Cara membagi biaya kantor pusat</h3>
            <Isian>{KEL.map((k) => <FormField key={k} label={KELOMPOK[k]}>{(a) => <select {...a} className="fi-input" value={f.bagi[k]} onChange={(e) => setF({ ...f, bagi: { ...f.bagi, [k]: e.target.value as CaraBagi } })}>{Object.entries(CARA_BAGI).map(([x, v]) => <option key={x} value={x}>{v}</option>)}</select>}</FormField>)}</Isian>
        </DialogIsian>
    );
}
