/*
 * Tujuan: Layar Urusan Umum: satu bagian pada satu waktu, dan isi satu barang, aset, laporan, atau hitungan.
 * Caller: ./page.tsx. Dependensi: ../karyawan/Kerangka, bagian di folder ini. Main Functions: Umum (default). Side Effects: HTTP lewat bagiannya.
 */
"use client";

import Kerangka from "@/app/(dashboard)/karyawan/Kerangka";
import { EmptyState } from "@/components/fiori/core";
import Aset from "./Aset";
import Atur from "./Atur";
import Barang, { RinciBarang } from "./Barang";
import { BAGIAN, type Dasar } from "./bersama";
import Hitung, { RinciHitung } from "./Hitung";
import Perbaikan, { RinciPerbaikan } from "./Perbaikan";
import Permintaan from "./Permintaan";
import RinciAset from "./RinciAset";
import Ruang from "./Ruang";
import Rutin from "./Rutin";

function Isi(p: Dasar) {
    const { bagian, id } = p.di, satu = { ...p, id: id ?? "", onKembali: () => p.buka({ bagian }) };
    if (bagian === "barang") return id ? <RinciBarang {...satu} key={id} /> : <Barang {...p} />;
    if (bagian === "aset") return id ? <RinciAset {...satu} key={id} /> : <Aset {...p} />;
    if (bagian === "perbaikan") return id ? <RinciPerbaikan {...satu} key={id} /> : <Perbaikan {...p} />;
    if (bagian === "hitung") return id ? <RinciHitung {...satu} key={id} /> : <Hitung {...p} />;
    if (bagian === "ruang") return <Ruang {...p} />;
    if (bagian === "rutin") return <Rutin {...p} />;
    return bagian === "atur" ? <Atur {...p} /> : <Permintaan {...p} />;
}
export default function Umum({ boleh, awal }: { boleh: boolean; awal: { bagian: string; id: string } }) {
    if (!boleh) return <div className="fi-page"><EmptyState title="Urusan Umum belum dibuka untuk akun Anda" message="Permintaan barang, laporan rusak, dan barang yang Anda pegang ada di Halaman Saya." action={<a className="fi-btn fi-btn--secondary" href="/saya?bagian=barang">Buka Halaman Saya</a>} /></div>;
    return <Kerangka judul="Urusan Umum" alamat="/umum" bagian={BAGIAN} awal={awal} isi={Isi} />;
}
