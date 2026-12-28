/*
 * Tujuan: Layar Usulan Perbaikan (owner Q854-Q863): memilih bagian yang tampil, atau satu usulan. Bagian penilaian hanya untuk yang diberi izin.
 * Caller: ./page. Dependensi: ../karyawan/Kerangka, ./{Daftar,Rinci,Tahap,Laporan}. Main Functions: Perbaikan (default). Side Effects: alamat halaman.
 */
"use client";

import Kerangka from "@/app/(dashboard)/karyawan/Kerangka";
import { BAGIAN, KonteksAwal, type Awal, type Dasar } from "./bersama";
import Daftar from "./Daftar";
import Laporan from "./Laporan";
import Rinci from "./Rinci";
import Tahap from "./Tahap";

function Isi(d: Dasar) { return d.di.id ? <Rinci key={d.di.id} {...d} /> : d.di.bagian === "tahap" ? <Tahap /> : d.di.bagian === "laporan" ? <Laporan {...d} /> : <Daftar key={d.di.bagian} {...d} />; }
export default function Perbaikan({ luas, awal, ...asal }: Awal & { luas: boolean; awal: { bagian: string; id?: string } }) {
    return <KonteksAwal.Provider value={asal}><Kerangka judul="Usulan Perbaikan" alamat="/perbaikan" bagian={luas ? BAGIAN : BAGIAN.slice(0, 3)} awal={awal} isi={Isi} /></KonteksAwal.Provider>;
}
