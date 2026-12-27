/*
 * Tujuan: Manajemen, bagian Simulasi (owner Q274, Q303): akibat perubahan harga, potongan, dan jumlah terhadap untung, serta rencana baru seperti cabang atau principal. Tidak menyimpan apa pun dan tidak mengubah harga di Accurate.
 * Caller: ./Manajemen. Dependensi: GET /api/manajemen?bagian=simulasi, lib/manajemen/aturan (simulasiHarga, simulasiEkspansi), ./bersama. Main Functions: Simulasi (default), Harga, Rencana. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Isian } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu, angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { DaftarNilai, EmptyState, ListItem, ResponsiveTable, Section } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { simulasiEkspansi, simulasiHarga, type HasilSimulasi } from "@/lib/manajemen/aturan";
import type { IsiSimulasi } from "@/lib/manajemen/lihat";
import { angka, useManajemen, useSamar } from "./bersama";

type Kolom = { label: string; min: number; maks: number; help?: string };
/** Isian angka yang salah disebut di tempatnya; yang kosong dianggap nol. */
function useAngka<K extends string>(kolom: Record<K, Kolom>, awal: Partial<Record<K, string>> = {}) {
    const [f, setF] = useState<Partial<Record<K, string>>>(awal), kunci = Object.keys(kolom) as K[], baca = (k: K) => { const t = f[k]?.trim() ?? "", minus = t.startsWith("-"), n = t ? angkaIsian(minus ? t.slice(1) : t) : 0; return n === null ? null : minus ? -n : n; };
    const salah = (k: K) => { const n = baca(k), { min, maks } = kolom[k]; return n === null || n < min || n > maks ? `Isi angka ${angka(min)} sampai ${angka(maks)}` : undefined; }, nilai = kunci.some((k) => salah(k)) ? null : Object.fromEntries(kunci.map((k) => [k, baca(k)])) as Record<K, number>;
    return { nilai, isian: kunci.map((k) => <FormField key={k} label={kolom[k].label} help={kolom[k].help} error={salah(k)}>{(a) => <input {...a} autoComplete="off" className="fi-input" value={f[k] ?? ""} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}</FormField>) };
}
export default function Simulasi() {
    const [load, ulang] = useManajemen<IsiSimulasi>({ bagian: "simulasi" }), d = load.data;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Simulasi" />;
    return <div className="grid gap-4"><Tunggu load={load} ulang={ulang} label="Simulasi" />{d.masa ? <Harga rows={d.rows} /> : <EmptyState title="Belum bisa dihitung" message="Perlu angka 28 hari terakhir, yang muncul sesudah jurnalnya terbaca." />}<Rencana /></div>;
}
function Harga({ rows }: { rows: IsiSimulasi["rows"] }) {
    const [divisi, setDivisi] = useState(""), { uang, bagian } = useSamar(), r = rows.find((x) => x.divisi === divisi) ?? rows[0];
    const { nilai, isian } = useAngka({ harga: { label: "Harga jual berubah (%)", min: -50, maks: 100, help: "Tulis -2 untuk turun 2%." }, potongan: { label: "Potongan ditambah (%)", min: -50, maks: 50, help: "Dari harga sebelum potongan." }, jumlah: { label: "Jumlah terjual berubah (%)", min: -100, maks: 300, help: "Akibat yang Anda perkirakan. Tidak dihitung sendiri." }, beli: { label: "Harga beli berubah (%)", min: -50, maks: 100 }, biaya: { label: "Biaya tambahan sebulan (Rp)", min: -1e11, maks: 1e11, help: "Misalnya hadiah atau promosi." } });
    const h = nilai && simulasiHarga(r.angka, r.biaya, { harga: nilai.harga / 100, potongan: nilai.potongan / 100, jumlah: nilai.jumlah / 100, beli: nilai.beli / 100, biaya: nilai.biaya }), beda = h && h.nanti.akhir - h.dulu.akhir, berubah = nilai && Object.values(nilai).some((n) => n !== 0);
    const baris = h ? ([["penjualan", "Penjualan bersih"], ["pokok", "Harga pokok"], ["untung", "Untung kotor"], ["margin", "Untung dari penjualan"], ["biaya", "Biaya yang tercatat"], ["akhir", "Untung sesudah biaya"]] as const).map(([k, nama]) => ({ k, nama, tulis: (x: HasilSimulasi) => (k === "margin" ? bagian(x.margin) : uang(x[k])) })) : [];
    return (
        <Section title="Harga dan potongan" subtitle="Dari penjualan 28 hari terakhir. Tidak mengubah harga di Accurate">
            <div className="fi-sect-in"><Isian><FormField label="Untuk">{(a) => <select {...a} className="fi-input" value={divisi} onChange={(e) => setDivisi(e.target.value)}>{rows.map((x) => <option key={x.divisi} value={x.divisi}>{x.divisi || "Seluruh perusahaan"}</option>)}</select>}</FormField>{isian}</Isian>
                {h && <p role="status" style={{ margin: 0 }}>{!berubah ? "Isi perubahannya di atas untuk melihat akibatnya." : <><b>{beda! >= 0 ? "Untung bertambah" : "Untung berkurang"} {uang(Math.abs(beda!))}</b> dalam 28 hari. {h.impas === null ? "Dengan harga itu tiap barang sudah rugi, jadi menjual lebih banyak tidak menolong." : `Supaya untungnya sama seperti sekarang, jumlah yang terjual harus ${h.impas >= 0 ? "naik" : "boleh turun"} ${bagian(Math.abs(h.impas))}.`}</>}</p>}</div>
            {h && <ResponsiveTable title="Hasil simulasi" rows={baris} rowKey={(b) => b.k} empty={{ title: "Belum ada" }} columns={[{ key: "nama", header: "Keterangan", cell: (b) => b.nama }, { key: "dulu", header: "Sekarang", align: "end", cell: (b) => b.tulis(h.dulu) }, { key: "nanti", header: "Sesudah berubah", align: "end", cell: (b) => <b>{b.tulis(h.nanti)}</b> }]} mobileItem={(b) => <ListItem nama={b.nama} amount={b.tulis(h.nanti)} title={`Sekarang ${b.tulis(h.dulu)}`} />} />}
        </Section>
    );
}
function Rencana() {
    const { uang } = useSamar(), { nilai, isian } = useAngka({ penjualan: { label: "Penjualan sebulan (Rp)", min: 0, maks: 1e12, help: "Sesudah berjalan penuh." }, margin: { label: "Untung kotor (%)", min: 0, maks: 90, help: "Dari penjualan." }, biaya: { label: "Biaya tetap sebulan (Rp)", min: 0, maks: 1e11, help: "Gaji, sewa, kendaraan, dan lainnya." }, investasi: { label: "Modal awal (Rp)", min: 0, maks: 1e12, help: "Renovasi, rak, kendaraan, dan izin." }, hariPiutang: { label: "Toko membayar sesudah (hari)", min: 0, maks: 180 }, hariStok: { label: "Stok yang disimpan (hari penjualan)", min: 0, maks: 365 }, hariUtang: { label: "Pemasok dibayar sesudah (hari)", min: 0, maks: 180 }, naik: { label: "Bulan sampai penuh", min: 0, maks: 24, help: "Kosongkan bila langsung penuh." } });
    const siap = nilai && nilai.penjualan > 0 && nilai.margin > 0, h = siap ? simulasiEkspansi({ ...nilai, margin: nilai.margin / 100, naik: Math.max(1, Math.round(nilai.naik)) }) : null;
    return (
        <Section title="Rencana baru" subtitle="Cabang, principal, gudang, kendaraan, atau Sales tambahan">
            <div className="fi-sect-in"><Isian>{isian}</Isian>
                {!h ? <p className="fi-muted" style={{ margin: 0 }}>Isi penjualan dan untung kotornya untuk melihat hasilnya.</p> : <DaftarNilai label="Hasil rencana" items={[
                    { key: "u", nama: "Untung sebulan sesudah penuh", nilai: uang(h.untung), nada: h.untung < 0 ? "neg" : undefined }, { key: "i", nama: "Penjualan supaya tidak rugi", ket: "Sebulan", nilai: h.impas === null ? "-" : uang(h.impas) }, { key: "m", nama: "Uang yang tertanam", ket: "Modal awal, piutang, dan stok, dikurangi utang ke pemasok", nilai: uang(h.modal) },
                    { key: "k", nama: "Kas yang harus disiapkan", ket: "Titik terendah sebelum uangnya kembali", nilai: uang(-Math.min(0, h.terendah)) }, { key: "b", nama: "Modal kembali", nilai: h.balik === null ? "Lebih dari 5 tahun" : `Bulan ke-${h.balik}`, nada: h.balik === null ? "neg" : undefined }]} />}</div>
            {h && <ResponsiveTable title="Dua tahun pertama" rows={h.bulan.filter((b) => b.bulan <= 6 || b.bulan % 3 === 0)} rowKey={(b) => String(b.bulan)} empty={{ title: "Belum ada" }} columns={[{ key: "b", header: "Bulan", cell: (b) => `Ke-${b.bulan}` }, { key: "p", header: "Penjualan", align: "end", cell: (b) => uang(b.penjualan) }, { key: "u", header: "Untung", align: "end", cell: (b) => uang(b.untung) }, { key: "k", header: "Kas dari rencana ini", align: "end", cell: (b) => uang(b.kas) }]} mobileItem={(b) => <ListItem nama={`Bulan ke-${b.bulan}`} amount={uang(b.kas)} title={`Untung ${uang(b.untung)}`} meta="kas" />} />}
        </Section>
    );
}
