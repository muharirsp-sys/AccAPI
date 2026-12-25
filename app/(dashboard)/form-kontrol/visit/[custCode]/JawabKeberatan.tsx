/*
 * Tujuan: Bantuan menjawab keberatan toko saat kunjungan (owner Q61): yang ditanyakan dulu, data toko ini, barang yang masuk akal ditawarkan, materi yang sudah disahkan, dan draf pesan penawaran.
 * Caller: ./Kunjungan.tsx (di bawah langkah Stok sampai Check-out). Dependensi: GET /api/form-kontrol/keberatan, lib/keberatan/aturan, ../../SuperAi, ../../lapangan.
 * Main Functions: JawabKeberatan. Side Effects: HTTP baca; papan klip atau menu Bagikan ponsel saat ditekan. Tidak menyimpan apa pun dan tidak pernah menahan langkah kunjungan.
 */
"use client";

import { useCallback, useMemo, useState } from "react";
import { Button, MessageStrip } from "@/components/fiori/core";
import { FormField, useLoad } from "@/components/fiori/interactive";
import { teksJumlah, type BarangStok, type ProgramStok } from "@/lib/form-kontrol/saran-stok";
import { KEBERATAN, KODE_KEBERATAN, PESAN_MAKS, buatPesan, dariAlasan, susunJawaban, type KodeKeberatan, type Materi } from "@/lib/keberatan/aturan";
import type { PromoToko } from "@/lib/program-toko/aturan";
import { rupiah } from "@/lib/promo-ui";
import { bacaFk } from "../../lapangan";
import { SuperAi } from "../../SuperAi";

type Kunci = { salesCode: string; custCode: string; principle: string; date: string };
type Stok = { barang: readonly BarangStok[]; program: readonly ProgramStok[]; berikutnya: { hari: number } };
/** `stok` null = riwayat barangnya belum terbaca, bukan berarti toko belum pernah membeli. */
type Isi = { kunci: Kunci; salesName: string; custName: string; stok: Stok | null; angka: Record<string, number | null>; promo: PromoToko[] | null; /** Isian stok di layar sama dengan yang tersimpan; SuPer AI hanya membaca yang tersimpan. */ stokTersimpan: boolean };

/** `alasan` = alasan tidak order yang sedang dipilih: keberatan yang sama langsung terbuka. */
export function JawabKeberatan({ alasan, ...p }: Isi & { alasan: string }) {
    const { salesCode, principle, date } = p.kunci, [pilih, setPilih] = useState<KodeKeberatan | "" | null>(null), kode = pilih ?? dariAlasan(alasan) ?? "";
    const [load, ulang] = useLoad(useCallback(() => bacaFk<Materi[]>(`/api/form-kontrol/keberatan?${new URLSearchParams({ salesCode, principle, date })}`, (d) => d.rows as Materi[]), [salesCode, principle, date]), { pertahankan: true });
    return (
        <section className="fi-panel grid gap-3" aria-labelledby="judul-keberatan">
            <h2 className="fi-title-3" id="judul-keberatan">Toko keberatan?</h2>
            <FormField label="Yang dikatakan toko">{(a) => <select {...a} className="fi-input" value={kode} onChange={(e) => setPilih(e.target.value as KodeKeberatan | "")}><option value="">Pilih bila toko ragu</option>{KODE_KEBERATAN.map((k) => <option key={k} value={k}>{KEBERATAN[k].label}</option>)}</select>}</FormField>
            {kode && <Jawaban key={kode} kode={kode} {...p} materi={load.data ?? null} gagal={load.status === "galat"} onUlang={ulang} />}
        </section>
    );
}

function Jawaban({ kode, kunci, salesName, custName, stok, angka, promo, stokTersimpan, materi, gagal, onUlang }: Isi & { kode: KodeKeberatan; materi: Materi[] | null; gagal: boolean; onUlang: () => void }) {
    const j = useMemo(() => susunJawaban(kode, { barang: stok?.barang ?? [], stok: angka, jarak: stok?.berikutnya.hari ?? 0, program: stok?.program ?? [], promo }), [kode, stok, angka, promo]);
    const barang = stok?.barang ?? [], cocok = materi?.filter((m) => m.keberatan.includes(kode)) ?? [], tawar = j.tawaran && barang.filter((b) => (j.tawaran!.jumlah[b.kode] ?? 0) > 0);
    const [draf, setDraf] = useState<{ asal: string; isi: string } | null>(null), [kabar, setKabar] = useState(""), pesan = draf?.isi ?? null;
    const asal = buatPesan({ salesName, custName, barang, tawaran: j.tawaran, promo }), susun = () => { setKabar(""); setDraf({ asal, isi: asal }); };
    async function kirimkan() {
        setKabar("");
        try {
            if (typeof navigator.share === "function") { await navigator.share({ text: pesan! }); return; }
            await navigator.clipboard.writeText(pesan!); setKabar("Pesan disalin. Tempel di WhatsApp toko.");
        } catch (e) { if (!(e instanceof DOMException && e.name === "AbortError")) setKabar("Belum bisa dibagikan. Tekan lama teksnya lalu salin."); }
    }
    return (
        <div className="grid gap-3">
            <div><h3 className="fi-label" style={{ margin: 0 }}>Tanyakan dulu</h3><p style={{ margin: 0 }}>{KEBERATAN[kode].tanya}</p></div>
            {stok ? j.data.length > 0 && <div><h3 className="fi-label" style={{ margin: 0 }}>Data toko ini</h3><ul className="fi-titik">{j.data.map((x) => <li key={x}>{x}</li>)}</ul></div>
                : <p className="fi-small fi-muted" style={{ margin: 0 }}>Riwayat barang toko ini belum terbaca, jadi saran jumlahnya belum ada.</p>}
            {j.tawaran && tawar && (
                <div>
                    <h3 className="fi-label" style={{ margin: 0 }}>Yang bisa ditawarkan</h3><p className="fi-small fi-muted" style={{ margin: 0 }}>{j.tawaran.alasan}</p>
                    <ul aria-label="Barang yang bisa ditawarkan" style={{ listStyle: "none", margin: 0, padding: 0 }}>{tawar.map((b) => (
                        <li key={b.kode} className="flex justify-between gap-3" style={{ borderTop: "1px solid var(--line)", padding: "8px 0" }}><span className="fi-small min-w-0" style={{ overflowWrap: "anywhere" }}>{b.nama}</span><b className="fi-small fi-tnum" style={{ whiteSpace: "nowrap" }}>{teksJumlah(j.tawaran!.jumlah[b.kode], b.satuan)}</b></li>))}</ul>
                    <p className="fi-small" style={{ margin: 0 }}>{j.tawaran.tanpaHarga > 0 ? `${j.tawaran.tanpaHarga} barang belum ada harga, jadi totalnya belum bisa disebut.` : <>Perkiraan total <b className="fi-tnum">{rupiah(j.tawaran.nilai)}</b>.</>}</p>
                </div>
            )}
            <div className="grid gap-2">
                <h3 className="fi-label" style={{ margin: 0 }}>Jawaban resmi</h3>
                {cocok.map((m) => <div key={m.id} style={{ borderTop: "1px solid var(--line)", paddingTop: 8 }}><b>{m.judul}</b><p style={{ margin: 0, whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{m.isi}</p><p className="fi-small fi-muted" style={{ margin: 0 }}>Sumber: {m.sumber}</p></div>)}
                {cocok.length === 0 && <p className="fi-small" style={{ margin: 0 }}>{materi ? "Belum ada materi resmi untuk keberatan ini. Pakai data di atas dan jangan menambah janji sendiri." : gagal ? "Belum bisa dibaca. Jangan menambah janji sendiri." : "Memuat."}</p>}
                {gagal && !materi && <div><Button onClick={onUlang}>Baca lagi</Button></div>}
            </div>
            {/* Jawaban soal promo hanya boleh dari Aturan Promo di atas, jadi tidak disusun AI. */}
            {kode !== "promo_lain" && stokTersimpan && <SuperAi label="Susun cara bicara dengan SuPer AI" minta={{ jenis: "keberatan", keberatan: kode, ...kunci }} />}
            {draf && draf.asal !== asal && <MessageStrip tone="warn" title="Hitungannya sudah berubah.">Pesan di bawah masih memakai jumlah yang lama.{" "}<Button variant="tertiary" onClick={susun}>Susun ulang pesan</Button></MessageStrip>}
            {pesan === null ? <div><Button onClick={susun}>Buat pesan penawaran</Button></div> : <>
                <FormField label="Pesan untuk toko" help="Periksa dan ubah dulu. Pesan ini tidak terkirim sendiri.">{(a) => <textarea {...a} className="fi-input" rows={8} maxLength={PESAN_MAKS} value={pesan} onChange={(e) => { setKabar(""); setDraf({ asal: draf!.asal, isi: e.target.value }); }} />}</FormField>
                <div className="fi-btnrow"><Button variant="primary" disabled={!pesan.trim()} disabledReason="Pesannya masih kosong" onClick={() => void kirimkan()}>Bagikan pesan</Button><Button onClick={() => setDraf(null)}>Tutup pesan</Button></div>
            </>}
            <div aria-live="polite">{kabar && <MessageStrip tone="info">{kabar}</MessageStrip>}</div>
        </div>
    );
}
