/*
 * Tujuan: Isian jurnal koreksi (owner Q562, Q565) dan aturan akun (Q563). Debit harus sama dengan kredit sebelum bisa diusulkan; tidak ada yang dikirim ke Accurate.
 * Caller: ./Jurnal. Dependensi: POST rancang|usulAturan, lib/buku/aturan uraiBarisJurnal, ./bersama. Main Functions: FormKoreksi, FormAturan. Side Effects: HTTP.
 */
"use client";

import { useMemo, useState } from "react";
import { DialogIsian, Isian } from "@/app/(dashboard)/gudang/bersama";
import { IsianRupiah } from "@/app/(dashboard)/kas-bank/bersama";
import { angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { MAKS_BARIS_JURNAL, uraiBarisJurnal } from "@/lib/buku/aturan";
import type { Jurnal } from "@/lib/buku/jurnal";
import { IsianPanjang, tindak, uang, type Dasar } from "./bersama";
import type { Isi } from "./Jurnal";

type BarisIsian = { kunci: number; akun: string; debit: string; kredit: string };
const baru = (kunci: number): BarisIsian => ({ kunci, akun: "", debit: "", kredit: "" }), nilai = (b: BarisIsian) => { const d = b.debit.trim() ? angkaIsian(b.debit) : 0, k = b.kredit.trim() ? angkaIsian(b.kredit) : 0; return d === null || k === null || d < 0 || k < 0 || (d > 0 && k > 0) ? Number.NaN : d - k; };
const PilihAkun = ({ label, akun, nilai: v, onUbah }: { label: string; akun: Isi["akun"]; nilai: string; onUbah: (v: string) => void }) => <FormField label={label} required>{(a) => <select {...a} className="fi-input" value={v} onChange={(e) => onUbah(e.target.value)}><option value="">Pilih akun</option>{akun.map((x) => <option key={x.no} value={x.no}>{x.no} {x.nama}</option>)}</select>}</FormField>;
export function FormKoreksi({ d, dari, jaga, onTutup, onJadi }: { d: Isi; dari?: Jurnal; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: () => void }) {
    const semula = { tanggal: "", divisi: dari?.divisi ?? "", keterangan: dari ? `Koreksi ${dari.nomor}` : "", alasan: "", bukti: "" }, [f, setF] = useState(semula), [baris, setBaris] = useState<BarisIsian[]>([baru(0), baru(1)]), [id] = useState(() => crypto.randomUUID());
    const akun = useMemo(() => new Map(d.akun.map((a) => [a.no, a.nama])), [d.akun]), isi = baris.map((b) => ({ akun: b.akun, nilai: nilai(b) })), u = uraiBarisJurnal(isi, akun), jumlah = (tanda: 1 | -1) => isi.reduce((t, b) => t + Math.max(0, (b.nilai || 0) * tanda), 0), ubah = (k: number, x: Partial<BarisIsian>) => setBaris(baris.map((b) => (b.kunci === k ? { ...b, ...x } : b)));
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula) || baris.length > 2 || baris.some((b) => b.akun || b.debit || b.kredit)} open onClose={onTutup} title="Usulkan jurnal koreksi" facts={[["Jumlah debit", uang(jumlah(1))], ["Jumlah kredit", uang(jumlah(-1))]]} confirmLabel="Kirim usulan"
            confirmDisabled={!f.tanggal ? "Pilih tanggal jurnalnya" : !f.divisi ? "Pilih divisinya" : !f.keterangan.trim() ? "Tulis keterangan jurnalnya" : !f.alasan.trim() ? "Tulis alasannya" : "error" in u ? u.error : undefined}
            onConfirm={async () => { await tindak("rancang", { id, ...f, asal: dari?.nomor ?? "", baris: isi }); onJadi(); }}>
            <Isian>
                <FormField label="Tanggal jurnal" required>{(a) => <input {...a} type="date" className="fi-input" value={f.tanggal} onChange={(e) => setF({ ...f, tanggal: e.target.value })} />}</FormField>
                <FormField label="Divisi" required>{(a) => <select {...a} className="fi-input" value={f.divisi} onChange={(e) => setF({ ...f, divisi: e.target.value })}><option value="">Pilih divisi</option>{d.divisi.map((x) => <option key={x}>{x}</option>)}</select>}</FormField>
            </Isian>
            <FormField label="Keterangan jurnal" required>{(a) => <input {...a} className="fi-input" maxLength={300} value={f.keterangan} onChange={(e) => setF({ ...f, keterangan: e.target.value })} />}</FormField>
            {baris.map((b, i) => (
                <fieldset key={b.kunci} style={{ border: 0, borderTop: "1px solid var(--line)", padding: "12px 0 0", margin: 0, minWidth: 0, display: "grid", gap: 10 }}>
                    <legend className="fi-label" style={{ float: "left", padding: 0 }}>Baris {i + 1}</legend>
                    <PilihAkun label="Akun" akun={d.akun} nilai={b.akun} onUbah={(x) => ubah(b.kunci, { akun: x })} />
                    <div className="grid gap-3" style={{ gridTemplateColumns: "1fr 1fr" }}><IsianRupiah label="Debit" nilai={b.debit} onUbah={(debit) => ubah(b.kunci, { debit, ...(debit ? { kredit: "" } : {}) })} /><IsianRupiah label="Kredit" nilai={b.kredit} onUbah={(kredit) => ubah(b.kunci, { kredit, ...(kredit ? { debit: "" } : {}) })} /></div>
                    {baris.length > 2 && <span className="fi-btnrow"><Button variant="tertiary" aria-label={`Hapus baris ${i + 1}`} onClick={() => setBaris(baris.filter((x) => x.kunci !== b.kunci))}>Hapus baris</Button></span>}
                </fieldset>))}
            <span className="fi-btnrow"><Button disabled={baris.length >= MAKS_BARIS_JURNAL} disabledReason={`Paling banyak ${MAKS_BARIS_JURNAL} baris`} onClick={() => setBaris([...baris, baru(Math.max(...baris.map((b) => b.kunci)) + 1)])}>Tambah baris</Button></span>
            <IsianPanjang label="Alasan" required nilai={f.alasan} onUbah={(alasan) => setF({ ...f, alasan })} />
            <FormField label="Bukti" help="Nomor dokumen atau tempat berkasnya. Boleh dikosongkan.">{(a) => <input {...a} className="fi-input" maxLength={500} value={f.bukti} onChange={(e) => setF({ ...f, bukti: e.target.value })} />}</FormField>
        </DialogIsian>
    );
}
export function FormAturan({ d, jaga, onTutup, onJadi }: { d: Isi; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: () => void }) {
    const semula = { kata: "", divisi: "", akun: "", lain: "", alasan: "", mulai: d.hariIni, sampai: "" }, [f, setF] = useState(semula), [id] = useState(() => crypto.randomUUID());
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title="Tambah aturan akun" description="Berlaku sesudah disetujui. Jurnal yang berbeda hanya ditandai, tidak diubah." confirmLabel="Kirim usulan"
            confirmDisabled={f.kata.trim().length < 3 ? "Tulis kata kuncinya, sedikitnya 3 huruf" : !f.akun ? "Pilih akunnya" : !f.alasan.trim() ? "Tulis alasannya" : !f.mulai || (f.sampai && f.sampai < f.mulai) ? "Betulkan masa berlakunya" : undefined}
            onConfirm={async () => { const { lain, ...x } = f; await tindak("usulAturan", { id, ...x, akun: [...new Set([f.akun, lain].filter(Boolean))].join(","), sampai: f.sampai || null }); onJadi(); }}>
            <FormField label="Kata di keterangan jurnal" required help="Contoh: listrik">{(a) => <input {...a} className="fi-input" autoComplete="off" maxLength={80} value={f.kata} onChange={(e) => setF({ ...f, kata: e.target.value })} />}</FormField>
            <PilihAkun label="Akun yang benar" akun={d.akun} nilai={f.akun} onUbah={(akun) => setF({ ...f, akun })} />
            <FormField label="Akun lain yang juga boleh">{(a) => <select {...a} className="fi-input" value={f.lain} onChange={(e) => setF({ ...f, lain: e.target.value })}><option value="">Tidak ada</option>{d.akun.map((x) => <option key={x.no} value={x.no}>{x.no} {x.nama}</option>)}</select>}</FormField>
            <Isian>
                <FormField label="Divisi">{(a) => <select {...a} className="fi-input" value={f.divisi} onChange={(e) => setF({ ...f, divisi: e.target.value })}><option value="">Semua divisi</option>{d.divisi.map((x) => <option key={x}>{x}</option>)}</select>}</FormField>
                <FormField label="Berlaku mulai" required>{(a) => <input {...a} type="date" className="fi-input" value={f.mulai} onChange={(e) => setF({ ...f, mulai: e.target.value })} />}</FormField>
                <FormField label="Berlaku sampai" help="Kosongkan bila belum ada akhirnya.">{(a) => <input {...a} type="date" min={f.mulai} className="fi-input" value={f.sampai} onChange={(e) => setF({ ...f, sampai: e.target.value })} />}</FormField>
            </Isian>
            <IsianPanjang label="Alasan" required nilai={f.alasan} onUbah={(alasan) => setF({ ...f, alasan })} />
        </DialogIsian>
    );
}
