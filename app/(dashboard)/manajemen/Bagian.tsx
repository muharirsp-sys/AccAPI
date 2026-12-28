/*
 * Tujuan: Manajemen, bagian Setiap bagian (owner Q275, Q276): keadaan tiap bagian perusahaan, yang menunggu dan yang lewat batasnya, langsung ke layar pekerjaannya. Yang perlu ditangani di atas.
 * Caller: ./Manajemen. Dependensi: GET /api/manajemen?bagian=semua, ./bersama. Main Functions: Bagian (default). Side Effects: HTTP.
 */
"use client";

import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { ListItem, Section, StatusBadge } from "@/components/fiori/core";
import { BERAT, KONDISI, type Kondisi } from "@/lib/manajemen/aturan";
import type { IsiBagian, Ukuran } from "@/lib/manajemen/bagian";
import { waktuWita } from "@/lib/tampil";
import { NADA } from "./Ringkasan";
import { BAGIAN, TanyaAi, angka, useManajemen, useSamar, type Bagian as Nama, type Dasar } from "./bersama";

const HITUNG: readonly Kondisi[] = ["tangani", "lihat", "kurang"];
export default function Bagian({ buka }: Dasar) {
    const [load, ulang] = useManajemen<{ pada: string; bagian: IsiBagian[]; buka: string[] }>({ bagian: "semua" }), d = load.data, { uang, teks } = useSamar();
    if (!d) return <Tunggu load={load} ulang={ulang} label="Setiap bagian" />;
    const jumlah = HITUNG.flatMap((k) => { const n = d.bagian.filter((b) => b.kondisi === k).length; return n ? [`${n} ${KONDISI[k].toLowerCase()}`] : []; }), urut = [...d.bagian].sort((a, b) => BERAT[b.kondisi] - BERAT[a.kondisi]);
    // Layar Manajemen sendiri dibuka lewat `buka`, supaya pilihannya ikut diganti tanpa memuat ulang halaman.
    const jalan = (u: Ukuran) => { if (!d.buka.includes(u.ke)) return {}; const [p, k] = u.ke.split("?"), q = new URLSearchParams(k), b = q.get("bagian") ?? ""; return p === "/manajemen" && Object.hasOwn(BAGIAN, b) ? { onClick: () => buka({ bagian: b as Nama, periode: q.get("periode") ?? "", tingkat: q.get("tingkat") ?? "" }) } : { href: u.ke }; };
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Setiap bagian" />
            <Section title="Setiap bagian" subtitle={`${jumlah.length ? `${jumlah.join(", ")}.` : "Tidak ada yang tertinggal."} Dihitung ${waktuWita(d.pada)}, diperbarui tiap lima menit`} actions={<TanyaAi tanya="Bagian mana yang paling tertinggal hari ini, dan apa yang harus didahulukan?" />}>
                <ul style={POLOS}>{urut.map((b) => { const ada = b.ukuran.filter((u) => u.nilai !== 0 || u.kondisi === null), kosong = b.ukuran.filter((u) => u.nilai === 0 && u.kondisi !== null); return (
                    <li key={b.kunci} className="grid gap-x-6 gap-y-1 lg:grid-cols-[13rem_minmax(0,1fr)]" style={{ borderTop: "1px solid var(--line)", padding: "14px 0", alignItems: "start" }}>
                        <div className="flex flex-wrap items-center justify-between gap-2 lg:grid lg:justify-items-start" style={{ padding: "0 12px" }}><h3 className="fi-title-3" style={{ margin: 0 }}>{b.nama}</h3><StatusBadge tone={NADA[b.kondisi]}>{KONDISI[b.kondisi]}</StatusBadge></div>
                        <div style={{ minWidth: 0 }}>
                            <ul aria-label={b.nama} style={POLOS}>{ada.map((u) => <li key={u.nama}><ListItem nama={u.nama} amount={u.rupiah ? uang(u.nilai) : angka(u.nilai)} title={u.ket ? teks(u.ket) : undefined} {...jalan(u)} /></li>)}</ul>
                            {kosong.length > 0 && <p className="fi-small fi-muted" style={{ margin: "4px 12px 8px" }}>{ada.length ? "Tidak ada: " : "Tidak ada yang menunggu: "}{kosong.map((u) => u.nama.toLowerCase()).join(", ")}.</p>}
                            {b.gagal && <p className="fi-small fi-muted" style={{ margin: "4px 12px 8px" }}>Sebagian angkanya belum terbaca. Dicoba lagi sendiri.</p>}
                        </div>
                    </li>); })}</ul>
            </Section>
        </div>
    );
}
