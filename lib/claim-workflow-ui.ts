/*
 * Tujuan: Helper murni layar Claim Workflow (Fiori S4b): satu set badge status, alur tahap, umur sejak dikirim ke principal,
 *   pratinjau pajak dengan pembulatan yang sama dengan server, daftar periksa penutupan, kalimat riwayat, pola No Claim terbaca,
 *   dan pesan galat muat. Tidak ada logic bisnis baru, hanya penyajian.
 * Caller: app/(dashboard)/claim-workflow/ClaimList.tsx, app/(dashboard)/claim-workflow/[id]/ClaimDetail.tsx, claim-workflow-ui.test.ts.
 * Dependensi: lib/claim-workflow/{constants,calculations,tax} (pure); lib/tampil (tanggalWita, sebabHttp).
 * Main Functions: statusKlaim, tahapKlaim, alurKlaim, umurHari, hitungBaris, syaratTutup, alasanAksi, pilahBerkas, ringkasStatus, teksBeda, kalimatAudit, polaTerbaca, labelLingkup,
 *   tanggalWita (= lib/tampil), pesanGalat, DOKUMEN.
 * Side Effects: Tidak ada.
 */
import type { FlowStep, Tone } from "@/components/fiori/core";
import { claimWorkflowStatuses as S, claimWorkflowTransitions, isLegacyPekaStatus } from "@/lib/claim-workflow/constants";
import { calculateClaimAmount } from "@/lib/claim-workflow/calculations";
import { berkasTerbuka, bolehAksiTax, type BedaItem, type TahapTax } from "@/lib/claim-workflow/tax";
import { rupiah } from "@/lib/promo-ui";
import { sebabHttp, tanggalWita as tanggalWitaBersama } from "@/lib/tampil";

/** Satu set badge (A3): Dibayar sebagian kuning, Lunas hijau, Ditutup netral. Kode status mentah tidak tampil. */
const STATUS_KLAIM: Record<string, { label: string; tone: Tone }> = {
    [S.draft]: { label: "Draf", tone: "neu" },
    [S.needRevision]: { label: "Perlu revisi", tone: "warn" },
    [S.readyToSubmit]: { label: "Siap dikirim", tone: "info" },
    [S.submittedToPrincipal]: { label: "Dikirim", tone: "info" },
    [S.outstanding]: { label: "Menunggu bayar", tone: "warn" },
    [S.partiallyPaid]: { label: "Dibayar sebagian", tone: "warn" },
    [S.paid]: { label: "Lunas", tone: "pos" },
    [S.closed]: { label: "Ditutup", tone: "neu" },
    [S.cancelled]: { label: "Dibatalkan", tone: "neg" },
};

/** Status PEKA lama (alur sudah pensiun) diperlakukan sebagai Dikirim, sama seperti server. */
export function statusKlaim(status: string | null | undefined): { label: string; tone: Tone } {
    if (!status) return STATUS_KLAIM[S.draft];
    if (isLegacyPekaStatus(status)) return STATUS_KLAIM[S.submittedToPrincipal];
    return STATUS_KLAIM[status] ?? { label: "Status tidak dikenal", tone: "neu" };
}

export type TahapKey = "draf" | "siap" | "dikirim" | "sebagian" | "lunas" | "ditutup" | "batal" | "lain";

/** Tahap kerja untuk tile saring dan footer: satu aksi utama per tahap. */
export function tahapKlaim(status: string | null | undefined): TahapKey {
    if (!status || status === S.draft || status === S.needRevision) return "draf";
    if (status === S.readyToSubmit) return "siap";
    if (status === S.submittedToPrincipal || status === S.outstanding || isLegacyPekaStatus(status)) return "dikirim";
    if (status === S.partiallyPaid) return "sebagian";
    if (status === S.paid) return "lunas";
    if (status === S.closed) return "ditutup";
    if (status === S.cancelled) return "batal";
    return "lain";
}

const ALUR = ["Draf", "Siap dikirim", "Dikirim", "Dibayar", "Ditutup"] as const;

/** Langkah Draf → Siap dikirim → Dikirim → Dibayar → Ditutup; Perlu revisi = langkah Draf terlambat, Dibatalkan = berhenti. */
export function alurKlaim(status: string | null | undefined): FlowStep[] {
    const tahap = tahapKlaim(status);
    if (tahap === "batal") return [{ label: "Draf", state: "done" }, { label: "Siap dikirim", state: "done" }, { label: "Dikirim", state: "done" }, { label: "Dibatalkan", state: "stop" }];
    const kini = { draf: 0, siap: 1, dikirim: 2, sebagian: 3, lunas: 4, ditutup: 5, lain: 0 }[tahap];
    return ALUR.map((label, i) => ({
        label,
        state: i < kini ? "done" : i === kini ? (status === S.needRevision ? "late" : "current") : "todo",
    }));
}

/** Satu definisi umur: hari penuh sejak dikirim ke principal (sama dengan dayDiff di /api/claim-workflow/outstanding). */
export function umurHari(dikirimPada: string | Date | null | undefined, now = Date.now()): number | null {
    if (!dikirimPada) return null;
    const t = (dikirimPada instanceof Date ? dikirimPada : new Date(dikirimPada)).getTime();
    if (!Number.isFinite(t)) return null;
    return Math.max(0, Math.floor((now - t) / 86_400_000));
}

const angka = (v: string | number | null | undefined) => Number(v || 0) || 0;

/** Pratinjau pajak satu item dengan fungsi server (PPN/PPh dibulatkan ke rupiah), bukan toFixed(2). */
export function hitungBaris(v: { dpp: string | number; ppnRate: string | number; pphRate: string | number }) {
    return calculateClaimAmount(angka(v.dpp), angka(v.ppnRate), angka(v.pphRate));
}

type BerkasTutup = {
    status: string; noClaim?: string | null; totalClaim: number; totalPaid: number; remainingAmount: number;
    claimLetterPdfPath?: string | null; summaryPdfPath?: string | null; receiptPdfPath?: string | null;
};

/** Delapan syarat penutupan berkas (cermin close/route.ts), dalam bahasa tugas. */
export function syaratTutup(b: BerkasTutup, pembayaranAktif: number): Array<{ label: string; ok: boolean }> {
    const total = Number(b.totalClaim || 0);
    const dibayar = Number(b.totalPaid || 0);
    return [
        { label: "Status Lunas", ok: b.status === S.paid },
        { label: "Sisa tagihan Rp 0", ok: Number(b.remainingAmount || 0) === 0 },
        { label: "Dibayar sebesar total klaim (lebih dari 0)", ok: dibayar >= total && total > 0 },
        { label: "Ada pembayaran aktif", ok: pembayaranAktif > 0 },
        { label: "No Claim terisi", ok: Boolean(String(b.noClaim ?? "").trim()) },
        { label: "Surat klaim (PDF) ada", ok: Boolean(b.claimLetterPdfPath) },
        { label: "Ringkasan (PDF) ada", ok: Boolean(b.summaryPdfPath) },
        { label: "Kwitansi (PDF) ada", ok: Boolean(b.receiptPdfPath) },
    ];
}

/** Satu set badge tahap Tax; labelnya LABEL_TAX (lib/claim-workflow/tax). */
export const NADA_TAX: Record<TahapTax, Tone> = { tidak_perlu: "neu", belum_dikirim: "warn", menunggu: "info", dikembalikan: "neg", disetujui: "pos", berubah: "warn" };

export type AksiBerkas = "setujui_tax" | "kembalikan_tax" | "kirim_tax" | "siap" | "draf" | "kirim";
/** Alasan dihitung server (lib/claim-workflow/berkas-db): isi = item dan No Claim, dokumen = isi + Tax, siap = dokumen + tiga PDF; "" = lolos. */
export type SyaratBerkas = { status: string; tahap: TahapTax; alasan: { isi: string; dokumen: string; siap: string }; alasanPutus: string | null };

const dariStatus = (aksi: keyof typeof claimWorkflowTransitions, status: string) => (claimWorkflowTransitions[aksi].dari as readonly string[]).includes(status);

/** "" = berkas bisa ikut aksi ini, teks = tertahan karena itu, null = bukan tahapnya (tidak disebut). Server memeriksa ulang. */
export function alasanAksi(aksi: AksiBerkas, b: SyaratBerkas): string | null {
    if (aksi === "setujui_tax" || aksi === "kembalikan_tax") return b.alasanPutus;
    if (aksi === "kirim_tax") return berkasTerbuka(b.status) && bolehAksiTax("kirim", b.tahap) ? b.alasan.isi : null;
    if (aksi === "siap") return dariStatus("mark_ready", b.status) ? b.alasan.siap : null;
    if (aksi === "kirim") return dariStatus("submit_to_principal", b.status) ? b.alasan.siap : null;
    return dariStatus("return_to_draft", b.status) ? "" : null;
}

export function pilahBerkas<T extends SyaratBerkas>(aksi: AksiBerkas, berkas: readonly T[]): { bisa: T[]; tahan: Array<{ b: T; alasan: string }> } {
    const nilai = berkas.map((b) => ({ b, alasan: alasanAksi(aksi, b) }));
    return { bisa: nilai.filter((x) => x.alasan === "").map((x) => x.b), tahan: nilai.flatMap(({ b, alasan }) => (alasan ? [{ b, alasan }] : [])) };
}

const hitung = (teks: readonly string[]) => [...Map.groupBy(teks, (t) => t)].map(([t, isi]) => [t, isi.length] as const);
/** "2 berkas sedang diperiksa Tax · 1 berkas belum punya No Claim". */
export const ringkasAlasan = (tahan: ReadonlyArray<{ alasan: string }>) => hitung(tahan.map((t) => t.alasan)).map(([t, n]) => `${n} berkas ${t}`).join(" · ");
/** "4 Dikirim · 1 Draf" untuk klaim yang berkasnya tidak seragam. */
export const ringkasStatus = (berkas: ReadonlyArray<{ status: string }>) => hitung(berkas.map((b) => statusKlaim(b.status).label)).map(([t, n]) => `${n} ${t}`).join(" · ");

const RUPIAH_BEDA = new Set(["DPP", "nilai klaim"]);
/** Satu perubahan antar versi Tax sebagai kalimat: "SRT/1 · TK Cahaya: DPP Rp 1.000 → Rp 2.000". */
export function teksBeda({ item, jenis, ubah }: BedaItem): string {
    const nama = [item.noSurat, item.outlet].filter(Boolean).join(" · ") || "Item";
    if (jenis !== "ubah") return `${nama}: ${jenis === "baru" ? "item baru" : "item keluar"} (${rupiah(item.nilaiKlaim)})`;
    return `${nama}: ${ubah.map((u) => { const t = (v: unknown) => (v == null || v === "" ? "-" : RUPIAH_BEDA.has(u.kolom) ? rupiah(Number(v)) : typeof v === "number" ? v.toLocaleString("id-ID") : String(v)); return `${u.kolom} ${t(u.dari)} → ${t(u.ke)}`; }).join(", ")}`;
}

export const DOKUMEN = [
    { key: "claim-letter", label: "Surat klaim", path: "claimLetterPdfPath", at: "claimLetterGeneratedAt" },
    { key: "summary", label: "Ringkasan", path: "summaryPdfPath", at: "summaryGeneratedAt" },
    { key: "receipt", label: "Kwitansi", path: "receiptPdfPath", at: "receiptGeneratedAt" },
] as const;

const AKSI: Record<string, string> = {
    create_from_off: "Membuat klaim dari OFF Program Control",
    mark_ready: "Menandai siap dikirim",
    return_to_draft: "Mengembalikan ke draf",
    submit_to_principal: "Mengirim ke principal",
    update_item_tax: "Mengubah pajak item",
    tax_dikirim: "Mengirim ke Tax untuk pemeriksaan PPN/PPh",
    tax_disetujui: "Menyetujui PPN/PPh (Tax)",
    tax_dikembalikan: "Mengembalikan ke Claim (Tax)",
    claim_documents_generated_all: "Membuat surat klaim, ringkasan, dan kwitansi",
    claim_letter_generated: "Membuat surat klaim",
    claim_letter_combined_generated: "Membuat surat klaim gabungan",
    pdf_generated: "Membuat surat klaim",
    claim_summary_generated: "Membuat ringkasan",
    claim_receipt_generated: "Membuat kwitansi",
    receipt_pdf_generated: "Membuat kwitansi",
    no_claim_assigned: "Mengisi No Claim",
    no_claim_changed_invalidated_documents: "Mengganti No Claim; dokumen lama dihapus",
    no_claim_synced_to_off: "Menyalin No Claim ke OFF Program Control",
    claim_submission_created: "Membuat berkas klaim",
    claim_submissions_created_per_item: "Membuat berkas klaim per item",
    claim_submission_updated: "Mengubah berkas klaim",
    claim_submission_merged: "Menggabungkan berkas klaim",
    claim_submission_items_assigned: "Memindahkan item ke berkas lain",
    claim_submission_status_synced: "Menyamakan status berkas",
    payment_created: "Mencatat pembayaran",
    payment_voided: "Membatalkan pembayaran",
    payment_status_recalculated: "Menghitung ulang status pembayaran",
    claim_closed: "Menutup klaim",
};

const AKSI_PER_BERKAS = new Set(["mark_ready", "return_to_draft", "submit_to_principal", "claim_documents_generated_all", "tax_dikirim", "tax_disetujui", "tax_dikembalikan"]);

type AuditLike = { action: string; note?: string | null; fromStatus?: string | null; toStatus?: string | null; metadata?: unknown };

/** Baris riwayat sebagai kalimat (bukan kode aksi) + perubahan singkat: status lama → baru, nominal, catatan. */
export function kalimatAudit(e: AuditLike): { apa: string; ubah?: string } {
    const meta = (e.metadata && typeof e.metadata === "object" ? e.metadata : {}) as Record<string, unknown>;
    const bagian: string[] = [];
    // Status, dokumen, dan Tax dicatat per berkas; sebut berkas yang mana.
    if (AKSI_PER_BERKAS.has(e.action) && typeof meta.noClaim === "string" && meta.noClaim) bagian.push(`Berkas ${meta.noClaim}`);
    if (e.fromStatus && e.toStatus && e.fromStatus !== e.toStatus) bagian.push(`${statusKlaim(e.fromStatus).label} → ${statusKlaim(e.toStatus).label}`);
    if (e.action === "update_item_tax" && meta.dpp !== undefined) bagian.push(`DPP ${rupiah(Number(meta.dpp))} · PPN ${meta.ppnRate}% · PPh ${meta.pphRate}%`);
    if (typeof meta.paymentAmount === "number" || typeof meta.paymentAmount === "string") bagian.push(rupiah(Number(meta.paymentAmount)));
    if (e.note) bagian.push(e.note);
    return { apa: AKSI[e.action] ?? "Mencatat perubahan lain", ubah: bagian.length ? bagian.join(" · ") : undefined };
}

/** "{seq}/SUPER-KN/{month}/{year4}" → "{urut}/SUPER-KN/{bulan}/{tahun}". */
export const polaTerbaca = (pattern: string) =>
    pattern.replace(/\{seq\}/g, "{urut}").replace(/\{month\}/g, "{bulan}").replace(/\{year4\}/g, "{tahun}").replace(/\{year2\}/g, "{tahun 2 digit}");

const LINGKUP: Record<string, string> = { per_pengajuan: "Per pengajuan", per_program: "Per program", per_toko: "Per toko", per_item: "Per item", custom: "Atur sendiri" };
export const labelLingkup = (scope: string | null | undefined) => (scope ? LINGKUP[scope] ?? "Berkas klaim" : "Berkas klaim");

/** Timestamp → dd/mm/yyyy menurut WITA; kosong atau tidak terbaca → "-". Satu sumber dengan lib/tampil. */
export const tanggalWita = tanggalWitaBersama;

// Kalimat sebabHttp tanpa konteks (helper muat seperti `ambil` sudah menerjemahkan status); butuh "apa yang gagal" di depannya.
const SEBAB_TANPA_KONTEKS = new Set([0, 400, 401, 403, 404, 409, 413, 429, 500].map(sebabHttp));

/**
 * Galat muat yang bisa dibaca: respons kosong/bukan JSON → kalimat umum, hanya kode HTTP atau kalimat sebabHttp → kalimat umum
 * + sebab dari status (bukan kode mentah), bukan "Unexpected end of JSON input". Pesan server yang bermakna dipertahankan.
 */
export function pesanGalat(umum: string, galat?: string | null): string {
    if (!galat) return umum;
    const kode = /^HTTP (\d+)$/.exec(galat);
    if (kode) return `${umum} ${sebabHttp(Number(kode[1]))}`;
    if (SEBAB_TANPA_KONTEKS.has(galat)) return `${umum} ${galat}`;
    if (/JSON|Unexpected (end|token)/i.test(galat)) return umum;
    return galat;
}
