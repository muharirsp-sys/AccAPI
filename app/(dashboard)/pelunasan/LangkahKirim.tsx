/*
 * Tujuan: Langkah 4 Tinjau dan 5 Hasil wizard Pelunasan (Fiori S6e-2b, it02 #17–19). Tinjau: KPI Dibaca / Siap kirim / Potensi ganda /
 *   Retur manual / Dilewati, izin baris ganda/mirip (hanya Finance, dialog alasan ≥ 15, tercatat per baris di server saat kunci), dialog
 *   Kirim (database, jenis, baris & paket, nilai, ditahan, retur manual), kunci tulis saat sesi/database tidak cocok; galat lock dipetakan
 *   menurut `GalatKirim.code`. Hasil: per baris (dengan paket) Terposting / Gagal / Tidak pasti / Ditahan / Dilewati, Excel atas permintaan,
 *   Selesaikan (./Selesaikan: pencarian server dulu, lalu keputusan tercatat) memperbarui baris. Laporan (pemilik 30 Nov 2026): Hasil
 *   mencocokkan berkas dengan Accurate (sisa tiap faktur dibaca ULANG — rekonsiliasi): Cocok vs Belum selesai beralasan, plus Tanggal tidak
 *   sesuai (diinput sales/admin bertanggal lain; juga di Tinjau); semuanya ikut sheet Excel laporan. Kirim: paket 20 (pasangan ayat silang
 *   utuh), menunggu menit sibuk :00/:15/:30/:45 lewat, paket tanpa jawaban server diulang dengan lock yang sama ±5 menit.
 * Caller: Pelunasan.tsx.
 * Dependensi: lib/pelunasan/kirim (orkestrasi lock → paket → laporan → complete, S6e-2a), lib/pelunasan/cari-faktur (bacaSisaFaktur),
 *   lib/pelunasan/pratinjau-ganda (petunjuk riwayat), lib/pelunasan-wizard, ./bersama, ./Selesaikan, components/fiori, lib/tampil (KOSONG).
 *   Kontrak: docs/handover/S6e2-KONTRAK-API.md.
 * Main Functions: LangkahTinjau, LangkahHasil.
 * Side Effects: Kirim = TULIS sales-receipt ke Accurate lewat /api/proxy (zona AGENTS §3); Hasil = GET sales-invoice (rekonsiliasi);
 *   Selesaikan (lihat ./Selesaikan); unduh Excel.
 */
"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, Download, ExternalLink, RefreshCw, Search, Send, ShieldCheck, ShieldOff } from "lucide-react";
import { Button, FooterToolbar, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge, type Column } from "@/components/fiori/core";
import { ConfirmDialog, useUnsavedGuard, type Load } from "@/components/fiori/interactive";
import { accurateFetch } from "@/lib/apiFetcher";
import { GalatKirim, JEDA_ULANG_MS, bagiPaket, kirimPelunasan, type BarisHasil } from "@/lib/pelunasan/kirim";
import { bacaFakturSekaligus, bacaSisaFaktur, type FakturAccurate } from "@/lib/pelunasan/cari-faktur";
import { pratinjauRiwayatAccurate, type DuplicateReviewEntry } from "@/lib/pelunasan/pratinjau-ganda";
import { bacaRiwayatFaktur, uraikanRiwayat } from "@/lib/pelunasan/riwayat-faktur";
import type { Bebas } from "@/lib/pelunasan/sel";
import { buildSalesReceiptIdempotencyPayload } from "@/lib/sales-receipt-fingerprint";
import { memuatPlaceholderAkun } from "@/lib/sales-receipt-upload";
import { rupiah } from "@/lib/promo-ui";
import {
    KODE_DISELESAIKAN, LABEL_ALASAN, LABEL_DILEWATI, LABEL_HASIL, barisLaporanHasil, barisLaporanTakTerkirim, butuhTakeover, daftarBelumSelesai, daftarTanggalBeda,
    excelBelumSelesai, excelRekonsiliasi, excelTanggalBeda, fakturDari, rekonsiliasi, hitungHasil, nilaiUang, nomorTerposting, paketDari, rencanaKirim, ringkasKelompok, terapkanHasilUnggah,
    terapkanPenyelesaian, type BarisBelum, type BarisKelompok, type BarisRekon, type BarisTanggal, type BarisUnggah, type Penyelesaian,
} from "@/lib/pelunasan-wizard";
import type { ReturIkutAccurate, TanggalBeda } from "@/lib/pelunasan/alokasi";
import { waktuWita } from "@/app/(dashboard)/principal-order/bersama";
import { ALASAN, bacaSesi, namaDatabase, postJson, tanggalTampil, unduhExcel, type Sesi } from "./bersama";
import { SelesaikanDialog } from "./Selesaikan";
import { KOSONG } from "@/lib/tampil";

export type Tinjauan = {
    payload: Bebas[]; manualRows: Bebas[]; review: DuplicateReviewEntry[]; peringatan: string[];
    dibaca: number; dilewati: Array<{ row: number; reason: string; invoiceNo?: string; detail?: string }>;
    /** Baris yang sudah diinput sales/admin dengan tanggal pelunasan Accurate ≠ tanggal berkas (laporan saja). */
    tanggalBeda: TanggalBeda[];
    /** Retur yang dilunasi sesuai Accurate (kekurangan tetap sisa faktur): rekonsiliasi akhir menghitungnya sebagai sisa yang wajar. */
    returIkutAccurate: ReturIkutAccurate[];
    /** Akun Selisih Pembulatan dari langkah Akun: tempat pecahan lebih bayar dirapikan saat kirim (kirim.rapikanLebihBayar). */
    akunSelisih: string;
    /** Sisa piutang Accurate per No. Nota saat pratinjau: kirim menahan faktur yang sisanya berubah sejak itu (kirim.sisaBerubah). */
    sisaAwal: Map<string, number>;
    /** Database yang dipakai pratinjau = database yang ditampilkan di dialog dan dikirim sebagai expectedDatabaseId. */
    databaseId: string; databaseAlias: string | null; tanggal: string; namaBerkas: string;
    /** Penanda pratinjau (Date.now()): pratinjau ulang = pilihan izin lama dibuang. */
    dibuat: number;
    /** Jejak unggahan untuk Hermes (tabel pelunasan_unggah): id + ringkasan per baris berkas. */
    jejak: { id: string; baris: BarisUnggah[] };
};
export type Hasil = { rows: BarisHasil[]; kirim: Bebas[]; ditahan: DuplicateReviewEntry[]; selesai: string; paket: number; terputus?: boolean };
type Izin = { kirim: boolean; izinkan: boolean; selesaikan: boolean };

// 28 Nov 2026: paket 100 pelunasan butuh > 30 dtk di Accurate (batas lib/accurate-forward.ts) → 200 baris "Tidak pasti" padahal tersimpan
// semua; paket 32–48 selalu terjawab. 30 Nov 2026 (pemilik: "tidak apa lama, yang penting lengkap"): paket 40 dokumen NKA (ratusan RJN)
// pun timeout pukul 10.30 → 20, lebih banyak kiriman tetapi masing-masing jauh di bawah 30 dtk.
const UKURAN_PAKET = 20;
/** Jeda sebelum membaca ulang faktur yang gagal dibaca saat pencocokan akhir (biasanya Accurate sibuk sesaat). */
const JEDA_BACA_ULANG_MS = [20_000, 40_000, 60_000];

/**
 * ponytail: penyegaran kasir (cron :00/:15/:30/:45, ±45–70 dtk) memakai token Accurate yang sama dan membuat Accurate lambat (bukti 28 Nov,
 * dan kiriman 30 Nov 10.30 yang timeout). Paket ditahan sampai menit ke-2 sesudahnya; jam peramban dianggap benar (menit WITA = menit UTC).
 */
async function tungguSepi(lapor: (detik: number) => void) {
    const kini = new Date();
    const m = kini.getUTCMinutes() % 15;
    if (m >= 2) return;
    const ms = ((2 - m) * 60 - kini.getUTCSeconds()) * 1000;
    lapor(Math.ceil(ms / 1000));
    await new Promise((r) => setTimeout(r, ms));
}
/** Kode penolakan proxy yang berarti sesi/izin/database bermasalah: sesi dibaca ulang setelah kirim. */
const KODE_SESI = new Set(["database_changed", "ACCURATE_SESSION_INCOMPLETE", "DATABASE_REQUIRED", "PERMISSION_REQUIRED"]);
const PESAN_TERPUTUS = "Kiriman terputus tanpa hasil per baris dari aplikasi, jadi hasilnya belum pasti. Jangan unggah ulang; Finance mencocokkan di Accurate lalu menyelesaikannya.";

const outlet = (row: Bebas) => String(row.customerNo ?? "");
const faktur = (row: Bebas) => { const f = fakturDari(row); return f.length > 1 ? `${f[0]} +${f.length - 1}` : f[0] ?? KOSONG; };
const METODE: Record<string, string> = { CASH_OTHER: "Tunai", BANK_TRANSFER: "Transfer", BANK_CHEQUE: "BG", OTHERS: "Retur/potongan" };
const metode = (row: Bebas) => `${METODE[String(row.paymentMethod)] ?? String(row.paymentMethod ?? "")}${row.bankNo ? ` · ${row.bankNo}` : ""}`;

/**
 * GalatKirim (lock gagal, kontrak §7) → kalimat + akibat, MENURUT `code` (teks server tidak dicocokkan). Semua `sent:false`. Jawaban lock yang
 * tidak pasti (putus, ≥ 502, lock tak terbit) = penguncian MUNGKIN tercatat → pratinjau usang (Kirim terkunci sampai diulang).
 */
function galatKunci(e: GalatKirim): { pesan: string; sesi?: boolean; basi?: string } {
    const ragu = "Server tidak memberi jawaban yang pasti saat mengunci baris, jadi hasilnya belum pasti: kunci mungkin sudah tercatat.";
    switch (e.code) {
        case "PERMISSION_REQUIRED": return { pesan: ALASAN.kirim };
        case "OVERRIDE_PERMISSION_REQUIRED": return { pesan: `${ALASAN.izinkan} Batalkan izin baris ganda atau minta Finance yang mengirim.` };
        case "OVERRIDE_REASON_REQUIRED": return { pesan: "Alasan izin Finance minimal 15 karakter; batalkan izin lalu izinkan lagi dengan alasan." };
        case "PLACEHOLDER_AKUN": return { pesan: "Akun potongan belum lengkap; kembali ke langkah Akun dan isi akunnya." };
        case "DATABASE_REQUIRED": return { pesan: "Database Accurate pratinjau tidak terbaca; tekan Periksa ulang sesi.", sesi: true };
        case "ACCURATE_SESSION_INCOMPLETE": return { pesan: "Sesi Accurate belum lengkap; masuk lagi dan buka database di halaman Sesi Accurate.", sesi: true };
        case "database_changed": return { pesan: "Database Accurate sesi Anda berubah sejak pratinjau; buka lagi database pratinjau atau ulangi pratinjau.", sesi: true };
        case "KEY_IDENTITY_MISMATCH": return { pesan: "Kunci baris tidak cocok dengan pelanggan dan tanggalnya (galat aplikasi); ulangi pratinjau, bila berulang laporkan ke IT." };
        case "BLOCKED_KEYS": return { pesan: "Status ganda berubah sejak pratinjau.", basi: "Status ganda berubah sejak pratinjau; ulangi pratinjau." };
        case "NETWORK": case "LOCK_NOT_ISSUED": return { pesan: ragu, sesi: true, basi: `${ragu} Ulangi pratinjau sebelum mengirim.` };
        default:
            return e.status === 0 || e.status >= 502
                ? { pesan: ragu, sesi: true, basi: `${ragu} Ulangi pratinjau sebelum mengirim.` }
                : { pesan: e.status === 401 ? "Sesi login berakhir; masuk ulang lalu ulangi pratinjau." : e.message || "Kunci baris ditolak server." };
    }
}

/** Laporan "Tanggal tidak sesuai" (Tinjau + Hasil): sudah diinput sales/admin, tanggal pelunasan di Accurate ≠ tanggal berkas. */
function TabelTanggal({ rows }: { rows: BarisTanggal[] }) {
    const kolom: Column<BarisTanggal>[] = [
        { key: "faktur", header: "Faktur / outlet", cell: (r) => <><b className="fi-mono">{r.faktur}</b><span className="fi-codes">{r.outlet} · baris {r.baris}</span></> },
        { key: "seharusnya", header: "Seharusnya", cell: (r) => <span className="fi-tnum">{r.seharusnya}</span> },
        { key: "accurate", header: "Di Accurate", cell: (r) => <StatusBadge tone="warn">{r.diAccurate}</StatusBadge> },
        { key: "nilai", header: "Nilai berkas", align: "end", secondary: true, cell: (r) => <span className="fi-tnum">{rupiah(r.nilai)}</span> },
        { key: "ket", header: "Keterangan", secondary: true, cell: (r) => <span className="fi-small">{r.keterangan}</span> },
    ];
    return <ResponsiveTable<BarisTanggal> title="Tanggal tidak sesuai" count={rows.length} columns={kolom} rows={rows} rowKey={(r) => String(r.baris)}
        empty={{ title: "Semua tanggal sesuai", message: "Pelunasan yang diinput sales/admin bertanggal sama dengan berkas." }}
        mobileItem={(r) => <ListItem doc={r.faktur} amount={rupiah(r.nilai)} title={`${r.outlet} · baris ${r.baris}`} meta={`Seharusnya ${r.seharusnya} · di Accurate ${r.diAccurate}`} />} />;
}

/** Laporan "Belum selesai" (Hasil): baris berkas yang belum tercatat di Accurate sesudah Kirim (rekonsiliasi; cadangan = status kiriman). */
type BarisSisa = BarisBelum & Partial<Pick<BarisRekon, "sisaAccurate" | "seharusnya">>;
function TabelBelum({ rows }: { rows: BarisSisa[] }) {
    const kolom: Column<BarisSisa>[] = [
        { key: "faktur", header: "Faktur / outlet", cell: (r) => <><b className="fi-mono">{r.faktur || KOSONG}</b><span className="fi-codes">{r.outlet || KOSONG} · baris {r.baris}</span></> },
        { key: "status", header: "Status", cell: (r) => <StatusBadge tone="warn">{r.status}</StatusBadge> },
        { key: "sisa", header: "Sisa Accurate / seharusnya", align: "end", secondary: true, cell: (r) => (r.sisaAccurate == null
            ? KOSONG : <span className="fi-tnum">{rupiah(r.sisaAccurate)}{r.seharusnya != null && <span className="fi-codes">{rupiah(r.seharusnya)}</span>}</span>) },
        { key: "nilai", header: "Nilai berkas", align: "end", secondary: true, cell: (r) => <span className="fi-tnum">{rupiah(r.nilai)}</span> },
        { key: "ket", header: "Keterangan", secondary: true, cell: (r) => <span className="fi-small">{r.keterangan}</span> },
    ];
    return <ResponsiveTable<BarisSisa> title="Belum selesai" count={rows.length} columns={kolom} rows={rows} rowKey={(r) => String(r.baris)}
        empty={{ title: "Semua baris selesai", message: "Sisa piutang setiap faktur di Accurate sudah sesuai berkas." }}
        mobileItem={(r) => <ListItem doc={r.faktur || KOSONG} amount={rupiah(r.nilai)} title={`${r.outlet || KOSONG} · baris ${r.baris}`} meta={r.keterangan}
            badge={<StatusBadge tone="warn">{r.status}</StatusBadge>} />} />;
}

/**
 * Sisa piutang TERKINI faktur paket, dibaca tepat sebelum paket (kirim: perapian pecahan + tahan bila sisa berubah sejak Tinjau), satu
 * panggilan per ≤ 100 faktur. Faktur yang gagal dibaca = tidak ada di peta (dokumennya dikirim apa adanya), bukan menghentikan kiriman.
 */
async function bacaSisaTerkini(faktur: string[]) {
    const { ketemu } = await bacaFakturSekaligus(faktur, accurateFetch, "number,primeOwing");
    return new Map([...ketemu].filter(([, x]) => x.primeOwing != null && Number.isFinite(Number(x.primeOwing))).map(([f, x]) => [f, Number(x.primeOwing)] as [string, number]));
}

/** Halaman Sesi Accurate (S7-sesi) terbuka bagi pemegang pelunasan.kirim — gerbang halaman ini. */
function SesiLink() {
    return <a href="/sesi-accurate?returnTo=/pelunasan" target="_blank" rel="noopener">Masuk ke Accurate di halaman Sesi Accurate <ExternalLink className="fi-icon" aria-hidden style={{ display: "inline", verticalAlign: "-3px" }} /></a>;
}

// ── Langkah 4 · Tinjau ──────────────────────────────────────────────────────────────────────────────────

export function LangkahTinjau({ tinjauan: t, sesi, muatSesi, izin, menyiapkan, galatSiap, onUlangi, onKembali, onHasil }: {
    tinjauan: Tinjauan; sesi: Load<Sesi>; muatSesi: () => void; izin: Izin;
    menyiapkan: string | null; galatSiap: string | null; onUlangi: () => void; onKembali: () => void; onHasil: (h: Hasil) => void;
}) {
    const [diizinkan, setDiizinkan] = useState<Set<string>>(new Set());
    const [alasanIzin, setAlasanIzin] = useState("");
    const [pilih, setPilih] = useState<Set<string>>(new Set());
    const [dialog, setDialog] = useState<"izinkan" | "kirim" | null>(null);
    /** Pemilik 30 Nov 2026: "kasih pemberitahuan proses berapa persen" — persen = baris yang sudah lewat dari seluruh baris kirim. */
    const [progres, setProgres] = useState<{ teks: string; persen: number } | null>(null);
    const [basi, setBasi] = useState<string | null>(null);

    const rencana = useMemo(() => rencanaKirim(t.payload, t.review, diizinkan), [t, diizinkan]);
    const kelompok = useMemo(() => ringkasKelompok(rencana.kirim), [rencana.kirim]);
    // Baris yang sudah diinput sales/admin di Accurate tidak dikirim; yang sisa piutangnya bergerak lain ditahan untuk dicek.
    const sudahDiAccurate = t.dilewati.filter((d) => d.reason === "SUDAH_DI_ACCURATE");
    const perluCek = t.dilewati.filter((d) => d.reason === "PERLU_CEK");
    const dilewatiLain = t.dilewati.filter((d) => d.reason !== "SUDAH_DI_ACCURATE" && d.reason !== "PERLU_CEK");
    const takTerbaca = t.dilewati.filter((d) => d.reason === "FAKTUR_TAK_TERBACA");
    // Baris tanpa Saldo (Format Pelunasan lama) dikirim TANPA cek "sudah di Accurate" (lib/pelunasan/alokasi.ts 1a): tandai, jangan diam.
    const tanpaSaldo = t.jejak.baris.filter((b) => b.faktur && b.saldo === null && b.status === "diproses");
    const ganda = t.review.filter((r) => !r.recommended);
    const tanggalBeda = useMemo(() => daftarTanggalBeda(t.tanggalBeda, t.jejak.baris, t.tanggal), [t]);
    const nKirim = rencana.kirim.length;
    const paketKirim = useMemo(() => bagiPaket(rencana.kirim, UKURAN_PAKET), [rencana.kirim]);
    const nPaket = paketKirim.length;
    const uang = nilaiUang(rencana.kirim);
    const placeholder = memuatPlaceholderAkun(rencana.kirim);

    const s = sesi.data;
    const dbBerubah = Boolean(s?.databaseConnected && s.databaseId && s.databaseId !== t.databaseId);
    const sesiBerakhir = sesi.status === "siap" && Boolean(s && !s.databaseConnected);
    const kunciKirim = !izin.kirim ? ALASAN.kirim
        : menyiapkan ? "Pratinjau sedang disiapkan ulang."
            : basi ? basi
                : sesi.status === "memuat" ? "Sesi Accurate sedang diperiksa."
                    : sesi.status === "galat" ? "Sesi Accurate tidak terbaca; Periksa ulang sesi dulu."
                        : sesiBerakhir ? "Masuk ke Accurate dan buka database dulu."
                            : dbBerubah ? "Database Accurate berubah sejak pratinjau; ulangi pratinjau."
                                : placeholder ? "Akun potongan belum lengkap; kembali ke langkah Akun."
                                    : nKirim === 0 ? "Tidak ada baris yang siap kirim." : undefined;
    const kunciIzinkan = !izin.izinkan ? ALASAN.izinkan : pilih.size === 0 ? "Centang baris yang akan diizinkan dulu." : undefined;
    const dipilihTakeover = ganda.filter((r) => pilih.has(r.reviewId) && butuhTakeover(r));

    async function kirim() {
        // Database dibaca ULANG tepat sebelum kirim: yang dikirim = yang ditampilkan di dialog (server juga menolak 409 database_changed).
        const cek = await bacaSesi();
        if (cek.status !== "siap" || !cek.data) { muatSesi(); throw new Error(`${cek.error ?? "Sesi Accurate tidak terbaca."} Tidak ada yang dikirim.`); }
        if (!cek.data.databaseConnected) { muatSesi(); throw new Error("Sesi Accurate Anda berakhir; masuk lagi di halaman Sesi Accurate. Tidak ada yang dikirim."); }
        if (cek.data.databaseId !== t.databaseId) {
            muatSesi();
            throw new Error(`Database Accurate berubah sejak pratinjau (kini ${namaDatabase(cek.data)}). Tidak ada yang dikirim; ulangi pratinjau.`);
        }
        let terkirim = false;
        try {
            const out = await kirimPelunasan(rencana.kirim, {
                postJson, expectedDatabaseId: t.databaseId, ukuranPaket: UKURAN_PAKET, jedaUlang: JEDA_ULANG_MS,
                akunSelisih: t.akunSelisih, sisaFaktur: bacaSisaTerkini, sisaAwal: t.sisaAwal,
                tungguSepi: () => tungguSepi((detik) => setProgres((p) => ({ persen: p?.persen ?? 0, teks: `Menunggu menit sibuk Accurate lewat (penyegaran kasir), ±${detik} dtk…` }))),
                override: rencana.perluAlasan ? { ...rencana.override, overrideReason: alasanIzin } : undefined,
                cariRiwayat: (rows) => pratinjauRiwayatAccurate(rows, accurateFetch),
                lapor: (p) => {
                    if (p.tahap === "paket") terkirim = true;
                    setProgres((lama) => ({
                        persen: p.tahap === "paket" ? Math.round((((p.dari ?? 1) - 1) / Math.max(1, nKirim)) * 100) : lama?.persen ?? 0,
                        teks: p.tahap === "lock" ? "Mengunci baris…"
                            : p.tahap === "ulang" ? `Server tidak menjawab paket ${p.paket} (${p.sebab}); dikirim ulang dalam ${p.detik} dtk. Jangan tutup halaman ini.`
                                : `Mengirim paket ${p.paket} dari ${p.totalPaket} (baris ${p.dari}–${p.sampai})…`,
                    }));
                },
            });
            if (out.rows.some((r) => r.code && KODE_SESI.has(r.code))) muatSesi();
            onHasil({ rows: out.rows, kirim: rencana.kirim, ditahan: rencana.ditahan, selesai: new Date().toISOString(), paket: nPaket });
        } catch (e) {
            // Kontrak lib: melempar hanya SEBELUM paket pertama (GalatKirim, sent:false) = tidak ada yang dikirim. Bila tetap melempar sesudahnya,
            // hasil tidak bisa dipastikan: semua baris Tidak pasti (dikunci server; diselesaikan Finance), sesi dibaca ulang.
            if (terkirim) {
                muatSesi();
                const paketDari = new Map(paketKirim.flatMap((idx, p) => idx.map((i) => [i, p + 1] as const)));
                onHasil({ rows: rencana.kirim.map((_, index) => ({ index, paket: paketDari.get(index) ?? 1, outcome: "tidak_pasti", message: PESAN_TERPUTUS })),
                    kirim: rencana.kirim, ditahan: rencana.ditahan, selesai: new Date().toISOString(), paket: nPaket, terputus: true });
                return;
            }
            // Galat lain sebelum paket pertama (bukan dari server): proxy belum dipanggil, tetapi kunci mungkin sudah tercatat.
            const g = e instanceof GalatKirim ? galatKunci(e)
                : { pesan: `${e instanceof Error && e.message ? e.message : "Kiriman berhenti sebelum paket pertama."}`, sesi: true, basi: "Kiriman berhenti sebelum paket pertama; ulangi pratinjau." };
            if (g.sesi) muatSesi();
            if (g.basi) setBasi(g.basi);
            throw new Error(`${g.pesan} Tidak ada yang dikirim ke Accurate.`);
        } finally {
            setProgres(null);
        }
    }

    const kolomGanda: Column<DuplicateReviewEntry>[] = [
        { key: "outlet", header: "Outlet / faktur", cell: (r) => <><b className="fi-mono">{r.invoiceNo || KOSONG}</b><span className="fi-codes">{r.customerNo}</span></> },
        { key: "nilai", header: "Nilai", align: "end", cell: (r) => <span className="fi-tnum">{rupiah(r.amount)}</span> },
        { key: "alasan", header: "Alasan", secondary: true, cell: (r) => <span className="fi-small">{r.reasons.map((x) => LABEL_ALASAN[x]).join("; ")}{r.matchedReceiptNumbers.length ? ` · ${r.matchedReceiptNumbers.join(", ")}` : ""}</span> },
        { key: "status", header: "Status", cell: (r) => (diizinkan.has(r.reviewId) ? <StatusBadge tone="info">Diizinkan Finance</StatusBadge> : <StatusBadge tone="warn">Ditahan</StatusBadge>) },
    ];
    const kolomKirim: Column<{ i: number; row: Bebas }>[] = [
        { key: "outlet", header: "Outlet / faktur", cell: ({ row }) => <><b className="fi-mono">{faktur(row)}</b><span className="fi-codes">{outlet(row)}</span></> },
        { key: "metode", header: "Metode", secondary: true, cell: ({ row }) => metode(row) },
        { key: "uang", header: "Uang diterima", align: "end", cell: ({ row }) => <span className="fi-tnum">{rupiah(Number(row.chequeAmount) || 0)}</span> },
    ];
    const barisKirim = rencana.kirim.map((row, i) => ({ i, row }));
    const kolomKelompok: Column<BarisKelompok>[] = [
        { key: "kelompok", header: "Kelompok", cell: (b) => <b>{b.kelompok}</b> },
        { key: "akun", header: "Rekening / akun", cell: (b) => <><span className="fi-mono">{b.akun || KOSONG}</span>{b.nama && <span className="fi-codes">{b.nama}</span>}</> },
        { key: "pelunasan", header: "Pelunasan", align: "end", secondary: true, cell: (b) => (b.pelunasan ? b.pelunasan : KOSONG) },
        { key: "baris", header: "Baris", align: "end", secondary: true, cell: (b) => b.baris },
        { key: "nilai", header: "Nilai", align: "end", cell: (b) => <span className="fi-tnum">{rupiah(b.nilai)}</span> },
    ];

    const facts: Array<[string, ReactNode]> = [
        ["Database", <span key="db">{namaDatabase(t)}{s?.databaseId === t.databaseId ? " · sama dengan sesi Anda" : ""}</span>],
        ["Jenis", "Pelunasan penjualan (Penerimaan Penjualan di Accurate)"],
        ["Tanggal transaksi", tanggalTampil(t.tanggal)],
        ["Baris", `${nKirim} dalam ${nPaket} paket (maks. ${UKURAN_PAKET} per paket; pasangan ayat silang tidak dipisah)`],
        ["Uang diterima", <b key="nilai">{rupiah(uang)}</b>],
        ["Ditahan", rencana.ditahan.length ? `${rencana.ditahan.length} potensi ganda (tidak dikirim)` : "tidak ada"],
        ...(rencana.izin.length ? [["Diizinkan Finance", `${rencana.izin.length} baris${rencana.takeover.length ? ` (${rencana.takeover.length} kirim ulang terkendali)` : ""} · alasan: ${alasanIzin}`] as [string, ReactNode]] : []),
        ["Dipisah", t.manualRows.length ? `${t.manualRows.length} retur manual (Excel, tidak dikirim)` : "tidak ada retur manual"],
    ];

    return (
        <>
            {(sesi.status === "galat" || sesiBerakhir) && (
                <MessageStrip tone="neg" title="Sesi Accurate Anda berakhir.">
                    Masuk lagi dan buka database {namaDatabase(t)} untuk mengirim. Pratinjau dan pilihan Anda tetap di halaman ini. <SesiLink />
                </MessageStrip>
            )}
            {dbBerubah && s && (
                <MessageStrip tone="warn" title="Database Accurate berubah sejak pratinjau.">
                    Pratinjau dibuat untuk {namaDatabase(t)}; sesi Anda kini {namaDatabase(s)}. Kirim dikunci sampai pratinjau diulang untuk database ini.{" "}
                    <button type="button" className="fi-btn fi-btn--tertiary" disabled={Boolean(menyiapkan)} onClick={onUlangi}>Ulangi pratinjau</button>
                </MessageStrip>
            )}
            {basi && (
                <MessageStrip tone="warn" title="Pratinjau usang.">
                    {basi} <button type="button" className="fi-btn fi-btn--tertiary" disabled={Boolean(menyiapkan)} onClick={onUlangi}>Ulangi pratinjau</button>
                </MessageStrip>
            )}
            {galatSiap && <MessageStrip tone="neg" title="Pratinjau ulang gagal.">{galatSiap} Pratinjau sebelumnya tetap tampil; Kirim tetap terkunci bila database berubah.</MessageStrip>}
            {menyiapkan && <p className="fi-small" role="status">{menyiapkan}</p>}
            {t.peringatan.map((p) => <MessageStrip key={p} tone="warn" title="Catatan saat membaca Accurate.">{p}</MessageStrip>)}
            {takTerbaca.length > 0 && (
                <MessageStrip tone="warn" title={`${takTerbaca.length} faktur tidak terbaca dari Accurate, tidak dikirim.`}>
                    Sisa piutangnya gagal dibaca (biasanya Accurate sibuk saat penyegaran kasir menit :00/:15/:30/:45), jadi belum bisa dipastikan sudah
                    diinput atau belum: {takTerbaca.slice(0, 5).map((d) => d.invoiceNo).join(", ")}{takTerbaca.length > 5 ? ", …" : ""}. Baris lain aman dikirim;
                    sesudahnya ulangi pratinjau untuk faktur ini (yang sudah terkirim akan terbaca &quot;Sudah di Accurate&quot;).{" "}
                    <button type="button" className="fi-btn fi-btn--tertiary" disabled={Boolean(menyiapkan)} onClick={onUlangi}>Ulangi pratinjau</button>
                </MessageStrip>
            )}
            {tanpaSaldo.length > 0 && (
                <MessageStrip tone="warn" title={`${tanpaSaldo.length} baris tanpa kolom Saldo: belum dicek apakah sudah diinput di Accurate.`}>
                    Tanpa Saldo, aplikasi tidak bisa membedakan pelunasan yang sudah diinput sales/admin dari yang belum; baris ini dikirim sesuai berkas
                    ({tanpaSaldo.slice(0, 5).map((b) => b.faktur).join(", ")}{tanpaSaldo.length > 5 ? ", …" : ""}). Pakai Form Kerja Inc / P.dd-mm-yyyy
                    yang berkolom Saldo, atau pastikan di Accurate bahwa faktur ini belum dilunasi sebelum Kirim.
                </MessageStrip>
            )}
            {placeholder && <MessageStrip tone="neg" title="Akun potongan belum lengkap.">Ada baris dengan potongan tanpa akun. Kembali ke langkah Akun dan isi akunnya; tidak ada yang dikirim.</MessageStrip>}

            <div className="fi-kcards" role="group" aria-label="Ringkasan tinjauan" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 150px), 1fr))" }}>
                <div className="fi-kc"><span>Dibaca</span><b>{t.dibaca}</b><small>baris berkas</small></div>
                <div className="fi-kc" data-tone="pos"><span>Siap kirim</span><b>{nKirim}</b><small>{rupiah(uang)}</small></div>
                <div className="fi-kc" data-tone={rencana.ditahan.length ? "warn" : undefined}><span>Potensi ganda</span><b>{ganda.length}</b><small>{rencana.ditahan.length} ditahan{rencana.izin.length ? ` · ${rencana.izin.length} diizinkan` : ""}</small></div>
                <div className="fi-kc" data-tone={tanggalBeda.length ? "warn" : undefined}><span>Sudah di Accurate</span><b>{sudahDiAccurate.length}</b>
                    <small>diinput sales/admin, tidak dikirim{tanggalBeda.length ? ` · ${tanggalBeda.length} tanggal tidak sesuai` : ""}</small></div>
                <div className="fi-kc" data-tone={perluCek.length ? "warn" : undefined}><span>Perlu cek</span><b>{perluCek.length}</b><small>sisa piutang berbeda</small></div>
                <div className="fi-kc"><span>Retur manual</span><b>{t.manualRows.length}</b><small>dipisah ke Excel</small></div>
                <div className="fi-kc" data-tone={dilewatiLain.length ? "warn" : undefined}><span>Dilewati</span><b>{dilewatiLain.length}</b><small>saat dibaca</small></div>
            </div>

            {perluCek.length > 0 && (
                <Section title="Perlu dicek di Accurate" subtitle="tidak dikirim: sisa piutang di Accurate tidak sama dengan saldo berkas maupun sesudah bayar">
                    <div className="fi-sect-in">
                        <p className="fi-small">Biasanya sebagian baris sudah diinput (mis. transfer sudah, retur belum), atau ada pembayaran lain untuk faktur yang sama.
                            Selesaikan di Accurate secara manual.</p>
                        <ul className="fi-small" style={{ listStyle: "disc", paddingLeft: "2rem" }}>
                            {perluCek.slice(0, 50).map((d) => <li key={`${d.row}-${d.invoiceNo}`}>Baris {d.row} · <b className="fi-mono">{d.invoiceNo}</b>: {d.detail}</li>)}
                            {perluCek.length > 50 && <li>… dan {perluCek.length - 50} baris lain (lihat Excel)</li>}
                        </ul>
                        <Button icon={<Download className="fi-icon" aria-hidden />}
                            onClick={() => void unduhExcel(perluCek.map((d) => ({ "Baris": d.row, "No. Nota": d.invoiceNo ?? "", "Keterangan": d.detail ?? "" })), "Perlu Cek", "Pelunasan_Perlu_Cek")}>
                            {perluCek.length} baris perlu cek (Excel)
                        </Button>
                    </div>
                </Section>
            )}

            {tanggalBeda.length > 0 && (
                <Section title="Tanggal pelunasan tidak sesuai" subtitle={`sudah diinput sales/admin, tetapi bertanggal lain dari berkas (${tanggalTampil(t.tanggal)}) · tidak dikirim, tidak diubah`}>
                    <TabelTanggal rows={tanggalBeda} />
                    <div className="fi-sect-in">
                        <Button icon={<Download className="fi-icon" aria-hidden />} onClick={() => void unduhExcel(excelTanggalBeda(tanggalBeda), "Tanggal Tidak Sesuai", "Pelunasan_Tanggal_Tidak_Sesuai")}>
                            {tanggalBeda.length} baris tanggal tidak sesuai (Excel)
                        </Button>
                    </div>
                </Section>
            )}

            {ganda.length > 0 && (
                <Section title="Potensi ganda" subtitle="kunci aplikasi dan kemiripan riwayat Accurate">
                    <div className="fi-sect-in">
                        {rencana.ditahan.length > 0 && (
                            <MessageStrip tone="warn" title={`${rencana.ditahan.length} baris mirip pelunasan yang sudah ada.`}>
                                Baris ini tidak ikut terkirim kecuali Finance mengizinkan dengan alasan. Server tetap menahan baris yang mirip riwayat Accurate saat dikirim.
                            </MessageStrip>
                        )}
                        <ResponsiveTable<DuplicateReviewEntry> title="Potensi ganda" count={ganda.length} columns={kolomGanda} rows={ganda} rowKey={(r) => r.reviewId}
                            selected={izin.izinkan ? pilih : undefined} onSelectedChange={izin.izinkan ? setPilih : undefined}
                            rowLabel={(r) => `Pilih ${r.invoiceNo || r.customerNo}`}
                            empty={{ title: "Tidak ada baris ganda" }}
                            actions={<span className="fi-btnrow">
                                {diizinkan.size > 0 && <Button variant="tertiary" icon={<ShieldOff className="fi-icon" aria-hidden />} onClick={() => { setDiizinkan(new Set()); setAlasanIzin(""); }}>Batalkan izin</Button>}
                                <Button icon={<ShieldCheck className="fi-icon" aria-hidden />} disabled={Boolean(kunciIzinkan)} disabledReason={kunciIzinkan} onClick={() => setDialog("izinkan")}>Izinkan yang dicentang…</Button>
                            </span>}
                            mobileItem={(r) => <ListItem doc={r.invoiceNo || KOSONG} amount={rupiah(r.amount)} title={r.customerNo} meta={r.reasons.map((x) => LABEL_ALASAN[x]).join("; ")}
                                badge={diizinkan.has(r.reviewId) ? <StatusBadge tone="info">Diizinkan</StatusBadge> : <StatusBadge tone="warn">Ditahan</StatusBadge>} />} />
                        {ganda.some(butuhTakeover) && (
                            <p className="fi-small">Kiriman sebelumnya belum pasti tetapi ternyata cicilan yang BELUM terkirim: centang, lalu Izinkan yang dicentang… untuk
                                kirim ulang terkendali (tercatat dengan alasan). Periksa di Accurate dulu; bila sudah terposting, selesaikan baris lamanya.</p>
                        )}
                        {!izin.izinkan && <p className="fi-small fi-why">Izinkan nonaktif: {ALASAN.izinkan}</p>}
                    </div>
                </Section>
            )}

            {dilewatiLain.length > 0 && (
                <Section title="Dilewati saat dibaca" subtitle="tidak dikirim">
                    <ul className="fi-sect-in fi-small" style={{ listStyle: "disc", paddingLeft: "2rem" }}>
                        {dilewatiLain.slice(0, 20).map((d) => <li key={`${d.row}-${d.reason}`}>Baris {d.row}{d.invoiceNo ? ` · ${d.invoiceNo}` : ""}: {LABEL_DILEWATI[d.reason] ?? d.reason}</li>)}
                        {dilewatiLain.length > 20 && <li>… dan {dilewatiLain.length - 20} baris lain</li>}
                    </ul>
                </Section>
            )}

            <Section title="Kelompok pelunasan" subtitle="yang akan dikirim, per rekening uang, akun potongan, retur, dan ayat silang">
                <ResponsiveTable<BarisKelompok> title="Kelompok pelunasan" count={kelompok.length} columns={kolomKelompok} rows={kelompok} rowKey={(b) => b.kunci}
                    empty={{ title: "Tidak ada pelunasan yang bisa dikirim" }}
                    mobileItem={(b) => <ListItem doc={b.akun || b.kelompok} amount={rupiah(b.nilai)} title={b.kelompok} meta={`${b.nama ? `${b.nama} · ` : ""}${b.pelunasan ? `${b.pelunasan} pelunasan · ` : ""}${b.baris} baris`} />} />
            </Section>

            <Section title="Siap kirim" subtitle={`${namaDatabase(t)} · tanggal ${tanggalTampil(t.tanggal)} · ${t.namaBerkas}`}>
                <ResponsiveTable<{ i: number; row: Bebas }> title="Siap kirim" count={nKirim} columns={kolomKirim} rows={barisKirim} rowKey={({ i }) => String(i)}
                    empty={{ title: "Tidak ada pelunasan yang bisa dikirim", message: "Semua baris dilewati, ditahan sebagai potensi ganda, atau dipisah ke retur manual." }}
                    mobileItem={({ row }) => <ListItem doc={faktur(row)} amount={rupiah(Number(row.chequeAmount) || 0)} title={outlet(row)} meta={metode(row)} />} />
            </Section>

            <FooterToolbar message={kunciKirim ?? `${nKirim} baris · ${nPaket} paket · ${rupiah(uang)}`}>
                <Button variant="tertiary" icon={<ArrowLeft className="fi-icon" aria-hidden />} disabled={Boolean(menyiapkan)} onClick={onKembali}>Kembali</Button>
                {t.manualRows.length > 0 && (
                    <Button icon={<Download className="fi-icon" aria-hidden />} onClick={() => void unduhExcel(t.manualRows, "Retur Manual", "Retur_PotLain_Manual")}>
                        {t.manualRows.length} retur manual (Excel)
                    </Button>
                )}
                <Button variant="primary" icon={<Send className="fi-icon" aria-hidden />} disabled={Boolean(kunciKirim)} disabledReason={kunciKirim} onClick={() => setDialog("kirim")}>
                    Kirim {nKirim} pelunasan…
                </Button>
            </FooterToolbar>

            <ConfirmDialog open={dialog === "izinkan"} onClose={() => setDialog(null)} tag="Hanya Finance"
                title={dipilihTakeover.length === pilih.size && pilih.size > 0 ? `Kirim ulang terkendali ${pilih.size} baris?` : `Izinkan ${pilih.size} baris yang mirip pelunasan lain?`}
                description={`Baris yang diizinkan ikut dikirim. Izin tercatat per baris di server saat baris dikunci (siapa, alasan, status sebelumnya); satu izin berlaku untuk satu kiriman.${diizinkan.size ? ` Izin sebelumnya (${diizinkan.size} baris) tetap berlaku; alasan ini ditambahkan ke alasannya.` : ""}`}
                facts={ganda.filter((r) => pilih.has(r.reviewId)).slice(0, 8).map((r) => [
                    `${r.invoiceNo || KOSONG} · ${r.customerNo}`,
                    `${rupiah(r.amount)} · ${r.reasons.map((x) => LABEL_ALASAN[x]).join("; ")}${r.matchedReceiptNumbers.length ? ` · ${r.matchedReceiptNumbers.join(", ")}` : ""}`,
                ] as [string, ReactNode])}
                reason={{ label: "Alasan mengizinkan", min: 15, placeholder: "mis. pelunasan kedua untuk cicilan; dikonfirmasi dengan outlet" }}
                confirmLabel={`Izinkan ${pilih.size} baris`} confirmDisabled={kunciIzinkan} alasanTerlihat
                // 2b #6: Izinkan kedua MENAMBAH (dulu menimpa izin pertama tanpa kabar); satu overrideReason per kiriman = alasan digabung.
                onConfirm={(alasan) => {
                    setDiizinkan((d) => new Set([...d, ...pilih]));
                    setAlasanIzin((a) => (a ? `${a}; ${alasan}` : alasan));
                    setPilih(new Set()); setDialog(null);
                }}>
                {dipilihTakeover.length > 0 && (
                    <MessageStrip tone="warn" title={`Kirim ulang terkendali untuk ${dipilihTakeover.length} baris yang kiriman sebelumnya belum pasti atau sudah tercatat.`}>
                        Pakai hanya bila Anda sudah memeriksa di Accurate bahwa baris itu (mis. cicilan lain) BELUM terposting. Bila ternyata sudah, kiriman ini
                        membuat pelunasan ganda. Izin tercatat atas nama Anda; server tetap menahan baris yang mirip riwayat Accurate kecuali ikut diizinkan di sini.
                    </MessageStrip>
                )}
            </ConfirmDialog>

            <ConfirmDialog open={dialog === "kirim"} onClose={() => setDialog(null)} tag="Pelunasan · Kirim"
                title={`Kirim ${nKirim} pelunasan ke Accurate?`} facts={facts}
                confirmLabel={`Kirim ${nKirim} pelunasan`} confirmDisabled={kunciKirim} alasanTerlihat onConfirm={kirim}>
                <MessageStrip tone="warn" title="Setiap baris dikunci sebelum dikirim.">
                    Pelunasan yang terposting tidak bisa ditarik dari aplikasi ini. Baris yang hasilnya tidak pasti hanya bisa diselesaikan Finance.
                </MessageStrip>
                {progres && (
                    <div role="status">
                        <progress className="fi-progress" max={100} value={progres.persen} aria-label="Kemajuan kirim" />
                        <p className="fi-small">Langkah 1 dari 2 · Mengirim {progres.persen}% · {progres.teks} Sesudah ini hasilnya dicocokkan dengan Accurate (langkah 2).</p>
                    </div>
                )}
            </ConfirmDialog>
        </>
    );
}

// ── Langkah 5 · Hasil ───────────────────────────────────────────────────────────────────────────────────

type BarisTampil = { i: number; row: Bebas; h: BarisHasil | undefined; key: string };
const perluSelesai = (h: BarisHasil | undefined) => !h || h.outcome === "tidak_pasti";
const daftarPaket = (p: number[]) => (p.length === 1 ? `paket ${p[0]}` : `paket ${p.join(", ")}`);

export function LangkahHasil({ tinjauan: t, hasil, izin, onBaru }: { tinjauan: Tinjauan; hasil: Hasil; izin: Izin; onBaru: () => void }) {
    const [selesaikan, setSelesaikan] = useState<BarisTampil | null>(null);
    /** Keputusan server per kunci idempotensi (Selesaikan, atau status yang terbaca saat pencarian). */
    const [selesai, setSelesai] = useState<ReadonlyMap<string, Penyelesaian>>(new Map());
    const [pesan, setPesan] = useState<string | null>(null);
    // Rekonsiliasi akhir (pemilik 30 Nov 2026): sisa faktur dibaca ULANG dari Accurate begitu Hasil tampil; boleh lama, hasilnya lengkap.
    const [acc, setAcc] = useState<Load<Map<string, FakturAccurate>> & { dibaca?: number; total?: number; tahap?: string }>({ status: "memuat" });
    const [versiCek, setVersiCek] = useState(0);
    // Pola useLoad (components/fiori/interactive): setState hanya dari callback promise; bacaan usang (Periksa ulang ditekan) diabaikan.
    // Pemilik 30 Nov 2026: "loading hanya selesai jika semuanya benar-benar lolos": faktur yang gagal dibaca (429/sibuk) dibaca ulang otomatis
    // sampai 3 kali dengan jeda sebelum hasil dianggap final.
    useEffect(() => {
        let hidup = true;
        const nota = [...new Set(t.jejak.baris.map((b) => b.faktur).filter(Boolean))];
        const lapor = (tahap: string) => (dibaca: number, total: number) => { if (hidup) setAcc({ status: "memuat", dibaca, total, tahap }); };
        void (async () => {
            let data = await bacaSisaFaktur(nota, accurateFetch, lapor("Membaca sisa faktur di Accurate"));
            for (let k = 0; k < JEDA_BACA_ULANG_MS.length && hidup; k++) {
                const gagal = [...data].filter(([, v]) => v.sisa === null && !v.tidakAda).map(([n]) => n);
                if (!gagal.length) break;
                setAcc({ status: "memuat", dibaca: 0, total: gagal.length, tahap: `${gagal.length} faktur gagal dibaca; membaca ulang (percobaan ${k + 1} dari ${JEDA_BACA_ULANG_MS.length}) dalam ${JEDA_BACA_ULANG_MS[k] / 1000} dtk` });
                await new Promise((r) => setTimeout(r, JEDA_BACA_ULANG_MS[k]));
                if (!hidup) return;
                data = new Map([...data, ...await bacaSisaFaktur(gagal, accurateFetch, lapor(`Membaca ulang faktur yang gagal (percobaan ${k + 1})`))]);
            }
            if (hidup) setAcc({ status: "siap", data });
        })().catch((e: unknown) => { if (hidup) setAcc({ status: "galat", error: e instanceof Error ? e.message : "Accurate tidak terbaca." }); });
        return () => { hidup = false; };
    }, [t, versiCek]);
    useUnsavedGuard(acc.status === "memuat");
    const periksa = () => { setAcc({ status: "memuat" }); setVersiCek((v) => v + 1); };
    const per = useMemo(() => new Map(hasil.rows.filter(Boolean).map((r) => [r.index, r])), [hasil.rows]);
    const baris: BarisTampil[] = hasil.kirim.map((row, i) => {
        const key = buildSalesReceiptIdempotencyPayload(row).key;
        return { i, row, key, h: terapkanPenyelesaian(per.get(i), i, selesai.get(key)) };
    });
    const efektif = baris.flatMap((b) => (b.h ? [b.h] : []));
    const n = hitungHasil(efektif);
    const nRagu = baris.filter((b) => perluSelesai(b.h)).length;
    const urut = [...baris].sort((a, b) => Number(a.h?.outcome === "terposting") - Number(b.h?.outcome === "terposting") || a.i - b.i);
    const uangPosting = nilaiUang(baris.filter((b) => b.h?.outcome === "terposting").map((b) => b.row));
    // Gagal berkode = ditolak SEBELUM diteruskan (4xx sent:false, lib kirim.ts). Tidak pasti berkode (mis. 409 database_changed tanpa
    // sent:false) dijelaskan sebabnya, tetapi TIDAK pernah dianggap tidak terkirim.
    const ditolakSesi = hasil.rows.filter((r) => r?.outcome === "gagal" && r.code && KODE_SESI.has(r.code));
    const kodeSesi = ditolakSesi[0]?.code;
    const raguDb = efektif.filter((r) => r.outcome === "tidak_pasti" && r.code === "database_changed");
    const paketRagu = paketDari(efektif, "tidak_pasti");
    // Laporan sesudah Kirim (pemilik 30 Nov 2026). Baris tanpa hasil server = Tidak pasti (sama dengan tabel hasil), bukan "tanpa pelunasan".
    const sesudah = terapkanHasilUnggah(t.jejak.baris, baris.map((b) => b.h ?? { index: b.i, outcome: "tidak_pasti" as const }), hasil.kirim, hasil.ditahan);
    const rekon = acc.status === "siap" && acc.data ? rekonsiliasi(sesudah, acc.data, {
        dilewati: t.dilewati, manual: t.manualRows, kurang: new Map(t.returIkutAccurate.map((r) => [r.row, r.kurang])),
    }) : null;
    // 5 Des 2026: baris yang belum cocok diberi riwayat pelunasan FAKTURNYA di Accurate (semua tanggal, siapa pun yang menginput): "Lebih"
    // jadi terbaca — dobel (tanggal & nilai sama) atau dibayar dengan cara lain — tanpa menelusuri Accurate. Dibaca sesudah rekonsiliasi.
    const perluBukti = rekon ? `${versiCek}:${[...new Set(rekon.filter((r) => r.status !== "Cocok" && r.faktur).map((r) => r.faktur))].sort().join("|")}` : "";
    const [bukti, setBukti] = useState<{ kunci: string; peta: Map<string, string> } | null>(null);
    useEffect(() => {
        const nota = perluBukti.split(":").slice(1).join(":").split("|").filter(Boolean);
        if (!nota.length) return;
        let hidup = true;
        void bacaRiwayatFaktur(nota, accurateFetch).then((r) => {
            if (hidup) setBukti({ kunci: perluBukti, peta: new Map(nota.map((f) => [f, uraikanRiwayat(r.get(f))])) });
        });
        return () => { hidup = false; };
    }, [perluBukti]);
    const buktiSiap = bukti?.kunci === perluBukti ? bukti.peta : null;
    const rekonTampil = rekon?.map((r) => (r.status !== "Cocok" && buktiSiap?.has(r.faktur) ? { ...r, keterangan: `${r.keterangan} ${buktiSiap.get(r.faktur)}` } : r)) ?? null;
    const membacaBukti = Boolean(rekon && perluBukti.split(":")[1] && !buktiSiap);
    const cocok = rekon?.filter((r) => r.status === "Cocok") ?? [];
    const persenCek = acc.total ? Math.round(((acc.dibaca ?? 0) / acc.total) * 100) : 0;
    const semuaCocok = Boolean(rekon && rekon.length > 0 && cocok.length === rekon.length);
    // Sebelum/tanpa bacaan Accurate: daftar menurut status kiriman (belum dicocokkan).
    const belum: BarisSisa[] = rekonTampil ? rekonTampil.filter((r) => r.status !== "Cocok") : daftarBelumSelesai(sesudah, t.dilewati, t.manualRows);
    const tanggalBeda = daftarTanggalBeda(t.tanggalBeda, t.jejak.baris, t.tanggal);

    const tombol = (b: BarisTampil) => perluSelesai(b.h)
        ? <Button variant="tertiary" icon={<Search className="fi-icon" aria-hidden />} aria-label={`Selesaikan ${faktur(b.row)}…`} disabled={!izin.selesaikan}
            disabledReason={ALASAN.selesaikan} onClick={() => { setPesan(null); setSelesaikan(b); }}>Selesaikan…</Button>
        : null;
    const kolom: Column<BarisTampil>[] = [
        { key: "outlet", header: "Outlet / faktur", cell: (b) => <><b className="fi-mono">{faktur(b.row)}</b><span className="fi-codes">{outlet(b.row)} · {metode(b.row)}</span></> },
        { key: "uang", header: "Uang", align: "end", secondary: true, cell: (b) => <span className="fi-tnum">{rupiah(Number(b.row.chequeAmount) || 0)}</span> },
        { key: "hasil", header: "Hasil", cell: (b) => <BadgeHasil h={b.h} /> },
        { key: "ket", header: "Keterangan", secondary: true, cell: (b) => <span className="fi-small">{keterangan(b.h)}</span> },
        { key: "aksi", header: "Tindakan", cell: tombol },
    ];

    return (
        <>
            {pesan && <MessageStrip tone="pos" title="Status baris diperbarui." onClose={() => setPesan(null)}>{pesan}</MessageStrip>}
            {acc.status === "memuat" && (
                <MessageStrip tone="info" title={`Langkah 2 dari 2 · Mencocokkan dengan Accurate ${persenCek}% — belum selesai.`}>
                    <progress className="fi-progress" max={100} value={persenCek} aria-label="Kemajuan pencocokan dengan Accurate" />
                    {acc.tahap ?? "Menyiapkan"}: {acc.dibaca ?? 0} dari {acc.total ?? "…"} faktur. Hasil baru final sesudah semua faktur terbaca; jangan tutup halaman.
                </MessageStrip>
            )}
            {semuaCocok && <MessageStrip tone="pos" title={`Selesai: semua ${rekon?.length} baris berkas cocok dengan Accurate.`}>Sisa piutang setiap faktur di Accurate sesuai berkas.</MessageStrip>}
            {rekon && !semuaCocok && (
                <MessageStrip tone="warn" title={`Belum selesai: ${belum.length} dari ${rekon.length} baris berkas belum cocok dengan Accurate.`}>
                    {cocok.length} baris cocok. Alasan tiap baris yang belum ada di daftar Belum selesai di bawah dan di Excel (sheet Belum Selesai).
                    {membacaBukti ? " Riwayat pelunasan faktur-faktur itu sedang dibaca dari Accurate; keterangannya bertambah sebentar lagi." : ""}
                </MessageStrip>
            )}
            {hasil.terputus && <MessageStrip tone="warn" title="Hasil kiriman belum pasti.">{PESAN_TERPUTUS}</MessageStrip>}
            {kodeSesi === "database_changed" && (
                <MessageStrip tone="warn" title="Database Accurate berubah saat mengirim.">
                    Sesi Anda tidak lagi membuka {namaDatabase(t)} (database pratinjau dan kunci baris). Server menolak {daftarPaket(paketDari(ditolakSesi, "gagal"))} sebelum
                    meneruskannya: {ditolakSesi.length} baris Gagal, tidak terkirim, boleh diulang. Buka lagi database itu (Periksa ulang sesi), lalu mulai pelunasan baru untuk baris yang gagal.
                </MessageStrip>
            )}
            {raguDb.length > 0 && (
                <MessageStrip tone="warn" title="Database Accurate berubah saat mengirim; hasilnya belum pasti.">
                    Server menjawab database berubah untuk {daftarPaket(paketDari(raguDb, "tidak_pasti"))} tanpa menjamin tidak ada yang diteruskan: {raguDb.length} baris
                    tetap Tidak pasti. Jangan unggah ulang; Finance mencocokkan di Accurate ({namaDatabase(t)}) lalu menyelesaikannya.
                </MessageStrip>
            )}
            {kodeSesi && kodeSesi !== "database_changed" && (
                <MessageStrip tone="warn" title="Server menolak sebelum mengirim.">
                    {kodeSesi === "PERMISSION_REQUIRED" ? ALASAN.kirim : "Sesi Accurate belum lengkap; masuk lagi di halaman Sesi Accurate."} Baris yang ditolak tidak terkirim (Gagal, boleh diulang).
                </MessageStrip>
            )}
            {n.tidak_pasti > 0 && (
                <MessageStrip tone="warn" title={`${n.tidak_pasti} baris tidak pasti${paketRagu.length ? ` (${daftarPaket(paketRagu)})` : ""}.`}>
                    Baris dikunci; jangan unggah ulang. Finance mencocokkan di Accurate lalu menyelesaikannya.
                </MessageStrip>
            )}

            <div className="fi-kcards" role="group" aria-label="Ringkasan hasil" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 150px), 1fr))" }}>
                <div className="fi-kc" data-tone="pos"><span>Terposting</span><b>{n.terposting}</b><small>{rupiah(uangPosting)}</small></div>
                <div className="fi-kc" data-tone={n.gagal ? "neg" : undefined}><span>Gagal</span><b>{n.gagal}</b><small>tidak terkirim · boleh diulang</small></div>
                <div className="fi-kc" data-tone={n.tidak_pasti ? "warn" : undefined}><span>Tidak pasti</span><b>{n.tidak_pasti}</b><small>diselesaikan Finance</small></div>
                <div className="fi-kc" data-tone={n.ditahan ? "warn" : undefined}><span>Ditahan</span><b>{n.ditahan}</b><small>mirip riwayat · menunggu Finance</small></div>
                <div className="fi-kc"><span>Dilewati</span><b>{hasil.ditahan.length + t.dilewati.length}</b><small>{hasil.ditahan.length} ganda · {t.dilewati.length} saat dibaca · {t.manualRows.length} retur manual</small></div>
                <div className="fi-kc" data-tone={rekon ? "pos" : undefined}><span>Cocok dengan Accurate</span><b>{rekon ? cocok.length : KOSONG}</b>
                    <small>{rekon ? "baris berkas, sisa faktur sesuai" : acc.status === "memuat" ? `memeriksa ${acc.dibaca ?? 0}/${acc.total ?? "…"} faktur` : "belum dicek"}</small></div>
                <div className="fi-kc" data-tone={belum.length ? "warn" : "pos"}><span>Belum selesai</span><b>{belum.length}</b><small>{rekon ? "menurut Accurate, beralasan" : "menurut status kiriman"}</small></div>
                <div className="fi-kc" data-tone={tanggalBeda.length ? "warn" : undefined}><span>Tanggal tidak sesuai</span><b>{tanggalBeda.length}</b><small>diinput sales/admin</small></div>
            </div>

            <Section title="Belum selesai" subtitle={rekon ? "sisa faktur di Accurate belum sesuai berkas, dengan alasannya · Excel sheet Belum Selesai (yang cocok: sheet Cocok)"
                : "menurut status kiriman; pencocokan dengan Accurate belum selesai"}>
                {acc.status === "memuat" && <p className="fi-sect-in fi-small" role="status">Mencocokkan berkas dengan Accurate: {acc.dibaca ?? 0} dari {acc.total ?? "…"} faktur
                    dibaca ulang. Boleh lama untuk berkas besar; jangan tutup halaman.</p>}
                {acc.status === "galat" && <MessageStrip tone="warn" title="Pencocokan dengan Accurate gagal.">{acc.error} Daftar di bawah menurut status kiriman.</MessageStrip>}
                {rekon && rekon.some((r) => r.status === "Tidak terbaca") && (
                    <MessageStrip tone="warn" title="Sebagian faktur tidak terbaca dari Accurate.">Tekan Periksa ulang di Accurate (sebaiknya di luar menit :00/:15/:30/:45).</MessageStrip>
                )}
                <TabelBelum rows={belum} />
                <div className="fi-sect-in">
                    <Button variant="tertiary" icon={<RefreshCw className="fi-icon" aria-hidden />} busy={acc.status === "memuat"} onClick={() => void periksa()}>Periksa ulang di Accurate</Button>
                </div>
            </Section>

            <Section title="Tanggal pelunasan tidak sesuai" subtitle={`sudah diinput sales/admin, bertanggal lain dari berkas (${tanggalTampil(t.tanggal)}) · sheet Tanggal Tidak Sesuai`}>
                <TabelTanggal rows={tanggalBeda} />
            </Section>

            <Section title="Hasil per baris" subtitle="yang perlu perhatian di atas">
                <ResponsiveTable<BarisTampil> title="Hasil per baris" count={urut.length} columns={kolom} rows={urut} rowKey={(b) => String(b.i)}
                    empty={{ title: "Tidak ada baris yang dikirim" }}
                    mobileItem={(b) => <ListItem doc={faktur(b.row)} amount={rupiah(Number(b.row.chequeAmount) || 0)} title={`${outlet(b.row)} · ${keterangan(b.h)}`} badge={<BadgeHasil h={b.h} />}
                        meta={tombol(b) ?? undefined} />} />
                {!izin.selesaikan && nRagu > 0 && <p className="fi-small fi-why" style={{ padding: "8px 16px" }}>Selesaikan nonaktif: {ALASAN.selesaikan}</p>}
            </Section>

            <FooterToolbar message={`${acc.status === "memuat" ? `Mencocokkan dengan Accurate ${persenCek}%` : semuaCocok ? "Selesai, semua cocok" : rekon ? `Belum selesai: ${belum.length} baris` : "Pencocokan gagal"}`
                + ` · dikirim ${waktuWita(hasil.selesai)} WITA · ${hasil.paket} paket · ${namaDatabase(t)}`}>
                <Button icon={<Download className="fi-icon" aria-hidden />} onClick={() => void unduhExcel([
                    ...barisLaporanHasil(hasil.kirim, efektif, hasil.ditahan),
                    ...barisLaporanTakTerkirim(t.dilewati, t.manualRows),
                ], "Hasil Pelunasan", "Hasil_Pelunasan", [
                    ["Cocok", rekon ? excelRekonsiliasi(cocok) : []],
                    ["Belum Selesai", rekonTampil ? excelRekonsiliasi(rekonTampil.filter((r) => r.status !== "Cocok")) : excelBelumSelesai(belum)],
                    ["Tanggal Tidak Sesuai", excelTanggalBeda(tanggalBeda)],
                ])} disabled={acc.status === "memuat"} disabledReason="Tunggu pencocokan dengan Accurate selesai.">
                    Laporan per baris (Excel)
                </Button>
                <Button variant="primary" onClick={onBaru}>Mulai pelunasan baru</Button>
            </FooterToolbar>

            {selesaikan && (
                <SelesaikanDialog kunci={selesaikan.key} lockDb={{ id: t.databaseId, label: namaDatabase(t) }} izinTakeover={izin.izinkan}
                    ringkas={<><span className="fi-mono">{faktur(selesaikan.row)}</span> · {outlet(selesaikan.row)} · {rupiah(Number(selesaikan.row.chequeAmount) || 0)} · paket {selesaikan.h?.paket ?? KOSONG} · {keterangan(selesaikan.h)}</>}
                    onClose={(p) => {
                        if (p) {
                            setSelesai((m) => new Map(m).set(selesaikan.key, p));
                            setPesan(`${faktur(selesaikan.row)} · ${outlet(selesaikan.row)}: ${p.pesan}`);
                        }
                        setSelesaikan(null);
                    }} />
            )}
        </>
    );
}

function BadgeHasil({ h }: { h: BarisHasil | undefined }) {
    const l = LABEL_HASIL[h?.outcome ?? "tidak_pasti"];
    return <StatusBadge tone={l.tone}>{l.label}</StatusBadge>;
}
const keterangan = (h: BarisHasil | undefined) => !h ? "Tanpa hasil dari server; cek Accurate sebelum mengulang."
    : h.code === KODE_DISELESAIKAN ? h.message
        // Nomor = item jawaban Accurate (bukan receiptNumbers: untuk baris lain itu nomor MIRIP).
        : h.outcome === "terposting" ? `Terposting${nomorTerposting(h).length ? ` · ${nomorTerposting(h).join(", ")}` : ""} · paket ${h.paket}` : `Paket ${h.paket}: ${h.message}`;
