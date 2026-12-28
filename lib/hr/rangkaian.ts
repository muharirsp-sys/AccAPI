/*
 * Tujuan: Daftar pekerjaan karyawan masuk, pindah, dan keluar (owner Q357, Q359, Q414). Isinya disalin dari contoh di Pengaturan saat dibuat, lalu tiap baris punya penanggung jawab dan hasil. Tidak menonaktifkan akun dan tidak mengubah izin.
 * Caller: ./orang (masuk, pindah, keluar), app/api/{karyawan,saya}. Uji: ./hr-pg.test.ts. Dependensi: ./dasar, ./setelan. Main Functions: susunRangkaian, buatRangkaian, isiButir, aturPj, tambahButir, tutupRangkaian. Side Effects: tulis hr.rangkaian(_butir), hr.jejak.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { hrRangkaian, hrRangkaianButir } from "@/db/schema";
import { db } from "@/lib/db";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { JENIS_RANGKAIAN, geser, type JenisRangkaian } from "./aturan";
import { ASING, BERUBAH, SUDAH_ADA, atasanPada, baris, catat, isiSama, kunci, muatKaryawan, tolak, type Aktor, type Isian, type Tolak } from "./dasar";
import { muatSetelan } from "./setelan";

type Oleh = { id: string; nama: string };
/** Yang masih berjalan untuk orang dan jenis yang sama tidak dibuat dua kali. */
export async function susunRangkaian(tx: Tx, x: { id?: string; karyawanId: string; jenis: JenisRangkaian; tanggal: string; keterangan: string }, a: Oleh): Promise<string> {
    const [ada] = await tx.select({ id: hrRangkaian.id }).from(hrRangkaian).where(and(eq(hrRangkaian.karyawanId, x.karyawanId), eq(hrRangkaian.jenis, x.jenis), eq(hrRangkaian.status, "berjalan")));
    if (ada) return ada.id;
    const id = x.id ?? crypto.randomUUID(), s = await muatSetelan(tx), pj: Record<string, { id: string; nama: string } | null> = {};
    const atasan = async (t: string) => { const p = await atasanPada(tx, x.karyawanId, t); return p && { id: p.userId, nama: p.nama }; };
    pj.ATASAN = pj["ATASAN BARU"] = await atasan(x.tanggal); pj["ATASAN LAMA"] = await atasan(geser(x.tanggal, -1));
    await tx.insert(hrRangkaian).values({ id, karyawanId: x.karyawanId, jenis: x.jenis, tanggal: x.tanggal, keterangan: x.keterangan, dibuatNama: a.nama, dibuatPada: new Date() });
    await tx.insert(hrRangkaianButir).values(s.rangkaian[x.jenis].map((b, i) => { const p = pj[b.bagian.toUpperCase()]; return { id: crypto.randomUUID(), rangkaianId: id, urut: i + 1, bagian: b.bagian, isi: b.isi, pjId: p?.id ?? null, pjNama: p?.nama ?? "" }; }));
    await catat(tx, x.karyawanId, "rangkaian", `Daftar pekerjaan "${JENIS_RANGKAIAN[x.jenis]}" dibuat`, a);
    return id;
}
export async function buatRangkaian(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), karyawanId = idSah(v.karyawanId), jenis = teks(v.jenis, 20) as JenisRangkaian, tgl = tanggal(v.tanggal);
    if (!id || !karyawanId || !Object.hasOwn(JENIS_RANGKAIAN, jenis)) return ASING;
    if (!tgl) return tolak(400, "Isi tanggal berlakunya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [lama] = await tx.select().from(hrRangkaian).where(eq(hrRangkaian.id, id));
        if (lama) return isiSama(lama, { karyawanId, jenis, tanggal: tgl, keterangan: teks(v.keterangan, 300) }) ? { id } : SUDAH_ADA;
        if (!await muatKaryawan(karyawanId, tx)) return tolak(404, "Karyawan itu tidak ditemukan.");
        const r = await susunRangkaian(tx, { id, karyawanId, jenis, tanggal: tgl, keterangan: teks(v.keterangan, 300) }, a);
        return r === id ? { id } : tolak(409, `Daftar pekerjaan "${JENIS_RANGKAIAN[jenis]}" untuk orang ini masih berjalan.`);
    });
}
const muatButir = async (tx: Tx, id: string) => (await tx.select({ b: hrRangkaianButir, r: hrRangkaian }).from(hrRangkaianButir).innerJoin(hrRangkaian, eq(hrRangkaian.id, hrRangkaianButir.rangkaianId)).where(eq(hrRangkaianButir.id, id)))[0];
/** Penanggung jawabnya atau HRD. `hasil` kosong = dibuka lagi karena salah tandai, hanya HRD. */
export async function isiButir(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), hasil = v.hasil === null ? null : teks(v.hasil, 20), catatan = teks(v.catatan, 300);
    if (!id || (hasil !== null && hasil !== "selesai" && hasil !== "tidak_perlu")) return ASING;
    if (hasil === "tidak_perlu" && !catatan) return tolak(400, "Tulis kenapa pekerjaan ini tidak perlu.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const x = await muatButir(tx, id);
        if (!x || !(a.kelola || x.b.pjId === a.id)) return tolak(404, "Pekerjaan itu tidak ditemukan.");
        if (x.r.status !== "berjalan") return BERUBAH;
        if (x.b.hasil === hasil && x.b.catatan === catatan) return { id };
        if (x.b.hasil && !a.kelola) return tolak(409, "Pekerjaan ini sudah ditandai. Minta HRD bila perlu diubah.");
        await tx.update(hrRangkaianButir).set(hasil ? { hasil, catatan, olehNama: a.nama, pada: new Date() } : { hasil: null, catatan: "", olehNama: null, pada: null }).where(eq(hrRangkaianButir.id, id));
        await catat(tx, x.r.karyawanId, "rangkaian", `${x.b.bagian}: ${x.b.isi} ${hasil === "selesai" ? "selesai" : hasil ? "tidak perlu" : "dibuka lagi"}${catatan ? `. ${catatan}` : ""}`, a);
        return { id };
    });
}
export async function aturPj(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), pjId = teks(v.pjId, 100) || null;
    if (!id) return ASING;
    return db.transaction(async (tx) => {
        await kunci(tx);
        const x = await muatButir(tx, id), [p] = pjId ? await baris<{ nama: string }>(sql`SELECT name AS nama FROM "user" WHERE id = ${pjId} AND NOT coalesce(banned, false)`, tx) : [{ nama: "" }];
        if (!x || !p) return BERUBAH;
        if (x.r.status !== "berjalan" || x.b.hasil) return BERUBAH;
        await tx.update(hrRangkaianButir).set({ pjId, pjNama: p.nama }).where(eq(hrRangkaianButir.id, id));
        await catat(tx, x.r.karyawanId, "rangkaian", `${x.b.bagian}: ${x.b.isi} ${pjId ? `diserahkan ke ${p.nama}` : "tidak lagi punya petugas"}`, a);
        return { id };
    });
}
export async function tambahButir(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), rangkaianId = idSah(v.rangkaianId), bagian = teks(v.bagian, 60), isi = teks(v.isi, 300);
    if (!id || !rangkaianId) return ASING;
    if (!bagian || !isi) return tolak(400, "Isi bagian dan pekerjaannya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [r] = await tx.select().from(hrRangkaian).where(eq(hrRangkaian.id, rangkaianId)), [ada] = await tx.select().from(hrRangkaianButir).where(eq(hrRangkaianButir.id, id));
        if (ada) return ada.isi === isi && ada.bagian === bagian ? { id } : SUDAH_ADA;
        if (r?.status !== "berjalan") return BERUBAH;
        const [{ n }] = await baris<{ n: number }>(sql`SELECT count(*)::int + 1 AS n FROM hr.rangkaian_butir WHERE rangkaian_id = ${rangkaianId}::uuid`, tx);
        if (n > 100) return tolak(400, "Satu daftar paling banyak 100 pekerjaan.");
        await tx.insert(hrRangkaianButir).values({ id, rangkaianId, urut: n, bagian, isi });
        await catat(tx, r.karyawanId, "rangkaian", `Pekerjaan ditambahkan untuk ${bagian}: ${isi}`, a);
        return { id };
    });
}
export async function tutupRangkaian(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), batal = v.batal === true, alasan = teks(v.alasan, 300);
    if (!id) return ASING;
    if (batal && !alasan) return tolak(400, "Tulis alasan membatalkannya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [r] = await tx.select().from(hrRangkaian).where(eq(hrRangkaian.id, id));
        if (r?.status !== "berjalan") return BERUBAH;
        const sisa = batal ? [] : await tx.select({ id: hrRangkaianButir.id }).from(hrRangkaianButir).where(and(eq(hrRangkaianButir.rangkaianId, id), isNull(hrRangkaianButir.hasil)));
        if (sisa.length) return tolak(409, `Masih ada ${sisa.length} pekerjaan yang belum ditandai.`);
        await tx.update(hrRangkaian).set({ status: batal ? "batal" : "selesai", alasan, ditutupPada: new Date() }).where(eq(hrRangkaian.id, id));
        await catat(tx, r.karyawanId, "rangkaian", `Daftar pekerjaan "${JENIS_RANGKAIAN[r.jenis]}" ${batal ? `dibatalkan: ${alasan}` : "selesai"}`, a);
        return { id };
    });
}
