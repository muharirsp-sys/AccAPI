/*
 * Tujuan: API tunggal Master Barang untuk list/detail, create, upload/extract, barang baru dari nama (SuPer AI membagi, kode dihitung sistem), ubah atau buang satu barang, Kamus Kode, konfirmasi 3 tahap, adaptasi legacy, finalisasi, dan export.
 * Caller: app/(dashboard)/master-barang/page.tsx dan script/operator migrasi.
 * Dependensi: RBAC resolve, service/legacy Master Barang, lib/super-ai/akun (peran untuk catatan pemakaian AI), bacaFormFix (Form Master Barang dibaca langsung), FastAPI /master-barang/extract untuk berkas lain (batas 280 dtk), filesystem runtime.
 * Main Functions: GET dan POST.
 * Side Effects: DB read/write, file read/write, HTTP call ke FastAPI, dan download XLSX/source.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/rbac/resolve";
import { adaptLegacyDirectory, bacaFormFix } from "@/lib/master-barang/legacy";
import {
    appendSource,
    confirmMasterOverride,
    createMaster,
    exportMasterWorkbook,
    finalizeMaster,
    getMasterDetail,
    getSourceFile,
    listMasters,
    ringkasMaster,
    updateCodebook,
    updateItem,
    uraiBarangBaru,
    type JenisKonfirmasi,
    type UbahBarang,
} from "@/lib/master-barang/service";
import type { CodebookEntry, SourceItem } from "@/lib/master-barang/engine";
import { MAKS_BARANG, type BarangMasuk } from "@/lib/master-barang/uraikan";
import { rapiBarcode } from "@/lib/pusat-barang/aturan";
import { peranAkun } from "@/lib/super-ai/akun";
import { GalatPrincipal, jawabGalat } from "@/lib/principal/tulis";

export const runtime = "nodejs";
export const maxDuration = 300;

function fastapiBase(): string {
    return process.env.NEXT_PUBLIC_FASTAPI_BASE_URL || "http://localhost:8000";
}

function errorResponse(error: unknown, status = 400) {
    // S7-2b: galat principal resmi berkode (PRINCIPAL_TIDAK_DIKENAL / PRINCIPAL_NONAKTIF / KODE_MB_TIDAK_COCOK) + detailnya.
    if (error instanceof GalatPrincipal) return jawabGalat(error, "MASTER BARANG");
    const message = error instanceof Error ? error.message : String(error);
    console.error("[MASTER BARANG]", error);
    return NextResponse.json({ ok: false, error: message }, { status });
}

/** Barang dari berkas selain Form Master Barang yang sudah ada tidak ditambah lagi; jumlahnya disebut supaya tidak dikira hilang. */
function takDitambah(sebelum: number, dibaca: number, master: Awaited<ReturnType<typeof getMasterDetail>>) {
    const n = sebelum + dibaca - (master?.sourceItems.length ?? 0);
    return n > 0 ? `${n} barang tidak ditambahkan karena kode dan isinya, atau nama dan isinya, sama dengan barang yang sudah ada.` : undefined;
}

/** Tiga isian per barang; kesalahannya menyebut nomor baris supaya mudah dicari pada tempelan dari Excel. */
function bacaBarangBaru(isi: unknown): BarangMasuk[] {
    const teks = (v: unknown, maks: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, maks);
    const masuk = (Array.isArray(isi) ? isi as Record<string, unknown>[] : []).map((x) => ({ kodePcpl: teks(x?.kodePcpl, 40), barcode: teks(x?.barcode, 40), namaBarang: teks(x?.namaBarang, 160) }));
    if (!masuk.length) throw new Error("Isi minimal satu nama barang.");
    if (masuk.length > MAKS_BARANG) throw new Error(`Paling banyak ${MAKS_BARANG} barang sekali tambah. Sekarang ${masuk.length}.`);
    masuk.forEach((x, i) => {
        if (!/[A-Z]{2}/i.test(x.namaBarang)) throw new Error(`Nama barang baris ${i + 1} masih kosong atau tidak terbaca.`);
        if (x.barcode && !(/^[\d\s]+$/.test(x.barcode) && rapiBarcode(x.barcode))) throw new Error(`Barcode baris ${i + 1} harus 8 sampai 14 angka.`);
    });
    return masuk.map((x) => ({ ...x, barcode: rapiBarcode(x.barcode) }));
}

export async function GET(request: NextRequest) {
    const gate = await requirePermission(request, "master_barang.view");
    if (gate.response) return gate.response;
    const { searchParams } = request.nextUrl;
    const id = (searchParams.get("id") || "").trim();
    try {
        if (searchParams.get("export") && id) {
            if (!gate.perms?.has("master_barang.export")) return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
            const output = await exportMasterWorkbook(id);
            return new NextResponse(new Uint8Array(output.buffer), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${output.fileName.replace(/"/g, "")}"`, "Cache-Control": "private, no-store" } });
        }
        const sourceId = (searchParams.get("sourceId") || "").trim();
        if (sourceId && id) {
            const source = await getSourceFile(id, sourceId);
            if (!source) return NextResponse.json({ ok: false, error: "Sumber tidak ditemukan." }, { status: 404 });
            const root = path.resolve(process.env.MASTER_BARANG_STORAGE_DIR || path.join(/*turbopackIgnore: true*/ process.cwd(), "runtime", "master-barang"));
            const stored = path.resolve(/*turbopackIgnore: true*/ source.storagePath);
            if (!stored.startsWith(`${root}${path.sep}`)) return NextResponse.json({ ok: false, error: "Berkas sumber ini tidak bisa dibuka." }, { status: 400 });
            return new NextResponse(new Uint8Array(await readFile(/*turbopackIgnore: true*/ stored)), { headers: { "Content-Type": source.mimeType, "Content-Disposition": `attachment; filename="${source.fileName.replace(/"/g, "")}"`, "Cache-Control": "private, no-store" } });
        }
        if (id) {
            const detail = await getMasterDetail(id);
            return detail ? NextResponse.json({ ok: true, master: detail }) : NextResponse.json({ ok: false, error: "Master Barang tidak ditemukan." }, { status: 404 });
        }
        return NextResponse.json({ ok: true, masters: await listMasters() });
    } catch (error) {
        return errorResponse(error, 500);
    }
}

export async function POST(request: NextRequest) {
    const contentType = request.headers.get("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
        const gate = await requirePermission(request, "master_barang.upload");
        if (gate.response) return gate.response;
        try {
            const form = await request.formData();
            const masterId = String(form.get("masterId") || "").trim();
            const file = form.get("file");
            if (!masterId || !(file instanceof File)) return NextResponse.json({ ok: false, error: "Pilih master dan berkasnya dulu." }, { status: 400 });
            // Form Master Barang sudah berisi kode dan pembagiannya: dibaca apa adanya, bukan ditebak ulang.
            if (/\.xlsx?$/i.test(file.name)) {
                const master = await ringkasMaster(masterId), bytes = Buffer.from(await file.arrayBuffer()), form = master ? bacaFormFix(bytes, master.principleCode) : null;
                if (master && form) {
                    const lain = Object.entries(form.lain).map(([kode, n]) => `${n} baris berkode ${kode}`).join(", ");
                    if (!form.items.length) throw new Error(lain ? `Form ini tidak berisi barang berkode principal ${master.principleCode}. Isinya ${lain}.` : "Form ini belum berisi barang.");
                    const detail = await appendSource({ masterId, fileName: file.name, mimeType: file.type || "application/octet-stream", bytes, sourceKind: "form", extractedItems: form.items, extraction: { engine: "form", sheetName: form.sheetName, headerRow: form.headerRow, lain: form.lain } }, gate.session!.user.id);
                    const diganti = master.jumlah + form.items.length - (detail?.sourceItems.length ?? 0);
                    return NextResponse.json({ ok: true, master: detail, extracted: form.items.length, catatan: [form.kembar ? `${form.kembar} baris kembar dihitung satu kali.` : "", diganti > 0 ? `${diganti} barang yang sudah ada memakai isian dari form ini.` : "", lain ? `Dilewati karena milik principal lain: ${lain}.` : ""].filter(Boolean).join(" ") || undefined });
                }
            }
            const sebelum = (await ringkasMaster(masterId))?.jumlah ?? 0, forwarded = new FormData();
            forwarded.append("file", file, file.name || "source");
            const response = await fetch(`${fastapiBase()}/master-barang/extract`, {
                method: "POST", body: forwarded,
                headers: { cookie: request.headers.get("cookie") || "" },
                signal: AbortSignal.timeout(280_000), // membaca PDF/foto wajarnya bermenit-menit; sedikit di bawah maxDuration
            });
            const extracted = await response.json() as { ok?: boolean; error?: string; detail?: string; items?: SourceItem[]; extraction?: Record<string, unknown>; sourceKind?: string };
            if (!response.ok || !extracted.ok) return NextResponse.json({ ok: false, error: extracted.error || "Berkas gagal dibaca. Coba lagi.", detail: extracted.detail || null }, { status: response.status >= 400 && response.status < 500 ? response.status : 502 });
            const bytes = Buffer.from(await file.arrayBuffer());
            const detail = await appendSource({ masterId, fileName: file.name, mimeType: file.type || "application/octet-stream", bytes, sourceKind: extracted.sourceKind || "upload", extractedItems: Array.isArray(extracted.items) ? extracted.items : [], extraction: extracted.extraction || {} }, gate.session!.user.id);
            return NextResponse.json({ ok: true, master: detail, extracted: extracted.items?.length || 0, catatan: takDitambah(sebelum, extracted.items?.length ?? 0, detail) });
        } catch (error) {
            if ((error as Error)?.name === "TimeoutError") {
                return NextResponse.json({ ok: false, error: "Berkas belum selesai dibaca setelah hampir 5 menit, jadi dihentikan. Belum ada yang tersimpan. Coba lagi, atau pecah berkasnya menjadi lebih kecil." }, { status: 504 });
            }
            return errorResponse(error);
        }
    }

    let body: Record<string, unknown>;
    try {
        body = await request.json();
    } catch {
        return NextResponse.json({ ok: false, error: "Isian tidak terbaca. Muat ulang halaman lalu coba lagi." }, { status: 400 });
    }
    const action = String(body.action || "");
    const permission = action === "create" || action === "confirm_similarity" ? "master_barang.create"
        : action === "adapt_legacy" ? "master_barang.manage"
            : action === "update_codebook" || action === "update_item" ? "master_barang.edit"
                : action === "manual_items" ? "master_barang.upload"
                    : "master_barang.generate";
    const gate = await requirePermission(request, permission);
    if (gate.response) return gate.response;
    const actorId = gate.session!.user.id;
    try {
        if (action === "create") {
            const master = await createMaster({ principleName: String(body.principleName || ""), principleCode: String(body.principleCode || "") || undefined, awalan: String(body.awalan ?? "") }, actorId);
            return NextResponse.json({ ok: true, master });
        }
        const masterId = String(body.masterId || "").trim();
        if (action === "manual_items") {
            const masuk = bacaBarangBaru(body.items);
            if (!masterId) throw new Error("Pilih masternya dulu.");
            const user = gate.session!.user;
            return NextResponse.json({ ok: true, ...await uraiBarangBaru(masterId, masuk, { id: user.id, peran: await peranAkun(user) }) });
        }
        if (action === "update_codebook") {
            const codebook = Array.isArray(body.codebook) ? body.codebook as CodebookEntry[] : [];
            return NextResponse.json({ ok: true, master: await updateCodebook(masterId, codebook, actorId, typeof body.awalan === "string" ? body.awalan : undefined) });
        }
        if (action === "update_item") {
            const ubah = body.ubah && typeof body.ubah === "object" && !Array.isArray(body.ubah) ? body.ubah as UbahBarang : null;
            if (!ubah && body.buang !== true) throw new Error("Isian barang tidak terbaca. Muat ulang halaman.");
            return NextResponse.json({ ok: true, master: await updateItem(masterId, { revision: Number(body.revision), no: Number(body.no), ubah }, actorId) });
        }
        const kind = ({ confirm_similarity: "similarity", confirm_len50: "len50", confirm_gramasi: "gramasi", confirm_nama: "nama" } as Record<string, JenisKonfirmasi>)[action];
        if (kind) {
            return NextResponse.json({ ok: true, confirmation: await confirmMasterOverride(masterId, kind, actorId) });
        }
        if (action === "finalize") return NextResponse.json({ ok: true, master: await finalizeMaster(masterId, actorId) });
        if (action === "adapt_legacy") {
            const directory = path.join(/*turbopackIgnore: true*/ process.cwd(), "master_barang_principle");
            return NextResponse.json({ ok: true, report: await adaptLegacyDirectory(directory, actorId) });
        }
        return NextResponse.json({ ok: false, error: "Tindakan tidak dikenal. Muat ulang halaman." }, { status: 400 });
    } catch (error) {
        return errorResponse(error);
    }
}
