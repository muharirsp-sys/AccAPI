/*
 * Tujuan: Ekspor invoice DOME (DDIF_HH_CSV, zip berisi `invoice` + `invoice_items`) + pemetaan workbook admin (Heinz.xlsx)
 *   -> calon faktur Accurate per invoice, lalu payload sales-invoice untuk Antrean Faktur.
 * Caller: app/api/principal-order/heinz.
 * Dependensi: xlsx (baca zip lewat CFB bawaannya + CSV + workbook), lib/heinz-dome-invoice (aturan baris Power Query),
 *   lib/accurate-invoice-write (toAccurateDate, tipe payload), lib/principal-validation (PPN, TOLERANCE).
 * Main Functions: bacaPetaXlsx, bacaEksporZip, susunFakturHeinz, payloadHeinz.
 * Side Effects: Tidak ada — murni, tanpa DB dan tanpa jaringan.
 *
 * Bentuk faktur = bentuk impor admin selama ini (Power Query `ToAccurateNew`, terbukti 137/137 baris 30 Nov 2026 dan 7/7 baris
 * IN-217898 1 Des 2026): pelanggan = Kode Win + "-HZ", keterangan = nomor invoice Dome (IN-…), gudang GD01, sales per baris,
 * ITEM DISCOUNT (%) = posisi yang tidak nol digabung "+" ("0+2+0" -> "2"), harga 1 desimal, termin bawaan pelanggan (tidak
 * dikirim). Tambahan sistem: charField1 = kunci antrean dan detailNotes "<IN> baris N" — keduanya dipakai pencarian faktur
 * TIDAK PASTI dan verifikasi balik (lib/invoice-verify); tanpa itu faktur kiriman robot tidak bisa dibuktikan.
 *
 * Gagal tertutup per INVOICE: satu baris yang tidak pasti menahan invoice-nya utuh, karena faktur yang terbit kurang baris
 * atau salah angka tidak bisa ditarik dari Accurate.
 */
import * as XLSX from "xlsx";
import { parseInvoiceHeinz, siapkanPeta, type BarisHeinz, type BarisMapping } from "@/lib/heinz-dome-invoice";
import { toAccurateDate, type InvoicePayload } from "@/lib/accurate-invoice-write";
import { PPN, TOLERANCE } from "@/lib/principal-validation";
import { invoiceKey } from "@/lib/principal-invoice";

export const PRINCIPAL_HEINZ = "HEINZ";
/** Gudang yang selalu ditulis workbook admin (kolom ITEM:WAREHOUSE NAME). */
const GUDANG = "GD01";

export type PetaBerkas = { satuan: BarisMapping[]; pelanggan: [string, string][]; sales: [string, string][] };
type Baris = Record<string, string>;

const teks = (nilai: unknown) => String(nilai ?? "").trim();

/** Satu sheet -> baris berkolom menurut judulnya; judul yang dicari wajib ada (workbook yang berubah bentuk = ditolak). */
function sheetBerjudul(wb: XLSX.WorkBook, nama: string, judul: string[]) {
    const sheet = wb.Sheets[nama];
    if (!sheet) throw new Error(`Sheet "${nama}" tidak ada di workbook`);
    const [kepala = [], ...isi] = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: "" });
    const kolom = judul.map((satu) => kepala.findIndex((sel) => teks(sel).toUpperCase() === satu.toUpperCase()));
    const hilang = judul.filter((_, i) => kolom[i] < 0);
    if (hilang.length) throw new Error(`Sheet "${nama}" tanpa kolom ${hilang.join(", ")}`);
    return isi.map((baris) => kolom.map((i) => baris[i]));
}

/** Heinz.xlsx admin -> tiga tabel pemetaan, URUTAN BARIS dijaga (aturan workbook = VLOOKUP "pertama ketemu"). */
export function bacaPetaXlsx(bytes: Uint8Array): PetaBerkas {
    const wb = XLSX.read(bytes, { type: "array", sheets: ["Mapping Satuan", "Mapping Kode Cust", "Mapping Sales"] });
    const satuan = sheetBerjudul(wb, "Mapping Satuan", ["Kode Barang Win", "Kode Pcpl", "SATUAN Fix Win", "ISI/CTN", "Kd Win"])
        .map(([win, pcpl, sat, isi, kd]) => ({ kodeBarangWin: teks(win), kodePcpl: teks(pcpl), satuan: teks(sat), isi: Number(isi), kdWin: teks(kd) }))
        .filter((baris) => baris.kodeBarangWin || baris.kodePcpl);
    const pasangan = (nama: string, judul: string[]) => sheetBerjudul(wb, nama, judul)
        .map(([dari, ke]) => [teks(dari), teks(ke)] as [string, string]).filter(([dari, ke]) => dari && ke);
    const peta = { satuan, pelanggan: pasangan("Mapping Kode Cust", ["Kode Lucia", "Kode Win"]), sales: pasangan("Mapping Sales", ["KODE SR LUCIA", "KODE SR WIN"]) };
    if (!peta.satuan.length || !peta.pelanggan.length || !peta.sales.length) throw new Error("Salah satu sheet pemetaan kosong");
    return peta;
}

/** CSV apa adanya: `raw` = tanpa tafsir angka/tanggal ("100234" tetap teks, "2026-12-01" tidak jadi serial Excel). */
function csv(isi: Uint8Array): Baris[] {
    const wb = XLSX.read(Buffer.from(isi).toString("utf8"), { type: "string", raw: true });
    return XLSX.utils.sheet_to_json<Baris>(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: false })
        .map((baris) => Object.fromEntries(Object.entries(baris).map(([k, v]) => [k.trim(), teks(v)])));
}

/** Zip Ekspor invoice Dome -> baris `invoice` dan `invoice_items`. Dua berkas itu wajib ada. */
export function bacaEksporZip(bytes: Uint8Array) {
    // ponytail: zip dibuka dengan CFB yang sudah dibawa paket xlsx (dipakai untuk membaca .xlsx yang juga zip); tanpa dependensi baru.
    const cfb = (XLSX as unknown as { CFB: { read: (d: Uint8Array, o: { type: "buffer" }) => { FileIndex: { name: string; content: Uint8Array }[] } } }).CFB;
    const berkas = cfb.read(bytes, { type: "buffer" }).FileIndex;
    const cari = (pola: RegExp) => berkas.find((satu) => pola.test(satu.name) && satu.content?.length);
    const invoice = cari(/invoice_\d.*\.csv$/i), items = cari(/invoice_items_.*\.csv$/i);
    if (!invoice || !items) throw new Error("Zip bukan Ekspor invoice DDIF_HH_CSV (berkas invoice dan invoice_items tidak lengkap)");
    return { invoices: csv(invoice.content), items: csv(items.content) };
}

export type CalonHeinz = {
    key: string; soNo: string; invoiceNo: string; customerNo: string; outlet: string; salesman: string; orderDate: string;
    lines: BarisHeinz[]; netDome: number;
};
export type DitahanHeinz = { invoiceNo: string; soNo: string; reason: string };

const persen = (baris: BarisHeinz) => baris.discounts.reduce((sisa, d) => sisa * (1 - d.percent / 100), 1);

/** Ekspor + pemetaan -> calon faktur. Yang ditahan dikembalikan bersama ALASANNYA, tidak dibuang diam-diam. */
export function susunFakturHeinz(ekspor: { invoices: Baris[]; items: Baris[] }, peta: PetaBerkas) {
    const hasil = parseInvoiceHeinz(ekspor.items, siapkanPeta(peta.satuan));
    const pertama = (pasangan: [string, string][]) => {
        const map = new Map<string, string>();
        for (const [dari, ke] of pasangan) if (!map.has(dari)) map.set(dari, ke);
        return map;
    };
    const pelanggan = pertama(peta.pelanggan), sales = pertama(peta.sales);
    const calon: CalonHeinz[] = [];
    const ditahan: DitahanHeinz[] = [];
    for (const inv of ekspor.invoices) {
        const invoiceNo = teks(inv.invoice_number), soNo = teks(inv.sales_order_number);
        if (!invoiceNo) continue;
        const tahan = (reason: string) => ditahan.push({ invoiceNo, soNo, reason });
        const masalah = hasil.issues.filter((isu) => isu.startsWith(`Invoice ${invoiceNo} `));
        if (masalah.length) { tahan(masalah.join(" ")); continue; }
        const lines = hasil.lines.filter((baris) => baris.invoiceNo === invoiceNo);
        const mentah = ekspor.items.filter((baris) => teks(baris.invoice_number) === invoiceNo);
        // Hanya faktur penjualan biasa (CS / SD); jenis lain (retur, dsb.) bukan sales-invoice.
        if (teks(inv.type) !== "CS" || mentah.some((baris) => teks(baris.type) !== "SD")) { tahan(`jenis dokumen ${inv.type || "?"} bukan faktur penjualan (CS/SD)`); continue; }
        if (!soNo) { tahan("tanpa nomor sales order"); continue; }
        if (!lines.length || lines.length !== mentah.length || lines.length !== Number(inv.line_count)) {
            tahan(`jumlah baris tidak utuh (invoice ${inv.line_count}, berkas items ${mentah.length}, terbaca ${lines.length})`); continue;
        }
        const win = pelanggan.get(teks(inv.retailer_code));
        if (!win) { tahan(`pelanggan ${inv.retailer_code} belum ada di Mapping Kode Cust`); continue; }
        const salesman = sales.get(teks(inv.sales_representative_code));
        if (!salesman) { tahan(`sales ${inv.sales_representative_code || "(kosong)"} belum ada di Mapping Sales`); continue; }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(teks(inv.invoice_date))) { tahan(`tanggal invoice tidak terbaca (${inv.invoice_date})`); continue; }
        // Dua bukti angka sebelum menjadi faktur: (1) konversi satuan tidak mengubah nilai selain pembulatan harga 1 desimal,
        // (2) angka Dome sendiri konsisten — gross_value × diskon bertingkat × (1 + PPN) = net invoice Dome. Pakai gross_value,
        // bukan eaches × unit_price: unit_price ekspor dibulatkan 2 desimal (1440 × 1441,44 = 2.075.673,6; gross Dome 2.075.670).
        const meleset = lines.find((b) => Math.abs(b.qty * b.price - b.reportQty * b.reportPrice) > b.qty * 0.05 + 0.005);
        if (meleset) { tahan(`baris ${meleset.lineNumber} (${meleset.sku}): nilai berubah setelah konversi satuan`); continue; }
        const netDome = Number(inv.net_value);
        const bruto = new Map(mentah.map((baris) => [teks(baris.line_number), Number(baris.gross_value)]));
        const netHitung = lines.reduce((jumlah, b) => jumlah + (bruto.get(b.lineNumber) ?? Number.NaN) * persen(b), 0) * (1 + PPN);
        if (!(Math.abs(netHitung - netDome) <= TOLERANCE)) {
            tahan(`net Dome ${netDome} tidak sama dengan bruto × diskon + PPN (${netHitung.toFixed(2)})`); continue;
        }
        // Kunci = nomor INVOICE, bukan SO: satu SO yang dikirim bertahap punya beberapa invoice, dan kunci per SO akan membuang
        // invoice kedua diam-diam (temuan gate-verifier 1 Des 2026) padahal Dome sudah menandainya "diekspor".
        calon.push({ key: invoiceKey(PRINCIPAL_HEINZ, invoiceNo), soNo, invoiceNo, customerNo: `${win}-HZ`, outlet: teks(inv.retailer_name),
            salesman, orderDate: teks(inv.invoice_date), lines, netDome });
    }
    return { calon, ditahan, unmappedProducts: hasil.unmappedProducts };
}

/** Calon -> payload sales-invoice. Satuan tidak ditebak: nama satuan wajib ada di master satuan Accurate. */
export function payloadHeinz(calon: CalonHeinz, opsi: { unitIds: Map<string, number>; branchId: number; typeAutoNumber: number; masterSalesmanId?: number }): InvoicePayload {
    const detailItem = calon.lines.map((baris, i) => {
        const itemUnitId = opsi.unitIds.get(baris.unit.toUpperCase());
        if (!itemUnitId) throw new Error(`Satuan ${baris.unit} (barang ${baris.itemNo}) tidak ada di master satuan Accurate`);
        return {
            itemNo: baris.itemNo, quantity: baris.qty, unitPrice: baris.price, itemUnitId,
            itemDiscPercent: baris.discounts.map((d) => String(d.percent)).join("+"), itemCashDiscount: 0,
            detailNotes: `${calon.invoiceNo} baris ${i + 1}`, charField1: calon.key, warehouseName: GUDANG,
            // Sales per baris = kolom ITEM:SALESMAN ID workbook; hanya bila pegawainya sah (sama dengan syarat masterSalesmanId).
            ...(opsi.masterSalesmanId ? { salesmanListNumber: [calon.salesman] } : {}),
        };
    });
    return {
        customerNo: calon.customerNo, transDate: toAccurateDate(calon.orderDate), typeAutoNumber: opsi.typeAutoNumber,
        taxable: true, inclusiveTax: false, description: calon.invoiceNo, detailItem,
        charField1: calon.key, charField2: calon.soNo, branchId: opsi.branchId,
        ...(opsi.masterSalesmanId ? { masterSalesmanId: opsi.masterSalesmanId } : {}),
    };
}
