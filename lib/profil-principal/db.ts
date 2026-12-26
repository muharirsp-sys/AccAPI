/*
 * Tujuan: Yang dicatat orang di Profil Principal (owner Q250, Q256): cara membagi biaya yang disahkan Finance, dan kesepakatan dengan principal beserta janji, penanggung jawab, dan batas waktunya.
 *   Kesepakatan disusun sebagai draf dan baru berlaku sesudah dikonfirmasi; yang sudah berlaku tidak bisa diubah isinya, hanya ditandai selesai atau dibatalkan.
 * Caller: app/api/profil-principal, ./lihat, ./rapat. Uji: ./profil-pg.test.ts. Dependensi: ./aturan, lib/gudang/{aturan,db}, lib/pemulihan/jejak.
 * Main Functions: akunProfil, muatBiaya, simpanBiaya, daftarKesepakatan, simpanKesepakatan, putusKesepakatan, tandaiJanji, janjiTerbuka. Side Effects: tulis principal_kesepakatan, app_setting('principal_biaya'), kontrol_audit_log.
 */
import { eq, sql } from "drizzle-orm";
import { appSetting, principalKesepakatan } from "@/db/schema";
import { db } from "@/lib/db";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import { SUDAH_ADA, baris, tolak, type Tolak } from "@/lib/gudang/db";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import { IZIN_PROFIL, IZIN_PROFIL_SEMUA, JENIS_KESEPAKATAN, MAKS_JANJI, type Biaya, type Janji, type JenisKesepakatan } from "./aturan";

export type Aktor = { id: string; nama: string; angka: boolean; catat: boolean; atur: boolean };
type Sesi = { user: { id: string; name?: string | null } };
export function akunProfil(session: Sesi, izin: ReadonlySet<string>): Aktor | null {
    if (!IZIN_PROFIL_SEMUA.some((k) => izin.has(k))) return null;
    // Yang mengesahkan biaya harus melihat akibatnya, jadi izin atur ikut membuka angka.
    const atur = izin.has(IZIN_PROFIL.atur);
    return { id: session.user.id, nama: session.user.name ?? session.user.id, angka: atur || izin.has(IZIN_PROFIL.angka), catat: izin.has(IZIN_PROFIL.catat), atur };
}
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const BERUBAH = tolak(409, "Data ini baru saja diubah orang lain. Muat ulang layar, lalu periksa lagi."), ASING = tolak(400, "Isian ini tidak dikenal. Muat ulang layar.");

// ---------------------------------------------------------------- cara membagi biaya (Q250)
const KUNCI = "principal_biaya";
export async function muatBiaya(x: Pick<Tx, "select"> = db): Promise<(Biaya & { versi: string }) | null> {
    const [r] = await x.select().from(appSetting).where(eq(appSetting.key, KUNCI));
    if (!r) return null;
    const o = JSON.parse(r.value) as Partial<Biaya>;
    return { distribusi: o.distribusi ?? null, simpan: o.simpan ?? null, dasar: o.dasar ?? "", oleh: o.oleh ?? "", pada: r.updatedAt.toISOString(), versi: r.updatedAt.toISOString() };
}
const bagian = (v: unknown) => (v === null || v === undefined ? null : typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100 ? Math.round(v * 1000) / 1000 : undefined);
export async function simpanBiaya(b: Record<string, unknown>, a: Aktor): Promise<object | Tolak> {
    const distribusi = bagian(b.distribusi), simpan = bagian(b.simpan), dasar = teks(b.dasar, 500);
    if (distribusi === undefined || simpan === undefined) return tolak(400, "Isi persennya antara 0 dan 100.");
    if (!dasar) return tolak(400, "Tulis dasar hitungannya, supaya bisa diperiksa lagi nanti.");
    return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${KUNCI}))`);
        const lama = await muatBiaya(tx), pada = new Date();
        if ((lama?.versi ?? "") !== teks(b.versi, 40)) return BERUBAH;
        const isi = { distribusi, simpan, dasar, oleh: a.nama }, nilai = { value: JSON.stringify(isi), updatedBy: a.id, updatedAt: pada };
        await tx.insert(appSetting).values({ key: KUNCI, ...nilai }).onConflictDoUpdate({ target: appSetting.key, set: nilai });
        await tulisJejak(tx, "principal_biaya", KUNCI, "ubah", a, { lama, baru: isi });
        return { versi: pada.toISOString() };
    });
}

// ---------------------------------------------------------------- kesepakatan (Q256)
export type Kesepakatan = { id: string; principal: string; jenis: JenisKesepakatan; judul: string; tanggal: string; peserta: string; notulen: string; janji: Janji[]; status: "draf" | "berlaku" | "batal"; dibuatNama: string; diubahNama: string; versi: string; konfirmasiNama: string | null; konfirmasiPada: string | null; batalNama: string | null; batalAlasan: string;
    /** Janji yang belum selesai dan sudah lewat batas waktunya. Hanya dihitung bila berlaku. */ lewat: number; terbuka: number };
const VERSI = sql`to_char(diubah_pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
const hitungJanji = (k: Pick<Kesepakatan, "status" | "janji">, hariIni: string) => { const t = k.status === "berlaku" ? k.janji.filter((j) => !j.selesai) : []; return { terbuka: t.length, lewat: t.filter((j) => j.batas !== null && j.batas < hariIni).length }; };
export async function daftarKesepakatan(hariIni: string, principal?: string, x: Pick<Tx, "execute"> = db): Promise<Kesepakatan[]> {
    const r = await baris<Omit<Kesepakatan, "lewat" | "terbuka">>(sql`SELECT id::text AS id, principal, jenis, judul, tanggal::text AS tanggal, peserta, notulen, janji, status, dibuat_nama AS "dibuatNama", diubah_nama AS "diubahNama", ${VERSI} AS versi, konfirmasi_nama AS "konfirmasiNama",
        to_char(konfirmasi_pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "konfirmasiPada", batal_nama AS "batalNama", batal_alasan AS "batalAlasan" FROM principal_kesepakatan WHERE ${principal === undefined} OR principal = ${principal ?? ""} ORDER BY tanggal DESC, dibuat_pada DESC LIMIT 300`, x);
    return r.map((k) => ({ ...k, ...hitungJanji(k, hariIni) }));
}
/** Pengingat: janji yang berlaku, belum selesai, dan sudah lewat atau jatuh dalam `hari` hari ke depan. */
export async function janjiTerbuka(hariIni: string, hari = 7): Promise<{ principal: string; judul: string; isi: string; pic: string; pihak: Janji["pihak"]; batas: string; lewat: boolean }[]> {
    return baris(sql`SELECT k.principal, k.judul, j ->> 'isi' AS isi, j ->> 'pic' AS pic, j ->> 'pihak' AS pihak, j ->> 'batas' AS batas, (j ->> 'batas')::date < ${hariIni}::date AS lewat FROM principal_kesepakatan k CROSS JOIN LATERAL jsonb_array_elements(k.janji) j
        WHERE k.status = 'berlaku' AND j ->> 'selesai' IS NULL AND j ->> 'batas' IS NOT NULL AND (j ->> 'batas')::date <= ${hariIni}::date + ${hari}::int ORDER BY 6, 1, 3`);
}
/** null = ada janji yang tidak lengkap. Penanda selesai tidak diterima dari isian: hanya tandaiJanji yang mengisinya. */
function uraiJanji(v: unknown): Janji[] | null {
    if (!Array.isArray(v) || v.length > MAKS_JANJI) return null;
    const h = v.map((x): Janji | null => {
        const o = (x ?? {}) as Record<string, unknown>, id = idSah(o.id), isi = teks(o.isi, 300), batas = o.batas ? tanggal(o.batas) : null;
        return id && isi && batas !== "" && (o.pihak === "kita" || o.pihak === "principal") ? { id, isi, pic: teks(o.pic, 80), pihak: o.pihak, batas, selesai: null, selesaiNama: "" } : null;
    });
    return h.includes(null) || new Set(h.map((j) => j!.id)).size !== h.length ? null : h as Janji[];
}
const MULTI = (v: unknown, maks: number) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").trim().slice(0, maks) : "");
export async function simpanKesepakatan(b: Record<string, unknown>, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), principal = teks(b.principal, 20), jenis = teks(b.jenis, 20), judul = teks(b.judul, 160), hari = tanggal(b.tanggal), peserta = teks(b.peserta, 500), notulen = MULTI(b.notulen, 20_000), janji = uraiJanji(b.janji);
    if (!id || !Object.hasOwn(JENIS_KESEPAKATAN, jenis)) return ASING;
    if (!judul || !notulen) return tolak(400, "Isi judul dan catatan rapatnya.");
    if (!hari || hari > hariIni) return tolak(400, "Tanggal rapatnya tidak boleh melewati hari ini.");
    if (!janji) return tolak(400, `Periksa daftar janjinya. Tiap janji perlu isi, dan paling banyak ${MAKS_JANJI}.`);
    const isi = { principal, jenis: jenis as JenisKesepakatan, judul, tanggal: hari, peserta, notulen, janji };
    return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`kesepakatan|${id}`}))`);
        const [lama] = await tx.select().from(principalKesepakatan).where(eq(principalKesepakatan.id, id)), pada = new Date();
        if (!(await baris(sql`SELECT 1 FROM principal WHERE code = ${principal}`, tx)).length) return tolak(400, "Pilih principalnya dari daftar.");
        if (lama && lama.status !== "draf") return tolak(409, "Kesepakatan ini sudah dikonfirmasi, jadi isinya tidak bisa diubah. Buat catatan baru bila ada perubahan.");
        if (lama && lama.principal !== principal) return tolak(409, "Principalnya tidak bisa diganti. Buat catatan baru.");
        if (lama ? lama.diubahPada.toISOString() !== b.versi : Boolean(b.versi)) return lama && !b.versi ? SUDAH_ADA : BERUBAH;
        if (lama) await tx.update(principalKesepakatan).set({ ...isi, diubahNama: a.nama, diubahPada: pada }).where(eq(principalKesepakatan.id, id));
        else await tx.insert(principalKesepakatan).values({ id, ...isi, dibuatNama: a.nama, dibuatPada: pada, diubahNama: a.nama, diubahPada: pada });
        await tulisJejak(tx, "principal_kesepakatan", id, lama ? "ubah" : "tambah", a, { lama: lama ?? null, baru: isi });
        return { versi: pada.toISOString() };
    });
}
/** Mengunci satu baris, memeriksa versinya, lalu menyimpan perubahan dari `ubah`. */
async function gantiBaris(b: Record<string, unknown>, a: Aktor, aksi: string, ubah: (k: typeof principalKesepakatan.$inferSelect, pada: Date) => Partial<typeof principalKesepakatan.$inferInsert> | Tolak): Promise<object | Tolak> {
    const id = idSah(b.id);
    if (!id) return ASING;
    return db.transaction(async (tx) => {
        const [k] = await tx.select().from(principalKesepakatan).where(eq(principalKesepakatan.id, id)).for("update"), pada = new Date();
        if (!k) return tolak(404, "Kesepakatannya tidak ditemukan. Muat ulang layar.");
        if (k.diubahPada.toISOString() !== b.versi) return BERUBAH;
        const isi = ubah(k, pada);
        if ("galat" in isi) return isi as Tolak;
        await tx.update(principalKesepakatan).set({ ...isi, diubahNama: a.nama, diubahPada: pada }).where(eq(principalKesepakatan.id, id));
        await tulisJejak(tx, "principal_kesepakatan", id, aksi, a, { ...isi, dariStatus: k.status });
        return { versi: pada.toISOString() };
    });
}
export async function putusKesepakatan(b: Record<string, unknown>, a: Aktor): Promise<object | Tolak> {
    const berlaku = b.putusan === "berlaku", alasan = teks(b.alasan, 500);
    if (!berlaku && b.putusan !== "batal") return ASING;
    if (!berlaku && !alasan) return tolak(400, "Tulis alasan pembatalannya.");
    return gantiBaris(b, a, berlaku ? "konfirmasi" : "batal", (k, pada) => berlaku ? k.status !== "draf" ? tolak(409, "Kesepakatan ini sudah diputuskan. Muat ulang layar.") : { status: "berlaku", konfirmasiNama: a.nama, konfirmasiPada: pada }
        : k.status === "batal" ? tolak(409, "Kesepakatan ini sudah dibatalkan.") : { status: "batal", batalNama: a.nama, batalPada: pada, batalAlasan: alasan });
}
export const tandaiJanji = (b: Record<string, unknown>, hariIni: string, a: Aktor): Promise<object | Tolak> => gantiBaris(b, a, b.selesai === true ? "janji_selesai" : "janji_dibuka", (k) => {
    if (k.status !== "berlaku") return tolak(409, "Hanya janji di kesepakatan yang berlaku yang bisa ditandai.");
    const jid = idSah(b.janjiId);
    if (!k.janji.some((j) => j.id === jid)) return tolak(404, "Janjinya tidak ditemukan. Muat ulang layar.");
    return { janji: k.janji.map((j) => (j.id !== jid ? j : { ...j, selesai: b.selesai === true ? hariIni : null, selesaiNama: b.selesai === true ? a.nama : "" })) };
});
