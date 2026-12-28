/*
 * Tujuan: Pekerjaan yang mengikuti alur kerja (owner Q818, Q820): memulai yang baru, dan daftar yang sedang berjalan atau sudah selesai beserta langkah yang sedang dikerjakan.
 * Caller: ./Alur. Dependensi: GET ?bagian=kerja|mulai, POST mulai /api/alur. Main Functions: Kerja (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Catatan, Pilih, Tulis, uuid } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, Section, StatusBadge } from "@/components/fiori/core";
import { BATAS_ALUR as B, namaPetugas } from "@/lib/alur/aturan";
import type { AlurMulai, BarisKerja } from "@/lib/alur/lihat";
import { waktuWita } from "@/lib/tampil";
import { LencanaKerja, tindak, useAlur, type Akun, type Dasar } from "./bersama";

export default function Kerja({ kabar, jaga, buka }: Dasar) {
    const [selesai, setSelesai] = useState(""), [cari, setCari] = useState(""), [mulai, setMulai] = useState(false), [load, ulang] = useAlur<Akun & { rows: BarisKerja[]; jumlah: number }>({ bagian: "kerja", ...(selesai ? { selesai: "1" } : {}) }), d = load.data, kata = cari.trim().toLowerCase();
    const rows = (d?.rows ?? []).filter((r) => !kata || `${r.nomor} ${r.judul} ${r.alur} ${r.pemulai} ${r.kini.map((k) => `${k.nama} ${k.penerima}`).join(" ")}`.toLowerCase().includes(kata)), { tampil, lagi } = useSebagian(rows, `${selesai}|${kata}`), tombol = <Button variant="primary" onClick={() => setMulai(true)}>Mulai pekerjaan</Button>;
    return (
        <Section title="Pekerjaan" subtitle={d?.jumlah ? `${angka(d.jumlah)} ${selesai ? "sudah selesai atau dihentikan" : "sedang berjalan"}${d.jumlah > d.rows.length ? `. Ditampilkan ${angka(d.rows.length)}` : ""}` : undefined} actions={tombol}>
            <div className="fi-sect-in grid gap-3 sm:grid-cols-2"><Pilih label="Tampilkan" wajib={false} nilai={selesai} onUbah={setSelesai} kosong="Sedang berjalan" isi={[["1", "Selesai atau dihentikan"]]} /><Tulis label="Cari pekerjaan" wajib={false} nilai={cari} onUbah={setCari} help="Nomor, judul, alur, langkah, atau nama orang." /></div>
            <Tunggu load={load} ulang={ulang} label="Pekerjaan" />
            {d && (tampil.length ? <><ul style={POLOS}>{tampil.map((r) => (
                <Baris key={r.id} judul={r.judul} ket={`${r.nomor}, ${r.alur}. Dimulai ${r.pemulai}, ${waktuWita(r.dibuat)} WITA`} lencana={r.kini.some((k) => k.lewat) ? <StatusBadge tone="neg">Lewat batas waktu</StatusBadge> : <LencanaKerja s={r.status} />}>
                    {r.kini.length > 0 && <ul className="fi-titik" aria-label={`Langkah berjalan ${r.nomor}`}>{r.kini.map((k) => <li key={`${k.nama}${k.penerima}`}>{k.nama}: {k.penerima}, paling lambat {waktuWita(k.batas)} WITA</li>)}</ul>}
                    {r.selesai && <Catatan>{r.status === "henti" ? "Dihentikan" : "Selesai"} {waktuWita(r.selesai)} WITA.</Catatan>}
                    <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Buka ${r.nomor}`} onClick={() => buka({ bagian: "kerja", id: r.id })}>Buka</Button></span>
                </Baris>
            ))}</ul>{lagi}</> : d.rows.length ? <EmptyState title="Tidak ada yang cocok" message="Ganti kata pencariannya." /> : <EmptyState title={selesai ? "Belum ada pekerjaan yang selesai" : "Tidak ada pekerjaan yang berjalan"} message={d.hak.lihat ? "Pekerjaan muncul di sini sesudah ada yang memulainya dari alur yang berlaku." : "Pekerjaan yang Anda mulai atau yang langkahnya sampai ke Anda tampil di sini."} />)}
            {mulai && <Memulai jaga={jaga} onTutup={() => setMulai(false)} onJadi={(t, id) => { setMulai(false); buka({ bagian: "kerja", id }); kabar(t); }} />}
        </Section>
    );
}
function Memulai({ jaga, onTutup, onJadi }: Omit<Bentuk, "onJadi"> & { onJadi: (teks: string, id: string) => void }) {
    const [load, ulang] = useAlur<Akun & { rows: AlurMulai[] }>({ bagian: "mulai" }), rows = load.data?.rows, [id] = useState(uuid), [f, setF] = useState({ alurId: "", judul: "", uraian: "", rujukan: "" }), ubah = (x: Partial<typeof f>) => setF((l) => ({ ...l, ...x })), alur = rows?.find((r) => r.id === f.alurId);
    return (
        <DialogIsian jaga={jaga} terisi={Object.values(f).some(Boolean)} open onClose={onTutup} title="Mulai pekerjaan" confirmLabel="Mulai" cancelLabel="Kembali" confirmDisabled={!alur ? "Pilih alurnya" : f.judul.trim().length < 5 ? "Tulis judulnya, paling sedikit lima huruf" : undefined}
            onConfirm={async () => { const h = await tindak("mulai", { id, ...f }) as { id: string; nomor: string }; jaga.isian(false); onJadi(`${h.nomor} dimulai.`, h.id); }}>
            <Tunggu load={load} ulang={ulang} label="Alur yang bisa dimulai" />
            {rows && !rows.length && <EmptyState title="Belum ada alur yang bisa Anda mulai" message="Alur tampil di sini sesudah disahkan, berlaku hari ini, dan terbuka untuk jabatan, bagian, atau grup Anda." />}
            {rows && rows.length > 0 && <div className="grid gap-3">
                <Pilih label="Alur" nilai={f.alurId} onUbah={(alurId) => ubah({ alurId })} isi={rows.map((r) => [r.id, r.nama] as const)} help={alur?.tujuan} />
                {alur && <Catatan>Langkah pertama: {alur.langkah[0].nama}, dikerjakan {namaPetugas(alur.langkah[0].petugas).toLowerCase()}. Seluruhnya {alur.langkah.length} langkah.</Catatan>}
                <Tulis label="Judul pekerjaan" nilai={f.judul} onUbah={(judul) => ubah({ judul })} maks={B.judul} />
                <IsianPanjang label="Penjelasan" nilai={f.uraian} onUbah={(uraian) => ubah({ uraian })} baris={3} maks={B.uraian} />
                <Tulis label="Rujukan" wajib={false} nilai={f.rujukan} onUbah={(rujukan) => ubah({ rujukan })} maks={B.rujukan} help="Misalnya nomor dokumen atau alamat halaman yang menyangkut pekerjaan ini." />
            </div>}
        </DialogIsian>
    );
}
