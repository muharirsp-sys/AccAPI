/*
 * Tujuan: Isian Anggaran (owner Q315-Q323): menyusun usulan dari pengeluaran yang sudah tercatat, menambah satu pos biaya atau investasi, dan mengajukan pemakaian, perubahan nilai, atau pemindahan.
 * Caller: ./Anggaran. Dependensi: POST /api/manajemen usul|ajukan, ./bersama. Main Functions: FormRancangan, FormPos, FormAjuan. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { IsianRupiah } from "@/app/(dashboard)/kas-bank/bersama";
import { angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { FormField } from "@/components/fiori/interactive";
import { bisaDipakai, bulanMulai, kelebihan } from "@/lib/manajemen/aturan";
import type { BarisPos } from "@/lib/manajemen/db";
import { BULAN, namaPos, type Isi } from "./Anggaran";
import { bulanTeks, tindak, useSamar, type Dasar } from "./bersama";

type Tutup = { jaga: Dasar["jaga"]; onTutup: () => void };
const nilaiSah = (t: string) => { const n = angkaIsian(t); return n !== null && n >= 0 ? n : null; };
export function FormRancangan({ d, jaga, onTutup, onJadi }: Tutup & { d: Isi; onJadi: (n: number) => void }) {
    const [rows] = useState(() => d.rancangan.filter((r) => !d.pos.some((p) => p.status !== "ditolak" && p.akun === r.akun && !p.divisi)).slice(0, 60).map((r) => ({ ...r, id: crypto.randomUUID() }))), semula = Object.fromEntries(rows.map((r) => [r.id, { pakai: r.usul > 0, nilai: Math.round(r.usul).toLocaleString("id-ID") }])), [f, setF] = useState(semula), { uang } = useSamar(), banyak = 12 - bulanMulai(d.tahun);
    const pilih = rows.filter((r) => f[r.id].pakai), salah = pilih.find((r) => !nilaiSah(f[r.id].nilai)), masa = rows[0]?.bulan.map((b) => bulanTeks(b.bulan)) ?? [], dasar = `Rata-rata pengeluaran ${masa[0]}${masa.length > 1 ? ` sampai ${masa.at(-1)}` : ""} di Accurate`, total = pilih.reduce((t, r) => t + (nilaiSah(f[r.id].nilai) ?? 0), 0);
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={`Susun anggaran ${d.tahun}`} description={rows.length ? `${dasar}. Bulan yang janggal tidak ikut dirata-rata, dan perlu diperiksa dulu. Ubah angkanya bila tahun ${d.tahun} berbeda.` : undefined} facts={rows.length ? [["Jumlah sebulan", uang(total)], [banyak === 12 ? "Jumlah setahun" : `Jumlah ${banyak} bulan`, uang(total * banyak)]] : undefined} confirmLabel={`Usulkan ${pilih.length} pos`} confirmDisabled={!rows.length ? "Semua akun sudah punya pos" : !pilih.length ? "Pilih sedikitnya satu pos" : salah ? `Isi nilai ${salah.nama}` : undefined}
            onConfirm={async () => { await tindak("usul", { tahun: d.tahun, pos: pilih.map((r) => ({ id: r.id, akun: r.akun, divisi: "", awal: Array(12).fill(nilaiSah(f[r.id].nilai)), dasar })) }); onJadi(pilih.length); }}>
            {!rows.length ? <p style={{ margin: 0 }}>Semua akun yang ada pengeluarannya sudah punya pos anggaran {d.tahun}.</p> : <ul style={{ ...POLOS, maxHeight: "50vh", overflowY: "auto" }}>{rows.map((r) => <li key={r.id} style={{ display: "grid", gap: 6, borderTop: "1px solid var(--line)", padding: "10px 0" }}>
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "6px 12px" }}><label className="fi-check" style={{ gap: 10, minHeight: 44, flex: "1 1 200px", minWidth: 0 }}><input type="checkbox" checked={f[r.id].pakai} onChange={(e) => setF({ ...f, [r.id]: { ...f[r.id], pakai: e.target.checked } })} /><span style={{ overflowWrap: "anywhere" }}>{r.nama} <span className="fi-kode">{r.akun}</span></span></label>
                    <input className="fi-input fi-tnum" style={{ width: 160, textAlign: "right" }} inputMode="decimal" autoComplete="off" aria-label={`Anggaran sebulan ${r.nama}`} disabled={!f[r.id].pakai} value={f[r.id].nilai} onChange={(e) => setF({ ...f, [r.id]: { ...f[r.id], nilai: e.target.value } })} /></div>
                {r.janggal.length > 0 && <span className="fi-small" style={{ color: "var(--warn)" }}>Periksa dulu: {r.janggal.map((j) => `${bulanTeks(j.bulan)} ${uang(j.nilai)}`).join(", ")}, jauh di atas bulan lain.</span>}</li>)}</ul>}
        </DialogIsian>
    );
}
export function FormPos({ d, jaga, onTutup, onJadi }: Tutup & { d: Isi; onJadi: () => void }) {
    const mulai = bulanMulai(d.tahun), semula = { akun: "", divisi: "", nama: "", rata: true, nilai: "", bulan: Array<string>(12).fill(""), dasar: "", manfaat: "", umur: "", pemeliharaan: "", pilihan: "" }, [f, setF] = useState(semula), [id] = useState(() => crypto.randomUUID()), akun = d.akun.find((x) => x.no === f.akun), aset = akun?.kelompok === "aset", awal = f.rata && !aset ? Array(12).fill(nilaiSah(f.nilai)) as (number | null)[] : f.bulan.map((b) => (b.trim() ? nilaiSah(b) : 0)), umur = angkaIsian(f.umur), rawat = f.pemeliharaan.trim() ? nilaiSah(f.pemeliharaan) : 0;
    const teks = (k: "nama" | "dasar" | "manfaat" | "pilihan", label: string, help?: string, maks = 500) => <FormField label={label} required help={help}>{(a) => <input {...a} className="fi-input" maxLength={maks} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}</FormField>;
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={`Tambah pos anggaran ${d.tahun}`} confirmLabel="Usulkan" confirmDisabled={!akun ? "Pilih akunnya" : aset && !f.nama.trim() ? "Isi nama barangnya" : awal.some((n) => n === null) || !awal.some((n) => n! > 0) ? "Isi nilai anggarannya" : !f.dasar.trim() ? "Tulis dasar perhitungannya" : aset && (!f.manfaat.trim() || !f.pilihan.trim() || !umur || umur <= 0 || umur > 50 || rawat === null) ? "Lengkapi manfaat, umur pakai, perawatan, dan pilihan lainnya" : undefined}
            onConfirm={async () => { await tindak("usul", { tahun: d.tahun, pos: [{ id, akun: f.akun, divisi: f.divisi, nama: f.nama, awal, dasar: f.dasar, ...(aset ? { investasi: { manfaat: f.manfaat, umur, pemeliharaan: rawat, pilihan: f.pilihan } } : {}) }] }); onJadi(); }}>
            <Isian>
                <FormField label="Akun" required>{(a) => <select {...a} className="fi-input" value={f.akun} onChange={(e) => setF({ ...f, akun: e.target.value })}><option value="">Pilih akun</option><optgroup label="Biaya">{d.akun.filter((x) => x.kelompok !== "aset").map((x) => <option key={x.no} value={x.no}>{x.nama}</option>)}</optgroup><optgroup label="Investasi">{d.akun.filter((x) => x.kelompok === "aset").map((x) => <option key={x.no} value={x.no}>{x.nama}</option>)}</optgroup></select>}</FormField>
                <FormField label="Divisi" help="Biaya di Accurate hampir semuanya dicatat di kantor pusat.">{(a) => <select {...a} className="fi-input" value={f.divisi} onChange={(e) => setF({ ...f, divisi: e.target.value })}><option value="">Seluruh perusahaan</option>{d.divisi.map((x) => <option key={x}>{x}</option>)}</select>}</FormField>
                {aset && <>{teks("nama", "Nama barang", undefined, 160)}{teks("manfaat", "Manfaatnya", "Misalnya hemat biaya kirim, atau cukup untuk stok lebih banyak.")}<IsianRupiah label="Umur pakai (tahun)" required nilai={f.umur} onUbah={(v) => setF({ ...f, umur: v })} /><IsianRupiah label="Perawatan setahun (Rp)" nilai={f.pemeliharaan} onUbah={(v) => setF({ ...f, pemeliharaan: v })} />{teks("pilihan", "Pilihan lain", "Bandingkan dengan menyewa, memperbaiki, atau menunda.")}</>}
                {!aset && f.rata && <IsianRupiah label="Anggaran sebulan (Rp)" required nilai={f.nilai} onUbah={(v) => setF({ ...f, nilai: v })} />}{teks("dasar", "Dasar perhitungan", "Kontrak, penawaran, atau pengeluaran sebelumnya.")}
            </Isian>
            {!aset && <label className="fi-check" style={{ gap: 10, minHeight: 44 }}><input type="checkbox" checked={!f.rata} onChange={(e) => setF({ ...f, rata: !e.target.checked, bulan: e.target.checked && f.nilai ? Array(12).fill(f.nilai) : f.bulan })} /><span>Nilainya berbeda tiap bulan</span></label>}
            {(aset || !f.rata) && <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}><legend className="fi-label">{aset ? "Dibayar pada bulan" : "Nilai tiap bulan"} (Rp)</legend><div className="grid gap-2 sm:grid-cols-3">{BULAN.map((b, i) => i >= mulai && <FormField key={b} label={b}>{(a) => <input {...a} inputMode="decimal" autoComplete="off" className="fi-input" value={f.bulan[i]} onChange={(e) => setF({ ...f, bulan: f.bulan.map((x, j) => (j === i ? e.target.value : x)) })} />}</FormField>)}</div></fieldset>}
        </DialogIsian>
    );
}
export function FormAjuan({ pos, semua, bulan, jaga, onTutup, onJadi }: Tutup & { pos: BarisPos; semua: readonly BarisPos[]; bulan: number; onJadi: () => void }) {
    const semula = { jenis: "pakai" as "pakai" | "tambah" | "kurang" | "pindah", bulan: String(bulan), nilai: "", keId: "", keBulan: String(bulan), keperluan: "", dampak: "" }, [f, setF] = useState(semula), [id] = useState(() => crypto.randomUUID()), { uang } = useSamar(), n = nilaiSah(f.nilai), b = Number(f.bulan), lebih = f.jenis === "pakai" && n ? kelebihan(pos.isi, b, n) : 0, pilihBulan = (k: "bulan" | "keBulan", label: string) => <FormField label={label} required>{(a) => <select {...a} className="fi-input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}>{BULAN.map((x, i) => i >= bulanMulai(pos.tahun) && <option key={x} value={i + 1}>{x}</option>)}</select>}</FormField>;
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={namaPos(pos)} facts={[[`Anggaran ${BULAN[b - 1]}`, uang(pos.isi.kini[b - 1])], [`Sisa yang bisa dipakai ${BULAN[b - 1]}`, uang(bisaDipakai(pos.isi, b))], ...(lebih > 0 ? [["Melebihi anggaran", uang(lebih)] as [string, string]] : [])]} confirmLabel="Kirim pengajuan" confirmDisabled={!n ? "Isi nilainya" : f.jenis === "pindah" && !f.keId ? "Pilih pos tujuannya" : !f.keperluan.trim() ? "Tulis keperluannya" : lebih > 0 && !f.dampak.trim() ? "Tulis dampaknya kalau tidak dikeluarkan" : undefined}
            onConfirm={async () => { await tindak("ajukan", { id, anggaranId: pos.id, jenis: f.jenis === "tambah" || f.jenis === "kurang" ? "revisi" : f.jenis, bulan: b, nilai: f.jenis === "kurang" ? -n! : n, ...(f.jenis === "pindah" ? { keId: f.keId, keBulan: Number(f.keBulan) } : {}), keperluan: f.keperluan, dampak: lebih > 0 ? f.dampak : "" }); onJadi(); }}>
            <Isian>
                <FormField label="Yang diajukan" required>{(a) => <select {...a} className="fi-input" value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value as typeof f.jenis })}><option value="pakai">Memakai anggaran</option><option value="tambah">Menambah nilai anggaran</option><option value="kurang">Mengurangi nilai anggaran</option><option value="pindah">Memindahkan ke pos atau bulan lain</option></select>}</FormField>
                {pilihBulan("bulan", f.jenis === "pindah" ? "Dari bulan" : "Bulan")}<IsianRupiah label="Nilai (Rp)" required nilai={f.nilai} onUbah={(v) => setF({ ...f, nilai: v })} />
                {f.jenis === "pindah" && <><FormField label="Ke pos" required>{(a) => <select {...a} className="fi-input" value={f.keId} onChange={(e) => setF({ ...f, keId: e.target.value })}><option value="">Pilih pos</option>{semua.map((p) => <option key={p.id} value={p.id}>{namaPos(p)}</option>)}</select>}</FormField>{pilihBulan("keBulan", "Ke bulan")}</>}
            </Isian>
            <FormField label="Keperluan" required>{(a) => <input {...a} className="fi-input" maxLength={500} value={f.keperluan} onChange={(e) => setF({ ...f, keperluan: e.target.value })} />}</FormField>
            {lebih > 0 && <FormField label="Dampak kalau tidak dikeluarkan" required help="Dibaca oleh yang memutuskan.">{(a) => <textarea {...a} className="fi-input" rows={2} maxLength={500} value={f.dampak} onChange={(e) => setF({ ...f, dampak: e.target.value })} />}</FormField>}
        </DialogIsian>
    );
}
