/*
 * Tujuan: Orkestrasi persistence Master Barang, source upload, barang baru dari namanya saja, perubahan per barang, pemeriksaan terhadap Accurate dan master lain, konfirmasi 3 tahap, finalisasi, audit, dan export workbook 4-sheet.
 * Caller: app/api/master-barang/route.ts dan scripts/adapt-master-barang.mjs.
 * Dependensi: Drizzle PostgreSQL, db/schema, domain engine, ./banding, ./struktur dan ./uraikan (kode barang baru), lib/pusat-barang/db (barangAccurate), xlsx, filesystem runtime, lib/principal/pemakai (S7-2b).
 * Main Functions: listMasters, ringkasMaster, getMasterDetail, principalMasterBarang, createMaster, appendSource, uraiBarangBaru, updateCodebook, updateItem, confirmMasterOverride, finalizeMaster, buildMasterWorkbook, exportMasterWorkbook.
 * Side Effects: DB read/write, file I/O sumber upload, pembuatan buffer XLSX, dan layanan AI lewat ./uraikan (nama barang saja).
 *
 * S7-2b: principal Master Barang = principal resmi (Data Principal, lewat alias); kode 2 karakter = alias kode_master_barang principal
 * itu — tidak lagi ditebak. Galat GalatPrincipal (PRINCIPAL_TIDAK_DIKENAL / PRINCIPAL_NONAKTIF / KODE_MB_TIDAK_COCOK).
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { and, desc, eq, ilike, ne, sql } from "drizzle-orm";
import * as XLSX from "xlsx";
import { db } from "@/lib/db";
import { masterBarang, masterBarangAudit, masterBarangSource, principalMapping } from "@/db/schema";
import {
    FORM_FIX_COLUMNS,
    NAMA_WIN_MAX,
    codebookKey,
    findSimilarPrinciples,
    generateMasterBarang,
    normalizePrincipleName,
    type CodebookEntry,
    type CodebookLevel,
    type FormFixRow,
    type MasterQc,
    type QcIssue,
    type SourceItem,
} from "@/lib/master-barang/engine";
import { kodeMasterBarang, muatDataResmi, wajibPrincipal } from "@/lib/principal/pemakai";
import { bandingAccurate } from "@/lib/master-barang/banding";
import { perjelas } from "@/lib/master-barang/nama";
import { pelajariStruktur } from "@/lib/master-barang/struktur";
import { bedaNama, jadikanBarang, uraikan, type BarangMasuk } from "@/lib/master-barang/uraikan";
import type { Layanan, Pemakai } from "@/lib/super-ai/penyedia";
import { tolakNamaMirip, type MasterStatus } from "@/lib/master-barang/status";
import { barangAccurate } from "@/lib/pusat-barang/db";

type ConfirmationBucket = {
    revisionHash: string;
    fingerprint: string;
    count: number;
    complete: boolean;
    bulk?: boolean;
    candidates?: Array<{ id: string; principleName: string; score: number }>;
};

export type ConfirmationState = {
    similarity?: ConfirmationBucket;
    len50?: ConfirmationBucket;
    gramasi?: ConfirmationBucket;
    /** Temuan nama dan kode yang harus dipastikan orang (PERLU_PASTI). Sidiknya dihitung dari temuan saat ini, jadi barang Accurate yang baru muncul membatalkannya. */
    nama?: ConfirmationBucket;
};
export type JenisKonfirmasi = keyof ConfirmationState;
/** Bukan kesalahan pasti, tetapi inilah asal master ganda dan nama yang keliru: finalisasi menunggu sampai dipastikan. */
const PERLU_PASTI = new Set(["NAMA_BEDA", "FORM_BEDA", "DARI_NAMA", "URAIAN", "BARCODE_SAMA", "MIRIP_ACCURATE", "KODE_PRINCIPAL_SAMA", "KODE_PCPL_GANDA", "KODE_MAPPING"]);

export type MasterRecord = {
    id: string;
    principleCode: string;
    principleName: string;
    principleNameNorm: string;
    awalan: string;
    status: MasterStatus;
    revision: number;
    revisionHash: string;
    sourceItems: SourceItem[];
    codebook: CodebookEntry[];
    formRows: FormFixRow[];
    qc: MasterQc;
    confirmationState: ConfirmationState;
    legacyFileName: string | null;
    createdBy: string;
    createdAt: Date;
    updatedAt: Date;
};

const DEFAULT_MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const CODEBOOK_LEVELS = new Set(["klp", "sub_klp", "sub_klp2", "aroma", "gramasi", "kemasan", "promo", "sachet", "golongan"]);
const asItems = (value: unknown) => Array.isArray(value) ? value as SourceItem[] : [];
const asCodebook = (value: unknown) => Array.isArray(value) ? value as CodebookEntry[] : [];
const asRows = (value: unknown) => Array.isArray(value) ? value as FormFixRow[] : [];
const asQc = (value: unknown) => (value && typeof value === "object" ? value : { errors: 0, warnings: 0, over50: 0, invalidCodeLength: 0, lowConfidence: 0, duplicateCodes: 0, gramasiNearDup: 0, issues: [] }) as MasterQc;
const asConfirmations = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as ConfirmationState : {};

function toRecord(row: typeof masterBarang.$inferSelect): MasterRecord {
    return {
        ...row,
        sourceItems: asItems(row.sourceItems), codebook: asCodebook(row.codebook), formRows: asRows(row.formRows),
        qc: asQc(row.qc), confirmationState: asConfirmations(row.confirmationState),
    };
}

function hash(value: unknown): string {
    return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

// Bangun ulang bucket konfirmasi bulk (len50 + gramasi mirip) dari hasil generate.
// Dipakai di setiap jalur yang meregenerasi Form Fix (appendSource, updateCodebook)
// supaya aturannya satu sumber. similarity di-preserve lewat spread prev.
function qcConfirmations(prev: ConfirmationState, generated: { revisionHash: string; qc: MasterQc; formRows: FormFixRow[] }): ConfirmationState {
    const nearDup = generated.qc.issues.filter((issue) => issue.code === "GRAMASI_NEAR_DUP");
    return {
        ...prev,
        len50: generated.qc.over50 ? { revisionHash: generated.revisionHash, fingerprint: hash(generated.formRows.filter((item) => item.len50 > NAMA_WIN_MAX).map((item) => [item.no, item.namaWin])), count: 0, complete: false, bulk: true } : undefined,
        gramasi: nearDup.length ? { revisionHash: generated.revisionHash, fingerprint: hash(nearDup.map((issue) => [issue.row, issue.message])), count: 0, complete: false, bulk: true } : undefined,
    };
}

function safeFileName(value: string): string {
    return path.basename(value || "source").replace(/[^a-zA-Z0-9._ -]+/g, "_").slice(0, 160) || "source";
}

function storageRoot(): string {
    return path.resolve(process.env.MASTER_BARANG_STORAGE_DIR || path.join(/*turbopackIgnore: true*/ process.cwd(), "runtime", "master-barang"));
}

function maxUploadBytes(): number {
    const configured = Number(process.env.MASTER_BARANG_MAX_UPLOAD_BYTES || DEFAULT_MAX_UPLOAD_BYTES);
    return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : DEFAULT_MAX_UPLOAD_BYTES;
}

async function audit(masterId: string, actorId: string, action: string, detail: Record<string, unknown> = {}) {
    await db.insert(masterBarangAudit).values({ id: randomUUID(), masterId, actorId, action, detail, createdAt: new Date() });
}

export async function listMasters() {
    const rows = await db.select().from(masterBarang).orderBy(desc(masterBarang.updatedAt));
    return rows.map((row) => {
        const item = toRecord(row);
        return {
            id: item.id, principleCode: item.principleCode, principleName: item.principleName, status: item.status,
            revision: item.revision, itemCount: item.formRows.length, updatedAt: item.updatedAt,
        };
    });
}

/** Dibaca SEBELUM transaksi dibuka: transaksi yang meminta koneksi kedua bisa saling menunggu saat semua koneksi terpakai. */
const pembanding = (master: Pick<MasterRecord, "id" | "principleName" | "principleCode">) => Promise.all([barangAccurate(master.principleName),
    db.select({ principal: masterBarang.principleName, rows: masterBarang.formRows }).from(masterBarang).where(ne(masterBarang.id, master.id)),
    db.selectDistinct({ no: principalMapping.targetCode, sumber: principalMapping.sourceCode }).from(principalMapping).where(and(eq(principalMapping.kind, "item"), ilike(principalMapping.targetCode, `${master.principleCode}%`)))]);
type Pembanding = Awaited<ReturnType<typeof pembanding>>;
async function pembandingUntuk(masterId: string) {
    const [m] = await db.select({ id: masterBarang.id, principleName: masterBarang.principleName, principleCode: masterBarang.principleCode }).from(masterBarang).where(eq(masterBarang.id, masterId)).limit(1);
    if (!m) throw new Error("Master Barang tidak ditemukan.");
    return pembanding(m);
}
/** Kode principal dan jumlah barang saja, tanpa perbandingan nama. */
export async function ringkasMaster(id: string) {
    const [m] = await db.select({ principleCode: masterBarang.principleCode, jumlah: sql<number>`jsonb_array_length(${masterBarang.sourceItems})::int` }).from(masterBarang).where(eq(masterBarang.id, id)).limit(1);
    return m ?? null;
}

/**
 * Temuan terhadap Accurate dan master lain dihitung saat dibuka dan saat finalisasi, tidak disimpan: barang Accurate bertambah setiap saat, dan hasil
 * pemeriksaan kemarin tidak menjamin apa pun hari ini.
 */
async function denganAccurate(master: MasterRecord, [semua, masterLain, petaKode]: Pembanding): Promise<MasterRecord> {
    if (!master.formRows.length) return master;
    const issues = [...master.qc.issues, ...await bandingAccurate(master.formRows, semua, masterLain.flatMap((m) => asRows(m.rows).map((r) => ({ kode: r.kodeBarangWin2, nama: r.namaWin, principal: m.principal }))), petaKode)];
    // Sidiknya memuat barang yang dipastikan; temuan tanpa nomor baris berlaku untuk semua barang.
    // KODE_PCPL_GANDA hanya menunjuk baris pertama, jadi semua barang berkode principal sama ikut.
    const kodeSama = (no: number) => master.formRows.filter((r) => r.kodePcpl.toUpperCase() === master.formRows[no - 1].kodePcpl.toUpperCase());
    const barang = (x: QcIssue) => (!x.row ? master.formRows : x.code === "KODE_PCPL_GANDA" ? kodeSama(x.row) : [master.formRows[x.row - 1]]).map((r) => [r.kodeBarangWin2, r.namaWin, r.namaBarangPrinciple]);
    const pasti = issues.filter((x) => PERLU_PASTI.has(x.code)), fingerprint = hash(pasti.map((x) => [x.message, barang(x)])), lama = master.confirmationState.nama;
    const nama = !pasti.length ? undefined : lama?.fingerprint === fingerprint ? lama : { revisionHash: master.revisionHash, fingerprint, count: 0, complete: false, bulk: true };
    return { ...master, confirmationState: { ...master.confirmationState, nama },
        qc: { ...master.qc, issues, errors: issues.filter((x) => x.severity === "error").length, warnings: issues.filter((x) => x.severity === "warning").length, perluPasti: pasti.length } };
}

export async function getMasterDetail(id: string) {
    const [row] = await db.select().from(masterBarang).where(eq(masterBarang.id, id)).limit(1);
    if (!row) return null;
    const [sources, audits] = await Promise.all([
        db.select({ id: masterBarangSource.id, fileName: masterBarangSource.fileName, mimeType: masterBarangSource.mimeType, fileSize: masterBarangSource.fileSize, sha256: masterBarangSource.sha256, sourceKind: masterBarangSource.sourceKind, extraction: masterBarangSource.extraction, createdAt: masterBarangSource.createdAt })
            .from(masterBarangSource).where(eq(masterBarangSource.masterId, id)).orderBy(desc(masterBarangSource.createdAt)),
        db.select().from(masterBarangAudit).where(eq(masterBarangAudit.masterId, id)).orderBy(desc(masterBarangAudit.createdAt)).limit(100),
    ]);
    return { ...(asRows(row.formRows).length ? await denganAccurate(toRecord(row), await pembanding(row)) : toRecord(row)), sources, audits };
}

/** Principal resmi + kode Master Barang 2 karakter dari Data Principal (S7-2b); menggantikan tebakan kode otomatis. */
export async function principalMasterBarang(input: { principleName: string; principleCode?: string }) {
    const teks = String(input.principleName || "").trim();
    if (!teks) throw new Error("Nama Principle wajib diisi.");
    const data = await muatDataResmi();
    const principal = wajibPrincipal(teks, data);
    const principleCode = kodeMasterBarang(principal, String(input.principleCode || ""), data);
    if (!/^[A-Z0-9]{2}$/.test(principleCode)) throw new Error(`Kode Master Barang "${principleCode}" di Data Principal bukan 2 karakter huruf/angka.`);
    return { principal, principleName: principal.nama.toUpperCase(), principleCode };
}

const rapiAwalan = (teks: unknown) => String(teks ?? "").replace(/\s+/g, " ").trim().toUpperCase().slice(0, 20);

export async function createMaster(input: { principleName: string; principleCode?: string; legacyFileName?: string | null; awalan?: string }, actorId: string, bypassSimilarity = false) {
    const { principal, principleName, principleCode } = await principalMasterBarang(input);
    const existing = await db.select({ id: masterBarang.id, principleName: masterBarang.principleName }).from(masterBarang);
    const candidates = bypassSimilarity ? [] : findSimilarPrinciples(principleName, existing);
    const baseHash = hash({ principleName, principleCode, sourceItems: [] });
    const similarityFingerprint = hash(candidates.map(({ id, score }) => [id, score.toFixed(4)]));
    const confirmationState: ConfirmationState = candidates.length ? {
        similarity: { revisionHash: baseHash, fingerprint: similarityFingerprint, count: 0, complete: false, candidates },
    } : {};
    const now = new Date();
    const id = randomUUID();
    await db.insert(masterBarang).values({
        id, principleCode, principleName, principleNameNorm: normalizePrincipleName(principleName), awalan: rapiAwalan(input.awalan),
        status: candidates.length ? "blocked_similarity" : "draft", revision: 1, revisionHash: baseHash,
        sourceItems: [], codebook: [], formRows: [], qc: {}, confirmationState,
        legacyFileName: input.legacyFileName || null, createdBy: actorId, createdAt: now, updatedAt: now,
    });
    await audit(id, actorId, "master.create", { candidates, principal: { code: principal.code, variantKey: principal.variantKey }, bypassSimilarity });
    return getMasterDetail(id);
}

export async function appendSource(input: {
    masterId: string; fileName: string; mimeType: string; bytes: Buffer; sourceKind: string;
    extractedItems: SourceItem[]; extraction: Record<string, unknown>;
    /** Revisi yang dipakai menghitung kode barangnya; bila master sudah berubah, kode itu mungkin sudah dipakai barang lain. */ revision?: number;
}, actorId: string) {
    const sizeLimit = maxUploadBytes();
    if (!input.bytes.length || input.bytes.length > sizeLimit) throw new Error(`Ukuran file harus 1 byte sampai ${Math.floor(sizeLimit / 1024 / 1024)} MB.`);
    const [row] = await db.select().from(masterBarang).where(eq(masterBarang.id, input.masterId)).limit(1);
    if (!row) throw new Error("Master Barang tidak ditemukan.");
    const current = toRecord(row);
    const tolak = tolakNamaMirip(current.status, "upload");
    if (tolak) throw new Error(tolak);
    if (input.revision !== undefined && input.revision !== current.revision) throw new Error("Master ini baru saja diubah orang lain. Muat ulang halaman, lalu ulangi.");
    const sha256 = createHash("sha256").update(input.bytes).digest("hex");
    const [duplicate] = await db.select({ id: masterBarangSource.id }).from(masterBarangSource)
        .where(and(eq(masterBarangSource.masterId, input.masterId), eq(masterBarangSource.sha256, sha256))).limit(1);
    if (duplicate) throw new Error("Berkas ini sudah pernah diunggah ke master ini.");
    // Form yang diperbaiki lalu diunggah lagi menggantikan barang yang kode, nama principal, dan isinya sama. Selain itu barang lama tetap ada:
    // satu kode principal bisa dipakai beberapa barang, dan Pemeriksaan menyebut yang berkode sama (KODE_PCPL_GANDA). Sumber lain hanya menambah barang yang belum ada.
    // Bila form berisi lebih sedikit barang berkunci itu, hanya barang yang pembagiannya juga sama yang diganti.
    const gabung = (xs: unknown[]) => xs.map((v) => String(v ?? "").replace(/\s+/g, " ").trim().toUpperCase()).join("|"), kunci = (x: SourceItem) => gabung([x.kodePcpl, x.namaBarang, x.isiCtn]);
    const rinci = (x: SourceItem) => gabung([kunci(x), x.klp, x.subKlp, x.subKlp2, x.aroma, x.gramasi, x.kemasan, x.promo, x.sachet, x.ketTambahan, x.revisi]), rinciForm = new Set(input.sourceKind === "form" ? input.extractedItems.map(rinci) : []);
    const jumlah = (xs: SourceItem[]) => xs.reduce((m, x) => m.set(kunci(x), (m.get(kunci(x)) ?? 0) + 1), new Map<string, number>());
    const lama = jumlah(current.sourceItems), dariForm = jumlah(input.sourceKind === "form" ? input.extractedItems : []), tetap = current.sourceItems.filter((x) => (dariForm.get(kunci(x)) ?? 0) < lama.get(kunci(x))! && !rinciForm.has(rinci(x)));
    const generated = generateMasterBarang(current.principleName, current.principleCode, [...tetap, ...input.extractedItems], current.codebook, current.awalan, tetap.length);
    const nextRevision = current.revision + 1;
    const confirmations = qcConfirmations(current.confirmationState, generated);
    const root = storageRoot();
    const masterDir = path.resolve(/*turbopackIgnore: true*/ root, input.masterId);
    if (!masterDir.startsWith(`${root}${path.sep}`)) throw new Error("Path storage sumber tidak valid.");
    await mkdir(masterDir, { recursive: true });
    const storedName = `${sha256.slice(0, 16)}_${safeFileName(input.fileName)}`;
    const storagePath = path.join(/*turbopackIgnore: true*/ masterDir, storedName);
    await writeFile(/*turbopackIgnore: true*/ storagePath, input.bytes, { flag: "wx" });
    const now = new Date();
    try {
        await db.transaction(async (tx) => {
            await tx.insert(masterBarangSource).values({
                id: randomUUID(), masterId: input.masterId, fileName: safeFileName(input.fileName), mimeType: input.mimeType || "application/octet-stream",
                fileSize: input.bytes.length, sha256, storagePath, sourceKind: input.sourceKind, extraction: input.extraction, createdBy: actorId, createdAt: now,
            });
            const updated = await tx.update(masterBarang).set({
                revision: nextRevision, revisionHash: generated.revisionHash, sourceItems: generated.sourceItems, codebook: generated.codebook,
                formRows: generated.formRows, qc: generated.qc, confirmationState: confirmations, status: "review", updatedAt: now,
            }).where(and(eq(masterBarang.id, input.masterId), eq(masterBarang.revision, current.revision))).returning({ id: masterBarang.id });
            if (!updated.length) throw new Error("Master berubah saat upload diproses; ulangi upload pada revisi terbaru.");
            await tx.insert(masterBarangAudit).values({ id: randomUUID(), masterId: input.masterId, actorId, action: "source.upload", detail: { fileName: input.fileName, sha256, extracted: input.extractedItems.length, revision: nextRevision }, createdAt: now });
        });
    } catch (error) {
        await unlink(storagePath).catch(() => undefined);
        throw error;
    }
    return getMasterDetail(input.masterId);
}

/**
 * Struktur kode principal ini dari barang Accurate (aktif dan nonaktif), semua master, dan isi Form Fix master ini. Kode tujuan di Mapping Principal ikut dianggap terpakai walaupun
 * barangnya sudah tidak ada di Accurate: pesanan berkode lama itu akan masuk ke barang baru bila nomornya dipakai lagi. `luar` = kode yang terpakai di luar master ini.
 */
async function strukturMaster(master: MasterRecord, form: FormFixRow[]) {
    const [accurate, lain, petaKode] = await pembanding(master);
    const semua = [...accurate, ...lain.flatMap((m) => asRows(m.rows).map((r) => ({ no: r.kodeBarangWin2, nama: r.namaWin })))], s = pelajariStruktur(semua, master.principleCode, form);
    const luar = new Set([...semua, ...petaKode].map((x) => x.no.trim().toUpperCase()));
    for (const no of luar) s.terpakai.add(no);
    return { s, luar };
}

/** Nama yang ejaannya sudah diganti di Kamus Kode, atau yang ditulis disingkat di form master ini, dikembalikan ke nama asalnya, supaya barangnya memakai baris kamus yang sama dan nomor ganda di dalamnya tetap ketahuan. */
function namaAsal({ codebook, principleCode }: MasterRecord, x: SourceItem): SourceItem {
    const utuh = (nama: string) => perjelas(nama, principleCode);
    const asal = (level: "klp" | "sub_klp" | "sub_klp2" | "aroma", nama = "", scope?: string) => {
        const ada = codebook.filter((e) => e.level === level && utuh(e.name) === utuh(nama) && (scope === undefined || codebookKey(level, e.scope, "") === codebookKey(level, scope, "")));
        return (ada.find((e) => e.name === nama) ?? ada.find((e) => e.code === x.kode?.[level]) ?? ada[0])?.sourceName ?? nama;
    };
    const klp = asal("klp", x.klp), subKlp = asal("sub_klp", x.subKlp, klp), subKlp2 = asal("sub_klp2", x.subKlp2, `${klp}|${subKlp}`);
    return { ...x, klp, subKlp, subKlp2, aroma: asal("aroma", x.aroma, `${klp}|${subKlp}|${subKlp2}`) };
}

const kunciNama = (x: { kodePcpl?: string; namaBarang: string }) => [x.kodePcpl, x.namaBarang].map((v) => String(v ?? "").replace(/"/g, "").replace(/\s+/g, " ").trim().toUpperCase()).join("|");
/** Barang baru dari kode principal, barcode, dan nama saja (owner 29 Des 2026). Hasilnya masuk Form Fix sebagai draf dan tetap harus dipastikan orang. `ai` = barang yang namanya dibagi SuPer AI. */
export async function uraiBarangBaru(masterId: string, masuk: readonly BarangMasuk[], pemakai: Pemakai, layanan?: Layanan) {
    const [row] = await db.select().from(masterBarang).where(eq(masterBarang.id, masterId)).limit(1);
    if (!row) throw new Error("Master Barang tidak ditemukan.");
    const current = toRecord(row), tolak = tolakNamaMirip(current.status, "upload"), ada = new Set(current.sourceItems.map(kunciNama));
    if (tolak) throw new Error(tolak);
    const baru = masuk.filter((x) => { const k = kunciNama(x); return !ada.has(k) && ada.add(k); });
    if (!baru.length) throw new Error("Semua barang ini sudah ada di master ini.");
    const { items, ai } = await uraikan((await strukturMaster(current, current.formRows)).s, baru, pemakai, current.awalan, layanan);
    const bytes = Buffer.from(JSON.stringify({ createdAt: new Date().toISOString(), items: baru }, null, 2), "utf8");
    const master = await appendSource({ masterId, fileName: `barang-baru-${Date.now()}.json`, mimeType: "application/json", bytes, sourceKind: "manual", extractedItems: items.map((x) => namaAsal(current, x)), extraction: { engine: "super_ai", rows: items.length, ai }, revision: current.revision }, pemakai.id);
    return { master, ditambah: items.length, ai, dilewati: masuk.length - baru.length };
}

/** Menyimpan hasil hitung ulang Form Fix; ditolak bila master sudah diubah orang lain sejak dibaca. */
async function simpanUlang(current: MasterRecord, generated: ReturnType<typeof generateMasterBarang>, awalan: string, actorId: string, action: string, detail: Record<string, unknown>) {
    const revision = current.revision + 1, now = new Date();
    await db.transaction(async (tx) => {
        const updated = await tx.update(masterBarang).set({ revision, revisionHash: generated.revisionHash, awalan, sourceItems: generated.sourceItems, codebook: generated.codebook, formRows: generated.formRows, qc: generated.qc,
            confirmationState: qcConfirmations(current.confirmationState, generated), status: "review", updatedAt: now }).where(and(eq(masterBarang.id, current.id), eq(masterBarang.revision, current.revision))).returning({ id: masterBarang.id });
        if (!updated.length) throw new Error("Master ini baru saja diubah orang lain. Muat ulang halaman, lalu ulangi.");
        await tx.insert(masterBarangAudit).values({ id: randomUUID(), masterId: current.id, actorId, action, detail: { ...detail, revision }, createdAt: now });
    });
    return getMasterDetail(current.id);
}

const BAGIAN_BARANG = { klp: "klp", subKlp: "sub_klp", subKlp2: "sub_klp2", aroma: "aroma", gramasi: "gramasi", kemasan: "kemasan", promo: "promo", isiCtn: null, ketTambahan: null, revisi: null } as const;
/** Awal catatan "perlu dipastikan" dari ./uraikan dan bagian yang menjawabnya. */
const TENTANG: readonly (readonly [string, readonly (keyof typeof BAGIAN_BARANG)[]])[] = [["Isi per karton", ["isiCtn"]], ["Kemasan", ["kemasan"]], ["Nama principal memuat angka", ["gramasi", "isiCtn"]], ["Singkatan", ["klp", "subKlp", "subKlp2", "aroma"]], ["", ["klp", "subKlp", "subKlp2"]]];
export type UbahBarang = Partial<Record<keyof typeof BAGIAN_BARANG, string>>;
/**
 * Mengubah pembagian satu barang, atau membuangnya (`ubah` null). `no` = nomor baris di Form Fix pada revisi yang dilihat pengguna. Kode bagian dari form
 * hanya berlaku untuk nama bagian yang tertulis di sana, jadi bagian yang diganti dihitung ulang kodenya.
 */
export async function updateItem(masterId: string, input: { revision: number; no: number; ubah: UbahBarang | null }, actorId: string) {
    const [row] = await db.select().from(masterBarang).where(eq(masterBarang.id, masterId)).limit(1);
    if (!row) throw new Error("Master Barang tidak ditemukan.");
    const current = toRecord(row), tolak = tolakNamaMirip(current.status, "barang"), item = current.sourceItems[input.no - 1];
    if (tolak) throw new Error(tolak);
    if (current.revision !== input.revision) throw new Error("Master ini baru saja diubah orang lain. Muat ulang halaman, lalu ulangi.");
    if (!item) throw new Error("Barang tidak ditemukan. Muat ulang halaman.");
    const baru: SourceItem = { ...item, ...(item.kode ? { kode: { ...item.kode } } : {}), dariNama: false, hasilForm: undefined, dibagi: undefined }, diganti: string[] = [], baris = current.formRows[input.no - 1];
    for (const [bagian, tingkat] of Object.entries(BAGIAN_BARANG) as [keyof typeof BAGIAN_BARANG, CodebookLevel | null][]) {
        const nilai = input.ubah?.[bagian];
        if (typeof nilai !== "string") continue;
        const rapi = nilai.replace(/\s+/g, " ").trim().toUpperCase().slice(0, 80);
        if (rapi === String(item[bagian] ?? "").toUpperCase()) continue;
        if (bagian === "isiCtn" && !/^[1-9]\d{0,5}$/.test(rapi)) throw new Error("Isi per karton harus angka lebih dari 0.");
        if (bagian === "revisi" && !/^[A-Z0-9]?$/.test(rapi)) throw new Error("Tanda revisi hanya satu huruf atau angka.");
        baru[bagian] = rapi; diganti.push(bagian);
        if (tingkat) delete baru.kode?.[tingkat];
    }
    if (input.ubah && !String(baru.klp ?? "").trim() && !String(baru.kelompokPcpl ?? "").trim()) throw new Error("Nama KLP wajib diisi.");
    // Barang yang kodenya dihitung dari Accurate dihitung lagi seluruhnya. Selama merek, jenis, dan variannya tetap, nomornya juga tetap: hanya kode barang ini sendiri yang boleh dipakai lagi.
    // Catatan "perlu dipastikan" hanya hilang untuk bagian yang memang diganti.
    let jadi = baru;
    if (input.ubah && item.pola && diganti.length) {
        const ganti = (...k: string[]) => k.some((x) => diganti.includes(x)), jalurTetap = !ganti("klp", "subKlp", "subKlp2"), namaTetap = jalurTetap && !ganti("aroma"), kode = baris.kodeBarangWin2;
        const perluPasti = item.perluPasti?.filter((x) => !ganti(...TENTANG.find(([awal]) => x.startsWith(awal))![1]));
        if (diganti.every((x) => x === "ketTambahan")) jadi = { ...baru, dariNama: item.dariNama, dibagi: item.dibagi, perluPasti };
        else {
            const { s, luar } = await strukturMaster(current, current.formRows.filter((r) => namaTetap || r.no !== input.no));
            const milikSendiri = !luar.has(kode) && !current.formRows.some((r) => r.no !== input.no && r.kodeBarangWin2 === kode);
            if (namaTetap && milikSendiri) s.terpakai.delete(kode);
            // Merek dan jenis yang tetap memakai nomornya yang sekarang, walaupun barang ini satu-satunya yang memakainya.
            const jalur = `${baris.kodeKlp}${baris.kodeSubKlp}${baris.kodeSubKlp2}`, utuh = (x: string) => perjelas(x, current.principleCode), label = { klp: utuh(baris.namaKlp), sub: utuh(baris.namaSubKlp), sub2: utuh(baris.namaSubKlp2) };
            if (jalurTetap && !s.jalur.has(jalur)) s.jalur.set(jalur, { kode: jalur, label, kata: Object.values(label).join(" ").split(/\s+/).filter(Boolean), varian: new Map(), isi: [] });
            // Nama yang tidak diganti dibaca dari Form Fix: di situ tulisannya sudah mengikuti Kamus Kode.
            const isi = (k: keyof typeof BAGIAN_BARANG) => String(baru[k] ?? ""), nama = (k: keyof typeof BAGIAN_BARANG, tertulis: string) => (ganti(k) ? isi(k) : tertulis);
            const bagian = { klp: nama("klp", baris.namaKlp), sub: nama("subKlp", baris.namaSubKlp), sub2: nama("subKlp2", baris.namaSubKlp2), varian: nama("aroma", baris.namaAroma), ukuran: isi("gramasi"), isi: isi("isiCtn"), kemasan: isi("kemasan"), promo: isi("promo"), revisi: isi("revisi") };
            // Kode singkat milik kelompoknya, jadi tetap selama kelompoknya tetap; yang disalin dari barang lain tidak ikut ke barang baru.
            const ekorNama = jalurTetap && milikSendiri ? item.ekorNama : undefined, asal = namaAsal(current, { ...baru, klp: bagian.klp, subKlp: bagian.sub, subKlp2: bagian.sub2, aroma: bagian.varian });
            jadi = jadikanBarang(s, { ...baru, ekorNama, perluPasti }, { ...bagian, beda: bedaNama(s, { kodePcpl: baru.kodePcpl ?? "", barcode: baru.ketTambahan ?? "", namaBarang: baru.namaBarang }, { ...bagian, klp: asal.klp ?? "", sub: asal.subKlp ?? "", sub2: asal.subKlp2 ?? "", varian: asal.aroma ?? "" }) }, current.awalan);
            jadi = namaAsal(current, jadi);
        }
    }
    const items = current.sourceItems.flatMap((x, i) => (i !== input.no - 1 ? [x] : input.ubah ? [jadi] : []));
    return simpanUlang(current, generateMasterBarang(current.principleName, current.principleCode, items, current.codebook, current.awalan, items.length), current.awalan, actorId, input.ubah ? "item.update" : "item.delete",
        { no: input.no, namaBarang: item.namaBarang, kode: current.formRows[input.no - 1]?.kodeBarangWin2, ...(input.ubah ? { diganti } : {}) });
}

export async function updateCodebook(masterId: string, codebook: CodebookEntry[], actorId: string, awalan?: string) {
    const [row] = await db.select().from(masterBarang).where(eq(masterBarang.id, masterId)).limit(1);
    if (!row) throw new Error("Master Barang tidak ditemukan.");
    const current = toRecord(row);
    // Gerbang yang sama dengan upload dan finalisasi: tanpa ini simpan kamus menulis status "review"
    // dan kedua gerbang itu (yang membaca status) ikut terbuka sebelum nama mirip dikonfirmasi.
    const tolak = tolakNamaMirip(current.status, "kamus");
    if (tolak) throw new Error(tolak);
    if (!Array.isArray(codebook) || codebook.some((entry) => !entry.key || !CODEBOOK_LEVELS.has(entry.level) || !String(entry.code ?? "").match(/^\d{0,4}$/))) {
        throw new Error("Format Kamus Kode tidak valid.");
    }
    const depan = awalan === undefined ? current.awalan : rapiAwalan(awalan), semula = new Map(current.codebook.map((entry) => [entry.key, entry]));
    const isi = codebook.map((entry) => {
        const name = String(entry.name || "").trim().toUpperCase(), code = String(entry.code ?? ""), lama = semula.get(entry.key);
        // Yang diubah orang tidak ditimpa kode dari form. Kode dari Accurate tetap ikut barangnya bila hanya ejaannya yang diganti: satu merek bisa punya dua nomor.
        // Kode yang diketik orang bukan lagi kode Accurate, jadi tetap diperiksa agar satu nomor tidak dipakai dua nama.
        const generated = Boolean(lama?.generated && lama.code === code && (lama.name === name || lama.ikutAccurate));
        return { ...entry, name, code, generated, ikutAccurate: generated ? lama?.ikutAccurate : undefined };
    });
    const generated = generateMasterBarang(current.principleName, current.principleCode, current.sourceItems, isi, depan, current.sourceItems.length);
    return simpanUlang(current, generated, depan, actorId, "codebook.update", { entries: generated.codebook.length, awalan: depan });
}

export async function confirmMasterOverride(masterId: string, kind: JenisKonfirmasi, actorId: string) {
    const banding = kind === "nama" ? await pembandingUntuk(masterId) : null;
    return db.transaction(async (tx) => {
        const [row] = await tx.select().from(masterBarang).where(eq(masterBarang.id, masterId)).limit(1).for("update");
        if (!row) throw new Error("Master Barang tidak ditemukan.");
        const current = toRecord(row);
        const bucket = (banding ? await denganAccurate(current, banding) : current).confirmationState[kind];
        if (!bucket) throw new Error("Tidak ada konfirmasi aktif untuk kondisi ini.");
        // Konfirmasi nama terikat pada isi temuannya (denganAccurate), jadi revisi lain dengan temuan yang sama tidak perlu diulang.
        if (kind !== "nama" && bucket.revisionHash !== current.revisionHash) throw new Error("Draft berubah; konfirmasi lama sudah tidak berlaku.");
        const next = { ...bucket, count: Math.min(3, bucket.count + 1), complete: bucket.count + 1 >= 3 };
        const state = { ...current.confirmationState, [kind]: next };
        const status = kind === "similarity" && next.complete ? "draft" : current.status;
        await tx.update(masterBarang).set({ confirmationState: state, status, updatedAt: new Date() }).where(eq(masterBarang.id, masterId));
        await tx.insert(masterBarangAudit).values({ id: randomUUID(), masterId, actorId, action: `confirm.${kind}`, detail: { step: next.count, complete: next.complete, revision: current.revision }, createdAt: new Date() });
        return { kind, count: next.count, required: 3, complete: next.complete, status };
    });
}

export async function finalizeMaster(masterId: string, actorId: string) {
    const banding = await pembandingUntuk(masterId);
    await db.transaction(async (tx) => {
        const [row] = await tx.select().from(masterBarang).where(eq(masterBarang.id, masterId)).limit(1).for("update");
        if (!row) throw new Error("Master Barang tidak ditemukan.");
        const current = await denganAccurate(toRecord(row), banding);
        const tolak = tolakNamaMirip(current.status, "finalisasi");
        if (tolak) throw new Error(tolak);
        if (!current.formRows.length) throw new Error("Form Fix masih kosong.");
        if (current.qc.errors > 0) throw new Error(`Masih ada ${current.qc.errors} kesalahan yang wajib diperbaiki. Lihat bagian Pemeriksaan.`);
        if (current.confirmationState.nama && !current.confirmationState.nama.complete) throw new Error(`Ada ${current.qc.perluPasti} temuan nama yang belum dipastikan. Lihat bagian Pemeriksaan.`);
        if (current.qc.over50 > 0 && (!current.confirmationState.len50?.complete || current.confirmationState.len50.revisionHash !== current.revisionHash)) {
            throw new Error(`Ada ${current.qc.over50} nama barang lebih dari ${NAMA_WIN_MAX} karakter yang belum disetujui 3 tahap.`);
        }
        if ((current.qc.gramasiNearDup ?? 0) > 0 && (!current.confirmationState.gramasi?.complete || current.confirmationState.gramasi.revisionHash !== current.revisionHash)) {
            throw new Error(`Ada ${current.qc.gramasiNearDup} pasangan gramasi mirip yang belum disetujui 3 tahap.`);
        }
        const now = new Date();
        await tx.update(masterBarang).set({ status: "ready", updatedAt: now }).where(eq(masterBarang.id, masterId));
        await tx.insert(masterBarangAudit).values({ id: randomUUID(), masterId, actorId, action: "master.finalize", detail: { revision: current.revision, items: current.formRows.length, len50Bulk: Boolean(current.confirmationState.len50?.complete) }, createdAt: now });
    });
    return getMasterDetail(masterId);
}

export function buildMasterWorkbook(detail: Pick<MasterRecord, "principleName" | "sourceItems" | "codebook" | "formRows" | "qc">): { buffer: Buffer; fileName: string } {
    const wb = XLSX.utils.book_new();
    const form = [
        FORM_FIX_COLUMNS.map((column) => column.label),
        ...detail.formRows.map((row) => FORM_FIX_COLUMNS.map((column) => row[column.key] ?? "")),
    ];
    const source = detail.sourceItems.map((item, index) => ({ NO: index + 1, "Kode Pcpl": item.kodePcpl ?? "", "Klp Brg Pcpl": item.kelompokPcpl ?? "", "Nama Barang Principle": item.namaBarang, "ISI/CTN": item.isiCtn ?? "", Gramasi: item.gramasi ?? "", Kemasan: item.kemasan ?? "", "Halaman Sumber": item.sourcePage ?? "", "Baris Sumber": item.sourceRow ?? "", Confidence: item.confidence ?? 1, Review: (item.reviewNotes ?? []).join("; ") }));
    const codebook = detail.codebook.map((entry) => ({ Level: entry.level, Scope: entry.scope, "Nama Sumber": entry.sourceName, Nama: entry.name, Kode: entry.code, Generated: entry.generated ? "YA" : "TIDAK" }));
    const qc = [
        { Severity: "SUMMARY", Code: "ERRORS", Row: "", Message: detail.qc.errors },
        { Severity: "SUMMARY", Code: "WARNINGS", Row: "", Message: detail.qc.warnings },
        { Severity: "SUMMARY", Code: "LEN50", Row: "", Message: detail.qc.over50 },
        ...detail.qc.issues.map((issue) => ({ Severity: issue.severity.toUpperCase(), Code: issue.code, Row: issue.row ?? "", Message: issue.message })),
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(form), "Form Fix");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(source), "Sumber PDF");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(codebook), "Kamus Kode");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(qc), "QC");
    for (const ws of Object.values(wb.Sheets)) {
        ws["!autofilter"] = { ref: ws["!ref"] || "A1:A1" };
        const range = XLSX.utils.decode_range(ws["!ref"] || "A1:A1");
        ws["!cols"] = Array.from({ length: range.e.c + 1 }, (_, column) => {
            let width = 12;
            for (let row = range.s.r; row <= Math.min(range.e.r, 200); row++) {
                const value = ws[XLSX.utils.encode_cell({ r: row, c: column })]?.v;
                width = Math.max(width, String(value ?? "").length + 2);
            }
            return { wch: Math.min(width, 50) };
        });
    }
    const buffer = Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true }));
    return { buffer, fileName: `MASTER BARANG ${detail.principleName.replace(/[^A-Z0-9]+/gi, " ").trim()}.xlsx` };
}

export async function exportMasterWorkbook(masterId: string): Promise<{ buffer: Buffer; fileName: string }> {
    const detail = await getMasterDetail(masterId);
    if (!detail) throw new Error("Master Barang tidak ditemukan.");
    return buildMasterWorkbook(detail);
}

export async function getSourceFile(masterId: string, sourceId: string) {
    const [row] = await db.select().from(masterBarangSource).where(and(eq(masterBarangSource.id, sourceId), eq(masterBarangSource.masterId, masterId))).limit(1);
    return row ?? null;
}
