/*
 * Tujuan: SRB sesudah terbit (owner Q1078, Q1079): yang masih berjalan, pemeriksaan barang di gudang, pencatatan nomor retur Accurate, dan yang sudah selesai.
 * Caller: ./Retur. Dependensi: POST batal|tutup|perpanjang|periksa|catat_accurate /api/retur, lib/retur/aturan, components/fiori. Main Functions: SrbJalan, Periksa, CatatAccurate, SrbSelesai. Side Effects: HTTP.
 */
"use client";

import Link from "next/link";
import { useState } from "react";
import { Button, MessageStrip, ResponsiveTable, StatusBadge, type Column } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { BarisPonsel, fotoKirim } from "@/app/(dashboard)/pengiriman/bersama";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { HARI_BERLAKU, HARI_BERLAKU_MAKS, LABEL_PERIKSA, lewatMasa, tahapRetur, type HasilPeriksaRetur } from "@/lib/retur/aturan";
import type { AmbilSrb, BarisSrb, SrbRinci } from "@/lib/retur/db";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { waktuWita } from "@/lib/tampil";
import type { DataRetur } from "./Retur";

type Props = { d: DataRetur; berubah: (teks: string) => void };
const laku = (aksi: string, isi: Record<string, unknown>) => kirim("/api/retur", { aksi, ...isi });
const jumlahAmbil = (b: BarisSrb) => b.ambil.reduce((n, a) => n + a.jumlah, 0), pernahDiambil = (s: SrbRinci) => s.baris.some((b) => b.ambil.length > 0), selisih = (s: SrbRinci) => s.baris.flatMap((b) => b.ambil.filter((a) => a.periksaHasil && a.periksaHasil !== "sesuai").map((a) => ({ b, a })));
const urlCetak = (s: SrbRinci) => `/api/pengiriman/cetak?srb=${s.id}`;
const cetak = (s: SrbRinci) => <a className="fi-btn fi-btn--tertiary" href={urlCetak(s)} target="_blank" rel="noopener noreferrer" aria-label={`Cetak ${s.nomor}`}>Cetak</a>;
const Barang = ({ s, hariIni }: { s: SrbRinci; hariIni: string }) => <>{s.baris.map((b) => { const t = tahapRetur({ status: "disetujui", jumlahDisetujui: b.jumlahDisetujui, ambil: b.ambil }, s, hariIni); return <span key={b.returId} style={{ display: "block" }}>{b.nama}<span className="fi-small" style={{ display: "block" }}>{jumlahAmbil(b)} dari {b.jumlahDisetujui} {b.satuan} diambil. {t.label}.</span></span>; })}</>;
const kolom = (hariIni: string): Column<SrbRinci>[] => [{ key: "toko", header: "Toko", cell: (s) => <>{s.toko}<span className="fi-codes">{s.principle}</span><a className="fi-small" href={urlCetak(s)} target="_blank" rel="noopener noreferrer">Cetak {s.nomor}</a></> }, { key: "barang", header: "Barang", cell: (s) => <Barang s={s} hariIni={hariIni} /> }];

type Ubah = { s: SrbRinci; aksi: "perpanjang" | "batal" | "tutup"; sampai: string; alasan: string } | null;
export function SrbJalan({ d, berubah, rows }: Props & { rows: SrbRinci[] }) {
    const [x, setX] = useState<Ubah>(null), JUDUL = { perpanjang: "Perpanjang", batal: "Batalkan", tutup: "Tutup sisa" };
    const buka = (s: SrbRinci, aksi: NonNullable<Ubah>["aksi"]) => setX({ s, aksi, sampai: tambahHari(d.hariIni, HARI_BERLAKU), alasan: "" });
    const aksi = (s: SrbRinci) => d.boleh.admin && <><Button variant="tertiary" onClick={() => buka(s, "perpanjang")} aria-label={`Perpanjang ${s.nomor}`}>Perpanjang</Button><Button variant="tertiary" onClick={() => buka(s, pernahDiambil(s) ? "tutup" : "batal")} aria-label={`${pernahDiambil(s) ? "Tutup sisa" : "Batalkan"} ${s.nomor}`}>{pernahDiambil(s) ? "Tutup sisa" : "Batalkan"}</Button></>;
    const berlaku = (s: SrbRinci) => (lewatMasa(s, d.hariIni) ? <StatusBadge tone="neg">{`Lewat ${tanggalPendek(s.berlakuSampai)}`}</StatusBadge> : `Sampai ${tanggalPendek(s.berlakuSampai)}`), bawa = (s: SrbRinci) => (s.perjalananId ? <Link href={`/pengiriman/${s.perjalananId}`}>{s.driver}</Link> : "Belum dibawa");
    return (
        <>
            <ResponsiveTable<SrbRinci> title="SRB berjalan" count={rows.length} rows={rows} rowKey={(s) => String(s.id)} empty={{ title: "Tidak ada SRB yang berjalan", message: "SRB diterbitkan dari permintaan yang sudah disetujui." }}
                columns={[...kolom(d.hariIni), { key: "berlaku", header: "Masa berlaku", cell: berlaku }, { key: "bawa", header: "Driver", secondary: true, cell: bawa }, { key: "aksi", header: "Tindakan", align: "end", cell: aksi }]}
                mobileItem={(s) => <BarisPonsel doc={s.nomor} title={s.toko} meta={<><Barang s={s} hariIni={d.hariIni} />{s.driver && `Driver ${s.driver}`}</>} badge={berlaku(s)} aksi={<>{cetak(s)}{aksi(s)}</>} />} />
            <ConfirmDialog open={x !== null} onClose={() => setX(null)} title={x ? `${JUDUL[x.aksi]} ${x.s.nomor}?` : ""} cancelLabel="Kembali" tone={x?.aksi === "perpanjang" ? "primary" : "negative"} confirmLabel={x ? (x.aksi === "batal" ? "Batalkan SRB" : JUDUL[x.aksi]) : ""}
                description={x?.aksi === "batal" ? "Barangnya kembali ke daftar yang belum ada SRB-nya." : x?.aksi === "tutup" ? "Yang belum diambil tidak jadi diretur. Yang sudah diambil tetap dicatat di Accurate." : undefined}
                confirmDisabled={!x ? undefined : x.aksi === "perpanjang" ? (x.sampai < d.hariIni || x.sampai > tambahHari(d.hariIni, HARI_BERLAKU_MAKS) ? `Masa berlaku paling lama ${HARI_BERLAKU_MAKS} hari` : undefined) : x.alasan.trim().length < 5 ? "Tulis alasannya (minimal 5 huruf)" : undefined}
                onConfirm={async () => { if (!x) return; await laku(x.aksi, { id: x.s.id, alasan: x.alasan, sampai: x.sampai }); setX(null); berubah(x.aksi === "perpanjang" ? `${x.s.nomor} berlaku sampai ${tanggalPendek(x.sampai)}.` : x.aksi === "batal" ? `${x.s.nomor} dibatalkan.` : `Sisa ${x.s.nomor} ditutup.`); }}>
                {x && (x.aksi === "perpanjang" ? <FormField label="Berlaku sampai" required>{(a) => <input {...a} type="date" className="fi-input" min={d.hariIni} max={tambahHari(d.hariIni, HARI_BERLAKU_MAKS)} value={x.sampai} onChange={(e) => setX({ ...x, sampai: e.target.value })} />}</FormField>
                    : <FormField label="Alasan" required>{(a) => <input {...a} className="fi-input" maxLength={300} value={x.alasan} onChange={(e) => setX({ ...x, alasan: e.target.value })} />}</FormField>)}
            </ConfirmDialog>
        </>
    );
}

type Diambil = { s: SrbRinci; b: BarisSrb; a: AmbilSrb };
/** Q1079: hitungan gudang berdiri sendiri. Selisih tidak menghentikan pekerjaan gudang, tetapi menahan pencatatan sampai Admin memutuskan. */
export function Periksa({ d, berubah, rows }: Props & { rows: Diambil[] }) {
    const [x, setX] = useState<Diambil & { hasil: HasilPeriksaRetur; jumlah: string; catatan: string } | null>(null), n = x ? angkaIsian(x.jumlah) : null;
    const aksi = (r: Diambil) => (d.boleh.gudang ? <Button onClick={() => setX({ ...r, hasil: "sesuai", jumlah: "", catatan: "" })} aria-label={`Periksa ${r.b.nama} ${r.s.nomor}`}>Periksa</Button> : null), diambil = (r: Diambil) => <>{r.a.jumlah} {r.b.satuan}{r.a.kondisi === "beda_kondisi" ? ", kondisi berbeda" : ""}{r.a.catatan && <span className="fi-small" style={{ display: "block" }}>{r.a.catatan}</span>}</>;
    const salah = !x ? undefined : n === null || n < 0 ? "Isi jumlah yang dihitung" : x.hasil === "sesuai" && n !== x.a.jumlah ? `Driver mencatat ${x.a.jumlah}. Pilih Jumlah kurang atau Jumlah lebih` : x.hasil === "kurang" && n >= x.a.jumlah ? "Jumlahnya tidak kurang" : x.hasil === "lebih" && n <= x.a.jumlah ? "Jumlahnya tidak lebih" : x.hasil !== "sesuai" && x.catatan.trim().length < 5 ? "Tulis apa yang berbeda (minimal 5 huruf)" : undefined;
    return (
        <>
            {rows.length > 0 && !d.boleh.gudang && <MessageStrip tone="info">Barang diperiksa petugas gudang.</MessageStrip>}
            <ResponsiveTable<Diambil> title="Menunggu diperiksa" count={rows.length} rows={rows} rowKey={(r) => String(r.a.id)} empty={{ title: "Tidak ada barang yang menunggu diperiksa", message: "Barang muncul di sini sesudah driver mencatat pengambilannya di toko." }}
                columns={[{ key: "barang", header: "Barang", cell: (r) => <>{r.b.nama}<span className="fi-codes">{r.b.kode}</span></> }, { key: "jumlah", header: "Dicatat driver", cell: diambil }, { key: "toko", header: "Toko", cell: (r) => <>{r.s.toko}<span className="fi-codes">{r.s.nomor}</span></> },
                    { key: "oleh", header: "Diambil", secondary: true, cell: (r) => <>{r.a.nama}, {waktuWita(r.a.pada)} WITA. <a href={fotoKirim(r.a.foto)} target="_blank" rel="noopener noreferrer">Lihat foto</a></> }, ...(d.boleh.gudang ? [{ key: "aksi", header: "Tindakan", align: "end" as const, cell: aksi }] : [])]}
                mobileItem={(r) => <BarisPonsel doc={r.s.nomor} title={r.b.nama} meta={<>{diambil(r)}. {r.s.toko}, {r.a.nama}. <a href={fotoKirim(r.a.foto)} target="_blank" rel="noopener noreferrer">Lihat foto</a></>} aksi={aksi(r)} />} />
            <ConfirmDialog open={x !== null} onClose={() => setX(null)} title={`Periksa ${x?.b.nama ?? ""}`} description={x ? `${x.s.nomor}, ${x.s.toko}. Hitung barangnya dulu, baru isi.` : undefined} confirmLabel="Simpan hasil periksa" confirmDisabled={salah}
                onConfirm={async () => { if (!x || salah) return; const h = await laku("periksa", { id: x.a.id, hasil: x.hasil, jumlah: n, catatan: x.catatan }); setX(null); berubah(h.selesai ? `${x.s.nomor} selesai diperiksa dan bisa dicatat di Accurate.` : `${x.b.nama} selesai diperiksa.`); }}>
                {x && <div className="grid gap-3">
                    <FormField label={`Jumlah yang dihitung (${x.b.satuan})`} required>{(a) => <input {...a} className="fi-input fi-tnum" inputMode="decimal" value={x.jumlah} onChange={(e) => setX({ ...x, jumlah: e.target.value })} />}</FormField>
                    <FormField label="Hasil" required>{(a) => <select {...a} className="fi-input" value={x.hasil} onChange={(e) => setX({ ...x, hasil: e.target.value as HasilPeriksaRetur })}>{Object.entries(LABEL_PERIKSA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</FormField>
                    {x.hasil !== "sesuai" && <><MessageStrip tone="warn">Pisahkan barangnya di karantina. Pencatatan returnya menunggu keputusan Admin.</MessageStrip>
                        <FormField label="Apa yang berbeda" required>{(a) => <textarea {...a} className="fi-input" rows={2} maxLength={300} value={x.catatan} onChange={(e) => setX({ ...x, catatan: e.target.value })} />}</FormField></>}
                </div>}
            </ConfirmDialog>
        </>
    );
}

const Selisih = ({ s }: { s: SrbRinci }) => { const x = selisih(s); return x.length ? <ul className="fi-small" style={{ margin: "4px 0 0", paddingLeft: 18 }}>{x.map(({ b, a }) => <li key={a.id}>{b.nama}: {LABEL_PERIKSA[a.periksaHasil!].toLowerCase()}, dihitung {a.periksaJumlah} dari {a.jumlah}. {a.periksaCatatan}</li>)}</ul> : null; };
export function CatatAccurate({ d, berubah, rows }: Props & { rows: SrbRinci[] }) {
    const [x, setX] = useState<{ s: SrbRinci; nomor: string; keputusan: string } | null>(null), beda = x ? selisih(x.s).length : 0;
    const aksi = (s: SrbRinci) => d.boleh.admin && <Button variant="primary" onClick={() => setX({ s, nomor: "", keputusan: "" })} aria-label={`Catat nomor retur ${s.nomor}`}>Catat nomor retur</Button>, periksa = (s: SrbRinci) => (selisih(s).length ? <><StatusBadge tone="warn">Ada selisih</StatusBadge><Selisih s={s} /></> : <StatusBadge tone="pos">Sesuai</StatusBadge>);
    return (
        <>
            {rows.length > 0 && <MessageStrip tone="info">Buat dulu dokumen returnya di Accurate, lalu tulis nomornya di sini. Nomor diterima bila toko dan divisinya cocok dengan SRB.</MessageStrip>}
            <ResponsiveTable<SrbRinci> title="Barang di gudang, belum tercatat" count={rows.length} rows={rows} rowKey={(s) => String(s.id)} empty={{ title: "Tidak ada retur yang menunggu dicatat", message: "SRB muncul di sini sesudah semua barangnya diperiksa gudang." }}
                columns={[...kolom(d.hariIni), { key: "periksa", header: "Hasil periksa", cell: periksa }, { key: "aksi", header: "Tindakan", align: "end", cell: aksi }]} mobileItem={(s) => <BarisPonsel doc={s.nomor} title={s.toko} meta={<><Barang s={s} hariIni={d.hariIni} />{periksa(s)}</>} aksi={<>{cetak(s)}{aksi(s)}</>} />} />
            <ConfirmDialog open={x !== null} onClose={() => setX(null)} title={`Catat nomor retur ${x?.s.nomor ?? ""}`} description={x ? `${x.s.toko}, ${x.s.principle}` : undefined} confirmLabel="Simpan nomor" confirmDisabled={!x?.nomor.trim() ? "Isi nomor retur Accurate" : beda && x.keputusan.trim().length < 10 ? "Tulis keputusan atas selisihnya (minimal 10 huruf)" : undefined}
                onConfirm={async () => { if (!x) return; await laku("catat_accurate", { id: x.s.id, nomor: x.nomor, keputusan: x.keputusan }); setX(null); berubah(`${x.s.nomor} selesai dengan ${x.nomor.trim().toUpperCase()}.`); }}>
                {x && <div className="grid gap-3">
                    <FormField label="Nomor retur di Accurate" required>{(a) => <input {...a} className="fi-input" maxLength={60} autoCapitalize="characters" value={x.nomor} onChange={(e) => setX({ ...x, nomor: e.target.value })} />}</FormField>
                    {beda > 0 && <><Selisih s={x.s} /><FormField label="Keputusan atas selisih" required>{(a) => <textarea {...a} className="fi-input" rows={2} maxLength={300} value={x.keputusan} onChange={(e) => setX({ ...x, keputusan: e.target.value })} />}</FormField></>}
                </div>}
            </ConfirmDialog>
        </>
    );
}

export function SrbSelesai({ d, rows }: Props & { rows: SrbRinci[] }) {
    const akhir = (s: SrbRinci) => (s.returAccurate ? <StatusBadge tone="pos">{s.returAccurate}</StatusBadge> : <StatusBadge tone="neu">{s.status === "dibatalkan" ? "Dibatalkan" : "Ditutup, tidak diambil"}</StatusBadge>);
    return <ResponsiveTable<SrbRinci> title="Selesai, 30 hari terakhir" count={rows.length} rows={rows} rowKey={(s) => String(s.id)} empty={{ title: "Belum ada SRB yang selesai" }}
        columns={[...kolom(d.hariIni), { key: "akhir", header: "Retur Accurate", cell: (s) => <>{akhir(s)}{s.alasan && <span className="fi-small" style={{ display: "block" }}>{s.alasan}</span>}</> }]} mobileItem={(s) => <BarisPonsel doc={s.nomor} title={s.toko} meta={s.alasan ?? s.principle} badge={akhir(s)} aksi={cetak(s)} />} />;
}
