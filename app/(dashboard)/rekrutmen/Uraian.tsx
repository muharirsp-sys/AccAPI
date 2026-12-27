/*
 * Tujuan: Uraian tiap jabatan (owner Q407, Q408): tanggung jawab, syarat, dan yang dinilai dari kandidat beserta pertanyaannya, disahkan sebelum dipakai. Permintaan yang sudah punya kandidat tetap memakai uraian lamanya.
 * Caller: ./Rekrutmen. Dependensi: GET ?bagian=uraian, POST uraian|putusUraian /api/rekrutmen, ../karyawan/Putus. Main Functions: Uraian (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Pilih, Tulis, uuid } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { FormPutus, TombolPutus, type Hasil } from "@/app/(dashboard)/karyawan/Putus";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { TAHAP, TAHAP_NILAI, uraiUraian, type TahapNilai } from "@/lib/rekrutmen/aturan";
import { tanggalWita } from "@/lib/tampil";
import { IsiUraian, tindak, useRekrutmen, type DaftarUraian } from "./bersama";

type Jabatan = DaftarUraian["jabatan"][number];
export default function Uraian({ kabar, jaga }: { kabar: (t: string) => void; jaga: Jaga }) {
    const [load, ulang] = useRekrutmen<DaftarUraian>({ bagian: "uraian" }), d = load.data, [cari, setCari] = useState(""), [di, setDi] = useState<{ j: Jabatan; hasil?: Hasil } | null>(null), q = cari.trim().toUpperCase();
    const rows = (d?.jabatan ?? []).filter((j) => !q || `${j.nama} ${j.bagian}`.toUpperCase().includes(q)), { tampil, lagi } = useSebagian(rows, q);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Uraian jabatan" />;
    const tutup = () => setDi(null), jadi = (t: string) => { setDi(null); kabar(t); ulang(); };
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Uraian jabatan" />
            {d.jabatan.length > 8 && <div style={{ maxWidth: 360 }}><FormField label="Cari jabatan">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField></div>}
            <Section title="Uraian jabatan">
                {!d.jabatan.length ? <EmptyState title="Belum ada jabatan" message="Buat bagian dan jabatannya dulu di menu Karyawan." action={<a className="fi-btn fi-btn--secondary" href="/karyawan?bagian=susunan">Buka susunan karyawan</a>} />
                    : !rows.length ? <EmptyState title="Tidak ada jabatan yang cocok" message="Ubah kata yang dicari." action={<Button onClick={() => setCari("")}>Tampilkan semua</Button>} />
                        : <ul style={POLOS}>{tampil.map((j) => (
                            <Baris key={j.id} judul={j.nama} ket={j.bagian} lencana={j.usul ? <StatusBadge tone="info">Menunggu pengesahan</StatusBadge> : j.sah ? <StatusBadge tone="pos">Berlaku</StatusBadge> : <StatusBadge tone="neu">Belum ditulis</StatusBadge>}>
                                {j.usul && <details open><summary>Usulan {j.usul.olehNama}, {tanggalWita(j.usul.pada)}</summary>{j.usul.alasan && <div style={{ marginBottom: 8 }}><Catatan>Alasan: {j.usul.alasan}</Catatan></div>}<IsiUraian isi={j.usul.isi} /><TombolPutus nama={`uraian ${j.nama}`} hak={d.hak} onPilih={(hasil) => setDi({ j, hasil })} /></details>}
                                {j.ditolak && <details open><summary>Usulan {j.ditolak.olehNama}, {tanggalWita(j.ditolak.pada)}, ditolak</summary><div style={{ marginBottom: 8 }}><Catatan>Ditolak {j.ditolak.putusNama}, {tanggalWita(j.ditolak.putusPada)}. Alasan menolak: {j.ditolak.putusAlasan}</Catatan></div><IsiUraian isi={j.ditolak.isi} /></details>}
                                {j.sah && <details><summary>Yang berlaku, disahkan {tanggalWita(j.sah.putusPada)}</summary><IsiUraian isi={j.sah.isi} /></details>}
                                {d.hak.kelola && !j.usul && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`${j.sah ? "Ganti" : "Tulis"} uraian ${j.nama}`} onClick={() => setDi({ j })}>{j.sah ? "Ganti uraian" : "Tulis uraian"}</Button></span>}
                            </Baris>))}</ul>}
            </Section>
            {lagi}
            {di && !di.hasil && <FormUraian j={di.j} jaga={jaga} onTutup={tutup} onJadi={jadi} />}
            {di?.hasil && di.j.usul && <FormPutus nama={`uraian ${di.j.nama}`} hasil={di.hasil} sendiri={di.j.usul.olehId === d.hak.id} akibat="Dipakai untuk permintaan karyawan berikutnya. Permintaan yang sudah punya kandidat tetap memakai uraian sebelumnya." jaga={jaga} jalan={(alasan) => tindak("putusUraian", { id: di.j.usul!.id, putusan: di.hasil, alasan })} onTutup={tutup} onJadi={jadi} />}
        </div>
    );
}
const baru = () => ({ id: uuid(), tahap: "wawancara_hrd" as TahapNilai, nama: "", tanya: "" });
function FormUraian({ j, jaga, onTutup, onJadi }: Bentuk & { j: Jabatan }) {
    const [semula] = useState(() => { const x = (j.ditolak ?? j.sah)?.isi; return { tanggung: x?.tanggung ?? "", syarat: x?.syarat ?? "", ukuran: x?.ukuran ?? [baru()], alasan: "" }; }), [f, setF] = useState(semula), [id] = useState(uuid), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), periksa = uraiUraian(f);
    const ganti = (i: number, x: Partial<(typeof f.ukuran)[number]>) => ada({ ukuran: f.ukuran.map((u, n) => (n === i ? { ...u, ...x } : u)) });
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={`Uraian ${j.nama}`} description="Dipakai sesudah disahkan. Kandidat dinilai dengan hal dan pertanyaan yang sama." confirmLabel="Usulkan" confirmDisabled={typeof periksa === "string" ? periksa : j.sah && !f.alasan.trim() ? "Tulis alasan menggantinya" : undefined}
            onConfirm={async () => { await tindak("uraian", { id, jabatanId: j.id, isi: periksa, alasan: f.alasan }); onJadi(`Uraian ${j.nama} menunggu pengesahan.`); }}>
            <IsianPanjang label="Tanggung jawab" required baris={4} maks={4000} nilai={f.tanggung} onUbah={(tanggung) => ada({ tanggung })} />
            <IsianPanjang label="Syarat" required baris={3} maks={4000} help="Hanya yang benar-benar dibutuhkan untuk pekerjaannya." nilai={f.syarat} onUbah={(syarat) => ada({ syarat })} />
            {f.ukuran.map((u, i) => <fieldset key={u.id} style={{ border: 0, borderTop: "1px solid var(--line)", padding: "12px 0 0", margin: 0, minWidth: 0, display: "grid", gap: 12 }}><legend className="fi-label" style={{ padding: 0, float: "left", width: "100%" }}>Yang dinilai {i + 1}</legend><Pilih label="Di tahap" isi={TAHAP_NILAI.map((t) => [t, TAHAP[t]] as const)} nilai={u.tahap} onUbah={(t) => ganti(i, { tahap: t as TahapNilai })} /><Tulis label="Hal yang dinilai" maks={80} nilai={u.nama} onUbah={(nama) => ganti(i, { nama })} /><IsianPanjang label="Pertanyaan atau soalnya" maks={600} nilai={u.tanya} onUbah={(tanya) => ganti(i, { tanya })} />{f.ukuran.length > 1 && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Hapus yang dinilai ${i + 1}`} onClick={() => ada({ ukuran: f.ukuran.filter((_, n) => n !== i) })}>Hapus</Button></span>}</fieldset>)}
            <span className="fi-btnrow"><Button disabled={f.ukuran.length >= 30} disabledReason="Paling banyak 30 hal" onClick={() => ada({ ukuran: [...f.ukuran, baru()] })}>Tambah yang dinilai</Button></span>
            {j.sah && <IsianPanjang label="Alasan mengganti" required maks={300} nilai={f.alasan} onUbah={(alasan) => ada({ alasan })} />}
        </DialogIsian>
    );
}
