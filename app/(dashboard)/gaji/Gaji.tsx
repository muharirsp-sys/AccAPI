/*
 * Tujuan: Layar Gaji: satu bagian pada satu waktu. Pertanyaan slip hanya untuk penyusun gaji, karena hanya mereka yang menjawabnya.
 * Caller: ./page.tsx. Dependensi: ./bersama, tiap bagian. Main Functions: Gaji (default). Side Effects: HTTP lewat bagiannya, alamat halaman.
 */
"use client";

import { useMemo, useRef, useState } from "react";
import type { Jaga } from "@/app/(dashboard)/gudang/bersama";
import { EmptyState, MessageStrip } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import Gajian from "./Gajian";
import Insentif from "./Insentif";
import Komponen from "./Komponen";
import Orang from "./Orang";
import Periode from "./Periode";
import Simulasi from "./Simulasi";
import Tanya from "./Tanya";
import { BAGIAN, type Bagian, type Dasar, type Tujuan } from "./bersama";

export default function Gaji({ boleh, awal }: { boleh: { lihat: boolean; kelola: boolean }; awal: { bagian: string; id: string; orang: string; bulan: string } }) {
    const daftar = (Object.keys(BAGIAN) as Bagian[]).filter((b) => b !== "tanya" || boleh.kelola), mula = daftar.includes(awal.bagian as Bagian) ? awal.bagian as Bagian : daftar[0];
    const [di, setDi] = useState({ ...awal, bagian: mula }), [teks, setTeks] = useState(""), [lanjut, setLanjut] = useState<(() => void) | null>(null);
    const kotak = useRef<HTMLDivElement>(null), terisi = useRef(false), jaga = useMemo<Jaga>(() => ({ isian: (x) => { terisi.current = x; }, tanya: (f) => { if (terisi.current) setLanjut(() => f); else f(); } }), []);
    const buka = (t: Tujuan) => jaga.tanya(() => {
        const n = { bagian: t.bagian, id: t.id ?? "", orang: t.orang ?? "", bulan: t.bulan ?? "" };
        setDi(n); setTeks(""); window.history.replaceState(null, "", `/gaji?${new URLSearchParams(Object.entries(n).filter(([, v]) => v))}`); window.scrollTo({ top: 0 }); kotak.current?.closest("main")?.scrollTo({ top: 0 });
    });
    const kini = di.bagian, dasar: Dasar = { kabar: setTeks, jaga, buka };
    if (!boleh.lihat) return <div className="fi-page"><EmptyState title="Data gaji belum dibuka untuk akun Anda" message="Slip gaji Anda sendiri ada di Halaman Saya." action={<a className="fi-btn fi-btn--secondary" href="/saya?bagian=penghasilan">Buka Halaman Saya</a>} /></div>;
    return (
        <div ref={kotak} className="fi-page">
            <header className="fi-page-head">
                <div className="fi-page-bar"><h1>Gaji</h1></div>
                <div>
                    <div className="lg:hidden" style={{ maxWidth: 360 }}><FormField label="Bagian">{(a) => <select {...a} className="fi-input" value={kini} onChange={(e) => buka({ bagian: e.target.value as Bagian })}>{daftar.map((b) => <option key={b} value={b}>{BAGIAN[b]}</option>)}</select>}</FormField></div>
                    <div className="hidden lg:block"><div className="fi-segs" role="group" aria-label="Bagian">{daftar.map((b) => <button key={b} type="button" aria-pressed={kini === b} onClick={() => { if (b !== kini || di.id) buka({ bagian: b }); }}>{BAGIAN[b]}</button>)}</div></div>
                </div>
            </header>
            {teks && <MessageStrip tone="pos" onClose={() => setTeks("")}>{teks}</MessageStrip>}
            {kini === "gajian" && (di.id && di.orang ? <Orang key={`${di.id}${di.orang}`} {...dasar} id={di.id} orang={di.orang} /> : di.id ? <Periode key={di.id} {...dasar} id={di.id} /> : <Gajian {...dasar} />)}
            {kini === "komponen" && <Komponen {...dasar} />}
            {kini === "insentif" && <Insentif {...dasar} bulan={di.bulan} />}
            {kini === "simulasi" && <Simulasi {...dasar} />}
            {kini === "tanya" && <Tanya {...dasar} />}
            {/* Selalu terpasang: saat ditutup, fokus kembali ke isian yang ditinggalkan. */}
            <ConfirmDialog open={lanjut !== null} onClose={() => setLanjut(null)} title="Tinggalkan isian ini?" description="Yang sudah diisi belum disimpan dan akan hilang." confirmLabel="Tinggalkan" cancelLabel="Lanjut mengisi" tone="negative" onConfirm={() => { setLanjut(null); lanjut?.(); }} />
        </div>
    );
}
