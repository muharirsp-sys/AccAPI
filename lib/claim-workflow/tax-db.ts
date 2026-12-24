/*
 * Tujuan: Tulis pemeriksaan Tax per berkas klaim (0067 claim_tax_review, append-only) dan antreannya. Aturannya di lib/claim-workflow/tax.ts.
 * Caller: app/api/claim-workflow/{route,[id]/tax/route}.ts.
 * Main Functions: antreanTax, pelakuBerkas, aksiTax.
 * Side Effects: aksiTax: INSERT claim_tax_review + claim_audit_log (tax_dikirim / tax_disetujui / tax_dikembalikan) di bawah kunci baris klaim.
 */
import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { claimAuditLog, claimSubmission, claimTaxReview, claimWorkflow } from "@/db/schema";
import { writeClaimAudit } from "./audit";
import { GalatKlaim, alasanIsi, muatBerkas, sebutBerkas, type Baca, type Berkas, type Database } from "./berkas-db";
import { claimAuditScopes, claimWorkflowTransitions } from "./constants";
import { lockClaimWorkflow } from "./submissions";
import { AKSI_TAX, CATATAN_TAX_MAKS, alasanBukanPemeriksa, berkasTerbuka, bolehAksiTax, type JenisTax } from "./tax";
import type { ClaimActor } from "./types";

/** Berkas yang sekarang menunggu keputusan Tax, di semua klaim (antrean disaring di server, bukan dari 50 klaim terbaru). */
export async function antreanTax(ex: Baca): Promise<Array<Berkas & { claimWorkflowNo: string }>> {
    const calon = await ex.selectDistinct({ id: claimSubmission.claimWorkflowId, no: claimWorkflow.claimWorkflowNo }).from(claimSubmission)
        .innerJoin(claimWorkflow, eq(claimWorkflow.id, claimSubmission.claimWorkflowId))
        .innerJoin(claimTaxReview, and(eq(claimTaxReview.claimSubmissionId, claimSubmission.id), eq(claimTaxReview.jenis, "kirim")))
        .where(and(inArray(claimSubmission.status, [...claimWorkflowTransitions.mark_ready.dari]),
            sql`NOT EXISTS (SELECT 1 FROM claim_tax_review p WHERE p.claim_submission_id = ${claimTaxReview.claimSubmissionId} AND p.versi = ${claimTaxReview.versi} AND p.jenis <> 'kirim')`));
    const nomor = new Map(calon.map((c) => [c.id, c.no]));
    return (await muatBerkas(ex, [...nomor.keys()])).filter((b) => berkasTerbuka(b.status) && b.tahap === "menunggu")
        .map((b) => ({ ...b, claimWorkflowNo: nomor.get(b.claimWorkflowId)! }));
}

/** Orang yang mengirim berkas ini ke Tax atau pernah mengubah pajak/isinya: tidak boleh ikut memutusnya. */
export async function pelakuBerkas(ex: Baca, b: Berkas): Promise<Set<string>> {
    const itemIds = b.items.map((i) => i.id);
    const jejak = await ex.selectDistinct({ id: claimAuditLog.actorId }).from(claimAuditLog).where(and(
        eq(claimAuditLog.claimWorkflowId, b.claimWorkflowId), isNotNull(claimAuditLog.actorId),
        or(
            and(eq(claimAuditLog.claimSubmissionId, b.id), inArray(claimAuditLog.action, ["update_item_tax", "claim_submission_items_assigned", "claim_submission_merged"])),
            itemIds.length ? and(eq(claimAuditLog.action, "update_item_tax"), inArray(sql`${claimAuditLog.metadata}->>'itemId'`, itemIds)) : undefined,
        ),
    ));
    return new Set([...jejak.map((j) => j.id!), ...b.riwayat.filter((k) => k.jenis === "kirim").map((k) => k.oleh)]);
}

export type PermintaanTax = {
    workflowId: string; aksi: JenisTax; berkas: ReadonlyArray<{ id: string; sidik: string }>; catatan: string;
    aktor: ClaimActor & { izin: ReadonlySet<string> };
};

/** Kirim / setujui / kembalikan satu atau beberapa berkas: semua berhasil atau tidak satu pun. `sidik` = isi yang dilihat pelaku di layarnya. */
export async function aksiTax(database: Database, { workflowId, aksi, berkas, catatan, aktor }: PermintaanTax): Promise<void> {
    if (!berkas.length || new Set(berkas.map((b) => b.id)).size !== berkas.length) throw new GalatKlaim(400, "CLAIM_TAX_BERKAS_REQUIRED", "Pilih berkas yang diproses.");
    if (catatan.length > CATATAN_TAX_MAKS) throw new GalatKlaim(400, "CLAIM_TAX_NOTE_TOO_LONG", `Catatan paling banyak ${CATATAN_TAX_MAKS} karakter.`);
    if (aksi === "kembalikan" && !catatan) throw new GalatKlaim(400, "CLAIM_TAX_NOTE_REQUIRED", "Tulis apa yang harus diperbaiki tim Klaim.");
    const bukan = aksi === "kirim" ? "" : alasanBukanPemeriksa(aktor.role, aktor.izin);
    if (bukan) throw new GalatKlaim(403, "CLAIM_TAX_FORBIDDEN", bukan);
    await database.transaction(async (tx) => {
        await lockClaimWorkflow(tx, workflowId);
        const peta = new Map((await muatBerkas(tx, [workflowId])).map((b) => [b.id, b]));
        for (const minta of berkas) {
            const b = peta.get(minta.id);
            if (!b) throw new GalatKlaim(404, "CLAIM_SUBMISSION_NOT_FOUND", "Berkas klaim tidak ditemukan. Muat ulang halaman.");
            const sebut = sebutBerkas(b);
            if (!berkasTerbuka(b.status)) throw new GalatKlaim(409, "CLAIM_TAX_INVALID_STATE", `${sebut} sudah ditandai siap atau dikirim. Pemeriksaan Tax hanya untuk berkas Draf atau Perlu revisi.`);
            if (minta.sidik !== b.sidik) throw new GalatKlaim(409, "CLAIM_TAX_BERUBAH", `Isi ${sebut} berubah sejak halaman dibuka. Muat ulang, periksa lagi, lalu ulangi.`);
            if (b.tahap === "tidak_perlu") throw new GalatKlaim(409, "CLAIM_TAX_TIDAK_PERLU", `${sebut} tidak punya PPN/PPh, jadi tidak perlu ke Tax.`);
            if (!bolehAksiTax(aksi, b.tahap)) throw new GalatKlaim(409, "CLAIM_TAX_INVALID_STATE", `${sebut} ${AKSI_TAX[aksi].tolak}.`);
            if (aksi === "kirim") {
                if (alasanIsi(b)) throw new GalatKlaim(422, "CLAIM_BERKAS_BELUM_LENGKAP", `${sebut} ${alasanIsi(b)}.`);
            } else if ((await pelakuBerkas(tx, b)).has(aktor.id)) {
                throw new GalatKlaim(403, "CLAIM_TAX_FORBIDDEN", `Anda mengirim atau mengubah isi ${sebut}, jadi yang memutuskan harus anggota Tax lain.`);
            }
            const versi = aksi === "kirim" ? b.versi + 1 : b.versi;
            await tx.insert(claimTaxReview).values({
                claimWorkflowId: workflowId, claimSubmissionId: b.id, versi, jenis: aksi, sidik: b.sidik, isi: aksi === "kirim" ? b.isi : null,
                catatan: catatan || null, oleh: aktor.id, olehNama: aktor.name,
            });
            const jumlah = (k: "ppnAmount" | "pphAmount") => b.items.reduce((n, i) => n + Number(i[k] || 0), 0);
            await writeClaimAudit({
                claimWorkflowId: workflowId, claimSubmissionId: b.id, auditScope: claimAuditScopes.submission, actor: aktor, action: AKSI_TAX[aksi].audit,
                fromStatus: b.status, toStatus: b.status, note: catatan || null, metadata: { noClaim: b.noClaim, versi, sidik: b.sidik, totalPpn: jumlah("ppnAmount"), totalPph: jumlah("pphAmount") },
            }, tx);
        }
    });
}
