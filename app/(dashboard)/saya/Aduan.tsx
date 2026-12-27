/*
 * Tujuan: Pengaduan rahasia (owner Q438): pelapor memilih siapa yang menerima, mengikuti perkembangannya, dan bisa mengalihkannya; penerima menulis penanganannya. HRD lain tidak melihat isinya.
 * Caller: ./Saya. Dependensi: GET ?bagian=aduan + POST aduan|tulisAduan|alihkanAduan /api/saya, lib/hr/aturan. Main Functions: Aduan (default). Side Effects: HTTP.
 */
"use client";

import { useCallback, useState } from "react";
import { DialogIsian, POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Pilih, PilihOrang, daftarIsi, uuid, type Kirim } from "@/app/(dashboard)/karyawan/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, Section, StatusBadge, type Tone } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import type { daftarAduan } from "@/lib/hr/aduan";
import { KATEGORI_ADUAN, STATUS_ADUAN, type StatusAduan } from "@/lib/hr/aturan";
import { waktuWita } from "@/lib/tampil";

type Satu = Awaited<ReturnType<typeof daftarAduan>>[number];
type Orang = { id: string; nama: string };
type Dialog = { jenis: "baru" } | { jenis: "tulis" | "alih"; x: Satu };
const NADA: Record<StatusAduan, Tone> = { baru: "warn", diproses: "info", selesai: "pos" };
/** `milik` kosong = akun tanpa data karyawan, yang hanya menerima pengaduan. */
export default function Aduan({ milik, penerima, terima, jaga, kirim, onSelesai }: { milik?: Satu[]; penerima: Orang[]; terima: boolean; jaga: Jaga; kirim: Kirim; onSelesai: (teks: string) => void }) {
    const [di, setDi] = useState<Dialog | null>(null), jadi = (teks: string) => { setDi(null); onSelesai(teks); }, baru = penerima.length ? <Button onClick={() => setDi({ jenis: "baru" })}>Buat pengaduan</Button> : undefined;
    return (
        <div className="grid gap-4">
            {terima && <Masuk onTulis={(x) => setDi({ jenis: "tulis", x })} kunci={di === null} />}
            {milik && <Section title="Pengaduan saya" subtitle="Hanya terbaca Anda dan penerima yang Anda pilih" actions={milik.length ? baru : undefined}>
                {!milik.length ? <EmptyState title="Belum ada pengaduan" message={penerima.length ? "Pilih sendiri siapa yang menerimanya. Petugas HRD lain tidak bisa membukanya." : "Perusahaan belum menunjuk penerima pengaduan."} action={baru} /> : <ul style={POLOS}>{milik.map((x) => <Isi key={x.id} x={x}><Button onClick={() => setDi({ jenis: "tulis", x })}>Tambah keterangan</Button>{penerima.some((p) => p.id !== x.penerimaId) && <Button variant="tertiary" onClick={() => setDi({ jenis: "alih", x })}>Alihkan penerima</Button>}</Isi>)}</ul>}
            </Section>}
            {di?.jenis === "baru" && <Baru penerima={penerima} jaga={jaga} kirim={kirim} onTutup={() => setDi(null)} onJadi={jadi} />}
            {di?.jenis === "tulis" && <Tulisan x={di.x} jaga={jaga} kirim={kirim} onTutup={() => setDi(null)} onJadi={jadi} />}
            {di?.jenis === "alih" && <Alih x={di.x} penerima={penerima} jaga={jaga} kirim={kirim} onTutup={() => setDi(null)} onJadi={jadi} />}
        </div>
    );
}
const Isi = ({ x, children }: { x: Satu; children: React.ReactNode }) => (
    <Baris judul={KATEGORI_ADUAN[x.kategori]} ket={`${x.nomor}, ${waktuWita(x.dibuatPada)} WITA, ${x.pelapor ? `dari ${x.pelapor}` : `untuk ${x.penerima}`}`} lencana={<StatusBadge tone={NADA[x.status]}>{STATUS_ADUAN[x.status]}</StatusBadge>}>
        <p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{x.uraian}</p>
        {x.kejadian.length > 0 && <ul className="fi-small" style={{ listStyle: "none", margin: 0, padding: 0 }}>{x.kejadian.map((e) => <li key={e.id} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{waktuWita(e.pada)}, {e.oleh}: {e.catatan}</li>)}</ul>}
        <span className="fi-btnrow fi-btnrow--teks">{children}</span>
    </Baris>
);
/** `kunci` berganti saat dialog ditutup, jadi daftarnya dibaca ulang sesudah menulis. */
function Masuk({ onTulis, kunci }: { onTulis: (x: Satu) => void; kunci: boolean }) {
    const [load, ulang] = useLoad(useCallback(() => { void kunci; return baca("/api/saya?bagian=aduan", (j) => j.rows as Satu[], "Pengaduan gagal dimuat."); }, [kunci]), { pertahankan: true });
    if (!load.data) return <Tunggu load={load} ulang={ulang} label="Pengaduan" />;
    return <Section title="Pengaduan untuk saya" subtitle={load.data.length ? `${load.data.filter((x) => x.status !== "selesai").length} belum selesai` : undefined}>{!load.data.length ? <EmptyState title="Belum ada pengaduan yang masuk" message="Yang ditujukan kepada Anda tampil di sini." /> : <ul style={POLOS}>{load.data.map((x) => <Isi key={x.id} x={x}><Button onClick={() => onTulis(x)}>Tulis penanganan</Button></Isi>)}</ul>}</Section>;
}
type Bentuk = { jaga: Jaga; kirim: Kirim; onTutup: () => void; onJadi: (teks: string) => void };
function Baru({ penerima, jaga, kirim, onTutup, onJadi }: Bentuk & { penerima: Orang[] }) {
    const semula = { kategori: "", uraian: "", penerimaId: "" }, [f, setF] = useState(semula), [id] = useState(uuid);
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title="Buat pengaduan" description="Nama Anda terlihat oleh penerimanya. Orang lain, termasuk petugas HRD yang tidak Anda pilih, tidak bisa membukanya." confirmLabel="Kirim pengaduan" confirmDisabled={!f.kategori ? "Pilih tentang apa" : !f.uraian.trim() ? "Tulis masalahnya" : !f.penerimaId ? "Pilih penerimanya" : undefined}
            onConfirm={async () => { const r = await kirim("aduan", { id, ...f }); onJadi(`Pengaduan ${String(r.nomor)} terkirim.`); }}>
            <Pilih label="Tentang" isi={daftarIsi(KATEGORI_ADUAN)} nilai={f.kategori} onUbah={(kategori) => setF({ ...f, kategori })} />
            <IsianPanjang label="Apa yang terjadi" required baris={5} maks={4000} nilai={f.uraian} onUbah={(uraian) => setF({ ...f, uraian })} />
            <PilihOrang label="Penerima" orang={penerima} nilai={f.penerimaId} onUbah={(penerimaId) => setF({ ...f, penerimaId })} />
        </DialogIsian>
    );
}
function Tulisan({ x, jaga, kirim, onTutup, onJadi }: Bentuk & { x: Satu }) {
    const [catatan, setCatatan] = useState(""), [selesai, setSelesai] = useState(false), [id] = useState(uuid), menerima = x.pelapor !== "";
    return (
        <DialogIsian jaga={jaga} terisi={catatan !== ""} open onClose={onTutup} title={menerima ? "Tulis penanganan" : "Tambah keterangan"} description={`${x.nomor}, ${KATEGORI_ADUAN[x.kategori].toLowerCase()}.${!menerima && x.status === "selesai" ? " Pengaduan ini dibuka lagi." : ""}`} confirmLabel="Simpan" confirmDisabled={catatan.trim() ? undefined : "Tulis keterangannya"}
            onConfirm={async () => { await kirim("tulisAduan", { id, aduanId: x.id, catatan, status: menerima ? (selesai ? "selesai" : "diproses") : null }); onJadi("Keterangan tersimpan."); }}>
            <IsianPanjang label={menerima ? "Penanganan" : "Keterangan"} required baris={4} maks={4000} nilai={catatan} onUbah={setCatatan} />
            {menerima && <label className="fi-check"><input type="checkbox" checked={selesai} onChange={(e) => setSelesai(e.target.checked)} /> Pengaduan ini sudah selesai</label>}
        </DialogIsian>
    );
}
function Alih({ x, penerima, jaga, kirim, onTutup, onJadi }: Bentuk & { x: Satu; penerima: Orang[] }) {
    const [ke, setKe] = useState("");
    return <DialogIsian jaga={jaga} terisi={ke !== ""} open onClose={onTutup} title="Alihkan penerima" description={`${x.penerima} tidak lagi bisa membuka ${x.nomor} sesudah dialihkan.`} confirmLabel="Alihkan" confirmDisabled={ke ? undefined : "Pilih penerima barunya"} onConfirm={async () => { await kirim("alihkanAduan", { id: x.id, penerimaId: ke }); onJadi("Penerima pengaduan sudah diganti."); }}><PilihOrang label="Penerima baru" orang={penerima} kecuali={x.penerimaId} nilai={ke} onUbah={setKe} /></DialogIsian>;
}
