/*
 * Tujuan: Gambar ringkasan satu berkas klaim (header, total, tabel item) menjadi PDF, lampiran saat dikirim ke principal.
 * Caller: lib/claim-workflow/berkas-db.ts (buatDokumenBerkas). Dependensi: pdf-lib, lib/pdf-text.
 * Side Effects: Tidak ada; penyimpanan file di berkas-db.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { statusKlaim } from "@/lib/claim-workflow-ui";
import { drawTextLetterhead, uppercasePageText } from "@/lib/pdf-text";
import type { ClaimWorkflowItemRow, ClaimWorkflowRow } from "./types";

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 48;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

// Layout kolom tabel item (lebar dalam point pdf-lib).
// Total harus = CONTENT_WIDTH supaya garis vertikal rapi.
const COLUMN_WIDTHS = {
    no: 26,
    noSurat: 82,
    program: 133,
    dpp: 66,
    ppn: 50,
    pph: 50,
    nilai: CONTENT_WIDTH - 26 - 82 - 133 - 66 - 50 - 50,
} as const;

type ColumnKey = keyof typeof COLUMN_WIDTHS;

const COLUMN_ORDER: ColumnKey[] = ["no", "noSurat", "program", "dpp", "ppn", "pph", "nilai"];

const COLUMN_LABELS: Record<ColumnKey, string> = {
    no: "No.",
    noSurat: "No. Surat",
    program: "Rincian/Program",
    dpp: "DPP",
    ppn: "PPN",
    pph: "PPH",
    nilai: "Nilai Klaim",
};

function asciiText(value: unknown): string {
    return String(value ?? "")
        .normalize("NFKD")
        .replace(/[^\x20-\x7E]/g, "")
        .replace(/\s+/g, " ")
        .trim();
}

function fitText(value: string, maxChars: number): string {
    const text = asciiText(value);
    if (text.length <= maxChars) return text;
    return `${text.slice(0, Math.max(0, maxChars - 3))}...`;
}

function rupiah(value: number): string {
    return Number(value || 0).toLocaleString("id-ID");
}

function generatedDateText(date: Date): string {
    return new Intl.DateTimeFormat("id-ID", {
        timeZone: "Asia/Makassar",
        day: "numeric",
        month: "long",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    }).format(date);
}

function drawRightText(
    page: PDFPage,
    value: string,
    rightX: number,
    y: number,
    size: number,
    font: PDFFont,
    color = rgb(0.08, 0.1, 0.14),
) {
    // Ukur lebar pada teks UPPERCASE karena page.drawText di-uppercase otomatis
    // (uppercasePageText). Tanpa ini, teks rata-kanan meleset/overflow.
    page.drawText(value, {
        x: rightX - font.widthOfTextAtSize(value.toUpperCase(), size),
        y,
        size,
        font,
        color,
    });
}

function approxCharCapacity(width: number, fontSize: number): number {
    // Rough: Helvetica avg char width ≈ 0.55 * fontSize.
    return Math.max(4, Math.floor(width / (fontSize * 0.55)));
}

function drawHeaderRow(page: PDFPage, y: number, bold: PDFFont) {
    page.drawRectangle({
        x: MARGIN,
        y: y - 22,
        width: CONTENT_WIDTH,
        height: 22,
        color: rgb(0.12, 0.19, 0.3),
    });
    let cursorX = MARGIN;
    for (const key of COLUMN_ORDER) {
        const width = COLUMN_WIDTHS[key];
        const label = COLUMN_LABELS[key];
        const isNumeric = key === "dpp" || key === "ppn" || key === "pph" || key === "nilai";
        const labelText = fitText(label, approxCharCapacity(width - 12, 9));
        if (isNumeric) {
            drawRightText(page, labelText, cursorX + width - 6, y - 15, 9, bold, rgb(1, 1, 1));
        } else {
            page.drawText(labelText, { x: cursorX + 6, y: y - 15, size: 9, font: bold, color: rgb(1, 1, 1) });
        }
        cursorX += width;
    }
}

function drawItemRow(
    page: PDFPage,
    y: number,
    item: ClaimWorkflowItemRow,
    index: number,
    font: PDFFont,
    bold: PDFFont,
) {
    page.drawRectangle({
        x: MARGIN,
        y: y - 22,
        width: CONTENT_WIDTH,
        height: 22,
        borderWidth: 0.6,
        borderColor: rgb(0.7, 0.74, 0.8),
        color: index % 2 === 0 ? rgb(1, 1, 1) : rgb(0.97, 0.98, 0.99),
    });
    let cursorX = MARGIN;
    const cellY = y - 15;
    const program = `${asciiText(item.jenisPromosi || "Program")}` +
        (item.periode ? ` - ${asciiText(item.periode)}` : "");
    const values: Record<ColumnKey, string> = {
        no: String(index + 1),
        noSurat: asciiText(item.noSurat || "-"),
        program,
        dpp: rupiah(Number(item.dpp || 0)),
        ppn: rupiah(Number(item.ppnAmount || 0)),
        pph: rupiah(Number(item.pphAmount || 0)),
        nilai: rupiah(Number(item.nilaiKlaim || 0)),
    };
    for (const key of COLUMN_ORDER) {
        const width = COLUMN_WIDTHS[key];
        const isNumeric = key === "dpp" || key === "ppn" || key === "pph" || key === "nilai";
        const value = fitText(values[key], approxCharCapacity(width - 10, 9));
        const rowFont = key === "nilai" ? bold : font;
        if (isNumeric) {
            drawRightText(page, value, cursorX + width - 6, cellY, 9, rowFont);
        } else {
            page.drawText(value, { x: cursorX + 6, y: cellY, size: 9, font: rowFont });
        }
        cursorX += width;
    }
}

function drawTotalRow(page: PDFPage, y: number, workflow: ClaimWorkflowRow, font: PDFFont, bold: PDFFont) {
    page.drawRectangle({
        x: MARGIN,
        y: y - 24,
        width: CONTENT_WIDTH,
        height: 24,
        borderWidth: 0.8,
        borderColor: rgb(0.12, 0.19, 0.3),
        color: rgb(0.93, 0.95, 0.98),
    });
    let cursorX = MARGIN;
    const cellY = y - 16;
    const totals: Record<ColumnKey, string> = {
        no: "",
        noSurat: "",
        program: "TOTAL",
        dpp: rupiah(Number(workflow.totalDpp || 0)),
        ppn: rupiah(Number(workflow.totalPpn || 0)),
        pph: rupiah(Number(workflow.totalPph || 0)),
        nilai: rupiah(Number(workflow.totalClaim || 0)),
    };
    for (const key of COLUMN_ORDER) {
        const width = COLUMN_WIDTHS[key];
        const isNumeric = key === "dpp" || key === "ppn" || key === "pph" || key === "nilai";
        const value = totals[key];
        if (!value) {
            cursorX += width;
            continue;
        }
        if (key === "program") {
            page.drawText(value, { x: cursorX + 6, y: cellY, size: 10, font: bold });
        } else if (isNumeric) {
            drawRightText(page, value, cursorX + width - 6, cellY, 10, bold);
        }
        cursorX += width;
        void font;
    }
}

export async function buildClaimSummaryPdf(
    workflow: ClaimWorkflowRow,
    items: ClaimWorkflowItemRow[],
    generatedAt: Date,
): Promise<Buffer> {
    const pdfDoc = await PDFDocument.create();
    pdfDoc.setTitle(`Ringkasan Klaim ${workflow.claimWorkflowNo}`);
    pdfDoc.setSubject(`Ringkasan Klaim - ${workflow.principleName}`);
    pdfDoc.setCreator("AccAPI Claim Workflow");
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    let page = uppercasePageText(pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]));
    drawTextLetterhead(page, { bold, regular: font }, { x: MARGIN, topY: PAGE_HEIGHT - 44, width: CONTENT_WIDTH });
    page.drawText("RINGKASAN KLAIM", { x: MARGIN, y: PAGE_HEIGHT - 96, size: 18, font: bold, color: rgb(0.08, 0.19, 0.3) });
    drawRightText(page, `Dibuat: ${generatedDateText(generatedAt)}`, PAGE_WIDTH - MARGIN, PAGE_HEIGHT - 96, 9, font);

    // Header info block (2 kolom label + value).
    const headerLines: Array<[string, string]> = [
        ["No Claim Workflow", asciiText(workflow.claimWorkflowNo)],
        ["No Claim", asciiText(workflow.noClaim || "-")],
        ["Principal", asciiText(workflow.principleName || "-")],
        ["Status", asciiText(statusKlaim(workflow.status).label)],
    ];
    const headerStartY = PAGE_HEIGHT - 136;
    headerLines.forEach(([label, value], idx) => {
        const lineY = headerStartY - idx * 16;
        page.drawText(`${label}`, { x: MARGIN, y: lineY, size: 9, font: bold, color: rgb(0.25, 0.29, 0.36) });
        page.drawText(":", { x: MARGIN + 110, y: lineY, size: 9, font });
        page.drawText(fitText(value, 80), { x: MARGIN + 118, y: lineY, size: 9, font });
    });

    // Tabel item.
    let y = headerStartY - headerLines.length * 16 - 18;
    drawHeaderRow(page, y, bold);
    y -= 22;

    items.forEach((item, idx) => {
        if (y < MARGIN + 90) {
            // Page break: header tabel diulang di halaman berikut supaya mudah dibaca.
            page = uppercasePageText(pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]));
            page.drawText("RINGKASAN KLAIM (lanjutan)", {
                x: MARGIN,
                y: PAGE_HEIGHT - 60,
                size: 14,
                font: bold,
                color: rgb(0.08, 0.19, 0.3),
            });
            y = PAGE_HEIGHT - 90;
            drawHeaderRow(page, y, bold);
            y -= 22;
        }
        drawItemRow(page, y, item, idx, font, bold);
        y -= 22;
    });

    if (y < MARGIN + 80) {
        page = uppercasePageText(pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]));
        y = PAGE_HEIGHT - 90;
    }
    drawTotalRow(page, y, workflow, font, bold);
    y -= 32;

    page.drawText("Dokumen ini ringkasan internal untuk pengajuan klaim ke principal.", {
        x: MARGIN,
        y: y - 6,
        size: 8,
        font,
        color: rgb(0.4, 0.45, 0.5),
    });

    return Buffer.from(await pdfDoc.save());
}
