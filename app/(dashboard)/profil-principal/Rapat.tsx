/*
 * Tujuan: Siapkan rapat (owner Q254): periksa isi tiap slide, pilih yang ikut, lalu unduh PowerPoint. Slide untuk kita sendiri tidak dicentang, dan diberi peringatan bila ikut.
 * Caller: ./Profil. Dependensi: GET /api/profil-principal?bagian=rapat, /api/profil-principal/rapat. Main Functions: Rapat (default). Side Effects: HTTP; mengunduh berkas.
 */
"use client";

import { useState } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { MessageStrip } from "@/components/fiori/core";
import { ConfirmDialog } from "@/components/fiori/interactive";
import type { IsiRapat, SlideRapat } from "@/lib/profil-principal/rapat";
import { angka, useProfil } from "./bersama";

const isiSlide = (s: SlideRapat) => [...s.kalimat, ...(s.batang ?? []).map((b) => `${b.label}: ${b.teks}`)];
/** Satu baris tabel sebagai satu kalimat, supaya bisa diperiksa di layar sempit. */
const isiTabel = (t: NonNullable<SlideRapat["tabel"]>) => t.baris.map((b) => `${b[0]}. ${b.slice(1).map((v, i) => `${t.kolom[i + 1]}: ${v}`).join(", ")}`);
export default function Rapat({ code, nama, onTutup }: { code: string; nama: string; onTutup: () => void }) {
    const [load, ulang] = useProfil<IsiRapat>({ bagian: "rapat", code }), d = load.data, [ubah, setUbah] = useState<Record<string, boolean>>({}), ikut = (s: SlideRapat) => ubah[s.kode] ?? !s.internal, pilih = d?.slide.filter(ikut) ?? [], dalam = pilih.filter((s) => s.internal);
    async function unduh() {
        const r = await fetch(`/api/profil-principal/rapat?${new URLSearchParams({ code, slide: pilih.map((s) => s.kode).join(",") })}`);
        if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "Berkasnya gagal dibuat. Coba lagi.");
        const url = URL.createObjectURL(await r.blob()), a = document.createElement("a");
        a.href = url; a.download = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") ?? "")?.[1] ?? "Rapat.pptx"; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        onTutup();
    }
    const baris = (s: SlideRapat) => <li key={s.kode} style={{ borderTop: "1px solid var(--line)", padding: "6px 0 10px" }}><label className="fi-check"><input type="checkbox" checked={ikut(s)} onChange={(e) => setUbah({ ...ubah, [s.kode]: e.target.checked })} /> <b>{s.judul}</b></label><ul className="fi-small fi-muted" style={{ margin: 0, paddingLeft: 44 }}>{isiSlide(s).map((x, i) => <li key={i} style={{ overflowWrap: "anywhere" }}>{x}</li>)}</ul>
        {s.tabel && <details className="fi-small" style={{ paddingLeft: 44 }}><summary style={{ padding: "13px 0", cursor: "pointer" }}>Tabel {angka(s.tabel.baris.length)} baris</summary><ul className="fi-muted" style={{ margin: 0, paddingLeft: 18 }}>{isiTabel(s.tabel).map((x, i) => <li key={i} style={{ overflowWrap: "anywhere" }}>{x}</li>)}</ul></details>}</li>;
    return (
        <ConfirmDialog open onClose={onTutup} title={`Rapat dengan ${nama}`} description="Periksa isinya, lalu unduh sebagai PowerPoint. Berkasnya masih bisa diubah sesudah diunduh." confirmLabel="Unduh PowerPoint" confirmDisabled={!d ? "Menyiapkan bahan" : !pilih.length ? "Pilih minimal satu slide" : undefined} onConfirm={unduh}>
            {!d ? <Tunggu load={load} ulang={ulang} label="Bahan rapat" /> : <div className="grid gap-4">
                <div><h3 className="fi-title-3" style={{ margin: "0 0 4px" }}>Untuk principal</h3>{d.slide.some((s) => !s.internal) ? <ul style={POLOS}>{d.slide.filter((s) => !s.internal).map(baris)}</ul> : <p style={{ margin: 0 }}>Belum ada data principal ini yang bisa dijadikan bahan.</p>}</div>
                {d.slide.some((s) => s.internal) && <div><h3 className="fi-title-3" style={{ margin: "0 0 4px" }}>Hanya untuk kita</h3><ul style={POLOS}>{d.slide.filter((s) => s.internal).map(baris)}</ul></div>}
                {dalam.length > 0 && <MessageStrip tone="warn" title="Berkas ini memuat hal internal.">{dalam.map((s) => s.judul).join(", ")} ikut di dalamnya. Jangan dikirim ke principal.</MessageStrip>}
            </div>}
        </ConfirmDialog>
    );
}
