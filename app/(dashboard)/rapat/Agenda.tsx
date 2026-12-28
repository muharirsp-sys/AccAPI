/*
 * Tujuan: Agenda satu rapat: ditambah, dibuang, dan diusulkan dari yang memang tertunda; ketua dan notulis yang memilih (owner Q765).
 * Caller: ./Rinci. Dependensi: GET ?bagian=usulan, POST simpan /api/rapat. Main Functions: Agenda (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, POLOS, pesan, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Tulis } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, EmptyState, MessageStrip, Section } from "@/components/fiori/core";
import { BATAS_RAPAT, type Agenda as Butir } from "@/lib/rapat/aturan";
import type { IsiRapat } from "@/lib/rapat/lihat";
import { tindak, useRapat, type DataUsulan } from "./bersama";
import { kirimanRapat } from "./Jadwal";

type Alat = { r: IsiRapat["rapat"]; jaga: Jaga; onJadi: (teks: string) => void };
export default function Agenda({ r, ubah, jaga, onJadi }: Alat & { ubah: boolean }) {
    const [di, setDi] = useState<"tulis" | "usul" | null>(null), [sibuk, setSibuk] = useState(-1), [gagal, setGagal] = useState(""), penuh = r.agenda.length >= BATAS_RAPAT.agenda, simpan = (agenda: Butir[]) => tindak("simpan", { ...kirimanRapat(r), agenda });
    const buang = async (i: number) => { setSibuk(i); setGagal(""); try { await simpan(r.agenda.filter((_, j) => j !== i)); onJadi("Agendanya diperbarui."); } catch (e) { setGagal(pesan(e)); } finally { setSibuk(-1); } };
    const tombol = ubah ? <span className="fi-btnrow"><Button onClick={() => setDi("usul")} disabled={penuh} disabledReason={`Paling banyak ${BATAS_RAPAT.agenda} agenda`}>Lihat usulan</Button><Button onClick={() => setDi("tulis")} disabled={penuh} disabledReason={`Paling banyak ${BATAS_RAPAT.agenda} agenda`}>Tambah agenda</Button></span> : undefined, form = { r, jaga, simpan, onTutup: () => setDi(null), onJadi: (t: string) => { setDi(null); onJadi(t); } };
    return (
        <Section title="Agenda" actions={r.agenda.length ? tombol : undefined}>
            {gagal && <div className="fi-sect-in"><MessageStrip tone="neg" title="Agenda belum berubah." onClose={() => setGagal("")}>{gagal}</MessageStrip></div>}
            {r.agenda.length ? <div className="fi-sect-in"><ol style={POLOS}>{r.agenda.map((x, i) => <li key={`${i}-${x.judul}`} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, minHeight: 44 }}><span style={{ overflowWrap: "anywhere", minWidth: 0 }}>{i + 1}. {x.judul}</span>{ubah && <Button variant="tertiary" aria-label={`Hapus agenda ${x.judul}`} disabled={sibuk >= 0} disabledReason="Sedang disimpan" onClick={() => void buang(i)}>Hapus</Button>}</li>)}</ol></div>
                : <EmptyState title="Agendanya belum ditulis" message={ubah ? "Notulennya baru bisa diterbitkan sesudah agendanya ada." : "Ketua atau notulis yang menulisnya."} action={tombol} />}
            {di === "tulis" && <Satu {...form} />}
            {di === "usul" && <Usulan {...form} />}
        </Section>
    );
}
type Bentuk = Alat & { simpan: (a: Butir[]) => Promise<unknown>; onTutup: () => void };
function Satu({ r, jaga, simpan, onTutup, onJadi }: Bentuk) {
    const [isi, setIsi] = useState("");
    return <DialogIsian jaga={jaga} terisi={isi !== ""} open onClose={onTutup} title="Tambah agenda" confirmLabel="Tambahkan" cancelLabel="Kembali" confirmDisabled={isi.trim() ? undefined : "Tulis agendanya dulu"} onConfirm={async () => { await simpan([...r.agenda, { judul: isi.trim(), ref: "" }]); onJadi("Agendanya diperbarui."); }}><Tulis label="Yang dibahas" maks={BATAS_RAPAT.butir} nilai={isi} onUbah={setIsi} /></DialogIsian>;
}
function Usulan({ r, jaga, simpan, onTutup, onJadi }: Bentuk) {
    const [load, ulang] = useRapat<DataUsulan>({ bagian: "usulan", id: r.id }), rows = load.data?.rows ?? [], [pilih, setPilih] = useState<readonly string[]>([]), sisa = BATAS_RAPAT.agenda - r.agenda.length;
    return (
        <DialogIsian jaga={jaga} terisi={pilih.length > 0} open onClose={onTutup} title="Usulan agenda" description="Dari keputusan rapat sebelumnya, kasus yang sudah naik tingkat, dan persetujuan yang lama menunggu. Judul yang dipilih terbaca oleh semua peserta." confirmLabel={pilih.length ? `Tambahkan ${pilih.length} agenda` : "Tambahkan"} cancelLabel="Kembali" confirmDisabled={!pilih.length ? "Pilih agendanya dulu" : pilih.length > sisa ? `Tersisa ${sisa} tempat di agenda` : undefined}
            onConfirm={async () => { await simpan([...r.agenda, ...rows.filter((x) => pilih.includes(x.ref)).map(({ judul, ref }) => ({ judul, ref }))]); onJadi(`${pilih.length} agenda ditambahkan.`); }}>
            <Tunggu load={load} ulang={ulang} label="Usulan agenda" />
            {load.data && (rows.length ? <ul style={{ ...POLOS, display: "grid", gap: 4 }}>{rows.map((x) => <li key={x.ref}><label className="fi-check" style={{ alignItems: "flex-start" }}><input type="checkbox" aria-label={x.judul} checked={pilih.includes(x.ref)} onChange={(e) => setPilih(e.target.checked ? [...pilih, x.ref] : pilih.filter((y) => y !== x.ref))} /><span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{x.judul}<Catatan>{x.ket}</Catatan></span></label></li>)}</ul> : <Catatan>Tidak ada yang tertunda. Tulis agendanya sendiri.</Catatan>)}
        </DialogIsian>
    );
}
