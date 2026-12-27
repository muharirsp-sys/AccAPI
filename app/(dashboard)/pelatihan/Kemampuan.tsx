/*
 * Tujuan: Kemampuan tiap orang dan rencana pengembangannya (owner Q421, Q422, Q435, Q436): yang belum sesuai kebutuhan jabatannya, pekerjaan penting yang hanya dikuasai satu orang, usulan pembimbing, dan rencana yang berjalan. Atasan hanya melihat timnya.
 * Caller: ./Pelatihan, ../saya/Kinerja (tim). Dependensi: GET ?bagian=kemampuan, POST kemampuan|catat|rencana|tutupRencana /api/pelatihan. Main Functions: Kemampuan (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Pilih, PilihOrang, Tanggal, Tulis, uuid } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { MANDIRI, TINGKAT, namaTingkat } from "@/lib/pelatihan/aturan";
import { tanggalWita } from "@/lib/tampil";
import { tindak, useLatih, type DaftarKemampuan } from "./bersama";

type D = DaftarKemampuan;
type Kurang = D["kurang"][number];
type Rencana = D["rencana"][number];
type Kemampuan = D["kemampuan"][number];
type Dialog = { jenis: "catat"; karyawanId?: string; kemampuanId?: string } | { jenis: "rencana"; k: Kurang } | { jenis: "tutup"; r: Rencana } | { jenis: "atur"; k?: Kemampuan };
const TINGKATAN = Object.entries(TINGKAT).map(([k, n]) => [k, `${k}, ${n.toLowerCase()}`] as const);
export default function Kemampuan({ kabar, jaga }: { kabar: (t: string) => void; jaga: Jaga }) {
    const [load, ulang] = useLatih<D>({ bagian: "kemampuan" }), d = load.data, [di, setDi] = useState<Dialog | null>(null), form = { jaga, onTutup: () => setDi(null), onJadi: (t: string) => { setDi(null); kabar(t); ulang(); } };
    const jalan = new Set(d?.rencana.filter((r) => r.status === "berjalan").map((r) => `${r.karyawanId} ${r.kemampuanId}`)), kurang = useSebagian(d?.kurang ?? [], "kurang"), orang = useSebagian((d?.orang ?? []).filter((o) => d?.milik.some((m) => m.karyawanId === o.id)), "orang");
    if (!d) return <Tunggu load={load} ulang={ulang} label="Kemampuan" />;
    const aktif = d.rencana.filter((r) => r.status === "berjalan"), lama = d.rencana.filter((r) => r.status !== "berjalan"), bisa = new Set(d.orang.filter((o) => o.boleh).map((o) => o.id)), catat = d.kemampuan.length > 0 && bisa.size > 0 ? <Button onClick={() => setDi({ jenis: "catat" })}>Catat kemampuan</Button> : undefined;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Kemampuan" />
            {d.sendirian.length > 0 && <MessageStrip tone="warn" title="Pekerjaan penting tanpa pengganti.">{d.sendirian.map((k) => `${k.nama} (${k.bisa.length ? `hanya ${k.bisa[0]}` : "belum ada yang mandiri"})`).join(", ")}.</MessageStrip>}
            <Section title="Belum sesuai kebutuhan jabatannya" subtitle={d.kurang.length ? `${d.kurang.length} yang perlu dikejar` : undefined} actions={catat}>
                {!d.kurang.length ? <EmptyState title={d.kemampuan.length ? "Semua sudah sesuai" : "Belum ada kemampuan yang diatur"} message={d.kemampuan.length ? "Tidak ada orang yang tingkatnya di bawah kebutuhan jabatannya." : "HRD mengatur kemampuan yang dibutuhkan tiap jabatan."} />
                    : <ul style={POLOS}>{kurang.tampil.map((k) => { const ada = jalan.has(`${k.karyawanId} ${k.kemampuanId}`); return (
                        <Baris key={`${k.karyawanId}${k.kemampuanId}`} judul={k.nama} ket={k.jabatan} lencana={ada ? <StatusBadge tone="info">Rencana berjalan</StatusBadge> : undefined}>
                            <span>{k.kemampuan}: sekarang {namaTingkat(k.kini).toLowerCase()}, perlu {namaTingkat(k.perlu).toLowerCase()}.</span>
                            {k.mentor.length > 0 && !ada && <Catatan>Bisa membimbing: {k.mentor.map((m) => `${m.nama}${m.bimbing ? ` (sedang membimbing ${m.bimbing} orang)` : ""}`).join(", ")}</Catatan>}
                            {bisa.has(k.karyawanId) && <span className="fi-btnrow fi-btnrow--teks">{!ada && <Button aria-label={`Buat rencana ${k.kemampuan} untuk ${k.nama}`} onClick={() => setDi({ jenis: "rencana", k })}>Buat rencana</Button>}<Button variant="tertiary" aria-label={`Catat ${k.kemampuan} ${k.nama}`} onClick={() => setDi({ jenis: "catat", karyawanId: k.karyawanId, kemampuanId: k.kemampuanId })}>Catat tingkatnya</Button></span>}
                        </Baris>); })}</ul>}
            </Section>
            {kurang.lagi}
            <Section title="Rencana pengembangan">{!d.rencana.length ? <EmptyState title="Belum ada rencana" message="Rencana dibuat dari daftar di atas." /> : <>
                <ul style={POLOS}>{aktif.map((r) => <Baris key={r.id} judul={r.nama} ket={`${r.kemampuan} sampai ${namaTingkat(r.tingkat).toLowerCase()}, batas ${tanggalWita(r.batas)}`} lencana={r.batas < d.hariIni ? <StatusBadge tone="neg">Lewat batas</StatusBadge> : undefined}><span style={{ overflowWrap: "anywhere" }}>{r.langkah}</span>{(r.mentor || r.materiKode) && <Catatan>{[r.mentor && `Dibimbing ${r.mentor}`, r.materiKode && `materi ${r.materiKode}`].filter(Boolean).join(", ")}</Catatan>}{bisa.has(r.karyawanId) && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Tutup rencana ${r.kemampuan} ${r.nama}`} onClick={() => setDi({ jenis: "tutup", r })}>Tutup rencana</Button></span>}</Baris>)}</ul>
                {lama.length > 0 && <div className="fi-sect-in"><details><summary>Rencana yang sudah ditutup ({lama.length})</summary><ul style={POLOS}>{lama.map((r) => <Baris key={r.id} judul={`${r.nama}, ${r.kemampuan}`} ket={r.hasil} lencana={<StatusBadge tone={r.status === "selesai" ? "pos" : "neu"}>{r.status === "selesai" ? "Selesai" : "Dihentikan"}</StatusBadge>} />)}</ul></details></div>}
            </>}</Section>
            {d.milik.length > 0 && <Section title="Kemampuan yang tercatat"><ul style={POLOS}>{orang.tampil.map((o) => <Baris key={o.id} judul={o.nama} ket={o.jabatan}><ul className="fi-titik">{d.milik.filter((m) => m.karyawanId === o.id).map((m) => <li key={m.kemampuanId}>{m.kemampuan}: {namaTingkat(m.tingkat).toLowerCase()}{m.mentor && ", bisa membimbing"}. <span className="fi-muted" style={{ overflowWrap: "anywhere" }}>{m.bukti} ({m.oleh}, {tanggalWita(m.pada)})</span></li>)}</ul></Baris>)}</ul></Section>}
            {orang.lagi}
            {(d.hak.kelola || (d.hak.sahkan && d.kemampuan.length > 0)) && <Section title="Kemampuan yang dibutuhkan tiap jabatan" actions={d.hak.kelola ? <Button disabled={!d.bagian.length} disabledReason="Buat bagian dan jabatannya dulu di menu Karyawan" onClick={() => setDi({ jenis: "atur" })}>Tambah kemampuan</Button> : undefined}>
                {!d.kemampuan.length ? <EmptyState title="Belum ada kemampuan" message="Mulai dari pekerjaan yang paling sulit digantikan." /> : <ul style={POLOS}>{d.kemampuan.map((k) => <Baris key={k.id} judul={k.nama} ket={d.bagian.find((b) => b.id === k.bagianId)?.nama} lencana={k.penting ? <StatusBadge tone="info">Penting</StatusBadge> : undefined}><Catatan>{d.jabatan.filter((j) => k.perlu[j.id]).map((j) => `${j.nama}: ${namaTingkat(k.perlu[j.id]).toLowerCase()}`).join(", ") || "Belum ada jabatan yang mensyaratkannya"}</Catatan>{d.hak.kelola && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Ubah ${k.nama}`} onClick={() => setDi({ jenis: "atur", k })}>Ubah</Button></span>}</Baris>)}</ul>}
            </Section>}
            {di?.jenis === "catat" && <FormCatat d={d} mula={di} {...form} />}
            {di?.jenis === "rencana" && <FormRencana d={d} k={di.k} {...form} />}
            {di?.jenis === "tutup" && <FormTutup r={di.r} {...form} />}
            {di?.jenis === "atur" && <FormAtur d={d} lama={di.k} {...form} />}
        </div>
    );
}
function FormCatat({ d, mula, jaga, onTutup, onJadi }: Bentuk & { d: D; mula: { karyawanId?: string; kemampuanId?: string } }) {
    const [semula] = useState({ karyawanId: mula.karyawanId ?? "", kemampuanId: mula.kemampuanId ?? "", tingkat: "", bukti: "", mentor: false }), [f, setF] = useState(semula), [id] = useState(uuid), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), kini = d.milik.find((m) => m.karyawanId === f.karyawanId && m.kemampuanId === f.kemampuanId);
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title="Catat kemampuan" description={kini ? `Sekarang tercatat ${namaTingkat(kini.tingkat).toLowerCase()}.` : "Yang sebelumnya tetap tersimpan di riwayat."} confirmLabel="Simpan" confirmDisabled={!f.karyawanId ? "Pilih orangnya" : !f.kemampuanId ? "Pilih kemampuannya" : !f.tingkat ? "Pilih tingkatnya" : f.bukti.trim().length < 10 ? "Tulis buktinya, minimal 10 huruf" : undefined}
            onConfirm={async () => { await tindak("catat", { id, karyawanId: f.karyawanId, kemampuanId: f.kemampuanId, tingkat: Number(f.tingkat), mentor: f.mentor && Number(f.tingkat) >= MANDIRI, bukti: f.bukti }); onJadi(`Kemampuan ${d.orang.find((o) => o.id === f.karyawanId)?.nama ?? ""} tersimpan.`); }}>
            <PilihOrang label="Orang" orang={d.orang.filter((o) => o.boleh)} nilai={f.karyawanId} onUbah={(karyawanId) => ada({ karyawanId })} />
            <Isian><Pilih label="Kemampuan" isi={d.kemampuan.map((k) => [k.id, k.nama] as const)} nilai={f.kemampuanId} onUbah={(kemampuanId) => ada({ kemampuanId })} /><Pilih label="Tingkat" isi={[...TINGKATAN, ...(kini ? [["0", "Dicabut, belum bisa lagi"] as const] : [])]} nilai={f.tingkat} onUbah={(tingkat) => ada({ tingkat })} /></Isian>
            <IsianPanjang label="Buktinya" required maks={500} help="Pekerjaan apa yang sudah dilakukan dan bagaimana hasilnya." nilai={f.bukti} onUbah={(bukti) => ada({ bukti })} />
            {Number(f.tingkat) >= MANDIRI && <label className="fi-check"><input type="checkbox" checked={f.mentor} onChange={(e) => ada({ mentor: e.target.checked })} /> Bersedia membimbing orang lain</label>}
        </DialogIsian>
    );
}
function FormRencana({ d, k, jaga, onTutup, onJadi }: Bentuk & { d: D; k: Kurang }) {
    const [semula] = useState({ tingkat: String(k.perlu), langkah: "", batas: "", mentorId: "", materiKode: "" }), [f, setF] = useState(semula), [id] = useState(uuid), ada = (x: Partial<typeof f>) => setF({ ...f, ...x });
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={`Rencana ${k.kemampuan}`} description={`${k.nama}, sekarang ${namaTingkat(k.kini).toLowerCase()}. Rencananya ikut tampil di Halaman Saya orangnya.`} confirmLabel="Simpan rencana" confirmDisabled={!f.tingkat ? "Pilih tingkat tujuannya" : !f.langkah.trim() ? "Tulis langkahnya" : !f.batas ? "Isi batas waktunya" : f.batas < d.hariIni ? "Batas waktunya paling cepat hari ini" : undefined}
            onConfirm={async () => { await tindak("rencana", { id, karyawanId: k.karyawanId, kemampuanId: k.kemampuanId, tingkat: Number(f.tingkat), langkah: f.langkah, batas: f.batas, mentorId: f.mentorId || null, materiKode: f.materiKode }); onJadi(`Rencana ${k.nama} tersimpan.`); }}>
            <IsianPanjang label="Langkahnya" required baris={3} maks={600} help="Latihan di pekerjaan, pendampingan, atau materi yang dipelajari." nilai={f.langkah} onUbah={(langkah) => ada({ langkah })} />
            <Isian><Pilih label="Sampai tingkat" isi={TINGKATAN.filter(([t]) => Number(t) > k.kini)} nilai={f.tingkat} onUbah={(tingkat) => ada({ tingkat })} /><Tanggal label="Batas waktu" dari={d.hariIni} nilai={f.batas} onUbah={(batas) => ada({ batas })} /><Pilih label="Pembimbing" wajib={false} kosong="Belum ditentukan" help={k.mentor.length ? undefined : "Belum ada yang tercatat bersedia membimbing kemampuan ini."} isi={k.mentor.map((m) => [m.id, m.bimbing ? `${m.nama} (membimbing ${m.bimbing} orang)` : m.nama] as const)} nilai={f.mentorId} onUbah={(mentorId) => ada({ mentorId })} /><Tulis label="Kode materi" wajib={false} maks={30} help="Kosongkan bila tidak ada." nilai={f.materiKode} onUbah={(x) => ada({ materiKode: x.toUpperCase() })} /></Isian>
        </DialogIsian>
    );
}
function FormTutup({ r, jaga, onTutup, onJadi }: Bentuk & { r: Rencana }) {
    const [f, setF] = useState({ status: "selesai", hasil: "" }), selesai = f.status === "selesai";
    return (
        <DialogIsian jaga={jaga} terisi={f.hasil !== "" || !selesai} open onClose={onTutup} title="Tutup rencana ini?" description={`${r.nama}, ${r.kemampuan}. Tingkat kemampuannya dicatat terpisah beserta buktinya.`} confirmLabel="Tutup rencana" cancelLabel="Kembali" confirmDisabled={f.hasil.trim() ? undefined : selesai ? "Tulis hasilnya" : "Tulis alasannya"} onConfirm={async () => { await tindak("tutupRencana", { id: r.id, ...f }); onJadi(`Rencana ${r.nama} ditutup.`); }}>
            <fieldset className="fi-field" style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}><legend className="fi-label" style={{ padding: 0 }}>Keadaannya</legend>{([["selesai", "Selesai dikerjakan"], ["batal", "Dihentikan"]] as const).map(([v, n]) => <label key={v} className="fi-check"><input type="radio" name="keadaan-rencana" checked={f.status === v} onChange={() => setF({ ...f, status: v })} /> {n}</label>)}</fieldset>
            <IsianPanjang label={selesai ? "Hasilnya" : "Alasan dihentikan"} required maks={600} nilai={f.hasil} onUbah={(hasil) => setF({ ...f, hasil })} />
        </DialogIsian>
    );
}
function FormAtur({ d, lama, jaga, onTutup, onJadi }: Bentuk & { d: D; lama?: Kemampuan }) {
    const [semula] = useState({ nama: lama?.nama ?? "", bagianId: lama?.bagianId ?? "", penting: lama?.penting ?? false, perlu: lama?.perlu ?? {} as Record<string, number>, aktif: true }), [f, setF] = useState(semula), [id] = useState(() => lama?.id ?? uuid()), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), jabatan = d.jabatan.filter((j) => j.bagianId === f.bagianId || f.perlu[j.id]);
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={lama ? "Ubah kemampuan" : "Tambah kemampuan"} confirmLabel="Simpan" confirmDisabled={!f.nama.trim() ? "Isi nama kemampuannya" : !f.bagianId ? "Pilih bagiannya" : undefined} onConfirm={async () => { await tindak("kemampuan", { id, ...f }); onJadi(`Kemampuan ${f.nama.trim()} ${f.aktif ? "tersimpan" : "tidak dipakai lagi"}.`); }}>
            <Isian><Tulis label="Nama kemampuan" maks={80} help="Misalnya membuat faktur pajak." nilai={f.nama} onUbah={(nama) => ada({ nama })} /><Pilih label="Bagian" isi={d.bagian.map((b) => [b.id, b.nama] as const)} nilai={f.bagianId} onUbah={(bagianId) => ada({ bagianId })} /></Isian>
            {jabatan.map((j) => <Pilih key={j.id} label={`Kebutuhan ${j.nama}`} wajib={false} kosong="Tidak disyaratkan" isi={TINGKATAN} nilai={f.perlu[j.id] ? String(f.perlu[j.id]) : ""} onUbah={(t) => { const perlu = { ...f.perlu }; if (t) perlu[j.id] = Number(t); else delete perlu[j.id]; ada({ perlu }); }} />)}
            <label className="fi-check"><input type="checkbox" checked={f.penting} onChange={(e) => ada({ penting: e.target.checked })} /> Pekerjaan penting yang harus selalu ada penggantinya</label>
            {lama && <label className="fi-check"><input type="checkbox" checked={!f.aktif} onChange={(e) => ada({ aktif: !e.target.checked })} /> Tidak dipakai lagi</label>}
        </DialogIsian>
    );
}
