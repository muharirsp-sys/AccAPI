/*
 * Tujuan: Barang datang (owner Q152, Q155-Q157): petugas mencatat yang dihitungnya per barang, dicocokkan dengan LPB Accurate, dan selisihnya diselesaikan Kepala Gudang.
 * Caller: ./Gudang. Dependensi: GET /api/gudang?bagian=datang|datang_rinci|pilihan, POST datang|datang_lpb|datang_tuntas. Main Functions: Datang (default). Side Effects: HTTP; isian yang belum disimpan ditahan browser.
 */
"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, DaftarNilai, EmptyState, FlexibleColumnLayout, ListItem, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { PENYEBAB, SEBAB_MASALAH, STATUS_DATANG, type SebabMasalah } from "@/lib/gudang/aturan";
import type { BarisDaftarDatang, LpbSendiri, RinciDatang } from "@/lib/gudang/datang";
import type { Temuan } from "@/lib/gudang/db";
import { hariIniWita, tanggalWita, waktuWita } from "@/lib/tampil";
import { CariBarang, DialogIsian, GARIS, Isian, JumlahSatuan, PilihRak, POLOS, pesan, tindak, totalJumlah, useGudang, useIsian, type Dasar, type IsiJumlah, type Jaga, type Pilihan } from "./bersama";

const BARU = "baru";
export default function Datang({ gudang, hak, kabar, jaga }: Dasar) {
    const [buka, setBuka] = useState(""), [load, ulang] = useGudang<{ rows: BarisDaftarDatang[]; lpb: LpbSendiri[] }>({ bagian: "datang", gudang }), d = load.data;
    const lihat = (id: string) => { if (id !== buka) jaga.tanya(() => setBuka(id)); }, selesai = (id: string, t: string) => { setBuka(id); ulang(); kabar(t); };
    const daftar = (
        <Section title="Barang datang" subtitle={d ? `${d.rows.length} catatan` : undefined} actions={hak.catat ? <Button variant="primary" onClick={() => lihat(BARU)}>Catat barang datang</Button> : undefined}>
            <Tunggu load={load} ulang={ulang} label="Barang datang" />
            {d && (d.rows.length === 0 ? <EmptyState title="Belum ada barang datang yang dicatat" message={hak.catat ? "Catat barang yang baru turun dari mobil, sebelum LPB dibuat." : "Petugas gudang yang mencatatnya."} />
                : <ul style={POLOS}>{d.rows.map((r) => <li key={r.id}><ListItem nama={r.divisi} title={`${tanggalWita(r.tanggal)}, ${r.barang} baris${r.suratJalan ? `, surat jalan ${r.suratJalan}` : ""}`} meta={r.lpbNo ?? `Dicatat ${r.oleh}`} current={buka === r.id} badge={<StatusBadge tone={STATUS_DATANG[r.status].tone}>{STATUS_DATANG[r.status].label}</StatusBadge>} onClick={() => lihat(r.id)} /></li>)}</ul>)}
            {d && d.lpb.length > 0 && <div className="fi-sect-in"><h3 className="fi-label">LPB yang barangnya belum dicatat petugas</h3>
                <DaftarNilai label="LPB tanpa catatan" items={d.lpb.map((l) => ({ key: String(l.lpbId), nama: l.nomor, ket: `${l.pemasok}, ${tanggalWita(l.tanggal)}`, nilai: `${l.barang} barang` }))} /></div>}
        </Section>
    );
    return (
        <FlexibleColumnLayout list={daftar} detailOpen={Boolean(buka)} onBack={() => lihat("")} listLabel="Daftar barang datang" detailLabel="Rincian barang datang"
            detail={buka === BARU ? <FormDatang gudang={gudang} jaga={jaga} onJadi={selesai} /> : buka ? <Rinci key={buka} id={buka} atur={hak.atur} jaga={jaga} onUbah={(t) => { ulang(); kabar(t); }} /> : <EmptyState title="Pilih catatan" message="Perbandingan dengan LPB tampil di sini." />} />
    );
}

// ---------------------------------------------------------------- isian
type Baris = { kunci: string; itemNo: string; sementaraId: number | null; nama: string; baik: number; masalah: number; sebab: SebabMasalah | ""; kedaluwarsa: string; batch: string; rakId: string; teks: string };
const SEBAB_DATANG = (Object.keys(SEBAB_MASALAH) as SebabMasalah[]).filter((s) => s !== "lain");
function FormDatang({ gudang, jaga, onJadi }: { gudang: string; jaga: Jaga; onJadi: (id: string, teks: string) => void }) {
    const [pilihan, ulang] = useGudang<Pilihan>({ bagian: "pilihan", gudang }), [divisi, setDivisi] = useState(""), [tanggal, setTanggal] = useState(hariIniWita()), [sj, setSj] = useState(""), [catatan, setCatatan] = useState(""), [barang, setBarang] = useState<Baris[]>([]), [sedang, setSedang] = useState(false), [ke, setKe] = useState(0), [salah, setSalah] = useState(""), [sibuk, setSibuk] = useState(false);
    const id = useRef("");
    useIsian(jaga, barang.length > 0 || sedang || Boolean(sj.trim() || catatan.trim()));
    const ubah = (b: Baris[]) => { setBarang(b); setSalah(""); };
    async function simpan() {
        if (!divisi) return setSalah("Pilih divisinya.");
        setSibuk(true); setSalah("");
        id.current ||= crypto.randomUUID(); // dikirim ulang sesudah sinyal putus = catatan yang sama
        try {
            const h = await tindak("datang", { isi: { id: id.current, gudang, divisi, tanggal, suratJalan: sj, catatan, barang } });
            onJadi(id.current, h.lpb ? `Barang datang tersimpan dan cocok dengan ${h.lpb}.` : "Barang datang tersimpan. Dicocokkan otomatis begitu LPB-nya dibuat di Accurate.");
        } catch (e) { setSalah(pesan(e)); setSibuk(false); }
    }
    return (
        <Section title="Catat barang datang" subtitle={gudang}>
            <div className="fi-sect-in grid gap-4">
                {!pilihan.data && <Tunggu load={pilihan} ulang={ulang} label="Pilihan divisi dan rak" />}
                <Isian>
                    <FormField label="Divisi" required>{(a) => <select {...a} className="fi-input" value={divisi} onChange={(e) => setDivisi(e.target.value)}><option value="">Pilih divisi</option>{pilihan.data?.divisi.map((x) => <option key={x}>{x}</option>)}</select>}</FormField>
                    <FormField label="Tanggal datang" required>{(a) => <input {...a} type="date" className="fi-input" max={hariIniWita()} value={tanggal} onChange={(e) => setTanggal(e.target.value)} />}</FormField>
                    <FormField label="Nomor surat jalan">{(a) => <input {...a} className="fi-input" maxLength={80} value={sj} onChange={(e) => setSj(e.target.value)} />}</FormField>
                    <FormField label="Catatan">{(a) => <input {...a} className="fi-input" maxLength={500} value={catatan} onChange={(e) => setCatatan(e.target.value)} />}</FormField>
                </Isian>
                {barang.length > 0 && <section aria-label="Barang yang sudah diisi"><h3 className="fi-label">Sudah diisi: {barang.length} baris</h3><ul style={POLOS}>{barang.map((b) => (
                    <li key={b.kunci} className="flex items-start justify-between gap-3" style={GARIS}><span className="min-w-0" style={{ overflowWrap: "anywhere" }}>{b.nama}<span className="fi-small fi-muted" style={{ display: "block" }}>{b.teks}</span></span>
                        <Button variant="tertiary" onClick={() => ubah(barang.filter((x) => x !== b))} aria-label={`Hapus ${b.nama}`}>Hapus</Button></li>))}</ul></section>}
                <TambahBarang key={ke} pilihan={pilihan.data} onSedang={setSedang} onBatal={() => setKe(ke + 1)} onTambah={(b) => { ubah([...barang, b]); setKe(ke + 1); }} />
                {salah && <MessageStrip tone="neg" title="Belum tersimpan.">{salah}</MessageStrip>}
                <div className="fi-btnrow"><Button variant="primary" busy={sibuk} disabled={barang.length === 0 || sedang} disabledReason={sedang ? "Barang yang sedang diisi belum masuk daftar. Tekan Tambah ke daftar, atau Batalkan barang ini" : "Tambahkan barangnya dulu"} onClick={() => void simpan()}>Simpan barang datang</Button></div>
            </div>
        </Section>
    );
}
/** `onSedang` memberi tahu ada barang yang sudah dipilih tetapi belum masuk daftar, supaya tidak hilang saat disimpan. */
function TambahBarang({ pilihan, onTambah, onBatal, onSedang }: { pilihan: Pilihan | undefined; onTambah: (b: Baris) => void; onBatal: () => void; onSedang: (x: boolean) => void }) {
    const [b, setB] = useState<Temuan | null>(null), [tanpaKode, setTanpaKode] = useState(false), [sementara, setSementara] = useState(""), [baik, setBaik] = useState<IsiJumlah>({}), [rusak, setRusak] = useState<IsiJumlah>({}), [adaRusak, setAdaRusak] = useState(false), [sebab, setSebab] = useState<SebabMasalah | "">(""), [tgl, setTgl] = useState(""), [batch, setBatch] = useState(""), [rakId, setRakId] = useState("");
    const s = pilihan?.sementara.find((x) => String(x.id) === sementara), rasio = b?.rasio ?? {}, ada = tanpaKode ? s : b, nBaik = totalJumlah(baik, rasio), nRusak = adaRusak ? totalJumlah(rusak, rasio) : 0, kosong = !Object.values(baik).some((x) => x.trim());
    const dipilih = Boolean(ada), kosongkan = () => { setBaik({}); setRusak({}); setAdaRusak(false); setSebab(""); setTgl(""); setBatch(""); }; // barang lain = isian baru
    useEffect(() => { onSedang(dipilih); return () => onSedang(false); }, [dipilih, onSedang]);
    const kurang = !ada ? "Pilih barangnya dulu" : nBaik === null && !(kosong && nRusak) ? "Isi jumlah yang baik" : nRusak === null ? "Isi jumlah yang bermasalah" : (nBaik ?? 0) + nRusak <= 0 ? "Isi jumlahnya" : nRusak > 0 && !sebab ? "Pilih masalah barangnya" : b?.wajibTanggal && !tgl ? "Divisi ini wajib mengisi tanggal kedaluwarsa" : b?.wajibBatch && !batch.trim() ? "Divisi ini wajib mengisi nomor batch" : undefined;
    const tulis = (isi: IsiJumlah) => Object.entries(isi).filter(([, x]) => x.trim()).map(([satuan, x]) => `${x} ${satuan}`.trim()).join(" ") || "0";
    const tambah = () => onTambah({ kunci: crypto.randomUUID(), itemNo: tanpaKode ? "" : b!.no, sementaraId: tanpaKode ? s!.id : null, nama: tanpaKode ? s!.nama : b!.nama, baik: nBaik ?? 0, masalah: nRusak ?? 0, sebab: nRusak ? sebab : "", kedaluwarsa: tgl, batch, rakId,
        teks: [`Baik ${tulis(baik)}`, nRusak ? `${SEBAB_MASALAH[sebab as SebabMasalah].toLowerCase()} ${tulis(rusak)}` : "", tgl && `kedaluwarsa ${tanggalWita(tgl)}`, batch && `batch ${batch}`, rakId && `rak ${pilihan?.rak.find((r) => r.id === rakId)?.kode}`].filter(Boolean).join(", ") });
    return (
        <section aria-label="Tambah barang" className="grid gap-3" style={GARIS}>
            {tanpaKode ? <FormField label="Barang yang belum punya kode Accurate" required help={pilihan?.sementara.length === 0 ? "Belum ada barang baru yang diusulkan." : "Kodenya tersambung otomatis sesudah dibuat di Accurate."}>
                {(a) => <select {...a} className="fi-input" value={sementara} onChange={(e) => { setSementara(e.target.value); kosongkan(); }}><option value="">Pilih barang</option>{pilihan?.sementara.map((x) => <option key={x.id} value={x.id}>{x.nama} ({x.principal})</option>)}</select>}</FormField>
                : <CariBarang nilai={b} onUbah={(x) => { setB(x); kosongkan(); }} label="Barang berikutnya" bolehUsul />}
            <div className="fi-btnrow"><Button variant="tertiary" style={{ marginLeft: "calc(-1 * var(--ctl-px))" }} onClick={() => { setTanpaKode(!tanpaKode); setB(null); setSementara(""); kosongkan(); }}>{tanpaKode ? "Cari di daftar barang Accurate" : "Barangnya belum punya kode"}</Button>{tanpaKode && <Link href="/pusat-barang" className="fi-btn fi-btn--tertiary">Usulkan barang baru</Link>}</div>
            {ada && <>
                <JumlahSatuan label={s && tanpaKode && s.satuan ? `Jumlah yang baik (${s.satuan})` : "Jumlah yang baik"} rasio={rasio} isi={baik} onUbah={setBaik} required />
                <label className="fi-check"><input type="checkbox" checked={adaRusak} onChange={(e) => { setAdaRusak(e.target.checked); setRusak({}); setSebab(""); }} /> Ada yang rusak, salah kirim, atau dekat tanggal kedaluwarsa</label>
                {adaRusak && <Isian><JumlahSatuan label="Jumlah bermasalah" rasio={rasio} isi={rusak} onUbah={setRusak} required />
                    <FormField label="Masalahnya" required>{(a) => <select {...a} className="fi-input" value={sebab} onChange={(e) => setSebab(e.target.value as SebabMasalah)}><option value="">Pilih masalah</option>{SEBAB_DATANG.map((x) => <option key={x} value={x}>{SEBAB_MASALAH[x]}</option>)}</select>}</FormField></Isian>}
                <Isian>
                    <FormField label="Tanggal kedaluwarsa" required={b?.wajibTanggal} help="Tanggal berbeda = baris sendiri.">{(a) => <input {...a} type="date" className="fi-input" value={tgl} onChange={(e) => setTgl(e.target.value)} />}</FormField>
                    <FormField label="Nomor batch" required={b?.wajibBatch}>{(a) => <input {...a} className="fi-input" maxLength={60} value={batch} onChange={(e) => setBatch(e.target.value)} />}</FormField>
                    <PilihRak rak={pilihan?.rak} nilai={rakId} onUbah={setRakId} />
                </Isian>
                <div className="fi-btnrow"><Button disabled={Boolean(kurang)} disabledReason={kurang} onClick={tambah}>Tambah ke daftar</Button><Button variant="tertiary" onClick={onBatal}>Batalkan barang ini</Button></div></>}
        </section>
    );
}

// ---------------------------------------------------------------- rincian
function Rinci({ id, atur, jaga, onUbah }: { id: string; atur: boolean; jaga: Jaga; onUbah: (teks: string) => void }) {
    const [load, ulang] = useGudang<RinciDatang>({ bagian: "datang_rinci", id }), [aksi, setAksi] = useState<{ jenis: "lpb"; lpbId: number; nomor: string } | { jenis: "tuntas" } | null>(null), [penyebab, setPenyebab] = useState(""), [catatan, setCatatan] = useState(""), r = load.data;
    if (!r) return <Tunggu load={load} ulang={ulang} label="Rincian barang datang" />;
    const { d } = r, beda = r.banding.filter((b) => b.beda), tutup = () => { setAksi(null); setCatatan(""); setPenyebab(""); }, selesai = (t: string) => { tutup(); ulang(); onUbah(t); }, terbuka = d.status === "beda" || d.status === "tunggu";
    return (
        <Section title={`${d.divisi}, ${tanggalWita(d.tanggal)}`} subtitle={[d.suratJalan && `Surat jalan ${d.suratJalan}`, `dicatat ${d.olehNama}, ${waktuWita(d.pada)}`].filter(Boolean).join(", ")}
            actions={atur && terbuka ? <Button onClick={() => setAksi({ jenis: "tuntas" })}>{d.status === "beda" ? "Selesaikan selisih" : "Tutup tanpa LPB"}</Button> : undefined}>
            <div className="fi-sect-in grid gap-4">
                <span><StatusBadge tone={STATUS_DATANG[d.status].tone}>{STATUS_DATANG[d.status].label}</StatusBadge> {d.lpbNo}</span>
                {d.catatan && <p className="fi-small">Catatan: {d.catatan}</p>}
                {d.status === "tuntas" && <MessageStrip tone="info" title={`Penyebab: ${d.penyebab ? PENYEBAB[d.penyebab] : ""}.`}>{d.tuntasCatatan} ({d.tuntasNama})</MessageStrip>}
                {(d.status === "tunggu" || r.kandidat.length > 0) && (r.kandidat.length === 0 ? <MessageStrip tone="info">Belum ada LPB yang isinya mirip. Dicocokkan otomatis begitu LPB-nya dibuat di Accurate.</MessageStrip>
                    : <section aria-label="LPB yang mirip"><h3 className="fi-label">{d.status === "tunggu" ? "LPB yang mirip" : "LPB yang mirip, bila ternyata dibuat belakangan"}</h3><ul style={POLOS}>{r.kandidat.map((k) => (
                        <li key={k.lpbId} className="flex items-start justify-between gap-3" style={GARIS}><span className="min-w-0"><b>{k.nomor}</b><span className="fi-small fi-muted" style={{ display: "block" }}>{k.pemasok}, {tanggalWita(k.tanggal)}{k.po ? `, PO ${k.po}` : ""}. {k.beda === 0 ? "Semua jumlahnya sama" : `${k.beda} dari ${k.barang} barang berbeda`}</span></span>
                            {atur && <Button onClick={() => setAksi({ jenis: "lpb", lpbId: k.lpbId, nomor: k.nomor })}>Pakai LPB ini</Button>}</li>))}</ul></section>)}
                {beda.length > 0 && <section aria-label="Barang yang berbeda"><h3 className="fi-label">Berbeda dengan LPB: {beda.length} barang</h3>
                    <DaftarNilai items={beda.map((b) => ({ key: b.itemNo, nama: b.nama, ket: b.itemNo, nilai: `Datang ${b.datangTeks}`, ketNilai: `LPB ${b.lpbTeks}`, nada: "neg" as const }))} /></section>}
                <section aria-label="Yang dihitung petugas"><h3 className="fi-label">Yang dihitung petugas</h3>
                    <DaftarNilai items={r.barang.map((b) => ({ key: String(b.baris), nama: b.nama, ket: [b.itemNo ?? "Belum punya kode", b.kedaluwarsa && `kedaluwarsa ${tanggalWita(b.kedaluwarsa)}`, b.batch && `batch ${b.batch}`, b.rak && `rak ${b.rak}`].filter(Boolean).join(", "), nilai: b.baik, ketNilai: b.masalah ? `${b.sebab} ${b.masalah}` : undefined }))} /></section>
            </div>
            {aksi?.jenis === "lpb" && <ConfirmDialog open onClose={() => { tutup(); ulang(); }} title={`Pakai ${aksi.nomor}?`} description={`Catatan ini dibandingkan dengan LPB itu. Pilihannya tidak bisa diganti.${d.status === "tuntas" ? " Penyelesaian yang sudah ditulis tidak berlaku lagi dan tidak tampil lagi di sini." : ""}`} confirmLabel="Pakai LPB ini"
                onConfirm={async () => { const h = await tindak("datang_lpb", { id, lpbId: aksi.lpbId, dilihat: d.status }); selesai(h.status === "cocok" ? `Cocok dengan ${aksi.nomor}.` : `Dibandingkan dengan ${aksi.nomor}. Selesaikan barang yang berbeda.`); }} />}
            {aksi?.jenis === "tuntas" && <DialogIsian jaga={jaga} terisi={Boolean(penyebab || catatan.trim())} open onClose={tutup} title={d.status === "beda" ? "Selesaikan selisih" : "Tutup tanpa LPB"} description={d.status === "beda" ? "Hitungan petugas dan LPB tidak berubah. Yang disimpan adalah penyebab dan penyelesaiannya. Barang yang tidak tertulis di LPB tidak dihitung lagi sebagai isi gudang, sampai LPB-nya dibetulkan di Accurate." : "Pakai ini bila barangnya memang tidak dibuatkan LPB, misalnya dibawa pulang lagi. Barangnya tidak dihitung lagi sebagai isi gudang."} confirmLabel="Simpan penyelesaian"
                confirmDisabled={!penyebab ? "Pilih penyebabnya" : catatan.trim().length < 10 ? "Tulis penyelesaiannya (minimal 10 huruf)" : undefined} onConfirm={async () => { await tindak("datang_tuntas", { id, penyebab, catatan }); selesai("Penyelesaian tersimpan."); }}>
                <FormField label="Penyebab dari bagian" required>{(a) => <select {...a} className="fi-input" value={penyebab} onChange={(e) => setPenyebab(e.target.value)}><option value="">Pilih bagian</option>{Object.entries(PENYEBAB).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</FormField>
                <FormField label="Penyelesaian" required>{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={500} value={catatan} onChange={(e) => setCatatan(e.target.value)} />}</FormField>
            </DialogIsian>}
        </Section>
    );
}
