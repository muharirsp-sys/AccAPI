/*
 * Tujuan: Surat karyawan (owner Q355, Q356, Q440): permintaan yang sudah disetujui, rancangan dari contoh perusahaan yang datanya terisi sendiri, penerbitan bernomor, dan pembatalan.
 * Caller: ./Karyawan. Dependensi: GET ?bagian=surat|rancang|susunan, GET /api/karyawan/surat/[id] (PDF), POST surat|terbitkan|batalSurat. Main Functions: Surat (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS, pesan, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { ISIAN_SURAT, JENIS_SURAT } from "@/lib/hr/aturan";
import type { Ajuan, SuratBaris } from "@/lib/hr/lihat";
import { tanggalWita } from "@/lib/tampil";
import { FormAlasan, type SusunanKini } from "./Isian";
import { Catatan, Pilih, PilihOrang, Tanggal, Tulis, daftarIsi, tindak, useKaryawan, uuid, type Dasar, type Hak } from "./bersama";

type Isi = { rows: SuratBaris[]; minta: Ajuan[]; hariIni: string; hak: Hak };
type Dialog = { jenis: "tulis"; x?: SuratBaris; minta?: Ajuan } | { jenis: "terbit" | "batal"; x: SuratBaris };
const LENCANA = { draf: { tone: "warn", label: "Rancangan" }, terbit: { tone: "pos", label: "Terbit" }, batal: { tone: "neu", label: "Dibatalkan" } } as const;
export default function Surat({ kabar, jaga }: Dasar) {
    const [load, ulang] = useKaryawan<Isi>({ bagian: "surat" }), [susunan] = useKaryawan<SusunanKini>({ bagian: "susunan" }), d = load.data, s = susunan.data, [di, setDi] = useState<Dialog | null>(null), { tampil, lagi } = useSebagian(d?.rows ?? [], "surat");
    if (!d) return <Tunggu load={load} ulang={ulang} label="Surat" />;
    const jadi = (x: string) => { setDi(null); kabar(x); ulang(); }, buat = <Button disabled={!s} disabledReason={s ? undefined : "Daftar karyawan masih dimuat"} onClick={() => setDi({ jenis: "tulis" })}>Buat surat</Button>;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Surat" />
            {d.minta.length > 0 && <Section title="Permintaan yang belum dibuatkan" subtitle={`${d.minta.length} sudah disetujui`}><ul style={POLOS}>{d.minta.map((a) => <Baris key={a.id} judul={a.nama} ket={a.nomor}><span style={{ overflowWrap: "anywhere" }}>{a.alasan}</span><span className="fi-btnrow fi-btnrow--teks"><Button disabled={!s} disabledReason={s ? undefined : "Daftar karyawan masih dimuat"} aria-label={`Buat surat untuk ${a.nama}, ${a.nomor}`} onClick={() => setDi({ jenis: "tulis", minta: a })}>Buat suratnya</Button></span></Baris>)}</ul></Section>}
            <Section title="Surat" actions={d.rows.length ? buat : undefined}>{!d.rows.length ? <EmptyState title="Belum ada surat" message="Nama, jabatan, dan masa kerjanya terisi sendiri dari data karyawan. Bentuk suratnya diatur di Pengaturan." action={buat} /> : <ul style={POLOS}>{tampil.map((x) => (
                <Baris key={x.id} judul={`${x.judul}, ${x.nama}`} ket={`${x.nomor ?? "Belum bernomor"}, ${tanggalWita(x.tanggal)}, ${x.terbitNama ? `diterbitkan ${x.terbitNama}` : `dibuat ${x.dibuatNama}`}`} lencana={<StatusBadge tone={LENCANA[x.status].tone}>{LENCANA[x.status].label}</StatusBadge>}>
                    {x.alasanBatal && <Catatan>{x.alasanBatal}</Catatan>}
                    <span className="fi-btnrow fi-btnrow--teks">{x.status === "draf" && <><Button variant="primary" aria-label={`Terbitkan ${x.judul} ${x.nama}`} onClick={() => setDi({ jenis: "terbit", x })}>Terbitkan</Button><Button aria-label={`Ubah ${x.judul} ${x.nama}`} onClick={() => setDi({ jenis: "tulis", x })}>Ubah</Button></>}<a className="fi-btn fi-btn--tertiary" aria-label={`Lihat PDF ${x.judul} ${x.nama}`} href={`/api/karyawan/surat/${x.id}`} target="_blank" rel="noreferrer">Lihat PDF</a>{x.status !== "batal" && <Button variant="tertiary" aria-label={`Batalkan ${x.judul} ${x.nama}`} onClick={() => setDi({ jenis: "batal", x })}>Batalkan</Button>}</span>
                </Baris>))}</ul>}{lagi}</Section>
            {di?.jenis === "tulis" && s && <FormSurat x={di.x} minta={di.minta} orang={s.orang} hariIni={d.hariIni} jaga={jaga} onTutup={() => setDi(null)} onJadi={jadi} />}
            {di?.jenis === "terbit" && <Terbit x={di.x} jaga={jaga} onTutup={() => setDi(null)} onJadi={jadi} />}
            {di?.jenis === "batal" && <FormAlasan judul="Batalkan surat ini?" ket={`${di.x.judul}, ${di.x.nama}${di.x.nomor ? `, nomor ${di.x.nomor}. Nomornya tidak dipakai lagi` : ""}.`} tombol="Batalkan surat" jaga={jaga} onTutup={() => setDi(null)} onKirim={async (alasan) => { await tindak("batalSurat", { id: di.x.id, alasan }); jadi("Surat dibatalkan."); }} />}
        </div>
    );
}
type Bentuk = { jaga: Jaga; onTutup: () => void; onJadi: (teks: string) => void };
const NAMA_ISIAN: Record<(typeof ISIAN_SURAT)[number], string> = { nama: "nama", nomor: "nomor karyawan", jabatan: "jabatan", bagian: "bagian", ikatan: "status kerja", mulai_kerja: "tanggal mulai bekerja", tanggal: "tanggal", isi: "keterangan surat" };
function FormSurat({ x, minta, orang, hariIni, jaga, onTutup, onJadi }: Bentuk & { x?: SuratBaris; minta?: Ajuan; orang: SusunanKini["orang"]; hariIni: string }) {
    const semula = { jenis: x?.jenis ?? "", karyawanId: x?.karyawanId ?? minta?.karyawanId ?? "", tanggal: x?.tanggal ?? hariIni, judul: x?.judul ?? "", isi: x?.isi ?? "" }, [f, setF] = useState(semula), [id] = useState(() => x?.id ?? uuid()), [sibuk, setSibuk] = useState(false), [galat, setGalat] = useState(""), ada = (y: Partial<typeof f>) => setF({ ...f, ...y } as typeof f);
    const kurang = [...new Set([...f.isi.matchAll(/\{([a-z_]+)\}/g)].map((m) => NAMA_ISIAN[m[1] as keyof typeof NAMA_ISIAN] ?? m[1]))], siapa = orang.some((o) => o.id === f.karyawanId) || !f.karyawanId ? orang : [...orang, { id: f.karyawanId, nama: x?.nama ?? minta?.nama ?? "", jabatan: "" }];
    async function isiDariContoh() {
        setSibuk(true); setGalat("");
        const r = await baca(`/api/karyawan?${new URLSearchParams({ bagian: "rancang", jenis: f.jenis, karyawanId: f.karyawanId, tanggal: f.tanggal })}`, (j) => j as unknown as { judul: string; isi: string }, "Contoh suratnya gagal dimuat.").catch((e) => ({ data: undefined, error: pesan(e) }));
        if (r.data) ada({ judul: r.data.judul, isi: r.data.isi }); else setGalat(r.error ?? "Contoh suratnya gagal dimuat.");
        setSibuk(false);
    }
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={x ? "Ubah rancangan surat" : "Buat surat"} description={minta ? `Permintaan ${minta.nomor}: ${minta.alasan}` : undefined} confirmLabel="Simpan rancangan" confirmDisabled={!f.jenis || !f.karyawanId ? "Pilih jenis surat dan karyawannya" : !f.tanggal ? "Isi tanggal suratnya" : !f.judul.trim() || !f.isi.trim() ? "Isi judul dan isi suratnya" : undefined}
            onConfirm={async () => { await tindak("surat", { id, ...f, ajuanId: x?.ajuanId ?? minta?.id ?? null, versi: x?.versi ?? "" }); onJadi("Rancangan surat tersimpan. Periksa PDF-nya sebelum diterbitkan."); }}>
            <Isian>{x ? <div className="fi-field"><span className="fi-label">Jenis dan penerima</span><span>{JENIS_SURAT[x.jenis]}, {x.nama}</span></div> : <><Pilih label="Jenis surat" isi={daftarIsi(JENIS_SURAT)} nilai={f.jenis} onUbah={(jenis) => ada({ jenis: jenis as typeof f.jenis })} />{minta ? <div className="fi-field"><span className="fi-label">Karyawan</span><span>{minta.nama}</span></div> : <PilihOrang label="Karyawan" orang={siapa} nilai={f.karyawanId} onUbah={(karyawanId) => ada({ karyawanId })} />}</>}<Tanggal label="Tanggal surat" nilai={f.tanggal} onUbah={(tanggal) => ada({ tanggal })} /></Isian>
            <span className="fi-btnrow fi-btnrow--teks"><Button busy={sibuk} disabled={!f.jenis || !f.karyawanId || !f.tanggal} disabledReason={!f.jenis || !f.karyawanId || !f.tanggal ? "Pilih jenis surat dan karyawannya dulu" : undefined} onClick={() => void isiDariContoh()}>{f.isi ? "Isi ulang dari contoh" : "Isi dari contoh"}</Button>{f.isi !== "" && <span className="fi-small fi-muted">Mengganti judul dan isi di bawah.</span>}</span>
            {galat && <MessageStrip tone="neg">{galat}</MessageStrip>}
            <Tulis label="Judul" maks={120} nilai={f.judul} onUbah={(judul) => ada({ judul })} />
            <IsianPanjang label="Isi surat" required baris={12} maks={8000} nilai={f.isi} onUbah={(isi) => ada({ isi })} />
            {kurang.length > 0 && <MessageStrip tone="warn" title="Belum bisa diterbitkan.">Ganti dulu tulisan di dalam kurung kurawal: {kurang.join(", ")}.</MessageStrip>}
        </DialogIsian>
    );
}
function Terbit({ x, jaga, onTutup, onJadi }: Bentuk & { x: SuratBaris }) {
    const [dasar, setDasar] = useState(""), wajib = x.jenis === "peringatan";
    return <DialogIsian jaga={jaga} terisi={dasar !== ""} open onClose={onTutup} title="Terbitkan surat ini?" description={`${x.judul} untuk ${x.nama}, tertanggal ${tanggalWita(x.tanggal)}. Suratnya mendapat nomor, tidak bisa diubah lagi, dan bisa diunduh orangnya di Halaman Saya.`} cancelLabel="Kembali" confirmLabel="Terbitkan" confirmDisabled={wajib && !dasar.trim() ? "Sebutkan pemeriksaan yang sudah disahkan" : undefined} onConfirm={async () => { const r = await tindak("terbitkan", { id: x.id, versi: x.versi, dasar }); onJadi(`Surat terbit dengan nomor ${String(r.nomor)}.`); }}>{wajib && <IsianPanjang label="Dasar surat peringatan" required maks={300} help="Pemeriksaan mana yang sudah disahkan dan kapan." nilai={dasar} onUbah={setDasar} />}</DialogIsian>;
}
