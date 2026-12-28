/*
 * Tujuan: Daftar aturan yang disusun sendiri (owner Q826-Q829): syaratnya, tindakannya, berapa yang sedang kena, dan versi lain yang masih disusun.
 * Caller: ./Aturan. Dependensi: GET ?bagian=buatan /api/aturan. Main Functions: Buatan (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Pilih, Tulis } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, MessageStrip, Section } from "@/components/fiori/core";
import { KELOMPOK, OBJEK, TINDAKAN, teksMasa } from "@/lib/aturan/aturan";
import type { BarisAturan } from "@/lib/aturan/lihat";
import { BARU, Lencana, NAMA_KEADAAN, useAturan, type Akun, type Dasar } from "./bersama";

const PILIHAN = [["jalan", "Berlaku dan belum mulai"], ["proses", "Disusun atau menunggu pengesahan"], ["selesai", "Sudah tidak berlaku"]] as const;
const cocok = (r: BarisAturan, p: string) => !p || (p === "jalan" ? ["berlaku", "nanti"].includes(r.keadaan) : p === "proses" ? r.lain !== null || ["draf", "ajukan"].includes(r.keadaan) : ["habis", "henti", "batal"].includes(r.keadaan));
export default function Buatan({ di, buka }: Dasar) {
    const [load, ulang] = useAturan<Akun & { rows: BarisAturan[] }>({ bagian: "buatan" }), d = load.data, [keadaan, setKeadaan] = useState(""), [cari, setCari] = useState(""), kata = cari.trim().toLowerCase();
    const rows = (d?.rows ?? []).filter((r) => cocok(r, keadaan) && (!kata || `${r.nomor} ${r.nama} ${r.syarat.join(" ")} ${r.pemilik}`.toLowerCase().includes(kata))), { tampil, lagi } = useSebagian(rows, `${keadaan}|${kata}`), putus = d?.rows.filter((r) => r.putus).length ?? 0, ke = (id: string) => buka({ bagian: di.bagian, id });
    const tombol = d?.hak.susun ? <Button variant="primary" onClick={() => ke(BARU)}>Susun aturan</Button> : undefined;
    return (
        <Section title={d?.hak.lihat === false ? "Aturan yang menjadi tanggung jawab Anda" : "Aturan yang disusun"} subtitle={d?.rows.length ? `${angka(d.rows.length)} aturan` : undefined} actions={d?.rows.length ? tombol : undefined}>
            <Tunggu load={load} ulang={ulang} label="Aturan" />
            {putus > 0 && <div className="fi-sect-in"><MessageStrip tone="warn" title={`${angka(putus)} aturan menunggu pengesahan Anda.`}>Urutannya paling atas.</MessageStrip></div>}
            {d && d.rows.length > 0 && <div className="fi-sect-in grid gap-3 sm:grid-cols-2"><Pilih label="Keadaan" wajib={false} nilai={keadaan} onUbah={setKeadaan} kosong="Semua" isi={PILIHAN} /><Tulis label="Cari aturan" wajib={false} nilai={cari} onUbah={setCari} help="Nomor, nama, syarat, atau penanggung jawab." /></div>}
            {d && (tampil.length ? <><ul style={POLOS}>{tampil.map((r) => (
                <Baris key={r.kode} judul={r.nama} ket={`${r.nomor} versi ${r.ke}. ${KELOMPOK[r.kelompok]}, penanggung jawab ${r.pemilik}`} lencana={<Lencana k={r.keadaan} />}>
                    <div><p className="fi-small" style={{ margin: "0 0 4px" }}>{OBJEK[r.objek][0]} dengan:</p><ul className="fi-titik">{r.syarat.map((s) => <li key={s}>{s}</li>)}</ul></div>
                    <Catatan>{TINDAKAN[r.tindakan][0]}. {teksMasa(r)}.{r.keadaan === "berlaku" ? r.jalan ? ` Sedang kena ${angka(r.kena)} dari ${angka(r.jalan.diperiksa)} ${OBJEK[r.objek][1]}${r.tindakan === "tugas" || r.tindakan === "ingat" ? `, ${angka(r.belum)} belum ditangani` : ""}.` : " Belum pernah diperiksa. Pemeriksaannya berjalan tiap jam." : ""}</Catatan>
                    {r.jalan?.sebab && <MessageStrip tone="warn" title="Pemeriksaan terakhir tidak ditulis.">{r.jalan.sebab}</MessageStrip>}
                    <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Buka ${r.nomor} ${r.nama}`} onClick={() => ke(r.id)}>Buka</Button>{r.lain && <Button variant="tertiary" aria-label={`Buka ${r.nomor} versi ${r.lain.ke}`} onClick={() => ke(r.lain!.id)}>Versi {r.lain.ke}: {NAMA_KEADAAN[r.lain.keadaan].toLowerCase()}</Button>}</span>
                </Baris>
            ))}</ul>{lagi}</> : d.rows.length ? <EmptyState title="Tidak ada yang cocok" message="Ganti kata pencarian atau pilih semua keadaan." /> : <EmptyState title="Belum ada aturan yang disusun" message={d.hak.susun ? "Aturan memeriksa toko, nota, barang, atau faktur pembelian tiap jam, lalu menampilkan keterangan atau memberi tugas. Aturan tidak menahan transaksi." : "Aturan yang menjadi tanggung jawab Anda tampil di sini."} action={tombol} />)}
        </Section>
    );
}
