/*
 * Tujuan: Barang kantor (owner Q492-Q496): sisa, pemakaian, dan yang sebaiknya dibeli; mencatat yang keluar, masuk, kembali, dan hasil hitung. Saran beli tidak pernah menjadi permintaan sendiri.
 * Caller: ./Umum. Dependensi: GET ?bagian=barang|gerak, POST barang|gerak|minta /api/umum, ./Isian. Main Functions: Barang (default), RinciBarang. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { beda } from "@/app/(dashboard)/gaji/bersama";
import { Catatan, Pilih, PilihOrang, Tulis, daftarIsi, uuid } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { BarisPonsel } from "@/app/(dashboard)/pengiriman/bersama";
import { Tunggu, angkaIsian, keIsian, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, KeyValues, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { JENIS_BARANG, JENIS_GERAK, type JenisBarang, type JenisGerak } from "@/lib/umum/aturan";
import { angka, jml, jumlahIsian, tindak, uang, usePilihan, useUmum, type Dasar, type IsiBarang, type IsiGerak, type Satu } from "./bersama";
import { FormMinta } from "./Isian";

type B = IsiBarang["rows"][number];
type Di = { jenis: "daftar"; b?: B } | { jenis: "gerak"; b: B; awal: JenisGerak } | { jenis: "minta"; b: B };
/** Lencana hanya untuk yang perlu tindakan. */
const lencana = (b: B) => (!b.aktif ? <StatusBadge tone="neu">Tidak dipakai lagi</StatusBadge> : b.kurang > 0 ? <StatusBadge tone={b.sisa <= 0 ? "neg" : "warn"}>{b.sisa <= 0 ? "Habis" : "Perlu dibeli"}</StatusBadge> : null);
const cukup = (b: B) => (b.cukup === null ? (b.pakai > 0 ? "Catatannya belum 14 hari" : "Belum ada pemakaian") : b.cukup > 365 ? "Lebih dari setahun" : `±${angka(b.cukup)} hari`);
const saran = (b: B) => (b.kurang > 0 ? `Beli ${jml(b.kurang, b.satuan)}` : b.dipesan > 0 ? `${jml(b.dipesan, b.satuan)} sedang diminta` : "");
export default function Barang({ kabar, jaga, buka }: Dasar) {
    const [load, ulang] = useUmum<IsiBarang>({ bagian: "barang" }), d = load.data, [cari, setCari] = useState(""), [hanya, setHanya] = useState(false), [di, setDi] = useState<Di | null>(null), q = cari.trim().toUpperCase();
    const rows = (d?.rows ?? []).filter((b) => (!hanya || b.kurang > 0) && (!q || `${b.nama} ${b.lokasi}`.toUpperCase().includes(q))), { tampil, lagi } = useSebagian(rows, `${q}|${hanya}`);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Barang kantor" />;
    const perlu = d.rows.filter((b) => b.kurang > 0).length, tutup = () => setDi(null), form = { jaga, onTutup: tutup, onJadi: (t: string) => { tutup(); kabar(t); ulang(); } }, tambah = d.hak.kelola && <Button onClick={() => setDi({ jenis: "daftar" })}>Daftarkan barang</Button>, lihat = (b: B) => buka({ bagian: "barang", id: b.id });
    const aksi = (b: B) => d.hak.kelola && b.aktif && <span className="fi-btnrow fi-btnrow--teks"><Button aria-label={`Catat keluar ${b.nama}`} onClick={() => setDi({ jenis: "gerak", b, awal: "keluar" })}>Catat keluar</Button>{b.kurang > 0 && <Button variant="tertiary" aria-label={`Minta ${b.nama} dibelikan`} onClick={() => setDi({ jenis: "minta", b })}>Minta dibelikan</Button>}</span>;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Barang kantor" />
            {d.rows.length > 10 && <div style={{ maxWidth: 360 }}><FormField label="Cari barang">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" placeholder="Nama atau tempat simpan" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField></div>}
            {perlu > 0 && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={() => setHanya(!hanya)}>{hanya ? "Tampilkan semua barang" : `${angka(perlu)} barang perlu dibeli`}</Button></span>}
            <ResponsiveTable title="Barang kantor" count={rows.length} actions={tambah || undefined} rows={tampil} rowKey={(b) => b.id}
                empty={d.rows.length ? { title: "Tidak ada yang cocok", message: "Ubah kata yang dicari.", action: <Button onClick={() => { setCari(""); setHanya(false); }}>Tampilkan semua</Button> } : { title: "Belum ada barang kantor", message: "Daftarkan alat tulis, perlengkapan, dan suku cadang yang disimpan petugas umum.", action: tambah || undefined }}
                columns={[{ key: "nama", header: "Barang", cell: (b) => <><a href={`/umum?bagian=barang&id=${b.id}`} onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); lihat(b); }}>{b.nama}</a><div className="fi-small fi-muted">{[JENIS_BARANG[b.jenis], b.lokasi].filter(Boolean).join(", ")}</div></> }, { key: "sisa", header: "Sisa", align: "end", cell: (b) => <>{jml(b.sisa, b.satuan)}{b.minimum !== null && <div className="fi-small fi-muted">paling sedikit {angka(b.minimum)}</div>}</> }, { key: "cukup", header: "Cukup untuk", secondary: true, cell: cukup }, { key: "saran", header: "Keadaan", cell: (b) => <>{lencana(b)}{saran(b) && <div className="fi-small fi-muted">{saran(b)}</div>}{b.naik !== null && b.naik >= 50 && <div className="fi-small fi-muted">Pemakaian naik {angka(b.naik)}%</div>}</> }, ...(d.hak.kelola ? [{ key: "aksi", header: "Tindakan", cell: aksi }] : [])]}
                mobileItem={(b) => <BarisPonsel nama={b.nama} amount={jml(b.sisa, b.satuan)} title={b.lokasi || JENIS_BARANG[b.jenis]} meta={[cukup(b), saran(b)].filter(Boolean).join(". ")} badge={lencana(b) ?? undefined} href={`/umum?bagian=barang&id=${b.id}`} onClick={() => lihat(b)} aksi={aksi(b)} />} />
            {lagi}
            {di?.jenis === "daftar" && <FormBarang {...form} />}
            {di?.jenis === "gerak" && <FormGerak b={di.b} awal={di.awal} {...form} />}
            {di?.jenis === "minta" && <MintaBeli b={di.b} hariIni={d.hariIni} {...form} />}
        </div>
    );
}
const MintaBeli = ({ b, hariIni, ...form }: Bentuk & { b: B; hariIni: string }) => <FormMinta {...form} kirim={tindak} hariIni={hariIni} barang={[{ id: b.id, nama: b.nama, satuan: b.satuan, ada: b.sisa > 0 }]} awal={{ jenis: "barang", barangId: b.id, jumlah: b.kurang || undefined, alasan: `Sisa ${jml(b.sisa, b.satuan)}${b.cukup !== null ? `, cukup untuk ±${angka(b.cukup)} hari` : ""}`, stok: true }} />;

export function RinciBarang({ id, kabar, jaga, onKembali }: Satu) {
    const [load, ulang] = useUmum<IsiBarang>({ bagian: "barang" }), [gerak, ulangGerak] = useUmum<IsiGerak>({ bagian: "gerak", id }), [di, setDi] = useState<Di | null>(null), d = load.data, b = d?.rows.find((x) => x.id === id), { tampil, lagi } = useSebagian(gerak.data?.rows ?? [], id);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Barang kantor" />;
    if (!b) return <EmptyState title="Barang tidak ditemukan" action={<Button onClick={onKembali}>Kembali ke daftar</Button>} />;
    const tutup = () => setDi(null), form = { jaga, onTutup: tutup, onJadi: (t: string) => { tutup(); kabar(t); ulang(); ulangGerak(); } };
    return (
        <div className="grid gap-4">
            <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={onKembali}>Kembali ke daftar</Button></span>
            <Section title={b.nama} subtitle={lencana(b) ?? JENIS_BARANG[b.jenis]} actions={d.hak.kelola ? <Button onClick={() => setDi({ jenis: "daftar", b })}>Ubah</Button> : undefined}>
                <div className="fi-sect-in">
                    <KeyValues align="start" items={[["Sisa", jml(b.sisa, b.satuan)], ["Tempat simpan", b.lokasi || "Belum diisi"], ["Paling sedikit ada", b.minimum === null ? "Belum diatur" : jml(b.minimum, b.satuan)], ["Terpakai 30 hari terakhir", jml(Math.max(b.kini, 0), b.satuan)], ["Cukup untuk", cukup(b)], ["Harga beli terakhir", b.harga === null ? "Belum ada pembelian" : `${uang(b.harga)} per ${b.satuan}`], ["Terakhir dihitung", b.dihitung ? tanggalWita(b.dihitung) : "Belum pernah"], ...(saran(b) ? [["Saran", saran(b)] as [string, string]] : [])]} />
                    {b.ket && <Catatan>{b.ket}</Catatan>}
                    {d.hak.kelola && b.aktif && <span className="fi-btnrow"><Button variant="primary" onClick={() => setDi({ jenis: "gerak", b, awal: "keluar" })}>Catat keluar</Button><Button onClick={() => setDi({ jenis: "gerak", b, awal: "hitung" })}>Catat hasil hitung</Button><Button onClick={() => setDi({ jenis: "gerak", b, awal: "masuk" })}>Catat masuk</Button><Button variant="tertiary" onClick={() => setDi({ jenis: "minta", b })}>Minta dibelikan</Button></span>}
                </div>
            </Section>
            <Section title="Keluar dan masuk"><Tunggu load={gerak} ulang={ulangGerak} label="Catatan keluar dan masuk" />
                {gerak.data && (tampil.length ? <ul style={POLOS}>{tampil.map((g) => <Baris key={g.id} judul={`${g.jumlah > 0 ? "Bertambah" : g.jumlah < 0 ? "Berkurang" : "Tetap"}${g.jumlah ? ` ${jml(Math.abs(g.jumlah), b.satuan)}` : ""}`} ket={[JENIS_GERAK[g.jenis], g.siapa, g.bagian, g.harga !== null && `${uang(g.harga)} per ${b.satuan}`].filter(Boolean).join(", ")}>{g.ket && <Catatan>{g.ket}</Catatan>}<Catatan>{g.oleh}, {waktuWita(g.pada)} WITA</Catatan></Baris>)}</ul> : <EmptyState title="Belum ada yang keluar atau masuk" />)}{lagi}</Section>
            {di?.jenis === "daftar" && <FormBarang b={di.b} {...form} />}
            {di?.jenis === "gerak" && <FormGerak b={di.b} awal={di.awal} {...form} />}
            {di?.jenis === "minta" && <MintaBeli b={di.b} hariIni={d.hariIni} {...form} />}
        </div>
    );
}

const kosongAtau = (s: string) => (s.trim() ? angkaIsian(s) : null);
function FormBarang({ b, jaga, onTutup, onJadi }: Bentuk & { b?: B }) {
    const [id] = useState(() => b?.id ?? uuid()), [semula] = useState({ nama: b?.nama ?? "", jenis: b?.jenis ?? "habis" as JenisBarang, satuan: b?.satuan ?? "", lokasi: b?.lokasi ?? "", minimum: b?.minimum == null ? "" : keIsian(b.minimum), awal: "", ket: b?.ket ?? "", aktif: b?.aktif ?? true }), [f, setF] = useState(semula), ada = (x: Partial<typeof f>) => setF({ ...f, ...x });
    const minimum = kosongAtau(f.minimum), awal = kosongAtau(f.awal), kurang = !f.nama.trim() ? "Isi nama barangnya" : !f.satuan.trim() ? "Isi satuannya" : (f.minimum.trim() && minimum === null) || (f.awal.trim() && awal === null) ? "Jumlahnya harus angka" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title={b ? `Ubah ${b.nama}` : "Daftarkan barang kantor"} confirmLabel="Simpan" confirmDisabled={kurang ?? (b && !beda(f, semula) ? "Belum ada yang diubah" : undefined)} onConfirm={async () => { await tindak("barang", { id, baru: !b, nama: f.nama, jenis: f.jenis, satuan: f.satuan, lokasi: f.lokasi, minimum, awal, ket: f.ket, aktif: f.aktif }); onJadi(`${f.nama.trim()} tersimpan.`); }}>
            <Tulis label="Nama barang" nilai={f.nama} onUbah={(nama) => ada({ nama })} />
            <Isian><Pilih label="Jenis" kosong="" isi={daftarIsi(JENIS_BARANG)} nilai={f.jenis} onUbah={(x) => ada({ jenis: x as JenisBarang })} /><Tulis label="Satuan" maks={20} help="Misalnya rim, buah, atau botol." nilai={f.satuan} onUbah={(satuan) => ada({ satuan })} /></Isian>
            <Isian><Tulis label="Tempat simpan" wajib={false} maks={60} nilai={f.lokasi} onUbah={(lokasi) => ada({ lokasi })} /><Tulis label="Paling sedikit harus ada" wajib={false} mode="decimal" maks={12} help="Di bawah ini muncul saran beli." nilai={f.minimum} onUbah={(x) => ada({ minimum: x })} /></Isian>
            {!b && <Tulis label="Jumlah yang ada sekarang" wajib={false} mode="decimal" maks={12} help="Hasil hitung di tempatnya. Kosong berarti belum ada." nilai={f.awal} onUbah={(x) => ada({ awal: x })} />}
            <IsianPanjang label="Catatan" maks={300} nilai={f.ket} onUbah={(ket) => ada({ ket })} />
            {b && <label className="fi-check"><input type="checkbox" checked={f.aktif} onChange={(e) => ada({ aktif: e.target.checked })} /> Masih dipakai</label>}
        </DialogIsian>
    );
}
const JUDUL: Record<JenisGerak, string> = { keluar: "keluar", masuk: "masuk", kembali: "dikembalikan", hitung: "hasil hitung" };
function FormGerak({ b, awal, jaga, onTutup, onJadi }: Bentuk & { b: B; awal: JenisGerak }) {
    const [load, ulang] = usePilihan(), p = load.data, [id] = useState(uuid), [jenis, setJenis] = useState(awal), [jumlah, setJumlah] = useState(""), [karyawanId, setOrang] = useState(""), [rusakId, setRusak] = useState(""), [ket, setKet] = useState("");
    const n = jenis === "hitung" ? (jumlah.trim() === "0" ? 0 : jumlahIsian(jumlah)) : jumlahIsian(jumlah), selisih = jenis === "hitung" && n !== null ? Math.round((n - b.sisa) * 100) / 100 : 0;
    const kurang = n === null ? "Isi jumlahnya" : jenis === "keluar" ? (n > b.sisa ? `Sisanya hanya ${jml(b.sisa, b.satuan)}` : !karyawanId && !rusakId ? "Pilih yang mengambil atau perbaikannya" : undefined) : jenis === "hitung" ? (selisih !== 0 && !ket.trim() ? "Tulis sebab bedanya" : undefined) : !ket.trim() ? "Isi keterangannya" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={jumlah !== "" || karyawanId !== "" || rusakId !== "" || ket !== ""} open onClose={onTutup} title={`Catat ${b.nama} ${JUDUL[jenis]}`} description={`Sisa menurut catatan ${jml(b.sisa, b.satuan)}.`} confirmLabel="Simpan" confirmDisabled={kurang} onConfirm={async () => { await tindak("gerak", { id, barangId: b.id, jenis, jumlah: n, karyawanId: karyawanId || null, rusakId: rusakId || null, ket }); onJadi(`Catatan ${b.nama} tersimpan.`); }}>
            <Pilih label="Yang dicatat" kosong="" isi={daftarIsi(JENIS_GERAK)} nilai={jenis} onUbah={(x) => { setJenis(x as JenisGerak); setOrang(""); setRusak(""); }} />
            <Tulis label={jenis === "hitung" ? `Jumlah di tempatnya (${b.satuan})` : `Jumlah (${b.satuan})`} mode="decimal" maks={12} help={selisih ? `${selisih > 0 ? "Lebih" : "Kurang"} ${jml(Math.abs(selisih), b.satuan)} dari catatan.` : undefined} nilai={jumlah} onUbah={setJumlah} />
            {(jenis === "keluar" || jenis === "kembali") && (p ? <><PilihOrang label={jenis === "keluar" ? "Diambil oleh" : "Dikembalikan oleh"} wajib={false} orang={p.karyawan} nilai={karyawanId} onUbah={(x) => { setOrang(x); if (x) setRusak(""); }} />{jenis === "keluar" && p.perbaikan.length > 0 && <Pilih label="Atau dipakai untuk perbaikan" wajib={false} kosong="Bukan untuk perbaikan" isi={p.perbaikan.map((r) => [r.id, `${r.nomor} ${r.nama}`] as const)} nilai={rusakId} onUbah={(x) => { setRusak(x); if (x) setOrang(""); }} />}</> : <Tunggu load={load} ulang={ulang} label="Daftar karyawan" />)}
            <IsianPanjang label={jenis === "hitung" ? "Sebab bedanya" : jenis === "masuk" ? "Asal barangnya" : jenis === "kembali" ? "Dari siapa dan sebabnya" : "Catatan"} required={jenis === "hitung" ? selisih !== 0 : jenis !== "keluar"} maks={300} nilai={ket} onUbah={setKet} />
        </DialogIsian>
    );
}
