/*
 * Tujuan: Pemeriksaan, bagian Temuan (owner Q592-Q595, Q626-Q629): satu nomor untuk satu masalah, siapa yang ditunggu, nilai yang dipisah, dan semua catatannya. Tombol yang tampil hanya langkah yang boleh dijalankan akun ini.
 * Caller: ./Pemeriksaan. Dependensi: GET /api/pemeriksaan?bagian=temuan|rinci, ./FormTemuan, ./bersama. Main Functions: Temuan (default), Daftar, RinciTemuan. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, angka, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, DaftarNilai, EmptyState, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { LANGKAH, NAMA_KEJADIAN, NILAI_TEMUAN, STATUS_TEMUAN, UJI, type LangkahTemuan, type NilaiTemuan } from "@/lib/periksa/aturan";
import type { BarisTemuan, EventTemuan, Rinci } from "@/lib/periksa/lihat";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import FormTemuan, { FormCatatan, FormLangkah, FormUbah } from "./FormTemuan";
import { LihatFoto, usePeriksa, type Dasar, type Hak } from "./bersama";

export default function Temuan({ id, ...x }: Dasar & { id: string }) { return id ? <RinciTemuan key={id} id={id} {...x} /> : <Daftar {...x} />; }
const Status = ({ t }: { t: Pick<BarisTemuan, "status" | "lewat"> }) => <StatusBadge tone={t.lewat ? "neg" : STATUS_TEMUAN[t.status].tone}>{t.lewat ? "Lewat target" : STATUS_TEMUAN[t.status].label}</StatusBadge>;
const tanda = (t: BarisTemuan) => [t.giliranSaya && "Menunggu Anda", t.lewat && STATUS_TEMUAN[t.status].label, t.rahasia && "Rahasia", t.berulang && "Masalah yang terulang", t.munculLagi > 0 && `${angka(t.munculLagi)} hal serupa muncul lagi sesudah ditutup`].filter(Boolean).join(". ");
function Daftar({ buka, kabar, jaga }: Dasar) {
    const [semua, setSemua] = useState(false), [buat, setBuat] = useState(false), [load, ulang] = usePeriksa<{ hak: Hak; hariIni: string; rows: BarisTemuan[] }>({ bagian: "temuan", ...(semua ? { semua: "1" } : {}) }), d = load.data, { tampil, lagi } = useSebagian(d?.rows ?? [], String(semua));
    if (!d) return <Tunggu load={load} ulang={ulang} label="Temuan" />;
    const ke = (t: BarisTemuan) => buka({ bagian: "temuan", id: t.id }), saya = d.rows.filter((t) => t.giliranSaya).length, tambah = d.hak.catat ? <Button onClick={() => setBuat(true)}>Buat temuan</Button> : undefined;
    const nilai = (t: BarisTemuan) => (t.terbukti !== null ? <>{uang(t.terbukti)}<br /><span className="fi-small fi-muted">rugi terbukti</span></> : t.kemungkinan !== null ? <>{uang(t.kemungkinan)}<br /><span className="fi-small fi-muted">kemungkinan rugi</span></> : "-");
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Temuan" />
            <Section title={semua ? "Semua temuan" : "Temuan yang masih berjalan"} subtitle={d.rows.length ? `${angka(d.rows.length)} temuan${saya ? `, ${angka(saya)} menunggu Anda` : ""}` : undefined} actions={<span className="fi-btnrow">{d.rows.length > 0 && tambah}<Button variant="tertiary" onClick={() => setSemua(!semua)}>{semua ? "Hanya yang berjalan" : "Termasuk yang selesai"}</Button></span>}>
                {!d.rows.length ? <EmptyState title={semua ? "Belum ada temuan" : "Tidak ada temuan yang berjalan"} message={d.hak.catat ? "Temuan biasanya dibuat dari hasil di bagian Perlu diperiksa." : undefined} action={tambah} /> : <>
                    <ResponsiveTable title="Temuan" count={d.rows.length} rows={tampil} rowKey={(t) => t.id} empty={{ title: "Belum ada" }}
                        columns={[{ key: "judul", header: "Temuan", cell: (t) => <>{t.judul} <span className="fi-kode">{t.nomor}</span>{tanda(t) && <><br /><span className="fi-small fi-muted">{tanda(t)}</span></>}</> }, { key: "pic", header: "Penanggung jawab", secondary: true, cell: (t) => <>{t.picNama || "Belum ada"}<br /><span className="fi-small fi-muted">{t.bagian}</span></> }, { key: "nilai", header: "Nilai", align: "end", secondary: true, cell: nilai }, { key: "target", header: "Target", cell: (t) => (t.target ? tanggalWita(t.target) : "-") }, { key: "status", header: "Status", cell: (t) => <Status t={t} /> }, { key: "aksi", header: "Tindakan", cell: (t) => <Button variant={t.giliranSaya ? "secondary" : "tertiary"} aria-label={`Buka ${t.nomor}`} onClick={() => ke(t)}>Buka</Button> }]}
                        mobileItem={(t) => <ListItem doc={t.nomor} amount={t.target ? tanggalWita(t.target) : undefined} title={t.judul} meta={[t.picNama || t.bagian, tanda(t)].filter(Boolean).join(". ")} badge={<Status t={t} />} onClick={() => ke(t)} />} />
                    {lagi}</>}
            </Section>
            {buat && <FormTemuan jaga={jaga} awal={{}} tambahan={{}} onTutup={() => setBuat(false)} onJadi={(n) => { setBuat(false); ulang(); kabar(`Temuan ${n} dibuat.`); }} />}
        </div>
    );
}
type Dialog = { jenis: "langkah"; l: LangkahTemuan } | { jenis: "ubah" | "catatan" | "ulang" };
const UTAMA = new Set<LangkahTemuan>(["buktikan", "jelaskan", "terima", "perbaiki", "tutup"]);
function RinciTemuan({ id, buka, kabar, jaga }: Dasar & { id: string }) {
    const [load, muat] = usePeriksa<Rinci & { hak: Hak; hariIni: string }>({ bagian: "rinci", id }), d = load.data, [di, setDi] = useState<Dialog | null>(null), kembali = <Button onClick={() => buka({ bagian: "temuan" })}>Kembali ke semua temuan</Button>;
    if (!d) return <div className="grid gap-4"><span className="fi-btnrow">{kembali}</span><Tunggu load={load} ulang={muat} label="Temuan" /></div>;
    const t = d.temuan, tutup = () => setDi(null), selesai = (x: string) => { tutup(); muat(); kabar(x); }, nilai = (Object.keys(NILAI_TEMUAN) as (keyof NilaiTemuan)[]).filter((k) => t[k] !== null);
    return (
        <div className="grid gap-4">
            <span className="fi-btnrow">{kembali}</span>
            <Tunggu load={load} ulang={muat} label="Temuan" />
            <Section title={t.judul} subtitle={t.nomor} actions={<Status t={t} />}>
                <div className="fi-sect-in">
                    {t.rahasia && <MessageStrip tone="warn" title="Rahasia.">Hanya terlihat oleh yang membuatnya, yang diberi izin membuka temuan rahasia, dan penanggung jawabnya sesudah terbukti.</MessageStrip>}
                    <p style={{ margin: 0, whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{t.uraian}</p>
                    <KeyValues align="start" items={[["Bagian", t.bagian], ["Penanggung jawab", t.picNama || "Belum ada"], ["Target", t.target ? tanggalWita(t.target) : "Belum ada"], ["Pemeriksa", `${t.pemeriksaNama}, ${tanggalWita(t.dibuat)}`], ...(t.hasil ? [["Hasil akhir", t.hasil] as [string, string]] : [])]} />
                    {nilai.length > 0 && <DaftarNilai label="Nilai temuan" items={nilai.map((k) => ({ key: k, nama: NILAI_TEMUAN[k], nilai: uang(t[k]) }))} />}
                    <span className="fi-btnrow">
                        {d.langkah.map((l) => <Button key={l} variant={UTAMA.has(l) ? "primary" : "secondary"} onClick={() => setDi({ jenis: "langkah", l })}>{LANGKAH[l].label}</Button>)}
                        {d.bolehUbah && <Button onClick={() => setDi({ jenis: "ubah" })}>{t.status === "selesai" ? "Catat uang yang kembali" : "Ubah"}</Button>}
                        <Button variant="tertiary" onClick={() => setDi({ jenis: "catatan" })}>Tulis catatan</Button>
                        {d.hak.catat && t.status === "selesai" && <Button variant="tertiary" onClick={() => setDi({ jenis: "ulang" })}>Masalahnya terulang</Button>}
                    </span>
                    {!d.langkah.length && STATUS_TEMUAN[t.status].giliran && <p className="fi-small fi-muted" style={{ margin: 0 }}>Sekarang menunggu {STATUS_TEMUAN[t.status].giliran === "bagian" ? t.picNama || "penanggung jawabnya" : "pemeriksa"}.</p>}
                </div>
            </Section>
            {(t.terkait.length > 0 || d.kaitan.length > 0 || t.sebelum) && <Section title="Dokumen dan hal terkait"><ul style={POLOS}>
                {t.sebelum && <Baris judul={`Sebelumnya: ${t.sebelum.judul}`} ket={t.sebelum.nomor}><span className="fi-btnrow"><Button variant="tertiary" onClick={() => buka({ bagian: "temuan", id: t.sebelum!.id })}>Buka temuan sebelumnya</Button></span></Baris>}
                {t.terkait.map((n) => <Baris key={n} judul={n} lencana={d.hak.lihat ? <Button variant="tertiary" aria-label={`Telusuri ${n}`} onClick={() => buka({ bagian: "telusuri", q: n })}>Telusuri</Button> : undefined} />)}
                {d.kaitan.map((k) => <Baris key={`${k.uji}|${k.kunci}`} judul={k.judul ?? k.kunci} ket={UJI[k.uji]?.nama}>{k.rincian ? <p style={{ margin: 0, overflowWrap: "anywhere" }}>{k.rincian}</p> : <p className="fi-small fi-muted" style={{ margin: 0 }}>Sudah tidak muncul di pemeriksaan otomatis.</p>}</Baris>)}
            </ul></Section>}
            <Section title="Riwayat" subtitle={`${angka(d.riwayat.length)} catatan`}><ol style={POLOS}>{[...d.riwayat].reverse().map((e) => <Baris key={e.id} judul={NAMA_KEJADIAN[e.jenis] ?? e.jenis} ket={`${e.oleh}, ${waktuWita(e.pada)}`} lencana={e.isi?.dalam ? <StatusBadge tone="neu">Hanya pemeriksa</StatusBadge> : undefined}><p style={{ margin: 0, whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{e.catatan}</p><Perubahan e={e} />{e.foto && <LihatFoto file={e.foto} alt={`Foto bukti ${t.nomor}`} />}</Baris>)}</ol></Section>
            {di?.jenis === "langkah" && <FormLangkah d={d} langkah={di.l} hariIni={d.hariIni} saya={d.hak.id} jaga={jaga} onTutup={tutup} onJadi={() => selesai("Langkahnya tersimpan.")} />}
            {di?.jenis === "ubah" && <FormUbah d={d} hariIni={d.hariIni} saya={d.hak.id} jaga={jaga} onTutup={tutup} onJadi={() => selesai("Perubahan tersimpan.")} />}
            {di?.jenis === "catatan" && <FormCatatan d={d} catat={d.hak.catat} jaga={jaga} onTutup={tutup} onJadi={() => selesai("Catatan tersimpan.")} />}
            {di?.jenis === "ulang" && <FormTemuan jaga={jaga} awal={{ judul: t.judul, bagian: t.bagian }} tambahan={{ sebelumId: t.id }} onTutup={tutup} onJadi={(n) => selesai(`Temuan ${n} dibuat sebagai lanjutan ${t.nomor}.`)} />}
        </div>
    );
}
const KOLOM: Record<string, { nama: string; uang?: boolean }> = { bagian: { nama: "Bagian" }, terkait: { nama: "Dokumen terkait" }, picNama: { nama: "Penanggung jawab" }, target: { nama: "Target" }, nilaiTransaksi: { nama: NILAI_TEMUAN.transaksi, uang: true }, nilaiSelisih: { nama: NILAI_TEMUAN.selisih, uang: true }, kemungkinan: { nama: NILAI_TEMUAN.kemungkinan, uang: true }, terbukti: { nama: NILAI_TEMUAN.terbukti, uang: true }, kembali: { nama: NILAI_TEMUAN.kembali, uang: true } };
/** Yang berubah: semula lalu menjadi apa. */
function Perubahan({ e }: { e: EventTemuan }) {
    const i = e.isi as { semula?: Record<string, unknown>; menjadi?: Record<string, unknown>; pic?: string; target?: string } | null, tulis = (k: string, v: unknown) => (v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length) ? "kosong" : KOLOM[k].uang ? uang(Number(v)) : Array.isArray(v) ? v.join(", ") : k === "target" ? tanggalWita(String(v)) : String(v));
    if (e.jenis === "buktikan" && i?.pic) return <p className="fi-small fi-muted" style={{ margin: 0 }}>Penanggung jawab {i.pic}, target {tanggalWita(i.target)}</p>;
    const beda = Object.keys(i?.menjadi ?? {}).filter((k) => KOLOM[k] && JSON.stringify(i!.semula?.[k] ?? null) !== JSON.stringify(i!.menjadi![k] ?? null));
    return beda.length ? <ul className="fi-small fi-muted" style={{ margin: 0, paddingLeft: 18, listStyle: "disc" }}>{beda.map((k) => <li key={k}>{KOLOM[k].nama}: {tulis(k, i!.semula?.[k])} menjadi {tulis(k, i!.menjadi![k])}</li>)}</ul> : null;
}
