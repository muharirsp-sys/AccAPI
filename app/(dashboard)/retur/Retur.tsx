/*
 * Tujuan: Pusat retur (owner Q1077-Q1079, Q106): tiap bagian adalah satu antrean kerja, urut menurut perjalanan barangnya. Caller: ./page.tsx.
 * Dependensi: GET|POST /api/retur, ./{Permintaan,Srb}, components/fiori. Main Functions: Retur (default). Side Effects: HTTP, alamat halaman.
 */
"use client";

import { useState } from "react";
import { ErrorState, MessageStrip, Skeleton } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import type { BarisRetur } from "@/app/(dashboard)/form-kontrol/retur-ui";
import type { SrbRinci } from "@/lib/retur/db";
import { BelumSrb, Permintaan } from "./Permintaan";
import { CatatAccurate, Periksa, SrbJalan, SrbSelesai } from "./Srb";

export type DataRetur = { hariIni: string; boleh: { admin: boolean; gudang: boolean }; antrean: BarisRetur[]; srb: SrbRinci[] };
const BAGIAN = { permintaan: "Permintaan", srb: "SRB berjalan", periksa: "Periksa gudang", accurate: "Catat di Accurate", selesai: "Selesai" } as const;
type Bagian = keyof typeof BAGIAN;
const muat = () => baca("/api/retur", (j) => j as unknown as DataRetur, "Data retur gagal dimuat.");

export default function Retur({ awal }: { awal: string }) {
    const [load, ulang] = useLoad(muat), [kabar, setKabar] = useState(""), [pilih, setPilih] = useState<Bagian | null>(Object.hasOwn(BAGIAN, awal) ? awal as Bagian : null), d = load.data;
    const jalan = d?.srb.filter((s) => s.status === "terbit") ?? [], periksa = d?.srb.flatMap((s) => s.baris.flatMap((b) => b.ambil.filter((a) => !a.periksaPada).map((a) => ({ s, b, a })))) ?? [];
    const accurate = d?.srb.filter((s) => s.status === "selesai" && !s.returAccurate && s.baris.some((b) => b.ambil.length > 0)) ?? [], selesai = d?.srb.filter((s) => s.status !== "terbit" && !accurate.includes(s)) ?? [];
    const jumlah: Record<Bagian, number> = { permintaan: d?.antrean.length ?? 0, srb: jalan.length, periksa: periksa.length, accurate: accurate.length, selesai: 0 }, bagian = pilih ?? (d && d.boleh.gudang && !d.boleh.admin ? "periksa" : "permintaan");
    const kepala = (
        <header className="fi-page-head">
            <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Gudang</span></li><li><span aria-current="page">Retur dan SRB</span></li></ol></nav>
            <div className="fi-page-bar"><h1>Retur dan SRB</h1></div>
            <p>Barang diambil dari toko hanya dengan SRB. Dokumen returnya tetap dibuat orang di Accurate.</p>
            {d && <div className="fi-segs" role="group" aria-label="Bagian">{(Object.keys(BAGIAN) as Bagian[]).map((b) => <button key={b} type="button" aria-pressed={bagian === b} onClick={() => { setPilih(b); setKabar(""); window.history.replaceState(null, "", `/retur?bagian=${b}`); }}>{BAGIAN[b]}{jumlah[b] ? ` (${jumlah[b]})` : ""}</button>)}</div>}
        </header>
    );
    if (!d) return <div className="fi-page">{kepala}{load.status === "galat" ? <ErrorState title="Retur belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={8} label="Memuat retur" />}</div>;
    const p = { d, berubah: (teks: string) => { setKabar(teks); ulang(); } };
    return (
        <div className="fi-page">
            {kepala}
            {kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
            {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
            {bagian === "permintaan" && <><Permintaan {...p} /><BelumSrb {...p} /></>}
            {bagian === "srb" && <SrbJalan {...p} rows={jalan} />}
            {bagian === "periksa" && <Periksa {...p} rows={periksa} />}
            {bagian === "accurate" && <CatatAccurate {...p} rows={accurate} />}
            {bagian === "selesai" && <SrbSelesai {...p} rows={selesai} />}
        </div>
    );
}
