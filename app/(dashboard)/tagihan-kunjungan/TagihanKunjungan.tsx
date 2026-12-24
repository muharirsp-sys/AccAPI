/*
 * Tujuan: Tagihan Kunjungan (owner 16 Nov 2026) — layar Incaso: "munculkan ke Incaso bahwa toko tersebut sudah dikunjungi, tapi tidak tertagih
 *   dan tidak order". Per tanggal: kunjungan yang mencatat hasil tagih nota belum lunas, saringan bawaan Tidak tertagih + tidak order, lalu
 *   Tidak tertagih / Tertagih / Semua. Tiap baris: salesman, toko, principal, jam kunjungan, hasil tagih (nominal / alasan + catatan), order,
 *   dan nota belum lunas toko SAAT INI (berkurang sesudah Incaso menginput pelunasan).
 * Caller: ./page.tsx.
 * Dependensi: GET /api/form-kontrol/tagihan, components/fiori/{core,interactive}, lib/form-kontrol/constants (labelAlasanTagih), lib/promo-ui
 *   (rupiah), lib/tampil (KOSONG, sebabHttp, waktuWita), lib/rekapan-nota/ui (tanggalPanjang).
 * Main Functions: TagihanKunjungan. Owner 11 Des 2026: bagian Form Tagihan (./FormTagihan) + Cocok Kasir (./CocokKasir); rincian bayar per nota.
 * Side Effects: HTTP baca saja.
 */
"use client";
import { instrumenTagih, type BagianBayar, type NotaDibayar } from "@/lib/form-kontrol/nota";

import { useCallback, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button, ListItem, MessageStrip, ResponsiveTable, StatusBadge, type Column, Nama } from "@/components/fiori/core";
import { FormField, useLoad, type Load } from "@/components/fiori/interactive";
import { labelAlasanTagih } from "@/lib/form-kontrol/constants";
import { CARA_BAYAR } from "@/lib/form-kontrol/nota";
import FormTagihan from "./FormTagihan";
import CocokKasir from "./CocokKasir";
import { rupiah } from "@/lib/promo-ui";
import { tanggalPanjang } from "@/lib/rekapan-nota/ui";
import { KOSONG, sebabHttp, tanggalWita, waktuWita } from "@/lib/tampil";
import { rentangWita } from "../form-kontrol/shared";

type Ringkas = { jumlah: number; nilai: number; tertagih: number; sisa: number; umurMaks: number; lewatTempo: number };
type Baris = {
    salesCode: string; salesName: string; custCode: string; custName: string; principle: string; status: string; noOrderReasonCode: string | null;
    checkinAt: string | null; checkoutAt: string | null; tagihStatus: "tertagih" | "tidak_tertagih"; tagihNominal: number | null;
    tagihAlasan: string | null; tagihCatatan: string | null; nota: Ringkas | null;
    /** Tagih per nota (owner 11 Des 2026); null = baris lama / tidak tertagih. */
    tagihNota: NotaDibayar[] | null; tagihCara: string | null; tagihFotoUrl: string | null;
    tagihGiroNomor: string | null; tagihGiroJatuhTempo: string | null;
    /** P0.4: instrumen bayar (null = baris lama) + referensi/BG yang juga dicatat di kunjungan lain (tanda untuk Incaso, tidak ditolak). */
    tagihPembayaran?: BagianBayar[] | null; buktiGanda?: string[];
};
type Bagian = "hasil" | "form" | "kasir";
type Saring = "tanpa_hasil" | "tidak" | "tertagih" | "semua";

const order = (b: Baris) => b.status === "ordered" || b.status === "active";
const COCOK: Record<Saring, (b: Baris) => boolean> = {
    tanpa_hasil: (b) => b.tagihStatus === "tidak_tertagih" && !order(b),
    tidak: (b) => b.tagihStatus === "tidak_tertagih",
    tertagih: (b) => b.tagihStatus === "tertagih",
    semua: () => true,
};

/** `tujuan` = tanggal dari tautan Penutupan Hari: langsung ke Form Tagihan, tempat nota dicatat kembali. */
export default function TagihanKunjungan({ hariIni, tujuan }: { hariIni: string; tujuan: string | null }) {
    const [tanggal, setTanggal] = useState(tujuan ?? hariIni);
    const [saring, setSaring] = useState<Saring>("tanpa_hasil");
    const [bagian, setBagian] = useState<Bagian>(tujuan ? "form" : "hasil");
    const loader = useCallback(async (): Promise<Load<Baris[]>> => {
        try {
            const r = await fetch(`/api/form-kontrol/tagihan?${new URLSearchParams({ tanggal })}`, { credentials: "include", cache: "no-store" });
            const d = await r.json().catch(() => null) as { ok?: boolean; rows?: Baris[]; error?: string } | null;
            if (r.ok && d?.ok && Array.isArray(d.rows)) return { status: "siap", data: d.rows };
            return { status: "galat", error: d?.error ?? `Data tagihan kunjungan gagal dimuat. ${sebabHttp(r.status)}` };
        } catch {
            return { status: "galat", error: `Data tagihan kunjungan gagal dimuat. ${sebabHttp(0)}` };
        }
    }, [tanggal]);
    const [load, muatUlang] = useLoad(loader);
    const rows = useMemo(() => load.data ?? [], [load.data]);
    const tampil = rows.filter(COCOK[saring]);
    const n = (s: Saring) => rows.filter(COCOK[s]).length;
    const totalTertagih = rows.reduce((s, b) => s + (b.tagihStatus === "tertagih" ? b.tagihNominal ?? 0 : 0), 0);

    const hasil = (b: Baris) => b.tagihStatus === "tertagih"
        ? <StatusBadge tone="pos">Tertagih {rupiah(b.tagihNominal ?? 0)}</StatusBadge>
        : <StatusBadge tone="neg" wrap>Tidak tertagih · {labelAlasanTagih(b.tagihAlasan)}</StatusBadge>;
    // Rincian bayar (owner 11 Des 2026; P0.4 per instrumen): instrumen (bank, referensi, BG, foto), nota + nominal, foto bukti, tanda bukti ganda.
    const bayar = (b: Baris) => b.tagihStatus !== "tertagih" || !b.tagihCara ? null : (
        <div className="fi-small grid gap-1">
            <ul aria-label="Cara bayar" style={{ listStyle: "none", padding: 0, margin: 0 }}>
                {instrumenTagih(b.tagihPembayaran, b.tagihNota).map((x, i) => (
                    <li key={x.id ?? i}>
                        {[CARA_BAYAR.find(c => c.kode === x.cara)?.label, x.bank, rupiah(x.nominal)].filter(Boolean).join(" ")}
                        {x.referensi ? ` · ref ${x.referensi}` : ""}
                        {x.cara === "giro" ? ` · BG ${x.giroNomor ?? b.tagihGiroNomor ?? ""}${(x.giroJatuhTempo ?? b.tagihGiroJatuhTempo) ? `, jatuh tempo ${tanggalWita(x.giroJatuhTempo ?? b.tagihGiroJatuhTempo)}` : ""}` : ""}
                        {x.fotoUrl && <> · <a href={x.fotoUrl} target="_blank" rel="noreferrer">Bukti</a></>}
                    </li>
                ))}
                {!instrumenTagih(b.tagihPembayaran, b.tagihNota).length && <li>{CARA_BAYAR.find((c) => c.kode === b.tagihCara)?.label || b.tagihCara}</li>}
            </ul>
            <span>{(b.tagihNota ?? []).map((x) => `${x.nomor} ${rupiah(Number(x.nominal))}`).join(", ")}
                {b.tagihFotoUrl && <> · <a href={b.tagihFotoUrl} target="_blank" rel="noreferrer">Foto bukti</a></>}</span>
            {(b.buktiGanda ?? []).map((g) => <StatusBadge key={g} tone="warn" wrap>Periksa: {g.replace(/ · (\d{4})-(\d\d)-(\d\d)(?=;|$)/g, " · $3/$2/$1")}</StatusBadge>)}
        </div>
    );
    const teksNota = (x: Ringkas | null) => !x ? KOSONG : x.jumlah === 0 ? "Lunas sekarang"
        : `${x.jumlah} nota · sisa ${rupiah(x.sisa)} · tertua ${x.umurMaks} hari${x.lewatTempo ? ` · ${x.lewatTempo} lewat tempo` : ""}`;
    const kolom: Column<Baris>[] = [
        { key: "toko", header: "Toko", cell: (b) => <><b><Nama tanpaKode>{b.custName}</Nama></b><div className="fi-small fi-subtle"><span className="fi-mono">{b.custCode}</span> · {b.principle}</div></> },
        { key: "sales", header: "Salesman", cell: (b) => <>{b.salesName}<div className="fi-small fi-subtle fi-mono">{b.salesCode}</div></> },
        { key: "jam", header: "Kunjungan", secondary: true, cell: (b) => b.checkinAt ? `${b.checkoutAt ? rentangWita(b.checkinAt, b.checkoutAt) : waktuWita(b.checkinAt)} WITA` : KOSONG },
        { key: "tagih", header: "Hasil tagih", cell: (b) => <>{hasil(b)}{bayar(b)}{b.tagihCatatan && <div className="fi-small">{b.tagihCatatan}</div>}</> },
        { key: "order", header: "Order", cell: (b) => order(b) ? <StatusBadge tone="pos">Order</StatusBadge> : <StatusBadge tone="neu">Tidak order</StatusBadge> },
        { key: "nota", header: "Nota belum lunas sekarang", secondary: true, cell: (b) => teksNota(b.nota) },
    ];

    return (
        <div className="fi-page">
            <header className="fi-page-head">
                <nav aria-label="Jejak halaman">
                    <ol className="fi-crumb"><li><span>Keuangan</span></li><li><span aria-current="page">Tagihan Kunjungan</span></li></ol>
                </nav>
                <div className="fi-page-bar">
                    <h1>Tagihan Kunjungan</h1>
                    <span className="fi-spacer" />
                    <Button icon={<RefreshCw className="fi-icon" aria-hidden />} busy={load.status === "memuat" && Boolean(load.data)} onClick={muatUlang}>Muat ulang</Button>
                </div>
                <p>
                    {bagian === "form" ? `Nota belum lunas yang dibawa tiap salesman pada ${tanggalPanjang(tanggal)}, disusun otomatis dari toko rute pagi itu.`
                        : bagian === "kasir" ? `Tertagih lapangan dibanding setoran Kasir pada ${tanggalPanjang(tanggal)}.`
                        : `Toko bernota belum lunas yang dikunjungi salesman pada ${tanggalPanjang(tanggal)}. Kolom nota menunjukkan sisa saat ini.`}
                </p>
            </header>
            <div className="grid gap-3">
                <div className="flex flex-wrap items-end gap-3">
                    <FormField label="Tanggal kunjungan">
                        {(a) => <input {...a} type="date" className="fi-input" value={tanggal} max={hariIni} onChange={(e) => e.target.value && setTanggal(e.target.value)} />}
                    </FormField>
                    <div className="fi-segs" role="group" aria-label="Bagian tagihan" style={{ flexWrap: "nowrap", overflowX: "auto", maxWidth: "100%" }}>
                        {([["hasil", "Hasil kunjungan"], ["form", "Form Tagihan"], ["kasir", "Cocok Kasir"]] as const).map(([k, label]) => (
                            <button key={k} type="button" aria-pressed={bagian === k} onClick={() => setBagian(k)} style={{ flex: "none", whiteSpace: "nowrap" }}>{label}</button>
                        ))}
                    </div>
                    {bagian === "hasil" && rows.length > 0 && (
                        <p className="fi-small" role="status">
                            {rows.length} kunjungan bernota · {n("tertagih")} tertagih {rupiah(totalTertagih)} · {n("tidak")} tidak tertagih
                        </p>
                    )}
                </div>
                {bagian === "form" && <FormTagihan tanggal={tanggal} />}
                {bagian === "kasir" && <CocokKasir tanggal={tanggal} />}
                {bagian === "hasil" && <>
                <div className="fi-segs" role="group" aria-label="Saring kunjungan" style={{ justifySelf: "start", flexWrap: "nowrap", overflowX: "auto", maxWidth: "100%" }}>
                    {([["tanpa_hasil", "Tidak tertagih & tidak order"], ["tidak", "Tidak tertagih"], ["tertagih", "Tertagih"], ["semua", "Semua"]] as const).map(([k, label]) => (
                        <button key={k} type="button" aria-pressed={saring === k} onClick={() => setSaring(k)} style={{ flex: "none", whiteSpace: "nowrap" }}>
                            {label}<span className="fi-count">{n(k)}</span>
                        </button>
                    ))}
                </div>
                {load.status === "galat" && load.data && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
                <ResponsiveTable<Baris> title="Kunjungan" count={tampil.length} columns={kolom} rows={tampil}
                    rowKey={(b) => `${b.salesCode}|${b.custCode}|${b.principle}`}
                    status={load.status === "memuat" && !load.data ? "memuat" : load.status === "galat" && !load.data ? "galat" : "siap"}
                    error={load.error} onRetry={muatUlang}
                    mobileItem={(b) => (
                        <ListItem nama={b.custName} title={b.custCode} badge={hasil(b)}
                            meta={<>
                                {b.salesName} · {b.principle} · {order(b) ? "Order" : "Tidak order"}{b.checkinAt ? ` · ${waktuWita(b.checkinAt)} WITA` : ""}
                                <br />{teksNota(b.nota)}{bayar(b)}{b.tagihCatatan && <><br />Catatan: {b.tagihCatatan}</>}
                            </>} />
                    )}
                    empty={rows.length === 0
                        ? { title: "Belum ada kunjungan bernota", message: `Belum ada salesman yang mencatat hasil tagih pada ${tanggalPanjang(tanggal)}.` }
                        : { title: "Tidak ada yang cocok", message: "Pilih saringan lain di atas.", action: <Button onClick={() => setSaring("semua")}>Tampilkan semua</Button> }} />
                </>}
            </div>
        </div>
    );
}
