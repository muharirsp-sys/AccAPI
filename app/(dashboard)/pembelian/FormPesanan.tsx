/*
 * Tujuan: Mencatat satu pesanan ke principal (owner Q455-Q457): dari saran beli, dicari satu per satu, atau ditempel dari Excel. Satu pesanan = satu divisi dan satu pemasok.
 * Caller: ./Pembelian. Dependensi: GET /api/pembelian?bagian=pilihan|cari, POST tempel|pesanan. Main Functions: FormPesanan (default). Side Effects: HTTP.
 */
"use client";

import { useMemo, useState } from "react";
import { GARIS, Isian, JumlahSatuan, POLOS, pesan, totalJumlah, useIsian, type IsiJumlah } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu, angkaIsian, keIsian, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, EmptyState, MessageStrip, Section } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { rupiah } from "@/lib/laporan-harian/ui";
import { ALASAN_BEDA, MAKS_BARIS, SUMBER, bedaSaran, type AlasanBeda, type Sumber } from "@/lib/pembelian/aturan";
import type { HasilTempel } from "@/lib/pembelian/db";
import { hariIniWita } from "@/lib/tampil";
import { CariBarangBeli, isiJumlah, satuanBesar, tindak, tulisJumlah, useBeli, type BarisDraf, type Dasar, type Draf, type PilihanBeli } from "./bersama";

type Baris = Omit<BarisDraf, "jumlah" | "harga"> & { kunci: string; isi: IsiJumlah; alasan: AlasanBeda | ""; /** Per satuan terbesar, seperti di daftar harga principal. */ harga: string };
const PILIHAN_ALASAN = (Object.keys(ALASAN_BEDA) as AlasanBeda[]).map((k) => <option key={k} value={k}>{ALASAN_BEDA[k]}</option>);
const baru = (b: BarisDraf): Baris => ({ kunci: b.itemNo ?? `#${b.sementaraId}`, itemNo: b.itemNo, sementaraId: b.sementaraId, nama: b.nama, rasio: b.rasio, saran: b.saran, alasan: "", isi: b.jumlah > 0 ? isiJumlah(b.jumlah, b.rasio) : {}, harga: b.harga === null ? "" : keIsian(Math.round(b.harga * satuanBesar(b.rasio).isi * 100) / 100) });
export default function FormPesanan({ hak, jaga, awal, onBatal, onJadi }: Dasar & { awal: Draf; onBatal: () => void; onJadi: (id: string, teks: string, barang: string[]) => void }) {
    const [load, ulang] = useBeli<PilihanBeli>({ bagian: "pilihan" }), p = load.data, [id] = useState(() => crypto.randomUUID()), [f, setF] = useState({ divisi: awal.divisi, pemasok: awal.pemasok, sumber: "" as Sumber | "", nomorLuar: "", tanggal: hariIniWita(), janji: "", catatan: "" });
    const [baris, setBaris] = useState<Baris[]>(() => awal.baris.map(baru)), [tempel, setTempel] = useState(""), [hasil, setHasil] = useState<{ masuk: number; gagal: string[] } | null>(null), [sibuk, setSibuk] = useState<"" | "tempel" | "simpan">(""), [salah, setSalah] = useState(""), sebagian = useSebagian(baris, "");
    useIsian(jaga, baris.length > 0 || Boolean(f.pemasok || f.nomorLuar || f.catatan || tempel));
    const pemasok = useMemo(() => p?.pemasok.filter((x) => x.divisi === f.divisi).map((x) => x.pemasok) ?? [], [p, f.divisi]), pakaiPemasok = f.pemasok || (pemasok.length === 1 ? pemasok[0] : "");
    /** Barang yang sudah ada di daftar tidak digandakan; jumlahnya hanya berganti bila yang baru membawa jumlah (tempelan). */
    /** Barang yang dihapus lalu dimasukkan lagi tetap membawa sarannya. */
    const taruh = (b: BarisDraf[]) => setBaris((lama) => { const m = new Map(lama.map((x) => [x.kunci, x])); for (const x of b.map((y) => baru({ ...y, saran: awal.baris.find((z) => z.itemNo !== null && z.itemNo === y.itemNo)?.saran ?? y.saran }))) { const ada = m.get(x.kunci); m.set(x.kunci, ada ? { ...ada, isi: Object.keys(x.isi).length ? x.isi : ada.isi } : x); } return [...m.values()]; });
    const ubah = (kunci: string, x: Partial<Baris>) => setBaris((b) => b.map((y) => (y.kunci === kunci ? { ...y, ...x } : y)));
    const hitung = baris.map((b) => { const n = totalJumlah(b.isi, b.rasio), h = b.harga.trim() ? angkaIsian(b.harga) : null; return { b, n, harga: h === null ? null : h / satuanBesar(b.rasio).isi, hargaSalah: Boolean(b.harga.trim()) && !h }; }), nilai = hitung.reduce((t, x) => t + (x.n ?? 0) * (x.harga ?? 0), 0);
    const tanpaAlasan = hitung.filter((x) => !x.b.alasan && bedaSaran(x.b.saran, x.n)), kosong = hitung.find((x) => !x.n), hargaSalah = hitung.find((x) => x.hargaSalah), kurang = !f.divisi ? "Pilih divisinya dulu" : !pakaiPemasok ? "Pilih pemasoknya dulu" : !f.sumber ? "Pilih cara pesanan dikirim" : !baris.length ? "Isi barang yang dipesan" : baris.length > MAKS_BARIS ? `Paling banyak ${MAKS_BARIS} barang dalam satu pesanan` : kosong ? `Isi jumlah ${kosong.b.nama}` : hargaSalah ? `Harga ${hargaSalah.b.nama} bukan angka` : tanpaAlasan.length ? `Pilih alasan jumlah ${tanpaAlasan[0].b.nama} berbeda dari saran` : undefined;
    async function kenali() {
        setSibuk("tempel"); setSalah("");
        try { const h = await tindak("tempel", { isi: tempel, divisi: f.divisi }) as unknown as HasilTempel, sah = h.baris.filter((b) => b.divisi === f.divisi); taruh(sah.map((b) => ({ itemNo: b.itemNo, sementaraId: null, nama: b.nama, rasio: b.rasio, jumlah: b.jumlah, saran: null, harga: null }))); setHasil({ masuk: sah.length, gagal: [...h.gagal, ...h.baris.filter((b) => b.divisi !== f.divisi).map((b) => `${b.itemNo}: milik divisi ${b.divisi}`)] }); setTempel(""); }
        catch (e) { setSalah(pesan(e)); }
        setSibuk("");
    }
    async function simpan() {
        setSibuk("simpan"); setSalah("");
        try { const h = await tindak("pesanan", { isi: { ...f, id, pemasok: pakaiPemasok, baris: hitung.map(({ b, n, harga }) => ({ itemNo: b.itemNo, sementaraId: b.sementaraId, dipesan: n, saran: b.saran, alasan: b.alasan, harga })) } }); jaga.isian(false); onJadi(id, `Pesanan ${String(h.nomor)} tersimpan.`, baris.map((b) => b.kunci)); }
        catch (e) { setSalah(pesan(e)); setSibuk(""); }
    }
    if (!p) return <Tunggu load={load} ulang={ulang} label="Formulir pesanan" />;
    return (
        <div className="grid gap-4">
            <Section title="Catat pesanan ke principal" subtitle="Catat sesudah pesanannya benar-benar dikirim, supaya barangnya terhitung dalam perjalanan">
                <div className="fi-sect-in"><Isian>
                    <FormField label="Divisi" required help={baris.length ? "Kosongkan daftar barang untuk mengganti divisi." : undefined}>{(a) => <select {...a} className="fi-input" disabled={baris.length > 0 && Boolean(f.divisi)} value={f.divisi} onChange={(e) => setF({ ...f, divisi: e.target.value, pemasok: "" })}><option value="">Pilih divisi</option>{p.divisi.map((x) => <option key={x}>{x}</option>)}</select>}</FormField>
                    <FormField label="Pemasok" required help={f.divisi && !pemasok.length ? "Divisi ini belum punya LPB. Tulis nama pemasok seperti di Accurate." : undefined}>{(a) => (pemasok.length ? <select {...a} className="fi-input" value={pakaiPemasok} onChange={(e) => setF({ ...f, pemasok: e.target.value })}><option value="">Pilih pemasok</option>{pemasok.map((x) => <option key={x}>{x}</option>)}</select> : <input {...a} className="fi-input" maxLength={120} disabled={!f.divisi} value={f.pemasok} onChange={(e) => setF({ ...f, pemasok: e.target.value })} />)}</FormField>
                    <FormField label="Dikirim lewat" required>{(a) => <select {...a} className="fi-input" value={f.sumber} onChange={(e) => setF({ ...f, sumber: e.target.value as Sumber })}><option value="">Pilih cara</option>{(Object.keys(SUMBER) as Sumber[]).map((k) => <option key={k} value={k}>{SUMBER[k]}</option>)}</select>}</FormField>
                    <FormField label="Nomor dari principal" help="Boleh dikosongkan dan diisi saat dikonfirmasi.">{(a) => <input {...a} className="fi-input" maxLength={80} value={f.nomorLuar} onChange={(e) => setF({ ...f, nomorLuar: e.target.value })} />}</FormField>
                    <FormField label="Tanggal pesan" required>{(a) => <input {...a} type="date" className="fi-input" max={hariIniWita()} value={f.tanggal} onChange={(e) => setF({ ...f, tanggal: e.target.value })} />}</FormField>
                    <FormField label="Tanggal janji datang" help="Menurut principal. Kosongkan bila belum ada.">{(a) => <input {...a} type="date" className="fi-input" min={f.tanggal} value={f.janji} onChange={(e) => setF({ ...f, janji: e.target.value })} />}</FormField>
                    <FormField label="Catatan">{(a) => <input {...a} className="fi-input" maxLength={300} value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} />}</FormField>
                </Isian></div>
            </Section>
            <Section title="Barang yang dipesan" subtitle={baris.length ? `${baris.length} barang` : undefined}>
                <div className="fi-sect-in grid gap-3">
                    {!f.divisi ? <EmptyState title="Pilih divisinya dulu" message="Barang yang bisa dipilih mengikuti divisinya." /> : <>
                        <CariBarangBeli divisi={f.divisi} nilai={null} label="Tambah barang" onUbah={(b) => { if (b) taruh([{ itemNo: b.no, sementaraId: null, nama: b.nama, rasio: b.rasio, jumlah: 0, saran: null, harga: null }]); }} />
                        <details><summary className="fi-link">Tempel dari Excel</summary><div className="grid gap-2" style={{ paddingTop: 8 }}>
                            <FormField label="Kode, jumlah, dan satuan" help="Salin tiga kolom itu saja dari Excel; baris yang memuat angka lain ditolak. Kodenya boleh kode Accurate atau kode principal yang sudah ada di Mapping Principal.">{(a) => <textarea {...a} className="fi-input" rows={5} value={tempel} onChange={(e) => setTempel(e.target.value)} />}</FormField>
                            <div className="fi-btnrow"><Button busy={sibuk === "tempel"} disabled={!tempel.trim()} disabledReason="Tempel dulu isinya" onClick={() => void kenali()}>Masukkan ke daftar</Button></div></div></details>
                        {p.sementara.length > 0 && <FormField label="Barang baru yang belum punya kode Accurate" help="Kodenya tersambung otomatis sesudah dibuat di Accurate.">{(a) => <select {...a} className="fi-input" value="" onChange={(e) => { const s = p.sementara.find((x) => String(x.id) === e.target.value); if (s) taruh([{ itemNo: null, sementaraId: s.id, nama: s.nama, rasio: {}, jumlah: 0, saran: null, harga: null }]); }}><option value="">Pilih barang baru</option>{p.sementara.map((x) => <option key={x.id} value={x.id}>{x.nama} ({x.principal})</option>)}</select>}</FormField>}
                    </>}
                    {hasil && <MessageStrip tone={hasil.gagal.length ? "warn" : "pos"} title={`${hasil.masuk} barang dimasukkan${hasil.gagal.length ? `, ${hasil.gagal.length} baris tidak` : ""}.`} onClose={() => setHasil(null)}>{hasil.gagal.length > 0 && <ul style={POLOS}>{hasil.gagal.map((g, i) => <li key={i}>{g}</li>)}</ul>}</MessageStrip>}
                    {tanpaAlasan.length > 0 && <FormField label={`Alasan untuk ${tanpaAlasan.length} barang yang berbeda dari saran`} help="Dipakai untuk semua yang belum beralasan. Tiap barang masih bisa diganti di bawah.">{(a) => <select {...a} className="fi-input" value="" onChange={(e) => { const x = e.target.value as AlasanBeda, k = new Set(tanpaAlasan.map((y) => y.b.kunci)); setBaris((s) => s.map((y) => (k.has(y.kunci) ? { ...y, alasan: x } : y))); }}><option value="">Pilih alasan</option>{PILIHAN_ALASAN}</select>}</FormField>}
                    {baris.length > 0 && <ul aria-label="Barang yang dipesan" style={POLOS}>{sebagian.tampil.map((b) => { const s = satuanBesar(b.rasio), n = totalJumlah(b.isi, b.rasio); return (
                        <li key={b.kunci} className="grid gap-2" style={GARIS}>
                            <Isian><JumlahSatuan label={b.nama} rasio={b.rasio} isi={b.isi} onUbah={(isi) => ubah(b.kunci, { isi })} help={[b.itemNo ?? "Belum punya kode Accurate", b.saran !== null && b.saran !== n && `saran ${tulisJumlah(b.saran, b.rasio)}`].filter(Boolean).join(", ")} required />
                                {hak.harga && <FormField label={`Harga${s.nama ? ` per ${s.nama}` : ""} (Rp)`} help="Sebelum PPN, sesudah potongan. Boleh dikosongkan.">{(a) => <input {...a} inputMode="decimal" autoComplete="off" className="fi-input fi-tnum" value={b.harga} onChange={(e) => ubah(b.kunci, { harga: e.target.value })} />}</FormField>}
                                {bedaSaran(b.saran, n) && <FormField label="Alasan berbeda dari saran" required>{(a) => <select {...a} className="fi-input" aria-label={`Alasan jumlah ${b.nama} berbeda dari saran`} value={b.alasan} onChange={(e) => ubah(b.kunci, { alasan: e.target.value as AlasanBeda })}><option value="">Pilih alasan</option>{PILIHAN_ALASAN}</select>}</FormField>}</Isian>
                            <div><Button variant="tertiary" aria-label={`Hapus ${b.nama}`} onClick={() => setBaris((x) => x.filter((y) => y.kunci !== b.kunci))}>Hapus</Button></div>
                        </li>); })}</ul>}
                    {sebagian.lagi}
                </div>
            </Section>
            {salah && <MessageStrip tone="neg" title="Belum tersimpan.">{salah}</MessageStrip>}
            <div className="grid gap-2">{hak.harga && nilai > 0 && <p><b>{rupiah(nilai)}</b> sebelum PPN</p>}
                <div className="fi-btnrow"><Button variant="primary" busy={sibuk === "simpan"} disabled={Boolean(kurang)} disabledReason={kurang} onClick={() => void simpan()}>Simpan pesanan</Button><Button variant="tertiary" onClick={onBatal}>Batal</Button></div></div>
        </div>
    );
}
