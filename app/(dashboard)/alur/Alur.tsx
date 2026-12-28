/*
 * Tujuan: Layar Alur Kerja (owner Q814-Q823): memilih bagian yang tampil, satu pekerjaan, satu alur, atau isian alur baru. Tanpa izin hanya tugasnya, pekerjaan yang diikutinya, dan alur yang menjadi tanggung jawabnya.
 * Caller: ./page. Dependensi: ../karyawan/Kerangka, ./{Tugas,Kerja,RinciKerja,Daftar,Rinci,Susun,Berulang}. Main Functions: Alur (default). Side Effects: alamat halaman.
 */
"use client";

import Kerangka from "@/app/(dashboard)/karyawan/Kerangka";
import { BAGIAN, BAGIAN_SENDIRI, BARU, type Dasar } from "./bersama";
import Berulang from "./Berulang";
import Daftar from "./Daftar";
import Kerja from "./Kerja";
import Rinci from "./Rinci";
import RinciKerja from "./RinciKerja";
import { AlurBaru } from "./Susun";
import Tugas from "./Tugas";

function Isi(d: Dasar) {
    const { bagian, id } = d.di;
    if (bagian === "tugas") return <Tugas {...d} />;
    if (bagian === "kerja") return id ? <RinciKerja key={id} {...d} /> : <Kerja {...d} />;
    if (bagian === "bersama") return <Berulang {...d} />;
    return id === BARU ? <AlurBaru {...d} /> : id ? <Rinci key={id} {...d} /> : <Daftar {...d} />;
}
export default function Alur({ luas, awal }: { luas: boolean; awal: { bagian: string; id?: string } }) {
    return <Kerangka judul="Alur Kerja" alamat="/alur" bagian={luas ? BAGIAN : BAGIAN_SENDIRI} awal={awal} isi={Isi} />;
}
