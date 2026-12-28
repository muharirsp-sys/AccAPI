/*
 * Tujuan: Pemeriksaan Tax dan jalan per berkas klaim di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi); skema sekali-pakai per uji.
 *   Yang dibuktikan: dokumen ditolak sebelum Tax setuju; kembali dengan catatan; persetujuan atas nilai basi ditolak; nilai berubah = terkunci lagi; tanpa
 *   PPN/PPh tidak lewat Tax; berkas Siap dikirim tidak terganggu; empat berkas jalan, satu tertinggal di Draf; Admin, Claim, dan pengubah pajak tidak bisa
 *   memutus; dua putusan bersamaan hanya satu yang tercatat; tabel append-only; berkas SQL = entri migrate-pg.
 * Caller: npm test (dilewati tanpa AM040_DATABASE_URL). PDF uji ditulis di runtime/claim-workflow/uji-tax-* lalu dihapus.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { PDFDocument } from "pdf-lib";
import { Pool } from "pg";
import { claimAuditLog, claimPayment, claimSubmission, claimTaxReview, claimWorkflow, claimWorkflowItem } from "@/db/schema";
import { writeClaimAudit } from "./audit";
import { bacaDokumen, buatDokumenBerkas, GalatKlaim, hapusBerkasPdf, kosongkanDokumenBerkas, muatBerkas, ubahStatusBerkas, type Database } from "./berkas-db";
import { calculateClaimAmount } from "./calculations";
import { CLAIM_DOCUMENT_ROOT_DIR } from "./document-paths";
import { lockClaimWorkflow, recalcSubmissionPaymentTotals, recalcSubmissionTotals, recalcWorkflowAggregateWithPayments } from "./submissions";
import type { JenisTax } from "./tax";
import { aksiTax, antreanTax } from "./tax-db";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const berkasUji = (rel: string) => readFile(new URL(rel, import.meta.url), "utf8");

/** CREATE TABLE dari db/schema.ts, tanpa FK ke tabel di luar uji (tabel klaim dasar tidak punya entri migrate-pg). */
const ddl = (t: PgTable) => {
    const c = getTableConfig(t), nilai = (v: unknown) => (typeof v === "string" ? `'${v}'` : String(v));
    return `CREATE TABLE ${c.name} (${c.columns.map((k) => `"${k.name}" ${k.getSQLType()}${k.primary ? " PRIMARY KEY" : k.notNull ? " NOT NULL" : ""}${k.default !== undefined ? ` DEFAULT ${nilai(k.default)}` : ""}`).join(", ")});`;
};

type Aktor = { id: string; name: string; role: string; izin: ReadonlySet<string> };
const aktor = (id: string, role: string, ...izin: string[]): Aktor => ({ id, name: `Nama ${id}`, role, izin: new Set(izin.map((k) => `claim_workflow.${k}`)) });
const SEMUA = ["view", "create", "edit", "update", "submit", "approve"];
const CLAIM = aktor("u-claim", "claim", ...SEMUA), TAX = aktor("u-tax", "viewer", "view", "tax_review"), TAX2 = aktor("u-tax2", "viewer", "view", "tax_review");
const galat = (code: string) => (e: unknown) => e instanceof GalatKlaim && e.code === code;
const PAJAK = { ppnRate: 11, pphRate: 2 };

async function uji(fn: (a: ReturnType<typeof alat>, pool: Pool) => Promise<void>) {
    const skema = `uji_tax_${randomUUID().slice(0, 8)}`, id = `uji-tax-${randomUUID()}`;
    const admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    const url = new URL(PG_URL);
    url.searchParams.set("options", `-c search_path=${skema}`);
    const pool = new Pool({ connectionString: url.toString(), max: 6 });
    try {
        await pool.query(await berkasUji("../../docs/handover/DDL_K1A.sql"));
        for (const t of [claimWorkflow, claimSubmission, claimWorkflowItem, claimPayment, claimAuditLog]) await pool.query(ddl(t));
        const { migrations } = await import(new URL("../../scripts/migrate-pg.mjs", import.meta.url).href) as { migrations: { nama: string; sql: string; sudahAda: string }[] };
        const m = migrations.find((x) => x.nama === "pemeriksaan tax klaim")!;
        assert.equal((await pool.query(m.sudahAda)).rowCount, 0, "belum ada");
        await pool.query(m.sql);
        await pool.query(m.sql); // idempoten
        assert.equal((await pool.query(m.sudahAda)).rowCount, 1, "sudah ada");
        await fn(alat(pool, id), pool);
    } finally {
        await pool.end();
        await admin.query(`DROP SCHEMA IF EXISTS ${skema} CASCADE`);
        await admin.end();
        await rm(path.join(CLAIM_DOCUMENT_ROOT_DIR, id), { recursive: true, force: true });
    }
}

function alat(pool: Pool, id: string) {
    const db = drizzle(pool) as unknown as Database;
    const semua = async () => Object.fromEntries((await muatBerkas(db, [id])).map((b) => [b.id, b]));
    const klaim = async () => (await db.select().from(claimWorkflow).where(eq(claimWorkflow.id, id)))[0];
    /** Satu berkas satu item; berkas ber-pajak diberi tarif. */
    const isiKlaim = async (berkas: Record<string, { ppnRate?: number; pphRate?: number; status?: string; pdf?: string }>) => {
        const now = new Date();
        await db.insert(claimWorkflow).values({ id, offBatchId: `ob-${id}`, claimWorkflowNo: `CLM/${id.slice(-6)}`, principleCode: "KINO", principleName: "KINO INDONESIA", createdAt: now, updatedAt: now });
        for (const [i, [sid, b]] of Object.entries(berkas).entries()) {
            const { ppnRate = 0, pphRate = 0, status = "Draft", pdf } = b, n = calculateClaimAmount(1_000_000, ppnRate, pphRate), pada = new Date(now.getTime() + i * 1000);
            await db.insert(claimSubmission).values({ id: sid, claimWorkflowId: id, noClaim: `0${i + 1}/KN/12/2026`, status, claimLetterPdfPath: pdf, summaryPdfPath: pdf, receiptPdfPath: pdf, createdAt: pada, updatedAt: pada });
            await db.insert(claimWorkflowItem).values({ id: `it-${sid}`, claimWorkflowId: id, claimSubmissionId: sid, noSurat: `SRT/${sid}`, outlet: "TK Uji", ppnRate, pphRate, ...n, dpp: 1_000_000, createdAt: pada, updatedAt: pada });
            await recalcSubmissionTotals(db, sid, pada);
        }
        await recalcWorkflowAggregateWithPayments(db, id, now);
    };
    const tax = async (aksi: JenisTax, ids: string[], a: Aktor, catatan = "", sidik?: string) => {
        const s = await semua();
        return aksiTax(db, { workflowId: id, aksi, berkas: ids.map((x) => ({ id: x, sidik: sidik ?? s[x].sidik })), catatan, aktor: a });
    };
    /** Yang dilakukan rute PATCH item: ubah pajak, hitung ulang, lepas PDF, catat pelakunya. */
    const ubahPajak = async (sid: string, tarif: { ppnRate: number; pphRate: number }, a: Aktor = CLAIM) => {
        const now = new Date(), lama = await db.transaction(async (tx) => {
            await lockClaimWorkflow(tx, id);
            await tx.update(claimWorkflowItem).set({ ...tarif, ...calculateClaimAmount(1_000_000, tarif.ppnRate, tarif.pphRate) }).where(eq(claimWorkflowItem.id, `it-${sid}`));
            const l = await kosongkanDokumenBerkas(tx, [sid], now);
            await recalcSubmissionTotals(tx, sid, now);
            await recalcWorkflowAggregateWithPayments(tx, id, now);
            await writeClaimAudit({ claimWorkflowId: id, claimSubmissionId: sid, actor: a, action: "update_item_tax", metadata: { itemId: `it-${sid}` } }, tx);
            return l;
        });
        await hapusBerkasPdf(lama);
    };
    const status = (action: Parameters<typeof ubahStatusBerkas>[1]["action"], submissionIds: string[], note: string | null = null) => ubahStatusBerkas(db, { workflowId: id, action, submissionIds, note, aktor: CLAIM });
    const dokumen = () => buatDokumenBerkas(db, { workflowId: id, aktor: CLAIM });
    return { db, id, semua, klaim, isiKlaim, tax, ubahPajak, status, dokumen };
}

test("PG tabel Tax: append-only, isi hanya pada pengiriman, catatan wajib saat mengembalikan, satu putusan per versi; berkas SQL = entri migrate-pg", { skip }, () => uji(async ({ id, isiKlaim }, pool) => {
    await isiKlaim({ s1: PAJAK });
    const masuk = (jenis: string, versi: number, isi: string | null, catatan: string | null = null, oleh = "u") =>
        pool.query("INSERT INTO claim_tax_review (claim_workflow_id, claim_submission_id, versi, jenis, sidik, isi, catatan, oleh) VALUES ($1, 's1', $2, $3, 'x', $4, $5, $6)", [id, versi, jenis, isi, catatan, oleh]);
    const ISI = '{"items": [{"id": "a"}]}';
    for (const [i, a] of ([["kirim", 1, null], ["kirim", 1, "{}"], ["kirim", 1, '{"items": []}'], ["kirim", 0, ISI], ["setujui", 1, ISI], ["kembalikan", 1, null], ["kembalikan", 1, null, "  "], ["hapus", 1, null], ["setujui", 1, null, null, " "]] as const).entries()) {
        await assert.rejects(masuk(...(a as unknown as Parameters<typeof masuk>)), /violates check constraint/, String(i));
    }
    await masuk("kirim", 1, ISI);
    await assert.rejects(masuk("kirim", 1, ISI), /uq_claim_tax_review_kirim/);
    await masuk("setujui", 1, null);
    await assert.rejects(masuk("kembalikan", 1, null, "salah"), /uq_claim_tax_review_putusan/);
    for (const q of ["UPDATE claim_tax_review SET oleh = 'x'", "DELETE FROM claim_tax_review", "TRUNCATE claim_tax_review"]) await assert.rejects(pool.query(q), /append-only/);
    const { migrations } = await import(new URL("../../scripts/migrate-pg.mjs", import.meta.url).href) as { migrations: { nama: string; sql: string }[] };
    const rapi = (s: string) => s.replace(/--.*$/gm, "").replace(/\s+/g, " ").trim();
    assert.equal(rapi(migrations.find((m) => m.nama === "pemeriksaan tax klaim")!.sql), rapi(await berkasUji("../../db/migrations/0067_claim_tax_review.sql")));
    const kolom = (await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'claim_tax_review' ORDER BY 1")).rows.map((r) => r.column_name);
    assert.deepEqual(getTableConfig(claimTaxReview).columns.map((c) => c.name).sort(), kolom, "= db/schema.ts");
}));

test("PG Q236: empat berkas jalan sampai principal, satu tertinggal di Draf dengan catatan Tax, lalu menyusul sebagai versi 2", { skip }, () => uji(async ({ db, id, isiKlaim, semua, klaim, tax, ubahPajak, status, dokumen }) => {
    await isiKlaim({ s1: {}, s2: {}, s3: {}, p1: PAJAK, p2: PAJAK });
    let d = await dokumen();
    assert.deepEqual(d.dibuat, ["s1", "s2", "s3"], "berkas tanpa pajak tidak menunggu Tax");
    assert.deepEqual(d.tertahan.map((t) => t.submissionId), ["p1", "p2"]);
    assert.match(d.tertahan[0].alasan, /belum dikirim ke Tax/);
    assert.equal((await semua()).p1.claimLetterPdfPath, null, "dokumen berkas ber-pajak tidak dibuat");
    await assert.rejects(status("mark_ready", ["s1", "p1"]), galat("CLAIM_TAX_BELUM_DISETUJUI"));
    assert.equal((await semua()).s1.status, "Draft", "satu ditolak = tidak satu pun berubah");

    await tax("kirim", ["p1", "p2"], CLAIM);
    assert.deepEqual((await antreanTax(db)).map((b) => [b.id, b.versi, b.claimWorkflowNo.startsWith("CLM/")]), [["p1", 1, true], ["p2", 1, true]]);
    await assert.rejects(tax("kirim", ["p1"], CLAIM), galat("CLAIM_TAX_INVALID_STATE"), "sudah menunggu");
    await assert.rejects(status("mark_ready", ["p1"]), galat("CLAIM_TAX_BELUM_DISETUJUI"));
    await tax("setujui", ["p1"], TAX);
    await assert.rejects(tax("kembalikan", ["p2"], TAX), galat("CLAIM_TAX_NOTE_REQUIRED"));
    await tax("kembalikan", ["p2"], TAX, "PPh seharusnya 1,5%");
    let s = await semua();
    assert.deepEqual([s.p1.tahap, s.p2.tahap, s.p2.riwayat.at(-1)!.catatan], ["disetujui", "dikembalikan", "PPh seharusnya 1,5%"]);
    assert.equal((await antreanTax(db)).length, 0);

    d = await dokumen();
    assert.deepEqual([d.dibuat, d.tertahan.map((t) => t.submissionId)], [["s1", "s2", "s3", "p1"], ["p2"]]);
    await status("mark_ready", ["s1", "s2", "s3", "p1"]);
    assert.equal((await klaim()).status, "Draft");
    await status("submit_to_principal", ["s1", "s2", "s3", "p1"]);
    s = await semua();
    assert.deepEqual(Object.values(s).map((b) => b.status), [...Array(4).fill("Submitted to Principal"), "Draft"]);
    assert.ok(s.s1.submittedToPrincipalAt && !s.p2.submittedToPrincipalAt);
    const k = await klaim();
    assert.deepEqual([k.status, Boolean(k.submittedToPrincipalAt)], ["Submitted to Principal", true]);
    await assert.rejects(status("submit_to_principal", ["s1"]), galat("CLAIM_WORKFLOW_INVALID_STATE"), "kirim dua kali");

    await ubahPajak("p2", { ppnRate: 11, pphRate: 1.5 });
    await tax("kirim", ["p2"], CLAIM);
    s = await semua();
    assert.deepEqual([s.p2.versi, s.p2.tahap, s.p2.riwayat.map((r) => r.jenis)], [2, "menunggu", ["kirim", "kembalikan", "kirim"]]);
    assert.deepEqual([s.p2.riwayat[0].isi!.items[0].pphRate, s.p2.riwayat[2].isi!.items[0].pphRate], [2, 1.5], "versi lama tetap tersimpan");
    await tax("setujui", ["p2"], TAX);
    assert.deepEqual((await dokumen()).dibuat, ["p2"], "berkas yang sudah dikirim tidak dibuat ulang");
    await status("mark_ready", ["p2"]);
    assert.equal((await klaim()).status, "Submitted to Principal");
    await status("submit_to_principal", ["p2"]);
    assert.equal((await klaim()).submittedToPrincipalAt?.getTime(), k.submittedToPrincipalAt?.getTime(), "tanggal klaim = kiriman pertama");
    const jejak = await db.select().from(claimAuditLog).where(and(eq(claimAuditLog.claimWorkflowId, id), eq(claimAuditLog.action, "submit_to_principal")));
    assert.equal(jejak.length, 5, "satu jejak per berkas");
}));

test("PG nilai basi: persetujuan atas isi lama ditolak; isi berubah sesudah disetujui = PDF hilang dan terkunci lagi", { skip }, () => uji(async ({ db, id, isiKlaim, semua, tax, ubahPajak, status, dokumen }) => {
    await isiKlaim({ p1: PAJAK });
    await assert.rejects(dokumen(), galat("CLAIM_TAX_BELUM_DISETUJUI"));
    await assert.rejects(tax("setujui", ["p1"], TAX), galat("CLAIM_TAX_INVALID_STATE"), "belum dikirim");
    await tax("kirim", ["p1"], CLAIM);
    const lama = (await semua()).p1.sidik;
    await ubahPajak("p1", { ppnRate: 12, pphRate: 2 });
    await assert.rejects(tax("setujui", ["p1"], TAX, "", lama), galat("CLAIM_TAX_BERUBAH"), "nilai yang dilihat Tax sudah basi");
    await assert.rejects(tax("setujui", ["p1"], TAX), galat("CLAIM_TAX_INVALID_STATE"), "sidik baru pun tidak menyetujui versi yang belum dikirim");
    await tax("kirim", ["p1"], CLAIM);
    await tax("setujui", ["p1"], TAX);
    await dokumen();
    const pdf = (await semua()).p1.claimLetterPdfPath!;
    assert.ok(existsSync(pdf));
    assert.ok((await bacaDokumen(db, id, "letter", "p1")).pdf.length > 1000);

    await ubahPajak("p1", { ppnRate: 11, pphRate: 2 });
    const b = (await semua()).p1;
    assert.deepEqual([b.tahap, b.claimLetterPdfPath, existsSync(pdf)], ["berubah", null, false]);
    await assert.rejects(dokumen(), galat("CLAIM_TAX_BELUM_DISETUJUI"));
    await assert.rejects(status("mark_ready", ["p1"]), galat("CLAIM_TAX_BELUM_DISETUJUI"));
    // Walau jalur PDF tertinggal (perubahan di luar rute), berkas yang terkunci tidak bisa diunduh.
    await db.update(claimSubmission).set({ claimLetterPdfPath: pdf }).where(eq(claimSubmission.id, "p1"));
    await assert.rejects(bacaDokumen(db, id, "letter", "p1"), galat("CLAIM_TAX_BELUM_DISETUJUI"));
    await assert.rejects(bacaDokumen(db, id, "letter"), galat("CLAIM_TAX_BELUM_DISETUJUI"));
}));

test("PG pajak dinolkan sesudah dikirim tetap wajib Tax; berkas tanpa pajak tidak bisa dikirim ke Tax", { skip }, () => uji(async ({ isiKlaim, semua, tax, ubahPajak, dokumen }) => {
    await isiKlaim({ p1: PAJAK, s1: {} });
    await assert.rejects(tax("kirim", ["s1"], CLAIM), galat("CLAIM_TAX_TIDAK_PERLU"));
    await tax("kirim", ["p1"], CLAIM);
    await ubahPajak("p1", { ppnRate: 0, pphRate: 0 });
    assert.equal((await semua()).p1.tahap, "berubah");
    assert.deepEqual((await dokumen()).dibuat, ["s1"]);
    await tax("kirim", ["p1"], CLAIM);
    await tax("setujui", ["p1"], TAX);
    assert.deepEqual((await dokumen()).dibuat, ["p1", "s1"]);
}));

test("PG siapa yang memutus: Admin, Claim, tanpa izin, pengirim, dan pengubah pajak ditolak; anggota Tax lain boleh", { skip }, () => uji(async ({ isiKlaim, semua, tax, ubahPajak }) => {
    await isiKlaim({ p1: PAJAK });
    await ubahPajak("p1", { ppnRate: 11, pphRate: 1 }, TAX2); // mis. dulu anggota Claim, kini di Tax
    await tax("kirim", ["p1"], CLAIM);
    for (const [siapa, a] of Object.entries({
        "Claim": CLAIM, "Claim ber-tax_review": aktor("u-c2", "claim", ...SEMUA, "tax_review"), "Admin": aktor("u-admin", "admin", ...SEMUA, "tax_review"),
        "peran admin dengan izin Tax saja": aktor("u-adm2", "admin", "view", "tax_review"), "tanpa tax_review": aktor("u-lihat", "viewer", "view"),
        "pengubah pajak": TAX2, "pengirim yang kini di Tax": aktor("u-claim", "viewer", "view", "tax_review"),
    })) {
        await assert.rejects(tax("setujui", ["p1"], a), galat("CLAIM_TAX_FORBIDDEN"), siapa);
        await assert.rejects(tax("kembalikan", ["p1"], a, "x"), galat("CLAIM_TAX_FORBIDDEN"), siapa);
    }
    await tax("setujui", ["p1"], TAX);
    assert.equal((await semua()).p1.tahap, "disetujui");
}));

test("PG klaim yang sudah Siap dikirim sebelum aturan ini: tetap terkirim tanpa Tax; kembali ke draf = ikut aturan Tax", { skip }, () => uji(async ({ isiKlaim, semua, klaim, tax, status }) => {
    await isiKlaim({ siap: { ...PAJAK, status: "Ready to Submit", pdf: "x.pdf" }, balik: { ...PAJAK, status: "Ready to Submit", pdf: "x.pdf" }, kirim: { ...PAJAK, status: "Submitted to Principal", pdf: "x.pdf" } });
    await assert.rejects(tax("kirim", ["siap"], CLAIM), galat("CLAIM_TAX_INVALID_STATE"));
    await status("submit_to_principal", ["siap"]);
    await assert.rejects(status("return_to_draft", ["balik"]), galat("RETURN_TO_DRAFT_NOTE_REQUIRED"));
    await status("return_to_draft", ["balik"], "PPh salah");
    const s = await semua();
    assert.deepEqual([s.siap.status, s.balik.status, s.balik.claimLetterPdfPath, s.kirim.claimLetterPdfPath], ["Submitted to Principal", "Draft", null, "x.pdf"]);
    await assert.rejects(status("mark_ready", ["balik"]), galat("CLAIM_TAX_BELUM_DISETUJUI"));
    assert.equal((await klaim()).status, "Submitted to Principal");
}));

test("PG bersamaan: dua putusan atas satu versi, dua pengiriman, dan dua perubahan status menghasilkan satu pemenang", { skip }, () => uji(async ({ db, isiKlaim, semua, tax, status, dokumen }) => {
    await isiKlaim({ p1: PAJAK });
    const satu = async (...p: Array<Promise<unknown>>) => (await Promise.allSettled(p)).filter((r) => r.status === "fulfilled").length;
    assert.equal(await satu(tax("kirim", ["p1"], CLAIM), tax("kirim", ["p1"], CLAIM), tax("kirim", ["p1"], CLAIM)), 1);
    assert.equal(await satu(tax("setujui", ["p1"], TAX), tax("kembalikan", ["p1"], TAX2, "salah"), tax("setujui", ["p1"], TAX2)), 1);
    assert.equal((await db.select().from(claimTaxReview)).length, 2);
    if ((await semua()).p1.tahap === "dikembalikan") { await tax("kirim", ["p1"], CLAIM); await tax("setujui", ["p1"], TAX); }
    await dokumen();
    assert.equal(await satu(status("mark_ready", ["p1"]), status("mark_ready", ["p1"])), 1);
    assert.equal(await satu(status("submit_to_principal", ["p1"]), status("return_to_draft", ["p1"], "batal")), 1, "kirim lawan kembali ke draf");
}));

test("PG setujui lawan ubah pajak bersamaan: apa pun urutannya, nilai baru tidak pernah ikut disetujui", { skip }, () => uji(async ({ isiKlaim, semua, tax, ubahPajak }) => {
    await isiKlaim({ p1: PAJAK });
    for (const ppnRate of [12, 10, 9, 8, 7]) {
        await tax("kirim", ["p1"], CLAIM);
        await Promise.allSettled([tax("setujui", ["p1"], TAX), ubahPajak("p1", { ppnRate, pphRate: 2 })]);
        assert.equal((await semua()).p1.tahap, "berubah", String(ppnRate));
    }
}));

test("PG dokumen gabungan dirakit dari berkas; kembali ke draf hanya menghapus PDF berkas itu", { skip }, () => uji(async ({ db, id, isiKlaim, semua, status, dokumen }) => {
    await isiKlaim({ s1: {}, s2: {}, s3: {} });
    await assert.rejects(bacaDokumen(db, id, "summary"), galat("CLAIM_DOCS_NOT_FOUND"));
    await dokumen();
    const halaman = async (jenis: "letter" | "summary" | "receipt", sid?: string) => (await PDFDocument.load((await bacaDokumen(db, id, jenis, sid)).pdf)).getPageCount();
    const satu = await halaman("letter", "s1");
    assert.equal(await halaman("letter"), satu * 3);
    assert.equal(await halaman("receipt"), 1, "empat kwitansi per halaman");
    await status("mark_ready", ["s1", "s2"]);
    const s = await semua();
    await status("return_to_draft", ["s1"], "ganti nomor");
    assert.deepEqual([existsSync(s.s1.receiptPdfPath!), existsSync(s.s2.receiptPdfPath!), existsSync(s.s3.receiptPdfPath!)], [false, true, true]);
    assert.equal(await halaman("letter"), satu * 2, "gabungan mengikuti berkas yang dokumennya ada");
    await assert.rejects(bacaDokumen(db, id, "letter", "lain"), galat("CLAIM_SUBMISSION_NOT_FOUND"));
}));

test("PG klaim lama: Siap tanpa dokumen tidak bisa dikirim; PDF gabungan yang dipakai bersama tidak ikut terhapus dan tidak berulang saat digabung", { skip }, () => uji(async ({ db, id, isiKlaim, semua, status, dokumen }) => {
    const bersama = path.join(CLAIM_DOCUMENT_ROOT_DIR, id, "letters", "gabungan.pdf"), pdf = await PDFDocument.create();
    pdf.addPage(); pdf.addPage();
    await mkdir(path.dirname(bersama), { recursive: true });
    await writeFile(bersama, await pdf.save());
    const SIAP = { status: "Ready to Submit", pdf: bersama };
    await isiKlaim({ a: SIAP, b: SIAP, c: { ...PAJAK, status: "Ready to Submit" }, d: { pdf: bersama } });
    await assert.rejects(status("submit_to_principal", ["c"]), galat("CLAIM_BERKAS_BELUM_LENGKAP"), "Siap tanpa dokumen");
    await status("return_to_draft", ["c"], "buat dokumen dulu"); // jalan keluarnya
    assert.equal((await PDFDocument.load((await bacaDokumen(db, id, "letter")).pdf)).getPageCount(), 2, "satu PDF bersama dibaca sekali");
    await status("return_to_draft", ["a"], "salah nomor");
    await dokumen(); // a dan d mendapat PDF sendiri
    assert.ok(existsSync(bersama), "masih dipakai b");
    await status("submit_to_principal", ["b"]);
    assert.equal((await semua()).b.claimLetterPdfPath, bersama);
}));

test("PG klaim yang tinggal satu berkas membawa No Claim berkasnya, supaya bisa dibayar dan ditutup lewat rute klaim", { skip }, () => uji(async ({ db, id, isiKlaim, klaim }) => {
    await isiKlaim({ s1: {}, s2: {} });
    assert.equal((await klaim()).noClaim, null);
    await db.update(claimWorkflowItem).set({ claimSubmissionId: "s1" }).where(eq(claimWorkflowItem.claimWorkflowId, id));
    await db.delete(claimSubmission).where(eq(claimSubmission.id, "s2"));
    await recalcSubmissionTotals(db, "s1");
    await recalcWorkflowAggregateWithPayments(db, id);
    assert.deepEqual([(await klaim()).noClaim, Number((await klaim()).totalClaim)], ["01/KN/12/2026", 2_000_000]);
}));

test("PG pembayaran klaim campuran: berkas lunas dan ditutup tidak mengubah berkas Draf; klaim tertutup hanya bila semua berkas ditutup", { skip }, () => uji(async ({ db, id, isiKlaim, semua, klaim }) => {
    await isiKlaim({ s1: { status: "Submitted to Principal", pdf: "x.pdf" }, s2: { status: "Submitted to Principal", pdf: "x.pdf" }, d1: {} });
    const now = new Date();
    const bayar = async (sid: string, paymentAmount: number) => {
        await db.insert(claimPayment).values({ id: randomUUID(), claimWorkflowId: id, claimSubmissionId: sid, paymentDate: "2026-12-24", paymentAmount, createdAt: now, updatedAt: now });
        await recalcSubmissionPaymentTotals(db, sid, now);
        await recalcWorkflowAggregateWithPayments(db, id, now);
        const s = await semua();
        return [s.s1.status, s.s2.status, s.d1.status, (await klaim()).status];
    };
    assert.deepEqual(await bayar("s1", 1_000_000), ["Paid", "Submitted to Principal", "Draft", "Submitted to Principal"]);
    assert.deepEqual(await bayar("s2", 400_000), ["Paid", "Partially Paid", "Draft", "Partially Paid"]);
    assert.deepEqual(await bayar("s2", 600_000), ["Paid", "Paid", "Draft", "Submitted to Principal"]);
    const k = await klaim();
    assert.deepEqual([k.totalPaid, k.remainingAmount].map(Number), [2_000_000, 1_000_000]);
    for (const [sid, harap] of [["s1", "Submitted to Principal"], ["s2", "Submitted to Principal"], ["d1", "Closed"]]) {
        await db.update(claimSubmission).set({ status: "Closed" }).where(eq(claimSubmission.id, sid));
        await recalcWorkflowAggregateWithPayments(db, id, now);
        assert.equal((await klaim()).status, harap, sid);
    }
}));
