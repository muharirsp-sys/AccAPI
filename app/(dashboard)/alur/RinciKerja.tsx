/*
 * Tujuan: Satu pekerjaan (owner Q817-Q820): langkah yang harus dikerjakan akun ini beserta pilihan hasilnya, langkah yang sudah lewat dan sedang berjalan, gambar kemajuannya, serta mengalihkan dan menghentikannya.
 * Caller: ./Alur. Dependensi: GET ?kerja=, POST selesaikan|alihkan|hentikan /api/alur. Main Functions: RinciKerja (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Catatan, PilihOrang } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Riwayat } from "@/app/(dashboard)/umum/bersama";
import { Button, KeyValues, MessageStrip, Section, StatusBadge, type Tone } from "@/components/fiori/core";
import { BATAS_ALUR as B, STATUS_TUGAS, kembaliKe, lanjutnya, type StatusTugas } from "@/lib/alur/aturan";
import type { RincianKerja, TugasRinci } from "@/lib/alur/lihat";
import { waktuWita } from "@/lib/tampil";
import { LencanaKerja, panjang, tindak, useAlur, type Akun, type Dasar } from "./bersama";
import Gambar, { tandaDari } from "./Gambar";

type Data = Akun & RincianKerja;
type Buka = { jenis: "selesaikan" | "alihkan"; t: TugasRinci } | { jenis: "hentikan" };
const NADA: Record<StatusTugas, Tone> = { buka: "info", tunggu: "neu", selesai: "pos", lewat: "neu" }, ALASAN = 5;
export default function RinciKerja({ di, kabar, jaga, buka }: Dasar) {
    const [load, ulang] = useAlur<Data>({ kerja: di.id! }), d = load.data, [dialog, setDialog] = useState<Buka | null>(null), kembali = <div className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={() => buka({ bagian: "kerja" })}>Kembali ke daftar</Button></div>;
    if (!d) return <div className="grid gap-4">{kembali}<Tunggu load={load} ulang={ulang} label="Pekerjaan" /></div>;
    const { k, alur } = d, saya = d.tugas.filter((t) => t.kerjakan), jadi = (t: string) => { setDialog(null); ulang(); kabar(t); }, bentuk = { jaga, onTutup: () => setDialog(null), onJadi: jadi, d };
    return (
        <div className="grid gap-4">
            {kembali}
            <Tunggu load={load} ulang={ulang} label="Pekerjaan" />
            {saya.map((t) => (
                <Section key={t.urut} title={`Giliran Anda: ${t.nama}`} subtitle={`Selesaikan paling lambat ${waktuWita(t.batas!)} WITA`} actions={t.lewat ? <StatusBadge tone="neg">Lewat batas waktu</StatusBadge> : undefined}>
                    <div className="fi-sect-in grid gap-3">
                        <p style={{ margin: 0, ...panjang }}>{t.kerjakan!.tugas}</p>
                        <Pengulangan d={d} t={t} />
                        <span className="fi-btnrow"><Button variant="primary" aria-label={`Selesaikan ${t.nama}`} onClick={() => setDialog({ jenis: "selesaikan", t })}>Selesaikan langkah</Button></span>
                    </div>
                </Section>
            ))}
            <Section title={k.judul} subtitle={`${k.nomor}. ${alur.nama}, versi ${alur.ke}`} actions={<LencanaKerja s={k.status} />}>
                <div className="fi-sect-in grid gap-3">
                    {k.status === "henti" && <MessageStrip tone="info" title={`Dihentikan ${k.hentiNama}, ${waktuWita(k.selesai!)} WITA.`}>{k.hentiKet}</MessageStrip>}
                    {k.uraian && <p style={{ margin: 0, ...panjang }}>{k.uraian}</p>}
                    <KeyValues items={[["Dimulai", `${k.pemulai}, ${waktuWita(k.dibuat)} WITA`], ...(k.status === "selesai" ? [["Selesai", `${waktuWita(k.selesai!)} WITA`] as [string, string]] : []), ...(k.rujukan ? [["Rujukan", k.rujukan] as [string, string]] : []), ["Kegunaan alur", alur.tujuan], ["Penanggung jawab alur", alur.pemilik]]} />
                    {(alur.terbaca || d.hentikan) && <div className="fi-btnrow">{alur.terbaca && <Button onClick={() => buka({ bagian: "alur", id: alur.id })}>Lihat alurnya</Button>}{d.hentikan && <Button onClick={() => setDialog({ jenis: "hentikan" })}>Hentikan pekerjaan</Button>}</div>}
                </div>
            </Section>
            <Section title="Kemajuan"><div className="fi-sect-in"><Gambar langkah={alur.langkah} tanda={tandaDari(d.tugas)} /></div></Section>
            <Section title="Langkah"><ol style={POLOS}>{d.tugas.map((t) => (
                <Baris key={t.urut} judul={`${t.nama}${t.putaran > 1 ? `, putaran ke-${t.putaran}` : ""}`} ket={t.oleh ? `${t.oleh}, ${waktuWita(t.selesai!)} WITA` : t.penerima} lencana={<StatusBadge tone={t.lewat ? "neg" : NADA[t.status]}>{t.lewat ? "Lewat batas waktu" : STATUS_TUGAS[t.status]}</StatusBadge>}>
                    {t.hasil && <p style={{ margin: 0, ...panjang }}><b>{t.hasil}</b>{t.catatan && `. ${t.catatan}`}</p>}
                    {t.status === "buka" && k.status === "jalan" && <Catatan>Sejak {waktuWita(t.dibuka!)} WITA, paling lambat {waktuWita(t.batas!)} WITA. {t.orang.length ? `Bisa dikerjakan ${t.orang.slice(0, 5).join(", ")}${t.orang.length > 5 ? ` dan ${t.orang.length - 5} orang lain` : ""}.` : "Belum ada orang yang bisa mengerjakannya. Penanggung jawab alur harus mengalihkannya."}</Catatan>}
                    {t.status === "buka" && d.alihkan && <span className="fi-btnrow"><Button aria-label={`Alihkan ${t.nama}`} onClick={() => setDialog({ jenis: "alihkan", t })}>Alihkan</Button></span>}
                </Baris>
            ))}</ol></Section>
            <Riwayat rows={d.riwayat} />
            {dialog?.jenis === "selesaikan" && <Menyelesaikan {...bentuk} t={dialog.t} />}
            {dialog?.jenis === "alihkan" && <Mengalihkan {...bentuk} t={dialog.t} />}
            {dialog?.jenis === "hentikan" && <Menghentikan {...bentuk} />}
        </div>
    );
}
/** Catatan dari langkah yang mengembalikannya, supaya yang mengulang tahu yang harus dibetulkan. */
function Pengulangan({ d, t }: { d: Data; t: TugasRinci }) {
    const asal = t.putaran > 1 ? d.tugas.filter((x) => x.catatan && x.urut < t.urut && x.status === "selesai" && d.alur.langkah.find((l) => l.kode === x.langkah)?.hasil.some((h) => h.nama === x.hasil && h.ke.includes(t.langkah)) && kembaliKe(d.alur.langkah, x.langkah, [t.langkah])).at(-1) : undefined;
    return asal ? <MessageStrip tone="warn" title={`Dikerjakan ulang, dikembalikan ${asal.oleh} dari langkah ${asal.nama}.`}>{asal.catatan}</MessageStrip> : null;
}
type Prop = Bentuk & { d: Data };
function Menyelesaikan({ d, t, jaga, onTutup, onJadi }: Prop & { t: TugasRinci }) {
    const [hasil, setHasil] = useState(""), [catatan, setCatatan] = useState(""), pilihan = t.kerjakan!.hasil, h = pilihan.find((x) => x.nama === hasil), ulang = h ? kembaliKe(d.alur.langkah, t.langkah, h.ke) : false;
    return (
        <DialogIsian jaga={jaga} terisi={hasil !== "" || catatan !== ""} open onClose={onTutup} title={`Selesaikan ${t.nama}`} description="Hasil yang sudah disimpan tidak bisa diubah." confirmLabel="Simpan hasil" cancelLabel="Kembali" confirmDisabled={!h ? "Pilih hasilnya" : ulang && catatan.trim().length < ALASAN ? "Tulis yang harus dibetulkan" : undefined}
            onConfirm={async () => { const r = await tindak("selesaikan", { id: d.k.id, urut: t.urut, hasil, catatan }) as { selesai: boolean; lanjut: string[] }; onJadi(r.selesai ? "Langkah selesai, dan pekerjaannya selesai." : `Langkah selesai. Sekarang berjalan: ${r.lanjut.join(", ")}.`); }}>
            <div className="grid gap-3">
                <div role="radiogroup" aria-label="Hasil" className="grid">{pilihan.map((x) => <label key={x.nama} className="fi-check"><input type="radio" name="hasil-langkah" checked={hasil === x.nama} onChange={() => setHasil(x.nama)} /><span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{x.nama}<span className="fi-small fi-muted">, {lanjutnya(x, d.alur.langkah)}</span></span></label>)}</div>
                <IsianPanjang label={ulang ? "Yang harus dibetulkan" : "Catatan"} required={ulang} nilai={catatan} onUbah={setCatatan} baris={3} maks={B.catatan} help={ulang ? "Langkah sebelumnya akan dikerjakan ulang." : undefined} />
            </div>
        </DialogIsian>
    );
}
function Mengalihkan({ d, t, jaga, onTutup, onJadi }: Prop & { t: TugasRinci }) {
    const [keId, setKe] = useState(""), [alasan, setAlasan] = useState("");
    return (
        <DialogIsian jaga={jaga} terisi={keId !== "" || alasan !== ""} open onClose={onTutup} title={`Alihkan ${t.nama}`} description={`Sekarang untuk ${t.penerima}. Batas waktunya tidak berubah.`} confirmLabel="Alihkan" cancelLabel="Kembali" confirmDisabled={!keId ? "Pilih orangnya" : alasan.trim().length < ALASAN ? "Tulis alasannya" : undefined}
            onConfirm={async () => { await tindak("alihkan", { id: d.k.id, versi: d.k.versi, urut: t.urut, keId, alasan }); onJadi(`${t.nama} dialihkan.`); }}>
            <div className="grid gap-3"><PilihOrang label="Dikerjakan oleh" orang={d.alihkan ?? []} nilai={keId} onUbah={setKe} /><IsianPanjang label="Alasan" required nilai={alasan} onUbah={setAlasan} maks={B.catatan} /></div>
        </DialogIsian>
    );
}
function Menghentikan({ d, jaga, onTutup, onJadi }: Prop) {
    const [alasan, setAlasan] = useState("");
    return (
        <DialogIsian jaga={jaga} terisi={alasan !== ""} open onClose={onTutup} title={`Hentikan ${d.k.nomor}?`} description="Langkah yang belum selesai ditutup, dan pekerjaan ini tidak bisa dilanjutkan lagi." tone="negative" confirmLabel="Hentikan pekerjaan" cancelLabel="Kembali" confirmDisabled={alasan.trim().length < ALASAN ? "Tulis alasannya" : undefined}
            onConfirm={async () => { await tindak("hentikan", { id: d.k.id, versi: d.k.versi, alasan }); onJadi(`${d.k.nomor} dihentikan.`); }}>
            <IsianPanjang label="Alasan" required nilai={alasan} onUbah={setAlasan} maks={B.catatan} />
        </DialogIsian>
    );
}
