/*
 * Tujuan: Wizard Kunjungan toko (Fiori S5, it05): Check-in → Status → Merchandising → Check-out, Kembali di setiap langkah, status
 *   tersimpan tampil lagi, galat di langkahnya (langkah tidak maju), foto tetap di layar bila tanpa sinyal. Toko tutup (R15, owner 8 Okt,
 *   kontrak #132): Tidak order + alasan R15 → merchandising DILEWATI → foto bukti toko tutup (= foto check-out, wajib) → selesai tanpa order.
 * Owner 22 Des 2026 (Q1115): langkah Stok (./StokSaran) sebelum Status, boleh dilewati beralasan; kondisi toko, saran alasan tidak order, cek outlet NKA
 *   (./CekOutlet), dan permintaan retur di Check-out (./ReturKunjungan). NOO tanpa langkah Stok.
 * Caller: ./page.tsx (rute /form-kontrol/visit/[custCode]?salesCode&principle&date).
 * Owner 13 Nov 2026: Status — sales tipe principal mencatat nomor order di sistem principal, tipe AccAPI diarahkan ke Order Sales; Merchandising
 *   — blok Item super (saran wajib: ditawarkan → dipesan → alasan), dikirim bersama merchandising (server memeriksa ulang).
 * Dependensi: GET /api/form-kontrol/visit + /reasons + /item-super/saran; POST /api/form-kontrol/checkin, /ao-control, /merchandising, /checkout;
 *   ./FotoBukti; ../../lapangan (ambilJson, kirimFk, sebabGagal, PESAN_SINYAL), ../../shared (alasanIzinFk, rentangWita); components/fiori/*; lib/rekapan-nota/ui; lib/tampil (KOSONG, waktuWita).
 * Main Functions: Kunjungan (muat/kosong/galat), Wizard (langkah), MERCH_STEPS.
 * Side Effects: HTTP baca/tulis kunjungan; kamera/lokasi lewat FotoBukti. Langkah hanya maju setelah simpan sukses. Payload sama dengan
 *   wizard lama. FK-MSM3: 409 KUNJUNGAN_DIBATALKAN / BUKAN_RUTE_HARI_INI (toko tidak lagi di rute) → wizard diganti penjelasan (judul per kode,
 *   isian yang tidak tersimpan disebut, fokus ke penjelasan) + Rute hari ini langsung di bagian Kunjungan luar rute (`#luar-rute`).
 * Owner 14 Nov 2026: kepala menampilkan alamat + tombol Google Maps (lib/form-kontrol/peta.ts; titik toko_koordinat dari GET visit `titik`);
 *   GPS WAJIB saat check-in dan check-out (FotoBukti `wajibLokasi`; server menolak tanpa titik 400 GPS_WAJIB) — titik check-out ikut terkirim.
 * Dua alur order (owner 14 Nov 2026): lima langkah Check-in → Status → Order → Merchandising → Check-out (./langkah). Status ORDER tersimpan =
 *   halaman order (./order) dibuka OTOMATIS: stok toko, item super wajib ditawarkan dulu, lalu Kirim order (salesman AccAPI) atau "Sudah input
 *   order" (salesman sistem principal). Langkah Order selesai = ao.orderDicatatPada (server); TIDAK ORDER melewati Order dan menjawab item super
 *   di Merchandising seperti semula. Nomor order principal pindah ke halaman order. Kepala menampilkan limit kredit toko.
 * Owner 16 Nov 2026: (1) Merchandising DINONAKTIFKAN dulu (MERCHANDISING_AKTIF, constants.ts): Check-in → Status → [Order] → Check-out; blok
 *   item super kunjungan TIDAK ORDER ikut tidak ditanya. (2) Nota belum lunas toko (./Nota, data yang dicocokkan dengan Accurate) tampil di semua langkah;
 *   toko bernota = langkah Status menanyakan hasil tagih (tertagih + nominal / tidak tertagih + alasan; toko tutup otomatis) — terkirim bersama
 *   status, terlihat Incaso di Tagihan Kunjungan. (3) Check-in = selfie kamera depan; server mencocokkan wajah dengan acuan salesman, hasilnya
 *   tampil di sini tetapi tidak pernah menahan kunjungan (beda = ditinjau SPV).
 * Owner 12 Des 2026 (mode luring, ../../luring): check-in, status + tagih, check-out yang gagal karena sinyal (atau kunjungan yang masih punya
 *   antrean / foto di ponsel) DIANTREKAN di ponsel dan langkah tetap maju; antrean terkirim otomatis berurutan saat ada sinyal (hari yang sama).
 *   Layar dibuka ulang = keadaan server (bisa dari cache service worker) + antrean (terapkanAntrean). Order tetap butuh sinyal. Kiriman yang
 *   ditolak server tampil di sini: kirim ke SPV (kunjungan susulan, owner 23 Des 2026), atau buang dan ulangi bila masih hari ini dan tanpa uang.
 */
"use client";
import { INPUT_WEB_JKS, REF_KUNJUNGAN } from "@/lib/form-kontrol/order-kunjungan";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
// NOO (owner 13 Okt 2026, P7): kunjungan toko baru (kode NOO) = hanya "Tidak order" + alasan; server menolak ORDER (409 NOO_BELUM_TERDAFTAR).
import { isKodeNoo } from "@/lib/form-kontrol/noo-aturan";
import { ArrowLeft, ClipboardCheck, MapPin, ShoppingCart, XCircle } from "lucide-react";
import {
    Button, EmptyState, ErrorState, Flow, FooterToolbar, KeyValues, MessageStrip, ObjectPageHeader, Skeleton, StatusBadge, VariantNote,
    type FlowStep,
} from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad, useUnsavedGuard, type Load } from "@/components/fiori/interactive";
import { tanggalPanjang } from "@/lib/rekapan-nota/ui";
import { MERCHANDISING_AKTIF, TAGIHAN_OD_CODE, TOKO_TUTUP_CODE, bacaStatusPelanggan, keteranganPelanggan, labelAlasanTagih, type StatusPelanggan } from "@/lib/form-kontrol/constants";
import { tagihanTokoTutup, type BagianBayar, type CaraBayar, type Nota, type NotaDibayar, type Tagihan } from "@/lib/form-kontrol/nota";
import { rupiah } from "@/lib/promo-ui";
import type { GeoCoords } from "@/lib/form-kontrol/location";
import { nomorDariRef, type LimitToko } from "@/lib/form-kontrol/order-kunjungan";
import type { KreditToko } from "@/lib/kredit/aturan";
import { alamatRingkas, punyaTitik, teksRealisasi, urlPeta } from "@/lib/form-kontrol/peta";
import { LABEL_STATUS_TITIK, RADIUS_M, statusTitik, type StatusTitik } from "@/lib/form-kontrol/radius";
import { GagalKirim, PESAN_SINYAL, ambilJson, ditolakBukanRute, kirimFk, sebabGagal } from "../../lapangan";
import { adalahFotoLuring, idFotoLuring, kunciKunjungan, terapkanAntrean, tungguPelengkap, type ItemLuring } from "@/lib/form-kontrol/luring";
import { antreLuring, daftarLuring, useAntreanLuring, useSrcFoto } from "../../luring";
import { useKunjunganTerbuka } from "../../KunciKunjungan";
import { KunjunganTertahan } from "../../Susulan";
import { KOSONG, waktuWita } from "@/lib/tampil";
import { DataTersimpan, alasanIzinFk, hariIniWita, rentangWita } from "../../shared";
import FotoBukti from "./FotoBukti";
import { KONDISI_TOKO, STOK_LEWAT, bahanAlasan, labelKondisi, periksaAlasan, periksaCekOutlet, saranAlasan, teksJanggal, teksJumlah, type CekOutlet } from "@/lib/form-kontrol/saran-stok";
import { SuperAi } from "../../SuperAi";
import type { PromoToko } from "@/lib/program-toko/aturan";
import { IsianStok, PanelSaran, ambilDataStok, angkaStok, barangJanggal, isianAwal, kurangStok, type DataStok, type Isian, type PetunjukStok } from "./StokSaran";
import { CekOutletIsian } from "./CekOutlet";
import { ReturKunjungan } from "./ReturKunjungan";
import { KeluhanToko } from "./KeluhanToko";
import { ProgramToko } from "./ProgramToko";
import { JawabKeberatan } from "./JawabKeberatan";
import { PengirimanToko } from "./PengirimanToko";
import { ItemSuperBlok, ambilSaran, isianTawaran, jawabanAwal, jumlahBelum, ringkasItemSuper, ubahJawabanDi, type ItemSuperInfo, type Jawaban } from "./ItemSuper";
import { L, LANGKAH, TeksLimit, bacaKredit, bacaLimit, urlOrderKunjungan } from "./langkah";
import { ISI_TAGIH_KOSONG, IsianTagihan, PanelNota, komponenBaru, komponenDariSimpanan, kunciTagihan, kurangTagih, tagihanDariIsian, useNota, type IsiTagih } from "./Nota";

interface StoreInfo {
    id: string; salesCode: string; salesName: string;
    custCode: string; custName: string;
    market: string | null; alamat: string | null; kota: string | null;
    principle: string; visitFrequency: number;
    /** JKS Web-LL: target toko per bulan (termasuk PPN); null = JKS lama / luar rute. */
    targetToko?: number | null;
    /** FK-MSM2: kunjungan luar rute (toko tidak di JKS; ditambahkan salesman hari itu). */
    luarRute?: boolean;
}
interface AoInfo {
    id: string; status: string;
    noOrderReasonCode: string | null; noOrderNote: string | null;
    checkinAt: string | null; checkinPhotoUrl: string | null;
    checkoutAt: string | null; checkoutPhotoUrl: string | null;
    /** Sales tipe principal (owner 13 Nov 2026): nomor order di sistem principal (kolom invoice_number). */
    invoiceNumber?: string | null;
    /** Langkah Order kunjungan selesai (0043): websales:<id>[,…] | principal; null = belum. */
    orderRef?: string | null;
    orderDicatatPada?: string | null;
    /** Langkah Stok (0056); stokIsi = isian yang masih di antrean ponsel. */
    stokDicatatPada?: string | null;
    stokLewat?: string | null;
    stokIsi?: { kode: string; stok: number }[];
    kondisiToko?: string | null;
    kondisiCatatan?: string | null;
    tujuan?: string | null;
    /** Akun yang check-in (0057). */
    petugasNama?: string | null;
    cekOutletIsi?: CekOutlet[];
    /** Hasil tagih nota belum lunas (0044); null = toko tanpa nota / belum dicatat. */
    tagihStatus?: "tertagih" | "tidak_tertagih" | null;
    tagihNominal?: number | string | null;
    tagihAlasan?: string | null;
    tagihCatatan?: string | null;
    /** Tagih per nota (0047). */
    tagihNota?: NotaDibayar[] | null;
    tagihCara?: CaraBayar | null;
    tagihFotoUrl?: string | null;
    tagihGiroNomor?: string | null;
    tagihGiroJatuhTempo?: string | null;
    /** P0.4 (0052): instrumen bayar; null = baris sebelum P0.4. */
    tagihPembayaran?: BagianBayar[] | null;
}

/** Hasil validasi wajah check-in dari server (POST check-in). */
type HasilWajah = { status: string; skor: number | null };
const PESAN_WAJAH: Record<string, { tone: "pos" | "warn" | "info"; judul: string; isi: string }> = {
    cocok: { tone: "pos", judul: "Wajah cocok.", isi: "Selfie check-in sesuai dengan foto acuan Anda." },
    beda: { tone: "warn", judul: "Wajah tidak cocok dengan foto acuan.", isi: "Kunjungan tetap tercatat, lanjutkan seperti biasa. SPV akan memeriksanya." },
    tanpa_wajah: { tone: "warn", judul: "Wajah tidak terlihat di selfie.", isi: "Kunjungan tetap tercatat, lanjutkan seperti biasa. SPV akan memeriksanya. Lain kali pastikan wajah terlihat jelas." },
    acuan_baru: { tone: "info", judul: "Selfie ini menjadi foto acuan wajah Anda.", isi: "Check-in berikutnya dicocokkan dengan foto ini." },
};
const isiTagihAwal = (ao: AoInfo | null): IsiTagih => ({
    ...ISI_TAGIH_KOSONG, status: ao?.tagihStatus ?? null,
    pilih: Object.fromEntries((ao?.tagihNota ?? []).map((x) => [x.fakturId, String(Math.round(Number(x.nominal)))])),
    // P0.4: instrumen tersimpan; baris lama dibangun dari rincian nota (atau satu cara bayar kunjungan bila tanpa rincian).
    komponen: ao?.tagihStatus === "tertagih" ? (() => {
        const k = komponenDariSimpanan(ao.tagihPembayaran, ao.tagihNota, { nomor: ao.tagihGiroNomor, jatuhTempo: ao.tagihGiroJatuhTempo });
        return k.length || !ao.tagihCara ? k : [{ ...komponenBaru(ao.tagihCara, "l1"), bank: "", giroNomor: ao.tagihGiroNomor ?? "", giroJatuhTempo: ao.tagihGiroJatuhTempo ?? "" }];
    })() : [],
    fotoUrl: ao?.tagihFotoUrl ?? null,
    alasan: ao?.tagihAlasan && ao.tagihAlasan !== "TOKO_TUTUP" ? ao.tagihAlasan : "", catatan: ao?.tagihCatatan ?? "",
});
const samaTagihan = (a: Tagihan | null | undefined, b: Tagihan | null | undefined) => kunciTagihan(a) === kunciTagihan(b);
/** Tagihan tersimpan (bentuk kirim) untuk dibandingkan dengan isian; baris tertagih lama tanpa rincian nota = selalu dianggap berubah. */
const tagihanTersimpan = (ao: AoInfo | null): Tagihan | null => ao?.tagihStatus === "tertagih"
    ? { status: "tertagih", nominal: Number(ao.tagihNominal), nota: ao.tagihNota ?? [], pembayaran: ao.tagihPembayaran ?? null, cara: ao.tagihCara ?? "tunai", fotoUrl: ao.tagihFotoUrl ?? "",
        giroNomor: ao.tagihGiroNomor ?? null, giroJatuhTempo: ao.tagihGiroJatuhTempo ?? null, catatan: ao.tagihCatatan ?? null }
    : ao?.tagihStatus === "tidak_tertagih" ? { status: "tidak_tertagih", alasan: ao.tagihAlasan ?? "", catatan: ao.tagihCatatan ?? null } : null;
const teksTagihan = (t: Tagihan | null) => !t ? KOSONG : t.status === "tertagih" ? `Tertagih ${rupiah(t.nominal)}` : `Tidak tertagih · ${labelAlasanTagih(t.alasan)}`;
interface MerchInfo {
    produkJelas: boolean; displayRapi: boolean; dibersihkan: boolean;
    ditataulang: boolean; posisiMudah: boolean; semuaSku: boolean;
    stepPhotos: Record<string, string> | null;
}
interface Reason { id: string; reasonCode: string; label: string; category: string }
/** Penolakan "toko tidak (lagi) di rute": kode server, kalimatnya, dan tahapnya — `awal` = dari GET visit, sebelum foto check-in diambil. */
type BukanRute = { kode: string; pesan: string; tahap: "awal" | "checkin" | "lanjut" };
type Data = { store: StoreInfo | null; ao: AoInfo | null; merch: MerchInfo | null; reasons: Reason[]; bukanRute: BukanRute | null;
    /** Dua tipe sales (owner 13 Nov 2026). */
    sumberOrder: "accapi" | "principal";
    /** null = saran item super gagal dimuat (`saranGalat`): halaman tetap terbuka, hanya Simpan merchandising yang menunggu muat ulang saran. */
    itemSuper: ItemSuperInfo | null; saranGalat: string | null;
    /** Titik toko (toko_koordinat) + status radius untuk tombol Google Maps; null = peta mencari nama + alamat, tanpa radius. */
    titik: { lat: number; lng: number; status: StatusTitik } | null;
    /** Realisasi faktur Accurate bulan berjalan (owner 14 Nov 2026); null = server lama. */
    realisasi: { total: number; faktur: number } | null;
    /** Limit kredit toko (owner 14 Nov 2026); null = tidak diketahui (tidak tampil). */
    limit: LimitToko | null;
    /** Accurate masih menerima order toko ini atau tidak (owner 26 Des 2026). */
    kredit: KreditToko | null;
    /** Barang langkah Stok; null = belum terbaca. `stokLambat` = jawabannya tidak ditunggu lagi: harus dicoba muat ulang sebelum lanjut tanpa stok. */
    stok: DataStok | null; stokLambat: boolean;
    /** Outlet NKA: kunjungan boleh berupa cek outlet. */
    nka: boolean;
    cekOutlet: CekOutlet[] | null;
    /** Owner 12 Des 2026: akun berizin check-in/out di luar lokasi toko (GET visit `lokasiBebas`; server lama = false). */
    lokasiBebas: boolean;
    /** Akun Sales (owner 28 Des 2026): sesudah check-in tetap di kunjungan ini sampai check-out (GET visit; server lama = false). */
    satuPerSatu: boolean;
    /** Akun ini pengganti sementara rute Sales ini (22 Des 2026): tagihan tidak dicatat. */
    pengganti: boolean;
    /** P0.2: identitas toko vs pelanggan Accurate divisi ini; null = cocok tak diketahui / NOO / server lama (strip tidak tampil). */
    statusPelanggan: StatusPelanggan | null };

/** `bukanRute` dari GET visit (FK-MSM3) → BukanRute tahap awal; bentuk lain = tidak ada penolakan. */
function luarRuteAwal(v: unknown): BukanRute | null {
    const b = v as { kode?: unknown; error?: unknown } | null;
    return b && typeof b.kode === "string" && typeof b.error === "string" ? { kode: b.kode, pesan: b.error, tahap: "awal" } : null;
}

const MERCH_STEPS: { key: keyof Omit<MerchInfo, "stepPhotos">; label: string }[] = [
    { key: "produkJelas", label: "Produk terlihat jelas" },
    { key: "displayRapi", label: "Display rapi & terorganisir" },
    { key: "dibersihkan", label: "Area display dibersihkan" },
    { key: "ditataulang", label: "Produk ditata ulang" },
    { key: "posisiMudah", label: "Posisi mudah ditemukan konsumen" },
    { key: "semuaSku", label: "Seluruh SKU terpajang" },
];
/** `izinFk` = kunci izin form_kontrol.* akun (dari server); penguncian tombol mengikuti alasanIzinFk seperti tab Form Kontrol. */
type Props = { custCode: string; salesCode: string; principle: string; date: string; izinFk: string[] };

export default function Kunjungan(props: Props) {
    const { custCode, salesCode, principle, date } = props;
    const router = useRouter();
    const loader = useCallback(async (): Promise<Load<Data>> => {
        const p = new URLSearchParams({ salesCode, custCode, principle, date });
        const wajib = Promise.all([ambilJson(`/api/form-kontrol/visit?${p}`), ambilJson("/api/form-kontrol/reasons")]);
        const [[v, r], s, stok, antrean] = await Promise.all([wajib, tungguPelengkap(wajib, ambilSaran(p), { galat: "Saran item super belum terbaca karena sinyal lambat." }),
            isKodeNoo(custCode) ? null : tungguPelengkap(wajib, ambilDataStok(p), "lambat" as const), daftarLuring(kunciKunjungan({ salesCode, custCode, principle, date })).catch(() => [] as ItemLuring[])]);
        const tanpaSinyal = `${PESAN_SINYAL} Data toko belum termuat; coba lagi saat ada sinyal.`;
        // 404 = toko tidak ada di JKS salesman/principal ini → Kosong, bukan Galat.
        if (v.status === 404) return { status: "siap", data: { store: null, ao: null, merch: null, reasons: [], bukanRute: null, sumberOrder: "accapi", itemSuper: null, saranGalat: null, titik: null, realisasi: null, limit: null, kredit: null, stok: null, stokLambat: false, nka: false, cekOutlet: null, lokasiBebas: false, satuPerSatu: false, pengganti: false, statusPelanggan: null } };
        if (v.status === 400) return { status: "galat", error: "Toko belum terbuka dengan benar. Buka lagi dari Rute hari ini." };
        if (v.status < 200 || v.status >= 300 || !v.data) return { status: "galat", error: v.status === 0 ? tanpaSinyal : sebabGagal(v.status) };
        if (r.status < 200 || r.status >= 300 || !r.data) return { status: "galat", error: `Daftar alasan tidak order gagal dimuat. ${r.status === 0 ? tanpaSinyal : sebabGagal(r.status)}` };
        return {
            status: "siap",
            data: {
                // Mode luring: langkah yang masih di antrean ponsel ditampilkan di atas keadaan server.
                store: (v.data.store as StoreInfo) ?? null, ao: terapkanAntrean((v.data.ao as AoInfo) ?? null, antrean), merch: (v.data.merch as MerchInfo) ?? null,
                reasons: (Array.isArray(r.data.rows) ? r.data.rows : []) as Reason[],
                bukanRute: luarRuteAwal(v.data.bukanRute),
                sumberOrder: v.data.sumberOrder === "principal" ? "principal" : "accapi",
                itemSuper: "info" in s ? s.info : null, saranGalat: "galat" in s ? s.galat : null,
                titik: v.data.titik && typeof v.data.titik === "object" && punyaTitik(v.data.titik as { lat?: number; lng?: number })
                    ? { ...v.data.titik as { lat: number; lng: number }, status: statusTitik((v.data.titik as { status?: unknown }).status) } : null,
                realisasi: v.data.realisasi && typeof (v.data.realisasi as { total?: unknown }).total === "number"
                    ? v.data.realisasi as { total: number; faktur: number } : null,
                limit: bacaLimit(v.data.limit), kredit: bacaKredit(v.data.kredit),
                stok: stok === "lambat" ? null : stok, stokLambat: stok === "lambat", nka: v.data.nka === true, cekOutlet: Array.isArray(v.data.cekOutlet) ? v.data.cekOutlet as CekOutlet[] : null,
                lokasiBebas: v.data.lokasiBebas === true, satuPerSatu: v.data.satuPerSatu === true, pengganti: v.data.pengganti === true,
                statusPelanggan: bacaStatusPelanggan(v.data.statusPelanggan),
            },
        };
    }, [salesCode, custCode, principle, date]);
    const [load, muatUlang] = useLoad(loader);
    const kembali = () => router.back();
    // FK-MSM3: server menolak tulis karena toko tidak (lagi) di rute tanggal ini (kunjungan luar rute dibatalkan di layar lain / bukan JKS
    // hari itu) → wizard diganti penjelasan + jalan ke Rute hari ini (dimuat ulang dari server), bukan galat yang bisa diulang.
    const [ditolak, setBukanRute] = useState<BukanRute | null>(null);
    // Penolakan saat menulis menang; tanpa itu, penolakan dari GET visit (toko sudah di luar rute saat layar dibuka) — wizard tidak dibuka.
    const bukanRute = ditolak ?? (load.data?.store ? load.data.bukanRute : null);
    const fokusBukanRute = useRef<HTMLDivElement>(null);
    const adaPenjelasan = Boolean(bukanRute);
    useEffect(() => { if (adaPenjelasan) fokusBukanRute.current?.focus(); }, [adaPenjelasan]);

    const crumbs = [{ label: "Rute hari ini", href: "/form-kontrol?tab=ao" }, { label: "Kunjungan" }];
    if (bukanRute) {
        const judul = bukanRute.kode === "KUNJUNGAN_DIBATALKAN" ? "Kunjungan luar rute ini sudah dibatalkan"
            : `Toko ini tidak ada di rute ${date === hariIniWita() ? "hari ini" : "tanggal ini"}`;
        const isian = { awal: "Kunjungan tidak bisa dimulai dari layar ini.", checkin: "Check-in ini tidak tercatat.",
            lanjut: "Isian di layar ini tidak tersimpan; check-in yang sudah dikirim tetap tercatat." }[bukanRute.tahap];
        return (
            <div>
                <ObjectPageHeader breadcrumbs={crumbs} title={load.data?.store?.custName ?? custCode} attributes={[{ label: "Tanggal", value: `${tanggalPanjang(date)} · WITA` }]} />
                <div className="fi-page" style={{ maxWidth: "46rem" }} ref={fokusBukanRute} tabIndex={-1}>
                    <DataTersimpan />
                    <EmptyState title={judul} message={`${bukanRute.pesan} ${isian}`}
                        action={<Link className="fi-btn fi-btn--secondary" href="/form-kontrol?tab=ao#luar-rute"><ArrowLeft className="fi-icon" aria-hidden />Rute hari ini</Link>} />
                </div>
            </div>
        );
    }
    if (!load.data) {
        return (
            <div>
                <ObjectPageHeader breadcrumbs={crumbs} title={custCode} attributes={[{ label: "Tanggal", value: `${tanggalPanjang(date)} · WITA` }]} />
                <div className="fi-page" style={{ maxWidth: "46rem" }}>
                    {load.status === "galat"
                        ? <ErrorState title="Data kunjungan gagal dimuat" message={load.error} onRetry={muatUlang} />
                        : <Skeleton rows={5} label="Memuat kunjungan" />}
                </div>
            </div>
        );
    }
    if (!load.data.store) {
        return (
            <div>
                <ObjectPageHeader breadcrumbs={crumbs} title={custCode} attributes={[{ label: "Tanggal", value: `${tanggalPanjang(date)} · WITA` }]} />
                <div className="fi-page" style={{ maxWidth: "46rem" }}>
                    <EmptyState title="Toko ini tidak ada di JKS Anda"
                        message={`Kunjungan hanya untuk toko di JKS ${salesCode || "salesman"} (${principle || "principal ini"}) atau toko luar rute pada tanggal ini. Tambahkan lewat Kunjungan luar rute di Rute hari ini.`}
                        action={<Link className="fi-btn fi-btn--secondary" href="/form-kontrol?tab=ao#luar-rute"><ArrowLeft className="fi-icon" aria-hidden />Rute hari ini</Link>} />
                </div>
            </div>
        );
    }
    return <Wizard {...props} data={load.data} store={load.data.store} kembali={kembali} onBukanRute={setBukanRute} />;
}

function Wizard({ salesCode, custCode, principle, date, izinFk, data, store, kembali, onBukanRute }: Props & {
    data: Data; store: StoreInfo; kembali: () => void; onBukanRute: (b: BukanRute) => void;
}) {
    const awalStatus = hasilTersimpan(data.ao);
    const [ao, setAo] = useState<AoInfo | null>(data.ao);
    const [checkinPhoto, setCheckinPhoto] = useState<string | null>(data.ao?.checkinPhotoUrl ?? null);
    const [checkinAt, setCheckinAt] = useState<string | null>(data.ao?.checkinAt ?? null);
    const [checkoutPhoto, setCheckoutPhoto] = useState<string | null>(data.ao?.checkoutPhotoUrl ?? null);
    const [checkoutAt, setCheckoutAt] = useState<string | null>(data.ao?.checkoutAt ?? null);
    const noo = isKodeNoo(custCode);
    const ketPelanggan = !noo && data.statusPelanggan ? keteranganPelanggan(data.statusPelanggan, principle) : null;
    const pilihanHasil: Hasil[] = noo ? ["not_order"] : data.nka ? ["cek_outlet", "ordered", "not_order"] : ["ordered", "not_order"];
    // Status tersimpan tampil lagi (#5) — tetapi tetap WAJIB dikonfirmasi tiap kunjungan, walau toko sudah transaksi bulan ini:
    // status lama tidak membuat langkah terlewati; true hanya jika dikonfirmasi sesi ini / kunjungan sudah check-out.
    const [orderStatus, setOrderStatus] = useState<Hasil | null>(awalStatus);
    const [reasonCode, setReasonCode] = useState(data.ao?.noOrderReasonCode ?? "");
    const [reasonNote, setReasonNote] = useState(data.ao?.noOrderNote ?? "");
    const [statusConfirmed, setStatusConfirmed] = useState(false);
    // Langkah Stok (owner 22 Des 2026): isian tersimpan / antrean ponsel tampil lagi; `ubahStok` = ada isian yang belum disimpan.
    // Daftar barang yang belum terbaca bisa dimuat ulang di sini; bila sebabnya hanya lambat, tanpa stok baru boleh sesudah dicoba sekali lagi.
    const [stokUlang, setStokUlang] = useState<DataStok | null>(null);
    const [stokDicoba, setStokDicoba] = useState(!data.stokLambat);
    const [memuatStok, setMemuatStok] = useState(false);
    const dataStok = data.stok ?? stokUlang;
    const [isianStok, setIsianStok] = useState<Isian>(() => isianAwal(data.stok, data.ao?.stokIsi));
    const [ubahStok, setUbahStok] = useState(false);
    const [lewatStok, setLewatStok] = useState<string | null>(null);
    const petunjukStok = useRef<PetunjukStok>(null);
    const [tanyaJanggal, setTanyaJanggal] = useState(false);
    const angka = angkaStok(dataStok, isianStok);
    const [promoToko, setPromoToko] = useState<PromoToko[] | null>(null);
    const [kondisi, setKondisi] = useState(data.ao?.kondisiToko ?? "");
    const [kondisiCatatan, setKondisiCatatan] = useState(data.ao?.kondisiCatatan ?? "");
    const cekTersimpan = data.ao?.cekOutletIsi ?? data.cekOutlet ?? [];
    const [cekIsi, setCekIsi] = useState<CekOutlet[]>(cekTersimpan);
    const [cekUbah, setCekUbah] = useState(false);
    const [merch, setMerch] = useState<Record<string, boolean>>(() => data.merch ? Object.fromEntries(MERCH_STEPS.map((s) => [s.key, Boolean(data.merch![s.key])])) : {});
    const [stepPhotos, setStepPhotos] = useState<Record<string, string>>(data.merch?.stepPhotos ?? {});
    const [merchPersisted, setMerchPersisted] = useState(Boolean(data.merch));
    const [saving, setSaving] = useState(false);
    const [galat, setGalat] = useState("");
    const [lihat, setLihat] = useState<number | null>(null);
    // Nota belum lunas + hasil tagih (owner 16 Nov 2026).
    const [nota, muatNota, memeriksaNota] = useNota({ salesCode, custCode, principle });
    const [isiTagih, setIsiTagih] = useState<IsiTagih>(() => isiTagihAwal(data.ao));
    const [wajah, setWajah] = useState<HasilWajah | null>(null);
    const kunci = kunciKunjungan({ salesCode, custCode, principle, date });
    const antrean = useAntreanLuring(kunci);
    const gagalLuring = antrean.find((x) => x.gagal);
    const srcCheckin = useSrcFoto(checkinPhoto);
    // Dua tipe sales (owner 13 + 14 Nov 2026): input order di AccAPI atau di sistem principal; keduanya lewat halaman order kunjungan.
    const principalSales = data.sumberOrder === "principal";
    const router = useRouter();
    // Owner 28 Des 2026: akun Sales tetap di kunjungan ini sejak check-in tersimpan (di server atau di ponsel) sampai check-out.
    const { tandai } = useKunjunganTerbuka();
    const kunjunganIni = { salesCode, custCode, principle, date, custName: store.custName };
    const urlOrder = urlOrderKunjungan({ custCode, salesCode, principle, date });
    // Item super: saran (bisa dimuat ulang tanpa membuang isian) + jawaban per saran (wajib + lain), awal = yang tersimpan untuk kunjungan ini.
    const [saranIs, setSaranIs] = useState<ItemSuperInfo | null>(data.itemSuper);
    const [galatSaran, setGalatSaran] = useState<string | null>(data.saranGalat);
    const [memuatSaran, setMemuatSaran] = useState(false);
    const [jawaban, setJawaban] = useState<Record<string, Jawaban>>(() => jawabanAwal(data.itemSuper, {}));
    const isKurang = jumlahBelum(saranIs, jawaban);
    const ubahJawaban = (kode: string, patch: Partial<Jawaban>) => {
        setMerchPersisted(false); setGalat("");
        setJawaban((p) => ubahJawabanDi(p, kode, patch));
    };
    /** Muat ulang saran (galat awal / daftar berubah di server); jawaban yang sudah diisi dipertahankan, item baru kosong. */
    async function muatUlangSaran(): Promise<boolean> {
        setMemuatSaran(true);
        const s = await ambilSaran(new URLSearchParams({ salesCode, custCode, principle, date }));
        setMemuatSaran(false);
        if ("galat" in s) { setGalatSaran(s.galat); return false; }
        setSaranIs(s.info); setGalatSaran(null);
        setJawaban((p) => jawabanAwal(s.info, p));
        return true;
    }

    async function muatUlangStok() {
        setMemuatStok(true);
        const d = await tungguPelengkap(Promise.resolve(), ambilDataStok(new URLSearchParams({ salesCode, custCode, principle, date })), null, 15_000);
        setMemuatStok(false);
        setStokDicoba(true);
        if (d) { setStokUlang(d); setIsianStok(isianAwal(d, ao?.stokIsi)); }
    }
    const stripStok = (akibat: string) => (
        <MessageStrip tone="warn" title="Daftar barang toko belum terbaca.">
            {akibat}{" "}<Button variant="tertiary" busy={memuatStok} onClick={() => void muatUlangStok()}>Muat ulang daftar barang</Button>
        </MessageStrip>
    );

    const nMerch = MERCH_STEPS.filter((s) => merch[s.key]).length;
    const allMerchDone = nMerch === MERCH_STEPS.length;
    const checkinDone = Boolean(checkinPhoto || ao?.checkinPhotoUrl);
    const checkoutDone = Boolean(checkoutPhoto || ao?.checkoutPhotoUrl);
    // Order kunjungan yang sudah tercatat (halaman order) = status ORDER sudah dikonfirmasi pada kunjungan ini: kembali dari halaman order tidak
    // meminta konfirmasi status lagi.
    const statusDone = checkoutDone || statusConfirmed || ((ao?.status === "ordered" || ao?.status === "active") && Boolean(ao?.orderDicatatPada));
    const stokDone = noo || statusDone || Boolean(ao?.stokDicatatPada);
    // Toko tutup TERSIMPAN (status di server, bukan pilihan yang belum disimpan): server tidak mewajibkan merchandising (#132), jadi langkah
    // itu dilewati dan foto check-out menjadi foto bukti toko tutup yang wajib.
    const tutup = ao?.status === "not_order" && ao.noOrderReasonCode === TOKO_TUTUP_CODE;
    // Merchandising nonaktif (owner 16 Nov 2026) diperlakukan seperti toko tutup: langkahnya dilewati.
    const lewatMerch = tutup || !MERCHANDISING_AKTIF;
    // ORDER TERSIMPAN = langkah Order wajib (halaman order); selesai bila server mencatat order_dicatat_pada. TIDAK ORDER melewati Order.
    const orderTersimpan = ao?.status === "ordered" || ao?.status === "active";
    const orderDone = !orderTersimpan || Boolean(ao?.orderDicatatPada);
    const maks = checkoutDone ? L.selesai
        : checkinDone && statusDone && orderDone && (lewatMerch || (allMerchDone && merchPersisted)) ? L.checkout
            : checkinDone && statusDone && orderDone ? L.merch
                : checkinDone && statusDone ? L.order : checkinDone && stokDone ? L.status : checkinDone ? L.stok : L.checkin;
    // `lihat` = langkah yang dibuka lewat Kembali; tidak pernah melewati langkah terjauh yang sudah tersimpan.
    const step = maks === L.selesai ? L.selesai : Math.min(lihat ?? maks, maks);
    const tersimpanStatus = { status: hasilTersimpan(ao), code: ao?.noOrderReasonCode ?? "", note: ao?.noOrderNote ?? "" };
    // Tagihan: ditanya bila toko bernota (Accurate langsung), nota tak terbaca (boleh dilewati), atau sudah pernah dicatat. NOO tanpa nota.
    const notaAda = nota.status === "siap" && (nota.nota?.ringkas.jumlah ?? 0) > 0;
    // Nota yang SUDAH dicatat dibayar pada kunjungan ini tetap bisa dipilih walau kini lunas di Accurate (Incaso sudah menginput): nomornya dari
    // simpanan, sisa 0 — supaya kunjungan tersimpan tidak buntu di langkah Status (server menerima nota tersimpan dengan nominal sama).
    const belumLunas = nota.status === "siap" ? nota.nota?.nota ?? [] : [];
    const tersimpanBayar: Nota[] = (ao?.tagihNota ?? []).filter((x) => !belumLunas.some((n) => n.id === Number(x.fakturId)))
        .map((x) => ({ id: Number(x.fakturId), nomor: x.nomor, tanggal: "", jatuhTempo: null, nilai: Number(x.nominal), tertagih: Number(x.nominal), sisa: 0,
            umur: 0, lewatTempo: null }));
    // Tercentang di layar ini tetapi lunas pada bacaan terbaru (Incaso baru menginput pelunasannya): tetap tampil dan harus dilepas, supaya
    // pembayaran tidak hilang diam-diam dan langkah Status tidak buntu.
    const lunasTercentang: Nota[] = (nota.status === "siap" && isiTagih.status === "tertagih" ? nota.hilang : []).filter((x) => isiTagih.pilih[x.id] !== undefined && !tersimpanBayar.some((n) => n.id === x.id))
        .map((x) => ({ ...x, tertagih: x.nilai, sisa: 0, lewatTempo: null }));
    const daftarNota: Nota[] = [...belumLunas, ...tersimpanBayar, ...lunasTercentang];
    // Pengganti sementara tidak mencatat tagihan (server menolak NOTA_BELUM_DIALIHKAN): nota dipegang Sales asal.
    const tanyaTagih = !noo && !data.pengganti && (notaAda || nota.status === "galat" || Boolean(ao?.tagihStatus) || lunasTercentang.length > 0);
    const tutupPilih = orderStatus === "not_order" && reasonCode === TOKO_TUTUP_CODE;
    const wajibTagih = notaAda && !tutupPilih;
    // Yang dikirim bersama status: toko tutup bernota = otomatis; isian lengkap = isian; selain itu tidak diubah (undefined).
    // Toko tutup otomatis hanya bila notanya diketahui ada (nota tak terbaca + tutup = tidak dicatat, bukan "tidak tertagih" karangan).
    const tutupBernota = tutupPilih && (notaAda || Boolean(ao?.tagihStatus));
    const tagihanKirim: Tagihan | null | undefined = !tanyaTagih ? undefined
        : tutupPilih ? (tutupBernota ? tagihanTokoTutup(TOKO_TUTUP_CODE) : undefined) : (tagihanDariIsian(isiTagih, daftarNota) ?? undefined);
    const drafTagih = tagihanKirim !== undefined && !samaTagihan(tagihanKirim, tagihanTersimpan(ao));
    const drafStatus = orderStatus !== tersimpanStatus.status || drafTagih
        || (orderStatus === "not_order" && (reasonCode !== tersimpanStatus.code || reasonNote !== tersimpanStatus.note
            || kondisi !== (ao?.kondisiToko ?? "") || kondisiCatatan !== (ao?.kondisiCatatan ?? ""))) || (orderStatus === "cek_outlet" && cekUbah);
    const adaJawaban = Object.values(jawaban).some((j) => j.ditawarkan !== null);
    const draf = !checkoutDone && (ubahStok || (drafStatus && orderStatus !== null) || (!tutup && !merchPersisted && (nMerch > 0 || adaJawaban)));
    useUnsavedGuard(draf);

    const tanpaIzin = alasanIzinFk(new Set(izinFk), "submit");
    const pindah = (s: number | null) => { setGalat(""); setLihat(s); };
    /** Tahap yang diajukan ke IT di sesi ini (lokasi di luar radius titik toko). */
    const [ajuanIt, setAjuanIt] = useState<string[]>([]);
    // Owner 12 Des 2026: izin Admin form_kontrol.lokasi_bebas = check-in/check-out di luar lokasi toko (GPS tidak wajib, radius tidak diperiksa,
    // lokasi tidak dicatat) — server yang menegakkan (lib/form-kontrol/gps.ts); layar hanya tidak meminta GPS (GET visit `lokasiBebas`).
    const lokasiBebas = data.lokasiBebas;
    const radiusTeks = lokasiBebas ? "Akun Anda boleh check-in dan check-out di luar lokasi toko (izin Admin). GPS tidak wajib dan lokasi tidak dicatat."
        : data.titik ? `Check-in dan check-out harus dalam ${RADIUS_M[data.titik.status]} m dari titik toko (${LABEL_STATUS_TITIK[data.titik.status].toLowerCase()}).`
        : "Titik toko ini belum ada, jadi lokasi check-in Anda dicatat sebagai calon titik toko.";

    /**
     * Mode luring: kirim langsung; tanpa sinyal / jawaban tidak pasti — atau kunjungan ini masih punya antrean / foto di ponsel (urutan) —
     * = diantrekan (jam perangkat ikut untuk check-in/check-out) dan kembali null. Penolakan server tetap dilempar.
     */
    async function kirimAtauAntre(jalur: ItemLuring["jalur"], body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
        const harusAntre = idFotoLuring(body).length > 0 || (await daftarLuring(kunci).catch(() => [])).length > 0;
        if (!harusAntre) {
            try { return await kirimFk(`/api/form-kontrol/${jalur}`, body, { ulangAman: true }); }
            catch (e) { if (!(e instanceof GagalKirim && e.tidakPasti)) throw e; }
        }
        await antreLuring({ kunci, jalur, namaToko: store.custName, body: jalur === "ao-control" ? { ...body, tertunda: true } : { ...body, waktuPerangkat: new Date().toISOString() } });
        return null;
    }

    async function doCheckin(url: string, coords: GeoCoords | null, alasan?: string) {
        try {
            const menungguKirim = (await daftarLuring().catch(() => [])).filter((x) => x.jalur === "checkout").map((x) => x.kunci);
            const d = await kirimAtauAntre("checkin", {
                salesCode, custCode, principle, date, photoUrl: url, ...(menungguKirim.length ? { menungguKirim } : {}),
                lat: coords?.lat ?? null, lng: coords?.lng ?? null, accuracy: coords?.accuracy ?? null,
                ...(alasan ? { alasanLuarRadius: alasan } : {}),
            });
            if (d?.diajukanKeIt === true || (!d && alasan)) setAjuanIt((x) => [...x.filter((t) => t !== "check-in"), "check-in"]);
            const w = d?.wajah as { status?: unknown; skor?: unknown } | null | undefined;
            if (w && typeof w.status === "string") setWajah({ status: w.status, skor: typeof w.skor === "number" ? w.skor : null });
        } catch (e) {
            if (ditolakBukanRute(e)) onBukanRute({ kode: e.kode ?? "", pesan: e.message, tahap: "checkin" });
            throw e;
        }
        const sejak = new Date().toISOString();
        setCheckinPhoto(url);
        setCheckinAt(sejak); // tampilan saja; jam resmi = server (BL-28)
        if (data.satuPerSatu) tandai({ ...kunjunganIni, sejak }, true);
        pindah(null);
    }

    async function doSaveStok(lewat: string | null) {
        if (saving) return;
        setSaving(true); setGalat("");
        const stok = lewat ? [] : Object.entries(angka).flatMap(([kode, n]) => (n === null || Number.isNaN(n) ? [] : [{ kode, stok: n }]));
        try {
            await kirimAtauAntre("stok", { salesCode, custCode, principle, date, stok, lewat });
            setAo((c) => ({ ...(c ?? { id: "", status: "not_visited", noOrderReasonCode: null, noOrderNote: null, checkinAt: null, checkinPhotoUrl: null, checkoutAt: null, checkoutPhotoUrl: null }),
                stokDicatatPada: new Date().toISOString(), stokLewat: lewat }));
            setUbahStok(false); setLewatStok(null);
            if (lewat === "cek_outlet" && !orderStatus) setOrderStatus("cek_outlet");
            if ((lewat === "toko_tutup" || lewat === "menolak") && !orderStatus) { setOrderStatus("not_order"); setKondisi(lewat === "menolak" ? "menolak_kunjungan" : ""); if (lewat === "toko_tutup") setReasonCode(TOKO_TUTUP_CODE); }
            pindah(lihat === null ? null : L.status);
        } catch (e) {
            if (ditolakBukanRute(e)) return onBukanRute({ kode: e.kode ?? "", pesan: e.message, tahap: "lanjut" });
            setGalat(`Stok belum tersimpan. ${e instanceof Error ? e.message : ""}`.trim());
        } finally { setSaving(false); }
    }

    async function doSaveStatus() {
        const cek = orderStatus === "cek_outlet" ? periksaCekOutlet(cekIsi) : null;
        if (cek && "error" in cek) return setGalat(cek.error);
        const hasil = orderStatus === "cek_outlet" ? "not_order" : orderStatus;
        if (!orderStatus || (orderStatus === "not_order" && !reasonCode) || saving) return;
        setSaving(true);
        setGalat("");
        try {
            // Nomor order principal tidak dikirim dari sini lagi (pindah ke halaman order; kunci absen = tidak diubah server).
            const terkirim = await kirimAtauAntre("ao-control", {
                salesCode, custCode, principle, date, status: hasil,
                ...(cek ? { cekOutlet: cek.baris } : {}),
                kondisiToko: orderStatus === "not_order" && kondisi ? kondisi : null, kondisiCatatan: orderStatus === "not_order" && kondisi ? kondisiCatatan : null,
                noOrderReasonCode: orderStatus === "not_order" ? reasonCode : null,
                noOrderNote: orderStatus === "not_order" ? reasonNote : null,
                // Owner 16 Nov 2026: hasil tagih nota belum lunas (kunci absen = tidak diubah server).
                ...(tagihanKirim !== undefined ? { tagihan: tagihanKirim } : {}),
            });
            setAo((current) => ({
                ...(current ?? { id: "", checkinAt: null, checkinPhotoUrl: null, checkoutAt: null, checkoutPhotoUrl: null }),
                status: hasil ?? orderStatus, tujuan: cek ? "cek_outlet" : null,
                kondisiToko: orderStatus === "not_order" && kondisi ? kondisi : null, kondisiCatatan: orderStatus === "not_order" && kondisi ? kondisiCatatan : null,
                noOrderReasonCode: orderStatus === "not_order" ? reasonCode : null,
                noOrderNote: orderStatus === "not_order" ? reasonNote : null,
                ...(tagihanKirim !== undefined ? (() => {
                    const b = tagihanKirim?.status === "tertagih" ? tagihanKirim : null;
                    return { tagihStatus: tagihanKirim?.status ?? null, tagihNominal: b?.nominal ?? null,
                        tagihAlasan: tagihanKirim?.status === "tidak_tertagih" ? tagihanKirim.alasan : null, tagihCatatan: tagihanKirim?.catatan ?? null,
                        tagihNota: b?.nota ?? null, tagihCara: b?.cara ?? null, tagihFotoUrl: b?.fotoUrl ?? null, tagihGiroNomor: b?.giroNomor ?? null,
                        tagihGiroJatuhTempo: b?.giroJatuhTempo ?? null, tagihPembayaran: b?.pembayaran ?? null };
                })() : {}),
            }));
            setStatusConfirmed(true); setCekUbah(false);
            // ORDER yang ordernya belum tercatat = halaman order dibuka OTOMATIS (owner 14 Nov 2026). Toko tutup langsung ke foto bukti;
            // TIDAK ORDER lain ke Merchandising (bila aktif) atau langsung check-out.
            // Status diantrekan (tanpa sinyal): halaman order butuh sinyal dan status ORDER di server — tetap di langkah Order.
            if (orderStatus === "ordered" && !ao?.orderDicatatPada) { if (terkirim) router.push(urlOrder); else pindah(null); return; }
            pindah(lihat === null || !MERCHANDISING_AKTIF || (orderStatus === "not_order" && reasonCode === TOKO_TUTUP_CODE) ? null : L.merch);
        } catch (e) {
            if (ditolakBukanRute(e)) return onBukanRute({ kode: e.kode ?? "", pesan: e.message, tahap: "lanjut" });
            // Sisa di Accurate sudah berubah sejak daftar ini dibaca (owner 22 Des 2026): tampilkan sisa terbaru, isian tetap.
            if (e instanceof GagalKirim && e.kode === "NOTA_TIDAK_COCOK") muatNota(true);
            setGalat(`Status belum tersimpan. ${e instanceof Error ? e.message : ""}`.trim());
        } finally { setSaving(false); }
    }

    async function doSaveMerch() {
        if (!allMerchDone || !saranIs || isKurang > 0 || saving) return;
        if (merchPersisted) { pindah(null); return; }
        setSaving(true);
        setGalat("");
        try {
            await kirimFk("/api/form-kontrol/merchandising", {
                salesCode, custCode, principle, date,
                produkJelas: !!merch.produkJelas, displayRapi: !!merch.displayRapi,
                dibersihkan: !!merch.dibersihkan, ditataulang: !!merch.ditataulang,
                posisiMudah: !!merch.posisiMudah, semuaSku: !!merch.semuaSku,
                stepPhotos: Object.keys(stepPhotos).length > 0 ? stepPhotos : null, note: null,
                // Item super (owner 13 Nov 2026): semua saran wajib + saran lain yang dijawab lengkap; server memeriksa ulang. Kunjungan ORDER
                // menjawabnya di halaman order: jawaban tersimpan itu (dimuat dari server) yang dikirim ulang di sini.
                itemSuper: isianTawaran(jawaban),
            }, { ulangAman: true });
            setMerchPersisted(true);
            pindah(null);
        } catch (e) {
            if (ditolakBukanRute(e)) return onBukanRute({ kode: e.kode ?? "", pesan: e.message, tahap: "lanjut" });
            // Daftar saran wajib di server berubah sejak layar dibuka (unggahan item super baru / riwayat beli): muat ulang saran, isian tetap.
            if (e instanceof GagalKirim && e.kode === "ITEM_SUPER_BELUM_LENGKAP" && await muatUlangSaran()) {
                setGalat("Merchandising belum tersimpan karena daftar item super berubah. Jawab item yang belum terisi, lalu simpan lagi.");
                return;
            }
            // #7: galat merchandising tampil di langkah ini dan langkah tidak maju (dulu diam lalu muncul "Gagal check-out").
            setGalat(`Merchandising belum tersimpan. ${e instanceof Error ? e.message : ""}`.trim());
        } finally { setSaving(false); }
    }

    async function doCheckout(url: string, coords: GeoCoords | null, alasan?: string) {
        const d = await kirimAtauAntre("checkout", { salesCode, custCode, principle, date, photoUrl: url,
            lat: coords?.lat ?? null, lng: coords?.lng ?? null, accuracy: coords?.accuracy ?? null, ...(alasan ? { alasanLuarRadius: alasan } : {}) });
        if (d?.diajukanKeIt === true || (!d && alasan)) setAjuanIt((x) => [...x.filter((t) => t !== "check-out"), "check-out"]);
        setCheckoutPhoto(url);
        setCheckoutAt(new Date().toISOString());
        if (data.satuPerSatu) tandai({ ...kunjunganIni, sejak: "" }, false);
    }

    // TIDAK ORDER tersimpan (statusDone) = langkah Order dilewati; toko tutup juga melewati Merchandising.
    const lewatOrder = statusDone && !orderTersimpan;
    // Merchandising nonaktif = tidak tampil di alur sama sekali (owner 16 Nov 2026: check-in, order atau tidak, check-out).
    const langkahTampil = LANGKAH.map((label, i) => ({ label, i })).filter((x) => (MERCHANDISING_AKTIF || x.i !== L.merch) && !(noo && x.i === L.stok));
    const flow: FlowStep[] = langkahTampil.map(({ label, i }) => ({
        label: lewatOrder && i === L.order ? "Order dilewati" : tutup && i === L.merch ? "Merchandising dilewati" : tutup && i === L.checkout ? "Foto bukti & check-out" : label,
        state: i < maks && i !== step ? "done" : i === step ? "current" : "todo",
    }));
    const posisiLangkah = langkahTampil.findIndex((x) => x.i === step);
    /** Kembali dari langkah `s`: langkah yang dilewati (Order untuk TIDAK ORDER, Merchandising untuk toko tutup / nonaktif) ikut dilompati. */
    const sebelum = (s: number) => {
        let k = s - 1;
        if (k === L.merch && lewatMerch) k--;
        if (k === L.order && !orderTersimpan) k--;
        if (k === L.stok && noo) k--;
        return k;
    };
    const statusTeks = (s: string | null | undefined) => s === "ordered" || s === "active" ? "Order" : s ? "Tidak order" : KOSONG;
    const teksOrder = !ao?.orderDicatatPada ? "Belum tercatat"
        : ao.orderRef === "principal" ? `Diinput di sistem ${store.principle}${ao.invoiceNumber ? ` · No. ${ao.invoiceNumber}` : ""}`
            : ao.orderRef === REF_KUNJUNGAN ? "Hasil kunjungan tersimpan tanpa order web" : `Order ${nomorDariRef(ao.orderRef).join(", ")}`;
    const alasanLabel = (code: string) => { const r = data.reasons.find((x) => x.reasonCode === code); return r ? `${r.reasonCode} · ${r.label}` : code; };
    const kartuCheckin = (
        <KeyValues items={[
            ["Check-in", checkinAt ? `${waktuWita(checkinAt)} WITA` : "Tercatat"],
            ...(checkinPhoto ? [["Foto", adalahFotoLuring(checkinPhoto) ? "tersimpan di ponsel · terkirim saat ada sinyal"
                : "tersimpan · lokasi dan waktu tercatat"] as [string, ReactNode]] : []),
        ]} />
    );
    const tombolKembali = (s: number) => s === 0 && data.satuPerSatu && checkinDone && !checkoutDone ? null : (
        <Button variant="tertiary" icon={<ArrowLeft className="fi-icon" aria-hidden />} disabled={saving} onClick={() => (s === 0 ? kembali() : pindah(sebelum(s)))}>
            {s === 0 ? "Rute hari ini" : "Kembali"}
        </Button>
    );

    let isi: ReactNode;
    let kaki: ReactNode = null;
    if (step === L.checkin) {
        isi = checkinDone ? (
            <div className="fi-panel">
                <MessageStrip tone="pos" title="Check-in sudah tercatat.">Lanjutkan ke langkah berikutnya.</MessageStrip>
                {srcCheckin && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={srcCheckin} alt="Foto check-in" style={{ width: "100%", maxHeight: "12rem", objectFit: "cover", borderRadius: "var(--r-md)" }} />
                )}
                {kartuCheckin}
            </div>
        ) : (
            <div className="fi-panel">
                <h2 className="fi-title-3">Mulai kunjungan</h2>
                <p className="fi-small fi-muted">
                    Selfie di depan toko (wajib): wajah Anda terlihat jelas dan toko di belakang. Wajah dicocokkan dengan foto
                    acuan Anda. {lokasiBebas ? "" : "GPS ponsel wajib menyala, lokasi Anda dicatat. "}{radiusTeks}
                </p>
                <FotoBukti wajibLokasi={!lokasiBebas} selfie luring titik={lokasiBebas ? null : data.titik} tahap="check-in" label="Ambil selfie check-in" judulGagal="Foto check-in belum terkirim."
                    akibat="Check-in belum tentu tercatat."
                    salesName={store.salesName} custName={store.custName} disabledReason={tanpaIzin} onPersist={doCheckin} />
            </div>
        );
        kaki = <FooterToolbar message={checkinDone ? undefined : "Langkah berikutnya terbuka sesudah foto check-in tersimpan."}>
            {tombolKembali(0)}
            {checkinDone && <Button variant="primary" onClick={() => pindah(noo ? L.status : L.stok)}>Lanjut</Button>}
        </FooterToolbar>;
    } else if (step === L.stok) {
        const d = dataStok, siap = d?.siap === true && d.barang.length > 0;
        // Isian yang kurang tidak mematikan tombolnya: menekannya membawa Sales ke barang itu (owner 26 Des 2026).
        const kurang = siap ? kurangStok(d, angka) : undefined, kunciStok = (!d && !stokDicoba ? "Muat ulang daftar barang dulu" : undefined) ?? tanpaIzin, janggal = barangJanggal(d, angka);
        const tekanSimpan = () => (kurang ? petunjukStok.current?.tunjukkan() : janggal.length > 0 ? setTanyaJanggal(true) : void doSaveStok(null));
        const tanpaUbah = Boolean(ao?.stokDicatatPada) && !ubahStok;
        const mintaSaran = { jenis: "saran", salesCode, custCode, principle, date };
        isi = (
            <div className="grid gap-4">
                {ao?.stokLewat && <MessageStrip tone="info" title="Stok dilewati.">{STOK_LEWAT.find((x) => x.kode === ao.stokLewat)?.label}. Isi stok di bawah bila ternyata bisa dihitung.</MessageStrip>}
                {siap ? <>
                    <IsianStok ref={petunjukStok} data={d} isian={isianStok} terkunci={saving || Boolean(tanpaIzin)} ubah={(kode, x) => { setUbahStok(true); setGalat(""); setIsianStok((p) => ({ ...p, [kode]: x })); }} />
                    <PanelSaran data={d} stok={angka} />
                    {tanpaUbah && !ao?.stokLewat && <SuperAi label="Jelaskan saran dengan SuPer AI" minta={mintaSaran} />}
                </> : d ? <MessageStrip tone="info" title="Tidak ada stok yang wajib diisi.">{d.alasan ?? "Toko ini belum punya pembelian dalam 6 bulan terakhir."}</MessageStrip>
                    : stripStok(stokDicoba ? "Kunjungan bisa dilanjutkan tanpa stok, atau coba lagi saat ada sinyal." : "Sinyal sedang lambat.")}
                {siap && (lewatStok === null ? (
                    <div><Button variant="tertiary" disabled={saving || Boolean(tanpaIzin)} onClick={() => setLewatStok("")}>Stok tidak bisa dihitung</Button></div>
                ) : (
                    <div className="fi-panel grid gap-3">
                        <FormField label="Alasan stok dilewati" required>{(a) => (
                            <select {...a} className="fi-input" value={lewatStok} onChange={(e) => setLewatStok(e.target.value)}>
                                <option value="">Pilih alasan</option>
                                {STOK_LEWAT.filter((x) => x.kode !== "cek_outlet" || data.nka).map((x) => <option key={x.kode} value={x.kode}>{x.label}</option>)}
                            </select>)}</FormField>
                        <div className="flex flex-wrap gap-2">
                            <Button busy={saving} disabled={!lewatStok} disabledReason={lewatStok ? undefined : "Pilih alasan"} onClick={() => void doSaveStok(lewatStok)}>Lewati stok</Button>
                            <Button variant="tertiary" onClick={() => setLewatStok(null)}>Batal</Button>
                        </div>
                    </div>
                ))}
                {galat && <MessageStrip tone="neg" title="Gagal menyimpan.">{galat}</MessageStrip>}
            </div>
        );
        kaki = <FooterToolbar message={tanpaUbah ? "Stok sudah tersimpan." : kunciStok ?? kurang}>
            {tombolKembali(L.stok)}
            {tanpaUbah ? <Button variant="primary" onClick={() => pindah(L.status)}>Lanjut</Button>
                : <Button variant="primary" busy={saving} disabled={Boolean(kunciStok)} disabledReason={kunciStok} onClick={tekanSimpan}>{siap ? "Simpan stok" : "Lanjut tanpa stok"}</Button>}
            <ConfirmDialog open={tanyaJanggal && janggal.length > 0} onClose={() => { const kode = janggal[0]?.kode; setTanyaJanggal(false); setTimeout(() => petunjukStok.current?.tunjukkan(kode)); }} cancelLabel="Periksa lagi"
                title={`Stok ${janggal.length} barang lebih banyak dari pembeliannya. Tetap simpan?`} description="Hitung lagi barangnya. Bila tetap disimpan, SPV Anda akan memeriksanya." factsAlign="start"
                facts={janggal.map((b) => [b.nama, `Diisi ${teksJumlah(angka[b.kode] ?? 0, b.satuan)}. ${teksJanggal(b)}`])}
                confirmLabel="Tetap simpan" onConfirm={async () => { await doSaveStok(null); setTanyaJanggal(false); }} />
        </FooterToolbar>;
    } else if (step === L.status) {
        const cekOutletKurang = orderStatus === "cek_outlet" ? periksaCekOutlet(cekIsi) : null;
        const bahan = dataStok ? bahanAlasan(dataStok.barang, angka, dataStok.berikutnya.hari, data.kredit) : null;
        const odTerkunci = data.kredit && !data.kredit.tahan && ao?.noOrderReasonCode !== TAGIHAN_OD_CODE ? data.kredit.teks : null;
        const saranR = bahan ? saranAlasan(bahan) : null, periksaR = bahan && reasonCode ? periksaAlasan(reasonCode, bahan) : null;
        const kurang = !orderStatus ? "Pilih hasil kunjungan" : cekOutletKurang && "error" in cekOutletKurang ? cekOutletKurang.error
            : tutupPilih && !kondisi ? "Pilih kondisi toko" : orderStatus === "not_order" && !reasonCode ? "Pilih alasan tidak order"
            : !noo && nota.status === "memuat" ? "Tunggu daftar nota selesai dimuat"
            : lunasTercentang.length > 0 && !tutupPilih ? "Hapus centang nota yang sudah lunas"
            : wajibTagih || (tanyaTagih && !tutupPilih && isiTagih.status) ? kurangTagih(isiTagih, daftarNota) ?? tanpaIzin : tanpaIzin;
        isi = (
            <div className="grid gap-4">
                <div className="fi-panel">{kartuCheckin}</div>
                <div className="fi-panel">
                    <h2 className="fi-title-3">Hasil kunjungan</h2>
                    {statusConfirmed && !drafStatus && <p className="fi-small fi-muted">Tersimpan: {statusTeks(ao?.status)}.</p>}
                    {noo && (
                        <MessageStrip tone="info" title="Toko baru (NOO), belum terdaftar di Accurate:">
                            pilih Tidak order dan alasannya. Order bisa dibuat sesudah Admin mendaftarkan toko ini di Accurate.
                        </MessageStrip>
                    )}
                    <div className={`grid ${noo ? "grid-cols-1" : data.nka ? "grid-cols-3" : "grid-cols-2"} gap-3`} role="radiogroup" aria-label="Hasil kunjungan">
                        {pilihanHasil.map((s) => (
                            <label key={s} className="fi-btn fi-btn--secondary" style={{ height: "auto", minHeight: 64, padding: "10px 12px", flexDirection: "column", gap: 6, whiteSpace: "normal",
                                ...(orderStatus === s ? { background: s !== "not_order" ? "var(--pos-bg)" : "var(--neg-bg)", borderColor: s !== "not_order" ? "var(--pos)" : "var(--neg)", color: s !== "not_order" ? "var(--pos)" : "var(--neg)" } : {}) }}>
                                <input type="radio" name="hasil-kunjungan" value={s} checked={orderStatus === s} onChange={() => { setOrderStatus(s); setGalat(""); }}
                                    style={{ width: 20, height: 20, minHeight: 0, minWidth: 0, margin: 0, accentColor: "var(--primary)" }} />
                                {s === "ordered" ? <ShoppingCart className="fi-icon" aria-hidden /> : s === "cek_outlet" ? <ClipboardCheck className="fi-icon" aria-hidden /> : <XCircle className="fi-icon" aria-hidden />}
                                {s === "ordered" ? "Order" : s === "cek_outlet" ? "Cek outlet" : "Tidak order"}
                            </label>
                        ))}
                    </div>
                    {orderStatus === "ordered" && !noo && (
                        <MessageStrip tone="info" title="Berikutnya halaman order:">
                            {ao?.stokDicatatPada ? "" : "isi stok toko, "}tawarkan item super, lalu {principalSales
                                ? `input order di sistem ${store.principle} dan tekan Sudah input order. Tidak ada yang dikirim ke Accurate dari sini.`
                                : INPUT_WEB_JKS ? "input dan kirim order toko ini." : "konfirmasi kunjungan tanpa input barang pesanan."}
                        </MessageStrip>
                    )}
                    {orderStatus === "not_order" && (
                        <>
                            {saranR && saranR.kode !== reasonCode && data.reasons.some((r) => r.reasonCode === saranR.kode) && (
                                <MessageStrip tone="info" title={`Saran alasan: ${alasanLabel(saranR.kode)}.`}>{saranR.kalimat}{" "}
                                    <Button variant="tertiary" onClick={() => { setReasonCode(saranR.kode); setGalat(""); }}>Pakai alasan ini</Button></MessageStrip>
                            )}
                            <FormField label="Alasan tidak order" required error={!reasonCode ? "Pilih alasan" : undefined}
                                help={odTerkunci && belumLunas.length > 0 ? `${odTerkunci} Order masih bisa diinput, jadi tagihan bukan alasan.` : undefined}>
                                {(a) => (
                                    <select {...a} className="fi-input" value={reasonCode} onChange={(e) => { setReasonCode(e.target.value); setGalat(""); }}>
                                        <option value="">Pilih alasan</option>
                                        {data.reasons.map((r) => {
                                            const kunci = r.reasonCode === TAGIHAN_OD_CODE && odTerkunci !== null;
                                            return <option key={r.reasonCode} value={r.reasonCode} disabled={kunci}>{r.reasonCode} · {r.label}{kunci ? " (order masih bisa diinput)" : ""}</option>;
                                        })}
                                    </select>
                                )}
                            </FormField>
                            <FormField label="Catatan">
                                {(a) => <input {...a} className="fi-input" value={reasonNote} placeholder="Catatan tambahan" onChange={(e) => setReasonNote(e.target.value)} />}
                            </FormField>
                            {periksaR && <MessageStrip tone="warn" title="Periksa alasannya.">{periksaR}</MessageStrip>}
                            <FormField label="Kondisi toko" required={tutupPilih} help="SPV dan Admin JKS memakai ini untuk memeriksa jadwal toko. Pelanggan tidak dinonaktifkan otomatis.">
                                {(a) => <select {...a} className="fi-input" value={kondisi} onChange={(e) => { setKondisi(e.target.value); setGalat(""); }}>
                                    <option value="">{tutupPilih ? "Pilih kondisi" : "Toko buka seperti biasa"}</option>
                                    {KONDISI_TOKO.map((x) => <option key={x.kode} value={x.kode}>{x.label}</option>)}</select>}
                            </FormField>
                            {kondisi && <FormField label="Keterangan kondisi">{(a) => <input {...a} className="fi-input" maxLength={300} value={kondisiCatatan} onChange={(e) => setKondisiCatatan(e.target.value)} />}</FormField>}
                            {reasonCode === TOKO_TUTUP_CODE && (
                                <MessageStrip tone="info" title="Toko tutup:">
                                    berikutnya ambil foto bukti toko tutup (wajib) sebagai check-out. Kunjungan selesai tanpa order.
                                </MessageStrip>
                            )}
                            {nomorDariRef(ao?.orderRef).length > 0 && (
                                <MessageStrip tone="warn" title="Order kunjungan ini sudah terkirim.">
                                    Order {nomorDariRef(ao?.orderRef).join(", ")} sudah masuk antrean petugas. Memilih Tidak order tidak membatalkannya. Minta petugas membatalkan bila tidak jadi.
                                </MessageStrip>
                            )}
                        </>
                    )}
                </div>
                {orderStatus === "cek_outlet" && <CekOutletIsian isi={cekIsi} salesName={store.salesName} custName={store.custName} ubah={(x) => { setCekUbah(true); setGalat(""); setCekIsi(x); }} />}
                {data.pengganti && notaAda && <MessageStrip tone="info" title="Nota toko ini">tetap dipegang Sales asal. Penagihan baru bisa dicatat sesudah Incaso mencatat serah terima nota.</MessageStrip>}
                {tanyaTagih && orderStatus && (tutupPilih
                    ? tutupBernota && <MessageStrip tone="info" title="Tagihan nota:">dicatat tidak tertagih karena toko tutup.</MessageStrip>
                    : <IsianTagihan t={isiTagih} wajib={wajibTagih} nota={daftarNota.length > 0 ? daftarNota : null} diForm={nota.status === "siap" ? nota.diForm : []}
                        menunggu={nota.status === "siap" ? nota.menunggu : {}}
                        salesName={store.salesName} custName={store.custName}
                        ubah={(p) => { setGalat(""); setIsiTagih((x) => ({ ...x, ...p })); }} />)}
                {lunasTercentang.length > 0 && !tutupPilih && orderStatus && (
                    <MessageStrip tone="warn" title={`Nota ${lunasTercentang.map((x) => x.nomor).join(", ")} sudah lunas di Accurate.`}>
                        Hapus centangnya sebelum menyimpan. Bila toko tetap membayar nota itu, hubungi Incaso.
                    </MessageStrip>
                )}
                {galat && <MessageStrip tone="neg" title="Gagal menyimpan.">{galat}</MessageStrip>}
            </div>
        );
        // Status yang sudah dikonfirmasi sesi ini dan tidak diubah → Lanjut tanpa menulis ulang (seperti Merchandising).
        const tanpaUbah = (statusConfirmed || statusDone) && !drafStatus;
        kaki = <FooterToolbar message={tanpaUbah ? "Status sudah tersimpan." : kurang}>
            {tombolKembali(L.status)}
            {tanpaUbah
                ? <Button variant="primary" onClick={() => pindah(orderTersimpan ? L.order : lewatMerch ? L.checkout : L.merch)}>Lanjut</Button>
                : <Button variant="primary" busy={saving} disabled={Boolean(kurang)} disabledReason={kurang} onClick={() => void doSaveStatus()}>
                    {orderStatus === "ordered" && !ao?.orderDicatatPada ? "Simpan & buka order" : "Simpan & lanjut"}
                </Button>}
        </FooterToolbar>;
    } else if (step === L.order) {
        // ORDER tersimpan: pekerjaan order ada di halaman order (dibuka otomatis sesudah Simpan); langkah ini = jalan ke sana + ringkasannya.
        const nomorWs = nomorDariRef(ao?.orderRef);
        isi = (
            <div className="grid gap-4">
                <div className="fi-panel grid gap-3">
                    <h2 className="fi-title-3">Order toko ini</h2>
                    {orderDone ? (
                        <MessageStrip tone="pos" title="Order kunjungan sudah tercatat.">
                            {ao?.orderRef === "principal" || principalSales ? `Diinput di sistem ${store.principle}${ao?.invoiceNumber ? ` (No. ${ao.invoiceNumber})` : ""}.`
                                : !nomorWs.length ? "Hasil kunjungan sudah tersimpan." : `Order ${nomorWs.join(", ")} masuk antrean petugas.`}
                        </MessageStrip>
                    ) : (
                        <p className="fi-small">
                            {principalSales
                                ? `Di halaman order: tawarkan item super, input order di sistem ${store.principle}, lalu tekan Sudah input order.`
                                : !INPUT_WEB_JKS ? "Isi stok dan hasil penawaran, kemudian simpan kunjungan tanpa input barang pesanan." : `Di halaman order: isi stok toko, tawarkan item super, lalu input dan kirim order. Sesudah order terkirim Anda kembali ke sini untuk ${MERCHANDISING_AKTIF ? "Merchandising" : "check-out"}.`}
                        </p>
                    )}
                    {antrean.length > 0 ? (
                        // Mode luring: status ORDER belum sampai di server — halaman order (stok, harga, kirim) butuh sinyal.
                        <MessageStrip tone="warn" title="Order butuh sinyal.">
                            Hasil kunjungan masih tersimpan di ponsel. Cari sinyal; halaman order terbuka sesudah hasilnya terkirim.
                        </MessageStrip>
                    ) : (
                        <div><Link className={`fi-btn ${orderDone ? "fi-btn--secondary" : "fi-btn--primary"}`} href={urlOrder}>
                            <ShoppingCart className="fi-icon" aria-hidden />{orderDone ? "Buka lagi halaman order" : "Buka halaman order"}</Link></div>
                    )}
                </div>
            </div>
        );
        kaki = <FooterToolbar message={orderDone ? undefined : "Langkah berikutnya terbuka sesudah order tercatat di halaman order."}>
            {tombolKembali(L.order)}
            {orderDone && <Button variant="primary" onClick={() => pindah(lewatMerch ? L.checkout : L.merch)}>Lanjut</Button>}
        </FooterToolbar>;
    } else if (step === L.merch) {
        // Kunjungan ORDER menjawab item super di halaman order; blok itu hanya muncul di sini bila jawabannya belum lengkap (daftar berubah).
        const tampilIs = !orderTersimpan || isKurang > 0 || !saranIs;
        const kurang = !allMerchDone ? `Lengkapi ${MERCH_STEPS.length - nMerch} butir lagi`
            : !saranIs ? "Muat ulang saran item super dulu"
            : isKurang > 0 ? `Jawab ${isKurang} item super lagi` : tanpaIzin;
        isi = (
            <div className="grid gap-4">
                <div className="fi-panel">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="fi-title-3">Merchandising wajib</h2>
                        <StatusBadge tone={allMerchDone ? "pos" : "neu"}>{nMerch} dari {MERCH_STEPS.length}</StatusBadge>
                    </div>
                    <p className="fi-small fi-muted">Keenam butir wajib dicentang sebelum check-out. Foto bukti per butir otomatis mencentang butirnya.</p>
                </div>
                <ul aria-label="Merchandising" className="fi-panel" style={{ listStyle: "none", gap: 0, padding: "4px 16px" }}>
                    {MERCH_STEPS.map(({ key, label }) => {
                        const id = `merch-${key}`;
                        return (
                            <li key={key} className="grid items-center gap-3" style={{ gridTemplateColumns: "auto minmax(0,1fr) auto", minHeight: 56, borderBottom: "1px solid var(--line)", padding: "6px 0" }}>
                                <input id={id} type="checkbox" checked={Boolean(merch[key])} disabled={saving}
                                    onChange={() => { setMerchPersisted(false); setGalat(""); setMerch((p) => ({ ...p, [key]: !p[key] })); }}
                                    style={{ width: 24, height: 24, minHeight: 0, margin: 0, accentColor: "var(--primary)" }} />
                                <label htmlFor={id} style={{ minHeight: 44, display: "flex", alignItems: "center", cursor: "pointer", overflowWrap: "anywhere" }}>{label}</label>
                                <FotoBukti kecil label="Foto" butir={label} judulGagal="Foto bukti belum terkirim." akibat="Butir ini belum berfoto."
                                    existingUrl={stepPhotos[key]} salesName={store.salesName} custName={store.custName} disabledReason={tanpaIzin}
                                    onPersist={async (url) => {
                                        setMerchPersisted(false);
                                        setStepPhotos((p) => ({ ...p, [key]: url }));
                                        setMerch((p) => ({ ...p, [key]: true })); // foto = bukti → otomatis dicentang
                                    }} />
                            </li>
                        );
                    })}
                </ul>
                {!tampilIs ? null : saranIs
                    ? <ItemSuperBlok info={saranIs} jawaban={jawaban} ubah={ubahJawaban} terkunci={saving || Boolean(tanpaIzin)} isKurang={isKurang} masihBisaOrder={data.kredit && !data.kredit.tahan ? data.kredit.teks : undefined} />
                    : (
                        <MessageStrip tone="neg" title="Saran item super belum termuat.">
                            {galatSaran} Merchandising baru bisa disimpan sesudah saran termuat.{" "}
                            <Button variant="tertiary" busy={memuatSaran} onClick={() => void muatUlangSaran()}>Muat ulang saran</Button>
                        </MessageStrip>
                    )}
                {galat && <MessageStrip tone="neg" title="Gagal menyimpan.">{galat}</MessageStrip>}
            </div>
        );
        kaki = <FooterToolbar message={kurang ?? (merchPersisted ? "Merchandising sudah tersimpan." : undefined)}>
            {tombolKembali(L.merch)}
            <Button variant="primary" busy={saving} disabled={Boolean(kurang)} disabledReason={kurang} onClick={() => void doSaveMerch()}>
                {merchPersisted ? "Lanjut" : "Simpan & lanjut"}
            </Button>
        </FooterToolbar>;
    } else if (step === L.checkout) {
        // #8 di UI: check-out hanya setelah check-in (langkah ini hanya terbuka setelah check-in + status + merch tersimpan).
        const terkunci = !checkinDone ? "Check-in dulu sebelum check-out" : tanpaIzin;
        isi = (
            <div className="grid gap-4">
                <div className="fi-panel">
                    <h2 className="fi-title-3">Ringkasan kunjungan</h2>
                    <KeyValues items={[
                        ["Check-in", `${checkinAt ? `${waktuWita(checkinAt)} WITA` : "Tercatat"}${data.pengganti && ao?.petugasNama ? ` oleh ${ao.petugasNama}` : ""}`],
                        ...(!noo && ao?.stokDicatatPada ? [["Stok", ao.stokLewat ? `Dilewati, ${STOK_LEWAT.find((x) => x.kode === ao.stokLewat)?.label.toLowerCase()}` : !dataStok ? "Tersimpan" : `${Object.values(angka).filter((n) => n !== null).length} barang dicatat`] as [string, ReactNode]] : []),
                        ["Status", ao?.tujuan === "cek_outlet" ? "Cek outlet" : ao?.status === "not_order" && ao.noOrderReasonCode ? `Tidak order · ${alasanLabel(ao.noOrderReasonCode)}` : statusTeks(ao?.status)],
                        ...(ao?.kondisiToko ? [["Kondisi toko", labelKondisi(ao.kondisiToko)] as [string, ReactNode]] : []),
                        ...(orderTersimpan ? [["Order", teksOrder] as [string, ReactNode]] : []),
                        ...(ao?.tagihStatus ? [["Tagihan", teksTagihan(tagihanTersimpan(ao))] as [string, ReactNode]] : []),
                        ...(MERCHANDISING_AKTIF ? [["Merchandising", tutup ? "Dilewati (toko tutup)" : `${nMerch} dari ${MERCH_STEPS.length} · ${Object.keys(stepPhotos).length} foto`] as [string, ReactNode]] : []),
                        ...(!tutup && (MERCHANDISING_AKTIF || orderTersimpan) && (saranIs?.wajib.length ?? 0) > 0 ? [["Item super", ringkasItemSuper(jawaban)] as [string, ReactNode]] : []),
                    ]} />
                </div>
                {!tutup && !noo && !dataStok && stripStok("Pengajuan retur butuh daftar barang ini.")}
                {!tutup && !noo && (dataStok?.barang.length ?? 0) > 0 && <ReturKunjungan kunci={{ salesCode, custCode, principle, date }} barang={dataStok!.barang} salesName={store.salesName} custName={store.custName}
                    terkunci={tanpaIzin ?? (antrean.length > 0 ? "Tunggu isian di ponsel terkirim dulu" : undefined)} />}
                <div className="fi-panel">
                    <h2 className="fi-title-3">{tutup ? "Foto bukti toko tutup" : "Foto check-out"}</h2>
                    <p className="fi-small fi-muted">
                        {tutup ? "Wajib: foto tampak depan toko yang tutup. Foto ini dicatat sebagai check-out dan kunjungan selesai tanpa order."
                            : MERCHANDISING_AKTIF ? "Foto bukti selesai kunjungan." : "Kunjungan selesai sesudah foto ini tersimpan."}
                    </p>
                    <FotoBukti label={tutup ? "Ambil foto bukti toko tutup" : "Ambil foto check-out"} judulGagal={tutup ? "Foto bukti toko tutup belum terkirim." : "Foto check-out belum terkirim."}
                        akibat="Check-out belum tentu tercatat."
                        wajibLokasi={!lokasiBebas} luring titik={lokasiBebas ? null : data.titik} tahap="check-out" salesName={store.salesName} custName={store.custName} disabledReason={terkunci} onPersist={doCheckout} />
                </div>
                <VariantNote bl="BL-28">Check-out tanpa check-in hanya dicegah di layar ini.</VariantNote>
            </div>
        );
        kaki = <FooterToolbar message={tutup ? "Kunjungan selesai sesudah foto bukti toko tutup tersimpan." : "Kunjungan selesai sesudah foto check-out tersimpan."}>{tombolKembali(L.checkout)}</FooterToolbar>;
    } else {
        const durasi = checkinAt && checkoutAt ? Math.max(0, Math.round((new Date(checkoutAt).getTime() - new Date(checkinAt).getTime()) / 60000)) : null;
        isi = (
            <div className="grid gap-4">
                {antrean.length > 0
                    ? <MessageStrip tone="warn" title="Kunjungan selesai di ponsel.">Terkirim otomatis saat ada sinyal; SPV melihatnya setelah terkirim.</MessageStrip>
                    : <MessageStrip tone="pos" title="Kunjungan selesai.">Tersimpan di server; SPV melihatnya di dashboard.</MessageStrip>}
                <div className="fi-panel">
                    <KeyValues items={[
                        ["Waktu", checkinAt && checkoutAt ? `${rentangWita(checkinAt, checkoutAt)} WITA (${durasi} menit)` : "Tercatat"],
                        ["Status", tutup ? `Tidak order · ${alasanLabel(TOKO_TUTUP_CODE)}` : ao?.tujuan === "cek_outlet" ? "Cek outlet" : statusTeks(ao?.status)],
                        ...(orderTersimpan ? [["Order", teksOrder] as [string, ReactNode]] : []),
                        ...(ao?.tagihStatus ? [["Tagihan", teksTagihan(tagihanTersimpan(ao))] as [string, ReactNode]] : []),
                        ...(MERCHANDISING_AKTIF ? [["Merchandising", tutup ? "Dilewati (toko tutup) · foto bukti tersimpan" : `${nMerch} dari ${MERCH_STEPS.length}`] as [string, ReactNode]] : []),
                        ...(!tutup && (MERCHANDISING_AKTIF || orderTersimpan) && (saranIs?.wajib.length ?? 0) > 0 ? [["Item super", ringkasItemSuper(jawaban)] as [string, ReactNode]] : []),
                    ]} />
                </div>
            </div>
        );
        kaki = <FooterToolbar><Button variant="primary" icon={<ArrowLeft className="fi-icon" aria-hidden />} onClick={kembali}>Kembali ke rute</Button></FooterToolbar>;
    }

    return (
        <div>
            <ObjectPageHeader
                breadcrumbs={[{ label: "Rute hari ini", href: "/form-kontrol?tab=ao" }, { label: "Kunjungan" }]}
                title={store.custName}
                status={checkoutDone ? <StatusBadge tone="pos">Selesai</StatusBadge> : checkinDone ? <StatusBadge tone="info">Sedang dikunjungi</StatusBadge> : undefined}
                draft={draf}
                attributes={[
                    { label: "Kode", value: <span className="fi-mono">{store.custCode}</span> },
                    { label: "Principal", value: store.principle },
                    { label: "Tanggal", value: `${tanggalPanjang(date)} · WITA` },
                    { label: "Alamat", value: <span className="flex flex-wrap items-center gap-x-2">
                        <span>{alamatRingkas(store) || KOSONG}</span>
                        <a className="fi-btn fi-btn--tertiary" href={urlPeta({ ...store, ...data.titik })} target="_blank" rel="noopener noreferrer">
                            <MapPin className="fi-icon" aria-hidden />{data.titik ? "Buka peta" : "Cari di peta"}<span className="sr-only"> {store.custName} di Google Maps</span></a>
                    </span> },
                    store.luarRute ? { label: "Jenis", value: <StatusBadge tone="info">{isKodeNoo(store.custCode) ? "Toko baru (NOO)" : "Luar rute"}</StatusBadge> } : { label: "Frekuensi", value: `${store.visitFrequency}×/bulan` },
                    // Owner 14 Nov 2026: realisasi faktur Accurate bulan berjalan s.d. tanggal kunjungan.
                    ...(data.realisasi && /^\d{4}-\d{2}-\d{2}$/.test(date) ? (() => {
                        const bulan = new Intl.DateTimeFormat("id-ID", { month: "long" }).format(new Date(`${date}T00:00:00`));
                        // "750 rb (3 faktur, 50% target)" — label sudah menyebut "Realisasi <bulan>", kata itu tidak diulang di nilainya.
                        const nilai = teksRealisasi({ realisasiBulan: data.realisasi.total, fakturBulan: data.realisasi.faktur, targetToko: store.targetToko }, bulan)
                            .replace(/^realisasi /, "");
                        return [{ label: `Realisasi ${bulan}`, value: nilai }];
                    })() : []),
                    // Owner 14 Nov 2026: limit kredit toko di cabang principal (sisa = limit − piutang sinkron terakhir).
                    ...(data.limit ? [{ label: "Limit kredit", value: <TeksLimit l={data.limit} /> }] : []),
                ]}
                flow={step < L.selesai ? <><Flow steps={flow} label="Langkah kunjungan" /><span className="fi-small fi-subtle">Langkah {posisiLangkah + 1} dari {langkahTampil.length} · {LANGKAH[step]}</span></> : undefined}
            />
            <div className="fi-page" style={{ maxWidth: "46rem" }}>
                <DataTersimpan />
                {tanpaIzin && <MessageStrip tone="warn" title="Hanya bisa dilihat.">{tanpaIzin}</MessageStrip>}
                {gagalLuring ? <KunjunganTertahan kunci={kunci} antrean={antrean} sesudah={() => window.location.reload()} />
                    : antrean.length > 0 && (
                    <MessageStrip tone="warn" title={`${antrean.length} langkah tersimpan di ponsel, menunggu sinyal.`}>
                        Terkirim otomatis saat ada sinyal. Bila lewat pukul 24.00 WITA, SPV memeriksanya dulu.
                    </MessageStrip>
                )}
                {ajuanIt.length > 0 && (
                    <MessageStrip tone="info" title="Diajukan ke IT.">
                        Lokasi {ajuanIt.join(" dan ")} Anda jauh dari titik toko. Kunjungan tetap tersimpan dan menunggu persetujuan IT.
                    </MessageStrip>
                )}
                {wajah && PESAN_WAJAH[wajah.status] && (
                    <MessageStrip tone={PESAN_WAJAH[wajah.status].tone} title={PESAN_WAJAH[wajah.status].judul} onClose={() => setWajah(null)}>
                        {PESAN_WAJAH[wajah.status].isi}
                    </MessageStrip>
                )}
                {ketPelanggan && <MessageStrip tone="warn" title={`${ketPelanggan.label}.`}>{ketPelanggan.kalimat}</MessageStrip>}
                {!noo && step < L.selesai && <PanelNota m={nota} onUlang={muatNota} memeriksa={memeriksaNota} />}
                {isi}
                {!noo && step >= L.stok && step < L.selesai && <JawabKeberatan kunci={{ salesCode, custCode, principle, date }} salesName={store.salesName} custName={store.custName} stok={dataStok?.siap ? dataStok : null} angka={angka} promo={promoToko} stokTersimpan={Boolean(ao?.stokDicatatPada) && !ao?.stokLewat && !ubahStok} alasan={orderStatus === "not_order" ? reasonCode : ""} />}
                {!noo && <PengirimanToko salesCode={salesCode} custCode={custCode} principle={principle} date={date} />}
                {!noo && <ProgramToko kunci={{ salesCode, custCode, principle, date }} salesName={store.salesName} custName={store.custName} sudahCheckin={checkinAt !== null} terkunci={tanpaIzin} onPromo={setPromoToko} />}
                {!noo && <KeluhanToko kunci={{ salesCode, custCode, principle, date }} salesName={store.salesName} custName={store.custName} terkunci={tanpaIzin} />}
            </div>
            {kaki}
        </div>
    );
}

type Hasil = "ordered" | "not_order" | "cek_outlet";
const hasilTersimpan = (ao: AoInfo | null): Hasil | null => !ao?.status || ao.status === "not_visited" ? null : ao.tujuan === "cek_outlet" ? "cek_outlet" : awalDari(ao.status);
/** Status tersimpan → pilihan wizard (kode lama: selain ordered/active — termasuk priority — dianggap tidak order). */
function awalDari(s: string): "ordered" | "not_order" {
    return s === "ordered" || s === "active" ? "ordered" : "not_order";
}
