/*
 * Tujuan: Profil Principal, bagian Perbandingan (owner Q252): semua principal dengan ukuran yang sama, bisa diurutkan, dan sebarannya tiap kota.
 * Caller: ./ProfilPrincipal. Dependensi: GET /api/profil-principal?bagian=banding. Main Functions: Banding (default), Wilayah. Side Effects: HTTP.
 */
"use client";

import { useState, type ReactNode } from "react";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, DaftarNilai, ListItem, ResponsiveTable, Section } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import type { BarisBanding, BarisWilayah } from "@/lib/profil-principal/lihat";
import { rupiah } from "@/lib/laporan-harian/ui";
import { SampaiKapan, angka, naik, persen, useProfil, type Dasar, type Kepala } from "./bersama";

type Ukuran = { nama: string; ket: string; nilai: (x: BarisBanding) => number | null; tulis: (x: BarisBanding) => ReactNode; dalam?: boolean };
const UKURAN: Record<string, Ukuran> = {
    dpp28: { nama: "Penjualan 28 hari", ket: "Sebelum PPN, belum dikurangi retur.", nilai: (x) => x.dpp28, tulis: (x) => rupiah(x.dpp28) }, tumbuh: { nama: "Pertumbuhan", ket: "28 hari terakhir dibanding rata-rata sebelumnya.", nilai: (x) => x.tumbuh, tulis: (x) => naik(x.tumbuh) },
    bagian: { nama: "Bagian penjualan", ket: "Dari penjualan semua principal.", nilai: (x) => x.bagian, tulis: (x) => persen(x.bagian) }, toko: { nama: "Toko", ket: "Yang membeli 28 hari terakhir.", nilai: (x) => x.toko, tulis: (x) => angka(x.toko) },
    hariStok: { nama: "Stok cukup", ket: "Stok sekarang dibanding penjualan 28 hari.", nilai: (x) => x.hariStok, tulis: (x) => (x.hariStok === null ? "-" : `${angka(x.hariStok)} hari`) }, potongan: { nama: "Potongan harga", ket: "Bagian dari harga jual sebelum potongan.", nilai: (x) => x.potongan, tulis: (x) => persen(x.potongan) },
    retur: { nama: "Retur", ket: "Dibanding penjualan 28 hari.", nilai: (x) => x.retur, tulis: (x) => persen(x.retur) }, untung: { nama: "Untung kotor", ket: "Bagian dari penjualan, sesudah penggantian klaim.", nilai: (x) => x.untung, tulis: (x) => persen(x.untung), dalam: true },
    modal: { nama: "Uang tertahan", ket: "Nilai stok dikurangi utang ke principal itu. Retur yang belum dipotongkan sudah diperhitungkan.", nilai: (x) => x.modal, tulis: (x) => (x.modal === null ? "-" : rupiah(x.modal)), dalam: true }, putar: { nama: "Hasil dari stok", ket: "Untung kotor setahun dibanding nilai stok. 2 berarti dua kali nilai stoknya.", nilai: (x) => x.putar, tulis: (x) => (x.putar === null ? "-" : `${x.putar.toLocaleString("id-ID", { maximumFractionDigits: 1 })} kali`), dalam: true },
};
export default function Banding({ hak, buka }: Dasar) {
    const [load, ulang] = useProfil<Kepala & { rows: BarisBanding[]; wilayah: BarisWilayah[] }>({ bagian: "banding" }), d = load.data, [urut, setUrut] = useState<{ key: string; dir: "asc" | "desc" }>({ key: "dpp28", dir: "desc" });
    if (!d) return <Tunggu load={load} ulang={ulang} label="Perbandingan" />;
    const pakai = Object.entries(UKURAN).filter(([, u]) => !u.dalam || hak.angka), ini = UKURAN[urut.key], tanda = urut.dir === "asc" ? 1 : -1, rows = [...d.rows].sort((x, y) => { const [a, b] = [ini.nilai(x), ini.nilai(y)]; return a === null ? 1 : b === null ? -1 : (a - b) * tanda; });
    return (
        <div className="grid gap-4">
            <SampaiKapan d={d} />
            <Section title="Perbandingan principal" subtitle={`${ini.nama}: ${ini.ket}`}>
                {/* Di ponsel judul kolom tidak ada, jadi urutannya dipilih di sini. */}
                <div className="fi-sect-in flex-wrap items-end" style={{ display: "flex" }}><div style={{ flex: "1 1 200px", maxWidth: 320 }}><FormField label="Urutkan menurut">{(a) => <select {...a} className="fi-input" value={urut.key} onChange={(e) => setUrut({ ...urut, key: e.target.value })}>{pakai.map(([k, u]) => <option key={k} value={k}>{u.nama}</option>)}</select>}</FormField></div>
                    <div className="fi-segs" role="group" aria-label="Arah urutan">{(["desc", "asc"] as const).map((x) => <button key={x} type="button" aria-pressed={urut.dir === x} onClick={() => setUrut({ ...urut, dir: x })}>{x === "desc" ? "Terbesar dulu" : "Terkecil dulu"}</button>)}</div></div>
                <ResponsiveTable title="Principal" count={rows.length} rows={rows} rowKey={(x) => x.code} sort={urut} onSortChange={(k) => setUrut({ key: k, dir: urut.key === k && urut.dir === "desc" ? "asc" : "desc" })}
                    columns={[{ key: "nama", header: "Nama principal", cell: (x) => <Button variant="tertiary" onClick={() => buka("daftar", x.code)}>{x.nama}</Button> }, ...pakai.map(([k, u]) => ({ key: k, header: u.nama, align: "end" as const, sortable: true, cell: u.tulis }))]}
                    mobileItem={(x) => <ListItem nama={x.nama} amount={ini.tulis(x)} title={ini.nama} meta={pakai.filter(([k, u]) => k !== urut.key && ["dpp28", "tumbuh", "hariStok", "untung"].includes(k) && u.nilai(x) !== null).map(([, u]) => `${u.nama} ${String(u.tulis(x)).toLowerCase().replace(/^rp/, "Rp")}`).join(", ")} onClick={() => buka("daftar", x.code)} />}
                    empty={{ title: "Belum ada yang bisa dibandingkan", message: "Angkanya dihitung sendiri tiap 3 jam." }} />
            </Section>
            {d.wilayah.length > 0 && <Wilayah rows={d.wilayah} nama={new Map(d.rows.map((x) => [x.code, x.nama]))} />}
        </div>
    );
}
const TERATAS = 5;
function Wilayah({ rows, nama }: { rows: BarisWilayah[]; nama: ReadonlyMap<string, string> }) {
    const [satu, setSatu] = useState(""), urut = [...nama].filter(([c]) => rows.some((w) => w.nilai[c])), isi = satu ? rows.map((w) => ({ ...w, total: w.nilai[satu] ?? 0 })).filter((w) => w.total > 0).sort((x, y) => y.total - x.total) : rows, jumlah = isi.reduce((n, w) => n + w.total, 0), { tampil, lagi } = useSebagian(isi, satu);
    const besar = (w: BarisWilayah) => Object.entries(w.nilai).sort((x, y) => y[1] - x[1]).slice(0, TERATAS);
    return (
        <Section title="Penjualan tiap kota" subtitle="28 hari terakhir, menurut kota tokonya di JKS">
            <div className="fi-sect-in"><div style={{ maxWidth: 360 }}><FormField label="Principal">{(a) => <select {...a} className="fi-input" value={satu} onChange={(e) => setSatu(e.target.value)}><option value="">Semua principal</option>{urut.map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select>}</FormField></div></div>
            <ResponsiveTable title="Kota" count={isi.length} rows={[...tampil]} rowKey={(w) => w.wilayah} rincian={satu ? undefined : { nama: (w) => w.wilayah, isi: (w) => <DaftarNilai label={`Principal terbesar di ${w.wilayah}`} items={besar(w).map(([c, n]) => ({ key: c, nama: nama.get(c) ?? c, nilai: rupiah(n), ketNilai: persen(w.total > 0 ? n / w.total : null) }))} /> }}
                columns={[{ key: "k", header: "Kota", cell: (w) => w.wilayah }, { key: "n", header: "Penjualan", align: "end", cell: (w) => rupiah(w.total) }, { key: "b", header: "Bagian", align: "end", cell: (w) => persen(jumlah > 0 ? w.total / jumlah : null) }]}
                mobileItem={(w) => <ListItem nama={w.wilayah} amount={rupiah(w.total)} title={`${persen(jumlah > 0 ? w.total / jumlah : null)} dari penjualan`} />} empty={{ title: "Belum ada penjualan" }} />
            {lagi}
        </Section>
    );
}
