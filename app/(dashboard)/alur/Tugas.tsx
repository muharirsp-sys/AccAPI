/*
 * Tujuan: Langkah pekerjaan yang menunggu akun ini (owner Q817): pekerjaan apa, langkah apa, dari siapa, dan batas waktunya.
 * Caller: ./Alur. Dependensi: GET ?bagian=tugas /api/alur. Main Functions: Tugas (default). Side Effects: HTTP.
 */
"use client";

import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, Section, StatusBadge } from "@/components/fiori/core";
import type { TugasAlur } from "@/lib/alur/lihat";
import { waktuWita } from "@/lib/tampil";
import { useAlur, type Akun, type Dasar } from "./bersama";

export default function Tugas({ buka }: Dasar) {
    const [load, ulang] = useAlur<Akun & { rows: TugasAlur[]; jumlah: number }>({ bagian: "tugas" }), d = load.data, { tampil, lagi } = useSebagian(d?.rows ?? [], "tugas");
    return (
        <Section title="Langkah yang menunggu Anda" subtitle={d?.jumlah ? `${angka(d.jumlah)} langkah${d.jumlah > d.rows.length ? `. Ditampilkan ${angka(d.rows.length)} yang batasnya paling dekat` : ""}` : undefined} actions={d?.rows.length ? <Button onClick={() => buka({ bagian: "kerja" })}>Mulai pekerjaan</Button> : undefined}>
            <Tunggu load={load} ulang={ulang} label="Langkah yang menunggu Anda" />
            {d && (tampil.length ? <><ul style={POLOS}>{tampil.map((t) => (
                <Baris key={`${t.kerjaId}|${t.urut}`} judul={`${t.nama}: ${t.judul}`} ket={`${t.nomor}, ${t.alur}. Dimulai ${t.pemulai}`} lencana={t.lewat ? <StatusBadge tone="neg">Lewat batas waktu</StatusBadge> : undefined}>
                    <Catatan>Selesaikan paling lambat {waktuWita(t.batas)} WITA.{t.putaran > 1 ? ` Dikerjakan ulang, putaran ke-${t.putaran}.` : ""}</Catatan>
                    {t.tanpa && <Catatan>Petugasnya, {t.penerima}, sudah tidak ada. Sebagai penanggung jawab alur, alihkan langkah ini ke orang lain.</Catatan>}
                    <span className="fi-btnrow"><Button aria-label={`${t.tanpa ? "Alihkan" : "Kerjakan"} ${t.nama} pada ${t.nomor}`} onClick={() => buka({ bagian: "kerja", id: t.kerjaId })}>{t.tanpa ? "Buka untuk mengalihkan" : "Kerjakan"}</Button></span>
                </Baris>
            ))}</ul>{lagi}</> : <EmptyState title="Tidak ada langkah yang menunggu Anda" message="Langkah muncul di sini saat pekerjaan sampai ke jabatan, bagian, atau grup Anda." action={<Button onClick={() => buka({ bagian: "kerja" })}>Lihat pekerjaan</Button>} />)}
        </Section>
    );
}
