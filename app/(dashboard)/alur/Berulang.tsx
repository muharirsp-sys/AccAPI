/*
 * Tujuan: Langkah yang dipakai banyak alur (owner Q821): isinya, alur mana yang memakainya dan masih memakai isi lama, membuat, mengubah, dan menutupnya.
 * Caller: ./Alur. Dependensi: GET ?bagian=bersama|bentuk, POST bersama /api/alur. Main Functions: Berulang (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { NAMA_KEADAAN } from "@/app/(dashboard)/aturan/bersama";
import { DialogIsian, Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Catatan, Tulis, uuid } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu, angkaIsian, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, MessageStrip, Section } from "@/components/fiori/core";
import { BATAS_ALUR as B, bacaJam, namaPetugas } from "@/lib/alur/aturan";
import type { BarisBersama, BentukAlur } from "@/lib/alur/lihat";
import { waktuWita } from "@/lib/tampil";
import { panjang, tindak, useAlur, type Akun, type Dasar } from "./bersama";
import { BANTU_JAM, JENIS_PETUGAS, KOSONG_PETUGAS, PilihPetugas, petugasKurang } from "./isian";

export default function Berulang({ kabar, jaga, buka }: Dasar) {
    const [load, ulang] = useAlur<Akun & { rows: BarisBersama[] }>({ bagian: "bersama" }), d = load.data, { tampil, lagi } = useSebagian(d?.rows ?? [], "bersama"), [dialog, setDialog] = useState<{ jenis: "isi" | "tutup"; m: BarisBersama | null } | null>(null);
    const tombol = d?.hak.susun ? <Button variant="primary" onClick={() => setDialog({ jenis: "isi", m: null })}>Tambah langkah bersama</Button> : undefined, bentuk = { jaga, onTutup: () => setDialog(null), onJadi: (t: string) => { setDialog(null); ulang(); kabar(t); } };
    return (
        <Section title="Langkah bersama" subtitle={d?.rows.length ? `${angka(d.rows.length)} langkah yang bisa disalin ke alur mana pun` : undefined} actions={d?.rows.length ? tombol : undefined}>
            <Tunggu load={load} ulang={ulang} label="Langkah bersama" />
            {d && (tampil.length ? <><ul style={POLOS}>{tampil.map((m) => { const lama = m.dipakai.filter((x) => x.lama).length; return (
                <Baris key={m.id} judul={m.nama} ket={`${namaPetugas(m.petugas)}, paling lama ${m.jam} jam kerja. Hasil: ${m.hasil.join(", ")}`}>
                    <p style={{ margin: 0, ...panjang }}>{m.tugas}</p>
                    {lama > 0 && <MessageStrip tone="warn" title={`${angka(lama)} alur masih memakai isi yang lama.`}>Buat versi baru alurnya bila perubahannya harus berlaku di sana.</MessageStrip>}
                    {m.dipakai.length > 0 && <ul style={POLOS} aria-label={`Alur yang memakai ${m.nama}`}>{m.dipakai.map((x) => <li key={x.id} className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={() => buka({ bagian: "alur", id: x.id })}>{x.nomor} versi {x.ke}: {x.nama}, {NAMA_KEADAAN[x.keadaan].toLowerCase()}{x.lama && ", isi lama"}</Button></li>)}</ul>}
                    <Catatan>{m.dipakai.length ? "" : "Belum dipakai alur mana pun. "}Terakhir diubah {m.oleh}, {waktuWita(m.pada)} WITA.</Catatan>
                    {d.hak.susun && <span className="fi-btnrow"><Button aria-label={`Ubah ${m.nama}`} onClick={() => setDialog({ jenis: "isi", m })}>Ubah</Button><Button aria-label={`Tutup ${m.nama}`} onClick={() => setDialog({ jenis: "tutup", m })}>Tutup</Button></span>}
                </Baris>
            ); })}</ul>{lagi}</> : <EmptyState title="Belum ada langkah bersama" message="Simpan di sini langkah yang dipakai berulang di banyak alur, misalnya pemeriksaan dokumen, supaya isinya tidak ditulis ulang." action={tombol} />)}
            {dialog?.jenis === "isi" && <Mengisi {...bentuk} m={dialog.m} />}
            {dialog?.jenis === "tutup" && dialog.m && <Menutup {...bentuk} m={dialog.m} />}
        </Section>
    );
}
function Mengisi({ m, jaga, onTutup, onJadi }: Bentuk & { m: BarisBersama | null }) {
    const [load, ulang] = useAlur<Akun & BentukAlur>({ bagian: "bentuk" }), [id] = useState(() => m?.id ?? uuid()), [semula] = useState(() => ({ nama: m?.nama ?? "", tugas: m?.tugas ?? "", petugas: m ? { ...m.petugas } as typeof KOSONG_PETUGAS : KOSONG_PETUGAS, jam: m ? String(m.jam) : "", hasil: m?.hasil.join("\n") ?? "Selesai" })), [f, setF] = useState(semula), ubah = (x: Partial<typeof f>) => setF((l) => ({ ...l, ...x }));
    const hasil = f.hasil.split("\n").map((x) => x.trim()).filter(Boolean), jam = bacaJam(angkaIsian(f.jam)), terisi = JSON.stringify(f) !== JSON.stringify(semula);
    const kurang = !load.data ? "Tunggu daftar petugasnya" : !f.nama.trim() || !f.tugas.trim() ? "Isi nama dan yang harus dikerjakan" : petugasKurang(f.petugas) ? "Pilih petugasnya" : !jam ? `Isi batas waktunya, 1 sampai ${B.jam} jam kerja` : !hasil.length || hasil.length > B.hasil ? `Tulis 1 sampai ${B.hasil} pilihan hasil` : hasil.some((h) => h.length > B.namaHasil) ? `Nama hasil paling banyak ${B.namaHasil} huruf` : !terisi ? "Belum ada yang diubah" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={terisi} open onClose={onTutup} title={m ? `Ubah ${m.nama}` : "Tambah langkah bersama"} description={m?.dipakai.length ? `Dipakai ${m.dipakai.length} alur: ${m.dipakai.map((x) => x.nomor).join(", ")}. Alurnya tidak ikut berubah sampai dibuat versi baru.` : undefined} confirmLabel="Simpan" cancelLabel="Kembali" confirmDisabled={kurang}
            onConfirm={async () => { await tindak("bersama", { id, versi: m?.versi, ...f, jam, hasil }); onJadi(m ? "Langkah bersama diubah." : "Langkah bersama ditambahkan."); }}>
            <div className="grid gap-3">
                <Tunggu load={load} ulang={ulang} label="Daftar petugas" />
                <Isian><Tulis label="Nama langkah" nilai={f.nama} onUbah={(nama) => ubah({ nama })} maks={B.nama} /><Tulis label="Batas waktu (jam kerja)" nilai={f.jam} onUbah={(x) => ubah({ jam: x })} mode="numeric" maks={4} help={BANTU_JAM} /></Isian>
                {load.data && <Isian><PilihPetugas label="Dikerjakan oleh" jenis={JENIS_PETUGAS} nilai={f.petugas} pilihan={load.data.pilihan} onUbah={(petugas) => ubah({ petugas })} /></Isian>}
                <IsianPanjang label="Yang harus dikerjakan" required nilai={f.tugas} onUbah={(tugas) => ubah({ tugas })} maks={B.tugas} />
                <IsianPanjang label="Pilihan hasil" required nilai={f.hasil} onUbah={(x) => ubah({ hasil: x })} baris={3} maks={400} help="Satu baris satu hasil. Ke mana hasilnya berlanjut diatur di tiap alur." />
            </div>
        </DialogIsian>
    );
}
function Menutup({ m, jaga, onTutup, onJadi }: Bentuk & { m: BarisBersama }) {
    return <DialogIsian jaga={jaga} terisi={false} open onClose={onTutup} title={`Tutup ${m.nama}?`} description={`Langkah ini tidak bisa disalin lagi ke alur baru.${m.dipakai.length ? ` ${m.dipakai.length} alur yang sudah memakainya tetap berjalan seperti sekarang.` : ""}`} tone="negative" confirmLabel="Tutup langkah bersama" cancelLabel="Kembali" onConfirm={async () => { await tindak("bersama", { id: m.id, versi: m.versi, nama: m.nama, tugas: m.tugas, petugas: m.petugas, jam: m.jam, hasil: m.hasil, aktif: false }); onJadi("Langkah bersama ditutup."); }} />;
}
