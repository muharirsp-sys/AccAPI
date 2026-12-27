/*
 * Tujuan: Layar Rekrutmen: permintaan karyawan beserta kandidatnya. Uraian jabatan dan hasil per asal lamaran hanya untuk HRD dan yang menyetujui; kepala bagian melihat permintaannya sendiri.
 * Caller: ./page.tsx. Dependensi: ../karyawan/Kerangka, tiap bagian. Main Functions: Rekrutmen (default). Side Effects: HTTP lewat bagiannya.
 */
"use client";

import Kerangka, { type Dasar } from "@/app/(dashboard)/karyawan/Kerangka";
import Daftar from "./Daftar";
import Hasil from "./Hasil";
import Kandidat from "./Kandidat";
import Rinci from "./Rinci";
import Uraian from "./Uraian";

const BAGIAN = [["daftar", "Permintaan karyawan"], ["uraian", "Uraian jabatan"], ["hasil", "Hasil per asal lamaran"]] as const;
function Isi({ di, kabar, jaga, buka }: Dasar<(typeof BAGIAN)[number][0]>) {
    if (di.bagian === "uraian") return <Uraian kabar={kabar} jaga={jaga} />;
    if (di.bagian === "hasil") return <Hasil />;
    if (di.id && di.kandidat) return <Kandidat key={di.kandidat} id={di.kandidat} kabar={kabar} jaga={jaga} onKembali={() => buka({ bagian: "daftar", id: di.id })} />;
    if (di.id) return <Rinci key={di.id} id={di.id} kabar={kabar} jaga={jaga} onKembali={() => buka({ bagian: "daftar" })} onKandidat={(kandidat) => buka({ bagian: "daftar", id: di.id, kandidat })} onUraian={() => buka({ bagian: "uraian" })} />;
    return <Daftar kabar={kabar} jaga={jaga} onBuka={(id) => buka({ bagian: "daftar", id })} />;
}
export default function Rekrutmen({ hrd, awal }: { hrd: boolean; awal: { bagian: string; id: string; kandidat: string } }) {
    return <Kerangka judul="Rekrutmen" alamat="/rekrutmen" bagian={hrd ? BAGIAN : BAGIAN.slice(0, 1)} awal={awal} isi={Isi} />;
}
