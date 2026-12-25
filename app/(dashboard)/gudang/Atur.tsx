/*
 * Tujuan: Bagian Kepala Gudang: mengesahkan barcode usulan petugas (owner Q153, Q154) dan menentukan divisi yang wajib bertanggal beserta batas peringatannya (Q157, Q158).
 * Caller: ./Gudang (gudang.atur). Dependensi: GET /api/gudang?bagian=barcode|aturan, POST barcode_putus|aturan. Main Functions: Atur (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, EmptyState, ListItem, MessageStrip, Section } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { HARI, type Aturan } from "@/lib/gudang/aturan";
import type { BarisBarcode } from "@/lib/gudang/db";
import { DialogIsian, GARIS, Isian, POLOS, tindak, useGudang, type Dasar, type Jaga } from "./bersama";

type DataAturan = { aturan: Aturan[]; divisi: string[]; kategori: string[] };
const uraian = (a: Aturan | undefined) => (a ? [a.wajibTanggal ? "Tanggal wajib" : "Tanggal boleh kosong", a.wajibBatch && "batch wajib", `diingatkan ${a.ingatHari} hari sebelum kedaluwarsa`, `menumpuk bila cukup lebih dari ${a.tumpukHari} hari`].filter(Boolean).join(", ")
    : `Belum diatur: tanggal boleh kosong, diingatkan ${HARI.ingat} hari sebelum kedaluwarsa, menumpuk bila cukup lebih dari ${HARI.tumpuk} hari`);
export default function Atur({ kabar, jaga }: Dasar) {
    const [kode, ulangKode] = useGudang<{ rows: BarisBarcode[] }>({ bagian: "barcode" }), [load, ulang] = useGudang<DataAturan>({ bagian: "aturan" }), [putus, setPutus] = useState<{ b: BarisBarcode; sah: boolean } | null>(null), [ubah, setUbah] = useState<Pick<Aturan, "divisi" | "kategori"> | null>(null), d = load.data;
    return (
        <div className="grid gap-4">
            <Section title="Barcode menunggu persetujuan" subtitle={kode.data ? `${kode.data.rows.length} usulan` : undefined}>
                <div className="fi-sect-in">
                    <Tunggu load={kode} ulang={ulangKode} label="Barcode" />
                    {kode.data && (kode.data.rows.length === 0 ? <EmptyState title="Tidak ada usulan barcode" message="Petugas mengusulkannya saat memindai barcode yang belum dikenal." />
                        : <ul style={POLOS}>{kode.data.rows.map((b) => (
                            <li key={b.id} className="grid gap-2" style={GARIS}><span style={{ overflowWrap: "anywhere" }}><b className="fi-tnum">{b.barcode}</b> untuk {b.nama} <span className="fi-kode">{b.itemNo}</span>, satuan {b.satuan}<span className="fi-small fi-muted" style={{ display: "block" }}>Diusulkan {b.usul}</span></span>
                                {b.bentrok.length > 0 && <MessageStrip tone="warn" title="Barcode ini sudah dipakai barang lain.">{b.bentrok.join(", ")}. Setujui hanya bila barcodenya memang sama; laporkan juga ke pembuat master barang.</MessageStrip>}
                                <span className="fi-btnrow"><Button onClick={() => setPutus({ b, sah: true })}>Setujui</Button><Button variant="tertiary" onClick={() => setPutus({ b, sah: false })}>Tolak</Button></span></li>))}</ul>)}
                </div>
            </Section>
            <Section title="Aturan tanggal kedaluwarsa" subtitle="Per divisi">
                <Tunggu load={load} ulang={ulang} label="Aturan" />
                {d && <ul style={POLOS}>{d.divisi.map((x) => <li key={x}><ListItem nama={x} title={uraian(d.aturan.find((a) => a.divisi === x && !a.kategori))} onClick={() => setUbah({ divisi: x, kategori: "" })} /></li>)}
                    {d.aturan.filter((a) => a.kategori).map((a) => <li key={`${a.divisi}|${a.kategori}`}><ListItem nama={`${a.divisi}, kategori ${a.kategori}`} title={uraian(a)} onClick={() => setUbah(a)} /></li>)}</ul>}
            </Section>
            {putus && <ConfirmDialog open onClose={() => setPutus(null)} title={putus.sah ? `Setujui barcode ${putus.b.barcode}?` : `Tolak barcode ${putus.b.barcode}?`} description={putus.sah ? `Memindai barcode ini akan langsung membuka ${putus.b.nama}, di semua gudang.` : "Petugas bisa mengusulkannya lagi dengan barang yang benar."} confirmLabel={putus.sah ? "Setujui" : "Tolak"} tone={putus.sah ? "primary" : "negative"}
                onConfirm={async () => { await tindak("barcode_putus", { id: putus.b.id, sah: putus.sah }); setPutus(null); ulangKode(); kabar(`Barcode ${putus.b.barcode} ${putus.sah ? "disetujui" : "ditolak"}.`); }} />}
            {ubah && d && <FormAturan jaga={jaga} key={`${ubah.divisi}|${ubah.kategori}`} awal={d.aturan.find((a) => a.divisi === ubah.divisi && a.kategori === ubah.kategori)} divisi={ubah.divisi} kategori={ubah.kategori} pilihan={d.kategori} onTutup={() => setUbah(null)} onJadi={() => { setUbah(null); ulang(); kabar(`Aturan ${ubah.divisi} tersimpan.`); }} />}
        </div>
    );
}
function FormAturan({ jaga, awal, divisi, kategori: kat, pilihan, onTutup, onJadi }: { jaga: Jaga; awal: Aturan | undefined; divisi: string; kategori: string; pilihan: string[]; onTutup: () => void; onJadi: () => void }) {
    const semula = { wajibTanggal: awal?.wajibTanggal ?? false, wajibBatch: awal?.wajibBatch ?? false, ingat: String(awal?.ingatHari ?? HARI.ingat), tumpuk: String(awal?.tumpukHari ?? HARI.tumpuk) }, [f, setF] = useState(semula), [kategori, setKategori] = useState(kat);
    return (
        <DialogIsian jaga={jaga} terisi={kategori !== kat || JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={`Aturan ${divisi}`} description="Berlaku untuk barang datang berikutnya. Catatan yang sudah ada tidak berubah." confirmLabel="Simpan aturan" confirmDisabled={!Number(f.ingat) || !Number(f.tumpuk) ? "Isi jumlah harinya" : undefined}
            onConfirm={async () => { await tindak("aturan", { divisi, kategori, wajibTanggal: f.wajibTanggal, wajibBatch: f.wajibBatch, ingatHari: Number(f.ingat), tumpukHari: Number(f.tumpuk) }); onJadi(); }}>
            {!kat && pilihan.length > 0 && <FormField label="Kategori" help="Aturan kategori didahulukan dari aturan divisinya.">{(a) => <select {...a} className="fi-input" value={kategori} onChange={(e) => setKategori(e.target.value)}><option value="">Semua kategori</option>{pilihan.map((k) => <option key={k}>{k}</option>)}</select>}</FormField>}
            <label className="fi-check"><input type="checkbox" checked={f.wajibTanggal} onChange={(e) => setF({ ...f, wajibTanggal: e.target.checked })} /> Tanggal kedaluwarsa wajib diisi saat barang datang</label>
            <label className="fi-check"><input type="checkbox" checked={f.wajibBatch} onChange={(e) => setF({ ...f, wajibBatch: e.target.checked })} /> Nomor batch wajib diisi saat barang datang</label>
            <Isian><FormField label="Ingatkan sebelum kedaluwarsa (hari)" required>{(a) => <input {...a} inputMode="numeric" className="fi-input" value={f.ingat} onChange={(e) => setF({ ...f, ingat: e.target.value })} />}</FormField>
                <FormField label="Disebut menumpuk bila cukup lebih dari (hari)" required>{(a) => <input {...a} inputMode="numeric" className="fi-input" value={f.tumpuk} onChange={(e) => setF({ ...f, tumpuk: e.target.value })} />}</FormField></Isian>
        </DialogIsian>
    );
}
