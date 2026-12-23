/*
 * Tujuan: Percakapan SuPer AI (P1.3, owner Q31, Q868, Q884, Q891, Q898, Q1127): contoh pertanyaan menurut halaman, pekerjaan menunggu, tanya jawab, penilaian, dan riwayat.
 *   Komponen yang sama dipakai panel samping dan halaman /super-ai, jadi riwayatnya satu.
 * Caller: ./Panel.tsx, app/(dashboard)/super-ai/SuperAi.tsx. Dependensi: /api/super-ai (+ /ingatan, /umpan), lib/super-ai/aturan, usePermKeys. Main Functions: Percakapan (default).
 * Side Effects: HTTP; menyalin tingkat keaktifan ke localStorage. Tidak meminta apa pun sebelum komponen ini dibuka.
 */
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Button, MessageStrip, Skeleton } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { usePermKeys } from "@/components/SidebarLayout";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { HOME_ITEM, WORKSPACE_GROUPS, activeNavigationItem } from "@/config/workspace-navigation";
import { NILAI, adalahLanjutan, bagianHalaman, cariKeahlian, keahlianHalaman, type Jawaban, type Nilai } from "@/lib/super-ai/aturan";
import type { Pesan as PesanSimpan, Preferensi } from "@/lib/super-ai/db";
import type { Tugas } from "@/lib/super-ai/keahlian";
import { waktuWita } from "@/lib/tampil";
import { kunciKeaktifan } from "./buka";
import { IsiJawaban } from "./Jawaban";
import { kirimAi as kirim } from "./kirim";

export type Pembuka = { preferensi: Preferensi; riwayat: { id: string; judul: string; diubahPada: string }[]; usulan: { kunci: string; nilai: string; kali: number }[]; tugas: { tugas: Tugas[]; gagal: string[] } | null; ai: boolean; peran: string; kelola: boolean; panduan: boolean };
type Dasar = { keahlian: string; tanya: string; halaman: string; kueri: string };
type Pesan = { kunci: string; tanya: string; jawaban?: Jawaban; galat?: string; dasar?: Dasar; nilai?: Nilai; catatan?: string };
const SEMUA_MENU = [HOME_ITEM, ...WORKSPACE_GROUPS.flatMap((g) => g.items)], namaHalaman = (p: string) => activeNavigationItem(p, SEMUA_MENU)?.name ?? "halaman ini";
export const muatPembuka = () => baca("/api/super-ai", (j) => j as unknown as Pembuka, "SuPer AI belum bisa dimuat.");

/** Riwayat tersimpan menjadi pasangan tanya-jawab; "kenapa?" memakai dasar pertanyaan sebelumnya. */
function dariRiwayat(rows: PesanSimpan[]): Pesan[] {
    const h: Pesan[] = [];
    rows.forEach((r, i) => {
        if (r.dari !== "ai" || !r.jawaban) return;
        const tanya = rows[i - 1]?.dari === "saya" ? rows[i - 1].isi : "", lama = h.at(-1)?.dasar;
        h.push({ kunci: `r${r.id}`, tanya, jawaban: r.jawaban, dasar: lama && adalahLanjutan(tanya) ? lama : { keahlian: r.jawaban.keahlian, tanya, halaman: r.halaman, kueri: "" } });
    });
    return h;
}
export default function Percakapan({ userId, percakapanAwal = null, minta, halaman = false }: { userId: string; percakapanAwal?: string | null; /** pertanyaan dari tombol di halaman; `n` berubah = pertanyaan baru */ minta?: { teks: string; n: number } | null; halaman?: boolean }) {
    const pathname = usePathname(), keys = usePermKeys();
    const [load, ulang] = useLoad(muatPembuka), d = load.data;
    const [pesan, setPesan] = useState<Pesan[]>([]), [id, setId] = useState<string | null>(null), [teks, setTeks] = useState(""), [sibuk, setSibuk] = useState(false), [sementara, setSementara] = useState(false), [galat, setGalat] = useState("");
    const input = useRef<HTMLInputElement>(null), akhir = useRef<HTMLDivElement>(null), urut = useRef(0), dikerjakan = useRef(0);
    const keaktifan = d?.preferensi.keaktifan;
    useEffect(() => { if (keaktifan) try { localStorage.setItem(kunciKeaktifan(userId), keaktifan); window.dispatchEvent(new Event("storage")); } catch { /* peramban menolak penyimpanan: tandanya mati saja */ } }, [keaktifan, userId]);
    useEffect(() => { input.current?.focus(); }, []);
    useEffect(() => { if (pesan.length) akhir.current?.scrollIntoView({ block: "nearest" }); }, [pesan, sibuk]);

    const tanya = useCallback(async (isi: string) => {
        const t = isi.trim();
        if (t.length < 2 || sibuk) return;
        const kunci = `b${++urut.current}`, lama = pesan.findLast((p) => p.jawaban && p.dasar && cariKeahlian(p.dasar.keahlian))?.dasar ?? null, konteks = { halaman: pathname, kueri: window.location.search };
        setTeks(""); setGalat(""); setSibuk(true); setPesan((p) => [...p.filter((x) => !x.galat || x.tanya !== t), { kunci, tanya: t }]);
        try {
            const r = await kirim("/api/super-ai", { teks: t, ...konteks, percakapanId: id, sementara, sebelumnya: lama }) as { jawaban: Jawaban; percakapanId: string | null; tidakTersimpan?: boolean };
            if (r.percakapanId) setId(r.percakapanId);
            const dasar = lama && adalahLanjutan(t) ? lama : { keahlian: r.jawaban.keahlian, tanya: t, ...konteks };
            setPesan((p) => p.map((x) => (x.kunci === kunci ? { ...x, jawaban: r.jawaban, dasar, catatan: r.tidakTersimpan ? "Jawaban ini tidak tersimpan di riwayat." : undefined } : x)));
        } catch (e) { setPesan((p) => p.map((x) => (x.kunci === kunci ? { ...x, galat: e instanceof Error ? e.message : "Pertanyaan ini belum bisa dijawab." } : x))); }
        finally { setSibuk(false); input.current?.focus(); }
    }, [sibuk, pesan, pathname, id, sementara]);
    const buka = useCallback(async (c: string) => {
        const r = await baca(`/api/super-ai?percakapan=${encodeURIComponent(c)}`, (j) => j as unknown as { id: string; pesan: PesanSimpan[] }, "Percakapan gagal dimuat.");
        if (r.data) { setPesan(dariRiwayat(r.data.pesan)); setId(r.data.id); setSementara(false); setGalat(""); } else setGalat(r.error ?? "Percakapan gagal dimuat.");
    }, []);
    // Permintaan dari luar (tautan ?percakapan= atau tombol di halaman) dikerjakan sekali.
    useEffect(() => { if (percakapanAwal) queueMicrotask(() => void buka(percakapanAwal)); }, [percakapanAwal, buka]);
    useEffect(() => { if (minta && minta.n !== dikerjakan.current && !sibuk) { dikerjakan.current = minta.n; queueMicrotask(() => void tanya(minta.teks)); } }, [minta, sibuk, tanya]);

    const baru = () => { setPesan([]); setId(null); setGalat(""); ulang(); input.current?.focus(); };
    const jawabUsulan = async (u: Pembuka["usulan"][number], abaikan: boolean) => { try { await kirim("/api/super-ai/ingatan", { kunci: u.kunci, nilai: u.nilai, abaikan }); ulang(); } catch (e) { setGalat(e instanceof Error ? e.message : "Pilihan gagal disimpan."); } };
    const awal = d?.preferensi.awal[bagianHalaman(pathname)], contoh = keahlianHalaman(pathname, keys).sort((a, z) => Number(z.kode === awal) - Number(a.kode === awal));

    return (
        <div className="fi-asisten-badan">
            <div className="fi-asisten-gulir">
                {pesan.length === 0 && (
                    <div className="grid gap-3">
                        {load.status === "galat" && <MessageStrip tone="warn" title="Pekerjaan dan riwayat belum terbaca.">Anda tetap bisa bertanya. <button type="button" className="fi-link" onClick={ulang}>Muat lagi</button></MessageStrip>}
                        {!d && load.status === "memuat" && <Skeleton rows={3} label="Memuat SuPer AI" />}
                        {d?.tugas && (d.tugas.tugas.length > 0 ? <section aria-label="Pekerjaan yang menunggu"><h3>Menunggu Anda</h3><ul className="fi-asisten-tugas">{d.tugas.tugas.slice(0, 4).map((t) => <li key={t.jenis}><Link href={t.href} prefetch={false}>{t.jenis}</Link><span>{t.jumlah.toLocaleString("id-ID")} {t.satuan}</span></li>)}</ul></section>
                            : d.tugas.gagal.length === 0 && <p className="fi-small fi-muted">Tidak ada pekerjaan yang menunggu Anda sekarang.</p>)}
                        {d?.tugas && d.tugas.gagal.length > 0 && <p className="fi-small fi-muted">Belum terbaca: {d.tugas.gagal.join(", ")}.</p>}
                        {d?.usulan.map((u) => <MessageStrip key={u.kunci} tone="info" title={`Di ${namaHalaman(u.kunci.slice(5))} Anda sering bertanya soal ${cariKeahlian(u.nilai)?.nama.toLowerCase()}.`}>
                            <span className="fi-btnrow"><Button onClick={() => void jawabUsulan(u, false)}>Tampilkan itu dulu</Button><Button variant="tertiary" onClick={() => void jawabUsulan(u, true)}>Tidak usah</Button></span></MessageStrip>)}
                        <section aria-label="Contoh pertanyaan"><h3>Coba tanyakan</h3><div className="fi-asisten-contoh">{contoh.map((k) => <button key={k.kode} type="button" disabled={sibuk} onClick={() => void tanya(k.contoh)}>{k.contoh}</button>)}</div></section>
                        {d && d.riwayat.length > 0 && <details open={halaman || undefined}><summary>Percakapan sebelumnya</summary><ul className="fi-asisten-riwayat">{d.riwayat.slice(0, halaman ? 50 : 5).map((r) => <li key={r.id}><button type="button" onClick={() => void buka(r.id)}>{r.judul}<small>{waktuWita(r.diubahPada)}</small></button></li>)}</ul></details>}
                        {d && !d.ai && <p className="fi-small fi-muted">Jawaban diambil dari data dan panduan AccAPI. Penjelasan dengan AI belum dinyalakan.</p>}
                    </div>
                )}
                {galat && <MessageStrip tone="neg" onClose={() => setGalat("")}>{galat}</MessageStrip>}
                <div role="log" aria-live="polite" aria-label="Percakapan" className="fi-asisten-log">
                    {pesan.map((p) => <article key={p.kunci} aria-label={`Pertanyaan: ${p.tanya}`}>
                        <p className="fi-asisten-saya">{p.tanya}</p>
                        {p.jawaban && <IsiJawaban j={p.jawaban} sibuk={sibuk} onTanya={(t) => void tanya(t)} />}
                        {p.catatan && <small className="fi-subtle">{p.catatan}</small>}
                        {p.galat && <MessageStrip tone="neg" title="Belum terjawab.">{p.galat} <button type="button" className="fi-link" disabled={sibuk} onClick={() => void tanya(p.tanya)}>Coba lagi</button></MessageStrip>}
                        {p.jawaban && <Tindakan p={p} sibuk={sibuk} onKenapa={() => void tanya("Kenapa?")} onNilai={(nilai) => setPesan((s) => s.map((x) => (x.kunci === p.kunci ? { ...x, nilai } : x)))} />}
                    </article>)}
                </div>
                {sibuk && <p className="fi-small fi-muted" role="status">Mencari jawabannya…</p>}
                <div ref={akhir} />
            </div>
            <form className="fi-asisten-form" onSubmit={(e) => { e.preventDefault(); void tanya(teks); }}>
                <div><input ref={input} id={halaman ? "super-ai-tanya" : undefined} className="fi-input" aria-label="Pertanyaan untuk SuPer AI" placeholder="Tulis pertanyaan atau nomor dokumen" maxLength={500} autoComplete="off" value={teks} onChange={(e) => setTeks(e.target.value)} />
                    <Button type="submit" variant="primary" busy={sibuk} disabled={teks.trim().length < 2}>Tanya</Button></div>
                <div className="fi-asisten-bawah">
                    <label className="fi-check"><input type="checkbox" checked={sementara} disabled={pesan.length > 0} onChange={(e) => setSementara(e.target.checked)} />Jangan simpan percakapan ini</label>
                    {pesan.length > 0 && <Button variant="tertiary" disabled={sibuk} onClick={baru}>Mulai baru</Button>}
                </div>
            </form>
        </div>
    );
}

const LAPORAN = (Object.keys(NILAI) as Nilai[]).filter((n) => NILAI[n].lapor);
function Tindakan({ p, sibuk, onKenapa, onNilai }: { p: Pesan; sibuk: boolean; onKenapa: () => void; onNilai: (n: Nilai) => void }) {
    const [lapor, setLapor] = useState(false), [jenis, setJenis] = useState<Nilai>("keliru"), [catatan, setCatatan] = useState(""), [kirimi, setKirimi] = useState(false), [galat, setGalat] = useState("");
    const j = p.jawaban!;
    const simpan = async (nilai: Nilai) => {
        setKirimi(true); setGalat("");
        try {
            await kirim("/api/super-ai/umpan", { nilai, keahlian: j.keahlian, ...(NILAI[nilai].lapor ? { pertanyaan: p.tanya, jawaban: [...j.kalimat, ...(j.penjelasan?.poin ?? [])].join("\n"), catatan } : {}) });
            onNilai(nilai); setLapor(false);
        } catch (e) { setGalat(e instanceof Error ? e.message : "Penilaian gagal disimpan."); } finally { setKirimi(false); }
    };
    if (p.nilai) return <p className="fi-small fi-muted" role="status">{NILAI[p.nilai].lapor ? "Laporan terkirim ke penanggung jawab panduan." : "Penilaian Anda tersimpan."}</p>;
    return (
        <div className="grid gap-2">
            <div className="fi-btnrow">
                {j.bisaDijelaskan && !j.penjelasan && <Button disabled={sibuk} onClick={onKenapa}>Kenapa?</Button>}
                {!lapor && <><Button variant="tertiary" disabled={kirimi} onClick={() => void simpan("bermanfaat")}>Bermanfaat</Button><Button variant="tertiary" disabled={kirimi} onClick={() => void simpan("sudah_tahu")}>Sudah tahu</Button><Button variant="tertiary" onClick={() => { setJenis(j.status === "tidak_tahu" ? "belum_ada" : "keliru"); setLapor(true); }}>Laporkan…</Button></>}
            </div>
            {lapor && <fieldset className="fi-asisten-lapor"><legend>Laporkan jawaban ini</legend>
                {LAPORAN.map((n) => <label key={n} className="fi-check"><input type="radio" name={`lapor-${p.kunci}`} checked={jenis === n} onChange={() => setJenis(n)} />{NILAI[n].label}</label>)}
                <textarea className="fi-input" rows={2} maxLength={500} aria-label="Yang seharusnya" placeholder="Yang seharusnya, bila Anda tahu" value={catatan} onChange={(e) => setCatatan(e.target.value)} />
                <small className="fi-subtle">Pertanyaan dan jawaban ini ikut terkirim ke penanggung jawab panduan.</small>
                <span className="fi-btnrow"><Button variant="primary" busy={kirimi} onClick={() => void simpan(jenis)}>Kirim laporan</Button><Button variant="tertiary" onClick={() => setLapor(false)}>Batal</Button></span>
            </fieldset>}
            {galat && <MessageStrip tone="neg">{galat}</MessageStrip>}
        </div>
    );
}
