/*
 * Tujuan: Satu usulan perbaikan (owner Q854-Q862): masalah aslinya, jawaban, pelaksanaan, ukuran sebelum dan sesudah, usulan serupa, panduan perbaikan besar, dan riwayatnya.
 * Caller: ./Perbaikan. Dependensi: GET ?id= /api/perbaikan, ./Langkah. Main Functions: Rinci (default). Side Effects: HTTP.
 */
"use client";

import Link from "next/link";
import { useState } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, angka, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Riwayat } from "@/app/(dashboard)/umum/bersama";
import { Button, KeyValues, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { HARI_MIN, STATUS_PERBAIKAN, WIDGET, WIDGET_SAH, perubahan, rumusHemat, sebanding, type Langkah, type Nilai, type Ukur } from "@/lib/perbaikan/aturan";
import type { RincianUsulan } from "@/lib/perbaikan/lihat";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { Lencana, angkaUkur, namaMenu, telat, usePerbaikan, type Akun, type Dasar } from "./bersama";
import { Langkahnya, TOMBOL, type NamaLangkah } from "./Langkah";

export type DataRinci = Akun & RincianUsulan;
const TOMBOL_LANGKAH: Record<Langkah, NamaLangkah[]> = { putus: ["terima", "gabung", "tolak"], terap: ["terap"], atur: ["atur"], nilai: ["nilai"], buka: ["buka"], widget: [], tarik: ["tarik"] };
const panjang = { whiteSpace: "pre-wrap", overflowWrap: "anywhere" } as const;

export default function Rinci({ di, kabar, jaga, buka }: Dasar) {
    const [load, ulang] = usePerbaikan<DataRinci>({ id: di.id! }), d = load.data, [langkah, setLangkah] = useState<{ nama: NamaLangkah; ke?: string } | null>(null);
    const kembali = <div className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={() => buka({ bagian: di.bagian })}>Kembali ke daftar</Button></div>;
    if (!d) return <div className="grid gap-4">{kembali}<Tunggu load={load} ulang={ulang} label="Usulan" /></div>;
    const { r } = d, tombol = d.langkah.flatMap((l) => TOMBOL_LANGKAH[l]), isian = WIDGET_SAH.filter((k) => r.widget[k]), bukaUsulan = (id: string) => buka({ bagian: di.bagian, id });
    return (
        <div className="grid gap-4">
            {kembali}
            <Tunggu load={load} ulang={ulang} label="Usulan" />
            <Section title={`${r.nomor}: ${r.judul}`} actions={<Lencana r={r} hariIni={d.hariIni} />}>
                <div className="fi-sect-in grid gap-3">
                    {r.jawaban && <MessageStrip tone={r.status === "tolak" ? "warn" : "info"} title={r.status === "gabung" ? "Usulan ini digabung." : r.status === "tolak" ? "Tidak dilanjutkan." : "Diterima."}>{r.jawaban} ({r.diputusNama}, {waktuWita(r.diputusPada!)} WITA){r.tujuan && `. Keadaan ${r.tujuan.nomor} sekarang: ${STATUS_PERBAIKAN[r.tujuan.status].toLowerCase()}.`}</MessageStrip>}
                    <KeyValues items={[["Menu", <Link key="menu" className="fi-link" href={r.menu}>{namaMenu(r.menu)}</Link>], ["Diusulkan", `${r.pengusulNama}, ${waktuWita(r.diajukanPada)} WITA`], ["Masalahnya", <span key="masalah" style={panjang}>{r.masalah}</span>], ["Usulannya", <span key="usulan" style={panjang}>{r.usulan || "Belum ada"}</span>], ["Perkiraan waktu yang terpakai", rumusHemat(r)]]} />
                    {tombol.length > 0 && <div className="fi-btnrow">{tombol.map((t, i) => <Button key={t} variant={i ? "secondary" : "primary"} onClick={() => setLangkah({ nama: t })}>{TOMBOL[t]}</Button>)}</div>}
                </div>
            </Section>
            {r.picNama && <Section title="Pelaksanaan"><div className="fi-sect-in grid gap-3">
                <KeyValues items={[["Penanggung jawab", r.picNama], ["Batas selesai", <span key="batas">{tanggalWita(r.batas!)}{telat(r, d.hariIni) && " (sudah lewat)"}</span>], ...(r.diterapkanPada ? [["Diterapkan", `${waktuWita(r.diterapkanPada)} WITA`], ["Yang diubah", <span key="ubah" style={panjang}>{r.terapKet}</span>]] as [string, React.ReactNode][] : [])]} />
                {r.ukur && <Ukuran u={{ ...r.ukur, sesudah: r.ukur.sesudah ?? d.sesudah ?? undefined }} terap={r.status === "terap"} />}
                {r.hasil && <MessageStrip tone={r.hasil === "terbukti" ? "pos" : "warn"} title={`Dinilai ${r.dinilaiNama}, ${waktuWita(r.dinilaiPada!)} WITA.`}>{r.hasilKet}{r.hematUang !== null && ` Uang yang dihemat ${uang(r.hematUang)}. Dasarnya: ${r.hematDasar}`}</MessageStrip>}
            </div></Section>}
            {d.mirip.length > 0 && <Section title="Mirip dengan usulan lain" subtitle="Dibandingkan dari kata-katanya. Baca dulu sebelum digabung."><ul style={POLOS}>{d.mirip.map((m) => <Baris key={m.id} judul={m.judul} ket={m.nomor} lencana={<StatusBadge tone="neu">{STATUS_PERBAIKAN[m.status]}</StatusBadge>}><span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Buka ${m.nomor}`} onClick={() => bukaUsulan(m.id)}>Buka</Button><Button variant="tertiary" aria-label={`Gabungkan ke ${m.nomor}`} onClick={() => setLangkah({ nama: "gabung", ke: m.id })}>Gabungkan ke sini</Button></span></Baris>)}</ul></Section>}
            {d.anak.length > 0 && <Section title="Usulan yang digabung ke sini"><ul style={POLOS}>{d.anak.map((x) => <Baris key={x.id} judul={x.judul} ket={`${x.nomor}, ${x.pengusul}`}><Catatan>{x.masalah}</Catatan>{x.usulan && <Catatan>Usulannya: {x.usulan}</Catatan>}</Baris>)}</ul></Section>}
            {(isian.length > 0 || d.langkah.includes("widget")) && <Section title="Panduan untuk perbaikan besar" subtitle="Enam pertanyaan supaya tidak ada yang terlewat. Boleh diisi sebagian." actions={d.langkah.includes("widget") ? <Button onClick={() => setLangkah({ nama: "widget" })}>{isian.length ? "Ubah panduan" : "Isi panduan"}</Button> : undefined}>
                {isian.length > 0 && <div className="fi-sect-in"><KeyValues items={isian.map((k) => [WIDGET[k][0], <span key={k} style={panjang}>{r.widget[k]}</span>])} /></div>}
            </Section>}
            <Riwayat rows={d.riwayat} />
            {langkah && <Langkahnya key={`${langkah.nama}${langkah.ke ?? ""}`} nama={langkah.nama} ke={langkah.ke} d={d} jaga={jaga} onTutup={() => setLangkah(null)} onJadi={(t) => { setLangkah(null); ulang(); kabar(t); }} />}
        </div>
    );
}
const masa = (x: Nilai) => `${tanggalWita(x.dari)} sampai ${tanggalWita(x.sampai)}${x.jumlah === null ? "" : `, ${angka(x.jumlah)} pekerjaan`}. ${x.sumber}`;
export function Ukuran({ u, terap = false }: { u: Ukur; terap?: boolean }) {
    return (
        <div className="grid gap-2">
            <KeyValues items={[["Ukuran", `${u.nama}. Diharapkan ${u.arah}`], ["Sebelum", <span key="a">{angkaUkur(u.sebelum.nilai, u.satuan)}<Catatan>{masa(u.sebelum)}</Catatan></span>], ["Sesudah", u.sesudah ? <span key="b">{angkaUkur(u.sesudah.nilai, u.satuan)}<Catatan>{masa(u.sesudah)}</Catatan></span> : terap ? (u.kode === "isi" ? "Diisi saat menilai hasilnya" : `Dihitung sesudah ${HARI_MIN} hari diterapkan`) : "Belum diukur"], ["Perubahan", perubahan(u)]]} />
            {u.sesudah && sebanding(u) === false && <MessageStrip tone="warn" title="Belum sebanding.">Banyaknya pekerjaan sebelum dan sesudahnya berbeda lebih dari dua kali, jadi angkanya belum bisa dibandingkan.</MessageStrip>}
        </div>
    );
}
