/*
 * Tujuan: Keluhan toko saat kunjungan (owner Q1080): Sales melihat keluhan toko ini sampai tahap mana, menanyakan ke toko apakah sudah beres, dan mencatat keluhan baru.
 * Caller: ./Kunjungan.tsx (di bawah langkah kunjungan). Dependensi: GET|POST /api/keluhan, ./FotoBukti, keluhan/bersama, ../../lapangan.
 * Main Functions: KeluhanToko. Side Effects: HTTP. Butuh sinyal (tidak diantrekan) dan tidak pernah menahan langkah kunjungan.
 */
"use client";

import { useCallback, useState } from "react";
import { MessageSquareWarning } from "lucide-react";
import { Button, MessageStrip } from "@/components/fiori/core";
import { FormField, useLoad } from "@/components/fiori/interactive";
import { LencanaKeluhan, PilihJenis, PilihNota, URL_KELUHAN } from "@/app/(dashboard)/keluhan/bersama";
import { HASIL_KELUHAN, JENIS_KELUHAN, TEKS_MAKS, TEKS_MIN, uraiKeluhan, type JenisKeluhan } from "@/lib/keluhan/aturan";
import type { KeluhanToko as Baris, Transaksi } from "@/lib/keluhan/db";
import { waktuWita } from "@/lib/tampil";
import { bacaFk, kirimFk } from "../../lapangan";
import FotoBukti from "./FotoBukti";

type Kunci = { salesCode: string; custCode: string; principle: string; date: string };
type Isian = { id: string; jenis: JenisKeluhan | ""; uraian: string; notaUsulan: string; fotoUrl: string };
const BARIS = { borderTop: "1px solid var(--line)", paddingTop: 8 };

export function KeluhanToko({ kunci, salesName, custName, terkunci }: { kunci: Kunci; salesName: string; custName: string; terkunci?: string }) {
    const { salesCode, custCode, principle, date } = kunci;
    const [load, ulang] = useLoad(useCallback(() => bacaFk<{ rows: Baris[]; transaksi: Transaksi[] }>(`${URL_KELUHAN}?${new URLSearchParams({ salesCode, custCode, principle, date })}`, (d) => ({ rows: d.rows, transaksi: d.transaksi }) as { rows: Baris[]; transaksi: Transaksi[] }), [salesCode, custCode, principle, date]));
    const [x, setX] = useState<Isian | null>(null), [jawab, setJawab] = useState<{ id: string; isi: string } | null>(null), [galat, setGalat] = useState(""), [kabar, setKabar] = useState(""), [sibuk, setSibuk] = useState(false);
    const set = (p: Partial<Isian>) => { setGalat(""); setX((v) => v && { ...v, ...p }); }, d = load.data;
    if (!d) return load.status !== "galat" ? null : (
        <section className="fi-panel grid gap-2" aria-labelledby="judul-keluhan">
            <h2 className="fi-title-3" id="judul-keluhan">Keluhan toko ini</h2>
            <p className="fi-small" style={{ margin: 0 }}>Belum bisa dibaca. Mencatat keluhan butuh sinyal; langkah kunjungan tetap bisa dilanjutkan.</p>
            <div><Button onClick={ulang}>Baca keluhan lagi</Button></div>
        </section>);
    async function kirim(body: Record<string, unknown>, ulangAman: boolean, sesudah: (h: Record<string, unknown>) => void) {
        setSibuk(true); setGalat(""); setKabar("");
        try { sesudah(await kirimFk(URL_KELUHAN, { ...body, kunjungan: kunci }, { ulangAman })); ulang(); }
        catch (e) { setGalat(e instanceof Error ? e.message : "Keluhan belum tersimpan."); }
        finally { setSibuk(false); }
    }
    function simpan() {
        const cek = uraiKeluhan({ ...x, sumber: "kunjungan" });
        if ("error" in cek) return setGalat(cek.error);
        void kirim({ baru: cek.isi }, true, (h) => { setX(null); setKabar(`${String(h.nomor)} tersimpan dan diteruskan ke bagian yang menangani.`); });
    }
    const balas = (k: Baris, beres: boolean) => void kirim({ id: k.id, aksi: "konfirmasi", isi: jawab!.isi, beres }, false, () => { setJawab(null); setKabar(`${k.nomor}: ${beres ? "selesai" : "diperiksa lagi"}.`); });
    const pendek = (jawab?.isi.trim().length ?? 0) < TEKS_MIN ? `Tulis jawaban tokonya, minimal ${TEKS_MIN} huruf` : undefined;
    return (
        <section className="fi-panel grid gap-3" aria-labelledby="judul-keluhan">
            <h2 className="fi-title-3" id="judul-keluhan">Keluhan toko ini</h2>
            {d.rows.map((k) => (
                <div key={k.id} className="grid gap-2" style={BARIS}>
                    <span className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0"><b>{JENIS_KELUHAN[k.jenis].label}</b><span className="fi-codes">{k.nomor}, {waktuWita(k.dibuatPada)}</span></span><LencanaKeluhan s={k.status} /></span>
                    <span className="fi-small" style={{ overflowWrap: "anywhere" }}>{k.uraian}</span>
                    {k.hasil && <span className="fi-small" style={{ overflowWrap: "anywhere" }}>{HASIL_KELUHAN[k.hasil]}: {k.pelaksanaan || k.keputusan}</span>}
                    {k.bisaJawab && !terkunci && (jawab?.id !== k.id ? <div><Button onClick={() => { setGalat(""); setJawab({ id: k.id, isi: "" }); }}>Catat jawaban toko</Button></div> : (
                        <div className="grid gap-2">
                            <FormField label="Apa jawaban toko?" required>{(a) => <textarea {...a} className="fi-input" rows={2} maxLength={TEKS_MAKS} value={jawab.isi} onChange={(e) => setJawab({ id: k.id, isi: e.target.value })} />}</FormField>
                            <div className="flex flex-wrap gap-2">
                                <Button variant="primary" busy={sibuk} disabled={Boolean(pendek)} disabledReason={pendek} onClick={() => balas(k, true)}>Sudah beres</Button>
                                <Button disabled={sibuk || Boolean(pendek)} disabledReason={pendek} onClick={() => balas(k, false)}>Belum beres</Button>
                                <Button variant="tertiary" disabled={sibuk} onClick={() => setJawab(null)}>Batal</Button>
                            </div>
                        </div>))}
                </div>))}
            {!x ? <div><Button icon={<MessageSquareWarning className="fi-icon" aria-hidden />} disabled={Boolean(terkunci)} disabledReason={terkunci} onClick={() => { setKabar(""); setX({ id: crypto.randomUUID(), jenis: "", uraian: "", notaUsulan: "", fotoUrl: "" }); }}>Catat keluhan</Button></div> : (
                <div className="grid gap-3" style={d.rows.length ? BARIS : undefined}>
                    <PilihJenis nilai={x.jenis} ubah={(jenis) => set({ jenis })} />
                    <FormField label="Isi keluhan" required help="Tulis barang, jumlah, dan apa yang diminta toko.">{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={TEKS_MAKS} value={x.uraian} onChange={(e) => set({ uraian: e.target.value })} />}</FormField>
                    <PilihNota label="Nota yang disebut toko" bantuan="Boleh kosong." transaksi={d.transaksi} nilai={x.notaUsulan} ubah={(notaUsulan) => set({ notaUsulan })} kosong="Tidak disebut" />
                    <FotoBukti label="Ambil foto (boleh kosong)" judulGagal="Foto keluhan belum terkirim." akibat="Keluhan belum tersimpan." existingUrl={x.fotoUrl || null} salesName={salesName} custName={custName} onPersist={async (fotoUrl) => set({ fotoUrl })} kecil />
                    <div className="flex flex-wrap gap-2"><Button variant="primary" busy={sibuk} onClick={simpan}>Simpan keluhan</Button><Button variant="tertiary" disabled={sibuk} onClick={() => { setX(null); setGalat(""); }}>Batal</Button></div>
                </div>)}
            {galat && <MessageStrip tone="neg" title="Belum tersimpan.">{galat}</MessageStrip>}
            {kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
        </section>
    );
}
