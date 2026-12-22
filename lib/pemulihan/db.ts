/*
 * Tujuan: Pusat Pemulihan di Postgres (owner 23 Des 2026; Q962, Q971, Q974, Q978, Q979, Q1099, Q1144): pesan nomor formulir, catat isi formulir dengan
 *   jam kejadian aslinya, cari kemungkinan duplikat di catatan yang sudah ada, putusan pemeriksa, dan gangguan resmi (buka, pulih, tutup).
 * Caller: app/api/pemulihan/route.ts, app/api/pemulihan/foto/route.ts, lib/supervisor-review/kontrol-db.ts (insidenPeriode). Uji: ./pemulihan-pg.test.ts.
 * Dependensi: ./aturan, lib/form-kontrol/db (writeKontrolAudit), db/schema. Main Functions: pesanNomor, catatDokumen, tandaiDokumen, simpanFoto, fotoDokumen,
 *   kandidatDuplikat, putuskanDokumen, bukaInsiden, pulihkanInsiden, tutupInsiden, daftarPemulihan, insidenPeriode.
 * Side Effects: INSERT/UPDATE dokumen_manual + insiden_gangguan, kontrol_audit_log. Hanya membaca tabel lain. Tidak menulis Accurate: yang belum ada
 *   diinput petugas lewat alur biasa, lalu nomor hasilnya ditulis di sini.
 */
import { and, desc, eq, inArray, like, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { dokumenManual, insidenGangguan } from "@/db/schema";
import type { GalatOrder } from "@/lib/order-cabang";
import { writeKontrolAudit } from "@/lib/form-kontrol/db";
import { kodeJksUntuk } from "@/lib/form-kontrol/constants";
import { BELUM_SELESAI, FORMULIR_SAH, JENIS_GANGGUAN, JUMLAH_CETAK_MAKS, PUTUSAN, TANPA_ISI, awalanNomor, bolehKe, galatTutup, nomorFormulir, unitSah, type InsidenRingkas, type StatusDokumen } from "./aturan";

type Tolak = { galat: GalatOrder };
type Oleh = { id: string; nama: string };
type Isi = Record<string, unknown>;
const tolak = (status: number, kode: string, error: string): Tolak => ({ galat: { status, kode, error } });
const teks = (v: unknown, maks: number) => (typeof v === "string" ? v.trim().slice(0, maks) || null : null);
const waktu = (v: unknown) => { const d = typeof v === "string" && v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d : null; };
const D = dokumenManual, I = insidenGangguan;

/** Nomor dipesan sebelum dicetak dan tidak pernah dipakai ulang (Q962): urut per tanggal, unit, formulir di bawah kunci. */
export async function pesanNomor(b: Isi, tanggal: string, oleh: Oleh): Promise<Tolak | { nomor: string[] }> {
    const unit = unitSah(b.unit), formulir = String(b.formulir ?? ""), jumlah = Number(b.jumlah);
    if (!unit) return tolak(400, "UNIT_TIDAK_VALID", "Kode unit 2 sampai 12 huruf atau angka, tanpa spasi. Contoh: KINO, KASIR, GUDANG1.");
    if (!FORMULIR_SAH.has(formulir)) return tolak(400, "FORMULIR_TIDAK_DIKENAL", "Pilih formulirnya.");
    if (!Number.isInteger(jumlah) || jumlah < 1 || jumlah > JUMLAH_CETAK_MAKS) return tolak(400, "JUMLAH_TIDAK_VALID", `Jumlah lembar 1 sampai ${JUMLAH_CETAK_MAKS}.`);
    const awalan = awalanNomor(tanggal, unit, formulir), pemegang = teks(b.pemegang, 80);
    const nomor = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`dokumen_manual:${awalan}`}, 0))`);
        const [a] = await tx.select({ n: sql<number>`coalesce(max(right(${D.nomor}, 5)::int), 0)::int` }).from(D).where(like(D.nomor, `${awalan}%`));
        const baru = Array.from({ length: jumlah }, (_, i) => nomorFormulir(awalan, a.n + 1 + i));
        await tx.insert(D).values(baru.map((n) => ({ nomor: n, formulir, unit, dicetakOleh: oleh.id, dicetakNama: oleh.nama, pemegang })));
        return baru;
    });
    await writeKontrolAudit("dokumen_manual", nomor[0], "cetak", oleh.id, oleh.nama, { sampai: nomor[nomor.length - 1], jumlah, pemegang });
    return { nomor };
}

/** Isi formulir yang sudah dipakai. Boleh diperbaiki pencatatnya selama belum diperiksa. */
export async function catatDokumen(b: Isi, oleh: Oleh, kini = new Date()): Promise<Tolak | { nomor: string }> {
    const nomor = String(b.nomor ?? "").trim().toUpperCase(), kejadianPada = waktu(b.kejadianPada), pelaku = teks(b.pelaku, 80);
    const mentah = b.nilai === null || b.nilai === undefined || b.nilai === "" ? null : Number(b.nilai), insidenId = b.insidenId ? Number(b.insidenId) : null;
    if (!kejadianPada || kejadianPada.getTime() > kini.getTime() + 120_000) return tolak(400, "JAM_KEJADIAN", "Isi tanggal dan jam kejadian aslinya, tidak boleh di masa depan.");
    if (!pelaku) return tolak(400, "PELAKU_KOSONG", "Isi nama petugas yang mengerjakan.");
    if (mentah !== null && (!Number.isFinite(mentah) || mentah < 0 || mentah > 1e14)) return tolak(400, "NILAI_TIDAK_VALID", "Nilai rupiah tidak terbaca.");
    const isi = { kejadianPada, pelaku, nilai: mentah, custCode: teks(b.custCode, 40)?.toUpperCase() ?? null, custName: teks(b.custName, 120), referensi: teks(b.referensi, 80), isi: teks(b.isi, 2000), insidenId };
    const h = await db.transaction(async (tx): Promise<Tolak | { nomor: string }> => {
        if (insidenId !== null) {
            const [i] = await tx.select({ tutup: I.ditutupPada }).from(I).where(eq(I.id, insidenId)).for("share");
            if (!i) return tolak(404, "GANGGUAN_TIDAK_ADA", "Gangguan yang dipilih tidak ditemukan.");
            if (i.tutup) return tolak(409, "GANGGUAN_DITUTUP", "Gangguan itu sudah ditutup. Pilih gangguan lain atau kosongkan.");
        }
        const [d] = await tx.select().from(D).where(eq(D.nomor, nomor)).for("update");
        if (!d) return tolak(404, "NOMOR_TIDAK_ADA", "Nomor formulir tidak ditemukan. Nomor hanya sah bila dicetak dari sini.");
        const perbaiki = d.status === "dicatat" && d.dicatatOleh === oleh.id;
        if (!perbaiki && !bolehKe(d.status, "dicatat")) return tolak(409, "SUDAH_DICATAT", d.status === "dicatat" ? `Formulir ini sudah dicatat ${d.dicatatNama}.` : "Formulir ini sudah selesai.");
        await tx.update(D).set({ ...isi, status: "dicatat", dicatatOleh: oleh.id, dicatatNama: oleh.nama, dicatatPada: kini, catatan: null }).where(eq(D.nomor, nomor));
        return { nomor };
    });
    if ("nomor" in h) await writeKontrolAudit("dokumen_manual", nomor, "catat", oleh.id, oleh.nama, isi);
    return h;
}

/** Formulir kosong yang batal, rusak, atau hilang tetap dipertanggungjawabkan (Q962). */
export async function tandaiDokumen(b: Isi, oleh: Oleh): Promise<Tolak | { nomor: string }> {
    const nomor = String(b.nomor ?? ""), status = String(b.status ?? ""), catatan = teks(b.catatan, 300);
    if (!(TANPA_ISI as readonly string[]).includes(status)) return tolak(400, "STATUS_TIDAK_VALID", "Pilih batal, rusak, atau hilang.");
    if ((catatan ?? "").length < 5) return tolak(400, "ALASAN_KOSONG", "Tulis alasannya (minimal 5 huruf).");
    const kena = await db.update(D).set({ status: status as StatusDokumen, catatan, dicatatOleh: oleh.id, dicatatNama: oleh.nama, dicatatPada: new Date() })
        .where(and(eq(D.nomor, nomor), eq(D.status, "dicetak"))).returning({ nomor: D.nomor });
    if (!kena.length) return tolak(409, "SUDAH_DICATAT", "Formulir ini sudah dicatat atau nomornya tidak ada.");
    await writeKontrolAudit("dokumen_manual", nomor, status, oleh.id, oleh.nama, { catatan });
    return { nomor };
}

/** Putusan pemeriksa sesudah mencari di Accurate dan AccAPI (Q971): sudah ada, diinput ulang lewat alur biasa, atau belum pasti. */
export async function putuskanDokumen(b: Isi, oleh: Oleh): Promise<Tolak | { nomor: string }> {
    const nomor = String(b.nomor ?? ""), ke = String(b.putusan ?? ""), hasilNomor = teks(b.hasilNomor, 80), catatan = teks(b.catatan, 500);
    if (!(PUTUSAN as readonly string[]).includes(ke)) return tolak(400, "PUTUSAN_TIDAK_VALID", "Pilih hasil pemeriksaannya.");
    if (ke === "tidak_pasti" ? (catatan ?? "").length < 5 : !hasilNomor) return tolak(400, "BUKTI_KOSONG", ke === "tidak_pasti" ? "Tulis apa yang belum pasti (minimal 5 huruf)." : "Tulis nomor dokumen hasilnya di Accurate atau AccAPI.");
    const h = await db.transaction(async (tx): Promise<Tolak | { nomor: string }> => {
        const [d] = await tx.select({ status: D.status, oleh: D.dicatatOleh }).from(D).where(eq(D.nomor, nomor)).for("update");
        if (!d) return tolak(404, "NOMOR_TIDAK_ADA", "Nomor formulir tidak ditemukan.");
        if (!bolehKe(d.status, ke)) return tolak(409, "SUDAH_DIPUTUS", "Formulir ini tidak sedang menunggu pemeriksaan. Muat ulang daftar.");
        if (d.oleh === oleh.id) return tolak(409, "PEMERIKSA_SAMA", "Anda yang mencatat formulir ini. Pemeriksanya harus orang lain.");
        await tx.update(D).set({ status: ke as StatusDokumen, hasilNomor: ke === "tidak_pasti" ? null : hasilNomor, catatan, diperiksaOleh: oleh.id, diperiksaNama: oleh.nama, diperiksaPada: new Date() }).where(eq(D.nomor, nomor));
        return { nomor };
    });
    if ("nomor" in h) await writeKontrolAudit("dokumen_manual", nomor, ke, oleh.id, oleh.nama, { hasilNomor, catatan });
    return h;
}

/** Foto formulir: hanya selama belum selesai diperiksa, supaya bukti yang sudah diputus tidak berganti. */
export async function simpanFoto(nomor: string, foto: string, oleh: Oleh): Promise<Tolak | { nomor: string }> {
    const kena = await db.update(D).set({ foto }).where(and(eq(D.nomor, nomor), inArray(D.status, [...BELUM_SELESAI]))).returning({ nomor: D.nomor });
    if (!kena.length) return tolak(409, "TIDAK_BISA_DIGANTI", "Catat isi formulirnya dulu. Formulir yang sudah selesai diperiksa tidak bisa diganti fotonya.");
    await writeKontrolAudit("dokumen_manual", nomor, "foto", oleh.id, oleh.nama, { foto });
    return kena[0];
}
export const fotoDokumen = async (nomor: string) => (await db.select({ foto: D.foto }).from(D).where(eq(D.nomor, nomor)))[0]?.foto ?? null;

export type Kandidat = { sumber: string; nomor: string; tanggal: string; nilai: number | null; ket: string; kuat: boolean };
/**
 * Catatan yang mungkin kejadian yang sama (Q978): toko sama di sekitar tanggal kejadian, atau nomor sumber sama. `kuat` = nomor sumber atau nilainya juga
 * sama. Hanya petunjuk untuk pemeriksa. ponytail: dibaca dari cache faktur dan pelunasan; faktur yang belum tersinkron tidak muncul (disebut di layar).
 */
export async function kandidatDuplikat(nomor: string): Promise<Tolak | { rows: Kandidat[] }> {
    const [d] = await db.select().from(D).where(eq(D.nomor, nomor));
    if (!d?.kejadianPada) return tolak(404, "NOMOR_TIDAK_ADA", "Formulir belum dicatat.");
    const tgl = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(d.kejadianPada);
    // Kode persis, kode + akhiran divisi, dan kode JKS tanpa akhirannya.
    const pola = d.custCode ? [d.custCode, `${d.custCode}-%`, ...kodeJksUntuk(d.custCode)].map((x) => x.replace(/[\\_]/g, "\\$&")) : null;
    const toko = pola ? sql`${sql.param(pola)}::text[]` : sql`NULL::text[]`, ref = d.referensi ? sql`${d.referensi}::text` : sql`NULL::text`, nilai = d.nilai === null ? sql`NULL::numeric` : sql`${d.nilai}::numeric`;
    const { rows } = await db.execute(sql`
        WITH p AS (SELECT ${tgl}::date AS tgl, ${toko} AS toko, upper(${ref}) AS ref, ${nilai} AS nilai),
        faktur AS MATERIALIZED (SELECT s.id, s.number, to_date(s.trans_date, 'DD/MM/YYYY') AS tgl, s.total_amount, s.customer_name FROM sales_invoice s, p
            WHERE upper(s.number) = p.ref OR (p.toko IS NOT NULL AND s.customer_no LIKE ANY(p.toko)
                AND s.trans_date IN (SELECT to_char(p.tgl + g, 'DD/MM/YYYY') FROM generate_series(0, 7) g))),
        k AS (
            SELECT 'Kunjungan' AS sumber, a.sales_code || ' ' || a.cust_code AS nomor, a.date::text AS tanggal, a.tagih_nominal::numeric AS nilai,
                CASE WHEN a.status IN ('ordered', 'active') THEN 'ORDER' ELSE 'Tidak order' END AS ket FROM ao_control_daily a, p
                WHERE p.toko IS NOT NULL AND a.cust_code LIKE ANY(p.toko) AND a.date = p.tgl::text
            UNION ALL SELECT 'Kunjungan susulan', u.sales_code || ' ' || u.cust_code, u.tanggal::text, NULL, u.status FROM kunjungan_susulan u, p
                WHERE p.toko IS NOT NULL AND u.cust_code LIKE ANY(p.toko) AND u.tanggal = p.tgl
            UNION ALL SELECT 'Faktur', f.number, f.tgl::text, f.total_amount::numeric, coalesce(f.customer_name, '') FROM faktur f
            UNION ALL SELECT 'Pelunasan', b.nomor, b.tanggal::text, x.invoice_payment, coalesce(x.nomor_faktur, '') FROM kasir_pelunasan_faktur x
                JOIN kasir_pelunasan b ON b.database_id = x.database_id AND b.pelunasan_id = x.pelunasan_id, p
                WHERE b.tanggal BETWEEN p.tgl AND p.tgl + 7 AND (upper(b.nomor) = p.ref OR upper(x.nomor_faktur) = p.ref OR (p.toko IS NOT NULL AND x.faktur_id IN (SELECT id FROM sales_invoice WHERE customer_no LIKE ANY(p.toko))))
            UNION ALL SELECT 'Retur kunjungan', r.id, r.tanggal, NULL, r.nama_barang || ', ' || r.status FROM retur_kunjungan r, p
                WHERE p.toko IS NOT NULL AND r.cust_code LIKE ANY(p.toko) AND r.tanggal BETWEEN p.tgl::text AND (p.tgl + 7)::text
            UNION ALL SELECT 'Formulir lain', m.nomor, (m.kejadian_pada AT TIME ZONE 'Asia/Makassar')::date::text, m.nilai, coalesce(m.referensi, '') FROM dokumen_manual m, p
                WHERE m.nomor <> ${nomor} AND m.status NOT IN ('dicetak', 'batal', 'rusak') AND (upper(m.referensi) = p.ref OR (p.toko IS NOT NULL AND m.cust_code LIKE ANY(p.toko) AND (m.kejadian_pada AT TIME ZONE 'Asia/Makassar')::date = p.tgl))
        ) SELECT k.*, (upper(k.nomor) = p.ref OR upper(k.ket) = p.ref OR (p.nilai > 0 AND abs(k.nilai - p.nilai) < 1)) IS TRUE AS kuat FROM k, p ORDER BY kuat DESC, tanggal, sumber LIMIT 40`);
    return { rows: (rows as Kandidat[]).map((r) => ({ ...r, nilai: r.nilai === null ? null : Number(r.nilai) })) };
}

export async function bukaInsiden(b: Isi, oleh: Oleh, kini = new Date()): Promise<Tolak | { id: number }> {
    const jenis = String(b.jenis ?? ""), keterangan = teks(b.keterangan, 500), mulai = waktu(b.mulai);
    if (!Object.hasOwn(JENIS_GANGGUAN, jenis)) return tolak(400, "JENIS_TIDAK_VALID", "Pilih jenis gangguannya.");
    if ((keterangan ?? "").length < 5) return tolak(400, "KETERANGAN_KOSONG", "Tulis apa yang terganggu (minimal 5 huruf).");
    if (!mulai || mulai.getTime() > kini.getTime() + 120_000) return tolak(400, "JAM_MULAI", "Isi jam mulai gangguan, tidak boleh di masa depan.");
    const [r] = await db.insert(I).values({ jenis, keterangan: keterangan!, mulai, dibuatOleh: oleh.id, dibuatNama: oleh.nama }).onConflictDoNothing().returning({ id: I.id });
    if (!r) return tolak(409, "MASIH_BERJALAN", "Gangguan jenis ini masih berjalan. Isi jam pulihnya dulu.");
    await writeKontrolAudit("insiden_gangguan", String(r.id), "buka", oleh.id, oleh.nama, { jenis, keterangan, mulai });
    return r;
}

export async function pulihkanInsiden(b: Isi, oleh: Oleh, kini = new Date()): Promise<Tolak | { id: number }> {
    const id = Number(b.id), pulih = waktu(b.pulih);
    if (!pulih || pulih.getTime() > kini.getTime() + 120_000) return tolak(400, "JAM_PULIH", "Isi jam pulih, tidak boleh di masa depan.");
    const [i] = await db.select({ mulai: I.mulai, pulih: I.pulih }).from(I).where(eq(I.id, id));
    if (!i) return tolak(404, "GANGGUAN_TIDAK_ADA", "Gangguan tidak ditemukan.");
    if (pulih < i.mulai) return tolak(400, "JAM_PULIH", "Jam pulih harus sesudah jam mulai.");
    const kena = await db.update(I).set({ pulih, pulihOleh: oleh.id }).where(and(eq(I.id, id), sql`${I.pulih} IS NULL`)).returning({ id: I.id });
    if (!kena.length) return tolak(409, "SUDAH_PULIH", "Jam pulih gangguan ini sudah diisi.");
    await writeKontrolAudit("insiden_gangguan", String(id), "pulih", oleh.id, oleh.nama, { pulih });
    return { id };
}

/** Yang masih menahan penutupan: formulir belum selesai + kunjungan susulan yang tanggalnya di masa gangguan. */
const sisaInsiden = (tx: Pick<typeof db, "execute">, id: number) => tx.execute(sql`
    SELECT (SELECT count(*) FROM dokumen_manual d WHERE d.insiden_id = i.id AND d.status IN (${sql.join(BELUM_SELESAI.map((s) => sql`${s}`), sql`, `)}))::int AS dokumen,
        (SELECT count(*) FROM kunjungan_susulan k WHERE k.status = 'menunggu' AND k.tanggal BETWEEN (i.mulai AT TIME ZONE 'Asia/Makassar')::date AND (coalesce(i.pulih, now()) AT TIME ZONE 'Asia/Makassar')::date)::int AS susulan
    FROM insiden_gangguan i WHERE i.id = ${id}`).then((r) => r.rows[0] as { dokumen: number; susulan: number });

export async function tutupInsiden(b: Isi, oleh: Oleh): Promise<Tolak | { id: number }> {
    const id = Number(b.id), evaluasi = teks(b.evaluasi, 1000);
    if ((evaluasi ?? "").length < 10) return tolak(400, "EVALUASI_KOSONG", "Tulis penyebab dan pencegahannya (minimal 10 huruf).");
    const h = await db.transaction(async (tx): Promise<Tolak | { id: number }> => {
        const [i] = await tx.select().from(I).where(eq(I.id, id)).for("update");
        if (!i) return tolak(404, "GANGGUAN_TIDAK_ADA", "Gangguan tidak ditemukan.");
        const galat = galatTutup(i, await sisaInsiden(tx, id));
        if (galat) return tolak(409, "BELUM_BISA_DITUTUP", galat);
        await tx.update(I).set({ ditutupPada: new Date(), ditutupOleh: oleh.id, ditutupNama: oleh.nama, evaluasi }).where(eq(I.id, id));
        return { id };
    });
    if ("id" in h) await writeKontrolAudit("insiden_gangguan", String(id), "tutup", oleh.id, oleh.nama, { evaluasi });
    return h;
}

export type BarisInsiden = InsidenRingkas & { keterangan: string; dibuatNama: string; ditutupNama: string | null; evaluasi: string | null; dokumen: number; selesai: number; susulan: number };
export type BarisDokumen = Omit<typeof dokumenManual.$inferSelect, "dicetakPada" | "kejadianPada" | "dicatatPada" | "diperiksaPada"> & { dicetakPada: string; kejadianPada: string | null; dicatatPada: string | null; diperiksaPada: string | null };
/** `rinci` false (tanpa izin pemulihan) = gangguan yang masih berjalan saja. Dokumen: yang belum selesai + 200 terbaru, yang perlu dikerjakan dulu. */
export async function daftarPemulihan(rinci: boolean): Promise<{ insiden: BarisInsiden[]; dokumen: BarisDokumen[] }> {
    const iso = (d: Date | null) => d?.toISOString() ?? null;
    const insiden = await db.select().from(I).where(rinci ? undefined : sql`${I.pulih} IS NULL`).orderBy(sql`(${I.ditutupPada} IS NULL) DESC`, desc(I.mulai)).limit(20);
    const hitung = rinci && insiden.length ? await db.select({ id: D.insidenId, status: D.status, n: sql<number>`count(*)::int` }).from(D).where(inArray(D.insidenId, insiden.map((i) => i.id))).groupBy(D.insidenId, D.status) : [];
    const baris = await Promise.all(insiden.map(async (i): Promise<BarisInsiden> => {
        const milik = hitung.filter((h) => h.id === i.id), dokumen = milik.reduce((t, h) => t + h.n, 0);
        return { id: i.id, jenis: i.jenis, keterangan: i.keterangan, mulai: i.mulai.toISOString(), pulih: iso(i.pulih), ditutupPada: iso(i.ditutupPada), dibuatNama: i.dibuatNama, ditutupNama: i.ditutupNama, evaluasi: i.evaluasi,
            dokumen, selesai: dokumen - milik.filter((h) => BELUM_SELESAI.includes(h.status)).reduce((t, h) => t + h.n, 0), susulan: rinci && !i.ditutupPada ? (await sisaInsiden(db, i.id)).susulan : 0 };
    }));
    if (!rinci) return { insiden: baris, dokumen: [] };
    const dok = await db.select().from(D).orderBy(sql`CASE ${D.status} WHEN 'tidak_pasti' THEN 0 WHEN 'dicatat' THEN 1 WHEN 'dicetak' THEN 2 ELSE 3 END`, desc(D.dicetakPada), D.nomor).limit(300);
    return { insiden: baris, dokumen: dok.map((d) => ({ ...d, dicetakPada: d.dicetakPada.toISOString(), kejadianPada: iso(d.kejadianPada), dicatatPada: iso(d.dicatatPada), diperiksaPada: iso(d.diperiksaPada) })) };
}

/** Gangguan resmi yang menyentuh rentang tanggal WITA (Supervisor Review, Q976). */
export async function insidenPeriode(dari: string, sampai: string): Promise<InsidenRingkas[]> {
    const r = await db.select({ id: I.id, jenis: I.jenis, mulai: I.mulai, pulih: I.pulih, ditutupPada: I.ditutupPada }).from(I)
        .where(sql`(${I.mulai} AT TIME ZONE 'Asia/Makassar')::date <= ${sampai}::date AND (${I.pulih} IS NULL OR (${I.pulih} AT TIME ZONE 'Asia/Makassar')::date >= ${dari}::date)`);
    return r.map((i) => ({ id: i.id, jenis: i.jenis, mulai: i.mulai.toISOString(), pulih: i.pulih?.toISOString() ?? null, ditutupPada: i.ditutupPada?.toISOString() ?? null }));
}
