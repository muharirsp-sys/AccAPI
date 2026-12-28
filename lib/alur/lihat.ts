/*
 * Tujuan: Isi layar Alur Kerja: tugas saya, pekerjaan yang saya ikuti, alur beserta versi dan percobaannya, langkah bersama beserta alur yang memakainya, dan perbandingan rancangan dengan pekerjaan lama (owner Q814-Q823, Q849).
 *   Satu pekerjaan hanya terbaca yang memulai, yang pernah atau sedang memegang langkahnya, penanggung jawab alurnya, dan yang diberi izin alur kerja.
 * Caller: app/api/{alur,saya}. Uji: ./alur-pg.test.ts. Dependensi: ./{aturan,db,kerja,peran}. Main Functions: tugasSaya, jumlahTugasAlur, daftarKerja, rincianKerja, daftarMulai, daftarAlur, rincianAlur, bandingAlur, daftarBersama, bentukAlur. Side Effects: baca saja.
 */
import { and, asc, desc, eq, inArray, ne, sql, type SQL } from "drizzle-orm";
import { alur, alurBersama, alurKerja, alurTugas, kontrolAuditLog } from "@/db/schema";
import { keadaanAturan, lihatAturan, type KeadaanAturan } from "@/lib/aturan/aturan";
import { db } from "@/lib/db";
import { AKTIF, baris } from "@/lib/hr/dasar";
import { BATAS_ALUR, kurangCoba, langkahVersi, putarUlang, tahanPindah, type AktorAlur, type Hasil, type Petugas, type StatusKerja, type StatusTugas } from "./aturan";
import { ENTITAS, pilihanPetugas, type Alur } from "./db";
import { ENTITAS_KERJA } from "./kerja";
import { PERAN, kunciPemulai, orangKunci, peranAkun } from "./peran";

const A = alur, K = alurKerja, T = alurTugas, M = alurBersama, L = kontrolAuditLog, MAKS = 300;
const iso = (d: Date | null) => d?.toISOString() ?? null;
/** Jumlah seluruhnya menempel di tiap baris dan tidak ikut keluar. */
const tanpaN = <X extends { n: number }>({ n, ...r }: X) => { void n; return r; };
const riwayat = async (entitas: string, id: string) => (await db.select({ id: L.id, ket: L.action, oleh: L.actorName, pada: L.createdAt }).from(L).where(and(eq(L.entity, entitas), eq(L.entityId, id))).orderBy(desc(L.createdAt)).limit(100)).map((j) => ({ ...j, oleh: j.oleh ?? "", pada: j.pada.toISOString() }));

// ---------------------------------------------------------------- tugas saya
/** Langkah yang penerimanya sudah tidak ada orangnya tampil di penanggung jawab alurnya, atau di pengesah bila akun penanggung jawabnya juga sudah tidak aktif, supaya tidak hilang dan bisa dialihkan. */
type Pembaca = Pick<AktorAlur, "id" | "sahkan">;
const TUGASKU = (a: Pembaca) => sql`t.status = 'buka' AND k.status = 'jalan' AND (t.penerima IN (SELECT kunci FROM peran WHERE id = ${a.id}) OR (NOT EXISTS (SELECT 1 FROM peran p WHERE p.kunci = t.penerima) AND (a.pemilik_id = ${a.id} OR (${a.sahkan} AND NOT EXISTS (SELECT 1 FROM peran p WHERE p.id = a.pemilik_id)))))`;
const DARI = sql`FROM alur_tugas t JOIN alur_kerja k ON k.id = t.kerja_id JOIN alur a ON a.id = k.alur_id`;
export type TugasAlur = { kerjaId: string; urut: number; nomor: string; judul: string; alur: string; nama: string; putaran: number; penerima: string; pemulai: string; dibuka: string; batas: string; lewat: boolean; /** Tidak ada petugasnya, jadi tampil di penanggung jawab alur untuk dialihkan. */ tanpa: boolean };
export async function tugasSaya(a: Pembaca, hariIni: string): Promise<{ rows: TugasAlur[]; jumlah: number }> {
    const rows = await baris<TugasAlur & { n: number }>(sql`${PERAN(hariIni)} SELECT k.id::text AS "kerjaId", t.urut, k.nomor, k.judul, a.nama AS alur, t.nama, t.putaran, t.penerima_nama AS penerima, k.pemulai_nama AS pemulai, t.dibuka_pada AS dibuka, t.batas, t.batas < now() AS lewat, NOT EXISTS (SELECT 1 FROM peran p WHERE p.kunci = t.penerima) AS tanpa, count(*) OVER ()::int AS n ${DARI} WHERE ${TUGASKU(a)} ORDER BY t.batas, k.nomor, t.urut LIMIT ${MAKS}`);
    return { rows: rows.map(tanpaN).map((r) => ({ ...r, dibuka: new Date(r.dibuka).toISOString(), batas: new Date(r.batas).toISOString() })), jumlah: rows[0]?.n ?? 0 };
}
/** Untuk Halaman Saya. */
export async function jumlahTugasAlur(a: Pembaca, hariIni: string): Promise<{ jumlah: number; lewat: number }> {
    // Hampir selalu kosong, jadi daftar petugasnya baru dihitung bila memang ada langkah yang terbuka.
    const [ada] = await baris<{ ya: boolean }>(sql`SELECT EXISTS (SELECT 1 FROM alur_tugas WHERE status = 'buka') AS ya`);
    return ada.ya ? (await baris<{ jumlah: number; lewat: number }>(sql`${PERAN(hariIni)} SELECT count(*)::int AS jumlah, count(*) FILTER (WHERE t.batas < now())::int AS lewat ${DARI} WHERE ${TUGASKU(a)}`))[0] : { jumlah: 0, lewat: 0 };
}

// ---------------------------------------------------------------- pekerjaan
export type BarisKerja = { id: string; nomor: string; judul: string; alur: string; ke: number; pemulai: string; status: StatusKerja; dibuat: string; selesai: string | null; /** Langkah yang sedang dikerjakan. */ kini: { nama: string; penerima: string; batas: string; lewat: boolean }[] };
const BOLEH_KERJA = (a: AktorAlur): SQL => (a.lihat ? sql`true` : sql`(k.pemulai_id = ${a.id} OR a.pemilik_id = ${a.id} OR EXISTS (SELECT 1 FROM alur_tugas t WHERE t.kerja_id = k.id AND (t.oleh_id = ${a.id} OR t.penerima IN (SELECT kunci FROM peran WHERE id = ${a.id}))))`);
export async function daftarKerja(a: AktorAlur, hariIni: string, selesai: boolean): Promise<{ rows: BarisKerja[]; jumlah: number }> {
    const rows = await baris<Omit<BarisKerja, "kini"> & { n: number }>(sql`${PERAN(hariIni)} SELECT k.id::text AS id, k.nomor, k.judul, a.nama AS alur, a.ke::int AS ke, k.pemulai_nama AS pemulai, k.status, k.dibuat_pada AS dibuat, k.selesai_pada AS selesai, count(*) OVER ()::int AS n FROM alur_kerja k JOIN alur a ON a.id = k.alur_id WHERE (k.status <> 'jalan') = ${selesai} AND ${BOLEH_KERJA(a)} ORDER BY ${selesai ? sql`k.selesai_pada DESC` : sql`k.dibuat_pada`}, k.nomor LIMIT ${MAKS}`);
    const tugas = rows.length ? await db.select().from(T).where(and(inArray(T.kerjaId, rows.map((r) => r.id)), eq(T.status, "buka"))).orderBy(asc(T.batas)) : [], kini = Date.now();
    return { rows: rows.map(tanpaN).map((r) => ({ ...r, dibuat: new Date(r.dibuat).toISOString(), selesai: r.selesai && new Date(r.selesai).toISOString(), kini: tugas.filter((t) => t.kerjaId === r.id).map((t) => ({ nama: t.nama, penerima: t.penerimaNama, batas: t.batas!.toISOString(), lewat: t.batas!.getTime() < kini })) })), jumlah: rows[0]?.n ?? 0 };
}
export type TugasRinci = { urut: number; langkah: string; nama: string; putaran: number; status: StatusTugas; penerima: string; /** Orang yang bisa mengerjakannya sekarang, hanya untuk yang sedang terbuka. */ orang: string[]; dibuka: string | null; batas: string | null; lewat: boolean; hasil: string | null; catatan: string; oleh: string | null; selesai: string | null; /** Yang harus dikerjakan dan pilihan hasilnya, hanya untuk pemegangnya. */ kerjakan: { tugas: string; hasil: Hasil[] } | null };
export async function rincianKerja(a: AktorAlur, id: string, hariIni: string) {
    const [ada] = await baris<{ id: string }>(sql`${PERAN(hariIni)} SELECT k.id FROM alur_kerja k JOIN alur a ON a.id = k.alur_id WHERE k.id = ${id}::uuid AND ${BOLEH_KERJA(a)}`);
    if (!ada) return null;
    const [[{ k, r }], tugas, peran, jejak] = await Promise.all([db.select({ k: K, r: A }).from(K).innerJoin(A, eq(A.id, K.alurId)).where(eq(K.id, id)), db.select().from(T).where(eq(T.kerjaId, id)).orderBy(asc(T.urut)), peranAkun(a.id, hariIni), riwayat(ENTITAS_KERJA, id)]);
    const jalan = k.status === "jalan", urus = jalan && (a.sahkan || r.pemilikId === a.id), orang = await orangKunci(jalan ? tugas.filter((t) => t.status === "buka").map((t) => t.penerima) : [], hariIni), kini = Date.now();
    return {
        k: { id: k.id, nomor: k.nomor, judul: k.judul, uraian: k.uraian, rujukan: k.rujukan, pemulai: k.pemulaiNama, status: k.status, dibuat: k.dibuatPada.toISOString(), selesai: iso(k.selesaiPada), hentiNama: k.hentiNama, hentiKet: k.hentiKet, versi: k.versi },
        alur: { id: r.id, nomor: r.nomor, nama: r.nama, ke: r.ke, tujuan: r.tujuan, pemilik: r.pemilikNama, langkah: r.langkah, terbaca: lihatAturan(r, a) }, /** Orang yang bisa menerima alihan; null = akun ini tidak boleh mengalihkan. */ alihkan: urus ? await semuaOrang() : null, hentikan: jalan && (urus || k.pemulaiId === a.id),
        tugas: tugas.map((t): TugasRinci => { const l = r.langkah.find((x) => x.kode === t.langkah), buka = jalan && t.status === "buka"; return { urut: t.urut, langkah: t.langkah, nama: t.nama, putaran: t.putaran, status: t.status, penerima: t.penerimaNama, orang: buka ? (orang.get(t.penerima) ?? []).map((o) => o.nama) : [], dibuka: iso(t.dibukaPada), batas: iso(t.batas), lewat: buka && t.batas!.getTime() < kini, hasil: t.hasil, catatan: t.catatan, oleh: t.olehNama, selesai: iso(t.selesaiPada), kerjakan: buka && l && peran.has(t.penerima) ? { tugas: l.tugas, hasil: l.hasil } : null }; }),
        riwayat: jejak,
    };
}
export type RincianKerja = NonNullable<Awaited<ReturnType<typeof rincianKerja>>>;
/** Alur yang berlaku hari ini dan boleh dimulai akun ini. */
export async function daftarMulai(a: Pick<AktorAlur, "id">, hariIni: string) {
    const [semua, peran] = await Promise.all([db.select().from(A).where(eq(A.status, "sah")).orderBy(asc(A.nama), asc(A.nomor)), peranAkun(a.id, hariIni)]);
    return semua.filter((r) => { const k = kunciPemulai(r.pemulai); return keadaanAturan(r, hariIni) === "berlaku" && (k === null || peran.has(k)); }).map((r) => ({ id: r.id, nomor: r.nomor, nama: r.nama, tujuan: r.tujuan, langkah: r.langkah }));
}
export type AlurMulai = Awaited<ReturnType<typeof daftarMulai>>[number];

// ---------------------------------------------------------------- alur dan versinya
const URUT: Record<KeadaanAturan, number> = { berlaku: 0, nanti: 1, ajukan: 2, draf: 3, habis: 4, henti: 5, batal: 6 };
export type BarisAlur = { id: string; ke: number; nomor: string; nama: string; tujuan: string; langkah: number; pemilik: string; mulai: string; sampai: string | null; keadaan: KeadaanAturan; /** Versi lain yang masih disusun, menunggu pengesahan, atau akan berlaku. */ lain: { id: string; ke: number; keadaan: KeadaanAturan } | null; /** Pekerjaan yang sedang berjalan pada semua versinya. */ jalan: number; lewat: number; putus: boolean };
export async function daftarAlur(a: AktorAlur, hariIni: string): Promise<BarisAlur[]> {
    const [semua, kerja] = await Promise.all([
        db.select().from(A).where(a.lihat ? undefined : eq(A.pemilikId, a.id)).orderBy(desc(A.dibuatPada)).limit(2000),
        baris<{ kode: string; jalan: number; lewat: number }>(sql`SELECT k.kode::text AS kode, count(DISTINCT k.id)::int AS jalan, count(DISTINCT k.id) FILTER (WHERE t.batas < now())::int AS lewat FROM alur_kerja k LEFT JOIN alur_tugas t ON t.kerja_id = k.id AND t.status = 'buka' WHERE k.status = 'jalan' AND (${a.lihat} OR k.alur_id IN (SELECT id FROM alur WHERE pemilik_id = ${a.id})) GROUP BY k.kode`),
    ]);
    const per = new Map<string, Alur[]>(), n = new Map(kerja.map((k) => [k.kode, k]));
    for (const r of semua) per.set(r.kode, [...(per.get(r.kode) ?? []), r]);
    return [...per.values()].map((versi): BarisAlur => {
        const urut = versi.map((r) => ({ r, k: keadaanAturan(r, hariIni) })).sort((x, y) => URUT[x.k] - URUT[y.k] || y.r.ke - x.r.ke), { r, k } = urut[0], lain = urut.find((x) => x.r.id !== r.id && (x.k === "draf" || x.k === "ajukan" || x.k === "nanti")), h = n.get(r.kode);
        return { id: r.id, ke: r.ke, nomor: r.nomor, nama: r.nama, tujuan: r.tujuan, langkah: r.langkah.length, pemilik: r.pemilikNama, mulai: r.mulai, sampai: r.sampai, keadaan: k, lain: lain ? { id: lain.r.id, ke: lain.r.ke, keadaan: lain.k } : null, jalan: h?.jalan ?? 0, lewat: h?.lewat ?? 0, putus: versi.some((x) => langkahVersi(x, a, hariIni).includes("putus")) };
    }).sort((x, y) => Number(y.putus) - Number(x.putus) || URUT[x.keadaan] - URUT[y.keadaan] || x.nomor.localeCompare(y.nomor));
}
/** Beda dua versi dalam kalimat: langkah yang ditambah, dibuang, atau isinya berubah. */
function bedaVersi(lama: Alur, baru: Alur): string[] {
    const isi = (l: Alur["langkah"][number]) => JSON.stringify([l.nama, l.tugas, l.petugas.jenis, l.petugas.id, l.jam, l.tunggu, l.hasil.map((h) => [h.nama, h.ke, h.tutup])]);
    return [
        ...baru.langkah.filter((l) => !lama.langkah.some((x) => x.kode === l.kode)).map((l) => `Langkah "${l.nama}" ditambahkan.`), ...lama.langkah.filter((l) => !baru.langkah.some((x) => x.kode === l.kode)).map((l) => `Langkah "${l.nama}" dibuang.`),
        ...baru.langkah.flatMap((l) => { const x = lama.langkah.find((y) => y.kode === l.kode); return x && isi(x) !== isi(l) ? [`Langkah "${l.nama}" diubah.`] : []; }),
        ...(JSON.stringify([lama.pemulai.jenis, lama.pemulai.id]) !== JSON.stringify([baru.pemulai.jenis, baru.pemulai.id]) ? ["Yang boleh memulai diubah."] : []), ...(lama.langkah[0].kode !== baru.langkah[0].kode ? ["Langkah pertamanya berbeda."] : []),
    ];
}
/** Penanggung jawab tanpa izin hanya membaca pekerjaan pada versi yang ditanggungnya; versi lain bisa sudah milik orang lain. */
const KERJANYA = (a: AktorAlur) => (a.lihat ? undefined : inArray(K.alurId, db.select({ id: A.id }).from(A).where(eq(A.pemilikId, a.id))));
export async function rincianAlur(a: AktorAlur, id: string, hariIni: string) {
    const [r] = await db.select().from(A).where(eq(A.id, id));
    if (!r || !lihatAturan(r, a)) return null;
    const keadaan = keadaanAturan(r, hariIni), rancangan = keadaan === "draf" || keadaan === "ajukan";
    const [versi, jejak, kerja, bersama] = await Promise.all([db.select().from(A).where(eq(A.kode, r.kode)).orderBy(desc(A.ke)), riwayat(ENTITAS, r.kode), db.select().from(K).where(and(eq(K.kode, r.kode), eq(K.status, "jalan"), KERJANYA(a))).orderBy(asc(K.dibuatPada)).limit(BATAS_ALUR.pindah), db.select({ id: M.id, nama: M.nama, versi: M.versi, aktif: M.aktif }).from(M)]);
    const tugas = kerja.length ? await db.select().from(T).where(and(inArray(T.kerjaId, kerja.map((k) => k.id)), inArray(T.status, ["buka", "tunggu"]))).orderBy(asc(T.urut)) : [];
    const ke = new Map(versi.map((x) => [x.id, x.ke])), lama = versi.find((x) => x.ke < r.ke && x.status !== "batal" && x.status !== "draf"), { langkah, ...isi } = r;
    return {
        r: { ...isi, langkah, dibuatPada: r.dibuatPada.toISOString(), diajukanPada: iso(r.diajukanPada), diputusPada: iso(r.diputusPada), hentiPada: iso(r.hentiPada) }, keadaan, langkah: langkahVersi(r, a, hariIni),
        kurang: rancangan ? [...(r.ke > 1 && !r.ubahKet ? ["Tulis yang berubah dari versi sebelumnya dan alasannya, lewat Ubah rancangan."] : []), ...kurangCoba(r.coba)] : [],
        /** Langkah yang isi langkah bersamanya sudah berubah sesudah disalin (Q821). */
        ketinggalan: langkah.flatMap((l) => { const b = l.bersama && bersama.find((x) => x.id === l.bersama!.id); return b && (b.versi > l.bersama!.versi || !b.aktif) ? [b.aktif ? `Langkah "${l.nama}" disalin dari langkah bersama "${b.nama}", yang sudah diubah sesudah itu.` : `Langkah bersama "${b.nama}" yang dipakai langkah "${l.nama}" sudah ditutup.`] : []; }),
        lama: lama && (rancangan || keadaan === "berlaku" || keadaan === "nanti") ? { ke: lama.ke, beda: bedaVersi(lama, r) } : null,
        versi: versi.filter((x) => lihatAturan(x, a)).map((x) => ({ id: x.id, ke: x.ke, keadaan: keadaanAturan(x, hariIni), mulai: x.mulai, sampai: x.sampai, ubahKet: x.ubahKet, oleh: x.olehNama, diputus: x.diputusNama })),
        kerja: kerja.map((k) => { const t = tugas.filter((x) => x.kerjaId === k.id); return { id: k.id, nomor: k.nomor, judul: k.judul, ke: ke.get(k.alurId) ?? 0, dibuat: k.dibuatPada.toISOString(), kini: t.filter((x) => x.status === "buka").map((x) => x.nama), tahan: k.alurId === r.id ? null : tahanPindah(t, langkah) }; }),
        /** Pekerjaan pada versi lain bisa dipindah ke versi ini oleh pengesah yang tidak menyusunnya (Q823). */
        pindah: keadaan === "berlaku" && a.sahkan && r.olehId !== a.id, riwayat: jejak,
    };
}
export type RincianAlur = NonNullable<Awaited<ReturnType<typeof rincianAlur>>>;
/** Menjalankan pekerjaan lama yang sudah selesai pada rancangan ini, tanpa menyentuh pekerjaannya (Q849). */
export async function bandingAlur(a: AktorAlur, id: string): Promise<{ jumlah: number; sama: number; rows: { id: string; nomor: string; judul: string; hasil: string }[] } | null> {
    const [r] = await db.select().from(A).where(eq(A.id, id));
    if (!r || !lihatAturan(r, a)) return null;
    const kerja = await db.select().from(K).where(and(eq(K.kode, r.kode), eq(K.status, "selesai"), ne(K.alurId, r.id), KERJANYA(a))).orderBy(desc(K.selesaiPada)).limit(BATAS_ALUR.banding), tugas = kerja.length ? await db.select().from(T).where(and(inArray(T.kerjaId, kerja.map((k) => k.id)), eq(T.status, "selesai"))).orderBy(asc(T.selesaiPada), asc(T.urut)) : [];
    const rows = kerja.map((k) => { const h = putarUlang(r.langkah, tugas.filter((t) => t.kerjaId === k.id).map((t) => ({ langkah: t.langkah, hasil: t.hasil! }))); return { id: k.id, nomor: k.nomor, judul: k.judul, hasil: h.berhenti ? `Berhenti: ${h.berhenti}.` : h.sisa.length ? `Belum selesai: masih menunggu ${h.sisa.join(", ")}.` : h.tak ? `Selesai, ${h.tak} langkah lama tidak dibutuhkan lagi.` : "" }; });
    return { jumlah: rows.length, sama: rows.filter((x) => !x.hasil).length, rows: rows.filter((x) => x.hasil) };
}

// ---------------------------------------------------------------- langkah bersama dan pilihan isian
export type BarisBersama = { id: string; nama: string; tugas: string; petugas: Petugas; jam: number; hasil: string[]; versi: number; oleh: string; pada: string; /** Alur yang menyalinnya dan masih disusun atau berlaku. `lama` = salinannya dari versi sebelumnya. */ dipakai: { id: string; nomor: string; nama: string; ke: number; keadaan: KeadaanAturan; lama: boolean }[] };
export async function daftarBersama(hariIni: string): Promise<BarisBersama[]> {
    const [semua, pakai] = await Promise.all([db.select().from(M).where(eq(M.aktif, true)).orderBy(asc(M.nama)), db.select().from(A).where(inArray(A.status, ["draf", "ajukan", "sah"])).orderBy(asc(A.nomor), desc(A.ke))]);
    const hidup = pakai.map((r) => ({ r, k: keadaanAturan(r, hariIni) })).filter((x) => x.k !== "habis");
    return semua.map((m) => ({ id: m.id, nama: m.nama, tugas: m.tugas, petugas: m.petugas, jam: m.jam, hasil: m.hasil, versi: m.versi, oleh: m.olehNama, pada: m.pada.toISOString(), dipakai: hidup.flatMap(({ r, k }) => { const s = r.langkah.filter((l) => l.bersama?.id === m.id); return s.length ? [{ id: r.id, nomor: r.nomor, nama: r.nama, ke: r.ke, keadaan: k, lama: s.some((l) => l.bersama!.versi < m.versi) }] : []; }) }));
}
const semuaOrang = () => baris<{ id: string; nama: string }>(sql`SELECT u.id, coalesce(u.name, u.id) AS nama FROM "user" u WHERE ${AKTIF} ORDER BY 2, 1 LIMIT 1000`);
export async function bentukAlur(hariIni: string) {
    const [pilihan, orang, bersama] = await Promise.all([pilihanPetugas(db), semuaOrang(), daftarBersama(hariIni)]);
    return { pilihan, orang, bersama: bersama.map(({ id, nama, tugas, petugas, jam, hasil, versi }) => ({ id, nama, tugas, petugas, jam, hasil, versi })) };
}
export type BentukAlur = Awaited<ReturnType<typeof bentukAlur>>;
