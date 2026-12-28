/*
 * Tujuan: Daftar alur kerja yang disusun (owner Q815, Q822): kegunaannya, keadaan versinya, dan banyaknya pekerjaan yang sedang berjalan.
 * Caller: ./Alur. Dependensi: GET ?bagian=alur /api/alur. Main Functions: Daftar (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Lencana, NAMA_KEADAAN } from "@/app/(dashboard)/aturan/bersama";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Pilih, Tulis } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, MessageStrip, Section } from "@/components/fiori/core";
import type { BarisAlur } from "@/lib/alur/lihat";
import { teksMasa } from "@/lib/aturan/aturan";
import { BARU, useAlur, type Akun, type Dasar } from "./bersama";

const PILIHAN = [["jalan", "Berlaku dan belum mulai"], ["proses", "Disusun atau menunggu pengesahan"], ["selesai", "Sudah tidak berlaku"]] as const;
const cocok = (r: BarisAlur, p: string) => !p || (p === "jalan" ? ["berlaku", "nanti"].includes(r.keadaan) : p === "proses" ? r.lain !== null || ["draf", "ajukan"].includes(r.keadaan) : ["habis", "henti", "batal"].includes(r.keadaan));
export default function Daftar({ di, buka }: Dasar) {
    const [load, ulang] = useAlur<Akun & { rows: BarisAlur[] }>({ bagian: "alur" }), d = load.data, [keadaan, setKeadaan] = useState(""), [cari, setCari] = useState(""), kata = cari.trim().toLowerCase();
    const rows = (d?.rows ?? []).filter((r) => cocok(r, keadaan) && (!kata || `${r.nomor} ${r.nama} ${r.tujuan} ${r.pemilik}`.toLowerCase().includes(kata))), { tampil, lagi } = useSebagian(rows, `${keadaan}|${kata}`), putus = d?.rows.filter((r) => r.putus).length ?? 0, ke = (id: string) => buka({ bagian: di.bagian, id });
    const tombol = d?.hak.susun ? <Button variant="primary" onClick={() => ke(BARU)}>Susun alur</Button> : undefined;
    return (
        <Section title={d?.hak.lihat === false ? "Alur yang menjadi tanggung jawab Anda" : "Alur yang disusun"} subtitle={d?.rows.length ? `${angka(d.rows.length)} alur` : undefined} actions={d?.rows.length ? tombol : undefined}>
            <Tunggu load={load} ulang={ulang} label="Alur kerja" />
            {putus > 0 && <div className="fi-sect-in"><MessageStrip tone="warn" title={`${angka(putus)} alur menunggu pengesahan Anda.`}>Urutannya paling atas.</MessageStrip></div>}
            {d && d.rows.length > 0 && <div className="fi-sect-in grid gap-3 sm:grid-cols-2"><Pilih label="Keadaan" wajib={false} nilai={keadaan} onUbah={setKeadaan} kosong="Semua" isi={PILIHAN} /><Tulis label="Cari alur" wajib={false} nilai={cari} onUbah={setCari} help="Nomor, nama, kegunaan, atau penanggung jawab." /></div>}
            {d && (tampil.length ? <><ul style={POLOS}>{tampil.map((r) => (
                <Baris key={r.nomor} judul={r.nama} ket={`${r.nomor} versi ${r.ke}. ${r.langkah} langkah, penanggung jawab ${r.pemilik}`} lencana={<Lencana k={r.keadaan} />}>
                    <p style={{ margin: 0, overflowWrap: "anywhere" }}>{r.tujuan}</p>
                    <Catatan>{teksMasa(r)}.{r.jalan > 0 && ` ${angka(r.jalan)} pekerjaan sedang berjalan${r.lewat ? `, ${angka(r.lewat)} lewat batas waktu` : ""}.`}</Catatan>
                    <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Buka ${r.nomor} ${r.nama}`} onClick={() => ke(r.id)}>Buka</Button>{r.lain && <Button variant="tertiary" aria-label={`Buka ${r.nomor} versi ${r.lain.ke}`} onClick={() => ke(r.lain!.id)}>Versi {r.lain.ke}: {NAMA_KEADAAN[r.lain.keadaan].toLowerCase()}</Button>}</span>
                </Baris>
            ))}</ul>{lagi}</> : d.rows.length ? <EmptyState title="Tidak ada yang cocok" message="Ganti kata pencarian atau pilih semua keadaan." /> : <EmptyState title="Belum ada alur yang disusun" message={d.hak.susun ? "Alur berisi langkah, petugas, dan batas waktunya. Sesudah disahkan, pekerjaan yang memakainya berpindah sendiri dari satu petugas ke petugas berikutnya." : "Alur yang menjadi tanggung jawab Anda tampil di sini."} action={tombol} />)}
        </Section>
    );
}
