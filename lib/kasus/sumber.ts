/*
 * Tujuan: Pembaca bahan kasus antarbagian dari Postgres, satu fungsi per pemeriksaan, lalu dikelompokkan per sebab (./kelompok).
 * Caller: lib/kasus/db.ts (sapu). Dependensi: lib/form-kontrol/db (status toko dan karyawan), lib/kasir/hari + rekonsiliasi (faktur -> Sales),
 *   lib/pemulihan/db (gangguan resmi), lib/idempotency-resolve, db/schema. Main Functions: SUMBER. Side Effects: tidak ada; hanya SELECT, tidak memanggil Accurate.
 */
import { and, eq, inArray, like, notInArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { branch, idempotencyLog, invoiceOutbox, jksMaster, keluhan, principalMapping, salesInvoiceCache } from "@/db/schema";
import { pelangganCabang, statusKaryawanSales } from "@/lib/form-kontrol/db";
import { isKodeNoo } from "@/lib/form-kontrol/noo-aturan";
import { bolehDiselesaikan } from "@/lib/idempotency-resolve";
import { muatPetaOrang } from "@/lib/kasir/hari";
import { orangDariSalesmanId } from "@/lib/kasir/rekonsiliasi";
import { masalahKeluhan, TERBUKA } from "@/lib/keluhan/aturan";
import { SELISIH, selisihTerbuka } from "@/lib/pembelian/aturan";
import { lpbPesanan, muatSemua } from "@/lib/pembelian/db";
import { insidenPeriode } from "@/lib/pemulihan/db";
import { invoiceKey } from "@/lib/principal-invoice";
import type { Jenis, Masalah } from "./aturan";
import { kelompokFaktur, kelompokKasir, kelompokOrder, kelompokPelunasan, kelompokRute, kelompokTanpaFaktur, orderBelumBerfaktur, type BarisTahan, type OrderKunjungan, type PetaKode } from "./kelompok";

/** `terjangkau` false = dokumen itu belum bisa dipastikan (di luar jendela, sedang dikirim ulang, masih ditunggu), jadi tidak dianggap beres; tanpa itu semua dokumen dinilai. */
export type Bacaan = { masalah: Masalah[]; terjangkau?: (ref: string) => boolean };
const UNGGAHAN_HARI = 30, ORDER_HARI = 7, ORDER_HARI_MAKS = 120;
const mundur = (tanggal: string, n: number) => new Date(Date.parse(tanggal) - n * 86_400_000).toISOString().slice(0, 10);

/** Dokumen yang masih bermasalah di kasus terbuka jenis ini: tetap dinilai walau sudah lewat jendela waktunya. */
const masihTerbuka = (jenis: Jenis) => sql`SELECT d.ref FROM kasus_dokumen d JOIN kasus k ON k.id = d.kasus_id WHERE k.jenis = ${jenis} AND k.status <> 'selesai' AND d.status = 'bermasalah'`;

/** Master yang kosong berarti sinkronnya rusak, bukan semua kode hilang dari Accurate. */
async function masterTerisi(): Promise<void> {
    const { rows: [r] } = await db.execute(sql`SELECT EXISTS (SELECT 1 FROM item) AND EXISTS (SELECT 1 FROM customer) AND EXISTS (SELECT 1 FROM accurate_employee) AS ok`);
    if (!r.ok) throw new Error("Salinan master Accurate kosong; sinkronkan master dulu.");
}

/** SO yang barisnya ditahan validasi dan belum masuk antrean faktur; yang dinilai hanya unggahan tervalidasi terbaru untuk SO itu. */
async function orderDitahan(): Promise<Bacaan> {
    const { rows } = await db.execute(sql`
        WITH baris AS (SELECT l.*, b.principal, b.file_name, b.uploaded_at, regexp_replace(upper(btrim(b.principal)), '\\s+', '-', 'g') || ':' || btrim(l.so_no) AS kunci
            FROM principal_order_line l JOIN principal_order_batch b ON b.id = l.batch_id WHERE b.validated_at IS NOT NULL),
        dekat AS (SELECT * FROM baris WHERE uploaded_at > now() - make_interval(days => ${UNGGAHAN_HARI}) OR kunci IN (${masihTerbuka("order_ditahan")})),
        akhir AS (SELECT DISTINCT ON (kunci) kunci, batch_id FROM dekat ORDER BY kunci, uploaded_at DESC, batch_id DESC)
        SELECT d.batch_id AS "batchId", d.file_name AS berkas, d.principal, d.kunci AS "kunciSo", d.so_no AS "soNo", d.customer_code AS "customerCode", d.customer_name AS "customerName",
            d.customer_no AS "customerNo", d.salesman_code AS "salesmanCode", d.product_code AS "productCode", d.product_name AS "productName", d.item_code AS "itemCode", d.unit, d.findings
        FROM dekat d JOIN akhir a USING (kunci, batch_id)
        WHERE d.status = 'review' AND upper(d.so_status) NOT LIKE 'CANCEL%' AND NOT EXISTS (SELECT 1 FROM invoice_outbox o WHERE o.order_id = d.kunci)
        ORDER BY d.uploaded_at, d.batch_id, d.row_number`);
    const baris = rows as unknown as BarisTahan[];
    if (!baris.length) return { masalah: [] };
    await masterTerisi();
    const nilai = (x: readonly (string | null)[]) => sql`${sql.param([...new Set(x.filter(Boolean))])}::text[]`;
    const [petaan, master] = await Promise.all([
        db.select({ principal: principalMapping.principal, kind: principalMapping.kind, kode: principalMapping.sourceCode }).from(principalMapping).where(inArray(principalMapping.principal, [...new Set(baris.map((b) => b.principal))])),
        db.execute(sql`SELECT 'b' AS j, no AS kode FROM item WHERE no = ANY(${nilai(baris.map((b) => b.itemCode))}) UNION ALL SELECT 'p', "customerNo" FROM customer WHERE "customerNo" = ANY(${nilai(baris.map((b) => b.customerNo))})`),
    ]);
    const ada = (j: string) => new Set((master.rows as { j: string; kode: string }[]).filter((r) => r.j === j).map((r) => r.kode));
    const barangAccurate = ada("b"), pelangganAccurate = ada("p"), per = new Map<string, PetaKode>();
    const petaDari = (principal: string): PetaKode => {
        const milik = (kind: string) => new Set(petaan.filter((x) => x.principal === principal && x.kind === kind).map((x) => x.kode));
        const p = per.get(principal) ?? { item: milik("item"), customer: milik("customer"), salesman: milik("salesman"), barangAccurate, pelangganAccurate };
        per.set(principal, p);
        return p;
    };
    return { masalah: kelompokOrder(baris, petaDari) };
}

/** Yang antre atau sedang dikirim ulang belum tentu masuk, jadi kasusnya menunggu sampai tercatat. */
async function fakturAntrean(): Promise<Bacaan> {
    const [semua, divisi] = await Promise.all([db.select({ orderId: invoiceOutbox.orderId, customerNo: invoiceOutbox.customerNo, state: invoiceOutbox.state, lastError: invoiceOutbox.lastError })
        .from(invoiceOutbox).where(notInArray(invoiceOutbox.state, ["posted"])).orderBy(invoiceOutbox.createdAt), db.select({ nama: branch.name }).from(branch)]);
    // Kunci antrean menulis spasi sebagai strip; nama aslinya dicari dari divisi supaya petugas per principal tetap cocok.
    const nama = new Map(divisi.map((d) => [invoiceKey(d.nama ?? "", "").slice(0, -1), (d.nama ?? "").trim().toUpperCase()]));
    const berjalan = new Set(semua.filter((b) => b.state === "queued" || b.state === "sending").map((b) => b.orderId));
    return { terjangkau: (ref) => !berjalan.has(ref), masalah: kelompokFaktur(semua.filter((b) => !berjalan.has(b.orderId)), (kode) => nama.get(kode) ?? kode.replace(/-+/g, " ")) };
}

/** Yang belum pasti = yang boleh diselesaikan di layar Pelunasan (bolehDiselesaikan); kiriman yang masih berjalan tidak ikut, tetapi juga belum dianggap beres. */
async function pelunasanTidakPasti(): Promise<Bacaan> {
    const L = idempotencyLog, kini = new Date();
    const baris = await db.select({ ref: sql<string>`md5(${L.key})`, status: L.status, createdAt: L.createdAt, updatedAt: L.updatedAt, customerNo: L.customerNo, invoiceNo: L.invoiceNo, transDate: L.transDate,
        databaseId: L.databaseId, amount: L.amount }).from(L).where(notInArray(L.status, ["SUCCESS", "FAILED"])).orderBy(L.createdAt);
    const berjalan = new Set(baris.filter((b) => !bolehDiselesaikan(b, kini)).map((b) => b.ref));
    return { terjangkau: (ref) => !berjalan.has(ref), masalah: kelompokPelunasan(baris.filter((b) => !berjalan.has(b.ref))) };
}

async function selisihKasir(): Promise<Bacaan> {
    const { rows } = await db.execute(sql`SELECT k.nomor, k.tanggal::text AS tanggal, k.jenis, k.pic, k.orang, k.nominal::text AS nominal FROM kasir_kasus k
        WHERE NOT EXISTS (SELECT 1 FROM kasir_kasus_event e WHERE e.kasus_id = k.id AND e.jenis <> 'catatan') ORDER BY k.id`);
    return { masalah: kelompokKasir(rows as Parameters<typeof kelompokKasir>[0][number][]) };
}

/**
 * Jendelanya mundur sampai dokumen terbuka tertua supaya ganti hari dan ganti bulan tidak menutupnya, dan sampai awal gangguan yang belum atau baru saja ditutup supaya
 * order hari itu tetap dinilai sesudah pemulihannya selesai. Beres = fakturnya ada, atau ordernya sudah dicabut dari laporan.
 */
async function orderTanpaFaktur(hariIni: string): Promise<Bacaan> {
    const tua = (await db.execute(sql`SELECT least((SELECT min(split_part(x.ref, '|', 1)) FROM (${masihTerbuka("order_tanpa_faktur")}) x),
        (SELECT min((mulai AT TIME ZONE 'Asia/Makassar')::date)::text FROM insiden_gangguan
            WHERE jenis <> 'ai' AND (ditutup_pada IS NULL OR (ditutup_pada AT TIME ZONE 'Asia/Makassar')::date >= ${hariIni}::date - ${ORDER_HARI}::int))) AS t`)).rows[0] as { t: string | null };
    const batas = mundur(hariIni, ORDER_HARI_MAKS), usul = mundur(hariIni, ORDER_HARI), dari = !tua.t || tua.t > usul ? usul : tua.t < batas ? batas : tua.t;
    const order = (await db.execute(sql`
        SELECT a.principle, a.sales_code AS "salesCode", coalesce(p.sales_name, a.sales_code) AS sales, coalesce(p.sumber_order, 'accapi') AS "sumberOrder", a.cust_code AS "custCode",
            coalesce(j.nama, c.nama, a.cust_code) AS "namaToko", a.date AS tanggal, a.invoice_number AS "nomorOrder"
        FROM ao_control_daily a LEFT JOIN sales_profile p ON p.sales_code = a.sales_code
            LEFT JOIN (SELECT cust_code, min(cust_name) AS nama FROM jks_master GROUP BY 1) j ON j.cust_code = a.cust_code
            LEFT JOIN (SELECT "customerNo", min(name) AS nama FROM customer GROUP BY 1) c ON c."customerNo" = a.cust_code
        WHERE a.status IN ('ordered', 'active') AND a.date BETWEEN ${dari} AND ${hariIni} ORDER BY a.date, a.sales_code, a.cust_code`)).rows as unknown as OrderKunjungan[];
    const dalamJendela = (ref: string) => ref.split("|")[0] >= dari;
    if (!order.length) return { masalah: [], terjangkau: dalamJendela };
    const hari = Array.from({ length: (Date.parse(hariIni) - Date.parse(dari)) / 86_400_000 + 1 }, (_, i) => mundur(hariIni, i)), F = salesInvoiceCache;
    // Gabungan kode Sales disimpan per bulan, jadi petanya dimuat untuk tiap bulan yang tersentuh.
    const [nota, insiden, ...peta] = await Promise.all([
        db.select({ customerNo: F.customerNo, transDate: F.transDate, salesmanId: F.salesmanId }).from(F).where(and(inArray(F.transDate, hari.map((t) => t.split("-").reverse().join("/"))), like(F.number, "INV%"))),
        insidenPeriode(dari, hariIni), ...[...new Set(hari.map((t) => t.slice(0, 7)))].map(async (bulan) => [bulan, (await muatPetaOrang(db, `${bulan}-01`)).peta] as const)]);
    // Salinan faktur yang kosong bukan berarti semua order belum berfaktur.
    if (!nota.length) throw new Error("Salinan faktur Accurate kosong untuk masa ini; order tidak bisa diperiksa.");
    const petaBulan = new Map(peta), faktur = nota.map((f) => {
        const tanggal = (f.transDate ?? "").split("/").reverse().join("-");
        return { customerNo: f.customerNo ?? "", tanggal, salesCode: orangDariSalesmanId(f.salesmanId, tanggal, petaBulan.get(tanggal.slice(0, 7))!).orang };
    });
    const { telat, ditunggu } = orderBelumBerfaktur(order, faktur, insiden, hariIni);
    return { masalah: kelompokTanpaFaktur(telat), terjangkau: (ref) => dalamJendela(ref) && !ditunggu.has(ref) };
}

/** Semua penugasan JKS aktif, bukan hanya rute hari ini, supaya kasusnya tidak buka-tutup mengikuti jadwal kunjungan. Toko NOO memang belum di Accurate. */
async function tokoRute(): Promise<Bacaan> {
    const J = jksMaster;
    const jks = await db.select({ salesCode: J.salesCode, principle: J.principle, custCode: J.custCode, custName: sql<string>`min(${J.custName})` }).from(J).where(eq(J.isActive, true))
        .groupBy(J.salesCode, J.principle, J.custCode).orderBy(J.principle, J.custCode, J.salesCode);
    // JKS sedang diganti atau kosong: menilai sekarang akan menutup semua kasus toko.
    if (!jks.length) throw new Error("JKS aktif kosong; toko di rute tidak bisa diperiksa.");
    await masterTerisi();
    const karyawan = await statusKaryawanSales(jks.map((j) => j.salesCode)), status = new Map<string, Awaited<ReturnType<typeof pelangganCabang>>>();
    for (const p of new Set(jks.map((j) => j.principle))) status.set(p, await pelangganCabang(jks.filter((j) => j.principle === p && !isKodeNoo(j.custCode)).map((j) => j.custCode), p));
    return { masalah: kelompokRute(jks.map((j) => ({ ...j, pelanggan: isKodeNoo(j.custCode) ? null : status.get(j.principle)!.status(j.custCode), karyawan: karyawan.get(j.salesCode) ?? null }))) };
}

/** Keluhan toko yang belum ditutup; satu keluhan satu kasus. */
const keluhanTerbuka = async (): Promise<Bacaan> => ({ masalah: masalahKeluhan(await db.select().from(keluhan).where(inArray(keluhan.status, [...TERBUKA])).orderBy(keluhan.dibuatPada)) });

/** Pesanan yang berbeda dengan LPB-nya, satu kasus per pesanan (Q460-Q462); beres bila datanya sudah cocok atau pesanannya ditutup beralasan. Barang datang tanpa pesanan yang hitungannya berbeda ikut di sini. */
async function selisihBeli(hariIni: string): Promise<Bacaan> {
    const [s, { rows }] = await Promise.all([muatSemua(hariIni), db.execute(sql`SELECT id, divisi, tanggal::text AS tanggal, lpb_id::float8 AS "lpbId", coalesce(nullif(lpb_no, ''), nullif(surat_jalan, ''), 'tanpa nomor') AS nomor FROM gudang_datang WHERE status = 'beda' ORDER BY tanggal, id`)]);
    // Hitungan gudang yang berbeda tidak pernah hilang dari daftar: ikut kasus pesanannya selama masih terbuka, selain itu menjadi kasus barang datangnya sendiri.
    const milik = new Set(s.pesanan.flatMap((p) => (selisihTerbuka(s.nilai.get(p.id)!).includes("gudang") ? lpbPesanan(p, s.pasangan) : [])));
    return { masalah: [
        ...s.pesanan.flatMap((p): Masalah[] => { const beda = selisihTerbuka(s.nilai.get(p.id)!); return beda.length ? [{ kunci: p.id, judul: `Pesanan ${p.nomor} ke ${p.kepala.pemasok} berbeda dengan yang datang`, divisi: "pembelian", principal: p.kepala.divisi, dasar: "normal",
            dokumen: beda.map((j) => ({ ref: `${p.nomor}|${j}`, label: SELISIH[j].label, rincian: `Diselesaikan ${SELISIH[j].pihak}.`, tautan: `/pembelian?bagian=pesanan&id=${p.id}` })) }] : []; }),
        ...(rows as { id: string; divisi: string; tanggal: string; lpbId: number | null; nomor: string }[]).filter((d) => d.lpbId === null || !milik.has(d.lpbId)).map((d): Masalah => ({ kunci: `datang|${d.id}`, judul: `Barang datang ${d.tanggal.split("-").reverse().join("/")} berbeda dengan LPB ${d.nomor}`, divisi: "pembelian", principal: d.divisi, dasar: "normal",
            dokumen: [{ ref: d.id, label: d.nomor, rincian: `Diselesaikan ${SELISIH.gudang.pihak}.`, tautan: "/gudang?bagian=datang" }] })),
    ] };
}

export const SUMBER: Record<Jenis, (hariIni: string) => Promise<Bacaan>> = {
    order_ditahan: orderDitahan, faktur_antrean: fakturAntrean, pelunasan_tidak_pasti: pelunasanTidakPasti, selisih_kasir: selisihKasir, order_tanpa_faktur: orderTanpaFaktur, toko_rute: tokoRute, keluhan: keluhanTerbuka, selisih_beli: selisihBeli,
};
