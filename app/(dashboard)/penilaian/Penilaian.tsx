/*
 * Tujuan: Layar Penilaian Kinerja: daftar penilaian satu masa beserta isinya, dan ukuran tiap jabatan.
 * Caller: ./page.tsx. Dependensi: ../karyawan/Kerangka, ./Daftar, ./Rinci, ./Susunan. Main Functions: Penilaian (default). Side Effects: HTTP lewat bagiannya.
 */
"use client";

import Kerangka, { type Dasar } from "@/app/(dashboard)/karyawan/Kerangka";
import { EmptyState } from "@/components/fiori/core";
import Daftar from "./Daftar";
import Rinci from "./Rinci";
import Susunan from "./Susunan";

const BAGIAN = [["daftar", "Penilaian"], ["susunan", "Ukuran tiap jabatan"]] as const;
function Isi({ di, kabar, jaga, buka }: Dasar<(typeof BAGIAN)[number][0]>) {
    if (di.bagian === "susunan") return <Susunan kabar={kabar} jaga={jaga} />;
    if (di.id) return <Rinci key={di.id} id={di.id} kabar={kabar} jaga={jaga} onKembali={() => buka({ bagian: "daftar", masa: di.masa })} />;
    return <Daftar key={di.masa} masa={di.masa ?? ""} kabar={kabar} onMasa={(masa) => buka({ bagian: "daftar", masa })} onBuka={(id, masa) => buka({ bagian: "daftar", masa, id })} onSusunan={() => buka({ bagian: "susunan" })} />;
}
export default function Penilaian({ boleh, awal }: { boleh: boolean; awal: { bagian: string; masa: string; id: string } }) {
    if (!boleh) return <div className="fi-page"><EmptyState title="Penilaian belum dibuka untuk akun Anda" message="Penilaian Anda sendiri dan penilaian tim Anda ada di Halaman Saya." action={<a className="fi-btn fi-btn--secondary" href="/saya?bagian=kinerja">Buka Halaman Saya</a>} /></div>;
    return <Kerangka judul="Penilaian Kinerja" alamat="/penilaian" bagian={BAGIAN} awal={awal} isi={Isi} />;
}
