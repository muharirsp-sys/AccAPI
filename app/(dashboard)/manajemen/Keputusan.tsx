/*
 * Tujuan: Manajemen, bagian Keputusan (owner Q272, Q273): masalah, putusan, penanggung jawab, target, lalu hasilnya. Angka saat diputuskan dan angka sekarang diambil sendiri dari Accurate, jadi hasilnya tidak bergantung pada ingatan.
 * Caller: ./Manajemen. Dependensi: GET /api/manajemen?bagian=keputusan, POST keputusan|evaluasi, ./bersama. Main Functions: Keputusan (default), FormKeputusan, FormEvaluasi. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu, angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, EmptyState, KeyValues, Section, StatusBadge, type Tone } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { HASIL, UKURAN, tercapai, type Hasil, type Ukuran } from "@/lib/manajemen/aturan";
import type { IsiKeputusan, KeputusanKini } from "@/lib/manajemen/lihat";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { angka, tindak, useManajemen, useSamar, type Dasar, type Hak } from "./bersama";

type Isi = IsiKeputusan & { hak: Hak; hariIni: string };
const NADA: Record<Hasil, Tone> = { berjalan: "info", berhasil: "pos", sebagian: "warn", gagal: "neg", batal: "neu" };
function useNilai() { const { uang, bagian } = useSamar(); return (u: Ukuran, n: number | null | undefined) => (n === null || n === undefined ? "Belum ada angkanya" : UKURAN[u].satuan === "rupiah" ? uang(n) : UKURAN[u].satuan === "persen" ? bagian(n) : angka(n)); }
export default function Keputusan({ kabar, jaga }: Dasar) {
    const [load, ulang] = useManajemen<Isi>({ bagian: "keputusan" }), d = load.data, [tambah, setTambah] = useState(false), [nilai, setNilai] = useState<KeputusanKini | null>(null), [lama, setLama] = useState(false), tulis = useNilai(), { teks } = useSamar();
    if (!d) return <Tunggu load={load} ulang={ulang} label="Keputusan" />;
    const tombol = d.hak.setuju ? <Button variant="primary" onClick={() => setTambah(true)}>Catat keputusan</Button> : undefined, jalan = d.rows.filter((r) => r.status === "berjalan"), selesai = d.rows.filter((r) => r.status !== "berjalan"), sampai = (r: KeputusanKini) => { const t = tercapai(r.ukuran, r.target, r.status === "berjalan" ? r.kini : r.hasil?.nilai ?? null); return t === null ? "" : t ? ", target tercapai" : ", target belum tercapai"; };
    const kartu = (r: KeputusanKini) => <li key={r.id} className="fi-sect-in" style={{ borderTop: "1px solid var(--line)", gap: 10 }}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "start", gap: "6px 16px" }}><div style={{ flex: "1 1 220px", minWidth: 0 }}><b>{teks(r.putusan)}</b><br /><span>{teks(r.masalah)}{r.divisi && ` (${r.divisi})`}</span></div>{r.lewat ? <StatusBadge tone="warn">Waktunya dievaluasi</StatusBadge> : <StatusBadge tone={NADA[r.status]}>{HASIL[r.status]}</StatusBadge>}</div>
        <KeyValues align="start" items={[["Alasan", teks(r.alasan)], ...(r.saran ? [["Usulan yang dibahas", teks(r.saran)] as [string, string]] : []), ["Penanggung jawab", r.pic], [UKURAN[r.ukuran].nama, `${tulis(r.ukuran, r.saat.nilai)} saat diputuskan, ${r.status === "berjalan" ? `sekarang ${tulis(r.ukuran, r.kini)}` : `${tulis(r.ukuran, r.hasil?.nilai)} saat dievaluasi`}${sampai(r)}`], ...(r.target !== null ? [["Target", tulis(r.ukuran, r.target)] as [string, string]] : []), ["Dievaluasi", tanggalWita(r.evaluasi)], ["Dicatat", `${r.dibuatNama}, ${waktuWita(r.dibuatPada)}`], ...(r.catatan ? [["Hasilnya", `${teks(r.catatan)} (${r.tutupNama})`] as [string, string]] : [])]} />
        {r.status === "berjalan" && d.hak.setuju && <div className="fi-btnrow"><Button onClick={() => setNilai(r)}>Evaluasi</Button></div>}
    </li>;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Keputusan" />
            <Section title="Keputusan yang berjalan" subtitle={jalan.length ? `${angka(jalan.length)} keputusan` : undefined} actions={jalan.length ? tombol : undefined}>{jalan.length ? <ul style={POLOS}>{jalan.map(kartu)}</ul> : <EmptyState title="Belum ada keputusan yang berjalan" message={d.hak.setuju ? "Catat keputusan rapat di sini. Angkanya diambil sendiri saat dicatat dan saat dievaluasi." : "Keputusan yang dicatat pimpinan tampil di sini."} action={tombol} />}</Section>
            {selesai.length > 0 && <Section title="Yang sudah dievaluasi" subtitle={`${angka(selesai.length)} keputusan`} actions={<Button variant="tertiary" aria-expanded={lama} onClick={() => setLama(!lama)}>{lama ? "Sembunyikan" : "Tampilkan"}</Button>}>{lama && <ul style={POLOS}>{selesai.map(kartu)}</ul>}</Section>}
            {tambah && <FormKeputusan d={d} jaga={jaga} onTutup={() => setTambah(false)} onJadi={() => { setTambah(false); ulang(); kabar("Keputusan tersimpan beserta angkanya saat ini."); }} />}
            {nilai && <FormEvaluasi r={nilai} jaga={jaga} onTutup={() => setNilai(null)} onJadi={() => { setNilai(null); ulang(); kabar("Hasil keputusan tersimpan."); }} />}
        </div>
    );
}
function FormKeputusan({ d, jaga, onTutup, onJadi }: { d: Isi; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: () => void }) {
    const semula = { masalah: "", divisi: "", ukuran: "untung" as Ukuran, saran: "", putusan: "", alasan: "", pic: "", target: "", evaluasi: "" }, [f, setF] = useState(semula), [id] = useState(() => crypto.randomUUID()), tulis = useNilai(), u = UKURAN[f.ukuran], n = f.target.trim() ? angkaIsian(f.target) : null, salah = Boolean(f.target.trim()) && (n === null || (u.satuan === "persen" && Math.abs(n) > 100));
    const besok = new Date(Date.parse(d.hariIni) + 86_400_000).toISOString().slice(0, 10), teks = (k: "masalah" | "putusan" | "alasan" | "saran", label: string, help?: string) => <FormField label={label} required={k !== "saran"} help={help}>{(a) => <textarea {...a} className="fi-input" rows={2} maxLength={500} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}</FormField>;
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title="Catat keputusan" factsAlign="start" facts={[[`${u.nama} sekarang`, tulis(f.ukuran, d.angka[f.divisi]?.[f.ukuran])]]} confirmLabel="Simpan keputusan"
            confirmDisabled={!f.masalah.trim() ? "Tulis masalahnya" : !f.putusan.trim() ? "Tulis keputusannya" : !f.alasan.trim() ? "Tulis alasannya" : !f.pic.trim() ? "Isi penanggung jawabnya" : !f.evaluasi || f.evaluasi < besok ? "Pilih tanggal evaluasi sesudah hari ini" : salah ? "Targetnya belum benar" : undefined}
            onConfirm={async () => { await tindak("keputusan", { id, ...f, target: n === null ? null : u.satuan === "persen" ? n / 100 : n }); onJadi(); }}>
            {teks("masalah", "Masalah")}{teks("saran", "Usulan yang dibahas", "Boleh dikosongkan.")}{teks("putusan", "Keputusan")}{teks("alasan", "Alasan")}
            <Isian>
                <FormField label="Divisi">{(a) => <select {...a} className="fi-input" value={f.divisi} onChange={(e) => setF({ ...f, divisi: e.target.value })}><option value="">Seluruh perusahaan</option>{d.divisi.map((x) => <option key={x}>{x}</option>)}</select>}</FormField>
                <FormField label="Penanggung jawab" required>{(a) => <input {...a} className="fi-input" maxLength={80} value={f.pic} onChange={(e) => setF({ ...f, pic: e.target.value })} />}</FormField>
                <FormField label="Dinilai dari">{(a) => <select {...a} className="fi-input" value={f.ukuran} onChange={(e) => setF({ ...f, ukuran: e.target.value as Ukuran, target: "" })}>{Object.entries(UKURAN).map(([k, v]) => <option key={k} value={k}>{v.nama}</option>)}</select>}</FormField>
                <FormField label={`Target (${u.satuan === "rupiah" ? "Rp" : u.satuan === "persen" ? "%" : "faktur"})`} help="Boleh dikosongkan." error={salah ? "Isi angka yang benar" : undefined}>{(a) => <input {...a} inputMode="decimal" autoComplete="off" className="fi-input" value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} />}</FormField>
                <FormField label="Tanggal evaluasi" required>{(a) => <input {...a} type="date" min={besok} className="fi-input" value={f.evaluasi} onChange={(e) => setF({ ...f, evaluasi: e.target.value })} />}</FormField>
            </Isian>
        </DialogIsian>
    );
}
function FormEvaluasi({ r, jaga, onTutup, onJadi }: { r: KeputusanKini; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: () => void }) {
    const [f, setF] = useState({ status: "", catatan: "" }), tulis = useNilai(), { teks } = useSamar();
    return (
        <DialogIsian jaga={jaga} terisi={Boolean(f.status || f.catatan)} open onClose={onTutup} title="Bagaimana hasilnya?" description={teks(r.putusan)} factsAlign="start" facts={[["Saat diputuskan", tulis(r.ukuran, r.saat.nilai)], ["Sekarang", tulis(r.ukuran, r.kini)], ...(r.target !== null ? [["Target", tulis(r.ukuran, r.target)] as [string, string]] : [])]} confirmLabel="Simpan hasil" confirmDisabled={!f.status ? "Pilih hasilnya" : !f.catatan.trim() ? "Tulis pelajarannya" : undefined} onConfirm={async () => { await tindak("evaluasi", { id: r.id, ...f }); onJadi(); }}>
            <FormField label="Hasil" required>{(a) => <select {...a} className="fi-input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">Pilih hasilnya</option>{(["berhasil", "sebagian", "gagal", "batal"] as const).map((k) => <option key={k} value={k}>{HASIL[k]}</option>)}</select>}</FormField>
            <FormField label="Yang terjadi dan pelajarannya" required help="Angkanya bisa berubah karena hal lain juga. Tulis apa yang benar-benar dikerjakan.">{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={500} value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} />}</FormField>
        </DialogIsian>
    );
}
