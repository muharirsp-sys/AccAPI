/*
 * Tujuan: Permintaan retur saat kunjungan (owner 22 Des 2026, Q1076, Q1077; 26 Des 2026: beberapa barang sekaligus, jawabannya langsung). Yang didukung faktur langsung disetujui;
 *   yang kurang menampilkan selisih dan fakturnya, lalu diperiksa Admin. Barang tetap di toko sampai SRB-nya terbit.
 * Caller: ./Kunjungan.tsx (langkah Check-out). Dependensi: /api/form-kontrol/retur, lib/form-kontrol/saran-stok, lib/retur/sisa, ./FotoBukti, ../../{lapangan,retur-ui}.
 * Main Functions: ReturKunjungan. Side Effects: GET + POST (ajukan per barang, batal) /api/form-kontrol/retur. Butuh sinyal (tidak diantrekan).
 */
"use client";

import { useCallback, useState } from "react";
import { Undo2 } from "lucide-react";
import { Button, KeyValues, MessageStrip, StatusBadge } from "@/components/fiori/core";
import { FormField, useLoad, type Load } from "@/components/fiori/interactive";
import { KONDISI_RETUR, labelKondisiRetur, periksaRetur, teksJumlah, type BarangStok } from "@/lib/form-kontrol/saran-stok";
import { AKHIRAN_SISA, PEMUTUS_SISTEM, perluRiwayat } from "@/lib/retur/sisa";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { ambilJson, kirimFk, sebabGagal } from "../../lapangan";
import FotoBukti from "./FotoBukti";
import { RINGKAS_SISA, STATUS_RETUR, type BarisRetur } from "../../retur-ui";

type Kunci = { salesCode: string; custCode: string; principle: string; date: string };
const KOSONG = { kodeBarang: "", satuan: "", jumlah: "", kondisi: "", keterangan: "", batch: "", kedaluwarsa: "", fotoUrl: "" };
type Isian = typeof KOSONG & { id: string; galat?: string };
const baru = (): Isian => ({ ...KOSONG, id: crypto.randomUUID() });
const pesan = (e: unknown) => (e instanceof Error ? e.message : "Permintaan retur belum tersimpan.");
const bisaBatal = (r: BarisRetur) => r.status === "diajukan" || (r.status === "disetujui" && r.diputusOleh === PEMUTUS_SISTEM && !r.srbId);

export function ReturKunjungan({ kunci, barang, salesName, custName, terkunci }: { kunci: Kunci; barang: BarangStok[]; salesName: string; custName: string; terkunci?: string }) {
    const { salesCode, custCode, principle, date } = kunci;
    const muat = useCallback(async (): Promise<Load<BarisRetur[]>> => {
        const r = await ambilJson(`/api/form-kontrol/retur?${new URLSearchParams({ salesCode, custCode, principle, date })}`);
        return r.status >= 200 && r.status < 300 && Array.isArray(r.data?.rows) ? { status: "siap", data: r.data.rows as BarisRetur[] } : { status: "galat", error: sebabGagal(r.status) };
    }, [salesCode, custCode, principle, date]);
    const [daftar, ulang] = useLoad(muat);
    const [isian, setIsian] = useState<Isian[]>([]);
    const [galat, setGalat] = useState("");
    const [sibuk, setSibuk] = useState(false);
    const ubah = (id: string, p: Partial<Isian>) => setIsian((v) => v.map((x) => (x.id === id ? { ...x, galat: undefined, ...p } : x)));
    /** Satu barang satu kiriman: yang gagal tetap di layar, yang berhasil tidak dikirim dua kali. */
    async function ajukan() {
        const cek = isian.map((x) => ({ x, hasil: periksaRetur(x) }));
        if (cek.some((c) => "error" in c.hasil)) return setIsian(cek.map(({ x, hasil }) => ({ ...x, galat: "error" in hasil ? hasil.error : undefined })));
        setSibuk(true); setGalat("");
        for (const { x, hasil } of cek) {
            if ("error" in hasil) continue;
            try { await kirimFk("/api/form-kontrol/retur", { ...kunci, ...hasil.isi }, { ulangAman: true }); setIsian((v) => v.filter((y) => y.id !== x.id)); }
            catch (e) { ubah(x.id, { galat: pesan(e) }); }
        }
        setSibuk(false); ulang();
    }
    async function batalkan(rows: BarisRetur[]) {
        setSibuk(true); setGalat("");
        try { for (const r of rows) await kirimFk("/api/form-kontrol/retur", { id: r.id, putusan: "dibatalkan" }, { ulangAman: true }); }
        catch (e) { setGalat(pesan(e)); }
        setSibuk(false); ulang();
    }
    const rows = daftar.data ?? [], induk = rows.filter((r) => !r.id.endsWith(AKHIRAN_SISA));
    return (
        <section className="fi-panel grid gap-3" aria-labelledby="judul-retur">
            <h2 className="fi-title-3" id="judul-retur">Permintaan retur</h2>
            {induk.map((r) => <HasilRetur key={r.id} r={r} sisa={rows.find((x) => x.id === r.id + AKHIRAN_SISA)} terkunci={Boolean(terkunci)} sibuk={sibuk} batalkan={batalkan} />)}
            {daftar.status === "galat" && <p className="fi-small fi-muted" style={{ margin: 0 }}>Daftar retur belum terbaca. Permintaan retur butuh sinyal.</p>}
            {isian.length === 0 && <p className="fi-small fi-muted" style={{ margin: 0 }}>Isi bila toko meminta retur. Jumlah yang boleh diretur langsung terlihat. Barang tetap di toko sampai SRB-nya terbit.</p>}
            {isian.map((x, i) => <BarangRetur key={x.id} x={x} no={i + 1} barang={barang} ubah={(p) => ubah(x.id, p)} hapus={() => setIsian((v) => v.filter((y) => y.id !== x.id))} sibuk={sibuk} salesName={salesName} custName={custName} />)}
            {sibuk && isian.length > 0 && <p className="fi-small fi-muted" role="status" style={{ margin: 0 }}>Mencocokkan dengan faktur dan retur toko ini. Bisa sampai setengah menit.</p>}
            <div className="flex flex-wrap gap-2">
                {isian.length > 0 && <Button variant="primary" busy={sibuk} onClick={() => void ajukan()}>{isian.length > 1 ? `Ajukan ${isian.length} barang` : "Ajukan retur"}</Button>}
                <Button icon={isian.length ? undefined : <Undo2 className="fi-icon" aria-hidden />} disabled={Boolean(terkunci) || sibuk} disabledReason={terkunci} onClick={() => { setGalat(""); setIsian((v) => [...v, baru()]); }}>
                    {isian.length ? "Tambah barang lain" : "Tambah permintaan retur"}</Button>
            </div>
            {galat && <MessageStrip tone="neg" title="Belum tersimpan.">{galat}</MessageStrip>}
        </section>
    );
}

/** Faktur terbaru dulu; toko besar bisa punya ratusan. */
const FAKTUR_AWAL = 20;
/** Diminta, boleh, dan selisihnya. `sisa` = kekurangan yang dipisah untuk Admin. Fakturnya hanya ada bila barangnya kurang (lib/retur/sisa tanpaRiwayat). */
function HasilRetur({ r, sisa, terkunci, sibuk, batalkan }: { r: BarisRetur; sisa?: BarisRetur; terkunci: boolean; sibuk: boolean; batalkan: (rows: BarisRetur[]) => Promise<void> }) {
    const [buka, setBuka] = useState(false), [semua, setSemua] = useState(false), h = r.hitung, riwayat = h && perluRiwayat(h), batal = [r, ...(sisa ? [sisa] : [])].filter(bisaBatal), kurang = sisa ?? (r.status === "disetujui" ? null : r);
    /** Bagian yang tadinya langsung disetujui, lalu ditolak Admin. */
    const ditarik = h && r.status === "ditolak" && h.boleh > 0 ? h : null;
    const jumlah = (n: number) => (h ? teksJumlah(n, h.satuan) : ""), status = sisa && ["diajukan", "disetujui", "sebagian"].includes(sisa.status) && r.status === "ditolak" ? { tone: "warn" as const, label: "Ditolak sebagian" } : STATUS_RETUR[sisa && r.status === "disetujui" ? "sebagian" : r.status];
    return (
        <div className="grid gap-1" style={{ borderTop: "1px solid var(--line)", paddingTop: 8 }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <b className="min-w-0" style={{ overflowWrap: "anywhere" }}>{r.namaBarang}</b>
                <StatusBadge tone={status?.tone ?? "neu"}>{status?.label ?? r.status}</StatusBadge>
            </div>
            <span className="fi-small">{ditarik ? `Diminta ${jumlah(ditarik.minta)}. Admin menolak ${jumlah(ditarik.boleh)}${sisa ? `; ${jumlah(ditarik.minta - ditarik.boleh)} lagi ${sisa.status === "diajukan" ? "menunggu Admin" : `${(STATUS_RETUR[sisa.status]?.label ?? sisa.status).toLowerCase()}${sisa.status === "sebagian" ? ` ${sisa.jumlahDisetujui} ${sisa.satuan}` : ""}`}` : ""}`
                : h && h.returBelum === 0 && !h.ditolak ? `Diminta ${jumlah(h.minta)}, boleh ${jumlah(h.boleh)}, selisih ${jumlah(h.minta - h.boleh)}` : `Diminta ${r.jumlah} ${r.satuan}`}. {labelKondisiRetur(r.kondisi)}.</span>
            {h && h.returBelum > 0 && r.status === "diajukan" && <span className="fi-small">Riwayat retur toko ini belum selesai dibaca dari Accurate, jadi Admin yang memeriksanya.</span>}
            {h?.ditolak && r.status === "diajukan" && <span className="fi-small">Admin pernah menolak retur barang ini untuk toko ini, jadi permintaannya diperiksa Admin dulu.</span>}
            {r.catatanPutusan && !(riwayat && kurang === r) && <span className="fi-small">Catatan Admin: {[r.catatanPutusan, ditarik && sisa?.catatanPutusan].filter(Boolean).join(". ")}</span>}
            {riwayat && kurang && !ditarik && <span className="fi-small">{kurang.status === "diajukan" ? `Jangan janjikan ${jumlah(h.minta - h.boleh)} itu ke toko. Fakturnya belum ditemukan dan sedang diperiksa Admin.`
                : `${jumlah(h.minta - h.boleh)} itu: ${(STATUS_RETUR[kurang.status]?.label ?? kurang.status).toLowerCase()}.`}{kurang.catatanPutusan ? ` ${kurang.catatanPutusan}` : ""}</span>}
            {riwayat && buka && (
                <div className="grid gap-2">
                    <KeyValues items={RINGKAS_SISA(h)} />
                    {h.faktur.length > 0 && <ul aria-label={`Faktur ${r.namaBarang}`} className="fi-small" style={{ listStyle: "none", margin: 0, padding: 0 }}>{[...h.faktur].reverse().slice(0, semua ? undefined : FAKTUR_AWAL).map((f) => (
                        <li key={f.nomor} style={{ borderTop: "1px solid var(--line)", padding: "6px 0", overflowWrap: "anywhere" }}><b>{f.nomor}</b>, {tanggalPendek(f.tanggal)}<span style={{ display: "block" }}>{jumlah(f.jumlah)}{f.dikurangi ? `, sudah dikurangi ${jumlah(f.dikurangi)}` : ""}</span></li>))}</ul>}
                    {!semua && h.faktur.length > FAKTUR_AWAL && <Button variant="tertiary" onClick={() => setSemua(true)}>Tampilkan {h.faktur.length - FAKTUR_AWAL} faktur yang lebih lama</Button>}
                </div>
            )}
            {(riwayat || (batal.length > 0 && !terkunci)) && (
                <div className="flex flex-wrap gap-2">
                    {riwayat && <Button variant="tertiary" aria-expanded={buka} onClick={() => setBuka(!buka)}>{buka ? "Tutup faktur" : "Lihat faktur dan returnya"}</Button>}
                    {batal.length > 0 && !terkunci && <Button variant="tertiary" disabled={sibuk} aria-label={`Batalkan retur ${r.namaBarang}`} onClick={() => void batalkan(batal)}>Batalkan</Button>}
                </div>
            )}
        </div>
    );
}

function BarangRetur({ x, no, barang, ubah, hapus, sibuk, salesName, custName }: { x: Isian; no: number; barang: BarangStok[]; ubah: (p: Partial<Isian>) => void; hapus: () => void; sibuk: boolean; salesName: string; custName: string }) {
    const beli = barang.filter((b) => b.terakhirBeli), lain = barang.filter((b) => !b.terakhirBeli), pilih = barang.find((b) => b.kode === x.kodeBarang);
    return (
        <fieldset className="grid gap-3" disabled={sibuk} style={{ border: 0, borderTop: "1px solid var(--line)", margin: 0, padding: "12px 0 0", minWidth: 0 }}>
            <legend className="sr-only">Barang retur {no}</legend>
            <div className="flex items-center justify-between gap-2"><b aria-hidden>Barang {no}</b><Button variant="tertiary" aria-label={`Hapus barang ${no}`} onClick={hapus}>Hapus</Button></div>
            <FormField label="Barang" required>{(a) => (
                <select {...a} className="fi-input" value={x.kodeBarang} onChange={(e) => { const b = barang.find((v) => v.kode === e.target.value); ubah({ kodeBarang: e.target.value, satuan: b?.satuan[0].nama ?? "" }); }}>
                    <option value="">Pilih barang</option>
                    {beli.length > 0 && <optgroup label="Dibeli 6 bulan terakhir">{beli.map((b) => <option key={b.kode} value={b.kode}>{b.nama} ({b.kode})</option>)}</optgroup>}
                    {lain.length > 0 && <optgroup label="Belum tercatat dibeli, ditelusuri Admin">{lain.map((b) => <option key={b.kode} value={b.kode}>{b.nama} ({b.kode})</option>)}</optgroup>}
                </select>)}</FormField>
            <div className="grid grid-cols-2 gap-3">
                <FormField label="Jumlah" required>{(a) => <input {...a} className="fi-input fi-tnum" inputMode="numeric" value={x.jumlah} onChange={(e) => ubah({ jumlah: e.target.value })} />}</FormField>
                <FormField label="Satuan" required>{(a) => <select {...a} className="fi-input" value={x.satuan} onChange={(e) => ubah({ satuan: e.target.value })}>{(pilih?.satuan ?? []).map((s) => <option key={s.nama}>{s.nama}</option>)}</select>}</FormField>
            </div>
            <FormField label="Kondisi barang" required>{(a) => (
                <select {...a} className="fi-input" value={x.kondisi} onChange={(e) => ubah({ kondisi: e.target.value })}><option value="">Pilih kondisi</option>{KONDISI_RETUR.map((k) => <option key={k.kode} value={k.kode}>{k.label}</option>)}</select>)}</FormField>
            <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 9.5rem), 1fr))" }}>
                <FormField label="Tanggal kedaluwarsa" required={/kedaluwarsa/.test(x.kondisi)}>{(a) => <input {...a} type="date" className="fi-input" value={x.kedaluwarsa} onChange={(e) => ubah({ kedaluwarsa: e.target.value })} />}</FormField>
                <FormField label="Kode batch">{(a) => <input {...a} className="fi-input" maxLength={60} value={x.batch} onChange={(e) => ubah({ batch: e.target.value })} />}</FormField>
            </div>
            <FormField label="Keterangan toko" required={x.kondisi === "lainnya"}>{(a) => <input {...a} className="fi-input" maxLength={300} value={x.keterangan} onChange={(e) => ubah({ keterangan: e.target.value })} />}</FormField>
            <FotoBukti label="Ambil foto barang" judulGagal="Foto barang belum terkirim." akibat="Permintaan retur belum tersimpan." existingUrl={x.fotoUrl || null} salesName={salesName} custName={custName} onPersist={async (url) => ubah({ fotoUrl: url })} />
            {x.galat && <MessageStrip tone="neg" title={`Barang ${no} belum diajukan.`}>{x.galat}</MessageStrip>}
        </fieldset>
    );
}
