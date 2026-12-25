/*
 * Tujuan: Isian toko NKA (owner Q1154): mendaftarkan gudang pusat atau outlet (dengan atau tanpa kode Accurate, outlet boleh banyak sekaligus), dan membuat urusan kantor pusat.
 * Caller: ./Nka. Dependensi: GET|POST /api/nka, lib/nka/aturan (uraiTitik, uraiUrusan), components/fiori. Main Functions: TambahTitik, BuatUrusan. Side Effects: HTTP.
 */
"use client";

import { useRef, useState } from "react";
import { Button, MessageStrip, Section } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { JENIS_TITIK, JENIS_URUSAN, JENIS_URUSAN_SAH, JUDUL_MAKS, NAMA_MAKS, TITIK_MAKS, uraiTitik, uraiUrusan, type JenisTitik } from "@/lib/nka/aturan";
import { hariIniWita } from "@/lib/tampil";
import { PilihPj, UL, URL_NKA, angka, pesan, useIsian, type Buka, type Pilihan, type Rinci } from "./bersama";

type Props = { r: Rinci; pilihan: Pilihan; onIsi: (terisi: boolean) => void; onSelesai: (teks: string) => void };
/** Mengirim sekali saja; kesalahan tampil di isian dan isiannya tidak hilang. */
function useSimpan() {
    const [sibuk, setSibuk] = useState(false), [salah, setSalah] = useState("");
    return { sibuk, salah, setSalah, simpan: async (u: { isi: object } | { error: string }, kunci: string, selesai: () => void) => {
        if ("error" in u) return setSalah(u.error);
        setSibuk(true); setSalah("");
        try { await kirim(URL_NKA, { [kunci]: u.isi }); selesai(); } catch (e) { setSalah(pesan(e)); setSibuk(false); }
    } };
}

export function TambahTitik({ r, pilihan, onIsi, onSelesai }: Props) {
    const gudang = r.titik.filter((t) => t.aktif && t.jenis === "gudang"), [x, setX] = useState({ jenis: (gudang.length ? "outlet" : "gudang") as JenisTitik, kodeToko: "", gudangId: "", nama: "", alamat: "", banyak: "" });
    const s = useSimpan(), set = (p: Partial<typeof x>) => { s.setSalah(""); setX((v) => ({ ...v, ...p })); }, ids = useRef(new Map<string, string>()), sekaligus = x.jenis === "outlet" && !x.kodeToko;
    // Nama yang sama memakai id yang sama saat dikirim ulang, supaya simpan yang jawabannya hilang tidak menjadi dua.
    const id = (nama: string) => { if (!ids.current.has(nama)) ids.current.set(nama, crypto.randomUUID()); return ids.current.get(nama)!; };
    const baris = x.banyak.split("\n").map((b) => b.trim()).filter(Boolean).map((b) => { const [nama, ...sisa] = b.split(/[;\t]/); return { nama: nama.trim(), alamat: sisa.join(" ").trim() }; });
    useIsian(Boolean(x.nama || x.banyak), onIsi);
    const simpan = () => { const titik = (sekaligus ? baris : [{ nama: x.nama, alamat: x.alamat }]).map((t) => ({ ...t, id: id(t.nama) })); return s.simpan(uraiTitik({ akunId: r.akun.id, jenis: x.jenis, kodeToko: x.kodeToko, gudangId: x.jenis === "outlet" ? x.gudangId : "", titik }), "titik", () => onSelesai(`${angka(titik.length)} ${x.jenis} tersimpan${x.kodeToko || x.gudangId ? ". Hubungannya menunggu disahkan orang lain" : ""}.`)); };
    return (
        <Section title={`Tambah gudang atau outlet ${r.akun.nama}`}>
            <div className="fi-sect-in grid gap-3">
                <FormField label="Jenis" required help={x.jenis === "gudang" ? "Tempat jaringan toko menerima barang lalu membaginya ke outlet." : "Toko tempat barang dijual ke pembeli."}>{(a) => <select {...a} className="fi-input" value={x.jenis} onChange={(e) => set({ jenis: e.target.value as JenisTitik })}>{(Object.keys(JENIS_TITIK) as JenisTitik[]).map((j) => <option key={j} value={j}>{JENIS_TITIK[j]}</option>)}</select>}</FormField>
                <FormField label="Kode di Accurate" help={x.jenis === "outlet" ? "Kosongkan bila barangnya difakturkan ke gudang pusat." : "Kode yang dipakai saat memfakturkan ke gudang ini."}>{(a) => <select {...a} className="fi-input" value={x.kodeToko} onChange={(e) => { const k = pilihan.kode.find((v) => v.kode === e.target.value); set({ kodeToko: e.target.value, ...(k ? { nama: k.nama, alamat: k.alamat } : {}) }); }}><option value="">Tidak ada kodenya</option>{pilihan.kode.map((k) => <option key={k.kode} value={k.kode}>{k.nama}, {k.kode}</option>)}</select>}</FormField>
                {sekaligus ? <FormField label="Nama outlet" required help={`Satu outlet per baris, paling banyak ${TITIK_MAKS}. Alamat boleh ditulis sesudah titik koma, atau tempel dua kolom dari Excel.`}>{(a) => <textarea {...a} className="fi-input" rows={8} value={x.banyak} onChange={(e) => set({ banyak: e.target.value })} />}</FormField>
                    : <div className="grid gap-3 sm:grid-cols-2"><FormField label="Nama" required>{(a) => <input {...a} className="fi-input" maxLength={NAMA_MAKS} value={x.nama} onChange={(e) => set({ nama: e.target.value })} />}</FormField><FormField label="Alamat">{(a) => <input {...a} className="fi-input" maxLength={300} value={x.alamat} onChange={(e) => set({ alamat: e.target.value })} />}</FormField></div>}
                {x.jenis === "outlet" && gudang.length > 0 && <FormField label="Gudang pemasok" help="Boleh kosong bila barangnya dikirim langsung ke outlet.">{(a) => <select {...a} className="fi-input" value={x.gudangId} onChange={(e) => set({ gudangId: e.target.value })}><option value="">Tidak lewat gudang</option>{gudang.map((g) => <option key={g.id} value={g.id}>{g.nama}</option>)}</select>}</FormField>}
                {s.salah && <MessageStrip tone="neg" title="Belum tersimpan.">{s.salah}</MessageStrip>}
                <div className="fi-btnrow"><Button variant="primary" busy={s.sibuk} onClick={() => void simpan()}>{sekaligus && baris.length > 1 ? `Simpan ${angka(baris.length)} outlet` : "Simpan"}</Button></div>
            </div>
        </Section>
    );
}

export function BuatUrusan({ r, pilihan, awal, onIsi, onSelesai }: Props & { awal: Extract<Buka, { jenis: "urusan" }> }) {
    const [id] = useState(() => crypto.randomUUID()), [x, setX] = useState({ jenis: awal.barang ? "listing" : "", principal: awal.principal ?? "", judul: awal.barang ? `Listing ${awal.barang.length === 1 ? awal.barang[0].nama : `${awal.barang.length} barang ${awal.principal}`}`.slice(0, JUDUL_MAKS) : "", pjId: r.akun.pjId, batas: "" });
    const [barang, setBarang] = useState(awal.barang ?? []), [cari, setCari] = useState(""), [hasil, setHasil] = useState<{ rows: { kode: string; nama: string }[]; salah?: string } | null>(null), [mencari, setMencari] = useState(false), s = useSimpan(), set = (p: Partial<typeof x>) => { s.setSalah(""); setX((v) => ({ ...v, ...p })); };
    const listing = x.jenis === "listing";
    useIsian(Boolean(x.judul), onIsi);
    async function cariBarang() { setMencari(true); const h = await baca(`${URL_NKA}?${new URLSearchParams({ principal: x.principal, barang: cari.trim() })}`, (j) => (j as unknown as { rows: { kode: string; nama: string }[] }).rows, "Barang gagal dicari."); setHasil(h.data ? { rows: h.data } : { rows: [], salah: h.error }); setMencari(false); }
    return (
        <Section title={`Buat urusan ${r.akun.nama}`}>
            <div className="fi-sect-in grid gap-3">
                <div className="grid gap-3 sm:grid-cols-2">
                    <FormField label="Jenis urusan" required>{(a) => <select {...a} className="fi-input" value={x.jenis} onChange={(e) => set({ jenis: e.target.value })}><option value="">Pilih jenis</option>{JENIS_URUSAN_SAH.map((j) => <option key={j} value={j}>{JENIS_URUSAN[j]}</option>)}</select>}</FormField>
                    <FormField label="Principal" required={listing}>{(a) => <select {...a} className="fi-input" value={x.principal} onChange={(e) => { set({ principal: e.target.value }); setBarang([]); setHasil(null); }}><option value="">{listing ? "Pilih principal" : "Semua principal"}</option>{pilihan.principal.map((p) => <option key={p}>{p}</option>)}</select>}</FormField>
                </div>
                <FormField label="Urusannya" required help="Contoh: minta tempat di ujung rak, atau kenaikan harga beli.">{(a) => <input {...a} className="fi-input" maxLength={JUDUL_MAKS} value={x.judul} onChange={(e) => set({ judul: e.target.value })} />}</FormField>
                {listing && <fieldset className="grid gap-2" style={{ border: 0, margin: 0, padding: 0 }}><legend className="fi-label">Barang yang di-listing</legend>
                    {barang.length > 0 && <ul aria-label="Barang yang dipilih" style={UL}>{barang.map((b) => <li key={b.kode} className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0" style={{ overflowWrap: "anywhere" }}>{b.nama} <span className="fi-kode">{b.kode}</span></span><Button variant="tertiary" aria-label={`Hapus ${b.nama}`} onClick={() => setBarang(barang.filter((v) => v.kode !== b.kode))}>Hapus</Button></li>)}</ul>}
                    <div className="flex flex-wrap items-end gap-2"><div className="min-w-0 flex-1"><FormField label="Cari barang" help="Tulis sedikitnya 3 huruf nama atau kodenya.">{(a) => <input {...a} type="search" className="fi-input" value={cari} onChange={(e) => setCari(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && x.principal && cari.trim().length >= 3) { e.preventDefault(); void cariBarang(); } }} />}</FormField></div>
                        <Button busy={mencari} disabled={!x.principal || cari.trim().length < 3} disabledReason={x.principal ? "Tulis sedikitnya 3 huruf" : "Pilih principalnya dulu"} onClick={() => void cariBarang()}>Cari</Button></div>
                    {hasil && (hasil.salah ? <MessageStrip tone="neg">{hasil.salah}</MessageStrip> : hasil.rows.length === 0 ? <p className="fi-small" style={{ margin: 0 }}>Tidak ada barang {x.principal} dengan nama itu.</p>
                        : <ul aria-label="Hasil cari barang" style={UL}>{hasil.rows.filter((b) => !barang.some((v) => v.kode === b.kode)).map((b) => <li key={b.kode} className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0" style={{ overflowWrap: "anywhere" }}>{b.nama} <span className="fi-kode">{b.kode}</span></span><Button aria-label={`Tambah ${b.nama}`} onClick={() => { s.setSalah(""); setBarang([...barang, b]); }}>Tambah</Button></li>)}</ul>)}
                </fieldset>}
                <div className="grid gap-3 sm:grid-cols-2"><FormField label="Batas tanggal" required>{(a) => <input {...a} type="date" className="fi-input" min={hariIniWita()} value={x.batas} onChange={(e) => set({ batas: e.target.value })} />}</FormField><PilihPj pj={pilihan.pj} nilai={x.pjId} ubah={(pjId) => set({ pjId })} /></div>
                {s.salah && <MessageStrip tone="neg" title="Belum tersimpan.">{s.salah}</MessageStrip>}
                <div className="fi-btnrow"><Button variant="primary" busy={s.sibuk} onClick={() => void s.simpan(uraiUrusan({ ...x, id, akunId: r.akun.id, barang: listing ? barang.map((b) => b.kode) : [] }, hariIniWita()), "urusan", () => onSelesai(`${x.judul.trim()} tersimpan.`))}>Simpan urusan</Button></div>
            </div>
        </Section>
    );
}
