/*
 * Tujuan: Kas dan Bank, bagian Coba keadaan (owner Q314): tujuh keadaan buruk untuk 13 minggu, kebutuhan kas tambahannya, dan langkah yang bisa diambil. Tidak mengubah data apa pun.
 * Caller: ./KasBank. Dependensi: GET /api/kas?bagian=coba, ./bersama. Main Functions: Coba (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Isian } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu, angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, DaftarNilai, ListItem, ResponsiveTable, Section } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { ISI_KEADAAN } from "@/lib/kas/aturan";
import type { IsiCoba } from "@/lib/kas/lihat";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalWita } from "@/lib/tampil";
import { BelumSaldo, angka, rentang, useKas, type Dasar } from "./bersama";

type Kunci = keyof typeof ISI_KEADAAN;
const KUNCI = Object.keys(ISI_KEADAAN) as Kunci[];
export default function Coba({ onBuka }: Dasar) {
    const [isi, setIsi] = useState<Partial<Record<Kunci, string>>>({}), [pakai, setPakai] = useState<Record<string, string>>({}), [load, ulang] = useKas<IsiCoba>({ bagian: "coba", ...pakai }), d = load.data;
    const salah = (k: Kunci) => { const t = isi[k]?.trim(); if (!t) return undefined; const n = angkaIsian(t); return n === null || n < 0 || !Number.isInteger(n) ? "Isi angka bulat" : n > ISI_KEADAAN[k].maks ? `Paling besar ${angka(ISI_KEADAAN[k].maks)}` : undefined; }, adaSalah = KUNCI.some((k) => salah(k)), berlaku = Object.keys(pakai).length > 0;
    const hitung = () => { if (!adaSalah) setPakai(Object.fromEntries(KUNCI.flatMap((k) => { const n = angkaIsian(isi[k] ?? ""); return n ? [[k, String(n)]] : []; }))); };
    return (
        <div className="grid gap-4">
            <Section title="Keadaan yang dicoba" subtitle="Kosongkan yang tidak berubah. Percobaan ini tidak menyimpan apa pun">
                <form className="fi-sect-in grid gap-3" onSubmit={(e) => { e.preventDefault(); hitung(); }}>
                    <Isian>{KUNCI.map((k) => <FormField key={k} label={`${ISI_KEADAAN[k].label} (${ISI_KEADAAN[k].satuan})`} error={salah(k)} help={k === "gagal" && d?.besar.length ? `Terbesar: ${d.besar.slice(0, 3).map((b) => b.nama).join(", ")}.` : k === "klaim" ? "Nilai klaim ke principal yang belum diterima." : undefined}>{(a) => <input {...a} inputMode="numeric" autoComplete="off" className="fi-input" value={isi[k] ?? ""} onChange={(e) => setIsi({ ...isi, [k]: e.target.value })} />}</FormField>)}</Isian>
                    <div className="fi-btnrow"><Button type="submit" variant="primary" busy={load.status === "memuat" && berlaku} disabled={adaSalah} disabledReason="Ada isian yang belum benar">Hitung</Button>{berlaku && <Button variant="tertiary" onClick={() => { setIsi({}); setPakai({}); }}>Kosongkan</Button>}</div>
                </form>
            </Section>
            <Tunggu load={load} ulang={ulang} label="Percobaan" />
            {d && <>
                {d.saldo === null && <BelumSaldo belum={d.belum} onBuka={onBuka} akibat="Perubahannya bisa dilihat, tetapi cukup atau tidaknya kas belum bisa dipastikan." />}
                <Section title={berlaku ? "Akibatnya dalam 13 minggu" : "13 minggu ke depan"} subtitle={berlaku ? "Dibandingkan dengan keadaan utama" : "Isi keadaan di atas, lalu tekan Hitung"}>
                    <div className="fi-sect-in grid gap-4 md:grid-cols-2">
                        <DaftarNilai label="Hasil percobaan" items={[
                            { key: "tambah", nama: "Kebutuhan kas tambahan", ket: "Agar saldo terendahnya sama dengan keadaan utama", nilai: rupiah(d.tambahan), nada: d.tambahan > 0 ? "neg" : undefined },
                            { key: "masuk", nama: "Uang masuk", ket: `Keadaan utama ${rupiah(d.normal.masuk)}`, nilai: rupiah(d.hasil.masuk) }, { key: "keluar", nama: "Uang keluar", ket: `Keadaan utama ${rupiah(d.normal.keluar)}`, nilai: rupiah(d.hasil.keluar) },
                            ...(d.saldo !== null ? [{ key: "rendah", nama: "Saldo terendah", ket: `Pada ${tanggalWita(d.hasil.terendah.hari)}. Keadaan utama ${rupiah(d.normal.terendah.saldo)}`, nilai: rupiah(d.hasil.terendah.saldo) },
                                { key: "kurang", nama: "Kekurangan kas", ket: d.hasil.kurang ? `Mulai ${tanggalWita(d.hasil.kurang.mulai)}, paling besar ${tanggalWita(d.hasil.kurang.pada)}` : "Saldo tetap di atas batas", nilai: d.hasil.kurang ? rupiah(d.hasil.kurang.nilai) : "Tidak ada", nada: d.hasil.kurang ? "neg" as const : "pos" as const }] : [])]} />
                        {d.langkah.length > 0 && <div><h3 className="fi-small fi-muted" style={{ margin: 0 }}>Yang bisa dilakukan, paling banyak sebesar</h3><DaftarNilai label="Yang bisa dilakukan" items={d.langkah.map((s, i) => ({ key: String(i), nama: s.teks, nilai: rupiah(s.nilai) }))} /></div>}
                    </div>
                </Section>
                <Section title="Per minggu"><ResponsiveTable title="Saldo per minggu" rows={d.rows} rowKey={(r) => r.dari}
                    columns={[{ key: "hari", header: "Minggu", cell: (r) => rentang(r.dari, r.sampai) }, { key: "normal", header: "Keadaan utama", align: "end", cell: (r) => rupiah(r.normal) }, { key: "hasil", header: "Percobaan", align: "end", cell: (r) => <b>{rupiah(r.hasil)}</b> }, { key: "beda", header: "Selisih", align: "end", secondary: true, cell: (r) => rupiah(r.hasil - r.normal) }]}
                    mobileItem={(r) => <ListItem nama={rentang(r.dari, r.sampai)} amount={rupiah(r.hasil)} title={`Keadaan utama ${rupiah(r.normal)}`} />} empty={{ title: "Belum ada perkiraan" }} /></Section>
            </>}
        </div>
    );
}
