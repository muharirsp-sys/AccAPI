/**
 * Tujuan: mencari faktur penjualan (cabang + sisa piutang) per No. Nota untuk Pelunasan — dipindah dari W:928-1036
 *   `app/(dashboard)/api-wrapper/page.tsx` basis 5d6cc936 (S6e-1). Urutan: list.do EQUAL PER_PANGGILAN nomor sekaligus (5 Des 2026) →
 *   untuk yang tak persis sama, per faktur: keyword → CONTAIN nomor penuh → CONTAIN ekor. Perilaku dikunci golden lib/pelunasan/uji/golden.json.
 * Caller: lib/pelunasan/parser.ts (parsePelunasan), app/(dashboard)/pelunasan/LangkahKirim.tsx (sisa sebelum paket, rekonsiliasi akhir).
 * Main Functions: cariFaktur, bacaFakturSekaligus, bacaSisaFaktur.
 * Side Effects: GET Accurate `sales-invoice/list.do` lewat `accurateFetch` DIINJEKSI. S6e-1: dulu `Promise.all` tanpa
 *   batas (N No. Nota = N pencarian serentak → risiko 429 Accurate); kini kolam `konkurensi` (bawaan 4).
 *   Hasil tidak bergantung urutan selesai: kedua peta hanya dibaca per kunci (get), tidak pernah diiterasi.
 */
import type { Bebas } from "./sel.ts";
import type { AccurateFetch } from "./retur.ts";

export const KONKURENSI_CARI_FAKTUR = 4;
/**
 * `lastPaymentDate` (dd/mm/yyyy) = tanggal transaksi pelunasan terakhir faktur (bukan tanggal input: bukti 30 Nov 2026, 110102.2026.11.16400
 * diposting 28/11 bertanggal 27/11 → INV/2609/HZ01331 27/11/2026). Ikut list.do yang sama, tanpa panggilan tambahan; dipakai laporan
 * "tanggal tidak sesuai" untuk baris yang sudah diinput sales/admin.
 */
export const FIELDS_FAKTUR = "number,branch,primeOwing,customer,charField1,lastPaymentDate";

/**
 * Nomor per panggilan list.do. `filter.number.op=EQUAL` + `filter.number.val[0..n]` = IN (OpenAPI Accurate: EQUAL menerima banyak `val[n]`;
 * bukti 5 Des 2026: 100 faktur dalam satu panggilan, 0,4 dtk). Dulu satu panggilan per faktur: ±1.000 panggilan per berkas, Tinjau ±4 menit
 * dan sering kena batas 8 panggilan/dtk Accurate.
 */
export const PER_PANGGILAN = 100;

/** Jalankan `kerja` atas tiap butir, paling banyak `n` berjalan bersamaan. `kerja` tidak boleh melempar (cariSatu menangkap sendiri). */
async function kolam<T>(items: T[], n: number, kerja: (item: T) => Promise<void>) {
    let berikut = 0;
    const pekerja = Array.from({ length: Math.min(Math.max(1, n), items.length) }, async () => {
        while (berikut < items.length) await kerja(items[berikut++]);
    });
    await Promise.all(pekerja);
}

/**
 * Baca banyak No. Nota sekaligus (PER_PANGGILAN per list.do, berurutan). `ketemu` = nomor masukan (dipangkas) → objek faktur yang nomornya
 * SAMA (tanpa peka huruf); nomor yang tidak ada di jawaban tidak ada di kedua peta (bukan galat). `galat` = nomor yang paketnya gagal dibaca
 * (melempar / bukan s:true / jawaban lebih dari satu halaman) → pemanggil tidak boleh menganggapnya "tidak ada".
 */
export async function bacaFakturSekaligus(nota: string[], accurateFetch: AccurateFetch, fields = FIELDS_FAKTUR) {
    const ketemu = new Map<string, Bebas>();
    const galat = new Map<string, string>();
    const unik = [...new Set(nota.map((n) => n.trim()).filter(Boolean))];
    for (let i = 0; i < unik.length; i += PER_PANGGILAN) {
        const paket = unik.slice(i, i + PER_PANGGILAN);
        const q: Record<string, unknown> = { fields, "filter.number.op": "EQUAL", "sp.pageSize": PER_PANGGILAN };
        paket.forEach((n, k) => { q[`filter.number.val[${k}]`] = n; });
        try {
            const res = await accurateFetch("/api/sales-invoice/list.do", "GET", q);
            if (res?.s !== true || !Array.isArray(res.d)) throw new Error(Array.isArray(res?.d) ? res.d.join("; ") : String(res?.error ?? "jawaban tidak terbaca"));
            if (Number(res.sp?.pageCount) > 1) throw new Error("jawaban lebih dari satu halaman");
            const per = new Map((res.d as Bebas[]).map((x) => [String(x?.number ?? "").trim().toUpperCase(), x]));
            for (const n of paket) { const x = per.get(n.toUpperCase()); if (x) ketemu.set(n, x); }
        } catch (e) {
            for (const n of paket) galat.set(n, e instanceof Error ? e.message : String(e));
        }
    }
    return { ketemu, galat };
}

const simpanFaktur = (peta: Map<string, Bebas>, debug: Map<string, Bebas>, no: string, invObj: Bebas, lookupSource: string) => {
    peta.set(no, {
        invoiceNo: invObj.number || no,
        branchId: invObj.branch?.id,
        branchName: invObj.branch?.name,
        // Pelanggan faktur di Accurate (bersufiks divisi, mis. C-DEL015-SZ): pelunasan wajib atas pelanggan ini.
        customerNo: invObj.customer?.customerNo || invObj.customer?.no || "",
        customerName: invObj.customer?.name || "",
        outstanding: invObj.primeOwing,
        lastPaymentDate: String(invObj.lastPaymentDate ?? "").trim(),
        // Tidak dibaca di mana pun: pencarian retur (satu-satunya pembaca, W:683-691) jalan SEBELUM peta ini diisi.
        charField1: invObj.charField1 || invObj.customer?.charField1 || "",
        lookupSource
    });
    debug.set(no, { found: true, lookupSource, matchedInvoiceNo: invObj.number || no, branchName: invObj.branch?.name || "", primeOwing: invObj.primeOwing });
};

export async function cariFaktur(invoiceNos: Set<string>, accurateFetch: AccurateFetch, konkurensi = KONKURENSI_CARI_FAKTUR) {
    const invoiceBranchMap = new Map<string, Bebas>();
    const invoiceLookupDebugMap = new Map<string, Bebas>();
    try {
        // Tahap 1: nomor persis, PER_PANGGILAN sekaligus.
        const { ketemu, galat } = await bacaFakturSekaligus([...invoiceNos], accurateFetch);
        for (const [no, x] of ketemu) simpanFaktur(invoiceBranchMap, invoiceLookupDebugMap, no, x, "NUMBER_EQUAL");
        // Tahap 2, per faktur dibatasi kolam `konkurensi`: nomor yang tidak persis sama (mis. salah ketik) → pencarian longgar lama; nomor dari
        // paket yang GAGAL dibaca → nomor persis satu per satu dulu (perilaku lama), agar satu galat tidak menahan PER_PANGGILAN baris sekaligus.
        const sisa = [...new Set([...invoiceNos].map((n) => n.trim()).filter(Boolean))].filter((n) => !ketemu.has(n));
        await kolam(sisa, konkurensi, async (invNo) => {
            const cleanInvNo = invNo.trim();
            try {
                let invObj: Bebas | null | undefined = null;
                let lookupSource = "NONE";
                const matchFn = (i: Bebas) => {
                    const rawApiInv = (i.number || "").toUpperCase();
                    const cInv = cleanInvNo.toUpperCase();
                    return rawApiInv.trim() === cInv || rawApiInv.trim().includes(cInv) || cInv.includes(rawApiInv.trim());
                };
                const invTailToken = cleanInvNo.split('/').pop()?.trim() || cleanInvNo;

                if (galat.has(cleanInvNo)) {
                    const exactRes = await accurateFetch('/api/sales-invoice/list.do', 'GET', {
                        fields: FIELDS_FAKTUR,
                        "filter.number.op": "EQUAL",
                        "filter.number.val": cleanInvNo
                    });
                    if (exactRes && exactRes.d && exactRes.d.length > 0) {
                        invObj = exactRes.d.find((item: Bebas) => String(item.number || "").trim().toUpperCase() === cleanInvNo.toUpperCase()) || exactRes.d[0];
                        if (invObj) lookupSource = "NUMBER_EQUAL";
                    }
                }

                if (!invObj) {
                    const res = await accurateFetch('/api/sales-invoice/list.do', 'GET', {
                        fields: FIELDS_FAKTUR,
                        "keyword": cleanInvNo
                    });

                    if (res && res.d && res.d.length > 0) {
                        // Mencegah pembajakan data! Pastikan tagihan yg ditarik adalah RELEVAN (Bukan faktur kesasar SHINZUI dll)
                        invObj = res.d.find(matchFn);
                        if (invObj) lookupSource = "KEYWORD_FULL";
                    }
                }

                // FALLBACK: Jika global keyword menyerah akibat slashes (/), tembak spesifik dengan CONTAIN
                if (!invObj) {
                    const fbRes = await accurateFetch('/api/sales-invoice/list.do', 'GET', {
                        fields: FIELDS_FAKTUR,
                        "filter.number.op": "CONTAIN",
                        "filter.number.val": cleanInvNo
                    });
                    if (fbRes && fbRes.d && fbRes.d.length > 0) {
                        invObj = fbRes.d.find(matchFn);
                        if (invObj) lookupSource = "NUMBER_CONTAIN_FULL";
                    }
                }

                if (!invObj && invTailToken && invTailToken !== cleanInvNo) {
                    const tailRes = await accurateFetch('/api/sales-invoice/list.do', 'GET', {
                        fields: FIELDS_FAKTUR,
                        "filter.number.op": "CONTAIN",
                        "filter.number.val": invTailToken
                    });
                    if (tailRes && tailRes.d && tailRes.d.length > 0) {
                        invObj = tailRes.d.find(matchFn)
                            || tailRes.d.find((item: Bebas) => String(item.number || "").toUpperCase().includes(invTailToken.toUpperCase()));
                        if (invObj) lookupSource = "NUMBER_CONTAIN_TAIL";
                    }
                }

                if (invObj) {
                    simpanFaktur(invoiceBranchMap, invoiceLookupDebugMap, cleanInvNo, invObj, lookupSource);
                } else {
                    invoiceLookupDebugMap.set(cleanInvNo, {
                        found: false,
                        lookupSource,
                        matchedInvoiceNo: "",
                        branchName: "",
                        primeOwing: null
                    });
                }
            } catch (e: unknown) {
                invoiceLookupDebugMap.set(cleanInvNo, {
                    found: false,
                    lookupSource: "ERROR",
                    matchedInvoiceNo: "",
                    branchName: "",
                    primeOwing: null,
                    error: (e as Bebas)?.message || String(e)
                });
            }
        });
    } catch (e) {
        console.error("Gagal menarik data cabang invoice", e);
    }
    return { invoiceBranchMap, invoiceLookupDebugMap };
}

/** Bacaan ulang satu faktur: `sisa` = primeOwing (null = tak terbaca / tak ada), `tanggal` = lastPaymentDate dd/mm/yyyy. */
export type FakturAccurate = { sisa: number | null; tanggal: string; tidakAda?: boolean; galat?: string };

/**
 * Rekonsiliasi akhir (pemilik 30 Nov 2026): baca ULANG sisa piutang + tanggal bayar terakhir tiap No. Nota sesudah Kirim, dengan pencarian
 * yang sama dengan Tinjau (PER_PANGGILAN nomor sekaligus, lalu pencarian longgar untuk yang tak persis sama). `lapor(selesai, total)` per
 * paket nomor persis. Baca-saja.
 */
export async function bacaSisaFaktur(nota: string[], accurateFetch: AccurateFetch, lapor?: (selesai: number, total: number) => void) {
    const unik = [...new Set(nota.map((n) => n.trim()).filter(Boolean))];
    let selesai = 0;
    const hitung: AccurateFetch = async (path, method, payload) => {
        try { return await accurateFetch(path, method, payload); } finally {
            const q = (payload ?? {}) as Record<string, unknown>;
            const n = Object.keys(q).filter((k) => k.startsWith("filter.number.val[")).length; // paket nomor persis (ulang satu-satu tidak dihitung)
            if (n) lapor?.(selesai += n, unik.length);
        }
    };
    const { invoiceBranchMap, invoiceLookupDebugMap } = await cariFaktur(new Set(unik), hitung);
    const hasil = new Map<string, FakturAccurate>();
    for (const no of unik) {
        const m = invoiceBranchMap.get(no);
        const dbg = invoiceLookupDebugMap.get(no);
        if (m) {
            const sisa = m.outstanding == null || Number.isNaN(Number(m.outstanding)) ? null : Number(m.outstanding);
            hasil.set(no, { sisa, tanggal: String(m.lastPaymentDate ?? ""), ...(sisa === null ? { galat: "sisa piutang kosong" } : {}) });
        } else if (dbg && dbg.found === false && dbg.lookupSource !== "ERROR") hasil.set(no, { sisa: null, tanggal: "", tidakAda: true });
        else hasil.set(no, { sisa: null, tanggal: "", galat: String(dbg?.error ?? "tanpa jawaban") });
    }
    return hasil;
}
