/*
 * Tujuan: Aturan beli (owner Q444, Q446, Q448, Q454, Q455, Q467): jarak pesan, stok pengaman, lama kirim, minimum, kelipatan, barang yang tidak dibeli lagi, dan barang pembanding; serta mengesahkan usulan stok pengaman.
 * Caller: ./Pembelian (hanya pembelian.atur). Dependensi: GET /api/pembelian?bagian=aturan|pilihan|saran, POST aturan|pengaman. Main Functions: Atur (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS, pesan, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu, angkaIsian, keIsian, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, EmptyState, ListItem, MessageStrip, ResponsiveTable, Section } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { rupiah } from "@/lib/laporan-harian/ui";
import { BAWAAN, type AturanBeli, type JenisAturan } from "@/lib/pembelian/aturan";
import type { HasilSaranBeli } from "@/lib/pembelian/saran";
import { CariBarangBeli, angka, tindak, useBeli, type Dasar, type PilihanBeli } from "./bersama";

type Baris = AturanBeli & { nama: string; diubahNama: string };
const JENIS: Record<JenisAturan, string> = { divisi: "Divisi", pemasok: "Pemasok", barang: "Barang" };
const uraian = (a: AturanBeli) => [a.berhenti && `Tidak dibeli lagi: ${a.alasan}`, a.kebutuhanHari !== null && `pesan tiap ${a.kebutuhanHari} hari`, a.pengamanHari !== null && `stok pengaman ${a.pengamanHari} hari`, a.kirimHari !== null && `lama kirim ${a.kirimHari} hari`, a.minimum !== null && `minimum ${angka(a.minimum, 4)}`, a.kelipatan !== null && `kelipatan ${angka(a.kelipatan, 4)}`, a.minimumNilai !== null && `minimum pesanan ${rupiah(a.minimumNilai)}`, a.bandingItemNo && `memakai ${a.bandingPersen}% penjualan ${a.bandingItemNo}`].filter(Boolean).join(", ") || "Mengikuti aturan umum";
export default function Atur({ hak, kabar, jaga }: Dasar) {
    const [load, ulang] = useBeli<{ rows: Baris[] }>({ bagian: "aturan" }), [pilihan] = useBeli<PilihanBeli>({ bagian: "pilihan" }), [ubah, setUbah] = useState<Partial<Baris> | null>(null), d = load.data;
    return (
        <div className="grid gap-4">
            <Section title="Aturan beli" subtitle={`Tanpa aturan: pesan tiap ${BAWAAN.kebutuhan} hari, lama kirim ${BAWAAN.kirim} hari, stok pengaman ${BAWAAN.pengaman} hari, kelipatan satuan terbesar`} actions={<Button onClick={() => setUbah({})}>Tambah aturan</Button>}>
                <Tunggu load={load} ulang={ulang} label="Aturan beli" />
                {d && (d.rows.length === 0 ? <EmptyState title="Belum ada aturan khusus" message="Aturan barang didahulukan dari aturan pemasok, dan aturan pemasok dari aturan divisi." />
                    : <ul style={POLOS}>{d.rows.map((r) => <li key={`${r.jenis}|${r.kode}`}><ListItem nama={r.nama} title={uraian(r)} meta={`${JENIS[r.jenis]}${r.jenis === "barang" ? ` ${r.kode}` : ""}, diubah ${r.diubahNama}`} onClick={() => setUbah(r)} /></li>)}</ul>)}
            </Section>
            <Pengaman divisi={pilihan.data?.divisi ?? []} kabar={(t) => { ulang(); kabar(t); }} />
            {ubah && pilihan.data && <FormAturan awal={ubah} p={pilihan.data} harga={hak.harga} jaga={jaga} onTutup={() => setUbah(null)} onJadi={(n) => { setUbah(null); ulang(); kabar(`Aturan ${n} tersimpan.`); }} />}
        </div>
    );
}
const teks = (n: number | null | undefined) => (n == null ? "" : keIsian(n));
function FormAturan({ awal, p, harga, jaga, onTutup, onJadi }: { awal: Partial<Baris>; p: PilihanBeli; harga: boolean; jaga: Jaga; onTutup: () => void; onJadi: (nama: string) => void }) {
    const semula = { jenis: awal.jenis ?? "divisi" as JenisAturan, kode: awal.kode ?? "", nama: awal.nama ?? "", kebutuhanHari: teks(awal.kebutuhanHari), pengamanHari: teks(awal.pengamanHari), kirimHari: teks(awal.kirimHari), minimum: teks(awal.minimum), kelipatan: teks(awal.kelipatan), minimumNilai: teks(awal.minimumNilai), berhenti: awal.berhenti ?? false, alasan: awal.alasan ?? "", banding: awal.bandingItemNo ? { no: awal.bandingItemNo, nama: awal.bandingItemNo } : null, bandingPersen: teks(awal.bandingPersen) };
    const [f, setF] = useState(semula), barang = f.jenis === "barang", tetap = Boolean(awal.kode), angkaKe = (t: string) => (t.trim() ? angkaIsian(t) ?? NaN : null), salah = [f.kebutuhanHari, f.pengamanHari, f.kirimHari, f.minimum, f.kelipatan, f.minimumNilai, f.bandingPersen].some((x) => Number.isNaN(angkaKe(x)));
    const isian = (k: "kebutuhanHari" | "pengamanHari" | "kirimHari" | "minimum" | "kelipatan" | "minimumNilai" | "bandingPersen", label: string, help?: string) => <FormField label={label} help={help}>{(a) => <input {...a} inputMode="decimal" autoComplete="off" className="fi-input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}</FormField>;
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={tetap ? `Aturan ${f.nama}` : "Tambah aturan beli"} description="Kosongkan isian yang mengikuti aturan umum." confirmLabel="Simpan aturan" confirmDisabled={!f.kode ? "Pilih divisi, pemasok, atau barangnya" : salah ? "Ada isian yang bukan angka" : undefined}
            onConfirm={async () => { await tindak("aturan", { jenis: f.jenis, kode: f.kode, kebutuhanHari: angkaKe(f.kebutuhanHari), pengamanHari: angkaKe(f.pengamanHari), kirimHari: angkaKe(f.kirimHari), minimum: angkaKe(f.minimum), kelipatan: angkaKe(f.kelipatan), minimumNilai: angkaKe(f.minimumNilai), berhenti: f.berhenti, alasan: f.alasan, bandingItemNo: f.banding?.no ?? "", bandingPersen: angkaKe(f.bandingPersen) }); onJadi(f.nama || f.kode); }}>
            {!tetap && <Isian><FormField label="Berlaku untuk" required>{(a) => <select {...a} className="fi-input" value={f.jenis} onChange={(e) => setF({ ...semula, jenis: e.target.value as JenisAturan })}>{(Object.keys(JENIS) as JenisAturan[]).map((j) => <option key={j} value={j}>{JENIS[j]}</option>)}</select>}</FormField>
                {!barang && <FormField label={JENIS[f.jenis]} required>{(a) => <select {...a} className="fi-input" value={f.kode} onChange={(e) => setF({ ...f, kode: e.target.value, nama: e.target.value })}><option value="">Pilih {JENIS[f.jenis].toLowerCase()}</option>{(f.jenis === "divisi" ? p.divisi : [...new Set(p.pemasok.map((x) => x.pemasok))].sort()).map((x) => <option key={x}>{x}</option>)}</select>}</FormField>}</Isian>}
            {!tetap && barang && <CariBarangBeli divisi="" nilai={f.kode ? { no: f.kode, nama: f.nama } : null} onUbah={(b) => setF({ ...f, kode: b?.no ?? "", nama: b?.nama ?? "" })} />}
            <Isian>{isian("kebutuhanHari", "Pesan lagi tiap (hari)", `Umum: ${BAWAAN.kebutuhan} hari.`)}{isian("pengamanHari", "Stok pengaman (hari)", `Umum: ${BAWAAN.pengaman} hari.`)}{isian("kirimHari", "Lama kirim (hari)", `Dari pesan sampai barang datang. Umum: ${BAWAAN.kirim} hari, atau menurut pesanan yang sudah datang.`)}
                {!barang && harga && isian("minimumNilai", "Minimum satu pesanan (Rp)", "Sebelum PPN.")}{barang && isian("minimum", "Minimum pesan", "Dalam satuan terkecil.")}{barang && isian("kelipatan", "Kelipatan pesan", "Dalam satuan terkecil. Umum: isi satuan terbesar.")}</Isian>
            {barang && <><label className="fi-check"><input type="checkbox" checked={f.berhenti} onChange={(e) => setF({ ...f, berhenti: e.target.checked })} /> Tidak dibeli lagi</label>
                {f.berhenti && <FormField label="Alasannya" required>{(a) => <input {...a} className="fi-input" maxLength={200} value={f.alasan} onChange={(e) => setF({ ...f, alasan: e.target.value })} />}</FormField>}
                <CariBarangBeli divisi="" label="Barang pembanding atau kode lamanya" nilai={f.banding} onUbah={(b) => setF({ ...f, banding: b && { no: b.no, nama: b.nama } })} />
                {f.banding && isian("bandingPersen", "Persen dari penjualan pembandingnya", "Dipakai selama barang ini belum punya penjualan. Bila pembandingnya sudah tidak dibeli lagi, penjualan dan sisa stoknya terus ditambahkan ke barang ini.")}</>}
        </DialogIsian>
    );
}

/** Usulan dihitung dari naik turunnya penjualan selama jarak pesan dan lama kirimnya; baru dipakai sesudah disetujui (Q446). */
function Pengaman({ divisi: daftar, kabar }: { divisi: string[]; kabar: (t: string) => void }) {
    const [divisi, setDivisi] = useState("");
    return <Section title="Usulan stok pengaman" subtitle="Dihitung per barang dari naik turunnya penjualan, dan dipakai sesudah disetujui">
        <div className="fi-sect-in" style={{ maxWidth: 320 }}><FormField label="Divisi">{(a) => <select {...a} className="fi-input" value={divisi} onChange={(e) => setDivisi(e.target.value)}><option value="">Pilih divisi</option>{daftar.map((x) => <option key={x}>{x}</option>)}</select>}</FormField></div>
        {divisi && <DaftarUsulan key={divisi} divisi={divisi} kabar={kabar} />}
    </Section>;
}
function DaftarUsulan({ divisi, kabar }: { divisi: string; kabar: (t: string) => void }) {
    const [load, ulang] = useBeli<HasilSaranBeli>({ bagian: "saran", divisi }), [pilih, setPilih] = useState<ReadonlySet<string>>(new Set()), [sibuk, setSibuk] = useState(false), [salah, setSalah] = useState(""), rows = (load.data?.rows ?? []).filter((r) => r.usulPengaman !== null && r.usulPengaman !== r.pengamanHari && r.keadaan !== "berhenti"), s = useSebagian(rows, divisi), sah = rows.filter((r) => pilih.has(r.no));
    if (!load.data) return <Tunggu load={load} ulang={ulang} label="Usulan stok pengaman" />;
    async function setujui() {
        setSibuk(true); setSalah("");
        try { const h = await tindak("pengaman", { isi: sah.map((r) => ({ itemNo: r.no, hari: r.usulPengaman })) }); setPilih(new Set()); ulang(); kabar(`Stok pengaman ${String(h.barang)} barang disetujui.`); } catch (e) { setSalah(pesan(e)); }
        setSibuk(false);
    }
    return <>
        <ResponsiveTable title="Barang" count={rows.length} rows={s.tampil} rowKey={(r) => r.no} status={load.status} error={load.error} onRetry={ulang} selected={pilih} onSelectedChange={setPilih} rowLabel={(r) => `Pilih ${r.nama}`}
            columns={[{ key: "nama", header: "Barang", cell: (r) => <>{r.nama} <span className="fi-kode">{r.no}</span></> }, { key: "kini", header: "Sekarang", align: "end", cell: (r) => `${r.pengamanHari} hari` }, { key: "usul", header: "Usulan", align: "end", cell: (r) => `${r.usulPengaman} hari` }]}
            mobileItem={(r) => <ListItem doc={r.no} title={r.nama} amount={`${r.usulPengaman} hari`} meta={`sekarang ${r.pengamanHari} hari`} />}
            empty={{ title: "Tidak ada usulan", message: "Stok pengaman sudah sesuai, atau penjualannya terlalu jarang untuk dihitung." }} />
        {s.lagi}
        {salah && <MessageStrip tone="neg" title="Belum tersimpan.">{salah}</MessageStrip>}
        {rows.length > 0 && <div className="fi-sect-in"><div className="fi-btnrow"><Button variant="primary" busy={sibuk} disabled={!sah.length} disabledReason="Pilih barangnya dulu" count={sah.length || undefined} onClick={() => void setujui()}>Setujui usulan</Button><Button variant="tertiary" onClick={() => setPilih(new Set(sah.length === rows.length ? [] : rows.map((r) => r.no)))}>{sah.length === rows.length ? "Batalkan pilihan" : `Pilih semua (${rows.length})`}</Button></div></div>}
    </>;
}
