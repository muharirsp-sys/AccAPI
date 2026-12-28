/*
 * Tujuan: Menjalankan aturan yang sudah disahkan tiap jam di luar jam sinkron, supaya yang kena sudah siap sebelum layarnya dibuka (owner Q824, Q831). Satu aturan yang gagal tidak menghentikan yang lain, dan hasil sebelumnya tetap tampil dengan sebabnya.
 * Caller: instrumentation.ts, ./db (sesudah disahkan). Uji: ./aturan-pg.test.ts. Dependensi: ./{aturan,db,mesin}, lib/kas/jadwal (sibuk), lib/otomatis/catat. Main Functions: jalankanAturan, jalankanSegera, putaranAturan, mulaiJadwalAturan. Side Effects: tulis aturan_kena, aturan.jalan, sync_state modul `aturan`.
 */
import { and, eq, isNull, notInArray, sql } from "drizzle-orm";
import { aturan, aturanKena, syncState } from "@/db/schema";
import { db } from "@/lib/db";
import { baris } from "@/lib/gudang/db";
import { sibuk } from "@/lib/kas/jadwal";
import { pelangkah, terjadwal } from "@/lib/otomatis/catat";
import { sebabGalat } from "@/lib/sebab-galat";
import { hariIniWita } from "@/lib/tampil";
import { BATAS_ATURAN, type HasilJalan } from "./aturan";
import { sedangBerlaku } from "./db";
import { hitungKena, type Aturan } from "./mesin";

const A = aturan, K = aturanKena, MODUL = "aturan", JEDA_MS = 10 * 60_000, UMUR_MS = 3_600_000;
/** Kena lagi sesudah beres = dibuka lagi; yang belum pernah beres tetap memakai tanggal awalnya dan catatan penanganannya. */
async function jalankanSatu(r: Aturan, hariIni: string): Promise<HasilJalan> {
    return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('aturan'))`);
        await tx.execute(sql`SET LOCAL statement_timeout = '20s'`);
        // Bisa saja dihentikan sesudah daftarnya dibaca.
        const [kini] = await tx.select({ status: A.status }).from(A).where(eq(A.id, r.id));
        const maks = r.tindakan === "tugas" ? BATAS_ATURAN.tugas : BATAS_ATURAN.kena, h = await hitungKena(r, hariIni, maks, tx), pada = new Date(), hasil: HasilJalan = { pada: pada.toISOString(), diperiksa: h.diperiksa, kena: h.kena, sebab: h.kena > maks ? `Kena ${h.kena.toLocaleString("id-ID")} catatan, lebih dari batas ${maks.toLocaleString("id-ID")}. Persempit syaratnya.` : "" };
        if (kini?.status !== "sah") return hasil;
        if (!hasil.sebab) {
            if (h.rows.length) await tx.execute(sql`INSERT INTO aturan_kena AS k (kode, kunci, aturan_id, objek, nama, isi, sejak) SELECT ${r.kode}::uuid, x.kunci, ${r.id}::uuid, ${r.objek}, x.nama, x.isi, ${hasil.pada}::timestamptz FROM jsonb_to_recordset(${JSON.stringify(h.rows)}::jsonb) AS x(kunci text, nama text, isi jsonb)
                ON CONFLICT (kode, kunci) DO UPDATE SET aturan_id = excluded.aturan_id, nama = excluded.nama, isi = excluded.isi, hilang_pada = NULL, sejak = CASE WHEN k.hilang_pada IS NULL THEN k.sejak ELSE excluded.sejak END, ditangani_id = CASE WHEN k.hilang_pada IS NULL THEN k.ditangani_id END, ditangani_nama = CASE WHEN k.hilang_pada IS NULL THEN k.ditangani_nama END, ditangani_ket = CASE WHEN k.hilang_pada IS NULL THEN k.ditangani_ket ELSE '' END, ditangani_pada = CASE WHEN k.hilang_pada IS NULL THEN k.ditangani_pada END`);
            await tx.update(K).set({ hilangPada: pada }).where(and(eq(K.kode, r.kode), isNull(K.hilangPada), h.rows.length ? notInArray(K.kunci, h.rows.map((x) => x.kunci)) : undefined));
        }
        await tx.update(A).set({ jalan: hasil }).where(eq(A.id, r.id));
        return hasil;
    });
}
/** Satu versi yang baru disahkan. Bila gagal atau belum mulai, menunggu putaran berikutnya. */
export async function jalankanSegera(id: string, hariIni: string) {
    try { const r = (await sedangBerlaku(hariIni)).find((x) => x.id === id); if (r) await jalankanSatu(r, hariIni); } catch (e) { console.error("[aturan] segera", sebabGalat(e)); }
}
/** Nomor aturan yang belum bisa dihitung atau terlalu luas. */
// ponytail: tiap aturan membaca datanya sendiri. Bila aturannya puluhan, satukan yang objeknya sama dalam satu kueri.
export async function jalankanAturan(hariIni: string): Promise<string[]> {
    const rows = await sedangBerlaku(hariIni), gagal: string[] = [];
    for (const r of rows) {
        try { if ((await jalankanSatu(r, hariIni)).sebab) gagal.push(r.nomor); }
        catch (e) {
            gagal.push(r.nomor);
            console.error("[aturan]", r.nomor, sebabGalat(e));
            await db.update(A).set({ jalan: { pada: new Date().toISOString(), diperiksa: 0, kena: 0, sebab: "Belum bisa dihitung. Dicoba lagi otomatis." } }).where(eq(A.id, r.id));
        }
    }
    // Aturan yang masa berlakunya habis tidak meninggalkan tugas.
    await db.update(K).set({ hilangPada: new Date() }).where(and(isNull(K.hilangPada), rows.length ? notInArray(K.kode, rows.map((r) => r.kode)) : undefined));
    return gagal;
}
const putar = pelangkah(MODUL);
export async function putaranAturan(kini = Date.now()): Promise<string[] | null> {
    const { langkah, salah, hasil } = putar();
    if (sibuk(kini)) return hasil();
    const [t] = await baris<{ t: string }>(sql`SELECT last_sync_timestamp AS t FROM sync_state WHERE module = ${MODUL}`);
    if (t && kini - Date.parse(t.t) < UMUR_MS) return hasil();
    const gagal = await langkah("jalankan aturan", () => jalankanAturan(hariIniWita()));
    if (gagal?.length) salah("jalankan aturan", gagal.join(", "));
    const pada = new Date(kini).toISOString();
    await db.insert(syncState).values({ module: MODUL, lastSyncTimestamp: pada }).onConflictDoUpdate({ target: syncState.module, set: { lastSyncTimestamp: pada } });
    return hasil();
}
const g = globalThis as { __jadwalAturan?: ReturnType<typeof setInterval>; __aturanJalan?: boolean };
export function mulaiJadwalAturan() {
    if (g.__jadwalAturan) return;
    g.__jadwalAturan = setInterval(() => {
        if (g.__aturanJalan) return;
        g.__aturanJalan = true;
        void terjadwal("aturan", () => putaranAturan()).catch((e) => console.error("[aturan] jadwal gagal", sebabGalat(e))).finally(() => { g.__aturanJalan = false; });
    }, JEDA_MS);
    g.__jadwalAturan.unref?.();
}
