/*
 * Tujuan: Satu gajian (owner Q372, Q374-Q376, Q380): yang menahan semuanya, yang perlu dilihat per orang, langkahnya sampai terbayar, dan perbandingannya dengan hitungan perusahaan. Orang yang tertahan tidak menghentikan yang lain.
 * Caller: ./Gaji. Dependensi: GET ?bagian=isi, POST hitung /api/gaji, ./Langkah, ./Banding, ./Unggah, ./Gajian FormPeriode. Main Functions: Periode (default). Side Effects: HTTP; unduhan bernominal dicatat server.
 */
"use client";

import { useState } from "react";
import { POLOS, pesan } from "@/app/(dashboard)/gudang/bersama";
import { Pilih } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { angka, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge, type Tone } from "@/components/fiori/core";
import { FilterBar, FormField } from "@/components/fiori/interactive";
import { MASALAH, MENAHAN, STATUS_GAJI, TERKUNCI, tertahan, type StatusGaji } from "@/lib/gaji/aturan";
import type { isiPeriode } from "@/lib/gaji/lihat";
import { tanggalWita } from "@/lib/tampil";
import Banding from "./Banding";
import { FormPeriode } from "./Gajian";
import TombolLangkah, { siapLangkah } from "./Langkah";
import FormUnggah from "./Unggah";
import { LencanaGaji, tindak, useGaji, type Dasar, type Umum } from "./bersama";

type Isi = NonNullable<Awaited<ReturnType<typeof isiPeriode>>> & Umum;
type Satu = Isi["rows"][number];
const KEADAAN = { usang: "Berubah sejak dihitung", tahan: "Tertahan", jelas: "Perlu penjelasan", ...STATUS_GAJI, draf: "Siap diperiksa", diperiksa: "Menunggu disahkan" } as const;
type Keadaan = keyof typeof KEADAAN;
const keadaan = (r: Satu): Keadaan => (TERKUNCI.includes(r.status) ? r.status : r.usang ? "usang" : r.tahan || tertahan(r.masalah) ? "tahan" : r.masalah.length && !r.penjelasan ? "jelas" : r.status);
const NADA: Partial<Record<Keadaan, Tone>> = { usang: "warn", tahan: "neg", jelas: "warn", draf: "neu", diperiksa: "info" };
const lencana = (r: Satu) => { const k = keadaan(r); return k in NADA ? <StatusBadge tone={NADA[k]!}>{KEADAAN[k]}</StatusBadge> : <LencanaGaji status={k as StatusGaji} />; };
/** Yang paling perlu diketahui lebih dulu: alasan ditahan orang, lalu yang menahan otomatis, lalu yang cukup dijelaskan. */
const sebab = (r: Satu) => (r.tahan ? `Ditahan: ${r.tahan}` : [...r.masalah].sort((a, b) => Number(MENAHAN.includes(b.jenis)) - Number(MENAHAN.includes(a.jenis))).map((m) => MASALAH[m.jenis]).join(", "));
export default function Periode({ id, kabar, jaga, buka }: Dasar & { id: string }) {
    const [load, ulang] = useGaji<Isi>({ bagian: "isi", id }), d = load.data, [cari, setCari] = useState(""), [pilihKeadaan, setKeadaan] = useState<Keadaan | "">(""), [bagian, setBagian] = useState(""), [pilih, setPilih] = useState<ReadonlySet<string>>(new Set()), [di, setDi] = useState<"tanggal" | "unggah" | null>(null), [sibuk, setSibuk] = useState(false), [ke, setKe] = useState(0), [gagal, setGagal] = useState("");
    const q = cari.trim().toUpperCase(), semua = (d?.rows ?? []).filter((r) => !r.kosong), rows = semua.filter((r) => (!pilihKeadaan || keadaan(r) === pilihKeadaan) && (!bagian || r.bagian === bagian) && (!q || [r.nama, r.nomor, r.jabatan].some((x) => x.toUpperCase().includes(q)))), { tampil, lagi } = useSebagian(rows, `${q}|${pilihKeadaan}|${bagian}`);
    const kembali = <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={() => buka({ bagian: "gajian" })}>Kembali ke daftar gajian</Button></span>;
    if (!d) return <div className="grid gap-4">{kembali}<Tunggu load={load} ulang={ulang} label="Gajian" /></div>;
    const { periode: p, hak, total: t } = d, jadi = (x: string) => { setDi(null); setPilih(new Set()); kabar(x); setKe((n) => n + 1); ulang(); }, usang = semua.filter((r) => r.usang).length, lepas = d.rows.length - semua.length, ada = (Object.keys(KEADAAN) as Keadaan[]).map((k) => [k, semua.filter((r) => keadaan(r) === k).length] as const).filter(([, n]) => n);
    const hitung = async () => { setSibuk(true); setGagal(""); try { const r = await tindak("hitung", { periodeId: p.id }); jadi(`${angka(Number(r.orang))} orang dihitung, ${angka(Number(r.berubah))} hasilnya berubah.`); } catch (e) { setGagal(pesan(e)); } finally { setSibuk(false); } }, perluHitung = d.belumDihitung > 0 || usang > 0;
    // Yang tersembunyi filter tidak ikut dikenai, walau tadi dicentang.
    const terpilih = rows.filter((r) => pilih.has(r.karyawanId)), dipilih = terpilih.length > 0, lihat = (r: Satu) => buka({ bagian: "gajian", id: p.id, orang: r.karyawanId }), alamat = (r: Satu) => `/gaji?bagian=gajian&id=${p.id}&orang=${r.karyawanId}`, bisaPilih = (r: Satu) => (["periksa", "sahkan", "siapkan", "bayar", "kirim", "terbayar", "gagal", "kembalikan"] as const).some((l) => siapLangkah(l, r, d)), adaLangkah = hak.periksa || hak.sahkan || hak.bayar;
    const reset = () => { setCari(""); setKeadaan(""); setBagian(""); }, daftarBagian = [...new Set(semua.map((r) => r.bagian).filter(Boolean))].sort();
    return (
        <div className="grid gap-4">
            {kembali}
            <Tunggu load={load} ulang={ulang} label="Gajian" />
            {gagal && <MessageStrip tone="neg" title="Belum dihitung." onClose={() => setGagal("")}>{gagal}</MessageStrip>}
            <Section title={`Gaji ${p.nama}`} subtitle={d.status} actions={<>{hak.kelola && <Button variant={perluHitung ? "primary" : "secondary"} busy={sibuk} disabled={sibuk} onClick={() => void hitung()}>{semua.length ? "Hitung ulang" : "Hitung gaji"}</Button>}{hak.unduh && semua.length > 0 && <a className="fi-btn fi-btn--secondary" href={`/api/gaji/unduh?id=${p.id}`}>Unduh Excel</a>}</>}>
                <div className="fi-sect-in" style={{ gap: 12 }}>
                    <KeyValues items={[["Orang", angka(t.orang)], ["Jumlah penghasilan", uang(t.hasil)], ["Jumlah potongan", uang(t.potong)], ["Yang diterima", <b key="b">{uang(t.bersih)}</b>], ["Ditanggung perusahaan", uang(t.beban)]]} />
                    <KeyValues align="start" items={[["Absensi", `${tanggalWita(p.absenDari)} sampai ${tanggalWita(p.absenSampai)}`], ["Lembur", `${tanggalWita(p.lemburDari)} sampai ${tanggalWita(p.lemburSampai)}`], ["Tanggal gajian", tanggalWita(p.bayar)], ...(p.catatan ? [["Catatan", p.catatan] as [string, string]] : [])]} />
                    {hak.kelola && <span className="fi-btnrow fi-btnrow--teks"><Button onClick={() => setDi("unggah")}>Unggah isian bulanan</Button><Button variant="tertiary" onClick={() => setDi("tanggal")}>Ubah tanggal</Button></span>}
                </div>
            </Section>
            {d.bersama.length > 0 && <MessageStrip tone="neg" title="Belum bisa diperiksa untuk siapa pun."><ul style={POLOS}>{d.bersama.map((x) => <li key={x}>{x}</li>)}</ul></MessageStrip>}
            {semua.length > 0 && perluHitung && <MessageStrip tone="warn" title={[usang && `${angka(usang)} orang datanya berubah sejak dihitung`, d.belumDihitung && `${angka(d.belumDihitung)} orang belum dihitung`].filter(Boolean).join(", dan ")}>{hak.kelola ? "Hitung ulang supaya angkanya mengikuti. Yang tidak berubah tetap di keadaannya sekarang." : "Penyusun gaji perlu menghitung ulang."}</MessageStrip>}
            {d.perhatian.length > 0 && <MessageStrip tone="info" title="Perlu dilihat"><ul style={POLOS}>{d.perhatian.map((x) => <li key={x}>{x}</li>)}</ul></MessageStrip>}
            {!d.adaSama && semua.length > 0 && <MessageStrip tone="warn" title="Masih dibandingkan.">Hitungan aplikasi belum dinyatakan sama dengan hitungan perusahaan, jadi belum ada gaji yang bisa dinyatakan siap dibayarkan.</MessageStrip>}
            {semua.length > 0 && <FilterBar title="Orang" activeCount={Number(pilihKeadaan !== "") + Number(bagian !== "")} onReset={reset}
                search={<FormField label="Cari">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" placeholder="Nama, nomor, atau jabatan" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField>}
                fields={<><Pilih label="Keadaan" wajib={false} kosong={`Semua (${angka(semua.length)})`} isi={ada.map(([k, n]) => [k, `${KEADAAN[k]} (${angka(n)})`] as const)} nilai={pilihKeadaan} onUbah={(v) => setKeadaan(v as Keadaan | "")} /><Pilih label="Bagian kerja" wajib={false} kosong="Semua bagian" isi={daftarBagian.map((b) => [b, b] as const)} nilai={bagian} onUbah={setBagian} /></>}
                chips={[...(pilihKeadaan ? [{ label: KEADAAN[pilihKeadaan], onRemove: () => setKeadaan("") }] : []), ...(bagian ? [{ label: bagian, onRemove: () => setBagian("") }] : [])]} />}
            <ResponsiveTable title={dipilih ? `${angka(terpilih.length)} orang dipilih` : "Daftar orang"} count={rows.length} rows={tampil} rowKey={(r) => r.karyawanId} rowLabel={(r) => `Pilih ${r.nama}`} {...(adaLangkah ? { selected: pilih, onSelectedChange: setPilih, selectableRow: bisaPilih } : {})}
                actions={<TombolLangkah rows={dipilih ? terpilih : rows} dipilih={dipilih} syarat={d} hak={hak} hariIni={d.hariIni} periodeId={p.id} jaga={jaga} onJadi={jadi} />}
                empty={semua.length ? { title: "Tidak ada yang cocok", message: "Ubah kata yang dicari atau hapus filternya.", action: <Button onClick={reset}>Hapus filter</Button> } : { title: "Belum dihitung", message: hak.kelola ? "Isi dulu yang diisi tiap bulan bila ada, lalu tekan Hitung gaji." : "Penyusun gaji belum menghitungnya." }}
                columns={[
                    { key: "nama", header: "Nama", cell: (r) => <><a href={alamat(r)} onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); lihat(r); }}>{r.nama}</a><div className="fi-small fi-muted">{[r.nomor, r.jabatan].filter(Boolean).join(", ")}</div></> },
                    { key: "hasil", header: "Penghasilan", align: "end", secondary: true, cell: (r) => uang(r.hasil) },
                    { key: "potong", header: "Potongan", align: "end", secondary: true, cell: (r) => uang(r.potong) },
                    { key: "bersih", header: "Yang diterima", align: "end", cell: (r) => uang(r.bersih) },
                    { key: "keadaan", header: "Keadaan", cell: (r) => <>{lencana(r)}{sebab(r) && !TERKUNCI.includes(r.status) && <div className="fi-small fi-muted" style={{ maxWidth: 320 }}>{sebab(r)}</div>}{r.rekeningBeda && <div className="fi-small fi-muted">Rekeningnya berubah sesudah disahkan</div>}</> },
                ]}
                mobileItem={(r) => <ListItem nama={r.nama} amount={uang(r.bersih)} title={(!TERKUNCI.includes(r.status) && sebab(r)) || r.jabatan || r.nomor} meta={r.rekeningBeda ? "Rekeningnya berubah" : r.nomor} badge={lencana(r)} href={alamat(r)} onClick={() => lihat(r)} />} />
            {lagi}
            {lepas > 0 && <p className="fi-small fi-muted" style={{ margin: 0 }}>{angka(lepas)} orang tidak ikut lagi karena ternyata tidak bekerja pada periode ini.</p>}
            {semua.length > 0 && <Banding d={d} ke={ke} hak={hak} jaga={jaga} buka={buka} onJadi={jadi} />}
            {di === "tanggal" && <FormPeriode lama={p} jaga={jaga} onTutup={() => setDi(null)} onJadi={jadi} />}
            {di === "unggah" && <FormUnggah guna="isian" periodeId={p.id} jaga={jaga} onTutup={() => setDi(null)} onJadi={jadi} />}
        </div>
    );
}
