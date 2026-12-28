/*
 * Tujuan: Laporan favorit di Manajemen (owner Q284): simpan bagian, masa, dan pencarian yang sedang dibuka dengan satu nama, lalu buka lagi dengan data terbaru.
 * Caller: ./Manajemen. Dependensi: GET /api/manajemen?bagian=favorit, POST favorit|hapusFavorit, ./bersama. Main Functions: Favorit (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Button, MessageStrip } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import type { Favorit as Isi } from "@/lib/manajemen/favorit";
import { TINGKAT, type Tingkat } from "@/lib/manajemen/pilihan";
import { BAGIAN, bulanTeks, tindak, useManajemen, type Bagian, type Dasar, type Tujuan } from "./bersama";

const isi = (t: Omit<Tujuan, "bagian"> & { bagian: string }) => [BAGIAN[t.bagian as Bagian], t.periode ? (t.periode === "28" ? "28 hari terakhir" : bulanTeks(t.periode)) : "", Object.hasOwn(TINGKAT, t.tingkat ?? "") ? `menurut ${TINGKAT[t.tingkat as Tingkat].toLowerCase()}` : "", t.cari ? `cari "${t.cari}"` : ""].filter(Boolean).join(", ");
/** `kini` = pilihan layar yang sedang terbuka. */
export default function Favorit({ kini, buka, kabar, jaga }: Dasar & { kini: () => Tujuan }) {
    const [load, ulang] = useManajemen<{ rows: Isi[] }>({ bagian: "favorit" }), rows = (load.data?.rows ?? []).filter((f) => Object.hasOwn(BAGIAN, f.bagian)), [layar, setLayar] = useState<Tujuan | null>(null), [nama, setNama] = useState(""), [salah, setSalah] = useState("");
    const tutup = () => { setLayar(null); setNama(""); setSalah(""); }, ada = rows.some((f) => f.nama.toLowerCase() === nama.trim().toLowerCase());
    const hapus = async (f: Isi) => { setSalah(""); try { await tindak("hapusFavorit", { nama: f.nama }); ulang(); } catch (e) { setSalah(e instanceof Error ? e.message : "Belum terhapus. Coba lagi."); } };
    return <>
        <Button variant="tertiary" onClick={() => setLayar(kini())}>Favorit</Button>
        {layar && <DialogIsian jaga={jaga} terisi={Boolean(nama)} open onClose={tutup} title="Laporan favorit" confirmLabel={ada ? "Ganti favorit ini" : "Simpan layar ini"} confirmDisabled={!nama.trim() ? "Beri nama dulu" : undefined}
            onConfirm={async () => { await tindak("favorit", { ...layar, nama: nama.trim() }); ulang(); kabar(`Favorit "${nama.trim()}" tersimpan.`); tutup(); }}>
            {load.status === "galat" && <MessageStrip tone="neg" title="Daftar favorit belum terbaca.">{load.error}</MessageStrip>}
            {salah && <MessageStrip tone="neg">{salah}</MessageStrip>}
            {rows.length > 0 && <ul aria-label="Favorit tersimpan" style={POLOS}>{rows.map((f) => <li key={f.nama} className="flex items-center justify-between gap-2" style={{ borderBottom: "1px solid var(--line)" }}>
                <button type="button" className="fi-li" style={{ flex: "1 1 auto", minWidth: 0, border: 0 }} onClick={() => { tutup(); buka({ bagian: f.bagian as Bagian, periode: f.periode, tingkat: f.tingkat, cari: f.cari }); }}><span className="fi-li-r1"><span className="fi-li-title">{f.nama}</span></span><span className="fi-li-sub">{isi(f)}</span></button>
                <Button variant="tertiary" aria-label={`Hapus favorit ${f.nama}`} onClick={() => void hapus(f)}>Hapus</Button></li>)}</ul>}
            <FormField label="Nama untuk layar ini" help={`Yang disimpan: ${isi(layar)}. Angkanya selalu yang terbaru.`}>{(a) => <input {...a} className="fi-input" maxLength={60} autoComplete="off" value={nama} onChange={(e) => setNama(e.target.value)} />}</FormField>
        </DialogIsian>}
    </>;
}
