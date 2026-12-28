/*
 * Tujuan: Data materi jualan (owner Q61): daftar untuk kantor, materi yang boleh dibaca Sales, menyimpan tulisan baru, dan keputusannya.
 * Caller: app/api/materi-jualan, app/api/form-kontrol/keberatan. Dependensi: db/schema (materiJualan), ./aturan, lib/pemulihan/jejak. Uji: ./keberatan-pg.test.ts.
 * Main Functions: daftarMateri, materiSales, simpanMateri, putusMateri. Side Effects: INSERT/UPDATE materi_jualan; INSERT kontrol_audit_log.
 */
import { eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { materiJualan as MJ } from "@/db/schema";
import { kunciPrincipal as P } from "@/lib/form-kontrol/peluang-db";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import { hariIniWita, tanggalWita } from "@/lib/tampil";
import { periksaPutusan, type AksiMateri, type IsianMateri, type Materi, type StatusMateri } from "./aturan";

export type Tolak = { galat: { status: number; error: string } };
const tolak = (status: number, error: string): Tolak => ({ galat: { status, error } });
type Pelaku = { id: string; nama: string };
const KOLOM = sql`m.id::text AS id, m.principal, m.keberatan, m.judul, m.isi, m.sumber, to_char(m.dari, 'YYYY-MM-DD') AS dari, to_char(m.sampai, 'YYYY-MM-DD') AS sampai`;

/** `berakhir` = disahkan tetapi masa berlakunya sudah lewat: Sales tidak melihatnya lagi. */
export type BarisMateri = Materi & { status: StatusMateri; berakhir: boolean; mengganti: string | null; menggantiJudul: string | null; dibuatNama: string; dibuatPada: string; diputusNama: string | null; diputusPada: string | null; alasan: string; milikSaya: boolean };
export async function daftarMateri(lama: boolean, akunId: string, hariIni: string): Promise<BarisMateri[]> {
    const lewat = sql`(m.status = 'berlaku' AND m.sampai < ${hariIni}::date)`;
    const { rows } = await db.execute(sql`SELECT ${KOLOM}, m.status, coalesce(${lewat}, false) AS berakhir, m.mengganti::text AS mengganti, g.judul AS "menggantiJudul", m.dibuat_nama AS "dibuatNama", m.dibuat_pada AS "dibuatPada",
            m.diputus_nama AS "diputusNama", m.diputus_pada AS "diputusPada", m.alasan, (m.dibuat_id = ${akunId}) AS "milikSaya"
        FROM materi_jualan m LEFT JOIN materi_jualan g ON g.id = m.mengganti
        WHERE (m.status IN ('ditolak', 'dicabut') OR coalesce(${lewat}, false)) = ${lama}
        ORDER BY (m.status = 'menunggu') DESC, coalesce(m.diputus_pada, m.dibuat_pada) DESC, m.id LIMIT 500`);
    return rows as BarisMateri[];
}
/** Hanya yang sudah disahkan dan berlaku hari itu, untuk satu principal. */
export async function materiSales(principal: string, hariIni: string): Promise<Materi[]> {
    return (await db.execute(sql`SELECT ${KOLOM} FROM materi_jualan m WHERE m.status = 'berlaku' AND m.principal = ${P(sql`${principal}::text`)} AND m.dari <= ${hariIni}::date AND (m.sampai IS NULL OR m.sampai >= ${hariIni}::date)
        ORDER BY m.diputus_pada DESC, m.id LIMIT 100`)).rows as Materi[];
}
/** Mengirim ulang isian yang sama (id dari layar) tidak membuat materi kembar. */
export async function simpanMateri(m: IsianMateri, principal: readonly string[], a: Pelaku, kini = new Date()): Promise<Tolak | { id: string }> {
    if (!principal.includes(m.principal)) return tolak(400, "Principal itu tidak ada di daftar.");
    return db.transaction(async (tx): Promise<Tolak | { id: string }> => {
        if (m.mengganti) {
            const [g] = await tx.select({ status: MJ.status, principal: MJ.principal }).from(MJ).where(eq(MJ.id, m.mengganti));
            if (!g || g.principal !== m.principal || g.status !== "berlaku") return tolak(409, "Materi yang akan diganti sudah tidak berlaku. Muat ulang layar.");
        }
        const baru = await tx.insert(MJ).values({ ...m, dibuatId: a.id, dibuatNama: a.nama, dibuatPada: kini }).onConflictDoNothing({ target: MJ.id }).returning({ id: MJ.id });
        if (baru.length) await tulisJejak(tx, "materi_jualan", m.id, "ditulis", a, { judul: m.judul, principal: m.principal, mengganti: m.mengganti });
        else {
            const [ada] = await tx.select().from(MJ).where(eq(MJ.id, m.id));
            if (ada?.dibuatId !== a.id || (Object.keys(m) as (keyof IsianMateri)[]).some((k) => String(ada[k]) !== String(m[k]))) return tolak(409, "Tulisan sebelumnya sudah tersimpan dengan isi yang berbeda. Kembali ke daftar, batalkan yang lama, lalu tulis lagi.");
        }
        return { id: m.id };
    });
}
export async function putusMateri(id: string, aksi: AksiMateri, sebab: string, semula: string, a: Pelaku & { sahkan: boolean }, kini = new Date()): Promise<Tolak | { id: string }> {
    const alasan = sebab.trim().slice(0, 500);
    return db.transaction(async (tx): Promise<Tolak | { id: string }> => {
        const [m] = await tx.select().from(MJ).where(eq(MJ.id, id)).for("update");
        if (!m) return tolak(404, "Materi tidak ditemukan.");
        const salah = periksaPutusan({ status: m.status as StatusMateri, dibuatId: m.dibuatId }, aksi, alasan, a, semula);
        if (salah) return { galat: salah };
        if (aksi === "sahkan") {
            const hariIni = hariIniWita(kini);
            if (m.sampai && m.sampai < hariIni) return tolak(409, `Masa berlakunya sudah lewat (${tanggalWita(m.sampai)}). Tolak materi ini, lalu minta ditulis ulang.`);
            if (m.mengganti) {
                // Baris lama ikut dikunci: dua pengganti untuk materi yang sama tidak bisa sama-sama berlaku.
                const [g] = await tx.select({ status: MJ.status }).from(MJ).where(eq(MJ.id, m.mengganti)).for("update");
                if (g?.status !== "berlaku") return tolak(409, "Materi yang diganti sudah tidak berlaku, mungkin sudah ada pengganti lain. Tolak yang ini, lalu tulis materi baru bila masih perlu.");
                if (m.dari > hariIni) return tolak(409, `Pengganti ini baru berlaku ${tanggalWita(m.dari)}. Sahkan pada tanggal itu supaya Sales tetap punya materi yang lama.`);
            }
        }
        const putus = { diputusId: a.id, diputusNama: a.nama, diputusPada: kini };
        await tx.update(MJ).set({ ...putus, status: ({ sahkan: "berlaku", tolak: "ditolak", cabut: "dicabut" } as const)[aksi], alasan: aksi === "sahkan" ? "" : alasan }).where(eq(MJ.id, id));
        await tulisJejak(tx, "materi_jualan", id, aksi, a, { judul: m.judul, alasan });
        if (aksi === "sahkan" && m.mengganti) {
            const ganti = `Diganti materi baru: ${m.judul}`;
            await tx.update(MJ).set({ ...putus, status: "dicabut", alasan: ganti }).where(eq(MJ.id, m.mengganti));
            await tulisJejak(tx, "materi_jualan", m.mengganti, "cabut", a, { alasan: ganti, diganti: id });
        }
        return { id };
    });
}
