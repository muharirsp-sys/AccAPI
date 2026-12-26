/*
 * Tujuan: Kas dan Bank, bagian Mutasi bank (owner Q141, Q142, Q305, Q307, Q576): impor rekening koran, mutasi yang belum teridentifikasi, usulan pasangannya, dan yang sudah terpasang.
 * Caller: ./KasBank. Dependensi: GET /api/kas?bagian=mutasi|calon|berkas, POST periksa_berkas|simpan_berkas|batal_berkas|pasang|lepas, xlsx. Main Functions: Mutasi (default), Impor, Pilih, Berkas. Side Effects: HTTP; membaca berkas pilihan petugas.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, pesan } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, DaftarNilai, EmptyState, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import type { AkunIni } from "@/lib/kas/db";
import { JENIS_PASANGAN, KEADAAN_MUTASI, type BarisMutasi, type KeadaanMutasi } from "@/lib/kas/mutasi";
import type { BarisBerkas, BarisMutasiIni, CalonLihat } from "@/lib/kas/mutasi-db";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { angka, rentang, tindak, useKas, type Dasar } from "./bersama";

const KEADAAN = Object.keys(KEADAAN_MUTASI) as KeadaanMutasi[];
const arah = (n: number) => `${n > 0 ? "Masuk" : "Keluar"} ${rupiah(Math.abs(n))}`;
type Isi = { rows: BarisMutasiIni[]; hitung: Record<KeadaanMutasi, number> };
export default function Mutasi({ hak, kabar, jaga, akun }: Dasar & { akun: readonly AkunIni[] }) {
    const bank = akun.filter((a) => a.jenis === "bank"), [keadaan, setKeadaan] = useState<KeadaanMutasi>("asing"), [rek, setRek] = useState(""), [load, ulang] = useKas<Isi>({ bagian: "mutasi", keadaan, akun: rek }), d = load.data;
    const [impor, setImpor] = useState(false), [pilih, setPilih] = useState<BarisMutasiIni | null>(null), [lepas, setLepas] = useState<BarisMutasiIni | null>(null), [sibuk, setSibuk] = useState(0), [salah, setSalah] = useState(""), [versi, setVersi] = useState(0);
    const jadi = (t: string) => { setSalah(""); setVersi((v) => v + 1); ulang(); kabar(t); };
    async function terima(m: BarisMutasiIni) {
        setSibuk(m.id); setSalah("");
        try { await tindak("pasang", { mutasiId: m.id, pasang: m.usulan!.pasang.map(({ jenis, rujukan, nilai }) => ({ jenis, rujukan, nilai })), catatan: "" }); jadi("Usulan pasangan diterima."); } catch (e) { setSalah(pesan(e)); }
        setSibuk(0);
    }
    const aksi = (m: BarisMutasiIni) => !hak.catat ? null : m.pasangan.length ? <Button variant="tertiary" onClick={() => setLepas(m)}>Lepaskan</Button>
        : <span className="fi-btnrow">{m.usulan && m.usulan.pasang.length > 0 && <Button busy={sibuk === m.id} disabled={sibuk > 0} disabledReason="Sedang menyimpan" onClick={() => void terima(m)}>Terima usulan</Button>}<Button variant="tertiary" onClick={() => setPilih(m)}>Pilih dokumen</Button></span>;
    const milik = (m: BarisMutasiIni) => m.pasangan.length ? m.pasangan.map((p) => `${JENIS_PASANGAN[p.jenis]}${p.judul ? ` ${p.judul}` : ""}${m.pasangan.length > 1 ? ` (${rupiah(p.nilai)})` : ""}`).join("; ") : m.usulan ? !m.usulan.pasang.length ? "Beberapa dokumen cocok" : m.usulan.pasang.map((p) => `${JENIS_PASANGAN[p.jenis]} ${p.judul}`).join("; ") : "Belum diketahui";
    const bukti = (m: BarisMutasiIni) => m.pasangan.length ? `${m.pasangan[0].bukti}. ${m.pasangan[0].cara === "otomatis" ? "Dipasang otomatis" : `Dipasang ${m.pasangan[0].olehNama}`}` : m.usulan?.bukti ?? "";
    return (
        <div className="grid gap-4">
            {salah && <MessageStrip tone="neg" title="Belum tersimpan." onClose={() => setSalah("")}>{salah}</MessageStrip>}
            <Section title="Mutasi bank" subtitle="Nominal yang sama saja tidak dianggap bukti. Yang belum jelas tetap belum teridentifikasi" actions={hak.catat ? <Button variant="primary" disabled={!bank.length} disabledReason="Pilih rekening banknya dulu di bagian Atur" onClick={() => setImpor(true)}>Impor rekening koran</Button> : undefined}>
                <div className="fi-sect-in flex flex-wrap items-end gap-3">
                    <div className="fi-segs" role="group" aria-label="Keadaan mutasi" style={{ flexWrap: "wrap" }}>{KEADAAN.map((k) => <button key={k} type="button" aria-pressed={keadaan === k} onClick={() => setKeadaan(k)}>{KEADAAN_MUTASI[k]} {d && <span className="fi-count">{d.hitung[k]}</span>}</button>)}</div>
                    {bank.length > 1 && <div style={{ flex: "1 1 200px", maxWidth: 320 }}><FormField label="Rekening">{(a) => <select {...a} className="fi-input" value={rek} onChange={(e) => setRek(e.target.value)}><option value="">Semua rekening</option>{bank.map((b) => <option key={b.akun} value={b.akun}>{b.nama}</option>)}</select>}</FormField></div>}
                </div>
                {!d ? <Tunggu load={load} ulang={ulang} label="Mutasi" /> : <ResponsiveTable title={KEADAAN_MUTASI[keadaan]} count={d.hitung[keadaan]} rows={d.rows} rowKey={(m) => String(m.id)} status={load.status} error={load.error} onRetry={ulang}
                    columns={[{ key: "t", header: "Tanggal", cell: (m) => <>{tanggalWita(m.tanggal)}<br /><span className="fi-small fi-muted">{m.namaAkun}</span></> }, { key: "k", header: "Keterangan bank", cell: (m) => <span style={{ overflowWrap: "anywhere" }}>{m.ket}</span> }, { key: "v", header: "Nilai", align: "end", cell: (m) => arah(m.nilai) },
                        ...(keadaan === "asing" ? [] : [{ key: "p", header: keadaan === "pasang" ? "Pasangan" : "Usulan", cell: (m: BarisMutasiIni) => <>{milik(m)}<br /><span className="fi-small fi-muted">{bukti(m)}</span></> }]), ...(hak.catat ? [{ key: "a", header: "Tindakan", cell: aksi }] : [])]}
                    mobileItem={(m) => <div className="grid gap-2"><ListItem nama={m.ket} amount={rupiah(Math.abs(m.nilai))} title={`${m.nilai > 0 ? "Masuk" : "Keluar"} ${tanggalWita(m.tanggal)}, ${m.namaAkun}`} meta={keadaan === "asing" ? undefined : `${milik(m)}. ${bukti(m)}`} />{aksi(m) && <div style={{ padding: "0 12px 10px" }}>{aksi(m)}</div>}</div>}
                    empty={keadaan === "asing" ? { title: "Tidak ada mutasi yang belum jelas", message: d.hitung.pasang + d.hitung.usulan ? "Semua mutasi sudah punya pasangan atau usulan." : "Impor rekening koran dulu. Mutasinya tampil di sini sesudah itu." } : keadaan === "usulan" ? { title: "Tidak ada usulan" } : { title: "Belum ada mutasi yang terpasang" }} />}
                {d && d.hitung[keadaan] > d.rows.length && <p className="fi-sect-in fi-small fi-muted" style={{ margin: 0 }}>{angka(d.rows.length)} terbaru ditampilkan. Yang lain tampil sesudah yang ini selesai.</p>}
            </Section>
            <Berkas key={versi} bisa={hak.catat} onJadi={jadi} />
            {impor && <Impor bank={bank} jaga={jaga} onTutup={() => setImpor(false)} onJadi={(t) => { setImpor(false); jadi(t); }} />}
            {pilih && <Pilih m={pilih} jaga={jaga} onTutup={() => setPilih(null)} onJadi={() => { setPilih(null); jadi("Pasangan mutasi tersimpan."); }} />}
            <ConfirmDialog open={lepas !== null} onClose={() => setLepas(null)} title="Lepaskan pasangan mutasi ini?" description="Mutasinya kembali belum teridentifikasi, dan tidak dipasangkan lagi secara otomatis ke dokumen yang sama." facts={lepas ? [["Keterangan bank", lepas.ket], ["Nilai", arah(lepas.nilai)], ["Pasangan", milik(lepas)]] : []} factsAlign="start" confirmLabel="Lepaskan" cancelLabel="Kembali" tone="negative" onConfirm={async () => { await tindak("lepas", { mutasiId: lepas!.id }); setLepas(null); jadi("Pasangan mutasi dilepas."); }} />
        </div>
    );
}

// ---------------------------------------------------------------- impor
type Periksa = { jumlah: number; baru: number; dari: string; sampai: string; masuk: number; keluar: number; saldoAwal: number | null; saldoAkhir: number | null; putus: number; dilewati: number; mundur: number; duaArti: boolean; contoh: BarisMutasi[]; buku: number };
/** Lembar dengan baris terbanyak. CSV dibaca sebagai teks supaya 03/04 tidak dibalik menjadi 4 Maret. */
async function bacaLembar(berkas: File): Promise<unknown[][]> {
    const XLSX = await import("xlsx"), wb = XLSX.read(await berkas.arrayBuffer(), { type: "array", raw: /\.(csv|txt)$/i.test(berkas.name) });
    return wb.SheetNames.map((n) => XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, raw: true, defval: null, blankrows: false })).sort((a, b) => b.length - a.length)[0] ?? [];
}
function Impor({ bank, jaga, onTutup, onJadi }: { bank: readonly AkunIni[]; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: (t: string) => void }) {
    const [akun, setAkun] = useState(bank.length === 1 ? bank[0].akun : ""), [berkas, setBerkas] = useState<{ nama: string; rows: unknown[][] } | null>(null), [p, setP] = useState<Periksa | null>(null), [salah, setSalah] = useState(""), [sibuk, setSibuk] = useState(false), [pakai, setPakai] = useState(true);
    const sambung = p !== null && p.saldoAkhir !== null && p.putus === 0 && p.dilewati === 0 && p.mundur === 0 && !p.duaArti;
    async function periksa(a: string, b: typeof berkas) {
        setP(null); setSalah("");
        if (!a || !b) return;
        setSibuk(true);
        try { setP(await tindak("periksa_berkas", { akun: a, nama: b.nama, rows: b.rows }) as unknown as Periksa); } catch (e) { setSalah(pesan(e)); }
        setSibuk(false);
    }
    async function ambil(f: File | undefined) {
        setBerkas(null); setP(null); setSalah("");
        if (!f) return;
        setSibuk(true);
        try { const b = { nama: f.name, rows: await bacaLembar(f) }; setBerkas(b); await periksa(akun, b); } catch { setSalah("Berkasnya tidak bisa dibuka. Simpan sebagai Excel atau CSV dari internet banking, lalu coba lagi."); setSibuk(false); }
    }
    return (
        <DialogIsian jaga={jaga} terisi={berkas !== null} open onClose={onTutup} title="Impor rekening koran" description="Excel atau CSV dari internet banking. Mutasi yang sudah pernah masuk tidak digandakan." confirmLabel="Simpan mutasi" confirmDisabled={!akun ? "Pilih rekeningnya" : !berkas ? "Pilih berkasnya" : sibuk ? "Sedang memeriksa berkas" : !p ? "Berkasnya belum bisa dipakai" : !p.baru ? "Semua mutasi di berkas ini sudah tersimpan" : undefined}
            facts={p ? [["Tanggal", rentang(p.dari, p.sampai)], ["Mutasi baru", `${angka(p.baru)} dari ${angka(p.jumlah)}`], ["Uang masuk", rupiah(p.masuk)], ["Uang keluar", rupiah(p.keluar)], ["Saldo akhir di berkas", p.saldoAkhir === null ? "Tidak ada" : rupiah(p.saldoAkhir)], ["Saldo buku Accurate sekarang", rupiah(p.buku)]] : undefined}
            onConfirm={async () => { const h = await tindak("simpan_berkas", { akun, nama: berkas!.nama, rows: berkas!.rows, konfirmasi: sambung && pakai }); onJadi(`${angka(Number(h.baru))} mutasi tersimpan. ${h.terpasang === null ? "Pasangannya belum sempat dicari, dan dicoba lagi paling lama satu jam." : `${angka(Number(h.terpasang))} langsung terpasang.`}${h.dikonfirmasi ? " Saldonya dikonfirmasi." : ""}`); }}>
            <Isian><FormField label="Rekening" required>{(a) => <select {...a} className="fi-input" value={akun} onChange={(e) => { setAkun(e.target.value); void periksa(e.target.value, berkas); }}><option value="">Pilih rekening</option>{bank.map((b) => <option key={b.akun} value={b.akun}>{b.nama}</option>)}</select>}</FormField>
                <FormField label="Berkas" required>{(a) => <input {...a} type="file" accept=".xlsx,.xls,.csv" className="fi-input" onChange={(e) => void ambil(e.target.files?.[0])} />}</FormField></Isian>
            <div role="status">{sibuk && <span className="fi-small fi-muted">Memeriksa berkas...</span>}</div>
            {salah && <MessageStrip tone="neg" title="Berkasnya belum bisa dipakai.">{salah}</MessageStrip>}
            {p && p.dilewati > 0 && <MessageStrip tone="warn" title={`${angka(p.dilewati)} baris tidak terbaca.`}>Tanggal atau nilainya tidak dikenali, jadi baris itu tidak ikut tersimpan. Betulkan di berkasnya, lalu pilih lagi. Saldo akhirnya tidak dipakai sebagai konfirmasi.</MessageStrip>}
            {p?.duaArti && <MessageStrip tone="warn" title="Tanggalnya bisa dibaca dua cara.">Dibaca hari lebih dulu, dari {tanggalWita(p.dari)} sampai {tanggalWita(p.sampai)}. Bila keliru, jangan disimpan: ubah dulu susunan tanggal di berkasnya. Saldo akhirnya tidak dipakai sebagai konfirmasi.</MessageStrip>}
            {p && p.mundur > 0 && <MessageStrip tone="warn" title={`Tanggal tidak berurutan di ${angka(p.mundur)} baris.`}>Hari dan bulannya mungkin tertukar. Periksa tanggalnya di berkas sebelum menyimpan. Saldo akhirnya tidak dipakai sebagai konfirmasi.</MessageStrip>}
            {p && p.putus > 0 && <MessageStrip tone="warn" title={`Saldo tidak menyambung di ${angka(p.putus)} baris.`}>Mungkin ada mutasi yang hilang dari berkas. Saldo akhirnya tidak dipakai sebagai konfirmasi.</MessageStrip>}
            {p && <div><h3 className="fi-small fi-muted" style={{ margin: 0 }}>Baris pertama, pastikan arahnya benar</h3><DaftarNilai label="Baris pertama" items={p.contoh.slice(0, 4).map((x, i) => ({ key: String(i), nama: x.ket, ket: tanggalWita(x.tanggal), nilai: arah(x.nilai) }))} /></div>}
            {sambung && <label className="fi-check"><input type="checkbox" checked={pakai} onChange={(e) => setPakai(e.target.checked)} /> Pakai saldo akhirnya sebagai saldo yang dikonfirmasi</label>}
        </DialogIsian>
    );
}

// ---------------------------------------------------------------- pilih dokumen
type Cara = "dokumen" | "bank" | "lain";
const bulat = (n: number) => Math.round(n * 100) / 100, kunci = (c: Pick<CalonLihat, "jenis" | "rujukan">) => `${c.jenis}|${c.rujukan}`;
function Pilih({ m, jaga, onTutup, onJadi }: { m: BarisMutasiIni; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: () => void }) {
    const n = Math.abs(m.nilai), [cara, setCara] = useState<Cara>("dokumen"), [ketik, setKetik] = useState(""), [cari, setCari] = useState(""), [ambil, setAmbil] = useState<CalonLihat[]>([]), [biaya, setBiaya] = useState(false), [catatan, setCatatan] = useState("");
    const [load, ulang] = useKas<{ rows: CalonLihat[] }>({ bagian: "calon", id: String(m.id), cari }), d = load.data;
    const total = bulat(ambil.reduce((t, c) => t + c.nilai, 0)), sisa = bulat(n - total);
    // Satu dokumen yang lebih besar dari mutasinya dipasang sebagian; sisanya menunggu transfer berikutnya.
    const sebagian = ambil.length === 1 && sisa < -0.5 && ambil[0].jenis !== "antarbank", pasang = cara !== "dokumen" ? [{ jenis: cara, rujukan: "", nilai: n }] : [...ambil.map((c) => ({ jenis: c.jenis, rujukan: c.rujukan, nilai: sebagian ? n : c.nilai })), ...(biaya && sisa > 0.5 ? [{ jenis: "bank", rujukan: "", nilai: sisa }] : [])];
    const larang = cara === "lain" ? (catatan.trim() ? undefined : "Isi catatannya") : cara === "bank" ? undefined : !ambil.length ? "Pilih dokumennya" : sisa > 0.5 && !biaya ? `Masih kurang ${rupiah(sisa)}` : sisa < -0.5 && !sebagian ? `Lebih ${rupiah(-sisa)} dari nilai mutasinya` : undefined, tampil = [...ambil, ...(d?.rows ?? []).filter((c) => !ambil.some((x) => kunci(x) === kunci(c)))];
    return (
        <DialogIsian jaga={jaga} terisi={ambil.length > 0 || catatan !== "" || cara !== "dokumen"} open onClose={onTutup} title="Pasangkan mutasi" description={<>{m.ket}<br /><b>{arah(m.nilai)}</b>, {tanggalWita(m.tanggal)}, {m.namaAkun}</>} confirmLabel="Simpan pasangan" confirmDisabled={larang} onConfirm={async () => { await tindak("pasang", { mutasiId: m.id, pasang, catatan }); onJadi(); }}>
            <FormField label="Milik apa" required>{(a) => <select {...a} className="fi-input" value={cara} onChange={(e) => setCara(e.target.value as Cara)}><option value="dokumen">Dokumen di Accurate atau Kasir</option><option value="bank">{JENIS_PASANGAN.bank}</option><option value="lain">Lainnya, dengan catatan</option></select>}</FormField>
            {cara === "dokumen" && <>
                <div className="flex flex-wrap items-end gap-3"><div style={{ flex: "1 1 200px" }}><FormField label="Cari dokumen" help="Nama atau nomor. Kosong berarti yang nilainya paling dekat.">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" value={ketik} onChange={(e) => setKetik(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); setCari(ketik.trim()); } }} />}</FormField></div><Button busy={load.status === "memuat"} onClick={() => setCari(ketik.trim())}>Cari</Button></div>
                {!d ? <Tunggu load={load} ulang={ulang} label="Dokumen" /> : tampil.length === 0 ? <EmptyState title="Tidak ada dokumen yang cocok" message={cari ? "Coba nama atau nomor lain." : "Belum ada dokumen yang belum terpasang di sekitar tanggal ini."} />
                    : <ul aria-label="Dokumen yang bisa dipilih" style={{ listStyle: "none", padding: 0, margin: 0, maxHeight: 300, overflowY: "auto" }}>{tampil.map((c) => { const on = ambil.some((x) => kunci(x) === kunci(c)); return (
                        <li key={kunci(c)} style={{ borderTop: "1px solid var(--line)" }}><label className="fi-check" style={{ alignItems: "flex-start", padding: "10px 0", width: "100%" }}><input type="checkbox" checked={on} onChange={() => setAmbil(on ? ambil.filter((x) => kunci(x) !== kunci(c)) : [...ambil, c])} />
                            <span className="grid" style={{ flex: 1, minWidth: 0 }}><span style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: "0 12px" }}><span style={{ overflowWrap: "anywhere" }}>{c.nama || c.judul}</span><b style={{ whiteSpace: "nowrap" }}>{rupiah(c.nilai)}</b></span><span className="fi-small fi-muted" style={{ overflowWrap: "anywhere" }}>{JENIS_PASANGAN[c.jenis]}, {c.nama ? `${c.jenis === "setoran" ? tanggalWita(c.judul) : c.judul}, ` : ""}{tanggalWita(c.tanggal)}</span></span></label></li>); })}</ul>}
                {ambil.length > 0 && <p role="status" style={{ margin: 0 }}>Dipilih {rupiah(total)} dari {rupiah(n)}.{sebagian && ` Sisa dokumennya ${rupiah(-sisa)} menunggu transfer lain.`}</p>}
                {ambil.length > 0 && sisa > 0.5 && <label className="fi-check"><input type="checkbox" checked={biaya} onChange={(e) => setBiaya(e.target.checked)} /> Selisih {rupiah(sisa)} adalah biaya bank</label>}
            </>}
            <FormField label="Catatan" required={cara === "lain"}>{(a) => <input {...a} className="fi-input" maxLength={300} value={catatan} onChange={(e) => setCatatan(e.target.value)} />}</FormField>
        </DialogIsian>
    );
}

function Berkas({ bisa, onJadi }: { bisa: boolean; onJadi: (t: string) => void }) {
    const [load, ulang] = useKas<{ rows: BarisBerkas[] }>({ bagian: "berkas" }), [batal, setBatal] = useState<BarisBerkas | null>(null), d = load.data;
    const Tanda = ({ b }: { b: BarisBerkas }) => (b.batalNama ? <StatusBadge tone="neu">Dibatalkan</StatusBadge> : <StatusBadge tone="pos">Dipakai</StatusBadge>), aksi = (b: BarisBerkas) => (bisa && !b.batalNama ? <Button variant="tertiary" onClick={() => setBatal(b)}>Batalkan impor</Button> : null);
    return (
        <Section title="Berkas yang sudah diimpor">
            {!d ? <Tunggu load={load} ulang={ulang} label="Berkas" /> : <ResponsiveTable title="Berkas" count={d.rows.length} rows={d.rows} rowKey={(b) => String(b.id)}
                columns={[{ key: "n", header: "Berkas", cell: (b) => <><span style={{ overflowWrap: "anywhere" }}>{b.nama}</span><br /><span className="fi-small fi-muted">{b.namaAkun}</span></> }, { key: "t", header: "Tanggal mutasi", cell: (b) => rentang(b.dari, b.sampai) }, { key: "b", header: "Mutasi baru", align: "end", cell: (b) => `${angka(b.baru)} dari ${angka(b.baris)}` }, { key: "s", header: "Saldo akhir", align: "end", cell: (b) => (b.saldoAkhir === null ? "-" : rupiah(b.saldoAkhir)) },
                    { key: "o", header: "Diimpor", secondary: true, cell: (b) => `${b.olehNama}, ${waktuWita(b.pada)}${b.batalNama ? `. Dibatalkan ${b.batalNama}: ${b.batalAlasan}` : ""}` }, { key: "k", header: "Keadaan", cell: (b) => <Tanda b={b} /> }, ...(bisa ? [{ key: "a", header: "Tindakan", cell: aksi }] : [])]}
                mobileItem={(b) => <div className="grid gap-2"><ListItem nama={b.nama} title={`${b.namaAkun}, ${rentang(b.dari, b.sampai)}`} meta={`${angka(b.baru)} mutasi baru, ${b.olehNama}, ${waktuWita(b.pada)}${b.batalNama ? `. Dibatalkan ${b.batalNama}: ${b.batalAlasan}` : ""}`} badge={<Tanda b={b} />} />{aksi(b) && <div style={{ padding: "0 12px 10px" }}>{aksi(b)}</div>}</div>}
                empty={{ title: "Belum ada berkas", message: "Rekening koran yang diimpor tercatat di sini." }} />}
            <ConfirmDialog open={batal !== null} onClose={() => setBatal(null)} title="Batalkan impor berkas ini?" description="Mutasi dari berkas ini tidak dipakai lagi, pasangannya dilepas, dan konfirmasi saldonya ikut batal. Catatannya tetap tersimpan." facts={batal ? [["Berkas", batal.nama], ["Rekening", batal.namaAkun], ["Mutasi", angka(batal.baru)]] : []} factsAlign="start" reason={{ label: "Alasannya" }} confirmLabel="Batalkan impor" cancelLabel="Kembali" tone="negative"
                onConfirm={async (alasan) => { const h = await tindak("batal_berkas", { id: batal!.id, alasan }); setBatal(null); onJadi(`Impor ${batal!.nama} dibatalkan, ${angka(Number(h.dilepas))} pasangan dilepas.`); }} />
        </Section>
    );
}
