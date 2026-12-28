/*
 * Tujuan: Blok Item super kunjungan (owner 13 Nov 2026) + bentuk dan aturan jawabannya: langkah Item super wizard, sebelum hasil kunjungan (owner 28 Des
 *   2026), dan halaman order. Saran WAJIB = item super principal × channel toko yang belum dibeli toko 3 bulan terakhir (maks. 10).
 * Caller: ./Kunjungan.tsx, ./order/OrderKunjungan.tsx.
 * Dependensi: GET /api/form-kontrol/item-super/saran (ambilSaran), ../../lapangan (ambilJson, PESAN_SINYAL, sebabGagal), components/fiori/*,
 *   lib/form-kontrol/item-super (ALASAN_ITEM_SUPER), lib/rekapan-nota/ui (tanggalPanjang).
 * Main Functions: ambilSaran, jawabanAwal, jawabanAntre, jawabanLengkap, ringkasItemSuper, ItemSuperBlok.
 * Side Effects: HTTP GET saran saja; jawaban disimpan pemanggil (POST /tawaran atau /order-kunjungan, server memeriksa ulang).
 */
"use client";

import type { ReactNode } from "react";
import { MessageStrip, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { tanggalPanjang } from "@/lib/rekapan-nota/ui";
import { ALASAN_ITEM_SUPER } from "@/lib/form-kontrol/item-super";
import { PESAN_SINYAL, ambilJson, sebabGagal } from "../../lapangan";

/** Saran item super kunjungan ini (lib/form-kontrol/item-super.ts pilihSaran). */
export interface SaranItem { kodeBarang: string; kodeLain: string[]; namaBarang: string; peringkat: number; terakhirDibeli: string | null }
export type Jawaban = { ditawarkan: boolean | null; dipesan: boolean | null; alasan: string; catatan: string };
export interface ItemSuperInfo {
    wajib: SaranItem[]; lain: SaranItem[]; riwayatTerbaca: boolean; adaDaftar: boolean;
    tersimpan: { kodeBarang: string; ditawarkan: boolean; dipesan: boolean | null; alasan: string | null; catatan: string | null }[];
}
const KOSONG_JAWABAN: Jawaban = { ditawarkan: null, dipesan: null, alasan: "", catatan: "" };

/** GET saran item super kunjungan ini; jawaban tak dikenal / galat = pesan (bukan daftar kosong yang menyesatkan). */
export async function ambilSaran(p: URLSearchParams): Promise<{ info: ItemSuperInfo } | { galat: string }> {
    const s = await ambilJson(`/api/form-kontrol/item-super/saran?${p}`);
    if (s.status < 200 || s.status >= 300 || !s.data) {
        return { galat: `Saran item super gagal dimuat. ${s.status === 0 ? `${PESAN_SINYAL} Coba lagi saat ada sinyal.` : sebabGagal(s.status)}` };
    }
    const is = s.data as Partial<ItemSuperInfo>;
    return { info: { wajib: Array.isArray(is.wajib) ? is.wajib : [], lain: Array.isArray(is.lain) ? is.lain : [],
        tersimpan: Array.isArray(is.tersimpan) ? is.tersimpan : [], riwayatTerbaca: is.riwayatTerbaca !== false, adaDaftar: is.adaDaftar === true } };
}

/** Jawaban per saran: isian di layar (`sebelumnya`) menang, lalu yang tersimpan di server, selain itu kosong. */
export function jawabanAwal(info: ItemSuperInfo | null, sebelumnya: Record<string, Jawaban>): Record<string, Jawaban> {
    if (!info) return sebelumnya;
    return Object.fromEntries([...info.wajib, ...info.lain].map((s) => {
        const t = info.tersimpan.find((x) => x.kodeBarang === s.kodeBarang);
        return [s.kodeBarang, sebelumnya[s.kodeBarang] ?? (t ? { ditawarkan: t.ditawarkan, dipesan: t.dipesan, alasan: t.alasan ?? "", catatan: t.catatan ?? "" }
            : { ...KOSONG_JAWABAN })];
    }));
}

/** Isian yang masih di antrean ponsel -> jawaban di layar. */
export const jawabanAntre = (isi: ReturnType<typeof isianTawaran> | undefined): Record<string, Jawaban> =>
    Object.fromEntries((isi ?? []).map((t) => [t.kodeBarang, { ditawarkan: t.ditawarkan, dipesan: t.dipesan, alasan: t.alasan ?? "", catatan: t.catatan ?? "" }]));

/**
 * Jawaban saran item super lengkap, aturan SAMA dengan server (lib/form-kontrol/item-super.ts periksaTawaran): order, atau tidak order dengan alasan
 * (alasan Lainnya: catatan ≥ 5 huruf). "Tidak ditawarkan" hanya ada di jawaban sebelum 26 Des 2026.
 */
export function jawabanLengkap(j: Jawaban | undefined): boolean {
    if (!j || j.ditawarkan === null) return false;
    if (j.ditawarkan && j.dipesan === null) return false;
    if (j.dipesan === true) return true;
    return Boolean(j.alasan) && (j.alasan !== "LAINNYA" || j.catatan.trim().length >= 5);
}

/** Saran wajib yang jawabannya belum lengkap. */
export const jumlahBelum = (info: ItemSuperInfo | null, j: Record<string, Jawaban>) => (info ? info.wajib.filter((s) => !jawabanLengkap(j[s.kodeBarang])).length : 0);

/** Isian POST (tawaran / order-kunjungan): semua jawaban lengkap (wajib + lain yang dijawab). */
export function isianTawaran(j: Record<string, Jawaban>) {
    return Object.entries(j).filter(([, x]) => jawabanLengkap(x)).map(([kodeBarang, x]) => ({ kodeBarang, ditawarkan: x.ditawarkan,
        dipesan: x.ditawarkan ? x.dipesan : null, alasan: x.dipesan === true ? null : x.alasan || null, catatan: x.catatan.trim() || null }));
}

/** Ubah satu jawaban; pilihan berganti = alasan lama bukan alasan jawaban yang baru. */
export function ubahJawabanDi(p: Record<string, Jawaban>, kode: string, patch: Partial<Jawaban>): Record<string, Jawaban> {
    const lama = p[kode];
    const n = { ...KOSONG_JAWABAN, ...lama, ...patch };
    if (patch.dipesan !== undefined && patch.dipesan !== lama?.dipesan) { n.alasan = ""; n.catatan = ""; }
    return { ...p, [kode]: n };
}

export function ringkasItemSuper(j: Record<string, Jawaban>): string {
    const v = Object.values(j).filter(jawabanLengkap);
    const order = v.filter((x) => x.dipesan).length;
    return `${v.length} ditawarkan · ${order} order · ${v.length - order} tidak order`;
}

/** Owner 26 Des 2026: satu pertanyaan dengan dua jawaban, bukan Ya/Tidak dua kali. */
const PILIHAN = [{ dipesan: true, label: "Ditawarkan & Order", warna: "pos" }, { dipesan: false, label: "Ditawarkan Tidak Order", warna: "neg" }] as const;
function HasilTawar({ s, dipesan, ubah, terkunci }: { s: SaranItem; dipesan: boolean | null; ubah: (v: boolean) => void; terkunci: boolean }) {
    return (
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={`Hasil penawaran ${s.namaBarang}`}>
            {PILIHAN.map((x) => (
                <label key={x.label} className="fi-btn fi-btn--secondary" style={{ height: "auto", minHeight: 48, padding: "8px 10px", whiteSpace: "normal", justifyContent: "flex-start", textAlign: "left",
                    ...(dipesan === x.dipesan ? { background: `var(--${x.warna}-bg)`, borderColor: `var(--${x.warna})`, color: `var(--${x.warna})` } : {}) }}>
                    <input type="radio" name={`tawar-${s.kodeBarang}`} checked={dipesan === x.dipesan} disabled={terkunci} onChange={() => ubah(x.dipesan)}
                        style={{ width: 18, height: 18, minHeight: 0, minWidth: 0, margin: 0, flex: "none", accentColor: "var(--primary)" }} />
                    {x.label}
                </label>
            ))}
        </div>
    );
}

/**
 * Tiap saran: ditawarkan & order, atau ditawarkan tidak order beserta alasannya. Saran lain (sudah dibeli / di luar 10) boleh dijawab, tidak wajib.
 * `aksiDipesan` = isi tambahan di baris yang dijawab "dipesan" (halaman order salesman AccAPI: tombol Tambah ke order).
 * `masihBisaOrder` = kalimat kredit toko yang belum melewati batas Accurate: alasan "tagihan belum lunas" tidak bisa dipilih (owner 26 Des 2026).
 */
export function ItemSuperBlok({ info, jawaban, ubah, terkunci, isKurang, aksiDipesan, pengantar, masihBisaOrder }: {
    info: ItemSuperInfo; jawaban: Record<string, Jawaban>; ubah: (kode: string, patch: Partial<Jawaban>) => void; terkunci: boolean; isKurang: number;
    aksiDipesan?: (s: SaranItem) => ReactNode; pengantar?: ReactNode; masihBisaOrder?: string;
}) {
    if (!info.adaDaftar) {
        return (
            <section className="fi-panel grid gap-2" aria-labelledby="judul-item-super">
                <h2 className="fi-title-3" id="judul-item-super">Item super</h2>
                <p className="fi-small fi-muted">Belum ada daftar item super untuk principal dan channel toko ini, jadi tidak ada penawaran yang perlu dicatat.</p>
            </section>
        );
    }
    const baris = (s: SaranItem) => {
        const j = jawaban[s.kodeBarang] ?? KOSONG_JAWABAN;
        const perluAlasan = j.ditawarkan === true && j.dipesan === false;
        return (
            <li key={s.kodeBarang} className="grid gap-2" style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}>
                <div className="min-w-0">
                    <b className="fi-small" style={{ overflowWrap: "anywhere" }}>{s.namaBarang}</b>
                    <span className="fi-codes">
                        #{s.peringkat} · {s.kodeBarang}{s.kodeLain.length ? ` (+${s.kodeLain.length} varian)` : ""} · {s.terakhirDibeli
                            ? `terakhir dibeli ${tanggalPanjang(s.terakhirDibeli)}` : "belum dibeli 3 bulan terakhir"}
                    </span>
                </div>
                <HasilTawar s={s} dipesan={j.ditawarkan ? j.dipesan : null} terkunci={terkunci} ubah={(v) => ubah(s.kodeBarang, { ditawarkan: true, dipesan: v })} />
                {j.ditawarkan === false && <p className="fi-small fi-muted" style={{ margin: 0 }}>Tercatat sebelumnya: tidak ditawarkan. {ALASAN_ITEM_SUPER.find((x) => x.kode === j.alasan)?.label}</p>}
                {j.dipesan === true && aksiDipesan?.(s)}
                {perluAlasan && (
                    <FormField label="Alasan tidak order" required error={!j.alasan ? "Pilih alasan" : undefined}>{(a) => (
                        <select {...a} className="fi-input" value={j.alasan} disabled={terkunci} onChange={(e) => ubah(s.kodeBarang, { alasan: e.target.value })}>
                            <option value="">Pilih alasan</option>
                            {ALASAN_ITEM_SUPER.filter((x) => x.kode !== "TIDAK_SEMPAT").map((x) => {
                                const kunci = x.kode === "TAGIHAN" && masihBisaOrder !== undefined && j.alasan !== "TAGIHAN";
                                return <option key={x.kode} value={x.kode} disabled={kunci}>{x.label}{kunci ? " (order masih bisa diinput)" : ""}</option>;
                            })}
                        </select>
                    )}</FormField>
                )}
                {perluAlasan && j.alasan === "LAINNYA" && (
                    <FormField label="Catatan alasan" required error={j.catatan.trim().length < 5 ? "Tulis minimal 5 huruf" : undefined}>{(a) => (
                        <input {...a} className="fi-input" value={j.catatan} maxLength={300} disabled={terkunci} onChange={(e) => ubah(s.kodeBarang, { catatan: e.target.value })} />
                    )}</FormField>
                )}
            </li>
        );
    };
    return (
        <section className="fi-panel grid gap-2" aria-labelledby="judul-item-super">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="fi-title-3" id="judul-item-super">Item super</h2>
                {info.wajib.length > 0 && <StatusBadge tone={isKurang ? "neu" : "pos"}>{info.wajib.length - isKurang} dari {info.wajib.length} dijawab</StatusBadge>}
            </div>
            <p className="fi-small fi-muted">
                {pengantar ?? "Tawarkan item super yang belum dibeli toko ini. Bila toko tidak order, pilih alasannya."}
                {!info.riwayatTerbaca && " Riwayat beli toko belum terbaca, jadi saran diurutkan menurut peringkat saja."}
            </p>
            {info.wajib.length === 0
                ? <MessageStrip tone="pos" title="Toko ini sudah membeli semua item super dalam 3 bulan terakhir.">Tidak ada penawaran wajib.</MessageStrip>
                : <ul aria-label="Item super yang wajib ditawarkan" style={{ listStyle: "none", margin: 0, padding: 0 }}>{info.wajib.map(baris)}</ul>}
            {info.lain.length > 0 && (
                <details>
                    <summary className="fi-small" style={{ minHeight: 44, display: "flex", alignItems: "center", cursor: "pointer" }}>
                        Item super lain ({info.lain.length}) · sudah dibeli atau di luar 10 teratas · tidak wajib
                    </summary>
                    <ul aria-label="Item super lain" style={{ listStyle: "none", margin: 0, padding: 0 }}>{info.lain.map(baris)}</ul>
                </details>
            )}
        </section>
    );
}
