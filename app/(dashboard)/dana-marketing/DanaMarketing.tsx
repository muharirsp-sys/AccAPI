/*
 * Tujuan: Layar Dana Marketing (owner Q241): dana principal yang masih bisa dipakai dan yang perlu diputuskan lebih dulu; buku tiap sumber, dokumen, pemindahan, dan pilihan pemakaian dibuka dari sana atau dari tombol bagian.
 * Caller: ./page.tsx. Dependensi: GET /api/dana?bagian=ringkas, ./bersama, tiap bagian. Main Functions: DanaMarketing (default). Side Effects: HTTP, alamat halaman.
 */
"use client";

import { useMemo, useRef, useState } from "react";
import type { Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { MessageStrip } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import type { IsiDana } from "@/lib/dana/lihat";
import Dokumen from "./Dokumen";
import Pilihan from "./Pilihan";
import Pindah from "./Pindah";
import Rincian from "./Rincian";
import Saldo from "./Saldo";
import { BAGIAN, useDana, type Bagian, type Dasar, type Hak, type Tempat } from "./bersama";

const SEMUA = Object.keys(BAGIAN) as Bagian[];
type Letak = { bagian: Bagian; principal: string; sumber: string };
export default function DanaMarketing({ awal }: { awal: { bagian: string; principal: string; sumber: string } }) {
    const [di, setDi] = useState<Letak>({ ...awal, bagian: Object.hasOwn(BAGIAN, awal.bagian) ? awal.bagian as Bagian : "sumber" }), [teks, setTeks] = useState("");
    const [load, ulang] = useDana<IsiDana & { hariIni: string; hak: Hak }>({ bagian: "ringkas" }), d = load.data;
    const terisi = useRef(false), [lanjut, setLanjut] = useState<(() => void) | null>(null);
    const jaga = useMemo<Jaga>(() => ({ isian: (x) => { terisi.current = x; }, tanya: (f) => { if (terisi.current) setLanjut(() => f); else f(); } }), []);
    const buka = (bagian: Bagian, t: Tempat = {}) => jaga.tanya(() => {
        const baru = { bagian, principal: t.principal ?? di.principal, sumber: t.sumber ?? "" }, q = new URLSearchParams({ bagian });
        if (baru.principal) q.set("principal", baru.principal);
        if (baru.sumber) q.set("sumber", baru.sumber);
        setDi(baru); setTeks(""); window.history.replaceState(null, "", `/dana-marketing?${q}`); window.scrollTo({ top: 0 });
    });
    return (
        <div className="fi-page">
            <header className="fi-page-head">
                <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Promo & Klaim</span></li><li><span aria-current="page">Dana Marketing</span></li></ol></nav>
                <div className="fi-page-bar"><h1>Dana Marketing</h1></div>
                <p>Dana principal yang disimpan di distributor. Pemakaiannya dari OFF Program berbeban DM dan dari Accurate.</p>
                {d && <div className="flex flex-wrap items-end gap-3">
                    <div className="lg:hidden" style={{ flex: "1 1 180px", maxWidth: 360 }}><FormField label="Bagian">{(a) => <select {...a} className="fi-input" value={di.bagian} onChange={(e) => buka(e.target.value as Bagian)}>{SEMUA.map((b) => <option key={b} value={b}>{BAGIAN[b]}</option>)}</select>}</FormField></div>
                    <div className="hidden lg:block"><div className="fi-segs" role="group" aria-label="Bagian">{SEMUA.map((b) => <button key={b} type="button" aria-pressed={di.bagian === b} onClick={() => { if (b !== di.bagian || di.sumber) buka(b); }}>{BAGIAN[b]}</button>)}</div></div>
                </div>}
            </header>
            {teks && <MessageStrip tone="pos" onClose={() => setTeks("")}>{teks}</MessageStrip>}
            <Tunggu load={load} ulang={ulang} label="Dana Marketing" />
            {d && (() => {
                const dasar: Dasar = { d, hak: d.hak, hariIni: d.hariIni, principal: di.principal, kabar: (t) => { setTeks(t); ulang(); }, jaga, buka };
                return <>
                    {di.bagian === "sumber" && (di.sumber ? <Rincian key={di.sumber} {...dasar} id={di.sumber} /> : <Saldo {...dasar} />)}
                    {di.bagian === "dokumen" && <Dokumen {...dasar} />}
                    {di.bagian === "pindah" && <Pindah {...dasar} />}
                    {di.bagian === "pilihan" && <Pilihan key={di.sumber} {...dasar} sumber={di.sumber} />}
                </>;
            })()}
            {/* Selalu terpasang: saat ditutup, fokus kembali ke isian yang ditinggalkan. */}
            <ConfirmDialog open={lanjut !== null} onClose={() => setLanjut(null)} title="Tinggalkan isian ini?" description="Yang sudah diisi belum disimpan dan akan hilang." confirmLabel="Tinggalkan" cancelLabel="Lanjut mengisi" tone="negative" onConfirm={() => { setLanjut(null); lanjut?.(); }} />
        </div>
    );
}
