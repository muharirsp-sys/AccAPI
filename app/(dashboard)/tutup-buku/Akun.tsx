/*
 * Tujuan: Tutup Buku, bagian Akun (owner Q559, Q566): saldo tiap akun Accurate, akun perantara yang masih menyimpan sisa lama, dan isi satu akun sampai jurnalnya.
 * Caller: ./TutupBuku. Dependensi: GET /api/tutup-buku?bagian=akun|rinci, ./bersama. Main Functions: Akun (default), Daftar, Rinci. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { BarisPonsel } from "@/app/(dashboard)/pengiriman/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, EmptyState, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { JENIS_AKUN, JENIS_JURNAL, jenisAkunTeks, namaMasa } from "@/lib/buku/aturan";
import type { BarisSaldoAkun, isiAkun, rinciAkun } from "@/lib/buku/lihat";
import { tanggalWita } from "@/lib/tampil";
import { angka, uang, useBuku, type Dasar } from "./bersama";

type Isi = Awaited<ReturnType<typeof isiAkun>>;
type IsiRinci = NonNullable<Awaited<ReturnType<typeof rinciAkun>>>;
type Perantara = Isi["perantara"][number];
export default function Akun({ akun, ...x }: Dasar & { akun: string }) { return akun ? <Rinci key={akun} akun={akun} {...x} /> : <Daftar {...x} />; }
function Daftar({ masa, buka }: Dasar) {
    const [load, ulang] = useBuku<Isi>({ bagian: "akun", masa }), d = load.data, [cari, setCari] = useState(""), [jenis, setJenis] = useState(""), q = cari.trim().toLowerCase(), cocok = (d?.rows ?? []).filter((r) => (!jenis || r.jenis === jenis) && (!q || `${r.akun} ${r.nama}`.toLowerCase().includes(q))), { tampil, lagi } = useSebagian(cocok, `${q}|${jenis}`);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Akun" />;
    const ada = new Set(d.rows.map((r) => r.jenis)), ke = (a: string) => buka({ bagian: "akun", akun: a }), lihat = (a: { akun: string; nama: string }) => <Button variant="tertiary" aria-label={`Lihat isi ${a.nama}`} onClick={() => ke(a.akun)}>Lihat isi</Button>, lama = d.perantara.filter((p) => p.lama), tanda = (p: Perantara) => (p.lama ? <StatusBadge tone="warn">{angka(p.lama)} sudah lama</StatusBadge> : p.sisa ? <StatusBadge tone="info">{angka(p.sisa)} masih baru</StatusBadge> : <StatusBadge tone="pos">Bersih</StatusBadge>);
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Akun" />
            {d.perantara.length > 0 && <Section title="Akun perantara" subtitle={lama.length ? `${angka(lama.length)} dari ${angka(d.perantara.length)} akun menyimpan catatan lama yang belum berpasangan` : "Tidak ada sisa yang lama"}>
                <p className="fi-sect-in fi-small fi-muted" style={{ margin: 0 }}>Uang hanya lewat di akun ini, jadi saldonya mestinya kembali ke nol. Hitungannya dari catatan yang tersalin di sini.</p>
                <ResponsiveTable title="Akun perantara" count={d.perantara.length} rows={d.perantara} rowKey={(p) => p.akun} empty={{ title: "Belum ada" }}
                    columns={[{ key: "nama", header: "Nama akun", cell: (p) => <>{p.nama || "Belum terbaca"} <span className="fi-kode">{p.akun}</span>{p.pic && <><br /><span className="fi-small fi-muted">{p.pic}</span></>}</> }, { key: "saldo", header: "Saldo Accurate", align: "end", cell: (p) => uang(p.saldo) }, { key: "lama", header: "Nilai yang lama", align: "end", secondary: true, cell: (p) => (p.lama ? uang(p.nilaiLama) : "-") }, { key: "tertua", header: "Paling lama", secondary: true, cell: (p) => (p.tertua ? tanggalWita(p.tertua) : "-") }, { key: "status", header: "Status", cell: tanda }, { key: "aksi", header: "Tindakan", cell: lihat }]}
                    mobileItem={(p) => <ListItem nama={p.nama || p.akun} amount={uang(p.saldo)} title={p.lama ? `Yang lama ${uang(p.nilaiLama)}, sejak ${tanggalWita(p.tertua)}` : p.akun} badge={tanda(p)} onClick={() => ke(p.akun)} />} />
            </Section>}
            <Section title={`Saldo akun ${namaMasa(masa)}`} subtitle={d.tanggal ? `Per ${tanggalWita(d.tanggal)}, ${angka(d.rows.length)} akun` : undefined}>
                {!d.rows.length ? <EmptyState title="Saldo bulan ini belum tersalin" message="Accurate hanya memberi saldo hari ini, jadi saldo bulan yang sudah lewat sebelum pembacaan pertama tidak ada di sini." /> : <>
                    <div className="fi-sect-in"><div className="grid gap-3 sm:grid-cols-2" style={{ maxWidth: 640 }}>
                        <FormField label="Cari akun">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField>
                        <FormField label="Jenis akun">{(a) => <select {...a} className="fi-input" value={jenis} onChange={(e) => setJenis(e.target.value)}><option value="">Semua jenis</option>{Object.entries(JENIS_AKUN).filter(([k]) => ada.has(k)).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>}</FormField>
                    </div></div>
                    <ResponsiveTable title="Saldo akun" count={cocok.length} rows={tampil} rowKey={(r) => r.akun} empty={{ title: "Tidak ada akun yang cocok", message: "Ubah kata pencarian atau jenis akunnya." }}
                        columns={[{ key: "nama", header: "Nama akun", cell: (r) => <>{r.nama} <span className="fi-kode">{r.akun}</span><br /><span className="fi-small fi-muted">{jenisAkunTeks(r.jenis)}</span></> }, { key: "saldo", header: "Saldo", align: "end", cell: (r) => <b>{uang(r.saldo)}</b> }, { key: "ubah", header: "Berubah dari bulan lalu", align: "end", secondary: true, cell: (r) => (r.dulu === null ? "Belum ada pembanding" : uang(r.saldo - r.dulu)) }, { key: "jurnal", header: "Jurnal sendiri", align: "end", secondary: true, cell: (r: BarisSaldoAkun) => (r.jurnal ? angka(r.jurnal) : "-") }, { key: "aksi", header: "Tindakan", cell: lihat }]}
                        mobileItem={(r) => <ListItem nama={r.nama} amount={uang(r.saldo)} title={`${r.akun}, ${jenisAkunTeks(r.jenis).toLowerCase()}`} meta={r.dulu === null ? undefined : `Berubah ${uang(r.saldo - r.dulu)} dari bulan lalu`} onClick={() => ke(r.akun)} />} />
                    {lagi}</>}
            </Section>
        </div>
    );
}
function Rinci({ akun, masa, buka }: Dasar & { akun: string }) {
    const [load, ulang] = useBuku<IsiRinci>({ bagian: "rinci", akun, masa }), d = load.data, kembali = <Button onClick={() => buka({ bagian: "akun" })}>Kembali ke semua akun</Button>, p = d?.perantara ?? null, sisa = useSebagian(p?.sisa ?? [], akun), jurnal = useSebagian(d?.jurnal ?? [], akun);
    if (!d) return <div className="grid gap-4"><span className="fi-btnrow">{kembali}</span><Tunggu load={load} ulang={ulang} label="Isi akun" /></div>;
    return (
        <div className="grid gap-4">
            <span className="fi-btnrow">{kembali}</span>
            <Tunggu load={load} ulang={ulang} label="Isi akun" />
            <Section title={d.nama} subtitle={`${d.akun}, ${jenisAkunTeks(d.jenis).toLowerCase()}`}>
                <div className="fi-sect-in">{d.saldo.length ? <KeyValues items={d.saldo.slice(0, 7).map((s) => [tanggalWita(s.tanggal), uang(s.saldo)])} /> : <p className="fi-muted" style={{ margin: 0 }}>Saldo {namaMasa(masa)} belum tersalin.</p>}</div>
            </Section>
            {p && <Section title="Yang belum berpasangan" subtitle={p.jumlahSisa ? `${angka(p.jumlahSisa)} catatan, ${angka(p.lama.length)} lebih dari ${angka(p.hari)} hari${p.sejak ? `. Catatan tersalin sejak ${tanggalWita(p.sejak)}` : ""}` : "Semuanya sudah kembali ke nol"}>
                {p.jumlahSisa > p.sisa.length && <div className="fi-sect-in"><MessageStrip tone="info">{angka(p.sisa.length)} catatan pertama ditampilkan.</MessageStrip></div>}
                {p.sisa.length > 0 && <><ResponsiveTable title="Yang belum berpasangan" rows={sisa.tampil} rowKey={(g) => `${g.nomor}|${g.nilai}`} empty={{ title: "Belum ada" }}
                    columns={[{ key: "tanggal", header: "Tanggal", cell: (g) => tanggalWita(g.tanggal) }, { key: "nomor", header: "Nomor", cell: (g) => <span className="fi-kode">{g.nomor}</span> }, { key: "ket", header: "Keterangan", secondary: true, cell: (g) => g.ket || "-" }, { key: "nilai", header: "Nilai", align: "end", cell: (g) => <b>{uang(g.nilai)}</b> }]}
                    mobileItem={(g) => <ListItem doc={g.nomor} amount={uang(g.nilai)} title={g.ket || "Tanpa keterangan"} meta={tanggalWita(g.tanggal)} />} />{sisa.lagi}</>}
            </Section>}
            <Section title={`Jurnal ${namaMasa(masa)}`} subtitle={`Yang akunnya dipilih orang. Faktur, retur, dan pelunasan membentuk jurnalnya sendiri${d.jurnal.length >= 200 ? ". 200 yang bernilai paling besar ditampilkan" : ""}`}>
                {!d.jurnal.length ? <EmptyState title="Tidak ada jurnal di akun ini" /> : <><ResponsiveTable title="Jurnal" count={d.jurnal.length} rows={jurnal.tampil} rowKey={(j) => String(j.id)} empty={{ title: "Belum ada" }}
                    columns={[{ key: "tanggal", header: "Tanggal", cell: (j) => tanggalWita(j.tanggal) }, { key: "nomor", header: "Nomor", cell: (j) => <><span className="fi-kode">{j.nomor}</span><br /><span className="fi-small fi-muted">{JENIS_JURNAL[j.jenis]}</span></> }, { key: "ket", header: "Keterangan", secondary: true, cell: (j) => j.ket || "Tanpa keterangan" }, { key: "divisi", header: "Divisi", secondary: true, cell: (j) => j.divisi || "-" }, { key: "nilai", header: "Nilai", align: "end", cell: (j) => <b>{uang(j.nilai)}</b> }]}
                    mobileItem={(j) => <BarisPonsel doc={j.nomor} amount={uang(j.nilai)} title={j.ket || "Tanpa keterangan"} meta={`${tanggalWita(j.tanggal)}, ${JENIS_JURNAL[j.jenis].toLowerCase()}`} />} />{jurnal.lagi}</>}
            </Section>
        </div>
    );
}
