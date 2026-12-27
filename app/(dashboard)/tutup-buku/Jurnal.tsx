/*
 * Tujuan: Tutup Buku, bagian Jurnal (owner Q560-Q565): jurnal yang dibuat sendiri di Accurate beserta alasan perlu dilihat, usulan jurnal koreksi, dan aturan akun. Jurnalnya tetap ditulis orang di Accurate; di sini diperiksa, diusulkan, lalu dicocokkan dengan nomornya.
 * Caller: ./TutupBuku. Dependensi: GET /api/tutup-buku?bagian=jurnal, POST periksa|putusRancangan|bukukan|putusAturan, ./FormJurnal, ./bersama. Main Functions: Jurnal (default), KartuJurnal, Koreksi, AturanAkun. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, DaftarNilai, EmptyState, KeyValues, Section, StatusBadge, type Tone } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { daftarAkun, namaMasa } from "@/lib/buku/aturan";
import type { Jurnal as SatuJurnal } from "@/lib/buku/jurnal";
import type { Aturan, Rancangan, isiJurnal } from "@/lib/buku/lihat";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { FormAturan, FormKoreksi } from "./FormJurnal";
import { Baris, IsianPanjang, angka, tindak, uang, useBuku, type Dasar, type Hak } from "./bersama";

export type Isi = Awaited<ReturnType<typeof isiJurnal>> & { hak: Hak; hariIni: string };
const STATUS: Record<Rancangan["status"], { label: string; tone: Tone }> = { usulan: { label: "Menunggu persetujuan", tone: "warn" }, disetujui: { label: "Disetujui, belum dibukukan", tone: "info" }, dibukukan: { label: "Sudah dibukukan", tone: "pos" }, ditolak: { label: "Ditolak", tone: "neg" }, batal: { label: "Dibatalkan", tone: "neu" } };
const SARING = { belum: "Belum diperiksa", tanda: "Belum diperiksa dan perlu dilihat", semua: "Semua jurnal" } as const;
const beres = (j: SatuJurnal) => j.periksa?.berlaku === true && j.periksa.hasil === "sesuai";
/** Debit di atas, kredit di bawah, seperti jurnalnya di Accurate. */
export const BarisAkunJurnal = ({ baris, label }: { baris: readonly { akun: string; nama: string; nilai: number }[]; label: string }) => <DaftarNilai label={label} items={[...baris].sort((a, b) => Number(b.nilai > 0) - Number(a.nilai > 0)).map((b, i) => ({ key: `${b.akun}${i}`, nama: `${b.akun} ${b.nama}`, ket: b.nilai > 0 ? "Debit" : "Kredit", nilai: uang(Math.abs(b.nilai)) }))} />;
type Dialog = { jenis: "salah"; j: SatuJurnal } | { jenis: "koreksi"; dari?: SatuJurnal } | { jenis: "putus"; r: Rancangan; setuju: boolean } | { jenis: "nomor" | "batal"; r: Rancangan } | { jenis: "aturan" } | { jenis: "putusAturan"; a: Aturan; ke: "setuju" | "tolak" | "akhiri" };
export default function Jurnal({ masa, kabar, jaga }: Dasar) {
    const [load, ulang] = useBuku<Isi>({ bagian: "jurnal", masa }), d = load.data, [saring, setSaring] = useState<keyof typeof SARING>("belum"), [di, setDi] = useState<Dialog | null>(null), rows = (d?.jurnal ?? []).filter((j) => saring === "semua" || (!beres(j) && (saring === "belum" || j.tanda.length > 0))), { tampil, lagi } = useSebagian(rows, `${masa}|${saring}`);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Jurnal" />;
    const { hak } = d, belum = d.jurnal.filter((j) => !beres(j)).length, tutup = () => setDi(null), selesai = (t: string) => { tutup(); ulang(); kabar(t); }, nama = (no: string) => d.akun.find((a) => a.no === no)?.nama ?? "";
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Jurnal" />
            <Section title={`Jurnal yang dibuat sendiri, ${namaMasa(masa)}`} subtitle={d.jurnal.length ? (belum ? `${angka(belum)} dari ${angka(d.jurnal.length)} belum diperiksa` : `${angka(d.jurnal.length)} jurnal, semuanya sudah diperiksa`) : undefined}>
                {!d.jurnal.length ? <EmptyState title="Belum ada jurnal bulan ini" message="Jurnal baru di Accurate terbaca paling lama sekitar 10 menit di luar jam sinkron." /> : <>
                    <div className="fi-sect-in"><div style={{ maxWidth: 320 }}><FormField label="Tampilkan">{(a) => <select {...a} className="fi-input" value={saring} onChange={(e) => setSaring(e.target.value as keyof typeof SARING)}>{Object.entries(SARING).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>}</FormField></div></div>
                    {!rows.length ? <EmptyState title={saring === "belum" ? "Semua jurnal sudah diperiksa" : "Tidak ada yang perlu dilihat lebih teliti"} /> : <ul style={POLOS}>{tampil.map((j) => <KartuJurnal key={j.id} j={j} catat={hak.catat} onSelesai={selesai} onSalah={() => setDi({ jenis: "salah", j })} onKoreksi={() => setDi({ jenis: "koreksi", dari: j })} />)}</ul>}
                    {lagi}</>}
            </Section>
            <Koreksi rows={d.rancangan} hak={hak} pilih={setDi} />
            <AturanAkun rows={d.aturan} hak={hak} nama={nama} hariIni={d.hariIni} pilih={setDi} />
            {di?.jenis === "salah" && <DialogSalah j={di.j} jaga={jaga} onTutup={tutup} onJadi={() => selesai(`${di.j.nomor} ditandai perlu dibetulkan.`)} />}
            {di?.jenis === "koreksi" && <FormKoreksi d={d} dari={di.dari} jaga={jaga} onTutup={tutup} onJadi={() => selesai("Jurnal koreksi diusulkan.")} />}
            {di?.jenis === "putus" && <ConfirmDialog open onClose={tutup} title={di.setuju ? "Setujui jurnal koreksi ini?" : "Tolak jurnal koreksi ini?"} description={di.setuju ? "Sesudah disetujui, petugas menulisnya di Accurate." : undefined} factsAlign="start" facts={[["Keterangan", di.r.keterangan], ["Nilai", uang(di.r.nilai)], ["Diusulkan", di.r.usulNama]]} reason={!di.setuju ? { label: "Alasan menolak" } : di.r.usulId === hak.id ? { label: "Alasan menyetujui usulan Anda sendiri" } : undefined} confirmLabel={di.setuju ? "Setujui" : "Tolak"} tone={di.setuju ? "primary" : "negative"} onConfirm={async (alasan) => { await tindak("putusRancangan", { id: di.r.id, setuju: di.setuju, alasan }); selesai(di.setuju ? "Jurnal koreksi disetujui." : "Jurnal koreksi ditolak."); }} />}
            {di?.jenis === "nomor" && <DialogNomor r={di.r} jaga={jaga} onTutup={tutup} onJadi={() => selesai("Jurnal koreksi sudah cocok dengan Accurate.")} />}
            {di?.jenis === "batal" && <ConfirmDialog open onClose={tutup} title="Batalkan jurnal koreksi ini?" description={di.r.keterangan} reason={{ label: "Alasan membatalkan" }} confirmLabel="Batalkan koreksi" cancelLabel="Kembali" tone="negative" onConfirm={async (alasan) => { await tindak("bukukan", { id: di.r.id, alasan }); selesai("Jurnal koreksi dibatalkan."); }} />}
            {di?.jenis === "aturan" && <FormAturan d={d} jaga={jaga} onTutup={tutup} onJadi={() => selesai("Aturan akun diusulkan.")} />}
            {di?.jenis === "putusAturan" && <ConfirmDialog open onClose={tutup} title={di.ke === "setuju" ? "Setujui aturan akun ini?" : di.ke === "tolak" ? "Tolak aturan akun ini?" : "Akhiri aturan akun ini?"} factsAlign="start" facts={[["Kata di keterangan", di.a.kata], ["Akun", daftarAkun(di.a.akun).map((x) => `${x} ${nama(x)}`).join(", ")]]} reason={di.ke !== "setuju" ? { label: "Alasannya" } : di.a.usulId === hak.id ? { label: "Alasan menyetujui usulan Anda sendiri" } : undefined} confirmLabel={di.ke === "setuju" ? "Setujui" : di.ke === "tolak" ? "Tolak" : "Akhiri"} tone={di.ke === "setuju" ? "primary" : "negative"} onConfirm={async (alasan) => { await tindak("putusAturan", { id: di.a.id, putusan: di.ke, alasan }); selesai(di.ke === "setuju" ? "Aturan akun berlaku." : di.ke === "tolak" ? "Aturan akun ditolak." : "Aturan akun diakhiri."); }} />}
        </div>
    );
}
function KartuJurnal({ j, catat, onSelesai, onSalah, onKoreksi }: { j: SatuJurnal; catat: boolean; onSelesai: (t: string) => void; onSalah: () => void; onKoreksi: () => void }) {
    const [sibuk, setSibuk] = useState(false), [salah, setSalah] = useState(""), [id, setId] = useState(() => crypto.randomUUID()), p = j.periksa, sesuai = beres(j);
    const tandai = async () => { setSibuk(true); setSalah(""); try { await tindak("periksa", { id, jurnalId: j.id, sidik: j.sidik, hasil: "sesuai", catatan: "" }); setId(crypto.randomUUID()); onSelesai(`${j.nomor} sudah diperiksa.`); } catch (e) { setSalah(e instanceof Error ? e.message : "Belum tersimpan. Coba lagi."); } setSibuk(false); };
    return (
        <Baris judul={<>{j.nomor} <span className="fi-tnum" style={{ whiteSpace: "nowrap" }}>{uang(j.total)}</span></>} ket={`${tanggalWita(j.tanggal)}${j.divisi ? `, ${j.divisi}` : ""}`} lencana={sesuai ? <StatusBadge tone="pos">Sudah diperiksa</StatusBadge> : p?.berlaku ? <StatusBadge tone="neg">Perlu dibetulkan</StatusBadge> : p ? <StatusBadge tone="warn">Berubah sesudah diperiksa</StatusBadge> : <StatusBadge tone="neu">Belum diperiksa</StatusBadge>}>
            <p style={{ margin: 0, overflowWrap: "anywhere" }}>{j.ket || <span className="fi-muted">Tanpa keterangan</span>}</p>
            {j.tanda.length > 0 && <ul aria-label="Yang perlu dilihat" style={{ margin: 0, paddingLeft: 18, listStyle: "disc" }}>{j.tanda.map((t) => <li key={t}>{t}</li>)}</ul>}
            {j.baris === null ? <p className="fi-small fi-muted" style={{ margin: 0 }}>Akunnya belum terbaca dari Accurate. Dilanjutkan sendiri tiap 10 menit.</p> : <BarisAkunJurnal baris={j.baris} label={`Akun ${j.nomor}`} />}
            {p && <p className="fi-small fi-muted" style={{ margin: 0 }}>Diperiksa {p.oleh}, {waktuWita(p.pada)}{p.catatan && `: ${p.catatan}`}</p>}
            {salah && <p className="fi-msg" role="alert" style={{ margin: 0 }}>{salah}</p>}
            {catat && <span className="fi-btnrow">{!sesuai && <Button busy={sibuk} disabled={j.baris === null} disabledReason={j.baris === null ? "Akunnya belum terbaca" : undefined} onClick={() => void tandai()}>Sesuai</Button>}<Button variant="tertiary" disabled={j.baris === null} disabledReason={j.baris === null ? "Akunnya belum terbaca" : undefined} onClick={onSalah}>Ada yang salah</Button>{p?.berlaku && p.hasil === "salah" && <Button variant="tertiary" onClick={onKoreksi}>Usulkan koreksi</Button>}</span>}
        </Baris>
    );
}
function DialogSalah({ j, jaga, onTutup, onJadi }: { j: SatuJurnal; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: () => void }) {
    const [catatan, setCatatan] = useState(""), [id] = useState(() => crypto.randomUUID());
    return <DialogIsian jaga={jaga} terisi={Boolean(catatan)} open onClose={onTutup} title={`Apa yang salah di ${j.nomor}?`} description="Dibetulkan di Accurate, atau lewat jurnal koreksi. Begitu jurnalnya berubah, harus diperiksa lagi." confirmLabel="Simpan" confirmDisabled={catatan.trim() ? undefined : "Tulis yang salah"} onConfirm={async () => { await tindak("periksa", { id, jurnalId: j.id, sidik: j.sidik, hasil: "salah", catatan }); onJadi(); }}><IsianPanjang label="Yang salah dan cara membetulkannya" required baris={3} nilai={catatan} onUbah={setCatatan} /></DialogIsian>;
}
function DialogNomor({ r, jaga, onTutup, onJadi }: { r: Rancangan; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: () => void }) {
    const [nomor, setNomor] = useState("");
    return <DialogIsian jaga={jaga} terisi={Boolean(nomor)} open onClose={onTutup} title="Sudah ditulis di Accurate?" description="Tanggal, akun, dan nilainya dicocokkan dulu dengan jurnal di Accurate." facts={[["Tanggal", tanggalWita(r.tanggal)], ["Nilai", uang(r.nilai)]]} confirmLabel="Cocokkan" confirmDisabled={nomor.trim() ? undefined : "Isi nomor jurnalnya"} onConfirm={async () => { await tindak("bukukan", { id: r.id, nomor }); onJadi(); }}><FormField label="Nomor jurnal di Accurate" required>{(a) => <input {...a} className="fi-input" autoComplete="off" maxLength={60} value={nomor} onChange={(e) => setNomor(e.target.value)} />}</FormField></DialogIsian>;
}
function Koreksi({ rows, hak, pilih }: { rows: Rancangan[]; hak: Hak; pilih: (d: Dialog) => void }) {
    const tambah = hak.catat ? <Button onClick={() => pilih({ jenis: "koreksi" })}>Usulkan jurnal koreksi</Button> : undefined;
    return (
        <Section title="Jurnal koreksi" subtitle={`Disetujui di sini, ditulis petugas di Accurate, lalu dicocokkan${rows.length >= 200 ? ". 200 yang terbaru ditampilkan" : ""}`} actions={rows.length ? tambah : undefined}>
            {!rows.length ? <EmptyState title="Belum ada usulan jurnal koreksi" message="Usulkan di sini supaya alasan dan buktinya tersimpan sebelum ditulis di Accurate." action={tambah} /> : <ul style={POLOS}>{rows.map((r) => (
                <Baris key={r.id} judul={r.keterangan} ket={`${tanggalWita(r.tanggal)}, ${r.divisi}`} lencana={<StatusBadge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</StatusBadge>}>
                    <BarisAkunJurnal baris={r.baris} label={`Akun ${r.keterangan}`} />
                    <KeyValues align="start" items={[["Alasan", r.alasan], ...(r.bukti ? [["Bukti", r.bukti] as [string, string]] : []), ...(r.asal ? [["Membetulkan", r.asal] as [string, string]] : []), ["Diusulkan", `${r.usulNama}, ${waktuWita(r.usulPada)}`], ...(r.putusNama || r.putusAlasan ? [["Keputusan", `${r.putusNama ?? ""}${r.putusNama && r.putusAlasan ? ": " : ""}${r.putusAlasan}`] as [string, string]] : []), ...(r.nomorJurnal ? [["Nomor di Accurate", r.nomorJurnal] as [string, string]] : [])]} />
                    <span className="fi-btnrow">
                        {r.status === "usulan" && hak.setuju && <><Button variant="primary" onClick={() => pilih({ jenis: "putus", r, setuju: true })}>Setujui</Button><Button onClick={() => pilih({ jenis: "putus", r, setuju: false })}>Tolak</Button></>}
                        {r.status === "disetujui" && hak.catat && <Button variant="primary" onClick={() => pilih({ jenis: "nomor", r })}>Isi nomor jurnal</Button>}
                        {(r.status === "usulan" || r.status === "disetujui") && hak.catat && (r.usulId === hak.id || hak.setuju) && <Button variant="tertiary" onClick={() => pilih({ jenis: "batal", r })}>Batalkan</Button>}
                    </span>
                </Baris>))}</ul>}
        </Section>
    );
}
function AturanAkun({ rows, hak, nama, hariIni, pilih }: { rows: Aturan[]; hak: Hak; nama: (no: string) => string; hariIni: string; pilih: (d: Dialog) => void }) {
    const tambah = hak.catat ? <Button onClick={() => pilih({ jenis: "aturan" })}>Tambah aturan</Button> : undefined, lewat = (a: Aturan) => a.sampai !== null && a.sampai < hariIni;
    return (
        <Section title="Aturan akun" subtitle={`Jurnal yang keterangannya memuat kata ini mestinya memakai akun ini${rows.length >= 200 ? ". 200 yang pertama ditampilkan" : ""}`} actions={rows.length ? tambah : undefined}>
            {!rows.length ? <EmptyState title="Belum ada aturan akun" message="Contohnya, jurnal yang menyebut listrik selalu memakai akun biaya listrik. Yang berbeda ditandai di daftar jurnal." action={tambah} /> : <ul style={POLOS}>{rows.map((a) => (
                <Baris key={a.id} judul={`"${a.kata}"`} ket={`${a.divisi || "Semua divisi"}, mulai ${tanggalWita(a.mulai)}${a.sampai ? ` sampai ${tanggalWita(a.sampai)}` : ""}`} lencana={<StatusBadge tone={a.status === "usulan" ? "warn" : lewat(a) ? "neu" : "pos"}>{a.status === "usulan" ? "Menunggu persetujuan" : lewat(a) ? "Sudah berakhir" : "Berlaku"}</StatusBadge>}>
                    <KeyValues align="start" items={[["Akun", daftarAkun(a.akun).map((x) => `${x} ${nama(x)}`).join(", ")], ["Alasan", a.alasan], ["Diusulkan", a.usulNama], ...(a.putusNama ? [["Disetujui", `${a.putusNama}${a.putusAlasan ? `: ${a.putusAlasan}` : ""}`] as [string, string]] : [])]} />
                    {hak.setuju && (a.status === "usulan" ? <span className="fi-btnrow"><Button variant="primary" onClick={() => pilih({ jenis: "putusAturan", a, ke: "setuju" })}>Setujui</Button><Button onClick={() => pilih({ jenis: "putusAturan", a, ke: "tolak" })}>Tolak</Button></span> : !a.sampai && <span className="fi-btnrow"><Button variant="tertiary" onClick={() => pilih({ jenis: "putusAturan", a, ke: "akhiri" })}>Akhiri</Button></span>)}
                </Baris>))}</ul>}
        </Section>
    );
}
