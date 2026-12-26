/*
 * Tujuan: Untung rugi program principal (owner Q450) dan target pembelian per divisi (Q452): mana yang didukung penjualan, mana yang hanya menambah stok.
 * Caller: ./Pembelian (hanya pembelian.harga). Dependensi: GET /api/pembelian?bagian=barang|target|pilihan, POST target, lib/pembelian/aturan (hitungProgram). Main Functions: Program (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, JumlahSatuan, totalJumlah, type IsiJumlah, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu, angkaIsian, keIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import type { Barang } from "@/lib/gudang/db";
import { rupiah } from "@/lib/laporan-harian/ui";
import { BAWAAN, hitungProgram } from "@/lib/pembelian/aturan";
import type { BarisSaran, BarisTarget } from "@/lib/pembelian/saran";
import { hariIniWita } from "@/lib/tampil";
import { CariBarangBeli, angka, satuanBesar, tindak, useBeli, type Dasar, type PilihanBeli } from "./bersama";

export default function Program({ hak, kabar, jaga }: Dasar) {
    const [barang, setBarang] = useState<Barang | null>(null);
    return (
        <div className="grid gap-4">
            <Section title="Hitung untung rugi program" subtitle="Bandingkan membeli biasa dengan membeli lebih banyak karena program">
                <div className="fi-sect-in grid gap-3"><CariBarangBeli divisi="" nilai={barang} onUbah={setBarang} />{barang && <Hitung key={barang.no} b={barang} />}</div>
            </Section>
            <Target atur={hak.atur} kabar={kabar} jaga={jaga} />
        </div>
    );
}
function Hitung({ b }: { b: Barang }) {
    const [load, ulang] = useBeli<{ barang: BarisSaran | null }>({ bagian: "barang", no: b.no });
    return load.data ? <Isi b={b} s={load.data.barang} /> : <Tunggu load={load} ulang={ulang} label="Penjualan barang ini" />;
}
function Isi({ b, s }: { b: Barang; s: BarisSaran | null }) {
    const besar = satuanBesar(b.rasio), harga = s?.harga != null ? keIsian(Math.round(s.harga * besar.isi * 100) / 100) : "", [normal, setNormal] = useState<IsiJumlah>(s?.saran ? { [besar.nama]: keIsian(Math.ceil(s.saran / besar.isi)) } : {}), [program, setProgram] = useState<IsiJumlah>({}), [f, setF] = useState({ normal: harga, program: "", bunga: "" });
    const [n, p, hn, hp, bunga] = [totalJumlah(normal, b.rasio), totalJumlah(program, b.rasio), angkaIsian(f.normal), angkaIsian(f.program), angkaIsian(f.bunga)], h = n !== null && p && hn && hp && bunga !== null ? hitungProgram({ normal: n, program: p, hargaNormal: hn / besar.isi, hargaProgram: hp / besar.isi, perHari: s?.perHari ?? 0, punya: s?.punya ?? 0, bungaPersen: bunga }) : null, hari = (x: number | null) => (x === null ? "Tidak bisa diperkirakan" : `${angka(x)} hari`);
    const uang = (k: keyof typeof f, label: string, help?: string) => <FormField label={label} required help={help}>{(a) => <input {...a} inputMode="decimal" autoComplete="off" className="fi-input fi-tnum" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}</FormField>;
    return <>
        <p className="fi-small">{s ? `Terjual sekitar ${angka(s.perHari * 30 / besar.isi, 1)} ${besar.nama} sebulan. Stok dan yang dalam perjalanan ${angka(s.punya / besar.isi, 1)} ${besar.nama}.` : "Barang ini tidak punya stok maupun penjualan 90 hari terakhir."}</p>
        <Isian>
            <JumlahSatuan label="Jumlah pembelian biasa" rasio={b.rasio} isi={normal} onUbah={setNormal} required /><JumlahSatuan label="Jumlah dengan program" rasio={b.rasio} isi={program} onUbah={setProgram} help="Termasuk barang bonusnya." required />
            {uang("normal", `Harga biasa per ${besar.nama || "satuan"} (Rp)`)}{uang("program", `Harga program per ${besar.nama || "satuan"} (Rp)`, "Total yang dibayar dibagi jumlah barangnya, termasuk bonus.")}
            {uang("bunga", "Biaya modal setahun (%)", "Bunga pinjaman bank. Tanyakan Finance.")}
        </Isian>
        {h && <><KeyValues items={[["Bayar bila membeli biasa", rupiah(h.totalNormal)], ["Bayar bila ikut program", rupiah(h.totalProgram)], ["Tambahan modal", rupiah(h.tambahanModal)], ["Stok habis bila membeli biasa", hari(h.umurNormal)], ["Stok habis bila ikut program", hari(h.umurProgram)], ["Hemat dari harga program", rupiah(h.hemat)], ["Biaya modal selama stoknya tertahan", h.biayaModal === null ? "Tidak bisa diperkirakan" : rupiah(h.biayaModal)]]} />
            {h.untung === null ? <MessageStrip tone="warn" title="Untungnya belum bisa dihitung.">Barang ini tidak punya penjualan, jadi lama habisnya tidak diketahui.</MessageStrip>
                : <MessageStrip tone={h.untung <= 0 ? "neg" : h.berlebih ? "warn" : "pos"} title={h.untung <= 0 ? `Program ini rugi ${rupiah(-h.untung)}.` : `Program ini untung ${rupiah(h.untung)}.`}>{h.berlebih ? `Stoknya cukup lebih dari ${BAWAAN.lebih} hari. Periksa tanggal kedaluwarsa dan tempat di gudang.` : "Belum termasuk promo ke toko dan biaya gudang."}</MessageStrip>}</>}
    </>;
}

const geser = (n: number) => { const [t, b] = hariIniWita().split("-").map(Number); return new Date(Date.UTC(t, b - 1 + n, 1)).toISOString().slice(0, 7); };
const namaBulan = (b: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${b}-01T00:00:00Z`));
function Target({ atur, kabar, jaga }: { atur: boolean; kabar: (t: string) => void; jaga: Jaga }) {
    const [bulan, setBulan] = useState(geser(0)), kini = bulan === geser(0), [load, ulang] = useBeli<{ rows: BarisTarget[] }>({ bagian: "target", bulan }), d = load.data, [ubah, setUbah] = useState<{ divisi: string; nilai: number | null } | null>(null), uang = (n: number | null) => (n === null ? "-" : rupiah(n));
    return (
        <Section title="Target pembelian dari principal" subtitle="Nilai LPB sebelum PPN" actions={atur ? <Button onClick={() => setUbah({ divisi: "", nilai: null })}>Isi target</Button> : undefined}>
            <div className="fi-sect-in" style={{ maxWidth: 260 }}><FormField label="Bulan">{(a) => <select {...a} className="fi-input" value={bulan} onChange={(e) => setBulan(e.target.value)}>{[1, 0, -1, -2].map(geser).map((b) => <option key={b} value={b}>{namaBulan(b)}</option>)}</select>}</FormField></div>
            {!d ? <Tunggu load={load} ulang={ulang} label="Target" /> : <ResponsiveTable title="Divisi" count={d.rows.length} rows={d.rows} rowKey={(r) => r.divisi} status={load.status} error={load.error} onRetry={ulang}
                columns={[{ key: "divisi", header: "Divisi", cell: (r) => (atur ? <button type="button" className="fi-link" onClick={() => setUbah({ divisi: r.divisi, nilai: r.target })}>{r.divisi}</button> : r.divisi) }, { key: "target", header: "Target", align: "end", cell: (r) => (r.target === null ? "Belum diisi" : rupiah(r.target)) }, { key: "datang", header: "Sudah datang", align: "end", cell: (r) => rupiah(r.datang) },
                    ...(kini ? [{ key: "jalan", header: "Dalam perjalanan", align: "end" as const, cell: (r: BarisTarget) => rupiah(r.perjalanan) }] : []), { key: "kurang", header: "Kurang", align: "end", cell: (r) => uang(r.kurang) },
                    ...(kini ? [{ key: "saran", header: "Memang dibutuhkan", align: "end" as const, cell: (r: BarisTarget) => rupiah(r.saran) }, { key: "lebih", header: "Tidak didukung penjualan", align: "end" as const, cell: (r: BarisTarget) => (r.lebih ? <StatusBadge tone="warn">{rupiah(r.lebih)}</StatusBadge> : uang(r.lebih)) }] : [])]}
                mobileItem={(r) => <ListItem nama={r.divisi} title={r.target === null ? "Target belum diisi" : `Target ${rupiah(r.target)}`} amount={rupiah(r.datang)} meta={[r.kurang !== null && `kurang ${rupiah(r.kurang)}`, kini && `dibutuhkan ${rupiah(r.saran)}`].filter(Boolean).join(", ")} badge={r.lebih ? <StatusBadge tone="warn">{`${rupiah(r.lebih)} tidak didukung penjualan`}</StatusBadge> : undefined} onClick={atur ? () => setUbah({ divisi: r.divisi, nilai: r.target }) : undefined} />}
                empty={{ title: `Belum ada target dan LPB ${namaBulan(bulan)}`, message: atur ? "Isi target dari surat principal." : "Kepala Pembelian yang mengisinya." }} />}
            {ubah && <FormTarget key={ubah.divisi} {...ubah} bulan={bulan} jaga={jaga} onTutup={() => setUbah(null)} onJadi={(x) => { setUbah(null); ulang(); kabar(`Target ${x} ${namaBulan(bulan)} tersimpan.`); }} />}
        </Section>
    );
}
function FormTarget({ divisi: awal, nilai, bulan, jaga, onTutup, onJadi }: { divisi: string; nilai: number | null; bulan: string; jaga: Jaga; onTutup: () => void; onJadi: (divisi: string) => void }) {
    const [load] = useBeli<PilihanBeli>({ bagian: "pilihan" }), semula = nilai === null ? "" : keIsian(nilai), [divisi, setDivisi] = useState(awal), [isi, setIsi] = useState(semula), n = angkaIsian(isi);
    return <DialogIsian jaga={jaga} terisi={divisi !== awal || isi !== semula} open onClose={onTutup} title={`Target ${namaBulan(bulan)}`} description="Sebelum PPN, menurut surat atau kesepakatan dengan principal." confirmLabel="Simpan target" confirmDisabled={!divisi ? "Pilih divisinya" : n === null ? "Isi nilainya dalam rupiah" : undefined} onConfirm={async () => { await tindak("target", { divisi, bulan, nilai: n }); onJadi(divisi); }}>
        <FormField label="Divisi" required>{(a) => <select {...a} className="fi-input" value={divisi} disabled={Boolean(awal)} onChange={(e) => setDivisi(e.target.value)}><option value="">Pilih divisi</option>{(load.data?.divisi ?? (awal ? [awal] : [])).map((x) => <option key={x}>{x}</option>)}</select>}</FormField>
        <FormField label="Target (Rp)" required>{(a) => <input {...a} inputMode="numeric" autoComplete="off" className="fi-input fi-tnum" value={isi} onChange={(e) => setIsi(e.target.value)} />}</FormField>
    </DialogIsian>;
}
