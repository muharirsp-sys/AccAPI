/*
 * Tujuan: Barang bermasalah (owner Q161): dilaporkan petugas dengan foto, diputus Kepala Gudang, lalu ditutup dengan dokumen Accurate. Selama terbuka, barangnya tidak bisa dipesan.
 * Caller: ./Gudang. Dependensi: GET /api/gudang?bagian=masalah|rak, POST multipart (lapor), masalah_putus, masalah_selesai. Main Functions: Masalah (default). Side Effects: kamera, HTTP.
 */
"use client";

import { useRef, useState } from "react";
import { Camera } from "lucide-react";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import CameraCapture from "@/components/form-kontrol/camera-capture";
import { Button, EmptyState, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { DOKUMEN_TUJUAN, SEBAB_MASALAH, STATUS_MASALAH, TUJUAN_MASALAH, type SebabMasalah, type TujuanMasalah } from "@/lib/gudang/aturan";
import type { BarisMasalah, Rak, Temuan } from "@/lib/gudang/db";
import { kecilkanFoto } from "@/lib/image/compress";
import { sebabHttp, tanggalWita, waktuWita } from "@/lib/tampil";
import { CariBarang, DialogIsian, GARIS, Isian, JumlahSatuan, PilihRak, POLOS, URL_GUDANG, tindak, totalJumlah, useGudang, useIsian, type Dasar, type IsiJumlah, type Jaga } from "./bersama";

type Baris = BarisMasalah & { saya: boolean };
type Aksi = { jenis: "lapor" } | { jenis: "putus" | "selesai" | "foto"; m: Baris };
export default function Masalah({ gudang, hak, kabar, jaga }: Dasar) {
    const [selesai, setSelesai] = useState(false), [aksi, setAksi] = useState<Aksi | null>(null), [load, ulang] = useGudang<{ rows: Baris[] }>({ bagian: "masalah", gudang, ...(selesai && { selesai: "1" }) }), rows = load.data?.rows, petugas = hak.catat || hak.atur;
    const tutup = () => { setAksi(null); if (aksi?.jenis === "putus" || aksi?.jenis === "selesai") ulang(); }, jadi = (t: string) => { setAksi(null); ulang(); kabar(t); };
    return (
        <Section title="Barang bermasalah" subtitle={rows ? `${rows.length} catatan` : undefined} actions={petugas ? <Button variant="primary" onClick={() => setAksi({ jenis: "lapor" })}>Laporkan barang</Button> : undefined}>
            <div className="fi-sect-in grid gap-3">
                <div className="fi-segs" role="group" aria-label="Keadaan" style={{ justifySelf: "start" }}><button type="button" aria-pressed={!selesai} onClick={() => setSelesai(false)}>Masih di gudang</button><button type="button" aria-pressed={selesai} onClick={() => setSelesai(true)}>Sudah selesai</button></div>
                <Tunggu load={load} ulang={ulang} label="Barang bermasalah" />
                {rows && (rows.length === 0 ? <EmptyState title={selesai ? "Belum ada yang selesai" : "Tidak ada barang bermasalah"} message={selesai ? undefined : "Barang rusak, salah kirim, atau lewat tanggal dilaporkan di sini supaya tidak ikut terjual."} />
                    : <ul aria-label="Barang bermasalah" style={POLOS}>{rows.map((m) => (
                        <li key={m.id} className="grid gap-1" style={GARIS}>
                            <span className="flex items-start justify-between gap-3"><span className="min-w-0" style={{ overflowWrap: "anywhere" }}><b>{m.nama}</b> <span className="fi-kode">{m.itemNo}</span></span><b className="fi-tnum" style={{ whiteSpace: "nowrap" }}>{m.teks}</b></span>
                            <span className="fi-small">{[SEBAB_MASALAH[m.sebab], m.catatan, m.kedaluwarsa && `${m.sebab === "kedaluwarsa" ? "tanggalnya" : "kedaluwarsa"} ${tanggalWita(m.kedaluwarsa)}`, m.batch && `batch ${m.batch}`, m.rak && `rak ${m.rak}`].filter(Boolean).join(", ")}</span>
                            <span className="fi-small fi-muted">Dilaporkan {m.laporNama}, {waktuWita(m.laporPada)}{m.tungguLpb ? ". Belum ada LPB, jadi belum bisa dikeluarkan" : m.tanpaDokumen && `. ${m.sebagian ? `${m.tanpaDokumen} tidak` : "Tidak"} tertulis di LPB`}{m.lpbLepas && `. Mungkin sudah masuk stok lewat ${m.lpbLepas}, yang belum dicocokkan di Barang Datang`}</span>
                            <span><StatusBadge tone={STATUS_MASALAH[m.status].tone}>{STATUS_MASALAH[m.status].label}</StatusBadge>{m.status !== "menunggu" && <span className="fi-small"> {[m.tujuan && TUJUAN_MASALAH[m.tujuan], m.putusCatatan, m.putusNama, m.dokumen].filter(Boolean).join(", ")}</span>}</span>
                            <span className="fi-btnrow">
                                {m.foto && <Button variant="tertiary" style={{ marginLeft: "calc(-1 * var(--ctl-px))" }} onClick={() => setAksi({ jenis: "foto", m })}>Lihat foto</Button>}
                                {hak.atur && m.status === "menunggu" && <Button disabled={m.saya} disabledReason="Anda yang melaporkan, jadi orang lain yang memutuskan" onClick={() => setAksi({ jenis: "putus", m })}>Putuskan</Button>}
                                {hak.atur && m.status === "tidak_layak" && <Button variant="tertiary" disabled={m.saya} disabledReason="Anda yang melaporkan, jadi orang lain yang memutuskan" onClick={() => setAksi({ jenis: "putus", m })}>Ubah keputusan</Button>}
                                {petugas && m.status === "tidak_layak" && m.tujuan && <Button disabled={m.tungguLpb} disabledReason="LPB barang datangnya belum ada, jadi belum jelas perlu dokumen atau tidak" onClick={() => setAksi({ jenis: "selesai", m })}>Sudah dikeluarkan</Button>}
                            </span>
                        </li>))}</ul>)}
            </div>
            {aksi?.jenis === "lapor" && <FormLapor jaga={jaga} gudang={gudang} onTutup={tutup} onJadi={jadi} />}
            {aksi?.jenis === "putus" && <FormPutus jaga={jaga} m={aksi.m} onTutup={tutup} onJadi={jadi} />}
            {aksi?.jenis === "selesai" && <FormKeluar jaga={jaga} m={aksi.m} onTutup={tutup} onJadi={jadi} />}
            {aksi?.jenis === "foto" && <ConfirmDialog open onClose={tutup} title={aksi.m.nama} confirmLabel="Tutup" cancelLabel="Kembali" onConfirm={tutup}>
                {/* eslint-disable-next-line @next/next/no-img-element -- foto pribadi dari rute berizin */}
                <img src={`${URL_GUDANG}/foto/${aksi.m.foto}`} alt={`Foto ${aksi.m.nama}, ${SEBAB_MASALAH[aksi.m.sebab].toLowerCase()}`} style={{ width: "100%", minHeight: 160, borderRadius: "var(--r-md)" }} /></ConfirmDialog>}
        </Section>
    );
}

type Form = { jaga: Jaga; onTutup: () => void; onJadi: (teks: string) => void };
function FormLapor({ jaga, gudang, onTutup, onJadi }: Form & { gudang: string }) {
    const [rak] = useGudang<{ rak: Rak[] }>({ bagian: "rak", gudang }), [b, setB] = useState<Temuan | null>(null), [isi, setIsi] = useState<IsiJumlah>({}), [sebab, setSebab] = useState<SebabMasalah | "">(""), [tgl, setTgl] = useState(""), [batch, setBatch] = useState(""), [rakId, setRakId] = useState(""), [catatan, setCatatan] = useState(""), [foto, setFoto] = useState<Blob | null>(null), [kamera, setKamera] = useState(false);
    const id = useRef(""), pilihan = useRef(""), n = b ? totalJumlah(isi, b.rasio) : null;
    useIsian(jaga, b !== null || foto !== null || Boolean(catatan.trim())); // tetap dijaga selama kamera terbuka
    async function kirim() {
        id.current ||= crypto.randomUUID();
        const fd = new FormData();
        fd.set("data", JSON.stringify({ id: id.current, gudang, itemNo: b!.no, rakId, jumlah: n, sebab, kedaluwarsa: tgl, batch, catatan }));
        if (foto) fd.set("foto", new File([foto], "barang.jpg", { type: "image/jpeg" }));
        const h = await fetch(URL_GUDANG, { method: "POST", body: fd }).catch(() => { throw new Error(sebabHttp(0)); }), j = await h.json().catch(() => null) as { error?: string } | null;
        if (!h.ok) throw new Error(j?.error ?? sebabHttp(h.status));
        onJadi(`${b!.nama} dilaporkan. Jumlah itu tidak bisa dipesan sampai diputuskan.`);
    }
    if (kamera) return <CameraCapture open onClose={() => setKamera(false)} onCapture={async (x) => setFoto(await kecilkanFoto(x))} judul="Foto barang bermasalah" />;
    return (
        <ConfirmDialog open onClose={() => jaga.tanya(onTutup)} title="Laporkan barang bermasalah" confirmLabel="Laporkan" onConfirm={kirim}
            confirmDisabled={!b ? "Pilih barangnya dulu" : !n ? "Isi jumlahnya" : !sebab ? "Pilih masalahnya" : sebab === "lain" && catatan.trim().length < 5 ? "Tulis masalahnya" : undefined}>
            <CariBarang nilai={b} onUbah={(x) => { setB(x); setIsi({}); setTgl(""); setBatch(""); if (x) { if (pilihan.current && pilihan.current !== x.no) { setFoto(null); setCatatan(""); } pilihan.current = x.no; } }} bolehUsul />
            {b && <>
                <JumlahSatuan label="Jumlah bermasalah" rasio={b.rasio} isi={isi} onUbah={setIsi} required />
                <Isian>
                    <FormField label="Masalahnya" required>{(a) => <select {...a} className="fi-input" value={sebab} onChange={(e) => setSebab(e.target.value as SebabMasalah)}><option value="">Pilih masalah</option>{Object.entries(SEBAB_MASALAH).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</FormField>
                    <PilihRak rak={rak.data?.rak} nilai={rakId} onUbah={setRakId} />
                    <FormField label="Tanggal kedaluwarsa">{(a) => <input {...a} type="date" className="fi-input" value={tgl} onChange={(e) => setTgl(e.target.value)} />}</FormField>
                    <FormField label="Nomor batch">{(a) => <input {...a} className="fi-input" maxLength={60} value={batch} onChange={(e) => setBatch(e.target.value)} />}</FormField>
                </Isian>
                <FormField label="Catatan" required={sebab === "lain"}>{(a) => <textarea {...a} className="fi-input" rows={2} maxLength={500} value={catatan} onChange={(e) => setCatatan(e.target.value)} />}</FormField>
                <div className="fi-btnrow"><Button icon={<Camera className="fi-icon" aria-hidden />} onClick={() => setKamera(true)}>{foto ? "Ganti foto" : "Ambil foto"}</Button>{foto && <StatusBadge tone="pos">Foto siap dikirim</StatusBadge>}</div></>}
        </ConfirmDialog>
    );
}
function FormPutus({ jaga, m, onTutup, onJadi }: Form & { m: Baris }) {
    const [putusan, setPutusan] = useState<"" | "layak" | TujuanMasalah>(""), [catatan, setCatatan] = useState(""), layak = putusan === "layak", ubah = m.status === "tidak_layak";
    return (
        <DialogIsian jaga={jaga} terisi={Boolean(putusan || catatan.trim())} open onClose={onTutup} title={ubah ? `Ubah keputusan ${m.nama}` : `Putuskan ${m.nama}`} facts={[["Jumlah", m.teks], ["Masalah", SEBAB_MASALAH[m.sebab]], ...(m.tujuan ? [["Keputusan sekarang", TUJUAN_MASALAH[m.tujuan]] as [string, string]] : [])]} confirmLabel="Simpan keputusan"
            confirmDisabled={!putusan ? "Pilih keputusannya" : layak && catatan.trim().length < 5 ? "Tulis alasan barang ini layak dijual" : undefined}
            onConfirm={async () => { await tindak("masalah_putus", { id: m.id, layak, tujuan: layak ? "" : putusan, catatan, ubah, dilihat: m.versi }); onJadi(layak ? `${m.nama} bisa dijual lagi.` : `${m.nama} tidak layak dijual. Tetap tidak bisa dipesan sampai barangnya dikeluarkan.`); }}>
            <FormField label="Keputusan" required>{(a) => <select {...a} className="fi-input" value={putusan} onChange={(e) => setPutusan(e.target.value as typeof putusan)}><option value="">Pilih keputusan</option><option value="layak">Layak dijual lagi</option>{Object.entries(TUJUAN_MASALAH).filter(([k]) => k !== m.tujuan).map(([k, v]) => <option key={k} value={k}>Tidak layak: {v.toLowerCase()}</option>)}</select>}</FormField>
            <FormField label="Catatan" required={layak}>{(a) => <textarea {...a} className="fi-input" rows={2} maxLength={500} value={catatan} onChange={(e) => setCatatan(e.target.value)} />}</FormField>
        </DialogIsian>
    );
}
function FormKeluar({ jaga, m, onTutup, onJadi }: Form & { m: Baris }) {
    const [dokumen, setDokumen] = useState(""), nama = DOKUMEN_TUJUAN[m.tujuan!];
    const kirim = async (isi: { dokumen?: string }) => { const h = await tindak("masalah_selesai", { id: m.id, dilihat: m.versi, ...isi }); onJadi(h.sisa ? `${m.nama}: sebagian selesai. Masih ${h.sisa} yang harus dikeluarkan.` : `${m.nama} selesai${isi.dokumen ? ` dengan ${isi.dokumen.trim().toUpperCase()}` : ""}.`); };
    if (m.tanpaDokumen) return (
        <ConfirmDialog open onClose={onTutup} title={`${m.nama} sudah dikeluarkan?`} description={`${m.sebagian ? `${m.tanpaDokumen} dari barang ini` : "Barang ini"} tidak tertulis di LPB, jadi tidak pernah masuk stok dan tidak perlu dokumen Accurate.${m.sebagian ? " Sisanya ditutup sesudah ini, dengan nomor dokumennya." : ""}`} facts={[["Dikeluarkan tanpa dokumen", m.tanpaDokumen], ...(m.sebagian ? [["Seluruhnya", m.teks] as [string, string]] : [])]} confirmLabel="Sudah dikeluarkan"
            onConfirm={() => kirim({})} />
    );
    return (
        <DialogIsian jaga={jaga} terisi={Boolean(dokumen.trim())} open onClose={onTutup} title={`${m.nama} sudah dikeluarkan?`} description={`Isi nomor ${nama} di Accurate. Barang dan jumlahnya dicocokkan dulu dengan dokumen itu. Bila yang keluar baru sebagian, sisanya tetap di daftar.`} facts={[["Jumlah", m.teks]]} confirmLabel="Cocokkan dan tutup" confirmDisabled={dokumen.trim() ? undefined : "Isi nomor dokumennya"}
            onConfirm={() => kirim({ dokumen })}>
            <FormField label={`Nomor ${nama}`} required>{(a) => <input {...a} className="fi-input" maxLength={60} autoComplete="off" value={dokumen} onChange={(e) => setDokumen(e.target.value)} />}</FormField>
        </DialogIsian>
    );
}
