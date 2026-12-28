/*
 * Tujuan: Membagi satu insentif saat salesnya berganti di tengah bulan (owner Q398, Q399): menurut penjualan, hari berjualan, target, atau ditentukan sendiri. Bagiannya dihitung ulang di server; yang tampil di sini adalah hasil hitungan yang sama.
 * Caller: ./Insentif. Dependensi: GET ?bagian=bagi, POST setujuHak /api/gaji. Main Functions: BagiHak (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Pilih, PilihOrang, Tanggal } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { IsianPanjang, angka, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button } from "@/components/fiori/core";
import { CARA_BAGI, type CaraBagi } from "@/lib/gaji/aturan";
import type { BarisHak, pilihanBagi } from "@/lib/gaji/insentif";
import { ALASAN_BELUM, PilihGajian, isiHak, namaHak, type IsiInsentif } from "./Insentif";
import { Uang, angkaUang, tindak, useGaji, type Bentuk } from "./bersama";

type Data = Awaited<ReturnType<typeof pilihanBagi>>;
const HITUNG = ["transaksi", "hari", "target"] as const;
export default function BagiHak({ r, d, jaga, onTutup, onJadi }: Bentuk & { r: BarisHak; d: IsiInsentif }) {
    const sales = r.peran === "sales", semula = { cara: (sales ? "transaksi" : "sendiri") as CaraBagi, ganti: "", orang: {} as Record<number, string>, isi: {} as Record<number, string>, jumlah: 2, periodeId: "", alasan: "" };
    const [f, setF] = useState(semula), ada = (x: Partial<typeof f>) => setF((s) => ({ ...s, ...x })), b = `${r.tahun}-${String(r.bulan).padStart(2, "0")}`, [load, ulang] = useGaji<Data>({ bagian: "bagi", bulan: b, kode: r.kode, principle: r.principle, ganti: f.ganti });
    const sumber = load.data?.sumber ?? [], sendiri = f.cara === "sendiri", kodeGabung = sumber.length > 1 && !f.ganti, hasil = sendiri ? null : load.data?.pilihan[f.cara as (typeof HITUNG)[number]] ?? null, berubah = load.data ? load.data.nilai !== r.nilai : false;
    const baris = Array.from({ length: sendiri ? Math.max(f.jumlah, sumber.length) : sumber.length }, (_, i) => ({ label: sumber[i]?.label ?? `Orang ${i + 1}`, orang: f.orang[i] ?? sumber[i]?.pemilik?.id ?? "", nilai: sendiri ? angkaUang(f.isi[i] ?? "") : hasil?.[i] ?? null, dasar: sumber[i] })), total = baris.reduce((n, x) => n + (x.nilai ?? 0), 0), pakai = baris.filter((x) => x.nilai !== 0), belum = ALASAN_BELUM([r]);
    const kurang = load.status === "memuat" ? "Tunggu hitungannya" : load.status === "galat" ? "Hitungannya gagal dimuat. Ganti tanggalnya, atau tutup lalu buka lagi" : berubah ? "Nilainya baru saja berubah. Tutup, lalu muat ulang" : !baris.length ? "Isi tanggal pergantiannya" : !sendiri && !hasil ? "Tidak bisa dibagi dengan cara ini" : pakai.some((x) => !x.orang) ? "Pilih semua orangnya" : new Set(pakai.map((x) => x.orang)).size !== pakai.length ? "Orang yang sama terpilih dua kali" : baris.some((x) => x.nilai === null) ? "Isi semua bagiannya" : total !== r.nilai ? `Jumlahnya ${uang(total)}, harus ${uang(r.nilai)}` : !f.periodeId ? "Pilih gajiannya" : !f.alasan.trim() ? "Tulis alasannya" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={`Bagi insentif ${namaHak(r)}`} description={belum ? `Nilainya masih bisa berubah: ${belum}.` : "Jumlah pembagiannya selalu sama dengan insentifnya."} confirmLabel="Bagi dan masukkan ke gaji" facts={[["Yang dibagi", uang(r.nilai)]]} confirmDisabled={kurang}
            onConfirm={async () => { await tindak("setujuHak", { periodeId: f.periodeId, alasan: f.alasan, item: [{ ...isiHak(r), nilai: r.nilai, cara: f.cara, ganti: f.ganti, bagian: (sendiri ? pakai : baris).map((x) => ({ karyawanId: x.orang || pakai[0].orang, nilai: x.nilai })) }] }); onJadi(`Insentif ${namaHak(r)} sudah dibagi dan masuk ke gaji. Hitung ulang gajiannya.`); }}>
            {sales && <Isian><Pilih label="Cara membagi" isi={[...HITUNG, "sendiri" as const].map((c) => [c, CARA_BAGI[c]] as const)} nilai={f.cara} onUbah={(cara) => ada({ cara: (cara || "transaksi") as CaraBagi })} />{!kodeGabung && !sendiri && <Tanggal label="Sales berganti mulai" dari={`${b}-02`} sampai={`${b}-${new Date(Date.UTC(r.tahun, r.bulan, 0)).getUTCDate()}`} help="Hari pertama sales yang baru." nilai={f.ganti} onUbah={(ganti) => ada({ ganti })} />}</Isian>}
            <Tunggu load={load} ulang={ulang} label="Pembagian" />
            {!sendiri && baris.length > 0 && !hasil && <Catatan>Tidak ada {f.cara === "target" ? "target" : "penjualan"} yang bisa menjadi pembaginya. Pilih cara lain.</Catatan>}
            {baris.map((x, i) => <div key={i} className="grid gap-2" style={{ borderTop: "1px solid var(--line)", paddingTop: 10 }}>
                <Isian><PilihOrang label={x.label} orang={d.orang.map((o) => ({ id: o.id, nama: `${o.nama}, ${o.nomor}` }))} nilai={x.orang} onUbah={(v) => ada({ orang: { ...f.orang, [i]: v } })} />{sendiri ? <Uang label={`Bagian ${x.label.toLowerCase()}`} nilai={f.isi[i] ?? ""} onUbah={(v) => ada({ isi: { ...f.isi, [i]: v } })} /> : <div className="fi-field"><span className="fi-label">Bagiannya</span><b className="fi-tnum">{x.nilai === null ? "-" : uang(x.nilai)}</b></div>}</Isian>
                {x.dasar && <Catatan>Penjualan {uang(x.dasar.transaksi)}, {angka(x.dasar.hari)} hari berjualan, target {uang(x.dasar.target)}.</Catatan>}
            </div>)}
            {sendiri && baris.length < 6 && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={() => ada({ jumlah: baris.length + 1 })}>Tambah orang</Button></span>}
            <PilihGajian d={d} nilai={f.periodeId} onUbah={(periodeId) => ada({ periodeId })} />
            <IsianPanjang label="Alasan" required maks={300} nilai={f.alasan} onUbah={(alasan) => ada({ alasan })} />
        </DialogIsian>
    );
}
