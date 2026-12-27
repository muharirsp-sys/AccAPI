/*
 * Tujuan: Daftar pekerjaan saat karyawan masuk, pindah, atau keluar (owner Q357-Q359, Q414): siapa mengerjakan apa, mana yang belum, dan menutup daftarnya bila semua sudah ditandai.
 * Caller: ./Rangkaian, ./Profil. Dependensi: POST butir|pj|tambahButir|tutupRangkaian /api/karyawan, ./Daftar (bacaAkun). Main Functions: DaftarKerja (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, Section, StatusBadge } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { JENIS_RANGKAIAN } from "@/lib/hr/aturan";
import type { Rangkaian } from "@/lib/hr/lihat";
import { tanggalWita } from "@/lib/tampil";
import { bacaAkun } from "./Daftar";
import { Catatan, Pilih, Tulis, tindak, uuid } from "./bersama";

type Butir = Rangkaian["butir"][number];
type Dialog = { jenis: "selesai" | "tidak_perlu" | "buka" | "pj"; b: Butir } | { jenis: "tambah" | "tutup" | "batal" };
export default function DaftarKerja({ r, hariIni, kelola, jaga, onSelesai, bernama = true, bukaProfil }: { r: Rangkaian; hariIni: string; kelola: boolean; jaga: Jaga; onSelesai: (teks: string) => void; bernama?: boolean; bukaProfil?: () => void }) {
    const jalan = r.status === "berjalan", belum = r.butir.filter((b) => !b.hasil), [buka, setBuka] = useState(!bernama || belum.length > 0 && r.tanggal <= hariIni), [di, setDi] = useState<Dialog | null>(null), jadi = (x: string) => { setDi(null); onSelesai(x); };
    const status = !jalan ? <StatusBadge tone={r.status === "selesai" ? "pos" : "neu"}>{r.status === "selesai" ? "Selesai" : "Dibatalkan"}</StatusBadge> : !belum.length ? <StatusBadge tone="info">Siap ditutup</StatusBadge> : <StatusBadge tone={r.tanggal < hariIni ? "warn" : "neu"}>{belum.length} dari {r.butir.length} belum</StatusBadge>;
    return (
        <Section title={bernama ? r.nama : JENIS_RANGKAIAN[r.jenis]} subtitle={`${bernama ? `${JENIS_RANGKAIAN[r.jenis]}, ` : ""}${tanggalWita(r.tanggal)}${r.keterangan ? `. ${r.keterangan}` : ""}`} actions={status}>
            {r.alasan && <div className="fi-sect-in"><Catatan>{r.alasan}</Catatan></div>}
            {buka && <ul style={POLOS}>{r.butir.map((b) => (
                <Baris key={b.id} judul={b.isi} ket={[b.bagian, b.hasil ? b.oleh && `ditandai ${b.oleh}` : b.pjNama ? `petugas ${b.pjNama}` : "petugasnya belum ditunjuk"].filter(Boolean).join(", ")} lencana={b.hasil ? <StatusBadge tone="pos">{b.hasil === "selesai" ? "Selesai" : "Tidak perlu"}</StatusBadge> : undefined}>
                    {b.catatan && <Catatan>{b.catatan}</Catatan>}
                    {jalan && kelola && <span className="fi-btnrow fi-btnrow--teks">{b.hasil ? <Button variant="tertiary" aria-label={`Buka lagi: ${b.isi}`} onClick={() => setDi({ jenis: "buka", b })}>Buka lagi</Button> : <><Button aria-label={`Selesai: ${b.isi}`} onClick={() => setDi({ jenis: "selesai", b })}>Sudah selesai</Button><Button variant="tertiary" aria-label={`Tidak perlu: ${b.isi}`} onClick={() => setDi({ jenis: "tidak_perlu", b })}>Tidak perlu</Button><Button variant="tertiary" aria-label={`Tunjuk petugas: ${b.isi}`} onClick={() => setDi({ jenis: "pj", b })}>{b.pjNama ? "Ganti petugas" : "Tunjuk petugas"}</Button></>}</span>}
                </Baris>))}</ul>}
            <div className="fi-sect-in" style={{ borderTop: buka ? "1px solid var(--line)" : 0 }}><span className="fi-btnrow fi-btnrow--teks">
                {jalan && kelola && !belum.length && <Button variant="primary" onClick={() => setDi({ jenis: "tutup" })}>Tutup daftar ini</Button>}
                <Button variant={buka ? "tertiary" : "secondary"} aria-expanded={buka} onClick={() => setBuka(!buka)}>{buka ? "Sembunyikan pekerjaannya" : `Lihat ${r.butir.length} pekerjaan`}</Button>
                {jalan && kelola && buka && <Button variant="tertiary" onClick={() => setDi({ jenis: "tambah" })}>Tambah pekerjaan</Button>}
                {bukaProfil && <Button variant="tertiary" aria-label={`Buka profil ${r.nama}`} onClick={bukaProfil}>Buka profil</Button>}
                {jalan && kelola && buka && <Button variant="tertiary" onClick={() => setDi({ jenis: "batal" })}>Batalkan daftar</Button>}
            </span></div>
            {di && "b" in di && di.jenis === "pj" && <Petugas b={di.b} jaga={jaga} onTutup={() => setDi(null)} onJadi={jadi} />}
            {di && "b" in di && di.jenis !== "pj" && <Tandai b={di.b} hasil={di.jenis === "buka" ? null : di.jenis} nama={r.nama} jaga={jaga} onTutup={() => setDi(null)} onJadi={jadi} />}
            {di?.jenis === "tambah" && <Tambah r={r} jaga={jaga} onTutup={() => setDi(null)} onJadi={jadi} />}
            {(di?.jenis === "tutup" || di?.jenis === "batal") && <Tutup r={r} batal={di.jenis === "batal"} jaga={jaga} onTutup={() => setDi(null)} onJadi={jadi} />}
        </Section>
    );
}
type Bentuk = { jaga: Jaga; onTutup: () => void; onJadi: (teks: string) => void };
const TANYA = { selesai: ["Tandai selesai?", "Tandai selesai"], tidak_perlu: ["Tidak perlu dikerjakan?", "Tandai tidak perlu"], buka: ["Buka lagi pekerjaan ini?", "Buka lagi"] } as const;
function Tandai({ b, hasil, nama, jaga, onTutup, onJadi }: Bentuk & { b: Butir; hasil: "selesai" | "tidak_perlu" | null; nama: string }) {
    const [catatan, setCatatan] = useState(""), wajib = hasil === "tidak_perlu", [judul, tombol] = TANYA[hasil ?? "buka"];
    return <DialogIsian jaga={jaga} terisi={catatan !== ""} open onClose={onTutup} title={judul} description={`${b.isi}, untuk ${nama}.`} cancelLabel="Kembali" confirmLabel={tombol} confirmDisabled={wajib && !catatan.trim() ? "Tulis kenapa tidak perlu" : undefined} onConfirm={async () => { await tindak("butir", { id: b.id, hasil, catatan }); onJadi(hasil ? "Pekerjaan sudah ditandai." : "Pekerjaan dibuka lagi."); }}>{hasil && <IsianPanjang label={wajib ? "Kenapa tidak perlu" : "Catatan"} required={wajib} maks={300} nilai={catatan} onUbah={setCatatan} />}</DialogIsian>;
}
function Petugas({ b, jaga, onTutup, onJadi }: Bentuk & { b: Butir }) {
    const [akun] = useLoad(bacaAkun), [pj, setPj] = useState(b.pjId ?? "");
    return <DialogIsian jaga={jaga} terisi={pj !== (b.pjId ?? "")} open onClose={onTutup} title="Siapa yang mengerjakan?" description={b.isi} confirmLabel="Simpan petugas" confirmDisabled={pj === (b.pjId ?? "") ? "Pilih petugas lain" : undefined} onConfirm={async () => { await tindak("pj", { id: b.id, pjId: pj || null }); onJadi("Petugasnya tersimpan. Pekerjaan ini tampil di Halaman Saya miliknya."); }}><Pilih label="Petugas" wajib={false} kosong="Belum ditunjuk" help={akun.status === "galat" ? "Daftar akun gagal dimuat. Tutup lalu buka lagi." : akun.data ? undefined : "Memuat daftar akun."} isi={(akun.data ?? []).map((x) => [x.id, x.nama] as const)} nilai={pj} onUbah={setPj} /></DialogIsian>;
}
function Tambah({ r, jaga, onTutup, onJadi }: Bentuk & { r: Rangkaian }) {
    const [f, setF] = useState({ bagian: "", isi: "" }), [id] = useState(uuid);
    return <DialogIsian jaga={jaga} terisi={f.bagian + f.isi !== ""} open onClose={onTutup} title="Tambah pekerjaan" description={`${JENIS_RANGKAIAN[r.jenis]}, ${r.nama}.`} confirmLabel="Tambah pekerjaan" confirmDisabled={!f.bagian.trim() || !f.isi.trim() ? "Isi bagian dan pekerjaannya" : undefined} onConfirm={async () => { await tindak("tambahButir", { id, rangkaianId: r.id, ...f }); onJadi("Pekerjaan ditambahkan."); }}><Tulis label="Bagian yang mengerjakan" maks={60} nilai={f.bagian} onUbah={(bagian) => setF({ ...f, bagian })} /><IsianPanjang label="Pekerjaannya" required maks={300} nilai={f.isi} onUbah={(isi) => setF({ ...f, isi })} /></DialogIsian>;
}
function Tutup({ r, batal, jaga, onTutup, onJadi }: Bentuk & { r: Rangkaian; batal: boolean }) {
    const [alasan, setAlasan] = useState("");
    return <DialogIsian jaga={jaga} terisi={alasan !== ""} open onClose={onTutup} title={batal ? "Batalkan daftar ini?" : "Tutup daftar ini?"} description={`${JENIS_RANGKAIAN[r.jenis]}, ${r.nama}. ${batal ? "Pekerjaannya tidak lagi ditagih ke siapa pun." : "Semua pekerjaannya sudah ditandai."}`} cancelLabel="Kembali" tone={batal ? "negative" : "primary"} confirmLabel={batal ? "Batalkan daftar" : "Tutup daftar"} confirmDisabled={batal && !alasan.trim() ? "Tulis alasannya" : undefined} onConfirm={async () => { await tindak("tutupRangkaian", { id: r.id, batal, alasan }); onJadi(batal ? "Daftar pekerjaan dibatalkan." : "Daftar pekerjaan selesai."); }}><IsianPanjang label={batal ? "Alasan" : "Catatan"} required={batal} maks={300} nilai={alasan} onUbah={setAlasan} /></DialogIsian>;
}
