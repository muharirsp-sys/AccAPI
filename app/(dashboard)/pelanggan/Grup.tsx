/*
 * Tujuan: Pengesahan kelompok toko (P1.6, owner Q10, Q1158): beberapa kode pelanggan yang memang satu toko fisik. Kode, piutang, dan izin tiap divisi tidak digabung.
 * Caller: ./Pelanggan (pemegang pelanggan.sahkan_toko). Dependensi: GET /api/pelanggan?grup=1, POST grup_cocok / grup_putus, components/fiori. Main Functions: Grup (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Button, EmptyState, ErrorState, ListItem, MessageStrip, ResponsiveTable, Section, Skeleton, StatusBadge, type Tone } from "@/components/fiori/core";
import { ConfirmDialog, useLoad } from "@/components/fiori/interactive";
import { useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import type { BarisGrup, Grup as Data, MasalahGrup } from "@/lib/pelanggan/db";
import { angka, Ket, tindak, UL, URL_PEL } from "./bersama";

const MASALAH: Record<MasalahGrup, [Tone, string]> = { nama_beda: ["warn", "Nama berbeda"], jenis_beda: ["info", "Jenis toko berbeda"], nama_berubah: ["neg", "Nama berubah sesudah disetujui"], beda_toko: ["neu", "Diputus bukan toko yang sama"] };
const muat = () => baca(`${URL_PEL}?grup=1`, (j) => j as unknown as Data, "Kelompok toko gagal dimuat.");
const Anggota = ({ r }: { r: BarisGrup }) => <ul style={UL}>{r.anggota.map((a) => <li key={a.no} className="fi-small"><b>{a.nama}</b> {a.no}, {a.divisi}{a.kategori ? `, ${a.kategori}` : ""}{a.alamat ? `, ${a.alamat}` : ""}</li>)}</ul>;

export default function Grup() {
    const [load, ulang] = useLoad(muat), [masalah, setMasalah] = useState<MasalahGrup | "">(""), [pilih, setPilih] = useState<Set<string>>(new Set()), [putus, setPutus] = useState<"satu_toko" | "beda_toko" | null>(null), [semua, setSemua] = useState(false), [kabar, setKabar] = useState("");
    const d = load.data, rows = (d?.rows ?? []).filter((r) => (masalah ? r.masalah === masalah : r.masalah !== "beda_toko")), { tampil, lagi } = useSebagian<BarisGrup>(rows, masalah), terpilih = tampil.filter((r) => pilih.has(r.kode));
    if (!d) return load.status === "galat" ? <ErrorState title="Kelompok toko belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={6} label="Memuat kelompok toko" />;
    const beres = (teks: string) => { setPilih(new Set()); setPutus(null); setSemua(false); setKabar(teks); ulang(); };
    return (
        <>
            {kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
            {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
            <Section id="cocok" title="Kode, nama, dan jenisnya sama" subtitle={`${angka(d.sah)} toko sudah disetujui`} actions={d.cocok > 0 ? <Button variant="primary" onClick={() => setSemua(true)}>Setujui {angka(d.cocok)} toko…</Button> : undefined}>
                <div className="fi-sect-in"><p style={{ margin: 0 }}>{d.cocok > 0 ? `${angka(d.cocok)} toko punya kode dasar, nama, dan jenis yang sama di setiap divisi, dan belum disetujui.` : "Tidak ada yang menunggu persetujuan."} Persetujuan ini hanya membuat riwayatnya bisa dibaca di satu halaman. Kode, piutang, dan izin tiap divisi tetap terpisah.</p></div>
            </Section>
            <Section id="periksa" title="Perlu diperiksa satu per satu" subtitle={`${angka(rows.length)} toko`} actions={terpilih.length > 0 ? <><Button onClick={() => setPutus("beda_toko")}>Bukan toko yang sama ({terpilih.length})…</Button><Button variant="primary" onClick={() => setPutus("satu_toko")}>Satu toko ({terpilih.length})…</Button></> : undefined}>
                <div className="fi-sect-in"><div><div className="fi-segs" role="group" aria-label="Masalah">{(["", "nama_berubah", "nama_beda", "jenis_beda", "beda_toko"] as const).map((m) => <button key={m} type="button" aria-pressed={masalah === m} onClick={() => { setMasalah(m); setPilih(new Set()); }}>{m ? MASALAH[m][1] : "Semua yang menunggu"} ({angka(d.rows.filter((r) => (m ? r.masalah === m : r.masalah !== "beda_toko")).length)})</button>)}</div></div></div>
                {rows.length === 0 ? <EmptyState title="Tidak ada yang perlu diperiksa" /> : <>
                    <ResponsiveTable<BarisGrup> title="Kelompok toko" count={rows.length} rows={tampil} rowKey={(r) => r.kode} selected={pilih} onSelectedChange={setPilih} rowLabel={(r) => `Pilih ${r.kode}`} empty={{ title: "Tidak ada yang perlu diperiksa" }}
                        columns={[{ key: "kode", header: "Kode toko", cell: (r) => <><b>{r.kode}</b><span className="fi-codes">{r.anggota.length} kode pelanggan</span></> }, { key: "anggota", header: "Nama di tiap divisi", cell: (r) => <Anggota r={r} /> },
                            { key: "masalah", header: "Masalah", secondary: true, cell: (r) => <><StatusBadge tone={MASALAH[r.masalah][0]} wrap>{MASALAH[r.masalah][1]}</StatusBadge>{r.catatan && <Ket>{r.olehNama}: {r.catatan}</Ket>}</> }]}
                        mobileItem={(r) => <ListItem doc={r.kode} title={<Anggota r={r} />} badge={<StatusBadge tone={MASALAH[r.masalah][0]} wrap>{MASALAH[r.masalah][1]}</StatusBadge>} />} />
                    {lagi}</>}
            </Section>
            {semua && <ConfirmDialog open onClose={() => setSemua(false)} title={`Setujui ${angka(d.cocok)} toko?`} confirmLabel="Setujui" factsAlign="start" facts={[["Syaratnya", "Kode dasar, nama, dan jenis toko sama di semua divisi"], ["Akibat", "Riwayat antar divisinya tampil bersama untuk akun yang boleh melihat divisi itu"]]}
                onConfirm={async () => { const h = await tindak("grup_cocok", { jumlah: d.cocok }); beres(`${angka(Number(h.jumlah))} toko disetujui.`); }} />}
            {putus && <ConfirmDialog open onClose={() => setPutus(null)} title={putus === "satu_toko" ? `Setujui ${terpilih.length} kode ini sebagai satu toko?` : `Tandai ${terpilih.length} bukan toko yang sama?`} confirmLabel={putus === "satu_toko" ? "Setujui" : "Tandai"}
                description={terpilih.length === 1 ? terpilih[0].anggota.map((a) => a.nama).join(" / ") : terpilih.map((r) => r.kode).join(", ")} reason={{ label: "Dasar keputusan", placeholder: "Misalnya: alamat sama, sudah dicek ke toko", min: 5 }}
                onConfirm={async (catatan) => { const h = await tindak("grup_putus", { keputusan: putus, catatan, toko: terpilih.map((r) => ({ kode: r.kode, nama: r.nama })) }); beres(`${angka(Number(h.jumlah))} toko diputus.${Number(h.lewat) ? ` ${angka(Number(h.lewat))} dilewati karena namanya baru berubah.` : ""}`); }} />}
        </>
    );
}
