/*
 * Tujuan: Belajar di Halaman Saya (owner Q415, Q417, Q418, Q436): materi untuk jabatannya, soalnya, hasil beserta penjelasan, dan kemampuan serta rencana pengembangannya.
 * Caller: ./Saya. Dependensi: GET ?bagian=pelatihan|materi, POST belajar /api/saya, ../pelatihan/bersama. Main Functions: Belajar (default). Side Effects: HTTP.
 */
"use client";

import { useCallback, useState } from "react";
import { POLOS, pesan, useIsian, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, uuid, type Kirim } from "@/app/(dashboard)/karyawan/bersama";
import { IsiMateri, LencanaBelajar } from "@/app/(dashboard)/pelatihan/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, DaftarNilai, EmptyState, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { namaTingkat, type Periksa } from "@/lib/pelatihan/aturan";
import type { bukaMateri, materiSaya } from "@/lib/pelatihan/db";
import { tanggalWita, waktuWita } from "@/lib/tampil";

type Isi = Awaited<ReturnType<typeof materiSaya>> & { hariIni: string };
type Materi = NonNullable<Awaited<ReturnType<typeof bukaMateri>>> & { hariIni: string };
type Alat = { jaga: Jaga; kirim: Kirim; onSelesai: (t: string) => void };
export default function Belajar({ awal, jaga, kirim, onSelesai }: Alat & { awal: string }) {
    const [load, ulang] = useLoad(useCallback(() => baca("/api/saya?bagian=pelatihan", (j) => j as unknown as Isi, "Pelatihan Anda gagal dimuat."), []), { pertahankan: true }), d = load.data, [buka, setBuka] = useState(awal);
    if (buka) return <Satu id={buka} jaga={jaga} kirim={kirim} onKembali={() => jaga.tanya(() => { setBuka(""); ulang(); })} onSelesai={onSelesai} />;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Pelatihan" />;
    const perlu = d.materi.filter((m) => m.keadaan !== "lulus"), lulus = d.materi.filter((m) => m.keadaan === "lulus"), baris = (m: Isi["materi"][number]) => <Baris key={m.materiId} judul={m.judul} ket={[m.wajib ? "Wajib" : "Tidak wajib", m.keadaan === "lulus" ? m.berlaku && `berlaku sampai ${tanggalWita(m.berlaku)}` : m.batas && `batas ${tanggalWita(m.batas)}`].filter(Boolean).join(", ")} lencana={<LencanaBelajar keadaan={m.keadaan} />}><span className="fi-btnrow fi-btnrow--teks"><Button variant={m.keadaan === "lulus" ? "tertiary" : "secondary"} aria-label={`${m.keadaan === "lulus" ? "Baca lagi" : "Pelajari"} ${m.judul}`} onClick={() => setBuka(m.materiId)}>{m.keadaan === "lulus" ? "Baca lagi" : "Pelajari"}</Button></span></Baris>;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Pelatihan" />
            <Section title="Perlu dipelajari">{perlu.length ? <ul style={POLOS}>{perlu.map(baris)}</ul> : <EmptyState title="Tidak ada yang perlu dipelajari" message="Materi baru untuk jabatan Anda tampil di sini." />}</Section>
            {lulus.length > 0 && <Section title="Sudah lulus"><ul style={POLOS}>{lulus.map(baris)}</ul></Section>}
            {d.rencana.length > 0 && <Section title="Rencana pengembangan saya"><ul style={POLOS}>{d.rencana.map((r) => <Baris key={r.id} judul={`${r.kemampuan} sampai ${namaTingkat(r.tingkat).toLowerCase()}`} ket={[`Batas ${tanggalWita(r.batas)}`, r.mentor && `dibimbing ${r.mentor}`].filter(Boolean).join(", ")} lencana={<StatusBadge tone={r.status === "selesai" ? "pos" : r.status === "batal" ? "neu" : r.batas < d.hariIni ? "neg" : "info"}>{r.status === "selesai" ? "Selesai" : r.status === "batal" ? "Dihentikan" : r.batas < d.hariIni ? "Lewat batas" : "Berjalan"}</StatusBadge>}><span style={{ overflowWrap: "anywhere" }}>{r.langkah}</span>{r.hasil && <Catatan>{r.hasil}</Catatan>}</Baris>)}</ul></Section>}
            {d.kemampuan.length > 0 && <Section title="Kemampuan saya"><div className="fi-sect-in"><DaftarNilai label="Kemampuan saya" items={d.kemampuan.map((k) => ({ key: k.nama, nama: k.nama, ket: k.bukti, nilai: namaTingkat(k.tingkat) }))} /></div></Section>}
        </div>
    );
}
function Satu({ id, jaga, kirim, onKembali, onSelesai }: Alat & { id: string; onKembali: () => void }) {
    const [load, ulang] = useLoad(useCallback(() => baca(`/api/saya?bagian=materi&id=${id}`, (j) => j as unknown as Materi, "Materi ini gagal dimuat."), [id]), { pertahankan: true }), d = load.data;
    const [jawab, setJawab] = useState<Record<string, number>>({}), [baca1, setBaca1] = useState(false), [hasil, setHasil] = useState<Periksa | null>(null), [coba, setCoba] = useState(uuid), [sibuk, setSibuk] = useState(false), [gagal, setGagal] = useState("");
    useIsian(jaga, hasil === null && Object.keys(jawab).length > 0);
    const m = d?.materi, belum = m ? m.soal.filter((s) => jawab[s.id] === undefined).length : 0, isi = m && !hasil && d.status.keadaan !== "lulus", kurang = m && (m.soal.length ? belum ? `${belum} soal belum dijawab` : "" : baca1 ? "" : "Centang dulu pernyataannya");
    const periksa = async () => { setSibuk(true); setGagal(""); try { const r = await kirim("belajar", { id: coba, materiId: id, jawaban: jawab }) as unknown as Periksa; setHasil(r); onSelesai(r.lulus ? `Anda lulus ${m!.judul}.` : ""); ulang(); } catch (e) { setGagal(pesan(e)); } finally { setSibuk(false); } };
    const lagi = () => { setJawab({}); setHasil(null); setCoba(uuid()); };
    return (
        <div className="grid gap-4">
            <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={onKembali}>Kembali ke daftar materi</Button></span>
            <Tunggu load={load} ulang={ulang} label="Materi" />
            {d && m && <>
                <Section title={m.judul} subtitle={d.status.keadaan !== "lulus" && d.status.batas ? `Batas ${tanggalWita(d.status.batas)}` : undefined} actions={<LencanaBelajar keadaan={d.status.keadaan} />}><div className="fi-sect-in" style={{ gap: 12 }}>{m.versi > 1 && m.perubahan && <Catatan>Yang baru di versi ini: {m.perubahan}</Catatan>}<IsiMateri m={m} sop={d.sop} /></div></Section>
                {hasil && <MessageStrip tone={hasil.lulus ? "pos" : "warn"} title={m.soal.length ? `Nilai Anda ${hasil.nilai}. ${hasil.lulus ? "Lulus." : `Perlu ${m.lulus} untuk lulus.`}` : "Tercatat sudah dipelajari."}>{hasil.lulus ? "" : "Baca penjelasan di tiap soal, lalu coba lagi."}</MessageStrip>}
                {m.soal.length > 0 && (isi || hasil) && <Section title="Soal" subtitle={`Lulus dengan nilai ${m.lulus}`}><ol style={POLOS}>{m.soal.map((s, i) => { const r = hasil?.rinci.find((x) => x.id === s.id); return (
                    <li key={s.id} className="fi-sect-in" style={{ borderTop: i ? "1px solid var(--line)" : 0 }}><fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: "grid", gap: 4 }}>
                        <legend style={{ padding: 0, overflowWrap: "anywhere" }}>{s.kasus && <span style={{ display: "block", whiteSpace: "pre-line", marginBottom: 6 }}>{s.kasus}</span>}<b>{i + 1}. {s.tanya}</b></legend>
                        {s.pilihan.map((p, n) => <label key={n} className="fi-check" style={{ alignItems: "flex-start", paddingBlock: 6 }}><input type="radio" name={s.id} disabled={hasil !== null} checked={jawab[s.id] === n} onChange={() => setJawab({ ...jawab, [s.id]: n })} /> <span style={{ overflowWrap: "anywhere", minWidth: 0 }}>{p}</span></label>)}
                        {r && <div><StatusBadge tone={r.benar ? "pos" : "neg"}>{r.benar ? "Benar" : "Belum tepat"}</StatusBadge>{r.sebab && <Catatan>{r.sebab}</Catatan>}</div>}
                    </fieldset></li>); })}</ol></Section>}
                {isi && !m.soal.length && <label className="fi-check"><input type="checkbox" checked={baca1} onChange={(e) => setBaca1(e.target.checked)} /> Saya sudah membaca dan memahami materi ini</label>}
                {gagal && <MessageStrip tone="neg" title="Belum tersimpan.">{gagal}</MessageStrip>}
                {isi && <div className="grid gap-2"><span className="fi-btnrow"><Button variant="primary" busy={sibuk} disabled={Boolean(kurang) || sibuk} disabledReason={kurang || undefined} onClick={() => void periksa()}>{m.soal.length ? "Periksa jawaban" : "Simpan"}</Button></span>{kurang && <Catatan>{kurang}</Catatan>}</div>}
                {hasil && !hasil.lulus && <span className="fi-btnrow"><Button variant="primary" onClick={lagi}>Coba lagi</Button></span>}
                {d.riwayat.length > 0 && <Section title="Yang pernah dikerjakan"><div className="fi-sect-in"><DaftarNilai label="Yang pernah dikerjakan" items={d.riwayat.map((r) => ({ key: r.pada, nama: `${waktuWita(r.pada)} WITA`, ket: r.versi === m.versi ? undefined : `Versi ${r.versi}`, nilai: r.nilai, ketNilai: r.lulus ? "Lulus" : "Belum lulus" }))} /></div></Section>}
            </>}
        </div>
    );
}
