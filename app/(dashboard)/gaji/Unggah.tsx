/*
 * Tujuan: Mengunggah Excel ke Gaji: isian bulanan, usulan nilai komponen, atau hitungan perusahaan sebagai pembanding (owner Q372, Q373). Isinya diperiksa dulu; satu baris yang salah berarti belum ada yang disimpan.
 * Caller: ./Periode, ./Banding, ./Komponen. Dependensi: POST unggah, GET /api/gaji/unduh?format=. Main Functions: FormUnggah (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, IsianBerkas, Tanggal, Tulis } from "@/app/(dashboard)/karyawan/bersama";
import { angka, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { DaftarNilai, MessageStrip } from "@/components/fiori/core";
import { tindak, type Bentuk } from "./bersama";

type Guna = "isian" | "nilai" | "banding";
type Hasil = { orang: number; jumlah: { nama: string; orang: number; jumlah: number; persen: boolean }[]; salah: string[]; salahLain: number; tersimpan: number };
const ISI: Record<Guna, { judul: string; ket: string; jadi: (n: number) => string }> = {
    isian: { judul: "Unggah isian bulanan", ket: "Satu baris satu orang, satu kolom satu komponen. Sel yang kosong tidak mengubah isian yang sudah ada.", jadi: (n) => `${angka(n)} isian tersimpan. Hitung ulang supaya ikut ke gajinya.` },
    nilai: { judul: "Unggah nilai komponen", ket: "Nilai per orang. Semuanya masuk sebagai usulan dan baru dipakai sesudah disahkan. Yang nilainya sama dengan sekarang dilewati.", jadi: (n) => (n ? `${angka(n)} usulan nilai menunggu disahkan.` : "Semua nilainya sama dengan yang sekarang, jadi tidak ada usulan baru.") },
    banding: { judul: "Unggah hitungan perusahaan", ket: "Hitungan bulan ini yang sudah dipakai perusahaan. Kolom Yang diterima wajib ada; kolom komponen boleh sebagian. Tidak ada gaji yang berubah.", jadi: (n) => `Hitungan perusahaan untuk ${angka(n)} orang tersimpan.` },
};
export default function FormUnggah({ guna, periodeId, jaga, onTutup, onJadi }: Bentuk & { guna: Guna; periodeId?: string }) {
    const [berkas, setBerkas] = useState<File | null>(null), [cek, setCek] = useState<Hasil | null>(null), [f, setF] = useState({ mulai: "", alasan: "" }), x = ISI[guna], nilai = guna === "nilai", siap = cek !== null && !cek.salah.length;
    const kirim = async (simpan: boolean) => await tindak("unggah", { guna, periodeId: periodeId ?? null, ...f, simpan }, berkas) as unknown as Hasil;
    return (
        <DialogIsian jaga={jaga} terisi={berkas !== null || f.mulai !== "" || f.alasan !== ""} open onClose={onTutup} title={x.judul} description={x.ket} confirmLabel={siap ? "Simpan" : "Periksa isinya"} cancelLabel="Batal"
            confirmDisabled={!berkas ? "Pilih berkasnya" : nilai && (!f.mulai || !f.alasan.trim()) ? "Isi mulai berlaku dan dasarnya" : cek && !siap ? "Betulkan berkasnya, lalu pilih lagi" : siap && !cek.orang ? "Tidak ada baris yang terisi" : undefined}
            onConfirm={async () => { if (!siap) { setCek(await kirim(false)); return; } onJadi(x.jadi((await kirim(true)).tersimpan)); }}>
            <span className="fi-btnrow fi-btnrow--teks"><a className="fi-btn fi-btn--tertiary" href={`/api/gaji/unduh?${new URLSearchParams({ format: guna, ...(periodeId ? { id: periodeId } : {}) })}`}>Unduh format kosong</a></span>
            <IsianBerkas label="Berkas Excel" wajib berkas={berkas} terima=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" help="Paling besar 8 MB. Yang dibaca lembar pertamanya." onUbah={(b) => { setBerkas(b); setCek(null); }} />
            {nilai && <Isian><Tanggal label="Mulai berlaku" nilai={f.mulai} onUbah={(mulai) => { setF({ ...f, mulai }); setCek(null); }} /><Tulis label="Alasan atau dasarnya" maks={300} nilai={f.alasan} onUbah={(alasan) => setF({ ...f, alasan })} /></Isian>}
            {cek && cek.salah.length > 0 && <MessageStrip tone="neg" title="Belum ada yang disimpan."><ul style={POLOS}>{cek.salah.map((s) => <li key={s}>{s}</li>)}</ul>{cek.salahLain > 0 && ` Dan ${angka(cek.salahLain)} kesalahan lain.`}</MessageStrip>}
            {siap && <div role="status"><Catatan>{angka(cek.orang)} orang terbaca. Cocokkan jumlahnya dengan berkas sebelum disimpan.</Catatan><DaftarNilai label="Jumlah tiap kolom" items={cek.jumlah.map((j) => ({ key: j.nama, nama: j.nama, ket: `${angka(j.orang)} orang`, nilai: j.persen ? undefined : uang(j.jumlah) }))} /></div>}
        </DialogIsian>
    );
}
