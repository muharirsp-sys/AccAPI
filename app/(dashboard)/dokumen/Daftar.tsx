/*
 * Tujuan: Daftar dokumen (owner Q541, Q542, Q734-Q736): satu baris tiap dokumen, masa berlakunya, dan penanggung jawabnya. Bagian "perlu" hanya yang menunggu diperiksa, hampir habis, sudah lewat, atau tiba waktunya ditinjau.
 * Caller: ./Dokumen. Dependensi: GET ?bagian=daftar /api/dokumen, ./Isian (FormDokumen). Main Functions: Daftar (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Pilih, daftarIsi } from "@/app/(dashboard)/karyawan/bersama";
import { BarisPonsel } from "@/app/(dashboard)/pengiriman/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, ResponsiveTable, StatusBadge } from "@/components/fiori/core";
import { FilterBar, FormField } from "@/components/fiori/interactive";
import { BERMASA, JENIS_DOKUMEN, STATUS_DOKUMEN, tahapIngat, type JenisDokumen, type StatusDokumen } from "@/lib/dokumen/aturan";
import { tanggalWita } from "@/lib/tampil";
import { LencanaDokumen, LencanaMasa, masa, useDokumen, type Dasar, type IsiDaftar } from "./bersama";
import { FormDokumen } from "./Isian";

type R = IsiDaftar["rows"][number];
const TUTUP: readonly StatusDokumen[] = ["berakhir", "ditolak", "batal"];
const tinjau = (r: R, hariIni: string) => r.status === "berlaku" && r.evaluasi !== null && r.evaluasi <= hariIni;
/** Sama dengan hitungan di Beranda; yang versi barunya sudah menunggu diperiksa tidak ditagih dua kali. */
const perlu = (r: R, hariIni: string) => r.status === "diterima" || r.tungguId !== null || (r.status === "berlaku" && (tahapIngat(r.sampai, hariIni) !== null || tinjau(r, hariIni)));
export default function Daftar({ di, kabar, jaga, buka }: Dasar) {
    const [load, ulang] = useDokumen<IsiDaftar>({ bagian: "daftar" }), d = load.data, hanya = di.bagian === "perlu", [cari, setCari] = useState(""), [jenis, setJenis] = useState<JenisDokumen | "">(""), [status, setStatus] = useState<StatusDokumen | "">(""), [baru, setBaru] = useState(false), q = cari.trim().toUpperCase();
    const dasar = (d?.rows ?? []).filter((r) => !hanya || perlu(r, d!.hariIni)), rows = dasar.filter((r) => (status ? r.status === status : !TUTUP.includes(r.status)) && (!jenis || r.jenis === jenis) && (!q || [r.nomor, r.judul, r.nomorAsli, r.dari, r.untuk, r.pemasok ?? "", r.aset ?? "", r.pic ?? "", r.bagian].some((x) => x.toUpperCase().includes(q)))), { tampil, lagi } = useSebagian(rows, `${q}|${jenis}|${status}`);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Dokumen" />;
    const reset = () => { setCari(""); setJenis(""); setStatus(""); }, tambah = d.hak.kelola ? <Button onClick={() => setBaru(true)}>Catat dokumen</Button> : undefined, alamat = (r: R) => `/dokumen?bagian=${di.bagian}&id=${r.id}`, lihat = (r: R) => buka({ bagian: di.bagian, id: r.id });
    const keadaan = (r: R) => (r.status !== "berlaku" ? <LencanaDokumen s={r.status} /> : r.tungguId ? <StatusBadge tone="info">Versi baru menunggu</StatusBadge> : tahapIngat(r.sampai, d.hariIni) !== null ? <LencanaMasa sampai={r.sampai} hariIni={d.hariIni} /> : tinjau(r, d.hariIni) ? <StatusBadge tone="warn">Waktunya ditinjau</StatusBadge> : null);
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Dokumen" />
            <FilterBar title={hanya ? "Perlu ditindak" : "Dokumen"} activeCount={Number(jenis !== "") + Number(status !== "")} onReset={reset} actions={tambah}
                search={<FormField label="Cari">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" placeholder="Judul, nomor, pengirim, atau pemasok" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField>}
                fields={<><Pilih label="Jenis" wajib={false} kosong="Semua jenis" isi={daftarIsi(JENIS_DOKUMEN)} nilai={jenis} onUbah={(x) => setJenis(x as JenisDokumen | "")} />{!hanya && <Pilih label="Keadaan" wajib={false} kosong="Yang masih dipakai" isi={daftarIsi(STATUS_DOKUMEN).filter(([k]) => k !== "diganti")} nilai={status} onUbah={(x) => setStatus(x as StatusDokumen | "")} />}</>}
                chips={[...(jenis ? [{ label: JENIS_DOKUMEN[jenis], onRemove: () => setJenis("") }] : []), ...(status ? [{ label: STATUS_DOKUMEN[status], onRemove: () => setStatus("") }] : [])]} />
            <ResponsiveTable title={hanya ? "Menunggu diperiksa atau hampir habis" : "Daftar dokumen"} count={rows.length} rows={tampil} rowKey={(r) => r.id}
                empty={dasar.length ? { title: "Tidak ada yang cocok", message: "Ubah kata yang dicari atau hapus filternya.", action: <Button onClick={reset}>Hapus filter</Button> } : hanya ? { title: "Tidak ada yang perlu ditindak", message: "Yang menunggu diperiksa dan yang masa berlakunya tinggal 60 hari tampil di sini." } : { title: "Belum ada dokumen yang dicatat", message: "Mulai dari yang punya masa berlaku: kontrak, izin usaha, surat kendaraan, dan asuransi.", action: tambah }}
                columns={[
                    { key: "judul", header: "Dokumen", cell: (r) => <><a href={alamat(r)} onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); lihat(r); }}>{r.judul}</a><div className="fi-small fi-muted">{[r.nomor, JENIS_DOKUMEN[r.jenis], r.rahasia && "rahasia"].filter(Boolean).join(", ")}</div></> },
                    { key: "dari", header: "Dari atau untuk", secondary: true, cell: (r) => <>{r.pemasok ?? (r.dari || r.untuk || r.aset || "Belum diisi")}{r.nomorAsli && <div className="fi-small fi-muted">Nomor {r.nomorAsli}</div>}</> },
                    { key: "masa", header: "Masa berlaku", cell: (r) => <>{masa(r)}{r.evaluasi && <div className="fi-small fi-muted">Ditinjau {tanggalWita(r.evaluasi)}</div>}</> },
                    { key: "pic", header: "Penanggung jawab", cell: (r) => <>{r.pic ?? <span className="fi-muted">Belum ada</span>}{r.bagian && <div className="fi-small fi-muted">{r.bagian}</div>}</> },
                    { key: "keadaan", header: "Keadaan", cell: (r) => keadaan(r) ?? <span className="fi-muted">Berlaku</span> },
                ]}
                mobileItem={(r) => <BarisPonsel nama={r.judul} title={r.sampai || r.tanpaBatas ? masa(r) : BERMASA.includes(r.jenis) ? "Masa berlaku belum diisi" : `Tanggal surat ${tanggalWita(r.tanggal)}`} meta={[r.nomor, JENIS_DOKUMEN[r.jenis], r.pic].filter(Boolean).join(". ")} badge={keadaan(r) ?? undefined} href={alamat(r)} onClick={() => lihat(r)} />} />
            {lagi}
            {baru && <FormDokumen hariIni={d.hariIni} jaga={jaga} onTutup={() => setBaru(false)} onJadi={(t, id) => { setBaru(false); jaga.isian(false); buka({ bagian: di.bagian, id }); kabar(t); }} />}
        </div>
    );
}
