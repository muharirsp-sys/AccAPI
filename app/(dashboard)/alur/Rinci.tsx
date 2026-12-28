/*
 * Tujuan: Satu versi alur kerja (owner Q815, Q816, Q821-Q823, Q849): gambar dan langkahnya, percobaan, siapa yang akan menerima tiap langkah, bedanya dengan versi sebelumnya, pekerjaan yang sedang berjalan, dan versi-versinya.
 * Caller: ./Alur. Dependensi: GET ?id=|?banding=, POST coba /api/alur, ./{Gambar,Langkah,Susun}. Main Functions: Rinci (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Lencana, titik } from "@/app/(dashboard)/aturan/bersama";
import { POLOS, pesan } from "@/app/(dashboard)/gudang/bersama";
import { Catatan } from "@/app/(dashboard)/karyawan/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { Riwayat } from "@/app/(dashboard)/umum/bersama";
import { Button, EmptyState, KeyValues, MessageStrip, Section } from "@/components/fiori/core";
import { BATAS_ALUR as B, SIAPA_MULAI, ikutUrutan, maju, mulaiAlur, susunGambar, type Langkah } from "@/lib/alur/aturan";
import type { RincianAlur } from "@/lib/alur/lihat";
import { teksMasa } from "@/lib/aturan/aturan";
import { waktuWita } from "@/lib/tampil";
import { Butir, DaftarLangkah, panjang, tindak, useAlur, type Akun, type Dasar } from "./bersama";
import Gambar, { tandaDari } from "./Gambar";
import { Langkahnya, Memindahkan, TOMBOL, TOMBOL_LANGKAH, type NamaLangkah } from "./Langkah";
import { SusunAlur } from "./Susun";

export type DataRinci = Akun & RincianAlur;
export default function Rinci(p: Dasar) {
    const { di, kabar, jaga, buka } = p, [load, ulang] = useAlur<DataRinci>({ id: di.id! }), d = load.data, [langkah, setLangkah] = useState<NamaLangkah | "pindah" | null>(null), [ubah, setUbah] = useState(false);
    const ke = (id?: string) => buka(id ? { bagian: "alur", id } : { bagian: "alur" }), kembali = <div className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={() => ke()}>Kembali ke daftar</Button></div>;
    if (!d) return <div className="grid gap-4">{kembali}<Tunggu load={load} ulang={ulang} label="Alur" /></div>;
    if (ubah) return <SusunAlur d={d} jaga={jaga} onTutup={() => setUbah(false)} onJadi={(t) => { setUbah(false); ulang(); kabar(t); }} />;
    const { r } = d, rancangan = d.keadaan === "draf" || d.keadaan === "ajukan", tombol = d.langkah.flatMap((l) => TOMBOL_LANGKAH[l]), siap = !d.kurang.length, pindah = d.pindah ? d.kerja.filter((k) => k.ke !== r.ke && !k.tahan).length : 0;
    const jadi = (t: string, id?: string) => { setLangkah(null); if (id) ke(id); else ulang(); kabar(t); };
    return (
        <div className="grid gap-4">
            {kembali}
            <Tunggu load={load} ulang={ulang} label="Alur" />
            <Section title={`${r.nomor}: ${r.nama}`} subtitle={`Versi ${r.ke}. ${r.langkah.length} langkah`} actions={<Lencana k={d.keadaan} />}>
                <div className="fi-sect-in grid gap-3">
                    {d.keadaan === "draf" && r.catatan && <MessageStrip tone="warn" title="Dikembalikan untuk dibetulkan.">{r.catatan}</MessageStrip>}
                    {d.keadaan === "henti" && <MessageStrip tone="info" title={`Dihentikan ${r.hentiNama}, ${waktuWita(r.hentiPada!)} WITA.`}>{r.hentiKet}</MessageStrip>}
                    {d.ketinggalan.length > 0 && <MessageStrip tone="warn" title="Ada langkah bersama yang sudah berubah."><Butir isi={d.ketinggalan} label="Langkah bersama yang berubah" /></MessageStrip>}
                    <p style={{ margin: 0, ...panjang }}>{r.tujuan}</p>
                    <KeyValues items={[["Yang boleh memulai", `${SIAPA_MULAI[r.pemulai.jenis]} ${r.pemulai.nama}`.trim()], ["Berlaku", teksMasa(r)], ["Penanggung jawab", r.pemilikNama], ["Disusun", `${r.olehNama}, ${waktuWita(r.dibuatPada)} WITA`], ...(r.diputusPada ? [["Disahkan", `${r.diputusNama}, ${waktuWita(r.diputusPada)} WITA${r.catatan ? `. ${r.catatan}` : ""}`] as [string, string]] : [])]} />
                    {(tombol.length > 0 || d.langkah.includes("ubah")) && <div className="fi-btnrow">
                        {d.langkah.includes("ubah") && <Button variant={siap ? "secondary" : "primary"} onClick={() => setUbah(true)}>Ubah rancangan</Button>}
                        {tombol.map((t) => { const tahan = t === "ajukan" && !siap; return <Button key={t} variant={(t === "ajukan" && siap) || t === "sahkan" ? "primary" : "secondary"} disabled={tahan} disabledReason={tahan ? "Selesaikan dulu yang tertulis di bagian Percobaan" : undefined} onClick={() => setLangkah(t)}>{TOMBOL[t]}</Button>; })}
                    </div>}
                </div>
            </Section>
            {d.lama && <Section title={`Yang berubah dari versi ${d.lama.ke}`}><div className="fi-sect-in grid gap-3"><p style={{ margin: 0, ...panjang }}>{r.ubahKet || "Alasannya belum ditulis."}</p>{d.lama.beda.length ? <Butir isi={d.lama.beda} label="Perubahan langkah" /> : <Catatan>Langkah dan yang boleh memulai sama dengan versi {d.lama.ke}.</Catatan>}</div></Section>}
            {rancangan && <Mencoba d={d} boleh={d.langkah.includes("ubah") || d.langkah.includes("putus")} onJadi={ulang} />}
            <Section title="Gambar alur"><div className="fi-sect-in"><Gambar langkah={r.langkah} /></div></Section>
            <Section title="Langkah"><DaftarLangkah langkah={r.langkah} /></Section>
            {(rancangan || d.keadaan === "berlaku") && <CobaSendiri key={r.versi} langkah={r.langkah} />}
            {rancangan && r.ke > 1 && <Banding id={r.id} />}
            {(d.kerja.length > 0 || d.keadaan === "berlaku") && <Section title="Pekerjaan yang sedang berjalan" subtitle={d.kerja.length ? `${angka(d.kerja.length)} pekerjaan${d.kerja.length === B.pindah ? " yang paling lama" : ""} pada semua versi` : undefined} actions={pindah > 0 ? <Button onClick={() => setLangkah("pindah")}>Pindahkan ke versi ini</Button> : undefined}>
                {d.kerja.length ? <ul style={POLOS}>{d.kerja.map((k) => (
                    <Baris key={k.id} judul={k.judul} ket={`${k.nomor}, memakai versi ${k.ke}. Dimulai ${waktuWita(k.dibuat)} WITA`}>
                        <Catatan>Sekarang: {k.kini.join(", ")}.{k.tahan && d.pindah ? ` Tidak bisa dipindah. ${k.tahan}` : ""}</Catatan>
                        <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Buka ${k.nomor}`} onClick={() => buka({ bagian: "kerja", id: k.id })}>Buka</Button></span>
                    </Baris>
                ))}</ul> : <EmptyState title="Belum ada pekerjaan yang berjalan" message="Mulai dari bagian Pekerjaan." />}
            </Section>}
            {d.versi.length > 1 && <Section title="Versi"><ul style={POLOS}>{d.versi.map((x) => <Baris key={x.id} judul={`Versi ${x.ke}`} ket={`${teksMasa(x)}. Disusun ${x.oleh}${x.diputus ? `, disahkan ${x.diputus}` : ""}`} lencana={<Lencana k={x.keadaan} />}>{x.ubahKet && <Catatan>{x.ubahKet}</Catatan>}{x.id !== r.id && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Buka versi ${x.ke}`} onClick={() => ke(x.id)}>Buka</Button></span>}</Baris>)}</ul></Section>}
            <Riwayat rows={d.riwayat} />
            {langkah === "pindah" ? <Memindahkan d={d} jaga={jaga} onTutup={() => setLangkah(null)} onJadi={jadi} /> : langkah && <Langkahnya key={langkah} nama={langkah} d={d} jaga={jaga} onTutup={() => setLangkah(null)} onJadi={jadi} />}
        </div>
    );
}
/** Semua kemungkinan dijalankan di atas kertas dan petugas tiap langkah dicari hari ini (Q816, Q822). */
function Mencoba({ d, boleh, onJadi }: { d: DataRinci; boleh: boolean; onJadi: () => void }) {
    const nama = (k: string) => d.r.langkah.find((l) => l.kode === k)!.nama, kembali = susunGambar(d.r.langkah).garis.filter((g) => g.balik).map((g) => `${nama(g.dari)} (${g.label}) ke ${nama(g.ke)}`), urutan = ikutUrutan(d.r.langkah);
    const c = d.r.coba, [sibuk, setSibuk] = useState(false), [galat, setGalat] = useState("");
    const coba = async () => { setSibuk(true); setGalat(""); try { await tindak("coba", { id: d.r.id, versi: d.r.versi }); onJadi(); } catch (e) { setGalat(pesan(e)); } finally { setSibuk(false); } };
    return (
        <Section title="Percobaan" subtitle={c ? `Dicoba ${waktuWita(c.pada)} WITA. Tidak ada pekerjaan yang dibuat` : "Semua kemungkinan dijalankan dulu di atas kertas sebelum diajukan"} actions={boleh ? <Button busy={sibuk} onClick={() => void coba()}>{c ? "Coba lagi" : "Coba alurnya"}</Button> : undefined}>
            <div className="fi-sect-in grid gap-3">
                {galat && <MessageStrip tone="neg" title="Belum bisa dicoba.">{galat}</MessageStrip>}
                {d.kurang.length > 0 ? <MessageStrip tone="warn" title="Belum bisa diajukan."><Butir isi={d.kurang} label="Yang masih kurang" /></MessageStrip> : <MessageStrip tone="pos" title="Semua pemeriksaan lolos.">{d.keadaan === "draf" ? "Alurnya bisa diajukan." : "Percobaannya diulang saat disahkan."}</MessageStrip>}
                {c && c.akhir > 0 && <KeyValues items={[["Cara pekerjaannya bisa berakhir", `${angka(c.akhir)}${c.penuh ? " atau lebih. Kemungkinannya terlalu banyak untuk dicoba semua" : ", semuanya sudah dicoba"}`], ["Langkah yang dikerjakan", c.terpendek === c.terpanjang ? `${c.terpendek}` : `${c.terpendek} sampai ${c.terpanjang}, menurut hasilnya`], ...(c.lewat.length ? [["Bisa tidak dikerjakan", c.lewat.join(", ")] as [string, string]] : [])]} />}
                {kembali.length > 0 && <div><b>Hasil yang mengembalikan pekerjaan</b><Butir isi={kembali} label="Hasil yang mengembalikan pekerjaan" />{urutan.length > 0 && <Catatan>{urutan.map((x) => `"${x.langkah.nama}" dianggap lebih awal daripada ${x.lain.map((l) => `"${l.nama}"`).join(" dan ")} karena ditulis lebih dulu.`).join(" ")} Bila terbalik, geser urutan langkahnya.</Catatan>}</div>}
                {c && c.dulu.length > 0 && <div><b>Yang didahulukan bila saling menunggu</b><Butir isi={c.dulu.map(([x, y]) => `"${x}" sebelum "${y}"`)} label="Yang didahulukan bila saling menunggu" /><Catatan>Bila terbalik, periksa urutan hasilnya: hasil yang biasa ditulis lebih dulu.</Catatan></div>}
            </div>
            {c && <><div className="fi-sect-in"><b>Yang akan menerima tiap langkah</b></div><ul style={POLOS}>{c.petugas.map((x) => <Baris key={x.langkah} judul={x.langkah} ket={x.ket ? titik(x.ket) : x.jumlah ? `${x.nama.join(", ")}${x.jumlah > x.nama.length ? ` dan ${x.jumlah - x.nama.length} orang lain` : ""}` : "Belum ada orangnya"} />)}</ul></>}
        </Section>
    );
}
/** Menjalankan alurnya langkah demi langkah di layar ini saja, dengan mesin yang sama dengan pekerjaan nyata. */
function CobaSendiri({ langkah }: { langkah: readonly Langkah[] }) {
    const [tugas, setTugas] = useState(() => mulaiAlur(langkah)), [tolak, setTolak] = useState(""), terbuka = tugas.filter((t) => t.status === "buka"), nama = (k: string) => langkah.find((l) => l.kode === k)!, selesai = tugas.filter((t) => t.status === "selesai");
    const pilih = (urut: number, hasil: string) => { const m = maju(langkah, tugas, urut, hasil); if (typeof m === "string") setTolak(m); else { setTugas(m); setTolak(""); } };
    return (
        <Section title="Jalankan sendiri di layar" subtitle="Pilih hasil tiap langkah untuk melihat ke mana pekerjaannya berlanjut. Tidak ada yang disimpan" actions={selesai.length ? <Button onClick={() => { setTugas(mulaiAlur(langkah)); setTolak(""); }}>Ulangi dari awal</Button> : undefined}>
            <div className="fi-sect-in grid gap-3" aria-live="polite">
                {tolak && <MessageStrip tone="warn" title="Tidak bisa dilanjutkan.">{tolak}</MessageStrip>}
                {!terbuka.length && <MessageStrip tone="pos" title="Pekerjaannya selesai.">{selesai.length} langkah dikerjakan.</MessageStrip>}
                {terbuka.map((t) => <div key={t.urut} className="grid gap-2"><b>{nama(t.langkah).nama}{t.putaran > 1 && `, putaran ke-${t.putaran}`}</b><span className="fi-btnrow">{nama(t.langkah).hasil.map((h) => <Button key={h.nama} aria-label={`${nama(t.langkah).nama}: ${h.nama}`} onClick={() => pilih(t.urut, h.nama)}>{h.nama}</Button>)}</span></div>)}
                {selesai.length > 0 && <Gambar langkah={langkah} tanda={tandaDari(tugas)} />}
            </div>
        </Section>
    );
}
type HasilBanding = { jumlah: number; sama: number; rows: { id: string; nomor: string; judul: string; hasil: string }[] };
/** Pekerjaan lama yang sudah selesai dijalankan pada rancangan ini, tanpa menyentuh pekerjaannya (Q849). */
function Banding({ id }: { id: string }) {
    const [h, setH] = useState<HasilBanding | null>(null), [sibuk, setSibuk] = useState(false), [galat, setGalat] = useState("");
    const jalankan = async () => { setSibuk(true); setGalat(""); const r = await baca(`/api/alur?banding=${id}`, (j) => j as unknown as HasilBanding, "Pekerjaan lama gagal dibaca."); setSibuk(false); if (r.data) setH(r.data); else setGalat(r.error ?? "Pekerjaan lama gagal dibaca."); };
    return (
        <Section title="Bandingkan dengan pekerjaan lama" subtitle="Hasil tiap langkah pada pekerjaan yang sudah selesai dijalankan lagi memakai rancangan ini" actions={<Button busy={sibuk} onClick={() => void jalankan()}>{h ? "Bandingkan lagi" : "Bandingkan"}</Button>}>
            {(galat || h) && <div className="fi-sect-in grid gap-3">
                {galat && <MessageStrip tone="neg" title="Belum bisa dibandingkan.">{galat}</MessageStrip>}
                {h && (h.jumlah ? <MessageStrip tone={h.sama === h.jumlah ? "pos" : "info"} title={`${angka(h.sama)} dari ${angka(h.jumlah)} pekerjaan berakhir sama.`}>{h.rows.length ? "Yang berbeda ada di bawah." : ""}</MessageStrip> : <Catatan>Belum ada pekerjaan yang selesai pada versi sebelumnya.</Catatan>)}
            </div>}
            {h && h.rows.length > 0 && <ul style={POLOS}>{h.rows.map((x) => <Baris key={x.id} judul={x.judul} ket={x.nomor}><Catatan>{x.hasil}</Catatan></Baris>)}</ul>}
        </Section>
    );
}
