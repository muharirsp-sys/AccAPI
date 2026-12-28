/*
 * Tujuan: Layar Pekerjaan Otomatis (owner Q834-Q843): keadaan tiap pekerjaan, hasil 14 hari, sebab gagalnya, pemilik dan penanggung jawabnya, dan jeda beralasan.
 * Caller: ./page. Dependensi: GET|POST /api/otomatis, ../karyawan/{Kerangka,bersama}. Main Functions: Otomatis (default). Side Effects: HTTP; alamat halaman.
 */
"use client";

import { useCallback, useState } from "react";
import { DialogIsian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import Kerangka, { type Bentuk, type Dasar as DasarKerangka } from "@/app/(dashboard)/karyawan/Kerangka";
import { Catatan, PilihOrang, Tanggal, kirimHr } from "@/app/(dashboard)/karyawan/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { Riwayat } from "@/app/(dashboard)/umum/bersama";
import { Button, EmptyState, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge, type Tone } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { ALASAN_MIN, KEADAAN, PERLU, RISIKO, batasJeda, kerja, kodeKerja, type KeadaanKerja } from "@/lib/otomatis/aturan";
import type { BarisKerja, DaftarKerja, RincianKerja } from "@/lib/otomatis/db";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import Link from "next/link";

const URL_O = "/api/otomatis", BAGIAN = [["daftar", "Daftar"]] as const, tindak = kirimHr(URL_O);
type Dasar = DasarKerangka<"daftar">;
type Data = DaftarKerja & { hariIni: string };
const useOtomatis = <T,>(kueri = "") => useLoad(useCallback(() => baca(URL_O + kueri, (j) => j as unknown as T, "Data pekerjaan otomatis gagal dimuat."), [kueri]), { pertahankan: true });
const NADA: Record<KeadaanKerja, Tone> = { gagal: "neg", telat: "warn", jeda: "info", mati: "neu", belum: "neu", sehat: "pos" };
const Lencana = ({ k }: { k: KeadaanKerja }) => <StatusBadge tone={NADA[k]}>{KEADAAN[k]}</StatusBadge>;
const lamaTeks = (ms: number) => (ms < 1000 ? "kurang dari 1 detik" : ms < 90_000 ? `${angka(Math.round(ms / 1000))} detik` : `${angka(Math.round(ms / 60_000))} menit`);
const terakhir = (r: BarisKerja) => { const t = (r.berhasilPada ?? "") > (r.gagalPada ?? "") ? r.berhasilPada : r.gagalPada; return t ? `${waktuWita(t)} WITA` : "Belum pernah berjalan"; };
const hariIni = (r: { berhasil: number; gagal: number }) => (r.berhasil || r.gagal ? [r.berhasil && `${angka(r.berhasil)} berhasil`, r.gagal && `${angka(r.gagal)} gagal`].filter(Boolean).join(", ") : "Belum berjalan");

export default function Otomatis() { return <Kerangka judul="Pekerjaan Otomatis" alamat="/otomatis" bagian={BAGIAN} awal={{ bagian: "daftar", ...(typeof window === "undefined" ? {} : { id: new URLSearchParams(window.location.search).get("id") ?? undefined }) }} isi={Isi} />; }
function Isi(d: Dasar) {
    const [load, ulang] = useOtomatis<Data>(), isi = load.data, kode = kodeKerja(d.di.id), r = kode && isi?.rows.find((x) => x.kode === kode);
    if (!isi) return <Tunggu load={load} ulang={ulang} label="Pekerjaan otomatis" />;
    return <div className="grid gap-4"><Tunggu load={load} ulang={ulang} label="Pekerjaan otomatis" />{r ? <Rinci key={r.kode} r={r} isi={isi} d={d} ulang={ulang} /> : <Daftar isi={isi} d={d} />}</div>;
}
function Daftar({ isi, d }: { isi: Data; d: Dasar }) {
    const perlu = isi.rows.filter((r) => PERLU.includes(r.keadaan)), tanpa = isi.rows.filter((r) => !r.pemilik || !r.pic).length, buka = (r: BarisKerja) => d.buka({ bagian: "daftar", id: r.kode }), orang = (r: BarisKerja) => (r.pic ? r.pic : r.pemilik ? r.pemilik : "Belum ada");
    return (
        <>
            {perlu.length ? <MessageStrip tone="warn" title={`${perlu.length} pekerjaan perlu dilihat.`}>{perlu.map((r) => kerja(r.kode).nama).join(", ")}.</MessageStrip> : <MessageStrip tone="pos" title="Tidak ada pekerjaan yang gagal atau terlambat." />}
            {tanpa > 0 && <MessageStrip tone="info" title={`${tanpa} pekerjaan belum punya pemilik atau penanggung jawab.`}>{isi.atur ? "Buka pekerjaannya, lalu tetapkan orangnya." : "Yang diberi izin mengatur bisa menetapkannya."}</MessageStrip>}
            <ResponsiveTable title="Berjalan di aplikasi" rows={isi.rows} rowKey={(r) => r.kode} status="siap"
                columns={[
                    { key: "nama", header: "Pekerjaan", cell: (r) => <><Button variant="tertiary" onClick={() => buka(r)}>{kerja(r.kode).nama}</Button><Catatan>{kerja(r.kode).jadwal}</Catatan></> },
                    { key: "keadaan", header: "Keadaan", cell: (r) => <Lencana k={r.keadaan} /> },
                    { key: "hari", header: "Hari ini", cell: hariIni },
                    { key: "akhir", header: "Terakhir berjalan", cell: terakhir },
                    { key: "pic", header: "Penanggung jawab", cell: orang },
                ]}
                mobileItem={(r) => <ListItem onClick={() => buka(r)} nama={kerja(r.kode).nama} badge={<Lencana k={r.keadaan} />} title={hariIni(r)} meta={`${r.berhasilPada || r.gagalPada ? `Terakhir ${terakhir(r)}` : "Belum pernah berjalan"}. Penanggung jawab: ${orang(r) === "Belum ada" ? "belum ada" : orang(r)}`} />}
                empty={{ title: "Belum ada pekerjaan", message: "Daftarnya kosong." }} />
            <Section title="Berjalan di server" subtitle="Tidak melapor ke aplikasi, jadi hasilnya tidak tampil di sini."><ul style={POLOS}>{isi.server.map((s) => <Baris key={s.nama} judul={s.nama} ket={s.jadwal}><Catatan>{s.guna}</Catatan></Baris>)}</ul></Section>
        </>
    );
}
function Rinci({ r, isi, d, ulang }: { r: BarisKerja; isi: Data; d: Dasar; ulang: () => void }) {
    const k = kerja(r.kode), [load, muat] = useOtomatis<RincianKerja>(`?kode=${r.kode}`), [buka, setBuka] = useState<"pemilik" | "jeda" | "lanjut" | null>(null), [tingkat, artinya] = RISIKO[k.risiko];
    const jadi = (t: string) => { setBuka(null); d.kabar(t); ulang(); muat(); }, bentuk = { jaga: d.jaga, onTutup: () => setBuka(null), onJadi: jadi };
    return (
        <>
            <div className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={() => d.buka({ bagian: "daftar" })}>Kembali ke daftar</Button></div>
            <Section title={k.nama} subtitle={k.guna} actions={<><Lencana k={r.keadaan} />{r.bisaJeda && (r.jeda ? <Button onClick={() => setBuka("lanjut")}>Jalankan lagi</Button> : <Button onClick={() => setBuka("jeda")}>Jeda</Button>)}{isi.atur && <Button onClick={() => setBuka("pemilik")}>Atur penanggung jawab</Button>}</>}>
                <div className="fi-sect-in grid gap-3">
                    {r.jeda && <MessageStrip tone="info" title={`Dijeda sampai ${tanggalWita(r.jeda.sampai)}.`}>{r.jeda.alasan} ({r.jeda.nama}, {waktuWita(r.jeda.sejak)} WITA)</MessageStrip>}
                    {r.keadaan === "gagal" && <MessageStrip tone="neg" title="Putaran terakhirnya gagal.">{r.sebab}</MessageStrip>}
                    {r.keadaan === "telat" && <MessageStrip tone="warn" title="Belum berjalan sesuai jadwal.">Terakhir berjalan {terakhir(r)}. Pekerjaan yang berhenti tidak mencatat kegagalan, jadi beri tahu IT.</MessageStrip>}
                    {r.keadaan === "belum" && <MessageStrip tone="info" title="Belum ada catatan.">Pencatatan dimulai sejak putaran berikutnya.</MessageStrip>}
                    {r.keadaan === "mati" && <MessageStrip tone="info" title="Pekerjaan ini sedang dimatikan.">Dimatikan dari setelannya sendiri, bukan dijeda dari layar ini, jadi tidak ada yang dikerjakan sampai dinyalakan lagi.</MessageStrip>}
                    <KeyValues items={[["Jadwal (WITA)", k.jadwal], ["Tingkat risiko", `${tingkat}. ${artinya}`], ["Hari ini", hariIni(r)], ["Terakhir berhasil", r.berhasilPada ? `${waktuWita(r.berhasilPada)} WITA` : "Belum pernah"], ["Lama putaran terakhir", r.lamaMs || r.berhasilPada ? lamaTeks(r.lamaMs) : "-"], ["Pemilik", r.pemilik || "Belum ada"], ["Penanggung jawab saat gagal", r.pic || "Belum ada"], ["Bisa dijeda", k.jeda ? "Ya, dengan alasan dan tanggal berjalan lagi" : "Tidak, karena pekerjaan ini menjaga data tetap benar"]]} />
                    {k.tautan && <Link className="fi-link" href={k.tautan}>Buka menunya</Link>}
                </div>
            </Section>
            {!load.data ? <Tunggu load={load} ulang={muat} label="Hasil" /> : <>
                <Section title="Hasil 14 hari terakhir">{load.data.hari.length ? <ul style={POLOS}>{load.data.hari.map((h) => <Baris key={h.tanggal} judul={tanggalWita(h.tanggal)} ket={h.dijeda && !h.berhasil && !h.gagal ? "Dilewati" : h.berhasil ? `${angka(h.berhasil)} berhasil` : undefined} lencana={h.gagal ? <StatusBadge tone="neg">{angka(h.gagal)} gagal</StatusBadge> : undefined}>{h.sebab && <Catatan>Kegagalan terakhir: {h.sebab}</Catatan>}</Baris>)}</ul> : <EmptyState title="Belum ada catatan" message="Hasil tiap hari tampil di sini sesudah pekerjaannya berjalan." />}</Section>
                <Riwayat rows={load.data.riwayat} title="Riwayat pengaturan" />
            </>}
            {buka === "pemilik" && <AturPemilik r={r} calon={isi.calon} {...bentuk} />}
            {buka === "jeda" && <Jeda r={r} hariIni={isi.hariIni} {...bentuk} />}
            {buka === "lanjut" && <DialogIsian jaga={d.jaga} terisi={false} open onClose={() => setBuka(null)} title={`Jalankan lagi ${k.nama}?`} description="Pekerjaannya berjalan lagi pada jadwal berikutnya." confirmLabel="Jalankan lagi" cancelLabel="Kembali" onConfirm={async () => { await tindak("lanjut", { kode: r.kode, versi: r.versi }); jadi(`${k.nama} berjalan lagi.`); }} />}
        </>
    );
}
function AturPemilik({ r, calon, jaga, onTutup, onJadi }: Bentuk & { r: BarisKerja; calon: Data["calon"] }) {
    const [f, setF] = useState({ pemilikId: r.pemilikId, picId: r.picId }), berubah = f.pemilikId !== r.pemilikId || f.picId !== r.picId;
    return (
        <DialogIsian jaga={jaga} terisi={berubah} open onClose={onTutup} title={`Penanggung jawab ${kerja(r.kode).nama}`} confirmLabel="Simpan" cancelLabel="Kembali" confirmDisabled={berubah ? undefined : "Belum ada yang diubah"} onConfirm={async () => { await tindak("pemilik", { kode: r.kode, versi: r.versi, ...f }); onJadi("Penanggung jawab disimpan."); }}>
            <div className="grid gap-3">
                {calon.length === 0 && <MessageStrip tone="info" title="Belum ada yang bisa dipilih.">Beri dulu izin Pekerjaan Otomatis ke grup orangnya.</MessageStrip>}
                <PilihOrang label="Pemilik" wajib={false} kosong="Belum ada" orang={calon} nilai={f.pemilikId} onUbah={(pemilikId) => setF({ ...f, pemilikId })} help="Yang menentukan pekerjaan ini masih dibutuhkan atau tidak." />
                <PilihOrang label="Penanggung jawab saat gagal" wajib={false} kosong="Belum ada" orang={calon} nilai={f.picId} onUbah={(picId) => setF({ ...f, picId })} help="Yang menindaklanjuti kalau pekerjaan ini gagal atau terlambat." />
            </div>
        </DialogIsian>
    );
}
function Jeda({ r, hariIni: kini, jaga, onTutup, onJadi }: Bentuk & { r: BarisKerja; hariIni: string }) {
    const k = kerja(r.kode), [f, setF] = useState({ alasan: "", sampai: "" }), kurang = f.alasan.trim().length < ALASAN_MIN ? "Tulis alasannya" : !f.sampai || f.sampai < kini || f.sampai > batasJeda(kini) ? "Pilih tanggalnya" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={f.alasan !== "" || f.sampai !== ""} open onClose={onTutup} title={`Jeda ${k.nama}?`} description={`${k.guna} Selama dijeda, pekerjaan ini tidak berjalan.`} tone="negative" confirmLabel="Jeda" cancelLabel="Kembali" confirmDisabled={kurang} onConfirm={async () => { await tindak("jeda", { kode: r.kode, versi: r.versi, ...f }); onJadi(`${k.nama} dijeda sampai ${tanggalWita(f.sampai)}.`); }}>
            <div className="grid gap-3">
                <Tanggal label="Dijeda sampai" nilai={f.sampai} onUbah={(sampai) => setF({ ...f, sampai })} dari={kini} sampai={batasJeda(kini)} help="Hari berikutnya pekerjaan ini berjalan lagi sendiri." />
                <IsianPanjang label="Alasan" required nilai={f.alasan} onUbah={(alasan) => setF({ ...f, alasan })} maks={300} />
            </div>
        </DialogIsian>
    );
}
