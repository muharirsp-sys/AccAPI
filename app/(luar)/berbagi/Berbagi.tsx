/*
 * Tujuan: Membuka dokumen yang dibagikan: kode 6 angka, isi dokumennya halaman demi halaman, unduhan bila diizinkan, dan persetujuan bila diminta (owner Q743, Q801).
 * Caller: ./page. Dependensi: POST /api/berbagi. Main Functions: Berbagi (default). Side Effects: HTTP; kuncinya dipindah dari alamat ke sessionStorage tab ini, supaya tidak ikut tersalin saat layarnya dibagikan atau dipotret.
 */
"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button, KeyValues, MessageStrip, Section } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { PERNYATAAN } from "@/lib/dokumen/aturan";
import { sebabHttp, tanggalWita, waktuWita } from "@/lib/tampil";

const SIMPAN = "berbagi", POLA = /^[A-Za-z0-9_-]{43}$/;
type Kunci = { token: string; kode: string };
type Isi = { judul: string; nomor: string; tanggal: string; penerima: string; sampai: string; halaman: number; unduh: { nama: string; ukuran: number } | null; minta: boolean; setuju: { nama: string; jabatan: string; pada: string } | null };
async function minta(isi: Record<string, unknown>): Promise<Response> {
    const r = await fetch("/api/berbagi", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(isi) }).catch(() => null);
    if (r?.ok) return r;
    const j = await r?.json().catch(() => null) as { error?: string } | null;
    throw new Error(j?.error ?? sebabHttp(r?.status ?? 0));
}
const pesan = (e: unknown) => (e instanceof Error ? e.message : "Dokumennya gagal dibuka. Coba lagi.");

/** Halaman dimuat saat hampir terlihat, supaya dokumen panjang tidak menghabiskan kuota penerimanya. */
function Halaman({ k, n, dari }: { k: Kunci; n: number; dari: number }) {
    const ref = useRef<HTMLDivElement>(null), [url, setUrl] = useState(""), [galat, setGalat] = useState(""), [ulang, setUlang] = useState(0);
    useEffect(() => {
        let batal = false, alamat = "";
        const lihat = new IntersectionObserver((x) => {
            if (!x.some((y) => y.isIntersecting)) return;
            lihat.disconnect();
            minta({ aksi: "halaman", ...k, n }).then((r) => r.blob()).then((b) => { if (!batal) { alamat = URL.createObjectURL(b); setUrl(alamat); } }, (e) => { if (!batal) setGalat(pesan(e)); });
        }, { rootMargin: "900px" });
        lihat.observe(ref.current!);
        return () => { batal = true; lihat.disconnect(); if (alamat) URL.revokeObjectURL(alamat); };
    }, [k, n, ulang]);
    return (
        <div ref={ref} style={{ minHeight: url ? undefined : 420, border: "1px solid var(--line)", background: "var(--surface)", display: "grid", placeItems: "center" }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- gambar dari memori, bukan alamat */}
            {url ? <img src={url} alt={`Halaman ${n} dari ${dari}`} style={{ width: "100%", height: "auto", display: "block" }} /> : galat ? <span className="grid gap-3" style={{ padding: 16 }}><span role="alert">{galat}</span><Button onClick={() => { setGalat(""); setUlang(ulang + 1); }}>Muat lagi</Button></span> : <span className="fi-small fi-muted">Memuat halaman {n}</span>}
        </div>
    );
}
function Persetujuan({ k, onJadi }: { k: Kunci; onJadi: () => void }) {
    const [nama, setNama] = useState(""), [jabatan, setJabatan] = useState(""), [setuju, setSetuju] = useState(false), [sibuk, setSibuk] = useState(false), [galat, setGalat] = useState("");
    const kurang = !nama.trim() ? "Tulis nama lengkap Anda" : !setuju ? "Beri tanda setuju dulu" : undefined;
    async function kirim(e: FormEvent) {
        e.preventDefault();
        if (kurang || sibuk) return;
        setSibuk(true); setGalat("");
        try { await minta({ aksi: "setuju", ...k, nama, jabatan, setuju }); onJadi(); } catch (x) { setGalat(pesan(x)); setSibuk(false); }
    }
    return (
        <Section title="Persetujuan Anda">
            <form className="fi-sect-in" onSubmit={kirim}>
                {galat && <MessageStrip tone="neg" title={galat} />}
                <FormField label="Nama lengkap" required>{(a) => <input {...a} className="fi-input" autoComplete="name" maxLength={120} value={nama} onChange={(e) => setNama(e.target.value)} />}</FormField>
                <FormField label="Jabatan atau perusahaan">{(a) => <input {...a} className="fi-input" autoComplete="organization-title" maxLength={80} value={jabatan} onChange={(e) => setJabatan(e.target.value)} />}</FormField>
                <label className="fi-check"><input type="checkbox" checked={setuju} onChange={(e) => setSetuju(e.target.checked)} /> {PERNYATAAN}</label>
                <p className="fi-small fi-muted" style={{ margin: 0 }}>Nama, waktu, alamat internet, dan jenis perangkat Anda dicatat bersama persetujuan ini.</p>
                <Button type="submit" variant="primary" busy={sibuk} disabled={Boolean(kurang)} disabledReason={kurang}>Setujui dokumen ini</Button>
            </form>
        </Section>
    );
}
export default function Berbagi() {
    const [token, setToken] = useState<string | null>(null), [kode, setKode] = useState(""), [buka, setBuka] = useState<{ k: Kunci; isi: Isi } | null>(null), [sibuk, setSibuk] = useState(false), [galat, setGalat] = useState(""), [kabar, setKabar] = useState("");
    useEffect(() => {
        const ambil = () => {
            const h = window.location.hash.slice(1), t = POLA.test(h) ? h : sessionStorage.getItem(SIMPAN) ?? "";
            if (h) window.history.replaceState(null, "", window.location.pathname);
            if (t) sessionStorage.setItem(SIMPAN, t);
            setToken(t); if (POLA.test(h)) { setBuka(null); setKode(""); setGalat(""); setKabar(""); }
        };
        // Tautan lain yang ditempel di tab yang sama hanya mengubah bagian sesudah tanda #.
        ambil(); window.addEventListener("hashchange", ambil);
        return () => window.removeEventListener("hashchange", ambil);
    }, []);
    const muat = useCallback(async (k: Kunci) => { setSibuk(true); setGalat(""); try { setBuka({ k, isi: await (await minta({ aksi: "buka", ...k })).json() as Isi }); } catch (e) { setGalat(pesan(e)); setBuka(null); } finally { setSibuk(false); } }, []);
    async function unduh(k: Kunci, nama: string) {
        setKabar("");
        try { const url = URL.createObjectURL(await (await minta({ aksi: "berkas", ...k })).blob()), a = document.createElement("a"); a.href = url; a.download = nama; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000); } catch (e) { setKabar(pesan(e)); }
    }
    if (token === null) return <p className="fi-small fi-muted" role="status">Memuat</p>;
    if (!token) return <><h1 className="fi-title-1">Dokumen untuk Anda</h1><MessageStrip tone="warn" title="Tautannya belum lengkap.">Buka tautan utuh dari pesan yang Anda terima, lalu masukkan kodenya.</MessageStrip></>;
    if (!buka) return (
        <>
            <h1 className="fi-title-1">Dokumen untuk Anda</h1>
            <Section title="Masukkan kode buka">
                <form className="fi-sect-in" onSubmit={(e) => { e.preventDefault(); if (/^\d{6}$/.test(kode) && !sibuk) void muat({ token, kode }); }}>
                    {galat && <MessageStrip tone="neg" title={galat} />}
                    <FormField label="Kode buka" required help="6 angka, dikirim terpisah oleh pengirim dokumen ini.">{(a) => <input {...a} className="fi-input fi-tnum" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={kode} onChange={(e) => setKode(e.target.value.replace(/\D/g, ""))} />}</FormField>
                    <Button type="submit" variant="primary" busy={sibuk} disabled={kode.length !== 6} disabledReason={kode.length === 6 ? undefined : "Isi 6 angka kodenya"}>Buka dokumen</Button>
                </form>
            </Section>
        </>
    );
    const { k, isi } = buka, f = isi.unduh;
    return (
        <>
            <h1 className="fi-title-1" style={{ overflowWrap: "anywhere" }}>{isi.judul}</h1>
            <Section title="Keterangan">
                <div className="fi-sect-in">
                    <KeyValues align="start" items={[["Nomor", isi.nomor], ["Tanggal", tanggalWita(isi.tanggal)], ["Untuk", isi.penerima], ["Bisa dibuka sampai", `${waktuWita(isi.sampai)} WITA`]]} />
                    {f && <span className="fi-btnrow fi-btnrow--teks"><Button onClick={() => void unduh(k, f.nama)}>Unduh berkas</Button></span>}
                    <span role="status" className="fi-small">{kabar}</span>
                </div>
            </Section>
            {isi.halaman > 0 && <div className="grid gap-3">{Array.from({ length: isi.halaman }, (_, i) => <Halaman key={i} k={k} n={i + 1} dari={isi.halaman} />)}</div>}
            {isi.setuju ? <MessageStrip tone="pos" title={`Disetujui atas nama ${isi.setuju.nama}${isi.setuju.jabatan ? `, ${isi.setuju.jabatan}` : ""}.`}>{waktuWita(isi.setuju.pada)} WITA</MessageStrip> : isi.minta && <Persetujuan k={k} onJadi={() => void muat(k)} />}
        </>
    );
}
