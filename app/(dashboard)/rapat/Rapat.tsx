/*
 * Tujuan: Layar Rapat: memilih bagian yang tampil, atau satu rapat. Caller: ./page. Dependensi: ../karyawan/Kerangka, ./Daftar, ./Rinci, ./Tugas. Main Functions: Rapat (default). Side Effects: alamat halaman.
 */
"use client";

import Kerangka from "@/app/(dashboard)/karyawan/Kerangka";
import { BAGIAN, type Dasar } from "./bersama";
import Daftar from "./Daftar";
import Rinci from "./Rinci";
import Tugas from "./Tugas";

function Isi(d: Dasar) { return d.di.id ? <Rinci key={d.di.id} {...d} /> : d.di.bagian === "tugas" ? <Tugas {...d} /> : <Daftar key={d.di.bagian} {...d} />; }
export default function Rapat({ awal }: { awal: { bagian: string; id?: string } }) {
    return <Kerangka judul="Rapat" alamat="/rapat" bagian={BAGIAN} awal={awal} isi={Isi} />;
}
