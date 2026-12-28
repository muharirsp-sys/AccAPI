/*
 * Tujuan: Layar Manajemen: satu bagian pada satu waktu, tombol samarkan angka yang selalu terjangkau (owner Q337), dan layar penuh untuk rapat (Q336).
 * Caller: ./page.tsx. Dependensi: GET /api/manajemen, ./bersama, tiap bagian. Main Functions: Manajemen (default). Side Effects: HTTP, alamat halaman, localStorage (pilihan samarkan).
 */
"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Button, MessageStrip } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import Anggaran from "./Anggaran";
import Atur from "./Atur";
import SetiapBagian from "./Bagian";
import Favorit from "./Favorit";
import Keputusan from "./Keputusan";
import Laba from "./Laba";
import Perkiraan from "./Perkiraan";
import Ringkasan from "./Ringkasan";
import Simulasi from "./Simulasi";
import { BAGIAN, Samar, type Bagian, type Dasar, type Tujuan } from "./bersama";

const KUNCI = "manajemen:samar";
const alamat = (t: Tujuan) => window.history.replaceState(null, "", `/manajemen?${new URLSearchParams({ bagian: t.bagian, ...(t.periode ? { periode: t.periode } : {}), ...(t.tingkat ? { tingkat: t.tingkat } : {}), ...(t.cari ? { cari: t.cari } : {}) })}`);
/** `sempit` = petugas anggaran: hanya bagian Anggaran, apa pun alamat yang dibuka. */
export default function Manajemen({ awal, sempit }: { awal: { bagian: string; periode: string; tingkat: string; cari: string }; sempit: boolean }) {
    const [di, setDi] = useState<Tujuan>({ ...awal, bagian: Object.hasOwn(BAGIAN, awal.bagian) ? awal.bagian as Bagian : "ringkas" }), [teks, setTeks] = useState(""), [samar, setSamar] = useState(false), [penuh, setPenuh] = useState(false);
    // `layar` = pilihan yang sedang terbuka, termasuk yang diganti di dalam bagiannya; `ke` memasang ulang bagian yang sama bila dibuka dengan pilihan lain.
    const layar = useRef<Tujuan>(di), [ke, setKe] = useState(0);
    const kotak = useRef<HTMLDivElement>(null), terisi = useRef(false), [lanjut, setLanjut] = useState<(() => void) | null>(null), bisaPenuh = useSyncExternalStore(() => () => {}, () => document.fullscreenEnabled === true, () => false);
    // Dibaca sesudah halaman hidup, karena server tidak tahu pilihan yang tersimpan di perangkat ini.
    useEffect(() => { const t = setTimeout(() => { try { setSamar(localStorage.getItem(KUNCI) === "1"); } catch { /* penyimpanan perangkat ditutup */ } }, 0), f = () => setPenuh(document.fullscreenElement !== null); document.addEventListener("fullscreenchange", f); return () => { clearTimeout(t); document.removeEventListener("fullscreenchange", f); }; }, []);
    const gantiSamar = () => { const v = !samar; setSamar(v); try { localStorage.setItem(KUNCI, v ? "1" : "0"); } catch { /* penyimpanan perangkat ditutup */ } };
    const jaga = useMemo<Jaga>(() => ({ isian: (x) => { terisi.current = x; }, tanya: (f) => { if (terisi.current) setLanjut(() => f); else f(); } }), [setLanjut]);
    const buka = (t: Tujuan) => jaga.tanya(() => {
        layar.current = t; setDi(t); setKe((n) => n + 1); setTeks(""); alamat(t); window.scrollTo({ top: 0 }); kotak.current?.closest("main")?.scrollTo({ top: 0 });
    });
    const ingat: Dasar["ingat"] = (t) => { layar.current = { ...layar.current, ...t }; alamat(layar.current); };
    const dasar: Dasar = { kabar: setTeks, jaga, buka, ingat }, daftar = (Object.keys(BAGIAN) as Bagian[]).filter((b) => !sempit || b === "anggaran"), kini = sempit ? "anggaran" : di.bagian;
    return (
        <Samar.Provider value={samar}>
            <div ref={kotak} className="fi-page fi-cetak" style={penuh ? { background: "var(--canvas)", overflow: "auto", padding: "24px 32px", fontSize: "1.125rem" } : undefined}>
                <header className="fi-page-head">
                    <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Keuangan</span></li><li><span aria-current="page">Manajemen</span></li></ol></nav>
                    <div className="fi-page-bar"><h1>Manajemen</h1><span className="fi-btnrow">{!sempit && <Favorit {...dasar} kini={() => layar.current} />}<Button aria-pressed={samar} onClick={gantiSamar}>{samar ? "Tampilkan angka" : "Samarkan angka"}</Button>{bisaPenuh && <Button variant="tertiary" onClick={() => void (penuh ? document.exitFullscreen() : kotak.current?.requestFullscreen())}>{penuh ? "Keluar dari layar penuh" : "Layar penuh"}</Button>}</span></div>
                    <p>{sempit ? "Anggaran dan pemakaiannya, dari jurnal Accurate." : "Laba, perkiraan penjualan, anggaran, dan keputusan, dari jurnal Accurate."}</p>
                    {daftar.length > 1 && <div className="flex flex-wrap items-end gap-3">
                        <div className="xl:hidden" data-tanpa-cetak style={{ flex: "1 1 180px", maxWidth: 360 }}><FormField label="Bagian">{(a) => <select {...a} className="fi-input" value={kini} onChange={(e) => buka({ bagian: e.target.value as Bagian })}>{daftar.map((b) => <option key={b} value={b}>{BAGIAN[b]}</option>)}</select>}</FormField></div>
                        <div className="hidden xl:block"><div className="fi-segs" role="group" aria-label="Bagian">{daftar.map((b) => <button key={b} type="button" aria-pressed={kini === b} onClick={() => { if (b !== kini) buka({ bagian: b }); }}>{BAGIAN[b]}</button>)}</div></div>
                    </div>}
                </header>
                {teks && <MessageStrip tone="pos" onClose={() => setTeks("")}>{teks}</MessageStrip>}
                {kini === "ringkas" && <Ringkasan {...dasar} />}
                {kini === "semua" && <SetiapBagian {...dasar} />}
                {kini === "laba" && <Laba key={ke} {...dasar} awal={di} />}
                {kini === "perkiraan" && <Perkiraan key={ke} {...dasar} awal={di} />}
                {kini === "anggaran" && <Anggaran {...dasar} />}
                {kini === "keputusan" && <Keputusan {...dasar} />}
                {kini === "simulasi" && <Simulasi />}
                {kini === "atur" && <Atur {...dasar} />}
                {/* Selalu terpasang: saat ditutup, fokus kembali ke isian yang ditinggalkan. */}
                <ConfirmDialog open={lanjut !== null} onClose={() => setLanjut(null)} title="Tinggalkan isian ini?" description="Yang sudah diisi belum disimpan dan akan hilang." confirmLabel="Tinggalkan" cancelLabel="Lanjut mengisi" tone="negative" onConfirm={() => { setLanjut(null); lanjut?.(); }} />
            </div>
        </Samar.Provider>
    );
}
