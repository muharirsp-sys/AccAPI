/*
 * Tujuan: Nota belum lunas toko di wizard Kunjungan (owner 16 Nov 2026): ringkasan (jumlah nota, keluar, tertagih, sisa, umur tertua) yang selalu
 *   terlihat + rincian per nota (tanggal, umur, jatuh tempo, nilai, tertagih, sisa, pembayaran yang tercatat Incaso) yang bisa dibuka; pertanyaan
 *   hasil tagih di langkah Status (tertagih + nominal / tidak tertagih + alasan) memakai ringkasan yang sama.
 * Caller: ./Kunjungan.tsx.
 * Dependensi: GET /api/form-kontrol/nota, lib/form-kontrol/nota (tipe), lib/form-kontrol/constants (ALASAN_TIDAK_TERTAGIH), components/fiori/*,
 *   lib/promo-ui (rupiah), lib/tampil (tanggalWita, waktuWita), ../../lapangan (ambilJson, sebabGagal, PESAN_SINYAL).
 * Main Functions: useNota, PanelNota, IsianTagihan, tagihanDariIsian, kunciTagihan, kurangTagih.
 * Owner 11 Des 2026: tertagih per nota (centang + nominal), cara bayar, foto bukti wajib, giro + nomor BG; nota di Form Tagihan diberi penanda.
 * Side Effects: HTTP baca saja.
 */
"use client";

import { useCallback, useEffect, useState } from "react";
import { ReceiptText, RefreshCw } from "lucide-react";
import { Button, MessageStrip, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { ALASAN_TIDAK_TERTAGIH } from "@/lib/form-kontrol/constants";
import { alokasiBayar, metodeNota, BANK_AWAL, BANK_TRANSFER, type BagianBayar, CARA_BAYAR, type BayarNota, type CaraBayar, type Nota, type NotaToko, type Tagihan } from "@/lib/form-kontrol/nota";
import { rupiah } from "@/lib/promo-ui";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { PESAN_SINYAL, ambilJson, sebabGagal } from "../../lapangan";
import FotoBukti from "./FotoBukti";

export type MuatNota = { status: "memuat" } | { status: "galat"; error: string } | { status: "siap"; nota: NotaToko | null; diForm: number[] };

/** Nota toko kunjungan; dimuat terpisah dari data kunjungan supaya wizard tetap terbuka cepat bila Accurate lambat. */
export function useNota(k: { salesCode: string; custCode: string; principle: string }): [MuatNota, () => void] {
    const [m, setM] = useState<MuatNota>({ status: "memuat" });
    const [ke, setKe] = useState(0);
    useEffect(() => {
        let batal = false;
        const url = `/api/form-kontrol/nota?${new URLSearchParams(k)}`;
        // Mode luring (owner 12 Des 2026): tanpa sinyal = salinan data sinkron yang disiapkan di ponsel (siapkanLuring, Rute hari ini).
        void ambilJson(url).then((r) => (r.status === 0 ? ambilJson(`${url}&sumber=sinkron`) : r)).then((r) => {
            if (batal) return;
            if (r.status >= 200 && r.status < 300 && r.data) setM({ status: "siap", nota: (r.data.nota as NotaToko | null) ?? null,
                diForm: Array.isArray(r.data.diForm) ? (r.data.diForm as unknown[]).map(Number) : [] });
            else setM({ status: "galat", error: r.status === 0 ? PESAN_SINYAL : (typeof r.data?.error === "string" ? r.data.error : sebabGagal(r.status)) });
        });
        return () => { batal = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- kunci = tiga teks; objek k baru tiap render
    }, [k.salesCode, k.custCode, k.principle, ke]);
    const ulang = useCallback(() => { setM({ status: "memuat" }); setKe((x) => x + 1); }, []);
    return [m, ulang];
}

const METODE: Record<string, string> = { CASH_OTHER: "Tunai", BANK_TRANSFER: "Transfer", BANK_CHEQUE: "Giro/cek", OTHERS: "Lainnya" };

export function PanelNota({ m, onUlang }: { m: MuatNota; onUlang: () => void }) {
    if (m.status === "memuat") return <p className="fi-small fi-subtle" role="status">Memuat nota belum lunas dari Accurate…</p>;
    if (m.status === "galat") {
        return (
            <MessageStrip tone="warn" title="Nota belum lunas tidak terbaca.">
                {m.error} <Button variant="tertiary" icon={<RefreshCw className="fi-icon" aria-hidden />} onClick={onUlang}>Coba lagi</Button>
            </MessageStrip>
        );
    }
    const n = m.nota;
    if (!n) return null; // toko tanpa pelanggan cabang principal (NOO / principal gabungan): tidak ada nota yang bisa dibaca
    const sumber = n.sumber === "accurate" ? `Langsung dari Accurate, ${waktuWita(n.dibacaPada)} WITA.`
        : "Accurate tidak terbaca (atau tanpa sinyal); ini data sinkron yang tersimpan (bisa tertinggal). Nominal tagih diperiksa ulang server saat terkirim.";
    if (n.ringkas.jumlah === 0) {
        return <p className="fi-small"><ReceiptText className="fi-icon" aria-hidden style={{ verticalAlign: "-3px" }} /> Tidak ada nota belum lunas. <span className="fi-subtle">{sumber}</span></p>;
    }
    const r = n.ringkas;
    const bayarPer = new Map<number, BayarNota[]>();
    for (const b of n.bayar) bayarPer.set(b.fakturId, [...(bayarPer.get(b.fakturId) ?? []), b]);
    return (
        <details className="fi-panel" style={{ gap: 8 }}>
            <summary style={{ cursor: "pointer", listStyle: "revert" }}>
                <b>{r.jumlah} nota belum lunas · sisa {rupiah(r.sisa)}</b>
                <span className="fi-small"> · tertua {r.umurMaks} hari</span>
                {r.lewatTempo > 0 && <> <StatusBadge tone="neg">{r.lewatTempo} lewat jatuh tempo</StatusBadge></>}
            </summary>
            <p className="fi-small fi-tnum" style={{ marginTop: 8 }}>
                Keluar {rupiah(r.nilai)} · tertagih {rupiah(r.tertagih)} · sisa <b>{rupiah(r.sisa)}</b>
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
                        </div>
                        {(bayarPer.get(x.id) ?? []).map((b) => (
                            <div key={`${b.nomor}-${b.tanggal}`} className="fi-small fi-subtle fi-tnum">
                                Dibayar {tanggalWita(b.tanggal)} · {rupiah(b.nominal)} · {METODE[b.metode] ?? b.metode} · {b.nomor}
                            </div>
                        ))}
                    </li>
                ))}
            </ul>
            <p className="fi-small fi-subtle">{sumber}{n.terpotong ? " Daftar dari Accurate terpotong (lebih dari 300 nota); angka bisa kurang." : ""} Pembayaran = pelunasan yang sudah diinput Incaso.</p>
        </details>
    );
}

/**
 * Isian hasil tagih di layar (teks mentah). Tertagih (owner 11 Des 2026) = nota yang dicentang + nominal per nota (awal = sisa), satu atau beberapa cara bayar,
 * foto bukti (wajib semua cara), nomor BG + jatuh tempo bila giro. `pilih` = fakturId -> nominal (teks angka).
 */
export type IsiTagih = {
    bagian?: Partial<Record<CaraBayar, string>>; bank?: string;
    status: "tertagih" | "tidak_tertagih" | null; pilih: Record<number, string>; cara: CaraBayar | ""; fotoUrl: string | null;
    giroNomor: string; giroJatuhTempo: string; alasan: string; catatan: string;
};
export const ISI_TAGIH_KOSONG: IsiTagih = { status: null, pilih: {}, cara: "", fotoUrl: null, giroNomor: "", giroJatuhTempo: "", alasan: "", catatan: "" };

function metode(t: IsiTagih, total: number): BagianBayar[] {
    const bagian = t.bagian ?? (t.cara ? { [t.cara]: "" } : {});
    return CARA_BAYAR.filter(c => c.kode in bagian).map(({ kode }) => ({
        cara: kode, nominal: Object.keys(bagian).length === 1 ? total : Number(bagian[kode] ?? 0),
        ...(kode === "transfer" ? { bank: (t.bank ?? BANK_AWAL).trim() } : {}),
    }));
}

function notaDipilih(t: IsiTagih, nota: readonly Nota[]) {
    return nota.filter(x => Object.hasOwn(t.pilih, x.id)).map(x => ({
        fakturId: x.id, nomor: x.nomor, nominal: Number(t.pilih[x.id].replace(/[^\d]/g, "")),
    }));
}

/** Isian -> Tagihan yang dikirim ke server; null = belum lengkap. `nota` = nota toko yang terbaca (nomor nota diambil dari sini). */
export function tagihanDariIsian(t: IsiTagih, nota: readonly Nota[]): Tagihan | null {
    const catatan = t.catatan.trim() || null;
    if (t.status === "tertagih") {
        const dipilih = notaDipilih(t, nota);
        if (dipilih.length !== Object.keys(t.pilih).length) return null;
        const nominal = dipilih.reduce((a, x) => a + x.nominal, 0);
        const pembayaran = metode(t, nominal);
        const cara = pembayaran.find(x => x.cara === "giro")?.cara ?? pembayaran[0]?.cara;
        if (!dipilih.length || dipilih.some(x => !(x.nominal > 0) || !x.nomor) || !cara || !t.fotoUrl) return null;
        if (pembayaran.some(b => b.nominal <= 0 || (b.cara === "transfer" && (!b.bank || b.bank.length < 2))) ||
            pembayaran.reduce((sum,x) => sum + x.nominal, 0) !== nominal) return null;
        if (cara === "giro" && (!t.giroNomor.trim() || !t.giroJatuhTempo)) return null;
        return { status: "tertagih", nominal, nota: alokasiBayar(dipilih, pembayaran), pembayaran, cara, fotoUrl: t.fotoUrl,
            giroNomor: cara === "giro" ? t.giroNomor.trim() : null, giroJatuhTempo: cara === "giro" ? t.giroJatuhTempo : null, catatan };
    }
    if (t.status === "tidak_tertagih") return t.alasan && (t.alasan !== "LAINNYA" || catatan) ? { status: "tidak_tertagih", alasan: t.alasan, catatan } : null;
    return null;
}
/** Kunci pembanding tagihan tersimpan vs isian (urutan kolom tetap; nota urut fakturId). */
export function kunciTagihan(t: Tagihan | null | undefined): string {
    if (!t) return "null";
    if (t.status === "tidak_tertagih") return JSON.stringify([t.status, t.alasan, t.catatan]);
    return JSON.stringify([t.status, [...t.nota].sort((a, b) => a.fakturId - b.fakturId).map((x) => [x.fakturId, Number(x.nominal)]), t.cara, t.fotoUrl,
        t.giroNomor, t.giroJatuhTempo, t.catatan, metodeNota(t.nota)]);
}
export function kurangTagih(t: IsiTagih, nota: readonly Nota[]): string | undefined {
    if (!t.status) return "Pilih hasil tagih nota";
    if (t.status === "tertagih") {
        const pilih = Object.entries(t.pilih);
        if (pilih.length === 0) return "Centang nota yang dibayar";
        const nol = pilih.find(([, n]) => !(Number(n.replace(/[^\d]/g, "")) > 0));
        if (nol) return `Isi nominal nota ${nota.find((x) => x.id === Number(nol[0]))?.nomor ?? ""}`.trim();
        const jumlah = pilih.reduce((a, [, n]) => a + Number(n.replace(/[^\d]/g, "")), 0);
        const bayar = metode(t, jumlah);
        if (!bayar.length) return "Pilih cara bayar";
        if (bayar.some(b => b.cara === "transfer" && (!b.bank || b.bank.length < 2))) return "Isi nama bank transfer";
        if (bayar.some(b => !(b.nominal > 0))) return "Isi nominal setiap cara bayar";
        if (bayar.reduce((a, x) => a+x.nominal, 0) !== jumlah) return "Samakan jumlah pembayaran dengan total nota";
        if (bayar.some(b => b.cara === "giro") && (!t.giroNomor.trim() || !t.giroJatuhTempo)) return "Isi nomor BG dan jatuh tempo giro";
        if (!t.fotoUrl) return "Ambil foto bukti bayar";
        return tagihanDariIsian(t, nota) ? undefined : "Muat ulang nota toko lalu pilih lagi";
    }
    if (!t.alasan) return "Pilih alasan tidak tertagih";
    if (!tagihanDariIsian(t, nota)) return "Tulis catatan untuk alasan Lainnya";
    return undefined;
}

const tombolPilih = (aktif: boolean, tone: "pos" | "neg" | "neu") => ({ height: "auto", minHeight: 52, gap: 8, whiteSpace: "normal" as const,
    ...(aktif ? { background: `var(--${tone}-bg)`, borderColor: `var(--${tone === "neu" ? "primary" : tone})`, color: `var(--${tone === "neu" ? "primary" : tone})` } : {}) });
const radio = { width: 20, height: 20, minHeight: 0, minWidth: 0, margin: 0, accentColor: "var(--primary)" };

/**
 * Pertanyaan hasil tagih (langkah Status). `wajib` false = nota tidak terbaca: boleh dilewati. `nota` null = daftar nota tidak terbaca (tertagih
 * tidak bisa dicatat per nota; hanya tidak tertagih). `diForm` = faktur di Form Tagihan hari ini (dibawa salesman).
 */
export function IsianTagihan({ t, ubah, nota, diForm, wajib, salesName, custName }: {
    t: IsiTagih; ubah: (p: Partial<IsiTagih>) => void; nota: readonly Nota[] | null; diForm: readonly number[]; wajib: boolean; salesName: string; custName: string;
}) {
    const total = Object.values(t.pilih).reduce((a, n) => a + (Number(n.replace(/[^\d]/g, "")) || 0), 0);
    const pilihan = metode(t, total);
    const bagian = t.bagian ?? (t.cara ? { [t.cara]: "" } : {});
    const selisih = total - pilihan.reduce((a, x) => a + x.nominal, 0);
    const bank = t.bank ?? BANK_AWAL;
    const toggle = (cara: CaraBayar) => {
        const baru = { ...bagian };
        if (cara in baru) delete baru[cara];
        else baru[cara] = "";
        ubah({ bagian: baru, cara: CARA_BAYAR.find(c => c.kode in baru)?.kode ?? "" });
    };
    const centang = (x: Nota, on: boolean) => {
        const p = { ...t.pilih };
        if (on) p[x.id] = String(Math.floor(x.sisa)); else delete p[x.id];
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
                <MessageStrip tone="warn" title="Nota yang dibayar tidak bisa dipilih.">Muat ulang nota di atas; tertagih dicatat per nota.</MessageStrip>
            )}
            {t.status === "tertagih" && nota && (
                <>
                    <fieldset className="grid gap-2" style={{ border: 0, padding: 0, margin: 0 }}>
                        <legend className="fi-small" style={{ fontWeight: 600 }}>Nota yang dibayar{wajib ? " *" : ""}</legend>
                        {nota.map((x) => {
                            const on = t.pilih[x.id] !== undefined;
                            return (
                                <div key={x.id} style={{ borderTop: "1px solid var(--line)", paddingTop: 8 }}>
                                    <label className="flex items-center gap-2" style={{ minHeight: 44 }}>
                                        <input type="checkbox" aria-label={`Nota ${x.nomor} dibayar`} checked={on} onChange={(e) => centang(x, e.target.checked)} style={radio} />
                                        <span><span className="fi-mono">{x.nomor}</span> · {x.sisa > 0 ? `sisa ${rupiah(x.sisa)}` : "sudah dicatat, kini lunas di Accurate"}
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
                        <legend className="fi-label">Cara bayar · boleh lebih dari satu</legend>
                        {CARA_BAYAR.map(({kode, label}) => (
                            <div key={kode} className="grid gap-2" style={{ gridTemplateColumns: "1fr 1fr" }}>
                                <label className="fi-btn fi-btn--secondary" style={tombolPilih(kode in bagian, "neu")}>
                                    <input type="checkbox" checked={kode in bagian} onChange={() => toggle(kode)} style={radio} />
                                    {label}
                                </label>
                                {kode in bagian && (pilihan.length === 1 ? <b className="self-center fi-tnum">{rupiah(total)}</b> :
                                    <input className="fi-input" aria-label={`Nominal ${label}`} placeholder="Rp" inputMode="numeric" value={bagian[kode] ?? ""}
                                        onChange={e => ubah({ bagian: { ...bagian, [kode]: e.target.value.replace(/\D/g, "").slice(0, 11) } })} />)}
                            </div>
                        ))}
                        {pilihan.length > 1 && <div role="status" className="fi-small fi-tnum">
                            {selisih === 0 ? "Jumlah sesuai dengan total nota." : `${selisih > 0 ? "Kurang" : "Lebih"} ${rupiah(Math.abs(selisih))}`}
                        </div>}
                        {pilihan.length > 1 && !selisih && pilihan.every(b => b.nominal > 0) && (
                            <div className="fi-small fi-tnum">
                                <b>Pembagian sesuai urutan nota</b>
                                {alokasiBayar(notaDipilih(t, nota), pilihan).map(n => (
                                    <p key={n.fakturId}>{n.nomor} · {n.rincian?.map(b =>
                                        [CARA_BAYAR.find(c => c.kode === b.cara)?.label, b.bank, rupiah(b.nominal)].filter(Boolean).join(" ")
                                    ).join(" + ")}</p>
                                ))}
                            </div>
                        )}
                        {"transfer" in bagian && <>
                            <FormField label="Bank tujuan transfer" required>
                                {a => <select {...a} className="fi-input" value={BANK_TRANSFER.includes(bank) ? bank : ""}
                                    onChange={e => ubah({ bank: e.target.value })}>
                                    {BANK_TRANSFER.map(x => <option key={x}>{x}</option>)}<option value="">Bank lain</option>
                                </select>}
                            </FormField>
                            {!BANK_TRANSFER.includes(bank) && <input className="fi-input" aria-label="Nama bank lain" value={bank} maxLength={40}
                                placeholder="Nama bank lain" onChange={e => ubah({ bank: e.target.value })} />}
                        </>}
                    </fieldset>
                    {"giro" in bagian && (
                        <div className="grid grid-cols-2 gap-3">
                            <FormField label="Nomor BG" required>
                                {(a) => <input {...a} className="fi-input" value={t.giroNomor} maxLength={40} onChange={(e) => ubah({ giroNomor: e.target.value })} />}
                            </FormField>
                            <FormField label="Jatuh tempo giro" required>
                                {(a) => <input {...a} type="date" className="fi-input" value={t.giroJatuhTempo} onChange={(e) => ubah({ giroJatuhTempo: e.target.value })} />}
                            </FormField>
                        </div>
                    )}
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
