/*
 * Tujuan: Kerangka layar yang terbagi beberapa bagian: judul, pilihan bagian, pesan berhasil, alamat halaman, dan pertanyaan sebelum meninggalkan isian yang belum disimpan. Satu bagian tampil pada satu waktu.
 * Caller: ../penilaian/Penilaian, ../rekrutmen/Rekrutmen, ../pelatihan/Pelatihan. Dependensi: components/fiori, ../gudang/bersama (Jaga). Main Functions: Kerangka (default). Side Effects: alamat halaman.
 */
"use client";

import { useMemo, useRef, useState, type ComponentType } from "react";
import type { Jaga } from "@/app/(dashboard)/gudang/bersama";
import { MessageStrip } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";

export type Tujuan<B extends string> = { bagian: B } & Partial<Record<"id" | "masa" | "kandidat", string>>;
/** `di` = yang sedang dibuka. `kabar` = pesan berhasil. `buka` = pindah bagian atau isinya, ditanya dulu bila ada isian yang belum disimpan. */
export type Dasar<B extends string> = { di: Tujuan<B>; kabar: (teks: string) => void; jaga: Jaga; buka: (t: Tujuan<B>) => void };
export type Bentuk = { jaga: Jaga; onTutup: () => void; onJadi: (teks: string) => void };

export default function Kerangka<B extends string>({ judul, alamat, bagian, awal, isi: Isi }: { judul: string; alamat: string; bagian: readonly (readonly [B, string])[]; awal: Tujuan<string>; isi: ComponentType<Dasar<B>> }) {
    const [di, setDi] = useState<Tujuan<B>>(() => (bagian.some(([b]) => b === awal.bagian) ? awal as Tujuan<B> : { bagian: bagian[0][0] })), [teks, setTeks] = useState(""), [lanjut, setLanjut] = useState<(() => void) | null>(null);
    const kotak = useRef<HTMLDivElement>(null), terisi = useRef(false), jaga = useMemo<Jaga>(() => ({ isian: (x) => { terisi.current = x; }, tanya: (f) => { if (terisi.current) setLanjut(() => f); else f(); } }), []);
    const buka = (t: Tujuan<B>) => jaga.tanya(() => {
        setDi(t); setTeks(""); window.history.replaceState(null, "", `${alamat}?${new URLSearchParams(Object.entries(t).filter(([, v]) => v) as [string, string][])}`); window.scrollTo({ top: 0 }); kotak.current?.closest("main")?.scrollTo({ top: 0 });
    });
    return (
        <div ref={kotak} className="fi-page">
            <header className="fi-page-head">
                <div className="fi-page-bar"><h1>{judul}</h1></div>
                {bagian.length > 1 && <div>
                    <div className="md:hidden" style={{ maxWidth: 360 }}><FormField label="Bagian">{(a) => <select {...a} className="fi-input" value={di.bagian} onChange={(e) => buka({ bagian: e.target.value as B })}>{bagian.map(([b, n]) => <option key={b} value={b}>{n}</option>)}</select>}</FormField></div>
                    <div className="hidden md:block"><div className="fi-segs" role="group" aria-label="Bagian">{bagian.map(([b, n]) => <button key={b} type="button" aria-pressed={di.bagian === b} onClick={() => { if (b !== di.bagian || di.id) buka({ bagian: b }); }}>{n}</button>)}</div></div>
                </div>}
            </header>
            {teks && <MessageStrip tone="pos" onClose={() => setTeks("")}>{teks}</MessageStrip>}
            <Isi di={di} kabar={setTeks} jaga={jaga} buka={buka} />
            {/* Selalu terpasang: saat ditutup, fokus kembali ke isian yang ditinggalkan. */}
            <ConfirmDialog open={lanjut !== null} onClose={() => setLanjut(null)} title="Tinggalkan isian ini?" description="Yang sudah diisi belum disimpan dan akan hilang." confirmLabel="Tinggalkan" cancelLabel="Lanjut mengisi" tone="negative" onConfirm={() => { setLanjut(null); jaga.isian(false); lanjut?.(); }} />
        </div>
    );
}
