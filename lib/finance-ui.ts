/*
 * Tujuan: Keputusan murni layar Finance (Fiori S6b): izin tombol di SATU tempat (matriks D-01 sedang disusun), status transfer
 *   terpisah dari status posting (catatan FastAPI + attempt server), kunci per baris (BL-05/BL-49, tidak pasti, data usang),
 *   kapan "Tidak ada di Accurate" boleh dipilih, dan penyaring catatan lama. Tanpa HTTP.
 * Caller: app/(dashboard)/finance/{Finance,posting}.tsx/ts, lib/accurate-write-attempt.ts, finance-ui.test.ts.
 * Dependensi: lib/finance-post-status (postStatusNote, teks C11), lib/promo-ui (tgl), tipe Tone.
 * Main Functions: izinFinance, statusTransfer, statusPosting, kodeTampil, tandaSelesai, lepasKunciLokal, kunciBaris, bedaPengajuan, potongKelompok, alasanTidakAda, saringCatatan, catatanPosting, alasanFaktur,
 *   rencanaPelunasan (tahap 3 owner 10 Des 2026: faktur lunas penuh di Accurate + potongan + selisih pembulatan), nilaiTransfer, alasanTransfer (nominal SPPD rupiah bulat), AKUN_POTONGAN, nilaiCek (cek persis 6 desimal; juga dipakai
 *   lib/accurate-write-attempt di server), jurnalLebihBayar, ruteBankPanin; CBD (owner 16 Des 2026): bagiCbd, cocokCbd, tanggalCbd, alasanCbd, alasanUlangCbd, tandaCbd, alasanBertandaCbd.
 * Side Effects: Tidak ada.
 */
import type { Tone } from "@/components/fiori/core";
import { postStatusNote } from "@/lib/finance-post-status";
import { tgl } from "@/lib/promo-ui";

/** undefined = boleh; selain itu alasan nonaktif yang DITAMPILKAN (tanpa nama kunci izin mentah). */
export type IzinFinance = { posting?: string; tujuan?: string; status?: string; bukti?: string; selesaikan?: string; ekspor?: string };

const BUTUH_UBAH = "Akun Anda belum berwenang mengubah data Finance; minta admin menambahkan izin ubah Finance ke grup akses Anda.";

/**
 * SATU tempat izin tombol Finance (D-01: owner setuju Claude menyusun draf matriks — ubah pemetaan di sini saja). Mengikuti
 * gerbang server (S7-1c, PK-2: kunci lama ∧ kunci baru):
 * - posting = command /api/finance/purchase-payment (update ∧ post_accurate) + unggah bukti /proof (update ∧ upload_proof) + catatan
 *   FastAPI /payments/finance/update (update ∧ transfer);
 * - tujuan (pemasok/rekening) = FastAPI /payments/finance/mapping → finance.update;
 * - status (Belum transfer / Kembalikan ke Pembayaran) = FastAPI /payments/finance/update → finance.update ∧ finance.transfer;
 * - bukti (Tandai CBD sudah ditransfer, bersama `status`) = FastAPI /payments/finance/proof → finance.update ∧ finance.upload_proof;
 * - selesaikan (posting tidak pasti) = /api/finance/purchase-payment/resolve → finance.resolve_unknown (D-14, hanya Finance);
 * - ekspor = FastAPI /payments/finance/export → finance.view ∧ finance.export.
 */
export function izinFinance(keys: ReadonlySet<string>): IzinFinance {
    const ubah = keys.has("finance.update") ? undefined : BUTUH_UBAH;
    const transfer = ubah ?? (keys.has("finance.transfer") ? undefined : "Akun Anda belum berwenang mencatat status transfer; minta admin menambahkan izin transfer Finance.");
    const posting = ubah || transfer || !keys.has("finance.post_accurate") || !keys.has("finance.upload_proof");
    return {
        posting: posting ? "Akun Anda belum berwenang mencatat transfer dan memposting ke Accurate; minta admin menambahkan izin posting Finance." : undefined,
        tujuan: ubah,
        status: transfer,
        bukti: ubah ?? (keys.has("finance.upload_proof") ? undefined : "Akun Anda belum berwenang mengunggah bukti transfer; minta admin menambahkan izin bukti transfer Finance."),
        selesaikan: keys.has("finance.resolve_unknown") ? undefined : "Hanya Finance yang berwenang menyelesaikan posting tidak pasti.",
        ekspor: keys.has("finance.view") && keys.has("finance.export") ? undefined : "Akun Anda belum berwenang mengekspor data Finance.",
    };
}

/** Status TRANSFER (status_pembayaran) — dipisah dari status posting (it02 #11). */
export function statusTransfer(status: string, tanggal?: string): { label: string; tone: Tone } {
    const s = String(status || "").toLowerCase();
    if (s.includes("ajukan ulang")) return { label: "Dikembalikan ke Pembayaran", tone: "warn" };
    if (s.includes("sudah")) return { label: tanggal ? `Ditransfer ${tgl(tanggal)}` : "Sudah ditransfer", tone: "pos" };
    return { label: "Belum transfer", tone: "info" };
}

/** Bagian jawaban GET /api/finance/purchase-payment/attempts yang dipakai layar (kontrak S6-0e). */
export type AttemptFinance = {
    attemptId: string;
    state: string;
    status: "sending" | "stale" | "posted" | "unknown" | "failed";
    stale: boolean;
    accurateNumber: string;
    accurateId?: string;
    actorName: string | null;
    /** Record pengirim (= recordKey). */
    clientRef: string;
    targetDbId: string;
    /** Umur sejak DIBUAT menurut jam DB. */
    ageSeconds: number;
    /** ISO jam DB; selisihnya dipakai menghitung umur sejak PERUBAHAN terakhir (ambang basi server = updatedAt). */
    createdAt: string;
    updatedAt: string;
    createdAtWita: string;
    updatedAtWita: string;
    message: string;
    /** Uang yang ditransfer di atas nilai Purchase Payment ini (0 = pas) dan percobaan Jurnal Umum-nya (null = belum pernah dikirim). */
    lebihBayar?: number;
    jurnal?: { status: "sending" | "stale" | "posted" | "unknown" | "failed"; number: string; updatedAtWita: string } | null;
};

export type KodePosting = "belum" | "sedang" | "terposting" | "tidak_pasti" | "gagal" | "tak_terbaca";

export const LABEL_POSTING: Record<KodePosting, { label: string; tone: Tone }> = {
    belum: { label: "Belum diposting", tone: "neu" },
    sedang: { label: "Sedang diposting", tone: "info" },
    terposting: { label: "Terposting", tone: "pos" },
    tidak_pasti: { label: "Posting tidak pasti", tone: "warn" },
    gagal: { label: "Posting gagal", tone: "neg" },
    tak_terbaca: { label: "Status posting tidak terbaca", tone: "warn" },
};

/** `catatanTidakPasti` = catatan tertinggal sementara catatan Finance `unknown`: mencatatnya = menyelesaikan (hanya Finance, D-14). */
export type StatusPosting = { kode: KodePosting; nomor: string; catatanTertinggal: boolean; catatanTidakPasti?: true };

/**
 * Status POSTING gabungan catatan FastAPI (`accurate_post_status` efektif: "failed" lama bergalat ambigu sudah = unknown di server)
 * dan attempt server terbaru. Attempt `sending` segar = sedang diposting sesi/tab lain; `stale` = TIDAK PASTI (bukan "sedang").
 * Attempt `posted` sementara catatan belum = terposting dengan catatan tertinggal (browser ditutup sebelum mencatat) — menekan
 * posting lagi hanya mencatat hasilnya (server menjawab 409 posted record yang sama, tidak mengirim ulang). Itu HANYA bila attempt
 * milik record ini (`clientRef` = recordKey) di database sesi ini; record lain dengan himpunan faktur sama / database lain = TIDAK
 * PASTI (tinjauan A-3: subjek attempt = himpunan faktur, bukan record).
 */
export function statusPosting(
    row: { accurate_post_status?: string; accurate_purchase_payment_number?: string }, attempt: AttemptFinance | null | undefined,
    milik: { key: string; dbId: string; terbaca?: boolean },
): StatusPosting {
    const ledger = String(row.accurate_post_status || "");
    // Tinjauan B-3: attempt server tak terbaca ≠ "belum diposting". Hanya catatan Finance yang pasti (posted / unknown) tetap berlaku.
    if (milik.terbaca === false && ledger !== "posted" && ledger !== "unknown") return { kode: "tak_terbaca", nomor: "", catatanTertinggal: false };
    const a = attempt?.status;
    if (a === "sending") return { kode: "sedang", nomor: "", catatanTertinggal: false };
    if (ledger === "posted") return { kode: "terposting", nomor: row.accurate_purchase_payment_number || attempt?.accurateNumber || "", catatanTertinggal: false };
    if (a === "posted") {
        const milikSendiri = attempt!.clientRef === milik.key && Boolean(milik.dbId) && attempt!.targetDbId === milik.dbId;
        if (!milikSendiri) return { kode: "tidak_pasti", nomor: "", catatanTertinggal: false };
        return { kode: "terposting", nomor: attempt!.accurateNumber || "", catatanTertinggal: true, ...(ledger === "unknown" ? { catatanTidakPasti: true as const } : {}) };
    }
    if (ledger === "unknown" || a === "unknown" || a === "stale") return { kode: "tidak_pasti", nomor: "", catatanTertinggal: false };
    if (ledger === "failed" || a === "failed") return { kode: "gagal", nomor: "", catatanTertinggal: false };
    return { kode: "belum", nomor: "", catatanTertinggal: false };
}

/**
 * Kode yang DITAMPILKAN: hasil tidak pasti di tab ini (`kunciLokal`, sebelum server sempat mencatatnya) hanya menggeser baris yang
 * masih tampak belum/gagal. Bila server sudah menunjukkan terposting/sedang/tidak pasti, keadaan server yang berlaku — kalau tidak,
 * "Catat hasil posting" buntu di tab yang sama (tinjauan A-2/B-2).
 */
export function kodeTampil(kode: KodePosting, kunciLokal: boolean): KodePosting {
    return kunciLokal && (kode === "belum" || kode === "gagal" || kode === "tak_terbaca") ? "tidak_pasti" : kode;
}

/** Tanda penyelesaian Finance sebuah baris (disimpan saat kunci lokal dipasang; berubah = ada penyelesaian baru). */
export const tandaSelesai = (r: { accurate_post_resolution?: unknown }) => JSON.stringify(r.accurate_post_resolution ?? null);

/**
 * Tinjauan putaran 2 B-4: kunci lokal (hasil tidak pasti di tab ini) lepas saat muat ulang menunjukkan status FINAL yang terjadi
 * sesudah kunci dipasang — catatan Finance terposting, atau diselesaikan (penyelesaian BARU, mis. oleh Finance lain) sebagai tidak
 * ada. Belum/gagal tanpa penyelesaian baru/tidak pasti/sedang/tak terbaca = tetap terkunci (kiriman tab ini belum terjelaskan).
 */
export function lepasKunciLokal(row: { accurate_post_resolution?: unknown }, posting: StatusPosting, tandaSaatKunci: string): boolean {
    if (posting.kode === "terposting") return !posting.catatanTertinggal;
    return posting.kode === "gagal" && Boolean(row.accurate_post_resolution) && tandaSelesai(row) !== tandaSaatKunci;
}

export type KunciBaris = { posting?: string; status?: string; selesaikan?: string; tujuan?: string };

/**
 * Alasan aksi baris nonaktif, urut dari yang paling menjelaskan. `sumber` = data tidak segar (memuat ulang, gagal dimuat ulang,
 * status posting server tidak terbaca); `kunciLokal` = tab ini baru menerima hasil TIDAK PASTI yang belum diselesaikan.
 * Posting yang sudah/mungkin sudah terjadi tidak bisa dikembalikan ke Pembayaran (BL-05/BL-49; server juga menolak 409).
 */
export function kunciBaris(p: { posting: StatusPosting; izin: IzinFinance; sumber?: string; kunciLokal?: boolean }): KunciBaris {
    const { kode, catatanTertinggal } = p.posting;
    const sedang = kode === "sedang" ? "Sedang diposting dari sesi atau tab lain; tunggu hasilnya lalu muat ulang." : undefined;
    const tidakPasti = kodeTampil(kode, Boolean(p.kunciLokal)) === "tidak_pasti";
    const terposting = kode === "terposting";
    const takTerbaca = kode === "tak_terbaca" && !tidakPasti ? "Status posting dari server tidak terbaca; muat ulang dulu." : undefined;
    // Putaran 2 B-1: unknown → posted di FastAPI hanya untuk pemegang izin selesaikan (finance.py post_status_conflict) — tanpa
    // itu tombolnya ditolak server lalu menulis catatan unknown lagi.
    const catatHanyaFinance = catatanTertinggal && p.posting.catatanTidakPasti && p.izin.selesaikan
        ? "Catatan Finance pengajuan ini masih Tidak pasti; hanya Finance yang berwenang mencatat hasil posting ini. Minta Finance membuka pengajuan ini; tidak ada yang perlu dikirim ulang."
        : undefined;
    return {
        posting: takTerbaca ?? sedang ?? catatHanyaFinance
            ?? (terposting && !catatanTertinggal ? "Sudah terposting di Accurate. Pembatalan lewat dokumen pembalik di Accurate." : undefined)
            ?? (tidakPasti ? "Posting tidak pasti: Finance memeriksa Accurate lalu menyelesaikannya sebelum posting lagi." : undefined)
            ?? p.sumber ?? p.izin.posting,
        status: takTerbaca ?? sedang
            ?? (terposting ? "Sudah terposting; status transfer tidak bisa dikembalikan. Pembatalan lewat dokumen pembalik di Accurate." : undefined)
            ?? (tidakPasti ? "Posting tidak pasti; selesaikan dulu sebelum mengubah status transfer." : undefined)
            ?? p.sumber ?? p.izin.status,
        selesaikan: (!tidakPasti ? "Hanya untuk posting tidak pasti." : undefined) ?? sedang ?? p.sumber ?? p.izin.selesaikan,
        tujuan: sedang ?? (terposting && !catatanTertinggal ? "Sudah terposting; tujuan pengajuan ini tidak diubah lagi." : undefined) ?? p.sumber ?? p.izin.tujuan,
    };
}

/**
 * "Tidak ada di Accurate" membuka posting ulang, jadi hanya setelah percobaan basi ≥ 2 menit sejak PERUBAHAN terakhir (server menegakkan
 * `updatedAt` dengan jam DB, tinjauan B; bukan sejak dibuat). Umur sejak ubah = ageSeconds − (updatedAt − createdAt), keduanya jam DB;
 * tak terbaca = dianggap baru berubah. `detikSejakMuat` menambah umur dari GET attempts. Tanpa attempt server (status lama) = boleh.
 */
export function alasanTidakAda(attempt: AttemptFinance | null | undefined, detikSejakMuat: number): string | undefined {
    if (!attempt || attempt.stale) return undefined;
    const jedaUbah = (Date.parse(attempt.updatedAt) - Date.parse(attempt.createdAt)) / 1000;
    const umurUbah = Number.isFinite(jedaUbah) ? Math.max(0, attempt.ageSeconds - Math.max(0, jedaUbah)) : 0;
    const sisa = 120 - (umurUbah + Math.max(0, detikSejakMuat));
    return sisa <= 0 ? undefined : `Tersedia 2 menit setelah percobaan (±${Math.ceil(sisa / 60)} menit lagi); Accurate mungkin masih memproses.`;
}

/**
 * Catatan/galat lama untuk layar: tanpa kalimat ajakan "Coba lagi" (mengulang posting yang tidak pasti = membayar dua kali), tanpa
 * alamat server lokal (mis. "localhost:8000"), dan tanpa kode status "(HTTP nnn)". Hanya tampilan; catatan tersimpan tidak diubah.
 */
export function saringCatatan(teks: string | null | undefined): string {
    return String(teks ?? "")
        // Nama kunci izin mentah dari galat server (mis. "(finance.resolve_unknown)") tidak ditampilkan.
        .replace(/\s*\(finance\.[a-z_]+\)/gi, "")
        // Kode status mentah (mis. "(HTTP 409)") hanya untuk catatan/log, tidak untuk layar (audit desain 001 No 30).
        .replace(/\s*\(HTTP \d{3}\)/g, "")
        // Alamat lokal DULU: titik di "127.0.0.1" memotong kalimat di langkah berikut (tinjauan putaran 2 B-5).
        .replace(/https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\S*/gi, "server")
        .replace(/\b(?:localhost|127\.0\.0\.1)(?::\d+)?/gi, "server")
        // Seluruh KALIMAT yang mengajak mengulang dibuang (bukan hanya frasanya — kalimat terpotong tidak terbaca).
        .replace(/[^.!?]*\bcoba lagi\b[^.!?]*[.!?]?/gi, "")
        .replace(/\s{2,}/g, " ")
        .trim();
}

/** Kalimat status posting di detail (C11): tidak pasti memakai teks postStatusNote, disaring. */
export function catatanPosting(kode: KodePosting, error: string, raw: string): string {
    if (kode === "tidak_pasti") return saringCatatan(postStatusNote("unknown", saringCatatan(error), raw || "unknown"));
    if (kode === "gagal") return `Posting gagal${error ? `: ${saringCatatan(error)}` : ""}. Boleh diposting ulang setelah diperbaiki.`;
    return "";
}

/**
 * Tinjauan A-6: GET /attempts dipotong per 100 kelompok (batas server) DAN per panjang query (batas baris permintaan/header
 * server/proxy — 414). `params` = potongan query yang sudah di-encode, satu per kelompok; hasil = indeks per permintaan, urutan
 * tetap. Satu kelompok yang sendirian melebihi batas tetap dikirim sendiri (server yang memutuskan).
 */
export function potongKelompok(params: string[], maks = 100, maksKarakter = 6000): number[][] {
    const out: number[][] = [];
    let kini: number[] = [];
    let panjang = 0;
    params.forEach((q, i) => {
        if (kini.length && (kini.length >= maks || panjang + 1 + q.length > maksKarakter)) { out.push(kini); kini = []; panjang = 0; }
        kini.push(i);
        panjang += (panjang ? 1 : 0) + q.length;
    });
    if (kini.length) out.push(kini);
    return out;
}

type PengajuanBanding = {
    total_nilai: number; nilai_transfer?: number; status_pembayaran: string; accurate_post_status?: string;
    detail_invoices: Array<{ invoiceNo: string; paymentAmount: number; potonganRinci?: Record<string, number> }>;
    potongan_rinci?: Record<string, number>;
};

/**
 * Tinjauan B-5: baris yang akan ditulis dibaca ULANG sebelum langkah tulis pertama. Kembalikan bagian yang berubah (undefined = sama):
 * pengajuan hilang, nilai dibayar, faktur/nilainya, pembagian potongan, status transfer, atau status posting. Berubah = batal tanpa tulis.
 */
export function bedaPengajuan(lama: PengajuanBanding, kini: PengajuanBanding | undefined): string | undefined {
    if (!kini) return "pengajuan tidak ada lagi di daftar";
    if (Number(lama.total_nilai || 0) !== Number(kini.total_nilai || 0) || nilaiTransfer(lama) !== nilaiTransfer(kini)) return "nilai dibayar";
    const faktur = (x: PengajuanBanding) => (x.detail_invoices || []).map((d) => `${String(d.invoiceNo).trim()}=${Number(d.paymentAmount || 0)}`).sort().join("|");
    if (faktur(lama) !== faktur(kini)) return "faktur atau nilainya";
    const isi = (x: Record<string, number> | undefined) => Object.entries(x ?? {}).sort().join(";");
    if (isi(lama.potongan_rinci) !== isi(kini.potongan_rinci)) return "pembagian potongan";
    const rinci = (x: PengajuanBanding) => (x.detail_invoices || []).map((d) => `${String(d.invoiceNo).trim()}=${Object.entries(d.potonganRinci ?? {}).sort().join(";")}`).sort().join("|");
    if (rinci(lama) !== rinci(kini)) return "pembagian potongan";
    if (String(lama.status_pembayaran || "") !== String(kini.status_pembayaran || "")) return "status transfer";
    if (String(lama.accurate_post_status || "") !== String(kini.accurate_post_status || "")) return "status posting";
    return undefined;
}

/** Faktur yang bisa diposting: ada, dan tidak kosong/BELUM ADA (aturan normalizePurchasePaymentPayload server). */
export function alasanFaktur(detail: Array<{ invoiceNo: string }> | undefined): string | undefined {
    if (!detail?.length) return "Pengajuan tanpa faktur; lengkapi di Pembayaran sebelum posting.";
    const salah = detail.filter((d) => { const n = String(d.invoiceNo || "").trim().toUpperCase(); return !n || n === "BELUM ADA"; }).length;
    return salah ? `${salah} faktur bernomor kosong/BELUM ADA; lengkapi di Pembayaran sebelum posting.` : undefined;
}

// ── Tahap 3 (owner 10 Des 2026): pelunasan Faktur Pembelian di Accurate LENGKAP dengan potongan ─────────────────────────────────
// Rumus Accurate (terbukti dari purchase-payment/detail.do nyata, mis. 110109.2026.12.00005): per faktur `paymentAmount` = yang
// MELUNASI faktur (bayar tunai + diskon), diskon = baris detailDiscount berakun; nilai cek = Σ (paymentAmount − diskon) = uang transfer.

/** Akun potongan yang dipakai Finance selama ini (300 pelunasan terakhir). Owner 15 Des 2026: satu pengajuan/faktur boleh memuat
 *  keduanya sekaligus (pola nyata: 110109.2026.11.00039); nilainya diisi per jenis di keranjang. */
export const AKUN_POTONGAN: Record<string, { no: string; nama: string }> = {
    klaim: { no: "110507", nama: "Piutang Claim Principal" },
    pembelian: { no: "710005", nama: "Potongan Pembelian" },
};
/** Sisa kecil (pembulatan sen, beda WIN vs invoice principal) dilunasi ke akun ini, seperti kebiasaan Finance (54×/120 pelunasan). */
export const AKUN_PEMBULATAN = { no: "600136", nama: "Selisih Pembulatan" };
/** ponytail: batas pembulatan otomatis per faktur; di atasnya sisa tagihan harus dijelaskan (potongan di pengajuan) — bukan ditebak. */
export const BATAS_PEMBULATAN = 1000;
/** Owner 16 Des 2026: invoice principal dibulatkan ke rupiah penuh bisa melebihi sisa Accurate (berpecahan). Lebih sampai batas
 *  ini per faktur = nilai pelunasan mengikuti sisa faktur, kelebihannya dijurnal (jurnalLebihBayar), seperti kebiasaan Finance (diskon negatif
 *  tidak pernah ada). Awalnya Rp 1; dinaikkan owner 16 Des 2026. Di atasnya, atau di atas sisa fakturnya sendiri
 *  (faktur hampir lunas), ditolak: kemungkinan salah bayar. */
export const BATAS_LEBIH_BAYAR = 10_000;
/** Owner 16 Des 2026: kelebihan transfer dicatat lewat Jurnal Umum (debit akun ini, kredit rekening bank), bukan di Purchase Payment.
 *  Dibuat server sesudah Purchase Payment terposting (lib/jurnal-lebih-bayar). */
export const AKUN_UTANG = { no: "210101", nama: "Utang Usaha IDR" };
/** Satu-satunya akun yang boleh muncul sebagai diskon pelunasan (diperiksa lagi di server: normalizePurchasePaymentPayload). */
export const AKUN_DISKON_SAH = [...Object.values(AKUN_POTONGAN).map((a) => a.no), AKUN_PEMBULATAN.no];

/** Rute Bank Panin (SPPD) dibayar dari rekening Panin Dubai; selain itu rekening tujuan principal (mapping Finance). */
export const ruteBankPanin = (paymentMethod: string | undefined) => /panin/i.test(paymentMethod ?? "") && !/non/i.test(paymentMethod ?? "");

/** potonganRinci = potongan per jenis (kunci AKUN_POTONGAN), berjumlah `potongan`. `persis` = paymentAmount dihitung dari sisa Accurate
 *  (bagiCbd), jadi dipakai sampai 6 desimal; tanpa itu dibulatkan sen seperti isian pengajuan. */
export type FakturBayar = { invoiceNo: string; paymentAmount: number; potongan?: number; potonganRinci?: Record<string, number>; catatan?: string; persis?: true };
/** branchId 0 = cabang tidak terbaca. `tanggal` = YYYY-MM-DD ("" tak terbaca). */
export type FakturAccurate = { number: string; sisa: number; vendorNo: string; branchId: number; branchName: string; tanggal?: string; cbd?: string };
export type BarisRencana = { invoiceNo: string; sisa: number; bayar: number; potongan: number; rincian: Array<{ no: string; nama: string; jumlah: number }>; pembulatan: number; /** Transfer di atas sisa faktur. */ lebih: number };
export type DetailPelunasan = { invoiceNo: string; paymentAmount: number; detailDiscount?: Array<{ accountNo: string; amount: number; discountNotes: string }> };
/** lebihBayar = uang yang ditransfer − chequeAmount bila ada faktur lebih bayar (≥ 1 sen; selain itu 0): dijurnal Finance, lihat jurnalLebihBayar. */
export type Rencana =
    | { ok: true; vendorNo: string; branchId: number; branchName: string; chequeAmount: number; lebihBayar: number; detailInvoice: DetailPelunasan[]; baris: BarisRencana[]; jejak: string }
    | { ok: false; alasan: string };

const sen = (x: number) => Math.round(x * 100) / 100;
const mikro = (x: number) => Math.round(x * 1e6) / 1e6;
const rp = (x: number) => `Rp ${sen(x).toLocaleString("id-ID", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
/** Nilai yang harus disalin persis ke Accurate (6 desimal, seperti yang Accurate simpan). */
export const rpPersis = (x: number) => `Rp ${mikro(x).toLocaleString("id-ID", { maximumFractionDigits: 6 })}`;
/** Kalimat Jurnal Umum kelebihan transfer untuk dialog dan tombolnya (contoh owner: JV 19 Nov 2026). */
export const jurnalLebihBayar = (lebih: number, bankNo: string) =>
    `Jurnal Umum ${rpPersis(lebih)}: debit ${AKUN_UTANG.no} ${AKUN_UTANG.nama}, kredit ${bankNo}`;

/** Nilai cek = Σ (paymentAmount − diskon), dijumlah sebagai bilangan bulat 6 desimal supaya persis. Server memeriksa dengan fungsi yang sama. */
export const nilaiCek = (detail: DetailPelunasan[]) => {
    const bulat = (x: number) => Math.round(x * 1e6);
    return detail.reduce((t, d) => t + bulat(d.paymentAmount) - (d.detailDiscount ?? []).reduce((a, x) => a + bulat(x.amount), 0), 0) / 1e6;
};

/** Uang yang benar-benar keluar dari bank: rute Panin = nominal SPPD (`nilai_transfer` dari FastAPI, rupiah bulat per baris surat); selain
 *  itu nilai bayar pengajuan apa adanya. */
export const nilaiTransfer = (r: { total_nilai: number; nilai_transfer?: number }) => Number(r.nilai_transfer ?? r.total_nilai ?? 0);

/** Nominal SPPD hanya boleh beda dari nilai bayar sebesar pembulatannya (≤ Rp 0,50 per baris surat + sen; baris ≤ rekaman pengajuan). Lebih dari
 *  itu surat dan pengajuan tidak lagi sama: ditahan, tidak ditebak mana uang yang keluar. */
export function alasanTransfer(r: { total_nilai: number; nilai_transfer?: number; detail_invoices: unknown[]; performa?: unknown[] }): string | undefined {
    const rekaman = r.performa?.length || r.detail_invoices.length;
    return Math.abs(nilaiTransfer(r) - Number(r.total_nilai || 0)) <= 0.51 * rekaman ? undefined
        : `Nominal SPPD (${rp(nilaiTransfer(r))}) berbeda dari nilai bayar pengajuan ini (${rp(r.total_nilai)}). Periksa berapa yang ditransfer bank, lalu lunasi manual di Accurate atau kembalikan ke Pembayaran.`;
}

/** Potongan satu faktur per akun, jumlahnya tepat `potongan` (jenis terakhir = sisanya); undefined = jenis kosong/asing atau tidak berjumlah sama. */
function rinciAkun(potongan: number, rinci: Record<string, number> | undefined): BarisRencana["rincian"] | undefined {
    const isi = Object.entries(rinci ?? {}).filter(([, n]) => n > 0);
    if (!isi.length || isi.some(([k]) => !Object.hasOwn(AKUN_POTONGAN, k)) || Math.abs(isi.reduce((t, [, n]) => t + n, 0) - potongan) > 0.015) return undefined;
    let belum = potongan;
    return isi.map(([k, n], i) => {
        const jumlah = i === isi.length - 1 ? belum : Math.min(sen(n), belum);
        belum = sen(belum - jumlah);
        return { ...AKUN_POTONGAN[k], jumlah };
    }).filter((x) => x.jumlah > 0);
}

const nilaiBayar = (f: FakturBayar) => (f.persis ? mikro : sen)(Number(f.paymentAmount) || 0);
const nilaiPotongan = (f: FakturBayar) => sen(Number(f.potongan) || 0);

/** Bagi `geser` (nominal surat − Σ nilai bayar) ke faktur: dulu yang mengurangi lebih/kurang bayarnya sendiri, lalu dari faktur terakhir ke
 *  yang masih di dalam batas pembulatan / lebih bayar, supaya urutan faktur tidak membuat pengajuan ditolak. Tidak muat = faktur terakhir. */
function bagiGeser(geser: number, faktur: Array<{ sisa: number; selisih: number }>): number[] {
    const hasil = faktur.map(() => 0);
    const ambil = (i: number, ruang: number) => {
        const x = geser > 0 ? Math.min(geser, Math.max(0, ruang)) : Math.max(geser, Math.min(0, ruang));
        hasil[i] = mikro(hasil[i] + x);
        geser = mikro(geser - x);
    };
    faktur.forEach((f, i) => ambil(i, f.selisih));
    for (let i = faktur.length - 1; i >= 0; i--) ambil(i, faktur[i].selisih - hasil[i] + (geser > 0 ? Math.min(BATAS_LEBIH_BAYAR, faktur[i].sisa) : -BATAS_PEMBULATAN));
    hasil[hasil.length - 1] = mikro(hasil[hasil.length - 1] + geser);
    return hasil;
}

/**
 * Rencana pelunasan satu pengajuan dari SISA TAGIHAN Accurate yang dibaca langsung: tiap faktur dilunasi penuh = bayar (transfer) +
 * potongan pengajuan (satu baris diskon per jenis) + selisih pembulatan (≤ BATAS_PEMBULATAN, akun 600136). Ditolak (tidak ada yang dikirim):
 * faktur tidak ada / sudah lunas di Accurate, pemasok atau CABANG faktur berbeda-beda (Accurate mewajibkan cabang; 100/100 pelunasan
 * terakhir bercabang sama dengan fakturnya, 15 Des 2026), jenis potongan belum diisi, bayar + potongan melebihi sisa
 * (lebih dari BATAS_LEBIH_BAYAR), atau sisa belum terjelaskan > BATAS_PEMBULATAN. Lebih bayar di bawah batas = bayar disesuaikan ke sisa.
 * Nilai cek PERSIS 6 desimal (nilaiCek), tidak dibulatkan sen: lebih Rp 0,00024 saja ditolak Accurate ("Nilai Pembayaran melebihi total
 * pembayaran!", 16 Des 2026), dan semua pelunasan berpecahan yang ada di Accurate nilai ceknya persis.
 * `ditransfer` = uang yang keluar bila bukan Σ paymentAmount: SPPD mencetak rupiah bulat (jurnal 19 Des 2026 kebesaran Rp 0,40 karena
 * ini). Bedanya dibagi bagiGeser: turun = pembulatan 600136, naik = dijurnal.
 */
export function rencanaPelunasan(faktur: FakturBayar[], accurate: FakturAccurate[], ditransfer?: number): Rencana {
    if (!faktur.length) return { ok: false, alasan: "Pengajuan tanpa faktur." };
    const peta = new Map(accurate.map((f) => [f.number.trim().toUpperCase(), f]));
    const baris: BarisRencana[] = [];
    const detailInvoice: DetailPelunasan[] = [];
    const vendor = new Set<string>();
    const cabang = new Map<number, string>();
    const transfer = ditransfer ?? faktur.reduce((t, f) => t + (Number(f.paymentAmount) || 0), 0);
    const geser = ditransfer === undefined ? [] : bagiGeser(mikro(ditransfer - faktur.reduce((t, f) => t + nilaiBayar(f), 0)), faktur.map((f) => {
        const sisa = peta.get(f.invoiceNo.trim().toUpperCase())?.sisa ?? 0; // tidak ada di Accurate = ditolak di bawah
        return { sisa, selisih: mikro(sisa - nilaiBayar(f) - nilaiPotongan(f)) };
    }));
    let adaLebih = false;
    const dilihat = new Set<string>();
    for (const [i, f] of faktur.entries()) {
        const no = f.invoiceNo.trim();
        // Tinjauan tahap 3: faktur yang sama dua kali = dua pelunasan penuh dalam satu kiriman (lunas dobel).
        if (dilihat.has(no.toUpperCase())) return { ok: false, alasan: `Faktur ${no} muncul dua kali di pengajuan ini.` };
        dilihat.add(no.toUpperCase());
        const acc = peta.get(no.toUpperCase());
        if (!acc) return { ok: false, alasan: `Faktur ${no} tidak ditemukan di Accurate.` };
        vendor.add(acc.vendorNo);
        if (!(acc.branchId > 0)) return { ok: false, alasan: `Cabang faktur ${no} di Accurate tidak terbaca.` };
        cabang.set(acc.branchId, acc.branchName);
        if (!(acc.sisa > 0.5)) return { ok: false, alasan: `Faktur ${no} sudah lunas di Accurate; tidak ada yang perlu dibayar.` };
        let bayar = nilaiBayar(f);
        const potongan = nilaiPotongan(f);
        const rincian = potongan > 0 ? rinciAkun(potongan, f.potonganRinci) : [];
        if (!rincian) return { ok: false, alasan: `Jenis potongan ${no} belum diisi di pengajuan (klaim principal / potongan pembelian); kembalikan ke Pembayaran (Ajukan Ulang) lalu isi.` };
        if (!(bayar > 0)) return { ok: false, alasan: `Nilai bayar ${no} kosong.` };
        bayar = mikro(bayar + (geser[i] ?? 0));
        let selisih = mikro(acc.sisa - bayar - potongan);
        const batasLebih = Math.min(BATAS_LEBIH_BAYAR, acc.sisa);
        if (selisih < -batasLebih) return { ok: false, alasan: `Bayar + potongan ${no} (${rp(bayar + potongan)}) melebihi sisa tagihan di Accurate (${rp(acc.sisa)}) lebih dari ${rp(batasLebih)}; periksa nilai bayarnya.` };
        const lebihFaktur = Math.max(0, -selisih);
        if (selisih < 0) { adaLebih = true; bayar = mikro(acc.sisa - potongan); selisih = 0; }
        if (!(bayar > 0)) return { ok: false, alasan: `Potongan ${no} (${rp(potongan)}) menghabiskan sisa tagihan di Accurate (${rp(acc.sisa)}); tidak ada yang ditransfer.` };
        if (selisih > BATAS_PEMBULATAN) {
            return { ok: false, alasan: `Sisa tagihan ${no} di Accurate ${rp(acc.sisa)}, dibayar ${rp(bayar)}${potongan ? ` + potongan ${rp(potongan)}` : ""}: kurang ${rp(selisih)} belum dijelaskan. Tambahkan potongan di pengajuan (Ajukan Ulang), atau lunasi manual di Accurate.` };
        }
        const diskon: NonNullable<DetailPelunasan["detailDiscount"]> = [];
        // Satu jenis: catatan = keterangan pengajuan. Dua jenis: nama akun di depan, supaya keterangan klaim tidak menjelaskan potongan pembelian.
        for (const r of rincian) diskon.push({ accountNo: r.no, amount: r.jumlah, discountNotes: (f.catatan?.trim() ? (rincian.length > 1 ? `${r.nama}: ${f.catatan.trim()}` : f.catatan.trim()) : r.nama).slice(0, 50) });
        if (selisih > 0) diskon.push({ accountNo: AKUN_PEMBULATAN.no, amount: selisih, discountNotes: AKUN_PEMBULATAN.nama });
        detailInvoice.push({ invoiceNo: no, paymentAmount: acc.sisa, ...(diskon.length ? { detailDiscount: diskon } : {}) });
        baris.push({ invoiceNo: no, sisa: acc.sisa, bayar, potongan, rincian, pembulatan: selisih, lebih: lebihFaktur });
    }
    if (vendor.size !== 1) return { ok: false, alasan: `Faktur pengajuan ini milik ${vendor.size} pemasok Accurate berbeda (${[...vendor].join(", ")}); satu pelunasan hanya untuk satu pemasok.` };
    if (cabang.size !== 1) return { ok: false, alasan: `Faktur pengajuan ini milik ${cabang.size} cabang Accurate berbeda (${[...cabang.values()].join(", ")}); satu pelunasan hanya untuk satu cabang. Kembalikan ke Pembayaran (Ajukan Ulang) lalu pisahkan per cabang.` };
    const vendorNo = [...vendor][0];
    const [branchId, branchName] = [...cabang][0];
    const chequeAmount = nilaiCek(detailInvoice);
    const lebih = adaLebih ? mikro(transfer - chequeAmount) : 0;
    return { ok: true, vendorNo, branchId, branchName, chequeAmount, lebihBayar: lebih >= 0.01 ? lebih : 0, detailInvoice, baris, jejak: JSON.stringify({ vendorNo, branchId, chequeAmount, detailInvoice }) };
}

// ── CBD (bayar di muka) dilunasi lewat LPB yang datang kemudian — owner 16 Des 2026 ─────────────────────────────────────────────
/** "SI 1 (PO 2) /DO-3 (CBD TGL 4/12/26)" -> "CBD TGL 4/12/26" (cara gudang/Finance menandai barang yang sudah dibayar di muka). */
export const tandaCbd = (keterangan: unknown): string => (/\bCBD\b[^\n)]*/i.exec(String(keterangan ?? ""))?.[0] ?? "").trim().slice(0, 40);

/** LPB bertanda CBD hanya boleh dilunasi lewat pengajuan CBD-nya, termasuk bila terlanjur diajukan biasa; undefined = tidak bertanda.
 *  Diperiksa di layar Finance (tanda sinkron + bacaan langsung) DAN di server posting (periksaTerhadapSisa). */
export const alasanBertandaCbd = (nomor: string, cbd: string | undefined): string | undefined => cbd
    ? `Faktur ${nomor} bertanda ${cbd} di Accurate, jadi sudah dibayar di muka. Jangan dibayar lagi: kembalikan ke Pembayaran, lalu hubungkan ke CBD-nya.` : undefined;

/** Alasan pengajuan bukan LPB belum bisa diposting; undefined = LPB, atau CBD yang sudah punya LPB terhubung. */
export function alasanCbd(tipe: string, lpbTerhubung: number | undefined): string | undefined {
    if (tipe === "LPB" || (tipe === "CBD" && Number(lpbTerhubung) > 0)) return undefined;
    return tipe === "CBD" ? "CBD ini belum dihubungkan ke LPB. Setelah LPB-nya datang, tekan Hubungkan LPB, baru diposting."
        : `${tipe} tidak punya Faktur Pembelian di Accurate; pelunasannya dicatat manual di Accurate.`;
}

/** Alasan CBD tidak bisa dikembalikan ke Pembayaran (cermin finance.py post_status_conflict): uangnya sudah keluar, atau masih punya LPB. */
export function alasanUlangCbd(r: { tipe_pengajuan: string; status_pembayaran: string; lpb_terhubung?: number }): string | undefined {
    if (r.tipe_pengajuan !== "CBD") return undefined;
    if (/sudah/i.test(r.status_pembayaran)) return "CBD ini sudah ditandai ditransfer; tandai Belum transfer dulu bila uangnya ternyata tidak keluar.";
    return r.lpb_terhubung ? "CBD ini masih terhubung ke LPB; lepas hubungannya dulu." : undefined;
}

/** Kelebihan transfer CBD yang boleh per LPB = pembulatan rupiah saja (owner 16 Des 2026: nilai CBD beda = DITAHAN). Sengaja TIDAK
 *  mengikuti BATAS_LEBIH_BAYAR: batas itu berlaku per faktur, jadi menaikkannya akan mengalikan kelonggaran dengan jumlah LPB di CBD. */
const LEBIH_CBD = 0.99;
/** Selisih (tagihan LPB − transfer − potongan) yang boleh diposting; dipakai juga dialog Hubungkan supaya "cocok" berarti sama. */
export const cocokCbd = (selisih: number, jumlahLpb: number) => selisih <= BATAS_PEMBULATAN && selisih >= -LEBIH_CBD * jumlahLpb;

/**
 * Satu transfer CBD + potongannya dibagi ke SEMUA LPB terhubung menurut sisa tagihan Accurate, supaya rencanaPelunasan melunasi tiap
 * LPB penuh. Nilainya harus cocok: LPB = transfer + potongan, kurang ≤ BATAS_PEMBULATAN untuk seluruh CBD (dicatat pembulatan di LPB
 * terbesar), lebih ≤ LEBIH_CBD per LPB (dijurnal). Di luar itu DITAHAN, tidak ada LPB yang dilunasi sebagian. Potongan diletakkan
 * di LPB terbesar, seperti kebiasaan Finance di Accurate; meluap ke LPB berikutnya bila tidak cukup.
 */
export function bagiCbd(p: { dibayar: number; potonganRinci: Record<string, number>; totalPotongan: number; catatan?: string }, lpb: string[], accurate: FakturAccurate[]): { ok: true; faktur: FakturBayar[] } | { ok: false; alasan: string } {
    const peta = new Map(accurate.map((f) => [f.number.trim().toUpperCase(), f]));
    for (const no of lpb) {
        const f = peta.get(no.trim().toUpperCase());
        if (!f) return { ok: false, alasan: `Faktur ${no} tidak ditemukan di Accurate.` };
        if (!(f.sisa > 0.5)) return { ok: false, alasan: `Faktur ${no} sudah lunas di Accurate; lepas dari CBD ini bila dibayar lewat pembayaran lain.` };
    }
    const rinci = Object.entries(p.potonganRinci).filter(([, n]) => n > 0);
    const potongan = sen(rinci.reduce((t, [, n]) => t + n, 0));
    if (Math.abs(potongan - sen(p.totalPotongan)) > 0.015) return { ok: false, alasan: `Jenis potongan CBD (${rp(p.totalPotongan)}) belum diisi; tekan Ubah potongan CBD lalu isi klaim atau potongan pembeliannya.` };
    const sisa = lpb.map((no) => peta.get(no.trim().toUpperCase())!.sisa);
    const total = mikro(sisa.reduce((t, n) => t + n, 0));
    const selisih = mikro(total - p.dibayar - potongan);
    const rumus = `LPB terhubung ${rp(total)}, CBD ditransfer ${rp(p.dibayar)}${potongan ? ` + potongan ${rp(potongan)}` : ""}`;
    if (selisih > BATAS_PEMBULATAN) return { ok: false, alasan: `${rumus}: transfernya kurang ${rp(selisih)}. Periksa LPB yang dihubungkan, atau isi potongan klaim/pembelian yang menjelaskannya.` };
    if (!cocokCbd(selisih, lpb.length)) return { ok: false, alasan: `${rumus}: transfernya lebih ${rp(-selisih)}. Hubungkan LPB lain dari CBD ini yang sudah datang, atau tunggu LPB berikutnya.` };
    const faktur: FakturBayar[] = lpb.map((no, i) => ({ invoiceNo: no, paymentAmount: sisa[i], potongan: 0, potonganRinci: {}, catatan: p.catatan, persis: true }));
    const urut = [...faktur].sort((a, b) => b.paymentAmount - a.paymentAmount);
    if (selisih >= 0) urut[0].paymentAmount = mikro(urut[0].paymentAmount - selisih);
    else for (let lebih = -selisih, i = 0; lebih > 0 && i < urut.length; i++) {
        const x = Math.min(lebih, LEBIH_CBD);
        urut[i].paymentAmount = mikro(urut[i].paymentAmount + x);
        lebih = mikro(lebih - x);
    }
    for (const [jenis, n] of rinci) {
        let belum = sen(n);
        for (const f of urut) {
            const muat = Math.min(belum, Math.floor(f.paymentAmount - 1)); // sisakan uang transfer ≥ Rp 1 di tiap LPB
            if (!(muat > 0)) continue;
            f.paymentAmount = mikro(f.paymentAmount - muat);
            f.potongan = sen(f.potongan! + muat);
            f.potonganRinci![jenis] = muat;
            belum = sen(belum - muat);
            if (!(belum > 0)) break;
        }
        if (belum > 0) return { ok: false, alasan: `${rumus}: potongannya menghabiskan tagihan LPB; tidak ada uang transfer yang bisa dilunasi.` };
    }
    return { ok: true, faktur };
}

/** Tanggal pelunasan CBD di Accurate = tanggal LPB terakhir bila lebih baru dari transfernya (12/12 pelunasan CBD Finance: tidak pernah
 *  sebelum LPB-nya); tanggal transfer ditulis di keterangan. Keduanya YYYY-MM-DD. */
export const tanggalCbd = (transfer: string, lpbTerakhir: string | undefined) => (lpbTerakhir && lpbTerakhir > transfer ? lpbTerakhir : transfer);
