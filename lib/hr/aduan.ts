/*
 * Tujuan: Pengaduan rahasia (owner Q438). Hanya pelapor dan penerima yang dipilihnya yang bisa membuka isinya; HRD lain tidak melihatnya, jumlahnya pun tidak. Tidak ditulis ke urutan kejadian karyawan karena catatan itu dibaca HRD.
 * Caller: app/api/{karyawan,saya}. Uji: ./hr-pg.test.ts. Dependensi: ./aturan, ./dasar. Main Functions: penerimaAduan, buatAduan, tulisAduan, alihkanAduan, daftarAduan. Side Effects: tulis hr.aduan(_event).
 */
import { randomInt } from "node:crypto";
import { asc, desc, eq, sql } from "drizzle-orm";
import { hrAduan, hrAduanEvent, hrKaryawan } from "@/db/schema";
import { db } from "@/lib/db";
import { id as idSah, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { IZIN_HR, KATEGORI_ADUAN, STATUS_ADUAN, type KategoriAduan, type StatusAduan } from "./aturan";
import { ASING, SUDAH_ADA, TIADA, baris, isiSama, kunci, tolak, type Aktor, type Isian, type Karyawan, type Tolak } from "./dasar";
import { paragraf } from "./setelan";

type Oleh = { id: string; nama: string };
/** Yang ditunjuk perusahaan lewat izin menerima pengaduan. */
export const penerimaAduan = (kecuali: string, x: Pick<Tx, "execute"> = db) => baris<{ id: string; nama: string }>(sql`SELECT u.id, u.name AS nama FROM "user" u WHERE u.id <> ${kecuali} AND NOT coalesce(u.banned, false) AND EXISTS (SELECT 1 FROM user_group g JOIN group_permission p ON p.group_id = g.group_id WHERE g.user_id = u.id AND p.permission_key = ${IZIN_HR.aduan}) ORDER BY u.name`, x);
const BUKAN = tolak(400, "Penerima itu tidak lagi menerima pengaduan. Pilih yang lain.");
const event = (tx: Tx, id: string, aduanId: string, status: StatusAduan, catatan: string, a: Oleh) => tx.insert(hrAduanEvent).values({ id, aduanId, status, catatan, olehId: a.id, olehNama: a.nama, pada: new Date() });
export async function buatAduan(v: Isian, k: Karyawan, a: Oleh, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), kategori = teks(v.kategori, 20) as KategoriAduan, uraian = paragraf(v.uraian, 4000), penerimaId = teks(v.penerimaId, 100);
    if (!id || !Object.hasOwn(KATEGORI_ADUAN, kategori)) return ASING;
    if (!uraian || !penerimaId) return tolak(400, "Tulis masalahnya dan pilih siapa yang menerimanya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [lama] = await tx.select().from(hrAduan).where(eq(hrAduan.id, id)), p = (await penerimaAduan(a.id, tx)).find((x) => x.id === penerimaId);
        if (lama) return isiSama(lama, { pelaporId: a.id, kategori, uraian, penerimaId }) ? { id, nomor: lama.nomor } : SUDAH_ADA;
        if (!p) return BUKAN;
        const pada = new Date();
        // Acak, bukan berurutan: nomor urut memberi tahu tiap pelapor berapa banyak pengaduan yang ada.
        let nomor = "";
        do nomor = `PG-${hariIni.slice(0, 4)}-${randomInt(10_000, 100_000)}`; while ((await tx.select({ id: hrAduan.id }).from(hrAduan).where(eq(hrAduan.nomor, nomor))).length);
        await tx.insert(hrAduan).values({ id, nomor, karyawanId: k.id, pelaporId: a.id, kategori, uraian, penerimaId, penerimaNama: p.nama, dibuatPada: pada, diubahPada: pada });
        return { id, nomor };
    });
}
/** Akun yang menulisnya, atau penerimanya selama masih memegang izinnya. Bukan lewat data karyawannya, karena sambungan akun di sana bisa diubah HRD. */
async function buka(tx: Tx, id: string, a: Aktor) {
    const [x] = await tx.select().from(hrAduan).where(eq(hrAduan.id, id));
    return x && (x.pelaporId === a.id ? { ...x, sebagai: "pelapor" as const } : x.penerimaId === a.id && a.aduan ? { ...x, sebagai: "penerima" as const } : null);
}
export async function tulisAduan(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), aduanId = idSah(v.aduanId), catatan = paragraf(v.catatan, 4000), minta = v.status ? teks(v.status, 20) as StatusAduan : null;
    if (!id || !aduanId || (minta && !Object.hasOwn(STATUS_ADUAN, minta))) return ASING;
    if (!catatan) return tolak(400, "Tulis perkembangannya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const x = await buka(tx, aduanId, a), [ada] = await tx.select().from(hrAduanEvent).where(eq(hrAduanEvent.id, id));
        if (!x) return TIADA;
        if (ada) return ada.catatan === catatan ? { id } : SUDAH_ADA;
        // Pelapor yang menulis lagi sesudah selesai membuka kembali pengaduannya.
        const status: StatusAduan = x.sebagai === "penerima" ? minta ?? (x.status === "baru" ? "diproses" : x.status) : x.status === "selesai" ? "diproses" : x.status;
        if (x.sebagai === "penerima" && status === "baru") return ASING;
        await event(tx, id, aduanId, status, catatan, a);
        await tx.update(hrAduan).set({ status, diubahPada: new Date() }).where(eq(hrAduan.id, aduanId));
        return { id, status };
    });
}
export async function alihkanAduan(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), penerimaId = teks(v.penerimaId, 100);
    if (!id || !penerimaId) return ASING;
    return db.transaction(async (tx) => {
        await kunci(tx);
        const x = await buka(tx, id, a), p = (await penerimaAduan(a.id, tx)).find((y) => y.id === penerimaId);
        if (x?.sebagai !== "pelapor") return TIADA;
        if (!p) return BUKAN;
        if (x.penerimaId === penerimaId) return { id };
        await tx.update(hrAduan).set({ penerimaId, penerimaNama: p.nama, diubahPada: new Date() }).where(eq(hrAduan.id, id));
        await event(tx, crypto.randomUUID(), id, x.status, `Dialihkan dari ${x.penerimaNama} ke ${p.nama}`, a);
        return { id };
    });
}
/** `sebagai` pelapor = yang ditulis akun ini; penerima = yang ditujukan ke akun ini. */
export async function daftarAduan(a: Aktor, sebagai: "pelapor" | "penerima", x: Pick<Tx, "select"> = db) {
    if (sebagai === "penerima" && !a.aduan) return [];
    const rows = await x.select({ x: hrAduan, nama: hrKaryawan.nama }).from(hrAduan).innerJoin(hrKaryawan, eq(hrKaryawan.id, hrAduan.karyawanId)).where(sebagai === "pelapor" ? eq(hrAduan.pelaporId, a.id) : eq(hrAduan.penerimaId, a.id)).orderBy(desc(hrAduan.diubahPada)).limit(200);
    const ev = rows.length ? await x.select().from(hrAduanEvent).where(sql`${hrAduanEvent.aduanId} = ANY(${sql.param(rows.map((r) => r.x.id))}::uuid[])`).orderBy(asc(hrAduanEvent.pada)) : [];
    return rows.map((r) => ({ id: r.x.id, nomor: r.x.nomor, kategori: r.x.kategori, uraian: r.x.uraian, penerimaId: r.x.penerimaId, penerima: r.x.penerimaNama, pelapor: sebagai === "penerima" ? r.nama : "", status: r.x.status, dibuatPada: r.x.dibuatPada.toISOString(), diubahPada: r.x.diubahPada.toISOString(), kejadian: ev.filter((e) => e.aduanId === r.x.id).map((e) => ({ id: e.id, status: e.status, catatan: e.catatan, oleh: e.olehNama, pada: e.pada.toISOString() })) }));
}
