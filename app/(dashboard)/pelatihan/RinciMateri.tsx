/*
 * Tujuan: Satu materi (owner Q414-Q420, Q428): bahan dan soalnya beserta kuncinya untuk diperiksa pengesah, pengesahannya, siapa yang belum lulus, soal yang paling sering salah, dan versi sebelumnya.
 * Caller: ./Pelatihan. Dependensi: GET ?bagian=rinci|materi, POST putus /api/pelatihan, ./FormMateri, ../karyawan/Putus. Main Functions: RinciMateri (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Catatan } from "@/app/(dashboard)/karyawan/bersama";
import { FormPutus, TombolPutus, type Hasil } from "@/app/(dashboard)/karyawan/Putus";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, KeyValues, MessageStrip, Section } from "@/components/fiori/core";
import { STATUS_MATERI, type StatusMateri } from "@/lib/pelatihan/aturan";
import { tanggalWita } from "@/lib/tampil";
import FormMateri from "./FormMateri";
import { IsiMateri, LencanaBelajar, LencanaMateri, izinPendek, tindak, useLatih, type DaftarMateri, type SatuMateri } from "./bersama";

export default function RinciMateri({ id, kabar, jaga, onKembali, onBuka }: { id: string; kabar: (t: string) => void; jaga: Jaga; onKembali: () => void; onBuka: (id: string) => void }) {
    const [load, ulang] = useLatih<SatuMateri>({ bagian: "rinci", id }), [daftar, ulangDaftar] = useLatih<DaftarMateri>({ bagian: "materi" }), d = load.data, m = d?.materi, [di, setDi] = useState<Hasil | "ubah" | "cabut" | null>(null), tutup = () => setDi(null), jadi = (t: string) => { setDi(null); kabar(t); ulang(); ulangDaftar(); };
    const jabatan = new Map((daftar.data?.jabatan ?? []).map((j) => [j.id, j.nama])), baru = daftar.data?.rows.find((x) => x.id === id)?.sopBaru, draf = m && daftar.data?.rows.find((x) => x.kode === m.kode && x.status === "draf" && x.id !== id);
    return (
        <div className="grid gap-4">
            <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={onKembali}>Kembali ke daftar materi</Button></span>
            <Tunggu load={load} ulang={ulang} label="Materi" />
            {d && m && <>
                <Section title={m.judul} subtitle={`${m.kode} versi ${m.versi}`} actions={<LencanaMateri status={m.status} />}>
                    <div className="fi-sect-in" style={{ gap: 12 }}>
                        <KeyValues align="start" items={[["Untuk", m.jabatan.length ? m.jabatan.map((j) => jabatan.get(j) ?? "Jabatan lama").join(", ") : "Semua karyawan"], ["Sifat", m.wajib ? "Wajib" : "Tidak wajib"], ["Batas mengerjakan", `${m.batasHari} hari`], ["Diulang", m.ulangBulan ? `Tiap ${m.ulangBulan} bulan` : "Cukup sekali"], ...(m.soal.length ? [["Nilai lulus", `${m.lulus} dari 100`] as [string, string]] : []), ["Disusun", `${m.olehNama}, ${tanggalWita(m.pada)}`], ...(m.putusNama ? [[m.status === "dicabut" ? "Dicabut atau ditolak" : "Disahkan", `${m.putusNama}, ${tanggalWita(m.putusPada)}`] as [string, string]] : []), ...(m.akses.length ? [["Diperlukan untuk izin", m.akses.map(izinPendek).join(", ")] as [string, string]] : [])]} />
                        {m.putusAlasan && <Catatan>{m.putusAlasan}</Catatan>}
                        {m.perubahan && <Catatan>Yang berubah: {m.perubahan} {m.ulangi ? "Yang sudah lulus harus belajar lagi." : "Yang sudah lulus tidak perlu mengulang."}</Catatan>}
                        {m.status === "draf" ? <TombolPutus nama={`materi ${m.judul}`} hak={d.hak} onPilih={setDi} /> : null}
                        <span className="fi-btnrow">
                            {d.hak.kelola && m.status === "draf" && <Button disabled={!daftar.data} disabledReason="Menunggu daftar jabatan dan SOP" onClick={() => setDi("ubah")}>Ubah rancangan</Button>}
                            {d.hak.kelola && (m.status === "terbit" || (m.status === "dicabut" && daftar.data?.lama.some((x) => x.id === m.id))) && (draf ? <Button onClick={() => onBuka(draf.id)}>Buka rancangan versi {draf.versi}</Button> : <Button disabled={!daftar.data} disabledReason="Menunggu daftar jabatan dan SOP" onClick={() => setDi("ubah")}>Buat versi baru</Button>)}
                            {d.hak.sahkan && m.status === "terbit" && <Button variant="tertiary" onClick={() => setDi("cabut")}>Tidak dipakai lagi</Button>}
                        </span>
                    </div>
                </Section>
                {baru && <MessageStrip tone="warn" title={`SOP ${d.sop?.judul ?? m.sopKode} sudah versi ${baru}.`}>Materi ini masih memakai versi {m.sopVersi}. Buat versi baru supaya yang dipelajari sama dengan yang berlaku.</MessageStrip>}
                <Section title="Isi materi"><div className="fi-sect-in"><IsiMateri m={m} sop={d.sop} /></div></Section>
                {m.soal.length > 0 && <Section title="Soal" subtitle={`${m.soal.length} soal, kunci jawabannya hanya terlihat di sini`}>
                    <ol style={POLOS}>{m.soal.map((s, i) => { const x = d.salah.find((y) => y.id === s.id); return (
                        <Baris key={s.id} judul={`${i + 1}. ${s.tanya}`} ket={x?.salah ? `${x.salah} dari ${x.dijawab} jawaban salah` : undefined}>
                            {s.kasus && <span style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{s.kasus}</span>}
                            <ul className="fi-titik">{s.pilihan.map((p, n) => <li key={n}>{n === s.benar ? <b>{p} (jawaban benar)</b> : p}</li>)}</ul>
                            {s.sebab && <Catatan>{s.sebab}</Catatan>}
                        </Baris>); })}</ol>
                </Section>}
                {m.status === "terbit" && <Orang rows={d.orang} />}
                {d.versi.length > 1 && <Section title="Versi"><ul style={POLOS}>{d.versi.map((v) => <Baris key={v.versi} judul={`Versi ${v.versi}`} ket={[STATUS_MATERI[v.status as StatusMateri], v.oleh && `${v.oleh}, ${tanggalWita(v.pada)}`, v.perubahan].filter(Boolean).join(". ")} />)}</ul></Section>}
                {di === "ubah" && daftar.data && <FormMateri d={daftar.data} lama={m} jaga={jaga} onTutup={tutup} onJadi={jadi} />}
                {di === "cabut" && <FormCabut m={m} jaga={jaga} onTutup={tutup} onJadi={jadi} />}
                {(di === "sah" || di === "tolak" || di === "batal") && <FormPutus nama={`materi ${m.judul}`} hasil={di} sendiri={m.olehId === d.hak.id} akibat={d.versi.some((v) => v.status === "terbit") ? `Versi ${m.versi} menggantikan versi sebelumnya. ${m.ulangi ? "Yang sudah lulus harus belajar lagi." : "Yang sudah lulus tidak perlu mengulang."}` : "Materinya tampil di Halaman Saya orang yang dituju."} jaga={jaga} jalan={(alasan) => tindak("putus", { id: m.id, putusan: di, alasan, dilihat: m.pada })} onTutup={tutup} onJadi={jadi} />}
            </>}
        </div>
    );
}
type O = SatuMateri["orang"][number];
/** Yang belum lulus lebih dulu, supaya terlihat siapa yang perlu diingatkan. */
function Orang({ rows }: { rows: readonly O[] }) {
    const urut = ["lewat", "gagal", "ulang", "belum", "lulus"], urutan = [...rows].sort((a, b) => urut.indexOf(a.keadaan) - urut.indexOf(b.keadaan)), { tampil, lagi } = useSebagian(urutan, "orang"), lulus = rows.filter((o) => o.keadaan === "lulus").length;
    return (
        <>
            <Section title="Yang mengerjakan" subtitle={rows.length ? `${lulus} dari ${rows.length} orang sudah lulus` : "Belum ada orang di jabatan itu"}>
                {rows.length > 0 && <ul style={POLOS}>{tampil.map((o) => <Baris key={o.id} judul={o.nama} ket={[o.jabatan, o.keadaan === "lulus" ? o.berlaku && `berlaku sampai ${tanggalWita(o.berlaku)}` : o.batas && `batas ${tanggalWita(o.batas)}`].filter(Boolean).join(", ")} lencana={<LencanaBelajar keadaan={o.keadaan} />} />)}</ul>}
            </Section>
            {lagi}
        </>
    );
}
function FormCabut({ m, jaga, onTutup, onJadi }: { m: SatuMateri["materi"]; jaga: Jaga; onTutup: () => void; onJadi: (t: string) => void }) {
    const [alasan, setAlasan] = useState("");
    return <DialogIsian jaga={jaga} terisi={alasan !== ""} open onClose={onTutup} title={`${m.judul} tidak dipakai lagi?`} description="Materinya hilang dari Halaman Saya. Kelulusan yang sudah tercatat tetap tersimpan." confirmLabel="Tidak dipakai lagi" cancelLabel="Kembali" tone="negative" confirmDisabled={alasan.trim() ? undefined : "Tulis alasannya"} onConfirm={async () => { await tindak("putus", { id: m.id, putusan: "cabut", alasan }); onJadi(`${m.judul} tidak dipakai lagi.`); }}><IsianPanjang label="Alasan" required maks={300} nilai={alasan} onUbah={setAlasan} /></DialogIsian>;
}
