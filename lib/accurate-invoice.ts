/*
 * Tujuan: Petakan respons sales-invoice/detail.do Accurate jadi bentuk siap-tampil (header + baris item).
 * Caller: app/api/faktur/[id]/route.ts, app/(dashboard)/faktur (salesFaktur), tests/faktur-detail-map.spec.ts, lib/accurate-invoice.test.ts.
 * Catatan: nama field DIVERIFIKASI LIVE 2026-08-19 (faktur 304428 + INV/2608/HZ01521 di production,
 *          lihat ?raw=1 di route detail). Alias tebakan sudah dibuang — kalau suatu saat ada kolom
 *          kosong, cek ulang dengan ?raw=1 dulu sebelum menambah alias baru.
 */

const num = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
};
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const obj = (v: unknown): Record<string, unknown> =>
    v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

// Accurate mengirim lastUpdate sebagai "dd/MM/yyyy HH:mm:ss" (bukan ISO). Dua jebakan:
//  1. new Date("19/08/2026") membacanya sebagai MM/dd atau NaN tergantung mesin.
//  2. Zonanya UTC+7, BUKAN UTC dan bukan WITA — dibuktikan dari webhook_events.log:
//     receivedAt "2026-08-19T09:07:44Z" berpasangan dengan timestamp "19/08/2026 16:07:43".
//     Tanpa offset eksplisit, nilainya ikut zona server (UTC di container) dan geser 7 jam.
export const ACCURATE_UTC_OFFSET = "+07:00";

/** `lastUpdate` di list.do dokumen (jurnal, faktur) justru WITA, padahal `createDate` baris yang sama WIB: 26 Des 2026 faktur dari Form Order yang dibuat 15.18 WITA tertulis createDate 14:18:51 dan lastUpdate 15:18:52,
 *  dan di semua jurnal keduanya selalu berselisih minimal satu jam. Filter `filter.lastUpdate.val` tetap WIB (dibuktikan dengan jumlah barisnya), dan di pelanggan keduanya terbalik (lastUpdate WIB). */
export const ZONA_DIUBAH_DOKUMEN = "+08:00";
export const parseDiubahDokumen = (value: unknown): Date | null => parseAccurateDateTime(value, ZONA_DIUBAH_DOKUMEN);
export const parseAccurateDateTime = (value: unknown, zona = ACCURATE_UTC_OFFSET): Date | null => {
    const raw = typeof value === "string" ? value.trim() : "";
    if (!raw) return null;
    const m = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
    if (m) {
        const [, d, mo, y, h = "00", mi = "00", sec = "00"] = m;
        const parsed = new Date(`${y}-${mo}-${d}T${h}:${mi}:${sec}${zona}`);
        return Number.isNaN(parsed.getTime()) ? null : parsed;
    }
    // Fallback ISO (nilai lama yang ditulis lib/sync.ts sendiri saat Accurate tidak kirim lastUpdate).
    const iso = new Date(raw);
    return Number.isNaN(iso.getTime()) ? null : iso;
};

/** "dd/MM/yyyy HH:mm:ss" pada UTC+7, zona nilai `filter.lastUpdate.val` Accurate. */
export function keWaktuAccurate(at: Date): string {
    const wib = new Date(at.getTime() + 7 * 3_600_000).toISOString();
    return `${wib.slice(8, 10)}/${wib.slice(5, 7)}/${wib.slice(0, 4)} ${wib.slice(11, 19)}`;
}

export type FakturItem = {
    itemNo: string;
    itemName: string;
    quantity: number;
    unit: string;
    unitPrice: number;
    discount: number;
    total: number;
    /** Sales baris ini (`salesmanList[]`: nama, atau nomor pegawai bila nama kosong). Accurate menyimpan sales PER BARIS. */
    salesmen: string[];
};

export type FakturDetail = {
    id: number;
    number: string;
    transDate: string;
    dueDate: string;
    customerNo: string;
    customerName: string;
    branchName: string;
    salesName: string;
    description: string;
    status: string;
    subTotal: number;
    totalDiscount: number;
    tax: number;
    totalAmount: number;
    paid: number;
    owing: number;
    paymentTerm: string;
    lastPaymentDate: string;
    items: FakturItem[];
};

export function mapFakturDetail(row: unknown): FakturDetail {
    const r = obj(row);
    const rawItems = Array.isArray(r.detailItem) ? r.detailItem : [];

    const items: FakturItem[] = rawItems.map((entry) => {
        const d = obj(entry);
        return {
            itemNo: str(d.itemNo),
            itemName: str(d.detailName),
            quantity: num(d.quantity),
            unit: str(obj(d.itemUnit).name),
            unitPrice: num(d.unitPrice),
            discount: num(d.itemCashDiscount),
            total: num(d.totalPrice),
            salesmen: (Array.isArray(d.salesmanList) ? d.salesmanList : [])
                .map((entry) => str(obj(entry).name) || str(obj(entry).number)).filter(Boolean),
        };
    });

    return {
        id: num(r.id),
        number: str(r.number),
        transDate: str(r.transDate),
        dueDate: str(r.dueDate),
        customerNo: str(obj(r.customer).customerNo),
        customerName: str(obj(r.customer).name),
        branchName: str(r.branchName),
        // Satu-satunya kolom yang alias-nya SENGAJA dipertahankan: raw 304428 memuat nama sales di
        // header sebagai masterSalesmanName, tapi kolom Sales juga terisi di faktur HZ01521 yang
        // mapper lamanya hanya membaca salesman.name — jadi kedua bentuk terbukti muncul di live.
        salesName: str(r.masterSalesmanName) || str(obj(r.salesman).name),
        description: str(r.description),
        status: str(r.statusName),
        subTotal: num(r.subTotal),
        totalDiscount: num(r.cashDiscount),
        tax: num(r.tax1Amount),
        totalAmount: num(r.totalAmount),
        // primeReceipt/primeOwing = sudah dibayar / sisa tagihan, dalam mata uang dasar. Ini
        // SATU-SATUNYA sumber sisa piutang per faktur: list.do tidak punya outstanding sama
        // sekali (terverifikasi 2026-07-28, lihat db/schema.ts), jadi kolom outstanding di DB
        // selalu kosong dan angka di sini tidak bisa diambil dari cache.
        paid: num(r.primeReceipt),
        owing: num(r.primeOwing),
        paymentTerm: str(obj(r.paymentTerm).name),
        lastPaymentDate: str(r.lastPaymentDate),
        items,
    };
}

/**
 * Sales yang ditampilkan untuk satu faktur: kepala (`salesName`) bila ada; bila kosong, sales dari BARIS (faktur Antrean Faktur
 * membawa sales per baris — `salesmanListNumber` — dan kepala bisa kosong). Tidak ada di keduanya = kosong, bukan tebakan.
 */
export function salesFaktur(d: Pick<FakturDetail, "salesName" | "items">): { teks: string; sumber: "kepala" | "baris" | "tidak ada" } {
    if (d.salesName.trim()) return { teks: d.salesName.trim(), sumber: "kepala" };
    const baris = [...new Set(d.items.flatMap((item) => item.salesmen ?? []))];
    return baris.length ? { teks: baris.join(", "), sumber: "baris" } : { teks: "", sumber: "tidak ada" };
}
