/*
 * Tujuan: Pemesanan ruangan atau barang bersama (owner Q536, Q537) dan pemeriksaan tempat (Q543) yang dipakai petugas umum dan karyawan. Bedanya hanya alamat kirim dan pilihan pemakainya.
 * Caller: ./Ruang, ../saya/Ruang. Dependensi: `kirim` dari pemanggil, lib/umum/tempat-aturan. Main Functions: FormPesan, SatuPesan, TutupPesan, SatuCek, FormIsiCek. Side Effects: HTTP lewat `kirim`.
 */
"use client";

import { useState, type ReactNode } from "react";
import { DialogIsian, Isian } from "@/app/(dashboard)/gudang/bersama";
import { beda } from "@/app/(dashboard)/gaji/bersama";
import { Catatan, Pilih, Tanggal, Tulis, uuid, type Kirim } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { geser } from "@/lib/hr/aturan";
import { hariIniWita, tanggalWita, waktuWita } from "@/lib/tampil";
import { STATUS_RUSAK, type StatusRusak } from "@/lib/umum/aturan";
import type { isiTempat } from "@/lib/umum/tempat";
import { PESAN_DEPAN } from "@/lib/umum/tempat-aturan";
import { Foto, IsianFoto, angka } from "./bersama";

type Isi = Awaited<ReturnType<typeof isiTempat>>;
export type Pesanan = Isi["pesanan"][number];
export type Cek = Isi["cek"][number];
type Alat = Bentuk & { kirim: Kirim; hariIni: string };
/** "28/12/2026 09.00 sampai 11.00 WITA"; beda hari = keduanya bertanggal. */
export const waktuPesan = (p: { mulai: string; selesai: string }) => { const a = waktuWita(p.mulai), b = waktuWita(p.selesai); return `${a} sampai ${a.slice(0, 10) === b.slice(0, 10) ? b.slice(11) : b} WITA`; };
const gabung = (tanggal: string, jam: string) => (tanggal && jam ? `${tanggal}T${jam}:00+08:00` : "");
/** `karyawan` diisi = petugas memesankan orang lain. Barang bisa dibawa beberapa hari; ruangan dalam satu hari. */
export function FormPesan({ pilih, pesanan, karyawan, hariIni, kirim, jaga, onTutup, onJadi }: Alat & { pilih: Isi["pilih"]; pesanan: readonly Pesanan[]; karyawan?: readonly { id: string; nama: string }[] }) {
    const [id] = useState(uuid), [semula] = useState({ apa: "", tanggal: hariIni, mulai: "", sampai: hariIni, selesai: "", keperluan: "", karyawanId: "" }), [f, setF] = useState(semula), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), [jenis, benda] = f.apa.split(":"), ruang = jenis === "ruang";
    const a = gabung(f.tanggal, f.mulai), b = gabung(ruang ? f.tanggal : f.sampai, f.selesai), ambil = pesanan.filter((p) => benda && (p.ruangId === benda || p.asetId === benda)), bentrok = a && b ? ambil.find((p) => new Date(p.mulai) < new Date(b) && new Date(p.selesai) > new Date(a)) : undefined, dekat = ambil.filter((p) => hariIniWita(new Date(p.mulai)) <= (ruang ? f.tanggal : f.sampai) && hariIniWita(new Date(p.selesai)) >= f.tanggal);
    const nama = pilih.ruang.find((x) => x.id === benda)?.nama ?? pilih.aset.find((x) => x.id === benda)?.nama ?? "", tahan = pilih.aset.find((x) => x.id === benda)?.halangan;
    const kurang = !benda ? "Pilih yang dipesan" : tahan ? "Sedang tidak bisa dipakai" : karyawan && !f.karyawanId ? "Pilih pemakainya" : !a || !b ? "Isi waktunya" : b <= a ? "Waktu selesai harus sesudah waktu mulai" : bentrok ? "Waktunya sudah dipesan orang lain" : !f.keperluan.trim() ? "Isi keperluannya" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title="Pesan ruangan atau barang" confirmLabel="Pesan" confirmDisabled={kurang} onConfirm={async () => { await kirim("pesan", { id, ruangId: ruang ? benda : null, asetId: ruang ? null : benda, mulai: a, selesai: b, keperluan: f.keperluan, ...(karyawan ? { karyawanId: f.karyawanId } : {}) }); onJadi(`${nama} dipesan ${waktuPesan({ mulai: a, selesai: b })}.`); }}>
            <FormField label="Yang dipesan" required help={tahan ?? undefined}>{(x) => <select {...x} className="fi-input" value={f.apa} onChange={(e) => ada({ apa: e.target.value })}><option value="">Pilih</option>{pilih.ruang.length > 0 && <optgroup label="Ruangan">{pilih.ruang.map((r) => <option key={r.id} value={`ruang:${r.id}`}>{r.nama}{r.kapasitas ? `, ${angka(r.kapasitas)} orang` : ""}</option>)}</optgroup>}{pilih.aset.length > 0 && <optgroup label="Barang dan kendaraan">{pilih.aset.map((r) => <option key={r.id} value={`aset:${r.id}`}>{r.nama}{r.halangan ? ", belum bisa dipakai" : ""}</option>)}</optgroup>}</select>}</FormField>
            {karyawan && <Pilih label="Dipakai oleh" isi={karyawan.map((k) => [k.id, k.nama] as const)} nilai={f.karyawanId} onUbah={(karyawanId) => ada({ karyawanId })} />}
            {ruang || !benda ? <><Tanggal label="Tanggal" dari={hariIni} sampai={geser(hariIni, PESAN_DEPAN)} nilai={f.tanggal} onUbah={(tanggal) => ada({ tanggal, sampai: f.sampai < tanggal ? tanggal : f.sampai })} /><Isian><Tulis label="Mulai" tipe="time" nilai={f.mulai} onUbah={(mulai) => ada({ mulai })} /><Tulis label="Selesai" tipe="time" nilai={f.selesai} onUbah={(selesai) => ada({ selesai })} /></Isian></>
                : <><Isian><Tanggal label="Diambil tanggal" dari={hariIni} sampai={geser(hariIni, PESAN_DEPAN)} nilai={f.tanggal} onUbah={(tanggal) => ada({ tanggal, sampai: f.sampai < tanggal ? tanggal : f.sampai })} /><Tulis label="Jam diambil" tipe="time" nilai={f.mulai} onUbah={(mulai) => ada({ mulai })} /></Isian><Isian><Tanggal label="Dikembalikan tanggal" dari={f.tanggal} nilai={f.sampai} onUbah={(sampai) => ada({ sampai })} /><Tulis label="Jam dikembalikan" tipe="time" nilai={f.selesai} onUbah={(selesai) => ada({ selesai })} /></Isian></>}
            {dekat.length > 0 && <div className="fi-small"><b>Sudah dipesan</b><ul className="fi-titik">{dekat.map((p) => <li key={p.id}>{waktuPesan(p)}, {p.siapa}</li>)}</ul></div>}
            <Tulis label="Keperluan" maks={200} nilai={f.keperluan} onUbah={(keperluan) => ada({ keperluan })} />
        </DialogIsian>
    );
}
/** `atur` = milik sendiri, atau petugas umum. */
export function SatuPesan({ p, atur, onTutup }: { p: Pesanan; atur: boolean; onTutup: (status: "batal" | "kembali") => void }) {
    const barang = p.asetId !== null, mulai = p.mulaiSudah;
    return (
        <Baris judul={p.apa} ket={`${waktuPesan(p)}, ${p.siapa}`} lencana={p.lewat ? <StatusBadge tone="neg">Belum dikembalikan</StatusBadge> : p.antar ? <StatusBadge tone="warn">Juga dijadwalkan mengantar barang</StatusBadge> : mulai ? <StatusBadge tone="info">Sedang dipakai</StatusBadge> : undefined}>
            {p.keperluan && <Catatan>{p.keperluan}</Catatan>}
            {atur && <span className="fi-btnrow fi-btnrow--teks">{mulai ? <Button aria-label={`${barang ? "Sudah dikembalikan" : "Selesai dipakai"}: ${p.apa}`} onClick={() => onTutup("kembali")}>{barang ? "Sudah dikembalikan" : "Selesai dipakai"}</Button> : null}{!(mulai && barang) && <Button variant="tertiary" aria-label={`Batalkan ${p.apa}`} onClick={() => onTutup("batal")}>Batalkan</Button>}</span>}
        </Baris>
    );
}
export function TutupPesan({ p, status, kirim, jaga, onTutup, onJadi }: Bentuk & { p: Pesanan; status: "batal" | "kembali"; kirim: Kirim }) {
    const [ket, setKet] = useState(""), batal = status === "batal", perlu = batal && !p.milik;
    return <DialogIsian jaga={jaga} terisi={ket !== ""} open onClose={onTutup} title={batal ? `Batalkan pesanan ${p.apa}?` : p.asetId ? `${p.apa} sudah dikembalikan?` : `Selesai memakai ${p.apa}?`} description={batal ? waktuPesan(p) : "Sesudah ini bisa langsung dipesan orang lain."} cancelLabel="Kembali" tone={batal ? "negative" : "primary"} confirmLabel={batal ? "Batalkan pesanan" : p.asetId ? "Sudah dikembalikan" : "Selesai"} confirmDisabled={perlu && !ket.trim() ? "Tulis alasannya, supaya pemesannya tahu" : undefined} onConfirm={async () => { await kirim("tutupPesan", { id: p.id, status, ket }); onJadi(batal ? `Pesanan ${p.apa} dibatalkan.` : `${p.apa} sudah bisa dipesan lagi.`); }}><IsianPanjang label={batal ? "Alasan" : "Catatan keadaannya"} required={perlu} maks={300} nilai={ket} onUbah={setKet} /></DialogIsian>;
}

const tiap = (n: number) => (n === 1 ? "setiap hari" : n === 7 ? "seminggu sekali" : n === 30 ? "sebulan sekali" : `${angka(n)} hari sekali`);
export function SatuCek({ c, hariIni, onIsi, children }: { c: Cek; hariIni: string; onIsi?: () => void; children?: ReactNode }) {
    const t = c.terakhir, buruk = t?.hasil.filter((h) => !h.baik) ?? [], jatuh = c.tanggal <= hariIni;
    return (
        <Baris judul={c.nama} ket={[c.lokasi, `diperiksa ${tiap(c.tiap)}`, c.pic ?? "belum ada penanggung jawabnya"].join(", ")} lencana={!c.aktif ? <StatusBadge tone="neu">Tidak dipakai</StatusBadge> : c.telat ? <StatusBadge tone="neg">{`Terlambat ${angka(c.telat)} hari`}</StatusBadge> : jatuh ? <StatusBadge tone="warn">Diperiksa hari ini</StatusBadge> : <StatusBadge tone="neu">{`Berikutnya ${tanggalWita(c.tanggal)}`}</StatusBadge>}>
            <Catatan>{!t ? "Belum pernah diperiksa." : `Terakhir ${tanggalWita(t.tanggal)} oleh ${t.oleh}: ${buruk.length ? `${buruk.map((h) => `${h.nama} (${h.ket})`).join(", ")}.` : "semuanya baik."}${t.rusak ? ` Laporan ${t.rusak}, ${STATUS_RUSAK[t.statusRusak as StatusRusak].toLowerCase()}.` : ""}`}</Catatan>
            <span className="fi-btnrow fi-btnrow--teks">{onIsi && c.aktif && <Button variant={jatuh ? "primary" : "secondary"} aria-label={`Isi pemeriksaan ${c.nama}`} onClick={onIsi}>Isi pemeriksaan</Button>}{t && <Foto id={t.fotoId} untuk={c.nama} />}{children}</span>
        </Baris>
    );
}
type Hasil = { baik: boolean | null; ket: string };
/** Yang bermasalah menjadi laporan rusak sendiri; laporan yang masih terbuka tidak dibuat dua kali. */
export function FormIsiCek({ c, kirim, jaga, onTutup, onJadi }: Omit<Alat, "hariIni"> & { c: Cek }) {
    const [id] = useState(uuid), [semula] = useState(() => c.butir.map((): Hasil => ({ baik: null, ket: "" }))), [hasil, setHasil] = useState(semula), [bahaya, setBahaya] = useState(false), [ket, setKet] = useState(""), [foto, setFoto] = useState<File | null>(null), belum = hasil.filter((h) => h.baik === null).length, buruk = hasil.some((h) => h.baik === false), ganti = (i: number, x: Partial<Hasil>) => setHasil(hasil.map((h, n) => (n === i ? { ...h, ...x } : h)));
    return (
        <DialogIsian jaga={jaga} terisi={beda(hasil, semula) || ket !== "" || foto !== null} open onClose={onTutup} title={`Periksa ${c.nama}`} description={`${c.lokasi}. Yang bermasalah langsung dilaporkan ke petugas umum.`} confirmLabel="Simpan hasil" confirmDisabled={belum ? `${belum} hal belum diperiksa` : hasil.some((h) => h.baik === false && !h.ket.trim()) ? "Tulis masalah tiap hal yang tidak baik" : undefined}
            onConfirm={async () => { const r = await kirim("isiCek", { id, cekId: c.id, hasil: c.butir.map((b, i) => ({ nama: b.nama, ...hasil[i] })), ket, bahaya: buruk && bahaya }, foto); onJadi(r.nomor ? `Hasilnya tersimpan. Masalahnya dicatat di laporan ${String(r.nomor)}.` : "Hasilnya tersimpan, semuanya baik."); }}>
            {c.butir.map((b, i) => (
                <fieldset key={b.nama} style={{ border: 0, borderTop: "1px solid var(--line)", padding: "10px 0 0", margin: 0, minWidth: 0 }}>
                    <legend className="fi-label" style={{ padding: 0, float: "left", width: "100%" }}>{b.nama}</legend>
                    {b.standar && <div className="fi-small fi-muted" style={{ clear: "both" }}>{b.standar}</div>}
                    <span className="flex flex-wrap gap-x-4" style={{ clear: "both" }}>{([[true, "Baik"], [false, "Bermasalah"]] as const).map(([v, n]) => <label key={n} className="fi-check"><input type="radio" name={`tempat-${i}`} aria-label={`${b.nama}: ${n.toLowerCase()}`} checked={hasil[i].baik === v} onChange={() => ganti(i, { baik: v })} /> {n}</label>)}</span>
                    {hasil[i].baik === false && <Tulis label={`Masalah pada ${b.nama.toLowerCase()}`} maks={200} nilai={hasil[i].ket} onUbah={(x) => ganti(i, { ket: x })} />}
                </fieldset>))}
            {buruk && <label className="fi-check"><input type="checkbox" checked={bahaya} onChange={(e) => setBahaya(e.target.checked)} /> Berbahaya bagi orang</label>}
            <IsianFoto berkas={foto} onUbah={setFoto} /><IsianPanjang label="Catatan" maks={600} nilai={ket} onUbah={setKet} />
        </DialogIsian>
    );
}
