/*
 * Tujuan: Layar Pemeriksaan: satu bagian pada satu waktu. Yang hanya menjawab temuan tidak melihat bagian lain; batas pemeriksaan hanya untuk yang mengaturnya.
 * Caller: ./page.tsx. Dependensi: ./bersama, tiap bagian. Main Functions: Pemeriksaan (default). Side Effects: HTTP lewat bagiannya, alamat halaman.
 */
"use client";

import { useMemo, useRef, useState } from "react";
import type { Jaga } from "@/app/(dashboard)/gudang/bersama";
import { MessageStrip } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import Atur from "./Atur";
import Jadwal from "./Jadwal";
import Laporan from "./Laporan";
import Perlu from "./Perlu";
import Risiko from "./Risiko";
import Telusuri from "./Telusuri";
import Temuan from "./Temuan";
import { BAGIAN, type Bagian, type Dasar, type Tujuan } from "./bersama";

export default function Pemeriksaan({ sempit, pengatur, awal }: { sempit: boolean; pengatur: boolean; awal: { bagian: string; uji: string; id: string; q: string } }) {
    const daftar = (Object.keys(BAGIAN) as Bagian[]).filter((b) => (sempit ? b === "temuan" : b !== "atur" || pengatur)), mula = daftar.includes(awal.bagian as Bagian) ? awal.bagian as Bagian : daftar[0];
    const [di, setDi] = useState({ ...awal, bagian: mula }), [teks, setTeks] = useState(""), [lanjut, setLanjut] = useState<(() => void) | null>(null);
    const kotak = useRef<HTMLDivElement>(null), terisi = useRef(false), jaga = useMemo<Jaga>(() => ({ isian: (x) => { terisi.current = x; }, tanya: (f) => { if (terisi.current) setLanjut(() => f); else f(); } }), [setLanjut]);
    const buka = (t: Tujuan) => jaga.tanya(() => {
        const n = { bagian: t.bagian, uji: t.uji ?? "", id: t.id ?? "", q: t.q ?? "" };
        setDi(n); setTeks(""); window.history.replaceState(null, "", `/pemeriksaan?${new URLSearchParams(Object.entries(n).filter(([, v]) => v))}`); window.scrollTo({ top: 0 }); kotak.current?.closest("main")?.scrollTo({ top: 0 });
    });
    const kini = di.bagian, dasar: Dasar = { kabar: setTeks, jaga, buka };
    return (
        <div ref={kotak} className="fi-page fi-cetak">
            <header className="fi-page-head">
                <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Keuangan</span></li><li><span aria-current="page">Pemeriksaan</span></li></ol></nav>
                <div className="fi-page-bar"><h1>Pemeriksaan</h1></div>
                <p>{sempit ? "Temuan yang menunggu penjelasan atau perbaikan dari Anda." : "Yang tampil di sini perlu diperiksa, belum tentu salah."}</p>
                {!sempit && <div data-tanpa-cetak>
                    <div className="xl:hidden" style={{ maxWidth: 360 }}><FormField label="Bagian">{(a) => <select {...a} className="fi-input" value={kini} onChange={(e) => buka({ bagian: e.target.value as Bagian })}>{daftar.map((b) => <option key={b} value={b}>{BAGIAN[b]}</option>)}</select>}</FormField></div>
                    <div className="hidden xl:block"><div className="fi-segs" role="group" aria-label="Bagian">{daftar.map((b) => <button key={b} type="button" aria-pressed={kini === b} onClick={() => { if (b !== kini || di.uji || di.id) buka({ bagian: b }); }}>{BAGIAN[b]}</button>)}</div></div>
                </div>}
            </header>
            {teks && <MessageStrip tone="pos" onClose={() => setTeks("")}>{teks}</MessageStrip>}
            {kini === "perlu" && <Perlu {...dasar} uji={di.uji} />}
            {kini === "temuan" && <Temuan {...dasar} id={di.id} />}
            {kini === "jadwal" && <Jadwal {...dasar} id={di.id} />}
            {kini === "risiko" && <Risiko {...dasar} />}
            {kini === "laporan" && <Laporan {...dasar} />}
            {kini === "telusuri" && <Telusuri key={di.q} {...dasar} q={di.q} />}
            {kini === "atur" && <Atur {...dasar} />}
            {/* Selalu terpasang: saat ditutup, fokus kembali ke isian yang ditinggalkan. */}
            <ConfirmDialog open={lanjut !== null} onClose={() => setLanjut(null)} title="Tinggalkan isian ini?" description="Yang sudah diisi belum disimpan dan akan hilang." confirmLabel="Tinggalkan" cancelLabel="Lanjut mengisi" tone="negative" onConfirm={() => { setLanjut(null); lanjut?.(); }} />
        </div>
    );
}
