/*
 * Tujuan: Riwayat keputusan (owner Q802, Q803): siapa memutuskan apa, jabatannya saat itu, isi yang dibacanya, dan apakah sudah dilaksanakan. Disetujui belum berarti dilaksanakan.
 * Caller: ./Persetujuan. Dependensi: GET ?bagian=riwayat /api/persetujuan. Main Functions: Riwayat (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Pilih } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, MessageStrip, Section, StatusBadge, type Tone } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { JENIS_SETUJU, SEMUA_JENIS } from "@/lib/persetujuan/aturan";
import type { BarisRiwayat, Laksana } from "@/lib/persetujuan/lihat";
import { waktuWita } from "@/lib/tampil";
import { Perhatian, Rincian, useSetuju, type Dasar, type DataRiwayat } from "./bersama";

const HASIL = (r: BarisRiwayat): [Tone, string] => (r.hasil === "gagal" ? ["neg", "Gagal dijalankan"] : r.hasil === "mulai" ? ["warn", "Belum pasti"] : r.putusan === "setuju" ? ["pos", "Disetujui"] : ["neu", "Ditolak"]);
const TAHAP: Record<Laksana["tahap"], string> = { langsung: "Langsung berlaku", belum: "Belum dilaksanakan", jalan: "Sudah dilaksanakan", terbukti: "Sudah tercatat di Accurate", batal: "Tidak jadi dilaksanakan" };
export default function Riwayat({ }: Dasar) {
    const [jenis, setJenis] = useState(""), [tulis, setTulis] = useState(""), [cari, setCari] = useState(""), [load, ulang] = useSetuju<DataRiwayat>({ bagian: "riwayat", jenis, cari }), d = load.data, { tampil, lagi } = useSebagian(d?.rows ?? [], `${jenis}|${cari}`);
    return (
        <Section title="Riwayat keputusan" subtitle="Yang diputuskan lewat layar ini. Yang diputuskan di layar bagiannya tercatat di sana.">
            <form className="fi-sect-in grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setCari(tulis.trim()); }}>
                <Pilih label="Jenis pengajuan" wajib={false} nilai={jenis} onUbah={setJenis} kosong="Semua jenis" isi={SEMUA_JENIS.map((j) => [j, JENIS_SETUJU[j].nama] as const)} />
                <FormField label="Cari judul atau nama yang memutuskan">{(a) => <span style={{ display: "flex", gap: 8 }}><input {...a} type="search" className="fi-input" style={{ minWidth: 0 }} maxLength={80} value={tulis} onChange={(e) => setTulis(e.target.value)} /><Button type="submit">Cari</Button></span>}</FormField>
            </form>
            <Tunggu load={load} ulang={ulang} label="Riwayat" />
            {d && (tampil.length ? <><ul style={POLOS}>{tampil.map((r) => <Satu key={r.id} r={r} />)}</ul>{lagi}{d.penuh && <div className="fi-sect-in"><Catatan>Hanya 200 keputusan terbaru yang tampil. Pilih jenis atau cari untuk melihat yang lebih lama.</Catatan></div>}</> : <EmptyState title={jenis || cari ? "Tidak ada yang cocok" : "Belum ada keputusan"} message={jenis || cari ? "Ubah jenis atau kata pencariannya." : "Keputusan yang dibuat lewat layar ini tersimpan di sini beserta isi yang dibaca saat itu."} />)}
        </Section>
    );
}
function Satu({ r }: { r: BarisRiwayat }) {
    const [buka, setBuka] = useState(false), [nada, teks] = HASIL(r);
    return (
        <Baris judul={r.judul} ket={`${JENIS_SETUJU[r.jenis].nama}${r.nilai !== null ? `, ${uang(r.nilai)}` : ""}. ${r.oleh}${r.jabatan ? ` (${r.jabatan})` : ""}${r.mewakili ? ` mewakili ${r.mewakili}` : ""}, ${waktuWita(r.pada)} WITA`} lencana={<StatusBadge tone={nada}>{teks}</StatusBadge>}>
            {!r.utuh && <MessageStrip tone="neg">Isi catatan ini berubah sesudah disimpan. Laporkan ke admin sistem.</MessageStrip>}
            {r.alasan && <Catatan>{r.putusan === "setuju" ? "Catatan" : "Alasan"}: {r.alasan}</Catatan>}
            {r.pesan && <Catatan>{r.pesan}</Catatan>}
            {r.hasil === "mulai" && <Catatan>Hasilnya tidak sempat tercatat. Periksa di layar {JENIS_SETUJU[r.jenis].nama.toLowerCase()} apakah sudah berubah.</Catatan>}
            {r.laksana && <Catatan>{TAHAP[r.laksana.tahap]}{r.laksana.ket && `: ${r.laksana.ket}`}</Catatan>}
            {buka && <><Perhatian isi={r.isi.perhatian} /><Rincian rinci={[["Diajukan oleh", `${r.isi.pengaju}, ${waktuWita(r.isi.diajukan)} WITA`], ...r.isi.rinci]} /></>}
            <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-expanded={buka} aria-label={`${buka ? "Tutup" : "Lihat"} isi ${r.judul}`} onClick={() => setBuka(!buka)}>{buka ? "Tutup isinya" : "Lihat isi yang dibaca"}</Button></span>
        </Baris>
    );
}
