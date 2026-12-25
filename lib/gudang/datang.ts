/*
 * Tujuan: Barang datang yang dihitung petugas (owner Q152, Q155-Q157): dicatat per barang, dicocokkan dengan LPB Accurate, dan selisihnya diselesaikan oleh bagian penyebabnya.
 * Caller: app/api/gudang. Uji: ./gudang-pg.test.ts. Dependensi: ./aturan, ./cermin, ./db. Main Functions: simpanDatang, daftarDatang, rinciDatang, pasangLpb, tuntasDatang, lpbTanpaCatatan.
 * Side Effects: tulis gudang_datang, gudang_datang_barang, gudang_isi, gudang_masalah, kontrol_audit_log. Tidak menulis ke Accurate.
 */
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { barangSementara, gudangDatang, gudangDatangBarang, gudangLpb, gudangRak } from "@/db/schema";
import { db } from "@/lib/db";
import { PENYEBAB, SEBAB_MASALAH, aturanBarang, bandingLpb, lpbCocok, teks, uraiDatang, type BandingLpb, type Penyebab, type StatusDatang } from "./aturan";
import { catatIsiDatang, ikutiLpb, jadiResmi, kunciBarang, lpbSekitar, type LpbRingkas } from "./cermin";
import { baris, daftarAturan, daftarGudang, isiSama, jejak, muatBarang, rakSah, SUDAH_ADA, teksJumlah, tolak, type Aktor, type Tolak } from "./db";

export async function simpanDatang(v: unknown, hariIni: string, a: Aktor): Promise<Tolak | { id: string; status: StatusDatang; lpb: string | null }> {
    const u = uraiDatang(v, hariIni);
    if ("error" in u) return tolak(400, u.error);
    const { barang, ...kepala } = u.isi, aturan = await daftarAturan();
    if (!(await daftarGudang()).includes(kepala.gudang)) return tolak(400, "Gudang tidak dikenal.");
    const h = await db.transaction(async (tx): Promise<Tolak | null> => {
        const [ada] = await tx.select().from(gudangDatang).where(eq(gudangDatang.id, kepala.id));
        if (ada) {
            const lama = await tx.select().from(gudangDatangBarang).where(eq(gudangDatangBarang.datangId, ada.id)).orderBy(asc(gudangDatangBarang.baris));
            // Kode barang sementara bisa sudah tersambung sejak kiriman pertama.
            return isiSama(ada, kepala) && lama.length === barang.length && barang.every((b, i) => isiSama(lama[i], { ...b, itemNo: b.itemNo || lama[i].itemNo })) ? null : SUDAH_ADA;
        }
        const master = await muatBarang(barang.map((b) => b.itemNo).filter(Boolean), tx), idSementara = barang.flatMap((b) => (b.sementaraId ? [b.sementaraId] : []));
        const sementara = new Map((idSementara.length ? await tx.select().from(barangSementara).where(sql`${barangSementara.id} = ANY(${sql.param(idSementara)}::bigint[]) AND ${barangSementara.status} <> 'batal'`) : []).map((s) => [s.id, s]));
        for (const [i, b] of barang.entries()) {
            const m = master.get(b.itemNo), s = b.sementaraId ? sementara.get(b.sementaraId) : undefined, nama = m?.nama ?? s?.nama;
            if (!nama) return tolak(400, `Baris ${i + 1}: barang tidak ditemukan.`);
            const w = aturanBarang(aturan, m?.divisi ?? kepala.divisi, m?.kategori ?? "");
            if (w.wajibTanggal && !b.kedaluwarsa) return tolak(400, `Baris ${i + 1} (${nama}): isi tanggal kedaluwarsanya.`);
            if (w.wajibBatch && !b.batch) return tolak(400, `Baris ${i + 1} (${nama}): isi nomor batchnya.`);
        }
        if (!(await rakSah(tx, kepala.gudang, barang.map((b) => b.rakId)))) return tolak(400, "Ada rak yang tidak ada di gudang ini.");
        for (const no of [...new Set(barang.map((b) => b.itemNo).filter(Boolean))].sort()) await kunciBarang(tx, kepala.gudang, no);
        const [d] = await tx.insert(gudangDatang).values({ ...kepala, olehId: a.id, olehNama: a.nama, pada: new Date() }).returning();
        // Barang sementara yang kodenya sudah final langsung memakai kode itu.
        const rows = await tx.insert(gudangDatangBarang).values(barang.map((b, i) => { const s = b.sementaraId ? sementara.get(b.sementaraId) : undefined; return { ...b, datangId: d.id, baris: i + 1, itemNo: b.itemNo || s?.itemNo || null, nama: master.get(b.itemNo)?.nama ?? s!.nama }; })).returning();
        await catatIsiDatang(tx, d, rows, false);
        await jejak(tx, "datang", d.id, "simpan", a, { gudang: d.gudang, divisi: d.divisi, tanggal: d.tanggal, baris: rows.length });
        return null;
    });
    if (h) return h;
    await ikutiLpb(kepala.id);
    const [d] = await db.select({ status: gudangDatang.status, lpb: gudangDatang.lpbNo }).from(gudangDatang).where(eq(gudangDatang.id, kepala.id));
    return { id: kepala.id, ...d };
}

export type BarisDaftarDatang = { id: string; tanggal: string; divisi: string; suratJalan: string; status: StatusDatang; lpbNo: string | null; oleh: string; barang: number };
export const daftarDatang = (gudang: string) => baris<BarisDaftarDatang>(sql`SELECT d.id, d.tanggal::text AS tanggal, d.divisi, d.surat_jalan AS "suratJalan", d.status, d.lpb_no AS "lpbNo", d.oleh_nama AS oleh, (SELECT count(*) FROM gudang_datang_barang b WHERE b.datang_id = d.id)::int AS barang
    FROM gudang_datang d WHERE d.gudang = ${gudang} ORDER BY (d.status IN ('beda', 'tunggu')) DESC, d.tanggal DESC, d.pada DESC LIMIT 200`);
export type LpbSendiri = { lpbId: number; nomor: string; tanggal: string; pemasok: string; divisi: string; barang: number };
/** LPB yang barangnya belum pernah dicatat petugas, sejak gudang ini mulai mencatat barang datang. */
export const lpbTanpaCatatan = (gudang: string) => baris<LpbSendiri>(sql`SELECT l.lpb_id::float8 AS "lpbId", max(l.nomor) AS nomor, max(l.tanggal)::text AS tanggal, max(l.pemasok) AS pemasok, max(l.divisi) AS divisi, count(*)::int AS barang FROM gudang_lpb l
    WHERE l.gudang = ${gudang} AND l.tanggal >= (SELECT min(tanggal) FROM gudang_datang WHERE gudang = ${gudang}) AND l.tanggal < (now() AT TIME ZONE 'Asia/Makassar')::date AND NOT EXISTS (SELECT 1 FROM gudang_datang d WHERE d.lpb_id = l.lpb_id) GROUP BY l.lpb_id ORDER BY 3, 2 LIMIT 100`);

export type BarisBanding = BandingLpb & { datangTeks: string; lpbTeks: string; beda: boolean };
export type RinciDatang = { d: typeof gudangDatang.$inferSelect; barang: { baris: number; itemNo: string | null; nama: string; baik: string; masalah: string; sebab: string | null; kedaluwarsa: string | null; batch: string; rak: string | null }[]; /** Hanya bila LPB-nya sudah ada. */ banding: BarisBanding[]; kandidat: (Omit<LpbRingkas, "barang"> & { barang: number; beda: number })[] };
async function bandingkan(d: { barang: Parameters<typeof bandingLpb>[0]; lpb: Parameters<typeof bandingLpb>[1] }): Promise<BarisBanding[]> {
    const b = bandingLpb(d.barang, d.lpb), m = await muatBarang(b.map((x) => x.itemNo));
    return b.map((x) => ({ ...x, datangTeks: teksJumlah(x.datang, m.get(x.itemNo))!, lpbTeks: teksJumlah(x.lpb, m.get(x.itemNo))!, beda: x.datang !== x.lpb }));
}
export async function rinciDatang(id: string): Promise<Tolak | RinciDatang> {
    const [d] = await db.select().from(gudangDatang).where(eq(gudangDatang.id, id));
    if (!d) return tolak(404, "Catatan barang datang ini tidak ditemukan.");
    const rows = await db.select({ b: gudangDatangBarang, rak: gudangRak.kode }).from(gudangDatangBarang).leftJoin(gudangRak, eq(gudangRak.id, gudangDatangBarang.rakId)).where(eq(gudangDatangBarang.datangId, id)).orderBy(asc(gudangDatangBarang.baris));
    const semua = rows.map((r) => r.b), m = await muatBarang(semua.flatMap((b) => (b.itemNo ? [b.itemNo] : []))), n = (x: number, no: string | null) => teksJumlah(x, no ? m.get(no) : undefined)!;
    const lpb = d.lpbId ? await db.select().from(gudangLpb).where(and(eq(gudangLpb.lpbId, d.lpbId), eq(gudangLpb.gudang, d.gudang))) : [];
    const kandidat = d.status === "tunggu" ? (await lpbSekitar(d.gudang, d.tanggal)).map(({ barang, ...l }) => ({ ...l, barang: barang.length, sama: barang.filter((x) => semua.some((s) => s.itemNo === x.itemNo)).length, beda: bandingLpb(semua, barang).filter((x) => x.datang !== x.lpb).length }))
        .filter((l) => l.sama > 0).sort((x, y) => x.beda - y.beda || y.sama - x.sama).slice(0, 10) : [];
    return {
        d, kandidat, banding: lpb.length ? await bandingkan({ barang: semua, lpb }) : [],
        barang: rows.map(({ b, rak }) => ({ baris: b.baris, itemNo: b.itemNo, nama: b.nama, baik: n(b.baik, b.itemNo), masalah: b.masalah ? n(b.masalah, b.itemNo) : "", sebab: b.sebab ? SEBAB_MASALAH[b.sebab] : null, kedaluwarsa: b.kedaluwarsa, batch: b.batch, rak })),
    };
}
/** Orang memilih LPB-nya: dipakai bila jumlahnya berbeda, atau ada dua LPB yang sama persis. */
export async function pasangLpb(id: string, lpbId: number, a: Aktor): Promise<Tolak | { status: StatusDatang }> {
    return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('gudang_datang_lpb'))`);
        const [d] = await tx.select().from(gudangDatang).where(eq(gudangDatang.id, id)).for("update");
        if (!d) return tolak(404, "Catatan barang datang ini tidak ditemukan.");
        if (d.status !== "tunggu") return d.lpbId === lpbId ? { status: d.status } : tolak(409, "Catatan ini sudah punya LPB. Muat ulang layar.");
        const l = (await lpbSekitar(d.gudang, d.tanggal, tx)).find((x) => x.lpbId === lpbId);
        if (!l) return tolak(409, "LPB itu sudah dipakai catatan lain, atau tanggal dan gudangnya tidak sesuai.");
        const barang = await tx.select().from(gudangDatangBarang).where(eq(gudangDatangBarang.datangId, id)), status = lpbCocok(bandingLpb(barang, l.barang)) ? "cocok" as const : "beda" as const;
        await tx.update(gudangDatang).set({ lpbId, lpbNo: l.nomor, status }).where(eq(gudangDatang.id, id));
        await jadiResmi(tx, id);
        await jejak(tx, "datang", id, "pasang_lpb", a, { lpb: l.nomor, status });
        return { status };
    });
}
/** Selisih diselesaikan (Q156): bagian penyebabnya dan apa yang dilakukan. Catatan fisiknya tidak berubah. */
export async function tuntasDatang(id: string, v: { penyebab?: unknown; catatan?: unknown }, a: Aktor): Promise<Tolak | { status: StatusDatang }> {
    const penyebab = teks(v.penyebab) as Penyebab, catatan = teks(v.catatan);
    if (!Object.hasOwn(PENYEBAB, penyebab)) return tolak(400, "Pilih bagian penyebab selisihnya.");
    if (catatan.length < 10) return tolak(400, "Tulis penyelesaiannya, minimal 10 huruf.");
    return db.transaction(async (tx) => {
        const [d] = await tx.select().from(gudangDatang).where(eq(gudangDatang.id, id)).for("update");
        if (!d) return tolak(404, "Catatan barang datang ini tidak ditemukan.");
        // Tanpa LPB pun bisa dituntaskan (barang ditolak dan dibawa pulang); barangnya ikut stok Accurate sejak itu.
        if (d.status !== "beda" && d.status !== "tunggu") return tolak(409, "Catatan ini tidak berselisih. Muat ulang layar.");
        await tx.update(gudangDatang).set({ status: "tuntas", penyebab, tuntasCatatan: catatan, tuntasNama: a.nama, tuntasPada: new Date() }).where(eq(gudangDatang.id, id));
        await jadiResmi(tx, id);
        await jejak(tx, "datang", id, "tuntas", a, { penyebab, catatan });
        return { status: "tuntas" as const };
    });
}
/** Barang sementara yang masih menunggu kode Accurate, untuk dipilih di barang datang. */
export const pilihanSementara = () => db.select({ id: barangSementara.id, kode: barangSementara.kode, nama: barangSementara.nama, principal: barangSementara.principal, satuan: barangSementara.satuan }).from(barangSementara).where(eq(barangSementara.status, "menunggu")).orderBy(desc(barangSementara.id)).limit(300);
