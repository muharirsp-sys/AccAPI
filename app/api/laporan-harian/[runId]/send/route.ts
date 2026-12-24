/*
 * Tujuan: Kirim email laporan untuk 1 report_run secara gated ke semua atau penerima mapping yang dipilih.
 * Caller: UI Laporan Harian (tombol "Kirim" setelah review preview).
 * Dependensi: requirePermission("laporan_harian.send"), lib/email, send-state,
 *             FastAPI /laporan-harian/file (ambil file run-scoped), db/schema.
 * Main Functions: POST (claim, pilih semua/sebagian penerima mapping, kirim/retry, update status).
 * Side Effects: HTTP fetch file; kirim email; DB update report_run + report_run_recipient.
 */
import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { reportRun, reportRunRecipient } from "@/db/schema";
import { requirePermission } from "@/lib/rbac/resolve";
import { sendEmail } from "@/lib/email";
import {
    canClaimReportRun,
    catatSendingAt,
    finalReportRunStatus,
    runMacet,
    RETRYABLE_RECIPIENT_STATUSES,
} from "@/lib/laporan-harian/send-state";

export const runtime = "nodejs";
export const maxDuration = 300;

function fastapiBase(): string {
    return process.env.NEXT_PUBLIC_FASTAPI_BASE_URL || "http://localhost:8000";
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ runId: string }> }) {
    const gate = await requirePermission(req, "laporan_harian.send");
    if (gate.response) return gate.response;

    const { runId } = await ctx.params;
    let body: {
        confirm?: boolean;
        isClosing?: boolean;
        recipientMode?: "all" | "selected";
        selectedRecipients?: Array<{ fileName?: unknown; email?: unknown }>;
    } = {};
    try { body = await req.json(); } catch { /* body opsional */ }

    // GATE 1: konfirmasi eksplisit wajib
    if (body?.confirm !== true) {
        return NextResponse.json(
            { error: "Pengiriman belum dikonfirmasi. Muat ulang halaman lalu kirim lagi.", sent: 0 },
            { status: 400 },
        );
    }

    const [run] = await db.select().from(reportRun).where(eq(reportRun.id, runId)).limit(1);
    if (!run) return NextResponse.json({ error: "Laporan tidak ditemukan. Muat ulang halaman." }, { status: 404 });

    const fileCache = new Map<string, Buffer | null>();
    const sebabGagal = new Map<string, string>();
    async function fetchFile(fileName: string): Promise<Buffer | null> {
        if (fileCache.has(fileName)) return fileCache.get(fileName)!;
        try {
            const url = `${fastapiBase()}/laporan-harian/file?run=${encodeURIComponent(runId)}&name=${encodeURIComponent(fileName)}`;
            const resp = await fetch(url, { headers: { cookie: req.headers.get("cookie") ?? "" }, signal: AbortSignal.timeout(60_000) });
            if (!resp.ok) {
                // 404 = berkasnya memang tidak ada; selain itu (mis. 401 sesi berakhir di tengah kiriman) boleh diulang.
                if (resp.status !== 404) sebabGagal.set(fileName, `server laporan menolak (HTTP ${resp.status}); masuk ulang lalu kirim lagi`);
                fileCache.set(fileName, null);
                return null;
            }
            const buf = Buffer.from(await resp.arrayBuffer());
            fileCache.set(fileName, buf);
            return buf;
        } catch {
            sebabGagal.set(fileName, "server laporan tidak menjawab saat berkas diambil; coba kirim lagi");
            fileCache.set(fileName, null);
            return null;
        }
    }

    const storedMode = run.note?.match(/email_mode:(closing|daily)/)?.[1];
    const requestedMode = body.isClosing === true ? "closing" : "daily";
    if (storedMode && storedMode !== requestedMode) {
        return NextResponse.json(
            { error: `Laporan ini sebelumnya dikirim sebagai laporan ${storedMode === "closing" ? "Closing" : "Harian"}. Pilihannya tidak bisa diubah saat kirim ulang.` },
            { status: 409 },
        );
    }
    const emailMode = storedMode ?? requestedMode;
    // GATE 2: cegah dobel/concurrent send. Run gagal boleh di-retry; run macet (BL-29) boleh dilanjutkan.
    const now = new Date();
    const macet = runMacet(run.status, run.note, run.createdAt, now);
    if (!canClaimReportRun(run.status, macet)) {
        const error = run.status === "sent" ? "Laporan ini sudah pernah dikirim." : "Laporan ini sedang dikirim atau tidak bisa dikirim.";
        return NextResponse.json({ error, status: run.status }, { status: 409 });
    }

    // Jam klaim ikut ditulis: dasar deteksi macet, dan pembeda dua klaim-ulang serentak pada run "sending".
    const noteKlaim = catatSendingAt(storedMode ? run.note : `${run.note ? `${run.note}; ` : ""}email_mode:${emailMode}`, now);
    const claimed = await db
        .update(reportRun)
        .set({ status: "sending", note: noteKlaim })
        .where(and(
            eq(reportRun.id, runId), eq(reportRun.status, run.status),
            run.note === null ? isNull(reportRun.note) : eq(reportRun.note, run.note),
        ));
    if (claimed.rowCount !== 1) {
        return NextResponse.json({ error: "Status laporan baru saja berubah; muat ulang sebelum mengirim.", status: "conflict" }, { status: 409 });
    }

    let recips = await db
        .select()
        .from(reportRunRecipient)
        .where(and(
            eq(reportRunRecipient.runId, runId),
            inArray(reportRunRecipient.sendStatus, [...RETRYABLE_RECIPIENT_STATUSES]),
        ));
    if (recips.length === 0) {
        // Run macet yang semua penerimanya sudah tercatat: prosesnya mati sesudah email terakhir, sebelum status akhir ditulis.
        if (macet) {
            await db.update(reportRun).set({ status: "sent" }).where(eq(reportRun.id, runId));
            return NextResponse.json({ ok: true, runId, status: "sent", emailsSent: 0, emailsFailed: 0, emailsSkipped: 0, files: 0 });
        }
        await db.update(reportRun).set({ status: "failed" }).where(eq(reportRun.id, runId));
        return NextResponse.json({ error: "Tidak ada penerima yang gagal atau tertunda untuk laporan ini." }, { status: 400 });
    }

    let skipped = 0;
    if (body.recipientMode === "selected") {
        const requestedRecipients = (body.selectedRecipients ?? []).flatMap((recipient) =>
            typeof recipient.fileName === "string" && typeof recipient.email === "string"
                ? [{ fileName: recipient.fileName, email: recipient.email }]
                : [],
        );
        const selectedKeys = new Set(
            requestedRecipients
                .map((recipient) => `${recipient.fileName}\u0000${recipient.email.trim().toLowerCase()}`),
        );
        const selected = recips.filter((recipient) =>
            selectedKeys.has(`${recipient.fileName ?? ""}\u0000${recipient.email.trim().toLowerCase()}`),
        );
        if (selected.length === 0) {
            await db.update(reportRun).set({ status: "failed" }).where(eq(reportRun.id, runId));
            return NextResponse.json({ error: "Pilih minimal satu penerima." }, { status: 400 });
        }
        const selectedIds = new Set(selected.map((recipient) => recipient.id));
        const skippedIds = recips.filter((recipient) => !selectedIds.has(recipient.id)).map((recipient) => recipient.id);
        if (skippedIds.length) {
            await db.update(reportRunRecipient)
                .set({ sendStatus: "skipped", error: "Tidak dipilih saat pengiriman" })
                .where(inArray(reportRunRecipient.id, skippedIds));
            skipped = skippedIds.length;
        }
        recips = selected;
    }

    // Group per fileName -> daftar email (1 email per file laporan, mirror alur lama)
    const byFile = new Map<string, { emails: string[]; ids: string[] }>();
    for (const r of recips) {
        const key = r.fileName || "";
        const g = byFile.get(key) || { emails: [], ids: [] };
        g.emails.push(r.email);
        g.ids.push(r.id);
        byFile.set(key, g);
    }

    let sent = 0, failed = 0;
    const reportLabel = emailMode === "closing" ? "Laporan Closing" : "Laporan Harian";
    for (const [fileName, grp] of byFile) {
        const file = await fetchFile(fileName);
        let ok = false, err: string | null = null;
        if (!file) {
            err = sebabGagal.get(fileName) ?? "berkas laporan tidak ditemukan di server";
        } else {
            ok = await sendEmail({
                to: grp.emails,
                subject: `[${reportLabel}] ${run.reportDate} - ${fileName}`,
                text: `Halo,\n\nBerikut ${reportLabel.toLowerCase()} tanggal ${run.reportDate}: ${fileName}.\nDikirim otomatis oleh sistem AccAPI.\n\nTerima kasih.`,
                attachments: [{
                    filename: fileName,
                    content: file,
                    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                }],
            });
            if (!ok) err = "email gagal terkirim; minta IT memeriksa pengaturan email";
        }
        for (const id of grp.ids) {
            await db.update(reportRunRecipient)
                .set({ sendStatus: ok ? "sent" : "failed", error: err })
                .where(eq(reportRunRecipient.id, id));
        }
        if (ok) sent += grp.emails.length; else failed += grp.emails.length;
    }

    const finalStatus = finalReportRunStatus(failed);
    // Hanya klaim INI yang menulis status akhir: bila run sempat diklaim ulang (dianggap macet), note-nya sudah berganti
    // dan proses lama tidak menimpa status milik klaim yang baru.
    await db.update(reportRun).set({ status: finalStatus }).where(and(eq(reportRun.id, runId), eq(reportRun.note, noteKlaim)));

    return NextResponse.json({
        ok: failed === 0,
        runId,
        status: finalStatus,
        emailsSent: sent,
        emailsFailed: failed,
        emailsSkipped: skipped,
        files: byFile.size,
    });
}
