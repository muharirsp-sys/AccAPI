/*
 * Tujuan: Layar Pusat Aturan (owner Q824-Q833): memilih bagian yang tampil, satu aturan, atau isian aturan baru. Tanpa izin hanya tugasnya dan aturan yang menjadi tanggung jawabnya.
 * Caller: ./page. Dependensi: ../karyawan/Kerangka, ./{Tugas,Berlaku,Buatan,Rinci,Susun}. Main Functions: Aturan (default). Side Effects: alamat halaman.
 */
"use client";

import Kerangka from "@/app/(dashboard)/karyawan/Kerangka";
import { BAGIAN, BAGIAN_SENDIRI, BARU, KonteksToko, type Dasar } from "./bersama";
import Berlaku from "./Berlaku";
import Buatan from "./Buatan";
import Rinci from "./Rinci";
import { AturanBaru } from "./Susun";
import Tugas from "./Tugas";

function Isi(d: Dasar) { return d.di.id === BARU ? <AturanBaru {...d} /> : d.di.id ? <Rinci key={d.di.id} {...d} /> : d.di.bagian === "tugas" ? <Tugas {...d} /> : d.di.bagian === "berlaku" ? <Berlaku /> : <Buatan {...d} />; }
export default function Aturan({ luas, toko, awal }: { luas: boolean; toko: boolean; awal: { bagian: string; id?: string } }) {
    return <KonteksToko.Provider value={toko}><Kerangka judul="Pusat Aturan" alamat="/aturan" bagian={luas ? BAGIAN : BAGIAN_SENDIRI} awal={awal} isi={Isi} /></KonteksToko.Provider>;
}
