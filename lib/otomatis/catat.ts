/*
 * Tujuan: Mencatat hasil tiap pekerjaan otomatis dari pekerjaannya sendiri (owner Q837, Q842, Q843), dan melewati yang sedang dijeda. Pencatatan yang gagal tidak pernah menghentikan pekerjaannya.
 * Caller: jadwal di lib/**, app/api/cron/*. Uji: lib/perbaikan/perbaikan-pg.test.ts. Dependensi: ./aturan, lib/api-security, lib/accurate-redact. Main Functions: terjadwal, rute, rangkai, pelangkah, tulisHasil, dijeda. Side Effects: tulis otomatis_hari.
 */
import { and, eq, gte, isNotNull, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { otomatisAtur, otomatisHari } from "@/db/schema";
import { redactAccurateSecrets } from "@/lib/accurate-redact";
import { requireCronSecret } from "@/lib/api-security";
import { db } from "@/lib/db";
import { sebabGalat } from "@/lib/sebab-galat";
import { hariIniWita, tanggalWita } from "@/lib/tampil";
import { kerja, type KodeKerja } from "./aturan";

const H = otomatisHari, A = otomatisAtur;
/** Uji dan build tanpa Postgres tidak mencatat apa pun. */
const siap = () => Boolean(process.env.DATABASE_URL?.startsWith("postgres"));
/** Kunci dan token tidak pernah ikut tersimpan. */
export const rapikanSebab = (t: string) => redactAccurateSecrets(t.replace(/\u0000/g, "")).replace(/[0-9a-f]{32,}/gi, "[disamarkan]").replace(/(bearer\s+)\S+/gi, "$1[disamarkan]").replace(/\s+/g, " ").trim().slice(0, 300);

export async function tulisHasil(kode: KodeKerja, h: { mulai: number; sebab?: string; dijeda?: boolean; /** Dilewati karena sakelarnya sendiri dimatikan, bukan dijeda dari layar. */ mati?: boolean }, kini = new Date()): Promise<void> {
    if (!siap()) return;
    const sebab = h.dijeda ? "" : rapikanSebab(h.sebab ?? ""), gagal = !h.dijeda && Boolean(h.sebab), baik = !h.dijeda && !gagal, lamaMs = Math.min(2_000_000_000, Math.max(0, kini.getTime() - h.mulai));
    await db.insert(H).values({ kode, tanggal: hariIniWita(kini), berhasil: +baik, gagal: +gagal, dijeda: +Boolean(h.dijeda), dijedaPada: h.dijeda ? kini : null, mati: Boolean(h.mati), berhasilPada: baik ? kini : null, gagalPada: gagal ? kini : null, sebab, lamaMs: h.dijeda ? 0 : lamaMs })
        .onConflictDoUpdate({ target: [H.kode, H.tanggal], set: { berhasil: sql`${H.berhasil} + excluded.berhasil`, gagal: sql`${H.gagal} + excluded.gagal`, dijeda: sql`${H.dijeda} + excluded.dijeda`, dijedaPada: sql`coalesce(excluded.dijeda_pada, ${H.dijedaPada})`, mati: sql`CASE WHEN excluded.dijeda > 0 THEN excluded.mati ELSE ${H.mati} END`, berhasilPada: sql`coalesce(excluded.berhasil_pada, ${H.berhasilPada})`, gagalPada: sql`coalesce(excluded.gagal_pada, ${H.gagalPada})`,
            sebab: sql`CASE WHEN excluded.gagal > 0 THEN excluded.sebab ELSE ${H.sebab} END`, lamaMs: sql`CASE WHEN excluded.dijeda > 0 THEN ${H.lamaMs} ELSE excluded.lama_ms END` } })
        .catch((e) => console.error(`[otomatis] ${kode} tidak tercatat`, sebabGalat(e)));
}
/** Tanggal akhir jedanya; null = boleh berjalan. Jeda yang tidak terbaca = tetap berjalan. */
export async function dijeda(kode: KodeKerja, kini = new Date()): Promise<string | null> {
    if (!siap() || !kerja(kode).jeda) return null;
    const [r] = await db.select({ sampai: A.jedaSampai }).from(A).where(and(eq(A.kode, kode), isNotNull(A.jedaSejak), gte(A.jedaSampai, hariIniWita(kini)))).catch((e) => { console.error(`[otomatis] jeda ${kode} tidak terbaca`, sebabGalat(e)); return []; });
    return r?.sampai ?? null;
}

/** Hasil satu putaran: nama langkah yang gagal. `null` = putaran ini tidak mengulang langkah yang masih gagal, jadi tidak dicatat supaya tanda gagalnya tidak terhapus. `mati` = sakelarnya sendiri dimatikan. */
export type HasilPutaran = string[] | null | "mati";
/** Menjalankan satu putaran jadwal aplikasi. Galat yang dilempar `jalan` diteruskan ke pemanggilnya. */
export async function terjadwal(kode: KodeKerja, jalan: () => Promise<HasilPutaran>): Promise<void> {
    const mulai = Date.now();
    if (await dijeda(kode)) return tulisHasil(kode, { mulai, dijeda: true });
    try {
        const gagal = await jalan();
        if (gagal === null) return;
        if (gagal === "mati") return tulisHasil(kode, { mulai, dijeda: true, mati: true });
        await tulisHasil(kode, { mulai, sebab: gagal.length ? `Gagal di langkah: ${[...new Set(gagal)].join(", ")}` : "" });
    } catch (e) { await tulisHasil(kode, { mulai, sebab: sebabGalat(e) || "Berhenti di tengah jalan." }); throw e; }
}
/** Langkah dijalankan berurutan; yang gagal dicatat namanya dan langkah berikutnya tetap berjalan. */
export async function rangkai(kepala: string, langkah: readonly (readonly [string, () => Promise<unknown>])[]): Promise<string[]> {
    const gagal: string[] = [];
    for (const [nama, jalan] of langkah) await jalan().catch((e) => { gagal.push(nama); console.error(`[${kepala}] ${nama} gagal`, sebabGalat(e)); });
    return gagal;
}
/**
 * Langkah-langkah satu pekerjaan yang tidak semuanya diulang tiap putaran. Yang gagal diingat sampai langkah itu sendiri berhasil lagi; nama langkah boleh diakhiri tanggal atau jumlah, misalnya "jurnal 2028-02-01".
 * ponytail: ingatannya di memori proses. Sesudah aplikasi dipasang ulang tandanya bisa hilang sampai langkah itu dicoba lagi, paling lama tiga jam.
 */
export function pelangkah(kepala: string) {
    const belum = new Set<string>(), kunci = (nama: string) => nama.replace(/\s*[(\d].*$/, "");
    return () => {
        const gagal: string[] = [], baik = (nama: string) => { if (!gagal.some((x) => kunci(x) === kunci(nama))) belum.delete(kunci(nama)); };
        const salah = (nama: string, e?: unknown) => { gagal.push(nama); belum.add(kunci(nama)); if (e !== undefined) console.error(`[${kepala}] ${nama} gagal`, sebabGalat(e)); };
        return { baik, salah, langkah: async <T>(nama: string, f: () => Promise<T>): Promise<T | undefined> => { try { const h = await f(); baik(nama); return h; } catch (e) { salah(nama, e); return undefined; } }, hasil: (): string[] | null => (gagal.length || !belum.size ? gagal : null) };
    };
}

const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});
/** Sebagian rute menjawab 200 walau hasilnya gagal: portal menolak berkasnya, sebagian faktur tidak terbaca, atau laporannya ternyata belum terkirim. */
export function jawabanGagal(isi: unknown, ok: boolean): boolean {
    const o = obj(isi);
    return !ok || o.ok === false || o.status === "validation_error" || (o.status === "dilewati" && Array.isArray(o.galat) && o.galat.length > 0);
}
/** Sebab gagal dari jawaban rute: tulisan pertama yang ditemukan. */
export function sebabJawaban(isi: unknown, status: number): string {
    const o = obj(isi), hasil = Object.entries(obj(o.results)).filter(([, v]) => obj(v).success === false).map(([k, v]) => `${k}: ${String(obj(v).error ?? "gagal")}`);
    for (const v of [o.error, ...(Array.isArray(o.galat) ? o.galat : [o.galat]), hasil.join("; "), ...(Array.isArray(o.gagal) ? o.gagal : []), obj(o.macet).pesan, obj(o.proses).berhenti, ...(Array.isArray(obj(o.faktur).galat) ? obj(o.faktur).galat as unknown[] : []), obj(o.pantau).galat, ...(Array.isArray(o.failed) ? o.failed.map((x) => obj(x).error) : []), o.portal, o.pesan]) if (typeof v === "string" && v.trim()) return v;
    return `Selesai dengan kode ${status}.`;
}
/** Membungkus rute /api/cron. Percobaan (`check`, `coba`, `pratinjau`) dan panggilan tanpa kunci tidak dicatat dan tidak dijeda. */
export const rute = (kode: KodeKerja | ((q: URLSearchParams) => KodeKerja), jalan: (req: Request) => Promise<Response>) => async (req: Request): Promise<Response> => {
    const q = new URL(req.url).searchParams, k = typeof kode === "function" ? kode(q) : kode, mulai = Date.now();
    if (!siap() || ["check", "coba", "pratinjau"].some((x) => q.get(x) === "1") || requireCronSecret(req).response) return jalan(req);
    const sampai = await dijeda(k);
    if (sampai) { await tulisHasil(k, { mulai, dijeda: true }); return NextResponse.json({ ok: true, dijeda: true, pesan: `Dijeda sampai ${tanggalWita(sampai)} dari layar Pekerjaan Otomatis.` }); }
    try {
        const r = await jalan(req), isi = await r.clone().json().catch(() => null);
        await tulisHasil(k, { mulai, ...(jawabanGagal(isi, r.ok) ? { sebab: sebabJawaban(isi, r.status) } : obj(isi).mati === true ? { dijeda: true, mati: true } : {}) });
        return r;
    } catch (e) { await tulisHasil(k, { mulai, sebab: sebabGalat(e) || "Berhenti di tengah jalan." }); throw e; }
};
