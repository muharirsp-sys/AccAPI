/*
 * Tujuan: Layar Dokumen: daftar atau yang perlu ditindak, dan isi satu dokumen beserta versinya.
 * Caller: ./page.tsx. Dependensi: ../karyawan/Kerangka, bagian di folder ini. Main Functions: Dokumen (default). Side Effects: HTTP lewat bagiannya.
 */
"use client";

import Kerangka from "@/app/(dashboard)/karyawan/Kerangka";
import { EmptyState } from "@/components/fiori/core";
import { BAGIAN, type Dasar } from "./bersama";
import Daftar from "./Daftar";
import Rinci from "./Rinci";

const Isi = (p: Dasar) => (p.di.id ? <Rinci {...p} key={p.di.id} id={p.di.id} onKembali={() => p.buka({ bagian: p.di.bagian })} /> : <Daftar {...p} key={p.di.bagian} />);
export default function Dokumen({ boleh, awal }: { boleh: boolean; awal: { bagian: string; id: string } }) {
    if (!boleh) return <div className="fi-page"><EmptyState title="Dokumen belum dibuka untuk akun Anda" message="Dokumen yang menjadi tanggung jawab Anda ada di Halaman Saya." action={<a className="fi-btn fi-btn--secondary" href="/saya?bagian=ruang">Buka Halaman Saya</a>} /></div>;
    return <Kerangka judul="Dokumen" alamat="/dokumen" bagian={BAGIAN} awal={awal} isi={Isi} />;
}
