/*
 * Tujuan: Hasil rekrutmen per asal lamaran (owner Q413): berapa yang melamar dan diterima, lamanya, biayanya, dan pelatihan wajib yang sudah lulus. Hanya jumlah, tanpa nama.
 * Caller: ./Rekrutmen. Dependensi: GET ?bagian=hasil /api/rekrutmen. Main Functions: Hasil (default). Side Effects: HTTP.
 */
"use client";

import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { ListItem, ResponsiveTable } from "@/components/fiori/core";
import { useRekrutmen, type IsiHasil } from "./bersama";

type Asal = IsiHasil["rows"][number];
const hari = (r: Asal) => (r.hari === null ? "-" : `${r.hari} hari`), biaya = (r: Asal) => (r.perOrang === null ? (r.biaya ? `${uang(r.biaya)}, belum ada yang diterima` : "-") : `${uang(r.perOrang)} per orang`), lulus = (r: Asal) => (r.lulus === null ? "-" : `${r.lulus}%`);
export default function Hasil() {
    const [load, ulang] = useRekrutmen<IsiHasil>({ bagian: "hasil" }), d = load.data;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Hasil rekrutmen" />;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Hasil rekrutmen" />
            <ResponsiveTable title="Hasil per asal lamaran" count={d.rows.length} rows={d.rows} rowKey={(r) => r.asal} empty={{ title: "Belum ada kandidat", message: "Hasilnya terkumpul sendiri dari kandidat yang dicatat." }}
                columns={[{ key: "asal", header: "Asal lamaran", cell: (r) => r.asal }, { key: "pelamar", header: "Pelamar", align: "end", cell: (r) => r.pelamar }, { key: "diterima", header: "Diterima", align: "end", cell: (r) => r.diterima }, { key: "hari", header: "Lama sejak diminta", align: "end", cell: hari }, { key: "biaya", header: "Biaya", align: "end", cell: biaya }, { key: "lulus", header: "Pelatihan wajib lulus", align: "end", secondary: true, cell: lulus }]}
                mobileItem={(r) => <ListItem nama={r.asal} amount={`${r.diterima} diterima`} title={`${r.pelamar} pelamar`} meta={[r.hari !== null && `Rata-rata ${hari(r)} sejak diminta`, (r.biaya || r.perOrang) && `biaya ${biaya(r)}`, r.lulus !== null && `pelatihan wajib lulus ${lulus(r)}`].filter(Boolean).join(", ").replace(/^b/, "B")} />} />
        </div>
    );
}
