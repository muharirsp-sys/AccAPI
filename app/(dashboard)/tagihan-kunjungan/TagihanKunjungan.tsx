/*
 * Tujuan: Tagihan Kunjungan (owner 16 Nov 2026) — layar Incaso: "munculkan ke Incaso bahwa toko tersebut sudah dikunjungi, tapi tidak tertagih
 *   dan tidak order". Per tanggal: kunjungan yang mencatat hasil tagih nota belum lunas, saringan bawaan Tidak tertagih + tidak order, lalu
 *   Tidak tertagih / Tertagih / Semua. Tiap baris: salesman, toko, principal, jam kunjungan, hasil tagih (nominal / alasan + catatan), order,
 *   dan nota belum lunas toko SAAT INI (berkurang sesudah Incaso menginput pelunasan).
 * Caller: ./page.tsx.
 * Dependensi: GET /api/form-kontrol/tagihan, components/fiori/{core,interactive}, lib/form-kontrol/constants (labelAlasanTagih), lib/promo-ui
 *   (rupiah), lib/tampil (KOSONG, sebabHttp, waktuWita), lib/rekapan-nota/ui (tanggalPanjang).
 * Main Functions: TagihanKunjungan. Owner 11 Des 2026: bagian Form Tagihan (./FormTagihan) + Cocok Kasir (./CocokKasir); rincian bayar per nota.
 * Owner 26 Des 2026: tiap Incaso memegang sales yang berbeda. Pilihan "Incaso" menyaring Hasil kunjungan dan Form Tagihan (./PembagianIncaso mengaturnya) dan diingat
 *   di perangkat. Cocok Kasir tetap semua sales: setoran dihitung per orang, bukan per Incaso.
 * Owner 30 Des 2026: akun yang dikaitkan ke satu Incaso (`batas` dari server) hanya menerima bagiannya: tanpa pilihan Incaso dan tanpa Pembagian Incaso.
 * Owner 30 Des 2026: Form Tagihan disiapkan dan dicetak H-1, jadi di bagian itu tanggal bisa dipilih sampai `batasForm`; bagian lain tetap sampai hari ini.
 * Side Effects: HTTP baca saja; localStorage pilihan Incaso.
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
import PembagianIncaso from "./PembagianIncaso";
import { cocokPilihan, pencariIncaso, type AkunIncaso, type Bagian as BagianIncaso, type PilihanIncaso } from "@/lib/form-kontrol/incaso";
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
type Bagian = "hasil" | "form" | "kasir" | "incaso";
type Pembagian = { bagian: BagianIncaso[]; bolehUbah: boolean; batas: string | null; akun?: AkunIncaso[] };
type Saring = "tanpa_hasil" | "tidak" | "tertagih" | "semua";

const KUNCI_INCASO = "accapi-tagihan-incaso";
const bacaPilihan = (): PilihanIncaso => { try { return window.localStorage.getItem(KUNCI_INCASO); } catch { return null; } };
const simpanPilihan = (v: PilihanIncaso) => { try { if (v === null) window.localStorage.removeItem(KUNCI_INCASO); else window.localStorage.setItem(KUNCI_INCASO, v); } catch { /* mode privat: pilihan hanya untuk kali ini */ } };
const loaderPembagian = async (): Promise<Load<Pembagian>> => {
    try {
        const r = await fetch("/api/form-kontrol/tagihan/incaso", { credentials: "include", cache: "no-store" });
        const d = await r.json().catch(() => null) as (Pembagian & { ok?: boolean; error?: string }) | null;
        if (r.ok && d?.ok && Array.isArray(d.bagian)) return { status: "siap", data: { bagian: d.bagian, bolehUbah: d.bolehUbah === true, batas: d.batas ?? null, akun: d.akun } };
        return { status: "galat", error: d?.error ?? `Pembagian Incaso gagal dimuat. ${sebabHttp(r.status)}` };
    } catch {
        return { status: "galat", error: `Pembagian Incaso gagal dimuat. ${sebabHttp(0)}` };
    }
};

const order = (b: Baris) => b.status === "ordered" || b.status === "active";
const COCOK: Record<Saring, (b: Baris) => boolean> = {
    tanpa_hasil: (b) => b.tagihStatus === "tidak_tertagih" && !order(b),
    tidak: (b) => b.tagihStatus === "tidak_tertagih",
    tertagih: (b) => b.tagihStatus === "tertagih",
    semua: () => true,
};

/** `tujuan` = tanggal dari tautan Penutupan Hari: langsung ke Form Tagihan, tempat nota dicatat kembali. */
export default function TagihanKunjungan({ hariIni, batasForm, tujuan }: { hariIni: string; batasForm: string; tujuan: string | null }) {
    const [tanggal, setTanggal] = useState(tujuan ?? hariIni);
    const [saring, setSaring] = useState<Saring>("tanpa_hasil");
    const [bagian, setBagian] = useState<Bagian>(tujuan ? "form" : "hasil");
    // Sekali dibuka, Pembagian Incaso tetap terpasang (disembunyikan): isian yang belum disimpan tidak hilang saat pindah bagian.
    const [bagiDibuka, setBagiDibuka] = useState(false);
    const buka = (k: Bagian) => { setBagian(k); if (k !== "form" && tanggal > hariIni) setTanggal(hariIni); if (k === "incaso") setBagiDibuka(true); };
    const mendatang = tanggal > hariIni;
    const loader = useCallback(async (): Promise<Load<Baris[]>> => {
        if (mendatang) return { status: "siap", data: [] }; // belum ada kunjungan
        try {
            const r = await fetch(`/api/form-kontrol/tagihan?${new URLSearchParams({ tanggal })}`, { credentials: "include", cache: "no-store" });
            const d = await r.json().catch(() => null) as { ok?: boolean; rows?: Baris[]; error?: string } | null;
            if (r.ok && d?.ok && Array.isArray(d.rows)) return { status: "siap", data: d.rows };
            return { status: "galat", error: d?.error ?? `Data tagihan kunjungan gagal dimuat. ${sebabHttp(r.status)}` };
        } catch {
            return { status: "galat", error: `Data tagihan kunjungan gagal dimuat. ${sebabHttp(0)}` };
        }
    }, [tanggal, mendatang]);
    const [load, muatUlang] = useLoad(loader);
    const [bagi, muatBagi] = useLoad(loaderPembagian);
    const [putaran, setPutaran] = useState(0); // Muat ulang halaman juga memuat ulang Form Tagihan: penyaringannya di server
    const [pilihan, setPilihan] = useState<PilihanIncaso | undefined>(undefined);
    const cari = useMemo(() => pencariIncaso(bagi.data?.bagian ?? []), [bagi.data]);
    const namaIncaso = useMemo(() => [...new Set((bagi.data?.bagian ?? []).flatMap((b) => b.incaso ?? []))].sort((a, b) => a.localeCompare(b, "id", { numeric: true })), [bagi.data]);
    const belumDibagi = (bagi.data?.bagian ?? []).filter((b) => b.jenis === "sales" && !b.incaso);
    // Pilihan tersimpan dibaca sesudah data tiba (di peramban). Nama yang sudah tidak ada = semua, supaya layar tidak diam-diam kosong.
    const batas = bagi.data?.batas ?? null;
    const mau = pilihan !== undefined ? pilihan : bagi.data ? bacaPilihan() : null;
    const pilih: PilihanIncaso = batas ?? (mau !== null && (mau === "" ? namaIncaso.length > 0 : namaIncaso.includes(mau)) ? mau : null);
    // Selama pembagiannya belum terbaca, daftar ditahan: tombol "Tandai semua kembali" tidak boleh sempat mengenai nota Incaso lain.
    const tungguBagi = !bagi.data && bagi.status === "memuat";
    const rows = useMemo(() => (load.data ?? []).filter((b) => cocokPilihan(pilih, cari(b.custCode, b.salesCode))), [load.data, pilih, cari]);
    const n0 = (jenis: BagianIncaso["jenis"]) => (bagi.data?.bagian ?? []).filter((b) => b.jenis === jenis).length;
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
                <nav aria-label="Lokasi halaman">
                    <ol className="fi-crumb"><li><span>Keuangan</span></li><li><span aria-current="page">Tagihan Kunjungan</span></li></ol>
                </nav>
                <div className="fi-page-bar">
                    <h1>Tagihan Kunjungan</h1>
                    <span className="fi-spacer" />
                    <Button icon={<RefreshCw className="fi-icon" aria-hidden />} busy={load.status === "memuat" && Boolean(load.data)} onClick={() => { muatUlang(); muatBagi(); setPutaran((n) => n + 1); }}>Muat ulang</Button>
                </div>
                <p>
                    {bagian === "form" ? `Nota belum lunas yang dibawa tiap salesman pada ${tanggalPanjang(tanggal)}, ${mendatang ? "disiapkan dari toko rute hari itu" : "disusun otomatis dari toko rute hari itu"}.`
                        : bagian === "kasir" ? `Tertagih lapangan dibanding setoran Kasir pada ${tanggalPanjang(tanggal)}.`
                        : bagian === "incaso" ? "Sales dan toko yang dipegang tiap Incaso. Form Tagihan dan Hasil kunjungan mengikutinya."
                        : `Toko bernota belum lunas yang dikunjungi salesman pada ${tanggalPanjang(tanggal)}. Kolom nota menunjukkan sisa saat ini.`}
                </p>
            </header>
            <div className="grid grid-cols-1 gap-3">
                <div className="flex flex-wrap items-end gap-3">
                    {bagian !== "incaso" && <FormField label="Tanggal kunjungan">
                        {(a) => <input {...a} type="date" className="fi-input" value={tanggal} max={bagian === "form" ? batasForm : hariIni} onChange={(e) => e.target.value && setTanggal(e.target.value)} />}
                    </FormField>}
                    {batas === null && (bagian === "hasil" || bagian === "form") && namaIncaso.length > 0 && <FormField label="Incaso">
                        {(a) => <select {...a} className="fi-input" value={pilih === null ? "semua" : `i:${pilih}`} onChange={(e) => { const v = e.target.value === "semua" ? null : e.target.value.slice(2); setPilihan(v); simpanPilihan(v); }}>
                            <option value="semua">Semua Incaso</option>
                            {namaIncaso.map((n) => <option key={n} value={`i:${n}`}>{n}</option>)}
                            <option value="i:">Belum dibagi</option>
                        </select>}
                    </FormField>}
                    <div className="fi-segs" role="group" aria-label="Bagian tagihan">
                        {([["hasil", "Hasil kunjungan"], ["form", "Form Tagihan"], ["kasir", "Cocok Kasir"], ["incaso", "Pembagian Incaso"]] as const).filter(([k]) => k !== "incaso" || batas === null).map(([k, label]) => (
                            <button key={k} type="button" aria-pressed={bagian === k} onClick={() => buka(k)} style={{ flex: "none", whiteSpace: "nowrap" }}>{label}</button>
                        ))}
                    </div>
                    {bagian === "hasil" && rows.length > 0 && (
                        <p className="fi-small" role="status">
                            {rows.length} kunjungan bernota · {n("tertagih")} tertagih {rupiah(totalTertagih)} · {n("tidak")} tidak tertagih
                        </p>
                    )}
                </div>
                {bagi.status === "galat" && <MessageStrip tone="neg" title="Pembagian Incaso gagal dimuat.">{bagi.error} {bagi.data ? "Yang dipakai pembagian sebelumnya." : "Untuk sementara daftar tampil tanpa pilihan Incaso."} <Button variant="tertiary" onClick={muatBagi}>Coba lagi</Button></MessageStrip>}
                {batas !== null && (bagi.data?.bagian.length
                    ? <p className="fi-small fi-subtle">Hanya bagian {batas} yang tampil: {[[n0("sales"), "sales"], [n0("toko"), "toko khusus"]].filter(([x]) => x).map(([x, l]) => `${x} ${l}`).join(" dan ")}.</p>
                    : <MessageStrip tone="warn" title={`Belum ada sales yang dibagi ke ${batas}.`}>Minta Admin mengisi Pembagian Incaso.</MessageStrip>)}
                {(bagian === "hasil" || bagian === "form") && namaIncaso.length > 0 && belumDibagi.length > 0 && pilih === null && <MessageStrip tone="warn" title={`${belumDibagi.length} sales belum dibagi ke Incaso.`}>
                    {belumDibagi.slice(0, 5).map((b) => b.nama).join(", ")}{belumDibagi.length > 5 ? `, dan ${belumDibagi.length - 5} lagi` : ""}. <Button variant="tertiary" onClick={() => buka("incaso")}>Buka Pembagian Incaso</Button></MessageStrip>}
                {bagiDibuka && bagi.data && <div hidden={bagian !== "incaso"}><PembagianIncaso bagian={bagi.data.bagian} nama={namaIncaso} bolehUbah={bagi.data.bolehUbah} akun={bagi.data.akun} muatUlang={muatBagi} /></div>}
                {bagian !== "kasir" && tungguBagi && <p className="fi-small fi-subtle" role="status">Memuat pembagian Incaso…</p>}
                {bagian === "form" && !tungguBagi && <FormTagihan key={`${tanggal}|${batas === null ? "" : putaran}`} tanggal={tanggal} pilih={pilih} cari={cari} pembagianTerbaca={!!bagi.data} />}
                {bagian === "kasir" && <CocokKasir tanggal={tanggal} />}
                {bagian === "hasil" && <>
                <div className="fi-segs" role="group" aria-label="Filter kunjungan" style={{ justifySelf: "start", flexWrap: "nowrap", overflowX: "auto", maxWidth: "100%" }}>
                    {([["tanpa_hasil", "Tidak tertagih & tidak order"], ["tidak", "Tidak tertagih"], ["tertagih", "Tertagih"], ["semua", "Semua"]] as const).map(([k, label]) => (
                        <button key={k} type="button" aria-pressed={saring === k} onClick={() => setSaring(k)} style={{ flex: "none", whiteSpace: "nowrap" }}>
                            {label}<span className="fi-count">{n(k)}</span>
                        </button>
                    ))}
                </div>
                {load.status === "galat" && load.data && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
                <ResponsiveTable<Baris> title="Kunjungan" count={tampil.length} columns={kolom} rows={tampil}
                    rowKey={(b) => `${b.salesCode}|${b.custCode}|${b.principle}`}
                    status={tungguBagi || (load.status === "memuat" && !load.data) ? "memuat" : load.status === "galat" && !load.data ? "galat" : "siap"}
                    error={load.error} onRetry={muatUlang}
                    mobileItem={(b) => (
                        <ListItem nama={b.custName} title={b.custCode} badge={hasil(b)}
                            meta={<>
                                {b.salesName} · {b.principle} · {order(b) ? "Order" : "Tidak order"}{b.checkinAt ? ` · ${waktuWita(b.checkinAt)} WITA` : ""}
                                <br />{teksNota(b.nota)}{bayar(b)}{b.tagihCatatan && <><br />Catatan: {b.tagihCatatan}</>}
                            </>} />
                    )}
                    empty={rows.length === 0 && pilih !== null && (load.data?.length ?? 0) > 0
                        ? { title: "Belum ada kunjungan bernota untuk Incaso ini", message: "Pilih Semua Incaso untuk melihat kunjungan sales lain." }
                        : rows.length === 0
                        ? { title: "Belum ada kunjungan bernota", message: `Belum ada salesman yang mencatat hasil tagih pada ${tanggalPanjang(tanggal)}.` }
                        : { title: "Tidak ada yang cocok", message: "Pilih filter lain di atas.", action: <Button onClick={() => setSaring("semua")}>Tampilkan semua</Button> }} />
                </>}
            </div>
        </div>
    );
}
