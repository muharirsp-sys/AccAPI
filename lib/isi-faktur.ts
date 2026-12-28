/*
 * Tujuan: Bentuk ringkas isi faktur dan retur Accurate yang disimpan di `raw_data` (owner 28 Des 2026): hanya isian yang dibaca aplikasi, beserta diskon dan keterangannya.
 *   Nama isian dan susunannya sama dengan jawaban Accurate, jadi pembaca lama tidak berubah. Jawaban utuh ±64 KB per faktur, yang disimpan ±3 KB.
 * Caller: lib/sync.ts (penulis sales_invoice, sales_return, retur_barang), scripts/ringkas-isi-faktur.mjs (data yang sudah ada).
 * Dependensi: TIDAK ADA (sengaja tanpa impor: skrip menjalankannya lewat `node --experimental-strip-types` di container).
 * Main Functions: isiFaktur, isiRetur, diskonBaris. Side Effects: tidak ada.
 * Menambah pembaca isian baru = tambahkan di sini dulu (isi-faktur.test.ts memeriksa kueri SQL terhadap daftar ini); faktur lama perlu dibaca ulang dari Accurate.
 */
type Obj = Record<string, unknown>;

export const KEPALA = ["id", "number", "transDate", "customerNo", "totalAmount", "subTotal", "tax1Amount", "totalExpense", "cashDiscPercent", "cashDiscount", "primeOwing", "statusName", "dueDate", "lastUpdate", "createDate",
    "branchId", "branchName", "masterSalesmanId", "masterSalesmanName", "charField1", "poNumber", "description", "taxable", "inclusiveTax", "invoiceDp", "printedTimeView", "printUserName"] as const;
export const BARIS = ["id", "seq", "itemNo", "detailName", "itemUnitId", "quantity", "quantityDefault", "unitRatio", "returnQuantity", "unitPrice", "grossAmount", "itemDiscPercent", "itemCashDiscount", "totalPrice", "dppAmount", "tax1Amount",
    "charField1", "detailNotes"] as const;
/** Isian bersusun: hanya anak yang disebut di sini. */
export const ANAK_KEPALA = { customer: ["customerNo", "name", "npwpNo"], paymentTerm: ["name"], salesman: ["name"] } as const;
export const ANAK_BARIS = { item: ["no", "name"], itemUnit: ["id", "name"], warehouse: ["name"], salesmanList: ["number"] } as const;

const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? v as Obj : {});
/** Kosong (null) sama artinya dengan tidak ada bagi semua pembaca; teks kosong, nol, dan false tetap disimpan apa adanya. */
const ambil = (o: Obj, kunci: readonly string[]): Obj => Object.fromEntries(kunci.flatMap((k) => (o[k] === null || o[k] === undefined ? [] : [[k, o[k]]])));
const anak = (o: Obj, peta: Record<string, readonly string[]>): Obj => Object.fromEntries(Object.entries(peta).flatMap(([k, isi]): [string, unknown][] => (Array.isArray(o[k])
    ? [[k, (o[k] as unknown[]).map((x) => ambil(obj(x), isi))]] : o[k] && typeof o[k] === "object" ? [[k, ambil(o[k] as Obj, isi)]] : [])));

/** Jawaban daftar (list.do) tidak membawa `detailItem`, jadi hasilnya juga tidak: penulis di lib/sync memakai ada tidaknya isian itu supaya rincian lama tidak hilang. */
export function isiFaktur(f: Obj): Obj {
    return { ...ambil(f, KEPALA), ...anak(f, ANAK_KEPALA),
        ...(Array.isArray(f.detailItem) ? { detailItem: f.detailItem.map((x) => { const d = obj(x); return { ...ambil(d, BARIS), ...anak(d, ANAK_BARIS) }; }) } : {}) };
}

/** Isi retur per barang ada di tabel retur_barang; yang disimpan di sini hanya kepalanya. */
export const isiRetur = (r: Obj): Obj => ({ ...ambil(r, ["id", "number", "transDate", "customerNo", "totalAmount", "lastUpdate"]), ...anak(r, { customer: ["customerNo", "name"] }) });

/** Diskon dan keterangan satu barang retur; isian yang kosong tidak ditulis. `disc` = persen bertingkat apa adanya ("4+2.25"), `pot` = rupiah. */
export function diskonBaris(d: Obj): { disc?: string; pot?: number; ket?: string } {
    const disc = String(d.itemDiscPercent ?? "").trim(), pot = Number(d.itemCashDiscount) || 0, ket = String(d.detailNotes ?? "").replace(/\s+/g, " ").trim();
    return { ...(/[1-9]/.test(disc) ? { disc } : {}), ...(pot ? { pot } : {}), ...(ket ? { ket } : {}) };
}
