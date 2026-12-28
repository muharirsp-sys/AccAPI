/*
 * Tujuan: Tombol + hasil penjelasan SuPer AI. Dipanggil hanya saat ditekan; tanpa AI, penjelasan aturan tetap tampil.
 * Caller: visit/[custCode]/Kunjungan.tsx (saran order), visit/[custCode]/JawabKeberatan.tsx (cara bicara), tabs/TabKinerja.tsx (diagnosis). Dependensi: POST /api/form-kontrol/super-ai. Main Functions: SuperAi.
 * Side Effects: POST saat ditekan.
 */
"use client";

import { useState } from "react";
import { MessageCircleQuestionMark } from "lucide-react";
import { Button, MessageStrip } from "@/components/fiori/core";
import { ambilJson, sebabGagal } from "./lapangan";

type Hasil = { sumber: "ai" | "aturan"; poin: string[] };
export function SuperAi({ label, minta }: { label: string; minta: Record<string, string> }) {
    const [sibuk, setSibuk] = useState(false), [hasil, setHasil] = useState<Hasil | null>(null), [galat, setGalat] = useState("");
    const jalan = async () => {
        setSibuk(true); setGalat("");
        const r = await ambilJson("/api/form-kontrol/super-ai", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(minta) });
        if (r.status === 200 && Array.isArray(r.data?.poin)) setHasil(r.data as unknown as Hasil); else setGalat(typeof r.data?.error === "string" ? r.data.error : sebabGagal(r.status));
        setSibuk(false);
    };
    return (
        <div className="grid gap-2">
            {!hasil && <div><Button busy={sibuk} icon={<MessageCircleQuestionMark className="fi-icon" aria-hidden />} onClick={() => void jalan()}>{label}</Button></div>}
            <div aria-live="polite">{hasil && <section aria-label="Penjelasan SuPer AI" className="fi-panel grid gap-2">
                <h3 className="fi-title-3" style={{ margin: 0 }}>{hasil.sumber === "ai" ? "Penjelasan SuPer AI" : "Penjelasan"}</h3>
                <ul className="fi-titik">{hasil.poin.map((p) => <li key={p}>{p}</li>)}</ul>
                <p className="fi-small fi-muted" style={{ margin: 0 }}>{hasil.sumber === "ai" ? "Disusun AI dari angka di layar ini. Keputusan tetap di tangan Anda." : "Disusun dari aturan karena SuPer AI sedang tidak tersedia."}</p></section>}</div>
            {galat && <MessageStrip tone="warn" title="Penjelasan belum tersedia.">{galat}</MessageStrip>}
        </div>
    );
}
