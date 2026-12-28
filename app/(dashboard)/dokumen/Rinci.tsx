/*
 * Tujuan: Satu dokumen (owner Q734-Q742): isinya, masa berlaku, tempat dokumen aslinya, persetujuan dan tautan pihak luarnya, semua versi beserta perubahannya, dan riwayatnya.
 * Caller: ./Dokumen. Dependensi: GET ?bagian=rinci /api/dokumen, ./Isian. Main Functions: Rinci (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris } from "@/app/(dashboard)/tutup-buku/bersama";
import { Riwayat, uang } from "@/app/(dashboard)/umum/bersama";
import { Button, KeyValues, MessageStrip, Section } from "@/components/fiori/core";
import { ISIAN, JENIS_DOKUMEN, STATUS_DOKUMEN, bedaVersi, type LangkahDokumen } from "@/lib/dokumen/aturan";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { Berkas, LencanaDokumen, LencanaMasa, masaPenuh, sisaTeks, useDokumen, type D, type Dasar, type IsiRinci } from "./bersama";
import { FormAtur, FormDokumen, FormLagi, FormLangkah, FormPinjam } from "./Isian";
import { Persetujuan, Tautan } from "./Luar";

type Di = "betulkan" | "versi" | "atur" | "pinjam" | "lagi" | { langkah: LangkahDokumen };
const TAMPIL = { uang: (n: number | null) => (n === null ? "" : uang(n)), tanggal: (t: string | null) => (t ? tanggalWita(t) : "") };
export default function Rinci({ id, di: tujuan, kabar, jaga, buka, onKembali }: Dasar & { id: string; onKembali: () => void }) {
    const [load, ulang] = useDokumen<IsiRinci>({ bagian: "rinci", id }), r = load.data, [di, setDi] = useState<Di | null>(null);
    if (!r) return load.status === "galat" ? <><Tunggu load={load} ulang={ulang} label="Dokumen" /><Button onClick={onKembali}>Kembali ke daftar</Button></> : <Tunggu load={load} ulang={ulang} label="Dokumen" />;
    const { d, hak, versi, hariIni } = r, tutup = () => setDi(null), jadi = (t: string) => { tutup(); kabar(t); ulang(); }, form = { jaga, onTutup: tutup, onJadi: jadi }, lihat = (x: D) => buka({ bagian: tujuan.bagian, id: x.id });
    const sendiri = d.olehId === hak.id, berlaku = d.status === "berlaku", tunggu = d.status === "diterima", menunggu = versi.find((x) => x.status === "diterima" && x.id !== d.id), pakai = versi.find((x) => x.status === "berlaku" && x.id !== d.id), ringkas = ISIAN[d.jenis].filter(([k]) => d.ringkas[k]), sisa = berlaku && !menunggu ? sisaTeks(d.sampai, hariIni) : "";
    return (
        <div className="grid gap-4">
            <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={onKembali}>Kembali ke daftar</Button></span>
            <Tunggu load={load} ulang={ulang} label="Dokumen" />
            {menunggu && <MessageStrip tone="info" title={`Versi ${menunggu.versi} menunggu diperiksa.`}>{pakai || berlaku ? "Versi yang berlaku tidak berubah sampai itu disahkan. " : ""}<a href={`/dokumen?bagian=${tujuan.bagian}&id=${menunggu.id}`} onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); lihat(menunggu); }}>Buka versi {menunggu.versi}</a></MessageStrip>}
            {sisa && <MessageStrip tone="warn" title={`${sisa}.`}>{hak.kelola ? "Kalau diperpanjang, catat versi barunya. Kalau tidak dipakai lagi, akhiri." : "Hubungi petugas dokumen untuk memperpanjang atau mengakhirinya."}</MessageStrip>}
            <Section title={d.judul} subtitle={<span className="fi-btnrow fi-btnrow--teks"><LencanaDokumen s={d.status} />{berlaku && <LencanaMasa sampai={d.sampai} hariIni={hariIni} />}</span>} actions={hak.kelola && berlaku && !menunggu ? <Button onClick={() => setDi("versi")}>Catat versi baru</Button> : undefined}>
                <div className="fi-sect-in">
                    <KeyValues align="start" items={[["Nomor", `${d.nomor}${versi.length > 1 ? `, versi ${d.versi}` : ""}`], ["Jenis", `${JENIS_DOKUMEN[d.jenis]}${d.rahasia ? ", rahasia" : ""}`], ["Nomor surat", d.nomorAsli || "Belum diisi"], ["Dari dan untuk", [d.dari && `dari ${d.dari}`, d.untuk && `untuk ${d.untuk}`].filter(Boolean).join(", ") || "Belum diisi"], ["Tanggal surat", tanggalWita(d.tanggal)], ["Masa berlaku", masaPenuh(d)], ...(d.nilai !== null ? [["Nilai", uang(d.nilai)] as [string, string]] : []), ...(d.pemasok ? [["Pemasok", d.pemasok] as [string, string]] : []), ...(d.aset ? [["Aset", d.aset] as [string, string]] : []), ["Penanggung jawab", [d.pic ?? "Belum ada", d.bagian].filter(Boolean).join(", ")], ...(d.evaluasi ? [["Ditinjau lagi", `${tanggalWita(d.evaluasi)}${d.evaluasi <= hariIni && berlaku ? ", sudah waktunya" : ""}`] as [string, string]] : []), ...ringkas.map(([k, label]) => [label, d.ringkas[k]] as [string, string]), ["Dokumen asli", d.pinjam ? `Dipinjam ${d.pinjam} sejak ${waktuWita(d.pinjamPada)} WITA. ${d.pinjamKet}` : d.simpanDi ? `Disimpan di ${d.simpanDi}` : "Tempatnya belum diisi"], ["Dicatat", `${d.oleh}, ${waktuWita(d.pada)} WITA`], ...(d.putus ? [[STATUS_DOKUMEN[d.status] === "Ditolak" ? "Ditolak" : "Diputuskan", `${d.putus}, ${waktuWita(d.putusPada)} WITA${d.statusKet ? `: ${d.statusKet}` : ""}`] as [string, string]] : [])]} />
                    {d.ket && <Catatan>{d.ket}</Catatan>}
                    {!d.berkasId && <Catatan>Berkasnya belum dilampirkan.</Catatan>}
                    <span className="fi-btnrow fi-btnrow--teks">
                        {tunggu && hak.sahkan && <><Button variant="primary" onClick={() => setDi({ langkah: "sah" })}>Sahkan</Button><Button onClick={() => setDi({ langkah: "tolak" })}>Tolak</Button></>}
                        <Berkas id={d.berkasId} untuk={d.nomor} />
                        {tunggu && hak.kelola && <Button variant="tertiary" onClick={() => setDi("betulkan")}>Betulkan</Button>}
                        {tunggu && (sendiri || hak.kelola) && <Button variant="tertiary" onClick={() => setDi({ langkah: "batal" })}>Batalkan catatan</Button>}
                        {berlaku && hak.kelola && <><Button variant="tertiary" onClick={() => setDi("atur")}>Ubah pengurus</Button><Button variant="tertiary" onClick={() => setDi("lagi")}>Diterima lagi</Button></>}
                        {hak.kelola && (d.pinjam || d.simpanDi) && <Button variant="tertiary" onClick={() => setDi("pinjam")}>{d.pinjam ? "Sudah dikembalikan" : "Pinjamkan yang asli"}</Button>}
                        {berlaku && (hak.kelola || hak.sahkan) && <Button variant="tertiary" onClick={() => setDi({ langkah: "akhiri" })}>Akhiri</Button>}
                    </span>
                </div>
            </Section>
            <Persetujuan d={d} luar={r.luar} jaga={jaga} onJadi={jadi} />
            <Tautan key={d.id} d={d} luar={r.luar} bagikan={hak.bagikan} jaga={jaga} onJadi={jadi} />
            {versi.length > 1 && <Section title="Semua versi"><ul style={POLOS}>{versi.map((v, i) => { const lama = versi.slice(i + 1).find((x) => x.status !== "ditolak" && x.status !== "batal"), ubahan = lama ? bedaVersi(v.jenis, lama, v, TAMPIL) : []; return (
                <Baris key={v.id} judul={`Versi ${v.versi}${v.id === d.id ? ", sedang dibuka" : ""}`} ket={`Masa berlaku ${masaPenuh(v).replace(/^[A-Z]/, (h) => h.toLowerCase())}. Dicatat ${v.oleh}, ${waktuWita(v.pada)} WITA`} lencana={<LencanaDokumen s={v.status} />}>
                    {ubahan.length > 0 && <div className="fi-small"><b>Yang berubah dari versi {lama!.versi}</b><ul className="fi-titik">{ubahan.map((b) => <li key={b.nama} style={{ overflowWrap: "anywhere" }}>{b.nama}: {b.lama || "kosong"} menjadi {b.baru || "kosong"}</li>)}</ul></div>}
                    {lama && !ubahan.length && <Catatan>Isi yang dicatat sama dengan versi {lama.versi}. Periksa berkasnya.</Catatan>}
                    <span className="fi-btnrow fi-btnrow--teks"><Berkas id={v.berkasId} untuk={`versi ${v.versi}`} />{v.id !== d.id && <Button variant="tertiary" aria-label={`Buka versi ${v.versi}`} onClick={() => lihat(v)}>Buka versi ini</Button>}</span>
                </Baris>); })}</ul></Section>}
            <Riwayat rows={r.jejak} title="Riwayat perubahan" />
            {(di === "betulkan" || di === "versi") && <FormDokumen d={d} ganti={di === "versi"} hariIni={hariIni} jaga={jaga} onTutup={tutup} onJadi={(t, idBaru) => { jadi(t); if (idBaru !== d.id) { jaga.isian(false); buka({ bagian: tujuan.bagian, id: idBaru }); kabar(t); } }} />}
            {di === "atur" && <FormAtur d={d} {...form} />}
            {di === "pinjam" && <FormPinjam d={d} {...form} />}
            {di === "lagi" && <FormLagi d={d} hariIni={hariIni} {...form} />}
            {di !== null && typeof di === "object" && <FormLangkah d={d} langkah={di.langkah} sendiri={sendiri} lama={di.langkah === "sah" ? pakai : undefined} hariIni={hariIni} {...form} />}
        </div>
    );
}
