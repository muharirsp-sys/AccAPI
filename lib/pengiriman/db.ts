/*
 * Tujuan: Pengiriman di Postgres (owner Q174-Q190, Q1026, Q1071, Q1074, Q1075): menyusun perjalanan dari faktur Accurate, bukti terima dari driver, barang dan nota asli yang
 *   kembali, uang COD, lalu penutupan perjalanan. Dokumen kirimnya = faktur yang sudah ada; tidak ada dokumen baru di Accurate (Q176).
 * Caller: app/api/pengiriman/**, app/api/form-kontrol/pengiriman, lib/retur/db.ts. Uji: ./pengiriman-pg.test.ts.
 * Dependensi: ./aturan, lib/kpi-sales-db (bacaKalender), lib/form-kontrol/{db,peluang-db,luring,saran-stok}, db/schema.
 * Main Functions: dataSusun, daftarFaktur, daftarPerjalanan, rincianPerjalanan, perjalananDriver, tindakLanjut, notaDanUang, hitungTugas, simpanKendaraan, simpanPerjalanan,
 *   tambahNota, lepasNota, aturCod, berangkat, kembali, batalkan, tutup, catatHasil, isiTerima, batalHasil, terimaGudang, terimaKasir, terimaIncaso, selesaiTindak, pasangSrb.
 * Side Effects: tulis kirim_*, srb.perjalanan_id, kontrol_audit_log. Tidak memanggil dan tidak mengubah Accurate; sales_invoice hanya dibaca.
 */
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { groupPermission, kirimBarang, kirimKendaraan, kirimNota, kirimPerjalanan, kontrolAuditLog, srb, user, userGroup } from "@/db/schema";
import { randomUUID } from "node:crypto";
import { kodeDasar } from "@/lib/form-kontrol/peluang-db";
import { waktuFoto } from "@/lib/form-kontrol/luring";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { bacaKalender } from "@/lib/kpi-sales-db";
import { kesiapanKendaraan } from "@/lib/umum/kesiapan";
import { ALASAN_TOLAK, IZIN_COD, IZIN_KIRIM, IZIN_NOTA_INCASO, batasKirim, bolehNota, halanganTutup, kembaliBarang, type Halangan, type IsianHasil, type NotaAsli, type StatusJalan } from "./aturan";

export type Aktor = { id: string; nama: string; izin: ReadonlySet<string> };
export type Tolak = { galat: { status: number; kode: string; error: string } };
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const tolak = (status: number, kode: string, error: string): Tolak => ({ galat: { status, kode, error } });
const P = kirimPerjalanan, N = kirimNota, B = kirimBarang, K = kirimKendaraan;
const teks = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
const angka = (x: readonly number[]) => sql`${sql.param([...x])}::bigint[]`;
const baris = async <T>(q: SQL, x: Pick<typeof db, "execute"> = db) => (await x.execute(q)).rows as T[];
const wita = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(d);

/** Jejak di transaksi yang sama: perubahan tanpa jejak tidak pernah tersimpan. */
export const catat = (tx: Tx, entitas: string, id: string | number, aksi: string, a: Pick<Aktor, "id" | "nama">, isi?: unknown) => tx.insert(kontrolAuditLog).values({ id: randomUUID(), entity: entitas, entityId: String(id), action: aksi, actorId: a.id, actorName: a.nama, payload: isi ?? null, createdAt: new Date() });
const kunciJalan = async (tx: Tx, id: number) => (await tx.select().from(P).where(eq(P.id, id)).for("update"))[0];
/** Nota beserta perjalanannya; perjalanan selalu dikunci lebih dulu supaya urutan kuncinya sama di semua tindakan. */
async function kunciNota(tx: Tx, notaId: number) {
    const [awal] = await tx.select({ p: N.perjalananId }).from(N).where(eq(N.id, notaId));
    const p = awal && await kunciJalan(tx, awal.p), [n] = p ? await tx.select().from(N).where(eq(N.id, notaId)).for("update") : [];
    return p && n ? { p, n } : null;
}
const TIDAK_ADA = tolak(404, "TIDAK_ADA", "Data pengiriman ini tidak ada lagi. Muat ulang layar.");

// ---- menyusun
export const pemegangIzin = (kunci: string) => db.selectDistinct({ id: user.id, nama: user.name }).from(user).innerJoin(userGroup, eq(userGroup.userId, user.id)).innerJoin(groupPermission, eq(groupPermission.groupId, userGroup.groupId))
    .where(and(eq(groupPermission.permissionKey, kunci), sql`${user.banned} IS NOT TRUE`)).orderBy(user.name);
export async function dataSusun() {
    const [driver, kendaraan, siap] = await Promise.all([pemegangIzin(IZIN_KIRIM.driver), db.select().from(K).orderBy(K.plat), kesiapanKendaraan()]);
    return { driver, kendaraan: kendaraan.map((k) => ({ ...k, halangan: siap.get(k.id)?.halangan ?? null, cek: siap.get(k.id)?.cek ?? null, terdaftar: siap.has(k.id) })) };
}

export type FakturKirim = { id: number; nomor: string; tanggal: string; customerNo: string; toko: string; alamat: string; area: string; divisi: string; nilai: number; barang: number | null; keadaan: "bebas" | "ulang" | "terpakai"; perjalananId: number | null; driver: string | null; hasil: string | null };
/** Kolom faktur + pelanggan yang disalin ke perjalanan. Area kosong di kode divisi ini diambil dari kode toko yang sama di divisi lain. */
const FAKTUR = sql`f.id::float8 AS id, f.number AS nomor, to_char(to_date(f.trans_date, 'DD/MM/YYYY'), 'YYYY-MM-DD') AS tanggal, f.customer_no AS "customerNo", regexp_replace(coalesce(f.customer_name, f.customer_no), '[[:space:]]*[{][^{}]*[}][[:space:]]*$', '') AS toko, coalesce(c.alamat, '') AS alamat,
    upper(btrim(coalesce(c.area, (SELECT max(x.area) FROM customer x WHERE regexp_replace(upper(btrim(x."customerNo")), '-[^-]+$', '') = regexp_replace(upper(btrim(f.customer_no)), '-[^-]+$', '') AND x.area IS NOT NULL), ''))) AS area,
    coalesce(f.cabang_faktur, c.branch_name, '') AS divisi, coalesce(f.total_amount, 0)::float8 AS nilai, f.jumlah_item AS barang`;
const DARI_FAKTUR = sql`sales_invoice f LEFT JOIN LATERAL (SELECT area, alamat, branch_name FROM customer WHERE "customerNo" = f.customer_no ORDER BY suspended, id DESC LIMIT 1) c ON true`;
/** Faktur satu tanggal, atau (tanpa tanggal) yang gagal kirim dan menunggu dijadwalkan ulang petugas (Q184). */
export async function daftarFaktur(tanggal: string | null): Promise<FakturKirim[]> {
    const saring = tanggal ? sql`f.number LIKE 'INV%' AND f.trans_date = ${tanggal.split("-").reverse().join("/")}` : sql`n.hasil = 'gagal' AND n.tindak_pada IS NULL`;
    return baris<FakturKirim>(sql`SELECT ${FAKTUR}, CASE WHEN n.id IS NULL THEN 'bebas' WHEN n.hasil = 'gagal' AND p.status IN ('kembali', 'ditutup') THEN 'ulang' ELSE 'terpakai' END AS keadaan,
            n.perjalanan_id::float8 AS "perjalananId", p.driver_nama AS driver, n.hasil
        FROM ${DARI_FAKTUR} LEFT JOIN kirim_nota n ON n.faktur_id = f.id AND n.aktif LEFT JOIN kirim_perjalanan p ON p.id = n.perjalanan_id
        WHERE ${saring} ORDER BY area, toko, nomor LIMIT 3000`);
}

export async function simpanKendaraan(b: Record<string, unknown>, a: Aktor): Promise<Tolak | { id: number }> {
    const plat = teks(b.plat, 20).toUpperCase(), jenis = teks(b.jenis, 60), kg = b.kapasitasKg === null || b.kapasitasKg === "" || b.kapasitasKg === undefined ? null : Number(b.kapasitasKg), driverId = teks(b.driverId, 100) || null;
    if (plat.length < 4 || !jenis) return tolak(400, "INPUT_SALAH", "Isi nomor kendaraan dan jenisnya.");
    if (kg !== null && !(kg > 0 && kg < 1e6)) return tolak(400, "INPUT_SALAH", "Kapasitas harus angka lebih dari 0 (kg), atau kosongkan.");
    const nilai = { plat, jenis, kapasitasKg: kg, driverId, catatan: teks(b.catatan, 300), aktif: b.aktif !== false, diubahOleh: a.id, diubahPada: new Date() };
    return db.transaction(async (tx) => {
        // `plat` dibandingkan tanpa spasi: "DD 1 AA" dan "DD1AA" kendaraan yang sama.
        const [kembar] = await tx.select({ id: K.id }).from(K).where(sql`replace(${K.plat}, ' ', '') = ${plat.replaceAll(" ", "")}`), id = typeof b.id === "number" ? b.id : null;
        if (kembar && kembar.id !== id) return tolak(409, "PLAT_SUDAH_ADA", `Kendaraan ${plat} sudah terdaftar.`);
        const [r] = id === null ? await tx.insert(K).values(nilai).returning({ id: K.id }) : await tx.update(K).set(nilai).where(eq(K.id, id)).returning({ id: K.id });
        if (!r) return TIDAK_ADA;
        await catat(tx, "kirim_kendaraan", r.id, id === null ? "tambah" : "ubah", a, nilai);
        return r;
    });
}

/** Perjalanan baru, atau mengganti tanggal, kendaraan, driver, dan kernet selama belum berangkat. */
export async function simpanPerjalanan(b: Record<string, unknown>, a: Aktor, hariIni: string): Promise<Tolak | { id: number }> {
    const tanggal = teks(b.tanggal, 10), id = typeof b.id === "number" ? b.id : null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || Number.isNaN(Date.parse(tanggal)) || tanggal < hariIni || tanggal > tambahHari(hariIni, 14)) return tolak(400, "INPUT_SALAH", "Tanggal kirim harus hari ini sampai 14 hari ke depan.");
    const driver = (await pemegangIzin(IZIN_KIRIM.driver)).find((d) => d.id === b.driverId);
    if (!driver) return tolak(400, "DRIVER_TIDAK_SAH", "Pilih driver dari daftar. Akun driver harus sudah diberi izin Driver.");
    return db.transaction(async (tx) => {
        const [k] = await tx.select().from(K).where(and(eq(K.id, Number(b.kendaraanId) || 0), eq(K.aktif, true)));
        if (!k) return tolak(400, "KENDARAAN_TIDAK_SAH", "Pilih kendaraan yang masih aktif.");
        const halangan = (await kesiapanKendaraan(tx, k.id)).get(k.id)?.halangan;
        if (halangan) return tolak(409, "KENDARAAN_DITAHAN", halangan);
        const nilai = { tanggal, kendaraanId: k.id, driverId: driver.id, driverNama: driver.nama, kernet: teks(b.kernet, 100) };
        if (id !== null) {
            const p = await kunciJalan(tx, id);
            if (!p) return TIDAK_ADA;
            if (p.status !== "disusun") return tolak(409, "SUDAH_BERANGKAT", "Perjalanan ini sudah berangkat, jadi datanya tidak bisa diganti.");
            await tx.update(P).set(nilai).where(eq(P.id, id));
        }
        const pid = id ?? (await tx.insert(P).values({ ...nilai, dibuatOleh: a.id, dibuatNama: a.nama }).returning({ id: P.id }))[0].id;
        await catat(tx, "kirim_perjalanan", pid, id === null ? "susun" : "ubah", a, { ...nilai, plat: k.plat });
        return { id: pid };
    });
}

/** Isi rincian barang dari salinan faktur. Rincian faktur baru kadang belum terbaca (menunggu Accurate), jadi ini dipanggil lagi saat berangkat dan setiap perjalanan dibuka. */
async function isiRincian(tx: Pick<Tx, "execute">, perjalananId: number) {
    await tx.execute(sql`INSERT INTO kirim_barang (nota_id, baris, kode, nama, satuan, dikirim, diterima)
        SELECT n.id, d.ke, coalesce(d.x #>> '{item,no}', ''), coalesce(nullif(d.x ->> 'detailName', ''), d.x #>> '{item,name}', d.x #>> '{item,no}', '-'), coalesce(d.x #>> '{itemUnit,name}', ''), (d.x ->> 'quantity')::numeric,
            CASE n.hasil WHEN 'diterima' THEN (d.x ->> 'quantity')::numeric WHEN 'gagal' THEN 0 END
        FROM kirim_nota n JOIN sales_invoice f ON f.id = n.faktur_id CROSS JOIN LATERAL jsonb_array_elements(CASE jsonb_typeof((f.raw_data #>> '{}')::jsonb -> 'detailItem') WHEN 'array' THEN (f.raw_data #>> '{}')::jsonb -> 'detailItem' ELSE '[]' END) WITH ORDINALITY d(x, ke)
        WHERE n.perjalanan_id = ${perjalananId} AND NOT EXISTS (SELECT 1 FROM kirim_barang b WHERE b.nota_id = n.id) AND (d.x ->> 'quantity')::numeric > 0
        ON CONFLICT DO NOTHING`);
}

/** SRB `s` masih punya barang yang belum diambil. Yang sudah habis diambil tidak dibawa perjalanan lagi walau gudang belum memeriksanya. */
const ADA_SISA = sql`EXISTS (SELECT 1 FROM retur_kunjungan r WHERE r.srb_id = s.id AND r.jumlah_disetujui > (SELECT coalesce(sum(m.jumlah), 0) FROM srb_ambil m WHERE m.retur_id = r.id AND m.srb_id = s.id))`;
const jadwalUlang = (perjalananId: number) => `Dijadwalkan ulang di perjalanan ${perjalananId}`;
/** Muat faktur ke perjalanan yang sedang disusun. Faktur gagal kirim mendapat baris baru; SRB terbuka milik toko yang sama ikut ditempelkan. */
export async function tambahNota(perjalananId: number, fakturIds: readonly number[], a: Aktor): Promise<Tolak | { ditambah: number; srb: number }> {
    const ids = [...new Set(fakturIds)].filter(Number.isSafeInteger);
    if (!ids.length || ids.length > 300) return tolak(400, "INPUT_SALAH", "Pilih 1 sampai 300 faktur.");
    return db.transaction(async (tx) => {
        const p = await kunciJalan(tx, perjalananId);
        if (!p) return TIDAK_ADA;
        if (p.status !== "disusun") return tolak(409, "SUDAH_BERANGKAT", "Perjalanan ini sudah berangkat, jadi muatannya tidak bisa diubah.");
        const faktur = await baris<FakturKirim & { termin: string }>(sql`SELECT ${FAKTUR}, coalesce((f.raw_data #>> '{}')::jsonb #>> '{paymentTerm,name}', '') AS termin FROM ${DARI_FAKTUR} WHERE f.id = ANY(${angka(ids)}) AND f.number LIKE 'INV%'`, tx);
        if (faktur.length !== ids.length) return tolak(409, "FAKTUR_TIDAK_ADA", "Sebagian faktur tidak ada lagi di Accurate. Muat ulang daftarnya.");
        const lama = await tx.select({ id: N.id, nomor: N.nomor, hasil: N.hasil, status: P.status, perjalananId: P.id }).from(N).innerJoin(P, eq(P.id, N.perjalananId)).where(and(inArray(N.fakturId, ids), eq(N.aktif, true))).for("update", { of: N });
        const terpakai = lama.filter((x) => !(x.hasil === "gagal" && (x.status === "kembali" || x.status === "ditutup")));
        if (terpakai.length) return tolak(409, "FAKTUR_TERPAKAI", `${terpakai.length} faktur sudah ada di perjalanan lain: ${terpakai.slice(0, 3).map((x) => x.nomor).join(", ")}. Muat ulang daftarnya.`);
        if (lama.length) await tx.update(N).set({ aktif: false, tindakCatatan: sql`coalesce(${N.tindakCatatan}, ${jadwalUlang(perjalananId)})`, tindakNama: sql`coalesce(${N.tindakNama}, ${a.nama})`, tindakPada: sql`coalesce(${N.tindakPada}, now())` }).where(inArray(N.id, lama.map((x) => x.id)));
        const tua = faktur.reduce((m, f) => (f.tanggal < m ? f.tanggal : m), p.tanggal), kalender = await bacaKalender(tua, tambahHari(p.tanggal, 40));
        await tx.insert(N).values(faktur.map((f) => ({ perjalananId, fakturId: f.id, nomor: f.nomor, tanggalFaktur: f.tanggal, batas: batasKirim(f.tanggal, kalender), customerNo: f.customerNo, toko: f.toko, alamat: f.alamat, area: f.area, divisi: f.divisi, nilai: f.nilai, termin: f.termin })));
        await isiRincian(tx, perjalananId);
        const ditempel = await baris<{ nomor: string }>(sql`UPDATE srb s SET perjalanan_id = ${perjalananId} WHERE s.status = 'terbit' AND s.perjalanan_id IS NULL AND s.berlaku_sampai >= ${p.tanggal}::date AND ${ADA_SISA}
            AND ${kodeDasar(sql`s.customer_no`)} IN (SELECT ${kodeDasar(sql`n.customer_no`)} FROM kirim_nota n WHERE n.perjalanan_id = ${perjalananId}) RETURNING s.nomor`, tx);
        await catat(tx, "kirim_perjalanan", perjalananId, "muat", a, { faktur: faktur.map((f) => f.nomor), srb: ditempel.map((s) => s.nomor) });
        return { ditambah: faktur.length, srb: ditempel.length };
    });
}

/** Keluarkan nota yang belum berangkat. Percobaan gagal sebelumnya berlaku lagi, dan SRB toko yang notanya baru habis dikeluarkan ikut dilepas; SRB toko lain (dipasang petugas) tetap. */
async function keluarkan(tx: Tx, perjalananId: number, ids: readonly number[]) {
    const n = await tx.delete(N).where(and(eq(N.perjalananId, perjalananId), inArray(N.id, [...ids]))).returning({ nomor: N.nomor, fakturId: N.fakturId, customerNo: N.customerNo });
    if (!n.length) return { faktur: [], srb: [] };
    const kosong = sql`tindak_catatan IS NOT DISTINCT FROM ${jadwalUlang(perjalananId)}`; // catatan yang ditulis petugas sebelumnya tetap
    await tx.execute(sql`UPDATE kirim_nota SET aktif = true, tindak_catatan = CASE WHEN NOT ${kosong} THEN tindak_catatan END, tindak_nama = CASE WHEN NOT ${kosong} THEN tindak_nama END, tindak_pada = CASE WHEN NOT ${kosong} THEN tindak_pada END WHERE id IN (SELECT DISTINCT ON (faktur_id) id FROM kirim_nota WHERE faktur_id = ANY(${angka(n.map((x) => x.fakturId))}) ORDER BY faktur_id, id DESC) AND hasil = 'gagal'`);
    const dilepas = await baris<{ nomor: string }>(sql`UPDATE srb s SET perjalanan_id = NULL WHERE s.perjalanan_id = ${perjalananId} AND s.status = 'terbit' AND ${kodeDasar(sql`s.customer_no`)} IN (SELECT ${kodeDasar(sql`x.no`)} FROM jsonb_array_elements_text(${JSON.stringify(n.map((x) => x.customerNo))}::jsonb) x(no))
        AND ${kodeDasar(sql`s.customer_no`)} NOT IN (SELECT ${kodeDasar(sql`n.customer_no`)} FROM kirim_nota n WHERE n.perjalanan_id = ${perjalananId}) RETURNING s.nomor`, tx);
    return { faktur: n.map((x) => x.nomor), srb: dilepas.map((x) => x.nomor) };
}
export async function lepasNota(perjalananId: number, ids: readonly number[], a: Aktor): Promise<Tolak | { dilepas: number }> {
    return db.transaction(async (tx) => {
        const p = await kunciJalan(tx, perjalananId);
        if (!p) return TIDAK_ADA;
        if (p.status !== "disusun") return tolak(409, "SUDAH_BERANGKAT", "Perjalanan ini sudah berangkat, jadi muatannya tidak bisa diubah.");
        const k = ids.length ? await keluarkan(tx, perjalananId, ids) : { faktur: [], srb: [] };
        if (k.faktur.length) await catat(tx, "kirim_perjalanan", perjalananId, "keluarkan", a, k);
        return { dilepas: k.faktur.length };
    });
}
/** Q185: driver hanya menerima uang untuk nota yang diizinkan petugas. */
export async function aturCod(notaId: number, cod: boolean, a: Aktor): Promise<Tolak | { id: number }> {
    return db.transaction(async (tx) => {
        const x = await kunciNota(tx, notaId);
        if (!x) return TIDAK_ADA;
        if (!["disusun", "berangkat"].includes(x.p.status) || x.n.hasil !== "menunggu") return tolak(409, "SUDAH_ADA_HASIL", "Nota ini sudah ada hasil pengirimannya.");
        await tx.update(N).set({ cod }).where(eq(N.id, notaId));
        await catat(tx, "kirim_nota", notaId, cod ? "izinkan_cod" : "cabut_cod", a, { nomor: x.n.nomor });
        return { id: notaId };
    });
}
/** Tempel atau lepas SRB dari perjalanan yang belum berangkat (pengambilan tanpa pengiriman, atau toko yang tidak jadi disinggahi). Sesudah kembali hanya bisa dilepas, bila tidak ada barangnya yang diambil. */
export async function pasangSrb(perjalananId: number, srbId: number, pasang: boolean, a: Aktor): Promise<Tolak | { id: number }> {
    return db.transaction(async (tx) => {
        const p = await kunciJalan(tx, perjalananId), [s] = p ? await tx.select().from(srb).where(eq(srb.id, srbId)).for("update") : [];
        if (!p || !s) return TIDAK_ADA;
        if (p.status !== "disusun" && (pasang || p.status !== "kembali")) return tolak(409, "SUDAH_BERANGKAT", "Perjalanan ini sudah berangkat, jadi muatannya tidak bisa diubah.");
        if (p.status === "kembali" && (await baris(sql`SELECT 1 FROM srb_ambil WHERE srb_id = ${srbId} AND perjalanan_id = ${perjalananId} LIMIT 1`, tx)).length) return tolak(409, "SUDAH_DIAMBIL", "Barang SRB ini sudah diambil di perjalanan ini. Muat ulang layar.");
        if (s.status !== "terbit" || (pasang ? s.perjalananId !== null || s.berlakuSampai < p.tanggal : s.perjalananId !== perjalananId)) return tolak(409, "SRB_BERUBAH", "SRB ini tidak bisa dipasang: sudah selesai, sudah di perjalanan lain, atau lewat masa berlaku pada tanggal kirim.");
        if (pasang && !(await baris(sql`SELECT 1 FROM srb s WHERE s.id = ${srbId} AND ${ADA_SISA}`, tx)).length) return tolak(409, "SRB_HABIS", "Semua barang SRB ini sudah diambil.");
        await tx.update(srb).set({ perjalananId: pasang ? perjalananId : null }).where(eq(srb.id, srbId));
        await catat(tx, "kirim_perjalanan", perjalananId, pasang ? "pasang_srb" : p.status === "kembali" ? "srb_tidak_diambil" : "lepas_srb", a, { srb: s.nomor });
        return { id: srbId };
    });
}

// ---- jalan
/** Muatan dibekukan: rincian dibaca ulang dari faktur terbaru, dan faktur yang sudah dihapus di Accurate menahan keberangkatan. */
export async function berangkat(id: number, a: Aktor, kini = new Date()): Promise<Tolak | { id: number }> {
    return db.transaction(async (tx) => {
        const p = await kunciJalan(tx, id);
        if (!p || (p.driverId !== a.id && !a.izin.has(IZIN_KIRIM.atur))) return TIDAK_ADA;
        if (p.status !== "disusun") return tolak(409, "SUDAH_BERANGKAT", "Perjalanan ini sudah berangkat atau dibatalkan.");
        if (p.tanggal > wita(kini)) return tolak(409, "BELUM_WAKTUNYA", "Perjalanan ini dijadwalkan untuk hari berikutnya. Ganti tanggalnya bila memang berangkat sekarang.");
        const halangan = (await kesiapanKendaraan(tx, p.kendaraanId)).get(p.kendaraanId)?.halangan;
        if (halangan) return tolak(409, "KENDARAAN_DITAHAN", halangan);
        const nota = await baris<{ nomor: string; ada: boolean }>(sql`SELECT n.nomor, f.id IS NOT NULL AS ada FROM kirim_nota n LEFT JOIN sales_invoice f ON f.id = n.faktur_id WHERE n.perjalanan_id = ${id} ORDER BY n.nomor`, tx);
        const [ada] = await tx.select({ id: srb.id }).from(srb).where(eq(srb.perjalananId, id)).limit(1);
        if (!nota.length && !ada) return tolak(409, "KOSONG", "Belum ada faktur atau SRB di perjalanan ini.");
        const hilang = nota.filter((n) => !n.ada).map((n) => n.nomor);
        if (hilang.length) return tolak(409, "FAKTUR_TIDAK_ADA", `Faktur ini sudah dihapus di Accurate, keluarkan dulu dari perjalanan: ${hilang.slice(0, 5).join(", ")}.`);
        await tx.execute(sql`DELETE FROM kirim_barang WHERE nota_id IN (SELECT id FROM kirim_nota WHERE perjalanan_id = ${id})`);
        await tx.execute(sql`UPDATE kirim_nota n SET nilai = coalesce(f.total_amount, n.nilai) FROM sales_invoice f WHERE f.id = n.faktur_id AND n.perjalanan_id = ${id}`);
        await isiRincian(tx, id);
        await tx.update(P).set({ status: "berangkat", berangkatPada: kini }).where(eq(P.id, id));
        await catat(tx, "kirim_perjalanan", id, "berangkat", a, { nota: nota.length });
        return { id };
    });
}
export async function kembali(id: number, a: Aktor, kini = new Date()): Promise<Tolak | { id: number }> {
    return db.transaction(async (tx) => {
        const p = await kunciJalan(tx, id);
        if (!p || (p.driverId !== a.id && !a.izin.has(IZIN_KIRIM.atur) && !a.izin.has(IZIN_KIRIM.gudang))) return TIDAK_ADA;
        if (p.status !== "berangkat") return tolak(409, "BUKAN_DI_JALAN", "Perjalanan ini tidak sedang di jalan. Muat ulang layar.");
        await tx.update(P).set({ status: "kembali", kembaliPada: kini }).where(eq(P.id, id));
        await catat(tx, "kirim_perjalanan", id, "kembali", a);
        return { id };
    });
}
export async function batalkan(id: number, alasan: string, a: Aktor): Promise<Tolak | { id: number }> {
    if (alasan.trim().length < 5) return tolak(400, "ALASAN_KOSONG", "Tulis alasan pembatalan (minimal 5 huruf).");
    return db.transaction(async (tx) => {
        const p = await kunciJalan(tx, id);
        if (!p) return TIDAK_ADA;
        if (p.status !== "disusun") return tolak(409, "SUDAH_BERANGKAT", "Perjalanan yang sudah berangkat tidak bisa dibatalkan. Catat hasil tiap notanya.");
        const ids = (await tx.select({ id: N.id }).from(N).where(eq(N.perjalananId, id))).map((x) => x.id), nomor = ids.length ? (await keluarkan(tx, id, ids)).faktur : [];
        await tx.update(srb).set({ perjalananId: null }).where(eq(srb.perjalananId, id));
        await tx.update(P).set({ status: "dibatalkan" }).where(eq(P.id, id));
        await catat(tx, "kirim_perjalanan", id, "batalkan", a, { alasan: alasan.trim().slice(0, 300), faktur: nomor });
        return { id };
    });
}

/** Jumlah diterima per barang. Baris yang tidak disebut = diterima penuh. */
async function isiDiterima(tx: Tx, notaId: number, barang: IsianHasil["barang"]): Promise<Tolak | null> {
    const muatan = await tx.select().from(B).where(eq(B.notaId, notaId)), per = new Map(barang.map((b) => [b.baris, b]));
    if (!muatan.length || !barang.length) return null; // rincian belum terbaca di ponsel atau di server: petugas melengkapinya sebelum perjalanan ditutup
    if (barang.some((b) => !muatan.some((m) => m.baris === b.baris))) return tolak(409, "MUATAN_BERUBAH", "Daftar barang nota ini berbeda dari yang dimuat. Muat ulang layar.");
    const isi = muatan.map((m) => ({ m, diterima: per.get(m.baris)?.diterima ?? m.dikirim, alasan: per.get(m.baris)?.alasan ?? null })), kurang = isi.filter((x) => x.diterima < x.m.dikirim);
    if (isi.some((x) => x.diterima > x.m.dikirim)) return tolak(400, "JUMLAH_LEBIH", "Jumlah diterima tidak boleh lebih besar dari yang dikirim.");
    if (!kurang.length) return tolak(400, "TIDAK_ADA_SELISIH", "Semua barang diterima penuh. Pilih Diterima.");
    if (isi.every((x) => x.diterima === 0)) return tolak(400, "SEMUA_DITOLAK", "Tidak ada barang yang diterima. Pilih Gagal dengan alasan Seluruh barang ditolak.");
    const tanpa = kurang.find((x) => !x.alasan);
    if (tanpa) return tolak(400, "ALASAN_KOSONG", `Pilih alasan ${tanpa.m.nama} tidak diterima penuh.`);
    for (const x of isi) await tx.update(B).set({ diterima: x.diterima, alasan: x.diterima < x.m.dikirim ? x.alasan : null, fisik: null }).where(and(eq(B.notaId, notaId), eq(B.baris, x.m.baris)));
    return null;
}

/**
 * Hasil satu nota dari driver perjalanan itu, atau dari petugas saat ponsel driver bermasalah. Kiriman yang sama aman diulang. Nota yang sudah punya hasil dari kiriman lain
 * ditolak supaya dua ponsel tidak saling menimpa (Q186); petugas membatalkan hasil lama dulu bila memang keliru. Nota asli yang sudah diterima atau dinyatakan hilang/ditahan oleh gudang
 * tidak ditimpa laporan yang datang terlambat.
 */
export async function catatHasil(isi: IsianHasil, foto: string | null, a: Aktor, kini = new Date()): Promise<Tolak | { id: number; ulang: boolean }> {
    class Batal extends Error { constructor(readonly t: Tolak) { super(t.galat.error); } }
    try {
        return await db.transaction(async (tx) => {
            const x = await kunciNota(tx, isi.notaId);
            if (!x || (x.p.driverId !== a.id && !a.izin.has(IZIN_KIRIM.atur))) return TIDAK_ADA;
            const { p, n } = x;
            // Laporan yang sudah dibatalkan petugas juga dianggap ulang, walau sesudahnya ada laporan lain.
            if (n.kiriman === isi.kiriman || (n.kiriman && (await baris(sql`SELECT 1 FROM kontrol_audit_log WHERE entity = 'kirim_nota' AND entity_id = ${String(n.id)} AND action = 'batal_hasil' AND payload #>> '{sebelum,kiriman}' = ${isi.kiriman} LIMIT 1`, tx)).length)) return { id: n.id, ulang: true };
            if (p.status === "ditutup") return tolak(409, "PERJALANAN_DITUTUP", "Perjalanan ini sudah ditutup. Hubungi petugas distribusi.");
            if (p.status !== "berangkat" && p.status !== "kembali") return tolak(409, "BELUM_BERANGKAT", "Perjalanan ini belum berangkat. Tekan Berangkat dulu.");
            if (n.hasil !== "menunggu") return tolak(409, "SUDAH_ADA_HASIL", `Nota ${n.nomor} sudah dicatat oleh ${n.dicatatNama}. Bila keliru, minta petugas distribusi membatalkannya dulu.`);
            if (isi.cod && !n.cod) return tolak(409, "COD_TIDAK_DIIZINKAN", "Nota ini tidak diizinkan menerima uang. Jangan terima pembayaran; hubungi petugas distribusi.");
            if (n.cod && isi.hasil !== "gagal" && !isi.cod) return tolak(400, "COD_KOSONG", "Isi uang yang diterima dari toko. Isi 0 bila toko belum membayar.");
            // Jam ponsel dipakai bila masuk akal; jam server selalu disimpan terpisah.
            const jam = (v: string | null) => { const t = waktuFoto(v, kini); return t && t >= p.berangkatPada! ? t : null; }, pada = jam(isi.pada) ?? kini;
            await tx.update(N).set({ hasil: isi.hasil, alasan: isi.alasan, catatan: isi.catatan, penerima: isi.penerima, foto, lat: isi.lat, lng: isi.lng, tibaPada: jam(isi.tiba), kejadianPada: pada, masukPada: kini, dicatatOleh: a.id, dicatatNama: a.nama,
                kiriman: isi.kiriman, ...(n.nota === "dibawa" ? { nota: isi.nota, notaCatatan: isi.notaCatatan } : {}), codNominal: isi.cod?.nominal ?? null, codMetode: isi.cod?.metode ?? null }).where(eq(N.id, n.id));
            if (isi.hasil === "sebagian") { const g = await isiDiterima(tx, n.id, isi.barang); if (g) throw new Batal(g); }
            else await tx.update(B).set({ diterima: isi.hasil === "diterima" ? sql`${B.dikirim}` : 0 }).where(eq(B.notaId, n.id));
            await catat(tx, "kirim_nota", n.id, isi.hasil, a, { nomor: n.nomor, ...isi, foto });
            return { id: n.id, ulang: false };
        });
    } catch (e) { if (e instanceof Batal) return e.t; throw e; }
}

// ---- petugas: melengkapi, membetulkan, menerima
/** Jumlah diterima per barang untuk nota sebagian yang rinciannya belum terbaca saat driver melapor. */
export async function isiTerima(notaId: number, barang: IsianHasil["barang"], a: Aktor): Promise<Tolak | { id: number }> {
    if (!barang.length || barang.some((b) => b.alasan !== null && !Object.hasOwn(ALASAN_TOLAK, b.alasan))) return tolak(400, "INPUT_SALAH", "Isi jumlah barang yang diterima toko.");
    return db.transaction(async (tx) => {
        const x = await kunciNota(tx, notaId);
        if (!x) return TIDAK_ADA;
        const kosong = await tx.select({ b: B.baris }).from(B).where(and(eq(B.notaId, notaId), sql`${B.diterima} IS NULL`));
        if (x.p.status === "ditutup" || x.n.hasil !== "sebagian" || !kosong.length) return tolak(409, "TIDAK_PERLU", "Rincian barang nota ini belum terbaca atau sudah lengkap. Muat ulang layar.");
        const g = await isiDiterima(tx, notaId, barang);
        if (g) return g;
        await catat(tx, "kirim_nota", notaId, "isi_terima", a, { nomor: x.n.nomor, barang });
        return { id: notaId };
    });
}
/** Hasil yang keliru dikembalikan ke belum ada hasil; isi lamanya tetap di jejak. Tidak bisa bila uangnya sudah diterima Kasir. `kiriman` dibiarkan supaya kirim ulang laporan yang sama tidak mencatatnya lagi. */
export async function batalHasil(notaId: number, alasan: string, a: Aktor): Promise<Tolak | { id: number }> {
    if (alasan.trim().length < 10) return tolak(400, "ALASAN_KOSONG", "Tulis alasannya (minimal 10 huruf).");
    return db.transaction(async (tx) => {
        const x = await kunciNota(tx, notaId);
        if (!x) return TIDAK_ADA;
        if (x.n.hasil === "menunggu" || x.p.status === "ditutup" || !x.n.aktif) return tolak(409, "TIDAK_BISA", "Hasil nota ini tidak bisa dibatalkan lagi. Muat ulang layar.");
        if (x.n.codKasirPada || x.n.nota === "incaso") return tolak(409, "SUDAH_DITERIMA", "Uang atau nota aslinya sudah diterima Kasir atau Incaso, jadi hasilnya tidak bisa dibatalkan.");
        await catat(tx, "kirim_nota", notaId, "batal_hasil", a, { alasan: alasan.trim().slice(0, 300), sebelum: x.n });
        await tx.update(N).set({ hasil: "menunggu", alasan: null, catatan: null, penerima: null, foto: null, lat: null, lng: null, tibaPada: null, kejadianPada: null, masukPada: null, dicatatOleh: null, dicatatNama: null, codNominal: null, codMetode: null,
            nota: "dibawa", notaCatatan: null, notaKembaliOleh: null, notaKembaliNama: null, notaKembaliPada: null, tindakCatatan: null, tindakNama: null, tindakPada: null }).where(eq(N.id, notaId));
        await tx.update(B).set({ diterima: null, alasan: null, fisik: null }).where(eq(B.notaId, notaId));
        return { id: notaId };
    });
}

export type TerimaGudang = { barang: { notaId: number; baris: number; fisik: number }[]; nota: { id: number; status: NotaAsli; catatan: string }[] };
/** Gudang menghitung barang yang kembali dan menerima nota asli. Driver tidak menerima barang dari perjalanannya sendiri. */
export async function terimaGudang(perjalananId: number, d: TerimaGudang, a: Aktor, kini = new Date()): Promise<Tolak | { barang: number; nota: number }> {
    if (d.barang.some((b) => !Number.isFinite(b.fisik) || b.fisik < 0 || b.fisik > 1e9)) return tolak(400, "INPUT_SALAH", "Jumlah barang yang kembali harus angka 0 atau lebih.");
    class Batal extends Error { constructor(readonly t: Tolak) { super(t.galat.error); } }
    try {
        return await db.transaction(async (tx) => {
            const p = await kunciJalan(tx, perjalananId);
            if (!p) return TIDAK_ADA;
            if (p.driverId === a.id) return tolak(403, "PENERIMA_SAMA", "Driver tidak boleh menerima barang dan nota dari perjalanannya sendiri.");
            if (p.status !== "kembali" && !(p.status === "ditutup" && !d.barang.length)) return tolak(409, "BELUM_KEMBALI", "Barang dihitung sesudah kendaraan kembali dan sebelum perjalanan ditutup.");
            const nota = new Map((await tx.select().from(N).where(eq(N.perjalananId, perjalananId)).for("update")).map((n) => [n.id, n]));
            const muatan = nota.size ? new Map((await tx.select().from(B).where(inArray(B.notaId, [...nota.keys()]))).map((b) => [`${b.notaId}|${b.baris}`, b])) : new Map<string, typeof B.$inferSelect>();
            for (const b of d.barang) {
                const m = muatan.get(`${b.notaId}|${b.baris}`);
                if (!m || !kembaliBarang(m)) throw new Batal(tolak(409, "MUATAN_BERUBAH", "Daftar barang kembali sudah berubah. Muat ulang layar."));
                await tx.update(B).set({ fisik: b.fisik }).where(and(eq(B.notaId, b.notaId), eq(B.baris, b.baris)));
            }
            for (const x of d.nota) {
                const n = nota.get(x.id);
                if (!n || x.status === "incaso" || !bolehNota(n.nota, x.status)) throw new Batal(tolak(409, "NOTA_BERUBAH", "Status nota asli sudah berubah. Muat ulang layar."));
                const catatan = teks(x.catatan, 300);
                if (x.status !== "kembali" && catatan.length < 5) throw new Batal(tolak(400, "CATATAN_KOSONG", `Tulis keterangan nota ${n.nomor} (minimal 5 huruf).`));
                await tx.update(N).set({ nota: x.status, notaCatatan: catatan || n.notaCatatan, ...(x.status === "kembali" ? { notaKembaliOleh: a.id, notaKembaliNama: a.nama, notaKembaliPada: kini } : {}) }).where(eq(N.id, x.id));
            }
            if (d.barang.length || d.nota.length) await catat(tx, "kirim_perjalanan", perjalananId, "terima_gudang", a, d);
            return { barang: d.barang.length, nota: d.nota.length };
        });
    } catch (e) { if (e instanceof Batal) return e.t; throw e; }
}
/** Uang COD (Kasir) atau nota asli (Incaso) diterima orang kedua (Q185, Q190). Yang menyerahkan tidak bisa menjadi yang menerima. */
async function terimaKedua(ids: readonly number[], jenis: "cod" | "nota", a: Aktor, kini: Date): Promise<Tolak | { diterima: number }> {
    if (!ids.length || ids.length > 500) return tolak(400, "INPUT_SALAH", "Pilih 1 sampai 500 nota.");
    return db.transaction(async (tx) => {
        const n = await tx.select({ id: N.id, nomor: N.nomor, nota: N.nota, hasil: N.hasil, oleh: N.dicatatOleh, gudang: N.notaKembaliOleh, nominal: N.codNominal, kasir: N.codKasirPada, driver: P.driverId }).from(N).innerJoin(P, eq(P.id, N.perjalananId)).where(inArray(N.id, [...ids])).orderBy(N.id).for("update", { of: N });
        const siap = n.filter((x) => (jenis === "cod" ? x.nominal !== null && x.nominal > 0 && !x.kasir : x.nota === "kembali" && (x.hasil === "diterima" || x.hasil === "sebagian")));
        if (siap.length !== new Set(ids).size) return tolak(409, "SUDAH_BERUBAH", "Sebagian sudah diterima atau berubah. Muat ulang daftarnya.");
        const sendiri = siap.find((x) => (jenis === "cod" ? x.driver === a.id || x.oleh === a.id : x.gudang === a.id || x.driver === a.id));
        if (sendiri) return tolak(403, "PENERIMA_SAMA", `Anda yang menyerahkan ${sendiri.nomor}. Penerimaannya harus dikonfirmasi orang lain.`);
        await tx.update(N).set(jenis === "cod" ? { codKasirNama: a.nama, codKasirPada: kini } : { nota: "incaso" as const, incasoNama: a.nama, incasoPada: kini }).where(inArray(N.id, siap.map((x) => x.id)));
        for (const x of siap) await catat(tx, "kirim_nota", x.id, jenis === "cod" ? "cod_diterima_kasir" : "nota_diterima_incaso", a, { nomor: x.nomor, ...(jenis === "cod" ? { nominal: x.nominal } : {}) });
        return { diterima: siap.length };
    });
}
export const terimaKasir = (ids: readonly number[], a: Aktor, kini = new Date()) => terimaKedua(ids, "cod", a, kini);
export const terimaIncaso = (ids: readonly number[], a: Aktor, kini = new Date()) => terimaKedua(ids, "nota", a, kini);

/** Nota sebagian atau gagal yang sudah diurus tanpa kirim ulang (faktur diretur, dibatalkan, atau diganti). */
export async function selesaiTindak(notaId: number, catatan: string, a: Aktor, kini = new Date()): Promise<Tolak | { id: number }> {
    if (catatan.trim().length < 10) return tolak(400, "CATATAN_KOSONG", "Tulis apa yang sudah dilakukan (minimal 10 huruf).");
    return db.transaction(async (tx) => {
        const x = await kunciNota(tx, notaId);
        if (!x) return TIDAK_ADA;
        if (!x.n.aktif || x.n.tindakPada || !["sebagian", "gagal"].includes(x.n.hasil)) return tolak(409, "SUDAH_BERUBAH", "Nota ini sudah ditangani. Muat ulang daftarnya.");
        await tx.update(N).set({ tindakCatatan: catatan.trim().slice(0, 500), tindakNama: a.nama, tindakPada: kini }).where(eq(N.id, notaId));
        await catat(tx, "kirim_nota", notaId, "selesai_ditangani", a, { nomor: x.n.nomor, catatan: catatan.trim().slice(0, 500) });
        return { id: notaId };
    });
}

// ---- membaca
export type BarangNota = Omit<typeof kirimBarang.$inferSelect, "notaId">;
export type SrbJalan = { id: number; nomor: string; toko: string; customerNo: string; principle: string; berlakuSampai: string; status: string; /** Dibawa perjalanan ini dan masih ada yang boleh diambil, tetapi belum ada catatan pengambilannya. */ belumDiambil: boolean;
    baris: { returId: string; nama: string; kode: string; satuan: string; disetujui: number; diambil: number; kondisi: string; belumDiperiksa: number }[] };
/** SRB yang ditempel di perjalanan, ditambah yang barangnya diambil di perjalanan ini walau SRB-nya sudah dilepas saat perjalanan ditutup. */
const srbJalan = (perjalananId: number, x: Pick<typeof db, "execute"> = db) => baris<SrbJalan>(sql`SELECT s.id::float8 AS id, s.nomor, s.toko, s.customer_no AS "customerNo", s.principle, s.berlaku_sampai::text AS "berlakuSampai", s.status,
        s.perjalanan_id IS NOT DISTINCT FROM ${perjalananId} AND s.status = 'terbit' AND ${ADA_SISA} AND NOT EXISTS (SELECT 1 FROM srb_ambil m WHERE m.srb_id = s.id AND m.perjalanan_id = ${perjalananId}) AS "belumDiambil",
        coalesce((SELECT jsonb_agg(jsonb_build_object('returId', r.id, 'nama', r.nama_barang, 'kode', r.kode_barang, 'satuan', r.satuan, 'disetujui', r.jumlah_disetujui::float8, 'kondisi', r.kondisi,
            'diambil', (SELECT coalesce(sum(m.jumlah), 0)::float8 FROM srb_ambil m WHERE m.retur_id = r.id AND m.srb_id = s.id),
            'belumDiperiksa', (SELECT count(*)::int FROM srb_ambil m WHERE m.retur_id = r.id AND m.srb_id = s.id AND m.perjalanan_id = ${perjalananId} AND m.periksa_pada IS NULL)) ORDER BY r.nama_barang) FROM retur_kunjungan r WHERE r.srb_id = s.id), '[]'::jsonb) AS baris
    FROM srb s WHERE s.perjalanan_id = ${perjalananId} OR EXISTS (SELECT 1 FROM srb_ambil m WHERE m.srb_id = s.id AND m.perjalanan_id = ${perjalananId}) ORDER BY s.toko, s.nomor`, x);
type NotaDb = typeof kirimNota.$inferSelect;
export type NotaRinci = Omit<NotaDb, "tibaPada" | "kejadianPada" | "masukPada" | "notaKembaliPada" | "incasoPada" | "codKasirPada" | "tindakPada"> & { [K in "tibaPada" | "kejadianPada" | "masukPada" | "notaKembaliPada" | "incasoPada" | "codKasirPada" | "tindakPada"]: string | null } & { barang: BarangNota[]; titik: { lat: number; lng: number } | null };
const jam = (d: Date | null) => d?.toISOString() ?? null;
async function notaRinci(tx: Pick<typeof db, "select" | "execute">, perjalananId: number): Promise<NotaRinci[]> {
    const nota = await tx.select().from(N).where(eq(N.perjalananId, perjalananId)).orderBy(N.area, N.toko, N.nomor);
    if (!nota.length) return [];
    const [barang, titik] = await Promise.all([tx.select().from(B).where(inArray(B.notaId, nota.map((n) => n.id))).orderBy(B.notaId, B.baris),
        baris<{ id: number; lat: number; lng: number }>(sql`SELECT n.id::float8 AS id, k.lat, k.lng FROM kirim_nota n JOIN toko_koordinat k ON k.cust_code = ${kodeDasar(sql`n.customer_no`)} WHERE n.perjalanan_id = ${perjalananId}`, tx)]);
    const per = new Map<number, BarangNota[]>(), letak = new Map(titik.map((t) => [t.id, { lat: t.lat, lng: t.lng }]));
    for (const { notaId, ...b } of barang) per.set(notaId, [...(per.get(notaId) ?? []), b]);
    return nota.map((n) => ({ ...n, tibaPada: jam(n.tibaPada), kejadianPada: jam(n.kejadianPada), masukPada: jam(n.masukPada), notaKembaliPada: jam(n.notaKembaliPada), incasoPada: jam(n.incasoPada), codKasirPada: jam(n.codKasirPada), tindakPada: jam(n.tindakPada),
        barang: per.get(n.id) ?? [], titik: letak.get(n.id) ?? null }));
}
const halangan = (nota: readonly NotaRinci[], retur: readonly SrbJalan[]) => halanganTutup(nota, retur.flatMap((s) => s.baris.filter((b) => b.belumDiperiksa > 0).map((b) => `${s.nomor}: ${b.nama}`)), retur.filter((s) => s.belumDiambil).map((s) => `${s.nomor}, ${s.toko}`));

export type PerjalananRinci = { id: number; tanggal: string; status: StatusJalan; plat: string; jenis: string; kapasitasKg: number | null; kendaraanId: number; driverId: string; driverNama: string; kernet: string; dibuatNama: string; berangkatPada: string | null; kembaliPada: string | null;
    ditutupPada: string | null; ditutupNama: string | null; pengecualian: NonNullable<typeof kirimPerjalanan.$inferSelect["pengecualian"]> | null; nota: NotaRinci[]; srb: SrbJalan[]; halangan: Halangan[]; riwayat: { aksi: string; oleh: string; pada: string; isi: Record<string, unknown> | null }[] };
export async function rincianPerjalanan(id: number): Promise<Tolak | PerjalananRinci> {
    const [x] = await db.select({ p: P, plat: K.plat, jenis: K.jenis, kapasitasKg: K.kapasitasKg }).from(P).innerJoin(K, eq(K.id, P.kendaraanId)).where(eq(P.id, id));
    if (!x) return TIDAK_ADA;
    if (x.p.status !== "ditutup" && x.p.status !== "dibatalkan") await isiRincian(db, id);
    const [nota, retur, riwayat] = await Promise.all([notaRinci(db, id), srbJalan(id),
        baris<{ aksi: string; oleh: string; pada: string; isi: Record<string, unknown> | null }>(sql`SELECT action AS aksi, coalesce(actor_name, '-') AS oleh, to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS pada, payload AS isi FROM kontrol_audit_log
            WHERE (entity = 'kirim_perjalanan' AND entity_id = ${String(id)}) OR (entity = 'kirim_nota' AND action IN ('batal_hasil', 'isi_terima', 'izinkan_cod', 'cabut_cod') AND entity_id IN (SELECT n.id::text FROM kirim_nota n WHERE n.perjalanan_id = ${id})) ORDER BY created_at DESC LIMIT 100`)]);
    const { p } = x;
    return { id, tanggal: p.tanggal, status: p.status, plat: x.plat, jenis: x.jenis, kapasitasKg: x.kapasitasKg, kendaraanId: p.kendaraanId, driverId: p.driverId, driverNama: p.driverNama, kernet: p.kernet, dibuatNama: p.dibuatNama, berangkatPada: jam(p.berangkatPada), kembaliPada: jam(p.kembaliPada),
        ditutupPada: jam(p.ditutupPada), ditutupNama: p.ditutupNama, pengecualian: p.pengecualian, nota, srb: retur, halangan: halangan(nota, retur), riwayat };
}

/** Q189: ditutup biasa hanya bila semuanya beres; selain itu perlu penanggung jawab dan alasan, dan yang tersisa ikut tersimpan. */
export async function tutup(id: number, kecuali: { penanggungJawab: string; alasan: string } | null, a: Aktor, kini = new Date()): Promise<Tolak | { id: number }> {
    return db.transaction(async (tx) => {
        const p = await kunciJalan(tx, id);
        if (!p) return TIDAK_ADA;
        if (p.status !== "kembali") return tolak(409, "BELUM_KEMBALI", "Perjalanan ditutup sesudah kendaraan kembali. Muat ulang layar.");
        if (p.driverId === a.id) return tolak(403, "PENERIMA_SAMA", "Driver tidak boleh menutup perjalanannya sendiri.");
        await isiRincian(tx, id);
        const sisa = halangan(await notaRinci(tx, id), await srbJalan(id, tx)), pj = teks(kecuali?.penanggungJawab, 100), alasan = teks(kecuali?.alasan, 500);
        if (sisa.length && !kecuali) return tolak(409, "BELUM_BERES", `Belum bisa ditutup: ${sisa.map((h) => `${h.label.toLowerCase()} (${h.jumlah})`).join("; ")}.`);
        if (sisa.length && (pj.length < 3 || alasan.length < 15)) return tolak(400, "INPUT_SALAH", "Isi penanggung jawab dan alasan pengecualian (minimal 15 huruf).");
        await tx.update(P).set({ status: "ditutup", ditutupPada: kini, ditutupNama: a.nama, pengecualian: sisa.length ? { penanggungJawab: pj, alasan, halangan: sisa } : null }).where(eq(P.id, id));
        await tx.update(srb).set({ perjalananId: null }).where(and(eq(srb.perjalananId, id), eq(srb.status, "terbit"))); // sisanya bisa diambil perjalanan berikutnya
        await catat(tx, "kirim_perjalanan", id, sisa.length ? "tutup_pengecualian" : "tutup", a, sisa.length ? { penanggungJawab: pj, alasan, halangan: sisa } : null);
        return { id };
    });
}

export type PerjalananRingkas = { id: number; tanggal: string; status: StatusJalan; plat: string; driver: string; nota: number; nilai: number; diterima: number; sebagian: number; gagal: number; area: string[]; lewatBatas: number; srb: number; pengecualian: boolean };
/** Yang masih berjalan, lalu yang selesai 7 hari terakhir. */
export const daftarPerjalanan = (hariIni: string) => baris<PerjalananRingkas>(sql`SELECT p.id::float8 AS id, p.tanggal::text AS tanggal, p.status, k.plat, p.driver_nama AS driver, count(n.id)::int AS nota, coalesce(sum(n.nilai), 0)::float8 AS nilai,
        (count(*) FILTER (WHERE n.hasil = 'diterima'))::int AS diterima, (count(*) FILTER (WHERE n.hasil = 'sebagian'))::int AS sebagian, (count(*) FILTER (WHERE n.hasil = 'gagal'))::int AS gagal,
        coalesce(array_agg(DISTINCT n.area) FILTER (WHERE n.area <> ''), '{}') AS area, (count(*) FILTER (WHERE n.hasil = 'menunggu' AND n.batas < ${hariIni}::date))::int AS "lewatBatas",
        (SELECT count(*)::int FROM srb s WHERE s.perjalanan_id = p.id) AS srb, p.pengecualian IS NOT NULL AS pengecualian
    FROM kirim_perjalanan p JOIN kirim_kendaraan k ON k.id = p.kendaraan_id LEFT JOIN kirim_nota n ON n.perjalanan_id = p.id
    WHERE p.status IN ('disusun', 'berangkat', 'kembali') OR (p.status = 'ditutup' AND p.tanggal >= ${tambahHari(hariIni, -7)}::date)
    GROUP BY p.id, k.plat ORDER BY (p.status = 'ditutup'), p.tanggal DESC, p.id DESC LIMIT 300`);

export type PerjalananDriver = Pick<PerjalananRinci, "id" | "tanggal" | "status" | "plat" | "kernet" | "berangkatPada" | "kembaliPada" | "nota" | "srb"> & { siap: { halangan: string | null; cek: string | null } | null };
/** Perjalanan milik driver ini: yang disusun sampai besok, yang sedang di jalan, dan yang kembali tetapi belum ditutup. */
export async function perjalananDriver(userId: string, hariIni: string): Promise<PerjalananDriver[]> {
    const p = await db.select({ p: P, plat: K.plat }).from(P).innerJoin(K, eq(K.id, P.kendaraanId)).where(and(eq(P.driverId, userId), sql`(${P.status} IN ('berangkat', 'kembali') OR (${P.status} = 'disusun' AND ${P.tanggal} <= ${tambahHari(hariIni, 1)}))`)).orderBy(P.tanggal, P.id).limit(10);
    return Promise.all(p.map(async ({ p: x, plat }) => {
        await isiRincian(db, x.id);
        // Pemeriksaan kendaraan hanya berarti sebelum berangkat (Q513); null = kendaraannya belum terdaftar sebagai aset.
        const [nota, retur, siap] = await Promise.all([notaRinci(db, x.id), srbJalan(x.id), x.status === "disusun" ? kesiapanKendaraan(db, x.kendaraanId).then((m) => m.get(x.kendaraanId) ?? null) : null]);
        return { id: x.id, siap: siap && { halangan: siap.halangan, cek: siap.cek }, tanggal: x.tanggal, status: x.status, plat, kernet: x.kernet, berangkatPada: jam(x.berangkatPada), kembaliPada: jam(x.kembaliPada), nota, srb: retur };
    }));
}

type NotaDaftar = { id: number; perjalananId: number; nomor: string; toko: string; customerNo: string; divisi: string; area: string; nilai: number; tanggalFaktur: string; batas: string; driver: string; plat: string; pada: string | null };
const KOLOM_NOTA = sql`n.id::float8 AS id, n.perjalanan_id::float8 AS "perjalananId", n.nomor, n.toko, n.customer_no AS "customerNo", n.divisi, n.area, n.nilai::float8 AS nilai, n.tanggal_faktur::text AS "tanggalFaktur", n.batas::text AS batas, p.driver_nama AS driver, k.plat,
    to_char(n.kejadian_pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS pada`;
const DARI_NOTA = sql`kirim_nota n JOIN kirim_perjalanan p ON p.id = n.perjalanan_id JOIN kirim_kendaraan k ON k.id = p.kendaraan_id`;
export type TindakLanjut = NotaDaftar & { hasil: "sebagian" | "gagal"; alasan: string | null; catatan: string | null; barang: { nama: string; satuan: string; dikirim: number; diterima: number | null; alasan: string | null }[] };
/** Tugas petugas distribusi (Q183, Q184): nota yang tidak diterima utuh dan belum diurus. */
export const tindakLanjut = () => baris<TindakLanjut>(sql`SELECT ${KOLOM_NOTA}, n.hasil, n.alasan, n.catatan,
        CASE WHEN n.hasil = 'sebagian' THEN coalesce((SELECT jsonb_agg(jsonb_build_object('nama', b.nama, 'satuan', b.satuan, 'dikirim', b.dikirim::float8, 'diterima', b.diterima::float8, 'alasan', b.alasan) ORDER BY b.baris) FROM kirim_barang b WHERE b.nota_id = n.id AND b.diterima IS DISTINCT FROM b.dikirim), '[]'::jsonb) ELSE '[]'::jsonb END AS barang
    FROM ${DARI_NOTA} WHERE n.aktif AND n.hasil IN ('sebagian', 'gagal') AND n.tindak_pada IS NULL ORDER BY n.kejadian_pada LIMIT 500`);
export type NotaUang = NotaDaftar & { nota: NotaAsli; notaCatatan: string | null; codNominal: number | null; codMetode: string | null; untuk: "kasir" | "incaso" | "pantau" };
/** Uang COD yang menunggu Kasir, nota asli yang menunggu Incaso, dan nota asli yang belum kembali padahal perjalanannya selesai atau ditahan toko (Q187). */
export const notaDanUang = () => baris<NotaUang>(sql`SELECT x.* FROM (
        SELECT ${KOLOM_NOTA}, n.nota, n.nota_catatan AS "notaCatatan", n.cod_nominal::float8 AS "codNominal", n.cod_metode AS "codMetode", u.untuk FROM ${DARI_NOTA} CROSS JOIN LATERAL (VALUES
            (CASE WHEN n.cod_nominal > 0 AND n.cod_kasir_pada IS NULL THEN 'kasir' END),
            (CASE WHEN n.nota = 'kembali' AND n.hasil IN ('diterima', 'sebagian') THEN 'incaso' WHEN n.nota IN ('ditahan_toko', 'hilang') OR (n.nota = 'dibawa' AND p.status = 'ditutup') THEN 'pantau' END)) u(untuk)
        WHERE n.hasil <> 'menunggu' AND u.untuk IS NOT NULL) x ORDER BY x.pada, x.nomor LIMIT 2000`);

/** Pekerjaan yang menunggu akun ini, untuk Beranda: `jumlah` = petugas, `jalan` = nota driver yang belum diantar. */
export async function hitungTugas(a: Aktor, hariIni: string): Promise<{ jumlah: number; jalan: number }> {
    const atur = a.izin.has(IZIN_KIRIM.atur), gudang = atur || a.izin.has(IZIN_KIRIM.gudang), driver = a.izin.has(IZIN_KIRIM.driver);
    const [r] = await baris<Record<"tindak" | "kembali" | "cod" | "nota" | "jalan", number>>(sql`SELECT
        (SELECT count(*) FROM kirim_nota WHERE ${atur} AND aktif AND hasil IN ('sebagian', 'gagal') AND tindak_pada IS NULL)::int AS tindak,
        (SELECT count(*) FROM kirim_perjalanan WHERE ${gudang} AND status = 'kembali')::int AS kembali,
        (SELECT count(*) FROM kirim_nota WHERE ${a.izin.has(IZIN_COD)} AND cod_nominal > 0 AND cod_kasir_pada IS NULL)::int AS cod,
        (SELECT count(*) FROM kirim_nota WHERE ${a.izin.has(IZIN_NOTA_INCASO)} AND nota = 'kembali' AND hasil IN ('diterima', 'sebagian'))::int AS nota,
        (SELECT count(*) FROM kirim_nota n JOIN kirim_perjalanan p ON p.id = n.perjalanan_id WHERE ${driver} AND p.driver_id = ${a.id} AND n.hasil = 'menunggu' AND (p.status = 'berangkat' OR (p.status = 'disusun' AND p.tanggal <= ${hariIni}::date)))::int AS jalan`);
    return { jumlah: r.tindak + r.kembali + r.cod + r.nota, jalan: r.jalan };
}

export type KirimToko = { nomor: string; tanggalFaktur: string; nilai: number; batas: string; hasil: string; alasan: string | null; penerima: string | null; status: StatusJalan; tanggalKirim: string; pada: string | null; barang: { nama: string; satuan: string; dikirim: number; diterima: number | null; alasan: string | null }[] };
/** Untuk Sales (Q1026): faktur satu pelanggan divisi itu, 30 hari terakhir. Tanpa foto, driver, dan uang COD. */
export const kirimToko = (customerNo: string, hariIni: string) => baris<KirimToko>(sql`SELECT n.nomor, n.tanggal_faktur::text AS "tanggalFaktur", n.nilai::float8 AS nilai, n.batas::text AS batas, n.hasil, n.alasan, n.penerima, p.status, p.tanggal::text AS "tanggalKirim",
        to_char(n.kejadian_pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS pada,
        CASE WHEN n.hasil = 'sebagian' THEN coalesce((SELECT jsonb_agg(jsonb_build_object('nama', b.nama, 'satuan', b.satuan, 'dikirim', b.dikirim::float8, 'diterima', b.diterima::float8, 'alasan', b.alasan) ORDER BY b.baris) FROM kirim_barang b WHERE b.nota_id = n.id AND b.diterima IS DISTINCT FROM b.dikirim), '[]'::jsonb) ELSE '[]'::jsonb END AS barang
    FROM kirim_nota n JOIN kirim_perjalanan p ON p.id = n.perjalanan_id WHERE n.customer_no = ${customerNo} AND n.aktif AND n.tanggal_faktur >= ${tambahHari(hariIni, -30)}::date ORDER BY n.tanggal_faktur DESC, n.nomor DESC LIMIT 20`);

/** Foto bukti hanya untuk petugas pengiriman, dan untuk driver yang mencatatnya. */
export async function bolehFoto(nama: string, a: Aktor, kodeSales: readonly string[] = []): Promise<boolean> {
    if ([IZIN_KIRIM.lihat, IZIN_KIRIM.atur, IZIN_KIRIM.gudang].some((k) => a.izin.has(k))) return true;
    const [r] = await baris<{ ada: boolean }>(sql`SELECT EXISTS (SELECT 1 FROM kirim_nota n JOIN kirim_perjalanan p ON p.id = n.perjalanan_id WHERE n.foto = ${nama} AND p.driver_id = ${a.id}) OR EXISTS (SELECT 1 FROM srb_ambil WHERE foto = ${nama} AND oleh = ${a.id})
        OR EXISTS (SELECT 1 FROM srb_ambil m JOIN retur_kunjungan r ON r.id = m.retur_id WHERE m.foto = ${nama} AND r.sales_code IN (SELECT jsonb_array_elements_text(${JSON.stringify(kodeSales)}::jsonb))) AS ada`);
    return r.ada;
}
