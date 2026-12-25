/*
 * Tujuan: Gudang pusat dan outlet satu jaringan NKA (owner Q1154). Pembelian: order, faktur, retur, dan penerimaan barang dari kode yang sudah disahkan. Outlet: hasil cek terakhir dan temuan yang belum beres.
 * Caller: ./Rincian. Dependensi: GET|POST /api/nka, lib/nka/aturan, lib/form-kontrol/saran-stok (butir cek), components/fiori. Main Functions: Pembelian, Outlet, Faktur, UbahTitik. Side Effects: HTTP.
 */
"use client";

import { useCallback, useState } from "react";
import { Button, EmptyState, ErrorState, KeyValues, MessageStrip, Section, Skeleton, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { BUTIR_OUTLET, tambahHari } from "@/lib/form-kontrol/saran-stok";
import { ALASAN_MIN, HARI, NAMA_MAKS } from "@/lib/nka/aturan";
import type { ButirCek, FakturNka, Titik } from "@/lib/nka/db";
import { hariIniWita, tanggalWita } from "@/lib/tampil";
import { BARIS, BELUM_TERMUAT, UL, URL_NKA, angka, rp, type Pilihan, type Rinci } from "./bersama";

const KIRIM = { menunggu: "belum sampai", diterima: "diterima lengkap", sebagian: "diterima sebagian", gagal: "gagal dikirim" } as const, TAMPIL = 50;
const sebutKirim = (b: NonNullable<Titik["beli"]>) => (Object.keys(KIRIM) as (keyof typeof KIRIM)[]).filter((k) => b[k] > 0).map((k) => `${angka(b[k])} ${KIRIM[k]}`).join(", ") || "Belum ada yang dicatat driver";
type Bagian = { r: Rinci; pilihan?: Pilihan; onTambah: () => void; onSelesai: (teks: string) => void };

export function Pembelian({ r, pilihan, onTambah, onSelesai }: Bagian) {
    const [buka, setBuka] = useState<string | null>(null), [ubah, setUbah] = useState<Titik | null>(null), lama = tambahHari(hariIniWita(), -HARI.tanpaFaktur), rows = r.titik.filter((t) => t.aktif && (t.jenis === "gudang" || t.kode));
    return (
        <Section title="Pembelian dan penerimaan barang" subtitle="Bulan ini" actions={r.hak.kelola && <Button onClick={onTambah}>Tambah gudang atau outlet</Button>}>
            {rows.length === 0 ? <EmptyState title="Belum ada gudang atau toko yang dihubungkan" message={r.hak.kelola ? "Tambahkan gudang pusatnya dan pilih kodenya di Accurate." : undefined} />
                : <div className="fi-sect-in"><ul aria-label="Pembelian dan penerimaan barang" style={UL}>{rows.map((t) => { const b = t.beli; return (
                    <li key={t.id} className="grid gap-2" style={BARIS}>
                        <span className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0" style={{ overflowWrap: "anywhere" }}><b>{t.nama}</b>{t.kode && <span className="fi-codes">{t.kode.label}</span>}</span>
                            {b?.terakhir && b.terakhir < lama && <StatusBadge tone="warn" wrap>Tanpa faktur {HARI.tanpaFaktur} hari terakhir</StatusBadge>}</span>
                        {b ? <KeyValues items={[["Order belum difakturkan", b.so > 0 ? `${angka(b.so)}, sejak ${tanggalWita(b.soDari)}` : "Tidak ada"], ["Faktur", b.faktur > 0 ? `${angka(b.faktur)}, ${rp(b.nilai)}` : "Belum ada"], ...(b.retur > 0 ? [["Retur", `${angka(b.retur)}, ${rp(b.nilaiRetur)}`] as [string, string]] : []), ["Penerimaan barang", sebutKirim(b)], ["Faktur terakhir", b.terakhir ? tanggalWita(b.terakhir) : "Belum pernah"]]} />
                            : <span className="fi-small">{t.kode ? "Kodenya menunggu disahkan, jadi pembeliannya belum ditampilkan." : "Belum dihubungkan ke kode Accurate."}</span>}
                        <div className="fi-btnrow">
                            {b && <Button aria-expanded={buka === t.id} aria-label={`${buka === t.id ? "Tutup" : "Lihat"} faktur ${t.nama}`} onClick={() => setBuka(buka === t.id ? null : t.id)}>{buka === t.id ? "Tutup faktur" : "Lihat faktur"}</Button>}
                            {r.hak.kelola && <Button variant="tertiary" aria-label={`Ubah ${t.nama}`} onClick={() => setUbah(t)}>Ubah</Button>}
                        </div>
                        {buka === t.id && <Faktur id={t.id} />}
                    </li>); })}</ul></div>}
            {ubah && <UbahTitik key={ubah.id} t={ubah} r={r} pilihan={pilihan} onTutup={() => setUbah(null)} onSelesai={onSelesai} />}
        </Section>
    );
}

function Faktur({ id }: { id: string }) {
    const [load, ulang] = useLoad(useCallback(() => baca(`${URL_NKA}?faktur=${id}`, (j) => (j as unknown as { rows: FakturNka[] }).rows, "Faktur gagal dimuat."), [id]));
    if (!load.data) return load.status === "galat" ? <ErrorState title="Faktur belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={3} label="Memuat faktur" />;
    if (load.data.length === 0) return <p className="fi-small" style={{ margin: 0 }}>Tidak ada faktur 60 hari terakhir.</p>;
    return (
        <div className="grid gap-1"><p className="fi-small" style={{ margin: 0 }}>Nomor PO toko ada di keterangan faktur. {load.data.length === 50 ? "50 faktur terbaru." : "60 hari terakhir."}</p>
            <ul aria-label="Faktur" style={UL}>{load.data.map((f) => <li key={f.nomor} className="grid" style={{ padding: "6px 0", overflowWrap: "anywhere" }}>
                <span className="flex flex-wrap justify-between gap-2"><span>{f.nomor}</span><span>{rp(f.nilai)}</span></span>
                <span className="fi-small">{tanggalWita(f.tanggal)}, {f.principal || "principal belum terbaca"}. {f.keterangan || "Tanpa keterangan"}{f.kirim ? `. Pengiriman ${KIRIM[f.kirim]}` : ""}</span></li>)}</ul></div>
    );
}

type Tampil = "perlu" | "semua";
export function Outlet({ r, pilihan, onTambah, onCek, onSelesai }: Bagian & { onCek: (titikId: string) => void }) {
    const outlet = r.titik.filter((t) => t.aktif && t.jenis === "outlet"), per = Map.groupBy(r.cek, (c) => c.titikId), lama = tambahHari(hariIniWita(), -HARI.cek);
    const temuan = (t: Titik) => (per.get(t.id) ?? []).filter((c) => c.hasil === "perlu_tindakan"), telat = (t: Titik) => !t.cekTerakhir || t.cekTerakhir < lama, perlu = outlet.filter((t) => telat(t) || temuan(t).length > 0);
    const [tampil, setTampil] = useState<Tampil>("perlu"), [cari, setCari] = useState(""), [batas, setBatas] = useState(TAMPIL), [buka, setBuka] = useState<string | null>(null), [ubah, setUbah] = useState<Titik | null>(null);
    const kata = cari.trim().toUpperCase(), rows = (tampil === "perlu" ? perlu : outlet).filter((t) => !kata || `${t.nama} ${t.alamat}`.toUpperCase().includes(kata)).sort((a, b) => temuan(b).length - temuan(a).length || (a.cekTerakhir ?? "").localeCompare(b.cekTerakhir ?? "") || a.nama.localeCompare(b.nama, "id"));
    const gudang = (t: Titik) => { const g = t.gudang, x = g && r.titik.find((v) => v.id === g.gudangId); return g && (g.status === "menunggu" ? `Gudang pemasok ${g.label}, menunggu disahkan` : `Gudang pemasok ${g.label}${x?.beli ? `, faktur terakhirnya ${tanggalWita(x.beli.terakhir)}` : ""}`); };
    return (
        <Section title="Outlet" subtitle={`${angka(outlet.length - perlu.length)} dari ${angka(outlet.length)} outlet beres`} actions={r.hak.kelola && <Button onClick={onTambah}>Tambah outlet</Button>}>
            {outlet.length === 0 ? <EmptyState title="Belum ada outlet" message={r.hak.kelola ? "Outlet yang tidak ada di Accurate didaftarkan namanya saja." : undefined} /> : <div className="fi-sect-in grid gap-3">
                <div className="grid gap-3 sm:grid-cols-2">
                    <FormField label="Tampilkan outlet">{(a) => <select {...a} className="fi-input" value={tampil} onChange={(e) => setTampil(e.target.value as Tampil)}><option value="perlu">Perlu dicek atau ada temuan ({angka(perlu.length)})</option><option value="semua">Semua outlet ({angka(outlet.length)})</option></select>}</FormField>
                    {outlet.length > 10 && <FormField label="Cari outlet">{(a) => <input {...a} type="search" className="fi-input" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField>}
                </div>
                {rows.length === 0 && <p style={{ margin: 0 }}>{kata ? "Tidak ada outlet dengan nama itu." : `Semua outlet sudah dicek ${HARI.cek} hari terakhir dan tidak ada temuan.`}</p>}
                <ul aria-label="Daftar outlet" style={UL}>{rows.slice(0, batas).map((t) => { const x = temuan(t), c = per.get(t.id) ?? []; return (
                    <li key={t.id} className="grid gap-2" style={BARIS}>
                        <span className="flex flex-wrap items-center justify-between gap-2"><b className="min-w-0" style={{ overflowWrap: "anywhere" }}>{t.nama}</b>{x.length > 0 ? <StatusBadge tone="neg">{angka(x.length)} temuan</StatusBadge> : telat(t) ? <StatusBadge tone="warn">{t.cekTerakhir ? "Perlu dicek lagi" : "Belum pernah dicek"}</StatusBadge> : <StatusBadge tone="pos">Beres</StatusBadge>}</span>
                        <span className="fi-small" style={{ overflowWrap: "anywhere" }}>{[t.alamat, gudang(t), t.cekTerakhir && `Terakhir dicek ${tanggalWita(t.cekTerakhir)} oleh ${t.cekOleh}`].filter(Boolean).join(". ") || "Alamat belum diisi"}.</span>
                        {t.lompatM !== null && <MessageStrip tone="warn" title="Lokasinya berpindah.">Dua pengecekan terakhir berjarak {angka(t.lompatM)} meter. Pastikan outletnya sama.</MessageStrip>}
                        {x.length > 0 && <ul aria-label={`Temuan ${t.nama}`} style={{ ...UL, paddingLeft: 0 }}>{x.map((v) => <Butir key={`${v.principal}${v.butir}`} c={v} />)}</ul>}
                        <div className="fi-btnrow">
                            {r.hak.cek && <Button variant="primary" aria-label={`Cek ${t.nama}`} disabled={r.principal.length === 0} disabledReason="Divisi Anda belum diatur. Hubungi Admin." onClick={() => onCek(t.id)}>Cek outlet</Button>}
                            {c.length > x.length && <Button aria-expanded={buka === t.id} aria-label={`${buka === t.id ? "Tutup" : "Lihat"} hasil cek ${t.nama}`} onClick={() => setBuka(buka === t.id ? null : t.id)}>{buka === t.id ? "Tutup hasil" : "Semua hasil"}</Button>}
                            {r.hak.kelola && <Button variant="tertiary" aria-label={`Ubah outlet ${t.nama}`} onClick={() => setUbah(t)}>Ubah</Button>}
                        </div>
                        {buka === t.id && <ul aria-label={`Hasil cek ${t.nama}`} style={UL}>{c.filter((v) => v.hasil === "sesuai").map((v) => <Butir key={`${v.principal}${v.butir}`} c={v} />)}</ul>}
                    </li>); })}</ul>
                {rows.length > batas && <div><Button onClick={() => setBatas(batas + TAMPIL)}>Tampilkan lagi ({angka(rows.length - batas)} outlet)</Button></div>}
            </div>}
            {ubah && <UbahTitik key={ubah.id} t={ubah} r={r} pilihan={pilihan} onTutup={() => setUbah(null)} onSelesai={onSelesai} />}
        </Section>
    );
}
const Butir = ({ c }: { c: ButirCek }) => (
    <li className="fi-small" style={{ padding: "3px 0", overflowWrap: "anywhere" }}><b>{BUTIR_OUTLET.find((b) => b.kode === c.butir)?.label ?? c.butir}</b>, {c.principal}: {c.hasil === "sesuai" ? "sesuai" : c.catatan ?? "perlu tindakan"}. {tanggalWita(c.tanggal)}, {c.oleh}{c.sumber === "kunjungan" ? " saat kunjungan" : ""}.
        {c.berfoto && <>{" "}<a href={`${URL_NKA}/foto?${new URLSearchParams({ sumber: c.sumber, id: c.id, butir: c.butir })}`} target="_blank" rel="noopener noreferrer">Lihat foto</a></>}</li>
);

/** Nama dan alamat, hubungan data, dan penutupan. Tiap bagian disimpan sendiri supaya akibatnya jelas. */
function UbahTitik({ t, r, pilihan, onTutup, onSelesai }: { t: Titik; r: Rinci; pilihan?: Pilihan; onTutup: () => void; onSelesai: (teks: string) => void }) {
    const [apa, setApa] = useState<"data" | "kode" | "gudang" | "tutup">("data"), [nama, setNama] = useState(t.nama), [alamat, setAlamat] = useState(t.alamat), [pilih, setPilih] = useState(""), [alasan, setAlasan] = useState("");
    const h = apa === "kode" ? t.kode : apa === "gudang" ? t.gudang : null, lepas = h !== null, gudang = r.titik.filter((x) => x.aktif && x.jenis === "gudang"), sebab = apa === "tutup" || lepas, gantiNama = Boolean(t.kode || t.gudang) && nama.trim().toUpperCase() !== t.nama;
    async function jalan() {
        await kirim(URL_NKA, apa === "data" ? { ubahTitik: { id: t.id, nama, alamat, semula: { nama: t.nama, alamat: t.alamat } } } : apa === "tutup" ? { ubahTitik: { id: t.id, tutup: true, alasan } } : lepas ? { hubungan: { ids: [h.id], aksi: "lepas", alasan } } : { hubungkan: { titikId: t.id, [apa === "kode" ? "kodeToko" : "gudangId"]: pilih } });
        onTutup(); onSelesai(apa === "data" ? `${nama.trim().toUpperCase()} tersimpan.${gantiNama ? " Hubungannya menunggu disahkan orang lain." : ""}` : apa === "tutup" ? `${t.nama} ditutup.` : lepas ? `${t.nama}: hubungannya dilepas.` : `${t.nama} dihubungkan dan menunggu disahkan orang lain.`);
    }
    return (
        <ConfirmDialog open onClose={onTutup} title={`Ubah ${t.nama}`} confirmLabel={{ data: "Simpan", kode: lepas ? "Lepas kode" : "Hubungkan kode", gudang: lepas ? "Lepas gudang" : "Hubungkan gudang", tutup: "Tutup" }[apa]} cancelLabel="Kembali" tone={sebab ? "negative" : undefined} onConfirm={jalan}
            confirmDisabled={apa === "data" ? nama.trim().length < 3 ? "Namanya minimal 3 huruf" : undefined : sebab ? alasan.trim().length < ALASAN_MIN ? `Tulis alasannya, minimal ${ALASAN_MIN} huruf` : undefined : pilih ? undefined : apa === "kode" ? "Pilih kode Accurate" : "Pilih gudangnya"}>
            <FormField label="Yang diubah">{(a) => <select {...a} className="fi-input" value={apa} onChange={(e) => { setApa(e.target.value as typeof apa); setPilih(""); setAlasan(""); }}><option value="data">Nama dan alamat</option><option value="kode">Kode Accurate{t.kode ? ` (${t.kode.label})` : ""}</option>{t.jenis === "outlet" && <option value="gudang">Gudang pemasok{t.gudang ? ` (${t.gudang.label})` : ""}</option>}<option value="tutup">Tutup {t.jenis} ini</option></select>}</FormField>
            {apa === "data" && <><FormField label="Nama" required>{(a) => <input {...a} className="fi-input" maxLength={NAMA_MAKS} value={nama} onChange={(e) => setNama(e.target.value)} />}</FormField><FormField label="Alamat">{(a) => <input {...a} className="fi-input" maxLength={300} value={alamat} onChange={(e) => setAlamat(e.target.value)} />}</FormField>
                {gantiNama && <MessageStrip tone="warn">Nama baru harus dicocokkan lagi oleh orang lain.{t.kode ? " Sampai disahkan, pembelian dan penerimaan barangnya tidak tampil." : ""}</MessageStrip>}</>}
            {apa === "kode" && !lepas && <FormField label="Kode Accurate" required help={!pilihan ? BELUM_TERMUAT : pilihan.kode.length === 0 ? "Semua kode NKA di Accurate sudah dihubungkan." : undefined}>{(a) => <select {...a} className="fi-input" value={pilih} onChange={(e) => setPilih(e.target.value)}><option value="">Pilih kode</option>{pilihan?.kode.map((k) => <option key={k.kode} value={k.kode}>{k.nama}, {k.kode}</option>)}</select>}</FormField>}
            {apa === "gudang" && !lepas && <FormField label="Gudang pemasok" required>{(a) => <select {...a} className="fi-input" value={pilih} onChange={(e) => setPilih(e.target.value)}><option value="">Pilih gudang</option>{gudang.map((g) => <option key={g.id} value={g.id}>{g.nama}</option>)}</select>}</FormField>}
            {sebab && <><MessageStrip tone="warn">{apa === "tutup" ? "Tidak tampil lagi di daftar, dan kode Accurate-nya dilepas. Hasil cek lama tetap tersimpan." : apa === "kode" ? "Pembelian dan penerimaan barangnya tidak tampil sampai dihubungkan dan disahkan lagi." : "Outlet ini tidak lagi dihubungkan ke gudang itu."}</MessageStrip>
                <FormField label="Alasan" required>{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={500} value={alasan} onChange={(e) => setAlasan(e.target.value)} />}</FormField></>}
        </ConfirmDialog>
    );
}
