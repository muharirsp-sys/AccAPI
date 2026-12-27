/*
 * Tujuan: Isian Pemeriksaan untuk temuan (owner Q592-Q595, Q626, Q629): membuat temuan, menjalankan satu langkah, mengubah nilai dan penanggung jawab, dan menulis catatan. Nilainya dipisah supaya transaksi yang diperiksa tidak terbaca sebagai kerugian.
 * Caller: ./Perlu, ./Temuan, ./Jadwal. Dependensi: POST temuan|langkah|ubah|catatan, ./bersama. Main Functions: FormTemuan (default), FormLangkah, FormUbah, FormCatatan. Side Effects: HTTP, kamera.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian } from "@/app/(dashboard)/gudang/bersama";
import { IsianRupiah } from "@/app/(dashboard)/kas-bank/bersama";
import { IsianPanjang, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { FormField } from "@/components/fiori/interactive";
import { LANGKAH, NILAI_TEMUAN, type LangkahTemuan, type NilaiTemuan } from "@/lib/periksa/aturan";
import type { Rinci } from "@/lib/periksa/lihat";
import { IsianFoto, PilihBagian, keRupiah, tindak, type Dasar, type Foto } from "./bersama";

type Dialog = { jaga: Dasar["jaga"]; onTutup: () => void };
type Kunci = keyof NilaiTemuan;
const KUNCI = Object.keys(NILAI_TEMUAN) as Kunci[], teksNilai = (n: number | null | undefined) => (n === null || n === undefined ? "" : angka(n)), dokumen = (s: string) => s.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean), baruId = () => crypto.randomUUID();
/** NaN = ada yang bukan angka; pesan pertama yang harus dibetulkan. */
const salahNilai = (n: NilaiTemuan) => (KUNCI.some((k) => Number.isNaN(n[k])) ? "Ada nilai yang bukan angka" : (n.kembali ?? 0) > (n.terbukti ?? 0) ? "Yang sudah kembali tidak bisa lebih besar daripada rugi yang terbukti" : undefined);
const keNilai = (f: Partial<Record<Kunci, string>>) => Object.fromEntries(KUNCI.map((k) => [k, keRupiah(f[k] ?? "")])) as NilaiTemuan;
const Terkait = ({ nilai, onUbah }: { nilai: string; onUbah: (v: string) => void }) => <IsianPanjang label="Nomor dokumen terkait" help="Satu nomor tiap baris, paling banyak 30. Bisa dicari di Telusuri dokumen." maks={4000} nilai={nilai} onUbah={onUbah} />;

export default function FormTemuan({ awal, tambahan, jaga, onTutup, onJadi }: Dialog & { awal: { judul?: string; uraian?: string; bagian?: string; terkait?: readonly string[]; transaksi?: number | null }; tambahan: { asal?: object; butirId?: string; sebelumId?: string }; onJadi: (nomor: string) => void }) {
    const semula = { judul: (awal.judul ?? "").slice(0, 160), uraian: awal.uraian ?? "", bagian: awal.bagian ?? "", terkait: (awal.terkait ?? []).join("\n"), transaksi: teksNilai(awal.transaksi), selisih: "", kemungkinan: "", rahasia: false }, [f, setF] = useState(semula), [foto, setFoto] = useState<Foto>(null), [id] = useState(baruId), nilai = keNilai({ transaksi: f.transaksi, selisih: f.selisih, kemungkinan: f.kemungkinan });
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula) || foto !== null} open onClose={onTutup} title="Buat temuan" description="Mulai sebagai indikasi. Belum terlihat oleh bagian yang terkait sampai dinyatakan terbukti." confirmLabel="Buat temuan"
            confirmDisabled={!f.judul.trim() ? "Tulis judulnya" : !f.uraian.trim() ? "Tulis yang terlihat" : !f.bagian ? "Pilih bagian yang terkait" : dokumen(f.terkait).length > 30 ? "Paling banyak 30 dokumen" : salahNilai(nilai)}
            onConfirm={async () => { const r = await tindak("temuan", { id, judul: f.judul, uraian: f.uraian, bagian: f.bagian, terkait: dokumen(f.terkait), nilai, rahasia: f.rahasia, ...tambahan }, foto); onJadi(String(r.nomor)); }}>
            <FormField label="Judul" required>{(a) => <input {...a} className="fi-input" maxLength={160} value={f.judul} onChange={(e) => setF({ ...f, judul: e.target.value })} />}</FormField>
            <IsianPanjang label="Yang terlihat" required help="Tulis faktanya: dokumen, tanggal, dan nilainya. Jangan menyimpulkan siapa yang salah." baris={4} maks={2000} nilai={f.uraian} onUbah={(uraian) => setF({ ...f, uraian })} />
            <PilihBagian nilai={f.bagian} onUbah={(bagian) => setF({ ...f, bagian })} />
            <Isian>{(["transaksi", "selisih", "kemungkinan"] as const).map((k) => <IsianRupiah key={k} label={NILAI_TEMUAN[k]} nilai={f[k]} onUbah={(v) => setF({ ...f, [k]: v })} />)}</Isian>
            <Terkait nilai={f.terkait} onUbah={(terkait) => setF({ ...f, terkait })} />
            <IsianFoto foto={foto} onFoto={setFoto} judul={f.judul || "Bukti temuan"} />
            <label className="fi-check"><input type="checkbox" checked={f.rahasia} onChange={(e) => setF({ ...f, rahasia: e.target.checked })} /> Rahasia, hanya terlihat oleh saya dan yang diberi izin membuka temuan rahasia</label>
        </DialogIsian>
    );
}
type Orang = Rinci["pic"];
const PilihPic = ({ pic, nilai, onUbah }: { pic: Orang; nilai: string; onUbah: (v: string) => void }) => <FormField label="Penanggung jawab" required help={pic.length ? undefined : "Belum ada yang bisa dipilih. Beri izin menjawab temuan lewat Kelola Akses Grup."}>{(a) => <select {...a} className="fi-input" value={nilai} onChange={(e) => onUbah(e.target.value)}><option value="">Pilih orang</option>{pic.map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}</select>}</FormField>;
const Target = ({ nilai, min, onUbah }: { nilai: string; min: string; onUbah: (v: string) => void }) => <FormField label="Target selesai" required>{(a) => <input {...a} type="date" min={min} className="fi-input" value={nilai} onChange={(e) => onUbah(e.target.value)} />}</FormField>;
export function FormLangkah({ d, langkah, hariIni, saya, jaga, onTutup, onJadi }: Dialog & { d: Rinci; langkah: LangkahTemuan; hariIni: string; saya: string; onJadi: () => void }) {
    const l = LANGKAH[langkah], [f, setF] = useState({ catatan: "", picId: "", target: "" }), [foto, setFoto] = useState<Foto>(null), [id] = useState(baruId), bukti = langkah === "buktikan";
    return (
        <DialogIsian jaga={jaga} terisi={Boolean(f.catatan || f.picId || f.target || foto)} open onClose={onTutup} title={`${l.label}?`} description={`${d.temuan.nomor}, ${d.temuan.judul}`} confirmLabel={l.label} confirmDisabled={!f.catatan.trim() ? `Isi: ${l.tulis.toLowerCase()}` : bukti && !f.picId ? "Pilih penanggung jawabnya" : bukti && (!f.target || f.target < hariIni) ? "Pilih target selesai mulai hari ini" : undefined}
            onConfirm={async () => { await tindak("langkah", { id, temuanId: d.temuan.id, langkah, ...f, target: f.target || null }, foto); onJadi(); }}>
            <IsianPanjang label={l.tulis} required baris={4} maks={2000} nilai={f.catatan} onUbah={(catatan) => setF({ ...f, catatan })} />
            {bukti && <Isian><PilihPic pic={d.pic.filter((p) => p.id !== saya)} nilai={f.picId} onUbah={(picId) => setF({ ...f, picId })} /><Target nilai={f.target} min={hariIni} onUbah={(target) => setF({ ...f, target })} /></Isian>}
            <IsianFoto foto={foto} onFoto={setFoto} judul={d.temuan.nomor} />
        </DialogIsian>
    );
}
export function FormUbah({ d, hariIni, saya, jaga, onTutup, onJadi }: Dialog & { d: Rinci; hariIni: string; saya: string; onJadi: () => void }) {
    const t = d.temuan, tutup = t.status === "selesai", semula = { bagian: t.bagian, terkait: t.terkait.join("\n"), picId: t.picId ?? "", target: t.target ?? "", catatan: "", ...Object.fromEntries(KUNCI.map((k) => [k, teksNilai(t[k])])) as Record<Kunci, string> }, [f, setF] = useState(semula), [id] = useState(baruId), nilai = keNilai(f), berubah = JSON.stringify({ ...f, catatan: "" }) !== JSON.stringify(semula);
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={tutup ? "Catat uang yang kembali" : "Ubah temuan"} description={`${t.nomor}, ${t.judul}`} confirmLabel="Simpan perubahan"
            confirmDisabled={salahNilai(nilai) ?? (!berubah ? "Belum ada yang diubah" : !tutup && !f.bagian ? "Pilih bagian yang terkait" : dokumen(f.terkait).length > 30 ? "Paling banyak 30 dokumen" : !tutup && t.picId && (!f.picId || !f.target || (f.target !== t.target && f.target < hariIni)) ? "Pilih penanggung jawab dan target selesai mulai hari ini" : !f.catatan.trim() ? "Tulis alasan perubahannya" : undefined)}
            onConfirm={async () => { await tindak("ubah", { id, temuanId: t.id, versi: t.versi, catatan: f.catatan, bagian: f.bagian, terkait: dokumen(f.terkait), picId: f.picId, target: f.target || null, nilai }); onJadi(); }}>
            {!tutup && <PilihBagian nilai={f.bagian} onUbah={(bagian) => setF({ ...f, bagian })} />}
            {!tutup && t.picId && <Isian><PilihPic pic={d.pic.filter((p) => p.id !== saya)} nilai={f.picId} onUbah={(picId) => setF({ ...f, picId })} /><Target nilai={f.target} min={hariIni} onUbah={(target) => setF({ ...f, target })} /></Isian>}
            <Isian>{(tutup ? ["kembali"] as const : KUNCI).map((k) => <IsianRupiah key={k} label={NILAI_TEMUAN[k]} nilai={f[k]} onUbah={(v) => setF({ ...f, [k]: v })} />)}</Isian>
            {!tutup && <Terkait nilai={f.terkait} onUbah={(terkait) => setF({ ...f, terkait })} />}
            <IsianPanjang label="Alasan perubahan" required maks={2000} nilai={f.catatan} onUbah={(catatan) => setF({ ...f, catatan })} />
        </DialogIsian>
    );
}
export function FormCatatan({ d, catat, jaga, onTutup, onJadi }: Dialog & { d: Rinci; catat: boolean; onJadi: () => void }) {
    const [f, setF] = useState({ catatan: "", dalam: false }), [foto, setFoto] = useState<Foto>(null), [id] = useState(baruId);
    return (
        <DialogIsian jaga={jaga} terisi={Boolean(f.catatan || foto)} open onClose={onTutup} title="Tulis catatan" description={`${d.temuan.nomor}, ${d.temuan.judul}`} confirmLabel="Simpan catatan" confirmDisabled={f.catatan.trim() ? undefined : "Tulis catatannya"} onConfirm={async () => { await tindak("catatan", { id, temuanId: d.temuan.id, ...f }, foto); onJadi(); }}>
            <IsianPanjang label="Catatan" required baris={4} maks={2000} nilai={f.catatan} onUbah={(catatan) => setF({ ...f, catatan })} />
            <IsianFoto foto={foto} onFoto={setFoto} judul={d.temuan.nomor} />
            {catat && <label className="fi-check"><input type="checkbox" checked={f.dalam} onChange={(e) => setF({ ...f, dalam: e.target.checked })} /> Hanya untuk pemeriksa, tidak terlihat penanggung jawabnya</label>}
        </DialogIsian>
    );
}
