/*
 * Tujuan: Kas dan Bank, bagian Atur (owner Q304, Q311, Q312): saldo minimum, akun yang dihitung sebagai uang yang tersedia, dan pengeluaran rutin.
 * Caller: ./KasBank. Dependensi: GET /api/kas?bagian=atur, POST setelan|rencana, ./bersama. Main Functions: Atur (default), FormRencana. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS, pesan, useIsian } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu, angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, EmptyState, ListItem, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { JENIS_RENCANA, LABEL_AKUN, ULANG, type JenisAkun } from "@/lib/kas/aturan";
import type { AkunIni, BarisRencana, Setelan } from "@/lib/kas/db";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalWita } from "@/lib/tampil";
import { IsianRupiah, angka, tindak, useKas, type Dasar } from "./bersama";

type Isi = { setelan: Setelan; akun: Pick<AkunIni, "akun" | "nama" | "jenis" | "buku">[]; rencana: BarisRencana[] };
export default function Atur({ hak, hariIni, kabar, jaga }: Dasar) {
    const [load, ulang] = useKas<Isi>({ bagian: "atur" }), [ubah, setUbah] = useState<Partial<BarisRencana> | null>(null), d = load.data;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Pengaturan" />;
    const aktif = d.rencana.filter((r) => r.aktif), dihitung = d.akun.filter((a) => a.jenis !== "tidak"), berhenti = d.rencana.filter((r) => !r.aktif);
    const baris = (r: BarisRencana) => <li key={r.id}><ListItem nama={r.keterangan} amount={rupiah(r.nominal)} title={`${r.masuk ? "Penerimaan lain" : JENIS_RENCANA[r.jenis]}, ${ULANG[r.ulang].toLowerCase()} mulai ${tanggalWita(r.mulai)}${r.sampai ? ` sampai ${tanggalWita(r.sampai)}` : ""}`} meta={`${d.akun.find((a) => a.akun === r.akun)?.nama ?? r.akun}. Diubah ${r.diubahNama}`} badge={r.aktif ? undefined : <StatusBadge tone="neu">Berhenti</StatusBadge>} onClick={hak.catat ? () => setUbah(r) : undefined} /></li>;
    return (
        <div className="grid gap-4">
            <Section title="Pengeluaran rutin dan penerimaan lain" subtitle="Gaji, sewa, pajak, cicilan, dan yang lain. Yang diisi di sini langsung ikut di perkiraan kas" actions={hak.catat ? <Button variant="primary" disabled={!dihitung.length} disabledReason="Pilih dulu akun yang dihitung sebagai uang yang tersedia" onClick={() => setUbah({})}>Tambah</Button> : undefined}>
                {d.rencana.length === 0 ? <EmptyState title="Belum ada yang diisi" message="Tanpa pengeluaran rutin, perkiraan kas tampak lebih longgar dari kenyataannya." /> : <ul style={POLOS}>{aktif.map(baris)}{berhenti.map(baris)}</ul>}
            </Section>
            <FormSetelan key={d.setelan.versi} d={d} bisa={hak.atur} jaga={jaga} dialog={ubah !== null} onJadi={() => { ulang(); kabar("Pengaturan tersimpan."); }} />
            {ubah && <FormRencana awal={ubah} akun={dihitung} hariIni={hariIni} jaga={jaga} onTutup={() => setUbah(null)} onJadi={(t) => { setUbah(null); ulang(); kabar(t); }} />}
        </div>
    );
}
/** `dialog` = formulir lain sedang terbuka di atasnya; penjaga isian kembali ke formulir ini sesudah dialog itu ditutup. */
function FormSetelan({ d, bisa, jaga, dialog, onJadi }: { d: Isi; bisa: boolean; jaga: Dasar["jaga"]; dialog: boolean; onJadi: () => void }) {
    const semula = { minimum: d.setelan.minimum === null ? "" : angka(d.setelan.minimum, 2), akun: Object.fromEntries(d.akun.map((a) => [a.akun, a.jenis])) as Record<string, JenisAkun> };
    const [f, setF] = useState(semula), [sibuk, setSibuk] = useState(false), [salah, setSalah] = useState(""), berubah = JSON.stringify(f) !== JSON.stringify(semula), minimum = f.minimum.trim() ? angkaIsian(f.minimum) : null, galat = f.minimum.trim() && (minimum === null || minimum < 0) ? "Isi dengan angka rupiah" : undefined;
    useIsian(jaga, berubah && !dialog);
    async function simpan() {
        setSibuk(true); setSalah("");
        try { await tindak("setelan", { minimum, akun: f.akun, versi: d.setelan.versi }); jaga.isian(false); onJadi(); } catch (e) { setSalah(pesan(e)); }
        setSibuk(false);
    }
    return (
        <Section title="Saldo minimum dan akun" subtitle={bisa ? "Akun yang tidak dihitung tidak ikut di uang yang bisa dipakai" : "Hanya Kepala Finance yang bisa mengubahnya"}>
            <fieldset disabled={!bisa} className="fi-sect-in grid gap-4" style={{ border: 0, margin: 0, minWidth: 0 }}>
                <div style={{ maxWidth: 360 }}><IsianRupiah label="Saldo minimum (Rp)" help="Peringatan muncul bila perkiraan saldo turun di bawah angka ini. Kosong berarti nol." error={galat} nilai={f.minimum} onUbah={(v) => setF({ ...f, minimum: v })} /></div>
                <div className="grid gap-3 sm:grid-cols-2">{d.akun.map((a) => <FormField key={a.akun} label={a.nama} help={`${a.akun}, buku Accurate ${rupiah(a.buku)}`}>{(x) => <select {...x} className="fi-input" value={f.akun[a.akun]} onChange={(e) => setF({ ...f, akun: { ...f.akun, [a.akun]: e.target.value as JenisAkun } })}>{(Object.keys(LABEL_AKUN) as JenisAkun[]).map((j) => <option key={j} value={j}>{LABEL_AKUN[j]}</option>)}</select>}</FormField>)}</div>
                {d.akun.length === 0 && <EmptyState title="Akun kas dan bank belum terbaca" message="Daftarnya dibaca dari Accurate tiap jam." />}
                {salah && <MessageStrip tone="neg" title="Belum tersimpan.">{salah}</MessageStrip>}
                {bisa && <div className="fi-btnrow"><Button variant="primary" busy={sibuk} disabled={!berubah || Boolean(galat)} disabledReason={galat ?? "Belum ada yang diubah"} onClick={() => void simpan()}>Simpan pengaturan</Button>{berubah && <Button variant="tertiary" onClick={() => setF(semula)}>Kembalikan</Button>}</div>}
            </fieldset>
        </Section>
    );
}
function FormRencana({ awal, akun, hariIni, jaga, onTutup, onJadi }: { awal: Partial<BarisRencana>; akun: Isi["akun"]; hariIni: string; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: (t: string) => void }) {
    const semula = { arah: awal.masuk ? "masuk" : "keluar", jenis: awal.jenis ?? "gaji" as BarisRencana["jenis"], keterangan: awal.keterangan ?? "", akun: akun.some((a) => a.akun === awal.akun) ? awal.akun! : akun.length === 1 ? akun[0].akun : "", nominal: awal.nominal ? angka(awal.nominal, 2) : "", mulai: awal.mulai ?? hariIni, ulang: awal.ulang ?? "bulanan" as BarisRencana["ulang"], sampai: awal.sampai ?? "", aktif: awal.aktif ?? true };
    const [f, setF] = useState(semula), [id] = useState(() => awal.id ?? crypto.randomUUID()), nominal = angkaIsian(f.nominal), masuk = f.arah === "masuk";
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={awal.id ? `Ubah ${awal.keterangan}` : "Tambah pengeluaran atau penerimaan"} description="Pembelian barang dan pelunasan toko tidak perlu diisi, keduanya sudah diambil dari Accurate." confirmLabel="Simpan"
            confirmDisabled={!f.keterangan.trim() ? "Isi keterangannya" : !f.akun && f.aktif ? "Pilih rekeningnya" : nominal === null || nominal <= 0 ? "Isi nominalnya" : !f.mulai ? "Isi tanggalnya" : f.sampai && f.sampai < f.mulai ? "Tanggal akhir sebelum tanggal mulai" : undefined}
            onConfirm={async () => { await tindak("rencana", { id, masuk, jenis: masuk ? "lain" : f.jenis, keterangan: f.keterangan, akun: f.akun || awal.akun, nominal, mulai: f.mulai, ulang: f.ulang, sampai: f.ulang === "sekali" ? null : f.sampai || null, aktif: f.aktif, versi: awal.versi ?? "" }); onJadi(`${f.keterangan.trim()} tersimpan.`); }}>
            <Isian><FormField label="Arah uang" required>{(a) => <select {...a} className="fi-input" value={f.arah} onChange={(e) => setF({ ...f, arah: e.target.value })}><option value="keluar">Uang keluar</option><option value="masuk">Uang masuk selain pelunasan toko</option></select>}</FormField>
                {!masuk && <FormField label="Jenis" required>{(a) => <select {...a} className="fi-input" value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value as BarisRencana["jenis"] })}>{(Object.keys(JENIS_RENCANA) as BarisRencana["jenis"][]).map((j) => <option key={j} value={j}>{JENIS_RENCANA[j]}</option>)}</select>}</FormField>}
                <FormField label="Keterangan" required>{(a) => <input {...a} className="fi-input" maxLength={300} value={f.keterangan} onChange={(e) => setF({ ...f, keterangan: e.target.value })} />}</FormField><IsianRupiah label="Nominal (Rp)" required nilai={f.nominal} onUbah={(v) => setF({ ...f, nominal: v })} />
                <FormField label={masuk ? "Masuk ke" : "Dibayar dari"} required help="Dihitung sejak saldo rekening ini dikonfirmasi.">{(a) => <select {...a} className="fi-input" value={f.akun} onChange={(e) => setF({ ...f, akun: e.target.value })}><option value="">Pilih rekening atau kas</option>{akun.map((x) => <option key={x.akun} value={x.akun}>{x.nama}</option>)}</select>}</FormField>
                <FormField label="Berulang" required>{(a) => <select {...a} className="fi-input" value={f.ulang} onChange={(e) => setF({ ...f, ulang: e.target.value as BarisRencana["ulang"] })}>{(Object.keys(ULANG) as BarisRencana["ulang"][]).map((u) => <option key={u} value={u}>{ULANG[u]}</option>)}</select>}</FormField>
                <FormField label={f.ulang === "sekali" ? "Tanggal" : "Tanggal pertama"} required>{(a) => <input {...a} type="date" className="fi-input" value={f.mulai} onChange={(e) => setF({ ...f, mulai: e.target.value })} />}</FormField>
                {f.ulang !== "sekali" && <FormField label="Berakhir" help="Kosong berarti terus berulang.">{(a) => <input {...a} type="date" className="fi-input" min={f.mulai} value={f.sampai} onChange={(e) => setF({ ...f, sampai: e.target.value })} />}</FormField>}</Isian>
            {awal.id && <label className="fi-check"><input type="checkbox" checked={!f.aktif} onChange={(e) => setF({ ...f, aktif: !e.target.checked })} /> Berhenti dihitung</label>}
        </DialogIsian>
    );
}
