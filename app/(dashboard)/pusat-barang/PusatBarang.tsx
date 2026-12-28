/*
 * Tujuan: Pusat Barang (P1.2, owner Q94, Q155, Q160, Q1014, Q1157): satu tempat untuk mapping yang rusak, barang baru, kemasan, ganti nama, katalog, dan hubungan produk.
 * Caller: ./page.tsx. Dependensi: GET /api/pusat-barang, ./{Beres,CekBaru,Kemasan,Katalog}, components/fiori. Main Functions: PusatBarang (default). Side Effects: HTTP, alamat halaman.
 */
"use client";

import { useState } from "react";
import { ErrorState, MessageStrip, Skeleton } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { IZIN_PB } from "@/lib/pusat-barang/aturan";
import type { KodeAsing, Ringkasan } from "@/lib/pusat-barang/db";
import Beres from "./Beres";
import CekBaru from "./CekBaru";
import Kemasan from "./Kemasan";
import Katalog from "./Katalog";
import { URL_PB, type Bersama } from "./bersama";

const BAGIAN = { beres: "Perlu dibereskan", baru: "Barang baru", kemasan: "Kemasan dan ganti nama", katalog: "Katalog dan hubungan" } as const;
type Bagian = keyof typeof BAGIAN;
type Data = { ringkas: Ringkasan; otomatis: boolean; izin: string[]; principal: string[] };
// Di luar komponen supaya tetap sama antar render (useLoad memuat ulang bila fungsinya berganti).
const muat = async () => {
    const [r, p] = await Promise.all([baca(URL_PB, (j) => j as unknown as Omit<Data, "principal">, "Pusat Barang gagal dimuat."), baca(`${URL_PB}?bagian=principal`, (j) => j.rows as string[], "Daftar principal gagal dimuat.")]);
    return r.data && p.data ? { status: "siap" as const, data: { ...r.data, principal: p.data } } : { status: "galat" as const, error: r.error ?? p.error };
};

export default function PusatBarang({ awal }: { awal: string }) {
    const [load, ulang] = useLoad(muat), [kabar, setKabar] = useState("");
    const [bagian, setBagian] = useState<Bagian>(Object.hasOwn(BAGIAN, awal) ? awal as Bagian : "beres"), [asal, setAsal] = useState<KodeAsing | null>(null);
    const pindah = (b: Bagian, dari: KodeAsing | null = null) => { setBagian(b); setAsal(dari); setKabar(""); window.history.replaceState(null, "", `/pusat-barang?bagian=${b}`); };
    const d = load.data, r = d?.ringkas;
    const hitung: Partial<Record<Bagian, number>> = r ? { beres: r.mapping + r.asing, baru: r.sementara, kemasan: r.kemasan + r.ganti, katalog: r.relasi } : {};
    const kepala = (
        <header className="fi-page-head">
            <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Pengaturan</span></li><li><span aria-current="page">Pusat Barang</span></li></ol></nav>
            <div className="fi-page-bar"><h1>Pusat Barang</h1></div>
            <p>{r ? `${r.barang.toLocaleString("id-ID")} barang aktif, ${r.berbarcode.toLocaleString("id-ID")} di antaranya sudah punya barcode.` : "Identitas barang, kode principal, kemasan, dan hubungan antar produk."}</p>
            <div className="fi-segs" role="group" aria-label="Bagian">{(Object.keys(BAGIAN) as Bagian[]).map((b) => <button key={b} type="button" aria-pressed={bagian === b} onClick={() => pindah(b)}>{BAGIAN[b]}{hitung[b] ? ` (${hitung[b]})` : ""}</button>)}</div>
        </header>
    );
    if (!d) return <div className="fi-page">{kepala}{load.status === "galat" ? <ErrorState title="Pusat Barang belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={8} label="Memuat Pusat Barang" />}</div>;
    const p: Bersama = { izin: d.izin, otomatis: d.otomatis, ringkas: d.ringkas, principal: d.principal, berubah: (teks) => { setKabar(teks); ulang(); } };
    return (
        <div className="fi-page">
            {kepala}
            {kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
            {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
            {bagian === "beres" && <Beres {...p} onCek={d.izin.includes(IZIN_PB.usul) ? (k) => pindah("baru", k) : undefined} />}
            {bagian === "baru" && <CekBaru {...p} asal={asal} />}
            {bagian === "kemasan" && <Kemasan {...p} />}
            {bagian === "katalog" && <Katalog {...p} />}
        </div>
    );
}
