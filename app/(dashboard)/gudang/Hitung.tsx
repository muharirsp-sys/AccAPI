/*
 * Tujuan: Hitung stok (owner Q167, Q171-Q173): Kepala Gudang menyusun daftar dari saran, petugas mengisi hitungan tanpa melihat stok, lalu selisihnya diberi sebab, disetujui, dan dicatat di Accurate.
 * Caller: ./Gudang. Dependensi: GET /api/gudang?bagian=hitung|hitung_rinci|saran|rak, POST hitung_*. Main Functions: Hitung (default). Side Effects: HTTP; isian yang belum disimpan ditahan browser.
 */
"use client";

import { useEffect, useRef, useState } from "react";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { BarisPonsel } from "@/app/(dashboard)/pengiriman/bersama";
import { Button, DaftarNilai, EmptyState, FlexibleColumnLayout, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { STATUS_HITUNG, type StatusBarangHitung } from "@/lib/gudang/aturan";
import type { Rak } from "@/lib/gudang/db";
import type { BarangHitung, BarisHitung, RinciHitung } from "@/lib/gudang/hitung";
import type { SaranHitung } from "@/lib/gudang/persediaan";
import { tanggalWita } from "@/lib/tampil";
import { DialogIsian, GARIS, Isian, JumlahSatuan, PilihRak, POLOS, pesan, tindak, totalJumlah, useGudang, useIsian, type Dasar, type Hak, type IsiJumlah, type Jaga } from "./bersama";

const BARU = "baru";
const ringkas = (r: BarisHitung) => [r.belum && `${r.belum} belum dihitung`, r.ulang && `${r.ulang} hitung ulang`, r.beda && `${r.beda} belum ada sebabnya`, r.dijelaskan && `${r.dijelaskan} menunggu persetujuan`, r.disetujui && `${r.disetujui} belum dicatat di Accurate`].filter(Boolean).join(", ") || "Semua barang selesai";
export default function Hitung({ gudang, hak, kabar, jaga }: Dasar) {
    const [buka, setBuka] = useState(""), [load, ulang] = useGudang<{ rows: BarisHitung[] }>({ bagian: "hitung", gudang }), rows = load.data?.rows;
    const lihat = (id: string) => { if (id !== buka) jaga.tanya(() => setBuka(id)); };
    const daftar = (
        <Section title="Hitung stok" subtitle={rows ? `${rows.filter((r) => r.status === "berjalan").length} sedang berjalan` : undefined} actions={hak.atur ? <Button variant="primary" onClick={() => lihat(BARU)}>Buat hitungan</Button> : undefined}>
            <Tunggu load={load} ulang={ulang} label="Hitung stok" />
            {rows && (rows.length === 0 ? <EmptyState title="Belum ada hitungan" message={hak.atur ? "Buat hitungan dari daftar barang yang disarankan." : "Kepala Gudang yang membuat daftarnya."} />
                : <ul style={POLOS}>{rows.map((r) => <li key={r.id}><ListItem nama={r.nama} title={r.status === "selesai" ? `${r.barang} barang` : ringkas(r)} meta={`${r.oleh}, ${tanggalWita(r.dibuat)}`} current={buka === r.id} badge={<StatusBadge tone={r.status === "selesai" ? "pos" : "info"}>{r.status === "selesai" ? "Ditutup" : "Berjalan"}</StatusBadge>} onClick={() => lihat(r.id)} /></li>)}</ul>)}
        </Section>
    );
    return <FlexibleColumnLayout list={daftar} detailOpen={Boolean(buka)} onBack={() => lihat("")} listLabel="Daftar hitungan" detailLabel="Rincian hitungan"
        detail={buka === BARU ? <Buat gudang={gudang} jaga={jaga} onJadi={(id, t) => { setBuka(id); ulang(); kabar(t); }} /> : buka ? <Rinci key={buka} id={buka} gudang={gudang} hak={hak} jaga={jaga} onUbah={(t) => { ulang(); kabar(t); }} /> : <EmptyState title="Pilih hitungan" message="Barang yang harus dihitung tampil di sini." />} />;
}

/** Saran diurutkan dari yang paling perlu; Kepala Gudang yang memilih. */
function Buat({ gudang, jaga, onJadi }: { gudang: string; jaga: Jaga; onJadi: (id: string, teks: string) => void }) {
    const [divisi, setDivisi] = useState(""), [load, ulang] = useGudang<{ rows: SaranHitung[]; divisi: string[] }>({ bagian: "saran", gudang, divisi }), [pilih, setPilih] = useState<ReadonlyMap<string, SaranHitung>>(new Map()), [nama, setNama] = useState(""), [salah, setSalah] = useState(""), [sibuk, setSibuk] = useState(false), id = useRef("");
    const rows = load.data?.rows ?? [], sebagian = useSebagian(rows, divisi), set = new Set(pilih.keys());
    useIsian(jaga, pilih.size > 0 || Boolean(nama.trim()));
    const ganti = (kunci: ReadonlySet<string>) => setPilih(new Map([...pilih, ...rows.map((r) => [r.itemNo, r] as const)].filter(([k]) => kunci.has(k))));
    async function simpan() {
        id.current ||= crypto.randomUUID(); setSibuk(true); setSalah("");
        try { await tindak("hitung_buat", { id: id.current, gudang, nama, barang: [...pilih.values()].map((r) => ({ itemNo: r.itemNo, dasar: r.alasan.join(", ") })) }); onJadi(id.current, `Hitungan ${nama} dibuat: ${pilih.size} barang.`); }
        catch (e) { setSalah(pesan(e)); setSibuk(false); }
    }
    const alasan = (r: SaranHitung) => r.alasan.join(", ") || "Tidak ada yang mendesak";
    return (
        <Section title="Buat hitungan" subtitle={`${gudang}, ${pilih.size} barang dipilih`}>
            <div className="fi-sect-in grid gap-3">
                <Isian>
                    <FormField label="Nama hitungan" required help="Misalnya: Rak A pagi ini.">{(a) => <input {...a} className="fi-input" maxLength={120} value={nama} onChange={(e) => setNama(e.target.value)} />}</FormField>
                    <FormField label="Divisi">{(a) => <select {...a} className="fi-input" value={divisi} onChange={(e) => setDivisi(e.target.value)}><option value="">Semua divisi</option>{load.data?.divisi.map((d) => <option key={d}>{d}</option>)}</select>}</FormField>
                </Isian>
                {salah && <MessageStrip tone="neg" title="Belum tersimpan.">{salah}</MessageStrip>}
                <div className="fi-btnrow"><Button variant="primary" busy={sibuk} disabled={pilih.size === 0 || nama.trim().length < 3} disabledReason={pilih.size === 0 ? "Pilih barangnya dulu" : "Beri nama hitungannya"} onClick={() => void simpan()}>Buat hitungan</Button></div>
            </div>
            <ResponsiveTable title="Barang yang disarankan" count={rows.length} rows={sebagian.tampil} rowKey={(r) => r.itemNo} rowLabel={(r) => `Pilih ${r.nama}`} status={load.status} error={load.error} onRetry={ulang} selected={set} onSelectedChange={ganti}
                columns={[{ key: "nama", header: "Barang", cell: (r) => <>{r.nama} <span className="fi-kode">{r.itemNo}</span></> }, { key: "divisi", header: "Divisi", secondary: true, cell: (r) => r.divisi }, { key: "alasan", header: "Kenapa disarankan", cell: alasan }]}
                mobileItem={(r) => <BarisPonsel doc={r.itemNo} title={r.nama} meta={alasan(r)} pilih={{ label: `Pilih ${r.nama}`, set, kunci: r.itemNo, ganti }} />}
                empty={{ title: "Tidak ada barang yang bisa dihitung", message: "Barang yang sedang dihitung tidak disarankan lagi." }} />
            {sebagian.lagi}
        </Section>
    );
}

type Aksi = { jenis: "isi" | "sebab" | "ulangi"; b: BarangHitung } | { jenis: "setuju" | "tolak" | "dokumen" | "selesai" };
function Rinci({ id, gudang, hak, jaga, onUbah }: { id: string; gudang: string; hak: Hak; jaga: Jaga; onUbah: (teks: string) => void }) {
    const [load, ulang] = useGudang<RinciHitung>({ bagian: "hitung_rinci", id }), [aksi, setAksi] = useState<Aksi | null>(null), [pilih, setPilih] = useState<ReadonlySet<string>>(new Set()), [saring, setSaring] = useState<StatusBarangHitung | "">(""), d = load.data;
    const semua = d?.rows ?? [], rows = saring ? semua.filter((r) => r.status === saring) : semua, sebagian = useSebagian(rows, saring);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Rincian hitungan" />;
    const jadi = (t: string) => { setAksi(null); setPilih(new Set()); ulang(); onUbah(t); }, tutup = () => setAksi(null), jalan = d.h.status === "berjalan";
    if (aksi?.jenis === "isi") return <IsiHitungan hitungId={id} gudang={gudang} jaga={jaga} b={aksi.b} onBatal={tutup} onJadi={jadi} />;
    const ada = (Object.keys(STATUS_HITUNG) as StatusBarangHitung[]).filter((s) => semua.some((r) => r.status === s)), bisa = (r: BarangHitung) => jalan && (r.bolehSetuju || (r.status === "disetujui" && (hak.atur || hak.setuju)));
    const dipilih = semua.filter((r) => pilih.has(r.itemNo)), setuju = dipilih.filter((r) => r.bolehSetuju).map((r) => r.itemNo), catat = dipilih.filter((r) => r.status === "disetujui").map((r) => r.itemNo), menunggu = semua.filter((r) => ["beda", "dijelaskan", "disetujui"].includes(r.status)).length;
    const hitung = (r: BarangHitung) => jalan && (hak.catat || hak.atur) && (r.status === "belum" || r.status === "ulang");
    const tombol = (r: BarangHitung) => (<>
        {hitung(r) && <Button disabled={r.terakhirSaya} disabledReason="Anda yang menghitung terakhir, jadi orang lain yang mengulang" aria-label={`Hitung ${r.nama}`} onClick={() => setAksi({ jenis: "isi", b: r })}>Hitung</Button>}
        {jalan && hak.atur && (r.status === "beda" || r.status === "dijelaskan") && <Button aria-label={`Tulis sebab selisih ${r.nama}`} onClick={() => setAksi({ jenis: "sebab", b: r })}>{r.sebab ? "Ubah sebab" : "Tulis sebab"}</Button>}
        {jalan && (hak.atur || hak.setuju) && ["cocok", "beda", "dijelaskan", "disetujui"].includes(r.status) && <Button variant="tertiary" aria-label={`Minta ${r.nama} dihitung ulang`} onClick={() => setAksi({ jenis: "ulangi", b: r })}>Hitung ulang</Button>}
    </>);
    const ket = (r: BarangHitung) => [r.itemNo, r.rak.length > 0 && `rak ${r.rak.join(", ")}`, r.sedang && `sedang dihitung ${r.sedang}`, r.sebab && `sebab: ${r.sebab} (${r.sebabNama})`, r.setujuNama && `disetujui ${r.setujuNama}`, r.dokumen].filter(Boolean).join(", ");
    return (
        <Section title={d.h.nama} subtitle={`${gudang}, dibuat ${d.h.dibuatNama}, ${semua.length} barang`} actions={hak.atur && jalan ? <Button disabled={menunggu > 0} disabledReason={`${menunggu} barang berselisih belum selesai`} onClick={() => setAksi({ jenis: "selesai" })}>Tutup hitungan</Button> : undefined}>
            <div className="fi-sect-in grid gap-3">
                <Tunggu load={load} ulang={ulang} label="Rincian hitungan" />
                {jalan && !hak.angka && <p className="fi-small">Hitung barangnya di rak, bukan dari komputer. Barang yang hasilnya berbeda akan dihitung ulang oleh orang lain.</p>}
                {ada.length > 1 && <div style={{ maxWidth: 320 }}><FormField label="Tampilkan">{(a) => <select {...a} className="fi-input" value={saring} onChange={(e) => setSaring(e.target.value as StatusBarangHitung | "")}><option value="">Semua barang ({semua.length})</option>{ada.map((s) => <option key={s} value={s}>{STATUS_HITUNG[s].label} ({semua.filter((r) => r.status === s).length})</option>)}</select>}</FormField></div>}
                {dipilih.length > 0 && <div className="fi-btnrow">
                    {setuju.length > 0 && <><Button variant="primary" count={setuju.length} onClick={() => setAksi({ jenis: "setuju" })}>Setujui selisih</Button><Button count={setuju.length} onClick={() => setAksi({ jenis: "tolak" })}>Kembalikan ke Kepala Gudang</Button></>}
                    {catat.length > 0 && <Button count={catat.length} onClick={() => setAksi({ jenis: "dokumen" })}>Isi nomor penyesuaian</Button>}</div>}
                <ul aria-label="Barang di hitungan ini" style={POLOS}>{sebagian.tampil.map((r) => (
                    <li key={r.itemNo} className="grid gap-1" style={GARIS}>
                        <span className="flex items-start gap-2">{bisa(r) && <label className="fi-check" style={{ minWidth: 28 }}><input type="checkbox" aria-label={`Pilih ${r.nama}`} checked={pilih.has(r.itemNo)} onChange={() => { const x = new Set(pilih); if (!x.delete(r.itemNo)) x.add(r.itemNo); setPilih(x); }} /></label>}
                            <span className="min-w-0 grow" style={{ overflowWrap: "anywhere" }}>{r.nama}<span className="fi-small fi-muted" style={{ display: "block" }}>{ket(r)}</span></span>
                            <span style={{ textAlign: "right" }}><StatusBadge tone={STATUS_HITUNG[r.status].tone} wrap>{STATUS_HITUNG[r.status].label}</StatusBadge>{r.angka && r.status !== "cocok" && <b className="fi-tnum" style={{ display: "block" }}>{r.angka.selisih}</b>}</span></span>
                        {r.angka && r.angka.hitungan.length > 0 && r.status !== "cocok" && <DaftarNilai label={`Hitungan ${r.nama}`} items={r.angka.hitungan.map((h, i) => ({ key: String(i), nama: `Hitungan ${i + 1}: ${h.oleh}`, ket: h.disiapkan ? `Termasuk ${h.disiapkan} yang sudah difaktur` : undefined, nilai: h.jumlah, ketNilai: `Seharusnya ${h.seharusnya}` }))} />}
                        <span className="fi-btnrow">{tombol(r)}</span>
                    </li>))}</ul>
                {sebagian.lagi}
            </div>
            {aksi?.jenis === "sebab" && <FormSebab jaga={jaga} id={id} b={aksi.b} onTutup={tutup} onJadi={jadi} />}
            {aksi?.jenis === "ulangi" && <ConfirmDialog open onClose={tutup} title={`Hitung ulang ${aksi.b.nama}?`} description="Hitungan sebelumnya tetap tersimpan, tetapi tidak dipakai lagi. Selisihnya dipastikan dua orang lagi, lalu sebab dan persetujuannya diulang dari awal." confirmLabel="Hitung ulang" onConfirm={async () => { await tindak("hitung_ulangi", { hitungId: id, itemNo: aksi.b.itemNo }); jadi(`${aksi.b.nama} dihitung ulang.`); }} />}
            {(aksi?.jenis === "setuju" || aksi?.jenis === "tolak") && <ConfirmDialog open onClose={tutup} title={aksi.jenis === "setuju" ? `Setujui selisih ${setuju.length} barang?` : `Kembalikan ${setuju.length} barang?`} description={aksi.jenis === "setuju" ? "Sesudah disetujui, buat Penyesuaian Persediaan di Accurate dengan jumlah yang sama. Aplikasi tidak mengubah stok Accurate." : "Kepala Gudang menulis sebabnya lagi atau meminta hitung ulang."} confirmLabel={aksi.jenis === "setuju" ? "Setujui" : "Kembalikan"}
                onConfirm={async () => { await tindak("hitung_setuju", { hitungId: id, itemNo: setuju, setuju: aksi.jenis === "setuju" }); jadi(`${setuju.length} barang ${aksi.jenis === "setuju" ? "disetujui" : "dikembalikan"}.`); }}>
                <DaftarNilai items={semua.filter((r) => setuju.includes(r.itemNo)).map((r) => ({ key: r.itemNo, nama: r.nama, ket: r.sebab, nilai: r.angka?.selisih }))} /></ConfirmDialog>}
            {aksi?.jenis === "dokumen" && <FormDokumen jaga={jaga} id={id} kode={catat} onTutup={tutup} onJadi={jadi} />}
            {aksi?.jenis === "selesai" && <ConfirmDialog open onClose={tutup} title="Tutup hitungan ini?" description={(() => { const n = semua.filter((r) => r.status === "belum" || r.status === "ulang").length; return n ? `${n} barang belum selesai dihitung dan akan dilewati.` : "Semua barang sudah dihitung."; })()} confirmLabel="Tutup hitungan" onConfirm={async () => { await tindak("hitung_selesai", { id }); jadi("Hitungan ditutup."); }} />}
        </Section>
    );
}

// ---------------------------------------------------------------- isian hitungan
type Tempat = { kunci: number; rakId: string; kedaluwarsa: string; batch: string; isi: IsiJumlah };
function IsiHitungan({ hitungId, gudang, jaga, b, onBatal, onJadi }: { hitungId: string; gudang: string; jaga: Jaga; b: BarangHitung; onBatal: () => void; onJadi: (teks: string) => void }) {
    const [rak] = useGudang<{ rak: Rak[] }>({ bagian: "rak", gudang }), [mulai, setMulai] = useState<"tunggu" | "siap" | { salah: string }>("tunggu"), [coba, setCoba] = useState(0), [salah, setSalah] = useState(""), [sibuk, setSibuk] = useState(false), [ada, setAda] = useState(false), [siapkan, setSiapkan] = useState<IsiJumlah>({});
    const [tempat, setTempat] = useState<Tempat[]>(() => (b.letak.length ? b.letak : [{ rakId: null, kedaluwarsa: null, batch: "" }]).map((l, i) => ({ kunci: i, rakId: l.rakId ?? "", kedaluwarsa: l.kedaluwarsa ?? "", batch: l.batch, isi: {} }))), id = useRef("");
    // Stok saat isian dibuka menjadi patokan: faktur yang terbit selagi menghitung tidak menjadi selisih.
    useEffect(() => { let hidup = true; tindak("hitung_mulai", { hitungId, itemNo: b.itemNo }).then(() => { if (hidup) setMulai("siap"); }, (e) => { if (hidup) setMulai({ salah: pesan(e) }); }); return () => { hidup = false; }; }, [hitungId, b.itemNo, coba]);
    const terisi = tempat.some((t) => Object.values(t.isi).some((x) => x.trim())), n = tempat.map((t) => totalJumlah(t.isi, b.rasio)), belum = n.filter((x) => x === null).length, keluar = ada ? totalJumlah(siapkan, b.rasio) : 0;
    useIsian(jaga, terisi);
    const ubah = (kunci: number, x: Partial<Tempat>) => setTempat(tempat.map((t) => (t.kunci === kunci ? { ...t, ...x } : t)));
    async function simpan() {
        id.current ||= crypto.randomUUID(); setSibuk(true); setSalah("");
        try {
            const h = await tindak("hitung_simpan", { id: id.current, hitungId, itemNo: b.itemNo, disiapkan: keluar ?? 0, rincian: tempat.map((t, i) => ({ rakId: t.rakId, kedaluwarsa: t.kedaluwarsa, batch: t.batch, jumlah: n[i] })) });
            onJadi(h.status === "cocok" ? `${b.nama}: tersimpan dan cocok.` : h.status === "ulang" ? `${b.nama}: tersimpan. Perlu dihitung sekali lagi oleh orang lain.` : `${b.nama}: tersimpan. Kepala Gudang memeriksa selisihnya.`);
        } catch (e) { setSalah(pesan(e)); setSibuk(false); }
    }
    if (mulai !== "siap") return (
        <Section title={`Hitung ${b.nama}`}><div className="fi-sect-in grid gap-3">{mulai === "tunggu" ? <p role="status">Menyiapkan hitungan…</p> : <MessageStrip tone="neg" title="Belum bisa dihitung.">{mulai.salah}</MessageStrip>}
            <div className="fi-btnrow">{mulai !== "tunggu" && <Button onClick={() => { setMulai("tunggu"); setCoba(coba + 1); }}>Coba lagi</Button>}<Button onClick={onBatal}>Kembali</Button></div></div></Section>);
    return (
        <Section title={`Hitung ${b.nama}`} subtitle={b.itemNo}>
            <div className="fi-sect-in grid gap-4">
                <p className="fi-small">Hitung semua barang ini di {gudang}, tiap rak dan tiap tanggal satu baris. Barang rusak yang sudah dilaporkan tidak ikut dihitung.</p>
                {tempat.map((t, i) => (
                    <fieldset key={t.kunci} className="grid gap-3" style={{ ...GARIS, border: 0, borderTop: "1px solid var(--line)", margin: 0, paddingInline: 0, minWidth: 0 }}>
                        <legend className="fi-label" style={{ float: "left", width: "100%" }}>Tempat {i + 1}</legend>
                        <JumlahSatuan label="Jumlah" rasio={b.rasio} isi={t.isi} onUbah={(isi) => ubah(t.kunci, { isi })} help="Tulis 0 bila tidak ada." required />
                        <Isian><PilihRak rak={rak.data?.rak} nilai={t.rakId} onUbah={(rakId) => ubah(t.kunci, { rakId })} />
                            <FormField label="Tanggal kedaluwarsa">{(a) => <input {...a} type="date" className="fi-input" value={t.kedaluwarsa} onChange={(e) => ubah(t.kunci, { kedaluwarsa: e.target.value })} />}</FormField>
                            <FormField label="Nomor batch">{(a) => <input {...a} className="fi-input" maxLength={60} value={t.batch} onChange={(e) => ubah(t.kunci, { batch: e.target.value })} />}</FormField></Isian>
                        {tempat.length > 1 && <div className="fi-btnrow"><Button variant="tertiary" style={{ marginLeft: "calc(-1 * var(--ctl-px))" }} onClick={() => setTempat(tempat.filter((x) => x !== t))}>Hapus tempat {i + 1}</Button></div>}
                    </fieldset>))}
                <div className="fi-btnrow"><Button onClick={() => setTempat([...tempat, { kunci: Math.max(...tempat.map((t) => t.kunci)) + 1, rakId: "", kedaluwarsa: "", batch: "", isi: {} }])}>Tambah tempat lain</Button></div>
                <label className="fi-check"><input type="checkbox" checked={ada} onChange={(e) => { setAda(e.target.checked); setSiapkan({}); }} /> Sebagian sudah difaktur dan tinggal dikirim</label>
                {ada && <JumlahSatuan label="Jumlah yang sudah difaktur" rasio={b.rasio} isi={siapkan} onUbah={setSiapkan} help="Yang ikut terhitung di atas, tetapi sudah milik toko." required />}
                {salah && <MessageStrip tone="neg" title="Belum tersimpan.">{salah}</MessageStrip>}
                <div className="fi-btnrow"><Button variant="primary" busy={sibuk} disabled={belum > 0 || keluar === null} disabledReason={belum > 0 ? "Isi jumlah di tiap tempat. Tulis 0 bila tidak ada." : "Isi jumlah yang sudah difaktur"} onClick={() => void simpan()}>Simpan hitungan</Button><Button onClick={onBatal}>Batal</Button></div>
            </div>
        </Section>
    );
}

type Form = { id: string; onTutup: () => void; onJadi: (teks: string) => void };
function FormSebab({ jaga, id, b, onTutup, onJadi }: Form & { jaga: Jaga; b: BarangHitung }) {
    const [sebab, setSebab] = useState(b.sebab ?? "");
    return (
        <DialogIsian jaga={jaga} terisi={sebab.trim() !== (b.sebab ?? "")} open onClose={onTutup} title={`Sebab selisih ${b.nama}`} facts={b.angka ? [["Selisih", b.angka.selisih]] : undefined} confirmLabel="Kirim ke Accounting" confirmDisabled={sebab.trim().length < 10 ? "Tulis sebabnya (minimal 10 huruf)" : undefined}
            onConfirm={async () => { await tindak("hitung_sebab", { hitungId: id, itemNo: b.itemNo, sebab }); onJadi(`Selisih ${b.nama} menunggu persetujuan Accounting.`); }}>
            <FormField label="Sebab" required help="Yang sudah Anda periksa, bukan perkiraan.">{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={500} value={sebab} onChange={(e) => setSebab(e.target.value)} />}</FormField>
        </DialogIsian>
    );
}
function FormDokumen({ jaga, id, kode, onTutup, onJadi }: Form & { jaga: Jaga; kode: string[] }) {
    const [dokumen, setDokumen] = useState("");
    return (
        <DialogIsian jaga={jaga} terisi={Boolean(dokumen.trim())} open onClose={onTutup} title={`Nomor penyesuaian untuk ${kode.length} barang`} description="Biasanya terpasang sendiri begitu penyesuaiannya disimpan di Accurate. Isi di sini bila belum terpasang; barang dan jumlahnya dicocokkan dulu." confirmLabel="Cocokkan" confirmDisabled={dokumen.trim() ? undefined : "Isi nomor dokumennya"}
            onConfirm={async () => { const h = await tindak("hitung_dokumen", { hitungId: id, itemNo: kode, dokumen }), tidak = h.tidak as string[]; onJadi(`${h.barang} barang tercatat di ${dokumen.trim().toUpperCase()}.${tidak.length ? ` ${tidak.length} barang jumlahnya tidak sama: ${tidak.slice(0, 5).join(", ")}.` : ""}`); }}>
            <FormField label="Nomor Penyesuaian Persediaan" required>{(a) => <input {...a} className="fi-input" maxLength={60} autoComplete="off" value={dokumen} onChange={(e) => setDokumen(e.target.value)} />}</FormField>
        </DialogIsian>
    );
}
