/*
 * Tujuan: Cermin Sales Order Accurate yang belum difakturkan (tabel stok_so, owner Q168, Q1065) dan catatan barang kosong (stok_kosong, Q326). SO tidak
 *   mengurangi stok gudang di Accurate; begitu difakturkan stoknya turun dan baris SO-nya tertutup, jadi baris yang masih terbuka = tepat yang belum dikurangkan.
 * Caller: app/api/webhook/accurate/route.ts (segarkanSo), instrumentation.ts (mulaiJadwalStok), app/api/stok (soLama). Uji: ./stok-pg.test.ts, ./so.test.ts.
 * Dependensi: lib/accurate-baca, lib/accurate-session, lib/sync (fetchAccurate), ./aturan. Main Functions: barisSo, segarkanSo, cocokkanSo, soLama, sapuKosong,
 *   mulaiJadwalStok. Side Effects: HTTP GET Accurate; tulis stok_so, stok_kosong, sync_state('so_terbuka').
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { ambil, daftar, hariIniWita, keAccurate, type Obj } from "@/lib/accurate-baca";
import { resolveSyncCredentials } from "@/lib/accurate-session";
import { pelangkah, terjadwal } from "@/lib/otomatis/catat";
import { sebabGalat } from "@/lib/sebab-galat";
import { fetchAccurate, type AccurateCredentials } from "@/lib/sync";
import { JEDA_COCOK_MS, MASA_HARI, MODUL_SO } from "./aturan";

const TERBUKA = ["QUEUE", "WAITING"], HARI_LAKU = 90;
const iso = (d: unknown) => /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(d ?? ""))?.slice(1).reverse().join("-") ?? null;
const mundur = (tanggal: string, n: number) => new Date(Date.parse(tanggal) - n * 86_400_000).toISOString().slice(0, 10);
const teks = (o: unknown, k: string) => String((o as Obj | null)?.[k] ?? "").trim();

export type BarisSo = { barisId: number; soNo: string; tanggal: string; customerNo: string; toko: string; itemNo: string; gudang: string; sisa: number };
/**
 * detail.do Sales Order -> baris yang belum difakturkan, dalam satuan dasar (quantityDefault dikurangi shipQuantity). Kosong bila SO-nya selesai, ditutup, atau
 * masih draf. null = bentuknya tidak dikenal: pemanggil menolak, tidak menganggap SO itu kosong.
 */
export function barisSo(d: Obj): BarisSo[] | null {
    const tanggal = iso(d.transDate), soNo = teks(d, "number");
    if (!tanggal || !soNo || !Array.isArray(d.detailItem) || typeof d.status !== "string") return null;
    if (!TERBUKA.includes(d.status)) return [];
    const hasil: BarisSo[] = [];
    for (const L of d.detailItem as Obj[]) {
        if (L.closed === true || L.manualClosed === true) continue;
        const pesan = L.quantityDefault, kirim = L.shipQuantity ?? 0, itemNo = teks(L.item, "no");
        if (typeof pesan !== "number" || typeof kirim !== "number" || typeof L.id !== "number" || !itemNo) return null;
        const sisa = Math.round((pesan - kirim) * 1e4) / 1e4;
        if (sisa > 0) hasil.push({ barisId: L.id, soNo, tanggal, customerNo: teks(d.customer, "customerNo"), toko: teks(d.customer, "name"), itemNo, gudang: teks(L.warehouse, "name"), sisa });
    }
    return hasil;
}

/** Ganti baris satu SO sekaligus. `dibaca` = saat bacaannya dimulai: bacaan yang lebih tua tidak menimpa yang lebih baru. */
async function gantiSo(id: number, baris: readonly BarisSo[], dibaca: Date): Promise<void> {
    await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('stok_so'), ${id % 2_147_483_647}::int)`);
        const { rows: [baru] } = await tx.execute(sql`SELECT 1 FROM stok_so WHERE so_id = ${id} AND dibaca_pada > ${dibaca.toISOString()}::timestamptz LIMIT 1`);
        if (baru) return;
        await tx.execute(sql`DELETE FROM stok_so WHERE so_id = ${id}`);
        for (const b of baris) await tx.execute(sql`INSERT INTO stok_so (so_id, baris_id, so_no, tanggal, customer_no, toko, item_no, gudang, sisa, dibaca_pada)
            VALUES (${id}, ${b.barisId}, ${b.soNo}, ${b.tanggal}::date, ${b.customerNo}, ${b.toko}, ${b.itemNo}, ${b.gudang}, ${b.sisa}, ${dibaca.toISOString()}::timestamptz)`);
    });
}

/**
 * Satu SO dari webhook. Dihapus = barisnya langsung hilang; ini hanya cermin, pencocokan berikutnya membetulkan.
 * ponytail: dua kiriman SO yang sama yang selesai terbalik bisa memunculkan lagi baris yang baru tertutup. Dibetulkan pencocokan (paling lama JEDA_COCOK_MS).
 */
export async function segarkanSo(id: number, dihapus: boolean, creds: AccurateCredentials): Promise<{ kind: "sales_order"; id: number; code: string }> {
    const mulai = new Date();
    if (dihapus) { await gantiSo(id, [], mulai); return { kind: "sales_order", id, code: "dihapus" }; }
    const res = await fetchAccurate(creds, `/sales-order/detail.do?id=${id}`);
    if (!res.ok) throw new Error(`detail.do SO ${id}: HTTP ${res.status}`);
    const body = await res.json() as { s?: unknown; d?: unknown } | null, d = body?.s === true && body.d ? body.d as Obj : null, baris = d && barisSo(d);
    if (!d || !baris) throw new Error(`detail.do SO ${id}: jawaban tidak terbaca`);
    await gantiSo(id, baris, mulai);
    return { kind: "sales_order", id, code: teks(d, "number") };
}

const daftarTerbuka = async (creds: AccurateCredentials, tanggal: Record<string, string>) =>
    (await Promise.all(TERBUKA.map((s) => daftar(creds, "/sales-order/list.do", { fields: "id,number,transDate,percentShipped,customer,branch", "filter.status.op": "EQUAL", "filter.status.val": s, ...tanggal })))).flat();

/** Baca ulang semua SO terbuka dalam masa berlaku; baris yang SO-nya tidak lagi terbuka dibuang. SO yang gagal dibaca dibiarkan seperti semula dan dihitung. */
export async function cocokkanSo(creds: AccurateCredentials, hariIni = hariIniWita()): Promise<{ so: number; gagal: number }> {
    const mulai = new Date(), dari = mundur(hariIni, MASA_HARI);
    const buka = [...new Set((await daftarTerbuka(creds, { "filter.transDate.op": "GREATER_EQUAL_THAN", "filter.transDate.val": keAccurate(dari) })).map((r) => Number(r.id)))];
    let gagal = 0;
    for (const id of buka) {
        const dibaca = new Date();
        try {
            const baris = barisSo((await ambil(creds, "/sales-order/detail.do", { id: String(id) })).d as Obj);
            if (!baris) throw new Error("bentuk tidak dikenal");
            await gantiSo(id, baris, dibaca);
        } catch (e) { gagal++; console.error(`[stok] SO ${id} gagal dibaca: ${sebabGalat(e)}`); }
    }
    // `dibaca_pada < mulai`: SO yang masuk lewat webhook sesudah daftar ini diambil tidak ikut terbuang.
    await db.execute(sql`DELETE FROM stok_so WHERE dibaca_pada < ${mulai.toISOString()}::timestamptz AND NOT (so_id = ANY(${sql.param(buka)}::bigint[]))`);
    if (gagal === 0 || gagal < buka.length / 2) await db.execute(sql`INSERT INTO sync_state (module, last_sync_timestamp, status, updated_at) VALUES (${MODUL_SO}, ${mulai.toISOString()}, 'idle', now())
        ON CONFLICT (module) DO UPDATE SET last_sync_timestamp = excluded.last_sync_timestamp, status = 'idle', updated_at = now()`);
    return { so: buka.length, gagal };
}

export type SoLama = { id: number; nomor: string; tanggal: string; toko: string; divisi: string; terkirim: number };
/** SO yang lewat masa berlaku tetapi masih terbuka di Accurate, langsung dari Accurate: tidak lagi mengurangi stok dan perlu ditutup orang di sana. */
export async function soLama(creds: AccurateCredentials, hariIni = hariIniWita()): Promise<SoLama[]> {
    const rows = await daftarTerbuka(creds, { "filter.transDate.op": "LESS_THAN", "filter.transDate.val": keAccurate(mundur(hariIni, MASA_HARI)) });
    return rows.map((r) => ({ id: Number(r.id), nomor: teks(r, "number"), tanggal: iso(r.transDate) ?? "", toko: teks(r.customer, "name"), divisi: teks(r.branch, "name"), terkirim: Number(r.percentShipped) || 0 }))
        .sort((a, b) => a.tanggal.localeCompare(b.tanggal));
}

/** Barang yang laku 90 hari terakhir dan stoknya habis = satu rentang kosong; berisi lagi = rentangnya ditutup. Barang yang stoknya belum terbaca tidak dinilai. */
export async function sapuKosong(hariIni = hariIniWita()): Promise<{ mulai: number; selesai: number }> {
    const tutup = await db.execute(sql`UPDATE stok_kosong k SET selesai = greatest(now(), k.mulai) FROM item i WHERE k.selesai IS NULL AND i.no = k.item_no AND (i.quantity > 0 OR i.suspended OR i.branch_id IS NULL)`);
    const buka = await db.execute(sql`INSERT INTO stok_kosong (item_no) SELECT i.no FROM item i WHERE NOT i.suspended AND i.branch_id IS NOT NULL AND i.quantity <= 0
        AND i.no IN (SELECT item_no FROM omzet_barang_hari WHERE tanggal > ${mundur(hariIni, HARI_LAKU)}::date AND qty > 0) ON CONFLICT DO NOTHING`);
    return { mulai: buka.rowCount ?? 0, selesai: tutup.rowCount ?? 0 };
}

const JEDA_PERIKSA_MS = 10 * 60_000;
const putar = pelangkah("stok");
async function putaranStok(): Promise<string[] | null> {
    const { salah, baik, hasil } = putar();
    const { rows: [s] } = await db.execute(sql`SELECT last_sync_timestamp AS t FROM sync_state WHERE module = ${MODUL_SO}`);
    if (Date.now() - Date.parse(String(s?.t ?? "1970-01-01T00:00:00Z")) < JEDA_COCOK_MS) return hasil();
    await sapuKosong();
    const a = await resolveSyncCredentials();
    if (!a.creds) { salah("masuk Accurate", a.error); return hasil(); }
    baik("masuk Accurate");
    const h = await cocokkanSo(a.creds);
    console.log(`[stok] ${h.so} SO terbuka dicocokkan, ${h.gagal} gagal`);
    if (h.gagal) salah(`Sales Order (${h.gagal} gagal)`); else baik("Sales Order");
    return hasil();
}
const g = globalThis as { __jadwalStok?: ReturnType<typeof setInterval>; __stokJalan?: boolean };
/** Tiap 10 menit diperiksa; dicocokkan bila bacaan terakhir lebih dari 3 jam lalu. Di antaranya webhook SALES_ORDER yang menyegarkan. */
export function mulaiJadwalStok() {
    if (g.__jadwalStok) return;
    g.__jadwalStok = setInterval(() => {
        if (g.__stokJalan) return;
        g.__stokJalan = true;
        void terjadwal("stok", putaranStok).catch((e) => console.error("[stok] jadwal gagal", sebabGalat(e))).finally(() => { g.__stokJalan = false; });
    }, JEDA_PERIKSA_MS);
    g.__jadwalStok.unref?.();
}
