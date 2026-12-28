/*
 * Tujuan: Manajemen, bagian Ringkasan (owner Q267, Q270, Q333-Q336, Q339): untung bulan ini dan penyebab perubahannya, posisi hari ini, satu baris per divisi yang diurutkan menurut rupiahnya, stok kosong, dan yang menunggu keputusan. Susunannya bisa diatur tiap orang;
 *   divisi yang perlu ditangani dan yang menunggu keputusan selalu tampil.
 * Caller: ./Manajemen. Dependensi: GET /api/manajemen?bagian=ringkas, /api/manajemen/unduh, ./bersama. Main Functions: Ringkasan (default), Susunan. Side Effects: HTTP, localStorage (susunan).
 */
"use client";

import { useEffect, useState, type ReactNode } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, DaftarNilai, ListItem, ResponsiveTable, Section, StatusBadge, type BarisNilai, type Tone } from "@/components/fiori/core";
import { ConfirmDialog } from "@/components/fiori/interactive";
import { KONDISI, sebabRingkas, sebabUtama, type Kondisi } from "@/lib/manajemen/aturan";
import type { BarisDivisi, IsiRingkas } from "@/lib/manajemen/lihat";
import { tanggalWita } from "@/lib/tampil";
import { BatangSebab, SampaiKapan, TanyaAi, angka, bandingkan, bulanTeks, useManajemen, useSamar, type Dasar, type Hak } from "./bersama";

export const NADA: Record<Kondisi, Tone> = { baik: "pos", lihat: "warn", tangani: "neg", kurang: "neu" };
export const TandaKondisi = ({ d }: { d: Pick<BarisDivisi, "kondisi" | "ditangani"> }) => <span className="inline-flex flex-wrap gap-1.5"><StatusBadge tone={NADA[d.kondisi]}>{KONDISI[d.kondisi]}</StatusBadge>{d.ditangani.length > 0 && <StatusBadge tone="info">Sedang dikerjakan</StatusBadge>}</span>;
/** Bagian yang boleh dipindah atau disembunyikan. "Divisi" dan "Menunggu keputusan" hanya bisa dipindah (Q335). */
const ISI = { posisi: "Posisi hari ini", sebab: "Yang mengubah untung sesudah biaya bulan ini", divisi: "Kondisi tiap divisi", tunggu: "Menunggu keputusan", stok: "Penjualan yang hilang karena stok kosong" } as const;
type Isi = keyof typeof ISI;
type Susun = { urut: Isi[]; tutup: Isi[] };
const WAJIB: readonly Isi[] = ["divisi", "tunggu"], BAWAAN: Susun = { urut: Object.keys(ISI) as Isi[], tutup: [] };
function rapikan(v: unknown): Susun {
    const o = (v ?? {}) as Partial<Susun>, sah = (x: unknown) => (Array.isArray(x) ? [...new Set(x.filter((k): k is Isi => typeof k === "string" && Object.hasOwn(ISI, k)))] : []), urut = sah(o.urut);
    return { urut: [...urut, ...BAWAAN.urut.filter((k) => !urut.includes(k))], tutup: sah(o.tutup).filter((k) => !WAJIB.includes(k)) };
}
export default function Ringkasan({ buka }: Dasar) {
    const [load, ulang] = useManajemen<IsiRingkas & { hak: Hak; hariIni: string }>({ bagian: "ringkas" }), d = load.data, { uang, bagian, samar, teks, ubah } = useSamar(), id = d?.hak.id, [susun, setSusun] = useState<Susun>(BAWAAN), [atur, setAtur] = useState(false), kunci = `manajemen:susunan:${id}`;
    useEffect(() => { if (!id) return; const t = setTimeout(() => { try { setSusun(rapikan(JSON.parse(localStorage.getItem(kunci) ?? "null"))); } catch { /* susunan yang rusak diganti susunan bawaan */ } }, 0); return () => clearTimeout(t); }, [id, kunci]);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Ringkasan" />;
    const b = d.bulan, r = d.ramal, perkiraan = r?.koreksi?.nilai ?? r?.nilai ?? null, sebab = sebabRingkas(b?.sebab ?? []), utama = b?.dulu ? sebabUtama(b.sebab ?? [], b.kini.untung - b.dulu.untung) : undefined, turun = b?.dulu ? b.kini.untung < b.dulu.untung : false, tunggu = d.tunggu.anggaran + d.tunggu.ajuan + d.lewat.length;
    const posisi: BarisNilai[] = [
        { key: "kemarin", nama: `Penjualan ${tanggalWita(d.kemarin.tanggal)}, sesudah retur`, ket: d.kemarin.terbaca ? `${angka(d.kemarin.faktur)} faktur, untung kotor ${uang(d.kemarin.untung)}` : "Tidak ada penjualan, atau belum terbaca", nilai: d.kemarin.terbaca ? uang(d.kemarin.bersih) : "-" },
        { key: "bulan", nama: `Penjualan ${b ? bulanTeks(b.periode) : "bulan ini"}, sesudah retur`, ket: b?.dulu ? `${bandingkan(b.kini.bersih, b.dulu.bersih)} dari bulan lalu pada hari kerja yang sama` : "Belum ada pembanding", nilai: uang(b?.kini.bersih) },
        { key: "ramal", nama: `Perkiraan penjualan ${r ? bulanTeks(r.bulan) : "bulan ini"}, sebelum retur`, ket: r ? `${r.koreksi ? `Dikoreksi ${r.koreksi.oleh}. Hitungannya ${uang(r.nilai)}` : `Antara ${uang(r.rendah)} dan ${uang(r.tinggi)}`}${r.target ? `. Target ${uang(r.target)}${r.tanpaTarget ? `, ${angka(r.tanpaTarget)} divisi belum punya target` : ""}` : ""}` : "Riwayat penjualannya belum cukup", nilai: uang(perkiraan) },
        { key: "kas", nama: "Kas yang bisa dipakai", ket: !d.kas ? "Belum terbaca" : d.kas.tersedia === null ? `Saldo ${d.kas.belum.length} akun belum dikonfirmasi` : d.kas.minimum !== null ? `Batas paling sedikit ${uang(d.kas.minimum)}` : "Batas paling sedikit belum ditetapkan", nilai: d.kas?.tersedia == null ? "Belum diketahui" : uang(d.kas.tersedia), nada: d.kas?.tersedia != null && d.kas.minimum !== null && d.kas.tersedia < d.kas.minimum ? "neg" : undefined }];
    const isi: Record<Isi, ReactNode> = {
        posisi: <Section title={ISI.posisi} actions={<Button variant="tertiary" onClick={() => buka({ bagian: "perkiraan" })}>Buka perkiraan</Button>}><div className="fi-sect-in"><DaftarNilai label={ISI.posisi} items={posisi} /></div></Section>,
        sebab: b?.sebab ? <Section title={ISI.sebab} subtitle="Dibanding bulan lalu pada hari kerja yang sama" actions={<Button variant="tertiary" onClick={() => buka({ bagian: "laba" })}>Buka laba</Button>}><div className="fi-sect-in">{sebab.length ? <BatangSebab label={ISI.sebab} rows={sebab.map((s) => ({ ...s, ket: s.isi.length ? `Paling berpengaruh: ${s.isi.slice(0, 2).map((x) => `${x.nama} ${ubah(x.nilai)}`).join(", ")}` : undefined }))} /> : <p style={{ margin: 0 }}>Untungnya sama dengan bulan lalu.</p>}</div></Section> : null,
        divisi: <Section title={ISI.divisi} subtitle={`28 hari terakhir dibanding 28 hari sebelumnya.${d.batasAda ? "" : " Batas untung belum ditetapkan, jadi untung yang tipis belum ditandai."}`} actions={<TanyaAi tanya="Divisi mana yang untungnya paling perlu diperhatikan, dan apa penyebabnya?" />}>
            <ResponsiveTable title="Divisi" count={d.divisi.length} rows={d.divisi} rowKey={(x) => x.divisi} empty={{ title: "Belum ada angka", message: "Angkanya muncul sesudah jurnal 28 hari terakhir dibaca." }}
                rincian={{ nama: (x) => x.divisi, isi: (x) => <div className="grid gap-3" style={{ padding: "4px 0" }}>{x.masalah.length ? <DaftarNilai label={`Masalah ${x.divisi}`} items={x.masalah.map((m) => ({ key: m.jenis, nama: teks(m.teks), nilai: uang(m.rupiah), ketNilai: m.jenis === "rugi" ? "Perkiraan" : undefined }))} /> : <p style={{ margin: 0 }}>Tidak ada yang melewati batas.</p>}{x.ditangani.length > 0 && <p className="fi-small" style={{ margin: 0 }}>Sedang dikerjakan: {teks(x.ditangani.join("; "))}</p>}<span className="fi-btnrow">{(x.kini.bersih !== 0 || x.kini.untung !== 0) && <Button variant="tertiary" onClick={() => buka({ bagian: "laba", periode: "28", tingkat: "divisi", cari: x.divisi })}>Buka rincian laba</Button>}{d.hak.setuju && <Button variant="tertiary" onClick={() => buka({ bagian: "keputusan" })}>Catat keputusan</Button>}</span></div> }}
                columns={[{ key: "divisi", header: "Divisi", cell: (x) => <b>{x.divisi}</b> }, { key: "kondisi", header: "Kondisi", cell: (x) => <TandaKondisi d={x} /> }, { key: "masalah", header: "Yang paling merugikan", cell: (x) => (x.masalah[0] ? teks(x.masalah[0].teks) : "-") }, { key: "untung", header: "Untung kotor", align: "end", cell: (x) => <>{uang(x.kini.untung)}<br /><span className="fi-small fi-muted">{bandingkan(x.kini.untung, x.dulu.untung)}</span></> }, { key: "margin", header: "Dari penjualan", align: "end", secondary: true, cell: (x) => bagian(x.kini.margin) }]}
                mobileItem={(x) => <ListItem nama={x.divisi} amount={uang(x.kini.untung)} badge={<TandaKondisi d={x} />} title={x.masalah[0] ? teks(x.masalah[0].teks) : `${bandingkan(x.kini.untung, x.dulu.untung)} dari 28 hari sebelumnya`} meta={`Untung kotor, ${bagian(x.kini.margin)} dari penjualan`} />} /></Section>,
        tunggu: <Section title={ISI.tunggu} subtitle={tunggu ? undefined : "Tidak ada yang menunggu"}>{tunggu > 0 && <ul style={POLOS}>
            {d.tunggu.anggaran > 0 && <li><ListItem nama={`${angka(d.tunggu.anggaran)} usulan anggaran`} title="Menunggu disetujui atau ditolak" onClick={() => buka({ bagian: "anggaran" })} /></li>}
            {d.tunggu.ajuan > 0 && <li><ListItem nama={`${angka(d.tunggu.ajuan)} pengajuan pemakaian anggaran`} title="Menunggu disetujui atau ditolak" onClick={() => buka({ bagian: "anggaran" })} /></li>}
            {d.lewat.map((k) => <li key={k.id}><ListItem nama={teks(k.masalah)} title={`Waktunya dievaluasi sejak ${tanggalWita(k.evaluasi)}`} onClick={() => buka({ bagian: "keputusan" })} /></li>)}
        </ul>}</Section>,
        stok: <Section title={ISI.stok}><div className="fi-sect-in"><p style={{ margin: 0 }}>{d.hilang.nilai > 0 ? <>Sekitar <b>{uang(d.hilang.nilai)}</b> dalam 30 hari terakhir. {angka(d.hilang.barang)} barang masih kosong sekarang{d.hilang.teratas.length ? `, yang terbesar ${d.hilang.teratas.join(", ")}` : ""}.</> : "Belum ada penjualan yang diperkirakan hilang."}</p>{d.hilang.nilai > 0 && <p className="fi-small fi-muted" style={{ margin: 0 }}>Perkiraan dari penjualan biasanya selama barang itu kosong. Penjualan yang tercatat memang tidak memuat yang ini.</p>}</div></Section>,
    };
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Ringkasan" />
            <SampaiKapan k={d.kepala} />
            {b && <section aria-label="Untung bulan ini" className="grid gap-1.5" style={{ padding: "4px 0 6px" }}>
                <span className="fi-muted">Untung kotor {bulanTeks(b.periode)}, sampai {tanggalWita(b.sampai)}</span>
                <span className="fi-tnum" style={{ fontSize: "clamp(1.75rem, 1.2rem + 2.2vw, 2.5rem)", fontWeight: 700, letterSpacing: "-0.03em", lineHeight: 1.15 }}>{uang(b.kini.untung)}</span>
                <span>{b.dulu ? <>{bandingkan(b.kini.untung, b.dulu.untung)} dari bulan lalu pada hari kerja yang sama.{utama && ` Penyebab terbesar: ${utama.nama.toLowerCase()} (${ubah(utama.nilai)}).`}</> : "Belum ada bulan pembandingnya."}</span>
                <span className="fi-small fi-muted">Sesudah biaya yang tercatat di Accurate: {uang(b.kini.akhir)}. Gaji, sewa, dan penyusutan hampir tidak dicatat di sana, jadi ini bukan laba bersih.</span>
                <span className="fi-btnrow" style={{ marginLeft: "calc(-1 * var(--ctl-px))" }}><TanyaAi tanya={`Kenapa untung kotor bulan ini ${turun ? "turun" : "berubah"} dibanding bulan lalu?`} /></span>
            </section>}
            {susun.urut.filter((k) => !susun.tutup.includes(k) && isi[k]).map((k) => <div key={k}>{isi[k]}</div>)}
            <div data-tanpa-cetak><Section title="Bawa ke rapat" subtitle={samar ? "Angka di PowerPoint ikut disamarkan" : undefined}><div className="fi-sect-in"><div className="fi-btnrow">
                <a className="fi-btn fi-btn--secondary" href={`/api/manajemen/unduh?jenis=pptx${samar ? "&samar=1" : ""}`} download>Unduh PowerPoint</a>
                {samar ? <Button disabled disabledReason="Tampilkan angkanya dulu. Isi Excel selalu lengkap.">Unduh Excel</Button> : <a className="fi-btn fi-btn--secondary" href="/api/manajemen/unduh?jenis=xlsx" download>Unduh Excel</a>}
                <Button onClick={() => window.print()}>Cetak atau simpan PDF</Button><Button variant="tertiary" onClick={() => setAtur(true)}>Atur susunan</Button></div></div></Section></div>
            {atur && <Susunan awal={susun} onTutup={() => setAtur(false)} onSimpan={(s) => { setSusun(s); try { localStorage.setItem(kunci, JSON.stringify(s)); } catch { /* penyimpanan perangkat ditutup */ } setAtur(false); }} />}
        </div>
    );
}
function Susunan({ awal, onTutup, onSimpan }: { awal: Susun; onTutup: () => void; onSimpan: (s: Susun) => void }) {
    const [s, setS] = useState(awal), geser = (i: number, n: number) => { const u = [...s.urut]; [u[i], u[i + n]] = [u[i + n], u[i]]; setS({ ...s, urut: u }); };
    return (
        <ConfirmDialog open onClose={onTutup} title="Atur susunan ringkasan" description="Hanya berubah di perangkat ini." confirmLabel="Simpan susunan" onConfirm={() => onSimpan(s)}>
            <ul style={POLOS}>{s.urut.map((k, i) => <li key={k} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "4px 12px", borderTop: i ? "1px solid var(--line)" : undefined, padding: "6px 0" }}>
                <label className="fi-check" style={{ minHeight: 44, display: "inline-flex", alignItems: "center", gap: 10, flex: "1 1 200px" }}><input type="checkbox" checked={!s.tutup.includes(k)} disabled={WAJIB.includes(k)} onChange={(e) => setS({ ...s, tutup: e.target.checked ? s.tutup.filter((x) => x !== k) : [...s.tutup, k] })} /><span>{ISI[k]}{WAJIB.includes(k) && <span className="fi-small fi-muted"> selalu tampil</span>}</span></label>
                <span className="fi-btnrow"><Button variant="tertiary" disabled={i === 0} aria-label={`Naikkan ${ISI[k]}`} onClick={() => geser(i, -1)}>Naik</Button><Button variant="tertiary" disabled={i === s.urut.length - 1} aria-label={`Turunkan ${ISI[k]}`} onClick={() => geser(i, 1)}>Turun</Button></span></li>)}</ul>
            <Button variant="tertiary" onClick={() => setS(BAWAAN)}>Kembali ke susunan semula</Button>
        </ConfirmDialog>
    );
}
