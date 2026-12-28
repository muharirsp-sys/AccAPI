/*
 * Tujuan: Menulis notulen: yang hadir, pembahasan, enam pertanyaan panduan bila diperlukan, dan keputusannya. Ketua yang menerbitkan (owner Q767, Q769, Q770, Q772, Q773).
 * Caller: ./Rinci. Dependensi: GET ?bagian=isian, POST notulen|terbit /api/rapat. Main Functions: Notulen (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { beda } from "@/app/(dashboard)/gaji/bersama";
import { Isian, pesan, useIsian, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, PilihOrang, Tanggal, uuid } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, MessageStrip, Section } from "@/components/fiori/core";
import { ConfirmDialog } from "@/components/fiori/interactive";
import { BATAS_RAPAT, ISI_NOTULEN, KUNCI_WIDGET, NOTULEN_KOSONG, TANYA_WIDGET, kurangTerbit, type DrafKeputusan, type KunciWidget, type Notulen as Isi } from "@/lib/rapat/aturan";
import { waktuWita } from "@/lib/tampil";
import { tindak, useRapat, type DataIsian, type DataRapat } from "./bersama";

const KOSONG = Object.fromEntries(KUNCI_WIDGET.map((k) => [k, ""])) as Record<KunciWidget, string>;
export default function Notulen({ d, jaga, onTutup, onTerbit }: { d: DataRapat; jaga: Jaga; onTutup: () => void; onTerbit: (teks: string) => void }) {
    const { rapat: r, peran, hariIni } = d, [semula, setSemula] = useState<Isi>(() => ({ ...NOTULEN_KOSONG, ...r.notulen })), [f, setF] = useState(semula), [versi, setVersi] = useState(r.versi), [load, ulang] = useRapat<DataIsian>({ bagian: "isian" }), [sibuk, setSibuk] = useState(false), [hasil, setHasil] = useState<{ nada: "pos" | "neg"; teks: string } | null>(null), [terbit, setTerbit] = useState(false);
    const terisi = beda(f, semula), ada = (x: Partial<Isi>) => { setF({ ...f, ...x }); setHasil(null); }, ganti = (id: string, x: Partial<DrafKeputusan>) => ada({ keputusan: f.keputusan.map((k) => (k.id === id ? { ...k, ...x } : k)) }), kurang = [...d.mulaiSudah ? [] : ["Rapatnya belum mulai"], ...kurangTerbit(f, r.agenda, hariIni)];
    useIsian(jaga, terisi);
    const simpan = async () => { if (!terisi) return versi; const h = await tindak("notulen", { id: r.id, versi, notulen: f }) as { versi: string }; setVersi(h.versi); setSemula(f); return h.versi; };
    const rancangan = async () => { setSibuk(true); setHasil(null); try { await simpan(); setHasil({ nada: "pos", teks: `Rancangan tersimpan ${waktuWita(new Date().toISOString()).slice(11)} WITA.` }); } catch (e) { setHasil({ nada: "neg", teks: pesan(e) }); } finally { setSibuk(false); } };
    return (
        <div className="grid gap-4">
            <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={onTutup}>Kembali ke rapat</Button></span>
            <Section title={`Notulen ${r.nomor}`} subtitle={r.judul}>
                <div className="fi-sect-in grid gap-4">
                    {r.agenda.length > 0 && <div><b>Agenda</b><ol className="fi-titik" style={{ listStyle: "decimal" }}>{r.agenda.map((x, i) => <li key={i} style={{ overflowWrap: "anywhere" }}>{x.judul}</li>)}</ol></div>}
                    <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
                        <legend className="fi-label" style={{ padding: 0 }}>Yang hadir</legend>
                        <div className="grid gap-x-4 sm:grid-cols-2">{r.peserta.map((p) => <label key={p.id} className="fi-check"><input type="checkbox" checked={f.hadir.includes(p.id)} onChange={(e) => ada({ hadir: e.target.checked ? [...f.hadir, p.id] : f.hadir.filter((x) => x !== p.id) })} /> {p.nama}</label>)}</div>
                        {f.hadir.length < r.peserta.length && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={() => ada({ hadir: r.peserta.map((p) => p.id) })}>Semua hadir</Button></span>}
                    </fieldset>
                    {(Object.keys(ISI_NOTULEN) as (keyof typeof ISI_NOTULEN)[]).map((k) => <IsianPanjang key={k} label={ISI_NOTULEN[k]} nilai={f[k]} onUbah={(v) => ada({ [k]: v })} baris={3} maks={BATAS_RAPAT.notulen} />)}
                    <label className="fi-check"><input type="checkbox" checked={f.widget !== null} onChange={(e) => ada({ widget: e.target.checked ? { ...KOSONG, ...semula.widget } : null })} /> Pakai enam pertanyaan panduan</label>
                    {f.widget ? KUNCI_WIDGET.map((k) => <IsianPanjang key={k} label={TANYA_WIDGET[k]} nilai={f.widget![k]} onUbah={(v) => ada({ widget: { ...f.widget!, [k]: v } })} maks={BATAS_RAPAT.widget} />) : <Catatan>Untuk masalah yang rumit. Rapat rutin tidak memerlukannya.</Catatan>}
                </div>
            </Section>
            <Section title="Keputusan" subtitle="Menjadi tugas penanggung jawabnya sesudah notulen terbit">
                <div className="fi-sect-in grid gap-4">
                    {!load.data && <Tunggu load={load} ulang={ulang} label="Daftar nama" />}
                    {f.keputusan.map((k, i) => <fieldset key={k.id} className="grid gap-3" style={{ border: 0, borderTop: i ? "1px solid var(--line)" : 0, padding: i ? "16px 0 0" : 0, margin: 0, minWidth: 0 }}>
                        <legend className="sr-only">Keputusan {i + 1}</legend>
                        <IsianPanjang label={`Keputusan ${i + 1}`} required nilai={k.isi} onUbah={(isi) => ganti(k.id, { isi })} maks={BATAS_RAPAT.isi} />
                        <Isian><PilihOrang label="Penanggung jawab" orang={load.data?.akun ?? (k.picId ? [{ id: k.picId, nama: k.picNama || k.picId }] : [])} nilai={k.picId} onUbah={(picId) => ganti(k.id, { picId })} /><Tanggal label="Batas waktu" dari={hariIni} nilai={k.batas} onUbah={(batas) => ganti(k.id, { batas })} /></Isian>
                        <IsianPanjang label="Ukuran keberhasilan" help="Diisi bila hasilnya bisa diukur, misalnya stok kosong turun dari 12 menjadi 5 barang." nilai={k.ukuran} onUbah={(ukuran) => ganti(k.id, { ukuran })} maks={BATAS_RAPAT.ukuran} />
                        <Isian><IsianPanjang label="Dukungan yang diperlukan" nilai={k.dukungan} onUbah={(dukungan) => ganti(k.id, { dukungan })} maks={BATAS_RAPAT.ukuran} /><Tanggal label="Tanggal menilai dampaknya" wajib={false} dari={k.batas || hariIni} nilai={k.evaluasi} onUbah={(evaluasi) => ganti(k.id, { evaluasi })} help="Kosongkan bila tidak perlu dinilai." /></Isian>
                        <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Hapus keputusan ${i + 1}`} onClick={() => ada({ keputusan: f.keputusan.filter((x) => x.id !== k.id) })}>Hapus keputusan ini</Button></span>
                    </fieldset>)}
                    {!f.keputusan.length && <Catatan>Belum ada keputusan.</Catatan>}
                    <span className="fi-btnrow"><Button disabled={f.keputusan.length >= BATAS_RAPAT.keputusan} disabledReason={`Paling banyak ${BATAS_RAPAT.keputusan} keputusan`} onClick={() => ada({ keputusan: [...f.keputusan, { id: uuid(), isi: "", picId: "", picNama: "", batas: "", ukuran: "", dukungan: "", evaluasi: "" }] })}>Tambah keputusan</Button></span>
                </div>
            </Section>
            <div className="grid gap-3">
                {hasil && <MessageStrip tone={hasil.nada} title={hasil.nada === "neg" ? "Belum tersimpan." : undefined}>{hasil.teks}</MessageStrip>}
                {peran.ketua ? kurang.length > 0 && <div className="fi-small"><b>Sebelum diterbitkan</b><ul className="fi-titik">{kurang.map((x) => <li key={x}>{x}</li>)}</ul></div> : <Catatan>{r.ketua} memeriksa dan menerbitkannya. Sampai saat itu hanya Anda berdua yang bisa membaca rancangannya.</Catatan>}
                <span className="fi-btnrow">{peran.ketua && <Button variant="primary" disabled={kurang.length > 0 || sibuk} disabledReason={sibuk ? "Sedang disimpan" : kurang[0]} onClick={() => setTerbit(true)}>Terbitkan notulen</Button>}<Button disabled={!terisi || sibuk} disabledReason={sibuk ? "Sedang disimpan" : "Belum ada yang diubah"} onClick={() => void rancangan()}>Simpan rancangan</Button></span>
            </div>
            <ConfirmDialog open={terbit} onClose={() => setTerbit(false)} title="Terbitkan notulen ini?" description={`Semua peserta bisa membacanya${f.keputusan.length ? ` dan ${f.keputusan.length} keputusan menjadi tugas penanggung jawabnya` : ""}. Sesudah terbit isinya tidak bisa diubah, hanya bisa ditambah ralat.`} confirmLabel="Terbitkan" cancelLabel="Kembali" onConfirm={async () => { await tindak("terbit", { id: r.id, versi: await simpan() }); onTerbit("Notulennya terbit."); }} />
        </div>
    );
}
