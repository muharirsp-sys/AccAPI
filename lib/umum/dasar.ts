/*
 * Tujuan: Yang dipakai bersama semua bagian Urusan Umum: akun dan izinnya, kunci tulis, nomor urut, catatan kejadian, foto dan nota, dan setelan.
 * Caller: lib/umum/{beli,aset,kendaraan,lihat,saya}, app/api/umum. Dependensi: ./aturan, lib/hr/{dasar,orang}, lib/form-kontrol/uploads (olahFoto). Main Functions: akunUmum, kunci, catat, nomorBaru, siapkanBerkas, simpanBerkas, muatSetelan, simpanSetelan.
 * Side Effects: tulis umum_jejak, umum_berkas, app_setting kunci "umum".
 */
import { eq, sql } from "drizzle-orm";
import { appSetting, umumBerkas, umumJejak } from "@/db/schema";
import { db } from "@/lib/db";
import { fotoTerbaca, olahFoto } from "@/lib/form-kontrol/uploads";
import { teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { baris, karyawanAkun, masihBekerja, tolak, type Isian, type Karyawan, type Tolak } from "@/lib/hr/dasar";
import { MAKS_BERKAS, tipeBerkas, type BerkasMasuk } from "@/lib/hr/orang";
import { IZIN_UMUM, SETELAN_AWAL, uraiSetelan, type HakUmum, type Setelan } from "./aturan";

export type AktorUmum = { id: string; nama: string; hak: HakUmum; karyawan: Karyawan | null };
export const hakUmum = (izin: ReadonlySet<string>): HakUmum => ({ kelola: izin.has(IZIN_UMUM.kelola), setuju: izin.has(IZIN_UMUM.setuju), atas: izin.has(IZIN_UMUM.setujuAtas), bayar: izin.has(IZIN_UMUM.bayar), atur: izin.has(IZIN_UMUM.atur) });
export const akunUmum = async (session: { user: { id: string; name?: string | null } }, izin: ReadonlySet<string>): Promise<AktorUmum> => ({ id: session.user.id, nama: session.user.name ?? session.user.id, hak: hakUmum(izin), karyawan: await karyawanAkun(session.user.id) });
export const HANYA_PETUGAS = tolak(403, "Tindakan ini hanya untuk petugas umum.");

/** Satu antrean untuk semua tulisan: sisa barang, nomor urut, dan jumlah pembelian serupa dibaca lalu ditulis tanpa disela. */
export const kunci = (tx: Tx) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('umum'))`);
export const catat = (tx: Tx, refId: string, ket: string, a: { id: string; nama: string }, isi: unknown = null) => tx.insert(umumJejak).values({ id: crypto.randomUUID(), refId, ket, isi, olehId: a.id, olehNama: a.nama, pada: new Date() });
const AWALAN = { umum_minta: "PB", umum_beli: "BL", umum_rusak: "RK" } as const;
export async function nomorBaru(tx: Tx, tabel: keyof typeof AWALAN, hariIni: string): Promise<string> {
    const awal = `${AWALAN[tabel]}-${hariIni.slice(0, 4)}-`, [{ n }] = await baris<{ n: number }>(sql`SELECT coalesce(max(substr(nomor, 9)::int), 0) + 1 AS n FROM ${sql.identifier(tabel)} WHERE nomor LIKE ${`${awal}%`}`, tx);
    return awal + String(n).padStart(3, "0"); // lpad di Postgres memotong angka yang lebih panjang
}
/** null = bukan karyawan terdaftar atau sudah tidak bekerja. */
export async function karyawanAktif(tx: Pick<Tx, "execute">, id: string, hariIni: string): Promise<{ id: string; nama: string; userId: string | null; bagian: string } | null> {
    const r = await baris<{ id: string; nama: string; userId: string | null; bagian: string }>(sql`SELECT k.id, k.nama, k.user_id AS "userId", coalesce((SELECT b.nama FROM hr.tugas t JOIN hr.jabatan j ON j.id = t.jabatan_id JOIN hr.bagian b ON b.id = j.bagian_id WHERE t.karyawan_id = k.id AND t.jenis = 'utama' AND t.batal_alasan = '' AND t.mulai <= ${hariIni}::date AND (t.selesai IS NULL OR t.selesai >= ${hariIni}::date) ORDER BY t.mulai DESC LIMIT 1), '') AS bagian
        FROM hr.karyawan k WHERE k.id = ${id}::uuid AND k.digabung_ke IS NULL AND ${masihBekerja(sql`k.id`, hariIni)}`, tx);
    return r[0] ?? null;
}

export type BerkasSiap = { nama: string; tipe: string; isi: Buffer };
/** Foto dikecilkan sebelum masuk transaksi, supaya antrean tulisnya tidak menunggu pengolahan gambar. */
export async function siapkanBerkas(f: BerkasMasuk | null): Promise<BerkasSiap | null | Tolak> {
    if (!f) return null;
    const tipe = tipeBerkas(f.isi);
    if (!tipe) return tolak(400, "Berkas harus foto (JPG atau PNG) atau PDF.");
    if (f.isi.length > MAKS_BERKAS) return tolak(413, "Berkas paling besar 8 MB.");
    const nama = teks(f.nama, 160) || "berkas";
    if (tipe === "application/pdf") return { nama, tipe, isi: f.isi };
    const isi = await olahFoto(f.isi, undefined, 1600, 70).catch(async (e) => { if (await fotoTerbaca(f.isi)) throw e; return null; });
    return isi ? { nama: nama.replace(/\.[a-z0-9]+$/i, "") + ".jpg", tipe: "image/jpeg", isi } : tolak(400, "Fotonya tidak terbaca. Ambil ulang, lalu coba lagi.");
}
export async function simpanBerkas(tx: Tx, f: BerkasSiap | null, a: AktorUmum): Promise<string | null> {
    if (!f) return null;
    const id = crypto.randomUUID();
    await tx.insert(umumBerkas).values({ id, nama: f.nama, tipe: f.tipe, ukuran: f.isi.length, isi: f.isi, olehId: a.id, olehNama: a.nama, pada: new Date() });
    return id;
}

const KUNCI_SETELAN = "umum";
export type SetelanTersimpan = Setelan & { olehNama: string; versi: string };
export async function muatSetelan(x: Pick<Tx, "select"> = db): Promise<SetelanTersimpan> {
    const [r] = await x.select().from(appSetting).where(eq(appSetting.key, KUNCI_SETELAN)), o = (r ? JSON.parse(r.value) : {}) as Partial<SetelanTersimpan>;
    return { ...SETELAN_AWAL, ...o, olehNama: o.olehNama ?? "", versi: r?.updatedAt.toISOString() ?? "" };
}
export async function simpanSetelan(v: Isian, a: AktorUmum): Promise<object | Tolak> {
    const isi = uraiSetelan(v);
    if (typeof isi === "string") return tolak(400, isi);
    return db.transaction(async (tx) => {
        await kunci(tx);
        if ((await muatSetelan(tx)).versi !== (typeof v.versi === "string" ? v.versi : "")) return tolak(409, "Aturannya baru saja diubah orang lain. Muat ulang layar.");
        const pada = new Date(), value = JSON.stringify({ ...isi, olehNama: a.nama });
        await tx.insert(appSetting).values({ key: KUNCI_SETELAN, value, updatedAt: pada }).onConflictDoUpdate({ target: appSetting.key, set: { value, updatedAt: pada } });
        return { versi: pada.toISOString() };
    });
}
