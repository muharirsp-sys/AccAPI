/*
 * Tujuan: Daftar gajian tiap bulan beserta keadaannya (owner Q374, Q380), dan membuka gaji bulan baru dengan rentang absensi serta lemburnya.
 * Caller: ./Gaji, ./Periode (FormPeriode). Dependensi: GET ?bagian=periode, POST periode /api/gaji. Main Functions: Gajian (default), FormPeriode. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian } from "@/app/(dashboard)/gudang/bersama";
import { Tanggal, Tulis, uuid } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { angka, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, ListItem, MessageStrip, ResponsiveTable, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import type { isiDaftar } from "@/lib/gaji/lihat";
import { geser } from "@/lib/hr/aturan";
import { tanggalWita } from "@/lib/tampil";
import { beda, tindak, useGaji, type Bentuk, type Dasar, type Umum } from "./bersama";

type Isi = Awaited<ReturnType<typeof isiDaftar>> & Umum;
type Satu = Isi["periode"][number];
export type PeriodeIsi = Pick<Satu, "id" | "bulan" | "absenDari" | "absenSampai" | "lemburDari" | "lemburSampai" | "bayar" | "catatan">;
const keadaan = (p: Satu) => <StatusBadge tone={p.status === "Terbayar" ? "pos" : p.per.gagal ? "neg" : p.orang ? "info" : "neu"}>{p.status}</StatusBadge>, rentang = (p: Satu) => `${tanggalWita(p.absenDari)} sampai ${tanggalWita(p.absenSampai)}`;
export default function Gajian({ kabar, jaga, buka }: Dasar) {
    const [load, ulang] = useGaji<Isi>({ bagian: "periode" }), d = load.data, [baru, setBaru] = useState(false);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Gajian" />;
    const tambah = d.hak.kelola ? <Button variant="primary" onClick={() => setBaru(true)}>Buka gaji bulan baru</Button> : undefined, lihat = (p: Satu) => buka({ bagian: "gajian", id: p.id }), alamat = (p: Satu) => `/gaji?bagian=gajian&id=${p.id}`;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Gajian" />
            {!d.adaSama && d.periode.length > 0 && <MessageStrip tone="warn" title="Masih dibandingkan.">Hitungan aplikasi belum dinyatakan sama dengan hitungan perusahaan, jadi belum ada gaji yang bisa dinyatakan siap dibayarkan.</MessageStrip>}
            <ResponsiveTable title="Gajian" count={d.periode.length} rows={d.periode} rowKey={(p) => p.id} actions={d.periode.length ? tambah : undefined}
                empty={{ title: "Belum ada gajian", message: "Isi dulu komponen dan nilainya, lalu buka gaji satu bulan yang sudah selesai supaya hasilnya bisa dibandingkan.", action: tambah }}
                columns={[
                    { key: "bulan", header: "Bulan", cell: (p) => <a href={alamat(p)} onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); lihat(p); }}>{p.nama}</a> },
                    { key: "absen", header: "Absensi", secondary: true, cell: rentang },
                    { key: "bayar", header: "Tanggal gajian", secondary: true, cell: (p) => tanggalWita(p.bayar) },
                    { key: "orang", header: "Orang", align: "end", cell: (p) => angka(p.orang) },
                    { key: "bersih", header: "Yang diterima", align: "end", cell: (p) => uang(p.bersih) },
                    { key: "status", header: "Keadaan", cell: keadaan },
                ]}
                mobileItem={(p) => <ListItem nama={p.nama} amount={uang(p.bersih)} title={`Absensi ${rentang(p)}`} meta={`${angka(p.orang)} orang`} badge={keadaan(p)} href={alamat(p)} onClick={() => lihat(p)} />} />
            {baru && <FormPeriode sebelum={d.periode[0]} jaga={jaga} onTutup={() => setBaru(false)} onJadi={(teks, id) => { setBaru(false); jaga.isian(false); buka({ bagian: "gajian", id }); kabar(teks); }} />}
        </div>
    );
}
const ujung = (b: string) => new Date(Date.UTC(Number(b.slice(0, 4)), Number(b.slice(5, 7)), 0)).toISOString().slice(0, 10);
const bulanLanjut = (b: string) => { const i = Number(b.slice(0, 4)) * 12 + Number(b.slice(5, 7)); return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`; };
/** Tanggal yang sama sebulan kemudian; akhir bulan tetap akhir bulan. */
const tanggalLanjut = (t: string) => { const b = bulanLanjut(t.slice(0, 7)), akhir = ujung(b), n = `${b}-${t.slice(8)}`; return t === ujung(t.slice(0, 7)) || n > akhir ? akhir : n; };
/** Gaji berikutnya diusulkan menyambung yang terakhir, supaya tidak ada tanggal yang terlewat atau dihitung dua kali. */
const usulan = (p: PeriodeIsi | undefined) => ({ bulan: p ? bulanLanjut(p.bulan) : "", absenDari: p ? geser(p.absenSampai, 1) : "", absenSampai: p ? tanggalLanjut(p.absenSampai) : "", lemburDari: p ? geser(p.lemburSampai, 1) : "", lemburSampai: p ? tanggalLanjut(p.lemburSampai) : "", bayar: p ? tanggalLanjut(p.bayar) : "", catatan: "" });
export function FormPeriode({ lama, sebelum, jaga, onTutup, onJadi }: Omit<Bentuk, "onJadi"> & { lama?: PeriodeIsi; sebelum?: PeriodeIsi; onJadi: (teks: string, id: string) => void }) {
    const [semula] = useState(() => (lama ? { bulan: lama.bulan, absenDari: lama.absenDari, absenSampai: lama.absenSampai, lemburDari: lama.lemburDari, lemburSampai: lama.lemburSampai, bayar: lama.bayar, catatan: lama.catatan } : usulan(sebelum))), [f, setF] = useState(semula), [id] = useState(() => lama?.id ?? uuid()), ada = (x: Partial<typeof f>) => setF({ ...f, ...x });
    // Bulan pertama belum punya acuan: rentangnya diusulkan sebulan penuh begitu bulannya dipilih.
    const pilihBulan = (bulan: string) => ada({ bulan, ...(!lama && !sebelum && bulan ? { absenDari: `${bulan}-01`, absenSampai: ujung(bulan), lemburDari: `${bulan}-01`, lemburSampai: ujung(bulan) } : {}) });
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title={lama ? "Ubah tanggal gajian" : "Buka gaji bulan baru"} description="Tiap hari hanya bisa masuk satu gajian. Lembur boleh memakai rentang yang berbeda dari absensi." confirmLabel={lama ? "Simpan perubahan" : "Buka gajian"}
            confirmDisabled={!f.bulan ? "Pilih bulannya" : !f.absenDari || !f.absenSampai || !f.lemburDari || !f.lemburSampai || !f.bayar ? "Isi semua tanggalnya" : undefined}
            onConfirm={async () => { await tindak("periode", { id, ...f }); onJadi(lama ? "Tanggal gajian tersimpan. Hitung ulang supaya hasilnya mengikuti." : "Gajian sudah dibuka. Lanjutkan dengan mengisi yang diisi tiap bulan, lalu hitung.", id); }}>
            <Isian>
                <FormField label="Gaji bulan" required>{(a) => <input {...a} type="month" className="fi-input" placeholder="2026-12" value={f.bulan} onChange={(e) => pilihBulan(e.target.value)} />}</FormField><Tanggal label="Tanggal gajian" nilai={f.bayar} onUbah={(bayar) => ada({ bayar })} />
                <Tanggal label="Absensi dari" nilai={f.absenDari} onUbah={(absenDari) => ada({ absenDari })} /><Tanggal label="Absensi sampai" dari={f.absenDari || undefined} nilai={f.absenSampai} onUbah={(absenSampai) => ada({ absenSampai })} />
                <Tanggal label="Lembur dari" nilai={f.lemburDari} onUbah={(lemburDari) => ada({ lemburDari })} /><Tanggal label="Lembur sampai" dari={f.lemburDari || undefined} nilai={f.lemburSampai} onUbah={(lemburSampai) => ada({ lemburSampai })} />
            </Isian>
            <Tulis label="Catatan" wajib={false} maks={300} nilai={f.catatan} onUbah={(catatan) => ada({ catatan })} />
        </DialogIsian>
    );
}
