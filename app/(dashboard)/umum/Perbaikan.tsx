/*
 * Tujuan: Laporan rusak dan perbaikannya (owner Q524-Q533): yang berbahaya dan yang menghentikan pekerjaan lebih dulu, beserta biaya dari pembelian dan suku cadangnya.
 * Caller: ./Umum. Dependensi: GET ?bagian=perbaikan|rusak|aset|barang, POST lapor|langkahRusak|minta|gerak /api/umum, ./Isian. Main Functions: Perbaikan (default), RinciPerbaikan. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Pilih, Tanggal, Tulis, uuid } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { BarisPonsel } from "@/app/(dashboard)/pengiriman/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, KeyValues, MessageStrip, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { KELOMPOK_ASET, type Kondisi } from "@/lib/umum/aturan";
import { KONDISI_PAKAI } from "./Aset";
import { Foto, LencanaMinta, LencanaPrioritas, LencanaRusak, Riwayat, angka, jml, jumlahIsian, tindak, uang, useUmum, type Dasar, type IsiAset, type IsiBarang, type IsiPerbaikan, type IsiRinciRusak, type Satu } from "./bersama";
import { FormLapor, FormMinta } from "./Isian";

type R = IsiPerbaikan["rows"][number];
const TAMPIL = { jalan: "Belum selesai", pastikan: "Menunggu pelapor", semua: "Semua, 180 hari terakhir" } as const;
type Tampil = keyof typeof TAMPIL;
const apa = (r: Pick<R, "kode" | "nama" | "lokasi">) => (r.kode ? `${r.kode} ${r.nama}` : r.lokasi);
export default function Perbaikan({ kabar, jaga, buka }: Dasar) {
    const [load, ulang] = useUmum<IsiPerbaikan>({ bagian: "perbaikan" }), d = load.data, [mana, setMana] = useState<Tampil>("jalan"), [baru, setBaru] = useState(false);
    const rows = (d?.rows ?? []).filter((r) => (mana === "semua" ? true : mana === "pastikan" ? r.status === "selesai" : r.status === "dilapor" || r.status === "ditangani")), { tampil, lagi } = useSebagian(rows, mana);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Perbaikan" />;
    const lihat = (r: R) => buka({ bagian: "perbaikan", id: r.id }), lencana = (r: R) => <span className="flex flex-wrap gap-1">{(r.status === "dilapor" || r.status === "ditangani") && <LencanaPrioritas p={r.prioritas} />}<LencanaRusak s={r.status} /></span>;
    const ket = (r: R) => [r.lewat > 0 && `Lewat target ${angka(r.lewat)} hari`, r.ulangan?.berulang && `Rusak ${angka(r.ulangan.kali)} kali dalam 180 hari`, (r.garansiAset || r.garansiLalu) && "Masih garansi"].filter(Boolean).join(". ");
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Perbaikan" />
            <div style={{ maxWidth: 260 }}><Pilih label="Tampilkan" wajib={false} kosong="" isi={Object.entries(TAMPIL)} nilai={mana} onUbah={(x) => setMana(x as Tampil)} /></div>
            <ResponsiveTable title="Laporan rusak" count={rows.length} rows={tampil} rowKey={(r) => r.id} actions={d.hak.kelola ? <Button onClick={() => setBaru(true)}>Laporkan kerusakan</Button> : undefined}
                empty={mana === "jalan" ? { title: "Tidak ada kerusakan yang belum selesai", message: "Laporan karyawan dari Halaman Saya tampil di sini." } : { title: "Belum ada laporan", action: <Button onClick={() => setMana("jalan")}>Tampilkan yang belum selesai</Button> }}
                columns={[{ key: "apa", header: "Yang rusak", cell: (r) => <><a href={`/umum?bagian=perbaikan&id=${r.id}`} onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); lihat(r); }}>{apa(r)}</a><div className="fi-small" style={{ overflowWrap: "anywhere" }}>{r.gejala}</div><div className="fi-small fi-muted">{r.nomor}{r.kode && r.lokasi ? `, ${r.lokasi}` : ""}</div></> }, { key: "siapa", header: "Pelapor", secondary: true, cell: (r) => <>{r.oleh}<div className="fi-small fi-muted">{waktuWita(r.pada)} WITA</div></> }, { key: "kerja", header: "Dikerjakan", secondary: true, cell: (r) => (r.pelaksana ? <>{r.pelaksana}{r.janji && <div className="fi-small fi-muted">sampai {tanggalWita(r.janji)}</div>}</> : <span className="fi-muted">Belum</span>) }, { key: "status", header: "Keadaan", cell: (r) => <>{lencana(r)}{ket(r) && <div className="fi-small fi-muted">{ket(r)}</div>}</> }]}
                mobileItem={(r) => <BarisPonsel nama={apa(r)} title={r.gejala} meta={[r.nomor, r.oleh, ket(r)].filter(Boolean).join(". ")} badge={lencana(r)} href={`/umum?bagian=perbaikan&id=${r.id}`} onClick={() => lihat(r)} />} />
            {lagi}
            {baru && <LaporPetugas jaga={jaga} onTutup={() => setBaru(false)} onJadi={(t) => { setBaru(false); kabar(t); ulang(); }} />}
        </div>
    );
}
function LaporPetugas(p: Bentuk) {
    const [load, ulang] = useUmum<IsiAset>({ bagian: "aset" });
    return load.data ? <FormLapor {...p} kirim={tindak} aset={load.data.rows.filter((a) => a.kondisi !== "hilang" && a.kondisi !== "dilepas").map((a) => [a.id, `${a.kode} ${a.plat ?? a.nama}${a.pemegang ? `, ${a.pemegang}` : ""}`] as const)} /> : <Tunggu load={load} ulang={ulang} label="Daftar aset" />;
}

type Rinci = IsiRinciRusak;
type Langkah = "tangani" | "selesai" | "setuju" | "ulang" | "batal" | "catat";
export function RinciPerbaikan({ id, kabar, jaga, buka, onKembali }: Satu) {
    const [load, ulang] = useUmum<Rinci>({ bagian: "rusak", id }), r = load.data, [di, setDi] = useState<Langkah | "biaya" | "suku" | null>(null);
    if (!r) return load.status === "galat" ? <><Tunggu load={load} ulang={ulang} label="Laporan rusak" /><Button onClick={onKembali}>Kembali ke daftar</Button></> : <Tunggu load={load} ulang={ulang} label="Laporan rusak" />;
    const tutup = () => setDi(null), form = { jaga, onTutup: tutup, onJadi: (t: string) => { tutup(); kabar(t); ulang(); } }, { kelola } = r.hak, jalan = r.status === "dilapor" || r.status === "ditangani", garansi = r.garansiAset ? `Garansi pembelian sampai ${tanggalWita(r.garansiAset)}.` : r.garansiLalu ? `Perbaikan sebelumnya masih digaransi: ${r.garansiLalu}.` : "";
    return (
        <div className="grid gap-4">
            <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={onKembali}>Kembali ke daftar</Button></span>
            <Tunggu load={load} ulang={ulang} label="Laporan rusak" />
            {jalan && garansi && <MessageStrip tone="info" title="Masih garansi.">{garansi} Tanyakan dulu sebelum membayar perbaikan.</MessageStrip>}
            <Section title={`${r.nomor} ${apa(r)}`} subtitle={<span className="flex flex-wrap gap-1">{jalan && <LencanaPrioritas p={r.prioritas} />}<LencanaRusak s={r.status} /></span>}>
                <div className="fi-sect-in">
                    <p style={{ margin: 0, overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>{r.gejala}</p>
                    <KeyValues align="start" items={[["Pelapor", `${r.oleh}, ${waktuWita(r.pada)} WITA`], ["Tempat", r.lokasi || "Belum diisi"], ...(r.kelompok ? [["Kelompok", KELOMPOK_ASET[r.kelompok]] as [string, string]] : []), ["Akibatnya", [r.berhenti ? (r.cadangan ? "Pekerjaan memakai pengganti sementara" : "Pekerjaan terhenti") : "Pekerjaan tetap berjalan", r.bahaya && "berbahaya bagi orang"].filter(Boolean).join(", ")], ["Dikerjakan", r.pelaksana ? `${r.pelaksana}, dipantau ${r.pic}` : "Belum ditangani"], ...(r.janji && jalan ? [["Diperkirakan selesai", tanggalWita(r.janji)] as [string, string]] : []), ...(r.sebab ? [["Penyebab", r.sebab], ["Yang dikerjakan", r.tindakan]] as [string, string][] : []), ...(r.garansiSampai ? [["Garansi perbaikan sampai", tanggalWita(r.garansiSampai)] as [string, string]] : []), ["Biaya", r.biaya ? uang(r.biaya) : "Belum ada"]]} />
                    {r.tutupKet && <Catatan>{r.tutupKet}</Catatan>}
                    <span className="fi-btnrow">
                        {kelola && r.status === "dilapor" && <Button variant="primary" onClick={() => setDi("tangani")}>Tangani</Button>}
                        {kelola && r.status === "ditangani" && <Button variant="primary" onClick={() => setDi("selesai")}>Catat selesai</Button>}
                        {kelola && r.status === "ditangani" && <><Button onClick={() => setDi("biaya")}>Ajukan biaya</Button><Button onClick={() => setDi("suku")}>Pakai suku cadang</Button></>}
                        {kelola && r.status === "selesai" && <><Button onClick={() => setDi("setuju")}>Tutup tanpa kepastian pelapor</Button><Button variant="tertiary" onClick={() => setDi("ulang")}>Buka lagi</Button></>}
                        {kelola && (jalan || r.status === "selesai") && <Button variant="tertiary" onClick={() => setDi("catat")}>Tambah catatan</Button>}
                        <Foto id={r.fotoId} untuk={r.nomor} />{r.asetId && <Button variant="tertiary" onClick={() => buka({ bagian: "aset", id: r.asetId! })}>Buka asetnya</Button>}
                        {kelola && jalan && <Button variant="tertiary" onClick={() => setDi("batal")}>Batalkan laporan</Button>}
                    </span>
                </div>
            </Section>
            {(r.minta.length > 0 || r.suku.length > 0) && <Section title="Biaya perbaikan" subtitle={uang(r.biaya)}><ul style={POLOS}>
                {r.minta.map((m) => <Baris key={m.id} judul={`${jml(m.jumlah, m.satuan)} ${m.nama}`} ket={[m.nomor, m.nilai !== null && uang(m.nilai)].filter(Boolean).join(", ")} lencana={<LencanaMinta s={m.status} />} />)}
                {r.suku.map((s) => <Baris key={s.id} judul={`${jml(s.jumlah, s.satuan)} ${s.nama}`} ket={[s.harga === null ? "Harganya belum tercatat" : uang(s.jumlah * s.harga), `diambil ${waktuWita(s.pada)} WITA`].join(", ")} lencana={<StatusBadge tone="neu">Dari persediaan</StatusBadge>} />)}
            </ul></Section>}
            <Riwayat rows={r.jejak} />
            {di === "biaya" && <FormMinta kirim={tindak} hariIni={r.hariIni} barang={[]} awal={{ jenis: "jasa", rusakId: r.id, untuk: `${r.nomor} ${apa(r)}`, alasan: r.gejala.slice(0, 300) }} {...form} />}
            {di === "suku" && <PakaiSuku r={r} {...form} />}
            {di === "tangani" && <Tangani r={r} {...form} />}
            {di === "selesai" && <Selesaikan r={r} {...form} />}
            {(di === "setuju" || di === "ulang" || di === "batal" || di === "catat") && <Beralasan r={r} langkah={di} {...form} />}
        </div>
    );
}
function Tangani({ r, jaga, onTutup, onJadi }: Bentuk & { r: Rinci }) {
    const [pelaksana, setPelaksana] = useState(""), [janji, setJanji] = useState(""), [ket, setKet] = useState("");
    return <DialogIsian jaga={jaga} terisi={pelaksana !== "" || janji !== "" || ket !== ""} open onClose={onTutup} title={`Tangani ${r.nomor}`} description={apa(r)} confirmLabel="Simpan" confirmDisabled={!pelaksana.trim() ? "Isi siapa yang mengerjakan" : janji && janji < r.hariIni ? "Tanggal selesainya paling cepat hari ini" : undefined} onConfirm={async () => { await tindak("langkahRusak", { id: r.id, langkah: "tangani", pelaksana, janji: janji || null, ket }); onJadi(`${r.nomor} mulai ditangani.`); }}><Tulis label="Dikerjakan oleh" maks={100} help="Petugas sendiri, atau nama bengkel dan teknisinya." nilai={pelaksana} onUbah={setPelaksana} /><Tanggal label="Diperkirakan selesai" wajib={false} dari={r.hariIni} help="Terbaca pelapornya." nilai={janji} onUbah={setJanji} /><IsianPanjang label="Catatan" maks={500} nilai={ket} onUbah={setKet} /></DialogIsian>;
}
function Selesaikan({ r, jaga, onTutup, onJadi }: Bentuk & { r: Rinci }) {
    const [f, setF] = useState({ sebab: "", tindakan: "", garansi: "", kondisi: "" as Kondisi | "" }), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), biaya = r.minta.find((m) => m.status === "diajukan" || m.status === "dibeli");
    const kurang = biaya ? `${biaya.nomor} belum datang atau dibatalkan` : !f.sebab.trim() ? "Isi penyebabnya" : !f.tindakan.trim() ? "Isi yang dikerjakan" : r.asetId && !f.kondisi ? "Pilih kondisi sesudah diperbaiki" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={Boolean(f.sebab || f.tindakan || f.garansi || f.kondisi)} open onClose={onTutup} title={`${r.nomor} sudah selesai?`} description="Pelapornya memastikan hasilnya sesudah ini." confirmLabel="Catat selesai" confirmDisabled={kurang} onConfirm={async () => { await tindak("langkahRusak", { id: r.id, langkah: "selesai", sebab: f.sebab, tindakan: f.tindakan, garansiSampai: f.garansi || null, kondisi: f.kondisi }); onJadi(`${r.nomor} selesai, menunggu pelapor memastikan.`); }}>
            <IsianPanjang label="Penyebab" required maks={600} nilai={f.sebab} onUbah={(sebab) => ada({ sebab })} /><IsianPanjang label="Yang dikerjakan" required maks={1000} help="Termasuk suku cadang yang diganti." nilai={f.tindakan} onUbah={(tindakan) => ada({ tindakan })} />
            <Isian>{r.asetId && <Pilih label="Kondisi sesudah diperbaiki" isi={KONDISI_PAKAI} nilai={f.kondisi} onUbah={(x) => ada({ kondisi: x as Kondisi })} />}<Tanggal label="Garansi perbaikan sampai" wajib={false} dari={r.hariIni} nilai={f.garansi} onUbah={(garansi) => ada({ garansi })} /></Isian>
        </DialogIsian>
    );
}
const ISI = { setuju: ["Tutup tanpa kepastian pelapor?", "Tutup laporan", "ditutup"], ulang: ["Buka lagi laporan ini?", "Buka lagi", "dibuka lagi"], batal: ["Batalkan laporan ini?", "Batalkan laporan", "dibatalkan"], catat: ["Tambah catatan", "Simpan catatan", "ditambah catatan"] } as const;
function Beralasan({ r, langkah, jaga, onTutup, onJadi }: Bentuk & { r: Rinci; langkah: keyof typeof ISI }) {
    const [ket, setKet] = useState(""), [judul, tombol, jadi] = ISI[langkah];
    return <DialogIsian jaga={jaga} terisi={ket !== ""} open onClose={onTutup} title={judul} description={`${r.nomor} ${apa(r)}`} cancelLabel="Kembali" tone={langkah === "batal" ? "negative" : "primary"} confirmLabel={tombol} confirmDisabled={ket.trim() ? undefined : langkah === "catat" ? "Tulis catatannya" : "Tulis alasannya"} onConfirm={async () => { await tindak("langkahRusak", { id: r.id, langkah, ket }); onJadi(`${r.nomor} ${jadi}.`); }}><IsianPanjang label={langkah === "ulang" ? "Yang masih rusak" : langkah === "catat" ? "Catatan" : "Alasan"} required baris={3} maks={1000} nilai={ket} onUbah={setKet} /></DialogIsian>;
}
function PakaiSuku({ r, jaga, onTutup, onJadi }: Bentuk & { r: Rinci }) {
    const [load, ulang] = useUmum<IsiBarang>({ bagian: "barang" }), rows = (load.data?.rows ?? []).filter((b) => b.aktif && b.sisa > 0), [id] = useState(uuid), [barangId, setBarang] = useState(""), [isi, setIsi] = useState(""), b = rows.find((x) => x.id === barangId), jumlah = jumlahIsian(isi);
    return (
        <DialogIsian jaga={jaga} terisi={barangId !== "" || isi !== ""} open onClose={onTutup} title={`Pakai suku cadang untuk ${r.nomor}`} description="Persediaannya berkurang, dan nilainya masuk biaya perbaikan ini." confirmLabel="Simpan" confirmDisabled={!b ? "Pilih barangnya" : !jumlah ? "Isi jumlahnya" : jumlah > b.sisa ? `Sisanya hanya ${jml(b.sisa, b.satuan)}` : undefined} onConfirm={async () => { await tindak("gerak", { id, barangId, jenis: "keluar", jumlah, rusakId: r.id, ket: "" }); onJadi("Suku cadang tercatat."); }}>
            {load.data ? rows.length ? <Pilih label="Barang" isi={rows.map((x) => [x.id, `${x.nama}, sisa ${jml(x.sisa, x.satuan)}`] as const)} nilai={barangId} onUbah={setBarang} /> : <MessageStrip tone="info" title="Persediaannya kosong.">Ajukan biaya untuk membelinya.</MessageStrip> : <Tunggu load={load} ulang={ulang} label="Barang kantor" />}
            <Tulis label={b ? `Jumlah (${b.satuan})` : "Jumlah"} mode="decimal" maks={12} nilai={isi} onUbah={setIsi} />
        </DialogIsian>
    );
}
