/*
 * Tujuan: Toko yang dikunjungi baru terdaftar di divisi lain (owner 29 Des 2026: "sales bisa langsung kunjungan, setelah kunjungan dan order, langsung toko tersebut
 *   terdaftar di accurate"): begitu hasil Order tersimpan, toko didaftarkan ke divisi Sales tanpa tombol tambahan; bila gagal, bisa dicoba lagi di sini.
 * Caller: ./Kunjungan.tsx. Dependensi: POST /api/form-kontrol/luar-rute/daftar, ../../lapangan (kirimFk), ../../luring (hasil Order tanpa sinyal didaftarkan oleh antrean), components/fiori/core.
 * Main Functions: useDaftarToko, StatusDaftar.
 * Side Effects: POST menulis satu pelanggan di Accurate lewat server; mengulang aman (server mencari dulu, tidak membuat dua kali).
 */
"use client";

import { useEffect, useState } from "react";
import { Button, MessageStrip } from "@/components/fiori/core";
import { kirimFk } from "../../lapangan";
import { TOKO_TERDAFTAR } from "../../luring";

export function useDaftarToko(isi: { salesCode: string; custCode: string; principle: string; date: string }, kunci: string) {
    const [st, setSt] = useState<{ sibuk?: boolean; galat?: string; kode?: string }>({});
    useEffect(() => {
        const terima = (e: Event) => { const d = (e as CustomEvent<{ kunci: string; customerNo: string }>).detail; if (d.kunci === kunci) setSt({ kode: d.customerNo }); };
        window.addEventListener(TOKO_TERDAFTAR, terima);
        return () => window.removeEventListener(TOKO_TERDAFTAR, terima);
    }, [kunci]);
    /** true = toko sudah menjadi pelanggan divisi ini. Tidak pernah melempar: hasil kunjungan tetap tersimpan walau pendaftarannya gagal. */
    async function daftar() {
        setSt({ sibuk: true });
        try { setSt({ kode: String((await kirimFk("/api/form-kontrol/luar-rute/daftar", isi, { ulangAman: true })).customerNo) }); return true; } catch (e) { setSt({ galat: e instanceof Error ? e.message : "Coba lagi." }); return false; }
    }
    return { ...st, daftar };
}

export function StatusDaftar({ d, principle, kunci }: { d: ReturnType<typeof useDaftarToko>; principle: string; kunci?: string }) {
    if (d.kode) return <MessageStrip tone="pos" title={`Toko sudah terdaftar di ${principle}.`}>Kodenya {d.kode}.</MessageStrip>;
    if (d.sibuk) return <MessageStrip tone="info">Mendaftarkan toko ke {principle} di Accurate…</MessageStrip>;
    return (
        <MessageStrip tone={d.galat ? "neg" : "warn"} title={`Toko belum terdaftar di ${principle}.`}>
            {d.galat ?? "Hasilnya sudah Order, jadi toko perlu didaftarkan supaya fakturnya bisa dibuat."}{" "}
            <Button disabled={Boolean(kunci)} disabledReason={kunci} onClick={() => void d.daftar()}>Daftarkan ke Accurate</Button>
            {kunci && <span className="fi-small fi-why"> {kunci}</span>}
        </MessageStrip>
    );
}
