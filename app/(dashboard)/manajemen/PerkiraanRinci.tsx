/*
 * Tujuan: Manajemen, bagian Perkiraan: perkiraan per principal, kategori, barang, toko, dan kota (owner Q324), dan hal yang ikut memengaruhinya (Q325, Q326). Yang terlalu jarang terjual ditulis begitu, bukan ditebak.
 * Caller: ./Perkiraan. Dependensi: GET /api/manajemen?bagian=ramalrinci, ./bersama. Main Functions: PerkiraanRinci, Pengaruh. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, DaftarNilai, ListItem, ResponsiveTable, Section } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { TINGKAT_RAMAL } from "@/lib/manajemen/pilihan";
import type { TingkatRamal } from "@/lib/manajemen/ramal";
import type { BarisRamalRinci, Pengaruh as Isi } from "@/lib/manajemen/rinci";
import { angka, bandingkan, bulanTeks, persen, useManajemen, useSamar, type Dasar, type Tujuan } from "./bersama";

export function PerkiraanRinci({ bulan, berjalan, awal, ingat }: Pick<Dasar, "ingat"> & { bulan: string; berjalan: boolean; awal: Tujuan }) {
    const [tingkat, setTingkat] = useState<TingkatRamal>(Object.hasOwn(TINGKAT_RAMAL, awal.tingkat ?? "") ? awal.tingkat as TingkatRamal : "principal"), [ketik, setKetik] = useState(awal.cari ?? ""), [cari, setCari] = useState(awal.cari ?? "");
    const [load, ulang] = useManajemen<{ rows: BarisRamalRinci[]; semua: number; cakupan: number | null; belum: number }>({ bagian: "ramalrinci", periode: bulan, tingkat, cari }), d = load.data, { uang, nama, samar } = useSamar(), { tampil, lagi } = useSebagian(d?.rows ?? [], `${bulan}|${tingkat}|${cari}`);
    const pilih = (t: TingkatRamal, c: string) => { setTingkat(t); setCari(c); setKetik(c); ingat({ tingkat: t, cari: c }); }, sebut = TINGKAT_RAMAL[tingkat].toLowerCase(), JARANG = tingkat === "toko" ? "Terlalu jarang belanja" : "Terlalu jarang terjual", judul = (r: BarisRamalRinci) => (tingkat === "toko" ? nama(r.nama) : r.nama), kode = (r: BarisRamalRinci) => ((tingkat === "barang" || (tingkat === "toko" && !samar)) && r.kunci !== r.nama ? <span className="fi-kode"> {r.kunci}</span> : null);
    const antara = (r: BarisRamalRinci) => (r.nilai === null ? JARANG : `antara ${uang(r.rendah)} dan ${uang(r.tinggi)}`), banding = (r: BarisRamalRinci) => (r.nilai === null ? "-" : bandingkan(r.nilai, r.rata));
    return (
        <Section title="Perkiraan lebih rinci" subtitle={`${bulanTeks(bulan)}, menurut ${sebut}${cari ? `, yang cocok dengan "${cari}"` : ""}`}>
            <form className="fi-sect-in" role="search" onSubmit={(e) => { e.preventDefault(); pilih(tingkat, ketik.trim()); }}><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" style={{ alignItems: "end" }} data-tanpa-cetak>
                <FormField label="Menurut">{(a) => <select {...a} className="fi-input" value={tingkat} onChange={(e) => pilih(e.target.value as TingkatRamal, "")}>{Object.entries(TINGKAT_RAMAL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</FormField>
                <FormField label="Cari nama atau kode">{(a) => <input {...a} type="search" enterKeyHint="search" autoComplete="off" className="fi-input" value={ketik} onChange={(e) => setKetik(e.target.value)} />}</FormField>
                <span className="fi-btnrow"><Button type="submit" busy={load.status === "memuat" && d !== undefined}>Cari</Button>{cari && <Button variant="tertiary" onClick={() => pilih(tingkat, "")}>Hapus pencarian</Button>}</span></div>
                {d && d.cakupan !== null && <p className="fi-small fi-muted" style={{ margin: 0 }}>{d.cakupan > 0 ? `Yang bisa diperkirakan mewakili ${persen(d.cakupan)} penjualan tiga bulan terakhir. ` : ""}{d.belum > 0 ? `${angka(d.belum)} ${sebut} ${JARANG.toLowerCase()} untuk diperkirakan; cari namanya untuk melihat penjualannya. ` : ""}Pada bulan-bulan yang sudah lewat, empat dari lima penjualan sebenarnya jatuh di dalam kisarannya.</p>}
            </form>
            {!d ? <Tunggu load={load} ulang={ulang} label="Perkiraan rinci" /> : <>
                <Tunggu load={load} ulang={ulang} label="Perkiraan rinci" />
                <ResponsiveTable title={TINGKAT_RAMAL[tingkat]} count={d.semua} rows={tampil} rowKey={(r) => r.kunci} empty={cari ? { title: "Tidak ada yang cocok", message: `Tidak ada ${sebut} dengan nama atau kode itu yang terjual dalam tiga bulan terakhir.` } : { title: "Belum ada yang bisa diperkirakan", message: "Dihitung tiap malam dari penjualan tiga bulan sebelumnya." }}
                    columns={[{ key: "nama", header: "Nama", cell: (r) => <>{judul(r)}{kode(r)}</> }, ...(berjalan ? [{ key: "jalan", header: "Sudah terjual", align: "end" as const, cell: (r: BarisRamalRinci) => uang(r.berjalan) }] : []), { key: "nilai", header: "Perkiraan", align: "end", cell: (r) => (r.nilai === null ? <span className="fi-muted">{JARANG}</span> : <>{uang(r.nilai)}<br /><span className="fi-small fi-muted">{antara(r)}</span></>) }, { key: "rata", header: "Rata-rata sebulan", align: "end", cell: (r) => <>{uang(r.rata)}<br /><span className="fi-small fi-muted">{banding(r)}</span></> }]}
                    mobileItem={(r) => <ListItem nama={judul(r)} amount={r.nilai === null ? "-" : uang(r.nilai)} title={`${antara(r).replace(/^a/, "A")}${berjalan ? `, sudah terjual ${uang(r.berjalan)}` : ""}`} meta={r.nilai === null ? `Rata-rata sebulan ${uang(r.rata)}` : `${banding(r)} dari rata-rata sebulan ${uang(r.rata)}`} />} />{lagi}
                {d.semua > d.rows.length && <p className="fi-small fi-muted" style={{ margin: "8px 12px 12px" }}>{angka(d.rows.length)} terbesar dari {angka(d.semua)}. Cari namanya untuk melihat yang lain.</p>}</>}
        </Section>
    );
}
export function Pengaruh({ p }: { p: Isi }) {
    const { uang, bagian } = useSamar(), b = p.banding;
    return (
        <Section title="Yang ikut memengaruhi" subtitle="Bulan ini dibanding bulan lalu pada hari kerja yang sama">
            <div className="fi-sect-in">
                <DaftarNilai label="Yang ikut memengaruhi" items={[
                    { key: "hari", nama: "Hari kerja sebulan", nilai: `${p.hariKerja.kini} hari`, ketNilai: `Bulan lalu ${p.hariKerja.lalu} hari` },
                    ...(b ? [{ key: "toko", nama: "Toko yang membeli", nilai: angka(b.toko), ketNilai: `${bandingkan(b.toko, b.tokoLalu)} dari ${angka(b.tokoLalu)}` }, { key: "sales", nama: "Sales yang menjual", nilai: angka(b.sales), ketNilai: `Bulan lalu ${angka(b.salesLalu)}` },
                        { key: "potongan", nama: "Potongan harga di faktur", ket: "Dari penjualan sebelum potongan, termasuk potongan program", nilai: bagian(b.potongan), ketNilai: `Bulan lalu ${bagian(b.potonganLalu)}` }] : []),
                    { key: "kosong", nama: "Barang laku yang sedang kosong", ket: p.kosong.nilai > 0 ? `Penjualan yang diperkirakan hilang 30 hari terakhir ${uang(p.kosong.nilai)}. Belum ditambahkan ke perkiraan di atas` : undefined, nilai: `${angka(p.kosong.barang)} barang` }]} />
                <p className="fi-small fi-muted" style={{ margin: 0 }}>Hari libur diambil dari kalender kerja. Ramadan dan Lebaran, Natal, tanggal gajian, program baru, kenaikan harga, dan wilayah baru belum dihitung sendiri. Bila Anda tahu pengaruhnya, pakai Koreksi dan tulis alasannya.</p>
            </div>
        </Section>
    );
}
