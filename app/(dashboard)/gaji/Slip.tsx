/*
 * Tujuan: Isi slip gaji (owner Q374, Q381): penghasilan, potongan, yang diterima, yang ditanggung perusahaan, beserta dasar tiap angkanya, dan bedanya dengan gajian sebelumnya. Dipakai petugas gaji dan karyawannya sendiri, jadi keduanya melihat angka yang sama.
 * Caller: ./Orang, ../saya/Penghasilan. Dependensi: components/fiori, lib/gaji/aturan. Main Functions: Slip, BedaLalu. Side Effects: tidak ada.
 */
"use client";

import { Catatan } from "@/app/(dashboard)/karyawan/bersama";
import { uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { DaftarNilai, KeyValues } from "@/components/fiori/core";
import { GOLONGAN, type Baris, type Golongan, type bedaSlip } from "@/lib/gaji/aturan";
import { naikTurun } from "./bersama";

export function Slip({ s }: { s: { baris: Baris[]; hasil: number; potong: number; bersih: number } }) {
    const bagian = (g: Golongan) => {
        const rows = s.baris.filter((b) => b.golongan === g);
        return rows.length > 0 && <div><h3 className="fi-label">{GOLONGAN[g]}</h3><DaftarNilai label={GOLONGAN[g]} items={rows.map((b, i) => ({ key: `${b.nama}${i}`, nama: b.nama, nilai: uang(b.nilai), ket: <>{b.dasar}{b.rinci?.map((r, j) => <span key={j} style={{ display: "block" }}>{r.nama}: {uang(r.nilai)}</span>)}</> }))} /></div>;
    };
    return (
        <div className="fi-sect-in" style={{ gap: 16 }}>
            {bagian("hasil")}{bagian("potong")}
            <KeyValues items={[["Jumlah penghasilan", uang(s.hasil)], ["Jumlah potongan", uang(s.potong)], ["Yang diterima", <b key="b">{uang(s.bersih)}</b>]]} />
            {s.baris.some((b) => b.golongan === "beban") && <>{bagian("beban")}<Catatan>Yang ditanggung perusahaan tidak mengurangi yang diterima.</Catatan></>}
        </div>
    );
}
type Beda = ReturnType<typeof bedaSlip>;
export function BedaLalu({ lalu, kini }: { lalu: { nama: string; bersih: number; beda: Beda }; kini: number }) {
    const n = kini - lalu.bersih;
    return (
        <div className="fi-sect-in">
            <Catatan>{n ? `${naikTurun(n)} dibanding ${lalu.nama} (${uang(lalu.bersih)}).` : `Sama dengan ${lalu.nama} (${uang(lalu.bersih)}).`}{!n && lalu.beda.length ? " Isinya berubah, tetapi jumlah akhirnya sama." : ""}</Catatan>
            {lalu.beda.length > 0 && <DaftarNilai label={`Yang berubah sejak ${lalu.nama}`} items={lalu.beda.map((b) => ({ key: b.nama, nama: b.nama, ket: `Dari ${uang(b.lalu)} menjadi ${uang(b.kini)}`, nilai: `${b.beda > 0 ? "+" : ""}${uang(b.beda)}` }))} />}
        </div>
    );
}
