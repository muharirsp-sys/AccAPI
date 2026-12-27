/*
 * Tujuan: Ruangan dan pemeriksaan di Halaman Saya (owner Q521, Q535-Q537, Q542, Q543): pemeriksaan tempat yang ditugaskan, memesan ruangan atau barang bersama, dan dokumen yang menjadi tanggung jawabnya.
 * Caller: ./Saya. Dependensi: GET ?bagian=ruang, POST pesan|tutupPesan|isiCek /api/saya, ../umum/Tempat, ../dokumen/bersama. Main Functions: Ruang (default). Side Effects: HTTP.
 */
"use client";

import { useCallback, useState } from "react";
import { Berkas, LencanaMasa, masa } from "@/app/(dashboard)/dokumen/bersama";
import { POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import type { Kirim } from "@/app/(dashboard)/karyawan/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris } from "@/app/(dashboard)/tutup-buku/bersama";
import { FormIsiCek, FormPesan, SatuCek, SatuPesan, TutupPesan, type Cek, type Pesanan } from "@/app/(dashboard)/umum/Tempat";
import { angka, denganFoto } from "@/app/(dashboard)/umum/bersama";
import { Button, EmptyState, Section, StatusBadge } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { JENIS_DOKUMEN } from "@/lib/dokumen/aturan";
import type { dokumenSaya } from "@/lib/dokumen/lihat";
import type { tempatSaya } from "@/lib/umum/tempat";

type Isi = Awaited<ReturnType<typeof tempatSaya>> & { hariIni: string; dokumen: Awaited<ReturnType<typeof dokumenSaya>> };
type Di = { jenis: "pesan" } | { jenis: "tutup"; p: Pesanan; status: "batal" | "kembali" } | { jenis: "isi"; c: Cek };
export default function Ruang({ jaga, kirim: kirimAsal, onSelesai }: { jaga: Jaga; kirim: Kirim; onSelesai: (t: string) => void }) {
    const [load, ulang] = useLoad(useCallback(() => baca("/api/saya?bagian=ruang", (j) => j as unknown as Isi, "Ruangan dan pemeriksaan gagal dimuat."), []), { pertahankan: true }), d = load.data, [di, setDi] = useState<Di | null>(null), [semua, setSemua] = useState(false), kirim = denganFoto(kirimAsal);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Ruangan dan pemeriksaan" />;
    const tutup = () => setDi(null), form = { jaga, onTutup: tutup, onJadi: (t: string) => { tutup(); onSelesai(t); ulang(); } }, saya = d.pesanan.filter((p) => p.milik), lain = d.pesanan.filter((p) => !p.milik), bisa = d.pilih.ruang.length + d.pilih.aset.length > 0, pesan = bisa ? <Button variant="primary" onClick={() => setDi({ jenis: "pesan" })}>Pesan</Button> : undefined;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Ruangan dan pemeriksaan" />
            {d.cek.length > 0 && <Section title="Pemeriksaan tempat"><ul style={POLOS}>{d.cek.map((c) => <SatuCek key={c.id} c={c} hariIni={d.hariIni} onIsi={() => setDi({ jenis: "isi", c })} />)}</ul></Section>}
            <Section title="Pesanan saya" subtitle="Ruangan, kendaraan, dan barang bersama" actions={saya.length ? pesan : undefined}>
                {saya.length ? <ul style={POLOS}>{saya.map((p) => <SatuPesan key={p.id} p={p} atur onTutup={(status) => setDi({ jenis: "tutup", p, status })} />)}</ul> : <EmptyState title="Belum ada pesanan" message={bisa ? "Pesan ruangan rapat, kendaraan, atau barang bersama dari sini." : "Petugas umum belum membuka ruangan atau barang untuk dipesan."} action={pesan} />}
                {lain.length > 0 && <span className="fi-btnrow fi-btnrow--teks" style={{ padding: "8px 18px" }}><Button variant="tertiary" onClick={() => setSemua(!semua)}>{semua ? "Sembunyikan pesanan orang lain" : `Lihat ${angka(lain.length)} pesanan orang lain`}</Button></span>}
                {semua && lain.length > 0 && <ul style={POLOS} aria-label="Pesanan orang lain">{lain.map((p) => <SatuPesan key={p.id} p={p} atur={false} onTutup={() => {}} />)}</ul>}
            </Section>
            {d.dokumen.length > 0 && <Section title="Dokumen yang saya urus" subtitle="Hubungi petugas dokumen untuk memperpanjangnya"><ul style={POLOS}>{d.dokumen.map((x) => <Baris key={x.id} judul={x.judul} ket={`${x.nomor}, ${JENIS_DOKUMEN[x.jenis]}. ${masa(x)}`} lencana={x.tunggu ? <StatusBadge tone="info">Versi baru menunggu</StatusBadge> : <LencanaMasa sampai={x.sampai} hariIni={d.hariIni} />}>{x.evaluasi && x.evaluasi <= d.hariIni && !x.tunggu && <span className="fi-small fi-muted">Sudah waktunya ditinjau.</span>}{x.berkasId && <span className="fi-btnrow fi-btnrow--teks"><Berkas id={x.berkasId} untuk={x.nomor} /></span>}</Baris>)}</ul></Section>}
            {di?.jenis === "pesan" && <FormPesan pilih={d.pilih} pesanan={d.pesanan} hariIni={d.hariIni} kirim={kirim} {...form} />}
            {di?.jenis === "tutup" && <TutupPesan p={di.p} status={di.status} kirim={kirim} {...form} />}
            {di?.jenis === "isi" && <FormIsiCek c={di.c} kirim={kirim} {...form} />}
        </div>
    );
}
