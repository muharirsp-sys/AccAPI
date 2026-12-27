/*
 * Tujuan: Layar Pemasok: satu bagian pada satu waktu, dan isi satu pemasok.
 * Caller: ./page.tsx. Dependensi: ../karyawan/Kerangka, bagian di folder ini. Main Functions: Pemasok (default). Side Effects: HTTP lewat bagiannya.
 */
"use client";

import Kerangka from "@/app/(dashboard)/karyawan/Kerangka";
import { EmptyState } from "@/components/fiori/core";
import { BAGIAN, type Dasar } from "./bersama";
import Daftar from "./Daftar";
import Rinci from "./Rinci";
import Usulan, { Sama } from "./Usulan";

function Isi(p: Dasar) {
    const { bagian, id } = p.di;
    if (id) return <Rinci {...p} key={id} id={id} onKembali={() => p.buka({ bagian })} />;
    return bagian === "usulan" ? <Usulan {...p} /> : bagian === "sama" ? <Sama {...p} /> : <Daftar {...p} />;
}
export default function Pemasok({ boleh, awal }: { boleh: boolean; awal: { bagian: string; id: string } }) {
    if (!boleh) return <div className="fi-page"><EmptyState title="Pemasok belum dibuka untuk akun Anda" message="Minta izinnya ke Admin bila Anda mengurus pembelian atau rekening pemasok." /></div>;
    return <Kerangka judul="Pemasok" alamat="/pemasok" bagian={BAGIAN} awal={awal} isi={Isi} />;
}
