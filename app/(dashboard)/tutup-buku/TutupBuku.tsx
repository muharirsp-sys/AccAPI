/*
 * Tujuan: Layar Tutup Buku: satu bagian pada satu waktu untuk masa yang dipilih. Triwulan dan tahun hanya ada di bagian Penutupan; bagian lain memakai satu bulan.
 * Caller: ./page.tsx. Dependensi: ./bersama, tiap bagian. Main Functions: TutupBuku (default). Side Effects: HTTP lewat bagiannya, alamat halaman.
 */
"use client";

import { useMemo, useRef, useState } from "react";
import type { Jaga } from "@/app/(dashboard)/gudang/bersama";
import { MessageStrip } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { BULAN, bulanMasa, namaMasa } from "@/lib/buku/aturan";
import Akun from "./Akun";
import Atur from "./Atur";
import Cocok from "./Cocok";
import Jurnal from "./Jurnal";
import Penutupan from "./Penutupan";
import Ubahan from "./Ubahan";
import { BAGIAN, type Bagian, type Dasar, type Tujuan } from "./bersama";

export default function TutupBuku({ daftar, awal }: { daftar: string[]; awal: { bagian: string; masa: string; akun: string } }) {
    const [di, setDi] = useState({ bagian: Object.hasOwn(BAGIAN, awal.bagian) ? awal.bagian as Bagian : "masa" as Bagian, masa: awal.masa, akun: awal.akun }), [teks, setTeks] = useState(""), [lanjut, setLanjut] = useState<(() => void) | null>(null);
    const kotak = useRef<HTMLDivElement>(null), terisi = useRef(false), jaga = useMemo<Jaga>(() => ({ isian: (x) => { terisi.current = x; }, tanya: (f) => { if (terisi.current) setLanjut(() => f); else f(); } }), [setLanjut]);
    const buka = (t: Tujuan) => jaga.tanya(() => {
        const n = { bagian: t.bagian, masa: t.masa ?? di.masa, akun: t.akun ?? "" }, q = new URLSearchParams({ bagian: n.bagian, masa: n.masa, ...(n.akun ? { akun: n.akun } : {}) });
        setDi(n); setTeks(""); window.history.replaceState(null, "", `/tutup-buku?${q}`); window.scrollTo({ top: 0 }); kotak.current?.closest("main")?.scrollTo({ top: 0 });
    });
    const kini = di.bagian, bulanSaja = kini !== "masa", /** Triwulan dan tahun dibaca lewat bulan terakhirnya. */ masa = bulanSaja && !BULAN.test(di.masa) ? bulanMasa(di.masa).at(-1)! : di.masa, dasar: Dasar = { masa, kabar: setTeks, jaga, buka };
    return (
        <div ref={kotak} className="fi-page">
            <header className="fi-page-head">
                <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Keuangan</span></li><li><span aria-current="page">Tutup Buku</span></li></ol></nav>
                <div className="fi-page-bar"><h1>Tutup Buku</h1></div>
                <p>Pembukuan resmi tetap di Accurate. Di sini saldonya dicocokkan, dijelaskan, lalu disahkan tiap bulan.</p>
                <div className="flex flex-wrap items-end gap-3">
                    {kini !== "atur" && <div style={{ flex: "1 1 150px", maxWidth: 220 }}><FormField label={bulanSaja ? "Bulan" : "Masa"}>{(a) => <select {...a} className="fi-input" value={masa} onChange={(e) => buka({ bagian: kini, masa: e.target.value })}>{daftar.filter((m) => !bulanSaja || BULAN.test(m)).map((m) => <option key={m} value={m}>{namaMasa(m)}</option>)}</select>}</FormField></div>}
                    <div className="xl:hidden" style={{ flex: "1 1 150px", maxWidth: 360 }}><FormField label="Bagian">{(a) => <select {...a} className="fi-input" value={kini} onChange={(e) => buka({ bagian: e.target.value as Bagian })}>{Object.entries(BAGIAN).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>}</FormField></div>
                    <div className="hidden xl:block"><div className="fi-segs" role="group" aria-label="Bagian">{(Object.keys(BAGIAN) as Bagian[]).map((b) => <button key={b} type="button" aria-pressed={kini === b} onClick={() => { if (b !== kini || di.akun) buka({ bagian: b }); }}>{BAGIAN[b]}</button>)}</div></div>
                </div>
            </header>
            {teks && <MessageStrip tone="pos" onClose={() => setTeks("")}>{teks}</MessageStrip>}
            {kini === "masa" && <Penutupan key={masa} {...dasar} />}
            {kini === "cocok" && <Cocok key={masa} {...dasar} />}
            {kini === "akun" && <Akun key={masa} {...dasar} akun={di.akun} />}
            {kini === "jurnal" && <Jurnal key={masa} {...dasar} />}
            {kini === "ubahan" && <Ubahan key={masa} {...dasar} />}
            {kini === "atur" && <Atur {...dasar} />}
            {/* Selalu terpasang: saat ditutup, fokus kembali ke isian yang ditinggalkan. */}
            <ConfirmDialog open={lanjut !== null} onClose={() => setLanjut(null)} title="Tinggalkan isian ini?" description="Yang sudah diisi belum disimpan dan akan hilang." confirmLabel="Tinggalkan" cancelLabel="Lanjut mengisi" tone="negative" onConfirm={() => { setLanjut(null); lanjut?.(); }} />
        </div>
    );
}
