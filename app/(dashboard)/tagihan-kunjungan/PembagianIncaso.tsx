/*
 * Tujuan: Pembagian Incaso (owner 26 Des 2026: "setiap Incaso menangani sales yang berbeda"): sales mana yang dipegang tiap Incaso, dan toko khusus yang
 *   dipegang satu Incaso siapa pun salesnya. Diubah per baris, ditempel dari Excel, atau ganti nama Incaso sekaligus.
 *   Pemegang users.manage juga mengaitkan akun ke Incaso (owner 30 Des 2026): akun itu lalu hanya melihat bagiannya. Tersimpan begitu dipilih.
 * Caller: ./TagihanKunjungan.tsx (bagian "Pembagian Incaso"). Dependensi: POST /api/form-kontrol/tagihan/incaso, lib/form-kontrol/incaso, components/fiori.
 * Main Functions: PembagianIncaso (default). Side Effects: HTTP tulis pembagian.
 */
"use client";

import { useState } from "react";
import { Button, ListItem, MessageStrip, Nama, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { FormField, useUnsavedGuard } from "@/components/fiori/interactive";
import { PANJANG_NAMA, rapikanNama, uraiTempelan, type AkunIncaso, type Bagian } from "@/lib/form-kontrol/incaso";
import { sebabHttp } from "@/lib/tampil";

const DAFTAR = "daftar-incaso";

export default function PembagianIncaso({ bagian, nama, bolehUbah, akun, muatUlang }: { bagian: Bagian[]; nama: string[]; bolehUbah: boolean; /** Hanya dikirim ke pengelola user. */ akun?: AkunIncaso[]; muatUlang: () => void }) {
    const [draf, setDraf] = useState<Record<string, string>>({}), [tempel, setTempel] = useState(""), [dari, setDari] = useState(""), [ke, setKe] = useState("");
    const [sibuk, setSibuk] = useState(""), [salah, setSalah] = useState(""), [kabar, setKabar] = useState("");
    const kunci = (b: Bagian) => `${b.jenis}|${b.kode}`, isi = (b: Bagian) => draf[kunci(b)] ?? b.incaso ?? "";
    const ubahan = bagian.filter((b) => rapikanNama(isi(b)) !== (b.incaso ?? "")), hasilTempel = uraiTempelan(tempel);
    useUnsavedGuard(ubahan.length > 0 || tempel.trim() !== "");

    async function kirim(tombol: string, body: unknown, jadi: () => void) {
        setSibuk(tombol); setSalah(""); setKabar("");
        try {
            const r = await fetch("/api/form-kontrol/tagihan/incaso", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
            const d = await r.json().catch(() => null) as { ok?: boolean; berubah?: number; error?: string } | null;
            if (!r.ok || !d?.ok) { setSalah(d?.error ?? `Belum tersimpan. ${sebabHttp(r.status)}`); return; }
            jadi(); setKabar(d.berubah ? `${d.berubah} pembagian tersimpan.` : "Tidak ada yang berubah."); muatUlang();
        } catch { setSalah(`Belum tersimpan. ${sebabHttp(0)}`); } finally { setSibuk(""); }
    }
    const isian = (b: Bagian) => bolehUbah
        ? <input className="fi-input" list={DAFTAR} maxLength={PANJANG_NAMA} aria-label={`Incaso untuk ${b.nama}`} placeholder="Belum dibagi" value={isi(b)} onChange={(e) => setDraf({ ...draf, [kunci(b)]: e.target.value })} />
        : b.incaso ?? <StatusBadge tone="warn">Belum dibagi</StatusBadge>;
    const pilihAkun = (a: AkunIncaso) => <>
        <select className="fi-input" aria-label={`Incaso akun ${a.nama}`} value={a.incaso ?? ""} disabled={sibuk !== ""}
            onChange={(e) => void kirim(`akun-${a.id}`, { aksi: "akun", userId: a.id, incaso: e.target.value || null }, () => undefined)}>
            <option value="">Lihat semua</option>
            {[...new Set([...nama, ...(a.incaso ? [a.incaso] : [])])].map((n) => <option key={n} value={n}>Hanya {n}</option>)}
        </select>
        {a.incaso && !nama.includes(a.incaso) && <StatusBadge tone="warn" wrap>{a.incaso} tidak memegang sales, akun ini melihat daftar kosong</StatusBadge>}
    </>;
    const tabel = (jenis: Bagian["jenis"], judul: string, ket: string, kosong: { title: string; message: string }) => {
        const rows = bagian.filter((b) => b.jenis === jenis).sort((a, b) => Number(Boolean(a.incaso)) - Number(Boolean(b.incaso)) || (a.incaso ?? "").localeCompare(b.incaso ?? "", "id", { numeric: true }) || a.nama.localeCompare(b.nama, "id"));
        return <ResponsiveTable<Bagian> title={judul} count={rows.length} rows={rows} rowKey={kunci} actions={<span className="fi-small">{ket}</span>} empty={kosong}
            columns={[{ key: "nama", header: jenis === "sales" ? "Sales" : "Toko", cell: (b) => <><b><Nama tanpaKode>{b.nama}</Nama></b><div className="fi-small fi-subtle fi-mono">{b.kode}</div></> }, { key: "incaso", header: "Dipegang Incaso", cell: isian }]}
            mobileItem={(b) => <ListItem nama={b.nama} title={b.kode} meta={isian(b)} />} />;
    };
    return (
        <div className="grid grid-cols-1 gap-4">
            <datalist id={DAFTAR}>{nama.map((n) => <option key={n} value={n} />)}</datalist>
            {!bolehUbah && <MessageStrip tone="info" title="Hanya bisa dilihat.">Pembagian Incaso hanya bisa diubah Admin Incaso dan Admin Sales.</MessageStrip>}
            {salah && <MessageStrip tone="neg" title="Gagal menyimpan." onClose={() => setSalah("")}>{salah}</MessageStrip>}
            {kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
            {bolehUbah && ubahan.length > 0 && <MessageStrip tone="warn" title={`${ubahan.length} perubahan belum disimpan.`}>
                <span className="fi-btnrow"><Button variant="primary" busy={sibuk === "simpan"} onClick={() => void kirim("simpan", { aksi: "simpan", rows: ubahan.map((b) => ({ kode: b.kode, incaso: rapikanNama(isi(b)) || null })) }, () => setDraf({}))}>Simpan pembagian</Button>
                    <Button variant="tertiary" onClick={() => setDraf({})}>Batal</Button></span></MessageStrip>}
            {tabel("sales", "Sales", "Semua nota yang dibawa sales ini dipegang Incaso tersebut, kecuali nota toko khusus.", { title: "Belum ada sales", message: "Sales muncul di sini sesudah rute JKS-nya aktif." })}
            {tabel("toko", "Toko khusus", "Dipegang satu Incaso, siapa pun salesnya. Kosongkan untuk mengembalikan toko ke Incaso salesnya.", { title: "Belum ada toko khusus", message: "Tambahkan lewat tempelan dari Excel di bawah." })}
            {akun && <ResponsiveTable<AkunIncaso> title="Akun Incaso" count={akun.length} rows={akun} rowKey={(a) => a.id}
                actions={<span className="fi-small">Akun yang dikaitkan hanya melihat dan mengubah tagihan yang dipegang Incaso itu. Tersimpan begitu dipilih.</span>}
                empty={{ title: "Belum ada akun", message: "Akun muncul di sini sesudah punya izin membuka Tagihan Kunjungan." }}
                columns={[{ key: "akun", header: "Akun", cell: (a) => <><b>{a.nama}</b><div className="fi-small fi-subtle">{a.email}</div></> }, { key: "incaso", header: "Yang dilihat", cell: pilihAkun }]}
                mobileItem={(a) => <ListItem title={a.nama} doc={a.email} meta={pilihAkun(a)} />} />}
            {bolehUbah && <Section title="Tempel dari Excel" subtitle="Dua kolom: kode sales atau kode toko, lalu nama Incaso">
                <form className="fi-sect-in grid grid-cols-1 gap-3" onSubmit={(e) => { e.preventDefault(); void kirim("tempel", { aksi: "simpan", rows: hasilTempel.rows }, () => setTempel("")); }}>
                    <FormField label="Isi dua kolom" help="Hanya dua kolom pertama yang dibaca. Nama kosong atau tanda - berarti pembagiannya dilepas." error={hasilTempel.ganda.length ? `Kode ini tertulis dua kali dengan Incaso berbeda: ${hasilTempel.ganda.slice(0, 8).join(", ")}.` : undefined}>
                        {(a) => <textarea {...a} className="fi-input fi-mono" rows={6} value={tempel} onChange={(e) => setTempel(e.target.value)} />}
                    </FormField>
                    <span className="fi-btnrow"><Button type="submit" busy={sibuk === "tempel"} disabled={!hasilTempel.rows.length || hasilTempel.ganda.length > 0} disabledReason={hasilTempel.ganda.length ? "Betulkan kode yang tertulis dua kali" : "Tempel isinya dulu"}>
                        {hasilTempel.rows.length ? `Simpan ${hasilTempel.rows.length} baris` : "Simpan"}</Button></span>
                </form>
            </Section>}
            {bolehUbah && nama.length > 0 && <Section title="Ganti nama Incaso" subtitle="Semua sales, toko, dan akunnya ikut">
                <form className="fi-sect-in flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void kirim("nama", { aksi: "ganti_nama", dari: dari || nama[0], ke }, () => { setKe(""); setDari(""); }); }}>
                    <FormField label="Nama sekarang">{(a) => <select {...a} className="fi-input" value={dari || nama[0]} onChange={(e) => setDari(e.target.value)}>{nama.map((n) => <option key={n}>{n}</option>)}</select>}</FormField>
                    <FormField label="Nama baru">{(a) => <input {...a} className="fi-input" maxLength={PANJANG_NAMA} value={ke} onChange={(e) => setKe(e.target.value)} />}</FormField>
                    <Button type="submit" busy={sibuk === "nama"} disabled={!rapikanNama(ke)} disabledReason="Isi nama yang baru">Ganti nama</Button>
                </form>
            </Section>}
        </div>
    );
}
