/*
 * Tujuan: Layar Pelatihan: materi dan kemampuan. Yang belajar memakai Halaman Saya.
 * Caller: ./page.tsx. Dependensi: ../karyawan/Kerangka, ./Materi, ./RinciMateri, ./Kemampuan. Main Functions: Pelatihan (default). Side Effects: HTTP lewat bagiannya.
 */
"use client";

import Kerangka, { type Dasar } from "@/app/(dashboard)/karyawan/Kerangka";
import { EmptyState } from "@/components/fiori/core";
import Kemampuan from "./Kemampuan";
import Materi from "./Materi";
import RinciMateri from "./RinciMateri";

const BAGIAN = [["materi", "Materi"], ["kemampuan", "Kemampuan dan rencana"]] as const;
function Isi({ di, kabar, jaga, buka }: Dasar<(typeof BAGIAN)[number][0]>) {
    if (di.bagian === "kemampuan") return <Kemampuan kabar={kabar} jaga={jaga} />;
    return di.id ? <RinciMateri key={di.id} id={di.id} kabar={kabar} jaga={jaga} onKembali={() => buka({ bagian: "materi" })} onBuka={(id) => buka({ bagian: "materi", id })} /> : <Materi kabar={kabar} jaga={jaga} onBuka={(id) => buka({ bagian: "materi", id })} />;
}
export default function Pelatihan({ boleh, awal }: { boleh: boolean; awal: { bagian: string; id: string } }) {
    if (!boleh) return <div className="fi-page"><EmptyState title="Pelatihan belum dibuka untuk akun Anda" message="Materi yang perlu Anda pelajari ada di Halaman Saya." action={<a className="fi-btn fi-btn--secondary" href="/saya?bagian=belajar">Buka Halaman Saya</a>} /></div>;
    return <Kerangka judul="Pelatihan" alamat="/pelatihan" bagian={BAGIAN} awal={awal} isi={Isi} />;
}
