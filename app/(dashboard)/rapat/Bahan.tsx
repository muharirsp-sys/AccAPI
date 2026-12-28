/*
 * Tujuan: Bahan angka sebelum rapat (owner Q766): penjualan, target, dan divisi yang bermasalah dari jurnal Accurate; hanya untuk yang boleh membuka Manajemen. Rapat principal diarahkan ke bahan rapat di Profil Principal.
 * Caller: ./Rinci. Dependensi: GET ?bagian=bahan /api/rapat, ../manajemen/{bersama,Perkiraan}. Main Functions: Bahan (default). Side Effects: HTTP.
 */
"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan } from "@/app/(dashboard)/karyawan/bersama";
import { Bulan } from "@/app/(dashboard)/manajemen/Perkiraan";
import { SampaiKapan, bandingkan, bulanTeks } from "@/app/(dashboard)/manajemen/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { KeyValues, Section, StatusBadge } from "@/components/fiori/core";
import { KONDISI } from "@/lib/manajemen/aturan";
import { useRapat, type DataBahan } from "./bersama";

export default function Bahan({ id }: { id: string }) {
    const [load, ulang] = useRapat<DataBahan>({ bagian: "bahan", id }), d = load.data, a = d?.angka, b = a?.bulan, r = a?.ramal;
    if (!d) return <Section title="Bahan rapat"><div className="fi-sect-in"><Tunggu load={load} ulang={ulang} label="Bahan rapat" /></div></Section>;
    if (d.principal) return <Section title="Bahan rapat"><div className="fi-sect-in grid gap-3"><Catatan>Penjualan, stok, retur, klaim, dan kesepakatan dengan {d.principal.nama} sudah tersusun di Profil Principal.</Catatan><span className="fi-btnrow"><Link className="fi-btn fi-btn--secondary" href={`/profil-principal?${new URLSearchParams({ code: d.principal.kode })}`}>Buka profil {d.principal.nama}</Link></span></div></Section>;
    if (!a) return null;
    return (
        <Section title="Bahan rapat" subtitle="Dari jurnal Accurate. Hanya terlihat oleh yang boleh membuka Manajemen." actions={<Link className="fi-btn fi-btn--tertiary" href="/manajemen">Buka Manajemen</Link>}>
            <div className="fi-sect-in grid gap-4">
                <SampaiKapan k={a.kepala} />
                {b && <KeyValues items={[["Bulan", bulanTeks(b.periode)], ["Penjualan bersih", <>{uang(b.kini.bersih)}<br /><span className="fi-small fi-muted">{bandingkan(b.kini.bersih, b.dulu?.bersih)} dibanding bulan lalu pada hari kerja yang sama</span></>], ["Untung kotor", <>{uang(b.kini.untung)}<br /><span className="fi-small fi-muted">{bandingkan(b.kini.untung, b.dulu?.untung)}</span></>], ...(r?.target ? [["Target bulan ini", <>{uang(r.target)}<br /><span className="fi-small fi-muted">Terjual {uang(r.berjalan)}, perkiraan akhir bulan {uang(r.nilai)}</span></>] as [string, ReactNode]] : [])]} />}
                <Bulan rows={[...a.riwayat.map((x) => ({ nama: bulanTeks(x.bulan), nilai: x.nilai })), ...(r ? [{ nama: bulanTeks(r.bulan), nilai: r.berjalan, sampai: r.nilai, rendah: r.rendah, tinggi: r.tinggi, target: r.target }] : [])]} />
            </div>
            {a.divisi.length > 0 && <ul style={POLOS} aria-label="Divisi yang perlu dibahas">{a.divisi.map((x) => <Baris key={x.divisi} judul={x.divisi} lencana={<StatusBadge tone={x.kondisi === "tangani" ? "neg" : "warn"}>{KONDISI[x.kondisi]}</StatusBadge>}>{x.masalah.map((m) => <Catatan key={m.jenis}>{m.teks}</Catatan>)}{x.ditangani.length > 0 && <Catatan>Sudah diputuskan: {x.ditangani.join("; ")}</Catatan>}</Baris>)}</ul>}
        </Section>
    );
}
