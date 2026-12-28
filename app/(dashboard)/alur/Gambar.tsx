/*
 * Tujuan: Gambar alur yang terbentuk sendiri dari langkahnya (owner Q814-Q816). Langkah berikutnya di bawah langkah yang menujunya, garis putus-putus berarti dikerjakan ulang. Isinya sama dengan `DaftarLangkah`, jadi pembaca layar cukup membaca daftarnya.
 * Caller: ./{Rinci,RinciKerja,Susun}. Dependensi: lib/alur/aturan (susunGambar). Main Functions: Gambar (default), tandaDari. Side Effects: tidak ada.
 */
"use client";

import { useId } from "react";
import { Catatan } from "@/app/(dashboard)/karyawan/bersama";
import { namaPetugas, susunGambar, type Langkah, type StatusTugas } from "@/lib/alur/aturan";

const LEBAR = 208, TINGGI = 78, SELA = 20, TURUN = 80, JALUR = 12;
type Tanda = Partial<Record<string, StatusTugas>>;
const KATA: Record<StatusTugas, string> = { buka: "Sedang dikerjakan", tunggu: "Menunggu langkah lain", selesai: "Selesai", lewat: "Dilewati" };
/** Keadaan terakhir tiap langkah pada satu pekerjaan atau percobaan. */
export const tandaDari = (tugas: readonly { langkah: string; status: StatusTugas }[]): Tanda => Object.fromEntries(tugas.map((t) => [t.langkah, t.status]));
const pendek = (s: string) => (s.length > 22 ? `${s.slice(0, 21)}…` : s);

export default function Gambar({ langkah, tanda }: { langkah: readonly Langkah[]; tanda?: Tanda }) {
    const id = useId(), { baris, garis } = susunGambar(langkah), tingkat = new Map(baris.flatMap((b, y) => b.map((k) => [k, y] as const))), dekat = (g: (typeof garis)[number]) => tingkat.get(g.ke)! === tingkat.get(g.dari)! + 1;
    const kiri = garis.filter((g) => !g.balik && !dekat(g)), kanan = garis.filter((g) => g.balik), isi = Math.max(...baris.map((b) => b.length)) * (LEBAR + SELA) - SELA, tepi = (n: number) => (n ? n * JALUR + 8 : 1), x0 = tepi(kiri.length), lebar = x0 + isi + tepi(kanan.length), atas = kanan.some((g) => tingkat.get(g.ke) === 0) ? 22 + kanan.length * 4 : 0, bawah = kanan.some((g) => tingkat.get(g.dari) === baris.length - 1) ? 36 + kanan.length * 4 : 2, tinggi = baris.length * (TINGGI + TURUN) - TURUN + bawah + atas;
    const letak = new Map(baris.flatMap((b, y) => b.map((k, i) => [k, { x: x0 + (isi - (b.length * (LEBAR + SELA) - SELA)) / 2 + i * (LEBAR + SELA), y: atas + y * (TINGGI + TURUN) }] as const))), urut = new Map(langkah.map((l, i) => [l.kode, i + 1])), cabang = new Map(langkah.map((l) => [l.kode, l.hasil.length > 1]));
    const jalan = garis.map((g) => {
        const a = letak.get(g.dari)!, b = letak.get(g.ke)!, y1 = a.y + TINGGI, y2 = b.y - 3, geser = g.balik ? 34 : dekat(g) ? 0 : -34, x1 = a.x + LEBAR / 2 + geser, x2 = b.x + LEBAR / 2 + geser;
        if (!g.balik && dekat(g)) return { g, d: `M${x1} ${y1}C${x1} ${y1 + TURUN * 0.6} ${x2} ${y2 - TURUN * 0.6} ${x2} ${y2}`, x: (x1 + x2) / 2, y: y1 + TURUN * 0.64, rata: "middle" as const };
        const n = (g.balik ? kanan : kiri).indexOf(g), turun = y1 + 12 + n * 4, naik = b.y - 14 - n * 4, jalur = g.balik ? x0 + isi + 8 + n * JALUR : x0 - 8 - n * JALUR;
        return { g, d: `M${x1} ${y1}V${turun}H${jalur}V${naik}H${x2}V${y2}`, x: x1 + (g.balik ? 6 : -6), y: turun + 13, rata: g.balik ? "start" as const : "end" as const };
    });
    return (
        <div className="grid gap-2">
            <div role="img" aria-label={`Gambar alur, ${langkah.length} langkah. Isinya sama dengan daftar langkah.`} tabIndex={0} style={{ overflowX: "auto", padding: "8px 2px" }}>
                <div style={{ position: "relative", width: lebar, height: tinggi, margin: "0 auto" }}>
                    <svg width={lebar} height={tinggi} style={{ position: "absolute", inset: 0, overflow: "visible" }} aria-hidden="true">
                        <defs><marker id={id} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L8 4L0 8z" fill="var(--ink-subtle)" /></marker></defs>
                        {jalan.map((j) => <path key={`${j.g.dari}|${j.g.ke}`} d={j.d} fill="none" stroke="var(--ink-subtle)" strokeWidth="1.5" strokeDasharray={j.g.balik ? "5 4" : undefined} markerEnd={`url(#${id})`} />)}
                        {jalan.filter((j) => cabang.get(j.g.dari)).map((j) => <text key={`${j.g.dari}|${j.g.ke}`} x={j.x} y={j.y} textAnchor={j.rata} style={{ font: "var(--fs-caption)", fill: "var(--ink)", stroke: "var(--surface)", strokeWidth: 4, paintOrder: "stroke" }}>{pendek(j.g.label)}</text>)}
                    </svg>
                    {langkah.map((l) => { const p = letak.get(l.kode)!, t = tanda?.[l.kode], akhir = l.hasil.some((h) => !h.ke.length); return (
                        <div key={l.kode} style={{ position: "absolute", left: p.x, top: p.y, width: LEBAR, height: TINGGI, boxSizing: "border-box", padding: "7px 10px", borderRadius: 8, border: `${akhir ? 2 : 1}px solid ${t === "buka" ? "var(--primary)" : akhir ? "var(--ink-subtle)" : "var(--field-border)"}`, background: t === "buka" ? "var(--brand-tint)" : t === "selesai" || t === "lewat" ? "var(--surface-2)" : "var(--surface)", display: "grid", alignContent: "center", gap: 2, overflow: "hidden" }}>
                            <span style={{ font: "var(--fs-small)", fontWeight: 600, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", overflowWrap: "anywhere" }}>{urut.get(l.kode)}. {l.nama}</span>
                            <span style={{ font: "var(--fs-caption)", color: "var(--ink-muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t ? KATA[t] : namaPetugas(l.petugas)}</span>
                        </div>
                    ); })}
                </div>
            </div>
            <Catatan>Tepi tebal: pekerjaan bisa selesai di langkah itu.{kanan.length > 0 && " Garis putus-putus: langkahnya dikerjakan ulang."}</Catatan>
        </div>
    );
}
