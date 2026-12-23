/*
 * Tujuan: Layar Finance Fiori (S6b, it02 bagian Finance; ZONA AGENTS §3 TULIS ACCURATE + UANG): worklist pengajuan per tanggal bayar
 *   (WITA) + panel detail per pengajuan, status transfer terpisah dari status posting, tujuan pemasok/rekening dari master Accurate,
 *   dialog `pp` (Transfer & posting), `selesaipp` (Selesaikan posting tidak pasti, hanya Finance), dialog status transfer, dan dialog
 *   Simpan tujuan (pemasok/rekening lama → baru; pemetaan lokal per principal, bukan posting ke Accurate), dialog pembagian potongan
 *   (klaim / potongan pembelian; total potongan, nilai bayar, dan SPPD tetap).
 * Caller: app/(dashboard)/finance/page.tsx.
 * Dependensi: ./posting (HTTP + orkestrasi tulis), lib/finance-ui (izin & keputusan murni), components/fiori/*, lib/promo-ui,
 *   lib/rekapan-nota/ui (tanggalPanjang), lib/tampil (KOSONG), lib/fuzzySearch, form-kontrol/lapangan (useHariBeku), lucide-react.
 * Main Functions: Finance (default), Detail, DialogPembagian, DialogPosting, DialogSelesai.
 * Side Effects: Lewat ./posting: FastAPI /payments/finance/*, command /api/finance/purchase-payment (kirim purchase-payment ke
 *   Accurate), /resolve, /attempts, /api/proxy GET list.do; window.open ekspor Excel; beforeunload saat ada draf.
 */
"use client";

import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { Download, RefreshCw, RotateCcw, Save, Send, ShieldCheck, Undo2 } from "lucide-react";
import {
    Button, EmptyState, ErrorState, FlexibleColumnLayout, FooterToolbar, KeyValues, ListItem, MessageStrip, ObjectPageHeader, Section, Skeleton,
    StatusBadge, type Tone,
} from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad, useUnsavedGuard, type Load } from "@/components/fiori/interactive";
import { fuzzyMatch } from "@/lib/fuzzySearch";
import {
    AKUN_PEMBULATAN, AKUN_POTONGAN, LABEL_POSTING, alasanBertandaCbd, alasanCbd, alasanFaktur, alasanTidakAda, alasanUlangCbd, catatanPosting, izinFinance, jurnalLebihBayar, kodeTampil, kunciBaris, lepasKunciLokal, nilaiTransfer, rpPersis, ruteBankPanin, saringCatatan, statusPosting, tanggalCbd,
    statusTransfer, tandaSelesai, type AttemptFinance, type Rencana, type StatusPosting,
} from "@/lib/finance-ui";
import { alasanHubungkanCbd, angka } from "@/lib/payments-ui";
import { rupiah, tgl } from "@/lib/promo-ui";
import { tanggalPanjang } from "@/lib/rekapan-nota/ui";
import { KOSONG } from "@/lib/tampil";
import { useHariBeku } from "../form-kontrol/lapangan";
import { DialogHubungkanCbd } from "../payments/HubungkanCbd";
import {
    SeparuhJalan, TidakPasti, bacaRencana, bacaSesi, buatJurnalLebihBayar, muatFinance, muatMaster, postingPurchasePayment, recordKey, selesaikanTidakPasti, simpanPembagianPotongan, simpanTujuan, tandaiCbdDitransfer, ubahStatusTransfer, urlBerkas,
    type DataFinance, type FinanceMapping, type FinanceRecord, type HasilJurnal, type MasterAccurate, type SesiAccurate,
} from "./posting";

type Saring = "semua" | "belum" | "tidak_pasti" | "terposting";
type Hasil = { tone: Exclude<Tone, "neu">; judul: string; isi?: string };
type Dialog = { jenis: "pp" | "selesai" | "belum" | "ulang" | "ditransfer" | "cbd"; key: string; /** Date.now() saat dibuka (umur attempt). */ pada: number } | null;
type Baris = { r: FinanceRecord; key: string; attempt: AttemptFinance | null; posting: StatusPosting };

const KOSONG_MAP: FinanceMapping = {};
const orang = (id?: string | null) => String(id || "").split("|").pop() || "";
/** Salinan objek tanpa satu kunci (draf per pengajuan). */
function tanpa<T>(obj: Record<string, T>, key: string): Record<string, T> {
    const next = { ...obj };
    delete next[key];
    return next;
}

export default function Finance({ permKeys, hariIni, jamServerMs }: { permKeys: string[]; hariIni: string; jamServerMs: number }) {
    const izin = useMemo(() => izinFinance(new Set(permKeys)), [permKeys]);
    const [tanggal, setTanggal] = useState(hariIni);
    const [load, muatUlang] = useLoad(useCallback(() => muatFinance(tanggal), [tanggal]));
    const [pilihKey, setPilihKey] = useState<string | null>(null);
    const [pernahPilih, setPernahPilih] = useState(false);
    const [saring, setSaring] = useState<Saring>("semua");
    const [cari, setCari] = useState("");
    const [drafTujuan, setDrafTujuan] = useState<Record<string, FinanceMapping>>({});
    const [drafTanggal, setDrafTanggal] = useState<Record<string, string>>({});
    const [bukti, setBukti] = useState<Record<string, File | null>>({});
    // Kunci lokal per baris → tanda penyelesaian saat dipasang (lepas bila muat ulang menunjukkan status final baru, lepasKunciLokal).
    const [kunciLokal, setKunciLokal] = useState<ReadonlyMap<string, string>>(new Map());
    const [hasil, setHasil] = useState<Hasil | null>(null);
    const [dialog, setDialog] = useState<Dialog>(null);
    const [menyimpan, setMenyimpan] = useState<string | null>(null);
    const [galatTujuan, setGalatTujuan] = useState<{ key: string; pesan: string } | null>(null);
    // Klik ganda / dua dialog untuk pengajuan yang sama: ref sinkron menahan kiriman kedua sejak awal (review #3 kode lama).
    const postingRef = useRef(new Set<string>());

    const data = load.data;
    const sesi = data?.sesi ?? null;
    const masterAktif = pernahPilih && Boolean(sesi?.tersambung) && !izin.tujuan;
    // Ganti database Accurate = master lain: kuncinya ikut id database sesi.
    const kunciMaster = masterAktif ? sesi?.id || "ya" : "";
    const [master, muatUlangMaster] = useLoad(useCallback(async (): Promise<Load<MasterAccurate>> => (kunciMaster ? muatMaster() : { status: "memuat" }), [kunciMaster]));

    const baris: Baris[] = useMemo(() => (data?.rows ?? []).map((r) => {
        const key = recordKey(r);
        const attempt = data?.attempts.get(key) ?? null;
        return { r, key, attempt, posting: statusPosting(r, attempt, { key, dbId: data?.sesi?.id ?? "", terbaca: !data?.attemptsGalat }) };
    }), [data]);
    const terkunci = useCallback((b: Baris) => {
        const tanda = kunciLokal.get(b.key);
        return tanda !== undefined && !lepasKunciLokal(b.r, b.posting, tanda);
    }, [kunciLokal]);

    // Tulis terkunci saat sumber memuat ulang, gagal dimuat ulang, atau status posting server tidak terbaca.
    const sumber = load.status === "memuat" && data ? "Data sedang dimuat ulang; tunggu sebentar."
        : load.status === "galat" && data ? "Data gagal dimuat ulang; yang tampil hasil sebelumnya. Muat ulang dulu."
        : data?.attemptsGalat ? "Status posting dari server tidak terbaca; muat ulang dulu."
        : undefined;

    // Tahap 3: bawaan tujuan = pemasok Faktur Pembelian di Accurate (sinkron Pembayaran) + rekening menurut rute — Bank Panin (SPPD) =
    // rekening Panin Dubai di master (satu-satunya bernama "Panin Dubai", atau satu-satunya "Panin"), Non Panin = rekening tersimpan principal ini (bukan rekening Panin).
    const rekeningPanin = useMemo(() => { const x = (master.data?.rekening ?? []).filter((o) => /panin/i.test(o.nama)); const dubai = x.filter((o) => /panin dubai/i.test(o.nama)); return dubai.length === 1 ? dubai[0] : x.length === 1 ? x[0] : undefined; }, [master.data]);
    const saranTujuan = (b: Baris): FinanceMapping => {
        const m = b.r.mapping ?? KOSONG_MAP;
        const vendorNo = b.r.vendor_accurate || m.vendorNo || "";
        const vendorName = vendorNo === m.vendorNo ? m.vendorName : master.data?.pemasok.find((o) => o.no === vendorNo)?.nama ?? "";
        const bank = ruteBankPanin(b.r.payment_method)
            ? (rekeningPanin ? { bankNo: rekeningPanin.no, bankName: rekeningPanin.nama } : { bankNo: m.bankNo, bankName: m.bankName })
            : (m.bankNo && m.bankNo !== rekeningPanin?.no ? { bankNo: m.bankNo, bankName: m.bankName } : { bankNo: "", bankName: "" });
        return vendorNo || bank.bankNo ? { ...m, vendorNo, vendorName, ...bank } : m;
    };
    const tujuanDari = (b: Baris) => drafTujuan[b.key] ?? saranTujuan(b);
    const tujuanBerubah = (b: Baris) => {
        const d = drafTujuan[b.key];
        const m = b.r.mapping ?? KOSONG_MAP;
        return Boolean(d) && ((d!.vendorNo || "") !== (m.vendorNo || "") || (d!.bankNo || "") !== (m.bankNo || ""));
    };
    const tanggalTransfer = (b: Baris) => drafTanggal[b.key] ?? (b.r.transfer_date || b.r.submitted_date || data?.date || "");
    const drafBaris = (b: Baris) => tujuanBerubah(b) || Boolean(bukti[b.key]);
    const adaDraf = baris.some(drafBaris);
    useUnsavedGuard(adaDraf);
    // "Hari ini" dihitung ulang di klien (WITA) saat tab fokus/terlihat lagi dan lewat tengah malam (owner 27 Okt, audit No 109): tanggal bayar
    // yang masih hari lama ikut pindah; tanggal pilihan user tidak ditimpa; draf/dialog terbuka tidak dipindah diam-diam (strip + tombol).
    const [tawar, setTawar] = useState<string | null>(null);
    // Hari dari jam SERVER (selisih sekali saat dibuka), bukan jam peramban (tinjauan K2 R-1).
    const [selisihJam] = useState(() => jamServerMs - Date.now());
    useHariBeku((baru, lama) => {
        if (tanggal !== lama) return;
        // Draf = tujuan/bukti, tanggal transfer yang sudah diketik, atau pengajuan yang sedang dibuka (tinjauan K2 R-2).
        if (adaDraf || dialog || pilihKey !== null || Object.keys(drafTanggal).length > 0) setTawar(baru); else setTanggal(baru);
    }, selisihJam);

    const hitung = useMemo(() => {
        const belum = baris.filter((b) => statusTransfer(b.r.status_pembayaran).label === "Belum transfer");
        const tp = baris.filter((b) => kodeTampil(b.posting.kode, terkunci(b)) === "tidak_pasti");
        const ok = baris.filter((b) => b.posting.kode === "terposting");
        const jumlah = (xs: Baris[]) => xs.reduce((t, b) => t + Number(b.r.total_nilai || 0), 0);
        return { belum, tp, ok, nBelum: jumlah(belum), nOk: jumlah(ok) };
    }, [baris, terkunci]);

    const tampil = useMemo(() => {
        const q = cari.trim();
        const pool = saring === "belum" ? hitung.belum : saring === "tidak_pasti" ? hitung.tp : saring === "terposting" ? hitung.ok : baris;
        return q ? pool.filter((b) => fuzzyMatch(b.r.principle, q) || fuzzyMatch(b.r.draft_label, q) || fuzzyMatch(b.r.invoice_concat, q) || fuzzyMatch(b.r.sppd_no || "", q)) : pool;
    }, [baris, hitung, saring, cari]);

    const terpilih = baris.find((b) => b.key === pilihKey) ?? null;
    const dialogBaris = dialog ? baris.find((b) => b.key === dialog.key) ?? null : null;

    const pilih = (key: string | null) => { setPilihKey(key); if (key) setPernahPilih(true); };
    const kunciBarisIni = (b: Baris) => kunciBaris({ posting: b.posting, izin, sumber, kunciLokal: terkunci(b) });

    /** Alasan Transfer & posting nonaktif (keadaan baris dulu, lalu kelengkapan isian). */
    const alasanPosting = (b: Baris): string | undefined => {
        const k = kunciBarisIni(b).posting;
        if (k) return k;
        if (!sesi) return data?.sesiGalat || "Sesi Accurate tidak terbaca; muat ulang.";
        if (!sesi.tersambung) return "Login dan buka database Accurate dulu.";
        const bukanLpb = b.posting.catatanTertinggal ? undefined : alasanCbd(b.r.tipe_pengajuan, b.r.lpb_terhubung);
        if (bukanLpb && b.r.tipe_pengajuan === "CBD") return bukanLpb;
        const faktur = alasanFaktur(b.r.detail_invoices) ?? bukanLpb
            ?? (b.posting.catatanTertinggal || b.r.tipe_pengajuan === "CBD" ? undefined : b.r.detail_invoices.map((d) => alasanBertandaCbd(d.invoiceNo, d.cbd)).find(Boolean));
        if (faktur) return faktur;
        if (!(Number(b.r.total_nilai) > 0)) return "Nilai dibayar 0; tidak ada yang bisa diposting.";
        const t = tujuanDari(b);
        if (!t.vendorNo || !t.bankNo) return "Pilih pemasok dan rekening bank Accurate dulu.";
        if (master.status === "galat") return "Daftar pemasok/rekening Accurate belum terbaca; muat ulang daftar.";
        if (!master.data) return "Memuat daftar pemasok/rekening Accurate…";
        if (!master.data.terpotong && (!master.data.pemasok.some((o) => o.no === t.vendorNo) || !master.data.rekening.some((o) => o.no === t.bankNo))) {
            return "Pemasok atau rekening tersimpan tidak ada di master Accurate database ini; pilih ulang.";
        }
        if (!tanggalTransfer(b)) return "Isi tanggal transfer.";
        if (!b.r.transfer_proof?.proof_id && !bukti[b.key]) return "Unggah bukti transfer.";
        return undefined;
    };

    const kunciLepas = (key: string) => setKunciLokal((s) => { const n = new Map(s); n.delete(key); return n; });
    const bersihkanDraf = (key: string) => {
        setDrafTujuan((s) => tanpa(s, key));
        setDrafTanggal((s) => tanpa(s, key));
        setBukti((s) => tanpa(s, key));
    };

    /** `tujuanDb` = database yang ditampilkan dialog posting (BL-03) dari bacaan SEGAR (dikirim sebagai expectedDatabaseId). */
    async function jalankanPosting(tujuanDb: SesiAccurate, jejakRencana: string) {
        const b = dialogBaris;
        if (!b || !data) throw new Error("Pengajuan tidak ada lagi di daftar; muat ulang.");
        if (postingRef.current.has(b.key)) return;
        if (!jejakRencana && !b.posting.catatanTertinggal) throw new Error("Rencana pelunasan belum terbaca; tidak ada yang dikirim. Tutup lalu buka lagi dialog.");
        postingRef.current.add(b.key);
        try {
            const total = rupiah(nilaiTransfer(b.r));
            const h = await postingPurchasePayment({
                record: b.r, mapping: tujuanDari(b), transferDate: tanggalTransfer(b), proofFile: bukti[b.key] ?? null, date: data.date,
                kunciLokal: () => setKunciLokal((s) => new Map(s).set(b.key, tandaSelesai(b.r))), expectedDatabaseId: tujuanDb.id, jejakRencana,
            });
            // Belum ada yang ditulis ke mana pun: dialog tetap terbuka dengan pesannya.
            if (h.jenis === "tidak_terkirim" && !h.tercatat) throw new Error(`${h.pesan} Tidak ada yang dikirim ke Accurate.`);
            setDialog(null);
            // Semua hasil yang sampai di sini sudah menyimpan tujuan (langkah 1) dan mengunggah bukti (langkah 2): draf berkas & tujuan
            // tidak berlaku lagi (bukti tersimpan dipakai bila posting ulang). Tanggal transfer dibiarkan kecuali terposting.
            setBukti((s) => tanpa(s, b.key));
            setDrafTujuan((s) => tanpa(s, b.key));
            if (h.jenis === "terposting") {
                bersihkanDraf(b.key);
                const isi = h.catatan ? "Hasil posting sebelumnya dicatat; pembayarannya tidak dikirim ulang." : `${b.r.draft_label} · ${b.r.principle}. Status transfer dan posting dimuat ulang.`;
                setHasil({ tone: h.jurnal?.jenis === "belum" ? "warn" : "pos", judul: `Terposting ${h.nomor} · ${total} · ${tujuanDb.alias || `ID ${tujuanDb.id}`}`, isi: h.jurnal ? `${isi} ${kalimatJurnal(h.jurnal)}` : isi });
            } else if (h.jenis === "sedang") {
                setHasil({ tone: "info", judul: `${b.r.draft_label} sedang diposting dari sesi atau tab lain.`, isi: `${h.pesan} Status dimuat ulang; jangan posting lagi dari sini.` });
            } else if (h.jenis === "tidak_pasti" && h.nomor) {
                // Accurate sudah menjawab nomor PP, tetapi catatan Finance tidak tersimpan: setelah muat ulang, "Catat hasil posting".
                // Putaran 2 B-1: tanpa izin selesaikan, catatan Finance yang sudah Tidak pasti hanya bisa dicatat Finance — jangan suruh
                // menekan tombol yang akan ditolak server.
                const catat = izin.selesaikan
                    ? "setelah dimuat ulang, hasil ini dicatat lewat Catat hasil posting tanpa kiriman baru; bila catatan Finance sudah Tidak pasti, hanya Finance yang berwenang mencatatnya."
                    : "setelah dimuat ulang, tekan Catat hasil posting.";
                setHasil({ tone: "warn", judul: `Hasilnya belum pasti: ${b.r.draft_label} dikunci.`, isi: `Accurate menjawab Purchase Payment ${h.nomor}, tetapi catatan Finance belum tersimpan (${h.pesan}). Jangan posting ulang: ${catat}` });
            } else if (h.jenis === "tidak_pasti") {
                setHasil({ tone: "warn", judul: `Hasilnya belum pasti: ${b.r.draft_label} dikunci.`, isi: `${h.pesan} Jangan posting ulang: Finance memeriksa Purchase Payment di Accurate lalu menyelesaikannya.` });
            } else if (h.jenis === "gagal") {
                // C11: Accurate tidak pernah "menolak" di sini — `gagal` = koneksi ke Accurate tak pernah terbentuk (not_sent).
                setHasil({ tone: "neg", judul: `Posting ${b.r.draft_label} tidak sampai ke Accurate.`, isi: `${h.pesan} Tidak ada yang tersimpan di Accurate; boleh diposting ulang setelah diperbaiki.` });
            } else {
                setHasil({ tone: "neg", judul: `Tidak ada yang dikirim ke Accurate untuk ${b.r.draft_label}.`, isi: `${h.pesan} Status tercatat Posting gagal; boleh diposting ulang setelah diperbaiki.` });
            }
            muatUlang();
        } finally {
            postingRef.current.delete(b.key);
        }
    }

    /** Jurnal kelebihan bayar yang belum ada (izin belum ada, jawaban hilang): diulang dari detail pengajuan. */
    async function jalankanJurnal(b: Baris) {
        if (!data?.sesi?.id) throw new Error("Buka database Accurate dulu.");
        const h = await buatJurnalLebihBayar(b.r, data.sesi.id);
        if (h.jenis === "belum") throw new Error(h.pesan);
        setHasil({ tone: "pos", judul: kalimatJurnal(h), isi: `${b.r.draft_label} · ${b.r.principle}.` });
        muatUlang();
    }

    /** CBD ditransfer sebelum LPB-nya datang: tanggal + bukti dicatat sekarang, postingnya menyusul (owner 16 Des 2026). */
    async function jalankanDitransfer() {
        const b = dialogBaris;
        if (!b || !data) throw new Error("Pengajuan tidak ada lagi di daftar; muat ulang.");
        try {
            await tandaiCbdDitransfer(b.r, data.date, tanggalTransfer(b), bukti[b.key] ?? null);
        } catch (e) {
            if (!(e instanceof TidakPasti)) throw e;
            setDialog(null);
            setHasil({ tone: "warn", judul: "Hasil catat transfer belum pasti.", isi: `${e.message} Data dimuat ulang; periksa statusnya sebelum mengulang.` });
            muatUlang();
            return;
        }
        setDialog(null);
        setBukti((s) => tanpa(s, b.key));
        setDrafTanggal((s) => tanpa(s, b.key));
        setHasil({ tone: "pos", judul: `CBD ${b.r.principle} ditandai sudah ditransfer ${tgl(tanggalTransfer(b))}.`, isi: "Setelah LPB-nya datang, hubungkan lalu posting." });
        muatUlang();
    }

    async function jalankanStatus(status: "Belum Transfer" | "Ajukan Ulang") {
        const b = dialogBaris;
        if (!b || !data) throw new Error("Pengajuan tidak ada lagi di daftar; muat ulang.");
        try {
            await ubahStatusTransfer(b.r, data.date, status);
        } catch (e) {
            if (!(e instanceof TidakPasti)) throw e;
            setDialog(null);
            setHasil({ tone: "warn", judul: "Hasil ubah status belum pasti.", isi: `${e.message} Data dimuat ulang; periksa statusnya sebelum mengulang.` });
            muatUlang();
            return;
        }
        setDialog(null);
        setHasil({ tone: "pos", judul: status === "Belum Transfer" ? `${b.r.draft_label} ditandai belum transfer.` : `${b.r.draft_label} dikembalikan ke Pembayaran.` });
        muatUlang();
    }

    async function jalankanSelesai(p: { ada: boolean; nomor: string; sumber: string; alasan: string }) {
        const b = dialogBaris;
        if (!b || !data) throw new Error("Pengajuan tidak ada lagi di daftar; muat ulang.");
        let nomor: string;
        try {
            nomor = await selesaikanTidakPasti({ record: b.r, date: data.date, ...p });
        } catch (e) {
            if (e instanceof SeparuhJalan) {
                setDialog(null);
                setHasil({ tone: "warn", judul: "Penyelesaian baru tercatat sebagian.", isi: `${e.message} Tutup pesan ini lalu periksa status pengajuan setelah dimuat ulang; pengajuan tetap dikunci.` });
                muatUlang();
                return;
            }
            if (!(e instanceof TidakPasti)) throw e;
            setDialog(null);
            setHasil({ tone: "warn", judul: "Hasil penyelesaian belum pasti.", isi: `${e.message} Data dimuat ulang; periksa statusnya sebelum mengulang.` });
            muatUlang();
            return;
        }
        kunciLepas(b.key);
        setDialog(null);
        setHasil(nomor
            ? { tone: "pos", judul: `${b.r.draft_label} ditandai terposting ${nomor} (diperiksa manual).` }
            : { tone: "pos", judul: `${b.r.draft_label} ditandai tidak ada di Accurate.`, isi: "Pengajuan boleh diposting ulang." });
        muatUlang();
    }

    /** Galat dilempar ke dialog (tetap terbuka). Hasil belum pasti = data dimuat ulang supaya pembagian yang tersimpan terlihat. */
    async function simpanPembagianBaris(b: Baris, rinci: Pembagian) {
        try {
            await simpanPembagianPotongan(b.r, rinci);
        } catch (e) {
            if (e instanceof TidakPasti) muatUlang();
            throw e;
        }
        setHasil({ tone: "pos", judul: `Pembagian potongan ${b.r.principle} tersimpan.`, isi: b.r.tipe_pengajuan === "CBD" ? "Nilai bayar dan nomor SPPD tidak berubah." : "Total potongan, nilai bayar, dan nomor SPPD tidak berubah." });
        muatUlang();
    }

    async function simpanTujuanBaris(b: Baris) {
        setMenyimpan(b.key);
        setGalatTujuan(null);
        try {
            await simpanTujuan(b.r, tujuanDari(b));
            setDrafTujuan((s) => tanpa(s, b.key));
            setHasil({ tone: "pos", judul: `Tujuan ${b.r.principle} tersimpan.`, isi: "Berlaku untuk pengajuan principal ini berikutnya." });
            muatUlang();
        } catch (e) {
            const tidakPasti = e instanceof TidakPasti;
            setGalatTujuan({ key: b.key, pesan: tidakPasti ? `${e.message} Hasil simpan belum pasti; data dimuat ulang.` : e instanceof Error ? e.message : "Tujuan gagal disimpan." });
            if (tidakPasti) muatUlang();
        } finally {
            setMenyimpan(null);
        }
    }

    const memuatAwal = load.status === "memuat" && !data;
    const kosongHari = data && data.rows.length === 0;

    const daftar = (
        <div className="fi-sect" style={{ borderRadius: 0, boxShadow: "none" }}>
            <header>
                <h2>Pengajuan</h2>
                <span>{data ? `${tampil.length}${tampil.length !== baris.length ? ` dari ${baris.length}` : ""}` : ""}{load.status === "memuat" && data ? " · memperbarui…" : ""}</span>
            </header>
            <div className="fi-sect-in">
                <FormField label="Cari">{(a11y) => <input {...a11y} className="fi-input" type="search" placeholder="Principal, draf, faktur, SPPD" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField>
            </div>
            {memuatAwal ? <div className="fi-sect-in"><Skeleton rows={6} label="Memuat pengajuan" /></div>
                : load.status === "galat" && !data ? <ErrorState title="Server Pembayaran tidak menjawab" message={`${load.error ?? ""} Data di Accurate tidak berubah.`} onRetry={muatUlang} />
                : kosongHari ? <EmptyState title={`Tidak ada pengajuan untuk ${tanggalPanjang(data.date)}`} message="Pengajuan muncul di sini setelah diajukan dari Pembayaran dan SPPD dengan tanggal bayar ini. Ganti tanggal untuk melihat hari lain." />
                : tampil.length === 0 ? <EmptyState title="Tidak ada pengajuan yang sesuai saringan" message="Ubah kata kunci atau pilih kartu Semua." />
                : (
                    <ul className="fi-list" style={{ display: "block" }} aria-label="Daftar pengajuan">
                        {tampil.map((b) => {
                            const pt = LABEL_POSTING[kodeTampil(b.posting.kode, terkunci(b))];
                            const t = tujuanDari(b);
                            return (
                                <li key={b.key} className="fi-wl-row">
                                    <ListItem current={pilihKey === b.key} onClick={() => pilih(b.key)}
                                        doc={b.r.draft_label} amount={<span className="fi-tnum">{rupiah(b.r.total_nilai)}</span>}
                                        title={`${b.r.principle} · ${b.r.tipe_pengajuan} · ${b.r.sppd_no || "tanpa SPPD"} · ${b.r.detail_invoices?.length ?? 0} faktur`}
                                        meta={`${statusTransfer(b.r.status_pembayaran, b.r.transfer_date).label}${t.vendorNo && t.bankNo ? "" : " · tujuan belum dipetakan"}${b.r.tipe_pengajuan === "CBD" && !b.r.lpb_terhubung ? " · menunggu LPB" : ""}${drafBaris(b) ? " · draf" : ""}`}
                                        badge={<StatusBadge tone={pt.tone} busy={b.posting.kode === "sedang"}>{pt.label}{b.posting.nomor ? ` ${b.posting.nomor}` : ""}</StatusBadge>} />
                                </li>
                            );
                        })}
                    </ul>
                )}
            {data && <div className="fi-sect-in"><p className="fi-small fi-subtle">Total tanggal ini <b className="fi-tnum">{rupiah(data.total)}</b> · status transfer dan status posting dipisah.</p></div>}
        </div>
    );

    const detail = !terpilih || !data ? (
        <EmptyState title="Pilih pengajuan di daftar" message="Ringkasan, tujuan di Accurate, transfer, dan posting tampil di sini." />
    ) : (
        <Detail key={terpilih.key} b={terpilih} data={data} kunci={kunciBarisIni(terpilih)} alasanPosting={alasanPosting(terpilih)} kunciLokal={terkunci(terpilih)}
            alasanHubungkan={alasanHubungkanCbd(permKeys) ?? (terpilih.posting.kode === "belum" || terpilih.posting.kode === "gagal" ? undefined : kunciBarisIni(terpilih).posting)}
            tujuan={tujuanDari(terpilih)} tujuanBerubah={tujuanBerubah(terpilih)} tanggalTransfer={tanggalTransfer(terpilih)} bukti={bukti[terpilih.key] ?? null}
            master={master} masterAktif={masterAktif} izin={izin} menyimpan={menyimpan === terpilih.key} galatTujuan={galatTujuan?.key === terpilih.key ? galatTujuan.pesan : undefined}
            onTujuan={(t) => setDrafTujuan((s) => ({ ...s, [terpilih.key]: { ...tujuanDari(terpilih), ...t } }))}
            onTanggal={(v) => setDrafTanggal((s) => ({ ...s, [terpilih.key]: v }))}
            onBukti={(f) => setBukti((s) => ({ ...s, [terpilih.key]: f }))}
            onSimpanTujuan={() => simpanTujuanBaris(terpilih)} onMuatMaster={muatUlangMaster} onPembagian={(p) => simpanPembagianBaris(terpilih, p)} onJurnal={() => jalankanJurnal(terpilih)}
            onDialog={(jenis) => setDialog({ jenis, key: terpilih.key, pada: Date.now() })} />
    );

    const kartu: Array<{ k: Saring; label: string; n: number | null; kecil?: string; tone?: Tone }> = [
        { k: "semua", label: "Semua pengajuan", n: data ? baris.length : null, kecil: data ? rupiah(data.total) : undefined },
        { k: "belum", label: "Belum transfer", n: data ? hitung.belum.length : null, kecil: data ? rupiah(hitung.nBelum) : undefined },
        { k: "tidak_pasti", label: "Posting tidak pasti", n: data ? hitung.tp.length : null, kecil: "diselesaikan Finance", tone: hitung.tp.length ? "warn" : undefined },
        { k: "terposting", label: "Terposting", n: data ? hitung.ok.length : null, kecil: data ? rupiah(hitung.nOk) : undefined },
    ];

    return (
        <div className="fi-page" style={{ paddingBottom: 0 }}>
            <header className="fi-page-head">
                <nav aria-label="Jejak halaman"><ol className="fi-crumb"><li><span>Keuangan</span></li><li><span aria-current="page">Finance</span></li></ol></nav>
                <div className="fi-page-bar">
                    <h1>Finance</h1>
                    {sesi?.tersambung
                        ? <StatusBadge tone="info">Database Accurate: {sesi.alias || `ID ${sesi.id}`}</StatusBadge>
                        : data ? <StatusBadge tone="warn">{sesi ? "Belum terhubung ke database Accurate" : "Sesi Accurate tidak terbaca"}</StatusBadge> : null}
                    <span className="fi-spacer" />
                    <label className="fi-small" htmlFor="fin-tanggal">Tanggal bayar (WITA)</label>
                    <input id="fin-tanggal" className="fi-input" type="date" value={tanggal} onChange={(e) => { if (e.target.value) setTanggal(e.target.value); }} />
                    <Button icon={<RefreshCw className="fi-icon" aria-hidden />} busy={load.status === "memuat" && Boolean(data)} onClick={muatUlang}>Muat ulang</Button>
                    <Button icon={<Download className="fi-icon" aria-hidden />} disabled={Boolean(izin.ekspor)} disabledReason={izin.ekspor}
                        onClick={() => window.open(urlBerkas(`/payments/finance/export?from=${encodeURIComponent(data?.date || tanggal)}&to=${encodeURIComponent(data?.date || tanggal)}`), "_blank")}>Ekspor Excel</Button>
                </div>
                <p>Pengajuan pembayaran ke principal per tanggal bayar. Transfer ditandai di sini dan Purchase Payment diposting ke Accurate dalam satu langkah lewat server (dicatat per percobaan; posting ganda ditolak).</p>
                {izin.ekspor && <p className="fi-small fi-why">{izin.ekspor}</p>}
            </header>

            {hasil && <MessageStrip tone={hasil.tone} title={hasil.judul} onClose={() => setHasil(null)}>{hasil.isi}</MessageStrip>}
            {tawar && tawar !== tanggal && (
                <MessageStrip tone="info" title={`Hari sudah berganti ke ${tanggalPanjang(tawar)}.`} onClose={() => setTawar(null)}>
                    Tanggal bayar tetap {tanggalPanjang(tanggal)} karena ada pengajuan yang sedang dibuka atau isian yang belum disimpan.{" "}
                    <Button variant="tertiary" onClick={() => { setTanggal(tawar); setTawar(null); }}>Pindah ke hari ini</Button>
                </MessageStrip>
            )}
            {data && data.cbdTerbuka.some((x) => x.date !== data.date) && (
                <MessageStrip tone="info" title={`${data.cbdTerbuka.filter((x) => x.date !== data.date).length} CBD di tanggal bayar lain belum diposting.`}>
                    {data.cbdTerbuka.filter((x) => x.date !== data.date).slice(0, 5).map((x) => (
                        <Button key={`${x.submission_id}|${x.principle}`} variant="tertiary" onClick={() => { setTanggal(x.date); setPilihKey(null); }}>
                            {`${x.principle} · ${tgl(x.date)} · ${rupiah(x.total)} · ${x.lpb ? `${x.lpb} LPB terhubung` : "belum ada LPB"}`}
                        </Button>
                    ))}
                </MessageStrip>
            )}
            {data && data.lpbLepas.length > 0 && (
                <MessageStrip tone="warn" title={`${data.lpbLepas.length} LPB bertanda CBD belum dihubungkan (${rupiah(data.lpbLepas.reduce((t, x) => t + x.nilai, 0))}).`}>
                    {data.lpbLepas.slice(0, 5).map((x) => `${x.no_lpb} ${x.principle} (${x.cbd}${x.diajukan ? ", terlanjur diajukan" : ""})`).join(", ")}{data.lpbLepas.length > 5 ? `, dan ${data.lpbLepas.length - 5} lainnya` : ""}. Buka pengajuan CBD-nya lalu tekan Hubungkan LPB{data.lpbLepas.some((x) => x.diajukan) ? "; yang terlanjur diajukan dikembalikan ke Pembayaran dulu" : ""}.
                </MessageStrip>
            )}
            {load.status === "galat" && data && <MessageStrip tone="neg" title="Gagal memuat ulang pengajuan.">{load.error} Yang tampil hasil sebelumnya; aksi tulis dikunci. <Button variant="tertiary" onClick={muatUlang}>Coba lagi</Button></MessageStrip>}
            {data?.attemptsGalat && <MessageStrip tone="warn" title="Status posting dari server tidak terbaca.">{data.attemptsGalat} Posting dan penyelesaian dikunci sampai statusnya terbaca. <Button variant="tertiary" onClick={muatUlang}>Muat ulang</Button></MessageStrip>}

            {memuatAwal ? <div className="fi-panel"><Skeleton rows={2} label="Memuat ringkasan" /></div> : load.status === "galat" && !data ? null : (
                <div className="fi-kcards" role="group" aria-label="Saring menurut status">
                    {kartu.map((k) => (
                        <button key={k.k} type="button" className="fi-kc" aria-pressed={saring === k.k} data-tone={k.tone} onClick={() => setSaring(k.k)}>
                            <span>{k.label}</span><b>{k.n ?? KOSONG}</b>{k.kecil && <small>{k.kecil}</small>}
                        </button>
                    ))}
                </div>
            )}

            <FlexibleColumnLayout list={daftar} detail={detail} detailOpen={Boolean(terpilih)} onBack={() => pilih(null)} listLabel="Daftar pengajuan" detailLabel="Detail pengajuan" />

            {dialogBaris && (
                <>
                    <DialogPosting open={dialog?.jenis === "pp"} onClose={() => setDialog(null)} b={dialogBaris} dbDimuat={sesi?.id ?? ""}
                        tujuan={tujuanDari(dialogBaris)} tanggalTransfer={tanggalTransfer(dialogBaris)} bukti={bukti[dialogBaris.key] ?? null}
                        blokir={alasanPosting(dialogBaris)} onConfirm={jalankanPosting} />
                    {dialog?.jenis === "cbd" && <DialogHubungkanCbd submissionId={dialogBaris.r.submission_id} principle={dialogBaris.r.principle} alasan={alasanHubungkanCbd(permKeys)} onClose={() => setDialog(null)}
                        onSelesai={(pesan, tidakPasti) => { setDialog(null); setHasil(tidakPasti ? { tone: "warn", judul: "Hubungan CBD belum pasti tersimpan.", isi: pesan } : { tone: "pos", judul: pesan }); muatUlang(); }} />}
                    <ConfirmDialog open={dialog?.jenis === "ditransfer"} onClose={() => setDialog(null)} tag="Status transfer" title={`Tandai CBD ${dialogBaris.r.principle} sudah ditransfer?`}
                        confirmLabel="Tandai sudah ditransfer" onConfirm={jalankanDitransfer}
                        confirmDisabled={kunciBarisIni(dialogBaris).status ?? izin.bukti ?? (!tanggalTransfer(dialogBaris) ? "Isi tanggal transfer." : !dialogBaris.r.transfer_proof?.proof_id && !bukti[dialogBaris.key] ? "Unggah bukti transfer." : undefined)}
                        facts={[
                            ["Pengajuan", `${dialogBaris.r.draft_label} · ${rupiah(dialogBaris.r.total_nilai)}`],
                            ["Tanggal transfer", tanggalTransfer(dialogBaris) ? tanggalPanjang(tanggalTransfer(dialogBaris)) : KOSONG],
                            ["Bukti", dialogBaris.r.transfer_proof?.original_filename || bukti[dialogBaris.key]?.name || KOSONG],
                            ["Accurate", "Tidak ada yang dikirim. Diposting setelah LPB-nya datang dan dihubungkan."],
                        ]} />
                    <ConfirmDialog open={dialog?.jenis === "belum" || dialog?.jenis === "ulang"} onClose={() => setDialog(null)} tag="Status transfer"
                        title={dialog?.jenis === "ulang" ? `Kembalikan ${dialogBaris.r.draft_label} ke Pembayaran?` : `Tandai ${dialogBaris.r.draft_label} belum transfer?`}
                        confirmLabel={dialog?.jenis === "ulang" ? "Kembalikan ke Pembayaran" : "Tandai belum transfer"}
                        confirmDisabled={kunciBarisIni(dialogBaris).status ?? (dialog?.jenis === "ulang" ? alasanUlangCbd(dialogBaris.r) : undefined)}
                        facts={[
                            ["Pengajuan", `${dialogBaris.r.draft_label} · ${dialogBaris.r.principle} · ${rupiah(dialogBaris.r.total_nilai)}`],
                            ["Status sekarang", statusTransfer(dialogBaris.r.status_pembayaran, dialogBaris.r.transfer_date).label],
                            ["Akibat", dialog?.jenis === "ulang"
                                ? "Rekaman pengajuan ini terbuka lagi di Pembayaran untuk diubah lalu diajukan ulang; Finance tidak memprosesnya sampai diajukan lagi."
                                : "Status transfer kembali Belum transfer. Tidak ada yang dikirim ke Accurate."],
                        ]}
                        onConfirm={() => jalankanStatus(dialog?.jenis === "ulang" ? "Ajukan Ulang" : "Belum Transfer")}>
                        {kunciBarisIni(dialogBaris).status && <p className="fi-small fi-why">{kunciBarisIni(dialogBaris).status}</p>}
                    </ConfirmDialog>
                    <DialogSelesai open={dialog?.jenis === "selesai"} onClose={() => setDialog(null)} b={dialogBaris} data={data!} dibuka={dialog?.pada ?? 0}
                        blokir={kunciBarisIni(dialogBaris).selesaikan} onConfirm={jalankanSelesai} />
                </>
            )}
        </div>
    );
}

type DetailProps = {
    b: Baris; data: DataFinance; kunci: ReturnType<typeof kunciBaris>; alasanPosting?: string; alasanHubungkan?: string; kunciLokal: boolean;
    tujuan: FinanceMapping; tujuanBerubah: boolean; tanggalTransfer: string; bukti: File | null;
    master: Load<MasterAccurate>; masterAktif: boolean; izin: ReturnType<typeof izinFinance>; menyimpan: boolean; galatTujuan?: string;
    onTujuan: (t: FinanceMapping) => void; onTanggal: (v: string) => void; onBukti: (f: File | null) => void;
    onSimpanTujuan: () => Promise<void>; onPembagian: (p: Pembagian) => Promise<void>; onJurnal: () => Promise<void>; onMuatMaster: () => void; onDialog: (jenis: NonNullable<Dialog>["jenis"]) => void;
};

type Pembagian = { klaim: number; pembelian: number };
const sen = (x: number) => Math.round(x * 100) / 100;
const teksAngka = (x: number) => sen(x).toLocaleString("id-ID", { maximumFractionDigits: 2 });

/** Bagi total potongan pengajuan ke klaim / potongan pembelian: mengisi satu kolom menghitung kolom lainnya, jadi totalnya selalu tetap.
 *  CBD: uangnya sudah keluar sebelum LPB datang, jadi totalnya bebas diisi; posting tetap menuntut LPB = transfer + potongan (bagiCbd). */
function DialogPembagian({ r, kini, open, onClose, onSimpan }: { r: FinanceRecord; kini: Pembagian; open: boolean; onClose: () => void; onSimpan: (p: Pembagian) => Promise<void> }) {
    const total = sen(Number(r.total_potongan || 0));
    const cbd = r.tipe_pengajuan === "CBD";
    const tagihan = r.lpb_terhubung ? r.detail_invoices.reduce((t, d) => t + Number(d.paymentAmount || 0), 0) : 0;
    const [isi, setIsi] = useState({ klaim: teksAngka(kini.klaim), pembelian: teksAngka(kini.pembelian) });
    const ubah = (k: keyof Pembagian, teks: string) => {
        const n = angka(teks);
        const lain = k === "klaim" ? "pembelian" : "klaim";
        setIsi((s) => ({ ...s, [k]: teks, ...(!cbd && n >= 0 && n <= total ? { [lain]: teksAngka(total - n) } : {}) }));
    };
    const baru = { klaim: sen(angka(isi.klaim)), pembelian: sen(angka(isi.pembelian)) };
    const galat = !(baru.klaim >= 0 && baru.pembelian >= 0) ? "Isi kedua potongan dengan angka rupiah, tidak boleh minus."
        : !cbd && Math.abs(baru.klaim + baru.pembelian - total) > 0.005 ? `Jumlah keduanya harus ${rupiah(total)}.`
        : baru.klaim === sen(kini.klaim) && baru.pembelian === sen(kini.pembelian) ? "Belum ada perubahan pembagian." : undefined;
    return (
        <ConfirmDialog open={open} onClose={onClose} tag="Potongan" title={cbd ? `Ubah potongan CBD ${r.principle}?` : `Ubah pembagian potongan ${r.principle}?`} confirmLabel={cbd ? "Simpan potongan" : "Simpan pembagian"} confirmDisabled={galat}
            facts={[
                ...(cbd ? [
                    ...(tagihan ? [["LPB terhubung", rupiah(tagihan)] as [string, ReactNode], ["Selisih yang perlu dijelaskan", rupiah(Math.max(0, sen(tagihan - r.total_nilai)))] as [string, ReactNode]] : []),
                    ["Total potongan", `${rupiah(total)} → ${rupiah(sen((baru.klaim || 0) + (baru.pembelian || 0)))}`] as [string, ReactNode],
                ] : [["Total potongan", `${rupiah(total)} (tetap)`] as [string, ReactNode]]),
                ["Nilai bayar dan SPPD", `${rupiah(r.total_nilai)} · ${r.sppd_no || "tanpa SPPD"} (tetap)`],
                ["Accurate", "Tidak ada yang dikirim; pembagian ini dipakai saat Transfer & posting."],
            ]}
            onConfirm={async () => { await onSimpan(baru); onClose(); }}>
            <div className="fi-formgrid">
                {(["klaim", "pembelian"] as const).map((k) => (
                    <FormField key={k} label={k === "klaim" ? "Potongan klaim" : "Potongan pembelian"} required help={`Akun ${AKUN_POTONGAN[k].no} ${AKUN_POTONGAN[k].nama}`}>
                        {(a11y) => <input {...a11y} className="fi-input fi-tnum" inputMode="decimal" value={isi[k]} onChange={(e) => ubah(k, e.target.value)} />}
                    </FormField>
                ))}
            </div>
        </ConfirmDialog>
    );
}

/** Panel detail satu pengajuan (Object Page ringkas): ringkasan, tagihan, tujuan, transfer, posting, aksi. */
function Detail(p: DetailProps) {
    const { b, data, kunci } = p;
    const r = b.r;
    const kode = kodeTampil(b.posting.kode, p.kunciLokal);
    const tr = statusTransfer(r.status_pembayaran, r.transfer_date);
    const pt = LABEL_POSTING[kode];
    const a = b.attempt;
    const sesi = data.sesi;
    const db = (id: string) => (id && sesi?.id === id ? sesi.alias || `ID ${id}` : id ? `ID ${id}` : KOSONG);
    const tujuanTerkunci = kunci.tujuan;
    const [konfirmTujuan, setKonfirmTujuan] = useState(false);
    const [bagi, setBagi] = useState(false);
    const bagian = (k: keyof Pembagian) => (r.detail_invoices || []).reduce((t, d) => t + Number(d.potonganRinci?.[k] || 0), 0);
    const cbd = r.tipe_pengajuan === "CBD";
    const pembagian: Pembagian = cbd ? { klaim: r.potongan_rinci?.klaim ?? 0, pembelian: r.potongan_rinci?.pembelian ?? 0 } : { klaim: bagian("klaim"), pembelian: bagian("pembelian") };
    // Catatan tertinggal = Accurate sudah terposting walau ledger belum: pembagian tidak boleh berubah lagi.
    const alasanBagi = kode === "terposting" ? "Sudah terposting di Accurate; pembagian potongan tidak diubah lagi." : kunci.posting;
    const lama = r.mapping ?? KOSONG_MAP;
    const pemasokTeks = (m: FinanceMapping) => (m.vendorNo ? `${m.vendorNo} · ${m.vendorName || ""}` : "Belum dipetakan");
    const rekeningTeks = (m: FinanceMapping) => (m.bankNo ? `${m.bankNo} · ${m.bankName || ""}` : "Belum dipetakan");
    const alasanSimpan = tujuanTerkunci ?? (!p.tujuanBerubah ? "belum ada perubahan tujuan." : !p.tujuan.vendorNo || !p.tujuan.bankNo ? "pilih pemasok dan rekening dulu." : undefined);
    const postingTerkunci = Boolean(kunci.posting) && !(kode === "terposting" && b.posting.catatanTertinggal);
    const catatan = catatanPosting(kode, r.accurate_post_error || a?.message || "", r.accurate_post_status_raw || "");
    const sudahBelum = statusTransfer(r.status_pembayaran).label === "Belum transfer";
    const opsi = (daftar: Array<{ no: string; nama: string }>, nilai?: string, nama?: string) => {
        const ada = !nilai || daftar.some((o) => o.no === nilai);
        return (
            <>
                <option value="">Pilih dari Accurate…</option>
                {!ada && <option value={nilai}>{`${nilai} · ${nama || ""} (tidak ada di master Accurate)`}</option>}
                {daftar.map((o) => <option key={o.no} value={o.no}>{`${o.no} · ${o.nama}`}</option>)}
            </>
        );
    };

    const alasanUlang = kunci.status ?? alasanUlangCbd(r);
    const alasanLain = [
        !kunci.status && alasanUlang && `Kembalikan ke Pembayaran: ${alasanUlang}`,
        kunci.status && `Kembalikan / tandai belum transfer: ${kunci.status}`,
        !kunci.status && sudahBelum && "Tandai belum transfer: status sudah Belum transfer.",
        kode === "tidak_pasti" && kunci.selesaikan && `Selesaikan: ${kunci.selesaikan}`,
    ].filter(Boolean) as string[];
    const label = b.posting.catatanTertinggal ? "Catat hasil posting…" : "Transfer & posting…";

    let tujuanIsi: ReactNode;
    if (p.izin.tujuan || !sesi?.tersambung || !p.masterAktif) {
        tujuanIsi = (
            <>
                <KeyValues items={[["Pemasok", p.tujuan.vendorNo ? `${p.tujuan.vendorNo} · ${p.tujuan.vendorName || ""}` : "Belum dipetakan"], ["Rekening bank", p.tujuan.bankNo ? `${p.tujuan.bankNo} · ${p.tujuan.bankName || ""}` : "Belum dipetakan"]]} />
                <p className="fi-small fi-why">{p.izin.tujuan ?? (!sesi?.tersambung ? "Pilihan pemasok dan rekening butuh database Accurate yang terbuka." : "")}</p>
            </>
        );
    } else if (p.master.status === "galat" && !p.master.data) {
        tujuanIsi = <ErrorState title="Daftar pemasok/rekening Accurate gagal dimuat" message={`${p.master.error ?? ""} Tujuan tersimpan: ${p.tujuan.vendorNo || KOSONG} / ${p.tujuan.bankNo || KOSONG}.`} onRetry={p.onMuatMaster} />;
    } else if (!p.master.data) {
        tujuanIsi = <Skeleton rows={2} label="Memuat daftar pemasok dan rekening Accurate" />;
    } else {
        const m = p.master.data;
        const vendorAsing = Boolean(p.tujuan.vendorNo) && !m.pemasok.some((o) => o.no === p.tujuan.vendorNo);
        const bankAsing = Boolean(p.tujuan.bankNo) && !m.rekening.some((o) => o.no === p.tujuan.bankNo);
        tujuanIsi = (
            <>
                <FormField label="Pemasok" required error={vendorAsing && !m.terpotong ? "Pemasok ini tidak ada di master Accurate database ini." : undefined}
                    help={`Berlaku untuk semua pengajuan ${r.principle}.`}>
                    {(a11y) => <select {...a11y} className="fi-input" value={p.tujuan.vendorNo || ""} disabled={Boolean(tujuanTerkunci)}
                        onChange={(e) => p.onTujuan({ vendorNo: e.target.value, vendorName: m.pemasok.find((o) => o.no === e.target.value)?.nama || "" })}>
                        {opsi(m.pemasok, p.tujuan.vendorNo, p.tujuan.vendorName)}</select>}
                </FormField>
                <FormField label="Rekening bank" required help={m.rekeningTerbatas ? "Hanya rekening yang pernah dipakai membayar. Masuk ulang Accurate di Sesi Accurate satu kali untuk melihat semua rekening." : "Akun Kas & Bank aktif di Accurate."} error={bankAsing && !m.terpotong ? (m.rekeningTerbatas ? "Rekening ini belum pernah dipakai pelunasan pembelian di database Accurate ini." : "Rekening ini bukan akun Kas & Bank aktif di database Accurate ini.") : !p.tujuan.bankNo ? "Rekening wajib sebelum posting." : undefined}>
                    {(a11y) => <select {...a11y} className="fi-input" value={p.tujuan.bankNo || ""} disabled={Boolean(tujuanTerkunci)}
                        onChange={(e) => p.onTujuan({ bankNo: e.target.value, bankName: m.rekening.find((o) => o.no === e.target.value)?.nama || "" })}>
                        {opsi(m.rekening, p.tujuan.bankNo, p.tujuan.bankName)}</select>}
                </FormField>
                {m.terpotong && <p className="fi-small fi-subtle">Daftar pemasok Accurate dipotong pada 1.000 baris; pilihan di luar daftar tidak diperiksa.</p>}
                {p.galatTujuan && <MessageStrip tone="neg" title={saringCatatan(p.galatTujuan) || "Tujuan gagal disimpan."} />}
                <div className="fi-btnrow">
                    <Button icon={<Save className="fi-icon" aria-hidden />} busy={p.menyimpan} disabled={Boolean(alasanSimpan)} disabledReason={alasanSimpan} onClick={() => setKonfirmTujuan(true)}>Simpan tujuan…</Button>
                    <Button variant="tertiary" icon={<RefreshCw className="fi-icon" aria-hidden />} onClick={p.onMuatMaster}>Muat ulang daftar</Button>
                </div>
                {alasanSimpan && !p.menyimpan && <p className="fi-small fi-why">Simpan tujuan: {alasanSimpan}</p>}
                {/* No 11: pemetaan berlaku untuk semua pengajuan principal ini, jadi nilai lama → baru dikonfirmasi dulu. */}
                <ConfirmDialog open={konfirmTujuan} onClose={() => setKonfirmTujuan(false)} tag="Tujuan pembayaran"
                    title={`Simpan tujuan pembayaran ${r.principle}?`} confirmLabel="Simpan tujuan" confirmDisabled={alasanSimpan}
                    facts={[
                        ["Pemasok", `${pemasokTeks(lama)} → ${pemasokTeks(p.tujuan)}`],
                        ["Rekening bank", `${rekeningTeks(lama)} → ${rekeningTeks(p.tujuan)}`],
                        ["Berlaku untuk", `Semua pengajuan ${r.principle} berikutnya`],
                        ["Accurate", "Tidak ada yang dikirim ke Accurate; posting tetap lewat Transfer & posting."],
                    ]}
                    onConfirm={async () => { await p.onSimpanTujuan(); setKonfirmTujuan(false); }} />
            </>
        );
    }

    return (
        <div style={{ display: "grid", gap: 12 }}>
            <ObjectPageHeader headingLevel={2} title={`${r.draft_label} · ${r.principle}`} draft={p.tujuanBerubah}
                status={<><StatusBadge tone={tr.tone}>{tr.label}</StatusBadge> <StatusBadge tone={pt.tone} busy={kode === "sedang"}>{pt.label}{b.posting.nomor ? ` ${b.posting.nomor}` : ""}</StatusBadge></>}
                attributes={[
                    { label: "SPPD", value: r.sppd_no || KOSONG },
                    { label: "Jenis", value: `${r.tipe_pengajuan}${r.payment_method ? ` · ${r.payment_method}` : ""}` },
                    { label: "Tanggal bayar", value: tgl(r.submitted_date) },
                ]} />

            {kode === "tidak_pasti" && (
                <MessageStrip tone="warn" title="Posting tidak pasti; pengajuan dikunci.">
                    {catatan || "Hasil posting terakhir belum pasti."} Jangan posting ulang sebelum Finance memeriksa Purchase Payment di Accurate.
                </MessageStrip>
            )}
            {kode === "sedang" && <MessageStrip tone="info" title="Sedang diposting dari sesi atau tab lain.">{a ? `Dimulai ${a.createdAtWita} WITA oleh ${a.actorName || "user lain"}.` : ""} Muat ulang beberapa saat lagi.</MessageStrip>}
            {kode === "gagal" && catatan && <MessageStrip tone="neg" title={catatan} />}
            {kode === "tak_terbaca" && <MessageStrip tone="warn" title="Status posting tidak terbaca.">Belum diketahui apakah pengajuan ini sudah diposting; posting dan ubah status dikunci sampai dimuat ulang.</MessageStrip>}

            <Section title="Ringkasan">
                <div className="fi-sect-in">
                    <KeyValues items={[
                        ["Total faktur", <span key="f" className="fi-tnum">{rupiah(r.total_invoice)}</span>],
                        ["Potongan", <span key="p" className="fi-tnum">{rupiah(r.total_potongan)}</span>],
                        ...(["klaim", "pembelian"] as const).filter((k) => pembagian[k] > 0)
                            .map((k) => [AKUN_POTONGAN[k].nama, <span key={k} className="fi-tnum">{rupiah(sen(pembagian[k]))}</span>] as [string, ReactNode]),
                        ["Dibayar", <b key="d" className="fi-tnum">{rupiah(r.total_nilai)}</b>],
                        ...(r.keterangan ? [["Keterangan", r.keterangan] as [string, ReactNode]] : []),
                    ]} />
                    {((r.tipe_pengajuan === "LPB" && sen(Number(r.total_potongan)) > 0) || (cbd && Boolean(r.lpb_terhubung))) && (
                        <div className="fi-btnrow">
                            <Button variant="tertiary" disabled={Boolean(alasanBagi)} disabledReason={alasanBagi} onClick={() => setBagi(true)}>{cbd ? "Ubah potongan CBD…" : "Ubah pembagian potongan…"}</Button>
                            {bagi && <DialogPembagian r={r} kini={pembagian} open onClose={() => setBagi(false)} onSimpan={p.onPembagian} />}
                        </div>
                    )}
                </div>
            </Section>

            <Section title={r.lpb_terhubung ? "LPB terhubung" : "Tagihan"} subtitle={`${r.detail_invoices?.length ?? 0} faktur`}>
                <div className="fi-sect-in">
                    {cbd && (
                        <>
                            {r.lpb_terhubung ? <KeyValues items={[
                                ["Invoice performa", (r.performa ?? []).map((x) => x.nomor).join(", ") || KOSONG],
                                ["Total tagihan LPB", <b key="l" className="fi-tnum">{rupiah(r.detail_invoices.reduce((t, d) => t + Number(d.paymentAmount || 0), 0))}</b>],
                            ]} /> : <MessageStrip tone="info" title="CBD ini belum dihubungkan ke LPB.">Yang tampil invoice performanya. Setelah barang datang dan LPB-nya dibuat di Accurate, hubungkan di sini.</MessageStrip>}
                            <div className="fi-btnrow">
                                <Button variant="tertiary" disabled={Boolean(p.alasanHubungkan)} disabledReason={p.alasanHubungkan} onClick={() => p.onDialog("cbd")}>{r.lpb_terhubung ? "Ubah LPB terhubung…" : "Hubungkan LPB…"}</Button>
                            </div>
                            {p.alasanHubungkan && <p className="fi-small fi-why">{p.alasanHubungkan}</p>}
                        </>
                    )}
                    {alasanFaktur(r.detail_invoices) && <MessageStrip tone="warn" title={alasanFaktur(r.detail_invoices)!} />}
                    <ul className="fi-list" style={{ display: "block" }} aria-label="Faktur dibayar">
                        {(r.detail_invoices || []).map((d, i) => (
                            <li key={`${d.record_id}-${i}`} className="fi-li" style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                                <span className="grid">
                                    <span className="fi-mono">{d.invoiceNo || "(kosong)"}</span>
                                    {d.invoicePrincipal && d.invoicePrincipal !== d.invoiceNo && <span className="fi-small fi-subtle">Invoice {d.invoicePrincipal}</span>}
                                </span>
                                <span className="grid" style={{ justifyItems: "end" }}>
                                    <b className="fi-tnum">{rupiah(d.paymentAmount)}</b>
                                    {sen(Number(d.potongan)) > 0 && <span className="fi-small fi-subtle fi-tnum">potongan {rupiah(Number(d.potongan))}{Object.keys(d.potonganRinci ?? {}).length ? "" : " · jenis belum diisi"}</span>}
                                    {Object.entries(d.potonganRinci ?? {}).map(([k, n]) => <span key={k} className="fi-small fi-subtle fi-tnum">{AKUN_POTONGAN[k]?.nama ?? k} {rupiah(n)}</span>)}
                                </span>
                            </li>
                        ))}
                    </ul>
                </div>
            </Section>

            <Section title="Tujuan di Accurate" subtitle={sesi?.tersambung ? `Database ${sesi.alias || `ID ${sesi.id}`}` : undefined}>
                <div className="fi-sect-in" style={{ display: "grid", gap: 12 }}>{tujuanIsi}</div>
            </Section>

            <Section title="Transfer">
                <div className="fi-sect-in" style={{ display: "grid", gap: 12 }}>
                    <FormField label="Tanggal transfer" required>
                        {(a11y) => <input {...a11y} className="fi-input" type="date" value={p.tanggalTransfer} disabled={postingTerkunci} onChange={(e) => p.onTanggal(e.target.value)} />}
                    </FormField>
                    {r.transfer_proof?.proof_id ? (
                        <KeyValues items={[["Bukti tersimpan", r.transfer_proof.url
                            ? <a key="b" href={urlBerkas(r.transfer_proof.url)} target="_blank" rel="noreferrer">{r.transfer_proof.original_filename || r.transfer_proof.stored_filename}</a>
                            : r.transfer_proof.original_filename || r.transfer_proof.stored_filename || "ada"]]} />
                    ) : (
                        <FormField label="Bukti transfer" required help="PDF, JPG, atau PNG. Diunggah saat Transfer & posting.">
                            {(a11y) => <input {...a11y} className="fi-input" type="file" accept=".pdf,.jpg,.jpeg,.png" disabled={postingTerkunci}
                                onChange={(e) => p.onBukti(e.target.files?.[0] ?? null)} />}
                        </FormField>
                    )}
                    {cbd && sudahBelum && (
                        <div className="fi-btnrow">
                            <Button disabled={Boolean(kunci.status ?? p.izin.bukti)} disabledReason={kunci.status ?? p.izin.bukti} onClick={() => p.onDialog("ditransfer")}>Tandai sudah ditransfer…</Button>
                        </div>
                    )}
                </div>
            </Section>

            {(kode !== "belum" || r.accurate_post_resolution) && (
                <Section title="Posting">
                    <div className="fi-sect-in">
                        <KeyValues items={[
                            ...(b.posting.nomor ? [["Purchase Payment", <span key="n" className="fi-mono">{b.posting.nomor}</span>] as [string, ReactNode]] : []),
                            ...(kode === "terposting" ? [
                                ["Oleh", (b.posting.catatanTertinggal ? a?.actorName : orang(r.accurate_posted_by)) || a?.actorName || KOSONG],
                                ["Kapan", b.posting.catatanTertinggal ? `${a?.updatedAtWita ?? ""} WITA` : r.accurate_posted_at ? `${r.accurate_posted_at} WITA` : KOSONG],
                            ] as Array<[string, ReactNode]> : []),
                            ...(a ? [["Percobaan terakhir", `${a.createdAtWita} WITA · ${a.actorName || KOSONG} · database ${db(a.targetDbId)}`] as [string, ReactNode]] : []),
                            ...(b.posting.catatanTertinggal ? [["Catatan Finance", p.alasanPosting
                                ? `Belum mencatat hasil ini. ${p.alasanPosting}`
                                : "Belum mencatat hasil ini; tekan Catat hasil posting (tidak mengirim ulang)."] as [string, ReactNode]] : []),
                            ...(r.accurate_post_resolution ? [["Diselesaikan", `${orang(r.accurate_post_resolution.by)} · ${r.accurate_post_resolution.at ?? ""} WITA · ${r.accurate_post_resolution.note ?? ""}`] as [string, ReactNode]] : []),
                        ]} />
                        {kode === "terposting" && a?.lebihBayar ? <JurnalLebih a={a} alasan={p.izin.posting ?? (sesi?.id === a.targetDbId ? undefined : "Buka database Accurate tempat pembayaran ini diposting dulu.")} onBuat={p.onJurnal} /> : null}
                    </div>
                </Section>
            )}

            {alasanLain.length > 0 && <ul className="fi-small fi-subtle" aria-label="Alasan aksi nonaktif">{alasanLain.map((x) => <li key={x}>{x}</li>)}</ul>}
            <FooterToolbar message={p.alasanPosting ? <span className="fi-why">{p.alasanPosting}</span> : p.tujuanBerubah ? "Tujuan belum disimpan; ikut tersimpan saat posting." : undefined}>
                <Button variant="tertiary" icon={<Undo2 className="fi-icon" aria-hidden />} disabled={Boolean(kunci.status) || sudahBelum}
                    disabledReason={kunci.status ?? "Status sudah Belum transfer"} onClick={() => p.onDialog("belum")}>Tandai belum transfer</Button>
                <Button icon={<RotateCcw className="fi-icon" aria-hidden />} disabled={Boolean(alasanUlang)} disabledReason={alasanUlang} onClick={() => p.onDialog("ulang")}>Kembalikan ke Pembayaran</Button>
                {kode === "tidak_pasti" && (
                    <Button icon={<ShieldCheck className="fi-icon" aria-hidden />} disabled={Boolean(kunci.selesaikan)} disabledReason={kunci.selesaikan} onClick={() => p.onDialog("selesai")}>Selesaikan…</Button>
                )}
                <Button variant="primary" icon={<Send className="fi-icon" aria-hidden />} disabled={Boolean(p.alasanPosting)} disabledReason={p.alasanPosting} onClick={() => p.onDialog("pp")}>{label}</Button>
            </FooterToolbar>
        </div>
    );
}

/** Hasil membuat jurnal sebagai kalimat pesan. */
const kalimatJurnal = (h: HasilJurnal) => (h.jenis === "dibuat" ? `Jurnal Umum ${h.nomor} dibuat untuk kelebihan bayar ${rpPersis(h.nilai)}.` : `Jurnal kelebihan bayarnya belum dibuat: ${h.pesan}`);

/** Jurnal Umum kelebihan bayar milik pengajuan terposting: nomornya, atau tombol membuatnya bila belum ada (aman diulang). */
function JurnalLebih({ a, alasan, onBuat }: { a: AttemptFinance; alasan?: string; onBuat: () => Promise<void> }) {
    const [buka, setBuka] = useState(false);
    const nilai = a.lebihBayar ?? 0;
    if (a.jurnal?.status === "posted") return <KeyValues items={[["Jurnal kelebihan bayar", <span key="j"><span className="fi-mono">{a.jurnal.number}</span> · {rpPersis(nilai)}</span>]]} />;
    const status = a.jurnal?.status === "unknown" || a.jurnal?.status === "stale" ? "belum pasti; tombol ini memeriksanya di Accurate dulu" : a.jurnal?.status === "sending" ? "sedang dikirim" : "belum dibuat";
    return (
        <>
            <MessageStrip tone="warn" title={`Jurnal Umum kelebihan bayar ${rpPersis(nilai)} ${status}.`}>Pembayarannya sendiri sudah tersimpan di Accurate.</MessageStrip>
            <div className="fi-btnrow"><Button disabled={Boolean(alasan)} disabledReason={alasan} onClick={() => setBuka(true)}>Buat Jurnal Umum…</Button></div>
            <ConfirmDialog open={buka} onClose={() => setBuka(false)} tag="Tulis ke Accurate" title="Buat Jurnal Umum kelebihan bayar?" confirmLabel="Buat Jurnal Umum"
                onConfirm={async () => { await onBuat(); setBuka(false); }}
                facts={[["Pembayaran", <span key="p" className="fi-mono">{a.accurateNumber}</span>], ["Jurnal", jurnalLebihBayar(nilai, "rekening bank pembayaran itu")]]}>
                <MessageStrip tone="info" title="Tanggal, cabang, dan rekeningnya mengikuti pembayaran itu di Accurate.">Bila jurnalnya ternyata sudah ada, tidak dibuat lagi.</MessageStrip>
            </ConfirmDialog>
        </>
    );
}

/**
 * Dialog `pp`: menyebut database, pemasok, rekening, faktur, nilai, tanggal transfer, dan bukti SEBELUM kirim (BL-03). Database dibaca
 * SEGAR saat dialog dibuka (tinjauan A-1) — bukan dari data daftar — dan id-nya yang dikirim sebagai expectedDatabaseId; berbeda dari
 * database saat daftar dimuat (master pemasok/rekening milik database itu) = terkunci sampai dimuat ulang.
 */
function DialogPosting(p: {
    open: boolean; onClose: () => void; b: Baris; dbDimuat: string; tujuan: FinanceMapping; tanggalTransfer: string; bukti: File | null;
    blokir?: string; onConfirm: (tujuanDb: SesiAccurate, jejakRencana: string) => Promise<void>;
}) {
    const r = p.b.r;
    const faktur = (r.detail_invoices || []).map((d) => d.invoiceNo);
    const catatHasil = p.b.posting.catatanTertinggal;
    const ditransfer = nilaiTransfer(r); // rute Panin: nominal SPPD
    // Tahap 3: rencana pelunasan dari sisa tagihan Accurate SEKARANG — inilah yang dikirim (dibaca ulang & dibandingkan saat kirim).
    const [rencana] = useLoad(useCallback(async (): Promise<Load<Rencana & { lpbTerakhir?: string }>> => {
        if (!p.open || catatHasil) return { status: "memuat" };
        try {
            return { status: "siap", data: await bacaRencana(r) };
        } catch (e) {
            return { status: "galat", error: e instanceof Error ? e.message : "Sisa tagihan di Accurate tidak terbaca." };
        }
    }, [p.open, catatHasil, r]));
    const rc = rencana.status === "siap" ? rencana.data : undefined;
    const alasanRencana = (): string | undefined => {
        if (catatHasil) return undefined;
        if (rencana.status === "memuat") return "Membaca sisa tagihan faktur di Accurate…";
        if (!rc) return rencana.error;
        if (!rc.ok) return rc.alasan;
        if (p.tujuan.vendorNo && rc.vendorNo !== p.tujuan.vendorNo) return `Pemasok tujuan (${p.tujuan.vendorNo}) berbeda dengan pemasok faktur di Accurate (${rc.vendorNo}); pilih ${rc.vendorNo}.`;
        return undefined;
    };
    const ok = rc?.ok ? rc : undefined;
    const totalPotongan = ok ? ok.baris.reduce((t, x) => t + x.potongan, 0) : 0;
    const totalPembulatan = ok ? ok.baris.reduce((t, x) => t + x.pembulatan, 0) : 0;
    const [segar] = useLoad(useCallback(async (): Promise<Load<SesiAccurate>> => {
        if (!p.open) return { status: "memuat" };
        const s = await bacaSesi();
        return s.sesi ? { status: "siap", data: s.sesi } : { status: "galat", error: s.galat };
    }, [p.open]));
    const db = segar.status === "siap" ? segar.data : undefined;
    const namaDb = db ? db.alias || `ID ${db.id}` : segar.status === "galat" ? "tidak terbaca" : "memeriksa…";
    const alasanDb = (): string | undefined => {
        if (segar.status === "memuat") return "Memeriksa database Accurate yang terbuka…";
        if (!db) return `${segar.error || "Sesi Accurate tidak terbaca."} Tutup lalu buka lagi dialog ini.`;
        if (!db.tersambung) return "Login dan buka database Accurate dulu.";
        if (db.id !== p.dbDimuat) return `Database Accurate berganti sejak daftar dimuat (sekarang ${namaDb}); pemasok dan rekening belum diperiksa di database ini. Tutup lalu muat ulang.`;
        return undefined;
    };
    const blokir = p.blokir ?? alasanDb() ?? alasanRencana();
    return (
        <ConfirmDialog open={p.open} onClose={p.onClose} tag="Tulis ke Accurate" confirmDisabled={blokir} onConfirm={() => p.onConfirm(db!, ok?.jejak ?? "")}
            title={catatHasil ? "Catat hasil posting yang sudah ada?" : "Posting Purchase Payment ke Accurate?"}
            confirmLabel={catatHasil ? "Catat hasil posting" : `Posting ${rupiah(ditransfer)}`}
            facts={[
                ["Database", namaDb],
                ["Pemasok", `${p.tujuan.vendorNo || KOSONG} · ${p.tujuan.vendorName || ""}`],
                ["Rekening bank", `${p.tujuan.bankNo || KOSONG} · ${p.tujuan.bankName || ""}`],
                ...(ok ? [["Cabang", ok.branchName || `ID ${ok.branchId}`] as [string, ReactNode]] : []),
                ["Faktur dibayar", `${faktur.length} · ${faktur.slice(0, 4).join(", ")}${faktur.length > 4 ? ` dan ${faktur.length - 4} lain` : ""}`],
                ["Nilai", <span key="n" className="fi-tnum"><b>{rupiah(ditransfer)}</b>{Math.abs(ditransfer - Number(r.total_nilai)) >= 0.005 && ` · dibulatkan di SPPD dari ${rupiah(r.total_nilai)}`}</span>],
                ...(catatHasil ? [] : [["Pelunasan di Accurate", ok
                    ? `${ok.baris.length} faktur lunas penuh${totalPotongan > 0 ? ` · potongan ${rupiah(totalPotongan)}` : ""}${totalPembulatan > 0 ? ` · selisih pembulatan ${rupiah(totalPembulatan)} (${AKUN_PEMBULATAN.no})` : ""}`
                    : rencana.status === "memuat" ? "Membaca sisa tagihan…" : "Tidak bisa dilunasi otomatis"] as [string, ReactNode]]),
                ...(ok && Math.abs(ok.chequeAmount - ditransfer) >= 0.005
                    ? [["Dicatat di Accurate", `${rpPersis(ok.chequeAmount)} · mengikuti sisa faktur`] as [string, ReactNode]] : []),
                ["Tanggal transfer", p.tanggalTransfer ? tanggalPanjang(p.tanggalTransfer) : KOSONG],
                ...(ok && ok.lpbTerakhir && tanggalCbd(p.tanggalTransfer, ok.lpbTerakhir) !== p.tanggalTransfer
                    ? [["Tanggal di Accurate", `${tanggalPanjang(ok.lpbTerakhir)} · mengikuti LPB terakhir; tanggal transfer ditulis di keterangan`] as [string, ReactNode]] : []),
                ["Bukti", r.transfer_proof?.proof_id ? `${r.transfer_proof.original_filename || r.transfer_proof.stored_filename} (tersimpan)` : p.bukti?.name || KOSONG],
            ]}>
            {catatHasil
                ? <MessageStrip tone="info" title={`Server sudah mencatat posting ${p.b.posting.nomor}.`}>Tombol ini hanya mencatat hasilnya ke Finance; server menolak kiriman kedua.</MessageStrip>
                : <MessageStrip tone="warn" title="Purchase Payment yang terposting tidak bisa ditarik dari aplikasi ini.">Bila Accurate tidak menjawab, pengajuan dikunci sebagai Tidak pasti sampai Finance mencocokkannya.</MessageStrip>}
            {ok && ok.baris.some((x) => x.potongan > 0 || x.pembulatan > 0 || x.lebih >= 0.01) && (
                <ul className="fi-small" style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }} aria-label="Potongan per faktur">
                    {ok.baris.filter((x) => x.potongan > 0 || x.pembulatan > 0 || x.lebih >= 0.01).map((x) => (
                        <li key={x.invoiceNo}>
                            <span className="fi-mono">{x.invoiceNo}</span> · sisa {rupiah(x.sisa)} = bayar {rupiah(x.bayar)}
                            {x.rincian.map((r) => ` + ${r.nama} ${rupiah(r.jumlah)} (${r.no})`).join("")}
                            {x.pembulatan > 0 && ` + pembulatan ${rupiah(x.pembulatan)} (${AKUN_PEMBULATAN.no})`}
                            {x.lebih >= 0.01 && ` · lebih transfer ${rupiah(x.lebih)}`}
                        </li>
                    ))}
                </ul>
            )}
            {ok && ok.lebihBayar > 0 && (
                <MessageStrip tone="info" title="Kelebihan bayarnya dijurnal otomatis sesudah terposting.">{jurnalLebihBayar(ok.lebihBayar, p.tujuan.bankNo || KOSONG)}. Tanggal dan cabangnya sama dengan pembayaran ini.</MessageStrip>
            )}
            {blokir && <p className="fi-small fi-why">{blokir}</p>}
        </ConfirmDialog>
    );
}

/** Dialog `selesaipp` (D-14, hanya Finance): hasil pemeriksaan, tempat memeriksa, alasan ≥ 15, kecocokan database sesi = target. */
function DialogSelesai(p: {
    open: boolean; onClose: () => void; b: Baris; data: DataFinance; blokir?: string; dibuka: number;
    onConfirm: (x: { ada: boolean; nomor: string; sumber: string; alasan: string }) => Promise<void>;
}) {
    const [hasil, setHasil] = useState<"" | "ada" | "tidak_ada">("");
    const [nomor, setNomor] = useState("");
    const [sumber, setSumber] = useState("");
    const [bukaKe, setBukaKe] = useState(0);
    // Isian dikosongkan tiap kali dialog dibuka (disesuaikan saat render, bukan di effect).
    const [terakhirBuka, setTerakhirBuka] = useState(false);
    if (p.open !== terakhirBuka) {
        setTerakhirBuka(p.open);
        if (p.open) { setHasil(""); setNomor(""); setSumber(""); setBukaKe((n) => n + 1); }
    }
    const r = p.b.r;
    const a = p.b.attempt;
    // Tinjauan putaran 2 B-3: sesi Accurate dibaca SEGAR saat dialog dibuka (pola DialogPosting), bukan sesi saat daftar dimuat.
    const [segar] = useLoad(useCallback(async (): Promise<Load<SesiAccurate>> => {
        if (!p.open) return { status: "memuat" };
        const s = await bacaSesi();
        return s.sesi ? { status: "siap", data: s.sesi } : { status: "galat", error: s.galat };
    }, [p.open]));
    const sesi = segar.status === "siap" ? segar.data : null;
    // Umur attempt saat dialog dibuka (server menegakkan ambang yang sama dengan jam DB); buka ulang dialog untuk menghitung lagi.
    const detik = (p.dibuka - p.data.dimuat) / 1000;
    const tidakAda = alasanTidakAda(a, detik);
    const dbCocok = segar.status === "memuat" ? "Memeriksa database Accurate yang terbuka…"
        : !sesi ? `${segar.error || "Sesi Accurate tidak terbaca."} Tutup lalu buka lagi dialog ini.`
        : !sesi.id || !sesi.tersambung ? "Buka database Accurate yang diperiksa dulu."
        : a && a.targetDbId && a.targetDbId !== sesi.id ? `Percobaan dikirim ke database lain (ID ${a.targetDbId}); sesi Anda ${sesi.alias || `ID ${sesi.id}`}. Buka database itu dulu.`
        : undefined;
    const blokir = p.blokir ?? dbCocok
        ?? (!hasil ? "Pilih hasil pemeriksaan" : undefined)
        ?? (hasil === "ada" && !nomor.trim() ? "Isi nomor Purchase Payment" : undefined)
        ?? (hasil === "tidak_ada" ? tidakAda : undefined)
        ?? (!sumber.trim() ? "Isi tempat Anda memeriksa" : undefined);
    // Alasan nonaktif TERLIHAT; yang sudah tampil sebagai strip database / bantuan "Tidak ada" tidak diulang.
    const blokirTampil = blokir && blokir !== dbCocok && blokir !== tidakAda ? blokir : undefined;
    const nama = `selesai-${bukaKe}`;
    return (
        <ConfirmDialog open={p.open} onClose={p.onClose} tag="Hanya Finance" title="Selesaikan posting tidak pasti" confirmLabel="Simpan penyelesaian"
            reason={{ label: "Alasan", min: 15, placeholder: "Apa yang Anda lihat di Accurate dan mengapa" }} confirmDisabled={blokir}
            description={`${r.draft_label} · ${r.principle} · ${rupiah(r.total_nilai)} · ${a ? `dicoba ${a.createdAtWita} WITA oleh ${a.actorName || KOSONG}` : "tanpa catatan percobaan di server (status lama)"}.`}
            onConfirm={(alasan) => p.onConfirm({ ada: hasil === "ada", nomor, sumber, alasan })}>
            <fieldset className="fi-field" style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className="fi-label">Hasil pemeriksaan<span className="fi-req" aria-hidden>*</span></legend>
                <label className="fi-check"><input type="radio" name={nama} checked={hasil === "ada"} onChange={() => setHasil("ada")} /> Ada di Accurate</label>
                {hasil === "ada" && (
                    <FormField label="Nomor Purchase Payment" required>
                        {(a11y) => <input {...a11y} className="fi-input fi-mono" value={nomor} onChange={(e) => setNomor(e.target.value)} placeholder="mis. PP/XXXX/0001" />}
                    </FormField>
                )}
                <label className="fi-check" title={tidakAda}><input type="radio" name={nama} checked={hasil === "tidak_ada"} disabled={Boolean(tidakAda)} onChange={() => setHasil("tidak_ada")} /> Tidak ada di Accurate</label>
                <p className="fi-help">{tidakAda ?? "Pengajuan dibuka lagi untuk posting."}</p>
            </fieldset>
            <FormField label="Diperiksa di" required help="Mis. Accurate › Pembayaran Pembelian, saring tanggal dan pemasok.">
                {(a11y) => <input {...a11y} className="fi-input" value={sumber} onChange={(e) => setSumber(e.target.value)} />}
            </FormField>
            {dbCocok
                ? <MessageStrip tone={segar.status === "memuat" ? "info" : "neg"} title={dbCocok} />
                : <MessageStrip tone="pos" title={a ? `Sesi Accurate Anda (${sesi?.alias || `ID ${sesi?.id}`}) sama dengan database percobaan.` : `Sesi Accurate Anda: ${sesi?.alias || `ID ${sesi?.id}`}.`} />}
            {blokirTampil && <p className="fi-small fi-why">{blokirTampil}.</p>}
        </ConfirmDialog>
    );
}
