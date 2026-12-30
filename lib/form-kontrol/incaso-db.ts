/*
 * Tujuan: Baca dan simpan pembagian Incaso (owner 26 Des 2026): sales dan toko khusus yang dipegang tiap Incaso.
 *   Kaitan akun (jenis akun) diatur ./incaso-akun; ganti nama di sini ikut mengubahnya.
 * Caller: app/api/form-kontrol/tagihan/incaso/route.ts. Uji: ./incaso-pg.test.ts.
 * Dependensi: ./incaso, db/schema (incasoBagian), lib/pemulihan/jejak. Main Functions: muatPembagian, simpanPembagian, gantiNamaIncaso.
 * Side Effects: tulis incaso_bagian + kontrol_audit_log. Tidak menulis ke Accurate.
 */
import { eq, sql } from "drizzle-orm";
import { incasoBagian } from "@/db/schema";
import { db } from "@/lib/db";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import { PANJANG_NAMA, rapikanNama, type Bagian } from "./incaso";

type Aktor = { id: string; nama: string };
type Kode = { asal: string; jenis: Bagian["jenis"]; kode: string };
/** Kode pelanggan tanpa akhiran divisi; bentuknya sama persis dengan indeks idx_customer_kode_dasar (0050). */
const KODE_DASAR = sql.raw(`regexp_replace(upper(btrim(c."customerNo")), '-[^-]+$', '')`);

/** Sales yang punya rute aktif atau pernah membawa form 60 hari terakhir, ditambah semua yang sudah dibagi (sales dan toko khusus). */
export async function muatPembagian(): Promise<Bagian[]> {
    const { rows } = await db.execute(sql`WITH s AS (
            SELECT DISTINCT sales_code AS kode FROM jks_master WHERE is_active
            UNION SELECT DISTINCT sales_code FROM form_tagihan WHERE tanggal > current_date - 60
            UNION SELECT kode FROM incaso_bagian WHERE jenis = 'sales' AND incaso IS NOT NULL)
        SELECT 'sales' AS jenis, s.kode, coalesce((SELECT p.sales_name FROM sales_profile p WHERE p.sales_code = s.kode), (SELECT min(e.name) FROM accurate_employee e WHERE e.number = s.kode), s.kode) AS nama, b.incaso
            FROM s LEFT JOIN incaso_bagian b ON b.jenis = 'sales' AND b.kode = s.kode
        UNION ALL SELECT 'toko', b.kode, coalesce((SELECT min(j.cust_name) FROM jks_master j WHERE j.cust_code = b.kode), (SELECT min(c.name) FROM customer c WHERE ${KODE_DASAR} = b.kode), (SELECT min(c.name) FROM customer c WHERE c."customerNo" = b.kode), b.kode), b.incaso
            FROM incaso_bagian b WHERE b.jenis = 'toko' AND b.incaso IS NOT NULL
        ORDER BY 1, 3, 2`);
    return rows as unknown as Bagian[];
}

/** Kode yang memang ada: sales lebih dulu, lalu toko. Kode pelanggan Accurate berakhiran divisi disimpan sebagai kode dasarnya, supaya nota tokonya di semua divisi ikut. */
async function kenaliKode(kode: readonly string[]): Promise<Map<string, Kode>> {
    const k = sql`unnest(${sql.param([...kode])}::text[]) AS x(kode)`;
    const { rows } = await db.execute(sql`SELECT x.kode AS asal, CASE WHEN EXISTS (SELECT 1 FROM sales_profile p WHERE p.sales_code = x.kode) OR EXISTS (SELECT 1 FROM accurate_employee e WHERE e.number = x.kode)
            OR EXISTS (SELECT 1 FROM jks_master j WHERE j.sales_code = x.kode) THEN 'sales'
        WHEN t.dasar OR EXISTS (SELECT 1 FROM customer c WHERE c."customerNo" = x.kode) THEN 'toko' END AS jenis, CASE WHEN t.dasar OR x.kode !~ '-.*-' THEN x.kode ELSE regexp_replace(x.kode, '-[^-]+$', '') END AS kode
        FROM ${k} CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM jks_master j WHERE j.cust_code = x.kode) OR EXISTS (SELECT 1 FROM customer c WHERE x.kode LIKE '%-%' AND ${KODE_DASAR} = x.kode) AS dasar) t`);
    return new Map((rows as unknown as Kode[]).filter((r) => r.jenis).map((r) => [r.asal, r.jenis === "sales" ? { ...r, kode: r.asal } : r]));
}

/** Simpan semuanya atau tidak sama sekali. Nama yang hanya beda huruf besar-kecil memakai ejaan yang sudah ada. Kembali = pesan bila ditolak. */
export async function simpanPembagian(isi: readonly { kode: string; incaso: string | null }[], oleh: Aktor): Promise<string | { berubah: number }> {
    const lepas = (s: string) => (s === "" || s === "-" ? null : s);
    const rows = [...new Map(isi.map((r) => [rapikanNama(r.kode).toUpperCase(), lepas(rapikanNama(r.incaso))])).entries()].map(([kode, incaso]) => ({ kode, incaso }));
    if (!rows.length || rows.some((r) => !r.kode)) return "Belum ada yang diisi.";
    if (rows.some((r) => r.incaso && r.incaso.length > PANJANG_NAMA)) return `Nama Incaso paling panjang ${PANJANG_NAMA} huruf.`;
    const kenal = await kenaliKode(rows.map((r) => r.kode)), asing = rows.filter((r) => !kenal.has(r.kode)).map((r) => r.kode);
    if (asing.length) return `Belum disimpan. Kode ini tidak ada di data sales maupun toko: ${asing.slice(0, 10).join(", ")}${asing.length > 10 ? `, dan ${asing.length - 10} lagi` : ""}.`;
    // Dua kode divisi dari toko yang sama harus menunjuk Incaso yang sama.
    const jadi = new Map<string, { jenis: Bagian["jenis"]; kode: string; incaso: string | null }>();
    for (const r of rows) {
        const { jenis, kode } = kenal.get(r.kode)!, ada = jadi.get(`${jenis}|${kode}`);
        if (ada && ada.incaso?.toLowerCase() !== r.incaso?.toLowerCase()) return `Belum disimpan. Toko ${kode} tertulis dengan dua Incaso berbeda.`;
        jadi.set(`${jenis}|${kode}`, { jenis, kode, incaso: r.incaso });
    }
    return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('incaso_bagian'))`);
        const lama = await tx.select().from(incasoBagian), ejaan = new Map<string, string>(), per = new Map(lama.map((b) => [`${b.jenis}|${b.kode}`, b.incaso]));
        for (const n of [...lama.map((b) => b.incaso), ...rows.map((r) => r.incaso)]) if (n && !ejaan.has(n.toLowerCase())) ejaan.set(n.toLowerCase(), n);
        const pada = new Date(), ubah = [...jadi.values()].map((r) => ({ ...r, incaso: r.incaso && ejaan.get(r.incaso.toLowerCase())!, olehNama: oleh.nama, pada }))
            .filter((r) => (per.get(`${r.jenis}|${r.kode}`) ?? null) !== r.incaso);
        if (!ubah.length) return { berubah: 0 };
        await tx.insert(incasoBagian).values(ubah).onConflictDoUpdate({ target: [incasoBagian.jenis, incasoBagian.kode], set: { incaso: sql`excluded.incaso`, olehNama: sql`excluded.oleh_nama`, pada: sql`excluded.pada` } });
        await tulisJejak(tx, "incaso_bagian", "pembagian", "ubah", oleh, ubah.map((r) => ({ jenis: r.jenis, kode: r.kode, dari: per.get(`${r.jenis}|${r.kode}`) ?? null, ke: r.incaso })));
        return { berubah: ubah.length };
    });
}

/** Incaso berganti orang atau namanya dibetulkan: semua sales, toko, dan akunnya ikut. */
export async function gantiNamaIncaso(dari: string, ke: string, oleh: Aktor): Promise<string | { berubah: number }> {
    const baru = rapikanNama(ke);
    if (!baru || baru === "-") return "Isi nama yang baru.";
    if (baru.length > PANJANG_NAMA) return `Nama Incaso paling panjang ${PANJANG_NAMA} huruf.`;
    return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('incaso_bagian'))`);
        const [ada] = await tx.select({ incaso: incasoBagian.incaso, jenis: incasoBagian.jenis }).from(incasoBagian).where(sql`lower(${incasoBagian.incaso}) = ${baru.toLowerCase()} AND ${incasoBagian.incaso} <> ${dari}`).orderBy(sql`${incasoBagian.jenis} = 'akun'`).limit(1);
        if (ada?.jenis === "akun") return `Nama ${ada.incaso} masih dikaitkan ke sebuah akun. Minta pengelola user mengubahnya di Akun Incaso dulu.`;
        if (ada) return `Nama ${ada.incaso} sudah dipakai Incaso lain.`;
        const r = await tx.update(incasoBagian).set({ incaso: baru, olehNama: oleh.nama, pada: new Date() }).where(eq(incasoBagian.incaso, dari)).returning({ kode: incasoBagian.kode });
        if (!r.length) return `Incaso ${dari} tidak ditemukan. Muat ulang halaman.`;
        await tulisJejak(tx, "incaso_bagian", "pembagian", "ganti_nama", oleh, { dari, ke: baru, jumlah: r.length });
        return { berubah: r.length };
    });
}
