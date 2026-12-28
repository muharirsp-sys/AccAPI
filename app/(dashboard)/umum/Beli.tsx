/*
 * Tujuan: Menyusun pembelian dari satu atau beberapa permintaan, dan mencatat kedatangannya (owner Q473, Q474, Q484-Q487, Q504). Nilai yang naik kembali ke penyetuju; barang yang datang langsung masuk catatan, tanpa diketik lagi.
 * Caller: ./Permintaan. Dependensi: GET ?bagian=barang|pilihan, POST barang|beli|datang /api/umum. Main Functions: FormBeli, FormDatang. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian } from "@/app/(dashboard)/gudang/bersama";
import { Uang, angkaUang, beda } from "@/app/(dashboard)/gaji/bersama";
import { Catatan, Pilih, Tanggal, Tulis, daftarIsi, uuid } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Tunggu, keIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, MessageStrip } from "@/components/fiori/core";
import { JENIS_BARANG, KELOMPOK_ASET, jumlahTawaran, periksaTawaran, type JenisBarang, type KelompokAset } from "@/lib/umum/aturan";
import type { BarisMinta } from "@/lib/umum/lihat";
import { IsianFoto, jml, jumlahIsian, tindak, uang, usePilihan, useUmum, type IsiBarang, type IsiPermintaan } from "./bersama";

const KOTAK = { border: 0, borderTop: "1px solid var(--line)", padding: "12px 0 0", margin: 0, minWidth: 0, display: "grid", gap: 12 } as const, LEGENDA = { padding: 0, float: "left", width: "100%" } as const;
const BARU = "baru", KELOMPOK = daftarIsi(KELOMPOK_ASET).filter(([k]) => k !== "kendaraan");
type Barang = { pakai: string; baruId: string; jenis: JenisBarang; satuan: string };
const KOSONG = { pemasok: "", harga: "", ket: "", ongkir: "", garansi: "", lama: "", termin: "", rinci: false };
export function FormBeli({ rows, jaga, onTutup, onJadi }: Bentuk & { rows: readonly BarisMinta[] }) {
    const [load, ulang] = useUmum<IsiBarang>({ bagian: "barang" }), [atur] = usePilihan(), daftar = (load.data?.rows ?? []).filter((b) => b.aktif), perlu = rows.filter((m) => m.jenis === "barang" && !m.barangId);
    const [id] = useState(uuid), [semula] = useState(() => ({ tawaran: [KOSONG], pilih: 0, alasan: "", nilai: Object.fromEntries(rows.map((m) => [m.id, ""])) as Record<string, string>, barang: Object.fromEntries(perlu.map((m) => [m.id, { pakai: "", baruId: uuid(), jenis: "habis", satuan: m.satuan }])) as Record<string, Barang> }));
    const [f, setF] = useState(semula), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), tawaran = f.tawaran.map((t) => ({ pemasok: t.pemasok.trim(), harga: angkaUang(t.harga) ?? 0, ket: t.ket.trim(), ongkir: angkaUang(t.ongkir) ?? 0, garansi: t.garansi.trim(), lama: t.lama.trim(), termin: t.termin.trim() })), harga = tawaran[f.pilih] ? jumlahTawaran(tawaran[f.pilih]) : 0, satu = rows.length === 1, nilai = (m: BarisMinta) => (satu ? harga : angkaUang(f.nilai[m.id]) ?? 0), total = rows.reduce((n, m) => n + nilai(m), 0);
    const belum = perlu.find((m) => !f.barang[m.id].pakai), tanpaSatuan = perlu.find((m) => f.barang[m.id].pakai === BARU && !f.barang[m.id].satuan.trim()), tawar = atur.data?.setelan.tawar ?? null, murah = Math.min(...tawaran.map(jumlahTawaran)), mahal = tawaran.length > 1 && harga > murah, sedikit = tawar !== null && harga > tawar.dari && tawaran.length < tawar.jumlah, ongkirSalah = f.tawaran.findIndex((t) => t.ongkir.trim() !== "" && angkaUang(t.ongkir) === null);
    const kurang = belum ? `Pilih ${belum.nama} di daftar barang` : tanpaSatuan ? `Isi satuan ${tanpaSatuan.nama}` : ongkirSalah >= 0 ? `Ongkos kirim pemasok ${ongkirSalah + 1} harus angka` : periksaTawaran(tawaran, f.pilih, f.alasan.trim(), tawar)?.replace(/\.$/, "") ?? (rows.some((m) => !nilai(m)) ? "Isi nilai tiap permintaan" : total !== harga ? `Jumlah nilainya ${uang(total)}, harus sama dengan ${uang(harga)}` : undefined);
    const ganti = (i: number, x: Partial<(typeof f.tawaran)[number]>) => ada({ tawaran: f.tawaran.map((t, n) => (n === i ? { ...t, ...x } : t)) }), ubahBarang = (m: string, x: Partial<Barang>) => ada({ barang: { ...f.barang, [m]: { ...f.barang[m], ...x } } });
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title={satu ? `Belikan ${jml(rows[0].jumlah, rows[0].satuan)} ${rows[0].nama}` : `Belikan ${rows.length} permintaan sekaligus`} description="Menunggu persetujuan sesudah disimpan. Harga dari beberapa pemasok boleh ditulis semuanya." confirmLabel="Minta persetujuan" confirmDisabled={kurang}
            onConfirm={async () => {
                for (const m of perlu) { const b = f.barang[m.id]; if (b.pakai === BARU) await tindak("barang", { id: b.baruId, baru: true, nama: m.nama.slice(0, 80), jenis: b.jenis, satuan: b.satuan }); }
                const r = await tindak("beli", { id, tawaran, pilih: f.pilih, alasan: f.alasan, minta: rows.map((m) => { const b = f.barang[m.id]; return { id: m.id, nilai: nilai(m), barangId: b ? (b.pakai === BARU ? b.baruId : b.pakai) : m.barangId }; }) });
                onJadi(`Pembelian ${String(r.nomor)} menunggu persetujuan.`);
            }}>
            {perlu.length > 0 && !load.data && <Tunggu load={load} ulang={ulang} label="Barang kantor" />}
            {load.data && perlu.map((m) => { const b = f.barang[m.id]; return (
                <div key={m.id} className="grid gap-3"><Pilih label={`${m.nama}: masuk ke barang`} help="Supaya sisa dan pemakaiannya tercatat." isi={[[BARU, `Daftarkan baru: ${m.nama}`], ...daftar.map((x) => [x.id, `${x.nama} (${x.satuan})`] as const)]} nilai={b.pakai} onUbah={(pakai) => ubahBarang(m.id, { pakai })} />
                    {b.pakai === BARU && <Isian><Pilih label="Jenis" kosong="" isi={daftarIsi(JENIS_BARANG)} nilai={b.jenis} onUbah={(x) => ubahBarang(m.id, { jenis: x as JenisBarang })} /><Tulis label="Satuan" maks={20} nilai={b.satuan} onUbah={(satuan) => ubahBarang(m.id, { satuan })} /></Isian>}</div>); })}
            {f.tawaran.map((t, i) => (
                <fieldset key={i} style={KOTAK}>
                    <legend className="fi-label" style={LEGENDA}>Pemasok {i + 1}</legend>
                    <Isian><Tulis label="Nama pemasok" maks={100} daftar={atur.data?.pemasok.map((p) => p.nama)} nilai={t.pemasok} onUbah={(pemasok) => ganti(i, { pemasok })} /><Uang label={satu ? "Harga seluruhnya" : "Harga seluruhnya untuk semua permintaan"} nilai={t.harga} onUbah={(x) => ganti(i, { harga: x })} /></Isian>
                    <Tulis label="Keterangan" wajib={false} maks={200} help="Misalnya merek atau tipenya." nilai={t.ket} onUbah={(ket) => ganti(i, { ket })} />
                    {t.rinci ? <><Isian><Uang label="Ongkos kirim" wajib={false} help="Ikut dihitung saat dibandingkan." nilai={t.ongkir} onUbah={(x) => ganti(i, { ongkir: x })} /><Tulis label="Lama pengiriman" wajib={false} maks={60} nilai={t.lama} onUbah={(lama) => ganti(i, { lama })} /></Isian><Isian><Tulis label="Garansi" wajib={false} maks={60} nilai={t.garansi} onUbah={(garansi) => ganti(i, { garansi })} /><Tulis label="Cara dan lama bayar" wajib={false} maks={60} nilai={t.termin} onUbah={(termin) => ganti(i, { termin })} /></Isian></>
                        : <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Isi ongkos kirim, garansi, dan cara bayar pemasok ${i + 1}`} onClick={() => ganti(i, { rinci: true })}>Isi ongkos kirim, garansi, dan cara bayar</Button></span>}
                    {f.tawaran.length > 1 && <span className="fi-btnrow fi-btnrow--teks"><label className="fi-check"><input type="radio" name="pemasok" aria-label={`Pakai pemasok ${i + 1}`} checked={f.pilih === i} onChange={() => ada({ pilih: i })} /> Pakai yang ini</label><Button variant="tertiary" aria-label={`Hapus pemasok ${i + 1}`} onClick={() => ada({ tawaran: f.tawaran.filter((_, n) => n !== i), pilih: f.pilih === i ? 0 : f.pilih > i ? f.pilih - 1 : f.pilih })}>Hapus</Button></span>}
                </fieldset>))}
            <span className="fi-btnrow"><Button disabled={f.tawaran.length >= 6} disabledReason="Paling banyak 6 pemasok" onClick={() => ada({ tawaran: [...f.tawaran, KOSONG] })}>Tambah pemasok pembanding</Button></span>
            {sedikit && <Catatan>Di atas {uang(tawar!.dari)} perlu paling sedikit {tawar!.jumlah} penawaran. Tambahkan pembandingnya, atau tulis kenapa tidak bisa.</Catatan>}
            <IsianPanjang label={sedikit ? "Kenapa penawarannya kurang" : mahal ? "Kenapa bukan yang termurah" : "Catatan untuk penyetuju"} required={mahal || sedikit} maks={500} nilai={f.alasan} onUbah={(alasan) => ada({ alasan })} />
            {!satu && <div className="grid gap-3">{rows.map((m) => <Uang key={m.id} label={`Nilai ${jml(m.jumlah, m.satuan)} ${m.nama} (${m.nomor})`} nilai={f.nilai[m.id]} onUbah={(x) => ada({ nilai: { ...f.nilai, [m.id]: x } })} />)}<Catatan>Jumlahnya {uang(total)}{harga ? ` dari ${uang(harga)}` : ""}.</Catatan></div>}
        </DialogIsian>
    );
}

type Datang = { jumlah: string; nilai: string; kelompok: KelompokAset | ""; ket: string };
export function FormDatang({ b, minta, hariIni, jaga, onTutup, onJadi }: Bentuk & { b: IsiPermintaan["beli"][number]; minta: readonly BarisMinta[]; hariIni: string }) {
    const [semula] = useState(() => ({ tanggal: hariIni, fakturNo: "", alasan: "", baris: Object.fromEntries(minta.map((m) => [m.id, { jumlah: keIsian(m.jumlah), nilai: m.nilai === null ? "" : keIsian(m.nilai), kelompok: "", ket: "" }])) as Record<string, Datang> })), [f, setF] = useState(semula), [nota, setNota] = useState<File | null>(null);
    const ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), ubah = (id: string, x: Partial<Datang>) => ada({ baris: { ...f.baris, [id]: { ...f.baris[id], ...x } } }), total = minta.reduce((n, m) => n + (angkaUang(f.baris[m.id].nilai) ?? 0), 0), naik = total > b.nilai;
    const salah = (m: BarisMinta) => { const x = f.baris[m.id], n = jumlahIsian(x.jumlah); return !n || (m.jenis === "aset" && (!Number.isInteger(n) || n > 100)) ? `Isi jumlah ${m.nama}` : !angkaUang(x.nilai) ? `Isi nilai ${m.nama}` : m.jenis === "aset" && !x.kelompok ? `Pilih kelompok ${m.nama}` : (m.jenis === "jasa" || m.jenis === "lain") && !x.ket.trim() ? `Tulis hasil ${m.nama}` : undefined; };
    const kurang = !f.tanggal || f.tanggal > hariIni ? "Isi tanggal datangnya" : !f.fakturNo.trim() ? "Isi nomor fakturnya" : minta.map(salah).find(Boolean) ?? (naik && !f.alasan.trim() ? "Tulis kenapa lebih mahal" : undefined);
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula) || nota !== null} open onClose={onTutup} title={`${b.nomor} dari ${b.tawaran[b.pilih].pemasok} sudah datang?`} description="Tulis yang benar-benar diterima. Barangnya masuk catatan dan langsung diserahkan ke pemohonnya." confirmLabel={naik ? "Minta disetujui ulang" : "Catat kedatangan"} confirmDisabled={kurang}
            onConfirm={async () => {
                const r = await tindak("datang", { id: b.id, tanggal: f.tanggal, fakturNo: f.fakturNo, alasan: f.alasan, baris: minta.map((m) => { const x = f.baris[m.id]; return { id: m.id, jumlah: jumlahIsian(x.jumlah), nilai: angkaUang(x.nilai), kelompok: x.kelompok, ket: x.ket }; }) }, nota);
                onJadi(r.ulang ? `Nilai ${b.nomor} naik, jadi menunggu disetujui ulang. Catat kedatangannya sesudah itu.` : `Kedatangan ${b.nomor} tersimpan.`);
            }}>
            <Isian><Tanggal label="Tanggal datang" sampai={hariIni} nilai={f.tanggal} onUbah={(tanggal) => ada({ tanggal })} /><Tulis label="Nomor faktur atau nota" maks={60} nilai={f.fakturNo} onUbah={(fakturNo) => ada({ fakturNo })} /></Isian>
            {minta.map((m) => { const x = f.baris[m.id]; return (
                <fieldset key={m.id} style={KOTAK}>
                    <legend className="fi-label" style={LEGENDA}>{m.nama} ({m.nomor})</legend>
                    <Isian><Tulis label={m.satuan ? `Jumlah datang (${m.satuan})` : "Jumlah datang"} mode="decimal" maks={12} nilai={x.jumlah} onUbah={(v) => ubah(m.id, { jumlah: v })} /><Uang label="Nilai" nilai={x.nilai} onUbah={(v) => ubah(m.id, { nilai: v })} /></Isian>
                    {m.jenis === "aset" && <Pilih label="Kelompok aset" help="Tiap unit terdaftar sendiri. Merek dan nomor serinya dilengkapi di Aset." isi={KELOMPOK} nilai={x.kelompok} onUbah={(v) => ubah(m.id, { kelompok: v as KelompokAset })} />}
                    {(m.jenis === "jasa" || m.jenis === "lain") && <Tulis label="Hasilnya" maks={300} nilai={x.ket} onUbah={(ket) => ubah(m.id, { ket })} />}
                </fieldset>); })}
            {naik && <><MessageStrip tone="warn" title={`${uang(total)}, lebih mahal dari yang disetujui (${uang(b.nilai)}).`}>Kembali ke penyetuju dulu. Kedatangannya dicatat sesudah disetujui ulang.</MessageStrip><Tulis label="Kenapa lebih mahal" maks={300} nilai={f.alasan} onUbah={(alasan) => ada({ alasan })} /></>}
            <IsianFoto label="Foto faktur atau nota" berkas={nota} onUbah={setNota} />
        </DialogIsian>
    );
}
