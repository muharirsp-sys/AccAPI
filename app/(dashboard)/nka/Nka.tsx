/*
 * Tujuan: Toko NKA (owner Q1154): daftar jaringan toko dengan yang paling perlu ditindaklanjuti di atas, hasil kerja bulan ini, dan rincian satu jaringan.
 * Caller: ./page.tsx. Dependensi: GET|POST /api/nka, lib/nka/aturan, ./Rincian, ./Isian, ./Cek, components/fiori. Main Functions: Nka (default), IsianAkun, HasilKerja.
 * Side Effects: HTTP; alamat halaman diganti saat jaringan dipilih. Tombol mengikuti izin dari server; server memeriksa ulang.
 */
"use client";

import { useCallback, useRef, useState } from "react";
import { Button, EmptyState, ErrorState, FlexibleColumnLayout, ListItem, MessageStrip, Section, Skeleton, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { NAMA_MAKS, perluDitindak, urutPerlu } from "@/lib/nka/aturan";
import type { BarisAkun, Kerja } from "@/lib/nka/db";
import { PilihPj, URL_NKA, UL, angka, type Buka, type Hak, type Pilihan, type Rinci } from "./bersama";
import { Cek } from "./Cek";
import { BuatUrusan, TambahTitik } from "./Isian";
import { Rincian } from "./Rincian";

type Daftar = { rows: BarisAkun[]; kerja: Kerja[]; belum: number; hak: Hak };
export default function Nka({ akunAwal }: { akunAwal: string | null }) {
    const [pilih, setPilih] = useState(akunAwal), [buka, setBuka] = useState<Buka | null>(null), [akun, setAkun] = useState<BarisAkun | "baru" | null>(null), [kabar, setKabar] = useState(""), [buang, setBuang] = useState(false);
    const terisi = useRef(false), onIsi = useCallback((v: boolean) => { terisi.current = v; }, []);
    const [load, ulang] = useLoad(useCallback(() => baca(URL_NKA, (j) => j as unknown as Daftar, "Daftar jaringan toko gagal dimuat."), [])), d = load.data, kelola = d?.hak.kelola ?? false;
    const [rinci, ulangRinci] = useLoad(useCallback(() => (pilih ? baca(`${URL_NKA}?akun=${pilih}`, (j) => j as unknown as Rinci, "Jaringan toko gagal dimuat.") : Promise.resolve({ status: "siap" as const })), [pilih])), r = rinci.data;
    const [pil, ulangPil] = useLoad(useCallback(() => (kelola ? baca(`${URL_NKA}?pilihan=1`, (j) => j as unknown as Pilihan, "Pilihan isian gagal dimuat.") : Promise.resolve({ status: "siap" as const })), [kelola])), pilihan = pil.data;
    const alamat = (id: string | null) => { setPilih(id); setBuka(null); window.history.replaceState(null, "", id ? `/nka?akun=${id}` : "/nka"); };
    const selesai = (teks: string) => { setKabar(teks); setBuka(null); setAkun(null); ulang(); ulangRinci(); ulangPil(); };
    const kepala = (
        <header className="fi-page-head">
            <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Pelanggan</span></li><li><span aria-current="page">Toko NKA</span></li></ol></nav>
            <div className="fi-page-bar"><h1>Toko NKA</h1>{buka ? <Button onClick={() => (terisi.current ? setBuang(true) : setBuka(null))}>Kembali ke {r?.akun.nama ?? "jaringan"}</Button> : kelola && <Button variant="primary" onClick={() => setAkun("baru")}>Tambah jaringan</Button>}</div>
            {!buka && <p>Kantor pusat dinilai dari urusan yang selesai, gudang dari barang yang diterima, dan outlet dari hasil pemeriksaannya.</p>}
        </header>
    );
    if (!d) return <div className="fi-page">{kepala}{load.status === "galat" ? <ErrorState title="Toko NKA belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={6} label="Memuat jaringan toko" />}</div>;
    const titik = buka?.jenis === "cek" ? r?.titik.find((t) => t.id === buka.titikId) : undefined;
    if (buka && r) return (
        <div className="fi-page">{kepala}
            {buka.jenis === "cek" ? titik && <Cek titik={titik} principal={r.principal} onIsi={onIsi} onSelesai={selesai} />
                : !pilihan ? pil.status === "galat" ? <ErrorState title="Isian belum bisa dibuka" message={pil.error} onRetry={ulangPil} /> : <Skeleton rows={4} label="Memuat isian" />
                    : buka.jenis === "titik" ? <TambahTitik r={r} pilihan={pilihan} onIsi={onIsi} onSelesai={selesai} /> : <BuatUrusan r={r} pilihan={pilihan} awal={buka} onIsi={onIsi} onSelesai={selesai} />}
            {buang && <ConfirmDialog open onClose={() => setBuang(false)} tone="negative" title="Buang isian yang belum disimpan?" confirmLabel="Buang isian" cancelLabel="Lanjut mengisi" onConfirm={() => { setBuang(false); setBuka(null); ulang(); ulangRinci(); ulangPil(); }} facts={[["Akibat", "Yang sudah diisi di layar ini hilang"]]} />}
        </div>
    );
    const rows = [...d.rows].sort((a, b) => urutPerlu(b) - urutPerlu(a) || a.nama.localeCompare(b.nama, "id"));
    const daftar = (
        <div className="grid gap-3">
            <Section title="Jaringan toko" subtitle={`${angka(rows.length)} jaringan`}>
                {rows.length === 0 ? <EmptyState title="Belum ada jaringan toko" message={kelola ? "Tekan Tambah jaringan, lalu daftarkan gudang pusat dan outletnya." : "Supervisor NKA belum mendaftarkannya, atau divisi Anda belum diatur."} />
                    : <ul aria-label="Daftar jaringan toko" style={UL}>{rows.map((x) => {
                        const p = perluDitindak(x);
                        return <li key={x.id}><ListItem current={x.id === pilih} onClick={() => alamat(x.id)} nama={x.nama} title={p.length === 0 ? "Tidak ada yang perlu ditindaklanjuti" : p.slice(0, 2).map((v) => v.teks).join(", ")}
                            meta={`${angka(x.gudang)} gudang, ${angka(x.outlet)} outlet. ${x.pjNama}`} badge={p.length > 0 ? <StatusBadge tone={p[0].tone}>{angka(p.length)} hal</StatusBadge> : undefined} /></li>;
                    })}</ul>}
            </Section>
            {d.belum > 0 && <MessageStrip tone="info">{angka(d.belum)} toko NKA di Accurate belum masuk jaringan mana pun. Pilih kodenya saat menambah gudang atau outlet.</MessageStrip>}
            {(d.hak.kelola || d.hak.sahkan) && <HasilKerja rows={d.kerja} />}
        </div>
    );
    return (
        <div className="fi-page">
            {kepala}{kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
            {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
            {pil.status === "galat" && <MessageStrip tone="neg">{pil.error} <Button variant="tertiary" onClick={ulangPil}>Coba lagi</Button></MessageStrip>}
            <FlexibleColumnLayout list={daftar} detailOpen={pilih !== null} onBack={() => alamat(null)} listLabel="Daftar jaringan toko" detailLabel="Rincian jaringan toko"
                detail={!pilih ? <EmptyState title="Pilih jaringan toko di daftar" message="Urusan kantor pusat, gudang, dan outletnya tampil di sini." />
                    : r ? <Rincian key={pilih} r={r} lama={rinci.status === "galat" ? rinci.error : undefined} pilihan={pilihan} onBuka={setBuka} onUbah={() => setAkun(r.akun)} onSelesai={selesai} />
                        : rinci.status === "galat" ? <ErrorState title="Jaringan toko belum bisa ditampilkan" message={rinci.error} onRetry={ulangRinci} /> : <div className="px-3"><Skeleton rows={6} label="Memuat jaringan toko" /></div>} />
            {akun && <IsianAkun semula={akun === "baru" ? null : akun} pj={pilihan?.pj} onTutup={() => { setAkun(null); ulang(); }} onSelesai={(id, teks) => { selesai(teks); alamat(id); }} />}
        </div>
    );
}

function IsianAkun({ semula, pj, onTutup, onSelesai }: { semula: BarisAkun | null; pj: Pilihan["pj"] | undefined; onTutup: () => void; onSelesai: (id: string, teks: string) => void }) {
    const [id] = useState(() => semula?.id ?? crypto.randomUUID()), [nama, setNama] = useState(semula?.nama ?? ""), [pjId, setPjId] = useState(semula?.pjId ?? "");
    const jalan = async () => { await kirim(URL_NKA, { akun: { id, nama: nama.trim(), pjId, ...(semula && { semula: { nama: semula.nama, pjId: semula.pjId } }) } }); onSelesai(id, `${nama.trim().toUpperCase()} tersimpan.`); };
    return (
        <ConfirmDialog open onClose={onTutup} title={semula ? `Ubah ${semula.nama}` : "Tambah jaringan toko"} confirmLabel="Simpan jaringan" onConfirm={jalan} confirmDisabled={nama.trim().length < 3 ? "Tulis nama jaringannya, minimal 3 huruf" : !pjId ? "Pilih penanggung jawabnya" : undefined}>
            <FormField label="Nama jaringan" required help="Satu nama untuk satu kantor pusat yang memutuskan listing dan kontraknya.">{(a) => <input {...a} className="fi-input" maxLength={NAMA_MAKS} value={nama} onChange={(e) => setNama(e.target.value)} />}</FormField>
            <PilihPj pj={pj} nilai={pjId} ubah={setPjId} />
        </ConfirmDialog>
    );
}

function HasilKerja({ rows }: { rows: Kerja[] }) {
    return (
        <Section title="Hasil kerja bulan ini">
            {rows.length === 0 ? <EmptyState title="Belum ada yang tercatat bulan ini" message="Terisi dari outlet yang dicek dan urusan yang selesai." />
                : <div className="fi-sect-in"><ul aria-label="Hasil kerja bulan ini" style={UL}>{rows.map((x) => {
                    const isi = [x.outlet > 0 && `${angka(x.outlet)} pengecekan outlet`, x.temuan > 0 && `${angka(x.temuan)} temuan`, x.disetujui > 0 && `${angka(x.disetujui)} urusan disetujui`, x.ditolak > 0 && `${angka(x.ditolak)} urusan ditolak toko`].filter(Boolean).join(", ");
                    return <li key={x.nama} className="grid" style={{ padding: "6px 0" }}><b>{x.nama}</b><span className="fi-small">{isi}</span></li>;
                })}</ul></div>}
        </Section>
    );
}
