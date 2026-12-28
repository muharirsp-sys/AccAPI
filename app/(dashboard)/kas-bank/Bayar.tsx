/*
 * Tujuan: Kas dan Bank, bagian Pembayaran (owner Q312): urutan faktur pembelian menurut pengajuan, jatuh tempo, dan barang yang kosong; usulan tanggal bayar yang menjaga saldo minimum; dan yang perlu diperiksa.
 *   Hanya usulan. Pengajuan, persetujuan, dan transfernya tetap di layar Pembayaran dan SPPD serta Finance.
 * Caller: ./KasBank. Dependensi: GET /api/kas?bagian=bayar, ./bersama. Main Functions: Bayar (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Isian } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge, type Tone } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { BATAS } from "@/lib/kas/aturan";
import type { BarisBayar, IsiBayar } from "@/lib/kas/lihat";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalWita } from "@/lib/tampil";
import { BelumSaldo, angka, useKas, type Dasar } from "./bersama";

const TINGKAT: Record<BarisBayar["tingkat"], { label: string; tone: Tone }> = { 1: { label: "Sudah diajukan", tone: "info" }, 2: { label: "Dahulukan", tone: "neg" }, 3: { label: "Sudah jatuh tempo", tone: "warn" }, 4: { label: "Belum jatuh tempo", tone: "neu" } };
const Tingkat = ({ r }: { r: BarisBayar }) => <StatusBadge tone={TINGKAT[r.tingkat].tone}>{TINGKAT[r.tingkat].label}</StatusBadge>;
const usul = (r: BarisBayar) => (r.takCukup ? `Kas belum cukup sampai ${BATAS.tunda} hari sesudah tanggalnya` : r.usul > r.semula && r.tingkat === 4 ? `Mundur ke ${tanggalWita(r.usul)}` : tanggalWita(r.usul));
export default function Bayar({ onBuka }: Dasar) {
    const [load, ulang] = useKas<IsiBayar>({ bagian: "bayar" }), d = load.data, [pemasok, setPemasok] = useState(""), [tingkat, setTingkat] = useState(""), rows = (d?.rows ?? []).filter((r) => (!pemasok || r.pemasok === pemasok) && (!tingkat || String(r.tingkat) === tingkat)), s = useSebagian(rows, `${pemasok}|${tingkat}`);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Pembayaran" />;
    const tak = d.rows.filter((r) => r.takCukup), nilai = (x: readonly { nilai: number }[]) => x.reduce((t, y) => t + y.nilai, 0), lama = d.ajuan.filter((a) => !a.ditransfer), buku = d.ajuan.filter((a) => a.ditransfer);
    return (
        <div className="grid gap-4">
            {!d.bisa && <BelumSaldo belum={d.belum} onBuka={onBuka} akibat="Urutannya sudah bisa dipakai, tetapi usulan tanggal bayar baru tampil sesudah saldonya lengkap." />}
            {tak.length > 0 && <MessageStrip tone="neg" title={`Kas belum cukup untuk ${angka(tak.length)} pembayaran senilai ${rupiah(nilai(tak))}.`}>Sudah dicoba dimundurkan {BATAS.tunda} hari. Bicarakan jadwalnya dengan principal, atau lihat pilihannya di bagian Arus kas.</MessageStrip>}
            <Section title="Urutan pembayaran" subtitle={`${angka(d.rows.length)} faktur senilai ${rupiah(nilai(d.rows))}, sampai 30 hari ke depan`}>
                <div className="fi-sect-in"><Isian><FormField label="Pemasok">{(a) => <select {...a} className="fi-input" value={pemasok} onChange={(e) => setPemasok(e.target.value)}><option value="">Semua pemasok</option>{[...new Set(d.rows.map((r) => r.pemasok))].sort().map((x) => <option key={x}>{x}</option>)}</select>}</FormField>
                    <FormField label="Keadaan">{(a) => <select {...a} className="fi-input" value={tingkat} onChange={(e) => setTingkat(e.target.value)}><option value="">Semua keadaan</option>{([1, 2, 3, 4] as const).map((t) => <option key={t} value={t}>{TINGKAT[t].label}</option>)}</select>}</FormField></Isian></div>
                <ResponsiveTable title="Faktur pembelian" count={rows.length} rows={s.tampil} rowKey={(r) => r.id} status={load.status} error={load.error} onRetry={ulang}
                    columns={[{ key: "pemasok", header: "Pemasok", cell: (r) => <>{r.pemasok}<br /><span className="fi-kode">{r.nomor}</span></> }, { key: "tingkat", header: "Keadaan", cell: (r) => <Tingkat r={r} /> }, { key: "nilai", header: "Nilai", align: "end", cell: (r) => rupiah(r.nilai) }, { key: "tempo", header: "Jatuh tempo", cell: (r) => tanggalWita(r.jatuhTempo) },
                        ...(d.bisa ? [{ key: "usul", header: "Usulan bayar", cell: usul }] : []), { key: "alasan", header: "Alasan", secondary: true, cell: (r) => r.alasan.join(". ") }]}
                    mobileItem={(r) => <ListItem doc={r.nomor} title={r.pemasok} amount={rupiah(r.nilai)} meta={`${r.alasan.join(". ")}${d.bisa ? `. Usulan: ${usul(r)}` : ""}`} badge={<Tingkat r={r} />} />}
                    empty={{ title: pemasok || tingkat ? "Tidak ada yang cocok" : "Tidak ada yang harus dibayar", message: pemasok || tingkat ? "Coba pilihan lain." : "Belum ada faktur pembelian yang jatuh sampai 30 hari ke depan." }} />
                {s.lagi}
            </Section>
            {buku.length > 0 && <Ajuan judul="Sudah ditransfer, belum dibukukan" ket="Buat pembayarannya di Accurate supaya utangnya berkurang. Bayar di muka menunggu barangnya datang" rows={buku} />}
            {lama.length > 0 && <Ajuan judul="Pengajuan lama belum ditransfer" ket={`LPB-nya dihitung menurut jatuh tempo selama belum lewat ${BATAS.utangLama} hari, yang lain tidak ikut perkiraan. Tandai sudah ditransfer atau batalkan di layar Pembayaran`} rows={lama} />}
            {d.retur.length > 0 && <PerPemasok judul="Retur ke pemasok yang belum dipotongkan" ket={`Senilai ${rupiah(nilai(d.retur))}. Potongkan di Accurate saat membayar pemasoknya. Urutan pembayaran di atas belum dikurangi retur ini`} dokumen="retur" tanggal="Retur tertua" rows={d.retur} />}
            {d.lama.length > 0 && <PerPemasok judul="Faktur pembelian lama belum lunas" ket={`Lewat lebih dari ${BATAS.utangLama} hari, tidak ikut perkiraan. Periksa apakah pembayarannya belum dibukukan`} dokumen="faktur" tanggal="Jatuh tempo tertua" rows={d.lama} />}
        </div>
    );
}
function PerPemasok({ judul, ket, dokumen, tanggal, rows }: { judul: string; ket: string; dokumen: "faktur" | "retur"; tanggal: string; rows: IsiBayar["lama"] }) {
    return <Section title={judul} subtitle={ket}><ResponsiveTable title="Pemasok" count={rows.length} rows={rows} rowKey={(r) => r.pemasok}
        columns={[{ key: "p", header: "Pemasok", cell: (r) => r.pemasok }, { key: "n", header: dokumen === "faktur" ? "Faktur" : "Retur", align: "end", cell: (r) => angka(r.n) }, { key: "v", header: "Nilai", align: "end", cell: (r) => rupiah(r.nilai) }, { key: "t", header: tanggal, cell: (r) => tanggalWita(r.tertua) }]}
        mobileItem={(r) => <ListItem nama={r.pemasok} amount={rupiah(r.nilai)} title={`${angka(r.n)} ${dokumen}, tertua ${tanggalWita(r.tertua)}`} />} empty={{ title: "Tidak ada" }} /></Section>;
}
function Ajuan({ judul, ket, rows }: { judul: string; ket: string; rows: IsiBayar["ajuan"] }) {
    return <Section title={judul} subtitle={ket}><ResponsiveTable title="Pengajuan" count={rows.length} rows={rows} rowKey={(r) => r.id}
        columns={[{ key: "p", header: "Principal", cell: (r) => <>{r.principal}<br /><span className="fi-kode">{r.nomor}</span></> }, { key: "s", header: "SPPD", cell: (r) => r.sppd || "-" }, { key: "t", header: "Tanggal transfer", cell: (r) => tanggalWita(r.tanggal) }, { key: "v", header: "Nilai", align: "end", cell: (r) => rupiah(r.nilai) }]}
        mobileItem={(r) => <ListItem doc={r.nomor} title={r.principal} amount={rupiah(r.nilai)} meta={`${tanggalWita(r.tanggal)}${r.sppd ? `, SPPD ${r.sppd}` : ""}`} />} empty={{ title: "Tidak ada" }} /></Section>;
}
