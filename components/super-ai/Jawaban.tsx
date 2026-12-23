/*
 * Tujuan: Tampilan satu jawaban SuPer AI: kalimat, tabel kecil, penjelasan (ditandai dari AI atau aturan), peringatan, sumber dengan waktunya, dan tautan ke layarnya.
 * Caller: ./Percakapan.tsx. Dependensi: lib/super-ai/aturan (tipe), components/fiori/core. Main Functions: IsiJawaban. Side Effects: tidak ada.
 */
"use client";

import Link from "next/link";
import { Button, MessageStrip } from "@/components/fiori/core";
import type { Jawaban } from "@/lib/super-ai/aturan";

/** Baris "1. …" berurutan menjadi daftar bernomor; selebihnya paragraf. */
function Kalimat({ baris }: { baris: string[] }) {
    const kelompok: { nomor: boolean; isi: string[] }[] = [];
    for (const b of baris) {
        const nomor = /^\d+\.\s/.test(b), akhir = kelompok.at(-1);
        if (akhir && akhir.nomor === nomor) akhir.isi.push(b); else kelompok.push({ nomor, isi: [b] });
    }
    return <>{kelompok.map((k, i) => (k.nomor ? <ol key={i}>{k.isi.map((x, n) => <li key={n}>{x.replace(/^\d+\.\s/, "")}</li>)}</ol> : k.isi.map((x, n) => <p key={`${i}-${n}`}>{x}</p>)))}</>;
}
export function IsiJawaban({ j, onTanya, sibuk }: { j: Jawaban; onTanya: (teks: string) => void; sibuk: boolean }) {
    return (
        <div className="fi-asisten-isi">
            <Kalimat baris={j.kalimat} />
            {j.tabel && <div className="fi-asisten-tabel" tabIndex={0} role="region" aria-label="Rincian jawaban"><table>
                <thead><tr>{j.tabel.kolom.map((k) => <th key={k} scope="col">{k}</th>)}</tr></thead>
                <tbody>{j.tabel.baris.map((b, i) => <tr key={i}>{b.map((s, n) => (n === 0 ? <th key={n} scope="row">{s}</th> : <td key={n}>{s}</td>))}</tr>)}</tbody>
            </table></div>}
            {j.penjelasan && <div className="fi-asisten-jelas"><b>Penjelasan</b><ul>{j.penjelasan.poin.map((p, i) => <li key={i}>{p}</li>)}</ul>
                <small>{j.penjelasan.sumber === "ai" ? "Disusun AI dari data atau panduan di jawaban ini. Keputusan tetap di tangan Anda." : "Disusun dari aturan AccAPI, tanpa AI."}</small></div>}
            {j.peringatan.map((p) => <MessageStrip key={p} tone="warn">{p}</MessageStrip>)}
            {j.kandidat && <div className="fi-btnrow">{j.kandidat.map((k) => <Button key={k.tanya} disabled={sibuk} onClick={() => onTanya(k.tanya)}>{k.label}</Button>)}</div>}
            {j.tautan.length > 0 && <p className="fi-asisten-tautan">{j.tautan.map((t) => <Link key={t.href} href={t.href} prefetch={false}>{t.label}</Link>)}</p>}
            {j.sumber.length > 0 && <small className="fi-subtle">Sumber: {j.sumber.map((s) => (s.per ? `${s.nama}, per ${s.per}` : s.nama)).join("; ")}</small>}
        </div>
    );
}
