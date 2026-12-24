/*
 * Tujuan: Gambar surat klaim satu berkas (No Claim dan total sudah milik berkas itu) menjadi PDF A4.
 * Caller: lib/claim-workflow/berkas-db.ts (buatDokumenBerkas). Dependensi: pdf-lib, lib/pdf-text.
 * Side Effects: Tidak ada; penyimpanan file di berkas-db.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { terbilangRupiah } from "@/lib/off-program-control/helpers";
import { drawTextLetterhead, uppercasePageText } from "@/lib/pdf-text";
import type { ClaimWorkflowItemRow, ClaimWorkflowRow } from "./types";

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 48;
const TABLE_WIDTH = PAGE_WIDTH - MARGIN * 2;
const DETAIL_WIDTH = 350;
const AMOUNT_WIDTH = TABLE_WIDTH - 38 - DETAIL_WIDTH;

type LetterRow = {
    number: string;
    detail: string;
    amount: string;
    bold?: boolean;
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

function percentage(value: number): string {
    return `${Number(value || 0).toLocaleString("id-ID", { maximumFractionDigits: 2 })}%`;
}

function generatedDateText(date: Date): string {
    return new Intl.DateTimeFormat("id-ID", {
        timeZone: "Asia/Makassar",
        day: "numeric",
        month: "long",
        year: "numeric",
    }).format(date);
}

function generatedReference(workflow: ClaimWorkflowRow, items: ClaimWorkflowItemRow[]): string {
    if (items.length === 1 && String(items[0].noSurat || "").trim()) {
        return String(items[0].noSurat);
    }
    const distinctReferences = new Set(items.map((item) => String(item.noSurat || "").trim()).filter(Boolean));
    return distinctReferences.size === 1
        ? [...distinctReferences][0]
        : workflow.claimWorkflowNo;
}

function subjectText(workflow: ClaimWorkflowRow, items: ClaimWorkflowItemRow[]): string {
    if (items.length === 1) {
        const item = items[0];
        return `Klaim ${item.jenisPromosi || "Program"} Periode ${item.periode || "-"}`;
    }
    const principle = String(workflow.principleName ?? "").trim() || "PRINCIPAL TERKAIT";
    return `Klaim Program ${principle}`;
}

function buildRows(workflow: ClaimWorkflowRow, items: ClaimWorkflowItemRow[]): LetterRow[] {
    const rows: LetterRow[] = items.map((item, index) => ({
        number: String(index + 1),
        detail: `DPP - ${item.jenisPromosi || "Program"} Periode ${item.periode || "-"}`,
        amount: rupiah(Number(item.dpp || 0)),
    }));
    if (Number(workflow.totalPpn || 0) > 0) {
        const rate = items.length === 1 ? ` ${percentage(Number(items[0].ppnRate || 0))}` : "";
        rows.push({ number: "", detail: `PPN${rate}`, amount: rupiah(Number(workflow.totalPpn || 0)) });
    }
    if (Number(workflow.totalPph || 0) > 0) {
        const rate = items.length === 1 ? ` ${percentage(Number(items[0].pphRate || 0))}` : "";
        rows.push({ number: "", detail: `PPH${rate}`, amount: `(${rupiah(Number(workflow.totalPph || 0))})` });
    }
    rows.push({
        number: "",
        detail: "Nilai Klaim",
        amount: rupiah(Number(workflow.totalClaim || 0)),
        bold: true,
    });
    return rows;
}

function drawRightText(page: PDFPage, value: string, rightX: number, y: number, size: number, font: PDFFont) {
    // Ukur lebar pada UPPERCASE karena page.drawText di-uppercase otomatis
    // (uppercasePageText) — mencegah teks rata-kanan meleset/overflow.
    page.drawText(value, {
        x: rightX - font.widthOfTextAtSize(value.toUpperCase(), size),
        y,
        size,
        font,
        color: rgb(0.08, 0.1, 0.14),
    });
}

function drawTableHeader(page: PDFPage, y: number, bold: PDFFont) {
    page.drawRectangle({
        x: MARGIN,
        y: y - 22,
        width: TABLE_WIDTH,
        height: 22,
        color: rgb(0.12, 0.19, 0.3),
    });
    page.drawText("No.", { x: MARGIN + 9, y: y - 15, size: 9, font: bold, color: rgb(1, 1, 1) });
    page.drawText("RINCIAN CLAIM", { x: MARGIN + 48, y: y - 15, size: 9, font: bold, color: rgb(1, 1, 1) });
    page.drawText("TOTAL (Rp)", { x: MARGIN + 408, y: y - 15, size: 9, font: bold, color: rgb(1, 1, 1) });
}

function drawContinuationHeading(page: PDFPage, workflow: ClaimWorkflowRow, pageNo: number, font: PDFFont, bold: PDFFont) {
    page.drawText("Lampiran Rincian Claim", { x: MARGIN, y: PAGE_HEIGHT - 65, size: 14, font: bold });
    page.drawText(fitText(`Referensi: ${workflow.claimWorkflowNo}`, 70), {
        x: MARGIN,
        y: PAGE_HEIGHT - 84,
        size: 9,
        font,
    });
    drawRightText(page, `Halaman ${pageNo}`, PAGE_WIDTH - MARGIN, PAGE_HEIGHT - 84, 9, font);
}

function recipientName(workflow: ClaimWorkflowRow): string {
    const raw = String(workflow.principleName ?? "").trim();
    return raw.length > 0 ? raw : "PRINCIPAL TERKAIT";
}

export async function buildClaimLetterPdf(
    workflow: ClaimWorkflowRow,
    items: ClaimWorkflowItemRow[],
    generatedAt: Date,
): Promise<Buffer> {
    const principle = recipientName(workflow);
    const pdfDoc = await PDFDocument.create();
    pdfDoc.setTitle(`Surat Claim ${workflow.claimWorkflowNo}`);
    pdfDoc.setSubject(`Claim Letter - ${principle}`);
    pdfDoc.setCreator("AccAPI Claim Workflow");
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const rows = buildRows(workflow, items);
    let page = uppercasePageText(pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]));
    let pageNo = 1;

    drawTextLetterhead(page, { bold, regular: font }, { x: MARGIN, topY: PAGE_HEIGHT - 36, width: TABLE_WIDTH });
    drawRightText(page, `Makassar, ${generatedDateText(generatedAt)}`, PAGE_WIDTH - MARGIN, 776, 10, font);
    page.drawText(`No.     : ${fitText(generatedReference(workflow, items), 68)}`, { x: MARGIN, y: 741, size: 10, font });
    page.drawText(`Perihal : ${fitText(subjectText(workflow, items), 68)}`, { x: MARGIN, y: 723, size: 10, font });
    page.drawText("Kepada Yth.", { x: MARGIN, y: 678, size: 10, font });
    page.drawText(fitText(principle, 70), { x: MARGIN, y: 660, size: 10, font: bold });
    page.drawText("Di Tempat", { x: MARGIN, y: 642, size: 10, font });
    page.drawText("Dengan hormat,", { x: MARGIN, y: 600, size: 10, font });
    page.drawText(fitText(`Bersama surat ini kami mengajukan klaim kepada ${principle}`, 88), {
        x: MARGIN,
        y: 577,
        size: 10,
        font,
    });
    page.drawText("atas program yang telah dilaksanakan, dengan rincian sebagai berikut:", {
        x: MARGIN,
        y: 560,
        size: 10,
        font,
    });

    let y = 523;
    drawTableHeader(page, y, bold);
    y -= 22;

    rows.forEach((row) => {
        if (y < 185) {
            page = uppercasePageText(pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]));
            pageNo += 1;
            drawContinuationHeading(page, workflow, pageNo, font, bold);
            y = PAGE_HEIGHT - 112;
            drawTableHeader(page, y, bold);
            y -= 22;
        }
        const rowFont = row.bold ? bold : font;
        page.drawRectangle({
            x: MARGIN,
            y: y - 25,
            width: TABLE_WIDTH,
            height: 25,
            borderWidth: 0.6,
            borderColor: rgb(0.68, 0.71, 0.76),
            color: row.bold ? rgb(0.93, 0.95, 0.98) : rgb(1, 1, 1),
        });
        page.drawLine({ start: { x: MARGIN + 38, y }, end: { x: MARGIN + 38, y: y - 25 }, thickness: 0.6, color: rgb(0.68, 0.71, 0.76) });
        page.drawLine({ start: { x: MARGIN + 38 + DETAIL_WIDTH, y }, end: { x: MARGIN + 38 + DETAIL_WIDTH, y: y - 25 }, thickness: 0.6, color: rgb(0.68, 0.71, 0.76) });
        page.drawText(row.number, { x: MARGIN + 15, y: y - 17, size: 9, font: rowFont });
        page.drawText(fitText(row.detail, 61), { x: MARGIN + 48, y: y - 17, size: 9, font: rowFont });
        drawRightText(page, row.amount, MARGIN + 38 + DETAIL_WIDTH + AMOUNT_WIDTH - 9, y - 17, 9, rowFont);
        y -= 25;
    });

    if (y < 250) {
        page = uppercasePageText(pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]));
        pageNo += 1;
        drawContinuationHeading(page, workflow, pageNo, font, bold);
        y = PAGE_HEIGHT - 128;
    }

    page.drawText(`Terbilang: ${fitText(terbilangRupiah(Number(workflow.totalClaim || 0)), 76)}`, {
        x: MARGIN,
        y: y - 20,
        size: 9,
        font,
        color: rgb(0.18, 0.22, 0.28),
    });
    page.drawText("Demikian pengajuan klaim ini kami sampaikan. Atas perhatian dan kerja samanya,", {
        x: MARGIN,
        y: y - 60,
        size: 10,
        font,
    });
    page.drawText("kami ucapkan terima kasih.", { x: MARGIN, y: y - 78, size: 10, font });
    page.drawText("Hormat kami,", { x: MARGIN, y: y - 120, size: 10, font });
    // Ruang + garis tanda tangan agar dokumen bisa ditandatangani basah.
    page.drawLine({
        start: { x: MARGIN, y: y - 166 },
        end: { x: MARGIN + 180, y: y - 166 },
        thickness: 0.8,
        color: rgb(0.45, 0.5, 0.56),
    });
    page.drawText("CV. Surya Perkasa", { x: MARGIN, y: y - 180, size: 10, font: bold });
    page.drawText("Distributor Makassar", { x: MARGIN, y: y - 195, size: 10, font });

    return Buffer.from(await pdfDoc.save());
}
