/*
 * Tujuan: Pemeriksaan kredit satu order (owner Q1062, Q1063): formulir pengajuan yang dipakai semua layar, dan keadaan kredit order di Order Masuk. Admin Order hanya tahu ada risiko;
 *   principal dan angkanya hanya di halaman Pemeriksaan Kredit milik Credit Control.
 * Caller: app/(dashboard)/{orders/OrderDetail,antrean-faktur/AntreanFaktur,kredit/Kredit}. Dependensi: GET|POST /api/kredit, lib/kredit/aturan, ./PemilihPelanggan, components/fiori.
 * Main Functions: FormAjukan, PeriksaKredit, bacaKredit. Side Effects: HTTP.
 */
"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Button, MessageStrip } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { baca, tulis } from "@/app/(dashboard)/principal-order/bersama";
import { SEBAB, periksaIsian, type Sebab, type Status } from "@/lib/kredit/aturan";
import { hariIniWita } from "@/lib/tampil";
import { PemilihPelanggan, usePelanggan } from "./PemilihPelanggan";

export const URL_KREDIT = "/api/kredit";
export type IzinKredit = { rincian: boolean; putus: boolean; petugas: boolean; ajukan: boolean; periksa: boolean };
export const bacaKredit = <T,>(kueri: Record<string, string>) => baca(`${URL_KREDIT}?${new URLSearchParams(kueri)}`, (j) => j as unknown as T, "Data kredit gagal dimuat.");
/** `kode` = pelanggan yang sudah dipilih layar asal; tanpa order dan tanpa kode, tokonya dicari di formulir. */
export type Ajuan = { sebab: readonly Sebab[]; order?: { ref: string; nomor: string }; kode?: string; petugas?: boolean };

export function FormAjukan({ ajuan, onTutup, onJadi }: { ajuan: Ajuan; onTutup: () => void; onJadi: (kabar: string) => void }) {
    const { order, sebab, petugas } = ajuan, peran = petugas ? "petugas" as const : "sales" as const, pel = usePelanggan(peran), { bacaKode } = pel;
    const [x, setX] = useState({ sebab: sebab[0] as Sebab, catatan: "", ref: "", nominal: "", tanggal: "" }), [berkas, setBerkas] = useState<File | null>(null), hariIni = hariIniWita(), bayar = x.sebab === "sudah_bayar";
    useEffect(() => { if (ajuan.kode && !order) void bacaKode(ajuan.kode); }, [ajuan.kode, order, bacaKode]);
    const isi = { sebab: x.sebab, catatan: x.catatan, buktiRef: bayar ? x.ref : "", buktiNominal: bayar ? angkaIsian(x.nominal.replaceAll(".", "")) : null, buktiTanggal: bayar ? x.tanggal : "" };
    const toko = pel.state.jenis === "siap" ? pel.state.p.customerNo : "", kurang = !order && !toko ? "Pilih tokonya dulu" : periksaIsian(isi, hariIni) ?? (berkas && berkas.size > 5 * 1024 * 1024 ? "Bukti paling besar 5 MB" : undefined);
    const kirim = async () => {
        const fd = new FormData();
        fd.set("data", JSON.stringify({ aksi: "ajukan", ...isi, customerNo: toko, orderRef: order?.ref ?? "" }));
        if (bayar && berkas) fd.set("bukti", berkas);
        await tulis(URL_KREDIT, { body: fd, gagal: "Pengajuan gagal disimpan." });
        onJadi(order ? `Order ${order.nomor} menunggu pemeriksaan.` : "Pengajuan terkirim.");
    };
    return (
        <ConfirmDialog open onClose={onTutup} title={order ? `Ajukan pemeriksaan order ${order.nomor}` : petugas ? "Ajukan pemeriksaan kredit" : "Laporkan toko sudah bayar"} confirmLabel="Ajukan" confirmDisabled={kurang?.replace(/\.$/, "")} onConfirm={kirim}
            description={order ? "Fakturnya tidak dikirim ke Accurate sampai Credit Control memutuskan." : "Buktinya diperiksa Admin Collection, lalu Kasir atau Finance, lalu Credit Control."}>
            <div className="grid gap-3">
                {!order && <PemilihPelanggan state={pel.state} peran={peran} onPilih={pel.pilih} onLepas={pel.lepas} onBacaUlang={(k) => void bacaKode(k)} />}
                {sebab.length > 1 && <FormField label="Alasan" required>{(a) => <select {...a} className="fi-input" value={x.sebab} onChange={(e) => setX({ ...x, sebab: e.target.value as Sebab })}>{sebab.map((s) => <option key={s} value={s}>{SEBAB[s]}</option>)}</select>}</FormField>}
                {bayar && <>
                    <FormField label="Nomor bukti bayar" required help="Nomor kuitansi, transfer, atau giro.">{(a) => <input {...a} className="fi-input" maxLength={100} autoComplete="off" value={x.ref} onChange={(e) => setX({ ...x, ref: e.target.value })} />}</FormField>
                    <div className="fi-formgrid">
                        <FormField label="Nominal" required>{(a) => <input {...a} className="fi-input fi-tnum" inputMode="numeric" value={x.nominal} onChange={(e) => setX({ ...x, nominal: e.target.value })} />}</FormField>
                        <FormField label="Tanggal bayar" required>{(a) => <input {...a} type="date" className="fi-input" max={hariIni} value={x.tanggal} onChange={(e) => setX({ ...x, tanggal: e.target.value })} />}</FormField>
                    </div>
                    <FormField label="Foto bukti" help="JPG, PNG, atau PDF, paling besar 5 MB.">{(a) => <input {...a} type="file" className="fi-input" accept="image/jpeg,image/png,application/pdf" onChange={(e) => setBerkas(e.target.files?.[0] ?? null)} />}</FormField>
                </>}
                <FormField label="Keterangan" required help="Minimal 10 huruf.">{(a) => <textarea {...a} className="fi-input" rows={2} maxLength={500} value={x.catatan} onChange={(e) => setX({ ...x, catatan: e.target.value })} />}</FormField>
            </div>
        </ConfirmDialog>
    );
}

type Cek = { periksa: { id: number; status: Status } | null; risiko: boolean; izin: IzinKredit };
/** Order Masuk: diam bila tidak ada yang perlu dilihat. Peringatan tidak menahan order; yang menahan hanya pengajuan. */
export function PeriksaKredit({ id, nomor, customerNo, bolehAjukan }: { id: string; nomor: string; customerNo: string; bolehAjukan: boolean }) {
    const [load, ulang] = useLoad(useCallback(() => bacaKredit<Cek>({ bagian: "cek", ref: id, no: customerNo }), [id, customerNo]), { pertahankan: true }), [ajukan, setAjukan] = useState(false), d = load.data;
    if (!d) return load.status === "galat" ? <MessageStrip tone="warn" title="Keadaan kredit toko ini belum terbaca.">{load.error} <Button variant="tertiary" onClick={ulang}>Coba lagi</Button></MessageStrip> : null;
    const p = d.periksa;
    if (p) {
        if (p.status === "diteruskan" || p.status === "pengecualian" || p.status === "batal") return null;
        return <MessageStrip tone="warn" title={p.status === "ditahan" ? "Order ini ditahan Credit Control." : "Order ini sedang diperiksa Credit Control."}>Fakturnya tidak dikirim ke Accurate sampai diputuskan. <Link href={`/kredit?id=${p.id}`}>Buka pengajuannya</Link></MessageStrip>;
    }
    if (!d.risiko) return null;
    return (
        <>
            <MessageStrip tone="warn" title="Toko ini perlu dilihat Credit Control.">
                {d.izin.rincian ? <>Ada tunggakan lama di principal lain. <Link href={`/kredit?bagian=toko&no=${encodeURIComponent(customerNo)}`}>Lihat piutangnya</Link></> : "Order tetap bisa difakturkan bila memenuhi batas divisinya."}
                {bolehAjukan && <> <Button variant="tertiary" onClick={() => setAjukan(true)}>Ajukan pemeriksaan kredit</Button></>}
            </MessageStrip>
            {ajukan && <FormAjukan ajuan={{ sebab: ["lintas", "batas", "sudah_bayar"], order: { ref: id, nomor } }} onTutup={() => setAjukan(false)} onJadi={() => { setAjukan(false); ulang(); }} />}
        </>
    );
}
