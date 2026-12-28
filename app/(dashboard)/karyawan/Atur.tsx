/*
 * Tujuan: Pengaturan bagian Karyawan (owner Q354, Q355, Q357, Q359, Q364, Q366, Q368, Q414): jam kerja dan pemakaiannya, lokasi kantor untuk absen, cuti, pengingat, kepala dan contoh surat, serta contoh daftar pekerjaan.
 * Caller: ./Karyawan. Dependensi: GET ?bagian=atur, POST pola|pakaiPola|akhiriPakai|setelan, lib/form-kontrol/location. Main Functions: Atur (default). Side Effects: HTTP, GPS saat mengambil titik kantor.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, KeyValues, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { PESAN_GPS_KUNJUNGAN, ambilLokasi } from "@/lib/form-kontrol/location";
import { HARI, ISIAN_SURAT, JENIS_RANGKAIAN, JENIS_SURAT, type JamHari, type JenisRangkaian, type JenisSurat } from "@/lib/hr/aturan";
import type { isiAtur } from "@/lib/hr/lihat";
import { tanggalWita } from "@/lib/tampil";
import type { SusunanKini } from "./Isian";
import { Catatan, Pilih, PilihOrang, Tanggal, Tulis, bulat, tindak, useKaryawan, uuid, type Dasar, type Hak } from "./bersama";

type Isi = Awaited<ReturnType<typeof isiAtur>> & { hariIni: string; hak: Hak };
type Pola = Isi["pola"][number];
type Setelan = Isi["setelan"];
type Dialog = { jenis: "pola"; p?: Pola } | { jenis: "pakai" | "kantor" | "cuti" | "kop" } | { jenis: "akhiri"; x: Isi["pakai"][number] } | { jenis: "surat"; j: JenisSurat } | { jenis: "kerja"; j: JenisRangkaian };
const LINGKUP = { semua: "Semua karyawan", bagian: "Satu bagian", orang: "Satu orang" } as const;
/** "Senin sampai Jumat 08.00 sampai 17.00; Sabtu 08.00 sampai 13.00": hari berurutan dengan jam sama disatukan. */
export function jamKalimat(jam: readonly JamHari[]): string {
    const t = (j: JamHari) => (j ? `${j.masuk} sampai ${j.pulang}`.replaceAll(":", ".") : "libur"), h: { dari: number; ke: number; t: string }[] = [];
    jam.forEach((j, i) => { const a = h[h.length - 1]; if (a && a.t === t(j)) a.ke = i; else h.push({ dari: i, ke: i, t: t(j) }); });
    return h.map((x) => `${HARI[x.dari]}${x.ke > x.dari ? ` sampai ${HARI[x.ke]}` : ""} ${x.t}`).join("; ");
}
export default function Atur({ kabar, jaga }: Dasar) {
    const [load, ulang] = useKaryawan<Isi>({ bagian: "atur" }), [susunan] = useKaryawan<SusunanKini>({ bagian: "susunan" }), d = load.data, s = susunan.data, [di, setDi] = useState<Dialog | null>(null), [lama, setLama] = useState(false);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Pengaturan" />;
    const t = d.setelan, jadi = (x: string) => { setDi(null); kabar(x); ulang(); }, form = { jaga, onTutup: () => setDi(null), onJadi: jadi }, simpan = async (x: Partial<Setelan>, teks: string) => { await tindak("setelan", { ...t, ...x }); jadi(teks); }, setel = { jaga, onTutup: () => setDi(null), t, simpan };
    const berlaku = d.pakai.filter((p) => !p.selesai || p.selesai >= d.hariIni), lewat = d.pakai.filter((p) => p.selesai && p.selesai < d.hariIni), tambahPola = <Button onClick={() => setDi({ jenis: "pola" })}>Tambah jam kerja</Button>;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Pengaturan" />
            <Section title="Jam kerja" actions={d.pola.length ? tambahPola : undefined}>{!d.pola.length ? <EmptyState title="Belum ada jam kerja" message="Tanpa jam kerja, keterlambatan tidak dihitung dan hari libur tidak dikenali." action={tambahPola} /> : <ul style={POLOS}>{d.pola.map((p) => <Baris key={p.id} judul={p.nama} ket={`${jamKalimat(p.jam)}. ${p.toleransi ? `Terlambat bila lebih dari ${p.toleransi} menit` : "Tanpa toleransi terlambat"}`} lencana={<span className="fi-btnrow fi-btnrow--teks">{!p.aktif && <StatusBadge tone="neu">Tidak dipakai lagi</StatusBadge>}<Button variant="tertiary" aria-label={`Ubah jam kerja ${p.nama}`} onClick={() => setDi({ jenis: "pola", p })}>Ubah</Button></span>} />)}</ul>}</Section>
            {d.pola.length > 0 && <Section title="Berlaku untuk siapa" subtitle="Yang untuk satu orang mengalahkan yang untuk bagiannya, lalu yang untuk semua" actions={<Button disabled={!s} disabledReason={s ? undefined : "Daftar karyawan masih dimuat"} onClick={() => setDi({ jenis: "pakai" })}>Tetapkan jam kerja</Button>}>
                {!berlaku.length ? <EmptyState title="Belum ditetapkan untuk siapa pun" message="Pilih jam kerja, lalu tetapkan mulai tanggal berapa dan untuk siapa." /> : <ul style={POLOS}>{berlaku.map((p) => <Baris key={p.id} judul={p.lingkup === "semua" ? LINGKUP.semua : p.untuk || "Tidak dikenal"} ket={`${p.pola}, mulai ${tanggalWita(p.mulai)}${p.selesai ? ` sampai ${tanggalWita(p.selesai)}` : ""}`} lencana={<span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`${p.selesai ? "Ubah tanggal berakhir" : "Akhiri"} ${p.pola} untuk ${p.untuk || LINGKUP.semua}`} onClick={() => setDi({ jenis: "akhiri", x: p })}>{p.selesai ? "Ubah tanggal berakhir" : "Akhiri"}</Button></span>}>{p.alasan && <Catatan>{p.alasan}</Catatan>}</Baris>)}</ul>}
                {lewat.length > 0 && <div className="fi-sect-in" style={{ borderTop: "1px solid var(--line)" }}><span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-expanded={lama} onClick={() => setLama(!lama)}>{lama ? "Sembunyikan" : "Lihat"} {angka(lewat.length)} yang sudah berakhir</Button></span>{lama && <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{lewat.map((p) => <li key={p.id}>{p.untuk || LINGKUP.semua}: {p.pola}, {tanggalWita(p.mulai)} sampai {tanggalWita(p.selesai)}</li>)}</ul>}</div>}
            </Section>}
            {d.hak.atur && <>
                <Section title="Lokasi kantor" subtitle="Absen di luar lokasi ini harus menyebut kegiatannya" actions={<Button onClick={() => setDi({ jenis: "kantor" })}>Ubah lokasi</Button>}>{!t.kantor.length ? <EmptyState title="Belum ada lokasi kantor" message="Sebelum diisi, semua absen dianggap di luar kantor." /> : <ul style={POLOS}>{t.kantor.map((k) => <Baris key={k.nama} judul={k.nama} ket={`Sampai ${angka(k.radiusM)} meter dari titiknya`} lencana={<span className="fi-btnrow fi-btnrow--teks"><a className="fi-btn fi-btn--tertiary" aria-label={`Lihat di peta, ${k.nama}`} href={`https://www.google.com/maps?q=${k.lat},${k.lng}`} target="_blank" rel="noreferrer">Lihat di peta</a></span>} />)}</ul>}</Section>
                <Section title="Cuti dan pengingat" actions={<Button onClick={() => setDi({ jenis: "cuti" })}>Ubah</Button>}><div className="fi-sect-in"><KeyValues align="start" items={[["Jatah cuti setahun", t.jatahCuti === null ? "Belum diisi, jadi sisa cuti belum dihitung" : `${t.jatahCuti} hari`], ["Mulai berhak", t.cutiBulanMulai ? `Sesudah bekerja ${t.cutiBulanMulai} bulan` : "Sejak hari pertama"], ["Ingatkan sebelum berakhir", `${[...t.ingat].sort((a, b) => b - a).join(", ")} hari`]]} /></div></Section>
                <Section title="Kepala dan penanda tangan surat" actions={<Button onClick={() => setDi({ jenis: "kop" })}>Ubah</Button>}><div className="fi-sect-in">{!t.kop.perusahaan || !t.kop.penanda || !t.kop.jabatan ? <Catatan>Surat belum bisa diterbitkan sebelum nama perusahaan dan penanda tangannya diisi.</Catatan> : <KeyValues align="start" items={[["Perusahaan", t.kop.perusahaan], ["Alamat", t.kop.alamat || "Belum diisi"], ["Kota", t.kop.kota || "Belum diisi"], ["Penanda tangan", `${t.kop.penanda}, ${t.kop.jabatan}`], ["Kode nomor surat", t.kodeSurat]]} />}</div></Section>
                <Section title="Contoh surat" subtitle="Masih contoh umum sampai diganti dengan bentuk resmi perusahaan"><ul style={POLOS}>{(Object.keys(JENIS_SURAT) as JenisSurat[]).map((j) => <Baris key={j} judul={JENIS_SURAT[j]} ket={t.surat[j].judul} lencana={<span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Ubah contoh ${JENIS_SURAT[j]}`} onClick={() => setDi({ jenis: "surat", j })}>Ubah contoh</Button></span>} />)}</ul></Section>
                <Section title="Contoh daftar pekerjaan" subtitle="Dipakai saat daftar baru dibuat. Yang sudah berjalan tidak ikut berubah"><ul style={POLOS}>{(Object.keys(JENIS_RANGKAIAN) as JenisRangkaian[]).map((j) => <Baris key={j} judul={JENIS_RANGKAIAN[j]} ket={`${t.rangkaian[j].length} pekerjaan`} lencana={<span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Ubah pekerjaannya, ${JENIS_RANGKAIAN[j]}`} onClick={() => setDi({ jenis: "kerja", j })}>Ubah pekerjaannya</Button></span>} />)}</ul></Section>
            </>}
            {di?.jenis === "pola" && <FormPola p={di.p} dipakai={d.pakai.some((x) => x.polaId === di.p?.id)} {...form} />}
            {di?.jenis === "pakai" && s && <FormPakai pola={d.pola.filter((p) => p.aktif)} s={s} {...form} />}
            {di?.jenis === "akhiri" && <FormAkhiri x={di.x} {...form} />}
            {di?.jenis === "kantor" && <FormKantor {...setel} />}
            {di?.jenis === "cuti" && <FormCuti {...setel} />}
            {di?.jenis === "kop" && <FormKop {...setel} />}
            {di?.jenis === "surat" && <FormContoh j={di.j} {...setel} />}
            {di?.jenis === "kerja" && <FormKerja j={di.j} {...setel} />}
        </div>
    );
}
type Bentuk = { jaga: Jaga; onTutup: () => void; onJadi: (teks: string) => void };
type Setel = { jaga: Jaga; onTutup: () => void; t: Setelan; simpan: (x: Partial<Setelan>, teks: string) => Promise<void> };
const beda = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
function FormPola({ p, dipakai, jaga, onTutup, onJadi }: Bentuk & { p?: Pola; dipakai: boolean }) {
    const semula = { nama: p?.nama ?? "", toleransi: String(p?.toleransi ?? 0), aktif: p?.aktif ?? true, jam: p?.jam.map((j) => ({ kerja: j !== null, masuk: j?.masuk ?? "", pulang: j?.pulang ?? "" })) ?? HARI.map((_, i) => ({ kerja: i < 6, masuk: "", pulang: "" })) }, [f, setF] = useState(semula), [id] = useState(() => p?.id ?? uuid()), toleransi = bulat(f.toleransi || "0"), ubah = (i: number, x: Partial<(typeof f.jam)[number]>) => setF({ ...f, jam: f.jam.map((j, n) => (n === i ? { ...j, ...x } : j)) });
    const kerja = f.jam.filter((j) => j.kerja), sama = f.jam.find((j) => j.kerja && j.masuk && j.pulang);
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title={p ? "Ubah jam kerja" : "Tambah jam kerja"} description={dipakai ? "Sudah dipakai, jadi jamnya tidak bisa diubah. Untuk jam yang berbeda, tambah jam kerja baru lalu tetapkan mulai tanggal perubahannya." : "Jam WITA. Pulang yang lebih awal dari masuk berarti pulang keesokan harinya."} confirmLabel="Simpan jam kerja"
            confirmDisabled={!f.nama.trim() ? "Isi namanya" : !kerja.length ? "Pilih sedikitnya satu hari kerja" : kerja.some((j) => !j.masuk || !j.pulang) ? "Isi jam masuk dan pulang tiap hari kerja" : toleransi === null || toleransi < 0 ? "Toleransi diisi angka menit" : undefined}
            onConfirm={async () => { await tindak("pola", { id, nama: f.nama, toleransi, aktif: f.aktif, jam: f.jam.map((j) => (j.kerja ? { masuk: j.masuk, pulang: j.pulang } : null)) }); onJadi(`Jam kerja ${f.nama.trim()} tersimpan.`); }}>
            <Isian><Tulis label="Nama" help="Misalnya Kantor, atau Gudang malam." nilai={f.nama} onUbah={(nama) => setF({ ...f, nama })} />{!dipakai && <Tulis label="Toleransi terlambat (menit)" wajib={false} mode="numeric" maks={3} nilai={f.toleransi} onUbah={(x) => setF({ ...f, toleransi: x })} />}</Isian>
            {dipakai ? <Catatan>{jamKalimat(p!.jam)}</Catatan> : <div className="grid gap-2">{f.jam.map((j, i) => (
                <div key={i} className="grid grid-cols-2 items-center gap-2 sm:grid-cols-[104px_132px_132px]"><label className={`fi-check${j.kerja ? " col-span-2 sm:col-span-1" : ""}`}><input type="checkbox" checked={j.kerja} onChange={(e) => ubah(i, { kerja: e.target.checked })} /> {HARI[i]}</label>
                    {j.kerja ? <><input type="time" className="fi-input" aria-label={`Masuk ${HARI[i]}`} value={j.masuk} onChange={(e) => ubah(i, { masuk: e.target.value })} /><input type="time" className="fi-input" aria-label={`Pulang ${HARI[i]}`} value={j.pulang} onChange={(e) => ubah(i, { pulang: e.target.value })} /></> : <span className="fi-small fi-muted">Libur</span>}</div>))}
                {sama && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={() => setF({ ...f, jam: f.jam.map((j) => (j.kerja && !j.masuk && !j.pulang ? { ...j, masuk: sama.masuk, pulang: sama.pulang } : j)) })}>Samakan hari yang masih kosong</Button></span>}</div>}
            {p && <label className="fi-check"><input type="checkbox" checked={f.aktif} onChange={(e) => setF({ ...f, aktif: e.target.checked })} /> Masih dipakai</label>}
        </DialogIsian>
    );
}
function FormPakai({ pola, s, jaga, onTutup, onJadi }: Bentuk & { pola: Pola[]; s: SusunanKini }) {
    const semula = { polaId: "", lingkup: "", lingkupId: "", mulai: "", selesai: "", alasan: "" }, [f, setF] = useState(semula), [id] = useState(uuid), ada = (x: Partial<typeof f>) => setF({ ...f, ...x });
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title="Tetapkan jam kerja" confirmLabel="Tetapkan" confirmDisabled={!f.polaId ? "Pilih jam kerjanya" : !f.lingkup || (f.lingkup !== "semua" && !f.lingkupId) ? "Pilih berlaku untuk siapa" : !f.mulai ? "Isi tanggal mulainya" : undefined} onConfirm={async () => { await tindak("pakaiPola", { id, ...f, lingkupId: f.lingkup === "semua" ? null : f.lingkupId, selesai: f.selesai || null }); onJadi("Jam kerja sudah ditetapkan."); }}>
            <Isian><Pilih label="Jam kerja" isi={pola.map((p) => [p.id, p.nama] as const)} nilai={f.polaId} onUbah={(polaId) => ada({ polaId })} /><Pilih label="Berlaku untuk" isi={Object.entries(LINGKUP)} nilai={f.lingkup} onUbah={(lingkup) => ada({ lingkup, lingkupId: "" })} />
                {f.lingkup === "bagian" && <Pilih label="Bagian" isi={s.bagian.filter((b) => b.aktif).map((b) => [b.id, b.nama] as const)} help={s.bagian.length ? undefined : "Buat dulu bagiannya di Susunan."} nilai={f.lingkupId} onUbah={(lingkupId) => ada({ lingkupId })} />}{f.lingkup === "orang" && <PilihOrang label="Karyawan" orang={s.orang} nilai={f.lingkupId} onUbah={(lingkupId) => ada({ lingkupId })} />}
                <Tanggal label="Mulai tanggal" nilai={f.mulai} onUbah={(mulai) => ada({ mulai })} /><Tanggal label="Sampai tanggal" wajib={false} help="Kosongkan bila berlaku seterusnya." dari={f.mulai || undefined} nilai={f.selesai} onUbah={(selesai) => ada({ selesai })} /></Isian>
            <IsianPanjang label="Keterangan" maks={300} nilai={f.alasan} onUbah={(alasan) => ada({ alasan })} />
        </DialogIsian>
    );
}
function FormAkhiri({ x, jaga, onTutup, onJadi }: Bentuk & { x: Isi["pakai"][number] }) {
    const [selesai, setSelesai] = useState(x.selesai ?? "");
    return <DialogIsian jaga={jaga} terisi={selesai !== (x.selesai ?? "")} open onClose={onTutup} title="Kapan jam kerja ini berakhir?" description={`${x.pola} untuk ${x.untuk || LINGKUP.semua.toLowerCase()}, mulai ${tanggalWita(x.mulai)}.`} cancelLabel="Kembali" confirmLabel="Simpan tanggal" confirmDisabled={selesai ? undefined : "Isi hari terakhirnya"} onConfirm={async () => { await tindak("akhiriPakai", { id: x.id, selesai }); onJadi(`Jam kerja itu berakhir ${tanggalWita(selesai)}.`); }}><Tanggal label="Hari terakhir berlaku" dari={x.mulai} nilai={selesai} onUbah={setSelesai} /></DialogIsian>;
}
type KantorIsian = { nama: string; titik: string; radiusM: string };
const uraiTitik = (s: string) => { const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(s); return m ? { lat: Number(m[1]), lng: Number(m[2]) } : null; };
function FormKantor({ t, jaga, onTutup, simpan }: Setel) {
    const semula: KantorIsian[] = t.kantor.length ? t.kantor.map((k) => ({ nama: k.nama, titik: `${k.lat}, ${k.lng}`, radiusM: String(k.radiusM) })) : [{ nama: "", titik: "", radiusM: "100" }], [f, setF] = useState(semula), [sibuk, setSibuk] = useState(-1), [galat, setGalat] = useState(""), ubah = (i: number, x: Partial<KantorIsian>) => setF((l) => l.map((k, n) => (n === i ? { ...k, ...x } : k)));
    async function diSini(i: number) { setSibuk(i); setGalat(""); const r = await ambilLokasi(); if ("galat" in r) setGalat(PESAN_GPS_KUNJUNGAN[r.galat]); else ubah(i, { titik: `${r.coords.lat.toFixed(6)}, ${r.coords.lng.toFixed(6)}` }); setSibuk(-1); }
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title="Lokasi kantor" description="Titiknya bisa disalin dari Google Maps, atau diambil sambil berdiri di kantornya." confirmLabel="Simpan lokasi" confirmDisabled={f.some((k) => !k.nama.trim() || !uraiTitik(k.titik) || !bulat(k.radiusM)) ? "Lengkapi nama, titik, dan jarak tiap kantor" : undefined} onConfirm={() => simpan({ kantor: f.map((k) => ({ nama: k.nama.trim(), ...uraiTitik(k.titik)!, radiusM: Number(k.radiusM) })) }, "Lokasi kantor tersimpan.")}>
            {galat && <MessageStrip tone="neg">{galat}</MessageStrip>}
            {f.map((k, i) => <fieldset key={i} className="grid gap-2" style={{ border: 0, borderTop: i ? "1px solid var(--line)" : 0, padding: i ? "12px 0 0" : 0, margin: 0, minWidth: 0 }}><legend className="sr-only">Kantor {i + 1}</legend><Isian><Tulis label="Nama kantor" nilai={k.nama} onUbah={(nama) => ubah(i, { nama })} /><Tulis label="Jarak yang diterima (meter)" mode="numeric" maks={4} help="20 sampai 2.000 meter." nilai={k.radiusM} onUbah={(radiusM) => ubah(i, { radiusM })} /></Isian><Tulis label="Titik di peta" maks={60} help="Contoh bentuknya: -5.147665, 119.432731" nilai={k.titik} onUbah={(titik) => ubah(i, { titik })} /><span className="fi-btnrow fi-btnrow--teks"><Button busy={sibuk === i} disabled={sibuk >= 0} onClick={() => void diSini(i)}>Pakai lokasi saya sekarang</Button><Button variant="tertiary" aria-label={`Hapus kantor ${k.nama || i + 1}`} onClick={() => setF(f.filter((_, n) => n !== i))}>Hapus</Button></span></fieldset>)}
            <span className="fi-btnrow fi-btnrow--teks"><Button onClick={() => setF([...f, { nama: "", titik: "", radiusM: "100" }])}>Tambah kantor</Button></span>
        </DialogIsian>
    );
}
function FormCuti({ t, jaga, onTutup, simpan }: Setel) {
    const semula = { jatah: t.jatahCuti === null ? "" : String(t.jatahCuti), bulan: String(t.cutiBulanMulai), ingat: t.ingat.join(", ") }, [f, setF] = useState(semula), jatahCuti = f.jatah.trim() ? bulat(f.jatah) : null, cutiBulanMulai = bulat(f.bulan), ingat = f.ingat.split(",").map((x) => bulat(x));
    return <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title="Cuti dan pengingat" confirmLabel="Simpan" confirmDisabled={(f.jatah.trim() && jatahCuti === null) || cutiBulanMulai === null ? "Jatah dan bulannya diisi angka" : ingat.some((x) => !x) ? "Hari pengingat diisi angka yang dipisah koma" : undefined} onConfirm={() => simpan({ jatahCuti, cutiBulanMulai: cutiBulanMulai!, ingat: ingat as number[] }, "Aturan cuti dan pengingat tersimpan.")}><Isian><Tulis label="Jatah cuti setahun (hari)" wajib={false} mode="numeric" maks={2} help="Kosongkan bila belum diputuskan." nilai={f.jatah} onUbah={(jatah) => setF({ ...f, jatah })} /><Tulis label="Berhak sesudah bekerja (bulan)" mode="numeric" maks={2} nilai={f.bulan} onUbah={(bulan) => setF({ ...f, bulan })} /></Isian><Tulis label="Ingatkan berapa hari sebelum berakhir" help="Untuk kontrak, masa percobaan, dan dokumen. Pisahkan dengan koma." nilai={f.ingat} onUbah={(x) => setF({ ...f, ingat: x })} /></DialogIsian>;
}
function FormKop({ t, jaga, onTutup, simpan }: Setel) {
    const semula = { ...t.kop, kodeSurat: t.kodeSurat }, [f, setF] = useState(semula), ada = (x: Partial<typeof f>) => setF({ ...f, ...x });
    return <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title="Kepala dan penanda tangan surat" confirmLabel="Simpan" confirmDisabled={!f.perusahaan.trim() || !f.penanda.trim() || !f.jabatan.trim() || !f.kodeSurat.trim() ? "Isi perusahaan, penanda tangan, jabatannya, dan kode suratnya" : undefined} onConfirm={() => { const { kodeSurat, ...kop } = f; return simpan({ kop, kodeSurat }, "Kepala surat tersimpan."); }}><Tulis label="Nama perusahaan" maks={120} nilai={f.perusahaan} onUbah={(perusahaan) => ada({ perusahaan })} /><Tulis label="Alamat" wajib={false} maks={240} nilai={f.alamat} onUbah={(alamat) => ada({ alamat })} /><Isian><Tulis label="Kota di tanggal surat" wajib={false} maks={60} nilai={f.kota} onUbah={(kota) => ada({ kota })} /><Tulis label="Kode nomor surat" maks={20} help="Misalnya HRD, menjadi 001/HRD/I/2027." nilai={f.kodeSurat} onUbah={(kodeSurat) => ada({ kodeSurat })} /><Tulis label="Penanda tangan" maks={120} nilai={f.penanda} onUbah={(penanda) => ada({ penanda })} /><Tulis label="Jabatan penanda tangan" nilai={f.jabatan} onUbah={(jabatan) => ada({ jabatan })} /></Isian></DialogIsian>;
}
function FormContoh({ j, t, jaga, onTutup, simpan }: Setel & { j: JenisSurat }) {
    const semula = t.surat[j], [f, setF] = useState(semula);
    return <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title={`Contoh ${JENIS_SURAT[j].toLowerCase()}`} description={`Yang di dalam kurung kurawal diisi otomatis: ${ISIAN_SURAT.map((x) => `{${x}}`).join(", ")}. {isi} ditulis petugas saat membuat surat.`} confirmLabel="Simpan contoh" confirmDisabled={!f.judul.trim() || !f.isi.trim() ? "Isi judul dan isinya" : undefined} onConfirm={() => simpan({ surat: { ...t.surat, [j]: f } }, "Contoh surat tersimpan.")}><Tulis label="Judul" maks={120} nilai={f.judul} onUbah={(judul) => setF({ ...f, judul })} /><IsianPanjang label="Isi" required baris={14} maks={6000} nilai={f.isi} onUbah={(isi) => setF({ ...f, isi })} /></DialogIsian>;
}
/** Satu baris satu pekerjaan, "Bagian: pekerjaan", supaya mudah disalin dari catatan yang sudah ada. */
function FormKerja({ j, t, jaga, onTutup, simpan }: Setel & { j: JenisRangkaian }) {
    const semula = t.rangkaian[j].map((x) => `${x.bagian}: ${x.isi}`).join("\n"), [f, setF] = useState(semula), rows = f.split("\n").map((x) => x.trim()).filter(Boolean).map((x) => { const i = x.indexOf(":"); return { bagian: i > 0 ? x.slice(0, i).trim() : "", isi: i > 0 ? x.slice(i + 1).trim() : "" }; }), salah = rows.findIndex((x) => !x.bagian || !x.isi);
    return <DialogIsian jaga={jaga} terisi={f !== semula} open onClose={onTutup} title={`Pekerjaan ${JENIS_RANGKAIAN[j].toLowerCase()}`} confirmLabel="Simpan daftar" confirmDisabled={!rows.length ? "Isi sedikitnya satu pekerjaan" : salah >= 0 ? `Baris ${salah + 1} belum menyebut bagiannya` : undefined} onConfirm={() => simpan({ rangkaian: { ...t.rangkaian, [j]: rows } }, "Contoh daftar pekerjaan tersimpan.")}><IsianPanjang label="Satu baris satu pekerjaan" required baris={12} maks={12000} help="Tulis bagiannya, titik dua, lalu pekerjaannya. Bagian Atasan, Atasan lama, dan Atasan baru langsung ditujukan ke atasannya." nilai={f} onUbah={setF} /></DialogIsian>;
}
