/*
 * Tujuan: Layar Karyawan: satu bagian pada satu waktu. Surat dan pencocokan hanya untuk petugas HRD; pengaturan hanya untuk yang mengatur jadwal atau setelannya.
 * Caller: ./page.tsx. Dependensi: ./bersama, tiap bagian. Main Functions: Karyawan (default). Side Effects: HTTP lewat bagiannya, alamat halaman.
 */
"use client";

import { useMemo, useRef, useState } from "react";
import type { Jaga } from "@/app/(dashboard)/gudang/bersama";
import { EmptyState, MessageStrip } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import Ajuan from "./Ajuan";
import Atur from "./Atur";
import Cocokkan from "./Cocokkan";
import Daftar from "./Daftar";
import Hadir from "./Hadir";
import Profil from "./Profil";
import Rangkaian from "./Rangkaian";
import Ringkasan from "./Ringkasan";
import Surat from "./Surat";
import Susunan from "./Susunan";
import { BAGIAN, type Bagian, type Dasar, type Tujuan } from "./bersama";

export default function Karyawan({ boleh, awal }: { boleh: { lihat: boolean; kelola: boolean; jadwal: boolean }; awal: { bagian: string; id: string } }) {
    const daftar = (Object.keys(BAGIAN) as Bagian[]).filter((b) => (b === "cocokkan" || b === "surat" ? boleh.kelola : b === "atur" ? boleh.jadwal : true)), mula = daftar.includes(awal.bagian as Bagian) ? awal.bagian as Bagian : daftar[0];
    const [di, setDi] = useState({ ...awal, bagian: mula }), [teks, setTeks] = useState(""), [lanjut, setLanjut] = useState<(() => void) | null>(null);
    const kotak = useRef<HTMLDivElement>(null), terisi = useRef(false), jaga = useMemo<Jaga>(() => ({ isian: (x) => { terisi.current = x; }, tanya: (f) => { if (terisi.current) setLanjut(() => f); else f(); } }), []);
    const buka = (t: Tujuan) => jaga.tanya(() => {
        const n = { bagian: t.bagian, id: t.id ?? "" };
        setDi(n); setTeks(""); window.history.replaceState(null, "", `/karyawan?${new URLSearchParams(Object.entries(n).filter(([, v]) => v))}`); window.scrollTo({ top: 0 }); kotak.current?.closest("main")?.scrollTo({ top: 0 });
    });
    const kini = di.bagian, dasar: Dasar = { kabar: setTeks, jaga, buka };
    if (!boleh.lihat) return <div className="fi-page"><EmptyState title="Data karyawan belum dibuka untuk akun Anda" message="Pengaduan yang ditujukan kepada Anda ada di Halaman Saya." action={<a className="fi-btn fi-btn--secondary" href="/saya?bagian=aduan">Buka Halaman Saya</a>} /></div>;
    return (
        <div ref={kotak} className="fi-page">
            <header className="fi-page-head">
                <div className="fi-page-bar"><h1>Karyawan</h1></div>
                <div>
                    <div className="xl:hidden" style={{ maxWidth: 360 }}><FormField label="Bagian">{(a) => <select {...a} className="fi-input" value={kini} onChange={(e) => buka({ bagian: e.target.value as Bagian })}>{daftar.map((b) => <option key={b} value={b}>{BAGIAN[b]}</option>)}</select>}</FormField></div>
                    <div className="hidden xl:block"><div className="fi-segs" role="group" aria-label="Bagian">{daftar.map((b) => <button key={b} type="button" aria-pressed={kini === b} onClick={() => { if (b !== kini || di.id) buka({ bagian: b }); }}>{BAGIAN[b]}</button>)}</div></div>
                </div>
            </header>
            {teks && <MessageStrip tone="pos" onClose={() => setTeks("")}>{teks}</MessageStrip>}
            {kini === "karyawan" && (di.id ? <Profil key={di.id} {...dasar} id={di.id} /> : <Daftar {...dasar} />)}
            {kini === "ringkasan" && <Ringkasan buka={buka} />}
            {kini === "cocokkan" && <Cocokkan {...dasar} />}
            {kini === "susunan" && <Susunan {...dasar} />}
            {kini === "hadir" && <Hadir {...dasar} />}
            {kini === "ajuan" && <Ajuan {...dasar} />}
            {kini === "rangkaian" && <Rangkaian {...dasar} />}
            {kini === "surat" && <Surat {...dasar} />}
            {kini === "atur" && <Atur {...dasar} />}
            {/* Selalu terpasang: saat ditutup, fokus kembali ke isian yang ditinggalkan. */}
            <ConfirmDialog open={lanjut !== null} onClose={() => setLanjut(null)} title="Tinggalkan isian ini?" description="Yang sudah diisi belum disimpan dan akan hilang." confirmLabel="Tinggalkan" cancelLabel="Lanjut mengisi" tone="negative" onConfirm={() => { setLanjut(null); lanjut?.(); }} />
        </div>
    );
}
