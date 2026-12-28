/*
 * Tujuan: Satu aturan (owner Q826-Q833, Q845-Q852): syaratnya dalam kalimat, percobaan terhadap data, perbedaan dengan versi sebelumnya, yang sedang kena, pengecualian, versi, dan riwayatnya.
 * Caller: ./Aturan. Dependensi: GET ?id=, POST coba /api/aturan, ./{Langkah,Susun}. Main Functions: Rinci (default). Side Effects: HTTP.
 */
"use client";

import { useState, type ReactNode } from "react";
import { POLOS, pesan } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, rentang } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { Riwayat } from "@/app/(dashboard)/umum/bersama";
import { Button, EmptyState, KeyValues, MessageStrip, Section, StatusBadge, type Tone } from "@/components/fiori/core";
import { KELOMPOK, OBJEK, STATUS_KECUALI, SUMBER, TINDAKAN, penuhi, teksMasa, type LangkahAturan, type StatusKecuali } from "@/lib/aturan/aturan";
import type { BarisKecuali, BarisKena, RincianAturan } from "@/lib/aturan/lihat";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { Lencana, NamaCatatan, isiTeks, tindak, titik, useAturan, type Akun, type Dasar } from "./bersama";
import { Langkahnya, Menangani, TOMBOL, type NamaLangkah } from "./Langkah";
import { SusunAturan } from "./Susun";

export type DataRinci = Akun & RincianAturan;
const TOMBOL_LANGKAH: Record<LangkahAturan, NamaLangkah[]> = { ubah: [], ajukan: ["ajukan"], batal: ["batal"], tarik: ["tarik"], putus: ["sahkan", "kembalikan"], salin: ["salin"], henti: ["henti"], kecuali: [] };
const NADA_KECUALI: Record<StatusKecuali, Tone> = { usul: "warn", sah: "pos", tolak: "neu", cabut: "neu" }, panjang = { whiteSpace: "pre-wrap", overflowWrap: "anywhere" } as const;
const Butir = ({ isi, label }: { isi: readonly string[]; label: string }) => <ul className="fi-titik" aria-label={label}>{isi.map((s) => <li key={s}>{s}</li>)}</ul>;

export default function Rinci(p: Dasar) {
    const { di, kabar, jaga, buka } = p, [load, ulang] = useAturan<DataRinci>({ id: di.id! }), d = load.data, [langkah, setLangkah] = useState<{ nama: NamaLangkah; x?: BarisKecuali } | null>(null), [ubah, setUbah] = useState(false), [tangan, setTangan] = useState<BarisKena | null>(null), { tampil, lagi } = useSebagian(d?.kena ?? [], di.id!);
    const ke = (id?: string) => buka(id ? { bagian: "buatan", id } : { bagian: di.bagian }), kembali = <div className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={() => ke()}>Kembali ke daftar</Button></div>;
    if (!d) return <div className="grid gap-4">{kembali}<Tunggu load={load} ulang={ulang} label="Aturan" /></div>;
    if (ubah) return <SusunAturan d={d} jaga={jaga} onTutup={() => setUbah(false)} onJadi={(t) => { setUbah(false); ulang(); kabar(t); }} />;
    const { r } = d, kata = OBJEK[r.objek][1], kolom = r.syarat.map((s) => s.kolom), rancangan = d.keadaan === "draf" || d.keadaan === "ajukan", tombol = d.langkah.flatMap((l) => TOMBOL_LANGKAH[l]), bolehCoba = d.langkah.includes("ubah") || d.langkah.includes("putus"), siap = !d.kurang.length;
    return (
        <div className="grid gap-4">
            {kembali}
            <Tunggu load={load} ulang={ulang} label="Aturan" />
            <Section title={`${r.nomor}: ${r.nama}`} subtitle={`Versi ${r.ke}. ${KELOMPOK[r.kelompok]}`} actions={<Lencana k={d.keadaan} />}>
                <div className="fi-sect-in grid gap-3">
                    {d.keadaan === "draf" && r.catatan && <MessageStrip tone="warn" title="Dikembalikan untuk dibetulkan.">{r.catatan}</MessageStrip>}
                    {d.keadaan === "henti" && <MessageStrip tone="info" title={`Dihentikan ${r.hentiNama}, ${waktuWita(r.hentiPada!)} WITA.`}>{r.hentiKet}</MessageStrip>}
                    <div><p style={{ margin: "0 0 4px" }}><b>{OBJEK[r.objek][0]} yang memenuhi semua syarat ini:</b></p><Butir isi={d.kalimat} label="Syarat aturan" /></div>
                    <KeyValues items={[
                        [TINDAKAN[r.tindakan][0], <span key="pesan" style={panjang}>{r.pesan}</span>], ...(r.penerimaNama ? [["Penerima tugas", r.penerimaNama] as [string, ReactNode]] : []), ["Berlaku", teksMasa(r)], ["Dasarnya", `${SUMBER[r.sumberJenis]}: ${r.sumberKet}`], ["Penanggung jawab", r.pemilikNama], ["Pengecualian", r.bolehKecuali ? "Boleh diusulkan, lalu disetujui orang lain" : "Tidak boleh"], ["Aturan yang lebih khusus", r.bolehGanti ? "Boleh menggantikan untuk sebagian data" : "Tidak boleh menggantikan"], ["Disusun", `${r.olehNama}, ${waktuWita(r.dibuatPada)} WITA`],
                        ...(r.diputusPada ? [["Disahkan", `${r.diputusNama}, ${waktuWita(r.diputusPada)} WITA${r.catatan ? `. ${r.catatan}` : ""}`] as [string, ReactNode]] : []), ...(d.induk ? [["Menggantikan", <Button key="induk" variant="tertiary" onClick={() => ke(d.induk!.id)}>{d.induk.nomor}: {d.induk.nama}</Button>] as [string, ReactNode]] : []),
                        ...(d.khusus.length ? [["Digantikan sebagian oleh", <span key="khusus" className="fi-btnrow fi-btnrow--teks">{d.khusus.map((x) => <Button key={x.id} variant="tertiary" onClick={() => ke(x.id)}>{x.nomor}: {x.nama}</Button>)}</span>] as [string, ReactNode]] : []),
                    ]} />
                    {(tombol.length > 0 || d.langkah.includes("ubah")) && <div className="fi-btnrow">
                        {d.langkah.includes("ubah") && <Button variant={siap ? "secondary" : "primary"} onClick={() => setUbah(true)}>Ubah rancangan</Button>}
                        {tombol.map((t) => { const tahan = t === "ajukan" && !siap; return <Button key={t} variant={(t === "ajukan" && siap) || t === "sahkan" ? "primary" : "secondary"} disabled={tahan} disabledReason={tahan ? "Selesaikan dulu yang tertulis di bagian Percobaan" : undefined} onClick={() => setLangkah({ nama: t })}>{TOMBOL[t]}</Button>; })}
                    </div>}
                </div>
            </Section>
            {d.lama && <Section title={`Yang berubah dari versi ${d.lama.ke}`}><div className="fi-sect-in grid gap-3">
                <p style={{ margin: 0, ...panjang }}>{r.ubahKet || "Alasannya belum ditulis."}</p>
                <div className="grid gap-3 sm:grid-cols-2">{([[`Syarat versi ${d.lama.ke}`, d.lama.kalimat], [`Syarat versi ${r.ke}`, d.kalimat]] as const).map(([judul, isi]) => <div key={judul}><p style={{ margin: "0 0 4px" }}><b>{judul}</b></p><Butir isi={isi} label={judul} /></div>)}</div>
                {(d.lama.pesan !== r.pesan || d.lama.tindakan !== r.tindakan) && <Catatan>Tindakan sebelumnya: {TINDAKAN[d.lama.tindakan][0].toLowerCase()}. {d.lama.pesan}</Catatan>}
                {d.lama.contohHilang.length > 0 && <MessageStrip tone="warn" title="Ada contoh lama yang dibuang.">{d.lama.contohHilang.join(", ")}. Pastikan contoh itu memang tidak diperlukan lagi.</MessageStrip>}
            </div></Section>}
            {rancangan && <Mencoba d={d} boleh={bolehCoba} onJadi={ulang} />}
            {d.keadaan === "berlaku" && <Section title="Sedang kena" subtitle={r.jalan ? `${angka(d.jumlahKena)} dari ${angka(r.jalan.diperiksa)} ${kata}. Diperiksa ${waktuWita(r.jalan.pada)} WITA` : undefined}>
                {r.jalan?.sebab && <div className="fi-sect-in"><MessageStrip tone="warn" title="Pemeriksaan terakhir tidak ditulis.">{r.jalan.sebab} Yang tampil adalah hasil sebelumnya.</MessageStrip></div>}
                {tampil.length ? <><ul style={POLOS}>{tampil.map((k) => (
                    <Baris key={k.kunci} judul={<NamaCatatan objek={r.objek} kunci={k.kunci} nama={k.nama} />} ket={isiTeks(r.objek, k.isi, kolom)} lencana={k.ditanganiPada ? <StatusBadge tone="pos">Sudah ditangani</StatusBadge> : undefined}>
                        <Catatan>Sejak {waktuWita(k.sejak)} WITA.{k.ditanganiPada ? ` Ditangani ${k.ditanganiNama}, ${waktuWita(k.ditanganiPada)} WITA: ${k.ditanganiKet}` : ""}</Catatan>
                        {d.menangani && !k.ditanganiPada && <span className="fi-btnrow"><Button aria-label={`Tandai ${k.nama} sudah ditangani`} onClick={() => setTangan(k)}>Tandai sudah ditangani</Button></span>}
                    </Baris>
                ))}</ul>{lagi}{d.jumlahKena > d.kena.length && <div className="fi-sect-in"><Catatan>Ditampilkan {angka(d.kena.length)} yang paling lama dari {angka(d.jumlahKena)}.</Catatan></div>}</> : <EmptyState title={r.jalan ? "Tidak ada yang kena" : "Belum diperiksa"} message={r.jalan ? `Tidak ada ${kata} yang memenuhi semua syaratnya saat diperiksa terakhir.` : "Pemeriksaannya berjalan tiap jam."} />}
            </Section>}
            {(d.kecuali.length > 0 || d.langkah.includes("kecuali")) && <Section title="Pengecualian" subtitle={r.bolehKecuali ? undefined : "Aturan ini tidak menerima pengecualian baru."} actions={d.langkah.includes("kecuali") ? <Button onClick={() => setLangkah({ nama: "kecuali" })}>{TOMBOL.kecuali}</Button> : undefined}>
                {d.kecuali.length ? <ul style={POLOS}>{d.kecuali.map((x) => (
                    <Baris key={x.id} judul={x.nama} ket={`${x.kunci}. ${rentang(x.mulai, x.sampai)}`} lencana={<StatusBadge tone={x.habis && x.status === "sah" ? "neu" : NADA_KECUALI[x.status]}>{x.habis && x.status === "sah" ? "Masa berlakunya selesai" : STATUS_KECUALI[x.status]}</StatusBadge>}>
                        <Catatan>{titik(x.alasan)} Bukti: {titik(x.bukti)} Diusulkan {x.olehNama}, {waktuWita(x.pada)} WITA.{x.diputusPada ? ` Diputuskan ${x.diputusNama}, ${waktuWita(x.diputusPada)} WITA.` : ""}{x.catatan ? ` ${x.catatan}` : ""}</Catatan>
                        {x.langkah.length > 0 && <span className="fi-btnrow">{x.langkah.map((l) => <Button key={l} aria-label={`${TOMBOL[l]} pengecualian ${x.nama}`} onClick={() => setLangkah({ nama: l, x })}>{TOMBOL[l]}</Button>)}</span>}
                    </Baris>
                ))}</ul> : <EmptyState title="Belum ada pengecualian" message={`Satu ${kata} bisa dikecualikan untuk sementara dengan alasan, bukti, dan persetujuan orang lain.`} />}
            </Section>}
            {d.versi.length > 1 && <Section title="Versi"><ul style={POLOS}>{d.versi.map((x) => <Baris key={x.id} judul={`Versi ${x.ke}`} ket={`${teksMasa(x)}. Disusun ${x.oleh}${x.diputus ? `, disahkan ${x.diputus}` : ""}`} lencana={<Lencana k={x.keadaan} />}>{x.ubahKet && <Catatan>{x.ubahKet}</Catatan>}{x.id !== r.id && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Buka versi ${x.ke}`} onClick={() => ke(x.id)}>Buka</Button></span>}</Baris>)}</ul></Section>}
            <Riwayat rows={d.riwayat} />
            {langkah && <Langkahnya key={`${langkah.nama}${langkah.x?.id ?? ""}`} nama={langkah.nama} x={langkah.x} d={d} jaga={jaga} onTutup={() => setLangkah(null)} onJadi={(t, id) => { setLangkah(null); if (id) ke(id); else ulang(); kabar(t); }} />}
            {tangan && <Menangani t={tangan} jaga={jaga} onTutup={() => setTangan(null)} onJadi={(t) => { setTangan(null); ulang(); kabar(t); }} />}
        </div>
    );
}
/** Hasil percobaan terhadap data yang ada, contoh yang ditulis penyusun, dan nilai tepat di batasnya (Q830, Q845, Q846). */
function Mencoba({ d, boleh, onJadi }: { d: DataRinci; boleh: boolean; onJadi: () => void }) {
    const { r } = d, c = r.coba, kata = OBJEK[r.objek][1], [sibuk, setSibuk] = useState(false), [galat, setGalat] = useState("");
    const coba = async () => { setSibuk(true); setGalat(""); try { await tindak("coba", { id: r.id, versi: r.versi }); onJadi(); } catch (e) { setGalat(pesan(e)); } finally { setSibuk(false); } };
    return (
        <Section title="Percobaan" subtitle={c ? `Dicoba ${waktuWita(c.pada)} WITA. Belum ada yang diubah atau diberi tugas.` : "Hitung dulu berapa yang akan kena sebelum diajukan."} actions={boleh ? <Button busy={sibuk} onClick={() => void coba()}>{c ? "Coba lagi" : "Coba terhadap data"}</Button> : undefined}>
            <div className="fi-sect-in grid gap-3">
                {galat && <MessageStrip tone="neg" title="Belum bisa dicoba.">{galat}</MessageStrip>}
                {d.kurang.length > 0 ? <MessageStrip tone="warn" title="Belum bisa diajukan."><Butir isi={d.kurang} label="Yang masih kurang" /></MessageStrip> : <MessageStrip tone="pos" title="Semua pemeriksaan lolos.">{d.keadaan === "draf" ? "Aturannya bisa diajukan." : "Percobaannya diulang saat disahkan."}</MessageStrip>}
                {c && <KeyValues items={[["Akan kena", `${angka(c.kena)} dari ${angka(c.diperiksa)} ${kata}`], ...(c.kosong ? [["Belum bisa dinilai", `${angka(c.kosong)} ${kata}, karena datanya kosong`] as [string, string]] : []), ...(c.dikecualikan ? [["Dikecualikan", `${angka(c.dikecualikan)} ${kata}`] as [string, string]] : []), ...(c.lama ? [["Dibanding versi yang berlaku", c.lama.tambah || c.lama.kurang ? `${angka(c.lama.tambah)} ${kata} bertambah, ${angka(c.lama.kurang)} tidak kena lagi` : "Tidak ada yang berubah"] as [string, string]] : [])]} />}
            </div>
            {c && c.contoh.length > 0 && <><div className="fi-sect-in"><b>{c.kena > c.contoh.length ? `${angka(c.contoh.length)} pertama yang akan kena` : "Yang akan kena"}</b></div><ul style={POLOS}>{c.contoh.map((x) => <Baris key={x.kunci} judul={<NamaCatatan objek={r.objek} kunci={x.kunci} nama={x.nama} />} ket={isiTeks(r.objek, x.isi, r.syarat.map((s) => s.kolom))} />)}</ul></>}
            <div className="fi-sect-in grid gap-3">
                <div><p style={{ margin: "0 0 4px" }}><b>Contoh dari penyusun</b></p>{r.contoh.length ? <ul className="fi-titik">{r.contoh.map((x) => { const hasil = penuhi(r.syarat, x.isi); return <li key={x.ket}>{x.ket}: {hasil ? "kena" : "tidak kena"}, {hasil === x.kena ? "sesuai harapan" : <b>tidak sesuai harapan</b>}</li>; })}</ul> : <Catatan>Belum ada contoh.</Catatan>}</div>
                {d.batas.length > 0 && <div><p style={{ margin: "0 0 4px" }}><b>Tepat di batasnya</b></p><ul className="fi-titik">{d.batas.map((x) => <li key={x.ket}>{x.ket}: {x.kena ? "kena" : "tidak kena"}</li>)}</ul></div>}
                <div><p style={{ margin: "0 0 4px" }}><b>Masa berlakunya</b></p><ul className="fi-titik">{d.tanggal.map((x) => <li key={x.tanggal}>{tanggalWita(x.tanggal)}: {x.berlaku ? "berlaku" : "tidak berlaku"}</li>)}</ul></div>
            </div>
        </Section>
    );
}
