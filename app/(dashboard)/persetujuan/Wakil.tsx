/*
 * Tujuan: Menunjuk pengganti selama berhalangan (owner Q799): siapa, jenis apa, batas nilai, dan tanggalnya. Sandi tidak pernah dipinjamkan; keputusannya tercatat atas nama pengganti.
 * Caller: ./Persetujuan. Dependensi: GET ?bagian=wakil, POST tunjuk|cabut /api/persetujuan. Main Functions: Wakil (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Catatan, Pilih, Tanggal, Tulis, rentang, uuid } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu, angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, Section, StatusBadge, type Tone } from "@/components/fiori/core";
import { geser } from "@/lib/hr/aturan";
import { HARI_WAKIL, JENIS_SETUJU, type JenisSetuju } from "@/lib/persetujuan/aturan";
import { tindak, useSetuju, type Dasar, type DataWakil } from "./bersama";

type Satu = DataWakil["rows"][number];
const keadaan = (w: Satu, hariIni: string): [Tone, string] => (w.dicabut ? ["neu", "Diakhiri"] : w.sampai < hariIni ? ["neu", "Selesai"] : w.mulai > hariIni ? ["info", "Akan berlaku"] : ["pos", "Berlaku"]);
export default function Wakil({ kabar, jaga }: Dasar) {
    const [load, ulang] = useSetuju<DataWakil>({ bagian: "wakil" }), d = load.data, [tunjuk, setTunjuk] = useState(false), [akhir, setAkhir] = useState<Satu | null>(null), jadi = (t: string) => { setTunjuk(false); setAkhir(null); kabar(t); ulang(); };
    if (!d) return <Tunggu load={load} ulang={ulang} label="Pengganti" />;
    const daftar = (rows: Satu[]) => <ul style={POLOS}>{rows.map((w) => { const [nada, teks] = keadaan(w, d.hariIni), hidup = !w.dicabut && w.sampai >= d.hariIni; return (
        <Baris key={w.id} judul={w.saya ? w.keNama : w.dariNama} ket={rentang(w.mulai, w.sampai)} lencana={<StatusBadge tone={nada}>{teks}</StatusBadge>}>
            <span style={{ overflowWrap: "anywhere" }}>{w.jenis.map((j) => JENIS_SETUJU[j].nama).join(", ")}{w.batas !== null && `, paling besar ${uang(w.batas)}`}</span>
            <Catatan>Alasan: {w.alasan}{w.cabutNama && `. Diakhiri ${w.cabutNama}`}</Catatan>
            {hidup && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Akhiri penunjukan ${w.saya ? w.keNama : w.dariNama}`} onClick={() => setAkhir(w)}>Akhiri sekarang</Button></span>}
        </Baris>); })}</ul>, saya = d.rows.filter((w) => w.saya), lain = d.rows.filter((w) => !w.saya);
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Pengganti" />
            {(d.jenis.length > 0 || saya.length > 0) && <Section title="Pengganti Anda" subtitle="Dipakai saat Anda cuti atau berhalangan. Keputusannya tercatat atas nama pengganti Anda." actions={d.jenis.length > 0 ? <Button onClick={() => setTunjuk(true)}>Tunjuk pengganti</Button> : undefined}>{saya.length ? daftar(saya) : <EmptyState title="Belum ada pengganti" message="Kalau hanya Anda yang berwenang, pengajuannya menunggu sampai Anda kembali. Tunjuk pengganti supaya tetap berjalan." />}</Section>}
            <Section title="Anda menggantikan">{lain.length ? daftar(lain) : <EmptyState title="Tidak sedang menggantikan siapa pun" message="Kalau Anda ditunjuk sebagai pengganti, masa dan jenis pengajuannya tampil di sini." />}</Section>
            {tunjuk && <Tunjuk d={d} jaga={jaga} onTutup={() => setTunjuk(false)} onJadi={jadi} />}
            {akhir && <DialogIsian jaga={jaga} terisi={false} open onClose={() => setAkhir(null)} title={akhir.saya ? `Akhiri penunjukan ${akhir.keNama}?` : `Berhenti menggantikan ${akhir.dariNama}?`} description="Berlaku saat ini juga. Keputusan yang sudah dibuat tetap berlaku." confirmLabel="Akhiri" cancelLabel="Kembali" tone="negative" onConfirm={async () => { await tindak("cabut", { id: akhir.id }); jadi("Penunjukan diakhiri."); }} />}
        </div>
    );
}
function Tunjuk({ d, jaga, onTutup, onJadi }: Bentuk & { d: DataWakil }) {
    const [id] = useState(uuid), [f, setF] = useState({ keId: "", batas: "", mulai: d.hariIni, sampai: "", alasan: "" }), [jenis, setJenis] = useState<ReadonlySet<JenisSetuju>>(new Set()), ubah = (x: Partial<typeof f>) => setF({ ...f, ...x }), batas = f.batas.trim() ? angkaIsian(f.batas) : null, adaUang = d.jenis.some((j) => j.uang && jenis.has(j.kode));
    const kurang = !f.keId ? "Pilih penggantinya" : !jenis.size ? "Pilih jenis pengajuannya" : adaUang && f.batas.trim() && !(batas && batas > 0) ? "Batas nilainya belum benar" : !f.mulai || !f.sampai || f.sampai < f.mulai ? "Isi tanggalnya" : f.sampai > geser(f.mulai, HARI_WAKIL - 1) ? `Paling lama ${HARI_WAKIL} hari` : f.alasan.trim().length < 5 ? "Tulis alasannya" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={f.keId !== "" || f.batas !== "" || f.sampai !== "" || f.alasan !== "" || jenis.size > 0} open onClose={onTutup} title="Tunjuk pengganti" cancelLabel="Kembali" confirmLabel="Tunjuk" confirmDisabled={kurang}
            onConfirm={async () => { await tindak("tunjuk", { id, ...f, jenis: [...jenis], batas: adaUang ? batas : null }); onJadi(`${d.akun.find((a) => a.id === f.keId)?.nama ?? "Pengganti"} ditunjuk, ${rentang(f.mulai, f.sampai)}.`); }}>
            <div className="grid gap-3">
                <Pilih label="Pengganti" nilai={f.keId} onUbah={(keId) => ubah({ keId })} isi={d.akun.map((a) => [a.id, a.nama] as const)} />
                <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}><legend className="fi-label" style={{ padding: 0 }}>Jenis pengajuan</legend><div className="grid sm:grid-cols-2">{d.jenis.map((j) => <label key={j.kode} className="fi-check"><input type="checkbox" checked={jenis.has(j.kode)} onChange={(e) => { const n = new Set(jenis); if (e.target.checked) n.add(j.kode); else n.delete(j.kode); setJenis(n); }} />{j.nama}</label>)}</div></fieldset>
                {adaUang && <Tulis label="Batas nilai tiap pengajuan" wajib={false} mode="numeric" maks={18} nilai={f.batas} onUbah={(x) => ubah({ batas: x })} help="Dalam rupiah. Kosongkan bila sama dengan wewenang Anda. Yang nilainya tidak diketahui tidak bisa diputuskan pengganti yang berbatas." />}
                <Isian><Tanggal label="Mulai" nilai={f.mulai} onUbah={(mulai) => ubah({ mulai })} dari={d.hariIni} /><Tanggal label="Sampai" nilai={f.sampai} onUbah={(sampai) => ubah({ sampai })} dari={f.mulai || d.hariIni} sampai={f.mulai ? geser(f.mulai, HARI_WAKIL - 1) : undefined} /></Isian>
                <IsianPanjang label="Alasan berhalangan" required nilai={f.alasan} onUbah={(alasan) => ubah({ alasan })} maks={300} />
                <Catatan>Pengganti tidak bisa memutuskan pengajuannya sendiri maupun pengajuan Anda, dan tidak bisa menunjuk orang lain lagi.</Catatan>
            </div>
        </DialogIsian>
    );
}
