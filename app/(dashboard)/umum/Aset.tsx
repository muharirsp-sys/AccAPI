/*
 * Tujuan: Daftar aset (owner Q497-Q507): di mana, siapa yang memegang, dan keadaannya; mendaftarkan aset, mencetak label, dan mencatat serah terima.
 * Caller: ./Umum, ./RinciAset (FormAset, FormSerah). Dependensi: GET ?bagian=aset|pilihan, POST aset|serahkan /api/umum, GET /api/umum/label. Main Functions: Aset (default), FormAset, FormSerah. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian } from "@/app/(dashboard)/gudang/bersama";
import { Uang, angkaUang, beda } from "@/app/(dashboard)/gaji/bersama";
import { Pilih, Tanggal, Tulis, daftarIsi, uuid } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { BarisPonsel } from "@/app/(dashboard)/pengiriman/bersama";
import { Tunggu, keIsian, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, ResponsiveTable, StatusBadge } from "@/components/fiori/core";
import { FilterBar, FormField } from "@/components/fiori/interactive";
import { tanggalWita } from "@/lib/tampil";
import { KELOMPOK_ASET, KELOMPOK_PEGANG, KONDISI, MILIK, type KelompokAset, type Kondisi, type Milik } from "@/lib/umum/aturan";
import { IsianFoto, LencanaKondisi, angka, kmIsian, tindak, usePilihan, useUmum, type Dasar, type IsiAset, type IsiPilihan, type IsiRinciAset } from "./bersama";

type A = IsiAset["rows"][number];
const KEADAAN = { pakai: "Dipegang karyawan", petugas: "Ada di petugas umum", menunggu: "Menunggu diterima", rusak: "Rusak atau diperbaiki", nganggur: "Tidak dipakai 30 hari lebih", keluar: "Pemegangnya sudah keluar", lepas: "Hilang atau sudah dilepas" } as const;
type Keadaan = keyof typeof KEADAAN;
const habis = (a: A) => a.kondisi === "hilang" || a.kondisi === "dilepas";
const masuk = (a: A, k: Keadaan) => (k === "lepas" ? habis(a) : !habis(a) && (k === "pakai" ? a.pemegangId !== null : k === "petugas" ? a.pemegangId === null && !a.menunggu && !a.induk && KELOMPOK_PEGANG.includes(a.kelompok) : k === "menunggu" ? a.menunggu !== null : k === "rusak" ? a.kondisi === "rusak" || a.rusak !== null : k === "nganggur" ? a.menganggur > 0 : a.keluar));
const dimana = (a: A) => (a.menunggu ? `Menunggu diterima ${a.menunggu}` : a.pemegang || (a.induk ? `Terpasang di ${a.induk}` : a.lokasi || "Tempat belum diisi"));
const perhatian = (a: A) => (a.keluar ? "Pemegangnya sudah keluar" : a.lepas ? "Sedang diajukan untuk dilepas" : a.rusak ? `Dilaporkan rusak (${a.rusak})` : a.halangan ?? (a.menganggur ? `Tidak dipakai ${angka(a.menganggur)} hari` : ""));
export default function Aset({ kabar, jaga, buka }: Dasar) {
    const [load, ulang] = useUmum<IsiAset>({ bagian: "aset" }), d = load.data, [cari, setCari] = useState(""), [keadaan, setKeadaan] = useState<Keadaan | "">(""), [kelompok, setKelompok] = useState<KelompokAset | "">(""), [baru, setBaru] = useState(false), [pilih, setPilih] = useState<ReadonlySet<string>>(new Set()), q = cari.trim().toUpperCase();
    const rows = (d?.rows ?? []).filter((a) => (keadaan ? masuk(a, keadaan) : !habis(a)) && (!kelompok || a.kelompok === kelompok) && (!q || [a.kode, a.nama, a.merek, a.seri, a.pemegang, a.lokasi, a.plat ?? ""].some((x) => x.toUpperCase().includes(q)))), { tampil, lagi } = useSebagian(rows, `${q}|${keadaan}|${kelompok}`);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Aset" />;
    const reset = () => { setCari(""); setKeadaan(""); setKelompok(""); }, tambah = d.hak.kelola ? <Button onClick={() => setBaru(true)}>Daftarkan aset</Button> : undefined, lihat = (a: { id: string }) => buka({ bagian: "aset", id: a.id }), kodePilih = d.rows.filter((a) => pilih.has(a.id)).map((a) => a.kode);
    const lencana = (a: A) => (a.kondisi === "baik" ? null : <LencanaKondisi s={a.kondisi} />);
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Aset" />
            <FilterBar title="Aset" activeCount={Number(keadaan !== "") + Number(kelompok !== "")} onReset={reset} actions={tambah}
                search={<FormField label="Cari">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" placeholder="Kode, nama, nomor seri, atau pemegang" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField>}
                fields={<><Pilih label="Keadaan" wajib={false} kosong="Semua yang masih ada" isi={daftarIsi(KEADAAN)} nilai={keadaan} onUbah={(x) => setKeadaan(x as Keadaan | "")} /><Pilih label="Kelompok" wajib={false} kosong="Semua kelompok" isi={daftarIsi(KELOMPOK_ASET)} nilai={kelompok} onUbah={(x) => setKelompok(x as KelompokAset | "")} /></>}
                chips={[...(keadaan ? [{ label: KEADAAN[keadaan], onRemove: () => setKeadaan("") }] : []), ...(kelompok ? [{ label: KELOMPOK_ASET[kelompok], onRemove: () => setKelompok("") }] : [])]} />
            <ResponsiveTable title={pilih.size ? `${angka(pilih.size)} dipilih` : "Daftar aset"} count={rows.length} rows={tampil} rowKey={(a) => a.id} rowLabel={(a) => `Pilih ${a.kode}`} {...(d.hak.kelola && d.rows.length ? { selected: pilih, onSelectedChange: setPilih } : {})}
                actions={kodePilih.length > 240 ? <span className="fi-small fi-muted">Paling banyak 240 label sekali cetak</span> : kodePilih.length ? <a className="fi-btn fi-btn--secondary" href={`/api/umum/label?kode=${kodePilih.join(",")}`} target="_blank" rel="noreferrer">Cetak label ({angka(kodePilih.length)})</a> : undefined}
                empty={d.rows.length ? { title: "Tidak ada yang cocok", message: "Ubah kata yang dicari atau hapus filternya.", action: <Button onClick={reset}>Hapus filter</Button> } : { title: "Belum ada aset yang terdaftar", message: "Mulai dari barang yang dipegang karyawan: laptop, ponsel, dan kendaraan.", action: tambah }}
                columns={[
                    { key: "nama", header: "Aset", cell: (a) => <><a href={`/umum?bagian=aset&id=${a.id}`} onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); lihat(a); }}>{a.nama}</a><div className="fi-small fi-muted">{[a.kode, a.plat, a.merek, a.seri && `seri ${a.seri}`].filter(Boolean).join(", ")}</div></> },
                    { key: "kelompok", header: "Kelompok", secondary: true, cell: (a) => <>{KELOMPOK_ASET[a.kelompok]}{a.milik !== "sendiri" && <div className="fi-small fi-muted">{MILIK[a.milik]}</div>}</> },
                    { key: "dimana", header: "Pemegang atau tempat", cell: (a) => <>{dimana(a)}{a.pemegang && a.lokasi && <div className="fi-small fi-muted">{a.lokasi}</div>}{a.kembali && <div className="fi-small fi-muted">Dikembalikan {tanggalWita(a.kembali)}</div>}</> },
                    { key: "keadaan", header: "Keadaan", cell: (a) => <>{lencana(a) ?? <span className="fi-muted">Baik</span>}{perhatian(a) && <div className="fi-small fi-muted">{perhatian(a)}</div>}</> },
                ]}
                mobileItem={(a) => <BarisPonsel nama={a.nama} title={dimana(a)} meta={[a.kode, a.plat, perhatian(a)].filter(Boolean).join(". ")} badge={lencana(a) ?? (a.keluar ? <StatusBadge tone="warn">Harus dikembalikan</StatusBadge> : undefined)} href={`/umum?bagian=aset&id=${a.id}`} onClick={() => lihat(a)} pilih={d.hak.kelola ? { label: `Pilih ${a.kode}`, set: pilih, kunci: a.id, ganti: setPilih } : undefined} />} />
            {lagi}
            {baru && <FormAset jaga={jaga} hariIni={d.hariIni} onTutup={() => setBaru(false)} onJadi={(t, id) => { setBaru(false); jaga.isian(false); if (id) buka({ bagian: "aset", id }); kabar(t); }} />}
        </div>
    );
}

type Rinci = IsiRinciAset["aset"];
const kosongAtauUang = (s: string) => (s.trim() ? angkaUang(s) : null);
export function FormAset({ a, hariIni, jaga, onTutup, onJadi }: Omit<Bentuk, "onJadi"> & { a?: Rinci; hariIni: string; onJadi: (teks: string, id?: string) => void }) {
    const [load, ulang] = usePilihan(), p = load.data, [id] = useState(() => a?.id ?? uuid()), [foto, setFoto] = useState<File | null>(null);
    const [semula] = useState({ nama: a?.nama ?? "", kelompok: a?.kelompok ?? "" as KelompokAset | "", merek: a?.merek ?? "", seri: a?.seri ?? "", milik: a?.milik ?? "sendiri" as Milik, pemilik: a?.pemilik ?? "", lokasi: a?.lokasi ?? "", kondisi: a?.kondisi ?? "baik" as Kondisi, kelengkapan: a?.kelengkapan ?? "", perolehan: a?.perolehan ?? "", harga: a?.harga == null ? "" : keIsian(a.harga), pemasok: a?.pemasok ?? "", fakturNo: a?.fakturNo ?? "", asetAccurate: a?.asetAccurate ?? "", garansiSampai: a?.garansiSampai ?? "", ket: a?.ket ?? "", kendaraan: a?.kendaraanId ? String(a.kendaraanId) : "" });
    const [f, setF] = useState(semula), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), mobil = f.kelompok === "kendaraan", harga = kosongAtauUang(f.harga), kunci = a?.kelompok === "kendaraan" || a?.kelompok === "ban";
    const kurang = !f.nama.trim() ? "Isi nama asetnya" : !f.kelompok ? "Pilih kelompoknya" : mobil && !f.kendaraan ? "Pilih kendaraannya" : f.milik !== "sendiri" && !f.pemilik.trim() ? "Isi siapa pemiliknya" : f.harga.trim() && harga === null ? "Harga harus angka" : f.perolehan > hariIni ? "Tanggal diperoleh tidak boleh sesudah hari ini" : a && !beda(f, semula) && !foto ? "Belum ada yang diubah" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula) || foto !== null} open onClose={onTutup} title={a ? `Ubah ${a.kode}` : "Daftarkan aset"} description={a ? undefined : "Nomor asetnya dibuat sendiri sesudah disimpan."} confirmLabel="Simpan" confirmDisabled={kurang} onConfirm={async () => {
            const { kendaraan, ...isi } = f; await tindak("aset", { ...isi, id, baru: !a, versi: a?.versi ?? "", harga, kendaraanId: mobil ? Number(kendaraan) : null }, foto); onJadi(`${f.nama.trim()} tersimpan.`, id);
        }}>
            <Isian><Tulis label="Nama aset" maks={100} help="Misalnya Laptop admin penjualan." nilai={f.nama} onUbah={(nama) => ada({ nama })} /><Pilih label="Kelompok" isi={daftarIsi(KELOMPOK_ASET).filter(([k]) => !kunci || k === a!.kelompok)} nilai={f.kelompok} onUbah={(x) => ada({ kelompok: x as KelompokAset })} /></Isian>
            {mobil && (p ? <Pilih label="Kendaraan di menu Pengiriman" help="Belum ada di sini? Tambahkan dulu di Pengiriman." isi={p.kendaraan.filter((k) => !k.kode || k.kode === a?.kode).map((k) => [String(k.id), `${k.plat}${k.jenis ? `, ${k.jenis}` : ""}`] as const)} nilai={f.kendaraan} onUbah={(kendaraan) => ada({ kendaraan })} /> : <Tunggu load={load} ulang={ulang} label="Daftar kendaraan" />)}
            <Isian><Tulis label="Merek dan tipe" wajib={false} nilai={f.merek} onUbah={(merek) => ada({ merek })} /><Tulis label="Nomor seri" wajib={false} help={mobil ? "Nomor rangka atau mesin." : undefined} nilai={f.seri} onUbah={(seri) => ada({ seri })} /></Isian>
            <Isian><Pilih label="Pemilik" kosong="" isi={daftarIsi(MILIK)} nilai={f.milik} onUbah={(x) => ada({ milik: x as Milik })} />{f.milik !== "sendiri" && <Tulis label="Nama pemiliknya" maks={100} nilai={f.pemilik} onUbah={(pemilik) => ada({ pemilik })} />}</Isian>
            <Isian><Lokasi pilihan={p} nilai={f.lokasi} onUbah={(lokasi) => ada({ lokasi })} />{!(a && (a.kondisi === "hilang" || a.kondisi === "dilepas")) && <Pilih label="Kondisi" kosong="" isi={KONDISI_PAKAI} nilai={f.kondisi} onUbah={(x) => ada({ kondisi: x as Kondisi })} />}</Isian>
            <Tulis label="Kelengkapan" wajib={false} maks={300} help="Misalnya pengisi daya, tas, atau kunci cadangan." nilai={f.kelengkapan} onUbah={(kelengkapan) => ada({ kelengkapan })} />
            <Isian><Tanggal label="Tanggal diperoleh" wajib={false} sampai={hariIni} nilai={f.perolehan} onUbah={(perolehan) => ada({ perolehan })} /><Uang label="Harga beli" wajib={false} nilai={f.harga} onUbah={(x) => ada({ harga: x })} /></Isian>
            <Isian><Tulis label="Dibeli dari" wajib={false} maks={100} nilai={f.pemasok} onUbah={(pemasok) => ada({ pemasok })} /><Tulis label="Nomor faktur" wajib={false} maks={60} nilai={f.fakturNo} onUbah={(fakturNo) => ada({ fakturNo })} /></Isian>
            <Isian><Tulis label="Nomor aset di Accurate" wajib={false} maks={60} help="Bila sudah dicatat sebagai aset tetap di Accurate." nilai={f.asetAccurate} onUbah={(asetAccurate) => ada({ asetAccurate })} /><Tanggal label="Garansi sampai" wajib={false} nilai={f.garansiSampai} onUbah={(garansiSampai) => ada({ garansiSampai })} /></Isian>
            <IsianPanjang label="Catatan" maks={500} nilai={f.ket} onUbah={(ket) => ada({ ket })} />
            <IsianFoto label={a?.fotoId ? "Ganti foto" : "Foto aset"} berkas={foto} onUbah={setFoto} />
        </DialogIsian>
    );
}
export const KONDISI_PAKAI = daftarIsi(KONDISI).filter(([k]) => k === "baik" || k === "kurang" || k === "rusak");
/** Tempat yang pernah dipakai muncul sebagai saran, supaya satu tempat tidak ditulis dua cara. */
export const Lokasi = ({ pilihan, nilai, onUbah, wajib = false, label = "Tempat" }: { pilihan: IsiPilihan | undefined; nilai: string; onUbah: (v: string) => void; wajib?: boolean; label?: string }) => <FormField label={label} required={wajib}>{(x) => <><input {...x} list="umum-lokasi" autoComplete="off" className="fi-input" maxLength={60} value={nilai} onChange={(e) => onUbah(e.target.value)} /><datalist id="umum-lokasi">{(pilihan?.lokasi ?? []).map((l) => <option key={l} value={l} />)}</datalist></>}</FormField>;

/** Serah terima ke karyawan (menunggu ia menekan Terima) atau kembali ke petugas umum (langsung tercatat). */
export function FormSerah({ a, pemegang, km: kmAkhir, hariIni, jaga, onTutup, onJadi }: Bentuk & { a: Rinci; pemegang: { id: string; nama: string } | null; km: number | null; hariIni: string }) {
    const [load, ulang] = usePilihan(), p = load.data, [id] = useState(uuid), [semula] = useState({ ke: "", balik: pemegang !== null, kondisi: (a.kondisi === "kurang" || a.kondisi === "rusak" ? a.kondisi : "baik") as Kondisi, kelengkapan: a.kelengkapan, lokasi: a.lokasi, km: "", bbm: "", kembali: "", ket: "" }), [f, setF] = useState(semula), [foto, setFoto] = useState<File | null>(null), ada = (x: Partial<typeof f>) => setF({ ...f, ...x });
    const mobil = a.kelompok === "kendaraan", km = kmIsian(f.km), kurang = !f.balik && !f.ke ? "Pilih penerimanya" : !f.balik && f.kondisi === "rusak" ? "Barang rusak tidak diserahkan untuk dipakai" : mobil && km === null ? "Isi kilometernya" : f.kembali && f.kembali < hariIni ? "Tanggal kembali paling cepat hari ini" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula) || foto !== null} open onClose={onTutup} title={`Serah terima ${a.kode} ${a.nama}`} description={f.balik ? `Dikembalikan ${pemegang!.nama} ke petugas umum. Periksa barangnya sebelum menyimpan.` : "Barangnya berpindah tangan sesudah penerimanya menekan Terima di Halaman Saya."} confirmLabel={f.balik ? "Catat sudah kembali" : "Serahkan"} confirmDisabled={kurang}
            onConfirm={async () => { await tindak("serahkan", { id, asetId: a.id, keId: f.balik ? null : f.ke, kondisi: f.kondisi, kelengkapan: f.kelengkapan, lokasi: f.lokasi, km: mobil ? km : null, bbm: mobil ? f.bbm : "", kembali: f.balik ? null : f.kembali || null, ket: f.ket }, foto); onJadi(f.balik ? `${a.kode} sudah kembali ke petugas umum.` : `${a.kode} menunggu penerimanya menekan Terima.`); }}>
            {pemegang && <fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend className="fi-label" style={{ padding: 0 }}>Yang terjadi</legend><span className="flex flex-wrap gap-x-4">{([[true, "Dikembalikan ke petugas umum"], [false, "Pindah ke karyawan lain"]] as const).map(([v, n]) => <label key={n} className="fi-check"><input type="radio" name="arah-serah" checked={f.balik === v} onChange={() => ada({ balik: v })} /> {n}</label>)}</span></fieldset>}
            {!f.balik && (p ? <Pilih label="Penerima" help="Yang belum punya akun aplikasi tidak bisa menekan Terima." isi={p.karyawan.filter((k) => k.akun && k.id !== pemegang?.id).map((k) => [k.id, k.nama] as const)} nilai={f.ke} onUbah={(ke) => ada({ ke })} /> : <Tunggu load={load} ulang={ulang} label="Daftar karyawan" />)}
            <Isian><Pilih label="Kondisi sekarang" kosong="" isi={KONDISI_PAKAI} nilai={f.kondisi} onUbah={(x) => ada({ kondisi: x as Kondisi })} /><Lokasi pilihan={p} nilai={f.lokasi} onUbah={(lokasi) => ada({ lokasi })} /></Isian>
            {mobil && <Isian><Tulis label="Kilometer di dasbor" mode="numeric" maks={9} help={kmAkhir === null ? undefined : `Catatan terakhir ${angka(kmAkhir)}.`} nilai={f.km} onUbah={(x) => ada({ km: x })} /><Tulis label="Isi BBM" wajib={false} maks={40} help="Misalnya setengah tangki." nilai={f.bbm} onUbah={(bbm) => ada({ bbm })} /></Isian>}
            <Tulis label="Kelengkapan yang ikut" wajib={false} maks={300} nilai={f.kelengkapan} onUbah={(kelengkapan) => ada({ kelengkapan })} />
            {!f.balik && <Tanggal label="Dipinjam sampai" wajib={false} dari={hariIni} help="Kosong berarti dipegang seterusnya." nilai={f.kembali} onUbah={(kembali) => ada({ kembali })} />}
            <IsianPanjang label="Catatan" maks={300} nilai={f.ket} onUbah={(ket) => ada({ ket })} />
            <IsianFoto label="Foto keadaan barang" berkas={foto} onUbah={setFoto} />
        </DialogIsian>
    );
}
