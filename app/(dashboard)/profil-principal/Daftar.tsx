/*
 * Tujuan: Profil Principal, bagian Semua principal (owner Q251, Q253, Q256): principal dengan kondisi yang perlu dilihat lebih dulu, lalu yang lain, dan janji yang jatuh tempo.
 * Caller: ./ProfilPrincipal. Dependensi: ./bersama. Main Functions: Daftar (default), IsiDaftar. Side Effects: tidak ada.
 */
"use client";

import { useState } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Button, EmptyState, ListItem, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { PENILAIAN } from "@/lib/profil-principal/aturan";
import type { janjiTerbuka } from "@/lib/profil-principal/db";
import type { BarisDaftar } from "@/lib/profil-principal/lihat";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalWita } from "@/lib/tampil";
import { SampaiKapan, angka, naik, type Dasar, type Hak, type Kepala } from "./bersama";

export type IsiDaftar = Kepala & { rows: BarisDaftar[]; janji: Awaited<ReturnType<typeof janjiTerbuka>>; hak: Hak; hariIni: string };
const masalah = (x: BarisDaftar) => x.sehat.filter((s) => s.nilai === "buruk"), lihat = (x: BarisDaftar) => x.sehat.filter((s) => s.nilai === "perhatian");
/** Tanpa penjualan dan stok yang bisa dinilai, "Baik" hanya berarti tidak ada utang yang lewat. */
const belumTahu = (x: BarisDaftar) => x.sehat.every((s) => s.nilai === "belum" || (s.kode !== "pertumbuhan" && s.kode !== "stok"));
const daftarNama = (s: BarisDaftar["sehat"]) => s.map((x) => PENILAIAN[x.kode].toLowerCase()).join(", ");
export default function Daftar({ d, buka }: Dasar & { d: IsiDaftar }) {
    const [cari, setCari] = useState(""), q = cari.trim().toLowerCase(), rows = d.rows.filter((x) => !q || x.nama.toLowerCase().includes(q) || x.code.toLowerCase().includes(q)), nama = new Map(d.rows.map((x) => [x.code, x.nama]));
    const Tanda = ({ x }: { x: BarisDaftar }) => (masalah(x).length ? <StatusBadge tone="neg" wrap>Bermasalah: {daftarNama(masalah(x))}</StatusBadge> : lihat(x).length ? <StatusBadge tone="warn" wrap>Perlu dilihat: {daftarNama(lihat(x))}</StatusBadge> : belumTahu(x) ? <StatusBadge tone="neu">Belum cukup data</StatusBadge> : <StatusBadge tone="pos">Baik</StatusBadge>);
    if (!d.sampai) return <EmptyState title="Angka principal belum pernah dihitung" message="Hitungannya jalan sendiri di belakang layar tiap 3 jam, dari penjualan, retur, penerimaan barang, dan stok di Accurate." />;
    return (
        <div className="grid gap-4">
            <SampaiKapan d={d} />
            {d.janji.length > 0 && <Section title="Janji yang jatuh tempo" subtitle="Lewat batas waktu, atau dalam 7 hari ke depan">
                <ul style={POLOS}>{d.janji.map((j, i) => <li key={i}><ListItem nama={j.isi} title={`${nama.get(j.principal) ?? j.principal}, dikerjakan ${j.pihak === "kita" ? "kita" : "principal"}${j.pic ? ` (${j.pic})` : ""}`} meta={`Batas ${tanggalWita(j.batas)}, dari ${j.judul}`} badge={j.lewat ? <StatusBadge tone="neg">Lewat</StatusBadge> : undefined} onClick={() => buka("kesepakatan", j.principal)} /></li>)}</ul>
            </Section>}
            <Section title="Semua principal" subtitle="Yang penjualannya terbesar di atas">
                <div className="fi-sect-in"><div style={{ maxWidth: 360 }}><FormField label="Cari principal">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField></div></div>
                <ResponsiveTable title="Principal" count={rows.length} rows={rows} rowKey={(x) => x.code}
                    columns={[{ key: "n", header: "Nama principal", cell: (x) => <b>{x.nama}</b> }, { key: "p", header: "Penjualan 28 hari", align: "end", cell: (x) => <>{rupiah(x.dpp28)}<br /><span className="fi-small fi-muted">{naik(x.tumbuh)}</span></> }, { key: "t", header: "Toko", align: "end", secondary: true, cell: (x) => angka(x.toko) }, { key: "s", header: "Stok cukup", align: "end", secondary: true, cell: (x) => (x.hariStok === null ? "-" : `${angka(x.hariStok)} hari`) },
                        { key: "k", header: "Keadaan", cell: (x) => <Tanda x={x} /> }, { key: "a", header: "Tindakan", cell: (x) => <Button variant="tertiary" aria-label={`Buka profil ${x.nama}`} onClick={() => buka("daftar", x.code)}>Buka</Button> }]}
                    mobileItem={(x) => <ListItem nama={x.nama} amount={rupiah(x.dpp28)} title={x.tumbuh === null ? "Penjualan 28 hari" : `${naik(x.tumbuh)} dari biasanya`} meta={`${angka(x.toko)} toko${x.hariStok === null ? "" : `, stok cukup ${angka(x.hariStok)} hari`}`} badge={<Tanda x={x} />} onClick={() => buka("daftar", x.code)} />}
                    empty={{ title: q ? "Tidak ada principal yang cocok" : "Belum ada principal yang punya penjualan" }} />
            </Section>
        </div>
    );
}
