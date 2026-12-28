/*
 * Tujuan: Layar Pusat Persetujuan: memilih bagian yang tampil. Caller: ./page. Dependensi: ../karyawan/Kerangka, ./Menunggu, ./Tanya, ./Riwayat, ./Wakil. Main Functions: Persetujuan (default). Side Effects: alamat halaman.
 */
"use client";

import Kerangka from "@/app/(dashboard)/karyawan/Kerangka";
import { BAGIAN, type Dasar } from "./bersama";
import Menunggu from "./Menunggu";
import Riwayat from "./Riwayat";
import Tanya from "./Tanya";
import Wakil from "./Wakil";

const ISI = { tunggu: Menunggu, tanya: Tanya, riwayat: Riwayat, wakil: Wakil };
function Isi(d: Dasar) { const B = ISI[d.di.bagian]; return <B {...d} />; }
export default function Persetujuan({ awal }: { awal: { bagian: string } }) {
    return <Kerangka judul="Pusat Persetujuan" alamat="/persetujuan" bagian={BAGIAN} awal={awal} isi={Isi} />;
}
