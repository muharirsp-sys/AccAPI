/*
 * Tujuan: Layar Kas dan Bank (owner Q109): uang yang bisa dipakai dan yang perlu diputuskan lebih dulu; arus kas, pembayaran, penerimaan, mutasi, modal kerja, dan pengaturannya dibuka dari sana atau dari tombol bagian.
 * Caller: ./page.tsx. Dependensi: GET /api/kas?bagian=hari, ./bersama, tiap bagian. Main Functions: KasBank (default). Side Effects: HTTP, alamat halaman.
 */
"use client";

import { useMemo, useRef, useState } from "react";
import type { Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { MessageStrip } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import type { IsiHariIni } from "@/lib/kas/lihat";
import Arus from "./Arus";
import Atur from "./Atur";
import Bayar from "./Bayar";
import Coba from "./Coba";
import HariIni from "./HariIni";
import { Modal, Telusur } from "./Lain";
import Mutasi from "./Mutasi";
import Terima from "./Terima";
import { BAGIAN, useKas, type Bagian, type Dasar, type Hak } from "./bersama";

const SEMUA = Object.keys(BAGIAN) as Bagian[];
export default function KasBank({ bagianAwal }: { bagianAwal: string }) {
    const [bagian, setBagian] = useState<Bagian>(Object.hasOwn(BAGIAN, bagianAwal) ? bagianAwal as Bagian : "hari"), [teks, setTeks] = useState("");
    const [load, ulang] = useKas<IsiHariIni & { hariIni: string; hak: Hak }>({ bagian: "hari" }), d = load.data;
    const terisi = useRef(false), [lanjut, setLanjut] = useState<(() => void) | null>(null);
    const jaga = useMemo<Jaga>(() => ({ isian: (x) => { terisi.current = x; }, tanya: (f) => { if (terisi.current) setLanjut(() => f); else f(); } }), []);
    const pindah = (b: Bagian) => jaga.tanya(() => { setBagian(b); setTeks(""); window.history.replaceState(null, "", `/kas-bank?bagian=${b}`); window.scrollTo({ top: 0 }); });
    const dasar: Dasar = { hak: d?.hak ?? { catat: false, atur: false }, hariIni: d?.hariIni ?? "", kabar: (t) => { setTeks(t); ulang(); }, jaga, onBuka: pindah };
    return (
        <div className="fi-page">
            <header className="fi-page-head">
                <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Keuangan</span></li><li><span aria-current="page">Kas dan Bank</span></li></ol></nav>
                <div className="fi-page-bar"><h1>Kas dan Bank</h1></div>
                <p>Piutang, utang, pelunasan, dan pembayaran dari Accurate. Saldo yang dipakai hanya yang sudah dikonfirmasi.</p>
                {d && <div className="flex flex-wrap items-end gap-3">
                    <div className="lg:hidden" style={{ flex: "1 1 180px", maxWidth: 360 }}><FormField label="Bagian">{(a) => <select {...a} className="fi-input" value={bagian} onChange={(e) => pindah(e.target.value as Bagian)}>{SEMUA.map((b) => <option key={b} value={b}>{BAGIAN[b]}</option>)}</select>}</FormField></div>
                    <div className="hidden lg:block"><div className="fi-segs" role="group" aria-label="Bagian">{SEMUA.map((b) => <button key={b} type="button" aria-pressed={bagian === b} onClick={() => { if (b !== bagian) pindah(b); }}>{BAGIAN[b]}</button>)}</div></div>
                </div>}
            </header>
            {teks && <MessageStrip tone="pos" onClose={() => setTeks("")}>{teks}</MessageStrip>}
            <Tunggu load={load} ulang={ulang} label="Kas dan Bank" />
            {d && <>
                {bagian === "hari" && <HariIni {...dasar} d={d} />}
                {bagian === "arus" && <Arus {...dasar} />}
                {bagian === "coba" && <Coba {...dasar} />}
                {bagian === "bayar" && <Bayar {...dasar} />}
                {bagian === "terima" && <Terima />}
                {bagian === "mutasi" && <Mutasi {...dasar} akun={d.akun} />}
                {bagian === "modal" && <Modal />}
                {bagian === "telusur" && <Telusur />}
                {bagian === "atur" && <Atur {...dasar} />}
            </>}
            {/* Selalu terpasang: saat ditutup, fokus kembali ke isian yang ditinggalkan. */}
            <ConfirmDialog open={lanjut !== null} onClose={() => setLanjut(null)} title="Tinggalkan isian ini?" description="Yang sudah diisi belum disimpan dan akan hilang." confirmLabel="Tinggalkan" cancelLabel="Lanjut mengisi" tone="negative" onConfirm={() => { setLanjut(null); lanjut?.(); }} />
        </div>
    );
}
