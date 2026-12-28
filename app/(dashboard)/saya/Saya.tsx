/*
 * Tujuan: Halaman Saya (owner Q356, Q360, Q391, Q393, Q418, Q432, Q433, Q438, Q468, Q537, Q543): absen lebih dulu, lalu satu bagian pada satu waktu. Bagian yang tidak ada isinya tidak ditawarkan.
 * Caller: ./page.tsx. Dependensi: GET|POST /api/saya, ./Absen, ./Aduan, ./Barang, ./Belajar, ./Kinerja, ./Penghasilan, ./Ruang, ../karyawan/Pengajuan, form-kontrol/luring (siapkanLuring). Main Functions: Saya (default). Side Effects: HTTP, alamat halaman, halaman disimpan di ponsel supaya absen bisa dibuka tanpa sinyal (datanya tidak ikut disimpan).
 */
"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { siapkanLuring } from "@/app/(dashboard)/form-kontrol/luring";
import { DialogIsian, POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, LencanaHari, hariTanggal, jamHadir, kirimHr } from "@/app/(dashboard)/karyawan/bersama";
import { DaftarAjuan, FormAjuan } from "@/app/(dashboard)/karyawan/Pengajuan";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, KeyValues, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { IKATAN, JENIS_BERKAS, JENIS_RANGKAIAN, PRIBADI, type JenisAjuan, type Pribadi } from "@/lib/hr/aturan";
import type { Rangkaian } from "@/lib/hr/lihat";
import type { isiSaya } from "@/lib/hr/saya";
import { hariIniWita, tanggalWita } from "@/lib/tampil";
import Absen from "./Absen";
import Aduan from "./Aduan";
import Barang from "./Barang";
import Belajar from "./Belajar";
import Kinerja, { TimKinerja } from "./Kinerja";
import Penghasilan from "./Penghasilan";
import Ruang from "./Ruang";

type Semua = Awaited<ReturnType<typeof isiSaya>> & { hariIni: string; terimaAduan: boolean; barang: number; ruang: number; rapat: number; tanya: number; perbaikan: number; aturan: number; alur: number; alurLewat: number };
export type IsiSaya = Extract<Semua, { saldo: unknown }>;
const BAGIAN = { hadir: "Kehadiran", ajuan: "Pengajuan", barang: "Barang", ruang: "Ruangan dan pemeriksaan", tim: "Tim saya", tugas: "Pekerjaan untuk saya", kinerja: "Penilaian", belajar: "Belajar", penghasilan: "Penghasilan", data: "Data dan dokumen", aduan: "Pengaduan" } as const;
type Bagian = keyof typeof BAGIAN;
const kirim = kirimHr("/api/saya");

export default function Saya({ akun, terimaAduan, awal, kode = "" }: { akun: string; terimaAduan: boolean; awal: string; kode?: string }) {
    // Halaman yang dibiarkan terbuka semalaman dimuat ulang saat harinya berganti; absen masuk tidak tertahan catatan kemarin walau belum ada sinyal.
    const [hariPonsel, setHariPonsel] = useState(hariIniWita), [load, ulang] = useLoad(useCallback(() => baca("/api/saya", (j) => ({ ...j, dimuat: hariPonsel }) as unknown as Semua & { dimuat: string }, "Data Anda gagal dimuat."), [hariPonsel]), { pertahankan: true }), d = load.data, s = d?.karyawan ? d as IsiSaya : null, hariIni = d?.dimuat === hariPonsel ? d.hariIni : hariPonsel;
    // Sinyal yang macet tidak menjawab sama sekali: sesudah 5 detik absen ditawarkan tanpa menunggu datanya.
    const [lama, setLama] = useState(false); useEffect(() => { const t = setTimeout(() => setLama(true), 5_000); return () => clearTimeout(t); }, []);
    const [pilih, setPilih] = useState(awal === "insentif" ? "penghasilan" : awal), [teks, setTeks] = useState(""), [ajuan, setAjuan] = useState<JenisAjuan | "" | null>(null), [lanjut, setLanjut] = useState<(() => void) | null>(null), [materi, setMateri] = useState(""), [label, setLabel] = useState(kode);
    const terisi = useRef(false), jaga = useMemo<Jaga>(() => ({ isian: (x) => { terisi.current = x; }, tanya: (f) => { if (terisi.current) setLanjut(() => f); else f(); } }), []);
    useEffect(() => { siapkanLuring(["/saya"]); }, []);
    useEffect(() => {
        const cek = () => setHariPonsel(hariIniWita()), t = setInterval(cek, 60_000);
        window.addEventListener("focus", cek); document.addEventListener("visibilitychange", cek);
        return () => { clearInterval(t); window.removeEventListener("focus", cek); document.removeEventListener("visibilitychange", cek); };
    }, []);
    const isi: Partial<Record<Bagian, number>> = { ...(s ? { hadir: 0, ajuan: 0, barang: d?.barang ?? 0, ruang: d?.ruang ?? 0, ...(s.tim.length || s.menunggu.length || s.tunggu.nilaiTim ? { tim: s.menunggu.length + s.tunggu.nilaiTim } : {}) } : {}), ...(d?.pekerjaan.length ? { tugas: d.pekerjaan.reduce((n, r) => n + r.butir.filter((b) => !b.hasil).length, 0) } : {}), ...(s ? { kinerja: s.tunggu.nilai, belajar: s.tunggu.materi, penghasilan: 0, data: 0, aduan: 0 } : { ...(terimaAduan ? { aduan: 0 } : {}), ...(d && (d.barang || awal === "barang") ? { barang: d.barang ?? 0 } : {}) }) };
    const daftar = (Object.keys(BAGIAN) as Bagian[]).filter((b) => b in isi), kini = daftar.includes(pilih as Bagian) ? pilih as Bagian : daftar[0], nama = (b: Bagian) => `${BAGIAN[b]}${isi[b] ? ` (${isi[b]})` : ""}`;
    const pindah = (b: string, materiId = "") => jaga.tanya(() => { setPilih(b); setMateri(materiId); setLabel(""); setTeks(""); window.history.replaceState(null, "", `/saya?bagian=${b}`); }), selesai = (x: string) => { setAjuan(null); setTeks(x); ulang(); };
    return (
        <div className="fi-page" style={{ maxWidth: 960 }}>
            <header className="fi-page-head"><div className="fi-page-bar"><h1>Halaman Saya</h1></div>{s && <p>{[s.karyawan!.nama, s.karyawan!.jabatan].filter(Boolean).join(", ")}</p>}</header>
            {akun && (s?.karyawan!.bekerja || (!d && (lama || load.status === "galat"))) && <Absen akun={akun} hariIni={hariIni} hari={s?.hari.find((h) => h.tanggal === hariIni)} onJadi={ulang} />}
            <Tunggu load={load} ulang={ulang} label="Data Anda" />
            {d && !d.karyawan && <MessageStrip tone="info" title="Akun ini belum dihubungkan ke data karyawan.">Hubungi HRD supaya absen, pengajuan, dan dokumen Anda bisa dibuka di sini.</MessageStrip>}
            {s && !s.karyawan!.bekerja && <MessageStrip tone="info" title={s.karyawan!.akanMulai ? `Masa kerja Anda mulai ${tanggalWita(s.karyawan!.akanMulai)}.` : "Masa kerja Anda tercatat sudah berakhir."}>{s.karyawan!.akanMulai ? "Absen dan pengajuan terbuka pada tanggal itu." : "Dokumen, surat, dan catatan lama tetap bisa dibuka."}</MessageStrip>}
            {d && d.rapat > 0 && <MessageStrip tone="warn" title={`${d.rapat} hal dari rapat menunggu Anda.`}><Link href="/rapat?bagian=tugas">Buka tugas rapat</Link></MessageStrip>}
            {d && d.aturan > 0 && <MessageStrip tone="warn" title={`${d.aturan} tugas dari aturan usaha menunggu Anda.`}><Link href="/aturan">Buka tugasnya</Link></MessageStrip>}
            {d && d.alur > 0 && <MessageStrip tone="warn" title={`${d.alur} langkah pekerjaan menunggu Anda${d.alurLewat ? `, ${d.alurLewat} sudah lewat batas waktunya` : ""}.`}><Link href="/alur">Buka pekerjaannya</Link></MessageStrip>}
            {d && d.perbaikan > 0 && <MessageStrip tone="info" title={`${d.perbaikan} usulan perbaikan Anda kerjakan.`}><Link href="/perbaikan?bagian=jalan">Buka usulannya</Link></MessageStrip>}
            {d && d.tanya > 0 && <MessageStrip tone="warn" title={`${d.tanya} pertanyaan tentang pengajuan Anda belum dijawab.`}><Link href="/persetujuan?bagian=tanya">Jawab pertanyaannya</Link></MessageStrip>}
            {daftar.length > 1 && <div>
                <div className="md:hidden"><FormField label="Bagian">{(a) => <select {...a} className="fi-input" value={kini} onChange={(e) => pindah(e.target.value)}>{daftar.map((b) => <option key={b} value={b}>{nama(b)}</option>)}</select>}</FormField></div>
                <div className="hidden md:block"><div className="fi-segs" role="group" aria-label="Bagian">{daftar.map((b) => <button key={b} type="button" aria-pressed={kini === b} onClick={() => pindah(b)}>{nama(b)}</button>)}</div></div>
            </div>}
            {teks && <MessageStrip tone="pos" onClose={() => setTeks("")}>{teks}</MessageStrip>}
            {s && kini === "hadir" && <Kehadiran d={s} />}
            {s && kini === "ajuan" && <Ajuan d={s} jaga={jaga} onBuat={() => setAjuan("")} onSelesai={selesai} />}
            {d && kini === "barang" && <Barang kode={label} jaga={jaga} kirim={kirim} onSelesai={selesai} onTutupKode={() => jaga.tanya(() => { setLabel(""); window.history.replaceState(null, "", "/saya?bagian=barang"); })} />}
            {s && kini === "ruang" && <Ruang jaga={jaga} kirim={kirim} onSelesai={selesai} />}
            {s && kini === "tim" && <Tim d={s} jaga={jaga} onSelesai={selesai} />}
            {d && kini === "tugas" && <Pekerjaan rows={d.pekerjaan} hariIni={d.hariIni} jaga={jaga} onSelesai={selesai} />}
            {s && kini === "kinerja" && <Kinerja jaga={jaga} kirim={kirim} onSelesai={selesai} onBelajar={(id) => pindah("belajar", id)} />}
            {s && kini === "belajar" && <Belajar awal={materi} jaga={jaga} kirim={kirim} onSelesai={selesai} />}
            {s && kini === "data" && <Data d={s} onAjukan={setAjuan} />}
            {s && kini === "penghasilan" && <Penghasilan lama={s.insentif} jaga={jaga} kirim={kirim} onSelesai={setTeks} />}
            {d && kini === "aduan" && <Aduan milik={s?.aduan} penerima={s?.penerima ?? []} terima={terimaAduan} jaga={jaga} kirim={kirim} onSelesai={selesai} />}
            {s && ajuan !== null && <FormAjuan jenisAwal={ajuan} hariIni={s.hariIni} rekan={s.rekan} lama={{ noHp: s.karyawan!.noHp, pribadi: s.pribadi }} jaga={jaga} kirim={kirim} onTutup={() => setAjuan(null)} onJadi={selesai} />}
            <ConfirmDialog open={lanjut !== null} onClose={() => setLanjut(null)} title="Tinggalkan isian ini?" description="Yang sudah diisi belum disimpan dan akan hilang." confirmLabel="Tinggalkan" cancelLabel="Lanjut mengisi" tone="negative" onConfirm={() => { setLanjut(null); lanjut?.(); }} />
        </div>
    );
}
function Kehadiran({ d }: { d: IsiSaya }) {
    const b = d.bulanIni, [semua, setSemua] = useState(false), rows = semua ? d.hari : d.hari.slice(0, 7);
    return (
        <Section title="Kehadiran bulan ini">
            <div className="fi-sect-in"><KeyValues items={[["Hadir", `${b.hadir} hari`], ...(b.telat ? [["Terlambat", `${b.telat} kali, ${b.menitTelat} menit`] as [string, string]] : []), ["Cuti, izin, dan sakit", `${b.cuti + b.izin + b.sakit} hari`], ["Belum ada catatan", `${b.belum} hari`]]} /></div>
            <ul style={POLOS} aria-label="Kehadiran per hari">{rows.map((h) => <Baris key={h.tanggal} judul={hariTanggal(h.tanggal)} ket={jamHadir(h) || undefined} lencana={<LencanaHari h={h} />} />)}</ul>
            {d.hari.length > 7 && <span className="fi-btnrow fi-btnrow--teks" style={{ padding: "8px 18px" }}><Button variant="tertiary" onClick={() => setSemua(!semua)}>{semua ? "Tampilkan 7 hari saja" : `Tampilkan ${d.hari.length} hari`}</Button></span>}
        </Section>
    );
}
function Ajuan({ d, jaga, onBuat, onSelesai }: { d: IsiSaya; jaga: Jaga; onBuat: () => void; onSelesai: (t: string) => void }) {
    const c = d.saldo, tombol = d.karyawan!.bekerja ? <Button variant="primary" onClick={onBuat}>Buat pengajuan</Button> : undefined;
    return (
        <div className="grid gap-4">
            <Section title={`Sisa cuti ${c?.tahun ?? d.hariIni.slice(0, 4)}`} subtitle={c ? undefined : "Belum bisa dihitung"} actions={d.ajuan.length ? tombol : undefined}>
                <div className="fi-sect-in">{!c ? <Catatan>HRD belum mengisi jatah cuti tahunan atau tanggal mulai bekerja Anda.</Catatan> : <><KeyValues items={[["Jatah", `${c.jatah + c.ubahan} hari`], ["Terpakai", `${c.terpakai} hari`], ["Menunggu persetujuan", `${c.menunggu} hari`], ["Sisa", <b key="s">{c.sisa} hari</b>]]} />{c.mulai > d.hariIni && <Catatan>Anda mulai berhak cuti pada {tanggalWita(c.mulai)}.</Catatan>}</>}</div>
            </Section>
            <Section title="Pengajuan saya">{!d.ajuan.length ? <EmptyState title="Belum ada pengajuan" message="Cuti, izin, sakit, lembur, perubahan data, dan permintaan surat diajukan dari sini." action={tombol} /> : <DaftarAjuan bernama={false} rows={d.ajuan} pihak={() => ({ pemohon: true, atasan: false, hrd: false })} hariIni={d.hariIni} jaga={jaga} kirim={kirim} onSelesai={onSelesai} />}</Section>
        </div>
    );
}
const TIM = [["hadir", "Pengajuan dan kehadiran"], ["nilai", "Penilaian"], ["kemampuan", "Kemampuan"]] as const;
function Tim({ d, jaga, onSelesai }: { d: IsiSaya; jaga: Jaga; onSelesai: (t: string) => void }) {
    const [lihat, setLihat] = useState<(typeof TIM)[number][0]>("hadir"), pilih = <div className="fi-segs" role="group" aria-label="Tentang tim" style={{ justifySelf: "start" }}>{TIM.map(([k, n]) => <button key={k} type="button" aria-pressed={lihat === k} onClick={() => jaga.tanya(() => setLihat(k))}>{n}{k === "nilai" && d.tunggu.nilaiTim ? ` (${d.tunggu.nilaiTim})` : ""}</button>)}</div>;
    if (lihat !== "hadir") return <div className="grid gap-4">{pilih}<TimKinerja key={lihat} lihat={lihat} jaga={jaga} onSelesai={onSelesai} /></div>;
    return (
        <div className="grid gap-4">
            {pilih}
            <Section title="Menunggu keputusan Anda" subtitle={d.menunggu.length ? `${d.menunggu.length} pengajuan` : undefined}>{!d.menunggu.length ? <EmptyState title="Tidak ada pengajuan yang menunggu" message="Pengajuan anggota tim yang perlu Anda putuskan tampil di sini." /> : <DaftarAjuan rows={d.menunggu} pihak={() => ({ pemohon: false, atasan: true, hrd: false })} dampak={d.dampak} hariIni={d.hariIni} jaga={jaga} kirim={kirim} onSelesai={onSelesai} />}</Section>
            <Section title="Tim hari ini" subtitle={tanggalWita(d.hariIni)}>{!d.tim.length ? <EmptyState title="Belum ada anggota tim" message="HRD mengaturnya di susunan karyawan." /> : <ul style={POLOS}>{d.tim.map((t) => <Baris key={t.id} judul={t.nama} ket={[t.jabatan, jamHadir(t)].filter(Boolean).join(". ")} lencana={<LencanaHari h={t} />} />)}</ul>}</Section>
        </div>
    );
}
type Butir = Rangkaian["butir"][number];
function Pekerjaan({ rows, hariIni, jaga, onSelesai }: { rows: Rangkaian[]; hariIni: string; jaga: Jaga; onSelesai: (t: string) => void }) {
    const [di, setDi] = useState<{ b: Butir; r: Rangkaian; hasil: "selesai" | "tidak_perlu" } | null>(null), [catatan, setCatatan] = useState(""), buka = (r: Rangkaian, b: Butir, hasil: "selesai" | "tidak_perlu") => { setCatatan(""); setDi({ r, b, hasil }); }, perlu = di?.hasil === "tidak_perlu";
    return (
        <>
            {rows.map((r) => (
                <Section key={r.id} title={r.nama} subtitle={`${JENIS_RANGKAIAN[r.jenis]}, ${tanggalWita(r.tanggal)}${r.tanggal < hariIni ? ", sudah lewat" : ""}`}>
                    <ul style={POLOS}>{r.butir.map((b) => <Baris key={b.id} judul={b.isi} ket={b.bagian} lencana={b.hasil ? <StatusBadge tone="pos">{b.hasil === "selesai" ? "Selesai" : "Tidak perlu"}</StatusBadge> : undefined}>{b.hasil ? b.catatan && <Catatan>{b.catatan}</Catatan> : <span className="fi-btnrow fi-btnrow--teks"><Button aria-label={`Selesai: ${b.isi}`} onClick={() => buka(r, b, "selesai")}>Sudah selesai</Button><Button variant="tertiary" aria-label={`Tidak perlu: ${b.isi}`} onClick={() => buka(r, b, "tidak_perlu")}>Tidak perlu</Button></span>}</Baris>)}</ul>
                </Section>))}
            {di && <DialogIsian jaga={jaga} terisi={catatan !== ""} open onClose={() => setDi(null)} title={perlu ? "Tidak perlu dikerjakan?" : "Tandai selesai?"} description={`${di.b.isi} untuk ${di.r.nama}.`} cancelLabel="Kembali" confirmLabel={perlu ? "Tandai tidak perlu" : "Tandai selesai"} confirmDisabled={perlu && !catatan.trim() ? "Tulis kenapa tidak perlu" : undefined} onConfirm={async () => { await kirim("butir", { id: di.b.id, hasil: di.hasil, catatan }); setDi(null); onSelesai("Pekerjaan sudah ditandai."); }}><IsianPanjang label={perlu ? "Kenapa tidak perlu" : "Catatan"} required={perlu} maks={300} nilai={catatan} onUbah={setCatatan} /></DialogIsian>}
        </>
    );
}
function Data({ d, onAjukan }: { d: IsiSaya; onAjukan: (j: JenisAjuan) => void }) {
    const k = d.karyawan!, p = (Object.keys(PRIBADI) as Pribadi[]).map((x) => [PRIBADI[x], (x === "lahir_tanggal" && d.pribadi[x] ? tanggalWita(d.pribadi[x]) : d.pribadi[x]) || "Belum diisi"] as [string, string]);
    return (
        <div className="grid gap-4">
            <Section title="Pekerjaan saya"><div className="fi-sect-in"><KeyValues align="start" items={[["Nomor karyawan", k.nomor], ["Jabatan", k.jabatan || "Belum diisi"], ["Bagian", k.bagian || "Belum diisi"], ["Divisi", k.divisi.join(", ") || "Belum diisi"], ["Atasan", k.atasan || "Belum diisi"], ["Status kerja", k.ikatan ? IKATAN[k.ikatan] : "Belum diisi"], ["Bekerja sejak", k.awal ? tanggalWita(k.awal) : "Belum diisi"]]} /></div></Section>
            <Section title="Data pribadi" subtitle="Hanya terbaca Anda dan petugas HRD yang diberi izin" actions={k.bekerja ? <Button onClick={() => onAjukan("data")}>Ajukan perubahan</Button> : undefined}><div className="fi-sect-in"><KeyValues align="start" items={[["Nomor ponsel", k.noHp || "Belum diisi"], ...p]} /></div></Section>
            <Section title="Dokumen saya">{!d.berkas.length ? <EmptyState title="Belum ada dokumen" message="Kontrak dan dokumen lain yang disimpan HRD tampil di sini." /> : <ul style={POLOS}>{d.berkas.map((b) => <Baris key={b.id} judul={b.judul} ket={`${JENIS_BERKAS[b.jenis]}${b.berlakuSampai ? `, berlaku sampai ${tanggalWita(b.berlakuSampai)}` : ""}`}>{b.ada && <span className="fi-btnrow fi-btnrow--teks"><a className="fi-btn fi-btn--tertiary" aria-label={`Buka ${b.judul}`} href={`/api/karyawan/berkas/${b.id}`} target="_blank" rel="noreferrer">Buka</a></span>}</Baris>)}</ul>}</Section>
            <Section title="Surat saya" actions={k.bekerja ? <Button onClick={() => onAjukan("surat")}>Minta surat</Button> : undefined}>{!d.surat.length ? <EmptyState title="Belum ada surat" message="Surat yang sudah diterbitkan HRD bisa diunduh di sini." /> : <ul style={POLOS}>{d.surat.map((x) => <Baris key={x.id} judul={x.judul} ket={`${x.nomor}, ${tanggalWita(x.tanggal)}`}><span className="fi-btnrow fi-btnrow--teks"><a className="fi-btn fi-btn--tertiary" aria-label={`Buka ${x.judul}`} href={`/api/karyawan/surat/${x.id}`} target="_blank" rel="noreferrer">Buka PDF</a></span></Baris>)}</ul>}</Section>
        </div>
    );
}
