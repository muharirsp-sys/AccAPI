/*
 * Tujuan: Dialog Admin memutus satu permintaan retur yang diajukan sebelum 28 Des 2026 (owner Q983, Q1077; sejak itu keputusannya otomatis, lib/retur/sisa) dan menolak keputusan otomatis sebelum SRB terbit: faktur yang memuat barang itu di semua divisi toko yang sama, nama lama barangnya, permintaan sebelumnya, dan retur terakhir toko itu di Accurate, lalu
 *   jumlah yang disetujui dan faktur asalnya. Tidak ada faktur yang dipilihkan sistem.
 * Caller: tabs/TabTindakLanjut.tsx, app/(dashboard)/retur/Permintaan.tsx. Dependensi: GET /api/retur?telusur=, POST /api/form-kontrol/retur, ./retur-ui, components/fiori. Main Functions: PutusanRetur, TolakRetur. Side Effects: HTTP.
 */
"use client";

import { useCallback, useState } from "react";
import { KeyValues, MessageStrip } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { labelKondisiRetur, teksJumlah } from "@/lib/form-kontrol/saran-stok";
import { namaSaja } from "@/lib/nama";
import type { Telusur } from "@/lib/retur/db";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { kirimFk } from "./lapangan";
import { RINGKAS_SISA, STATUS_RETUR, type BarisRetur } from "./retur-ui";

export function PutusanRetur({ r, onTutup, onJadi }: { r: BarisRetur; onTutup: () => void; onJadi: (teks: string) => void }) {
    const [load, ulang] = useLoad(useCallback(() => baca(`/api/retur?telusur=${encodeURIComponent(r.id)}`, (j) => j as unknown as Telusur, "Riwayat barang ini gagal dibaca."), [r.id]));
    const [jumlah, setJumlah] = useState(String(r.jumlah)), [catatan, setCatatan] = useState(""), [asal, setAsal] = useState<string | null>(null), t = load.data, h = r.hitung?.returBelum === 0 ? r.hitung : null;
    const n = /^\d+$/.test(jumlah.trim()) ? Number(jumlah) : NaN, tolak = n === 0, namaLain = (t?.nama ?? []).filter((x) => x !== r.namaBarang), nomor = [...new Map((t?.faktur ?? []).map((f) => [f.nomor, f])).values()];
    // Faktur sebelum Accurate tidak ada di penelusuran server, tetapi ada di hitungan permintaannya.
    const lama = (h?.faktur ?? []).filter((f) => f.jumlah > f.dikurangi && !nomor.some((x) => x.nomor === f.nomor)).slice(-20).reverse(), ada = nomor.length + lama.length > 0;
    const salah = Number.isNaN(n) || n > r.jumlah ? `Isi 0 sampai ${r.jumlah}` : tolak ? (catatan.trim().length < 5 ? "Tulis alasan penolakan (minimal 5 huruf)" : undefined)
        : asal === null ? "Pilih faktur asal, atau Tanpa faktur asal" : asal === "" && catatan.trim().length < 10 ? "Tulis alasan persetujuan tanpa faktur (minimal 10 huruf)" : undefined;
    const pilihan = (nilai: string, isi: React.ReactNode) => <label key={nilai || "-"} className="flex items-start gap-2" style={{ borderTop: "1px solid var(--line)", padding: "8px 0", minHeight: 44 }}><input type="radio" name="faktur-asal" style={{ marginTop: 4 }} checked={asal === nilai} onChange={() => setAsal(nilai)} /><span className="min-w-0">{isi}</span></label>;
    return (
        <ConfirmDialog open onClose={onTutup} title={`Putuskan retur ${r.namaBarang}`} description={`${namaSaja(r.custName)} mengajukan ${r.jumlah} ${r.satuan}. Isi 0 untuk menolak.`} confirmLabel={tolak ? "Tolak retur" : "Setujui retur"} confirmDisabled={salah}
            onConfirm={async () => {
                if (salah) return;
                await kirimFk("/api/form-kontrol/retur", { id: r.id, putusan: tolak ? "ditolak" : n < r.jumlah ? "sebagian" : "disetujui", jumlah: n, catatan, fakturAsal: tolak ? "" : asal });
                onJadi(tolak ? `Retur ${r.namaBarang} ditolak.` : `Retur ${r.namaBarang} disetujui ${n} ${r.satuan}. SRB-nya bisa diterbitkan.`);
            }}>
            <div className="grid gap-3">
                <KeyValues align="start" items={[["Kondisi", labelKondisiRetur(r.kondisi)], ...(h ? RINGKAS_SISA(h) : []), ...(r.kedaluwarsa ? [["Kedaluwarsa", tanggalPendek(r.kedaluwarsa)] as [string, string]] : []), ...(r.batch ? [["Batch", r.batch] as [string, string]] : []), ...(r.keterangan ? [["Keterangan", r.keterangan] as [string, string]] : []),
                    ["Foto", <a key="foto" href={r.fotoUrl} target="_blank" rel="noopener noreferrer">Lihat foto barang</a>], ...(namaLain.length ? [["Nama lain", namaLain.join("; ")] as [string, string]] : [])]} />
                <Tunggu load={load} ulang={ulang} label="Riwayat barang" />
                {t && t.belumTerbaca > 0 && <MessageStrip tone="warn">{t.belumTerbaca} faktur toko ini belum terbaca rinciannya, jadi daftar di bawah bisa kurang.</MessageStrip>}
                {t && t.permintaan.length > 0 && <MessageStrip tone="warn" title="Barang ini pernah diajukan toko ini."><ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>{t.permintaan.map((x, i) => <li key={`p${i}`}>Permintaan {tanggalPendek(x.tanggal)}: {x.jumlah} {x.satuan}, {(STATUS_RETUR[x.status]?.label ?? x.status).toLowerCase()}{x.nomor ? `, ${x.nomor}` : ""}</li>)}</ul></MessageStrip>}
                {t && t.retur.length > 0 && !h && <MessageStrip tone="info" title="Toko ini punya retur di Accurate.">Barang di dalamnya belum bisa dilihat di sini. Buka returnya di Accurate untuk memastikan barang ini belum pernah diretur.
                    <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>{t.retur.map((x) => <li key={x.nomor}>{x.nomor}, {tanggalPendek(x.tanggal)}{x.divisi ? ` (${x.divisi})` : ""}</li>)}</ul></MessageStrip>}
                {!tolak && (t || load.status === "galat") && <fieldset style={{ border: 0, margin: 0, padding: 0 }}><legend className="fi-label">Faktur asal<span className="fi-req" aria-hidden>*</span></legend>
                    <div style={{ maxHeight: 260, overflowY: "auto" }}>{nomor.map((f) => pilihan(f.nomor, <><b>{f.nomor}</b><span className="fi-codes">{tanggalPendek(f.tanggal)}, {f.divisi || f.customerNo}</span>
                        {t!.faktur.filter((x) => x.nomor === f.nomor).map((x, i) => <span key={i} className="fi-small" style={{ display: "block" }}>{x.jumlah} {x.satuan}{x.diretur ? `, sudah diretur ${x.diretur}` : ""}{x.nama && x.nama !== r.namaBarang ? `, tertulis ${x.nama}` : ""}</span>)}</>))}
                        {lama.map((f) => pilihan(f.nomor, <><b>{f.nomor}</b><span className="fi-codes">{tanggalPendek(f.tanggal)}</span><span className="fi-small" style={{ display: "block" }}>{teksJumlah(f.jumlah, h!.satuan)}{f.dikurangi ? `, sudah diretur ${teksJumlah(f.dikurangi, h!.satuan)}` : ""}</span></>))}
                        {pilihan("", <>Tanpa faktur asal<span className="fi-small" style={{ display: "block" }}>{ada ? "Tidak satu pun cocok. Alasannya wajib ditulis." : "Tidak ada faktur 12 bulan terakhir yang memuat barang ini. Alasannya wajib ditulis."}</span></>)}</div></fieldset>}
                <FormField label={`Jumlah disetujui (${r.satuan})`} required>{(a) => <input {...a} className="fi-input fi-tnum" inputMode="numeric" value={jumlah} onChange={(e) => setJumlah(e.target.value)} />}</FormField>
                <FormField label="Catatan" required={tolak || asal === ""}>{(a) => <input {...a} className="fi-input" maxLength={300} value={catatan} onChange={(e) => setCatatan(e.target.value)} />}</FormField>
            </div>
        </ConfirmDialog>
    );
}

/** Retur yang langsung disetujui dari hitungan faktur, sebelum SRB-nya terbit. */
export function TolakRetur({ r, onTutup, onJadi }: { r: BarisRetur; onTutup: () => void; onJadi: () => void }) {
    const [catatan, setCatatan] = useState("");
    return (
        <ConfirmDialog open onClose={onTutup} title={`Tolak retur ${r.namaBarang}`} description={`${r.jumlahDisetujui ?? r.jumlah} ${r.satuan} dari ${r.custName} disetujui otomatis dari riwayat faktur dan retur tokonya. Sales mungkin sudah memberi tahu toko, jadi alasannya tampil di layar Sales.`}
            confirmLabel="Tolak retur" confirmDisabled={catatan.trim().length < 5 ? "Tulis alasannya (minimal 5 huruf)" : undefined}
            onConfirm={async () => { await kirimFk("/api/form-kontrol/retur", { id: r.id, putusan: "ditolak", catatan }); onJadi(); }}>
            <FormField label="Alasan penolakan" required>{(a) => <input {...a} className="fi-input" maxLength={300} value={catatan} onChange={(e) => setCatatan(e.target.value)} />}</FormField>
        </ConfirmDialog>
    );
}
