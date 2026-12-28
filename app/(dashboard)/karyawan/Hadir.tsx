/*
 * Tujuan: Kehadiran (owner Q360-Q367, Q371): satu tanggal untuk semua orang, yang perlu ditanyakan tujuh hari terakhir, membetulkan absen, memasukkan laporan mesin, dan rekap sebulan.
 * Caller: ./Karyawan. Dependensi: GET ?bagian=hadir, GET /api/karyawan/rekap, POST betulkan|tanya|mesin|orangMesin. Main Functions: Hadir (default). Side Effects: HTTP, unduh Excel.
 */
"use client";

import { useCallback, useState } from "react";
import { DialogIsian, Isian, POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { BarisPonsel } from "@/app/(dashboard)/pengiriman/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, DaftarNilai, EmptyState, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { JANGGAL, STATUS_HARI, type StatusHari } from "@/lib/hr/aturan";
import type { isiHadir, isiRekap } from "@/lib/hr/lihat";
import { sebabHttp, tanggalWita } from "@/lib/tampil";
import { Catatan, IsianBerkas, LencanaHari, Pilih, Tulis, hariTanggal, jam, jamHadir, ketSusulan, tindak, useKaryawan, uuid, type Dasar, type Hak } from "./bersama";

type Isi = Awaited<ReturnType<typeof isiHadir>> & { hariIni: string; hak: Hak };
type Hari = Isi["hari"][number];
type Janggal = Isi["janggal"][number];
type Dialog = { jenis: "betul"; h: Hari } | { jenis: "tanya"; j: Janggal } | { jenis: "mesin" };
export default function Hadir(dasar: Dasar) {
    const [rekap, setRekap] = useState(false);
    return (
        <div className="grid gap-4">
            <div className="fi-segs" role="group" aria-label="Rentang kehadiran" style={{ justifySelf: "start" }}><button type="button" aria-pressed={!rekap} onClick={() => dasar.jaga.tanya(() => setRekap(false))}>Per hari</button><button type="button" aria-pressed={rekap} onClick={() => dasar.jaga.tanya(() => setRekap(true))}>Rekap sebulan</button></div>
            {rekap ? <Rekap /> : <Harian {...dasar} />}
        </div>
    );
}
function Harian({ kabar, jaga, buka }: Dasar) {
    const [tanggal, setTanggal] = useState(""), [load, ulang] = useKaryawan<Isi>({ bagian: "hadir", ...(tanggal ? { tanggal } : {}) }), d = load.data, [status, setStatus] = useState(""), [bagian, setBagian] = useState(""), [cari, setCari] = useState(""), [di, setDi] = useState<Dialog | null>(null), q = cari.trim().toUpperCase();
    const rows = (d?.hari ?? []).filter((h) => (!status || h.status === status) && (!bagian || h.bagian === bagian) && (!q || `${h.nama} ${h.nomor}`.toUpperCase().includes(q))), { tampil, lagi } = useSebagian(rows, `${d?.tanggal}|${status}|${bagian}|${q}`);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Kehadiran" />;
    const { hak, ringkas: r } = d, daftarBagian = [...new Set(d.hari.map((h) => h.bagian).filter(Boolean))].sort(), jadi = (x: string) => { setDi(null); kabar(x); ulang(); }, form = { jaga, onTutup: () => setDi(null), onJadi: jadi }, kerja = d.hari.length - r.libur, reset = () => { setStatus(""); setBagian(""); setCari(""); };
    const betul = (h: Hari) => hak.hadir && h.karyawanId !== hak.karyawanId ? <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Betulkan absen ${h.nama}`} onClick={() => setDi({ jenis: "betul", h })}>Betulkan</Button></span> : null;
    return (
        <>
            <Tunggu load={load} ulang={ulang} label="Kehadiran" />
            {!d.adaJadwal && <MessageStrip tone="info" title="Jam kerja belum ditetapkan.">Sebelum diisi, keterlambatan dan hari libur tidak bisa dihitung. {(hak.hadir || hak.atur) && <span className="fi-btnrow fi-btnrow--teks"><Button onClick={() => buka({ bagian: "atur" })}>Tetapkan jam kerja</Button></span>}</MessageStrip>}
            <Section title={hariTanggal(d.tanggal)} subtitle={d.mesinTerakhir ? `Laporan mesin terakhir memuat ${tanggalWita(d.mesinTerakhir)}` : "Laporan mesin absensi belum pernah dimasukkan"} actions={hak.hadir ? <Button onClick={() => setDi({ jenis: "mesin" })}>Masukkan laporan mesin</Button> : undefined}>
                <div className="fi-sect-in" style={{ gap: 12 }}>
                    <div style={{ maxWidth: 260 }}><FormField label="Tanggal">{(a) => <input {...a} type="date" max={d.hariIni} className="fi-input" value={tanggal || d.tanggal} onChange={(e) => { if (e.target.value) setTanggal(e.target.value); }} />}</FormField></div>
                    {!d.hari.length ? <EmptyState title="Belum ada karyawan yang terdaftar" message="Daftarkan dulu di bagian Karyawan atau Cocokkan kode." /> : <KeyValues items={[["Hadir", `${angka(r.hadir)} dari ${angka(kerja)} orang`], ...(r.telat ? [["Di antaranya terlambat", `${angka(r.telat)} orang`] as [string, string]] : []), ["Cuti, izin, dan sakit", `${angka(r.cuti + r.izin + r.sakit)} orang`], ["Belum ada catatan", `${angka(d.hari.filter((h) => h.status === "belum" || h.status === "menunggu").length)} orang`], ...(r.libur ? [["Libur", `${angka(r.libur)} orang`] as [string, string]] : [])]} />}
                </div>
            </Section>
            {d.janggal.length > 0 && <Section title="Perlu ditanyakan" subtitle={`${angka(d.janggal.length)} catatan sampai ${tanggalWita(d.tanggal)}, belum tentu salah`}><Ditanya rows={d.janggal} boleh={(j) => hak.hadir && j.karyawanId !== hak.karyawanId} onJawab={(j) => setDi({ jenis: "tanya", j })} /></Section>}
            {d.hari.length > 0 && <>
                <div className="grid gap-3 sm:grid-cols-3"><FormField label="Cari">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" placeholder="Nama atau nomor" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField><Pilih label="Status" wajib={false} kosong="Semua status" isi={(Object.keys(STATUS_HARI) as StatusHari[]).filter((s) => d.hari.some((h) => h.status === s)).map((s) => [s, STATUS_HARI[s]] as const)} nilai={status} onUbah={setStatus} />{daftarBagian.length > 1 && <Pilih label="Bagian kerja" wajib={false} kosong="Semua bagian" isi={daftarBagian.map((b) => [b, b] as const)} nilai={bagian} onUbah={setBagian} />}</div>
                <ResponsiveTable title="Kehadiran per orang" count={rows.length} rows={tampil} rowKey={(h) => h.karyawanId} empty={{ title: "Tidak ada yang cocok", message: "Ubah kata yang dicari atau statusnya.", action: <Button onClick={reset}>Tampilkan semua</Button> }}
                    columns={[{ key: "nama", header: "Nama", cell: (h) => <>{h.nama}<div className="fi-small fi-muted">{h.jabatan || h.nomor}</div></> }, { key: "jadwal", header: "Jam kerja", secondary: true, cell: (h) => h.jadwal.replaceAll(":", ".") }, { key: "masuk", header: "Masuk (WITA)", cell: (h) => <span className="fi-tnum">{jam(h.masuk) || "-"}</span> }, { key: "pulang", header: "Pulang (WITA)", cell: (h) => <span className="fi-tnum">{jam(h.pulang) || "-"}</span> }, { key: "dari", header: "Sumber", secondary: true, cell: (h) => <Sumber h={h} /> }, { key: "status", header: "Status", cell: (h) => <LencanaHari h={h} /> }, ...(hak.hadir ? [{ key: "aksi", header: "Tindakan", cell: betul }] : [])]}
                    mobileItem={(h) => <BarisPonsel nama={h.nama} title={jamHadir(h) || h.jadwal.replaceAll(":", ".")} meta={h.jabatan || h.nomor} badge={<LencanaHari h={h} />} aksi={betul(h)} />} />
                {lagi}</>}
            {di?.jenis === "betul" && <Betul h={di.h} tanggal={d.tanggal} {...form} />}
            {di?.jenis === "tanya" && <Tanya j={di.j} {...form} />}
            {di?.jenis === "mesin" && <Mesin kelola={hak.kelola} {...form} />}
        </>
    );
}
const Sumber = ({ h }: { h: Hari }) => <>{h.dari}{h.catatan.filter((c) => c.lokasi || c.kegiatan || c.susulan || c.sumber === "petugas").map((c, i) => <div key={i} className="fi-small fi-muted">{c.arah === "masuk" ? "Masuk" : "Pulang"}: {c.sumber === "petugas" ? `dibetulkan ${c.oleh}, ${c.catatan}` : [c.lokasi, c.kegiatan, c.catatan, ketSusulan(c)].filter(Boolean).join(", ")}</div>)}</>;
function Ditanya({ rows, boleh, onJawab }: { rows: Janggal[]; boleh: (j: Janggal) => boolean; onJawab: (j: Janggal) => void }) {
    const [n, setN] = useState(8);
    return <><ul style={POLOS}>{rows.slice(0, n).map((j) => <Baris key={`${j.karyawanId}${j.tanggal}${j.jenis}`} judul={j.nama} ket={`${tanggalWita(j.tanggal)}. ${JANGGAL[j.jenis]}`}><span>{j.rinci}</span>{boleh(j) && <span className="fi-btnrow fi-btnrow--teks"><Button aria-label={`Catat penjelasan ${j.nama}, ${JANGGAL[j.jenis].toLowerCase()}`} onClick={() => onJawab(j)}>Catat penjelasannya</Button></span>}</Baris>)}</ul>{rows.length > n && <span className="fi-btnrow fi-btnrow--teks" style={{ padding: "8px 18px" }}><Button variant="tertiary" onClick={() => setN(n + 30)}>Tampilkan lebih banyak</Button><span className="fi-small fi-muted">{n} dari {angka(rows.length)}</span></span>}</>;
}
type Bentuk = { jaga: Jaga; onTutup: () => void; onJadi: (teks: string) => void };
function Betul({ h, tanggal, jaga, onTutup, onJadi }: Bentuk & { h: Hari; tanggal: string }) {
    const semula = { arah: "", jam: "", catatan: "", besok: false }, [f, setF] = useState(semula), [id] = useState(uuid);
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={`Betulkan absen ${h.nama}`} description={`${hariTanggal(tanggal)}. ${jamHadir(h) || "Belum ada catatan"}. Catatan aslinya tetap tersimpan.`} confirmLabel="Simpan pembetulan" confirmDisabled={!f.arah ? "Pilih absen masuk atau pulang" : !f.jam ? "Isi jam sebenarnya" : !f.catatan.trim() ? "Tulis dasarnya" : undefined}
            onConfirm={async () => { await tindak("betulkan", { id, karyawanId: h.karyawanId, tanggal, ...f, besok: f.besok }); onJadi(`Absen ${f.arah} ${h.nama} dibetulkan menjadi ${f.jam.replace(":", ".")} WITA.`); }}>
            <Isian><Pilih label="Yang dibetulkan" isi={[["masuk", "Absen masuk"], ["pulang", "Absen pulang"]]} nilai={f.arah} onUbah={(arah) => setF({ ...f, arah })} /><Tulis label="Jam sebenarnya (WITA)" tipe="time" nilai={f.jam} onUbah={(x) => setF({ ...f, jam: x })} /></Isian>
            {f.arah && <label className="fi-check"><input type="checkbox" checked={f.besok} onChange={(e) => setF({ ...f, besok: e.target.checked })} /> Jam itu sudah lewat tengah malam, keesokan harinya</label>}
            <IsianPanjang label="Dasar pembetulan" required maks={300} help="Misalnya siapa yang memastikan dan buktinya apa." nilai={f.catatan} onUbah={(catatan) => setF({ ...f, catatan })} />
        </DialogIsian>
    );
}
function Tanya({ j, jaga, onTutup, onJadi }: Bentuk & { j: Janggal }) {
    const [catatan, setCatatan] = useState(""), [id] = useState(uuid);
    return <DialogIsian jaga={jaga} terisi={catatan !== ""} open onClose={onTutup} title={`Penjelasan ${j.nama}`} description={`${tanggalWita(j.tanggal)}. ${j.rinci}`} confirmLabel="Simpan penjelasan" confirmDisabled={catatan.trim() ? undefined : "Tulis penjelasannya"} onConfirm={async () => { await tindak("tanya", { id, karyawanId: j.karyawanId, tanggal: j.tanggal, jenis: j.jenis, catatan }); onJadi(`Penjelasan ${j.nama} tersimpan.`); }}><IsianPanjang label="Penjelasannya" required maks={300} nilai={catatan} onUbah={setCatatan} /></DialogIsian>;
}
type OrangAsing = { pin: string; nama: string; bagian: string; n: number; kembar: boolean; mirip: { id: string; nomor: string; nama: string }[]; terpasang: string | null };
type HasilMesin = { dari: string; sampai: string; orang: number; catatan: number; lewat: number; tanpaJadwal: number; sendiri: number; alasan: [string, number][]; asing: OrangAsing[]; baru?: number };
const SEMBUNYI = { margin: "6px 0 0", paddingLeft: 18, maxHeight: 180, overflowY: "auto" } as const;
/** Isinya diperlihatkan dulu, baru disimpan. Orang yang belum dikenal bisa didaftarkan dari laporan yang sama, lalu laporannya diperiksa lagi. */
function Mesin({ kelola, jaga, onTutup, onJadi }: Bentuk & { kelola: boolean }) {
    const [berkas, setBerkas] = useState<File | null>(null), [h, setH] = useState<HasilMesin | null>(null), [orang, setOrang] = useState(false), [kabar, setKabar] = useState("");
    const periksa = async () => { setH(await tindak("mesin", { simpan: false }, berkas) as unknown as HasilMesin); };
    if (orang && h) return <OrangMesin asing={h.asing} jaga={jaga} onTutup={() => setOrang(false)} onJadi={async (x) => { setKabar(x); setH(null); setOrang(false); await periksa(); }} />;
    return (
        <DialogIsian jaga={jaga} terisi={berkas !== null} open onClose={onTutup} title="Masukkan laporan mesin absensi" confirmLabel={h ? `Simpan ${angka(h.catatan)} catatan` : "Periksa isinya"} confirmDisabled={!berkas ? "Pilih berkasnya" : h && !h.catatan ? h.sendiri ? "Hanya memuat absen Anda sendiri" : "Belum ada nomor mesin yang cocok" : undefined}
            onConfirm={async () => { if (!h) return periksa(); const r = await tindak("mesin", { simpan: true }, berkas) as unknown as HasilMesin; onJadi(`${angka(r.baru ?? 0)} catatan baru dari laporan mesin tersimpan${r.catatan > (r.baru ?? 0) ? `, ${angka(r.catatan - (r.baru ?? 0))} sudah ada sebelumnya` : ""}.`); }}>
            <IsianBerkas label="Laporan mesin" wajib berkas={berkas} terima=".xlsx,.xls,.csv,.txt" help="Excel atau CSV yang memuat nomor di mesin, tanggal, dan jam scan. Paling banyak 62 hari. Bila jam kerja dibetulkan, masukkan lagi laporan yang sama." onUbah={(f) => { setBerkas(f); setH(null); setKabar(""); }} />
            {kabar && <MessageStrip tone="pos">{kabar}</MessageStrip>}
            {h && <><KeyValues items={[["Tanggal", `${tanggalWita(h.dari)} sampai ${tanggalWita(h.sampai)}`], ["Karyawan yang cocok", angka(h.orang)], ["Catatan masuk dan pulang", angka(h.catatan)], ...(h.lewat ? [["Baris yang tidak terbaca", angka(h.lewat)] as [string, string]] : [])]} />
                {h.sendiri > 0 && <div><b>Absen Anda sendiri tidak ikut tersimpan</b><Catatan>Minta petugas lain memasukkan laporan yang sama.</Catatan></div>}
                {h.tanpaJadwal > 0 && <div><b>{angka(h.tanpaJadwal)} karyawan belum punya jam kerja pada tanggal itu</b><Catatan>Shift malam dan keterlambatannya belum bisa dibaca. Tetapkan jam kerjanya, lalu masukkan lagi laporan yang sama.</Catatan></div>}
                {h.alasan.length > 0 && <div><b>Keterangan tidak masuk di mesin: {h.alasan.map(([k, n]) => `${k} ${angka(n)}`).join(", ")}</b><Catatan>Belum tercatat sebagai cuti, izin, atau sakit. Catat di bagian Pengajuan supaya ada yang menyetujuinya.</Catatan></div>}
                {h.asing.length > 0 && <div><b>{angka(h.asing.length)} orang di mesin belum dikenal</b><Catatan>Absennya tidak ikut tersimpan. {kelola ? "Daftarkan dulu, lalu laporannya diperiksa lagi." : "Minta HRD mendaftarkannya dari laporan yang sama."}</Catatan>{kelola && <span className="fi-btnrow fi-btnrow--teks" style={{ marginTop: 6 }}><Button onClick={() => setOrang(true)}>Daftarkan dari laporan ini</Button></span>}<ul style={SEMBUNYI}>{h.asing.map((x) => <li key={x.pin}>{x.pin}{x.nama && `, ${x.nama}`}{x.bagian && `, ${x.bagian}`}</li>)}</ul></div>}</>}
        </DialogIsian>
    );
}
/** Nama yang belum ada di data karyawan sudah tercentang. Yang namanya sama dengan karyawan lama tidak pernah disambungkan sendiri (Q353), dan yang meragukan diisi lewat profilnya. */
function OrangMesin({ asing, jaga, onTutup, onJadi }: { asing: OrangAsing[]; jaga: Jaga; onTutup: () => void; onJadi: (teks: string) => Promise<void> }) {
    const ragu = asing.filter((x) => !x.nama || x.kembar || x.terpasang || x.mirip.length > 1), jelas = asing.filter((x) => !ragu.includes(x)), baru = jelas.filter((x) => !x.mirip.length), lama = jelas.filter((x) => x.mirip.length);
    const [semula] = useState(() => new Set(baru.map((x) => x.pin))), [pilih, setPilih] = useState<ReadonlySet<string>>(semula), [nomor] = useState(() => new Map(baru.map((x) => [x.pin, uuid()]))), terpilih = jelas.filter((x) => pilih.has(x.pin)), semua = baru.every((x) => pilih.has(x.pin));
    const ganti = (pin: string[], ya: boolean) => setPilih((s) => { const b = new Set(s); for (const p of pin) if (ya) b.add(p); else b.delete(p); return b; });
    const satu = (x: OrangAsing, ket: string) => <label key={x.pin} className="fi-check"><input type="checkbox" checked={pilih.has(x.pin)} onChange={(e) => ganti([x.pin], e.target.checked)} /> <span style={{ overflowWrap: "anywhere" }}>{x.nama}<span className="fi-small fi-muted"> {ket}</span></span></label>, ket = (x: OrangAsing) => [`nomor mesin ${x.pin}`, x.bagian].filter(Boolean).join(", "), kotak = { border: 0, padding: 0, margin: 0, minWidth: 0 } as const, gulir = { maxHeight: 260, overflowY: "auto" } as const;
    return (
        <DialogIsian jaga={jaga} terisi={pilih !== semula} open onClose={onTutup} title="Daftarkan dari laporan mesin" description="Nomor mesinnya langsung terpasang. Status kerja dan jabatannya diisi sesudahnya di profil masing-masing." confirmLabel={terpilih.length ? `Simpan ${angka(terpilih.length)} orang` : "Simpan"} confirmDisabled={terpilih.length ? undefined : "Centang dulu orangnya"}
            onConfirm={async () => { const r = await tindak("orangMesin", { orang: terpilih.map((x) => ({ id: x.mirip[0]?.id ?? nomor.get(x.pin), pin: x.pin, nama: x.nama, lama: x.mirip.length > 0 })) }), n = Number(r.baru), m = Number(r.terhubung); await onJadi(`${[n && `${angka(n)} orang didaftarkan`, m && `${angka(m)} disambungkan ke data lamanya`].filter(Boolean).join(", ") || "Semuanya sudah tersimpan sebelumnya"}. Laporannya sudah diperiksa lagi.`); }}>
            {baru.length > 0 && <fieldset style={kotak}><legend className="fi-label" style={{ padding: 0 }}>Belum ada di data karyawan</legend>{baru.length > 1 && <label className="fi-check"><input type="checkbox" checked={semua} onChange={(e) => ganti(baru.map((x) => x.pin), e.target.checked)} /> <b>Semua, {angka(baru.length)} orang</b></label>}<div style={gulir}>{baru.map((x) => satu(x, ket(x)))}</div></fieldset>}
            {lama.length > 0 && <fieldset style={kotak}><legend className="fi-label" style={{ padding: 0 }}>Namanya sama dengan karyawan yang sudah terdaftar</legend><Catatan>Centang hanya bila orangnya memang sama. Bila berbeda, daftarkan sendiri di bagian Karyawan.</Catatan><div style={gulir}>{lama.map((x) => satu(x, `${ket(x)}, sambungkan ke ${x.mirip[0].nomor}`))}</div></fieldset>}
            {ragu.length > 0 && <div><b>{angka(ragu.length)} orang tidak bisa didaftarkan dari sini</b><Catatan>Tanpa nama, atau nama itu dipakai lebih dari satu orang atau nomor mesin. Kalau karyawannya sudah terdaftar, ganti nomor mesin di profilnya. Kalau belum, tambahkan di bagian Karyawan.</Catatan><ul style={SEMBUNYI}>{ragu.map((x) => <li key={x.pin}>{x.pin}{x.nama && `, ${x.nama}`}{x.bagian && `, ${x.bagian}`}{x.terpasang && `, sama dengan ${x.terpasang}`}</li>)}</ul></div>}
        </DialogIsian>
    );
}

type IsiRekap = Awaited<ReturnType<typeof isiRekap>>;
const lama = (m: number) => (m ? `${Math.floor(m / 60) ? `${angka(Math.floor(m / 60))} jam` : ""}${m % 60 ? ` ${m % 60} menit` : ""}`.trim() : "-");
/** Diambil dulu, baru disimpan ke komputer: bila server menolak, sebabnya tampil di dialog dan tidak ada berkas salah yang terunduh. */
async function unduhRekap(bulan: string) {
    const res = await fetch(`/api/karyawan/rekap?bulan=${bulan}&unduh=1`).catch(() => { throw new Error(sebabHttp(0)); });
    if (!res.ok) { const j = await res.json().catch(() => ({})) as { error?: string }; throw new Error(j.error ?? sebabHttp(res.status)); }
    const url = URL.createObjectURL(await res.blob()), a = document.createElement("a"); a.href = url; a.download = `Kehadiran-${bulan}.xlsx`; a.click(); URL.revokeObjectURL(url);
}
function Rekap() {
    const [bulan, setBulan] = useState(() => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 7)), [batas] = useState(bulan), [cari, setCari] = useState(""), [unduh, setUnduh] = useState(false), q = cari.trim().toUpperCase();
    const [load, ulang] = useLoad(useCallback(() => baca(`/api/karyawan/rekap?bulan=${bulan}`, (j) => j as unknown as IsiRekap, "Rekapnya gagal dimuat."), [bulan]), { pertahankan: true }), d = load.data, rows = (d?.rows ?? []).filter((r) => !q || `${r.nama} ${r.nomor} ${r.bagian}`.toUpperCase().includes(q)), { tampil, lagi } = useSebagian(rows, `${bulan}|${q}`);
    return (
        <>
            <Isian><FormField label="Bulan">{(a) => <input {...a} type="month" min="2026-01" max={batas} className="fi-input" value={bulan} onChange={(e) => { if (e.target.value) setBulan(e.target.value); }} />}</FormField><FormField label="Cari">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" placeholder="Nama, nomor, atau bagian" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField></Isian>
            <Tunggu load={load} ulang={ulang} label="Rekap kehadiran" />
            {d && <>
                <ResponsiveTable title="Rekap kehadiran" count={rows.length} rows={tampil} rowKey={(r) => r.id} actions={d.rows.length ? <Button onClick={() => setUnduh(true)}>Unduh Excel</Button> : undefined} empty={{ title: d.rows.length ? "Tidak ada yang cocok" : "Belum ada karyawan pada bulan itu", message: d.rows.length ? "Ubah kata yang dicari." : undefined }}
                    columns={[{ key: "nama", header: "Nama", cell: (r) => <>{r.nama}<div className="fi-small fi-muted">{[r.jabatan, r.bagian].filter(Boolean).join(", ") || r.nomor}</div></> }, { key: "hadir", header: "Hadir", align: "end", cell: (r) => angka(r.hadir) }, { key: "telat", header: "Terlambat", align: "end", cell: (r) => (r.telat ? <>{angka(r.telat)}<div className="fi-small fi-muted">{angka(r.menitTelat)} menit</div></> : "-") }, { key: "cuti", header: "Cuti", align: "end", secondary: true, cell: (r) => r.cuti || "-" }, { key: "izin", header: "Izin", align: "end", secondary: true, cell: (r) => r.izin || "-" }, { key: "sakit", header: "Sakit", align: "end", secondary: true, cell: (r) => r.sakit || "-" }, { key: "belum", header: "Belum ada catatan", align: "end", cell: (r) => r.belum || "-" }, { key: "lembur", header: "Lembur", align: "end", cell: (r) => lama(r.lembur) }]}
                    mobileItem={(r) => <ListItem nama={r.nama} amount={`${angka(r.hadir)} hari`} title={r.jabatan || r.nomor} meta={[r.telat && `terlambat ${r.telat} kali`, r.cuti + r.izin + r.sakit && `tidak masuk ${r.cuti + r.izin + r.sakit} hari`, r.belum && `${r.belum} hari belum ada catatan`, r.lembur && `lembur ${lama(r.lembur)}`].filter(Boolean).join(", ") || "Tanpa catatan lain"} />} />
                {lagi}
                {(d.sebabLembur.length > 0 || d.lemburBelumSelesai > 0) && <Section title="Lembur menurut bagian" subtitle={d.lemburBelumSelesai ? `${angka(d.lemburBelumSelesai)} lembur belum dilaporkan atau diperiksa hasilnya, jadi belum dihitung` : undefined}>{d.sebabLembur.length ? <div className="fi-sect-in"><DaftarNilai label="Lembur menurut bagian dan sebab" items={d.sebabLembur.map((x) => ({ key: `${x.bagian}${x.sebab}`, nama: x.bagian, ket: x.label, nilai: lama(x.menit), ketNilai: `${angka(x.kali)} kali` }))} /></div> : <EmptyState title="Belum ada lembur yang selesai diperiksa" />}</Section>}
            </>}
            <ConfirmDialog open={unduh} onClose={() => setUnduh(false)} title="Unduh rekap kehadiran?" description="Berisi nama dan kehadiran seluruh karyawan bulan itu. Simpan di tempat yang aman." confirmLabel="Unduh Excel" onConfirm={async () => { await unduhRekap(bulan); setUnduh(false); }} />
        </>
    );
}
