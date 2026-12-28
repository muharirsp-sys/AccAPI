/*
 * Tujuan: Laporan bulanan usulan perbaikan (owner Q863): yang diajukan, diterima, diterapkan, dan terbukti, dengan daftar di balik tiap angka. Perkiraan waktu dan uang yang terbukti dipisah (Q856).
 * Caller: ./Perbaikan. Dependensi: GET ?bagian=laporan /api/perbaikan. Main Functions: Laporan (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Pilih } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, angka, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, KeyValues, MessageStrip, Section } from "@/components/fiori/core";
import { hariIniWita } from "@/lib/tampil";
import type { KelompokLaporan, LaporanBulan } from "@/lib/perbaikan/lihat";
import { usePerbaikan, type Akun, type Dasar } from "./bersama";
import { SatuUsulan } from "./Daftar";

const KELOMPOK: readonly (readonly [KelompokLaporan, string])[] = [["ditemukan", "Diajukan"], ["disetujui", "Diterima"], ["diterapkan", "Sudah diterapkan"], ["terbukti", "Terbukti membaik"], ["ulang", "Perlu ditinjau lagi"], ["kurang", "Datanya belum cukup"], ["tolak", "Tidak dilanjutkan"]];
const NAMA_BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
/** Dua belas bulan terakhir, yang terbaru di atas. */
const pilihanBulan = (kini: string) => Array.from({ length: 12 }, (_, i) => { const n = Number(kini.slice(0, 4)) * 12 + Number(kini.slice(5, 7)) - 1 - i, t = Math.floor(n / 12), b = n % 12; return [`${t}-${String(b + 1).padStart(2, "0")}`, `${NAMA_BULAN[b]} ${t}`] as const; });
export default function Laporan({ buka }: Dasar) {
    const [kini] = useState(() => hariIniWita().slice(0, 7)), [bulan, setBulan] = useState(kini), [load, ulang] = usePerbaikan<Akun & LaporanBulan>({ bagian: "laporan", bulan }), d = load.data, [lihat, setLihat] = useState<KelompokLaporan | null>(null);
    return (
        <Section title="Laporan bulanan">
            <div className="fi-sect-in"><Isian><Pilih label="Bulan" kosong="" nilai={bulan} onUbah={(b) => { setBulan(b); setLihat(null); }} isi={pilihanBulan(kini)} /></Isian></div>
            <Tunggu load={load} ulang={ulang} label="Laporan" />
            {d && d.bulan === bulan && <>
                {d.penuh && <div className="fi-sect-in"><MessageStrip tone="warn" title="Hanya 300 usulan yang dihitung.">Angkanya bisa kurang dari yang sebenarnya.</MessageStrip></div>}
                <ul style={POLOS}>{KELOMPOK.map(([k, nama]) => { const rows = d.isi[k], di = lihat === k; return (
                    <Baris key={k} judul={nama} lencana={<b style={{ fontVariantNumeric: "tabular-nums" }}>{angka(rows.length)}</b>}>
                        {rows.length > 0 && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-expanded={di} aria-label={`${di ? "Tutup" : "Lihat"} daftar ${nama}`} onClick={() => setLihat(di ? null : k)}>{di ? "Tutup daftar" : "Lihat daftar"}</Button></span>}
                        {di && <ul style={POLOS} aria-label={nama}>{rows.map((r) => <SatuUsulan key={r.id} r={r} hariIni={d.hariIni} onBuka={() => buka({ bagian: "laporan", id: r.id })} />)}</ul>}
                    </Baris>); })}</ul>
                <div className="fi-sect-in grid gap-3" style={{ borderTop: "1px solid var(--line)" }}>
                    <KeyValues items={[["Perkiraan waktu dari yang diterima", `${angka(d.jamDisetujui)} jam sebulan`], ["Perkiraan waktu dari yang terbukti membaik", `${angka(d.jamTerbukti)} jam sebulan`], ["Uang yang dihemat dan sudah dibuktikan", uang(d.uang)]]} />
                    <Catatan>Jamnya perkiraan dari isian pengusul, bukan uang. Uang hanya dihitung bila penilainya menulis jumlah beserta dasarnya.</Catatan>
                </div>
            </>}
        </Section>
    );
}
