/*
 * Tujuan: Master armada (Q174): nomor kendaraan, jenis, kapasitas, dan driver utamanya. Caller: ./Pengiriman. Dependensi: GET ?bagian=susun, POST kendaraan /api/pengiriman, components/fiori.
 * Main Functions: Kendaraan (default). Side Effects: HTTP.
 */
"use client";

import { useCallback, useState } from "react";
import { Plus } from "lucide-react";
import { Button, ListItem, ResponsiveTable, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { Tunggu, angkaIsian, keIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import type { dataSusun } from "@/lib/pengiriman/db";
import { tanggalWita } from "@/lib/tampil";
import { bacaKirim, tindakKirim } from "./bersama";

type Susun = Awaited<ReturnType<typeof dataSusun>>;
type Baris = Susun["kendaraan"][number];
type Isi = { id?: number; plat: string; jenis: string; kapasitas: string; driverId: string; catatan: string; aktif: boolean };
const BARU: Isi = { plat: "", jenis: "", kapasitas: "", driverId: "", catatan: "", aktif: true };
export default function Kendaraan({ onKabar }: { onKabar: (t: string) => void }) {
    const [load, ulang] = useLoad(useCallback(() => bacaKirim<Susun>("?bagian=susun", "Daftar kendaraan gagal dimuat."), [])), [x, setX] = useState<Isi | null>(null), d = load.data;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Kendaraan" />;
    const nama = (id: string | null) => d.driver.find((v) => v.id === id)?.nama ?? "Belum ditentukan", buka = (k: Baris) => setX({ id: k.id, plat: k.plat, jenis: k.jenis, kapasitas: k.kapasitasKg === null ? "" : keIsian(k.kapasitasKg), driverId: k.driverId ?? "", catatan: k.catatan, aktif: k.aktif });
    const kg = x?.kapasitas.trim() ? angkaIsian(x.kapasitas) : null, salah = !x ? undefined : x.plat.trim().length < 4 ? "Isi nomor kendaraan" : !x.jenis.trim() ? "Isi jenis kendaraan" : x.kapasitas.trim() && !(kg! > 0) ? "Kapasitas harus angka lebih dari 0" : undefined;
    const lencana = (k: Baris) => <StatusBadge tone={!k.aktif ? "neu" : k.halangan ? "neg" : "pos"}>{!k.aktif ? "Tidak dipakai" : k.halangan ? "Belum boleh dipakai" : "Aktif"}</StatusBadge>, siap = (k: Baris) => (k.aktif && k.halangan) || (!k.terdaftar ? "" : k.cek ? `Diperiksa ${tanggalWita(k.cek)}` : "Belum pernah diperiksa"), muatan = (k: Baris) => (k.kapasitasKg === null ? "Belum diisi" : `${k.kapasitasKg.toLocaleString("id-ID")} kg`);
    return (
        <>
            <Tunggu load={load} ulang={ulang} label="Kendaraan" />
            <ResponsiveTable<Baris> title="Kendaraan" count={d.kendaraan.length} rows={d.kendaraan} rowKey={(k) => String(k.id)} actions={<Button icon={<Plus className="fi-icon" aria-hidden />} onClick={() => setX(BARU)}>Tambah kendaraan</Button>}
                empty={{ title: "Belum ada kendaraan", message: "Tambahkan armada yang dipakai mengirim barang supaya bisa dipilih saat menyusun perjalanan." }}
                columns={[{ key: "plat", header: "Nomor kendaraan", cell: (k) => <><b>{k.plat}</b><span className="fi-codes">{k.jenis}</span></> }, { key: "kg", header: "Kapasitas", align: "end", cell: muatan }, { key: "driver", header: "Driver utama", cell: (k) => nama(k.driverId) },
                    { key: "catatan", header: "Catatan", secondary: true, cell: (k) => k.catatan || "Tidak ada" }, { key: "status", header: "Status", cell: (k) => <>{lencana(k)}{siap(k) && <div className="fi-small fi-muted">{siap(k)}</div>}</> }, { key: "aksi", header: "Tindakan", align: "end", cell: (k) => <Button onClick={() => buka(k)} aria-label={`Ubah ${k.plat}`}>Ubah</Button> }]}
                mobileItem={(k) => <ListItem onClick={() => buka(k)} doc={k.plat} amount={muatan(k)} title={k.jenis} meta={[nama(k.driverId), siap(k)].filter(Boolean).join(". ")} badge={lencana(k)} />} />
            <ConfirmDialog open={x !== null} onClose={() => setX(null)} title={x?.id ? `Ubah ${x.plat}` : "Tambah kendaraan"} confirmLabel="Simpan" confirmDisabled={salah}
                onConfirm={async () => { if (!x || salah) return; await tindakKirim("kendaraan", { ...x, kapasitasKg: kg, driverId: x.driverId || null }); onKabar(`Kendaraan ${x.plat.toUpperCase()} tersimpan.`); setX(null); ulang(); }}>
                {x && <div className="grid gap-3">
                    <FormField label="Nomor kendaraan" required>{(a) => <input {...a} className="fi-input" maxLength={20} autoCapitalize="characters" value={x.plat} onChange={(e) => setX({ ...x, plat: e.target.value })} />}</FormField>
                    <FormField label="Jenis" required help="Misalnya mobil boks, truk engkel, atau motor.">{(a) => <input {...a} className="fi-input" maxLength={60} value={x.jenis} onChange={(e) => setX({ ...x, jenis: e.target.value })} />}</FormField>
                    <FormField label="Kapasitas (kg)">{(a) => <input {...a} className="fi-input fi-tnum" inputMode="decimal" value={x.kapasitas} onChange={(e) => setX({ ...x, kapasitas: e.target.value })} />}</FormField>
                    <FormField label="Driver utama" help="Terisi otomatis saat menyusun perjalanan, dan bisa diganti.">{(a) => <select {...a} className="fi-input" value={x.driverId} onChange={(e) => setX({ ...x, driverId: e.target.value })}><option value="">Belum ditentukan</option>{d.driver.map((v) => <option key={v.id} value={v.id}>{v.nama}</option>)}</select>}</FormField>
                    <FormField label="Catatan">{(a) => <input {...a} className="fi-input" maxLength={300} value={x.catatan} onChange={(e) => setX({ ...x, catatan: e.target.value })} />}</FormField>
                    {x.id && <label className="flex items-center gap-2"><input type="checkbox" checked={x.aktif} onChange={(e) => setX({ ...x, aktif: e.target.checked })} /> Masih dipakai</label>}
                </div>}
            </ConfirmDialog>
        </>
    );
}
