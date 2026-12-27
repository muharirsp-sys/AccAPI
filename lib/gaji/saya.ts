/*
 * Tujuan: Penghasilan milik sendiri di Halaman Saya (owner Q381, Q382, Q400, Q401): slip yang sudah dibuka beserta beda dengan gajian sebelumnya, pertanyaan atas slip, dan perkembangan insentif beserta yang masih kurang. Hanya memuat data orang itu sendiri.
 * Caller: app/api/saya, app/api/gaji (jawabTanya). Uji: ./gaji-pg.test.ts. Dependensi: ./insentif, ./aturan. Main Functions: isiPenghasilan, tanyaSlip, jawabTanya. Side Effects: tulis hr.gaji_tanya, gaji_jejak.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { hrGajiTanya } from "@/db/schema";
import { db } from "@/lib/db";
import { id as idSah, teks } from "@/lib/gudang/aturan";
import { muatKaryawan, type Karyawan } from "@/lib/hr/dasar";
import { SLIP_TERBUKA, bedaSlip, type Baris, type StatusGaji } from "./aturan";
import { ASING, BERUBAH, SENDIRI, SUDAH_ADA, TIADA, baris, catatGaji, kunciBulan, namaBulan, jalankan, tolak, type AktorGaji, type Isian, type Tolak } from "./dasar";
import { muatInsentif } from "./insentif";

const terbuka = sql`${sql.param([...SLIP_TERBUKA])}::text[]`;
export async function isiPenghasilan(k: Karyawan, hariIni: string) {
    const [y, m] = hariIni.split("-").map(Number), bulan = [0, 1, 2].map((n) => { const i = y * 12 + m - 1 - n; return { tahun: Math.floor(i / 12), bulan: (i % 12) + 1 }; });
    const [slip, tanya, kode] = await Promise.all([
        baris<{ periodeId: string; bulan: string; status: StatusGaji; jabatan: string; bagian: string; baris: Baris[]; hasil: number; potong: number; beban: number; bersih: number; bayar: string; dibayarPada: string | null }>(sql`SELECT o.periode_id AS "periodeId", p.bulan, o.status, o.jabatan, o.bagian, o.baris, o.hasil::float8 AS hasil, o.potong::float8 AS potong, o.beban::float8 AS beban, o.bersih::float8 AS bersih, to_char(p.bayar, 'YYYY-MM-DD') AS bayar, to_char(o.dibayar_pada, 'YYYY-MM-DD') AS "dibayarPada" FROM hr.gaji_orang o JOIN hr.gaji_periode p ON p.id = o.periode_id WHERE o.karyawan_id = ${k.id}::uuid AND o.status = ANY(${terbuka}) ORDER BY p.bulan DESC LIMIT 13`),
        baris<{ id: string; periodeId: string; tanya: string; pada: string; jawab: string | null; jawabNama: string | null }>(sql`SELECT id, periode_id AS "periodeId", tanya, pada, jawab, jawab_nama AS "jawabNama" FROM hr.gaji_tanya WHERE karyawan_id = ${k.id}::uuid ORDER BY pada DESC LIMIT 60`),
        baris<{ kode: string }>(sql`SELECT kode FROM hr.kode WHERE karyawan_id = ${k.id}::uuid UNION SELECT sales_code FROM hr.insentif_hak WHERE karyawan_id = ${k.id}::uuid AND status <> 'lepas'`),
    ]);
    const punya = new Set(kode.map((x) => x.kode)), hak = punya.size ? await Promise.all(bulan.map((b) => muatInsentif(b.tahun, b.bulan, hariIni, punya))) : [];
    // Hak yang dibagi hanya menampilkan bagiannya sendiri; pembagian orang lain tidak ikut terbaca.
    const insentif = hak.map((h, i) => ({ nama: namaBulan(kunciBulan(bulan[i].tahun, bulan[i].bulan)), gagal: h.gagal, sisaHari: h.sisaHari, rows: h.rows.flatMap((r) => { const saya = r.bagian.find((b) => b.karyawanId === k.id), pemilik = r.pemilik?.id === k.id; return r.bagian.length ? (saya ? [{ kode: r.kode, principle: r.principle, nilai: saya.bruto, pph: saya.pph, status: r.status === "koreksi" ? r.status : saya.status === "dibayar" ? "dibayar" as const : "setuju" as const, dibayar: saya.status === "dibayar" ? saya.bruto : null, dibagi: r.bagian.length > 1, syarat: [] as typeof r.syarat }] : []) : pemilik ? [{ kode: r.kode, principle: r.principle, nilai: r.nilai, pph: r.pph, status: r.status, dibayar: r.lunas?.nilai ?? null, dibagi: false, syarat: r.syarat }] : []; }) })).filter((h) => h.rows.length);
    return { slip: slip.slice(0, 12).map((s, i) => ({ ...s, nama: namaBulan(s.bulan), lalu: slip[i + 1] ? { nama: namaBulan(slip[i + 1].bulan), bersih: slip[i + 1].bersih, beda: bedaSlip(s.baris, slip[i + 1].baris) } : null, tanya: tanya.filter((t) => t.periodeId === s.periodeId) })), insentif };
}
export async function tanyaSlip(v: Isian, k: Karyawan): Promise<object | Tolak> {
    const id = idSah(v.id), periodeId = idSah(v.periodeId), tanya = teks(v.tanya, 500);
    if (!id || !periodeId) return ASING;
    if (!tanya) return tolak(400, "Tulis pertanyaannya.");
    const [slip] = await baris<{ ya: boolean; menunggu: number }>(sql`SELECT EXISTS (SELECT 1 FROM hr.gaji_orang WHERE periode_id = ${periodeId}::uuid AND karyawan_id = ${k.id}::uuid AND status = ANY(${terbuka})) AS ya, (SELECT count(*)::int FROM hr.gaji_tanya WHERE karyawan_id = ${k.id}::uuid AND jawab IS NULL) AS menunggu`);
    if (!slip.ya) return TIADA;
    if (slip.menunggu >= 5) return tolak(409, "Masih ada 5 pertanyaan yang belum dijawab. Tunggu jawabannya dulu.");
    const [r] = await db.insert(hrGajiTanya).values({ id, periodeId, karyawanId: k.id, tanya, pada: new Date() }).onConflictDoNothing().returning({ id: hrGajiTanya.id });
    if (!r) { const [ada] = await db.select().from(hrGajiTanya).where(and(eq(hrGajiTanya.id, id), eq(hrGajiTanya.karyawanId, k.id))); return ada?.tanya === tanya ? { id } : SUDAH_ADA; }
    return { id };
}
export async function jawabTanya(v: Isian, a: AktorGaji): Promise<object | Tolak> {
    const id = idSah(v.id), jawab = teks(v.jawab, 1000);
    if (!id) return ASING;
    if (!jawab) return tolak(400, "Tulis jawabannya.");
    return jalankan(async (tx) => {
        const [t] = await tx.select().from(hrGajiTanya).where(eq(hrGajiTanya.id, id)).for("update");
        if (!t) return TIADA;
        if (t.jawab !== null) return BERUBAH;
        if ((await muatKaryawan(t.karyawanId, tx))?.userId === a.id) return SENDIRI;
        await tx.update(hrGajiTanya).set({ jawab, jawabNama: a.nama, jawabPada: new Date() }).where(and(eq(hrGajiTanya.id, id), isNull(hrGajiTanya.jawab)));
        await catatGaji(tx, a, "jawab", "Menjawab pertanyaan slip", { periodeId: t.periodeId, karyawanId: t.karyawanId });
        return { id };
    });
}
