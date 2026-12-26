/*
 * Tujuan: Dana Marketing, bagian Pilihan pemakaian (owner Q244, Q247): beberapa cara memakai sisa dana, dihitung dari penjualan 28 hari dan stok sekarang. Tidak menebak kenaikan penjualan; yang ditulis adalah penjualan yang sanggup dibiayai.
 * Caller: ./DanaMarketing. Dependensi: GET /api/dana?bagian=pilihan, lib/dana/aturan (CARA_PAKAI). Main Functions: Pilihan (default), Hasil. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Tunggu, angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { IsianRupiah } from "@/app/(dashboard)/kas-bank/bersama";
import { Button, DaftarNilai, EmptyState, MessageStrip, Section } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { selisihHari } from "@/lib/form-kontrol/saran-stok";
import { CARA_PAKAI, type BarangDorong, type Pilihan as Cara } from "@/lib/dana/aturan";
import type { IsiPilihan } from "@/lib/dana/lihat";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalWita } from "@/lib/tampil";
import { PilihKode, angka, useDana, type Dasar } from "./bersama";

export default function Pilihan({ d, hariIni, principal, sumber, buka }: Dasar & { sumber: string }) {
    const punya = d.sumber.filter((s) => s.aktif && (!principal || s.principal === principal) && s.buku.tersedia > 0), s = d.sumber.find((x) => x.id === sumber) ?? (principal && punya.length === 1 ? punya[0] : undefined), sisaHari = s ? Math.max(1, Math.min(180, selisihHari(hariIni, s.berakhir) + 1)) : 28;
    const kunci = `${principal}|${s?.id ?? ""}`;
    return (
        <div className="grid gap-4">
            <Section title="Pilihan pemakaian dana" subtitle="Dihitung dari penjualan 28 hari terakhir dan stok gudang. Hasilnya bahan untuk memutuskan, belum menjadi program">
                <div className="fi-sect-in flex-wrap items-end" style={{ display: "flex" }}>
                    <div style={{ flex: "1 1 220px", maxWidth: 360 }}><PilihKode daftar={d.principal.filter((p) => p.aktif)} nilai={principal} onUbah={(v) => buka("pilihan", { principal: v })} /></div>
                    {punya.length > 1 && <div style={{ flex: "1 1 220px", maxWidth: 360 }}><FormField label="Sumber dana">{(a) => <select {...a} className="fi-input" value={s?.id ?? ""} onChange={(e) => { const t = d.sumber.find((x) => x.id === e.target.value); buka("pilihan", { principal: t?.principal ?? principal, sumber: e.target.value }); }}><option value="">Isi dananya sendiri</option>{punya.map((x) => <option key={x.id} value={x.id}>{x.nama}, berakhir {tanggalWita(x.berakhir)}</option>)}</select>}</FormField></div>}
                </div>
            </Section>
            {principal ? <Hitung key={kunci} principal={principal} awal={{ dana: s ? angka(Math.floor(s.buku.tersedia)) : "", potongan: "5", hari: String(Math.min(28, sisaHari)) }} ket={s ? `${s.nama} berakhir ${tanggalWita(s.berakhir)}, ${angka(sisaHari)} hari lagi.` : ""} /> : <EmptyState title="Pilih principalnya" message="Pilihannya disusun dari barang dan stok principal itu." />}
        </div>
    );
}
function Hitung({ principal, awal, ket }: { principal: string; awal: { dana: string; potongan: string; hari: string }; ket: string }) {
    const [f, setF] = useState(awal), dana = angkaIsian(f.dana), potongan = angkaIsian(f.potongan), hari = angkaIsian(f.hari), sah = dana !== null && dana >= 1 && potongan !== null && potongan >= 0.1 && potongan <= 100 && hari !== null && hari >= 1 && hari <= 180;
    const [pakai, setPakai] = useState(sah ? { dana, potongan, hari } : null), berubah = sah && pakai !== null && (pakai.dana !== dana || pakai.potongan !== potongan || pakai.hari !== hari);
    return <>
        <Section title="Dana dan programnya" subtitle={ket || undefined}>
            <div className="fi-sect-in flex-wrap items-end" style={{ display: "flex" }}>
                <div style={{ flex: "1 1 180px", maxWidth: 260 }}><IsianRupiah label="Dana yang dipakai (Rp)" nilai={f.dana} onUbah={(v) => setF({ ...f, dana: v })} /></div>
                <div style={{ flex: "1 1 120px", maxWidth: 180 }}><IsianRupiah label="Potongan harga (%)" nilai={f.potongan} onUbah={(v) => setF({ ...f, potongan: v })} /></div>
                <div style={{ flex: "1 1 120px", maxWidth: 180 }}><IsianRupiah label="Lama program (hari)" nilai={f.hari} onUbah={(v) => setF({ ...f, hari: v })} /></div>
                <Button variant="primary" disabled={!sah} disabledReason="Isi dana, potongan 0,1 sampai 100 persen, dan lama 1 sampai 180 hari" onClick={() => setPakai({ dana: dana!, potongan: potongan!, hari: hari! })}>Hitung pilihan</Button>
            </div>
            {berubah && <p className="fi-sect-in fi-small fi-muted" role="status" style={{ margin: 0 }}>Isiannya berubah. Tekan Hitung pilihan untuk memperbarui.</p>}
        </Section>
        {pakai && <Hasil principal={principal} {...pakai} />}
    </>;
}
const barang = (b: BarangDorong) => ({ key: b.itemNo, nama: b.nama, ket: b.cukupHari === null ? "Tidak terjual 28 hari terakhir" : `Stok cukup ${angka(b.cukupHari)} hari${b.tokoBerhenti ? `, ${angka(b.tokoBerhenti)} toko berhenti membeli` : ""}`, nilai: rupiah(b.dpp28), ketNilai: "terjual 28 hari" });
function Hasil({ principal, dana, potongan, hari }: { principal: string; dana: number; potongan: number; hari: number }) {
    const [load, ulang] = useDana<IsiPilihan>({ bagian: "pilihan", principal, dana: String(dana), potongan: String(potongan), hari: String(hari) }), d = load.data;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Pilihan pemakaian" />;
    if (!d.pilihan.length) return <EmptyState title="Belum ada pilihan yang bisa disusun" message={d.barang ? "Tidak ada barang yang stoknya menumpuk, bermargin tinggi, atau ditinggalkan toko." : "Barang principal ini belum dihitung. Hitungannya jalan sendiri tiap 3 jam."} />;
    return <>
        {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error}</MessageStrip>}
        {d.pilihan.map((p) => <Section key={p.cara} title={CARA_PAKAI[p.cara].nama} subtitle={CARA_PAKAI[p.cara].untuk}>
            <div className="fi-sect-in lg:grid-cols-2" style={{ columnGap: 40, alignItems: "start" }}>
                <div className="grid gap-3" style={{ alignContent: "start" }}><p style={{ margin: 0 }}>{kalimat(p, dana, potongan, hari)}</p>
                    <DaftarNilai label="Hitungannya" items={[{ key: "b", nama: `Penjualan biasa ${angka(hari)} hari`, nilai: rupiah(p.biasa) }, { key: "d", nama: "Dana yang terpakai pada penjualan biasa", nilai: rupiah(p.danaBiasa) }, { key: "s", nama: "Penjualan yang sanggup dibiayai", nilai: rupiah(p.sanggup) }, ...(p.untung !== null ? [{ key: "u", nama: "Untung kotor tambahan bila tercapai", ket: "Memakai harga beli terakhir", nilai: rupiah(p.untung) }] : [])]} />
                    {p.risiko.length > 0 && <div><h3 className="fi-title-3" style={{ margin: 0 }}>Risikonya</h3><ul style={{ margin: "4px 0 0", paddingLeft: 18, listStyle: "disc" }}>{p.risiko.map((r) => <li key={r}>{r}</li>)}</ul></div>}</div>
                <div><h3 className="fi-title-3" style={{ margin: "0 0 4px" }}>Barangnya</h3><DaftarNilai label={`Barang untuk ${CARA_PAKAI[p.cara].nama.toLowerCase()}`} items={p.barang.map(barang)} /></div>
            </div>
        </Section>)}
        {d.sampai && <p className="fi-small fi-muted" style={{ margin: 0 }}>Penjualan sampai {tanggalWita(d.sampai)}, sebelum PPN.</p>}
    </>;
}
const kalimat = (p: Cara, dana: number, potongan: number, hari: number) => (p.naik === null ? `Dana ${rupiah(dana)} dengan potongan ${angka(potongan)}% sanggup membiayai penjualan ${rupiah(p.sanggup)}. Sekarang barang ini tidak terjual.` : p.naik <= 0 ? `Pada penjualan biasa, dana ${rupiah(dana)} sudah habis sebelum ${angka(hari)} hari.` : `Dana ini baru habis bila penjualannya naik ${angka(p.naik)}% dari biasanya selama ${angka(hari)} hari.`);
