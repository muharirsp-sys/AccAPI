/*
 * Tujuan: Status Faktur Pembelian (LPB) Accurate untuk Pembayaran — owner 10 Des 2026: LPB yang sudah lunas di Accurate TIDAK boleh
 *   diajukan lagi. Membaca purchase-invoice/list.do (status, sisa tagihan, tanggal lunas) dan, hanya untuk faktur yang akan ditutup di
 *   Pembayaran, nomor pembayaran terakhirnya (purchase-invoice/detail.do lastPaymentId -> purchase-payment/detail.do).
 * Caller: app/api/internal/faktur-pembelian/route.ts, lib/pembayaran/faktur-pembelian.test.ts.
 * Dependensi: lib/accurate-baca (ambil, daftar, rincian: jatah laju bersama ≤4/detik), lib/sync (AccurateCredentials).
 * Main Functions: barisStatus, bacaStatusFaktur, bacaPembayaranTerakhir, bacaRincianFaktur, petaRincian, FIELDS, tandaCbd.
 * Side Effects: HTTP GET ke Accurate (baca saja).
 */
import { ambil, daftar, rincian, type Obj } from "@/lib/accurate-baca";
import type { AccurateCredentials } from "@/lib/sync";

export type StatusFaktur = "lunas" | "belum_lunas" | "draf";
export type FakturStatus = {
    number: string; id: string; status: StatusFaktur; total: number; sisa: number;
    tanggal: string; jatuhTempo: string; lunasTanggal: string; vendorNo: string; vendorName: string;
    /** Tanda bayar di muka di keterangan faktur, mis. "CBD TGL 4/12/26"; "" = bukan barang CBD. */
    cbd: string;
};
export type PembayaranTerakhir = { nomor: string; tanggal: string; id: string };

export const FIELDS = "id,number,statusName,totalAmount,primeOwing,lastPaymentDate,transDate,dueDate,vendor,description";
/** Nomor per permintaan list.do bersaring (filter.number.val[i] = IN; panjang URL tetap aman). */
const PER_SARING = 50;

/** "23/02/2026" -> "2026-02-23"; selain itu "". */
export function keIso(dmy: unknown): string {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(dmy ?? "").trim());
    return m ? `${m[3]}-${m[2]}-${m[1]}` : "";
}

/** "SI 1 (PO 2) /DO-3 (CBD TGL 4/12/26)" -> "CBD TGL 4/12/26" (cara gudang/Finance menandai barang yang sudah dibayar di muka). */
export const tandaCbd = (keterangan: unknown): string => (/\bCBD\b[^\n)]*/i.exec(String(keterangan ?? ""))?.[0] ?? "").trim().slice(0, 40);

/**
 * Satu baris list.do -> status. LUNAS ditentukan dari ANGKA sisa tagihan (primeOwing ≤ Rp 0,5), bukan teks statusName saja: teks
 * bisa berganti bahasa/versi, angka sisa tidak. Draf = belum jadi tagihan. Sisa tak terbaca -> statusName "Lunas" persis (cadangan).
 * Baris tanpa nomor = null (dilewati).
 */
export function barisStatus(r: Obj): FakturStatus | null {
    const number = String(r.number ?? "").trim();
    if (!number) return null;
    const nama = String(r.statusName ?? "").trim();
    const sisaMentah = typeof r.primeOwing === "number" ? r.primeOwing : Number.NaN;
    const status: StatusFaktur = /draf|draft/i.test(nama) ? "draf"
        : Number.isFinite(sisaMentah) ? (sisaMentah <= 0.5 ? "lunas" : "belum_lunas")
            : (/^lunas$/i.test(nama) ? "lunas" : "belum_lunas");
    const vendor = (r.vendor ?? {}) as Obj;
    return {
        number, id: String(r.id ?? ""), status, total: Number(r.totalAmount ?? 0) || 0, sisa: Number.isFinite(sisaMentah) ? sisaMentah : 0,
        tanggal: keIso(r.transDate), jatuhTempo: keIso(r.dueDate), lunasTanggal: status === "lunas" ? keIso(r.lastPaymentDate) : "",
        vendorNo: String(vendor.vendorNo ?? ""), vendorName: String(vendor.name ?? ""),
        cbd: tandaCbd(r.description),
    };
}

/** Semua faktur pembelian (`semua`) atau hanya nomor tertentu (≤ 500). Nomor yang tidak ada di Accurate tidak muncul di hasil. */
export async function bacaStatusFaktur(creds: AccurateCredentials, opsi: { semua?: boolean; nomor?: string[] }): Promise<FakturStatus[]> {
    let rows: Obj[] = [];
    if (opsi.semua) {
        rows = await daftar(creds, "/purchase-invoice/list.do", { fields: FIELDS });
    } else {
        const nomor = [...new Set((opsi.nomor ?? []).map((n) => String(n).trim()).filter(Boolean))];
        for (let i = 0; i < nomor.length; i += PER_SARING) {
            const params: Record<string, string> = { fields: FIELDS, "sp.pageSize": "100", "filter.number.op": "EQUAL" };
            nomor.slice(i, i + PER_SARING).forEach((n, k) => { params[`filter.number.val[${k}]`] = n; });
            const b = await ambil(creds, "/purchase-invoice/list.do", params);
            rows.push(...((b.d as Obj[] | undefined) ?? []));
        }
    }
    return rows.map(barisStatus).filter((x): x is FakturStatus => x !== null);
}

/**
 * Nomor & tanggal pembayaran terakhir untuk faktur `faktur` (id Accurate). Pembayaran yang sama untuk banyak faktur dibaca sekali.
 * Faktur tanpa lastPaymentId (mis. lunas lewat retur/jurnal) tidak muncul — pemanggil tetap menutup tanpa nomor.
 */
export async function bacaPembayaranTerakhir(creds: AccurateCredentials, faktur: Array<{ number: string; id: string }>): Promise<Record<string, PembayaranTerakhir>> {
    const ada = faktur.filter((f) => f.id);
    const detail = (await rincian(creds, "/purchase-invoice/detail.do", ada.map((f) => f.id))) as Obj[];
    const idBayar = new Map<string, string[]>();
    detail.forEach((d, i) => {
        const id = String(d?.lastPaymentId ?? "").trim();
        if (id && id !== "0") idBayar.set(id, [...(idBayar.get(id) ?? []), ada[i].number]);
    });
    const ids = [...idBayar.keys()];
    const bayar = (await rincian(creds, "/purchase-payment/detail.do", ids)) as Obj[];
    const out: Record<string, PembayaranTerakhir> = {};
    bayar.forEach((p, i) => {
        const info = { nomor: String(p?.number ?? ""), tanggal: keIso(p?.transDate), id: ids[i] };
        for (const no of idBayar.get(ids[i]) ?? []) out[no] = info;
    });
    return out;
}

// ── Tahap 2: rincian barang satu faktur untuk layar Pembayaran (dibaca langsung tiap dibuka, tidak disimpan) ──
export type BarisBarang = { kode: string; nama: string; jumlah: number; satuan: string; harga: number; diskonPersen: string; diskon: number; total: number; gudang: string };
export type RincianFaktur = {
    number: string; vendorNo: string; vendorName: string; tanggal: string; jatuhTempo: string; total: number; sisa: number; status: StatusFaktur;
    noPemasok: string; keterangan: string; barang: BarisBarang[];
};
const angkaAtau0 = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
const teks = (v: unknown) => String(v ?? "").trim();
const sub = (o: unknown, k: string) => (o && typeof o === "object" ? (o as Obj)[k] : undefined);

/** detail.do purchase-invoice -> RincianFaktur (status dari baris list yang sama supaya aturan lunas tetap satu: barisStatus). */
export function petaRincian(d: Obj, status: FakturStatus): RincianFaktur {
    const items = Array.isArray(d.detailItem) ? (d.detailItem as Obj[]) : [];
    return {
        number: status.number, vendorNo: status.vendorNo, vendorName: status.vendorName, tanggal: status.tanggal, jatuhTempo: status.jatuhTempo,
        total: status.total, sisa: status.sisa, status: status.status, noPemasok: teks(d.billNumber), keterangan: teks(d.description),
        barang: items.map((x) => ({
            kode: teks(sub(x.item, "no")), nama: teks(sub(x.item, "name")) || teks(x.detailName), jumlah: angkaAtau0(x.quantity),
            satuan: teks(sub(x.itemUnit, "name")), harga: angkaAtau0(x.unitPrice), diskonPersen: teks(x.itemDiscPercent),
            diskon: angkaAtau0(x.itemCashDiscount), total: angkaAtau0(x.totalPrice), gudang: teks(sub(x.warehouse, "name")),
        })),
    };
}

/** Satu nomor -> rincian; tidak ada di Accurate = null. */
export async function bacaRincianFaktur(creds: AccurateCredentials, nomor: string): Promise<RincianFaktur | null> {
    const status = (await bacaStatusFaktur(creds, { nomor: [nomor] })).find((f) => f.number.toUpperCase() === nomor.trim().toUpperCase());
    if (!status?.id) return null;
    const [d] = (await rincian(creds, "/purchase-invoice/detail.do", [status.id])) as Obj[];
    return d ? petaRincian(d, status) : null;
}
