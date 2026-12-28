/*
 * Tujuan: Daftar usulan perbaikan tiap bagian dan isian usulan baru (owner Q854, Q856): masalah, seberapa sering, dan waktu yang terpakai.
 * Caller: ./Perbaikan. Dependensi: GET ?bagian=, POST ajukan /api/perbaikan. Main Functions: Daftar (default), SatuUsulan. Side Effects: HTTP.
 */
"use client";

import { useContext, useState } from "react";
import { DialogIsian, Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Catatan, Pilih, Tulis, uuid } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu, angkaIsian, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, Section } from "@/components/fiori/core";
import { BATAS_PERBAIKAN as B, PER, perSah, rumusHemat, type Per } from "@/lib/perbaikan/aturan";
import type { BarisUsulan } from "@/lib/perbaikan/lihat";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { KonteksAwal, Lencana, namaMenu, tindak, usePerbaikan, type Bagian, type Dasar, type DataDaftar } from "./bersama";

type BagianDaftar = Exclude<Bagian, "tahap" | "laporan">;
const TEKS: Record<BagianDaftar, [string, string, string]> = {
    saya: ["Usulan Anda", "Anda belum mengusulkan apa pun", "Ada langkah yang lama, berulang, atau membingungkan? Usulkan perbaikannya. Setiap usulan dijawab."],
    nilai: ["Menunggu dinilai", "Tidak ada yang menunggu", "Usulan baru dari karyawan tampil di sini."],
    jalan: ["Sedang dikerjakan", "Tidak ada yang sedang dikerjakan", "Usulan yang diterima tampil di sini sampai hasilnya dinilai."],
    selesai: ["Selesai", "Belum ada yang selesai", "Usulan yang sudah dinilai hasilnya tampil di sini."],
};
export default function Daftar({ di, kabar, jaga, buka }: Dasar) {
    const bagian = di.bagian as BagianDaftar, asal = useContext(KonteksAwal), [load, ulang] = usePerbaikan<DataDaftar>({ bagian }), d = load.data, [baru, setBaru] = useState(bagian === "saya" && asal.usulkan), { tampil, lagi } = useSebagian(d?.rows ?? [], bagian), [judul, kosong, ket] = TEKS[bagian];
    const tombol = bagian === "saya" ? <Button variant="primary" onClick={() => setBaru(true)}>Usulkan perbaikan</Button> : undefined;
    return (
        <Section title={judul} subtitle={d?.rows.length ? `${angka(d.rows.length)}${d.penuh ? " teratas" : ""} usulan` : undefined} actions={d?.rows.length ? tombol : undefined}>
            <Tunggu load={load} ulang={ulang} label="Usulan" />
            {d && (tampil.length ? <><ul style={POLOS}>{tampil.map((r) => <SatuUsulan key={r.id} r={r} hariIni={d.hariIni} onBuka={() => buka({ bagian, id: r.id })} />)}</ul>{lagi}</> : <EmptyState title={kosong} message={ket} action={tombol} />)}
            {baru && <Usulkan jaga={jaga} onTutup={() => setBaru(false)} onJadi={(t) => { setBaru(false); ulang(); kabar(t); }} />}
        </Section>
    );
}
export const SatuUsulan = ({ r, hariIni, onBuka }: { r: BarisUsulan; hariIni: string; onBuka: () => void }) => (
    <Baris judul={r.judul} ket={`${r.nomor}. ${namaMenu(r.menu)}, diusulkan ${r.pengusulNama} ${waktuWita(r.diajukanPada)} WITA`} lencana={<Lencana r={r} hariIni={hariIni} />}>
        <Catatan>{`Perkiraan waktu yang terpakai ${angka(r.jam)} jam sebulan.`}{r.picNama && r.batas ? ` Penanggung jawab ${r.picNama}, batas selesai ${tanggalWita(r.batas)}.` : ""}{r.gabungan > 0 ? ` Menerima ${angka(r.gabungan)} usulan serupa.` : ""}</Catatan>
        {r.jawaban && <Catatan>Jawaban: {r.jawaban}</Catatan>}
        <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Buka ${r.nomor} ${r.judul}`} onClick={onBuka}>Buka</Button></span>
    </Baris>
);

function Usulkan({ jaga, onTutup, onJadi }: Bentuk) {
    const asal = useContext(KonteksAwal), [id] = useState(uuid), [semula] = useState({ menu: asal.dari, judul: "", masalah: "", usulan: "", kali: "", per: "hari" as Per, menit: "" }), [f, setF] = useState(semula), ubah = (x: Partial<typeof f>) => setF({ ...f, ...x });
    const kali = angkaIsian(f.kali), menit = angkaIsian(f.menit), sering = kali !== null && Number.isInteger(kali) && kali >= 1 && kali <= B.kali && menit !== null && menit >= 0.1 && menit <= B.menit ? { kali, per: f.per, menit } : null;
    const kurang = !f.menu ? "Pilih menunya" : !f.judul.trim() ? "Isi judulnya" : !f.masalah.trim() ? "Ceritakan masalahnya" : !sering ? "Isi seberapa sering dan berapa menit" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title="Usulkan perbaikan" confirmLabel="Kirim usulan" cancelLabel="Kembali" confirmDisabled={kurang} onConfirm={async () => { const h = await tindak("ajukan", { id, ...f, kali, menit }) as { nomor: string }; onJadi(`Usulan ${h.nomor} terkirim. Jawabannya tampil di sini.`); }}>
            <div className="grid gap-3">
                <Pilih label="Menu yang ingin diperbaiki" nilai={f.menu} onUbah={(menu) => ubah({ menu })} isi={asal.menu} />
                <Tulis label="Judul singkat" nilai={f.judul} onUbah={(judul) => ubah({ judul })} maks={B.judul} />
                <IsianPanjang label="Masalahnya" required nilai={f.masalah} onUbah={(masalah) => ubah({ masalah })} baris={3} maks={B.masalah} help="Apa yang terjadi, dan apa akibatnya untuk pekerjaan Anda." />
                <IsianPanjang label="Usulan Anda" nilai={f.usulan} onUbah={(usulan) => ubah({ usulan })} baris={2} maks={B.usulan} help="Boleh dikosongkan kalau belum tahu caranya." />
                <Isian>
                    <Tulis label="Terjadi berapa kali" nilai={f.kali} onUbah={(x) => ubah({ kali: x })} mode="numeric" maks={6} />
                    <Pilih label="Dihitung" nilai={f.per} onUbah={(x) => perSah(x) && ubah({ per: x })} kosong="" isi={Object.entries(PER).map(([k, v]) => [k, v.label] as const)} />
                    <Tulis label="Menit yang terpakai tiap kali" nilai={f.menit} onUbah={(x) => ubah({ menit: x })} mode="decimal" maks={6} />
                </Isian>
                <Catatan>{sering ? `Perkiraan: ${rumusHemat(sering)}. Angka ini membantu memilih mana yang dikerjakan lebih dulu, dan belum dihitung sebagai penghematan.` : "Perkiraan jam yang terpakai sebulan dihitung dari dua angka di atas."}</Catatan>
            </div>
        </DialogIsian>
    );
}
