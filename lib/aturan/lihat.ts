/*
 * Tujuan: Isi layar Pusat Aturan: aturan yang disusun, satu aturan beserta versi, percobaan, yang sedang kena, dan pengecualiannya, tugas dari aturan, dan keterangan untuk layar lain (owner Q824-Q833, Q852).
 * Caller: app/api/{aturan,saya}, lib/pelanggan/db. Uji: ./aturan-pg.test.ts. Dependensi: ./{aturan,db,mesin}. Main Functions: daftarBuatan, rincianAturan, tugasAturan, jumlahTugasAturan, bentukAturan, catatanAturan. Side Effects: baca saja.
 */
import { and, asc, desc, eq, inArray, isNull, notLike, or, sql } from "drizzle-orm";
import { aturan, aturanKecuali, aturanKena, kontrolAuditLog } from "@/db/schema";
import { db } from "@/lib/db";
import { AKTIF, baris } from "@/lib/hr/dasar";
import { berlakuPada, contohBatas, kalimat, keadaanAturan, kurangCoba, kurangContoh, langkahAturan, lihatAturan, ujiTanggal, type AktorAturan, type HasilJalan, type IsiCatatan, type KeadaanAturan, type Kelompok, type Objek, type Tindakan } from "./aturan";
import { ENTITAS, type Kecuali } from "./db";
import { pilihanData, type Aturan } from "./mesin";

const A = aturan, X = aturanKecuali, K = aturanKena, L = kontrolAuditLog, MAKS = 300;
const iso = (d: Date | null) => d?.toISOString() ?? null;
/** Urutan memilih versi yang mewakili satu aturan di daftar. */
const URUT: Record<KeadaanAturan, number> = { berlaku: 0, nanti: 1, ajukan: 2, draf: 3, habis: 4, henti: 5, batal: 6 };
export type BarisAturan = { id: string; kode: string; ke: number; nomor: string; nama: string; kelompok: Kelompok; objek: Objek; tindakan: Tindakan; syarat: string[]; pemilik: string; mulai: string; sampai: string | null; keadaan: KeadaanAturan; /** Versi lain yang masih disusun atau menunggu pengesahan. */ lain: { id: string; ke: number; keadaan: KeadaanAturan } | null; kena: number; belum: number; jalan: HasilJalan | null; putus: boolean };
export async function daftarBuatan(a: AktorAturan, hariIni: string): Promise<BarisAturan[]> {
    const [semua, kena] = await Promise.all([
        db.select().from(A).where(a.lihat ? undefined : eq(A.pemilikId, a.id)).orderBy(desc(A.dibuatPada)).limit(2000),
        db.select({ kode: K.kode, kena: sql<number>`count(*)::int`, belum: sql<number>`count(*) FILTER (WHERE ${K.ditanganiPada} IS NULL)::int` }).from(K).where(isNull(K.hilangPada)).groupBy(K.kode),
    ]);
    const per = new Map<string, Aturan[]>(), n = new Map(kena.map((k) => [k.kode, k]));
    for (const r of semua) per.set(r.kode, [...(per.get(r.kode) ?? []), r]);
    return [...per.values()].map((versi): BarisAturan => {
        const urut = versi.map((r) => ({ r, k: keadaanAturan(r, hariIni) })).sort((x, y) => URUT[x.k] - URUT[y.k] || y.r.ke - x.r.ke), { r, k } = urut[0], lain = urut.find((x) => x.r.id !== r.id && (x.k === "draf" || x.k === "ajukan" || x.k === "nanti")), h = k === "berlaku" ? n.get(r.kode) : undefined;
        return { id: r.id, kode: r.kode, ke: r.ke, nomor: r.nomor, nama: r.nama, kelompok: r.kelompok, objek: r.objek, tindakan: r.tindakan, syarat: r.syarat.map((s) => kalimat(r.objek, s)), pemilik: r.pemilikNama, mulai: r.mulai, sampai: r.sampai, keadaan: k, lain: lain ? { id: lain.r.id, ke: lain.r.ke, keadaan: lain.k } : null, kena: h?.kena ?? 0, belum: h?.belum ?? 0, jalan: k === "berlaku" ? r.jalan : null, putus: versi.some((x) => langkahAturan(x, a, hariIni).includes("putus")) };
    }).sort((x, y) => Number(y.putus) - Number(x.putus) || URUT[x.keadaan] - URUT[y.keadaan] || x.nomor.localeCompare(y.nomor));
}
export type BarisKecuali = Omit<Kecuali, "pada" | "diputusPada"> & { pada: string; diputusPada: string | null; langkah: ("putus" | "cabut")[]; habis: boolean };
const rapiKecuali = (x: Kecuali, a: AktorAturan, hariIni: string): BarisKecuali => { const habis = x.sampai < hariIni; return { ...x, pada: x.pada.toISOString(), diputusPada: iso(x.diputusPada), habis, langkah: [...(x.status === "usul" && a.sahkan && x.olehId !== a.id ? ["putus"] as const : []), ...((x.status === "usul" || (x.status === "sah" && !habis)) && (a.sahkan || x.olehId === a.id) ? ["cabut"] as const : [])] }; };

export type BarisKena = { kode: string; kunci: string; nama: string; isi: IsiCatatan; sejak: string; ditanganiNama: string | null; ditanganiKet: string; ditanganiPada: string | null };
const rapiKena = (k: typeof K.$inferSelect): BarisKena => ({ kode: k.kode, kunci: k.kunci, nama: k.nama, isi: k.isi, sejak: k.sejak.toISOString(), ditanganiNama: k.ditanganiNama, ditanganiKet: k.ditanganiKet, ditanganiPada: iso(k.ditanganiPada) });

export async function rincianAturan(a: AktorAturan, id: string, hariIni: string) {
    const [r] = await db.select().from(A).where(eq(A.id, id));
    if (!r || !lihatAturan(r, a)) return null;
    const keadaan = keadaanAturan(r, hariIni), berlaku = keadaan === "berlaku", rancangan = keadaan === "draf" || keadaan === "ajukan";
    const [versi, kena, jumlah, kecuali, riwayat, induk, khusus] = await Promise.all([
        db.select().from(A).where(eq(A.kode, r.kode)).orderBy(desc(A.ke)),
        berlaku ? db.select().from(K).where(and(eq(K.kode, r.kode), isNull(K.hilangPada))).orderBy(sql`${K.ditanganiPada} IS NOT NULL`, asc(K.sejak), asc(K.nama)).limit(MAKS) : [],
        berlaku ? db.$count(K, and(eq(K.kode, r.kode), isNull(K.hilangPada))) : 0,
        a.lihat ? db.select().from(X).where(eq(X.kode, r.kode)).orderBy(sql`${X.status} <> 'usul'`, desc(X.pada)).limit(MAKS) : [],
        db.select({ id: L.id, ket: L.action, oleh: L.actorName, pada: L.createdAt }).from(L).where(and(eq(L.entity, ENTITAS), eq(L.entityId, r.kode), a.lihat ? undefined : notLike(L.action, "Pengecualian%"))).orderBy(desc(L.createdAt)).limit(100),
        r.ganti ? db.select({ id: A.id, nomor: A.nomor, nama: A.nama }).from(A).where(eq(A.kode, r.ganti)).orderBy(desc(A.ke)).limit(1) : [],
        db.select({ id: A.id, nomor: A.nomor, nama: A.nama, mulai: A.mulai, sampai: A.sampai, status: A.status }).from(A).where(and(eq(A.ganti, r.kode), eq(A.status, "sah"))),
    ]);
    const lama = versi.find((x) => x.id !== r.id && x.ke < r.ke && x.status !== "batal" && x.status !== "draf"), { versi: versiBaris, ...isi } = r;
    return {
        r: { ...isi, versi: versiBaris, dibuatPada: r.dibuatPada.toISOString(), diajukanPada: iso(r.diajukanPada), diputusPada: iso(r.diputusPada), hentiPada: iso(r.hentiPada) }, keadaan, langkah: langkahAturan(r, a, hariIni), kalimat: r.syarat.map((s) => kalimat(r.objek, s)),
        // Percobaan kemarin tidak dipakai lagi sebagai pegangan; mengajukan dan mengesahkan selalu mencoba ulang.
        kurang: rancangan ? [r.ke > 1 && !r.ubahKet ? "Tulis yang berubah dari versi sebelumnya dan alasannya, lewat Ubah rancangan." : null, kurangContoh(r.contoh), ...kurangCoba(r.coba, r.tindakan)].filter((x): x is string => x !== null) : [], batas: rancangan ? contohBatas(r.objek, r.syarat) : [], tanggal: rancangan ? ujiTanggal(r) : [],
        lama: lama && rancangan ? { ke: lama.ke, kalimat: lama.syarat.map((s) => kalimat(lama.objek, s)), pesan: lama.pesan, tindakan: lama.tindakan, contohHilang: lama.contoh.filter((c) => !r.contoh.some((x) => x.ket === c.ket)).map((c) => c.ket) } : null,
        versi: versi.map((x) => ({ id: x.id, ke: x.ke, keadaan: keadaanAturan(x, hariIni), mulai: x.mulai, sampai: x.sampai, ubahKet: x.ubahKet, oleh: x.olehNama, diputus: x.diputusNama })),
        kena: kena.map(rapiKena), jumlahKena: jumlah, menangani: berlaku && ["tugas", "ingat"].includes(r.tindakan) && [r.penerimaId, r.pemilikId].includes(a.id), kecuali: kecuali.map((x) => rapiKecuali(x, a, hariIni)),
        induk: induk[0] ?? null, khusus: khusus.filter((x) => berlakuPada(x, hariIni) || x.mulai > hariIni).map((x) => ({ id: x.id, nomor: x.nomor, nama: x.nama })), riwayat: riwayat.map((j) => ({ id: j.id, ket: j.ket, oleh: j.oleh ?? "", pada: j.pada.toISOString() })),
    };
}
export type RincianAturan = NonNullable<Awaited<ReturnType<typeof rincianAturan>>>;

/** Tugas milik penerimanya. Bila akun penerimanya sudah tidak aktif, tugasnya tampil di pemilik aturan supaya tidak hilang. */
const TUGASKU = (id: string) => and(isNull(K.hilangPada), isNull(K.ditanganiPada), eq(A.status, "sah"), eq(A.tindakan, "tugas"), or(eq(A.penerimaId, id), and(eq(A.pemilikId, id), sql`NOT EXISTS (SELECT 1 FROM "user" u WHERE u.id = ${A.penerimaId} AND ${AKTIF})`)));
export type TugasAturan = BarisKena & { /** Data yang diperiksa aturannya. */ kolom: string[]; aturanId: string; nomor: string; aturan: string; objek: Objek; pesan: string };
export async function tugasAturan(a: Pick<AktorAturan, "id">): Promise<{ rows: TugasAturan[]; jumlah: number }> {
    const rows = await db.select({ k: K, id: A.id, nomor: A.nomor, nama: A.nama, objek: A.objek, syarat: A.syarat, pesan: A.pesan, n: sql<number>`count(*) OVER ()::int` }).from(K).innerJoin(A, eq(A.id, K.aturanId)).where(TUGASKU(a.id)).orderBy(asc(K.sejak), asc(K.nama)).limit(MAKS);
    return { rows: rows.map((x) => ({ ...rapiKena(x.k), kolom: x.syarat.map((s) => s.kolom), aturanId: x.id, nomor: x.nomor, aturan: x.nama, objek: x.objek, pesan: x.pesan })), jumlah: rows[0]?.n ?? 0 };
}
/** Untuk Halaman Saya. Yang menunggu pengesahan dihitung Pusat Persetujuan. */
export const jumlahTugasAturan = async (akunId: string): Promise<number> => (await db.select({ n: sql<number>`count(*)::int` }).from(K).innerJoin(A, eq(A.id, K.aturanId)).where(TUGASKU(akunId)))[0].n;
/** Pilihan untuk menyusun: isi data yang ada, orang yang akunnya aktif, dan aturan umum yang boleh digantikan. */
export async function bentukAturan(hariIni: string) {
    const [pilihan, orang, umum] = await Promise.all([pilihanData(), baris<{ id: string; nama: string }>(sql`SELECT u.id, coalesce(u.name, u.id) AS nama FROM "user" u WHERE ${AKTIF} ORDER BY 2, 1 LIMIT 1000`),
        db.select().from(A).where(and(eq(A.status, "sah"), eq(A.bolehGanti, true))).orderBy(A.nomor, desc(A.ke))]);
    const kode = new Set<string>();
    return { pilihan, orang, umum: umum.filter((x) => (x.sampai === null || x.sampai >= hariIni) && !kode.has(x.kode) && kode.add(x.kode)).map((x) => ({ kode: x.kode, nomor: x.nomor, nama: x.nama, objek: x.objek })) };
}
export type BentukAturan = Awaited<ReturnType<typeof bentukAturan>>;
/** Keterangan dari aturan yang berlaku untuk satu catatan, dipakai layar lain. */
export type CatatanAturan = { kunci: string; nomor: string; nama: string; tindakan: Tindakan; pesan: string; sejak: string; ditangani: boolean };
export async function catatanAturan(objek: Objek, kunci: readonly string[]): Promise<CatatanAturan[]> {
    if (!kunci.length) return [];
    const rows = await db.select({ kunci: K.kunci, nomor: A.nomor, nama: A.nama, tindakan: A.tindakan, pesan: A.pesan, sejak: K.sejak, ditangani: K.ditanganiPada }).from(K).innerJoin(A, eq(A.id, K.aturanId)).where(and(eq(K.objek, objek), inArray(K.kunci, [...kunci]), isNull(K.hilangPada), eq(A.status, "sah"))).orderBy(asc(A.nomor), asc(K.kunci)).limit(20);
    return rows.map((x) => ({ ...x, sejak: x.sejak.toISOString(), ditangani: x.ditangani !== null }));
}
