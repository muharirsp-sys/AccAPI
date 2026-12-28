/*
 * Tujuan: Berkas klaim utuh (baris, item, tahap Tax) + perubahan status dan dokumen PER BERKAS (owner 24 Des 2026, Q236): berkas yang lolos jalan, yang
 *   tertahan tinggal di Draf. Dokumen hanya lahir di sini, jadi penjagaan Tax cukup di satu pintu.
 * Caller: app/api/claim-workflow/{route,[id]/route,[id]/status,[id]/documents/generate-all,[id]/claim-letter|summary|receipt,[id]/items,[id]/no-claim,
 *   [id]/submissions/**}, app/api/off-program-control/batches, lib/claim-workflow/{tax-db,reports}.ts.
 * Main Functions: muatBerkas, alasanIsi, alasanDokumen, alasanSiap, ubahStatusBerkas, buatDokumenBerkas, bacaDokumen, kosongkanDokumenBerkas, hapusBerkasPdf.
 * Side Effects: UPDATE claim_submission + claim_workflow (cache), INSERT claim_audit_log, tulis/hapus PDF di runtime/claim-workflow/{klaim}/submissions/{berkas}.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { asc, eq, inArray, or } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { claimSubmission, claimTaxReview, claimWorkflow, claimWorkflowItem } from "@/db/schema";
import type { db } from "@/lib/db";
import { writeClaimAudit } from "./audit";
import { claimAuditScopes, claimWorkflowTransitions, type ClaimDocumentType, type ClaimWorkflowAction } from "./constants";
import { buildSubmissionDocumentFilePath, isPathInsideClaimDocumentRoot } from "./document-paths";
import { buildClaimLetterPdf } from "./pdf";
import { buildClaimReceiptPdf, buildCombinedClaimReceiptPdf } from "./pdf-receipt";
import { buildClaimSummaryPdf } from "./pdf-summary";
import { isActiveSubmission, lockClaimWorkflow, recalcWorkflowAggregateWithPayments } from "./submissions";
import { alasanTaxDokumen, berkasTerbuka, susunIsiTax, tahapTax, teksSidik, type IsiTax, type KejadianTax, type TahapTax } from "./tax";
import type { ClaimActor, ClaimSubmissionRow, ClaimWorkflowItemRow, ClaimWorkflowRow } from "./types";

export type Database = typeof db;
export type Baca = Pick<Database, "select" | "selectDistinct">;
type Tulis = Baca & Pick<Database, "update" | "insert">;

/** Penolakan yang bisa dibaca pengguna; rute menerjemahkannya lewat jawabGalat. */
export class GalatKlaim extends Error {
    constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

export type Berkas = ClaimSubmissionRow & {
    items: ClaimWorkflowItemRow[]; isi: IsiTax; sidik: string; tahap: TahapTax; versi: number; riwayat: KejadianTax[];
};

export const sidikTax = (isi: IsiTax) => createHash("sha256").update(teksSidik(isi)).digest("hex").slice(0, 24);

/** Semua berkas pada klaim-klaim ini (urut dibuat) beserta item dan tahap Tax-nya, dihitung dari isi sekarang. */
export async function muatBerkas(ex: Baca, workflowIds: readonly string[]): Promise<Berkas[]> {
    if (!workflowIds.length) return [];
    const ids = [...workflowIds];
    // Berurutan: `ex` bisa berupa transaksi (satu koneksi).
    const baris = await ex.select({ berkas: claimSubmission, kode: claimWorkflow.principleCode, nama: claimWorkflow.principleName })
        .from(claimSubmission).innerJoin(claimWorkflow, eq(claimWorkflow.id, claimSubmission.claimWorkflowId))
        .where(inArray(claimSubmission.claimWorkflowId, ids)).orderBy(asc(claimSubmission.createdAt), asc(claimSubmission.id));
    const items = Map.groupBy(await ex.select().from(claimWorkflowItem).where(inArray(claimWorkflowItem.claimWorkflowId, ids)).orderBy(asc(claimWorkflowItem.createdAt), asc(claimWorkflowItem.id)), (i) => i.claimSubmissionId);
    const kejadian = Map.groupBy(await ex.select().from(claimTaxReview).where(inArray(claimTaxReview.claimWorkflowId, ids)).orderBy(asc(claimTaxReview.id)), (k) => k.claimWorkflowId);
    return baris.map(({ berkas, kode, nama }) => {
        const punya = items.get(berkas.id) ?? [], klaim = (kejadian.get(berkas.claimWorkflowId) ?? []) as KejadianTax[];
        const isi = susunIsiTax({ kode, nama }, berkas.noClaim, punya), sidik = sidikTax(isi), riwayat = klaim.filter((k) => k.claimSubmissionId === berkas.id);
        return { ...berkas, items: punya, isi, sidik, tahap: tahapTax(berkas.id, isi, sidik, klaim), versi: riwayat.at(-1)?.versi ?? 0, riwayat };
    });
}

export const berkasAktif = (b: Berkas) => isActiveSubmission({ totalClaim: b.totalClaim, itemCount: b.items.length });
export const sebutBerkas = (b: Pick<Berkas, "noClaim" | "scopeLabel">) => `Berkas ${b.noClaim || b.scopeLabel || "tanpa No Claim"}`;

/** Alasan isi berkas belum lengkap; "" bila lengkap. Kalimatnya menyambung nama berkas. */
export function alasanIsi(b: Berkas): string {
    if (!b.items.length) return "belum punya item";
    if (b.items.some((i) => !(Number(i.dpp) > 0) || !(Number(i.nilaiKlaim) > 0))) return "punya item dengan DPP atau nilai klaim 0";
    return b.noClaim?.trim() ? "" : "belum punya No Claim";
}
export const alasanDokumen = (b: Berkas) => alasanIsi(b) || alasanTaxDokumen(b.status, b.tahap);
export const alasanSiap = (b: Berkas) => alasanDokumen(b) || (b.claimLetterPdfPath && b.summaryPdfPath && b.receiptPdfPath ? "" : "belum punya surat klaim, ringkasan, dan kwitansi");

const galatTertahan = (b: Berkas, alasan: string) =>
    new GalatKlaim(409, alasan === alasanTaxDokumen(b.status, b.tahap) ? "CLAIM_TAX_BELUM_DISETUJUI" : "CLAIM_BERKAS_BELUM_LENGKAP", `${sebutBerkas(b)} ${alasan}.`);

/** Kunci klaim, lalu baca klaim dan berkas aktifnya. Selalu pernyataan pertama transaksi. */
async function kunciKlaim(tx: Tulis, workflowId: string): Promise<{ workflow: ClaimWorkflowRow; berkas: Berkas[] }> {
    await lockClaimWorkflow(tx, workflowId);
    const [workflow] = await tx.select().from(claimWorkflow).where(eq(claimWorkflow.id, workflowId));
    if (!workflow) throw new GalatKlaim(404, "CLAIM_WORKFLOW_NOT_FOUND", "Klaim tidak ditemukan.");
    const berkas = (await muatBerkas(tx, [workflowId])).filter(berkasAktif);
    if (!berkas.length) throw new GalatKlaim(422, "CLAIM_WORKFLOW_NO_ACTIVE_SUBMISSION", "Belum ada berkas klaim yang berisi item.");
    return { workflow, berkas };
}

const TANPA_DOKUMEN = {
    claimLetterPdfPath: null, claimLetterGeneratedAt: null, claimLetterGeneratedBy: null,
    summaryPdfPath: null, summaryGeneratedAt: null, summaryGeneratedBy: null,
    receiptPdfPath: null, receiptGeneratedAt: null, receiptGeneratedBy: null,
};
const jalurDokumen = (b: Pick<ClaimSubmissionRow, "claimLetterPdfPath" | "summaryPdfPath" | "receiptPdfPath">) =>
    [b.claimLetterPdfPath, b.summaryPdfPath, b.receiptPdfPath].filter((p): p is string => Boolean(p));

/** PDF lama yang tidak ditunjuk berkas mana pun lagi: klaim lama memakai satu PDF gabungan untuk semua berkasnya. Dipanggil sesudah jalurnya dilepas. */
async function tanpaPemakai(tx: Tulis, lama: string[]): Promise<string[]> {
    if (!lama.length) return [];
    const dipakai = new Set((await tx.select().from(claimSubmission).where(or(inArray(claimSubmission.claimLetterPdfPath, lama), inArray(claimSubmission.summaryPdfPath, lama), inArray(claimSubmission.receiptPdfPath, lama)))).flatMap(jalurDokumen));
    return lama.filter((p) => !dipakai.has(p));
}

/** Lepaskan dokumen berkas yang isinya berubah. Mengembalikan jalur PDF lama untuk hapusBerkasPdf SESUDAH commit. */
export async function kosongkanDokumenBerkas(tx: Tulis, submissionIds: readonly string[], now: Date): Promise<string[]> {
    if (!submissionIds.length) return [];
    const lama = (await tx.select().from(claimSubmission).where(inArray(claimSubmission.id, [...submissionIds]))).flatMap(jalurDokumen);
    if (lama.length) await tx.update(claimSubmission).set({ ...TANPA_DOKUMEN, updatedAt: now }).where(inArray(claimSubmission.id, [...submissionIds]));
    return tanpaPemakai(tx, lama);
}

export async function hapusBerkasPdf(jalur: readonly string[]): Promise<void> {
    await Promise.all(jalur.filter(isPathInsideClaimDocumentRoot).map((p) => unlink(p).catch(() => {})));
}

export type PermintaanStatus = { workflowId: string; action: ClaimWorkflowAction; submissionIds: readonly string[]; note: string | null; aktor: ClaimActor };

/** Jalankan satu transisi untuk berkas yang dipilih: semua berhasil atau tidak satu pun. Berkas lain tidak tersentuh. */
export async function ubahStatusBerkas(database: Database, { workflowId, action, submissionIds, note, aktor }: PermintaanStatus): Promise<void> {
    const transisi = claimWorkflowTransitions[action];
    if (action === "return_to_draft" && !note) throw new GalatKlaim(400, "RETURN_TO_DRAFT_NOTE_REQUIRED", "Tulis alasan mengembalikan berkas ke draf.");
    const buang = await database.transaction(async (tx) => {
        const { workflow, berkas } = await kunciKlaim(tx, workflowId);
        const ikut = berkas.filter((b) => submissionIds.includes(b.id)), now = new Date();
        if (!ikut.length || ikut.length !== new Set(submissionIds).size) throw new GalatKlaim(404, "CLAIM_SUBMISSION_NOT_FOUND", "Berkas klaim tidak ditemukan. Muat ulang halaman.");
        for (const b of ikut) {
            if (!(transisi.dari as readonly string[]).includes(b.status)) throw new GalatKlaim(409, "CLAIM_WORKFLOW_INVALID_STATE", `${sebutBerkas(b)}: ${transisi.tolak}`);
            const alasan = action === "return_to_draft" ? "" : alasanSiap(b); // berkas Siap tidak ditahan Tax, tetapi dokumennya harus ada
            if (alasan) throw galatTertahan(b, alasan);
        }
        const ids = ikut.map((b) => b.id), lama = action === "return_to_draft" ? await kosongkanDokumenBerkas(tx, ids, now) : [];
        const dikirim = action === "submit_to_principal";
        await tx.update(claimSubmission).set({ status: transisi.ke, updatedAt: now, ...(dikirim ? { submittedToPrincipalAt: now } : {}) }).where(inArray(claimSubmission.id, ids));
        // Tanggal kirim klaim = pengiriman berkas pertama; tanggal tiap berkas ada di berkasnya.
        if (dikirim && !workflow.submittedToPrincipalAt) await tx.update(claimWorkflow).set({ submittedToPrincipalAt: now }).where(eq(claimWorkflow.id, workflowId));
        for (const b of ikut) {
            const dibuang = action === "return_to_draft" ? jalurDokumen(b) : [];
            await writeClaimAudit({
                claimWorkflowId: workflowId, claimSubmissionId: b.id, auditScope: claimAuditScopes.submission, actor: aktor, action, fromStatus: b.status, toStatus: transisi.ke, note,
                metadata: { noClaim: b.noClaim, totalClaim: b.totalClaim, itemCount: b.items.length, ...(dibuang.length ? { invalidatedPdfPaths: dibuang } : {}) },
            }, tx);
        }
        await recalcWorkflowAggregateWithPayments(tx, workflowId, now);
        return lama;
    });
    await hapusBerkasPdf(buang);
}

const klaimBerkas = (workflow: ClaimWorkflowRow, b: Berkas): ClaimWorkflowRow =>
    ({ ...workflow, noClaim: b.noClaim, totalDpp: Number(b.totalDpp), totalPpn: Number(b.totalPpn), totalPph: Number(b.totalPph), totalClaim: Number(b.totalClaim) });

export type HasilDokumen = { dibuat: string[]; tertahan: Array<{ submissionId: string; alasan: string }> };

/** Buat surat klaim, ringkasan, dan kwitansi untuk setiap berkas Draf/Perlu revisi yang lolos; berkas tertahan dilaporkan dengan alasannya. */
export async function buatDokumenBerkas(database: Database, { workflowId, aktor }: { workflowId: string; aktor: ClaimActor }): Promise<HasilDokumen> {
    const ditulis: string[] = [];
    let lama: string[] = [], buang: string[] = [];
    try {
        // ponytail: PDF digambar selagi klaim terkunci (belasan berkas, di bawah beberapa detik), jadi isi tidak bisa berubah di tengahnya; pisahkan bila klaim jauh lebih besar.
        const hasil = await database.transaction(async (tx) => {
            const { workflow, berkas } = await kunciKlaim(tx, workflowId);
            const terbuka = berkas.filter((b) => berkasTerbuka(b.status)), siap = terbuka.filter((b) => !alasanDokumen(b)), pada = new Date();
            if (!terbuka.length) throw new GalatKlaim(409, "CLAIM_DOCS_INVALID_STATE", "Semua berkas sudah ditandai siap atau dikirim, jadi dokumennya tidak dibuat ulang.");
            if (!siap.length) throw galatTertahan(terbuka[0], alasanDokumen(terbuka[0]));
            lama = siap.flatMap(jalurDokumen);
            for (const b of siap) {
                const klaim = klaimBerkas(workflow, b);
                const tulis = async (type: ClaimDocumentType, pdf: Buffer) => {
                    const file = buildSubmissionDocumentFilePath({ workflowId, submissionId: b.id, type, noClaim: b.noClaim, generatedAt: pada });
                    await mkdir(path.dirname(file), { recursive: true });
                    ditulis.push(file);
                    await writeFile(file, pdf);
                    return file;
                };
                const dokumen = {
                    claimLetterPdfPath: await tulis("letter", await buildClaimLetterPdf(klaim, b.items, pada)),
                    summaryPdfPath: await tulis("summary", await buildClaimSummaryPdf(klaim, b.items, pada)),
                    receiptPdfPath: await tulis("receipt", await buildClaimReceiptPdf(klaim, b.items, pada)),
                };
                await tx.update(claimSubmission).set({
                    ...dokumen, claimLetterGeneratedAt: pada, claimLetterGeneratedBy: aktor.id, summaryGeneratedAt: pada, summaryGeneratedBy: aktor.id,
                    receiptGeneratedAt: pada, receiptGeneratedBy: aktor.id, updatedAt: pada,
                }).where(eq(claimSubmission.id, b.id));
                await writeClaimAudit({
                    claimWorkflowId: workflowId, claimSubmissionId: b.id, auditScope: claimAuditScopes.submission, actor: aktor, action: "claim_documents_generated_all",
                    fromStatus: b.status, toStatus: b.status, metadata: { noClaim: b.noClaim, totalClaim: b.totalClaim, taxTahap: b.tahap, taxVersi: b.versi, ...dokumen },
                }, tx);
            }
            buang = await tanpaPemakai(tx, lama);
            return { dibuat: siap.map((b) => b.id), tertahan: terbuka.filter((b) => alasanDokumen(b)).map((b) => ({ submissionId: b.id, alasan: alasanDokumen(b) })) };
        });
        await hapusBerkasPdf(buang);
        return hasil;
    } catch (error) {
        await hapusBerkasPdf(ditulis.filter((p) => !lama.includes(p)));
        throw error;
    }
}

export const DOKUMEN_BERKAS = {
    letter: { jalur: "claimLetterPdfPath", nama: "claim-letter", label: "Surat klaim" },
    summary: { jalur: "summaryPdfPath", nama: "summary", label: "Ringkasan" },
    receipt: { jalur: "receiptPdfPath", nama: "receipt", label: "Kwitansi" },
} as const satisfies Record<ClaimDocumentType, { jalur: keyof ClaimSubmissionRow; nama: string; label: string }>;

/**
 * PDF satu berkas, atau (tanpa `submissionId`) gabungan semua berkas klaim yang dokumennya ada. Gabungan dirakit saat diunduh, jadi tidak pernah basi:
 * surat dan ringkasan = halaman tiap berkas berurutan, kwitansi = empat per halaman A4 mendatar.
 */
export async function bacaDokumen(ex: Baca, workflowId: string, jenis: ClaimDocumentType, submissionId?: string): Promise<{ nama: string; pdf: Uint8Array }> {
    const { jalur, nama, label } = DOKUMEN_BERKAS[jenis];
    const [workflow] = await ex.select().from(claimWorkflow).where(eq(claimWorkflow.id, workflowId));
    const berkas = (await muatBerkas(ex, [workflowId])).filter((b) => !submissionId || b.id === submissionId);
    if (!workflow || (submissionId && !berkas.length)) throw new GalatKlaim(404, "CLAIM_SUBMISSION_NOT_FOUND", "Berkas klaim tidak ditemukan.");
    const ada = berkas.filter((b) => b[jalur]), boleh = ada.filter((b) => !alasanTaxDokumen(b.status, b.tahap));
    if (!ada.length) throw new GalatKlaim(404, "CLAIM_DOCS_NOT_FOUND", `${label} belum dibuat.`);
    if (!boleh.length) throw galatTertahan(ada[0], alasanTaxDokumen(ada[0].status, ada[0].tahap));
    const file = (n: string) => `${n.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "klaim"}-${nama}.pdf`;
    if (!submissionId && jenis === "receipt") return { nama: file(workflow.claimWorkflowNo), pdf: await buildCombinedClaimReceiptPdf(workflow, boleh.map((submission) => ({ submission, items: submission.items }))) };
    const unik = boleh.filter((b, i) => boleh.findIndex((x) => x[jalur] === b[jalur]) === i); // PDF gabungan klaim lama dibaca sekali
    const isi = await Promise.all(unik.map(async (b) => {
        const p = b[jalur]!;
        if (!isPathInsideClaimDocumentRoot(p)) throw new GalatKlaim(400, "CLAIM_DOCS_PATH_INVALID", `Lokasi ${label.toLowerCase()} ${sebutBerkas(b)} tidak dikenali. Buat ulang dokumennya.`);
        return readFile(p).catch(() => { throw new GalatKlaim(404, "CLAIM_DOCS_FILE_MISSING", `File ${label.toLowerCase()} ${sebutBerkas(b)} tidak ditemukan. Buat ulang dokumennya.`); });
    }));
    if (submissionId) return { nama: file(boleh[0].noClaim ?? boleh[0].id), pdf: isi[0] };
    const gabung = await PDFDocument.create();
    gabung.setTitle(`${label} gabungan ${workflow.claimWorkflowNo}`);
    for (const satu of isi) {
        const dok = await PDFDocument.load(satu);
        for (const halaman of await gabung.copyPages(dok, dok.getPageIndices())) gabung.addPage(halaman);
    }
    return { nama: file(workflow.claimWorkflowNo), pdf: await gabung.save() };
}
