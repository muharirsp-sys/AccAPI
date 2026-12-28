/*
 * Tujuan: Manajemen, bagian Laba (owner Q269, Q295-Q299): susunan laba satu bulan, penyebab perubahannya, laba tiap divisi sesudah biaya bersama dibagi, biaya sampai jurnalnya, dan rincian menurut divisi, principal, barang, toko, Sales, atau kota sampai ke fakturnya.
 * Caller: ./Manajemen. Dependensi: GET /api/manajemen?bagian=laba|rinci|telusur|biaya, ./bersama. Main Functions: Laba (default), Rinci, Telusur, JurnalBiaya. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, DaftarNilai, EmptyState, ListItem, ResponsiveTable, Section, type BarisNilai } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { KELOMPOK, totalBiaya, type Biaya, type Kelompok } from "@/lib/manajemen/aturan";
import { TINGKAT, URUT, type Tingkat, type Urut } from "@/lib/manajemen/pilihan";
import type { BarisRinci, BarisTelusur, IsiLaba } from "@/lib/manajemen/lihat";
import { tanggalWita } from "@/lib/tampil";
import { UntungModal } from "./UntungModal";
import { BatangSebab, SampaiKapan, TanyaAi, angka, bandingkan, bulanTeks, useManajemen, useSamar, type Dasar, type Tujuan } from "./bersama";

/** Harga pokok di tingkat ini hasil pembagian faktur ke barangnya. */
const KIRA: readonly Tingkat[] = ["principal", "kategori", "merek", "barang"];
const namaMasa = (p: string) => (p === "28" ? "28 hari terakhir" : bulanTeks(p));
const isiBiaya = (b: Biaya, uang: (n: number) => string): BarisNilai[] => (Object.keys(KELOMPOK) as Kelompok[]).flatMap((k) => (b[k] ? [{ key: k, nama: KELOMPOK[k], nilai: uang(-b[k]!) }] : []));
export default function Laba({ awal, buka, ingat }: Dasar & { awal: Tujuan }) {
    const [periode, setPeriode] = useState(awal.periode ?? ""), [load, ulang] = useManajemen<IsiLaba>({ bagian: "laba", ...(periode ? { periode } : {}) }), d = load.data, { uang, bagian, ubah } = useSamar();
    if (!d) return <Tunggu load={load} ulang={ulang} label="Laba" />;
    if (!d.masa) return <div className="grid gap-4"><SampaiKapan k={d.kepala} /><EmptyState title="Belum ada bulan yang terhitung" message="Laba dihitung sejak September 2026 dan muncul sesudah jurnalnya terbaca." /></div>;
    const m = d.masa, k = d.kini, x = d.dulu, nama = namaMasa(m.periode), pembanding = m.periode === "28" ? "28 hari sebelumnya" : d.banding ? (d.banding.periode.endsWith("~") ? `${bulanTeks(d.banding.periode.slice(0, 7))} sampai ${tanggalWita(d.banding.sampai)}` : bulanTeks(d.banding.periode)) : "", beda = (a: number, b?: number) => (x ? bandingkan(a, b) : undefined);
    const susunan: BarisNilai[] = [{ key: "bruto", nama: "Penjualan sebelum potongan", nilai: uang(k.bruto), ketNilai: beda(k.bruto, x?.bruto) }, { key: "potong", nama: "Potongan di faktur", nilai: uang(k.dpp - k.bruto) }, { key: "retur", nama: "Retur", nilai: uang(-k.retur), ketNilai: beda(k.retur, x?.retur) }, { key: "bersih", nama: "Penjualan bersih", ket: "Sebelum PPN", nilai: uang(k.bersih), ketNilai: beda(k.bersih, x?.bersih) },
        { key: "pokok", nama: "Harga pokok", ket: "Dari jurnal tiap faktur, sesudah dikurangi yang kembali lewat retur", nilai: uang(-(k.pokok - k.returPokok)) }, { key: "untung", nama: "Untung kotor", ket: `${bagian(k.margin)} dari penjualan bersih`, nilai: uang(k.untung), ketNilai: beda(k.untung, x?.untung), nada: k.untung < 0 ? "neg" : undefined }, ...isiBiaya(k.biaya, uang),
        { key: "akhir", nama: "Untung sesudah biaya yang tercatat", ket: "Belum termasuk gaji, sewa, penyusutan, dan bunga yang tidak dicatat di Accurate", nilai: uang(k.akhir), ketNilai: beda(k.akhir, x?.akhir), nada: k.akhir < 0 ? "neg" : undefined }];
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Laba" />
            <SampaiKapan k={d.kepala} />
            <div className="flex flex-wrap items-end gap-3" data-tanpa-cetak><div style={{ flex: "1 1 200px", maxWidth: 320 }}><FormField label="Masa">{(a) => <select {...a} className="fi-input" value={m.periode} onChange={(e) => { setPeriode(e.target.value); ingat({ periode: e.target.value === d.bulan[0]?.periode ? "" : e.target.value }); }}>{d.bulan.map((b) => <option key={b.periode} value={b.periode}>{bulanTeks(b.periode)}</option>)}<option value="28">28 hari terakhir</option></select>}</FormField></div><TanyaAi tanya={`Jelaskan laba ${nama} dan penyebab perubahannya.`} /></div>
            <div className="grid gap-4 xl:grid-cols-2" style={{ alignItems: "start" }}>
                <Section title={`Susunan laba ${nama}`} subtitle={`${tanggalWita(m.dari)} sampai ${tanggalWita(m.sampai)}${pembanding ? `, dibanding ${pembanding}` : ""}`}><div className="fi-sect-in"><DaftarNilai label="Susunan laba" items={susunan} /></div></Section>
                {d.sebab && x && <Section title="Penyebab perubahannya" subtitle={`Untung sesudah biaya ${k.akhir < x.akhir ? "turun" : "naik"} ${uang(Math.abs(k.akhir - x.akhir))} dibanding ${pembanding}`}><div className="fi-sect-in"><BatangSebab label="Penyebab perubahan" rows={d.sebab.map((s) => ({ ...s, ket: s.isi.length ? `Paling berpengaruh: ${s.isi.slice(0, 3).map((y) => `${y.nama} ${ubah(y.nilai)}`).join(", ")}` : undefined }))} /><p className="fi-small fi-muted" style={{ margin: 0 }}>Jumlah semua baris ini tepat sama dengan perubahan untungnya. Angkanya menunjukkan dari mana perubahan itu datang, bukan kenapa toko membeli lebih banyak atau lebih sedikit.</p></div></Section>}
            </div>
            <Section title="Laba tiap divisi" subtitle="Biaya kantor pusat dibagi menurut cara di Batas untung" actions={<Button variant="tertiary" onClick={() => buka({ bagian: "atur" })}>Cara membagi</Button>}>
                <ResponsiveTable title="Divisi" count={d.divisi.length} rows={d.divisi} rowKey={(r) => r.divisi} empty={{ title: "Belum ada penjualan" }} foot={{ label: "Semua divisi", cells: { bersih: uang(k.bersih), untung: uang(k.untung), biaya: uang(totalBiaya(k.biaya) - totalBiaya(d.sisaBagi)), akhir: uang(k.akhir + totalBiaya(d.sisaBagi)) } }}
                    rincian={{ nama: (r) => r.divisi, isi: (r) => <DaftarNilai label={`Biaya ${r.divisi}`} items={[{ key: "u", nama: "Untung kotor", nilai: uang(r.untung) }, ...isiBiaya(r.biaya, uang), { key: "a", nama: "Sesudah biaya", nilai: uang(r.akhir) }]} /> }}
                    columns={[{ key: "divisi", header: "Divisi", cell: (r) => <b>{r.divisi}</b> }, { key: "bersih", header: "Penjualan bersih", align: "end", cell: (r) => <>{uang(r.bersih)}{r.dulu && <><br /><span className="fi-small fi-muted">{bandingkan(r.bersih, r.dulu.bersih)}</span></>}</> }, { key: "untung", header: "Untung kotor", align: "end", cell: (r) => <>{uang(r.untung)}{r.dulu && <><br /><span className="fi-small fi-muted">{bandingkan(r.untung, r.dulu.untung)}</span></>}</> }, { key: "margin", header: "Dari penjualan", align: "end", cell: (r) => bagian(r.margin) }, { key: "biaya", header: "Biaya", align: "end", secondary: true, cell: (r) => uang(totalBiaya(r.biaya)) }, { key: "akhir", header: "Sesudah biaya", align: "end", cell: (r) => <b>{uang(r.akhir)}</b> }]}
                    mobileItem={(r) => <ListItem nama={r.divisi} amount={uang(r.akhir)} title={`Sesudah biaya. Untung kotornya ${uang(r.untung)}, ${bagian(r.margin)} dari penjualan`} />} />
                {totalBiaya(d.sisaBagi) !== 0 && <p className="fi-small fi-muted" style={{ margin: "8px 12px 12px" }}>{uang(totalBiaya(d.sisaBagi))} tidak dibagi ke divisi: {isiBiaya(d.sisaBagi, uang).map((b) => String(b.nama).toLowerCase()).join(", ")}.</p>}
            </Section>
            <UntungModal />
            <Rinci periode={m.periode} nama={nama} ingat={ingat} awal={Object.hasOwn(TINGKAT, awal.tingkat ?? "") ? awal.tingkat as Tingkat : "principal"} dicari={awal.cari ?? ""} />
            <Section title="Biaya menurut akun" subtitle={`${nama}, dari jurnal Accurate`}>
                <ResponsiveTable title="Akun" count={d.akun.length} rows={d.akun} rowKey={(r) => r.akun} empty={{ title: "Belum ada biaya yang tercatat" }} rincian={{ nama: (r) => r.nama, isi: (r) => <JurnalBiaya periode={m.periode} akun={r.akun} /> }}
                    columns={[{ key: "nama", header: "Nama akun", cell: (r) => <>{r.nama} <span className="fi-kode">{r.akun}</span></> }, { key: "kelompok", header: "Kelompok", secondary: true, cell: (r) => KELOMPOK[r.kelompok] }, { key: "nilai", header: "Mengurangi untung", align: "end", cell: (r) => uang(r.nilai) }, { key: "dulu", header: "Sebelumnya", align: "end", secondary: true, cell: (r) => (x ? uang(r.dulu) : "-") }]}
                    mobileItem={(r) => <ListItem nama={r.nama} amount={uang(r.nilai)} title={KELOMPOK[r.kelompok]} meta={x ? `sebelumnya ${uang(r.dulu)}` : undefined} />} />
                <p className="fi-small fi-muted" style={{ margin: "8px 12px 12px" }}>Angka minus berarti menambah untung, misalnya potongan dari principal.</p>
            </Section>
            <Section title="Bulan ke bulan">
                <ResponsiveTable title="Bulan" rows={d.bulan} rowKey={(r) => r.periode} empty={{ title: "Belum ada bulan yang terhitung" }}
                    columns={[{ key: "bulan", header: "Bulan", cell: (r) => <b>{bulanTeks(r.periode)}</b> }, { key: "bersih", header: "Penjualan bersih", align: "end", cell: (r) => uang(r.bersih) }, { key: "untung", header: "Untung kotor", align: "end", cell: (r) => uang(r.untung) }, { key: "margin", header: "Dari penjualan", align: "end", cell: (r) => bagian(r.margin) }, { key: "biaya", header: "Biaya", align: "end", secondary: true, cell: (r) => uang(totalBiaya(r.biaya)) }, { key: "akhir", header: "Sesudah biaya", align: "end", cell: (r) => <b>{uang(r.akhir)}</b> }]}
                    mobileItem={(r) => <ListItem nama={bulanTeks(r.periode)} amount={uang(r.akhir)} title={`Sesudah biaya. Untung kotornya ${uang(r.untung)} dari penjualan ${uang(r.bersih)}`} />} />
            </Section>
        </div>
    );
}
/** `dicari` = nama yang dibawa dari Ringkasan, supaya langsung terbuka di divisi itu. */
function Rinci({ periode, nama: masa, awal, dicari, ingat }: Pick<Dasar, "ingat"> & { periode: string; nama: string; awal: Tingkat; dicari: string }) {
    const [tingkat, setTingkat] = useState<Tingkat>(awal), [urut, setUrut] = useState<Urut>("penjualan"), [ketik, setKetik] = useState(dicari), [cari, setCari] = useState(dicari), [load, ulang] = useManajemen<{ rows: BarisRinci[]; semua: number }>({ bagian: "rinci", periode, tingkat, urut, cari }), rows = load.data?.rows ?? [], { uang, bagian, nama, samar } = useSamar();
    const { tampil, lagi } = useSebagian(rows, `${periode}|${tingkat}|${urut}|${cari}`), judul = (r: BarisRinci) => (tingkat === "toko" ? nama(r.nama) : r.nama), kode = (r: BarisRinci) => ((tingkat === "barang" || (tingkat === "toko" && !samar)) && r.kunci && r.kunci !== r.nama ? <span className="fi-kode"> {r.kunci}</span> : null);
    const pilih = (t: Tingkat, c: string) => { setTingkat(t); setCari(c); setKetik(c); ingat({ tingkat: t, cari: c }); };
    return (
        <Section title="Rincian laba" subtitle={`${masa}, menurut ${TINGKAT[tingkat].toLowerCase()}${cari ? `, yang cocok dengan "${cari}"` : ""}`}>
            <form className="fi-sect-in" role="search" onSubmit={(e) => { e.preventDefault(); pilih(tingkat, ketik.trim()); }}><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" style={{ alignItems: "end" }} data-tanpa-cetak>
                <FormField label="Menurut">{(a) => <select {...a} className="fi-input" value={tingkat} onChange={(e) => pilih(e.target.value as Tingkat, "")}>{Object.entries(TINGKAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</FormField>
                <FormField label="Urutkan">{(a) => <select {...a} className="fi-input" value={urut} onChange={(e) => setUrut(e.target.value as Urut)}>{Object.entries(URUT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</FormField>
                <FormField label="Cari nama atau kode">{(a) => <input {...a} type="search" enterKeyHint="search" autoComplete="off" className="fi-input" value={ketik} onChange={(e) => setKetik(e.target.value)} />}</FormField>
                <span className="fi-btnrow"><Button type="submit" busy={load.status === "memuat" && load.data !== undefined}>Cari</Button>{cari && <Button variant="tertiary" onClick={() => pilih(tingkat, "")}>Hapus pencarian</Button>}</span></div>
                {(KIRA.includes(tingkat) || urut === "margin") && <p className="fi-small fi-muted" style={{ margin: 0 }}>{KIRA.includes(tingkat) && "Harga pokok faktur dibagi ke barangnya menurut jumlah dan harga beli, jadi untung di sini perkiraan. Jumlah semuanya sama dengan jurnal yang sudah terbaca. "}{urut === "margin" && "Hanya yang penjualannya di atas nilai tengah."}</p>}
            </form>
            {!load.data ? <Tunggu load={load} ulang={ulang} label="Rincian laba" /> : <>
                <Tunggu load={load} ulang={ulang} label="Rincian laba" />
                <ResponsiveTable title={TINGKAT[tingkat]} count={load.data.semua} rows={tampil} rowKey={(r) => r.kunci || "-"} empty={cari ? { title: "Tidak ada yang cocok", message: `Tidak ada ${TINGKAT[tingkat].toLowerCase()} dengan nama atau kode itu.` } : { title: "Belum ada data", message: tingkat === "kategori" || tingkat === "merek" ? "Kategori dan merek diambil dari Pusat Barang, dan belum ada barang yang diisi." : undefined }} rincian={{ nama: judul, isi: (r) => <Telusur periode={periode} tingkat={tingkat} kunci={r.kunci} /> }}
                    columns={[{ key: "nama", header: "Nama", cell: (r) => <>{judul(r)}{kode(r)}</> }, { key: "bersih", header: "Penjualan bersih", align: "end", cell: (r) => <>{uang(r.bersih)}{r.dulu && <><br /><span className="fi-small fi-muted">{bandingkan(r.bersih, r.dulu.bersih)}</span></>}</> }, { key: "untung", header: "Untung kotor", align: "end", cell: (r) => <>{uang(r.untung)}{r.dulu && <><br /><span className="fi-small fi-muted">{bandingkan(r.untung, r.dulu.untung)}</span></>}</> }, { key: "margin", header: "Dari penjualan", align: "end", cell: (r) => bagian(r.margin) }, { key: "retur", header: "Retur", align: "end", secondary: true, cell: (r) => uang(r.retur) }]}
                    mobileItem={(r) => <ListItem nama={judul(r)} amount={uang(r.untung)} title={`Untung kotor, ${bagian(r.margin)} dari penjualan ${uang(r.bersih)}`} meta={r.dulu ? bandingkan(r.untung, r.dulu.untung) : undefined} />} />{lagi}
                {load.data.semua > rows.length && <p className="fi-small fi-muted" style={{ margin: "8px 12px 12px" }}>{angka(rows.length)} teratas dari {angka(load.data.semua)}. Cari namanya untuk melihat yang lain.</p>}</>}
        </Section>
    );
}
function Telusur({ periode, tingkat, kunci }: { periode: string; tingkat: Tingkat; kunci: string }) {
    const [load, ulang] = useManajemen<{ jenis: "dokumen" | "barang" | "hari"; rows: BarisTelusur[]; semua: number }>({ bagian: "telusur", periode, tingkat, kunci }), d = load.data, { uang, nama } = useSamar(), { tampil, lagi } = useSebagian(d?.rows ?? [], kunci);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Isinya" />;
    return <><DaftarNilai label={d.jenis === "dokumen" ? "Faktur dan retur" : d.jenis === "barang" ? "Barang" : "Tiap hari"} items={tampil.map((r) => ({ key: r.kunci, nama: d.jenis === "hari" ? tanggalWita(r.judul) : r.judul, ket: d.jenis === "dokumen" ? nama(r.ket) : r.ket, nilai: uang(r.bersih), ketNilai: `untung ${uang(r.untung)}`, nada: r.untung < 0 && r.bersih > 0 ? "neg" as const : undefined }))} />{lagi}{!d.rows.length && <p style={{ margin: 0 }}>Tidak ada isinya pada masa ini.</p>}{d.semua > d.rows.length && !lagi && <p className="fi-small fi-muted" style={{ margin: 0 }}>{angka(d.rows.length)} terbesar dari {angka(d.semua)}.</p>}</>;
}
function JurnalBiaya({ periode, akun }: { periode: string; akun: string }) {
    const [load, ulang] = useManajemen<{ rows: { nomor: string; tanggal: string; divisi: string; ket: string; nilai: number }[]; semua: number }>({ bagian: "biaya", periode, kunci: akun }), d = load.data, { uang, nama } = useSamar(), { tampil, lagi } = useSebagian(d?.rows ?? [], akun);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Jurnal" />;
    return <><DaftarNilai label="Jurnal" items={tampil.map((r, i) => ({ key: `${r.nomor}|${i}`, nama: r.nomor, ket: `${tanggalWita(r.tanggal)}${r.ket ? `. ${nama(r.ket)}` : ""}`, nilai: uang(r.nilai) }))} />{lagi}{!d.rows.length && <p style={{ margin: 0 }}>Tidak ada jurnalnya pada masa ini.</p>}{d.semua > d.rows.length && !lagi && <p className="fi-small fi-muted" style={{ margin: 0 }}>{angka(d.rows.length)} terbesar dari {angka(d.semua)}.</p>}</>;
}
