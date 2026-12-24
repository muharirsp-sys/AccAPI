/*
 * Tujuan: Permintaan retur saat kunjungan (owner 22 Des 2026, Q1076, Q1077): barang (juga yang belum tercatat dibeli), jumlah, kondisi, foto, batch/kedaluwarsa. Barang tetap di
 *   toko sampai Admin menyetujui dan pengambilan diotorisasi.
 * Caller: ./Kunjungan.tsx (langkah Check-out). Dependensi: /api/form-kontrol/retur, lib/form-kontrol/saran-stok, ./FotoBukti, ../../lapangan.
 * Main Functions: ReturKunjungan. Side Effects: GET + POST (ajukan, batal) /api/form-kontrol/retur. Butuh sinyal (tidak diantrekan).
 */
"use client";

import { useCallback, useState } from "react";
import { Undo2 } from "lucide-react";
import { Button, MessageStrip, StatusBadge } from "@/components/fiori/core";
import { FormField, useLoad, type Load } from "@/components/fiori/interactive";
import { KONDISI_RETUR, labelKondisiRetur, periksaRetur, type BarangStok } from "@/lib/form-kontrol/saran-stok";
import { ambilJson, kirimFk, sebabGagal } from "../../lapangan";
import FotoBukti from "./FotoBukti";
import { STATUS_RETUR, type BarisRetur } from "../../retur-ui";

type Kunci = { salesCode: string; custCode: string; principle: string; date: string };
const KOSONG = { kodeBarang: "", satuan: "", jumlah: "", kondisi: "", keterangan: "", batch: "", kedaluwarsa: "", fotoUrl: "" };

export function ReturKunjungan({ kunci, barang, salesName, custName, terkunci }: { kunci: Kunci; barang: BarangStok[]; salesName: string; custName: string; terkunci?: string }) {
    const { salesCode, custCode, principle, date } = kunci;
    const muat = useCallback(async (): Promise<Load<BarisRetur[]>> => {
        const r = await ambilJson(`/api/form-kontrol/retur?${new URLSearchParams({ salesCode, custCode, principle, date })}`);
        return r.status >= 200 && r.status < 300 && Array.isArray(r.data?.rows) ? { status: "siap", data: r.data.rows as BarisRetur[] } : { status: "galat", error: sebabGagal(r.status) };
    }, [salesCode, custCode, principle, date]);
    const [daftar, ulang] = useLoad(muat);
    const [x, setX] = useState<typeof KOSONG & { id: string } | null>(null);
    const [galat, setGalat] = useState("");
    const [sibuk, setSibuk] = useState(false);
    const beli = barang.filter((b) => b.terakhirBeli), lain = barang.filter((b) => !b.terakhirBeli);
    const pilih = barang.find((b) => b.kode === x?.kodeBarang);
    const set = (p: Partial<typeof KOSONG>) => { setGalat(""); setX((v) => v && { ...v, ...p }); };
    async function kirim(body: Record<string, unknown>, sesudah: () => void) {
        setSibuk(true); setGalat("");
        try { await kirimFk("/api/form-kontrol/retur", body, { ulangAman: true }); sesudah(); ulang(); }
        catch (e) { setGalat(e instanceof Error ? e.message : "Permintaan retur belum tersimpan."); }
        finally { setSibuk(false); }
    }
    function simpan() {
        const cek = periksaRetur(x);
        if ("error" in cek) return setGalat(cek.error);
        void kirim({ ...kunci, ...cek.isi }, () => setX(null));
    }
    return (
        <section className="fi-panel grid gap-3" aria-labelledby="judul-retur">
            <h2 className="fi-title-3" id="judul-retur">Permintaan retur</h2>
            {(daftar.data ?? []).map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-2" style={{ borderTop: "1px solid var(--line)", paddingTop: 8 }}>
                    <span className="fi-small min-w-0"><b>{r.namaBarang}</b><span className="fi-codes">{r.jumlah} {r.satuan} · {labelKondisiRetur(r.kondisi)}</span></span>
                    <span className="flex items-center gap-2"><StatusBadge tone={STATUS_RETUR[r.status]?.tone ?? "neu"}>{STATUS_RETUR[r.status]?.label ?? r.status}</StatusBadge>
                        {r.status === "diajukan" && !terkunci && <Button variant="tertiary" disabled={sibuk} aria-label={`Batalkan retur ${r.namaBarang}`} onClick={() => void kirim({ id: r.id, putusan: "dibatalkan" }, () => {})}>Batalkan</Button>}</span>
                </div>
            ))}
            {daftar.status === "galat" && <p className="fi-small fi-muted" style={{ margin: 0 }}>Daftar retur belum terbaca. Permintaan retur butuh sinyal.</p>}
            {!x ? (
                <>
                    <p className="fi-small fi-muted" style={{ margin: 0 }}>Isi bila toko meminta retur. Barang tetap di toko sampai Admin menyetujui dan SRB-nya terbit.</p>
                    <div><Button icon={<Undo2 className="fi-icon" aria-hidden />} disabled={Boolean(terkunci)} disabledReason={terkunci} onClick={() => setX({ ...KOSONG, id: crypto.randomUUID() })}>Tambah permintaan retur</Button></div>
                </>
            ) : (
                <div className="grid gap-3">
                    <FormField label="Barang" required>{(a) => (
                        <select {...a} className="fi-input" value={x.kodeBarang} onChange={(e) => { const b = barang.find((v) => v.kode === e.target.value); set({ kodeBarang: e.target.value, satuan: b?.satuan[0].nama ?? "" }); }}>
                            <option value="">Pilih barang</option>
                            {beli.length > 0 && <optgroup label="Dibeli 6 bulan terakhir">{beli.map((b) => <option key={b.kode} value={b.kode}>{b.nama} ({b.kode})</option>)}</optgroup>}
                            {lain.length > 0 && <optgroup label="Belum tercatat dibeli, ditelusuri Admin">{lain.map((b) => <option key={b.kode} value={b.kode}>{b.nama} ({b.kode})</option>)}</optgroup>}
                        </select>)}</FormField>
                    <div className="grid grid-cols-2 gap-3">
                        <FormField label="Jumlah" required>{(a) => <input {...a} className="fi-input fi-tnum" inputMode="numeric" value={x.jumlah} onChange={(e) => set({ jumlah: e.target.value })} />}</FormField>
                        <FormField label="Satuan" required>{(a) => <select {...a} className="fi-input" value={x.satuan} onChange={(e) => set({ satuan: e.target.value })}>{(pilih?.satuan ?? []).map((s) => <option key={s.nama}>{s.nama}</option>)}</select>}</FormField>
                    </div>
                    <FormField label="Kondisi barang" required>{(a) => (
                        <select {...a} className="fi-input" value={x.kondisi} onChange={(e) => set({ kondisi: e.target.value })}><option value="">Pilih kondisi</option>{KONDISI_RETUR.map((k) => <option key={k.kode} value={k.kode}>{k.label}</option>)}</select>)}</FormField>
                    <div className="grid grid-cols-2 gap-3">
                        <FormField label="Tanggal kedaluwarsa" required={/kedaluwarsa/.test(x.kondisi)}>{(a) => <input {...a} type="date" className="fi-input" value={x.kedaluwarsa} onChange={(e) => set({ kedaluwarsa: e.target.value })} />}</FormField>
                        <FormField label="Kode batch">{(a) => <input {...a} className="fi-input" maxLength={60} value={x.batch} onChange={(e) => set({ batch: e.target.value })} />}</FormField>
                    </div>
                    <FormField label="Keterangan toko" required={x.kondisi === "lainnya"}>{(a) => <input {...a} className="fi-input" maxLength={300} value={x.keterangan} onChange={(e) => set({ keterangan: e.target.value })} />}</FormField>
                    <FotoBukti label="Ambil foto barang" judulGagal="Foto barang belum terkirim." akibat="Permintaan retur belum tersimpan." existingUrl={x.fotoUrl || null} salesName={salesName} custName={custName} onPersist={async (url) => set({ fotoUrl: url })} />
                    <div className="flex flex-wrap gap-2">
                        <Button variant="primary" busy={sibuk} onClick={simpan}>Ajukan retur</Button>
                        <Button variant="tertiary" disabled={sibuk} onClick={() => { setX(null); setGalat(""); }}>Batal</Button>
                    </div>
                </div>
            )}
            {galat && <MessageStrip tone="neg" title="Belum tersimpan.">{galat}</MessageStrip>}
        </section>
    );
}
