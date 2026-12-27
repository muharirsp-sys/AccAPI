/*
 * Tujuan: Isian yang dipakai petugas umum dan karyawan (owner Q468-Q471, Q511-Q519, Q525-Q527): permintaan, laporan rusak, dan catatan kendaraan. Bedanya hanya alamat kirim dan pilihan khusus petugas.
 * Caller: ./Permintaan, ./Barang, ./Perbaikan, ./RinciAset, ../saya/Barang. Dependensi: `kirim` dari pemanggil, lib/umum/aturan. Main Functions: FormMinta, FormLapor, FormKendaraan. Side Effects: HTTP lewat `kirim`.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian } from "@/app/(dashboard)/gudang/bersama";
import { Uang, angkaUang, beda } from "@/app/(dashboard)/gaji/bersama";
import { Pilih, Tanggal, Tulis, daftarIsi, uuid, type Kirim } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { angkaIsian, keIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { MessageStrip } from "@/components/fiori/core";
import { geser } from "@/lib/hr/aturan";
import { JENIS_BIAYA, JENIS_CATAT, JENIS_MINTA, prioritas, type ButirCek, type JenisCatat, type JenisMinta } from "@/lib/umum/aturan";
import { IsianFoto, angka, jumlahIsian, kmIsian, uang } from "./bersama";

type Alat = Bentuk & { kirim: Kirim; hariIni: string };
export type PilihanBarang = { id: string; nama: string; satuan: string; ada: boolean };
const NAMA: Record<JenisMinta, string> = { barang: "Nama barang", aset: "Nama peralatan", jasa: "Pekerjaan yang dibutuhkan", lain: "Yang dibutuhkan" };
/** `awal` = sudah ditentukan pemanggil (tambah persediaan atau biaya perbaikan) dan tidak bisa diganti di sini. */
export function FormMinta({ barang, awal, hariIni, kirim, jaga, onTutup, onJadi }: Alat & { barang: readonly PilihanBarang[]; awal?: { jenis: JenisMinta; barangId?: string; rusakId?: string; untuk?: string; jumlah?: number; alasan?: string; stok?: boolean } }) {
    const [id] = useState(uuid), [semula] = useState(() => ({ jenis: awal?.jenis ?? "" as JenisMinta | "", barangId: awal?.barangId ?? "", nama: "", spek: "", jumlah: awal?.jumlah ? keIsian(awal.jumlah) : awal?.rusakId ? "1" : "", satuan: awal?.rusakId ? "kali" : "", alasan: awal?.alasan ?? "", sebelum: geser(hariIni, 3), cepat: false, mendesak: "" }));
    const [f, setF] = useState(semula), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), jumlah = jumlahIsian(f.jumlah), b = barang.find((x) => x.id === f.barangId), jenis = f.jenis;
    const kurang = !jenis ? "Pilih yang dibutuhkan" : !b && !f.nama.trim() ? `Isi ${NAMA[jenis].toLowerCase()}` : !jumlah || (jenis === "aset" && !Number.isInteger(jumlah)) ? "Isi jumlahnya" : !f.alasan.trim() ? "Tulis untuk apa" : !f.sebelum || f.sebelum < hariIni ? "Isi tanggal dibutuhkan" : f.cepat && !f.mendesak.trim() ? "Tulis kenapa mendesak" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title={awal?.stok ? `Minta ${b?.nama ?? "barang"} dibelikan` : awal?.rusakId ? "Ajukan biaya perbaikan" : "Buat permintaan"} description={awal?.rusakId ? `Untuk ${awal.untuk}. Disetujui dan dibeli seperti permintaan lain, lalu biayanya masuk ke perbaikan ini.` : "Petugas umum memeriksa persediaan dulu. Yang belum ada dibelikan sesudah disetujui."} confirmLabel="Kirim permintaan" confirmDisabled={kurang}
            onConfirm={async () => { const r = await kirim("minta", { id, jenis, barangId: b?.id ?? null, rusakId: awal?.rusakId ?? null, nama: b?.nama ?? f.nama, satuan: b?.satuan ?? f.satuan, spek: f.spek, jumlah, alasan: f.alasan, sebelum: f.sebelum, mendesak: f.cepat ? f.mendesak : "", stok: awal?.stok ?? false }); onJadi(`Permintaan ${String(r.nomor)} terkirim.`); }}>
            {!awal && <Pilih label="Yang dibutuhkan" isi={daftarIsi(JENIS_MINTA)} nilai={jenis} onUbah={(x) => ada({ jenis: x as JenisMinta, barangId: "" })} />}
            {jenis === "barang" && !awal && barang.length > 0 && <Pilih label="Barang" wajib={false} kosong="Tidak ada di daftar" isi={barang.map((x) => [x.id, `${x.nama} (${x.satuan})${x.ada ? "" : ", sedang habis"}`] as const)} nilai={f.barangId} onUbah={(barangId) => ada({ barangId })} />}
            {jenis && !b && <Tulis label={NAMA[jenis]} maks={120} nilai={f.nama} onUbah={(nama) => ada({ nama })} />}
            {jenis && <Isian><Tulis label={b ? `Jumlah (${b.satuan})` : "Jumlah"} mode="decimal" maks={12} nilai={f.jumlah} onUbah={(x) => ada({ jumlah: x })} />{!b && <Tulis label="Satuan" wajib={false} maks={20} help="Misalnya buah, rim, atau bulan." nilai={f.satuan} onUbah={(satuan) => ada({ satuan })} />}<Tanggal label="Dibutuhkan tanggal" dari={hariIni} nilai={f.sebelum} onUbah={(sebelum) => ada({ sebelum })} /></Isian>}
            {jenis && !b && <IsianPanjang label="Ukuran, merek, atau rincian lain" maks={600} nilai={f.spek} onUbah={(spek) => ada({ spek })} />}
            {jenis && <><IsianPanjang label="Untuk apa" required maks={600} nilai={f.alasan} onUbah={(alasan) => ada({ alasan })} /><label className="fi-check"><input type="checkbox" checked={f.cepat} onChange={(e) => ada({ cepat: e.target.checked })} /> Mendesak</label>{f.cepat && <Tulis label="Kenapa mendesak" maks={300} nilai={f.mendesak} onUbah={(mendesak) => ada({ mendesak })} />}</>}
        </DialogIsian>
    );
}

/** `aset` = yang boleh dipilih pelapor. Kerusakan tanpa barang tertentu ditulis tempatnya (Q525). */
export function FormLapor({ aset, awal = "", kirim, jaga, onTutup, onJadi }: Omit<Alat, "hariIni"> & { aset: readonly (readonly [string, string])[]; awal?: string }) {
    const [id] = useState(uuid), [semula] = useState({ asetId: awal, lokasi: "", gejala: "", bahaya: false, berhenti: false, cadangan: false }), [f, setF] = useState(semula), [foto, setFoto] = useState<File | null>(null), ada = (x: Partial<typeof f>) => setF({ ...f, ...x });
    const kurang = !f.asetId && !f.lokasi.trim() ? "Pilih barangnya atau tulis tempatnya" : !f.gejala.trim() ? "Tulis apa yang rusak" : undefined, p = prioritas(f);
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula) || foto !== null} open onClose={onTutup} title="Laporkan kerusakan" description="Petugas umum menerima laporannya dan mencatat penanganannya sampai Anda memastikan sudah beres." confirmLabel="Kirim laporan" confirmDisabled={kurang}
            onConfirm={async () => { const r = await kirim("lapor", { id, asetId: f.asetId || null, lokasi: f.asetId ? "" : f.lokasi, gejala: f.gejala, bahaya: f.bahaya, berhenti: f.berhenti, cadangan: f.berhenti && f.cadangan }, foto); onJadi(`Laporan ${String(r.nomor)} terkirim.`); }}>
            {aset.length > 0 && <Pilih label="Barang yang rusak" wajib={false} kosong="Bukan barang di daftar ini" isi={aset} nilai={f.asetId} onUbah={(asetId) => ada({ asetId })} />}
            {!f.asetId && <Tulis label="Tempat atau barangnya" maks={100} help="Misalnya AC ruang rapat, atau keran belakang gudang." nilai={f.lokasi} onUbah={(lokasi) => ada({ lokasi })} />}
            <IsianPanjang label="Apa yang rusak" required baris={3} maks={1000} nilai={f.gejala} onUbah={(gejala) => ada({ gejala })} />
            <IsianFoto berkas={foto} onUbah={setFoto} />
            <div className="grid gap-1"><label className="fi-check"><input type="checkbox" checked={f.bahaya} onChange={(e) => ada({ bahaya: e.target.checked })} /> Berbahaya bagi orang</label><label className="fi-check"><input type="checkbox" checked={f.berhenti} onChange={(e) => ada({ berhenti: e.target.checked })} /> Pekerjaan terhenti karena ini</label>{f.berhenti && <label className="fi-check"><input type="checkbox" checked={f.cadangan} onChange={(e) => ada({ cadangan: e.target.checked })} /> Ada penggantinya untuk sementara</label>}</div>
            {p === "darurat" && <MessageStrip tone="warn" title="Jauhi dulu tempatnya.">Bila ada api, kabel terbuka, atau orang terluka, hubungi petugas langsung lewat telepon juga.</MessageStrip>}
        </DialogIsian>
    );
}

type Butir = { baik: boolean | null; ket: string };
/** Pemeriksaan harian, isi BBM, biaya lain, atau kejadian di satu kendaraan (Q511-Q519). `ditahan` = hanya petugas yang bisa menyatakannya siap lagi. */
export function FormKendaraan({ asetId, nama, jenis, cek, km: kmLalu, bolehGanti, hariIni, kirim, jaga, onTutup, onJadi }: Alat & { asetId: string; nama: string; jenis: JenisCatat; cek: readonly ButirCek[]; km: number | null; bolehGanti: boolean }) {
    const [id] = useState(uuid), [semula] = useState(() => ({ tanggal: hariIni, km: "", liter: "", harga: "", nilai: "", notaNo: "", biaya: "", ket: "", sendiri: false, cek: Object.fromEntries(cek.map((c) => [c.nama, { baik: null, ket: "" } as Butir])) as Record<string, Butir> }));
    const [f, setF] = useState(semula), [foto, setFoto] = useState<File | null>(null), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), km = kmIsian(f.km), liter = jumlahIsian(f.liter), harga = angkaIsian(f.harga), nilai = angkaUang(f.nilai);
    const isi = Object.entries(f.cek), belum = isi.filter(([, x]) => x.baik === null).length, rusak = cek.filter((c) => f.cek[c.nama]?.baik === false), tahan = rusak.some((c) => c.wajib), hitung = liter && harga ? Math.round(liter * harga) : null;
    const kurang = jenis === "cek" ? (belum ? `${belum} hal belum diperiksa` : isi.some(([, x]) => x.baik === false && !x.ket.trim()) ? "Tulis masalah tiap hal yang tidak baik" : km === null ? "Isi kilometer di dasbor" : undefined)
        : jenis === "kejadian" ? (!f.ket.trim() ? "Tulis kronologinya" : f.nilai.trim() && !nilai ? "Perkiraan biaya harus angka" : f.km.trim() && km === null ? "Kilometer harus angka bulat" : undefined)
        : jenis === "bbm" && (km === null || !liter || !harga) ? "Isi kilometer, liter, dan harganya" : jenis === "biaya" && !f.biaya ? "Pilih jenis biayanya" : !nilai ? "Isi jumlah bayarnya" : jenis === "biaya" && f.biaya === "Lainnya" && !f.ket.trim() ? "Tulis biaya untuk apa" : !f.notaNo.trim() ? "Isi nomor notanya" : f.sendiri && !foto ? "Lampirkan foto notanya" : jenis === "biaya" && f.km.trim() && km === null ? "Kilometer harus angka bulat" : undefined;
    const judul = { cek: "Periksa", bbm: "Catat BBM", biaya: "Catat biaya", kejadian: "Catat kejadian" }[jenis], ubahCek = (n: string, x: Partial<Butir>) => ada({ cek: { ...f.cek, [n]: { ...f.cek[n], ...x } } });
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula) || foto !== null} open onClose={onTutup} title={`${judul} ${nama}`} description={jenis === "cek" ? "Periksa sebelum berangkat. Hal wajib yang tidak baik menahan kendaraan sampai diperbaiki." : jenis === "kejadian" ? "Tabrakan, kerusakan di jalan, kehilangan, atau tilang." : undefined} confirmLabel="Simpan" confirmDisabled={kurang}
            onConfirm={async () => {
                const r = await kirim("kendaraan", { id, asetId, jenis, tanggal: jenis === "cek" ? hariIni : f.tanggal, km, liter, harga, nilai, notaNo: f.notaNo, biaya: f.biaya, ket: f.ket, sendiri: f.sendiri, cek: jenis === "cek" ? cek.map((c) => ({ nama: c.nama, ...f.cek[c.nama] })) : undefined }, foto);
                onJadi(jenis !== "cek" ? `${JENIS_CATAT[jenis]} tersimpan.${f.sendiri ? " Penggantian uangnya menunggu Finance." : ""}` : `${r.layak ? `${nama} layak jalan.` : `${nama} ditahan sampai petugas umum menyatakannya siap.`}${r.laporan ? ` Kerusakannya dilaporkan sebagai ${String(r.laporan)}.` : ""}`);
            }}>
            {jenis === "cek" ? <>
                {cek.map((c) => { const x = f.cek[c.nama]; return (
                    <fieldset key={c.nama} style={{ border: 0, borderTop: "1px solid var(--line)", padding: "10px 0 0", margin: 0, minWidth: 0 }}>
                        <legend className="fi-label" style={{ padding: 0, float: "left", width: "100%" }}>{c.nama}{c.wajib ? " (wajib baik)" : ""}</legend>
                        <span className="flex flex-wrap gap-x-4" style={{ clear: "both" }}>{([[true, "Baik"], [false, "Bermasalah"]] as const).map(([v, n]) => <label key={n} className="fi-check"><input type="radio" name={`cek-${c.nama}`} aria-label={`${c.nama}: ${n.toLowerCase()}`} checked={x.baik === v} onChange={() => ubahCek(c.nama, { baik: v })} /> {n}</label>)}</span>
                        {x.baik === false && <Tulis label={`Masalah pada ${c.nama.toLowerCase()}`} maks={200} nilai={x.ket} onUbah={(ket) => ubahCek(c.nama, { ket })} />}
                    </fieldset>); })}
                <Tulis label="Kilometer di dasbor" mode="numeric" maks={9} help={kmLalu === null ? undefined : `Catatan terakhir ${angka(kmLalu)}.`} nilai={f.km} onUbah={(x) => ada({ km: x })} />
                {tahan && <MessageStrip tone="warn" title="Kendaraan akan ditahan.">{rusak.filter((c) => c.wajib).map((c) => c.nama).join(", ")} tidak baik, jadi kendaraan ini belum boleh berangkat.</MessageStrip>}
            </> : <>
                <Isian><Tanggal label="Tanggal" sampai={hariIni} nilai={f.tanggal} onUbah={(tanggal) => ada({ tanggal })} /><Tulis label="Kilometer di dasbor" wajib={jenis === "bbm"} mode="numeric" maks={9} help={kmLalu === null ? undefined : `Catatan terakhir ${angka(kmLalu)}.`} nilai={f.km} onUbah={(x) => ada({ km: x })} /></Isian>
                {jenis === "bbm" && <Isian><Tulis label="Liter" mode="decimal" maks={8} help="Misalnya 40,5." nilai={f.liter} onUbah={(x) => ada({ liter: x })} /><Tulis label="Harga per liter" mode="decimal" maks={10} nilai={f.harga} onUbah={(x) => ada({ harga: x })} /></Isian>}
                {jenis === "biaya" && <Pilih label="Jenis biaya" isi={JENIS_BIAYA.map((x) => [x, x] as const)} nilai={f.biaya} onUbah={(biaya) => ada({ biaya })} />}
                <Uang label={jenis === "kejadian" ? "Perkiraan biaya" : "Jumlah bayar"} wajib={jenis !== "kejadian"} help={jenis === "bbm" && hitung ? `Liter dikali harganya ${uang(hitung)}.` : undefined} nilai={f.nilai} onUbah={(x) => ada({ nilai: x })} />
                {jenis !== "kejadian" && <Tulis label="Nomor nota" maks={60} help="Tidak bernomor? Tulis tempat dan jamnya." nilai={f.notaNo} onUbah={(notaNo) => ada({ notaNo })} />}
                <IsianPanjang label={jenis === "kejadian" ? "Kronologi" : "Catatan"} required={jenis === "kejadian" || f.biaya === "Lainnya"} baris={jenis === "kejadian" ? 4 : 2} maks={1500} help={jenis === "kejadian" ? "Di mana, kapan, siapa yang terlibat, dan apa yang terjadi." : undefined} nilai={f.ket} onUbah={(ket) => ada({ ket })} />
                {jenis !== "kejadian" && bolehGanti && <label className="fi-check"><input type="checkbox" checked={f.sendiri} onChange={(e) => ada({ sendiri: e.target.checked })} /> Saya bayar dengan uang sendiri, minta diganti</label>}
                <IsianFoto label={jenis === "kejadian" ? "Foto" : "Foto nota"} wajib={f.sendiri} berkas={foto} onUbah={setFoto} />
            </>}
        </DialogIsian>
    );
}
