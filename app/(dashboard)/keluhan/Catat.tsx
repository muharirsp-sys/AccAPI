/*
 * Tujuan: Mencatat keluhan dari kantor (telepon, pesan, atau toko yang datang): cari toko, jenis, isi, nota yang disebut, dan foto. Keluhan saat kunjungan dicatat Sales di layar kunjungannya.
 * Caller: ./Keluhan (`?baru=1`). Dependensi: GET/POST /api/keluhan, POST /api/keluhan/foto, ./bersama, lib/image/compress. Main Functions: Catat (default). Side Effects: HTTP.
 */
"use client";

import { useEffect, useState } from "react";
import { Button, EmptyState, ListItem, MessageStrip, Section } from "@/components/fiori/core";
import { FormField, useUnsavedGuard, type Load } from "@/components/fiori/interactive";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { kecilkanFoto } from "@/lib/image/compress";
import { SUMBER_KELUHAN, TEKS_MAKS, uraiKeluhan, type JenisKeluhan } from "@/lib/keluhan/aturan";
import type { Toko } from "@/lib/form-kontrol/toko-kunjungan";
import type { Transaksi } from "@/lib/keluhan/db";
import type { HasilCari } from "@/lib/pelanggan/db";
import { PilihJenis, PilihNota, URL_KELUHAN } from "./bersama";

const UL = { listStyle: "none", padding: 0, margin: 0 } as const;
type TokoDipilih = { toko: Toko; transaksi: Transaksi[] };

function PilihToko({ onPilih }: { onPilih: (t: TokoDipilih) => void }) {
    const [teks, setTeks] = useState(""), [hasil, setHasil] = useState<{ q: string; load: Load<HasilCari[]> } | null>(null), [galat, setGalat] = useState(""), q = teks.trim(), siap = q.length >= 3;
    useEffect(() => {
        if (!siap) return;
        let hidup = true;
        const t = setTimeout(() => void baca(`${URL_KELUHAN}?cari=${encodeURIComponent(q)}`, (j) => j.rows as HasilCari[], "Pencarian gagal.").then((load) => { if (hidup) setHasil({ q, load }); }), 300);
        return () => { hidup = false; clearTimeout(t); };
    }, [q, siap]);
    const h = siap && hasil?.q === q ? hasil.load : null;
    async function pilih(no: string) {
        setGalat("");
        const r = await baca(`${URL_KELUHAN}?toko=${encodeURIComponent(no)}`, (j) => j as unknown as TokoDipilih, "Toko gagal dibuka.");
        if (r.data) onPilih(r.data); else setGalat(r.error ?? "Toko gagal dibuka.");
    }
    return (
        <>
            <FormField label="Toko yang mengeluh" required help="Ketik sedikitnya tiga huruf nama atau kodenya.">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" maxLength={80} value={teks} onChange={(e) => setTeks(e.target.value)} />}</FormField>
            <div role="status" className="fi-small">{!siap ? "" : !h ? "Mencari…" : h.status === "galat" ? h.error : ""}</div>
            {galat && <MessageStrip tone="neg">{galat}</MessageStrip>}
            {h?.data && (h.data.length === 0 ? <EmptyState title="Tidak ada toko yang cocok" message="Yang dicari hanya toko aktif di divisi yang boleh Anda lihat." />
                : <ul aria-label="Hasil pencarian toko" style={UL}>{h.data.map((r) => <li key={r.no}><ListItem onClick={() => void pilih(r.no)} nama={r.nama} title={`${r.no}${r.alamat ? `, ${r.alamat}` : ""}`} meta={r.divisi.join(", ")} /></li>)}</ul>)}
        </>
    );
}

export default function Catat({ onSelesai }: { onSelesai: (id: string, nomor: string) => void }) {
    const [dipilih, setDipilih] = useState<TokoDipilih | null>(null), [id] = useState(() => crypto.randomUUID()), [jenis, setJenis] = useState<JenisKeluhan | "">(""), [sumber, setSumber] = useState(""), [uraian, setUraian] = useState(""), [nota, setNota] = useState("");
    const [foto, setFoto] = useState<{ file: File; url: string } | null>(null), [sibuk, setSibuk] = useState(false), [galat, setGalat] = useState("");
    useUnsavedGuard(uraian.trim() !== "");
    async function simpan() {
        const cek = uraiKeluhan({ id, jenis, sumber, uraian, notaUsulan: nota, fotoUrl: foto?.url ?? "" });
        if ("error" in cek) return setGalat(cek.error);
        setSibuk(true); setGalat("");
        try {
            let { fotoUrl } = cek.isi;
            if (foto && !foto.url) {
                const fd = new FormData(); fd.append("file", new File([await kecilkanFoto(foto.file)], "keluhan.jpg", { type: "image/jpeg" }));
                const r = await fetch(`${URL_KELUHAN}/foto`, { method: "POST", body: fd }).catch(() => null), j = await r?.json().catch(() => null) as { url?: string; error?: string } | null | undefined;
                if (!r?.ok || !j?.url) throw new Error(j?.error ?? "Foto belum terkirim. Coba lagi.");
                fotoUrl = j.url; setFoto({ ...foto, url: j.url });
            }
            const h = await kirim(URL_KELUHAN, { baru: { ...cek.isi, fotoUrl }, no: dipilih!.toko.no });
            onSelesai(id, String(h.nomor));
        } catch (e) { setGalat(e instanceof Error ? e.message : "Keluhan belum tersimpan."); setSibuk(false); }
    }
    return (
        <Section title="Catat keluhan" subtitle={dipilih ? `${dipilih.toko.nama}, ${dipilih.toko.divisi}` : "Pilih tokonya dulu"}>
            <div className="fi-sect-in grid gap-3" onChange={() => setGalat("")}>
                {!dipilih ? <PilihToko onPilih={setDipilih} /> : <>
                    <div className="fi-btnrow" style={{ justifyContent: "space-between" }}><span style={{ overflowWrap: "anywhere" }}><b>{dipilih.toko.nama}</b><span className="fi-codes">{dipilih.toko.no}, {dipilih.toko.divisi}</span></span>
                        <Button variant="tertiary" disabled={sibuk} onClick={() => { setDipilih(null); setNota(""); }}>Ganti toko</Button></div>
                    <PilihJenis nilai={jenis} ubah={setJenis} />
                    <FormField label="Diterima lewat" required>{(a) => <select {...a} className="fi-input" value={sumber} onChange={(e) => setSumber(e.target.value)}><option value="">Pilih</option>{Object.entries(SUMBER_KELUHAN).filter(([k]) => k !== "kunjungan").map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</FormField>
                    <FormField label="Isi keluhan" required help="Tulis barang, jumlah, dan apa yang diminta toko.">{(a) => <textarea {...a} className="fi-input" rows={4} maxLength={TEKS_MAKS} value={uraian} onChange={(e) => setUraian(e.target.value)} />}</FormField>
                    <PilihNota label="Nota yang disebut toko" bantuan="Boleh kosong. Penanggung jawabnya yang memastikan." transaksi={dipilih.transaksi} nilai={nota} ubah={setNota} kosong="Tidak disebut" />
                    <FormField label="Foto dari toko" help="Boleh kosong.">{(a) => <input {...a} type="file" accept="image/*" className="fi-input" onChange={(e) => { const f = e.target.files?.[0]; setFoto(f ? { file: f, url: "" } : null); }} />}</FormField>
                    <div className="fi-btnrow"><Button variant="primary" busy={sibuk} onClick={() => void simpan()}>Simpan keluhan</Button></div>
                </>}
                {galat && <MessageStrip tone="neg" title="Belum tersimpan.">{galat}</MessageStrip>}
            </div>
        </Section>
    );
}
