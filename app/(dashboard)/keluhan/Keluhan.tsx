/*
 * Tujuan: Daftar dan rincian keluhan pelanggan (owner Q1080, Q777): siapa yang menangani, transaksi yang dipastikan, keputusan, pelaksanaan, jawaban toko, dan riwayatnya.
 *   Keluhan selesai hanya sesudah tokonya menyatakan beres, dicatat orang selain yang melaksanakan.
 * Caller: ./page.tsx. Dependensi: GET|POST /api/keluhan, POST /api/kasus (ambil), ./Catat, ./bersama, components/fiori.
 * Main Functions: Keluhan (default), Rincian, DialogAksi. Side Effects: HTTP. Tombol mengikuti `aksi` dari server; server memeriksa ulang.
 */
"use client";

import { useCallback, useState, type ReactNode } from "react";
import Link from "next/link";
import { Button, EmptyState, ErrorState, FlexibleColumnLayout, KeyValues, ListItem, MessageStrip, Section, Skeleton } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { DIVISI } from "@/lib/kasus/aturan";
import { AKSI_KELUHAN, DOKUMEN_KELUHAN, HASIL_KELUHAN, JENIS_KELUHAN, STATUS_KELUHAN, SUMBER_KELUHAN, TEKS_MAKS, TEKS_MIN, type AksiKeluhan, type StatusKeluhan } from "@/lib/keluhan/aturan";
import type { BarisKeluhan, RincianKeluhan } from "@/lib/keluhan/db";
import { waktuWita } from "@/lib/tampil";
import Catat from "./Catat";
import { LencanaKeluhan, PilihNota, URL_KELUHAN } from "./bersama";

const SARING = { saya: "Perlu tindakan saya", terbuka: "Semua yang belum selesai", selesai: "Sudah ditutup" } as const;
type Saring = keyof typeof SARING;
type Daftar = { rows: BarisKeluhan[]; bisaCatat: boolean };
const UL = { listStyle: "none", padding: 0, margin: 0 } as const;
const UNTUK = { jawab: "Tanyakan ke toko", kerja: "Anda yang menangani", ambil: "Antrean bagian Anda" } as const;
const JEJAK: Record<string, string> = { dibuat: "Dicatat", pastikan: "Transaksi dipastikan", putuskan: "Diputuskan", laksanakan: "Dilaksanakan", beres: "Toko menyatakan beres", belum_beres: "Toko menyatakan belum beres", batalkan: "Dibatalkan", catatan: "Catatan" };
/** Tombol yang menggerakkan keluhan di tiap status tampil paling menonjol. */
const UTAMA: Partial<Record<StatusKeluhan, AksiKeluhan>> = { diterima: "putuskan", diputuskan: "laksanakan", dilaksanakan: "konfirmasi" };

export default function Keluhan({ idAwal, baruAwal }: { idAwal: string | null; baruAwal: boolean }) {
    const [saring, setSaring] = useState<Saring | null>(idAwal ? "terbuka" : null), selesai = saring === "selesai";
    const [load, ulang] = useLoad(useCallback(() => baca(`${URL_KELUHAN}${selesai ? "?selesai=1" : ""}`, (j) => j as unknown as Daftar, "Daftar keluhan gagal dimuat."), [selesai]));
    const [pilih, setPilih] = useState(idAwal), [baru, setBaru] = useState(baruAwal), [kabar, setKabar] = useState(""), [putaran, setPutaran] = useState(0);
    const d = load.data, pakai: Saring = saring ?? (d && !d.rows.some((k) => k.untuk) ? "terbuka" : "saya"), rows = d?.rows.filter((k) => pakai !== "saya" || k.untuk) ?? [];
    const alamat = (id: string | null, b = false) => { setPilih(id); setBaru(b); window.history.replaceState(null, "", b ? "/keluhan?baru=1" : id ? `/keluhan?id=${id}` : "/keluhan"); };
    const berubah = (teks: string) => { setKabar(teks); setPutaran((n) => n + 1); ulang(); };
    const kepala = (
        <header className="fi-page-head">
            <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Operasional Sales</span></li><li><span aria-current="page">Keluhan Pelanggan</span></li></ol></nav>
            <div className="fi-page-bar"><h1>Keluhan Pelanggan</h1>{(d?.bisaCatat || baru) && <Button variant={baru ? "secondary" : "primary"} onClick={() => alamat(null, !baru)}>{baru ? "Kembali ke daftar" : "Catat keluhan"}</Button>}</div>
            <p>{baru ? "Untuk keluhan yang masuk lewat telepon, pesan, atau toko yang datang ke kantor." : "Keluhan selesai sesudah toko menyatakan masalahnya beres. Retur, faktur, dan stok tetap diubah lewat halamannya masing-masing."}</p>
            {!baru && <FormField label="Tampilkan">{(a) => <select {...a} className="fi-input" value={pakai} onChange={(e) => { setSaring(e.target.value as Saring); alamat(null); }}>{Object.entries(SARING).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>}</FormField>}
        </header>
    );
    const strip = kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>;
    if (baru) return <div className="fi-page">{kepala}<Catat onSelesai={(id, nomor) => { setSaring("terbuka"); alamat(id); berubah(`${nomor} tersimpan dan diteruskan ke bagian yang menangani.`); }} /></div>;
    if (!d) return <div className="fi-page">{kepala}{load.status === "galat" ? <ErrorState title="Daftar keluhan belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={6} label="Memuat keluhan" />}</div>;
    const daftar = (
        <Section title="Daftar keluhan" subtitle={`${rows.length} keluhan${selesai ? " terakhir" : ""}`}>
            {rows.length === 0 ? <EmptyState title={pakai === "saya" ? "Tidak ada yang menunggu Anda" : selesai ? "Belum ada keluhan yang ditutup" : "Tidak ada keluhan yang belum selesai"} message={pakai === "terbuka" ? "Sales mencatat keluhan dari layar kunjungan, kantor dari tombol Catat keluhan." : undefined} />
                : <ul aria-label="Daftar keluhan" style={UL}>{rows.map((x) => (
                    <li key={x.id}><ListItem current={x.id === pilih} onClick={() => alamat(x.id)} doc={x.nomor} title={`${JENIS_KELUHAN[x.jenis].label}: ${x.toko}`} badge={<LencanaKeluhan s={x.status} />}
                        meta={[x.divisi, x.untuk ? UNTUK[x.untuk] : x.pic ?? (x.bagian && DIVISI[x.bagian]), x.tenggat && `batas waktu ${waktuWita(x.tenggat)}`].filter(Boolean).join(", ")} /></li>))}</ul>}
        </Section>
    );
    return (
        <div className="fi-page">
            {kepala}{strip}
            {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
            <FlexibleColumnLayout list={daftar} detail={pilih ? <Rincian key={pilih} id={pilih} putaran={putaran} onBerubah={berubah} /> : <EmptyState title="Pilih keluhan di daftar" message="Isi keluhan, keputusan, dan riwayatnya tampil di sini." />}
                detailOpen={pilih !== null} onBack={() => alamat(null)} listLabel="Daftar keluhan" detailLabel="Rincian keluhan" />
        </div>
    );
}

function Rincian({ id, putaran, onBerubah }: { id: string; putaran: number; onBerubah: (teks: string) => void }) {
    const [load, ulang] = useLoad(useCallback(() => { void putaran; return baca(`${URL_KELUHAN}?id=${id}`, (j) => j as unknown as RincianKeluhan, "Rincian keluhan gagal dimuat."); }, [id, putaran]), { pertahankan: true });
    const [aksi, setAksi] = useState<AksiKeluhan | null>(null), [ambil, setAmbil] = useState<{ sibuk?: boolean; galat?: string }>({}), r = load.data;
    if (!r) return <div className="px-3">{load.status === "galat" ? <ErrorState title="Keluhan belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={6} label="Memuat rincian keluhan" />}</div>;
    const k = r.keluhan, buka = k.ditutupPada === null, utama = k.status === "diterima" && k.dokumenJenis === null ? "pastikan" : UTAMA[k.status];
    const siapa = (nama: string | null, pada: string | null) => <span className="fi-small fi-muted" style={{ display: "block" }}>{[nama, pada && waktuWita(pada)].filter(Boolean).join(", ")}</span>;
    async function kerjakan() {
        setAmbil({ sibuk: true });
        try { await kirim("/api/kasus", { id: k.kasusId, aksi: "ambil" }); setAmbil({}); onBerubah(`${k.nomor}: Anda sekarang penanggung jawabnya.`); }
        catch (e) { setAmbil({ galat: e instanceof Error ? e.message : "Belum tersimpan." }); }
    }
    const nilai: [string, ReactNode][] = [
        ["Transaksi", k.dokumenJenis === null ? <>Belum dipastikan{k.notaUsulan && <span className="fi-small fi-muted" style={{ display: "block" }}>Disebut pencatat: {k.notaUsulan}</span>}</> : k.dokumenNo ? `${DOKUMEN_KELUHAN[k.dokumenJenis]} ${k.dokumenNo}` : DOKUMEN_KELUHAN.tanpa],
        ...(k.hasil ? [["Keputusan", <>{HASIL_KELUHAN[k.hasil]}. {k.keputusan}{siapa(k.diputusNama, k.diputusPada)}</>] as [string, ReactNode]] : []),
        ...(k.pelaksanaan ? [["Pelaksanaan", <>{k.pelaksanaan}{siapa(k.dilaksanakanNama, k.dilaksanakanPada)}</>] as [string, ReactNode]] : []),
        ...(k.jawabanToko ? [["Jawaban toko", <>{k.jawabanToko}{siapa(k.dijawabNama, k.ditutupPada)}</>] as [string, ReactNode]] : []),
    ];
    return (
        <div className="grid gap-3 pb-4">
            <header className="fi-oph">
                <div className="fi-oph-title"><h2 style={{ font: "var(--fs-title-1)", overflowWrap: "anywhere" }}>{JENIS_KELUHAN[k.jenis].label}: {k.toko}</h2><LencanaKeluhan s={k.status} /></div>
                <dl className="fi-attrs">
                    <div><dt>Nomor</dt><dd>{k.nomor}{k.putaran > 1 ? `, diperiksa ${k.putaran} kali` : ""}</dd></div>
                    <div><dt>Toko</dt><dd>{k.customerNo}, {k.divisi}</dd></div>
                    <div><dt>Penanggung jawab</dt><dd>{k.pic ? `${k.pic}${k.bagian ? `, ${DIVISI[k.bagian]}` : ""}` : k.bagian ? `Antrean ${DIVISI[k.bagian]}` : "Sedang diteruskan"}</dd></div>
                    <div><dt>Dicatat</dt><dd>{k.pelaporNama}, {waktuWita(k.dibuatPada)}, {SUMBER_KELUHAN[k.sumber].toLowerCase()}</dd></div>
                    {k.tenggat && <div><dt>Batas waktu</dt><dd>{waktuWita(k.tenggat)}</dd></div>}
                </dl>
            </header>
            <div className="grid gap-3 px-3">
                {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
                <Section id="isi" title="Isi keluhan">
                    <div className="fi-sect-in grid gap-3">
                        <p style={{ margin: 0, overflowWrap: "anywhere" }}>{k.uraian}</p>
                        {k.adaFoto && <a href={`${URL_KELUHAN}/foto?id=${k.id}`} target="_blank" rel="noopener noreferrer">Lihat foto</a>}
                        <KeyValues items={nilai} />
                    </div>
                </Section>
                <Section id="tindakan" title="Tindakan" subtitle={buka ? STATUS_KELUHAN[k.status].label : undefined}>
                    <div className="fi-sect-in grid gap-2">
                        {k.status === "dilaksanakan" && <p style={{ margin: 0 }}>{r.aksi.includes("konfirmasi") ? "Tanyakan ke toko apakah masalahnya sudah beres, lalu catat jawabannya." : "Jawaban toko dicatat orang lain, misalnya Sales yang mencatat keluhan ini."}</p>}
                        <div className="fi-btnrow">
                            {k.bisaAmbil && <Button variant="primary" busy={ambil.sibuk} onClick={() => void kerjakan()}>Kerjakan</Button>}
                            {[...r.aksi].sort((a, b) => Number(b === utama) - Number(a === utama)).map((a) => <Button key={a} variant={a === utama && !k.bisaAmbil ? "primary" : "secondary"} onClick={() => setAksi(a)}>{a === "pastikan" && k.dokumenJenis ? "Ganti transaksinya" : AKSI_KELUHAN[a]}…</Button>)}
                        </div>
                        {ambil.galat && <p className="fi-msg" role="alert">{ambil.galat}</p>}
                        {k.kasusId !== null && (k.milikSaya || k.bisaAmbil) && buka && <p className="fi-small" style={{ margin: 0 }}><Link href={`/kasus?id=${k.kasusId}`} prefetch={false}>Buka {k.kasusNomor}</Link> untuk meminta bantuan bagian lain, menyerahkan, atau menandai menunggu.</p>}
                    </div>
                </Section>
                <Section id="riwayat" title="Riwayat">
                    <div className="fi-sect-in"><ul className="fi-berkas" aria-label="Riwayat keluhan">{r.riwayat.map((x) => <li key={x.id} className="fi-small" style={{ overflowWrap: "anywhere" }}><span><b>{JEJAK[x.aksi] ?? x.aksi}</b>, {x.nama}, {waktuWita(x.pada)}{x.isi ? `. ${x.isi}` : ""}</span></li>)}</ul></div>
                </Section>
            </div>
            {aksi && <DialogAksi r={r} aksi={aksi} onTutup={() => setAksi(null)} onSelesai={onBerubah} />}
        </div>
    );
}

const ISIAN: Record<AksiKeluhan, { label: string; bantuan?: string }> = {
    pastikan: { label: "Catatan (boleh kosong)" }, putuskan: { label: "Keputusan", bantuan: "Tulis apa yang akan dilakukan untuk toko, atau alasan tidak dipenuhi." },
    laksanakan: { label: "Yang sudah dilakukan", bantuan: "Sebut nomor dokumennya bila ada, misalnya faktur, retur, atau SRB." }, konfirmasi: { label: "Jawaban toko" }, batalkan: { label: "Alasan dibatalkan" }, catatan: { label: "Catatan" },
};
const AKIBAT: Partial<Record<AksiKeluhan, string>> = {
    putuskan: "Keputusan ini belum mengubah faktur, retur, atau stok", laksanakan: "Sesudah ini orang lain menanyakan ke toko apakah sudah beres", batalkan: "Keluhan ditutup tanpa penyelesaian", konfirmasi: "Bila belum beres, keluhan diperiksa lagi dari awal",
};
function DialogAksi({ r, aksi, onTutup, onSelesai }: { r: RincianKeluhan; aksi: AksiKeluhan; onTutup: () => void; onSelesai: (teks: string) => void }) {
    const k = r.keluhan, [isi, setIsi] = useState(""), [nota, setNota] = useState(k.dokumenNo || (r.transaksi.some((t) => t.nomor === k.notaUsulan) ? k.notaUsulan : "")), [tanpa, setTanpa] = useState(k.dokumenJenis === "tanpa"), [lain, setLain] = useState(""), [hasil, setHasil] = useState(""), [beres, setBeres] = useState("");
    const nomor = lain.trim() || nota, jenis = tanpa ? "tanpa" : r.transaksi.find((t) => t.nomor === nomor)?.jenis ?? (/^INV/i.test(nomor) ? "faktur" : "retur");
    const kurang = aksi === "pastikan" ? (tanpa || nomor ? undefined : "Pilih nota atau returnya") : aksi === "putuskan" && !hasil ? "Pilih hasilnya" : aksi === "konfirmasi" && !beres ? "Pilih jawaban tokonya" : isi.trim().length < TEKS_MIN ? `Tulis keterangannya, minimal ${TEKS_MIN} huruf` : undefined;
    async function jalan() {
        await kirim(URL_KELUHAN, { id: k.id, aksi, isi: isi.trim(), ...(aksi === "pastikan" ? { dokumenJenis: jenis, dokumenNo: tanpa ? "" : nomor } : {}), ...(aksi === "putuskan" ? { hasil } : {}), ...(aksi === "konfirmasi" ? { beres: beres === "ya" } : {}) });
        onTutup(); onSelesai(`${k.nomor}: ${(aksi === "konfirmasi" ? JEJAK[beres === "ya" ? "beres" : "belum_beres"] : JEJAK[aksi]).toLowerCase()}, tersimpan.`);
    }
    return (
        <ConfirmDialog open onClose={onTutup} title={`${AKSI_KELUHAN[aksi]}: ${k.nomor}`} confirmLabel={aksi === "batalkan" ? "Batalkan keluhan" : "Simpan"} tone={aksi === "batalkan" ? "negative" : undefined} onConfirm={jalan} confirmDisabled={kurang}
            facts={[["Keluhan", `${JENIS_KELUHAN[k.jenis].label}, ${k.toko}`], ...(AKIBAT[aksi] ? [["Akibat", AKIBAT[aksi]!] as [string, string]] : [])]}>
            {aksi === "pastikan" && <>
                <label className="fi-check"><input type="checkbox" checked={tanpa} onChange={(e) => setTanpa(e.target.checked)} /> {DOKUMEN_KELUHAN.tanpa}</label>
                {!tanpa && <>
                    <PilihNota label="Faktur atau retur toko ini" transaksi={r.transaksi} nilai={nota} ubah={(n) => { setNota(n); setLain(""); }} kosong="Pilih" bantuan={k.notaUsulan ? `Disebut pencatat: ${k.notaUsulan}` : "120 hari terakhir."} wajib />
                    <FormField label="Atau ketik nomornya" help="Untuk nota yang lebih lama.">{(a) => <input {...a} className="fi-input" maxLength={80} value={lain} onChange={(e) => setLain(e.target.value)} />}</FormField>
                </>}
            </>}
            {aksi === "putuskan" && <FormField label="Hasil" required>{(a) => <select {...a} className="fi-input" value={hasil} onChange={(e) => setHasil(e.target.value)}><option value="">Pilih</option>{Object.entries(HASIL_KELUHAN).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>}</FormField>}
            {aksi === "konfirmasi" && <FormField label="Menurut toko" required>{(a) => <select {...a} className="fi-input" value={beres} onChange={(e) => setBeres(e.target.value)}><option value="">Pilih</option><option value="ya">Sudah beres</option><option value="tidak">Belum beres</option></select>}</FormField>}
            <FormField label={ISIAN[aksi].label} required={aksi !== "pastikan"} help={ISIAN[aksi].bantuan}>{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={TEKS_MAKS} value={isi} onChange={(e) => setIsi(e.target.value)} />}</FormField>
        </ConfirmDialog>
    );
}
