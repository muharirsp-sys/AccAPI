/*
 * Tujuan: Kas dan Bank, bagian yang dicatat orang (owner Q110, Q304, Q306, Q311): akun mana yang dihitung, saldo yang dikonfirmasi, saldo minimum, dan pengeluaran rutin.
 *   Uang yang tersedia hanya saldo yang dikonfirmasi. Saldo buku Accurate tampil di sebelahnya, tidak pernah menggantikannya; akun yang belum dikonfirmasi tidak dianggap nol.
 * Caller: app/api/kas, ./lihat, ./mutasi-db. Uji: ./kas-pg.test.ts. Dependensi: ./aturan, lib/gudang/db (baris, tolak), lib/pemulihan/jejak.
 * Main Functions: akunKas, muatSetelan, muatAkun, saldoAwal, simpanKonfirmasi, batalKonfirmasi, daftarRencana, simpanRencana, simpanSetelan.
 * Side Effects: tulis kas_konfirmasi, kas_rencana, app_setting('kas_setelan'), kontrol_audit_log. Tidak menulis ke Accurate.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { appSetting, kasKonfirmasi, kasRencana } from "@/db/schema";
import { db } from "@/lib/db";
import { selisihHari, tambahHari } from "@/lib/form-kontrol/saran-stok";
import { ID, id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import { SUDAH_ADA, baris, tolak, type Tolak } from "@/lib/gudang/db";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import { BATAS, IZIN_KAS, IZIN_KAS_SEMUA, JENIS_RENCANA, LABEL_AKUN, ULANG, jenisAkun, type JenisAkun, type SumberSaldo } from "./aturan";

export type Aktor = { id: string; nama: string; catat: boolean; atur: boolean };
type Sesi = { user: { id: string; name?: string | null } };
export function akunKas(session: Sesi, izin: ReadonlySet<string>): Aktor | null {
    if (!IZIN_KAS_SEMUA.some((k) => izin.has(k))) return null;
    return { id: session.user.id, nama: session.user.name ?? session.user.id, catat: izin.has(IZIN_KAS.catat), atur: izin.has(IZIN_KAS.atur) };
}
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export const jejak = (tx: Tx, entity: string, id: string, aksi: string, a: Aktor, isi: unknown) => tulisJejak(tx, `kas_${entity}`, id, aksi, a, isi);
const BERUBAH = tolak(409, "Data ini baru saja diubah orang lain. Muat ulang layar, lalu periksa lagi.");
/** Rupiah dengan sen; null = bukan angka yang bisa dipakai. */
export const uangSah = (v: unknown, min = -1e13) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= 1e13 ? Math.round(v * 100) / 100 : null);

// ---------------------------------------------------------------- setelan
const KUNCI = "kas_setelan";
export type Setelan = { /** null = belum ditetapkan. */ minimum: number | null; akun: Record<string, JenisAkun>; versi: string };
export async function muatSetelan(x: Pick<Tx, "select"> = db): Promise<Setelan> {
    const [r] = await x.select().from(appSetting).where(eq(appSetting.key, KUNCI));
    const o = r ? JSON.parse(r.value) as Partial<Setelan> : {};
    return { minimum: o.minimum ?? null, akun: o.akun ?? {}, versi: r?.updatedAt?.toISOString() ?? "" };
}
export async function simpanSetelan(b: Record<string, unknown>, a: Aktor): Promise<{ versi: string } | Tolak> {
    const minimum = b.minimum === null ? null : uangSah(b.minimum, 0), pilih = b.akun && typeof b.akun === "object" ? Object.entries(b.akun as Record<string, unknown>) : [];
    if (b.minimum !== null && minimum === null) return tolak(400, "Isi saldo minimum dengan angka rupiah.");
    if (pilih.length > 200 || pilih.some(([k, v]) => !/^[\w.-]{1,30}$/.test(k) || !Object.hasOwn(LABEL_AKUN, String(v)))) return tolak(400, "Pilihan akunnya tidak dikenal. Muat ulang layar.");
    return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${KUNCI}))`);
        const lama = await muatSetelan(tx);
        if (lama.versi !== b.versi) return BERUBAH;
        const isi = { minimum, akun: Object.fromEntries(pilih) }, pada = new Date(), nilai = { value: JSON.stringify(isi), updatedBy: a.id, updatedAt: pada };
        await tx.insert(appSetting).values({ key: KUNCI, ...nilai }).onConflictDoUpdate({ target: appSetting.key, set: nilai });
        await jejak(tx, "setelan", KUNCI, "ubah", a, { lama: { minimum: lama.minimum, akun: lama.akun }, baru: isi });
        return { versi: pada.toISOString() };
    });
}

// ---------------------------------------------------------------- akun dan saldonya
export type Konfirmasi = { id: string; akun: string; tanggal: string; saldo: number; danaKhusus: number; sumber: SumberSaldo; catatan: string; olehNama: string; pada: string };
export type AkunIni = {
    akun: string; nama: string; jenis: JenisAkun; /** Saldo buku Accurate, dan kapan dibaca. */ buku: number; bukuPada: string; konfirmasi: Konfirmasi | null; /** Konfirmasinya sudah lebih dari BATAS.konfirmasi hari. */ lama: boolean;
    /** Tercatat di Accurate sesudah saldo dikonfirmasi sampai kemarin. */ masuk: number; keluar: number; /** Saldo akhir kemarin; null = belum dikonfirmasi. */ kini: number | null;
};
const KONFIRMASI = sql`id::text AS id, akun, tanggal::text AS tanggal, saldo::float8 AS saldo, dana_khusus::float8 AS "danaKhusus", sumber, catatan, oleh_nama AS "olehNama", to_char(pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS pada`;
/**
 * Pembayaran ke pemasok menurut tanggal uangnya keluar: tanggal transfer di pengajuannya bila nomornya tercatat di sana. Bayar di muka (CBD) dibukukan bertanggal LPB-nya, bisa berminggu-minggu sesudah
 * uangnya keluar, jadi tanggal Accurate akan memotongnya sekali lagi.
 */
export const BAYAR = sql`(SELECT b.id, b.nomor, b.akun, b.pemasok, b.nilai, coalesce(t.tanggal, b.tanggal) AS tanggal FROM kas_bayar b LEFT JOIN (SELECT bayar_nomor, max(tanggal) AS tanggal FROM kas_ajuan WHERE ditransfer AND bayar_nomor <> '' GROUP BY 1) t ON t.bayar_nomor = b.nomor)`;
/** Uang yang tercatat per akun per hari: nomor pelunasan selalu diawali nomor akunnya. Giro dihitung pada tanggal ceknya. */
const gerak = (dari: string, sampai: string) => baris<{ akun: string; hari: string; masuk: number; keluar: number }>(sql`SELECT akun, hari::text AS hari, sum(masuk)::float8 AS masuk, sum(keluar)::float8 AS keluar FROM (
    SELECT split_part(nomor, '.', 1) AS akun, coalesce(cheque_date, tanggal) AS hari, cheque_amount AS masuk, 0 AS keluar FROM kasir_pelunasan WHERE metode <> 'OTHERS' AND tanggal BETWEEN ${dari}::date - 120 AND ${sampai}::date AND coalesce(cheque_date, tanggal) BETWEEN ${dari}::date AND ${sampai}::date
    UNION ALL SELECT akun, tanggal, 0, nilai FROM ${BAYAR} b WHERE tanggal BETWEEN ${dari}::date AND ${sampai}::date) x GROUP BY 1, 2`);
export async function muatAkun(hariIni: string, setelan: Setelan): Promise<AkunIni[]> {
    const [buku, konf] = await Promise.all([
        baris<{ akun: string; nama: string; saldo: number; pada: string }>(sql`SELECT akun, nama, saldo::float8 AS saldo, to_char(dibaca_pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS pada FROM kas_saldo WHERE tanggal = (SELECT max(tanggal) FROM kas_saldo) ORDER BY akun`),
        baris<Konfirmasi>(sql`SELECT DISTINCT ON (akun) ${KONFIRMASI} FROM kas_konfirmasi WHERE batal_pada IS NULL ORDER BY akun, tanggal DESC`)]);
    const per = new Map(konf.map((k) => [k.akun, k])), awal = konf.reduce((t, k) => (k.tanggal < t ? k.tanggal : t), hariIni), g = konf.length ? await gerak(awal, hariIni) : [];
    return buku.map((b): AkunIni => {
        const k = per.get(b.akun) ?? null;
        let masuk = 0, keluar = 0;
        // Saldo dikonfirmasi pada akhir hari. Yang bertanggal hari ini dikurangi catatan hari ini, karena perkiraan dimulai dari awal hari ini.
        if (k) for (const x of g) if (x.akun === b.akun) { const n = k.tanggal === hariIni ? (x.hari === hariIni ? -1 : 0) : x.hari > k.tanggal && x.hari < hariIni ? 1 : 0; masuk += n * x.masuk; keluar += n * x.keluar; }
        return { akun: b.akun, nama: b.nama, jenis: setelan.akun[b.akun] ?? jenisAkun(b.nama), buku: b.saldo, bukuPada: b.pada, konfirmasi: k, lama: k !== null && selisihHari(k.tanggal, hariIni) > BATAS.konfirmasi, masuk, keluar, kini: k ? k.saldo + masuk - keluar : null };
    });
}
/** Uang yang boleh dipakai pada awal hari ini, tanpa dana khusus. null selama masih ada akun yang dihitung tetapi belum dikonfirmasi. */
export function saldoAwal(akun: readonly AkunIni[]): { saldo: number | null; khusus: number; belum: string[]; /** Tanggal konfirmasi bank yang tertua: transfer sesudahnya mungkin belum terpotong. */ sejak: string | null; /** Dikonfirmasi pada tanggal yang berbeda-beda. */ beda: boolean } {
    const hitung = akun.filter((a) => a.jenis !== "tidak"), belum = hitung.filter((a) => a.kini === null).map((a) => a.nama), khusus = hitung.reduce((t, a) => t + (a.konfirmasi?.danaKhusus ?? 0), 0), bank = hitung.filter((a) => a.jenis === "bank"), lengkap = hitung.length > 0 && !belum.length;
    return { khusus, belum, saldo: lengkap ? hitung.reduce((t, a) => t + a.kini!, 0) - khusus : null, sejak: lengkap && bank.length ? bank.reduce((t, a) => (a.konfirmasi!.tanggal < t ? a.konfirmasi!.tanggal : t), "9999") : null, beda: lengkap && new Set(hitung.map((a) => a.konfirmasi!.tanggal)).size > 1 };
}

type IsiKonfirmasi = { id: string; akun: string; tanggal: string; saldo: number; danaKhusus: number; sumber: SumberSaldo; catatan: string; berkasId: number | null };
/** Menggantikan konfirmasi akun itu pada tanggal yang sama; yang lama tetap tersimpan sebagai dibatalkan. */
export async function tulisKonfirmasi(tx: Tx, isi: IsiKonfirmasi, a: Aktor): Promise<{ ulang: boolean } | Tolak> {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`kas_konfirmasi|${isi.akun}`}))`);
    const [ada] = await tx.select().from(kasKonfirmasi).where(eq(kasKonfirmasi.id, isi.id));
    if (ada) return ada.akun === isi.akun && ada.tanggal === isi.tanggal && ada.saldo === isi.saldo && ada.danaKhusus === isi.danaKhusus && !ada.batalPada ? { ulang: true } : SUDAH_ADA;
    const pada = new Date(), [lama] = await tx.update(kasKonfirmasi).set({ batalNama: a.nama, batalPada: pada }).where(and(eq(kasKonfirmasi.akun, isi.akun), eq(kasKonfirmasi.tanggal, isi.tanggal), isNull(kasKonfirmasi.batalPada))).returning({ id: kasKonfirmasi.id, saldo: kasKonfirmasi.saldo });
    await tx.insert(kasKonfirmasi).values({ ...isi, olehId: a.id, olehNama: a.nama, pada });
    await jejak(tx, "konfirmasi", isi.id, "simpan", a, { ...isi, menggantikan: lama ?? null });
    return { ulang: false };
}
export async function simpanKonfirmasi(b: Record<string, unknown>, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), akun = teks(b.akun, 30), hari = tanggal(b.tanggal), saldo = uangSah(b.saldo), khusus = uangSah(b.danaKhusus ?? 0, 0);
    if (!id) return tolak(400, "Isian ini tidak dikenal. Muat ulang layar.");
    if (!hari || hari > hariIni || hari < tambahHari(hariIni, -31)) return tolak(400, "Tanggalnya paling lama 31 hari lalu dan tidak melewati hari ini.");
    if (saldo === null) return tolak(400, "Isi saldonya dengan angka rupiah.");
    if (khusus === null || khusus > Math.max(saldo, 0)) return tolak(400, "Dana khusus tidak boleh melebihi saldonya.");
    const ini = (await muatAkun(hariIni, await muatSetelan())).find((x) => x.akun === akun);
    if (!ini) return tolak(404, "Akun ini tidak ada di Accurate.");
    if (ini.jenis === "tidak") return tolak(409, `${ini.nama} tidak dihitung sebagai uang yang tersedia. Ubah dulu di bagian Atur.`);
    return db.transaction((tx) => tulisKonfirmasi(tx, { id, akun, tanggal: hari, saldo, danaKhusus: khusus, sumber: ini.jenis === "tunai" ? "hitung_fisik" : "lihat_bank", catatan: teks(b.catatan, BATAS.teks), berkasId: null }, a));
}
export async function batalKonfirmasi(id: string, a: Aktor): Promise<object | Tolak> {
    return db.transaction(async (tx) => {
        const [r] = await tx.update(kasKonfirmasi).set({ batalNama: a.nama, batalPada: new Date() }).where(and(eq(kasKonfirmasi.id, id), isNull(kasKonfirmasi.batalPada))).returning({ akun: kasKonfirmasi.akun, tanggal: kasKonfirmasi.tanggal, saldo: kasKonfirmasi.saldo });
        if (!r) return tolak(409, "Konfirmasi ini sudah dibatalkan atau diganti. Muat ulang layar.");
        await jejak(tx, "konfirmasi", id, "batal", a, r);
        return {};
    });
}
export const riwayatKonfirmasi = (akun: string) => baris<Konfirmasi & { batalNama: string | null }>(sql`SELECT ${KONFIRMASI}, batal_nama AS "batalNama" FROM kas_konfirmasi WHERE akun = ${akun} ORDER BY tanggal DESC, batal_pada IS NOT NULL, pada DESC LIMIT 30`);

// ---------------------------------------------------------------- pengeluaran rutin dan penerimaan lain
export type BarisRencana = { id: string; masuk: boolean; jenis: keyof typeof JENIS_RENCANA; keterangan: string; akun: string; nominal: number; mulai: string; ulang: keyof typeof ULANG; sampai: string | null; aktif: boolean; diubahNama: string; versi: string };
export const daftarRencana = async (): Promise<BarisRencana[]> => (await db.select().from(kasRencana).orderBy(kasRencana.masuk, kasRencana.jenis, kasRencana.keterangan))
    .map((r) => ({ id: r.id, masuk: r.masuk, jenis: r.jenis as BarisRencana["jenis"], keterangan: r.keterangan, akun: r.akun, nominal: r.nominal, mulai: r.mulai, ulang: r.ulang as BarisRencana["ulang"], sampai: r.sampai, aktif: r.aktif, diubahNama: r.diubahNama, versi: r.diubahPada.toISOString() }));
export async function simpanRencana(b: Record<string, unknown>, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), jenis = teks(b.jenis, 20), ulang = teks(b.ulang, 20), nominal = uangSah(b.nominal, 0.01), mulai = tanggal(b.mulai), sampai = b.sampai ? tanggal(b.sampai) : null, keterangan = teks(b.keterangan, BATAS.teks), akun = teks(b.akun, 30), aktif = b.aktif !== false;
    if (!id || !ID.test(id) || !Object.hasOwn(JENIS_RENCANA, jenis) || !Object.hasOwn(ULANG, ulang)) return tolak(400, "Isian ini tidak dikenal. Muat ulang layar.");
    if (!keterangan) return tolak(400, "Isi keterangannya.");
    if (nominal === null) return tolak(400, "Isi nominalnya dengan angka rupiah lebih dari nol.");
    if (!mulai || sampai === "" || (sampai !== null && sampai < mulai)) return tolak(400, "Periksa tanggalnya. Tanggal akhir tidak boleh sebelum tanggal mulai.");
    if (!akun || (aktif && !(await muatAkun(hariIni, await muatSetelan())).some((x) => x.akun === akun && x.jenis !== "tidak"))) return tolak(400, "Pilih rekening atau kas yang dihitung sebagai uang yang tersedia.");
    const isi = { masuk: b.masuk === true, jenis, keterangan, akun, nominal, mulai, ulang, sampai, aktif };
    return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`kas_rencana|${id}`}))`);
        const [lama] = await tx.select().from(kasRencana).where(eq(kasRencana.id, id)), pada = new Date();
        const sama = lama && (Object.keys(isi) as (keyof typeof isi)[]).every((k) => lama[k] === isi[k]);
        if (sama) return { ulang: true };
        if (lama ? lama.diubahPada.toISOString() !== b.versi : Boolean(b.versi)) return lama ? (b.versi ? BERUBAH : SUDAH_ADA) : BERUBAH;
        if (lama) await tx.update(kasRencana).set({ ...isi, diubahNama: a.nama, diubahPada: pada }).where(eq(kasRencana.id, id));
        else await tx.insert(kasRencana).values({ id, ...isi, dibuatNama: a.nama, dibuatPada: pada, diubahNama: a.nama, diubahPada: pada });
        await jejak(tx, "rencana", id, lama ? "ubah" : "tambah", a, { lama: lama ?? null, baru: isi });
        return { ulang: false };
    });
}
