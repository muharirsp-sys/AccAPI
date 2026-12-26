/*
 * Tujuan: Salinan faktur, retur, pelanggan, dan barang harus berisi dokumen yang sama dengan Accurate (owner 25 Des 2026: "tidak boleh ada data palsu"). Sync list.do
 *   hanya menambah dan mengubah, jadi dokumen yang dihapus di Accurate selagi webhook mati tertinggal selamanya. Tiap hari jumlahnya dibandingkan (satu panggilan per
 *   bulan, atau per master); hanya yang berbeda ditelusuri sampai per hari lalu per dokumen. Daftar BUKAN bukti hapus: vonis tetap detail.do per dokumen. Sesudahnya kedua
 *   jumlah dibaca ulang tanpa saringan tanggal, jadi "cocok" hanya dikatakan bila jumlahnya memang sama.
 * Caller: app/api/cron/webhook-backfill (ikut `?hantu=sisa` tiap hari; `?hantu=semua` jalan sendiri). Uji: ./cocok-accurate-pg.test.ts.
 * Dependensi: lib/sync (AccuratePaginator, upsert*ById), db/schema. Main Functions: cocokkanAccurate.
 * Side Effects: HTTP baca ke Accurate; baris cache yang terbukti tiada dibuang, yang belum ada atau berubah diisi. Tidak menulis ke Accurate,
 *   kecuali pelanggan terlindungi yang ikut diisi dengan batas tercentang: batasnya dilepas (lepasTerlindungi, owner 19 Nov 2026), sama dengan jalur webhook. `cekSaja` tidak pernah.
 */
import { inArray, sql } from "drizzle-orm";
import { customer, item, salesInvoiceCache, salesReturnCache } from "@/db/schema";
import { hariIniWita } from "@/lib/tampil";
import { db } from "@/lib/db";
import { AccurateInvoiceGoneError, AccuratePaginator, upsertMasterById, upsertSalesInvoiceById, upsertSalesReturnById, type AccurateCredentials } from "@/lib/sync";

const JENIS = {
    faktur: { jalur: "/sales-invoice/list.do", tabel: salesInvoiceCache, tanggal: true, ambil: (id: number, c: AccurateCredentials) => upsertSalesInvoiceById(id, c) as Promise<unknown> },
    retur: { jalur: "/sales-return/list.do", tabel: salesReturnCache, tanggal: true, ambil: (id: number, c: AccurateCredentials) => upsertSalesReturnById(id, true, c) as Promise<unknown> },
    pelanggan: { jalur: "/customer/list.do", tabel: customer, tanggal: false, ambil: (id: number, c: AccurateCredentials) => upsertMasterById("customer", id, c, "pencocokan") as Promise<unknown> },
    barang: { jalur: "/item/list.do", tabel: item, tanggal: false, ambil: (id: number, c: AccurateCredentials) => upsertMasterById("item", id, c, "pencocokan") as Promise<unknown> },
} as const;
export type JenisCocok = keyof typeof JENIS;
/** Selisih lebih dari ini = daftar Accurate terpotong atau database lain: penelusuran langsung berhenti tanpa membuang apa pun, dan orang yang memeriksa. */
const SELISIH_MAKS = 200;
const BULAN_TERAKHIR = 24;
/** Sesudah sekian gagal berturut-turut daftarnya dibaca lagi: bila itu pun gagal, Accurate sedang bermasalah dan jenis itu berhenti. Batas waktunya untuk detail.do yang macet sementara daftarnya hidup. */
const GAGAL_BERUNTUN_MAKS = 5, WAKTU_MAKS = 20 * 60_000;
/** `salinan` dan `accurate` = jumlah seluruh dokumen SESUDAH pencocokan; null = Accurate tidak menjawab. `dibetulkan` = ada di keduanya, tetapi tanggalnya sudah diubah di Accurate. */
export type HasilCocok = { salinan: number; accurate: number | null; dibuang: number[]; diisi: number[]; dibetulkan: number[]; gagal: Array<{ id: number; error: string }>; terlaluBanyak?: true; calon?: { lebih: number[]; kurang: number[] } };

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

/** `cekSaja` = hanya melaporkan calonnya. ponytail: satu dokumen terhapus dan satu belum ada pada bulan yang sama saling menutupi jumlahnya (jumlah totalnya pun sama); sync 4x sehari mengisi yang belum ada, jadi terlihat di putaran berikutnya. */
export async function cocokkanJenis(jenis: JenisCocok, creds: AccurateCredentials, opsi: { cekSaja?: boolean; tunggu?: (ms: number) => Promise<void> } = {}): Promise<HasilCocok> {
    const { jalur, tabel, tanggal, ambil } = JENIS[jenis], tunggu = opsi.tunggu ?? tidur;
    const lebih: number[] = [], kurang: number[] = [];
    const bandingkan = (cache: readonly number[], acc: ReadonlySet<number>) => { const c = new Set(cache); lebih.push(...cache.filter((id) => !acc.has(id))); kurang.push(...[...acc].filter((id) => !c.has(id))); };
    // Dokumen yang tanggalnya diubah di Accurate muncul di keduanya: "lebih" di tanggal lama dan "kurang" di tanggal baru.
    const semua = () => [...new Set([...lebih, ...kurang])], banyak = () => semua().length > SELISIH_MAKS;
    if (tanggal) {
        const t = tabel as typeof salesInvoiceCache;
        const perHari = (await db.execute(sql`SELECT trans_date AS tgl, count(*)::int AS n FROM ${t} WHERE trans_date ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$' GROUP BY 1`)).rows as Array<{ tgl: string; n: number }>;
        const hari = new Map(perHari.map((r) => [r.tgl, r.n])), perBulan = new Map<string, number>();
        for (const r of perHari) perBulan.set(r.tgl.slice(6) + r.tgl.slice(3, 5), (perBulan.get(r.tgl.slice(6) + r.tgl.slice(3, 5)) ?? 0) + r.n);
        // Tanpa tanggal yang sah tidak bisa ditelusuri per bulan: langsung ditanyakan satu per satu.
        lebih.push(...(await db.select({ id: t.id }).from(t).where(sql`${t.transDate} IS NULL OR ${t.transDate} !~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$'`).limit(SELISIH_MAKS + 1)).map((r) => r.id));
        // Bulan yang ada di salinan, ditambah BULAN_TERAKHIR walau di salinan masih kosong. Dokumen di luar itu tetap ketahuan dari jumlah totalnya.
        const [y, m] = hariIniWita().split("-").map(Number), terakhir = Array.from({ length: BULAN_TERAKHIR }, (_, i) => new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7).replace("-", ""));
        telusur: for (const ym of [...new Set([...perBulan.keys(), ...terakhir])].sort()) {
            const b = `${ym.slice(4)}/${ym.slice(0, 4)}`, n = perBulan.get(ym) ?? 0, akhir = new Date(Date.UTC(Number(b.slice(3)), Number(b.slice(0, 2)), 0)).getUTCDate(), acc = await jumlah(rentang(jalur, `01/${b}`, `${akhir}/${b}`), creds, tunggu);
            if (n === acc) continue;
            for (let d = 1; d <= akhir; d++) {
                const tgl = `${String(d).padStart(2, "0")}/${b}`, url = rentang(jalur, tgl, tgl);
                if (await jumlah(url, creds, tunggu) === (hari.get(tgl) ?? 0)) continue;
                const acc1 = await daftarId(url, creds, tunggu);
                bandingkan((await db.select({ id: t.id }).from(t).where(sql`${t.transDate} = ${tgl}`)).map((r) => r.id), acc1);
                if (banyak()) break telusur;
            }
        }
    } else {
        const ids = (await db.select({ id: tabel.id }).from(tabel)).map((r) => r.id);
        if (ids.length !== await jumlah(jalur, creds, tunggu)) bandingkan(ids, await daftarId(jalur, creds, tunggu));
    }
    const calon = semua(), total = async () => ({ salinan: (await db.select({ n: sql<number>`count(*)::int` }).from(tabel))[0].n, accurate: await jumlah(jalur, creds, tunggu).catch(() => null) });
    const kosong = { dibuang: [], diisi: [], dibetulkan: [], gagal: [] };
    if (banyak()) return { ...await total(), ...kosong, terlaluBanyak: true };
    if (opsi.cekSaja) return { ...await total(), ...kosong, calon: { lebih, kurang } };
    const batas = Date.now() + WAKTU_MAKS; let berhenti = "";
    const periksa = async (antre: readonly number[]) => {
        const gagal: HasilCocok["gagal"] = []; let beruntun = 0;
        for (const id of antre) {
            if (Date.now() > batas) berhenti ||= "Belum diperiksa: waktunya habis";
            if (berhenti) { gagal.push({ id, error: berhenti }); continue; }
            const e = await ambil(id, creds).then(() => null, (x: unknown) => (x instanceof AccurateInvoiceGoneError ? null : x ?? "gagal"));
            await tunggu(150);
            if (e === null) { beruntun = 0; continue; }
            gagal.push({ id, error: e instanceof Error ? e.message : String(e) });
            if (++beruntun % GAGAL_BERUNTUN_MAKS === 0) await jumlah(jalur, creds, tunggu).catch(() => { berhenti = "Belum diperiksa: Accurate berhenti menjawab"; });
        }
        return gagal;
    };
    // HTTP 429 dan gangguan sesaat: yang gagal dicoba sekali lagi.
    let gagal = await periksa(calon);
    if (gagal.length && !berhenti) { await tunggu(10_000); gagal = await periksa(gagal.map((g) => g.id)); }
    // Dibaca dari cache, bukan dari jawaban per dokumen: yang dilaporkan "dibuang" memang sudah tidak ada.
    const beres = calon.filter((id) => !gagal.some((g) => g.id === id)), ada = new Set(beres.length ? (await db.select({ id: tabel.id }).from(tabel).where(inArray(tabel.id, beres))).map((r) => r.id) : []);
    const pindah = new Set(lebih.filter((id) => kurang.includes(id)));
    // Dokumen yang baru dibuat bisa belum sampai lewat webhook: jumlah yang masih berbeda dibaca sekali lagi.
    let akhir = await total();
    if (akhir.salinan !== akhir.accurate) { await tunggu(60_000); akhir = await total(); }
    return { ...akhir, dibuang: beres.filter((id) => !ada.has(id) && lebih.includes(id)), diisi: beres.filter((id) => ada.has(id) && kurang.includes(id) && !pindah.has(id)), dibetulkan: beres.filter((id) => ada.has(id) && pindah.has(id)), gagal };
}

/** Keempat jenis berurutan. Satu jenis yang gagal dibaca tidak menghentikan yang lain. `cocok` = semuanya terbaca, tidak ada yang gagal, dan jumlah akhirnya sama. */
export async function cocokkanAccurate(creds: AccurateCredentials, opsi: { cekSaja?: boolean; tunggu?: (ms: number) => Promise<void> } = {}): Promise<{ cocok: boolean; jenis: Partial<Record<JenisCocok, HasilCocok | { error: string }>> }> {
    const dbFaktur = String(process.env.ACCURATE_INVOICE_DB_ID || "").trim();
    if (!dbFaktur || String(creds.databaseId ?? "") !== dbFaktur) throw new Error(`Database sesi sinkron ${creds.databaseId ?? "?"} bukan database faktur ${dbFaktur || "(ACCURATE_INVOICE_DB_ID kosong)"}`);
    const jenis: Partial<Record<JenisCocok, HasilCocok | { error: string }>> = {};
    let cocok = true;
    for (const j of Object.keys(JENIS) as JenisCocok[]) {
        try {
            const h = jenis[j] = await cocokkanJenis(j, creds, opsi);
            const sama = h.salinan === h.accurate && !h.gagal.length && !h.terlaluBanyak && !h.calon?.lebih.length && !h.calon?.kurang.length, ubah = h.dibuang.length + h.diisi.length + h.dibetulkan.length;
            if (!sama) cocok = false;
            if (!sama || ubah) (sama ? console.log : console.error)(`[cocok] ${j}: salinan ${h.salinan}, Accurate ${h.accurate ?? "tidak menjawab"}, dibuang ${h.dibuang.length}, diisi ${h.diisi.length}, dibetulkan ${h.dibetulkan.length}, gagal ${h.gagal.length}${h.terlaluBanyak ? `, DIHENTIKAN: selisih lebih dari ${SELISIH_MAKS} dokumen` : ""}`);
        } catch (e) { cocok = false; jenis[j] = { error: e instanceof Error ? e.message : String(e) }; console.error(`[cocok] ${j} gagal: ${jenis[j].error}`); }
    }
    return { cocok, jenis };
}
