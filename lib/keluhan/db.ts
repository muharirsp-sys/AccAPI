/*
 * Tujuan: Keluhan pelanggan di Postgres (owner Q1080, Q777): catat, pastikan transaksinya, putuskan, laksanakan, jawaban toko, dan daftar menurut hak akun.
 *   Keluhan tidak membuat retur, faktur, atau perubahan stok; semua itu tetap lewat alurnya sendiri.
 * Caller: app/api/keluhan/route.ts, app/api/keluhan/foto/route.ts. Uji: ./keluhan-pg.test.ts.
 * Dependensi: ./aturan, lib/kasus/{aturan,db} (penanggung jawab), lib/pelanggan/db (cakupan divisi), lib/form-kontrol/peluang-db (kodeDasar, kunciPrincipal), lib/retur-divisi, db/schema.
 * Main Functions: akunKeluhan, tokoKunjungan, tokoKantor, transaksiToko, catatKeluhan, daftarKeluhan, keluhanToko, rincianKeluhan, tindakKeluhan, fotoKeluhan.
 * Side Effects: INSERT/UPDATE keluhan, INSERT keluhan_event, lalu sapuan kasus jenis keluhan. Tidak memanggil Accurate.
 */
import { eq, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { keluhan, keluhanEvent } from "@/db/schema";
import { pelangganCabang } from "@/lib/form-kontrol/db";
import { kodeDasar, kunciPrincipal as P } from "@/lib/form-kontrol/peluang-db";
import { resolveScope } from "@/lib/form-kontrol/scope";
import { todayWita } from "@/lib/insentif-payment-date";
import { DIVISI_SAH, IZIN_ATUR, izinDivisi, type Divisi } from "@/lib/kasus/aturan";
import { sapu } from "@/lib/kasus/db";
import { IZIN_PEL } from "@/lib/pelanggan/aturan";
import { cakupanPelanggan, type Cakupan } from "@/lib/pelanggan/db";
import { divisiRetur } from "@/lib/retur-divisi";
import { sebabGalat } from "@/lib/sebab-galat";
import { AKSI_KELUHAN_SAH, DOKUMEN_KELUHAN, HASIL_KELUHAN, JENIS_KELUHAN, TEKS_MAKS, TEKS_MIN, periksaAksi, type AksiKeluhan, type DokumenKeluhan, type HasilKeluhan, type IsianKeluhan, type JenisKeluhan, type StatusKeluhan } from "./aturan";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Tolak = { galat: { status: number; error: string } };
const tolak = (status: number, error: string): Tolak => ({ galat: { status, error } });
const TIDAK_ADA = "Keluhan tidak ditemukan, atau bukan untuk akun Anda.";
const larik = (x: readonly string[]) => sql`${sql.param([...x])}::text[]`;
const baca = async <T>(q: SQL, x: Pick<typeof db, "execute"> = db): Promise<T[]> => (await x.execute(q)).rows as T[];
const teks = (v: unknown, maks = TEKS_MAKS) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, maks) : "");
const K = keluhan, SELESAI_MAKS = 100, TERBUKA_MAKS = 500, NOTA_HARI = 120;

// ---- hak akun
/**
 * `lihat.divisi` = divisi yang toko, transaksi, dan keluhannya terbuka dari kantor (null = semua). Hanya dari izin Pelanggan 360: izin kasus saja tidak membuka toko atau retur divisi mana pun.
 * `lihat.kode` = kode Sales miliknya atau timnya. `toko` = toko yang kunjungannya sedang dibuka dan sudah diperiksa pemanggil.
 */
export type Akun = { id: string; nama: string; atur: boolean; bagian: Divisi[]; lihat: Cakupan; toko?: Toko };
export async function akunKeluhan(session: Parameters<typeof resolveScope>[0], izin: ReadonlySet<string>): Promise<Akun> {
    const lihat = izin.has(IZIN_PEL.semua) || izin.has(IZIN_PEL.lihat) ? await cakupanPelanggan(session, izin) : { divisi: [], kode: izin.has("form_kontrol.view") ? (await resolveScope(session)).allowedSalesCodes ?? [] : [] };
    return { id: session.user.id, nama: session.user.name ?? session.user.id, atur: izin.has(IZIN_ATUR), bagian: DIVISI_SAH.filter((d) => izin.has(izinDivisi(d))), lihat };
}
const dalam = (k: SQL, c: Cakupan) => (c.divisi === null ? sql`true` : sql`${k} = ANY(${larik(c.divisi)})`);
/**
 * Yang boleh dibaca: pencatatnya, kepala bagian, bagian yang menangani kasusnya (juga yang dituju penyerahan atau pernah dimintai bantuan), Sales rutenya, dan pembaca Pelanggan 360 di divisi itu.
 * Keluhan pelayanan Sales tidak terbuka lewat rute atau divisi, supaya Sales yang dikeluhkan tidak membacanya.
 */
const rutenya = (a: Akun) => sql`(k.sales_code = ANY(${larik(a.lihat.kode ?? [])}) OR (k.kode_toko = ${a.toko?.kode ?? null}::text AND k.divisi = ${a.toko?.divisi ?? null}::text))`;
/** Yang bisa menyampaikan jawaban toko. Dihitung hanya untuk keluhan yang sudah boleh dibacanya. */
const bolehJawab = (a: Akun) => sql`coalesce(k.pelapor_id = ${a.id} OR ${rutenya(a)} OR s.divisi = ANY(${larik(a.bagian)}), false)`;
const terlihat = (a: Akun) => (a.atur ? sql`true` : sql`(k.pelapor_id = ${a.id} OR (k.jenis <> 'pelayanan_sales' AND (${dalam(sql`k.divisi`, a.lihat)} OR ${rutenya(a)}))
    OR s.divisi = ANY(${larik(a.bagian)}) OR s.serah->>'divisi' = ANY(${larik(a.bagian)}) OR EXISTS (SELECT 1 FROM kasus_bantuan b WHERE b.kasus_id = s.id AND b.divisi = ANY(${larik(a.bagian)})))`);
const DARI = sql`keluhan k LEFT JOIN kasus s ON s.jenis = 'keluhan' AND s.kunci = k.id::text`;

// ---- toko dan transaksinya
export type Toko = { no: string; kode: string; nama: string; divisi: string };
/** Toko dari kunjungan. Kode rute yang belum cocok dengan Accurate tetap bisa dicatat keluhannya; transaksinya saja yang belum bisa dipilih. */
export async function tokoKunjungan(custCode: string, principle: string): Promise<Toko> {
    const no = (await pelangganCabang([custCode], principle))(custCode)?.customerNo ?? custCode;
    const [r] = await baca<Toko>(sql`SELECT ${no}::text AS no, ${kodeDasar(sql`${no}::text`)} AS kode, ${P(sql`${principle}::text`)} AS divisi,
        coalesce((SELECT cust_name FROM jks_master WHERE cust_code = ${custCode} ORDER BY is_active DESC LIMIT 1), (SELECT btrim(name) FROM customer WHERE "customerNo" = ${no} LIMIT 1), ${custCode}::text) AS nama`);
    return r;
}
/** Toko yang dipilih dari kantor; null = di luar divisi akun ini. */
export async function tokoKantor(no: string, a: Akun): Promise<Toko | null> {
    if (a.lihat.divisi?.length === 0) return null;
    const DIVISI = P(sql`coalesce(b.name, c.branch_name)`);
    return (await baca<Toko>(sql`SELECT c."customerNo" AS no, ${kodeDasar(sql`c."customerNo"`)} AS kode, btrim(c.name) AS nama, ${DIVISI} AS divisi FROM customer c LEFT JOIN branch b ON b.id = c.branch_id
        WHERE c."customerNo" = ${no} AND ${dalam(DIVISI, a.lihat)} ORDER BY coalesce(c.suspended, false) LIMIT 1`))[0] ?? null;
}
const TGL = (k: SQL) => sql`CASE WHEN ${k} ~ '^\\d{2}/\\d{2}/\\d{4}$' THEN to_date(${k}, 'DD/MM/YYYY') END`;
export type Transaksi = { jenis: Exclude<DokumenKeluhan, "tanpa">; nomor: string; tanggal: string | null; total: number | null };
/** Faktur, retur, dan SRB toko ini di divisi ini saja. `nomor` diisi = periksa satu nomor tanpa batas umur. */
export async function transaksiToko(t: Pick<Toko, "no" | "divisi">, nomor?: string, x: Pick<typeof db, "execute"> = db): Promise<Transaksi[]> {
    const pas = (k: SQL) => (nomor === undefined ? sql`true` : sql`${k} = ${nomor}`), dekat = (k: SQL) => (nomor === undefined ? sql`${k} >= (now() AT TIME ZONE 'Asia/Makassar')::date - ${NOTA_HARI}::int` : sql`true`);
    return baca<Transaksi>(sql`SELECT jenis, nomor, to_char(tgl, 'YYYY-MM-DD') AS tanggal, total::float8 AS total FROM (
            SELECT 'faktur' AS jenis, number AS nomor, ${TGL(sql`trans_date`)} AS tgl, total_amount AS total FROM sales_invoice
            WHERE customer_no = ${t.no} AND number LIKE 'INV%' AND (btrim(coalesce(cabang_faktur, '')) = '' OR ${P(sql`cabang_faktur`)} = ${t.divisi}) AND ${pas(sql`number`)}
            UNION ALL SELECT 'retur', number, ${TGL(sql`trans_date`)}, total_amount FROM sales_return WHERE customer_no = ${t.no} AND number NOT LIKE 'RSJ%' AND ${divisiRetur(sql`number`)} = ${t.divisi} AND ${pas(sql`number`)}
            UNION ALL SELECT 'retur', nomor, (dibuat_pada AT TIME ZONE 'Asia/Makassar')::date, NULL FROM srb WHERE customer_no = ${t.no} AND ${P(sql`principle`)} = ${t.divisi} AND ${pas(sql`nomor`)}) x
        WHERE ${dekat(sql`tgl`)} ORDER BY tgl DESC NULLS LAST, nomor DESC LIMIT 60`, x);
}

// ---- mencatat
const catat = (tx: Tx, keluhanId: string, aksi: string, isi: string, a: { id: string; nama: string }, pada: Date) => tx.insert(keluhanEvent).values({ keluhanId, aksi, isi, oleh: a.id, nama: a.nama, pada });
/** Kasusnya dibuat atau ditutup sekarang juga. Bila gagal atau sedang disapu yang lain, jadwal kasus (tiap 5 menit) yang menyusul; keluhannya sudah tersimpan. */
async function perbaruiKasus(kini: Date): Promise<void> {
    for (let i = 0; i < 3; i++) {
        const h = await sapu("keluhan", kini, undefined, { hanyaAktif: true }).catch((e) => { console.error("[keluhan] kasus belum diperbarui", sebabGalat(e)); return null; });
        if (!h || !("galat" in h)) return;
        await new Promise((r) => setTimeout(r, 300));
    }
}
/** Kirim ulang id yang sama mengembalikan keluhan yang sudah ada, tidak membuat yang kedua. */
export async function catatKeluhan(isi: IsianKeluhan, t: Toko, a: { id: string; nama: string }, salesCode: string | null, kini = new Date()): Promise<Tolak | { id: string; nomor: string }> {
    const h = await db.transaction(async (tx): Promise<Tolak | { id: string; nomor: string }> => {
        const awalan = `KL-${todayWita(kini).slice(0, 4)}-`;
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`keluhan:nomor:${awalan}`}, 0))`);
        const [ada] = await tx.select().from(K).where(eq(K.id, isi.id));
        if (ada) return ada.pelaporId === a.id && ada.customerNo === t.no && ada.jenis === isi.jenis && ada.uraian === isi.uraian ? { id: ada.id, nomor: ada.nomor } : tolak(409, "Isian ini sudah pernah dikirim dengan isi lain. Muat ulang layar.");
        // Nota yang disebut harus milik toko ini di divisi ini; pastinya tetap diperiksa penanggung jawab (Q777).
        if (isi.notaUsulan && !(await transaksiToko(t, isi.notaUsulan, tx)).length) return tolak(400, "Nota itu tidak ditemukan untuk toko ini. Pilih dari daftar atau kosongkan.");
        const [{ n }] = await baca<{ n: number }>(sql`SELECT coalesce(max(substr(nomor, 9)::int), 0)::int AS n FROM keluhan WHERE nomor LIKE ${`${awalan}%`}`, tx), nomor = `${awalan}${String(n + 1).padStart(5, "0")}`;
        await tx.insert(K).values({ id: isi.id, nomor, jenis: isi.jenis, customerNo: t.no, kodeToko: t.kode, toko: t.nama, divisi: t.divisi, uraian: isi.uraian, sumber: isi.sumber, fotoUrl: isi.fotoUrl, salesCode,
            notaUsulan: isi.notaUsulan, pelaporId: a.id, pelaporNama: a.nama, dibuatPada: kini });
        await catat(tx, isi.id, "dibuat", `${JENIS_KELUHAN[isi.jenis].label}: ${isi.uraian}`, a, kini);
        return { id: isi.id, nomor };
    });
    if (!("galat" in h)) await perbaruiKasus(kini);
    return h;
}

// ---- membaca
export type BarisKeluhan = {
    id: string; nomor: string; jenis: JenisKeluhan; status: StatusKeluhan; toko: string; customerNo: string; divisi: string; uraian: string; pelaporNama: string; dibuatPada: string; putaran: number;
    /** Penanggung jawab dari kasusnya; null = kasusnya belum diambil siapa pun. */
    pic: string | null; bagian: Divisi | null; tenggat: string | null;
    /** `jawab` = tanyakan ke toko lalu catat jawabannya, `kerja` = keluhan yang sedang akun ini tangani, `ambil` = antrean bagiannya. */
    untuk: "jawab" | "kerja" | "ambil" | null };
const JAM = (k: SQL) => sql`to_char(${k} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const PEGANG = sql`s.status IN ('dikerjakan', 'menunggu')`;
/** Jawaban toko ditanyakan pencatatnya atau Sales rutenya; bila pencatatnya sendiri yang melaksanakan, orang lain di bagian itu. */
const untukSaya = (a: Akun) => sql`CASE WHEN k.status = 'dilaksanakan' AND k.dilaksanakan_id <> ${a.id} AND (k.pelapor_id = ${a.id} OR k.sales_code = ANY(${larik(a.lihat.kode ?? [])})
            OR (k.pelapor_id = k.dilaksanakan_id AND s.divisi = ANY(${larik(a.bagian)}))) THEN 'jawab'
        WHEN k.status IN ('diterima', 'diputuskan') AND s.pic_id = ${a.id} AND ${PEGANG} THEN 'kerja'
        WHEN k.status IN ('diterima', 'diputuskan') AND s.status = 'terbuka' AND s.divisi = ANY(${larik(a.bagian)}) AND (s.pic_id IS NULL OR s.pic_id = ${a.id}) THEN 'ambil' END`;
/** `(SELECT CASE …)` di bawah disengaja: lib/bahasa-umum.test.ts mengenali potongan SQL dari kata SELECT. */
const PILIH = (a: Akun) => sql`SELECT k.id::text AS id, k.nomor, k.jenis, k.status, k.toko, k.customer_no AS "customerNo", k.divisi, k.uraian, k.pelapor_nama AS "pelaporNama", ${JAM(sql`k.dibuat_pada`)} AS "dibuatPada", k.putaran,
    CASE WHEN ${PEGANG} OR s.status = 'selesai' THEN s.pic_nama END AS pic, s.divisi AS bagian, CASE WHEN k.ditutup_pada IS NULL AND s.status IN ('terbuka', 'dikerjakan') THEN ${JAM(sql`(SELECT CASE WHEN s.status = 'terbuka' THEN s.tenggat_respons ELSE s.tenggat_selesai END)`)} END AS tenggat, ${untukSaya(a)} AS untuk`;

/** Yang menunggu akun ini dulu, lalu yang batas waktunya paling dekat. `selesai` = yang terakhir ditutup. */
export const daftarKeluhan = (a: Akun, selesai = false): Promise<BarisKeluhan[]> => baca<BarisKeluhan>(sql`SELECT * FROM (${PILIH(a)}, k.ditutup_pada FROM ${DARI} WHERE (k.ditutup_pada IS NOT NULL) = ${selesai} AND ${terlihat(a)}) x
    ORDER BY ditutup_pada DESC NULLS FIRST, (untuk IS NOT NULL) DESC, tenggat NULLS LAST, nomor LIMIT ${selesai ? SELESAI_MAKS : TERBUKA_MAKS}`);

export type KeluhanToko = Pick<BarisKeluhan, "id" | "nomor" | "jenis" | "status" | "divisi" | "uraian" | "dibuatPada" | "pelaporNama"> & { hasil: HasilKeluhan | null; keputusan: string; pelaksanaan: string; bisaJawab: boolean };
/** Keluhan satu toko di satu divisi untuk layar kunjungan: yang masih terbuka dan yang ditutup 90 hari terakhir. Rutenya sudah diperiksa pemanggil. */
export const keluhanToko = (t: Toko, saya: string): Promise<KeluhanToko[]> => baca<KeluhanToko>(sql`SELECT k.id::text AS id, k.nomor, k.jenis, k.status, k.divisi, k.uraian, ${JAM(sql`k.dibuat_pada`)} AS "dibuatPada", k.pelapor_nama AS "pelaporNama", k.hasil, k.keputusan, k.pelaksanaan,
        (k.status = 'dilaksanakan' AND k.dilaksanakan_id <> ${saya}) AS "bisaJawab"
    FROM keluhan k WHERE k.kode_toko = ${t.kode} AND k.divisi = ${t.divisi} AND (k.jenis <> 'pelayanan_sales' OR k.pelapor_id = ${saya}) AND (k.ditutup_pada IS NULL OR k.ditutup_pada > now() - interval '90 days')
    ORDER BY (k.ditutup_pada IS NULL) DESC, k.dibuat_pada DESC LIMIT 20`);

export async function rincianKeluhan(id: string, a: Akun) {
    const [b] = await baca<BarisKeluhan & { kasusId: number | null; kasusNomor: string | null; picId: string | null; bolehJawab: boolean; bisaAmbil: boolean }>(sql`${PILIH(a)}, s.id::int AS "kasusId", s.nomor AS "kasusNomor", CASE WHEN ${PEGANG} THEN s.pic_id END AS "picId", ${bolehJawab(a)} AS "bolehJawab",
            (k.ditutup_pada IS NULL AND coalesce(s.status = 'terbuka' AND s.divisi = ANY(${larik(a.bagian)}) AND (s.pic_id IS NULL OR s.pic_id = ${a.id}), false)) AS "bisaAmbil"
        FROM ${DARI} WHERE k.id = ${id}::uuid AND ${terlihat(a)}`);
    if (!b) return tolak(404, TIDAK_ADA);
    const [[k], riwayat] = await Promise.all([db.select().from(K).where(eq(K.id, id)), db.select().from(keluhanEvent).where(eq(keluhanEvent.keluhanId, id)).orderBy(sql`${keluhanEvent.id} DESC`).limit(200)]);
    const { picId, bolehJawab: jawab, ...baris } = b, aksi = AKSI_KELUHAN_SAH.filter((x) => periksaAksi({ ...k, picId, bolehJawab: jawab }, x, a) === null);
    return { keluhan: { ...baris, milikSaya: picId === a.id, sumber: k.sumber, adaFoto: k.fotoUrl !== null, notaUsulan: k.notaUsulan, dokumenJenis: k.dokumenJenis, dokumenNo: k.dokumenNo, hasil: k.hasil, keputusan: k.keputusan, diputusNama: k.diputusNama,
            diputusPada: k.diputusPada?.toISOString() ?? null, pelaksanaan: k.pelaksanaan, dilaksanakanNama: k.dilaksanakanNama, dilaksanakanPada: k.dilaksanakanPada?.toISOString() ?? null, jawabanToko: k.jawabanToko, dijawabNama: k.dijawabNama,
            ditutupPada: k.ditutupPada?.toISOString() ?? null },
        aksi, transaksi: aksi.includes("pastikan") ? await transaksiToko({ no: k.customerNo, divisi: k.divisi }) : [],
        riwayat: riwayat.map((r) => ({ id: r.id, aksi: r.aksi, isi: r.isi, nama: r.nama, pada: r.pada.toISOString() })) };
}
export type RincianKeluhan = Exclude<Awaited<ReturnType<typeof rincianKeluhan>>, Tolak>;
/** Alamat foto keluhan yang boleh dilihat akun ini; null = tidak ada, tidak berfoto, atau bukan haknya. */
export const fotoKeluhan = async (id: string, a: Akun): Promise<string | null> => (await baca<{ foto: string | null }>(sql`SELECT k.foto_url AS foto FROM ${DARI} WHERE k.id = ${id}::uuid AND ${terlihat(a)}`))[0]?.foto ?? null;

// ---- mengerjakan
type Isi = Record<string, unknown>;
export async function tindakKeluhan(id: string, aksi: AksiKeluhan, b: Isi, a: Akun, kini = new Date()): Promise<Tolak | { nomor: string; status: StatusKeluhan }> {
    const isi = teks(b.isi), kurang = (apa: string) => tolak(400, `${apa}, minimal ${TEKS_MIN} huruf.`);
    if (aksi !== "pastikan" && isi.length < TEKS_MIN) return kurang({ putuskan: "Tulis keputusannya", laksanakan: "Tulis apa yang sudah dilakukan", konfirmasi: "Tulis jawaban tokonya", batalkan: "Tulis alasan pembatalannya", catatan: "Tulis catatannya" }[aksi]);
    const h = await db.transaction(async (tx): Promise<Tolak | { nomor: string; status: StatusKeluhan }> => {
        const [ada] = await baca<{ pic: string | null; jawab: boolean }>(sql`SELECT CASE WHEN ${PEGANG} THEN s.pic_id END AS pic, ${bolehJawab(a)} AS jawab FROM ${DARI} WHERE k.id = ${id}::uuid AND ${terlihat(a)} FOR UPDATE OF k`, tx);
        if (!ada) return tolak(404, TIDAK_ADA);
        const [k] = await tx.select().from(K).where(eq(K.id, id)), salah = periksaAksi({ ...k, picId: ada.pic, bolehJawab: ada.jawab }, aksi, a);
        if (salah) return { galat: salah };
        const ubah = (x: Partial<typeof keluhan.$inferInsert>) => tx.update(K).set(x).where(eq(K.id, id));
        let ket = isi, jejak: string = aksi, status = k.status;
        if (aksi === "pastikan") {
            const jenis = typeof b.dokumenJenis === "string" && Object.hasOwn(DOKUMEN_KELUHAN, b.dokumenJenis) ? b.dokumenJenis as DokumenKeluhan : null, nomor = jenis === "tanpa" ? "" : teks(b.dokumenNo, 80);
            if (!jenis || (jenis !== "tanpa" && !nomor)) return tolak(400, "Pilih faktur atau returnya, atau pilih tidak terkait.");
            if (jenis !== "tanpa" && !(await transaksiToko({ no: k.customerNo, divisi: k.divisi }, nomor, tx)).some((t) => t.jenis === jenis)) return tolak(400, "Nomor itu tidak ditemukan untuk toko ini di divisi ini.");
            await ubah({ dokumenJenis: jenis, dokumenNo: nomor });
            ket = `${nomor ? `${DOKUMEN_KELUHAN[jenis]} ${nomor}` : DOKUMEN_KELUHAN.tanpa}.${isi ? ` ${isi}` : ""}`;
        } else if (aksi === "putuskan") {
            const hasil = typeof b.hasil === "string" && Object.hasOwn(HASIL_KELUHAN, b.hasil) ? b.hasil as HasilKeluhan : null;
            if (!hasil) return tolak(400, "Pilih hasil keputusannya.");
            await ubah({ status: status = "diputuskan", hasil, keputusan: isi, diputusId: a.id, diputusNama: a.nama, diputusPada: kini });
            ket = `${HASIL_KELUHAN[hasil]}. ${isi}`;
        } else if (aksi === "laksanakan") await ubah({ status: status = "dilaksanakan", pelaksanaan: isi, dilaksanakanId: a.id, dilaksanakanNama: a.nama, dilaksanakanPada: kini });
        else if (aksi === "batalkan") await ubah({ status: status = "dibatalkan", ditutupPada: kini });
        else if (aksi === "konfirmasi") {
            if (typeof b.beres !== "boolean") return tolak(400, "Pilih apakah tokonya menyatakan sudah beres.");
            jejak = b.beres ? "beres" : "belum_beres";
            // Belum beres = diperiksa lagi dari awal; keputusan dan pelaksanaan sebelumnya tetap ada di riwayat.
            await ubah(b.beres ? { status: status = "selesai", jawabanToko: isi, dijawabId: a.id, dijawabNama: a.nama, ditutupPada: kini }
                : { status: status = "diterima", putaran: k.putaran + 1, hasil: null, keputusan: "", diputusId: null, diputusNama: null, diputusPada: null, pelaksanaan: "", dilaksanakanId: null, dilaksanakanNama: null, dilaksanakanPada: null });
        }
        await catat(tx, id, jejak, ket, a, kini);
        return { nomor: k.nomor, status };
    });
    if (!("galat" in h) && aksi !== "catatan") await perbaruiKasus(kini);
    return h;
}
