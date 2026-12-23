/*
 * Tujuan: Panel samping SuPer AI (owner Q31, Q905): menempel di kanan layar, halaman tetap bisa dipakai; di ponsel mengisi area isi, navigasi atas dan bawah tetap ada.
 * Caller: components/SidebarLayout.tsx (dimuat saat pertama dibuka). Dependensi: ./Percakapan. Main Functions: Panel (default). Side Effects: Escape di dalam panel menutupnya.
 */
"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { fioriClass } from "@/components/fiori/Scope";
import Percakapan from "./Percakapan";

export default function Panel({ userId, tampil, minta, onTutup }: { userId: string; tampil: boolean; minta: { teks: string; n: number } | null; onTutup: () => void }) {
    const ref = useRef<HTMLElement>(null);
    useEffect(() => { if (tampil) ref.current?.querySelector<HTMLInputElement>(".fi-asisten-form .fi-input")?.focus(); }, [tampil]);
    return (
        <aside ref={ref} id="super-ai-panel" className={`${fioriClass} fi-asisten`} aria-label="SuPer AI" hidden={!tampil} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onTutup(); } }}>
            <header><h2 className="fi-title-3">SuPer AI</h2><Link href="/super-ai" prefetch={false}>Buka lengkap</Link><button type="button" className="fi-btn fi-btn--icon" aria-label="Tutup SuPer AI" onClick={onTutup}><X className="fi-icon" aria-hidden /></button></header>
            <Percakapan userId={userId} minta={minta} />
        </aside>
    );
}
