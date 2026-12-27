/*
 * Tujuan: Gaji satu orang di satu periode (owner Q374-Q377, Q381, Q383): slipnya, yang perlu dijelaskan, bedanya dengan bulan lalu dan dengan hitungan perusahaan, isian bulanan, koreksi periode lama, pertanyaannya, dan riwayat siapa yang mengerjakan serta membukanya.
 * Caller: ./Gaji. Dependensi: GET ?bagian=orang dan ?bagian=periode, POST jelaskan|tahan|isian|koreksi|batalIsian /api/gaji, ./Slip, ./Langkah. Main Functions: Orang (default). Side Effects: HTTP; membuka rincian dicatat server.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Pilih, Tulis, uuid } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang, angka, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, DaftarNilai, EmptyState, KeyValues, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { GOLONGAN, MASALAH, MENAHAN, TERKUNCI, tertahan, type StatusGaji } from "@/lib/gaji/aturan";
import type { isiOrang } from "@/lib/gaji/lihat";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import TombolLangkah from "./Langkah";
import { BedaLalu, Slip } from "./Slip";
import { FormJawab } from "./Tanya";
import { LencanaGaji, Uang, angkaUang, tindak, useGaji, type Bentuk, type Dasar, type Umum } from "./bersama";

type Isi = NonNullable<Awaited<ReturnType<typeof isiOrang>>> & Umum;
type Diisi = Isi["diisi"][number];
type Dialog = { jenis: "jelas" | "tahan" | "lanjut" | "koreksi" } | { jenis: "isian"; k: Diisi } | { jenis: "batal"; k: Isi["koreksi"][number] } | { jenis: "jawab"; t: Isi["tanya"][number] };
export default function Orang({ id, orang, kabar, jaga, buka }: Dasar & { id: string; orang: string }) {
    const [load, ulang] = useGaji<Isi>({ bagian: "orang", id, orang }), d = load.data, [di, setDi] = useState<Dialog | null>(null), [semua, setSemua] = useState(false);
    const kembali = <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={() => buka({ bagian: "gajian", id })}>Kembali ke daftar orang</Button></span>;
    if (!d) return <div className="grid gap-4">{kembali}<Tunggu load={load} ulang={ulang} label="Rincian gaji" /></div>;
    const g = d.gaji, k = d.karyawan, tutup = () => setDi(null), jadi = (x: string) => { tutup(); kabar(x); ulang(); }, form = { jaga, onTutup: tutup, onJadi: jadi }, ids = { periodeId: d.periode.id, karyawanId: k.id }, ubah = d.hak.kelola && !d.terkunci, milik = k.id === d.hak.karyawan, isi = ubah && !milik, jejak = semua ? d.jejak : d.jejak.slice(0, 6);
    return (
        <div className="grid gap-4">
            {kembali}
            <Tunggu load={load} ulang={ulang} label="Rincian gaji" />
            <Section title={k.nama} subtitle={`Gaji ${d.periode.nama}`} actions={g ? <TombolLangkah rows={[{ ...g, karyawanId: k.id, usang: d.usang }]} dipilih syarat={d} hak={d.hak} hariIni={d.hariIni} periodeId={d.periode.id} jaga={jaga} onJadi={jadi} /> : undefined}>
                {!g ? <EmptyState title="Belum dihitung" message="Isian bulanan dan koreksinya sudah bisa diisi. Angkanya muncul sesudah gajian ini dihitung." /> : <div className="fi-sect-in" style={{ gap: 12 }}>
                    <span className="fi-btnrow">{g.tahan || tertahan(g.masalah) ? <StatusBadge tone="neg">Tertahan</StatusBadge> : <LencanaGaji status={g.status as StatusGaji} />}{g.dibayarPada && <span className="fi-small fi-muted">Dibayar {tanggalWita(g.dibayarPada)}, {g.rujukan}</span>}</span>
                    <KeyValues align="start" items={[["Nomor karyawan", k.nomor], ["Jabatan", [g.jabatan, g.bagian].filter(Boolean).join(", ") || "Belum diisi"], ["Rekening gaji", g.rekening || "Belum diisi"], ["Dihitung", `${g.hitungNama}, ${waktuWita(g.hitungPada)} WITA`], ...(g.periksaNama ? [["Diperiksa", g.periksaNama] as [string, string]] : []), ...(g.sahNama ? [["Disahkan", `${g.sahNama}${g.sahAlasan ? `. ${g.sahAlasan}` : ""}`] as [string, string]] : []), ...(g.bayarCatatan ? [["Catatan pembayaran", g.bayarCatatan] as [string, string]] : [])]} />
                    {g.tahan && <MessageStrip tone="neg" title="Ditahan.">{g.tahan}</MessageStrip>}
                    {ubah && <span className="fi-btnrow fi-btnrow--teks">{g.masalah.length > 0 && !tertahan(g.masalah) && <Button onClick={() => setDi({ jenis: "jelas" })}>{g.penjelasan ? "Ubah penjelasan" : "Tulis penjelasan"}</Button>}<Button variant="tertiary" onClick={() => setDi({ jenis: g.tahan ? "lanjut" : "tahan" })}>{g.tahan ? "Lanjutkan gajinya" : "Tahan gajinya"}</Button></span>}
                </div>}
            </Section>
            {milik && d.hak.kelola && <MessageStrip tone="info" title="Ini gaji Anda sendiri.">Isian, koreksi, dan jawaban pertanyaannya dikerjakan orang lain.</MessageStrip>}
            {d.usang && <MessageStrip tone="warn" title="Datanya berubah sejak dihitung.">{d.hak.kelola ? "Hitung ulang dari daftar orang supaya angkanya mengikuti." : "Penyusun gaji perlu menghitung ulang."}</MessageStrip>}
            {g && !d.terkunci && d.bersama.length > 0 && <MessageStrip tone="neg" title="Belum bisa diperiksa untuk siapa pun."><ul style={POLOS}>{d.bersama.map((x) => <li key={x}>{x}</li>)}</ul></MessageStrip>}
            {g?.status === "disetujui" && !d.adaSama && <MessageStrip tone="warn" title="Belum bisa dinyatakan siap dibayarkan.">Hitungan aplikasi belum dinyatakan sama dengan hitungan perusahaan.</MessageStrip>}
            {g && g.masalah.length > 0 && !TERKUNCI.includes(g.status) && <Section title="Perlu dilihat" subtitle={tertahan(g.masalah) ? "Yang bertanda menahan harus diselesaikan dulu" : g.penjelasan ? undefined : "Perlu penjelasan sebelum diperiksa"}>
                <ul style={POLOS}>{g.masalah.map((m, i) => <Baris key={i} judul={MASALAH[m.jenis]} ket={m.rinci} lencana={MENAHAN.includes(m.jenis) ? <StatusBadge tone="neg">Menahan</StatusBadge> : undefined} />)}</ul>
            </Section>}
            {g?.penjelasan && <Section title="Penjelasan"><div className="fi-sect-in"><p style={{ margin: 0, overflowWrap: "anywhere" }}>{g.penjelasan}</p></div></Section>}
            {g && <Section title="Slip gaji"><Slip s={g} />{d.lalu && <div style={{ borderTop: "1px solid var(--line)" }}><BedaLalu lalu={d.lalu} kini={g.bersih} /></div>}</Section>}
            {d.banding?.beda && d.banding.beda.length > 0 && <Section title="Dibanding hitungan perusahaan"><div className="fi-sect-in"><DaftarNilai label="Selisih dengan hitungan perusahaan" items={d.banding.beda.map((x) => ({ key: x.nama, nama: x.nama, ket: `Aplikasi ${uang(x.sistem)}, perusahaan ${uang(x.perusahaan)}`, nilai: uang(x.beda) }))} /></div></Section>}
            {d.diisi.length > 0 && <Section title="Diisi tiap bulan"><ul style={POLOS}>{d.diisi.map((x) => <Baris key={x.id} judul={x.nama} ket={[GOLONGAN[x.golongan], x.wajib && "tidak boleh kosong"].filter(Boolean).join(", ")} lencana={<span className="fi-btnrow fi-btnrow--teks"><b className="fi-tnum">{x.nilai === null ? "Belum diisi" : uang(x.nilai)}</b>{isi && <Button variant="tertiary" aria-label={`${x.nilai === null ? "Isi" : "Ubah"} ${x.nama}`} onClick={() => setDi({ jenis: "isian", k: x })}>{x.nilai === null ? "Isi" : "Ubah"}</Button>}</span>} />)}</ul></Section>}
            {(isi || d.koreksi.length > 0) && <Section title="Koreksi" subtitle="Untuk membetulkan gaji yang sudah disahkan di periode sebelumnya" actions={isi ? <Button onClick={() => setDi({ jenis: "koreksi" })}>Tambah koreksi</Button> : undefined}>
                {!d.koreksi.length ? <EmptyState title="Tidak ada koreksi" /> : <ul style={POLOS}>{d.koreksi.map((x) => <Baris key={x.id} judul={x.nama} ket={[x.asal && `Asal ${x.asal}`, x.alasan, x.olehNama].filter(Boolean).join(". ")} lencana={<span className="fi-btnrow fi-btnrow--teks"><b className="fi-tnum">{uang(x.nilai)}</b>{isi && <Button variant="tertiary" aria-label={`Batalkan ${x.nama}`} onClick={() => setDi({ jenis: "batal", k: x })}>Batalkan</Button>}</span>} />)}</ul>}
            </Section>}
            {d.tanya.length > 0 && <Section title="Pertanyaan karyawan"><ul style={POLOS}>{d.tanya.map((t) => <Baris key={t.id} judul={t.tanya} ket={`${waktuWita(t.pada)} WITA`} lencana={t.jawab ? undefined : <StatusBadge tone="warn">Belum dijawab</StatusBadge>}>{t.jawab ? <Catatan>{t.jawabNama}: {t.jawab}</Catatan> : d.hak.kelola && !milik && <span className="fi-btnrow fi-btnrow--teks"><Button onClick={() => setDi({ jenis: "jawab", t })}>Jawab</Button></span>}</Baris>)}</ul></Section>}
            {d.jejak.length > 0 && <Section title="Riwayat" subtitle="Termasuk siapa yang membuka rinciannya">
                <ul style={POLOS}>{jejak.map((j, i) => <Baris key={i} judul={j.keterangan} ket={`${j.oleh}, ${waktuWita(j.pada)} WITA`} />)}</ul>
                {d.jejak.length > 6 && <span className="fi-btnrow fi-btnrow--teks" style={{ padding: "8px 18px" }}><Button variant="tertiary" onClick={() => setSemua(!semua)}>{semua ? "Tampilkan 6 saja" : `Tampilkan ${angka(d.jejak.length)} catatan`}</Button></span>}
            </Section>}
            {di?.jenis === "jelas" && g && <FormTeks {...form} judul="Penjelasan" ket={g.masalah.map((m) => `${MASALAH[m.jenis]}: ${m.rinci}`).join(". ")} label="Kenapa begitu" semula={g.penjelasan} tombol="Simpan penjelasan" kirim={async (penjelasan) => { await tindak("jelaskan", { ...ids, penjelasan }); return "Penjelasannya tersimpan."; }} />}
            {di?.jenis === "tahan" && <FormTeks {...form} judul={`Tahan gaji ${k.nama}?`} ket="Orang lain tetap bisa dilanjutkan." label="Alasan menahan" semula="" tombol="Tahan gajinya" maks={200} kirim={async (alasan) => { await tindak("tahan", { ...ids, alasan }); return `Gaji ${k.nama} ditahan.`; }} />}
            {di?.jenis === "lanjut" && <DialogIsian jaga={jaga} terisi={false} open onClose={tutup} title={`Lanjutkan gaji ${k.nama}?`} description="Sesudah ini bisa diperiksa seperti yang lain." confirmLabel="Lanjutkan" onConfirm={async () => { await tindak("tahan", { ...ids, alasan: "" }); jadi(`Gaji ${k.nama} dilanjutkan.`); }} />}
            {di?.jenis === "batal" && <FormTeks {...form} judul={`Batalkan ${di.k.nama}?`} ket={`${uang(di.k.nilai)} tidak lagi ikut ke gaji ini.`} label="Alasan" semula="" tombol="Batalkan koreksi" maks={200} kirim={async (alasan) => { await tindak("batalIsian", { id: di.k.id, alasan }); return "Koreksinya dibatalkan. Hitung ulang supaya gajinya mengikuti."; }} />}
            {di?.jenis === "isian" && <FormIsian {...form} k={di.k} nama={k.nama} ids={ids} />}
            {di?.jenis === "koreksi" && <FormKoreksi {...form} asal={d.asal} ids={ids} />}
            {di?.jenis === "jawab" && <FormJawab {...form} id={di.t.id} tanya={di.t.tanya} />}
        </div>
    );
}
export function FormTeks({ judul, ket, label, semula, tombol, maks = 500, kirim, jaga, onTutup, onJadi }: Bentuk & { judul: string; ket?: string; label: string; semula: string; tombol: string; maks?: number; kirim: (teks: string) => Promise<string> }) {
    const [t, setT] = useState(semula);
    return <DialogIsian jaga={jaga} terisi={t !== semula} open onClose={onTutup} title={judul} description={ket} confirmLabel={tombol} cancelLabel="Kembali" confirmDisabled={t.trim() ? undefined : `Isi: ${label.toLowerCase()}`} onConfirm={async () => onJadi(await kirim(t))}><IsianPanjang label={label} required baris={3} maks={maks} nilai={t} onUbah={setT} /></DialogIsian>;
}
type Ids = { periodeId: string; karyawanId: string };
function FormIsian({ k, nama, ids, jaga, onTutup, onJadi }: Bentuk & { k: Diisi; nama: string; ids: Ids }) {
    const semula = k.nilai === null ? "" : k.nilai.toLocaleString("id-ID"), [t, setT] = useState(semula), nilai = angkaUang(t), kosong = !t.trim();
    return <DialogIsian jaga={jaga} terisi={t !== semula} open onClose={onTutup} title={`${k.nama}: ${nama}`} confirmLabel="Simpan" confirmDisabled={kosong ? (k.nilai === null ? "Isi nilainya" : undefined) : nilai === null ? "Isi dengan angka bulat" : undefined} onConfirm={async () => { await tindak("isian", { ...ids, komponenId: k.id, nilai: kosong ? null : nilai }); onJadi(`${k.nama} ${kosong ? "dikosongkan" : "tersimpan"}. Hitung ulang supaya gajinya mengikuti.`); }}><Uang label="Nilai bulan ini" wajib={k.wajib} help={k.nilai === null ? undefined : "Kosongkan untuk menghapus isiannya."} nilai={t} onUbah={setT} /></DialogIsian>;
}
function FormKoreksi({ asal, ids, jaga, onTutup, onJadi }: Bentuk & { asal: Isi["asal"]; ids: Ids }) {
    const semula = { nama: "", arah: "", nilai: "", asalId: "", alasan: "" }, [f, setF] = useState(semula), [id] = useState(uuid), nilai = angkaUang(f.nilai), ada = (x: Partial<typeof f>) => setF({ ...f, ...x });
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title="Tambah koreksi" description="Koreksinya tampil sebagai baris tersendiri di slip, lengkap dengan asal dan alasannya." confirmLabel="Simpan koreksi"
            confirmDisabled={!f.nama.trim() ? "Isi namanya" : !f.arah ? "Pilih menambah atau mengurangi" : !nilai ? "Isi nilainya" : !f.alasan.trim() ? "Tulis alasannya" : undefined}
            onConfirm={async () => { await tindak("koreksi", { id, ...ids, nama: f.nama, nilai: f.arah === "kurang" ? -nilai! : nilai, asalId: f.asalId || null, alasan: f.alasan }); onJadi("Koreksinya tersimpan. Hitung ulang supaya gajinya mengikuti."); }}>
            <Isian><Tulis label="Nama koreksi" maks={60} help="Misalnya Kekurangan uang makan." nilai={f.nama} onUbah={(nama) => ada({ nama })} /><Pilih label="Asal gajian" wajib={false} kosong="Tidak dari gajian tertentu" isi={asal.map((p) => [p.id, p.nama] as const)} nilai={f.asalId} onUbah={(asalId) => ada({ asalId })} /><Pilih label="Pengaruhnya" isi={[["tambah", "Menambah yang diterima"], ["kurang", "Mengurangi yang diterima"]]} nilai={f.arah} onUbah={(arah) => ada({ arah })} /><Uang label="Nilai" nilai={f.nilai} onUbah={(x) => ada({ nilai: x })} /></Isian>
            <IsianPanjang label="Alasan" required maks={300} nilai={f.alasan} onUbah={(alasan) => ada({ alasan })} />
        </DialogIsian>
    );
}
