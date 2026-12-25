/*
 * Tujuan: Daftar dan rincian program toko (owner Q1092, Q217, Q1018): apa yang harus dilakukan toko, toko mana yang belum, bukti yang menunggu diperiksa, dan riwayatnya.
 * Caller: ./page.tsx. Dependensi: GET|POST /api/program-toko, ./Buat, ./bersama, components/fiori.
 * Main Functions: Program (default), Rincian, BarisToko, DialogAksi. Side Effects: HTTP. Tombol mengikuti jawaban server; server memeriksa ulang.
 */
"use client";

import { useCallback, useState, type ReactNode } from "react";
import { Button, EmptyState, ErrorState, FlexibleColumnLayout, KeyValues, ListItem, MessageStrip, Section, Skeleton, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { kecilkanFoto } from "@/lib/image/compress";
import { ALASAN_MIN, JENIS_PROGRAM, STATUS_TOKO, URUT_STATUS, jumlah, type StatusToko } from "@/lib/program-toko/aturan";
import type { BarisProgram, RincianProgram } from "@/lib/program-toko/db";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import Buat from "./Buat";
import { LencanaProgram, URL_PROGRAM, teksBulan, teksMasa, teksRealisasi } from "./bersama";

type Daftar = { rows: BarisProgram[]; bisaKelola: boolean; bisaPeriksa: boolean };
type Toko = RincianProgram["toko"][number];
const UL = { listStyle: "none", padding: 0, margin: 0 } as const, TAMPIL = 100;
const JEJAK: Record<string, string> = { dibuat: "Dibuat", tambah_toko: "Toko ditambah", keluarkan_toko: "Toko dikeluarkan", bukti: "Bukti dikirim", diterima: "Bukti diterima", ditolak: "Bukti ditolak", dihentikan: "Dihentikan" };
const angka = (n: number) => n.toLocaleString("id-ID");

export default function Program({ idAwal, baruAwal }: { idAwal: string | null; baruAwal: boolean }) {
    const [lama, setLama] = useState(false), [pilih, setPilih] = useState(idAwal), [baru, setBaru] = useState(baruAwal), [kabar, setKabar] = useState(""), [putaran, setPutaran] = useState(0);
    const [load, ulang] = useLoad(useCallback(() => baca(`${URL_PROGRAM}${lama ? "?lama=1" : ""}`, (j) => j as unknown as Daftar, "Daftar program gagal dimuat."), [lama])), d = load.data;
    const alamat = (id: string | null, b = false) => { setPilih(id); setBaru(b); window.history.replaceState(null, "", b ? "/program-toko?baru=1" : id ? `/program-toko?id=${id}` : "/program-toko"); };
    const berubah = (teks: string) => { setKabar(teks); setPutaran((n) => n + 1); ulang(); };
    const kepala = (
        <header className="fi-page-head">
            <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Promo &amp; Klaim</span></li><li><span aria-current="page">Program Toko</span></li></ol></nav>
            <div className="fi-page-bar"><h1>Program Toko</h1>{(d?.bisaKelola || baru) && <Button variant={baru ? "secondary" : "primary"} onClick={() => alamat(null, !baru)}>{baru ? "Kembali ke daftar" : "Buat program"}</Button>}</div>
            <p>{baru ? "Untuk program yang mewajibkan toko melakukan sesuatu: display, listing, target pembelian, sewa tempat, atau event." : "Yang harus dilakukan toko, dan toko mana yang belum. Potongan harga tetap diatur di Aturan Promo."}</p>
            {!baru && <FormField label="Tampilkan">{(a) => <select {...a} className="fi-input" value={lama ? "lama" : "kini"} onChange={(e) => { setLama(e.target.value === "lama"); alamat(null); }}><option value="kini">Program yang berjalan</option><option value="lama">Sudah berakhir atau dihentikan</option></select>}</FormField>}
        </header>
    );
    if (baru) return <div className="fi-page">{kepala}<Buat onSelesai={(id, nomor, toko) => { setLama(false); alamat(id); berubah(`${nomor} tersimpan untuk ${angka(toko)} toko.`); }} /></div>;
    if (!d) return <div className="fi-page">{kepala}{load.status === "galat" ? <ErrorState title="Daftar program belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={6} label="Memuat program" />}</div>;
    const daftar = (
        <Section title="Daftar program" subtitle={`${angka(d.rows.length)} program`}>
            {d.rows.length === 0 ? <EmptyState title={lama ? "Belum ada program yang berakhir" : "Belum ada program yang berjalan"} message={lama || !d.bisaKelola ? undefined : "Tekan Buat program. Isinya bisa diambil dari surat yang sudah ada di Aturan Promo."} />
                : <ul aria-label="Daftar program" style={UL}>{d.rows.map((x) => (
                    <li key={x.id}><ListItem current={x.id === pilih} onClick={() => alamat(x.id)} doc={x.nomor} title={x.nama}
                        badge={x.antrean > 0 ? <StatusBadge tone="warn">{angka(x.antrean)} bukti menunggu</StatusBadge> : x.dihentikan ? <LencanaProgram s="dihentikan" /> : undefined}
                        meta={`${JENIS_PROGRAM[x.jenis].label}, ${x.principal}, sampai ${tanggalWita(x.sampai)}. ${angka(x.jumlah.terpenuhi ?? 0)} dari ${angka(x.toko)} toko terpenuhi`} /></li>))}</ul>}
        </Section>
    );
    return (
        <div className="fi-page">
            {kepala}{kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
            {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
            <FlexibleColumnLayout list={daftar} detail={pilih ? <Rincian key={pilih} id={pilih} putaran={putaran} onBerubah={berubah} /> : <EmptyState title="Pilih program di daftar" message="Syarat, toko peserta, dan buktinya tampil di sini." />}
                detailOpen={pilih !== null} onBack={() => alamat(null)} listLabel="Daftar program" detailLabel="Rincian program" />
        </div>
    );
}

type Aksi = { jenis: "tolak" | "keluarkan" | "kirim"; toko: Toko } | { jenis: "tambah"; toko?: undefined } | { jenis: "hentikan"; toko?: undefined };
function Rincian({ id, putaran, onBerubah }: { id: string; putaran: number; onBerubah: (teks: string) => void }) {
    const [masa, setMasa] = useState<string | null>(null), [saring, setSaring] = useState<StatusToko | "">(""), [semua, setSemua] = useState(false), [aksi, setAksi] = useState<Aksi | null>(null), [terima, setTerima] = useState<{ id: string; galat?: string } | null>(null);
    const [load, ulang] = useLoad(useCallback(() => { void putaran; return baca(`${URL_PROGRAM}?id=${id}${masa === null ? "" : `&masa=${masa}`}`, (j) => j as unknown as RincianProgram, "Rincian program gagal dimuat."); }, [id, masa, putaran]), { pertahankan: true }), r = load.data;
    if (!r) return <div className="px-3">{load.status === "galat" ? <ErrorState title="Program belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={6} label="Memuat rincian program" />}</div>;
    const p = r.program, beli = p.jenis === "pembelian", hitung = Map.groupBy(r.toko, (t) => t.status), rows = r.toko.filter((t) => !saring || t.status === saring).sort((a, b) => Number(b.bisaPeriksa) - Number(a.bisaPeriksa) || URUT_STATUS.indexOf(a.status) - URUT_STATUS.indexOf(b.status)), tampil = semua ? rows : rows.slice(0, TAMPIL);
    async function setuju(t: Toko) {
        const b = t.bukti!.id; setTerima({ id: b });
        try { await kirim(URL_PROGRAM, { putusan: b, terima: true }); setTerima(null); onBerubah(`${t.nama}: bukti diterima.`); }
        catch (e) { setTerima({ id: b, galat: e instanceof Error ? e.message : "Belum tersimpan." }); }
    }
    const nilai: [string, ReactNode][] = [
        ["Yang harus dilakukan toko", p.kewajiban], ...(p.manfaat ? [["Yang diterima toko", p.manfaat] as [string, ReactNode]] : []),
        beli ? ["Target tiap toko", jumlah(p.target!, p.satuan!)] : ["Bukti yang diminta", `${p.buktiMinta}, ${p.tiapBulan ? "tiap bulan" : "cukup sekali"}`],
        ...(beli || p.jenis === "listing" ? [["Barang", p.barang.length === 0 ? "Semua barang principal ini" : `${angka(p.barang.length)} barang: ${p.barang.slice(0, 12).join(", ")}${p.barang.length > 12 ? ", dan lainnya" : ""}`] as [string, ReactNode]] : []),
    ];
    return (
        <div className="grid gap-3 pb-4">
            <header className="fi-oph">
                <div className="fi-oph-title"><h2 style={{ font: "var(--fs-title-1)", overflowWrap: "anywhere" }}>{p.nama}</h2>{p.dihentikan && <LencanaProgram s="dihentikan" />}</div>
                <dl className="fi-attrs">
                    <div><dt>Nomor</dt><dd>{p.nomor}</dd></div><div><dt>Jenis</dt><dd>{JENIS_PROGRAM[p.jenis].label}, {p.principal}</dd></div><div><dt>Surat</dt><dd>{p.surat}</dd></div>
                    <div><dt>Masa</dt><dd>{teksMasa(p)}</dd></div><div><dt>Dibuat</dt><dd>{p.dibuatNama}, {waktuWita(p.dibuatPada)}</dd></div>
                </dl>
            </header>
            <div className="grid gap-3 px-3">
                {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
                {p.dihentikan && <MessageStrip tone="warn" title={`Dihentikan ${p.dihentikanNama}.`}>{p.dihentikanSebab}</MessageStrip>}
                <Section id="syarat" title="Syarat" actions={r.bisaKelola && <Button variant="tertiary" onClick={() => setAksi({ jenis: "hentikan" })}>Hentikan program…</Button>}><div className="fi-sect-in"><KeyValues items={nilai} align="start" /></div></Section>
                <Section id="toko" title="Toko peserta" subtitle={`${angka(hitung.get("terpenuhi")?.length ?? 0)} dari ${angka(r.toko.length)} toko terpenuhi`} actions={r.bisaKelola && <Button variant="tertiary" onClick={() => setAksi({ jenis: "tambah" })}>Tambah toko…</Button>}>
                    <div className="fi-sect-in grid gap-3">
                        {beli && <p className="fi-small" style={{ margin: 0 }}>Dihitung dari faktur selama program{p.satuan === "RP" ? ", termasuk PPN" : ""}. Retur belum dikurangkan{r.returSelama > 0 ? `; ada ${angka(r.returSelama)} retur dari toko peserta selama program ini, periksa sebelum menetapkan hasilnya` : ""}.{r.fakturDari ? ` Faktur sebelum ${tanggalWita(r.fakturDari)} belum terhitung; dilengkapi malam ini bila datanya ada.` : ""}</p>}
                        {r.semuaMasa.length > 1 && <FormField label="Bukti bulan">{(a) => <select {...a} className="fi-input" value={r.masa} onChange={(e) => setMasa(e.target.value)}>{r.semuaMasa.map((m) => <option key={m.masa} value={m.masa}>{teksBulan(m.masa)}{m.menunggu ? `, ${angka(m.menunggu)} bukti menunggu` : ""}</option>)}</select>}</FormField>}
                        <FormField label="Tampilkan toko">{(a) => <select {...a} className="fi-input" value={saring} onChange={(e) => { setSaring(e.target.value as StatusToko | ""); setSemua(false); }}><option value="">Semua ({angka(r.toko.length)})</option>{URUT_STATUS.filter((s) => hitung.has(s)).map((s) => <option key={s} value={s}>{STATUS_TOKO[s].label} ({angka(hitung.get(s)!.length)})</option>)}</select>}</FormField>
                        {rows.length === 0 ? <EmptyState title="Tidak ada toko dengan status itu" /> : <ul aria-label="Toko peserta" style={UL}>{tampil.map((t) => <BarisToko key={t.kode} r={r} t={t} sibuk={terima?.id === t.bukti?.id && !terima?.galat} galat={terima && terima.id === t.bukti?.id ? terima.galat : undefined} onTerima={() => void setuju(t)} onAksi={(jenis) => setAksi({ jenis, toko: t })} />)}</ul>}
                        {tampil.length < rows.length && <div><Button onClick={() => setSemua(true)}>Tampilkan semua {angka(rows.length)} toko</Button></div>}
                    </div>
                </Section>
                <Section id="riwayat" title="Riwayat"><div className="fi-sect-in"><ul className="fi-berkas" aria-label="Riwayat program">{r.riwayat.map((x) => <li key={x.id} className="fi-small" style={{ overflowWrap: "anywhere" }}><span><b>{JEJAK[x.aksi] ?? x.aksi}</b>, {x.nama}, {waktuWita(x.pada)}{x.isi ? `. ${x.isi}` : ""}</span></li>)}</ul></div></Section>
            </div>
            {aksi && <DialogAksi r={r} x={aksi} onTutup={() => setAksi(null)} onSelesai={onBerubah} />}
        </div>
    );
}

function BarisToko({ r, t, sibuk, galat, onTerima, onAksi }: { r: RincianProgram; t: Toko; sibuk: boolean; galat?: string; onTerima: () => void; onAksi: (j: "tolak" | "keluarkan" | "kirim") => void }) {
    const b = t.bukti, hasil = teksRealisasi(r.program, t);
    return (
        <li className="grid gap-2" style={{ borderTop: "1px solid var(--line)", padding: "10px 0" }}>
            <span className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0" style={{ overflowWrap: "anywhere" }}><b>{t.nama}</b><span className="fi-codes">{t.kode}</span></span><LencanaProgram s={t.status} /></span>
            {hasil && <span className="fi-small">{hasil}.</span>}
            {b && <span className="fi-small" style={{ overflowWrap: "anywhere" }}><a href={`${URL_PROGRAM}/foto?id=${b.id}`} target="_blank" rel="noopener noreferrer">Lihat foto bukti</a>, dikirim {b.dikirimNama}, {waktuWita(b.dikirimPada)}{b.keterangan ? `. ${b.keterangan}` : ""}</span>}
            {b?.mirip && b.status === "menunggu" && <MessageStrip tone="warn" title="Fotonya mirip bukti lain.">{b.mirip}. Bandingkan dulu sebelum menerima.</MessageStrip>}
            {b?.status === "ditolak" && <span className="fi-small">Ditolak {b.diperiksaNama}: {b.alasan}</span>}
            {b?.status === "menunggu" && b.milikSaya && <span className="fi-small fi-muted">Anda yang mengirim, jadi diperiksa orang lain.</span>}
            {(t.bisaPeriksa || t.bisaTolak || t.bisaKirim || r.bisaKelola) && <div className="fi-btnrow">
                {t.bisaPeriksa && <Button variant="primary" busy={sibuk} aria-label={`Terima bukti ${t.nama}`} onClick={onTerima}>Terima</Button>}
                {t.bisaTolak && <Button disabled={sibuk} aria-label={`${t.bisaPeriksa ? "Tolak" : "Batalkan penerimaan"} bukti ${t.nama}`} onClick={() => onAksi("tolak")}>{t.bisaPeriksa ? "Tolak…" : "Batalkan penerimaan…"}</Button>}
                {t.bisaKirim && <Button aria-label={`Kirim bukti ${t.nama}`} onClick={() => onAksi("kirim")}>Kirim bukti…</Button>}
                {r.bisaKelola && <Button variant="tertiary" aria-label={`Keluarkan ${t.nama}`} onClick={() => onAksi("keluarkan")}>Keluarkan…</Button>}
            </div>}
            {galat && <p className="fi-msg" role="alert">{galat}</p>}
        </li>
    );
}

const JUDUL = { tolak: "Tolak bukti", keluarkan: "Keluarkan toko", kirim: "Kirim bukti", tambah: "Tambah toko", hentikan: "Hentikan program" } as const;
function DialogAksi({ r, x, onTutup, onSelesai }: { r: RincianProgram; x: Aksi; onTutup: () => void; onSelesai: (teks: string) => void }) {
    const p = r.program, [isi, setIsi] = useState(""), [foto, setFoto] = useState<{ file: File; url: string } | null>(null), [id] = useState(() => crypto.randomUUID()), alasan = x.jenis === "tolak" || x.jenis === "hentikan";
    const kurang = alasan && isi.trim().length < ALASAN_MIN ? `Tulis alasannya, minimal ${ALASAN_MIN} huruf` : x.jenis === "tambah" && !isi.trim() ? "Isi kode tokonya" : x.jenis === "kirim" && !foto ? "Pilih fotonya" : undefined;
    async function jalan() {
        if (x.jenis === "kirim") {
            let url = foto!.url;
            if (!url) {
                const fd = new FormData(); fd.append("file", new File([await kecilkanFoto(foto!.file)], "bukti.jpg", { type: "image/jpeg" }));
                const h = await fetch(`${URL_PROGRAM}/foto`, { method: "POST", body: fd }).catch(() => null), j = await h?.json().catch(() => null) as { url?: string; error?: string } | null | undefined;
                if (!h?.ok || !j?.url) throw new Error(j?.error ?? "Foto belum terkirim. Coba lagi.");
                url = j.url; setFoto({ ...foto!, url });
            }
            await kirim(URL_PROGRAM, { bukti: { id, programId: p.id, masa: r.masa, fotoUrl: url, keterangan: isi.trim() }, kode: x.toko.kode });
        } else await kirim(URL_PROGRAM, x.jenis === "tolak" ? { putusan: x.toko.bukti!.id, terima: false, alasan: isi.trim(), semula: x.toko.bukti!.status } : x.jenis === "hentikan" ? { id: p.id, aksi: "hentikan", alasan: isi.trim() } : { id: p.id, aksi: "peserta", ...(x.jenis === "tambah" ? { tambah: isi } : { keluar: [x.toko.kode] }) });
        onTutup(); onSelesai({ tolak: `${x.toko?.nama}: bukti ditolak, Sales diminta mengulang.`, keluarkan: `${x.toko?.nama} dikeluarkan dari program.`, kirim: `${x.toko?.nama}: bukti terkirim, menunggu diperiksa orang lain.`, tambah: "Toko ditambahkan.", hentikan: `${p.nomor} dihentikan.` }[x.jenis]);
    }
    const akibat = { tolak: "Tokonya kembali belum terpenuhi", keluarkan: "Bukti yang sudah ada tetap tersimpan", kirim: "Diperiksa orang lain sebelum dihitung terpenuhi", tambah: "Sales melihatnya di layar kunjungan toko itu", hentikan: "Tidak bisa dijalankan lagi; Sales tidak melihatnya lagi" }[x.jenis];
    return (
        <ConfirmDialog open onClose={onTutup} title={`${JUDUL[x.jenis]}: ${x.toko?.nama ?? p.nomor}`} confirmLabel={x.jenis === "kirim" ? "Kirim bukti" : JUDUL[x.jenis]} tone={alasan || x.jenis === "keluarkan" ? "negative" : undefined} onConfirm={jalan} confirmDisabled={kurang}
            facts={[["Program", p.nama], ...(r.masa && x.jenis !== "tambah" && x.jenis !== "hentikan" ? [["Bukti bulan", teksBulan(r.masa)] as [string, string]] : []), ["Akibat", akibat]]}>
            {x.jenis === "kirim" && <FormField label="Foto bukti" required help={p.buktiMinta}>{(a) => <input {...a} type="file" accept="image/*" className="fi-input" onChange={(e) => { const f = e.target.files?.[0]; setFoto(f ? { file: f, url: "" } : null); }} />}</FormField>}
            {x.jenis !== "keluarkan" && <FormField label={alasan ? "Alasan" : x.jenis === "tambah" ? "Kode toko" : "Keterangan"} required={x.jenis !== "kirim"} help={x.jenis === "tolak" ? "Tulis apa yang harus diperbaiki; Sales membacanya di layar kunjungan." : x.jenis === "tambah" ? "Satu kode per baris, atau tempel dari Excel." : undefined}>{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={x.jenis === "tambah" ? 40_000 : 500} value={isi} onChange={(e) => setIsi(e.target.value)} />}</FormField>}
        </ConfirmDialog>
    );
}
