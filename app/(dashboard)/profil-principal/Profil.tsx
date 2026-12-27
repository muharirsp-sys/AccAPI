/*
 * Tujuan: Profil satu principal (owner Q248-Q251, Q253, Q255): penilaian dan alasannya, kondisi yang perlu ditindak, penjualan tiap bulan, untung, bahan negosiasi, dan dua belas bagian isinya.
 * Caller: ./ProfilPrincipal. Dependensi: GET /api/profil-principal?bagian=profil, ./Rapat, ./bersama. Main Functions: Profil (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { GARIS, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, DaftarNilai, EmptyState, KeyValues, Section, type BarisNilai } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { PENILAIAN, returKurang, type KodeBagian, type Untung } from "@/lib/profil-principal/aturan";
import type { Profil as IsiProfil } from "@/lib/profil-principal/lihat";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import Rapat from "./Rapat";
import { TabelIsi, TandaNilai, persen, useProfil, type Dasar } from "./bersama";

const URUTAN = { buruk: 0, perhatian: 1, baik: 2, belum: 3 } as const;
export default function Profil({ code, hak, buka }: Dasar & { code: string }) {
    const [load, ulang] = useProfil<{ profil: IsiProfil }>({ bagian: "profil", code }), p = load.data?.profil, [isi, setIsi] = useState<KodeBagian>("penjualan"), [rapat, setRapat] = useState(false), b = p?.bagian.find((x) => x.kode === isi);
    if (!p) return <div className="grid gap-4"><div><Button variant="tertiary" onClick={() => buka("daftar")}>Kembali ke semua principal</Button></div><Tunggu load={load} ulang={ulang} label="Profil principal" /></div>;
    return (
        <div className="grid gap-4">
            <div className="fi-btnrow" style={{ justifyContent: "space-between" }}><Button variant="tertiary" onClick={() => buka("daftar")}>Kembali ke semua principal</Button><span className="fi-btnrow"><Button onClick={() => buka("kesepakatan", code)}>Kesepakatan ({p.kesepakatan.filter((k) => k.status !== "batal").length})</Button><Button variant="primary" onClick={() => setRapat(true)}>Siapkan rapat</Button></span></div>
            <Tunggu load={load} ulang={ulang} label="Profil principal" />
            {p.sampai && <p className="fi-small fi-muted" style={{ margin: 0 }}>Penjualan dan retur sampai {tanggalWita(p.sampai)}{p.pada && `, dihitung ${waktuWita(p.pada)}`}.{!p.aktif && " Principal ini sudah tidak aktif."}</p>}
            <Section title="Yang perlu ditindak">
                {p.kondisi.length === 0 ? <EmptyState title="Tidak ada yang perlu ditindak" message="Menurut data sekarang. Penilaian tiap bagian ada di bawah." />
                    : <ul style={POLOS}>{p.kondisi.map((k) => <li key={k.kode} className="fi-sect-in" style={{ borderTop: "1px solid var(--line)", gap: 6 }}><h3 className="fi-title-3" style={{ margin: 0 }}>{k.judul}</h3><p style={{ margin: 0 }}>{k.bukti}{k.catatan && ` ${k.catatan}`}</p><KeyValues align="start" items={[["Dampaknya", k.dampak], ["Saran", k.saran], ["Yang mengurus", k.pic]]} /></li>)}</ul>}
            </Section>
            <div className="grid gap-4 lg:grid-cols-2" style={{ alignItems: "start" }}>
                <Section title="Penilaian" subtitle="Tiap bagian dinilai sendiri, tidak dijadikan satu nilai">
                    <div className="fi-sect-in"><ul style={POLOS}>{[...p.sehat].sort((x, y) => URUTAN[x.nilai] - URUTAN[y.nilai]).map((s) => <li key={s.kode} style={GARIS}><span style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: "4px 12px" }}><b>{PENILAIAN[s.kode]}</b><TandaNilai s={s} /></span><span style={{ display: "block" }}>{s.alasan}{s.catatan && ` ${s.catatan}`}</span><span className="fi-small fi-muted">{s.batas}</span></li>)}</ul></div>
                </Section>
                <div className="grid gap-4">
                    <Section title="Penjualan tiap bulan" subtitle="Belum termasuk PPN, belum dikurangi retur"><div className="fi-sect-in"><Batang rows={p.grafik} /></div></Section>
                    {p.untung && <Keuntungan u={p.untung} dasar={p.biaya ? `Biaya disahkan ${p.biaya.oleh}. ${p.biaya.dasar}` : ""} onAtur={hak.atur ? () => buka("atur") : undefined} />}
                </div>
            </div>
            {p.negosiasi.length > 0 && <Section title="Bahan negosiasi" subtitle="Hanya untuk kita, tidak ikut ke berkas rapat kecuali dipilih"><div className="fi-sect-in"><KeyValues align="start" items={p.negosiasi.map((n) => [n.usul, n.dasar])} /></div></Section>}
            <Section title="Isi profil">
                <div className="fi-sect-in">
                    <div className="lg:hidden" style={{ maxWidth: 360 }}><FormField label="Isi profil">{(a) => <select {...a} className="fi-input" value={isi} onChange={(e) => setIsi(e.target.value as KodeBagian)}>{p.bagian.map((x) => <option key={x.kode} value={x.kode}>{x.nama}</option>)}</select>}</FormField></div>
                    <div className="hidden lg:block"><div className="fi-segs" role="group" aria-label="Isi profil" style={{ flexWrap: "wrap" }}>{p.bagian.map((x) => <button key={x.kode} type="button" aria-pressed={isi === x.kode} onClick={() => setIsi(x.kode)}>{x.nama}</button>)}</div></div>
                </div>
                {b && <div className="grid gap-4" style={{ paddingBottom: 12 }}>
                    {b.isi.length > 0 && <div className="fi-sect-in"><DaftarNilai label={b.nama} items={b.isi.map((x) => ({ key: x.label, nama: x.label, ket: x.ket, nilai: x.nilai }))} /></div>}
                    {b.tabel.map((t) => <TabelIsi key={`${b.kode}${t.judul}`} t={t} />)}
                    {b.catatan.length > 0 && <div className="fi-sect-in" style={{ gap: 4 }}>{b.catatan.map((c) => <p key={c} className={b.isi.length || b.tabel.length ? "fi-small fi-muted" : undefined} style={{ margin: 0 }}>{c}</p>)}</div>}
                    {b.tautan && <div className="fi-sect-in"><a className="fi-btn" style={{ justifySelf: "start" }} href={b.tautan.href}>{b.tautan.label}</a></div>}
                </div>}
            </Section>
            {rapat && <Rapat code={code} nama={p.nama} onTutup={() => setRapat(false)} />}
        </div>
    );
}

const namaBulan = (k: string) => new Intl.DateTimeFormat("id-ID", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${k}-01T00:00:00Z`));
/** Nilainya tertulis di tiap batang, jadi tidak perlu tabel atau keterangan melayang. Bulan berjalan lebih muda dan disebut. */
function Batang({ rows }: { rows: IsiProfil["grafik"] }) {
    const puncak = Math.max(1, ...rows.map((r) => r.dpp));
    if (!rows.some((r) => r.dpp > 0)) return <p style={{ margin: 0 }}>Belum ada penjualan yang tercatat.</p>;
    return <ul aria-label="Penjualan tiap bulan" style={{ ...POLOS, display: "grid", gap: 8 }}>{rows.map((r) => <li key={r.bulan} style={{ display: "grid", gap: 3 }}>
        <span style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>{namaBulan(r.bulan)}{!r.penuh && <span className="fi-muted">, masih berjalan</span>}</span><b className="fi-tnum" style={{ whiteSpace: "nowrap" }}>{rupiah(r.dpp)}</b></span>
        <span aria-hidden style={{ display: "block", height: 10, background: "var(--surface-2, var(--line))", borderRadius: 4 }}><span style={{ display: "block", height: "100%", width: `${Math.max(0, r.dpp / puncak) * 100}%`, background: "var(--primary)", opacity: r.penuh ? 1 : 0.5, borderRadius: 4 }} /></span></li>)}</ul>;
}
function Keuntungan({ u, dasar, onAtur }: { u: Untung; dasar: string; onAtur?: () => void }) {
    const n = (x: number | null, tanda = 1) => (x === null ? "Belum ada" : rupiah(x * tanda));
    const nyata: BarisNilai[] = [{ key: "j", nama: "Penjualan", nilai: rupiah(u.penjualan) }, { key: "r", nama: "Retur", nilai: u.retur === 0 && returKurang(u.returTerbaca) ? "Belum terbaca" : rupiah(-u.retur) }, { key: "g", nama: "Diganti principal", ket: "Dipotong dari pembayaran kita", nilai: n(u.diganti) }];
    const kira: BarisNilai[] = [{ key: "k", nama: "Untung kotor", ket: u.margin === null ? undefined : `${persen(u.margin)} dari penjualan sesudah retur, menurut harga beli terakhir`, nilai: n(u.kotor) }, { key: "d", nama: "Biaya distribusi", nilai: n(u.distribusi, -1) }, { key: "s", nama: "Biaya penyimpanan", nilai: n(u.simpan, -1) }, { key: "b", nama: "Untung bersih", nilai: n(u.bersih), nada: u.bersih === null ? undefined : u.bersih < 0 ? "neg" : "pos" }];
    return <Section title="Keuntungan 28 hari terakhir" actions={onAtur && <Button variant="tertiary" onClick={onAtur}>Atur biaya</Button>}><div className="fi-sect-in grid gap-3">
        <div><h3 className="fi-title-3" style={{ margin: 0 }}>Tercatat di Accurate</h3><DaftarNilai label="Tercatat di Accurate" items={nyata} /></div><div><h3 className="fi-title-3" style={{ margin: 0 }}>Perkiraan</h3><DaftarNilai label="Perkiraan" items={kira} /></div>
        {[...u.belum, ...(dasar ? [dasar] : [])].map((x) => <p key={x} className="fi-small fi-muted" style={{ margin: 0 }}>{x}</p>)}
    </div></Section>;
}
