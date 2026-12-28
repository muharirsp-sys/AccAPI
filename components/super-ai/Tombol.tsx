/*
 * Tujuan: Tombol SuPer AI di shell bar (owner Q31, Q905: tidak mengambang), dengan tanda jumlah pekerjaan hanya bila pemakai memilih "Ingatkan saya".
 * Caller: components/SidebarLayout.tsx. Dependensi: GET /api/super-ai?tanda=1, ./buka. Main Functions: TombolSuperAi.
 * Side Effects: HTTP tiap 30 menit selama layar terlihat, hanya pada tingkat "Ingatkan saya"; dimulai sesudah halaman tenang.
 */
"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { MessageCircleQuestionMark } from "lucide-react";
import { kunciKeaktifan } from "./buka";

const JEDA_MS = 30 * 60_000, TUNGGU_MS = 5000;
const langganan = (f: () => void) => { window.addEventListener("storage", f); return () => window.removeEventListener("storage", f); };
export function TombolSuperAi({ userId, terbuka, onBuka }: { userId: string; terbuka: boolean; onBuka: (dari: HTMLElement | null) => void }) {
    const [jumlah, setJumlah] = useState(0), ref = useRef<HTMLButtonElement>(null);
    const ingatkan = useSyncExternalStore(langganan, () => { try { return localStorage.getItem(kunciKeaktifan(userId)) === "proaktif"; } catch { return false; } }, () => false);
    useEffect(() => {
        if (!ingatkan) return;
        let hidup = true;
        const cek = async () => {
            if (document.visibilityState !== "visible") return;
            const r = await fetch("/api/super-ai?tanda=1").then((x) => (x.ok ? x.json() : null)).catch(() => null) as { jumlah?: number } | null;
            if (hidup && typeof r?.jumlah === "number") setJumlah(r.jumlah);
        };
        const awal = setTimeout(() => void cek(), TUNGGU_MS), ulang = setInterval(() => void cek(), JEDA_MS);
        return () => { hidup = false; clearTimeout(awal); clearInterval(ulang); };
    }, [ingatkan]);
    const tanda = ingatkan && jumlah > 0;
    return <button ref={ref} type="button" className="fi-btn fi-btn--icon fi-asisten-btn" aria-expanded={terbuka} aria-controls="super-ai-panel" aria-label={tanda ? `SuPer AI, ${jumlah} pekerjaan menunggu` : "SuPer AI"} title="Tanya SuPer AI" onClick={() => onBuka(ref.current)}>
        <MessageCircleQuestionMark className="fi-icon" aria-hidden />{tanda && <span className="fi-asisten-tanda" aria-hidden />}
    </button>;
}
