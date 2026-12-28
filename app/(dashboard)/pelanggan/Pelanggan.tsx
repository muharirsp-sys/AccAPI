/*
 * Tujuan: Kerangka Pelanggan 360 (P1.6, owner Q63): bagian menurut izin, atau satu toko bila `no` ada di alamat. Alamat menyimpan pilihan supaya tombol Kembali peramban bekerja.
 * Caller: ./page.tsx. Dependensi: GET /api/pelanggan, ./{Cari,Tindak,Toko,Grup,Hasil}, components/fiori. Main Functions: Pelanggan (default). Side Effects: HTTP, alamat halaman.
 */
"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { EmptyState, ErrorState, Skeleton } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { IZIN_PEL } from "@/lib/pelanggan/aturan";
import { tanggalWita } from "@/lib/tampil";
import Cari from "./Cari";
import Grup from "./Grup";
import Hasil from "./Hasil";
import Tindak from "./Tindak";
import Toko from "./Toko";
import { URL_PEL, type Awal } from "./bersama";

const BAGIAN = { cari: "Cari toko", tindak: "Perlu ditindaklanjuti", grup: "Kelompok toko", hasil: "Hasil peluang" } as const;
type Bagian = keyof typeof BAGIAN;
const muat = () => baca(URL_PEL, (j) => j as unknown as Awal, "Pelanggan 360 gagal dimuat.");

export default function Pelanggan() {
    const alamat = useSearchParams(), no = alamat.get("no"), lihat = alamat.get("lihat");
    const [load, ulang] = useLoad(muat), d = load.data;
    if (d && no) return <Toko key={no} no={no} izin={d.izin} />;
    const boleh = (Object.keys(BAGIAN) as Bagian[]).filter((b) => d && (b === "grup" ? d.izin.includes(IZIN_PEL.sahkan) : b === "hasil" ? d.izin.includes(IZIN_PEL.semua) : d.divisi.length > 0));
    const bagian = boleh.find((b) => b === lihat) ?? boleh[0];
    return (
        <div className="fi-page">
            <header className="fi-page-head">
                <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Operasional Sales</span></li><li><span aria-current="page">Pelanggan 360</span></li></ol></nav>
                <div className="fi-page-bar"><h1>Pelanggan 360</h1></div>
                <p>{d?.sampai ? `Riwayat pembelian, kunjungan, dan nota satu toko di satu halaman. Pembelian dihitung sampai ${tanggalWita(d.sampai)}.` : "Riwayat pembelian, kunjungan, dan nota satu toko di satu halaman."}</p>
                {boleh.length > 1 && <nav className="fi-subnav" aria-label="Bagian Pelanggan 360">{boleh.map((b) => <Link key={b} href={`/pelanggan?lihat=${b}`} aria-current={bagian === b ? "page" : undefined}>{BAGIAN[b]}</Link>)}</nav>}
            </header>
            {!d ? load.status === "galat" ? <ErrorState title="Pelanggan 360 belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={6} label="Memuat Pelanggan 360" />
                : !bagian ? <EmptyState title="Belum ada divisi yang bisa Anda lihat" message="Akun ini belum terhubung ke Sales atau tim mana pun. Minta Admin menghubungkannya, atau memberi izin semua divisi." />
                    : bagian === "cari" ? <Cari awal={alamat.get("q") ?? ""} /> : bagian === "tindak" ? <Tindak divisi={d.divisi} awal={alamat.get("divisi") ?? ""} /> : bagian === "grup" ? <Grup /> : <Hasil />}
        </div>
    );
}
