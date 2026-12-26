/*
 * Tujuan: Langkah Stok kunjungan (owner 22 Des 2026; Q1115–Q1121): satu barang satu baris (karton + satuan kecil), perkiraan stok cukup berapa hari,
 *   saran order sampai kunjungan berikutnya, nilai stok toko, tiga pilihan saran, dan jalur singkat beralasan.
 * Caller: ./Kunjungan.tsx (langkah Stok), ./order/OrderKunjungan.tsx (PanelSaran, sesudah stok tersimpan).
 * Dependensi: lib/form-kontrol/saran-stok (aturan murni), components/fiori/*, lib/promo-ui (rupiah), lib/rekapan-nota/ui (tanggal).
 * Main Functions: bacaDataStok, ambilDataStok, isianAwal, angkaStok, kurangStok, barangJanggal, IsianStok, PanelSaran.
 * Side Effects: ambilDataStok = GET /api/form-kontrol/stok. Simpan dilakukan pemanggil.
 */
"use client";

import { useImperativeHandle, useRef, useState, type Ref } from "react";
import { flushSync } from "react-dom";
import { Button, KeyValues, MessageStrip, StatusBadge, type Tone } from "@/components/fiori/core";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { rupiah } from "@/lib/promo-ui";
import { ketahanan, nilaiStok, pecahKarton, pilihanSaran, saranIdeal, stokJanggal, teksJanggal, teksJumlah, totalKecil, type BarangStok, type ProgramStok, type TandaBarang } from "@/lib/form-kontrol/saran-stok";
import { ambilJson } from "../../lapangan";

export type DataStok = { siap: boolean; alasan: string | null; barang: BarangStok[]; program: ProgramStok[]; berikutnya: { hari: number; tanggal: string | null };
    dicatat: boolean; lewat: string | null; peringatan: string | null };
export type Isian = Record<string, { besar: string; kecil: string }>;

/** Jawaban GET stok; bentuk lain (server lama, tersimpan sebagian) = null. */
export function bacaDataStok(v: unknown): DataStok | null {
    const d = v as DataStok | null;
    return d && typeof d.siap === "boolean" && Array.isArray(d.barang) && Array.isArray(d.program) && typeof d.berikutnya?.hari === "number" ? d : null;
}
export const ambilDataStok = async (p: URLSearchParams) => { const r = await ambilJson(`/api/form-kontrol/stok?${p}`); return r.status >= 200 && r.status < 300 ? bacaDataStok(r.data) : null; };

const karton = (b: BarangStok) => b.satuan[b.satuan.length - 1];
export const isianAwal = (d: DataStok | null, antre?: { kode: string; stok: number }[]): Isian => Object.fromEntries((d?.barang ?? []).flatMap((b) => {
    const n = antre ? antre.find((x) => x.kode === b.kode)?.stok ?? null : b.stok;
    return n === null ? [] : [[b.kode, pecahKarton(n, karton(b).isi)]];
}));
/** Stok per barang dalam satuan kecil; null = belum diisi, NaN = tidak sah. */
export const angkaStok = (d: DataStok | null, isian: Isian): Record<string, number | null> => Object.fromEntries((d?.barang ?? []).map((b) => {
    const x = isian[b.kode];
    return [b.kode, x ? totalKecil(b.satuan.length > 1 ? x.besar : "", x.kecil, karton(b).isi) : null];
}));
const bersih = (s: Record<string, number | null>) => Object.fromEntries(Object.entries(s).map(([k, n]) => [k, Number.isNaN(n) ? null : n]));
export function kurangStok(d: DataStok | null, stok: Record<string, number | null>): string | undefined {
    if (Object.values(stok).some(Number.isNaN)) return "Perbaiki isian stok yang bukan angka bulat";
    const n = (d?.barang ?? []).filter((b) => b.utama && stok[b.kode] === null).length;
    return n > 0 ? `Isi stok ${n} barang lagi` : undefined;
}

/** Barang yang stoknya lebih banyak daripada yang pernah dibeli toko ini. */
export const barangJanggal = (d: DataStok | null, stok: Record<string, number | null>) => (d?.barang ?? []).filter((b) => stokJanggal(b, stok[b.kode] || 0));

const TANDA: Record<TandaBarang, { tone: Tone; label: string }> = {
    hampir_habis: { tone: "warn", label: "Perkiraan hampir habis" }, promo: { tone: "info", label: "Promo aktif" },
    item_super: { tone: "info", label: "Item super" }, lama_tidak_beli: { tone: "neu", label: "Lama tidak dibeli" },
};

/** `tunjukkan(kode?)` = bawa Sales ke isian barang itu; tanpa kode = ke yang salah atau belum diisi. Lebih dari satu: daftarnya menampilkan yang belum diisi saja, dari atas. */
export type PetunjukStok = { tunjukkan: (kode?: string) => void };
const idIsian = (b: BarangStok) => `stok-${b.kode.replace(/[^A-Za-z0-9]/g, "-")}`;
export function IsianStok({ ref, data, isian, ubah, terkunci }: { ref?: Ref<PetunjukStok>; data: DataStok; isian: Isian; ubah: (kode: string, x: { besar: string; kecil: string }) => void; terkunci: boolean }) {
    const [semua, setSemua] = useState(false);
    /** Barang yang belum diisi SAAT pilihan itu ditekan, supaya baris yang sedang diisi tidak hilang; null = semua barang. */
    const [kosong, setKosong] = useState<string[] | null>(null);
    const judul = useRef<HTMLHeadingElement>(null);
    const stok = angkaStok(data, isian);
    const belum = data.barang.filter((b) => b.utama && stok[b.kode] === null);
    useImperativeHandle(ref, () => ({ tunjukkan: (kode) => {
        const satu = kode ? data.barang.find((b) => b.kode === kode) : data.barang.find((b) => Number.isNaN(stok[b.kode])) ?? (belum.length === 1 ? belum[0] : undefined);
        flushSync(() => { setKosong(satu ? null : belum.map((b) => b.kode)); if (satu && !satu.utama) setSemua(true); });
        const tuju = satu ? document.getElementById(`${idIsian(satu)}-${satu.satuan.length > 1 ? "besar" : "kecil"}`) : judul.current;
        tuju?.scrollIntoView({ block: satu ? "center" : "start" });
        tuju?.focus({ preventScroll: true });
    } }));
    const utama = data.barang.filter((b) => b.utama), lain = data.barang.filter((b) => !b.utama);
    const nIsi = utama.filter((b) => typeof stok[b.kode] === "number" && !Number.isNaN(stok[b.kode])).length;
    const baris = (b: BarangStok) => {
        const x = isian[b.kode] ?? { besar: "", kecil: "" }, n = stok[b.kode], salah = Number.isNaN(n), k = karton(b), kecil = b.satuan[0];
        const id = idIsian(b);
        const hari = typeof n === "number" && !salah ? ketahanan(n, b.harian) : null;
        const saran = typeof n === "number" && !salah ? saranIdeal(b, n, data.berikutnya.hari) : 0;
        const kolom = (label: "besar" | "kecil", nama: string) => (
            <div className="grid gap-0.5" style={{ minWidth: 0 }}>
                <label htmlFor={`${id}-${label}`} className="fi-caption fi-muted">{nama}</label>
                <input id={`${id}-${label}`} className="fi-input fi-tnum" inputMode="numeric" autoComplete="off" value={x[label]} disabled={terkunci} aria-invalid={salah || undefined}
                    aria-describedby={salah ? `${id}-galat` : undefined} aria-label={`Stok ${b.nama} dalam ${nama}`} onChange={(e) => ubah(b.kode, { ...x, [label]: e.target.value })} style={{ minWidth: 0 }} />
            </div>
        );
        return (
            <li key={b.kode} className="grid gap-2" style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}>
                <div className="min-w-0">
                    <b className="fi-small" style={{ overflowWrap: "anywhere" }}>{b.nama}</b>
                    <span className="fi-codes">{b.kode}{b.terakhirBeli ? ` · terakhir beli ${tanggalPendek(b.terakhirBeli)}` : " · belum pernah dibeli"}{b.satuan.length > 1 ? ` · 1 ${k.nama} = ${k.isi} ${kecil.nama}` : ""}</span>
                    {b.tanda.length > 0 && <div className="flex flex-wrap gap-1.5" style={{ marginTop: 4 }}>{b.tanda.map((t) => <StatusBadge key={t} tone={TANDA[t].tone}>{TANDA[t].label}</StatusBadge>)}</div>}
                </div>
                <div className="grid gap-3" style={{ gridTemplateColumns: b.satuan.length > 1 ? "minmax(0,1fr) minmax(0,1fr)" : "minmax(0,1fr)" }}>
                    {b.satuan.length > 1 && kolom("besar", k.nama)}
                    {kolom("kecil", kecil.nama)}
                </div>
                {salah && <p id={`${id}-galat`} className="fi-small fi-msg" role="alert" style={{ margin: 0 }}>Isi angka bulat 0 atau lebih.</p>}
                {typeof n === "number" && !salah && (
                    <p className="fi-small fi-tnum" style={{ margin: 0 }}>
                        {hari === null ? "Rata-rata laku per hari belum diketahui." : <>Cukup ±{hari} hari. {saran > 0 ? <>Saran order <b>{teksJumlah(saran, b.satuan)}</b>.</> : "Belum perlu order."}</>}
                        {b.perjalanan > 0 && <span className="fi-muted"> Sudah dikurangi {teksJumlah(b.perjalanan, b.satuan)} yang baru difakturkan.</span>}
                    </p>
                )}
                {stokJanggal(b, n || 0) && <p className="fi-small" style={{ margin: 0, color: "var(--warn)" }}>{teksJanggal(b)} Periksa lagi hitungannya.</p>}
            </li>
        );
    };
    return (
        <section className="fi-panel grid gap-2" aria-labelledby="judul-stok">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="fi-title-3" id="judul-stok" ref={judul} tabIndex={-1} style={{ scrollMarginTop: 72 }}>Stok toko sekarang</h2>
                {utama.length > 0 && <StatusBadge tone={nIsi === utama.length ? "pos" : "neu"}>{nIsi} dari {utama.length} diisi</StatusBadge>}
            </div>
            <p className="fi-small fi-muted">{utama.length > 0 ? `${utama.length} barang utama wajib diisi. Isi 0 bila kosong.` : "Tidak ada barang yang wajib diisi."}</p>
            {utama.length > 1 && (kosong || (nIsi > 0 && belum.length > 0)) && (
                <div className="fi-segs" role="group" aria-label="Barang yang tampil">
                    <button type="button" aria-pressed={!kosong} onClick={() => setKosong(null)}>Semua ({utama.length})</button>
                    <button type="button" aria-pressed={Boolean(kosong)} onClick={() => setKosong(belum.map((b) => b.kode))}>Belum diisi ({belum.length})</button>
                </div>
            )}
            <ul aria-label="Stok barang utama" style={{ listStyle: "none", margin: 0, padding: 0 }}>{utama.filter((b) => !kosong || kosong.includes(b.kode)).map(baris)}</ul>
            {kosong && belum.length === 0 && <p className="fi-small" role="status" style={{ margin: 0 }}>Semua barang yang wajib sudah diisi.</p>}
            {lain.length > 0 && !kosong && (
                <div>
                    <Button variant="tertiary" aria-expanded={semua} onClick={() => setSemua((v) => !v)}>{semua ? "Sembunyikan barang lain" : `Barang lain (${lain.length}), tidak wajib`}</Button>
                    {semua && <ul aria-label="Stok barang lain" style={{ listStyle: "none", margin: 0, padding: 0 }}>{lain.map(baris)}</ul>}
                </div>
            )}
        </section>
    );
}

/** Nilai stok + tiga pilihan saran (Q1118, Q1121). `stok` boleh memuat isian yang belum sah: tidak dihitung. */
export function PanelSaran({ data, stok: mentah }: { data: DataStok; stok: Record<string, number | null> }) {
    const [buka, setBuka] = useState<"minimum" | "ideal" | "promo">("ideal");
    const stok = bersih(mentah), n = nilaiStok(data.barang, stok);
    if (n.diperiksa === 0) return null;
    const p = pilihanSaran(data.barang, stok, data.berikutnya.hari, data.program);
    const pilihan = [
        { kode: "minimum" as const, label: "Minimum", tujuan: "Barang utama tidak kosong sampai kunjungan berikutnya.", isi: p.minimum },
        { kode: "ideal" as const, label: "Ideal", tujuan: "Cukup sampai kunjungan berikutnya, dengan cadangan 2 hari.", isi: p.ideal },
        ...(p.promo ? [{ kode: "promo" as const, label: "Dapat promo", tujuan: `${p.promo.manfaat} dari ${p.promo.program}. Tambahan ${p.promo.barang} habis dalam ±${p.promo.hari} hari.`, isi: p.promo }] : []),
    ];
    const kini = pilihan.find((x) => x.kode === buka) ?? pilihan[1];
    const daftar = data.barang.filter((b) => (kini.isi.jumlah[b.kode] ?? 0) > 0);
    return (
        <section className="fi-panel grid gap-3" aria-labelledby="judul-saran">
            <h2 className="fi-title-3" id="judul-saran">Saran order</h2>
            <KeyValues items={[
                ["Nilai stok toko", `${rupiah(n.nilai)} (perkiraan harga distributor)`],
                ["Barang yang dihitung", `${n.diperiksa} dari ${n.total} barang${n.tanpaHarga > 0 ? `, ${n.tanpaHarga} belum ada harga` : ""}`],
                ["Kunjungan berikutnya", data.berikutnya.tanggal ? `${tanggalPendek(data.berikutnya.tanggal)} (${data.berikutnya.hari} hari lagi)` : `tanpa jadwal, dihitung ${data.berikutnya.hari} hari`],
            ]} />
            <div className="grid gap-2" role="radiogroup" aria-label="Pilihan saran">
                {pilihan.map((x) => (
                    <label key={x.kode} className="grid gap-1" style={{ gridTemplateColumns: "auto minmax(0,1fr) auto", alignItems: "center", border: "1px solid var(--line)", borderColor: kini.kode === x.kode ? "var(--primary)" : undefined,
                        borderRadius: "var(--r-md)", padding: "10px 12px", minHeight: 48, cursor: "pointer" }}>
                        <input type="radio" name="pilihan-saran" checked={kini.kode === x.kode} onChange={() => setBuka(x.kode)} style={{ width: 20, height: 20, minHeight: 0, minWidth: 0, margin: "0 8px 0 0", accentColor: "var(--primary)" }} />
                        <span className="min-w-0"><b>{x.label}</b><span className="fi-small fi-muted" style={{ display: "block" }}>{x.tujuan}</span></span>
                        <b className="fi-tnum">{Object.keys(x.isi.jumlah).length === 0 ? "Tidak perlu" : rupiah(x.isi.nilai)}</b>
                    </label>
                ))}
            </div>
            {daftar.length > 0 ? (
                <ul aria-label={`Barang saran ${kini.label}`} style={{ listStyle: "none", margin: 0, padding: 0 }}>
                    {daftar.map((b) => (
                        <li key={b.kode} className="flex justify-between gap-3" style={{ borderTop: "1px solid var(--line)", padding: "8px 0" }}>
                            <span className="fi-small min-w-0" style={{ overflowWrap: "anywhere" }}>{b.nama}{b.stokGudang !== null && b.stokGudang < kini.isi.jumlah[b.kode] && <span className="fi-msg" style={{ display: "block" }}>Stok tinggal {teksJumlah(Math.max(0, b.stokGudang), b.satuan)}</span>}</span>
                            <b className="fi-small fi-tnum" style={{ whiteSpace: "nowrap" }}>{teksJumlah(kini.isi.jumlah[b.kode], b.satuan)}</b>
                        </li>
                    ))}
                </ul>
            ) : <p className="fi-small" style={{ margin: 0 }}>Stok yang diisi masih cukup, belum ada barang yang perlu diorder.</p>}
            {data.peringatan && <p className="fi-small fi-muted" style={{ margin: 0 }}>{data.peringatan}</p>}
            {kini.isi.tanpaHarga > 0 && <MessageStrip tone="warn" title={`${kini.isi.tanpaHarga} barang belum ada harga.`}>Nilai di atas belum memuat barang itu.</MessageStrip>}
        </section>
    );
}
