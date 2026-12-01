/*
 * Tujuan: Faktur Heinz dari Ekspor invoice DOME ke Antrean Faktur — jalur yang sama dengan laporan principal Kino sesudah
 *   batch: cek ganda, cabang dari pelanggan, master satuan, sales aktif, lalu `antrekan`. Pengiriman tetap dari Antrean Faktur
 *   (tombol Kirim, sesi Accurate penekan); route ini TIDAK menulis ke Accurate.
 * Caller: layar Robot Heinz (bagian "Faktur ke Accurate").
 * Dependensi: lib/heinz-faktur, lib/order-branch, lib/accurate-units, lib/invoice-outbox-actions, lib/invoice-search, db, rbac.
 * Main Functions: GET (order.view) info pemetaan; POST (order.edit) multipart `jenis=peta` + Heinz.xlsx = simpan pemetaan,
 *   `jenis=ekspor` + zip = pratinjau, ditambah `antrekan=true` = tulis antrean.
 * Side Effects: menulis data/heinz/peta.json (pemetaan); `antrekan=true` menulis invoice_outbox + event dalam transaksi `antrekan`.
 *
 * Kunci antrean = HEINZ + nomor SO (sama dengan laporan principal): zip yang sama diunggah dua kali bentrok di primary key
 * invoice_outbox dan dilewati, bukan jadi faktur kedua. Faktur buatan tangan admin (impor Heinz.xlsx, keterangan = IN-…)
 * dikenali dari cache faktur Accurate; lihat batasnya di catatan `luarAntrean`.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { accurateEmployee, invoiceOutbox, salesInvoiceCache } from "@/db/schema";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { bacaEksporZip, bacaPetaXlsx, payloadHeinz, susunFakturHeinz, type PetaBerkas } from "@/lib/heinz-faktur";
import { accurateUnits } from "@/lib/accurate-units";
import { resolveOrderBranch } from "@/lib/order-branch";
import { antrekan, pencariPenekan } from "@/lib/invoice-outbox-actions";
import { fakturLuarAntrean, lolosRegex } from "@/lib/invoice-search";
import { nilaiPayload } from "@/lib/invoice-verify";
import type { InvoicePayload } from "@/lib/accurate-invoice-write";

export const runtime = "nodejs";

const DIR = path.join(/*turbopackIgnore: true*/ process.cwd(), "data", "heinz");
const BERKAS_PETA = path.join(DIR, "peta.json");
type PetaSimpan = PetaBerkas & { diperbarui: string; oleh: string; berkas: string };

async function bacaPeta(): Promise<PetaSimpan | null> {
    return JSON.parse(await readFile(BERKAS_PETA, "utf8").catch(() => "null"));
}
const infoPeta = (peta: PetaSimpan | null) => peta && {
    barang: peta.satuan.length, pelanggan: peta.pelanggan.length, sales: peta.sales.length,
    diperbarui: peta.diperbarui, oleh: peta.oleh, berkas: peta.berkas,
};

async function gateOf(request: Request, perlu: "order.view" | "order.edit") {
    const gate = await resolveRequestPermissions(request);
    if (gate.response) return { response: gate.response };
    if (!gate.perms?.has(perlu)) return { response: NextResponse.json({ ok: false, error: "Hanya petugas faktur yang boleh menyiapkan faktur Heinz" }, { status: 403 }) };
    return { gate };
}

export async function GET(request: NextRequest) {
    const cek = await gateOf(request, "order.view");
    if (cek.response) return cek.response;
    return NextResponse.json({ ok: true, peta: infoPeta(await bacaPeta()) });
}

export async function POST(request: NextRequest) {
    const cek = await gateOf(request, "order.edit");
    if (cek.response) return cek.response;
    const { gate } = cek;
    const oleh = String(gate.session?.user?.name || gate.session?.user?.email || "");
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) return NextResponse.json({ ok: false, error: "Pilih berkasnya dulu" }, { status: 400 });
    if (file.size > 20 * 1024 * 1024) return NextResponse.json({ ok: false, error: "Berkas maksimal 20 MB" }, { status: 413 });
    const bytes = new Uint8Array(await file.arrayBuffer());

    if (form?.get("jenis") === "peta") {
        let isi: PetaBerkas;
        try {
            isi = bacaPetaXlsx(bytes);
        } catch (error) {
            return NextResponse.json({ ok: false, error: `Heinz.xlsx tidak terbaca: ${error instanceof Error ? error.message : "bentuk tidak dikenal"}` }, { status: 422 });
        }
        const simpan: PetaSimpan = { ...isi, diperbarui: new Date().toISOString(), oleh, berkas: file.name };
        await mkdir(DIR, { recursive: true });
        // Tulis-lalu-ganti: pemetaan setengah tertulis tidak pernah terbaca oleh pratinjau yang berjalan bersamaan.
        await writeFile(`${BERKAS_PETA}.tmp`, JSON.stringify(simpan));
        await rename(`${BERKAS_PETA}.tmp`, BERKAS_PETA);
        return NextResponse.json({ ok: true, peta: infoPeta(simpan) });
    }
    if (form?.get("jenis") !== "ekspor") return NextResponse.json({ ok: false, error: "Jenis unggahan tidak dikenal" }, { status: 400 });

    const peta = await bacaPeta();
    if (!peta) return NextResponse.json({ ok: false, error: "Pemetaan Heinz belum dimuat; unggah Heinz.xlsx dulu" }, { status: 409 });
    let ekspor;
    try {
        ekspor = bacaEksporZip(bytes);
    } catch (error) {
        return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "Zip tidak terbaca" }, { status: 422 });
    }
    const { calon, ditahan, unmappedProducts } = susunFakturHeinz(ekspor, peta);
    const blocked = ditahan.map((d) => ({ soNo: d.soNo, invoiceNo: d.invoiceNo, reason: d.reason }));

    const existing = calon.length
        ? await db.select({ orderId: invoiceOutbox.orderId, state: invoiceOutbox.state }).from(invoiceOutbox)
            .where(inArray(invoiceOutbox.orderId, calon.map((c) => c.key)))
        : [];
    const already = new Map(existing.map((row) => [row.orderId, row.state]));

    // Faktur buatan tangan admin (impor Heinz.xlsx) tidak membawa charField1; dikenali dari nomor IN di keterangan (atau nomor SO)
    // pada faktur pelanggan yang sama. ponytail: sama dengan jalur laporan principal — dibaca dari cache sales_invoice; keterangan
    // hanya ada pada baris cache dari webhook (detail.do). Penjaga kedua: invoice yang sudah diekspor robot tidak ikut ekspor admin
    // berikutnya (Dome menandainya), kecuali admin mencentang "Termasuk dokumen-dokumen yang di-ekspor sebelumnya".
    const baru = calon.filter((c) => !already.has(c.key));
    const luarAntrean = new Map<string, string[]>();
    if (baru.length) {
        const tgl = sql`substr(${salesInvoiceCache.transDate}, 7, 4) || substr(${salesInvoiceCache.transDate}, 4, 2) || substr(${salesInvoiceCache.transDate}, 1, 2)`;
        const faktur = await db.select({ number: salesInvoiceCache.number, customerNo: salesInvoiceCache.customerNo, raw: salesInvoiceCache.rawData })
            .from(salesInvoiceCache).where(and(
                inArray(salesInvoiceCache.customerNo, [...new Set(baru.map((c) => c.customerNo))]),
                sql`${tgl} >= ${baru.map((c) => c.orderDate.replace(/-/g, "")).sort()[0]}`,
                sql`${salesInvoiceCache.rawData}::text ~ ${baru.flatMap((c) => [lolosRegex(c.invoiceNo), lolosRegex(c.soNo)]).join("|")}`,
            ));
        for (const c of baru) {
            const nomor = faktur.filter((row) => row.customerNo === c.customerNo
                && (fakturLuarAntrean(row.raw, c.invoiceNo, c.key) || fakturLuarAntrean(row.raw, c.soNo, c.key))).map((row) => row.number || "(tanpa nomor)");
            if (nomor.length) luarAntrean.set(c.key, nomor);
        }
    }

    const master = await accurateUnits();
    if (!master.units) return NextResponse.json({ ok: false, error: master.error }, { status: 503 });
    // Sales aktif saja (sama dengan jalur laporan principal): nomor pegawai = kode Mapping Sales (M-xxx).
    const pegawai = new Map((await db.select({ number: accurateEmployee.number, id: accurateEmployee.id }).from(accurateEmployee)
        .where(and(inArray(accurateEmployee.number, [...new Set(calon.map((c) => c.salesman))].concat("")),
            eq(accurateEmployee.salesman, true), eq(accurateEmployee.suspended, false)))).map((row) => [row.number, row.id]));

    type Siap = { key: string; soNo: string; invoiceNo: string; customerNo: string; outlet: string; orderDate: string; branch: string;
        salesman: string; salesmanId: number; lineCount: number; netDome: number; total: number; payload: InvoicePayload };
    const ready: Siap[] = [];
    for (const c of calon) {
        const tahan = (reason: string) => blocked.push({ soNo: c.soNo, invoiceNo: c.invoiceNo, reason });
        const state = already.get(c.key);
        if (state) { tahan(`sudah ada di antrean faktur (status ${state})`); continue; }
        const luar = luarAntrean.get(c.key);
        if (luar) { tahan(`sudah difakturkan di Accurate di luar antrean: ${luar.join(", ")}. Mengantrekannya = faktur kembar`); continue; }
        const resolved = await resolveOrderBranch(c.customerNo);
        if (!resolved.branch) { tahan(resolved.error); continue; }
        try {
            const payload = payloadHeinz(c, { unitIds: master.units, branchId: resolved.branch.branchId,
                typeAutoNumber: resolved.branch.autoNumberId, masterSalesmanId: pegawai.get(c.salesman) });
            ready.push({ key: c.key, soNo: c.soNo, invoiceNo: c.invoiceNo, customerNo: c.customerNo, outlet: c.outlet, orderDate: c.orderDate,
                branch: resolved.branch.branchName, salesman: c.salesman, salesmanId: payload.masterSalesmanId ?? 0,
                lineCount: c.lines.length, netDome: c.netDome, total: nilaiPayload(payload).total, payload });
        } catch (error) {
            tahan(error instanceof Error ? error.message : "payload faktur gagal dibuat");
        }
    }

    if (form?.get("antrekan") !== "true") {
        return NextResponse.json({ ok: true, dry_run: true, berkas: file.name, ready, skipped: blocked, unmappedProducts });
    }
    if (!ready.length) return NextResponse.json({ ok: false, error: "Tidak ada faktur yang bisa diantrekan", skipped: blocked }, { status: 422 });
    const pencari = await pencariPenekan(db, String(gate.session?.user?.id ?? ""));
    const hasil = await antrekan(db, {
        entries: ready.map((r) => ({ orderId: r.key, customerNo: r.customerNo, orderDate: r.orderDate, payload: r.payload })),
        actor: String(gate.session?.user?.email ?? gate.session?.user?.id ?? ""), targetDb: pencari.targetDb, cari: pencari.cari,
        detail: { sumber: "heinz-dome", berkas: file.name },
    });
    const soOf = new Map(ready.map((r) => [r.key, r]));
    blocked.push(...hasil.blocked.map((b) => ({ soNo: soOf.get(b.orderId)?.soNo ?? b.orderId, invoiceNo: soOf.get(b.orderId)?.invoiceNo ?? "", reason: b.reason })));
    return NextResponse.json({ ok: true, queued: hasil.queued.length, keys: hasil.queued, alreadyPosted: hasil.posted, skipped: blocked });
}
