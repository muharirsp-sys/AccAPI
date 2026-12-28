/*
 * Tujuan: Daftar permintaan karyawan (owner Q405): siapa yang meminta, untuk jabatan apa, sebelum kapan, dan sudah berapa yang diterima; dari sini permintaan baru diajukan.
 * Caller: ./Rekrutmen. Dependensi: GET ?bagian=daftar, POST butuh /api/rekrutmen. Main Functions: Daftar (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Uang, angkaUang } from "@/app/(dashboard)/gaji/bersama";
import { Pilih, Tanggal, Tulis, bulat, uuid } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { BarisPonsel } from "@/app/(dashboard)/pengiriman/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, ResponsiveTable, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { STATUS_BUTUH } from "@/lib/rekrutmen/aturan";
import { tanggalWita } from "@/lib/tampil";
import { LencanaButuh, tindak, useRekrutmen, type IsiDaftar } from "./bersama";

type Butuh = IsiDaftar["rows"][number];
const masih = (b: Butuh) => b.status === "diajukan" || b.status === "disetujui";
export default function Daftar({ kabar, jaga, onBuka }: { kabar: (t: string) => void; jaga: Jaga; onBuka: (id: string) => void }) {
    const [load, ulang] = useRekrutmen<IsiDaftar>({ bagian: "daftar" }), d = load.data, [cari, setCari] = useState(""), [status, setStatus] = useState(""), [isi, setIsi] = useState(false);
    const q = cari.trim().toUpperCase(), rows = (d?.rows ?? []).filter((b) => (!status || b.status === status) && (!q || `${b.nomor} ${b.jabatan} ${b.bagian} ${b.oleh}`.toUpperCase().includes(q))), { tampil, lagi } = useSebagian(rows, `${q}|${status}`);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Permintaan karyawan" />;
    const boleh = d.hak.ajukan || d.hak.kelola, ajukan = boleh && <Button variant="primary" onClick={() => setIsi(true)}>Ajukan permintaan</Button>, reset = () => { setCari(""); setStatus(""); };
    const buka = (b: Butuh) => <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Buka ${b.nomor}`} onClick={() => onBuka(b.id)}>Buka</Button></span>, orang = (b: Butuh) => `${b.diterima} dari ${b.jumlah} orang`;
    const ket = (b: Butuh) => (masih(b) && !b.uraian && d.hak.kelola ? "Uraian jabatannya belum disahkan" : b.berjalan ? `${b.berjalan} kandidat diproses` : ""), sebelum = (b: Butuh) => <>{tanggalWita(b.sebelum)}{masih(b) && b.sebelum < d.hariIni && <div><StatusBadge tone="neg">Sudah lewat</StatusBadge></div>}</>;
    const lencana = (b: Butuh) => <><LencanaButuh status={b.status} />{b.mendesak && masih(b) && <> <StatusBadge tone="warn">Mendesak</StatusBadge></>}</>;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Permintaan karyawan" />
            {d.rows.length > 10 && <div className="grid gap-3 sm:grid-cols-2"><FormField label="Cari">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" placeholder="Nomor, jabatan, atau pemohon" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField><Pilih label="Keadaan" wajib={false} kosong="Semua keadaan" isi={Object.entries(STATUS_BUTUH)} nilai={status} onUbah={setStatus} /></div>}
            <ResponsiveTable title="Permintaan karyawan" count={rows.length} actions={ajukan || undefined} rows={tampil} rowKey={(b) => b.id}
                empty={d.rows.length ? { title: "Tidak ada yang cocok", message: "Ubah kata yang dicari atau pilihannya.", action: <Button onClick={reset}>Tampilkan semua</Button> } : { title: "Belum ada permintaan", message: boleh ? "Ajukan jabatan yang dibutuhkan, alasannya, dan tanggal dibutuhkannya." : "Permintaan dari kepala bagian tampil di sini." }}
                columns={[{ key: "jabatan", header: "Jabatan", cell: (b) => <>{b.jabatan}<div className="fi-small fi-muted">{b.nomor}, {b.bagian}</div></> }, { key: "oleh", header: "Pemohon", secondary: true, cell: (b) => <>{b.oleh}<div className="fi-small fi-muted">{tanggalWita(b.pada)}</div></> }, { key: "sebelum", header: "Dibutuhkan sebelum", cell: sebelum }, { key: "orang", header: "Diterima", align: "end", cell: (b) => <>{orang(b)}{ket(b) && <div className="fi-small fi-muted">{ket(b)}</div>}</> }, { key: "status", header: "Keadaan", cell: lencana }, { key: "aksi", header: "Tindakan", cell: buka }]}
                mobileItem={(b) => <BarisPonsel nama={b.jabatan} amount={orang(b)} title={`${b.nomor}, ${b.oleh}`} meta={[`Sebelum ${tanggalWita(b.sebelum)}`, ket(b)].filter(Boolean).join(". ")} badge={lencana(b)} aksi={buka(b)} />} />
            {lagi}
            {isi && <FormButuh d={d} jaga={jaga} onTutup={() => setIsi(false)} onJadi={(t) => { setIsi(false); kabar(t); ulang(); }} />}
        </div>
    );
}
function FormButuh({ d, jaga, onTutup, onJadi }: Bentuk & { d: IsiDaftar }) {
    const [semula] = useState({ jabatanId: "", jumlah: "1", sebelum: "", alasan: "", kemampuan: "", anggaran: "", mendesak: false }), [f, setF] = useState(semula), [id] = useState(uuid), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), jumlah = bulat(f.jumlah), bagian = [...new Set(d.jabatan.map((j) => j.bagian))];
    const kurang = !f.jabatanId ? "Pilih jabatannya" : !jumlah || jumlah < 1 || jumlah > 100 ? "Isi jumlah orangnya, 1 sampai 100" : !f.sebelum ? "Isi tanggal dibutuhkannya" : f.sebelum < d.hariIni ? "Tanggalnya paling cepat hari ini" : !f.alasan.trim() ? "Tulis alasannya" : !f.kemampuan.trim() ? "Tulis kemampuan yang dibutuhkan" : f.anggaran.trim() && angkaUang(f.anggaran) === null ? "Anggarannya harus angka bulat" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title="Ajukan permintaan karyawan" description="Pencarian dimulai sesudah permintaannya disetujui." confirmLabel="Ajukan" confirmDisabled={kurang}
            onConfirm={async () => { const r = await tindak("butuh", { id, jabatanId: f.jabatanId, jumlah, sebelum: f.sebelum, alasan: f.alasan, kemampuan: f.kemampuan, mendesak: f.mendesak, anggaran: f.anggaran.trim() ? angkaUang(f.anggaran) : null }); onJadi(`Permintaan ${String(r.nomor)} menunggu persetujuan.`); }}>
            <FormField label="Jabatan" required help={d.jabatan.length ? undefined : "HRD perlu membuat daftar jabatannya dulu di menu Karyawan."}>{(a) => <select {...a} className="fi-input" value={f.jabatanId} onChange={(e) => ada({ jabatanId: e.target.value })}><option value="">Pilih</option>{bagian.map((b) => <optgroup key={b} label={b}>{d.jabatan.filter((j) => j.bagian === b).map((j) => <option key={j.id} value={j.id}>{j.nama}</option>)}</optgroup>)}</select>}</FormField>
            <Isian><Tulis label="Jumlah orang" mode="numeric" maks={3} nilai={f.jumlah} onUbah={(x) => ada({ jumlah: x })} /><Tanggal label="Dibutuhkan sebelum" dari={d.hariIni} nilai={f.sebelum} onUbah={(sebelum) => ada({ sebelum })} /></Isian>
            <IsianPanjang label="Alasan" required baris={2} maks={1000} help="Mengganti siapa, atau pekerjaan apa yang bertambah." nilai={f.alasan} onUbah={(alasan) => ada({ alasan })} />
            <IsianPanjang label="Kemampuan yang dibutuhkan" required baris={2} maks={1000} nilai={f.kemampuan} onUbah={(kemampuan) => ada({ kemampuan })} />
            <Uang label="Anggaran gaji per orang sebulan" wajib={false} help="Kosongkan bila mengikuti ketentuan jabatannya." nilai={f.anggaran} onUbah={(anggaran) => ada({ anggaran })} />
            <label className="fi-check"><input type="checkbox" checked={f.mendesak} onChange={(e) => ada({ mendesak: e.target.checked })} /> Mendesak, pekerjaannya sekarang tidak ada yang menangani</label>
        </DialogIsian>
    );
}
