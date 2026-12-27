/*
 * Tujuan: Tutup Buku, bagian Sesudah ditutup (owner Q582-Q584): jurnal yang masuk, berubah, pindah tanggal, atau terhapus di Accurate sesudah bulannya disahkan. Accurate tidak menyebut siapa yang mengubah, jadi di sini tidak ditebak.
 * Caller: ./TutupBuku. Dependensi: GET /api/tutup-buku?bagian=ubahan, ./bersama. Main Functions: Ubahan (default). Side Effects: HTTP.
 */
"use client";

import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, EmptyState, ListItem, ResponsiveTable, Section, StatusBadge, type Tone } from "@/components/fiori/core";
import { namaMasa } from "@/lib/buku/aturan";
import type { Ubahan as Baris, isiUbahan } from "@/lib/buku/lihat";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { angka, uang, useBuku, type Dasar } from "./bersama";

const JENIS: Record<Baris["jenis"], { label: string; tone: Tone }> = { masuk: { label: "Baru masuk", tone: "info" }, ubah: { label: "Nilainya berubah", tone: "warn" }, pindah: { label: "Pindah tanggal", tone: "warn" }, hapus: { label: "Terhapus", tone: "neg" } };
export default function Ubahan({ masa, buka }: Dasar) {
    const [load, ulang] = useBuku<Awaited<ReturnType<typeof isiUbahan>>>({ bagian: "ubahan", masa }), d = load.data, { tampil, lagi } = useSebagian(d?.rows ?? [], masa);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Perubahan" />;
    const tanda = (r: Baris) => <StatusBadge tone={JENIS[r.jenis].tone}>{JENIS[r.jenis].label}</StatusBadge>, tgl = (r: Baris) => (r.tanggalBaru ? `${tanggalWita(r.tanggal)}, sekarang ${tanggalWita(r.tanggalBaru)}` : tanggalWita(r.tanggal));
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Perubahan" />
            <Section title={`Berubah sesudah ${namaMasa(masa)} ditutup`} subtitle={d.jumlah.n ? `${angka(d.jumlah.n)} jurnal, nilainya bergeser ${uang(d.jumlah.nilai)}` : undefined}>
                {!d.rows.length ? <EmptyState title={d.status === "ditutup" ? "Tidak ada yang berubah" : `${namaMasa(masa)} belum ditutup`} message={d.status === "ditutup" ? `Jurnalnya masih sama sejak disahkan ${waktuWita(d.pada)}.` : "Perubahan dicatat sejak bulannya disahkan."} action={d.status === "ditutup" ? undefined : <Button onClick={() => buka({ bagian: "masa" })}>Buka penutupan {namaMasa(masa)}</Button>} /> : <>
                    <p className="fi-sect-in fi-small fi-muted" style={{ margin: 0 }}>Pembuat dan pengubah jurnal tidak disebut Accurate. Lihat riwayat dokumennya di Accurate bila perlu.{d.jumlah.n > d.rows.length && ` ${angka(d.rows.length)} yang terakhir terlihat ditampilkan.`}</p>
                    <ResponsiveTable title="Perubahan" count={d.rows.length} rows={tampil} rowKey={(r) => String(r.id)} empty={{ title: "Belum ada" }}
                        columns={[{ key: "nomor", header: "Nomor", cell: (r) => <><span className="fi-kode">{r.nomor}</span>{r.divisi && <><br /><span className="fi-small fi-muted">{r.divisi}</span></>}</> }, { key: "tanggal", header: "Tanggal jurnal", secondary: true, cell: tgl }, { key: "semula", header: "Semula", align: "end", secondary: true, cell: (r) => uang(r.semula) }, { key: "menjadi", header: "Menjadi", align: "end", cell: (r) => <b>{r.jenis === "hapus" ? "-" : uang(r.menjadi)}</b> }, { key: "jenis", header: "Perubahan", cell: tanda }, { key: "dilihat", header: "Terlihat", secondary: true, cell: (r) => waktuWita(r.dilihat) }]}
                        mobileItem={(r) => <ListItem doc={r.nomor} amount={r.jenis === "hapus" ? "Terhapus" : uang(r.menjadi)} title={`${tgl(r)}${r.semula !== null ? `, semula ${uang(r.semula)}` : ""}`} meta={`Terlihat ${waktuWita(r.dilihat)}`} badge={tanda(r)} />} />
                    {lagi}</>}
            </Section>
        </div>
    );
}
