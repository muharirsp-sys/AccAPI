/*
 * Tujuan: Daftar faktur penjualan dari cache DB (sales_invoice) untuk halaman /faktur.
 * Caller: app/(dashboard)/faktur/page.tsx (gate RBAC sales_history.view).
 * Dependensi: db/schema (salesInvoiceCache), lib/rbac/resolve.
 * Side Effects: DB read-only.
 */
import { NextRequest, NextResponse } from "next/server";
import { and, desc, gte, ilike, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { salesInvoiceCache } from "@/db/schema";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { fakturDalamRentang } from "@/lib/tgl-faktur";

export const runtime = "nodejs";

const PAGE_SIZE = 50;
/** Jendela hari terakhir yang dicoba berurutan sebelum kueri penuh (lihat GET). */
const JENDELA_HARI = [7, 60] as const;

export async function GET(request: NextRequest) {
    const gate = await requirePermissionH("sales_history.view");
    if (gate.response) return gate.response;

    try {
        const { searchParams } = new URL(request.url);
        const q = (searchParams.get("q") || "").trim().slice(0, 100);
        // Default INV saja: RJN/retur ikut masuk lewat kanal webhook yang sama (terbukti live
        // 2026-08-19), dan biasanya bukan yang dicari. ?all=1 untuk melihat semuanya.
        const showAll = searchParams.get("all") === "1";
        const page = Math.max(1, Number(searchParams.get("page")) || 1);

        const filters: SQL[] = [];
        if (!showAll) filters.push(ilike(salesInvoiceCache.number, "%INV%"));
        if (q) {
            filters.push(
                or(ilike(salesInvoiceCache.number, `%${q}%`), ilike(salesInvoiceCache.customerName, `%${q}%`)) as SQL,
            );
        }

        // ponytail: ambil PAGE_SIZE+1 buat tahu "ada halaman berikutnya" — tanpa COUNT(*) yang
        // harus memindai 179k baris tiap ketikan. Ganti ke count kalau nanti butuh nomor halaman.
        // Urut WAKTU FAKTUR DIBUAT menurun, sejajar tabel Accurate. Tiga catatan:
        //  - `id` bukan urutan waktu (terbukti live: FRMT00243 ber-id lebih tinggi dari FRMT00248).
        //  - `last_update_at` juga salah untuk ini: nilainya ikut berubah saat faktur DILUNASI,
        //    sehingga faktur lama naik ke puncak (terbukti: MS00336 bertanggal 05/08 di atas).
        //  - `created_at` hanya terisi lewat webhook (list.do tidak mengirim createDate), jadi
        //    faktur lama jatuh ke fallback tanggal transaksi.
        const urutan = sql`coalesce(${salesInvoiceCache.createdAt}, to_timestamp(${salesInvoiceCache.transDate}, 'DD/MM/YYYY'))`;
        const ambil = (jendela?: SQL) => db
            .select({
                id: salesInvoiceCache.id,
                number: salesInvoiceCache.number,
                transDate: salesInvoiceCache.transDate,
                customerNo: salesInvoiceCache.customerNo,
                customerName: salesInvoiceCache.customerName,
                totalAmount: salesInvoiceCache.totalAmount,
                outstanding: salesInvoiceCache.outstanding,
                status: salesInvoiceCache.status,
                dueDate: salesInvoiceCache.dueDate,
                age: salesInvoiceCache.age,
                lastUpdateAt: salesInvoiceCache.lastUpdateAt,
                createdAt: salesInvoiceCache.createdAt,
            })
            .from(salesInvoiceCache)
            .where(and(...filters, jendela) ?? sql`true`)
            .orderBy(sql`${urutan} DESC NULLS LAST`, desc(salesInvoiceCache.id))
            .limit(PAGE_SIZE + 1)
            .offset((page - 1) * PAGE_SIZE);

        // Kunci urut itu tidak berindeks, jadi tanpa batas kuerinya memindai dan mengurutkan SELURUH faktur (302 rb) tiap halaman dibuka.
        // Jendela hari terakhir memakai dua indeks yang ada (created_at, trans_date). Jendela = PERSIS faktur berkunci urut >= batas, dan
        // semuanya berada di atas faktur di luar jendela, jadi bila jendela memuat satu halaman penuh (+1) hasilnya sama dengan kueri
        // penuh. Belum penuh (halaman jauh / pencarian faktur lama) -> jendela berikutnya, terakhir tanpa jendela.
        // Terukur di produksi 19 Des 2026, halaman 1: 330 ms -> 23 ms (7 hari), 56 ms (60 hari).
        let rows: Awaited<ReturnType<typeof ambil>> = [];
        for (const hari of [...JENDELA_HARI, null]) {
            if (hari === null) { rows = await ambil(); break; }
            const batas = new Date(Date.now() - hari * 86_400_000);
            // Daftar tanggal mulai SEHARI sebelum batas: to_timestamp memakai zona sesi, daftar memakai tanggal UTC.
            const sejak = new Date(batas.getTime() - 86_400_000).toISOString().slice(0, 10);
            rows = await ambil(and(sql`${urutan} >= ${batas.toISOString()}::timestamptz`,
                or(gte(salesInvoiceCache.createdAt, batas), fakturDalamRentang(sejak)))!);
            if (rows.length > PAGE_SIZE) break;
        }

        const hasMore = rows.length > PAGE_SIZE;
        // Kolom ini diisi sinkron dari list.do dengan zona WIB, padahal Accurate menulisnya WITA (lib/accurate-invoice, ZONA_DIUBAH_DOKUMEN), jadi satu jam terlalu maju.
        // Dibetulkan saat dikirim: mengganti isinya di sinkron akan menulis ulang seluruh faktur sekaligus.
        const kirim = rows.slice(0, PAGE_SIZE).map((r) => ({ ...r, lastUpdateAt: r.lastUpdateAt && new Date(r.lastUpdateAt.getTime() - 3_600_000) }));
        return NextResponse.json({ ok: true, page, pageSize: PAGE_SIZE, hasMore, rows: kirim });
    } catch (error) {
        console.error("[FAKTUR LIST ERROR]", error);
        return NextResponse.json({ ok: false, error: "Gagal memuat daftar faktur." }, { status: 500 });
    }
}
