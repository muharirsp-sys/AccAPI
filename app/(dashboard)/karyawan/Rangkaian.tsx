/*
 * Tujuan: Karyawan yang masuk, pindah, atau keluar beserta pekerjaan tiap bagian (owner Q357-Q359, Q414).
 * Caller: ./Karyawan. Dependensi: GET ?bagian=rangkaian, POST rangkaian, ./DaftarKerja. Main Functions: Rangkaian (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState } from "@/components/fiori/core";
import { JENIS_RANGKAIAN } from "@/lib/hr/aturan";
import type { Rangkaian as Satu } from "@/lib/hr/lihat";
import DaftarKerja from "./DaftarKerja";
import type { SusunanKini } from "./Isian";
import { Pilih, PilihOrang, Tanggal, daftarIsi, tindak, useKaryawan, uuid, type Dasar, type Hak } from "./bersama";

type Isi = { rows: Satu[]; hariIni: string; hak: Hak };
export default function Rangkaian({ kabar, jaga, buka }: Dasar) {
    const [load, ulang] = useKaryawan<Isi>({ bagian: "rangkaian" }), [susunan] = useKaryawan<SusunanKini>({ bagian: "susunan" }), d = load.data, s = susunan.data, [baru, setBaru] = useState(false), [lama, setLama] = useState(false);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Daftar pekerjaan" />;
    const jalan = d.rows.filter((r) => r.status === "berjalan"), tutup = d.rows.filter((r) => r.status !== "berjalan"), selesai = (x: string) => { setBaru(false); kabar(x); ulang(); }, tambah = d.hak.kelola ? <Button disabled={!s} disabledReason={s ? undefined : "Daftar karyawan masih dimuat"} onClick={() => setBaru(true)}>Buat daftar pekerjaan</Button> : undefined;
    const kartu = (r: Satu) => <DaftarKerja key={r.id} r={r} hariIni={d.hariIni} kelola={d.hak.kelola} jaga={jaga} onSelesai={selesai} bukaProfil={() => buka({ bagian: "karyawan", id: r.karyawanId })} />;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Daftar pekerjaan" />
            {jalan.length > 0 && <div className="fi-btnrow fi-btnrow--teks" style={{ justifyContent: "space-between" }}><h2 style={{ margin: 0 }}>{jalan.length} masih berjalan</h2>{tambah}</div>}
            {!jalan.length ? <EmptyState title="Tidak ada karyawan yang sedang masuk, pindah, atau keluar" message="Daftarnya dibuat sendiri saat HRD mencatat karyawan baru, pindah jabatan, atau keluar." action={tambah} /> : jalan.map(kartu)}
            {tutup.length > 0 && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-expanded={lama} onClick={() => setLama(!lama)}>{lama ? "Sembunyikan yang sudah ditutup" : `Tampilkan ${tutup.length} yang ditutup 60 hari terakhir`}</Button></span>}
            {lama && tutup.map(kartu)}
            {baru && s && <Baru orang={s.orang} jaga={jaga} onTutup={() => setBaru(false)} onJadi={selesai} />}
        </div>
    );
}
function Baru({ orang, jaga, onTutup, onJadi }: { orang: SusunanKini["orang"]; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: (x: string) => void }) {
    const semula = { karyawanId: "", jenis: "", tanggal: "", keterangan: "" }, [f, setF] = useState(semula), [id] = useState(uuid);
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title="Buat daftar pekerjaan" description="Untuk yang belum dibuat otomatis. Isinya memakai contoh di Pengaturan." confirmLabel="Buat daftar" confirmDisabled={!f.karyawanId ? "Pilih karyawannya" : !f.jenis ? "Pilih jenisnya" : !f.tanggal ? "Isi tanggal berlakunya" : undefined} onConfirm={async () => { await tindak("rangkaian", { id, ...f }); onJadi("Daftar pekerjaan dibuat."); }}>
            <PilihOrang label="Karyawan" orang={orang} nilai={f.karyawanId} onUbah={(karyawanId) => setF({ ...f, karyawanId })} />
            <Isian><Pilih label="Jenis" isi={daftarIsi(JENIS_RANGKAIAN)} nilai={f.jenis} onUbah={(jenis) => setF({ ...f, jenis })} /><Tanggal label="Tanggal berlaku" nilai={f.tanggal} onUbah={(tanggal) => setF({ ...f, tanggal })} /></Isian>
            <IsianPanjang label="Keterangan" maks={300} nilai={f.keterangan} onUbah={(keterangan) => setF({ ...f, keterangan })} />
        </DialogIsian>
    );
}
