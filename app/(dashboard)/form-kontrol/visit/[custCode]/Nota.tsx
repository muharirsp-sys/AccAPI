/*
 * Tujuan: Nota belum lunas toko di wizard Kunjungan (owner 16 Nov 2026): ringkasan (jumlah nota, keluar, tertagih, sisa, umur tertua) yang selalu
 *   terlihat + rincian per nota (tanggal, umur, jatuh tempo, nilai, tertagih, sisa, pembayaran yang tercatat Incaso) yang bisa dibuka; pertanyaan
 *   hasil tagih di langkah Hasil kunjungan (tertagih + nominal / tidak tertagih + alasan) memakai ringkasan yang sama.
 * Caller: ./Kunjungan.tsx.
 * Dependensi: GET /api/form-kontrol/nota, lib/form-kontrol/nota (tipe), lib/form-kontrol/constants (ALASAN_TIDAK_TERTAGIH), components/fiori/*,
 *   lib/promo-ui (rupiah), lib/tampil (tanggalWita, waktuWita), ../../lapangan (ambilJson, sebabGagal, PESAN_SINYAL).
 * Main Functions: useNota, PanelNota, IsianTagihan, tagihanDariIsian, kunciTagihan, kurangTagih.
 * Owner 11 Des 2026: tertagih per nota (centang + nominal), cara bayar, foto bukti wajib, giro + nomor BG; nota di Form Tagihan diberi penanda.
 * P0.4 (owner 21 Des 2026): cara bayar = daftar instrumen (tunai + beberapa transfer beda bank + giro), tiap transfer/giro dengan bank, referensi
 *   (boleh kosong), nomor BG, foto bukti sendiri (wajib bila metodenya lebih dari satu); tiga saldo per nota (sisa Accurate, diterima menunggu
 *   posting, dasar tagih) dan nota yang sudah diterima penuh tidak bisa dicentang lagi; alokasi sesuai urutan jatuh tempo.
 * Owner 22 Des 2026: nota dibaca dari data kita yang dicocokkan dengan Accurate tiap pagi; jamnya tampil di panel, ada tombol periksa langsung ke
 *   Accurate, dan sisa dicek ulang ke Accurate oleh server saat pembayaran disimpan.
 * Side Effects: HTTP baca saja.
 */
"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button, MessageStrip, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { ALASAN_TIDAK_TERTAGIH } from "@/lib/form-kontrol/constants";
import { alokasiBayar, instrumenTagih, BANK_AWAL, BANK_TRANSFER, KOMPONEN_MAKS, type BagianBayar, CARA_BAYAR, type BayarNota, type CaraBayar, type Nota,
    type NotaToko, type Tagihan } from "@/lib/form-kontrol/nota";
import { rupiah } from "@/lib/promo-ui";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { PESAN_SINYAL, ambilJson, sebabGagal } from "../../lapangan";
import FotoBukti from "./FotoBukti";

/**
 * `menunggu` = fakturId -> uang kunjungan lain yang sudah diterima tetapi belum diposting (P0.4); dasar tagih = sisa − menunggu.
 * `susulan` = fakturId -> uang di kunjungan susulan yang belum diperiksa SPV: peringatan, belum mengurangi dasar tagih.
 * `hilang` = nota yang tadi tampil tetapi sudah tidak belum-lunas pada bacaan terbaru: yang terlanjur dicentang tetap ditampilkan supaya bisa
 * dilepas, bukan hilang diam-diam bersama uangnya. `gagalPeriksa` = periksa ulang gagal; daftar yang tampil tetap bacaan sebelumnya.
 */
export type MuatNota = { status: "memuat" } | { status: "galat"; error: string }
    | { status: "siap"; nota: NotaToko | null; diForm: number[]; menunggu: Record<number, number>; susulan: Record<number, number>; hilang: Nota[]; gagalPeriksa?: string };
const bacaMenunggu = (v: unknown): Record<number, number> => Object.fromEntries(Object.entries(v && typeof v === "object" ? v : {})
    .map(([k, x]) => [Number(k), Number(x)]).filter(([k, x]) => Number.isSafeInteger(k) && Number.isFinite(x) && x > 0));
/** Yang masih boleh ditagih untuk satu nota (tidak negatif). */
export const dasarTagih = (x: Nota, menunggu: Readonly<Record<number, number>>) => Math.max(0, Math.round((x.sisa - (menunggu[x.id] ?? 0)) * 100) / 100);

/**
 * Nota toko kunjungan; dimuat terpisah dari data kunjungan supaya wizard tetap terbuka cepat bila server lambat. `ulang()` memuat dari awal;
 * `ulang(true)` memeriksa langsung ke Accurate sambil daftar yang sudah tampil tetap terbaca (`memeriksa`).
 */
export function useNota(k: { salesCode: string; custCode: string; principle: string }): [MuatNota, (langsung?: boolean) => void, boolean] {
    const [m, setM] = useState<MuatNota>({ status: "memuat" });
    const [minta, setMinta] = useState({ ke: 0, langsung: false });
    const [memeriksa, setMemeriksa] = useState(false);
    useEffect(() => {
        let batal = false;
        const url = `/api/form-kontrol/nota?${new URLSearchParams(k)}`;
        // Mode luring (owner 12 Des 2026): tanpa sinyal = salinan data sinkron yang disiapkan di ponsel (siapkanLuring, Rute hari ini).
        void ambilJson(minta.langsung ? `${url}&sumber=accurate` : url).then((r) => (r.status === 0 ? ambilJson(`${url}&sumber=sinkron`) : r)).then((r) => {
            if (batal) return;
            setMemeriksa(false);
            const d = r.status >= 200 && r.status < 300 ? r.data : null;
            if (!d) {
                const error = r.status === 0 ? PESAN_SINYAL : typeof r.data?.error === "string" ? r.data.error : sebabGagal(r.status);
                setM((dulu) => (minta.langsung && dulu.status === "siap" ? { ...dulu, gagalPeriksa: error } : { status: "galat", error }));
                return;
            }
            const nota = (d.nota as NotaToko | null) ?? null, ada = new Set((nota?.nota ?? []).map((x) => x.id));
            setM((dulu) => ({ status: "siap", nota, diForm: Array.isArray(d.diForm) ? (d.diForm as unknown[]).map(Number) : [], menunggu: bacaMenunggu(d.menunggu), susulan: bacaMenunggu(d.susulan),
                hilang: dulu.status === "siap" ? [...(dulu.nota?.nota ?? []), ...dulu.hilang].filter((x) => !ada.has(x.id)) : [] }));
        });
        return () => { batal = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- kunci = tiga teks; objek k baru tiap render
    }, [k.salesCode, k.custCode, k.principle, minta]);
    const ulang = useCallback((langsung = false) => {
        if (langsung) setMemeriksa(true); else setM({ status: "memuat" });
        setMinta((x) => ({ ke: x.ke + 1, langsung }));
    }, []);
    return [m, ulang, memeriksa];
}

/** Asal dan jam data nota, supaya Sales tahu seberapa baru angka yang dibacanya di depan toko. */
function kalimatSumber(n: NotaToko): string {
    if (n.sumber === "accurate") return `Langsung dari Accurate, ${waktuWita(n.dibacaPada)} WITA.`;
    const cocok = n.dicocokkan ? `dicocokkan dengan Accurate ${waktuWita(n.dicocokkan)} WITA` : "belum dicocokkan dengan Accurate";
    if (n.sumber === "data") return `Data ${cocok}. Bila toko mengaku sudah bayar, tekan Periksa langsung ke Accurate.`;
    return `Accurate belum bisa dibaca atau tanpa sinyal. Ini data ${waktuWita(n.dibacaPada)} WITA, ${cocok}, jadi bisa belum yang terbaru. Nominal tagih diperiksa lagi saat terkirim.`;
}

const METODE: Record<string, string> = { CASH_OTHER: "Tunai", BANK_TRANSFER: "Transfer", BANK_CHEQUE: "Giro/cek", OTHERS: "Lainnya" };

export function PanelNota({ m, onUlang, memeriksa }: { m: MuatNota; onUlang: (langsung?: boolean) => void; memeriksa: boolean }) {
    if (m.status === "memuat") return <p className="fi-small fi-subtle" role="status">Memuat nota belum lunas…</p>;
    if (m.status === "galat") {
        return (
            <MessageStrip tone="warn" title="Nota belum lunas tidak terbaca.">
                {m.error} <Button variant="tertiary" icon={<RefreshCw className="fi-icon" aria-hidden />} onClick={() => onUlang()}>Coba lagi</Button>
            </MessageStrip>
        );
    }
    const n = m.nota;
    if (!n) return null; // toko tanpa pelanggan cabang principal (NOO / principal gabungan): tidak ada nota yang bisa dibaca
    const sumber = kalimatSumber(n);
    const gagal = m.gagalPeriksa && <MessageStrip tone="warn" title="Accurate belum bisa diperiksa.">{m.gagalPeriksa} Yang tampil adalah data sebelumnya.</MessageStrip>;
    if (n.ringkas.jumlah === 0) {
        return <div className="grid gap-2"><p className="fi-small">Tidak ada nota belum lunas. <span className="fi-subtle">{sumber}</span></p>{gagal}</div>;
    }
    const r = n.ringkas;
    const bayarPer = new Map<number, BayarNota[]>();
    for (const b of n.bayar) bayarPer.set(b.fakturId, [...(bayarPer.get(b.fakturId) ?? []), b]);
    return (
        <details className="fi-panel" style={{ gap: 8 }}>
            <summary style={{ cursor: "pointer", listStyle: "revert" }}>
                <span className="grid gap-1">
                    <b>{r.jumlah} nota belum lunas · sisa {rupiah(r.sisa)}</b>
                    <span className="fi-small flex flex-wrap items-center gap-2">
                        Tertua {r.umurMaks} hari{r.lewatTempo > 0 && <StatusBadge tone="neg">{r.lewatTempo} lewat jatuh tempo</StatusBadge>}
                    </span>
                </span>
            </summary>
            <p className="fi-small fi-tnum" style={{ marginTop: 8 }}>
                Keluar {rupiah(r.nilai)} · tertagih {rupiah(r.tertagih)}
            </p>
            <ul aria-label="Nota belum lunas" style={{ listStyle: "none", padding: 0, margin: 0 }}>
                {n.nota.map((x) => (
                    <li key={x.id} style={{ borderTop: "1px solid var(--line)", padding: "8px 0" }}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <span><span className="fi-mono">{x.nomor}</span>{m.diForm.includes(x.id) && <> <StatusBadge tone="info">Di form tagihan</StatusBadge></>}</span>
                            <StatusBadge tone={x.lewatTempo ? "neg" : x.umur > 30 ? "warn" : "neu"}>{x.umur} hari{x.lewatTempo ? ` · lewat tempo ${x.lewatTempo} hari` : ""}</StatusBadge>
                        </div>
                        <div className="fi-small fi-tnum">
                            {tanggalWita(x.tanggal)}{x.jatuhTempo ? ` · jatuh tempo ${tanggalWita(x.jatuhTempo)}` : ""}
                            <br />Nilai {rupiah(x.nilai)} · tertagih {rupiah(x.tertagih)} · sisa <b>{rupiah(x.sisa)}</b>
                            {m.susulan[x.id] ? <><br /><b>Uang {rupiah(m.susulan[x.id])} sudah dilaporkan di kunjungan susulan, menunggu SPV.</b> Tanyakan dulu sebelum menagih lagi.</> : null}
                            {m.menunggu[x.id] ? <><br />Diterima {rupiah(m.menunggu[x.id])}, menunggu posting Incaso · bisa ditagih <b>{rupiah(dasarTagih(x, m.menunggu))}</b></> : null}
                        </div>
                        {(bayarPer.get(x.id) ?? []).map((b) => (
                            <div key={`${b.nomor}-${b.tanggal}`} className="fi-small fi-subtle fi-tnum">
                                Dibayar {tanggalWita(b.tanggal)} · {rupiah(b.nominal)} · {METODE[b.metode] ?? b.metode} · {b.nomor}
                            </div>
                        ))}
                    </li>
                ))}
            </ul>
            <p className="fi-small fi-subtle">{sumber}{n.terpotong ? " Nota lebih dari 300, jadi daftar dan angkanya bisa kurang." : ""} Hanya pembayaran yang sudah diinput Incaso yang tampil.</p>
            {n.sumber !== "accurate" && <div><Button variant="tertiary" busy={memeriksa} icon={<RefreshCw className="fi-icon" aria-hidden />}
                onClick={() => onUlang(true)}>Periksa langsung ke Accurate</Button></div>}
            {gagal}
            {/* Q1063. Tab baru: isian kunjungan yang belum disimpan tidak hilang. */}
            {n.customerNo && <p className="fi-small">Toko sudah bayar, tetapi notanya masih ada? <a href={`/kredit?lapor=${encodeURIComponent(n.customerNo)}`} target="_blank" rel="noreferrer">Laporkan buktinya</a></p>}
        </details>
    );
}

/**
 * Isian hasil tagih di layar (teks mentah). Tertagih (owner 11 Des 2026) = nota yang dicentang + nominal per nota (awal = dasar tagih), satu atau
 * beberapa instrumen bayar (P0.4), foto bukti kunjungan (wajib semua cara). `pilih` = fakturId -> nominal (teks angka).
 */
export type KomponenIsi = { kunci: string; cara: CaraBayar; nominal: string; bank: string; referensi: string; fotoUrl: string | null;
    giroNomor: string; giroJatuhTempo: string };
export type IsiTagih = {
    status: "tertagih" | "tidak_tertagih" | null; pilih: Record<number, string>; komponen: KomponenIsi[]; fotoUrl: string | null;
    alasan: string; catatan: string;
};
export const ISI_TAGIH_KOSONG: IsiTagih = { status: null, pilih: {}, komponen: [], fotoUrl: null, alasan: "", catatan: "" };
export const komponenBaru = (cara: CaraBayar, kunci: string): KomponenIsi =>
    ({ kunci, cara, nominal: "", bank: cara === "transfer" ? BANK_AWAL : "", referensi: "", fotoUrl: null, giroNomor: "", giroJatuhTempo: "" });
/** Instrumen tersimpan (atau rincian nota lama) -> isian layar; giro lama tanpa nomor di instrumen memakai nomor BG kunjungan. */
export function komponenDariSimpanan(pembayaran: readonly BagianBayar[] | null | undefined, nota: Parameters<typeof instrumenTagih>[1],
    giroLama: { nomor: string | null | undefined; jatuhTempo: string | null | undefined }): KomponenIsi[] {
    return instrumenTagih(pembayaran, nota).map((b, i) => ({ kunci: b.id ?? `l${i + 1}`, cara: b.cara, nominal: String(b.nominal), bank: b.bank ?? "",
        referensi: b.referensi ?? "", fotoUrl: b.fotoUrl ?? null, giroNomor: b.giroNomor ?? (b.cara === "giro" ? giroLama.nomor ?? "" : ""),
        giroJatuhTempo: b.giroJatuhTempo ?? (b.cara === "giro" ? giroLama.jatuhTempo ?? "" : "") }));
}
const LABEL_CARA = Object.fromEntries(CARA_BAYAR.map((c) => [c.kode, c.label])) as Record<CaraBayar, string>;

function metode(t: IsiTagih, total: number): BagianBayar[] {
    return t.komponen.map((k) => ({
        cara: k.cara, nominal: t.komponen.length === 1 ? total : Number(k.nominal.replace(/\D/g, "") || 0),
        ...(k.cara === "transfer" ? { bank: k.bank.trim(), referensi: k.referensi.trim() || null } : {}),
        ...(k.cara === "giro" ? { giroNomor: k.giroNomor.trim() || null, giroJatuhTempo: k.giroJatuhTempo || null } : {}),
        fotoUrl: k.fotoUrl,
    }));
}
/** Metode yang muncul lebih dari sekali (selain tunai): tiap instrumennya wajib foto bukti sendiri (sama dengan server). */
const fotoWajib = (t: IsiTagih, k: KomponenIsi) => k.cara !== "tunai" && t.komponen.filter((x) => x.cara === k.cara).length > 1;

function notaDipilih(t: IsiTagih, nota: readonly Nota[]) {
    return nota.filter(x => Object.hasOwn(t.pilih, x.id)).map(x => ({
        fakturId: x.id, nomor: x.nomor, nominal: Number(t.pilih[x.id].replace(/[^\d]/g, "")),
    }));
}

/** Kekurangan instrumen bayar (kalimat untuk tombol), atau undefined bila lengkap. Sama dengan pemeriksaan server periksaTagihan. */
function kurangBayar(t: IsiTagih, total: number): string | undefined {
    const bayar = metode(t, total);
    if (!bayar.length) return "Pilih cara bayar";
    if (bayar.some(b => b.cara === "transfer" && (!b.bank || b.bank.length < 2))) return "Isi nama bank transfer";
    if (bayar.some(b => !(b.nominal > 0))) return "Isi nominal setiap cara bayar";
    if (bayar.reduce((a, x) => a + Math.round(x.nominal * 100), 0) !== Math.round(total * 100)) return "Samakan jumlah pembayaran dengan total nota";
    if (bayar.some(b => b.cara === "giro" && (!b.giroNomor || !b.giroJatuhTempo))) return "Isi nomor BG dan jatuh tempo giro";
    if (t.komponen.some((k) => fotoWajib(t, k) && !k.fotoUrl)) return "Ambil foto bukti setiap transfer/giro";
    return undefined;
}

/** Isian -> Tagihan yang dikirim ke server; null = belum lengkap. `nota` = nota toko yang terbaca (nomor nota diambil dari sini). */
export function tagihanDariIsian(t: IsiTagih, nota: readonly Nota[]): Tagihan | null {
    const catatan = t.catatan.trim() || null;
    if (t.status === "tertagih") {
        const dipilih = notaDipilih(t, nota);
        if (dipilih.length !== Object.keys(t.pilih).length) return null;
        const nominal = dipilih.reduce((a, x) => a + x.nominal, 0);
        if (!dipilih.length || dipilih.some(x => !(x.nominal > 0) || !x.nomor) || !t.fotoUrl || kurangBayar(t, nominal)) return null;
        const pembayaran = metode(t, nominal);
        const giro = pembayaran.find(x => x.cara === "giro");
        return { status: "tertagih", nominal, nota: alokasiBayar(dipilih, pembayaran), pembayaran, cara: giro?.cara ?? pembayaran[0].cara, fotoUrl: t.fotoUrl,
            giroNomor: giro?.giroNomor ?? null, giroJatuhTempo: giro?.giroJatuhTempo ?? null, catatan };
    }
    if (t.status === "tidak_tertagih") return t.alasan && (t.alasan !== "LAINNYA" || catatan) ? { status: "tidak_tertagih", alasan: t.alasan, catatan } : null;
    return null;
}
/** Kunci pembanding tagihan tersimpan vs isian (urutan kolom tetap; nota urut fakturId; instrumen tanpa id). */
export function kunciTagihan(t: Tagihan | null | undefined): string {
    if (!t) return "null";
    if (t.status === "tidak_tertagih") return JSON.stringify([t.status, t.alasan, t.catatan]);
    return JSON.stringify([t.status, [...t.nota].sort((a, b) => a.fakturId - b.fakturId).map((x) => [x.fakturId, Number(x.nominal)]), t.cara, t.fotoUrl,
        t.giroNomor, t.giroJatuhTempo, t.catatan, instrumenTagih(t.pembayaran, t.nota).map((b) => [b.cara, Number(b.nominal), b.bank ?? "", b.referensi ?? "",
            b.fotoUrl ?? "", b.giroNomor ?? "", b.giroJatuhTempo ?? ""])]);
}
export function kurangTagih(t: IsiTagih, nota: readonly Nota[]): string | undefined {
    if (!t.status) return "Pilih hasil tagih nota";
    if (t.status === "tertagih") {
        const pilih = Object.entries(t.pilih);
        if (pilih.length === 0) return "Centang nota yang dibayar";
        const nol = pilih.find(([, n]) => !(Number(n.replace(/[^\d]/g, "")) > 0));
        if (nol) return `Isi nominal nota ${nota.find((x) => x.id === Number(nol[0]))?.nomor ?? ""}`.trim();
        const jumlah = pilih.reduce((a, [, n]) => a + Number(n.replace(/[^\d]/g, "")), 0);
        const bayar = kurangBayar(t, jumlah);
        if (bayar) return bayar;
        if (!t.fotoUrl) return "Ambil foto bukti bayar";
        return tagihanDariIsian(t, nota) ? undefined : "Muat ulang nota toko lalu pilih lagi";
    }
    if (!t.alasan) return "Pilih alasan tidak tertagih";
    if (!tagihanDariIsian(t, nota)) return "Tulis catatan untuk alasan Lainnya";
    return undefined;
}

const tombolPilih = (aktif: boolean, tone: "pos" | "neg" | "neu") => ({ height: "auto", minHeight: 52, gap: 8, whiteSpace: "normal" as const,
    ...(aktif ? { background: `var(--${tone}-bg)`, borderColor: `var(--${tone === "neu" ? "primary" : tone})`, color: `var(--${tone === "neu" ? "primary" : tone})` } : {}) });
const radio = { flex: "none", width: 20, height: 20, minHeight: 0, minWidth: 0, margin: 0, accentColor: "var(--primary)" };

/**
 * Pertanyaan hasil tagih (langkah Hasil kunjungan). `wajib` false = nota tidak terbaca: boleh dilewati. `nota` null = daftar nota tidak terbaca (tertagih
 * tidak bisa dicatat per nota; hanya tidak tertagih). `diForm` = faktur di Form Tagihan hari ini (dibawa salesman).
 */
export function IsianTagihan({ t, ubah, nota, diForm, menunggu = {}, wajib, salesName, custName }: {
    t: IsiTagih; ubah: (p: Partial<IsiTagih>) => void; nota: readonly Nota[] | null; diForm: readonly number[]; menunggu?: Readonly<Record<number, number>>;
    wajib: boolean; salesName: string; custName: string;
}) {
    const total = Object.values(t.pilih).reduce((a, n) => a + (Number(n.replace(/[^\d]/g, "")) || 0), 0);
    const pilihan = metode(t, total);
    const selisih = total - pilihan.reduce((a, x) => a + x.nominal, 0);
    const ubahKomponen = (kunci: string, p: Partial<KomponenIsi>) => ubah({ komponen: t.komponen.map((k) => k.kunci === kunci ? { ...k, ...p } : k) });
    const tambah = (cara: CaraBayar) => {
        let n = t.komponen.length + 1;
        while (t.komponen.some((k) => k.kunci === `b${n}`)) n++;
        ubah({ komponen: [...t.komponen, komponenBaru(cara, `b${n}`)] });
    };
    const centang = (x: Nota, on: boolean) => {
        const p = { ...t.pilih };
        // P0.4: nominal awal = dasar tagih (sisa − uang yang sudah diterima kunjungan lain, menunggu posting).
        if (on) p[x.id] = String(Math.floor(dasarTagih(x, menunggu))); else delete p[x.id];
        ubah({ pilih: p });
    };
    return (
        <div className="fi-panel">
            <h2 className="fi-title-3">Tagihan nota</h2>
            <p className="fi-small fi-muted">
                {nota ? `Toko ini punya ${nota.filter((x) => x.sisa > 0).length} nota belum lunas, sisa ${rupiah(nota.reduce((a, x) => a + x.sisa, 0))}. ` : "Nota toko ini tidak terbaca. "}
                Hasilnya langsung terlihat oleh Incaso.
            </p>
            <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label="Hasil tagih nota">
                {(["tertagih", "tidak_tertagih"] as const).map((s) => (
                    <label key={s} className="fi-btn fi-btn--secondary" style={tombolPilih(t.status === s, s === "tertagih" ? "pos" : "neg")}>
                        <input type="radio" name="hasil-tagih" value={s} checked={t.status === s} onChange={() => ubah({ status: s })} style={radio} />
                        {s === "tertagih" ? "Tertagih" : "Tidak tertagih"}
                    </label>
                ))}
            </div>
            {t.status === "tertagih" && !nota && (
                <MessageStrip tone="warn" title="Nota yang dibayar tidak bisa dipilih.">Tekan Coba lagi pada nota di atas dulu.</MessageStrip>
            )}
            {t.status === "tertagih" && nota && (
                <>
                    <fieldset className="grid gap-2" style={{ border: 0, padding: 0, margin: 0 }}>
                        <legend className="fi-small" style={{ fontWeight: 600 }}>Nota yang dibayar{wajib ? " *" : ""}</legend>
                        {nota.map((x) => {
                            const on = t.pilih[x.id] !== undefined;
                            const tunggu = menunggu[x.id] ?? 0;
                            // Sudah diterima penuh di lapangan, menunggu posting: tidak ditagih lagi (Q1089) kecuali sudah tercentang pada kunjungan ini.
                            const habis = x.sisa > 0 && tunggu > 0 && dasarTagih(x, menunggu) <= 0.5 && !on;
                            return (
                                <div key={x.id} style={{ borderTop: "1px solid var(--line)", paddingTop: 8 }}>
                                    <label className="flex items-center gap-2" style={{ minHeight: 44 }}>
                                        <input type="checkbox" aria-label={`Nota ${x.nomor} dibayar`} checked={on} disabled={habis} onChange={(e) => centang(x, e.target.checked)} style={radio} />
                                        <span><span className="fi-mono">{x.nomor}</span> · {x.sisa > 0 ? `sisa ${rupiah(x.sisa)}` : "sudah lunas di Accurate"}
                                            {tunggu > 0 && <> · diterima {rupiah(tunggu)} menunggu posting · <b>bisa ditagih {rupiah(dasarTagih(x, menunggu))}</b></>}
                                            {habis && <> <StatusBadge tone="info">Sudah diterima, menunggu posting</StatusBadge></>}
                                            {diForm.includes(x.id) && <> <StatusBadge tone="info">Di form tagihan</StatusBadge></>}
                                            {x.lewatTempo ? <> <StatusBadge tone="neg">lewat tempo {x.lewatTempo} hari</StatusBadge></> : null}</span>
                                    </label>
                                    {on && (
                                        <FormField label={`Nominal dibayar ${x.nomor} (Rp)`} required>
                                            {(a) => <input {...a} className="fi-input fi-tnum" inputMode="numeric" value={t.pilih[x.id]}
                                                onChange={(e) => ubah({ pilih: { ...t.pilih, [x.id]: e.target.value.replace(/[^\d]/g, "") } })} />}
                                        </FormField>
                                    )}
                                </div>
                            );
                        })}
                        {total > 0 && <p className="fi-small fi-tnum" role="status">Total tertagih <b>{rupiah(total)}</b></p>}
                    </fieldset>
                    <fieldset className="grid gap-2">
                        <legend className="fi-label">Cara bayar · boleh lebih dari satu, termasuk beberapa transfer beda bank</legend>
                        {t.komponen.map((k, i) => {
                            const label = `${LABEL_CARA[k.cara]}${t.komponen.filter((x) => x.cara === k.cara).length > 1 ? ` ${t.komponen.filter((x, j) => x.cara === k.cara && j <= i).length}` : ""}`;
                            return (
                                <div key={k.kunci} className="grid gap-2" role="group" aria-label={`Cara bayar ${label}`} style={{ border: "1px solid var(--line)", borderRadius: 8, padding: 8 }}>
                                    <div className="flex items-center justify-between gap-2">
                                        <b style={{ whiteSpace: "nowrap" }}>{label}</b>
                                        {t.komponen.length === 1 ? <b className="fi-tnum">{rupiah(total)}</b> : (
                                            <input className="fi-input fi-tnum" style={{ maxWidth: "10rem" }} aria-label={`Nominal ${label}`} placeholder="Rp" inputMode="numeric"
                                                value={k.nominal} onChange={(e) => ubahKomponen(k.kunci, { nominal: e.target.value.replace(/\D/g, "").slice(0, 11) })} />
                                        )}
                                        <Button variant="tertiary" aria-label={`Hapus ${label}`} onClick={() => ubah({ komponen: t.komponen.filter((x) => x.kunci !== k.kunci) })}>Hapus</Button>
                                    </div>
                                    {k.cara === "transfer" && <div className="grid gap-2" style={{ gridTemplateColumns: "1fr 1fr" }}>
                                        <FormField label="Bank tujuan" required>
                                            {(a) => <select {...a} className="fi-input" value={BANK_TRANSFER.includes(k.bank) ? k.bank : ""}
                                                onChange={(e) => ubahKomponen(k.kunci, { bank: e.target.value })}>
                                                {BANK_TRANSFER.map((x) => <option key={x}>{x}</option>)}<option value="">Bank lain</option>
                                            </select>}
                                        </FormField>
                                        <FormField label="No. referensi (bila ada)">
                                            {(a) => <input {...a} className="fi-input fi-mono" value={k.referensi} maxLength={40} onChange={(e) => ubahKomponen(k.kunci, { referensi: e.target.value })} />}
                                        </FormField>
                                        {!BANK_TRANSFER.includes(k.bank) && <input className="fi-input" aria-label={`Nama bank lain ${label}`} value={k.bank} maxLength={40}
                                            placeholder="Nama bank lain" onChange={(e) => ubahKomponen(k.kunci, { bank: e.target.value })} />}
                                    </div>}
                                    {k.cara === "giro" && <div className="grid grid-cols-2 gap-2">
                                        <FormField label="Nomor BG" required>
                                            {(a) => <input {...a} className="fi-input" value={k.giroNomor} maxLength={40} onChange={(e) => ubahKomponen(k.kunci, { giroNomor: e.target.value })} />}
                                        </FormField>
                                        <FormField label="Jatuh tempo giro" required>
                                            {(a) => <input {...a} type="date" className="fi-input" value={k.giroJatuhTempo} onChange={(e) => ubahKomponen(k.kunci, { giroJatuhTempo: e.target.value })} />}
                                        </FormField>
                                    </div>}
                                    {k.cara !== "tunai" && <>
                                        <FotoBukti kecil label={`Foto bukti ${label}${fotoWajib(t, k) ? " *" : ""}`}
                                            judulGagal={`Foto bukti ${label} belum terkirim.`} akibat="Hasil tagih belum bisa disimpan." luring existingUrl={k.fotoUrl}
                                            salesName={salesName} custName={custName} onPersist={async (url) => ubahKomponen(k.kunci, { fotoUrl: url })} />
                                        {!fotoWajib(t, k) && !k.fotoUrl && <p className="fi-small fi-subtle">Tidak perlu bila sama dengan foto bukti bayar.</p>}
                                    </>}
                                </div>
                            );
                        })}
                        <div className="flex flex-wrap gap-2" role="group" aria-label="Tambah cara bayar">
                            {CARA_BAYAR.map(({ kode, label }) => {
                                const alasan = t.komponen.length >= KOMPONEN_MAKS ? `Paling banyak ${KOMPONEN_MAKS} cara bayar.`
                                    : kode === "tunai" && t.komponen.some((k) => k.cara === "tunai") ? "Tunai cukup satu baris." : undefined;
                                return <Button key={kode} variant="secondary" disabled={Boolean(alasan)} disabledReason={alasan} onClick={() => tambah(kode)}>+ {label}</Button>;
                            })}
                        </div>
                        {pilihan.length > 1 && <div role="status" className="fi-small fi-tnum">
                            {selisih === 0 ? "Jumlah sesuai dengan total nota." : `${selisih > 0 ? "Kurang" : "Lebih"} ${rupiah(Math.abs(selisih))}`}
                        </div>}
                        {pilihan.length > 1 && !selisih && pilihan.every(b => b.nominal > 0) && (
                            <div className="fi-small fi-tnum">
                                <b>Pembagian sesuai urutan jatuh tempo nota</b>
                                {alokasiBayar(notaDipilih(t, nota), pilihan).map(n => (
                                    <p key={n.fakturId}>{n.nomor} · {n.rincian?.map(b =>
                                        [CARA_BAYAR.find(c => c.kode === b.cara)?.label, b.bank, rupiah(b.nominal)].filter(Boolean).join(" ")
                                    ).join(" + ")}</p>
                                ))}
                            </div>
                        )}
                    </fieldset>
                    <div className="grid gap-2">
                        <p className="fi-small" style={{ fontWeight: 600 }}>Foto bukti bayar *</p>
                        <p className="fi-small fi-subtle">Kwitansi/nota bertanda tangan, bukti transfer, atau lembar giro.</p>
                        <FotoBukti label="Ambil foto bukti bayar" judulGagal="Foto bukti bayar belum terkirim." akibat="Hasil tagih belum bisa disimpan."
                            luring existingUrl={t.fotoUrl} salesName={salesName} custName={custName} onPersist={async (url) => ubah({ fotoUrl: url })} />
                    </div>
                </>
            )}
            {t.status === "tidak_tertagih" && (
                <FormField label="Alasan tidak tertagih" required={wajib}>
                    {(a) => (
                        <select {...a} className="fi-input" value={t.alasan} onChange={(e) => ubah({ alasan: e.target.value })}>
                            <option value="">Pilih alasan</option>
                            {ALASAN_TIDAK_TERTAGIH.filter((x) => x.kode !== "TOKO_TUTUP").map((x) => <option key={x.kode} value={x.kode}>{x.label}</option>)}
                        </select>
                    )}
                </FormField>
            )}
            {t.status && (
                <FormField label="Catatan tagih" required={t.status === "tidak_tertagih" && t.alasan === "LAINNYA"}>
                    {(a) => <input {...a} className="fi-input" value={t.catatan} maxLength={300} placeholder={t.status === "tertagih" ? "Mis. dua nota lunas" : "Mis. janji bayar Kamis"}
                        onChange={(e) => ubah({ catatan: e.target.value })} />}
                </FormField>
            )}
            {!wajib && t.status && <Button variant="tertiary" onClick={() => ubah(ISI_TAGIH_KOSONG)}>Kosongkan</Button>}
        </div>
    );
}
