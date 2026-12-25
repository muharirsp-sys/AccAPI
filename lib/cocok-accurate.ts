/*
 * Tujuan: Salinan faktur, retur, pelanggan, dan barang harus berisi dokumen yang sama dengan Accurate (owner 25 Des 2026: "tidak boleh ada data palsu"). Sync list.do
 *   hanya menambah dan mengubah, jadi dokumen yang dihapus di Accurate selagi webhook mati tertinggal selamanya. Tiap hari jumlahnya dibandingkan (satu panggilan per
 *   bulan, atau per master); hanya yang berbeda ditelusuri sampai per hari lalu per dokumen. Daftar BUKAN bukti hapus: vonis tetap detail.do per dokumen.
 * Caller: app/api/cron/webhook-backfill (ikut `?hantu=sisa` tiap hari; `?hantu=semua` jalan sendiri). Uji: ./cocok-accurate-pg.test.ts.
 * Dependensi: lib/sync (AccuratePaginator, upsert*ById), db/schema. Main Functions: cocokkanAccurate.
 * Side Effects: HTTP baca ke Accurate; baris cache yang terbukti tiada dibuang, yang belum ada atau berubah diisi. Tidak menulis ke Accurate.
 */
import { inArray, sql } from "drizzle-orm";
import { customer, item, salesInvoiceCache, salesReturnCache } from "@/db/schema";
import { db } from "@/lib/db";
import { AccurateInvoiceGoneError, AccuratePaginator, upsertMasterById, upsertSalesInvoiceById, upsertSalesReturnById, type AccurateCredentials } from "@/lib/sync";

const JENIS = {
    faktur: { jalur: "/sales-invoice/list.do", tabel: salesInvoiceCache, tanggal: true, ambil: (id: number, c: AccurateCredentials) => upsertSalesInvoiceById(id, c) as Promise<unknown> },
    retur: { jalur: "/sales-return/list.do", tabel: salesReturnCache, tanggal: true, ambil: (id: number, c: AccurateCredentials) => upsertSalesReturnById(id, true, c) as Promise<unknown> },
    pelanggan: { jalur: "/customer/list.do", tabel: customer, tanggal: false, ambil: (id: number, c: AccurateCredentials) => upsertMasterById("customer", id, c, "pencocokan") as Promise<unknown> },
    barang: { jalur: "/item/list.do", tabel: item, tanggal: false, ambil: (id: number, c: AccurateCredentials) => upsertMasterById("item", id, c, "pencocokan") as Promise<unknown> },
} as const;
export type JenisCocok = keyof typeof JENIS;
/** Selisih lebih dari ini = daftar Accurate terpotong atau database lain: berhenti tanpa memeriksa dan tanpa membuang apa pun. */
const SELISIH_MAKS = 200;
export type HasilCocok = { salinan: number; accurate: number; dibuang: number[]; diisi: number[]; gagal: Array<{ id: number; error: string }>; terlaluBanyak?: number; calon?: { lebih: number[]; kurang: number[] } };

const tidur = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const rentang = (jalur: string, dari: string, sampai: string) => `${jalur}?filter.transDate.op=BETWEEN&filter.transDate.val%5B0%5D=${encodeURIComponent(dari)}&filter.transDate.val%5B1%5D=${encodeURIComponent(sampai)}`;

async function jumlah(jalur: string, creds: AccurateCredentials, tunggu: (ms: number) => Promise<void>): Promise<number> {
    for await (const h of AccuratePaginator(jalur, creds, 1, "id", tunggu)) { await tunggu(150); return h.totalRows; }
    return 0;
}
async function daftarId(jalur: string, creds: AccurateCredentials, tunggu: (ms: number) => Promise<void>): Promise<Set<number>> {
    const ids = new Set<number>();
    for await (const h of AccuratePaginator(`${jalur}${jalur.includes("?") ? "&" : "?"}sp.sort=id%7Casc`, creds, 1, "id", tunggu)) for (const r of h.data) ids.add(Number(r.id));
    return ids;
}

/** `cekSaja` = hanya melaporkan calonnya. ponytail: satu dokumen terhapus dan satu belum ada pada bulan yang sama saling menutupi jumlahnya; sync 4x sehari mengisi yang belum ada, jadi terlihat di putaran berikutnya. */
export async function cocokkanJenis(jenis: JenisCocok, creds: AccurateCredentials, opsi: { cekSaja?: boolean; tunggu?: (ms: number) => Promise<void> } = {}): Promise<HasilCocok> {
    const { jalur, tabel, tanggal, ambil } = JENIS[jenis], tunggu = opsi.tunggu ?? tidur;
    const lebih: number[] = [], kurang: number[] = [];
    const bandingkan = (cache: readonly number[], acc: ReadonlySet<number>) => { const c = new Set(cache); lebih.push(...cache.filter((id) => !acc.has(id))); kurang.push(...[...acc].filter((id) => !c.has(id))); };
    let salinan = 0, accurate = 0;
    if (tanggal) {
        const t = tabel as typeof salesInvoiceCache;
        const perHari = (await db.execute(sql`SELECT trans_date AS tgl, count(*)::int AS n FROM ${t} WHERE trans_date ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$' GROUP BY 1`)).rows as Array<{ tgl: string; n: number }>;
        const hari = new Map(perHari.map((r) => [r.tgl, r.n])), bulan = Map.groupBy(perHari, (r) => r.tgl.slice(3));
        for (const [b, isi] of bulan) {
            const n = isi.reduce((a, r) => a + r.n, 0), akhir = new Date(Date.UTC(Number(b.slice(3)), Number(b.slice(0, 2)), 0)).getUTCDate(), acc = await jumlah(rentang(jalur, `01/${b}`, `${akhir}/${b}`), creds, tunggu);
            salinan += n; accurate += acc;
            if (n === acc) continue;
            for (let d = 1; d <= akhir; d++) {
                const tgl = `${String(d).padStart(2, "0")}/${b}`, url = rentang(jalur, tgl, tgl);
                if (await jumlah(url, creds, tunggu) === (hari.get(tgl) ?? 0)) continue;
                const acc1 = await daftarId(url, creds, tunggu);
                bandingkan((await db.select({ id: t.id }).from(t).where(sql`${t.transDate} = ${tgl}`)).map((r) => r.id), acc1);
            }
        }
    } else {
        const ids = (await db.select({ id: tabel.id }).from(tabel)).map((r) => r.id);
        salinan = ids.length; accurate = await jumlah(jalur, creds, tunggu);
        if (salinan !== accurate) bandingkan(ids, await daftarId(jalur, creds, tunggu));
    }
    // Tanggal dokumen yang diubah di Accurate muncul dua kali: "lebih" di tanggal lama dan "kurang" di tanggal baru.
    const calon = [...new Set([...lebih, ...kurang])], hasil: HasilCocok = { salinan, accurate, dibuang: [], diisi: [], gagal: [] };
    if (calon.length > SELISIH_MAKS) return { ...hasil, terlaluBanyak: calon.length };
    if (opsi.cekSaja) return { ...hasil, calon: { lebih, kurang } };
    for (const id of calon) {
        try { await ambil(id, creds); }
        catch (e) { if (!(e instanceof AccurateInvoiceGoneError)) hasil.gagal.push({ id, error: e instanceof Error ? e.message : String(e) }); }
        await tunggu(150);
    }
    // Dibaca dari cache, bukan dari jawaban per dokumen: yang dilaporkan "dibuang" memang sudah tidak ada.
    const ada = new Set(calon.length ? (await db.select({ id: tabel.id }).from(tabel).where(inArray(tabel.id, calon))).map((r) => r.id) : []);
    hasil.dibuang = lebih.filter((id) => !ada.has(id));
    hasil.diisi = kurang.filter((id) => ada.has(id));
    return hasil;
}

/** Keempat jenis berurutan. Satu jenis yang gagal dibaca tidak menghentikan yang lain. `cocok` = semuanya terbaca dan tidak ada yang tertinggal. */
export async function cocokkanAccurate(creds: AccurateCredentials, opsi: { cekSaja?: boolean; tunggu?: (ms: number) => Promise<void> } = {}): Promise<{ cocok: boolean; jenis: Partial<Record<JenisCocok, HasilCocok | { error: string }>> }> {
    const dbFaktur = String(process.env.ACCURATE_INVOICE_DB_ID || "").trim();
    if (!dbFaktur || String(creds.databaseId ?? "") !== dbFaktur) throw new Error(`Database sesi sinkron ${creds.databaseId ?? "?"} bukan database faktur ${dbFaktur || "(ACCURATE_INVOICE_DB_ID kosong)"}`);
    const jenis: Partial<Record<JenisCocok, HasilCocok | { error: string }>> = {};
    let cocok = true;
    for (const j of Object.keys(JENIS) as JenisCocok[]) {
        try {
            const h = jenis[j] = await cocokkanJenis(j, creds, opsi);
            if (h.gagal.length || h.terlaluBanyak || h.calon?.lebih.length || h.calon?.kurang.length) cocok = false;
            if (h.dibuang.length || h.diisi.length || !cocok) console.log(`[cocok] ${j}: salinan ${h.salinan}, Accurate ${h.accurate}, dibuang ${h.dibuang.length}, diisi ${h.diisi.length}, gagal ${h.gagal.length}${h.terlaluBanyak ? `, DIHENTIKAN: selisih ${h.terlaluBanyak} dokumen` : ""}`);
        } catch (e) { cocok = false; jenis[j] = { error: e instanceof Error ? e.message : String(e) }; console.error(`[cocok] ${j} gagal: ${jenis[j].error}`); }
    }
    return { cocok, jenis };
}
