import { nominalKeTeks } from "../angka-lokal";
import { offPrinciples } from "./constants";
import type { OffBatchRow, OffItemRow, OffPaymentRow } from "./types";

// ponytail: ejaan lama KINO (dikoreksi S7-2b, 17 Okt 2026) masih tersimpan di off_batch lama; menyunting batch itu menyimpan
// ulang nama resmi (principleName = nextPrinciple.name). Hapus entri ini bila tak ada lagi batch Draft/Returned berejaan lama.
const EJAAN_LAMA: Record<string, string> = { "KINO INDONESIA. TBK, PT": "KINO" };

export function getPrincipleByName(name: string) {
    return offPrinciples.find((item) => item.name === name) ?? (Object.hasOwn(EJAAN_LAMA, name) ? getPrincipleByCode(EJAAN_LAMA[name]) : undefined);
}

export function getPrincipleByCode(code: string) {
    return offPrinciples.find((item) => item.code === code);
}

/**
 * Build No Pengajuan.
 * SPV:   001/{KODE}/{BULAN}/{TAHUN}       mis. 001/GDI/05/2026
 * Claim: 001/CLM/{KODE}/{BULAN}/{TAHUN}   mis. 001/CLM/GDI/05/2026  (#1-3)
 */
export function buildNoPengajuan(
    gelombang: string,
    principleCode: string,
    bulan: string,
    tahun: string,
    createdByRole?: string | null,
) {
    if (createdByRole === "claim") {
        return `${gelombang}/CLM/${principleCode}/${bulan}/${tahun}`;
    }
    return `${gelombang}/${principleCode}/${bulan}/${tahun}`;
}

export function sanitizePdfFileName(noPengajuan: string) {
    return `${noPengajuan.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "")}.pdf`;
}

/**
 * Galat Postgres 23505 (nilai kembar) pada `kolom` (kosong = kolom mana pun). Drizzle membungkus galat aslinya di `cause` dan pesan luarnya
 * memuat SELURUH nama kolom perintah, jadi jangan mencocokkan teks pesan.
 */
export function nilaiKembar(error: unknown, kolom = ""): boolean {
    for (let e = error as { code?: unknown; constraint?: unknown; detail?: unknown; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
        if (e.code === "23505") return `${e.constraint ?? ""} ${e.detail ?? ""}`.includes(kolom);
    }
    return false;
}

/** Nominal ketikan id-ID ("Rp 1.500.000,50") atau angka -> rupiah. Tidak terbaca = 0, jadi cek galatNominal sebelum menyimpan. */
export function parseCurrency(value: unknown) {
    if (typeof value === "number") return Number.isFinite(value) ? value : 0;
    const r = nominalKeTeks(String(value ?? ""), { ketat: true });
    return "galat" in r ? 0 : Number(r.teks);
}

/** Kalimat galat bila nominal tidak terbaca; undefined = terbaca (kosong = 0). Dipakai form dan server. */
export function galatNominal(value: unknown): string | undefined {
    if (typeof value === "number") return undefined;
    const r = nominalKeTeks(String(value ?? ""), { ketat: true });
    return "galat" in r ? r.galat : undefined;
}

/** galatNominal untuk daftar item: menyebut nomor item pertama yang salah. */
export function galatNominalItem(items: Array<{ nominal?: unknown }>): string | undefined {
    const i = items.findIndex((item) => galatNominal(item?.nominal));
    return i < 0 ? undefined : `Nominal item ${i + 1} belum benar. ${galatNominal(items[i].nominal)}`;
}

export function money(value: number | null | undefined) {
    return `Rp ${Number(value || 0).toLocaleString("id-ID")}`;
}

function terbilang(value: number): string {
    const units = ["", "Satu", "Dua", "Tiga", "Empat", "Lima", "Enam", "Tujuh", "Delapan", "Sembilan", "Sepuluh", "Sebelas"];
    if (value < 12) return units[value];
    if (value < 20) return `${terbilang(value - 10)} Belas`;
    if (value < 100) return `${terbilang(Math.floor(value / 10))} Puluh ${terbilang(value % 10)}`.trim();
    if (value < 200) return `Seratus ${terbilang(value - 100)}`.trim();
    if (value < 1000) return `${terbilang(Math.floor(value / 100))} Ratus ${terbilang(value % 100)}`.trim();
    if (value < 2000) return `Seribu ${terbilang(value - 1000)}`.trim();
    if (value < 1000000) return `${terbilang(Math.floor(value / 1000))} Ribu ${terbilang(value % 1000)}`.trim();
    if (value < 1000000000) return `${terbilang(Math.floor(value / 1000000))} Juta ${terbilang(value % 1000000)}`.trim();
    if (value < 1000000000000) return `${terbilang(Math.floor(value / 1000000000))} Miliar ${terbilang(value % 1000000000)}`.trim();
    return `${terbilang(Math.floor(value / 1000000000000))} Triliun ${terbilang(value % 1000000000000)}`.trim();
}

export function terbilangRupiah(value: number | null | undefined) {
    const amount = Math.floor(Number(value || 0));
    if (amount <= 0) return "Nol Rupiah";
    return `${terbilang(amount)} Rupiah`.replace(/\s+/g, " ").trim();
}

export function indonesianMonthName(value: string | number) {
    const months = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
    const index = Number(value) - 1;
    return months[index] || String(value);
}

export function formatIndonesianLongDate(value: Date = new Date()) {
    return new Intl.DateTimeFormat("id-ID", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "Asia/Makassar",
    }).format(value);
}

export function docsLabel(item: OffItemRow) {
    const docs = [
        item.kwt ? "KWT" : "",
        item.skp ? "SKP" : "",
        item.fp ? "FP" : "",
        item.pc ? "PC" : "",
        item.foto ? "Foto" : "",
        item.rekap ? "Rekap" : "",
        item.others ? "Others" : "",
    ].filter(Boolean);
    return docs.length ? docs.join(", ") : "-";
}

export function safeText(value: unknown) {
    return String(value ?? "").replace(/[^\x09\x0A\x0D\x20-\x7E]/g, "?");
}

export function fitText(value: unknown, maxChars: number) {
    const text = safeText(value);
    return text.length > maxChars ? `${text.slice(0, Math.max(0, maxChars - 1))}.` : text;
}

export function formatDateForPrint(value: string | null | undefined) {
    const raw = String(value || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw || "-";
    const [year, month, day] = raw.split("-");
    return `${day}/${month}/${year}`;
}

export function formatPeriodForPrint(value: string | null | undefined) {
    const raw = String(value || "").trim();
    if (!raw) return "-";
    const [start, end] = raw.split(" - ");
    if (start && end) return `${formatDateForPrint(start)} - ${formatDateForPrint(end)}`;
    return formatDateForPrint(raw);
}

export function publicBatch(batch: OffBatchRow) {
    return {
        ...batch,
        pdfUrl: batch.pdfPath ? `/api/off-program-control/batches/${batch.id}/pdf` : null,
        receiptPdfUrl: batch.receiptPdfPath ? `/api/off-program-control/batches/${batch.id}/kwitansi` : null,
    };
}

export function publicPayment(payment: OffPaymentRow) {
    const safePayment = { ...payment };
    delete (safePayment as Partial<OffPaymentRow>).paymentProofPath;
    return {
        ...safePayment,
        proofUrl: payment.paymentProofPath ? `/api/off-program-control/payments/${payment.id}/proof` : null,
    };
}

/**
 * BL-10 (owner 8 Okt): pelaku yang menyetujui batch buatannya sendiri (validasi klaim / verifikasi final)
 * wajib memberi alasan ≥ 5 karakter. Bukan pembuat → alasan diabaikan (null).
 * Masa transisi: layar OPC lama tidak mengirim field ini → lolos, ditandai `sendiriTanpaAlasan` di audit.
 * Field DIKIRIM tapi pendek → tetap ditolak.
 */
export function resolveAlasanSendiri(
    createdBy: string | null | undefined,
    actorId: string,
    raw: unknown,
): { ok: true; alasanSendiri: string | null; sendiriTanpaAlasan?: true } | { ok: false; error: string } {
    if (!createdBy || createdBy !== actorId) return { ok: true, alasanSendiri: null };
    // ponytail: transisi sampai layar OPC lama diganti Fiori; hapus cabang ini setelah itu.
    if (raw === undefined) return { ok: true, alasanSendiri: null, sendiriTanpaAlasan: true };
    const alasan = typeof raw === "string" ? raw.trim() : "";
    if (alasan.length < 5)
        return { ok: false, error: "Anda pembuat pengajuan ini. Alasan menyetujui sendiri wajib diisi (minimal 5 karakter)." };
    return { ok: true, alasanSendiri: alasan };
}
