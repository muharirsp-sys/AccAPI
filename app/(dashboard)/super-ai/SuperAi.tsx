/*
 * Tujuan: Halaman SuPer AI: empat bagian, dengan Pemakaian hanya untuk pemegang izinnya. Percakapannya komponen yang sama dengan panel samping.
 * Caller: ./page.tsx. Dependensi: components/super-ai/Percakapan, ./Ingatan, ./Panduan, ./Pemakaian, izin klien. Main Functions: SuperAi (default). Side Effects: alamat halaman.
 */
"use client";

import { useEffect, useState } from "react";
import { usePermKeys, useUserId } from "@/components/SidebarLayout";
import Percakapan from "@/components/super-ai/Percakapan";
import { BUKA_SUPER_AI, type BukaSuperAi } from "@/components/super-ai/buka";
import { IZIN_SUPER_AI } from "@/lib/super-ai/aturan";
import Ingatan from "./Ingatan";
import Panduan from "./Panduan";
import Pemakaian from "./Pemakaian";

const BAGIAN = { percakapan: "Percakapan", ingatan: "Ingatan", panduan: "SOP", pemakaian: "Pemakaian" } as const;
type Bagian = keyof typeof BAGIAN;
const ISI: Record<Bagian, string> = {
    percakapan: "Tanyakan pekerjaan, data, atau cara memakai layar. Jawabannya mengikuti izin akun Anda.", ingatan: "Cara SuPer AI membantu akun ini, dan apa saja yang diingatnya.",
    panduan: "Aturan kerja resmi yang dipakai SuPer AI untuk menjawab pertanyaan cara kerja.", pemakaian: "Kuota token, tombol nyala/mati tiap fitur, dan hasil yang didapat.",
};
export default function SuperAi({ lihatAwal, percakapanAwal }: { lihatAwal: string | null; percakapanAwal: string | null }) {
    const keys = usePermKeys(), userId = useUserId(), kelola = keys.has(IZIN_SUPER_AI.kelola), ada = (Object.keys(BAGIAN) as Bagian[]).filter((b) => b !== "pemakaian" || kelola);
    const [bagian, setBagian] = useState<Bagian>(ada.find((b) => b === lihatAwal) ?? "percakapan");
    // Tombol SuPer AI dan Cari menu di halaman ini memakai percakapan halaman, bukan membuka panel kedua.
    const [minta, setMinta] = useState<{ teks: string; n: number } | null>(null);
    useEffect(() => {
        const buka = (e: Event) => { const t = (e as CustomEvent<BukaSuperAi>).detail.tanya; setBagian("percakapan"); if (t) setMinta((m) => ({ teks: t, n: (m?.n ?? 0) + 1 })); else requestAnimationFrame(() => document.getElementById("super-ai-tanya")?.focus()); };
        window.addEventListener(BUKA_SUPER_AI, buka);
        return () => window.removeEventListener(BUKA_SUPER_AI, buka);
    }, []);
    const pindah = (b: Bagian) => { setMinta(null); setBagian(b); window.history.replaceState(null, "", b === "percakapan" ? "/super-ai" : `/super-ai?lihat=${b}`); };
    return (
        <div className={`fi-page${bagian === "percakapan" ? " fi-page--obrolan" : ""}`}>
            <header className="fi-page-head">
                <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Operasional Sales</span></li><li><span aria-current="page">SuPer AI</span></li></ol></nav>
                <div className="fi-page-bar"><h1>SuPer AI</h1><div className="fi-segs" role="group" aria-label="Bagian SuPer AI">{ada.map((b) => <button key={b} type="button" aria-pressed={bagian === b} onClick={() => pindah(b)}>{BAGIAN[b]}</button>)}</div></div>
                <p>{ISI[bagian]}</p>
            </header>
            {bagian === "percakapan" ? <div className="fi-panel fi-asisten-halaman"><Percakapan userId={userId} percakapanAwal={percakapanAwal} minta={minta} halaman /></div>
                : bagian === "ingatan" ? <Ingatan userId={userId} /> : bagian === "panduan" ? <Panduan kelola={keys.has(IZIN_SUPER_AI.panduan)} /> : <Pemakaian />}
        </div>
    );
}
