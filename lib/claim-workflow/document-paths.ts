/*
 * Tujuan: Lokasi file dokumen klaim per berkas: runtime/claim-workflow/{klaim}/submissions/{berkas}/{letter|summary|receipt}/{slug No Claim}-{jenis}-{waktu}.pdf,
 *   dan penjaga supaya file di luar runtime/claim-workflow tidak pernah dibaca atau dihapus. Folder memakai id berkas, jadi tidak pindah saat No Claim diganti.
 * Caller: lib/claim-workflow/berkas-db.ts.
 * Main Functions: buildSubmissionDocumentFilePath, isPathInsideClaimDocumentRoot, slugifyNoClaim.
 * Side Effects: Tidak ada.
 */
import path from "node:path";
import type { ClaimDocumentType } from "./constants";

/**
 * Root semua dokumen klaim. Semua path file claim-workflow yang valid
 * harus berada di bawah folder ini.
 */
export const CLAIM_DOCUMENT_ROOT_DIR = path.resolve(
    process.cwd(),
    "runtime",
    "claim-workflow",
);

const ID_SEGMENT_REGEX = /[^a-zA-Z0-9._-]+/g;
const FILENAME_SLUG_REGEX = /[^a-zA-Z0-9._-]+/g;

/**
 * Sanitasi segmen path (workflowId / submissionId). Karakter di luar
 * `[a-zA-Z0-9._-]` diganti `-`, leading/trailing `-` di-strip. UUID v4
 * lulus tanpa perubahan.
 */
function sanitizeIdSegment(value: string): string {
    const cleaned = String(value || "")
        .replace(ID_SEGMENT_REGEX, "-")
        .replace(/^-+|-+$/g, "");
    if (!cleaned) {
        throw new Error("Invalid id segment for claim document path");
    }
    return cleaned;
}

/**
 * Slug filename dari nilai No Claim. Aman untuk dijadikan bagian
 * filename. Kalau noClaim NULL/empty, return null supaya caller dapat
 * fallback ke `submissionId`.
 */
export function slugifyNoClaim(value: string | null | undefined): string | null {
    if (value === null || value === undefined) return null;
    const ascii = String(value)
        .normalize("NFKD")
        .replace(/[^\x20-\x7E]/g, "")
        .trim();
    if (!ascii) return null;
    const slug = ascii
        .replace(FILENAME_SLUG_REGEX, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 80);
    return slug.length > 0 ? slug : null;
}

/**
 * Folder dokumen untuk satu submission + tipe dokumen. Belum dibuat di
 * disk; caller wajib `mkdir(..., { recursive: true })` sebelum write.
 */
export function getSubmissionDocumentDir(
    workflowId: string,
    submissionId: string,
    type: ClaimDocumentType,
): string {
    return path.join(
        CLAIM_DOCUMENT_ROOT_DIR,
        sanitizeIdSegment(workflowId),
        "submissions",
        sanitizeIdSegment(submissionId),
        type,
    );
}

/**
 * Format timestamp untuk filename (YYYYMMDDHHMMSS, UTC). Konsisten dengan
 * pola filename builder PDF lama.
 */
export function formatDocumentTimestamp(generatedAt: Date): string {
    return generatedAt.toISOString().replace(/[-:T]/g, "").slice(0, 14);
}

/**
 * Bangun path file PDF lengkap untuk satu dokumen submission.
 * Filename pattern: `{slug}-{type}-{timestamp}.pdf` di mana slug
 * di-derive dari noClaim atau (kalau noClaim NULL/empty) submissionId.
 */
export function buildSubmissionDocumentFilePath(input: {
    workflowId: string;
    submissionId: string;
    type: ClaimDocumentType;
    noClaim: string | null | undefined;
    generatedAt: Date;
}): string {
    const dir = getSubmissionDocumentDir(input.workflowId, input.submissionId, input.type);
    const slugCandidate = slugifyNoClaim(input.noClaim);
    const slug = slugCandidate ?? sanitizeIdSegment(input.submissionId);
    const ts = formatDocumentTimestamp(input.generatedAt);
    return path.join(dir, `${slug}-${input.type}-${ts}.pdf`);
}

/**
 * Validator umum: target path harus berada di bawah
 * `runtime/claim-workflow/`. Dipakai oleh route GET sebelum stream PDF
 * supaya tidak melayani file di luar runtime claim-workflow.
 */
export function isPathInsideClaimDocumentRoot(targetPath: string): boolean {
    if (!targetPath) return false;
    const resolved = path.resolve(targetPath);
    return resolved === CLAIM_DOCUMENT_ROOT_DIR
        || resolved.startsWith(CLAIM_DOCUMENT_ROOT_DIR + path.sep);
}
