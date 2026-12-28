/*
 * Tujuan: Cari toko menurut nama atau kode di divisi yang boleh dilihat (P1.6, owner Q10): toko yang kelompoknya sudah disahkan tampil satu baris, sisanya per kode.
 * Caller: ./Pelanggan. Dependensi: GET /api/pelanggan?q=, components/fiori. Main Functions: Cari (default). Side Effects: HTTP, alamat halaman (?q=).
 */
"use client";

import { useEffect, useState } from "react";
import { EmptyState, ListItem, Section } from "@/components/fiori/core";
import { FormField, type Load } from "@/components/fiori/interactive";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import type { HasilCari } from "@/lib/pelanggan/db";
import { alamatToko, UL, URL_PEL } from "./bersama";

export default function Cari({ awal }: { awal: string }) {
    const [teks, setTeks] = useState(awal), [hasil, setHasil] = useState<{ q: string; load: Load<HasilCari[]> } | null>(null), q = teks.trim(), siap = q.length >= 3;
    useEffect(() => {
        if (!siap) return;
        let hidup = true;
        const t = setTimeout(() => void baca(`${URL_PEL}?q=${encodeURIComponent(q)}`, (j) => j.rows as HasilCari[], "Pencarian gagal.").then((load) => {
            if (!hidup) return;
            setHasil({ q, load }); window.history.replaceState(null, "", `/pelanggan?lihat=cari&q=${encodeURIComponent(q)}`);
        }), 300);
        return () => { hidup = false; clearTimeout(t); };
    }, [q, siap]);
    const h = siap && hasil?.q === q ? hasil.load : null, rows = h?.data ?? [];
    return (
        <Section id="cari" title="Cari toko" subtitle={rows.length ? `${rows.length}${rows.length === 30 ? " pertama" : ""} ditemukan` : undefined}>
            <div className="fi-sect-in">
                <FormField label="Nama atau kode toko" help="Ketik sedikitnya tiga huruf.">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" value={teks} maxLength={80} onChange={(e) => setTeks(e.target.value)} />}</FormField>
                <div role="status" className="fi-small">{!siap ? "" : !h ? "Mencari…" : h.status === "galat" ? h.error : ""}</div>
            </div>
            {h?.data && (rows.length === 0 ? <EmptyState title="Tidak ada toko yang cocok" message="Yang dicari hanya toko aktif di divisi yang boleh Anda lihat." />
                : <ul aria-label="Hasil pencarian toko" style={UL}>{rows.map((r) => <li key={r.no}><ListItem href={alamatToko(r.no)} nama={r.nama} title={`${r.no}${r.alamat ? `, ${r.alamat}` : ""}`} meta={r.divisi.length > 3 ? `${r.divisi.slice(0, 3).join(", ")}, dan ${r.divisi.length - 3} divisi lain` : r.divisi.join(", ")} /></li>)}</ul>)}
        </Section>
    );
}
