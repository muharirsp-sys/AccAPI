/*
 * Tujuan: Layar Profil Principal (owner Q248): principal yang perlu dilihat lebih dulu, lalu profil lengkap satu principal; perbandingan, ringkasan jabatan, kesepakatan, dan pembagian biaya dari tombol bagian.
 * Caller: ./page.tsx. Dependensi: GET /api/profil-principal?bagian=daftar, ./bersama, tiap bagian. Main Functions: ProfilPrincipal (default). Side Effects: HTTP, alamat halaman.
 */
"use client";

import { useMemo, useRef, useState } from "react";
import type { Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { MessageStrip } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import Atur from "./Atur";
import Banding from "./Banding";
import Daftar, { type IsiDaftar } from "./Daftar";
import Kesepakatan from "./Kesepakatan";
import Profil from "./Profil";
import Ringkasan from "./Ringkasan";
import { BAGIAN, useProfil, type Bagian, type Dasar } from "./bersama";

export default function ProfilPrincipal({ awal }: { awal: { bagian: string; code: string } }) {
    const [di, setDi] = useState<{ bagian: Bagian; code: string }>({ code: awal.code, bagian: Object.hasOwn(BAGIAN, awal.bagian) ? awal.bagian as Bagian : "daftar" }), [teks, setTeks] = useState("");
    const [load, ulang] = useProfil<IsiDaftar>({ bagian: "daftar" }), d = load.data;
    const terisi = useRef(false), [lanjut, setLanjut] = useState<(() => void) | null>(null);
    const jaga = useMemo<Jaga>(() => ({ isian: (x) => { terisi.current = x; }, tanya: (f) => { if (terisi.current) setLanjut(() => f); else f(); } }), []);
    const buka = (bagian: Bagian, code = "") => jaga.tanya(() => {
        const q = new URLSearchParams(code && bagian === "daftar" ? { code } : { bagian, ...(code ? { code } : {}) });
        setDi({ bagian, code }); setTeks(""); window.history.replaceState(null, "", `/profil-principal?${q}`); window.scrollTo({ top: 0 });
    });
    const ada = (Object.keys(BAGIAN) as Bagian[]).filter((b) => b !== "atur" || d?.hak.angka), profil = di.bagian === "daftar" && di.code !== "", nama = d?.rows.find((x) => x.code === di.code)?.nama ?? di.code;
    return (
        <div className="fi-page">
            <header className="fi-page-head">
                <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Promo & Klaim</span></li><li>{profil ? <a href="/profil-principal" onClick={(e) => { e.preventDefault(); buka("daftar"); }}>Profil Principal</a> : <span aria-current="page">Profil Principal</span>}</li>{profil && <li><span aria-current="page">{nama}</span></li>}</ol></nav>
                <div className="fi-page-bar"><h1>{profil ? nama : "Profil Principal"}</h1></div>
                {!profil && <p>Penjualan, stok, klaim, dan dana tiap principal, dari Accurate dan catatan di AccAPI.</p>}
                {d && !profil && <div className="flex flex-wrap items-end gap-3">
                    <div className="lg:hidden" style={{ flex: "1 1 180px", maxWidth: 360 }}><FormField label="Bagian">{(a) => <select {...a} className="fi-input" value={di.bagian} onChange={(e) => buka(e.target.value as Bagian)}>{ada.map((b) => <option key={b} value={b}>{BAGIAN[b]}</option>)}</select>}</FormField></div>
                    <div className="hidden lg:block"><div className="fi-segs" role="group" aria-label="Bagian">{ada.map((b) => <button key={b} type="button" aria-pressed={di.bagian === b} onClick={() => { if (b !== di.bagian) buka(b); }}>{BAGIAN[b]}</button>)}</div></div>
                </div>}
            </header>
            {teks && <MessageStrip tone="pos" onClose={() => setTeks("")}>{teks}</MessageStrip>}
            <Tunggu load={load} ulang={ulang} label="Profil Principal" />
            {d && (() => {
                const dasar: Dasar = { hak: d.hak, hariIni: d.hariIni, kabar: (t) => { setTeks(t); ulang(); }, jaga, buka };
                return <>
                    {di.bagian === "daftar" && (di.code ? <Profil key={di.code} {...dasar} code={di.code} /> : <Daftar {...dasar} d={d} />)}
                    {di.bagian === "banding" && <Banding {...dasar} />}
                    {di.bagian === "ringkasan" && <Ringkasan {...dasar} />}
                    {di.bagian === "kesepakatan" && <Kesepakatan {...dasar} principal={di.code} />}
                    {di.bagian === "atur" && d.hak.angka && <Atur {...dasar} />}
                </>;
            })()}
            {/* Selalu terpasang: saat ditutup, fokus kembali ke isian yang ditinggalkan. */}
            <ConfirmDialog open={lanjut !== null} onClose={() => setLanjut(null)} title="Tinggalkan isian ini?" description="Yang sudah diisi belum disimpan dan akan hilang." confirmLabel="Tinggalkan" cancelLabel="Lanjut mengisi" tone="negative" onConfirm={() => { setLanjut(null); lanjut?.(); }} />
        </div>
    );
}
