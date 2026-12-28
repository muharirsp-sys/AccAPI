/*
 * Tujuan: Yang dicatat orang di layar Manajemen (owner Q272-Q273, Q301, Q315-Q323, Q330): batas untung dan cara membagi biaya, koreksi perkiraan, anggaran beserta pemakaiannya, dan keputusan beserta hasilnya.
 *   Angka asli tidak pernah ditimpa: koreksi perkiraan disimpan di sampingnya, dan realisasi anggaran selalu dari jurnal Accurate. Menyetujui usulan sendiri boleh asal beralasan (BL-10).
 * Caller: app/api/manajemen, ./lihat, ./masuk. Uji: ./manajemen-pg.test.ts. Dependensi: ./aturan, lib/gudang/{aturan,db}, lib/pemulihan/jejak.
 * Main Functions: akunManajemen, muatSetelan, simpanSetelan, simpanKoreksi, muatAnggaran, usulAnggaran, putusAnggaran, ajukan, putusAjuan, tautkanJurnal, simpanKeputusan, tutupKeputusan, menunggu.
 * Side Effects: tulis app_setting('manajemen'), ramal_koreksi, anggaran, anggaran_ajuan, keputusan, kontrol_audit_log. Tidak menulis ke Accurate.
 */
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { anggaran, anggaranAjuan, appSetting, keputusan, labaAkun, ramalKoreksi } from "@/db/schema";
import { db } from "@/lib/db";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import { SUDAH_ADA, baris, isiSama, tolak, type Tolak } from "@/lib/gudang/db";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import { rupiah } from "@/lib/laporan-harian/ui";
import { BAGI_BAWAAN, BATAS, CARA_BAGI, CUKUP_JURNAL, HASIL, IZIN_MANAJEMEN, IZIN_MANAJEMEN_SEMUA, KELOMPOK, UKURAN, bisaDipakai, bulanMulai, hitungPos, kelebihan, kelompokAkun, nilaiUkuran, type Ajuan, type Angka, type CaraBagi, type Hasil, type IsiPos, type Kelompok, type Ukuran } from "./aturan";
import { geserBulan } from "./hitung";

type Isian = Record<string, unknown>;
export type Aktor = { id: string; nama: string; lihat: boolean; catat: boolean; setuju: boolean; atur: boolean };
type Sesi = { user: { id: string; name?: string | null } };
export function akunManajemen(session: Sesi, izin: ReadonlySet<string>): Aktor | null {
    if (!IZIN_MANAJEMEN_SEMUA.some((k) => izin.has(k))) return null;
    // Yang memutuskan dan yang mengatur batas harus melihat akibatnya, jadi keduanya ikut melihat laba.
    const setuju = izin.has(IZIN_MANAJEMEN.setuju), atur = izin.has(IZIN_MANAJEMEN.atur);
    return { id: session.user.id, nama: session.user.name ?? session.user.id, lihat: setuju || atur || izin.has(IZIN_MANAJEMEN.lihat), catat: setuju || izin.has(IZIN_MANAJEMEN.catat), setuju, atur };
}
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const BERUBAH = tolak(409, "Data ini baru saja diubah orang lain. Muat ulang layar, lalu periksa lagi."), ASING = tolak(400, "Isian ini tidak dikenal. Muat ulang layar."), SUDAH_PUTUS = tolak(409, "Usulan ini sudah diputuskan. Muat ulang layar.");
const SENDIRI = tolak(400, "Ini usulan Anda sendiri. Tulis alasan menyetujuinya.");
const uang = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= BATAS.uang ? Math.round(v * 100) / 100 : null);
export const kunci = (tx: Tx, k: string) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('manajemen'), hashtext(${k}))`);
const catat = (tx: Tx, entity: string, id: string, aksi: string, a: Aktor, isi: unknown) => tulisJejak(tx, `manajemen_${entity}`, id, aksi, a, isi);
export const daftarDivisi = async (x: Pick<Tx, "execute"> = db) => (await baris<{ d: string }>(sql`SELECT kunci AS d FROM laba_angka WHERE tingkat = 'divisi' GROUP BY 1 ORDER BY 1`, x)).map((r) => r.d);

// ---------------------------------------------------------------- batas untung dan cara membagi biaya
const KUNCI = "manajemen";
/** `batas[""]` berlaku untuk divisi yang tidak punya batas sendiri. Pecahan dari penjualan bersih. */
export type Setelan = { batas: Record<string, number>; bagi: Record<Kelompok, CaraBagi>; oleh: string; versi: string };
export async function muatSetelan(x: Pick<Tx, "select"> = db): Promise<Setelan> {
    const [r] = await x.select().from(appSetting).where(eq(appSetting.key, KUNCI)), o = (r ? JSON.parse(r.value) : {}) as Partial<Setelan>;
    return { batas: o.batas ?? {}, bagi: { ...BAGI_BAWAAN, ...o.bagi }, oleh: o.oleh ?? "", versi: r?.updatedAt.toISOString() ?? "" };
}
export async function simpanSetelan(b: Isian, a: Aktor): Promise<object | Tolak> {
    const batas = Object.entries((b.batas ?? {}) as Isian).filter(([, v]) => v !== null && v !== ""), bagi = (b.bagi ?? {}) as Isian;
    if (batas.length > 100 || batas.some(([, v]) => typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 0.9)) return tolak(400, "Isi batas untung antara 0 dan 90 persen.");
    if ((Object.keys(KELOMPOK) as Kelompok[]).some((k) => typeof bagi[k] !== "string" || !Object.hasOwn(CARA_BAGI, bagi[k]))) return ASING;
    return db.transaction(async (tx) => {
        await kunci(tx, KUNCI);
        const lama = await muatSetelan(tx), divisi = await daftarDivisi(tx), pada = new Date();
        if (lama.versi !== teks(b.versi, 40)) return BERUBAH;
        if (batas.some(([d]) => d !== "" && !divisi.includes(d))) return ASING;
        const isi = { batas: Object.fromEntries(batas), bagi: Object.fromEntries((Object.keys(KELOMPOK) as Kelompok[]).map((k) => [k, bagi[k]])), oleh: a.nama }, nilai = { value: JSON.stringify(isi), updatedBy: a.id, updatedAt: pada };
        await tx.insert(appSetting).values({ key: KUNCI, ...nilai }).onConflictDoUpdate({ target: appSetting.key, set: nilai });
        await catat(tx, "setelan", KUNCI, "ubah", a, { lama, baru: isi });
        return { versi: pada.toISOString() };
    });
}

// ---------------------------------------------------------------- koreksi perkiraan (Q330): angka aslinya tetap tersimpan
export async function simpanKoreksi(b: Isian, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), bulan = teks(b.bulan, 7), divisi = teks(b.divisi, 80).toUpperCase(), nilai = uang(b.nilai), alasan = teks(b.alasan), kini = hariIni.slice(0, 7);
    if (!id || (bulan !== kini && bulan !== geserBulan(kini, 1))) return ASING;
    if (nilai === null || !alasan) return tolak(400, "Isi perkiraan baru dan alasannya.");
    return db.transaction(async (tx) => {
        await kunci(tx, `koreksi|${id}`);
        const [lama] = await tx.select().from(ramalKoreksi).where(eq(ramalKoreksi.id, id));
        if (lama) return isiSama({ ...lama, nilai: Number(lama.nilai) }, { bulan, divisi, nilai, alasan }) ? { id } : SUDAH_ADA;
        const [r] = await baris<{ n: number }>(sql`SELECT nilai::float8 AS n FROM ramal_jual WHERE bulan = ${bulan} AND divisi = ${divisi} ORDER BY dasar DESC LIMIT 1`, tx);
        if (!r) return tolak(404, "Perkiraan untuk bulan dan divisi itu belum ada.");
        await tx.insert(ramalKoreksi).values({ id, bulan, divisi, semula: r.n, nilai, alasan, olehId: a.id, olehNama: a.nama, pada: new Date() });
        await catat(tx, "koreksi", id, "tambah", a, { bulan, divisi, semula: r.n, nilai, alasan });
        return { id };
    });
}

// ---------------------------------------------------------------- anggaran (Q315-Q323)
export type BarisPos = { id: string; tahun: number; divisi: string; akun: string; nama: string; jenis: "biaya" | "investasi"; awal: number[]; dasar: string; investasi: Investasi | null; status: "usulan" | "berlaku" | "ditolak"; usulId: string; usulNama: string; usulPada: string; putusNama: string | null; putusAlasan: string; isi: IsiPos };
export type BarisAjuan = Ajuan & { keperluan: string; dampak: string; lebih: number; jurnal: string; usulId: string; usulNama: string; usulPada: string; putusNama: string | null; putusAlasan: string };
export type Investasi = { manfaat: string; umur: number; pemeliharaan: number; pilihan: string };
const ISO = (k: ReturnType<typeof sql>) => sql`to_char(${k} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const nol = () => Array<number>(12).fill(0);
/** Realisasi biaya dari jurnal: pos untuk semua divisi menanggung divisi yang tidak punya posnya sendiri. Realisasi investasi hanya dari jurnal yang sudah ditautkan ke pemakaiannya. */
export async function muatAnggaran(tahun: number, x: Pick<Tx, "execute"> = db): Promise<{ pos: BarisPos[]; ajuan: BarisAjuan[] }> {
    const pos = await baris<Omit<BarisPos, "isi">>(sql`SELECT id::text AS id, tahun, divisi, akun, nama, jenis, awal, dasar, investasi, status, usul_id AS "usulId", usul_nama AS "usulNama", ${ISO(sql`usul_pada`)} AS "usulPada", putus_nama AS "putusNama", putus_alasan AS "putusAlasan" FROM anggaran WHERE tahun = ${tahun} ORDER BY jenis, akun, divisi, nama`, x);
    const ajuan = await baris<BarisAjuan>(sql`SELECT a.id::text AS id, a.anggaran_id::text AS "anggaranId", a.jenis, a.bulan, a.nilai::float8 AS nilai, a.ke_id::text AS "keId", a.ke_bulan AS "keBulan", a.keperluan, a.dampak, a.lebih::float8 AS lebih, a.status, a.jurnal, a.usul_id AS "usulId", a.usul_nama AS "usulNama", ${ISO(sql`a.usul_pada`)} AS "usulPada", a.putus_nama AS "putusNama", a.putus_alasan AS "putusAlasan"
        FROM anggaran_ajuan a JOIN anggaran p ON p.id = a.anggaran_id WHERE p.tahun = ${tahun} ORDER BY a.usul_pada DESC`, x);
    const biaya = await baris<{ akun: string; divisi: string; b: number; n: number }>(sql`SELECT akun, divisi, extract(month FROM tanggal)::int AS b, sum(nilai)::float8 AS n FROM laba_baris WHERE tanggal >= make_date(${tahun}::int, 1, 1) AND tanggal < make_date(${tahun}::int + 1, 1, 1) AND akun IN (SELECT akun FROM anggaran WHERE tahun = ${tahun} AND jenis = 'biaya') GROUP BY 1, 2, 3`, x);
    const taut = await baris<{ id: string; n: number }>(sql`SELECT a.id::text AS id, sum(l.nilai)::float8 AS n FROM anggaran_ajuan a JOIN anggaran p ON p.id = a.anggaran_id JOIN laba_baris l ON l.nomor = a.jurnal AND l.akun = p.akun AND (p.divisi = '' OR l.divisi = p.divisi) WHERE p.tahun = ${tahun} AND p.jenis = 'investasi' AND a.status = 'selesai' GROUP BY 1`, x);
    const nyata = (p: Omit<BarisPos, "isi">) => {
        const h = nol();
        if (p.jenis === "biaya") { const sendiri = new Set(pos.filter((y) => y.akun === p.akun && y.status === "berlaku" && y.divisi).map((y) => y.divisi)); for (const r of biaya) if (r.akun === p.akun && (p.divisi ? r.divisi === p.divisi : !sendiri.has(r.divisi))) h[r.b - 1] += r.n; }
        else for (const a of ajuan) if (a.anggaranId === p.id && a.status === "selesai") h[a.bulan - 1] += taut.find((t) => t.id === a.id)?.n ?? 0;
        return h;
    };
    return { pos: pos.map((p) => ({ ...p, isi: hitungPos(p, ajuan, nyata(p)) })), ajuan };
}
const daftarAkun = (x: Pick<Tx, "select"> = db) => x.select({ no: labaAkun.no, nama: labaAkun.nama, jenis: labaAkun.jenis }).from(labaAkun).orderBy(asc(labaAkun.no));
/** Akun yang bisa dianggarkan: biaya dan pembelian aset tetap. */
export async function akunAnggaran(x: Pick<Tx, "select"> = db): Promise<{ no: string; nama: string; kelompok: Kelompok | "aset" }[]> {
    return (await daftarAkun(x)).flatMap((a) => { const k = kelompokAkun(a.no, a.jenis); return k && ["gudang", "pemasaran", "administrasi", "bebanLain", "aset"].includes(k) ? [{ no: a.no, nama: a.nama, kelompok: k }] : []; });
}
const MAKS_POS = 60;
export async function usulAnggaran(b: Isian, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const tahun = Number(b.tahun), kini = Number(hariIni.slice(0, 4)), masuk = Array.isArray(b.pos) ? b.pos as Isian[] : [];
    if (![kini, kini + 1].includes(tahun)) return tolak(400, "Anggaran hanya untuk tahun ini atau tahun depan.");
    if (!masuk.length || masuk.length > MAKS_POS) return tolak(400, `Pilih 1 sampai ${MAKS_POS} pos anggaran.`);
    return db.transaction(async (tx) => {
        await kunci(tx, "anggaran");
        const akun = new Map((await akunAnggaran(tx)).map((x) => [x.no, x])), divisi = await daftarDivisi(tx), ada = await tx.select().from(anggaran).where(and(eq(anggaran.tahun, tahun), ne(anggaran.status, "ditolak"))), isi: (typeof anggaran.$inferInsert)[] = [], pada = new Date();
        for (const p of masuk) {
            const k = akun.get(teks(p?.akun, 40)), id = idSah(p?.id), d = teks(p?.divisi, 80).toUpperCase(), awal = Array.isArray(p?.awal) ? p.awal.map((n, m) => (m < bulanMulai(tahun) ? 0 : uang(n))) : [], dasar = teks(p?.dasar), i = (p?.investasi ?? {}) as Isian;
            if (!k || !id || (d && !divisi.includes(d))) return ASING;
            const aset = k.kelompok === "aset", nama = aset ? teks(p.nama, 160) : k.nama, sebut = `${k.nama}: `;
            if (awal.length !== 12 || awal.some((n) => n === null) || !awal.some((n) => n! > 0)) return tolak(400, `${sebut}isi nilai anggarannya untuk 12 bulan.`);
            if (!dasar) return tolak(400, `${sebut}tulis dasar perhitungannya.`);
            const investasi: Investasi | null = aset ? { manfaat: teks(i.manfaat), umur: Number(i.umur), pemeliharaan: uang(i.pemeliharaan) ?? -1, pilihan: teks(i.pilihan) } : null;
            if (investasi && (!nama || !investasi.manfaat || !investasi.pilihan || !(investasi.umur > 0 && investasi.umur <= 50) || investasi.pemeliharaan < 0)) return tolak(400, `${sebut}isi nama barang, manfaat, umur pakai, biaya perawatan setahun, dan pilihan lain seperti menyewa.`);
            const baru = { id, tahun, divisi: d, akun: k.no, nama, jenis: aset ? "investasi" as const : "biaya" as const, awal: awal as number[], dasar, investasi }, lama = ada.find((y) => y.id === id);
            if (lama) { if (isiSama(lama, baru)) continue; return SUDAH_ADA; }
            if ([...ada, ...isi].some((y) => y.akun === k.no && (y.divisi ?? "") === d && y.nama === nama)) return tolak(409, `${sebut}pos ini sudah ada di anggaran ${tahun}. Ajukan perubahan nilai pada pos itu.`);
            isi.push({ ...baru, usulId: a.id, usulNama: a.nama, usulPada: pada });
        }
        if (isi.length) await tx.insert(anggaran).values(isi);
        for (const p of isi) await catat(tx, "anggaran", p.id, "usul", a, p);
        return { jumlah: isi.length };
    });
}
export async function putusAnggaran(b: Isian, a: Aktor): Promise<object | Tolak> {
    const ids = Array.isArray(b.id) ? [...new Set(b.id.map(idSah))] : [], setuju = b.putusan === "berlaku", alasan = teks(b.alasan);
    if (!ids.length || ids.length > MAKS_POS || ids.includes("") || (!setuju && b.putusan !== "ditolak")) return ASING;
    if (!setuju && !alasan) return tolak(400, "Tulis alasan menolaknya.");
    return db.transaction(async (tx) => {
        await kunci(tx, "anggaran");
        for (const id of ids) {
            const [p] = await tx.select().from(anggaran).where(eq(anggaran.id, id));
            if (!p) return tolak(404, "Usulan anggarannya tidak ditemukan. Muat ulang layar.");
            if (p.status !== "usulan") return SUDAH_PUTUS;
            if (setuju && p.usulId === a.id && !alasan) return SENDIRI;
        }
        const isi = { status: setuju ? "berlaku" as const : "ditolak" as const, putusNama: a.nama, putusPada: new Date(), putusAlasan: alasan };
        for (const id of ids) { await tx.update(anggaran).set(isi).where(eq(anggaran.id, id)); await catat(tx, "anggaran", id, isi.status, a, isi); }
        return { jumlah: ids.length };
    });
}
/** Alasan sebuah pengajuan belum bisa dijalankan menurut anggaran saat ini. Dipakai waktu mengajukan dan waktu menyetujui, karena sisa anggaran bisa berubah di antaranya. */
function periksaAjuan(x: Pick<BarisAjuan, "jenis" | "anggaranId" | "bulan" | "nilai" | "keId" | "dampak">, pos: readonly BarisPos[]): { lebih: number } | Tolak {
    const dari = pos.find((p) => p.id === x.anggaranId), ke = x.keId ? pos.find((p) => p.id === x.keId) : null;
    if (dari?.status !== "berlaku" || (x.jenis === "pindah" && ke?.status !== "berlaku")) return tolak(409, "Pos anggarannya belum disetujui atau sudah tidak berlaku.");
    if (x.jenis === "pindah" || (x.jenis === "revisi" && x.nilai < 0)) { const sisa = Math.min(dari.isi.kini[x.bulan - 1], bisaDipakai(dari.isi, x.bulan)); if (Math.abs(x.nilai) > sisa) return tolak(400, `Sisa yang bisa ${x.jenis === "pindah" ? "dipindahkan" : "dikurangi"} dari bulan itu ${rupiah(Math.max(0, sisa))}.`); }
    const lebih = x.jenis === "pakai" ? kelebihan(dari.isi, x.bulan, x.nilai) : 0;
    return lebih > 0 && !x.dampak ? tolak(400, `Pengeluaran ini melebihi anggaran ${rupiah(lebih)}. Tulis dampaknya kalau tidak dikeluarkan.`) : { lebih };
}
const tahunPos = async (id: string, tx: Tx) => (await tx.select({ t: anggaran.tahun }).from(anggaran).where(eq(anggaran.id, id)))[0]?.t;
export async function ajukan(b: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), anggaranId = idSah(b.anggaranId), jenis = b.jenis as Ajuan["jenis"], bulan = Number(b.bulan), pindah = jenis === "pindah", keId = pindah ? idSah(b.keId) : null, keBulan = pindah ? Number(b.keBulan) : null, keperluan = teks(b.keperluan), dampak = teks(b.dampak);
    const kurang = jenis === "revisi" && typeof b.nilai === "number" && b.nilai < 0, n = uang(kurang ? -(b.nilai as number) : b.nilai), sahBulan = (x: number | null) => Number.isInteger(x) && x! >= 1 && x! <= 12;
    if (!id || !anggaranId || !["pakai", "revisi", "pindah"].includes(jenis) || !sahBulan(bulan) || (pindah && (!keId || !sahBulan(keBulan)))) return ASING;
    if (!n || !keperluan) return tolak(400, "Isi nilai dan keperluannya.");
    if (pindah && keId === anggaranId && keBulan === bulan) return tolak(400, "Pilih pos atau bulan tujuan yang berbeda.");
    const isi = { anggaranId, jenis, bulan, nilai: kurang ? -n : n, keId, keBulan, keperluan, dampak };
    return db.transaction(async (tx) => {
        await kunci(tx, "anggaran");
        const [lama] = await tx.select().from(anggaranAjuan).where(eq(anggaranAjuan.id, id));
        if (lama) return isiSama({ ...lama, nilai: Number(lama.nilai) }, isi) ? { id, lebih: Number(lama.lebih) } : SUDAH_ADA;
        const tahun = await tahunPos(anggaranId, tx);
        if (!tahun) return tolak(404, "Pos anggarannya tidak ditemukan. Muat ulang layar.");
        if (Math.min(bulan, keBulan ?? bulan) <= bulanMulai(tahun)) return tolak(400, `Anggaran ${tahun} dihitung sejak September.`);
        const h = periksaAjuan(isi, (await muatAnggaran(tahun, tx)).pos);
        if ("galat" in h) return h;
        await tx.insert(anggaranAjuan).values({ id, ...isi, lebih: h.lebih, usulId: a.id, usulNama: a.nama, usulPada: new Date() });
        await catat(tx, "ajuan", id, "usul", a, { ...isi, lebih: h.lebih });
        return { id, lebih: h.lebih };
    });
}
export async function putusAjuan(b: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), putusan = b.putusan, alasan = teks(b.alasan);
    if (!id || (putusan !== "disetujui" && putusan !== "ditolak" && putusan !== "batal")) return ASING;
    if (putusan !== "disetujui" && !alasan) return tolak(400, putusan === "batal" ? "Tulis alasan membatalkannya." : "Tulis alasan menolaknya.");
    return db.transaction(async (tx) => {
        await kunci(tx, "anggaran");
        const [x] = await tx.select().from(anggaranAjuan).where(eq(anggaranAjuan.id, id));
        if (!x) return tolak(404, "Pengajuannya tidak ditemukan. Muat ulang layar.");
        // Pengusul boleh menarik usulannya sendiri; pemakaian yang sudah disetujui tetapi tidak jadi dikeluarkan bisa dilepas oleh yang menyetujui.
        if (putusan === "batal" ? !(x.status === "diajukan" && (x.usulId === a.id || a.setuju)) && !(x.status === "disetujui" && x.jenis === "pakai" && a.setuju) : x.status !== "diajukan") return SUDAH_PUTUS;
        if (putusan !== "batal" && !a.setuju) return tolak(403, "Pengajuan ini diputuskan oleh yang berwenang menyetujui anggaran.");
        if (putusan === "disetujui" && x.usulId === a.id && !alasan) return SENDIRI;
        let lebih = Number(x.lebih);
        if (putusan === "disetujui") {
            const h = periksaAjuan({ ...x, nilai: Number(x.nilai) }, (await muatAnggaran((await tahunPos(x.anggaranId, tx))!, tx)).pos);
            if ("galat" in h) return h;
            // Yang disetujui adalah kelebihan yang tampil di layarnya; bila sisanya berubah sejak itu, angkanya harus dilihat lagi.
            if (!(Math.abs(h.lebih - Number(b.lebih ?? 0)) < 1)) return tolak(409, `Sisa anggarannya berubah. Pengeluaran ini sekarang ${h.lebih ? `melebihi anggaran ${rupiah(h.lebih)}` : "masih di dalam anggaran"}. Muat ulang layar, lalu putuskan lagi.`);
            lebih = h.lebih;
        }
        const isi = { status: putusan as "disetujui" | "ditolak" | "batal", lebih, putusNama: a.nama, putusPada: new Date(), putusAlasan: alasan };
        await tx.update(anggaranAjuan).set(isi).where(eq(anggaranAjuan.id, id));
        await catat(tx, "ajuan", id, putusan, a, { ...isi, dariStatus: x.status });
        return { id };
    });
}
/** Jurnal yang bisa jadi pembayaran pemakaian itu: akunnya sama, tidak lebih dari 45 hari sebelum diajukan; nilai yang sama lebih dulu. Yang dihitung hanya baris yang ditanggung posnya (aturan yang sama dengan `muatAnggaran`), dan `sisa` = yang belum dipakai pengajuan lain di pos yang sama. Jurnal investasi hanya untuk satu pengajuan, karena nilainya langsung menjadi pemakaian posnya. */
export type CalonJurnal = { nomor: string; tanggal: string; nilai: number; sisa: number; ket: string; sama: boolean };
export async function calonJurnal(id: string, x: Pick<Tx, "execute"> = db): Promise<CalonJurnal[]> {
    return idSah(id) ? baris(sql`SELECT l.nomor, min(l.tanggal)::text AS tanggal, sum(l.nilai)::float8 AS nilai, (sum(l.nilai) - s.n)::float8 AS sisa, max(l.ket) AS ket, abs(sum(l.nilai) - s.n - max(a.nilai)) < 1 AS sama FROM anggaran_ajuan a JOIN anggaran p ON p.id = a.anggaran_id JOIN laba_baris l ON l.akun = p.akun AND l.tanggal >= (a.usul_pada AT TIME ZONE 'Asia/Makassar')::date - 45
            AND CASE WHEN p.divisi <> '' THEN l.divisi = p.divisi WHEN p.jenis = 'investasi' THEN true ELSE NOT EXISTS (SELECT 1 FROM anggaran y WHERE y.tahun = p.tahun AND y.akun = p.akun AND y.status = 'berlaku' AND y.divisi = l.divisi) END
        CROSS JOIN LATERAL (SELECT count(*) AS dipakai, coalesce(sum(z.nilai), 0) AS n FROM anggaran_ajuan z JOIN anggaran y ON y.id = z.anggaran_id WHERE z.jurnal = l.nomor AND y.akun = p.akun AND (y.divisi = p.divisi OR (p.jenis = 'investasi' AND '' IN (y.divisi, p.divisi)))) s
        WHERE a.id = ${id}::uuid GROUP BY l.nomor, p.jenis, s.dipakai, s.n HAVING sum(l.nilai) - s.n >= 1 AND (p.jenis <> 'investasi' OR s.dipakai = 0) ORDER BY 6 DESC, 2 DESC LIMIT 100`, x) : [];
}
export async function tautkanJurnal(b: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), jurnal = teks(b.jurnal, 80), alasan = teks(b.alasan);
    if (!id || !jurnal) return ASING;
    return db.transaction(async (tx) => {
        await kunci(tx, "anggaran");
        const [x] = await tx.select().from(anggaranAjuan).where(eq(anggaranAjuan.id, id));
        if (x?.status === "selesai" && x.jurnal === jurnal) return { id };
        if (x?.status !== "disetujui" || x.jenis !== "pakai") return tolak(409, "Hanya pemakaian yang sudah disetujui dan belum tercatat yang bisa dipasangkan dengan jurnal.");
        const j = (await calonJurnal(id, tx)).find((y) => y.nomor === jurnal), kecil = j && j.sisa < x.nilai * CUKUP_JURNAL;
        if (!j) return tolak(400, "Jurnal itu tidak ada di akun pos ini, atau sudah dipasangkan ke pemakaian lain.");
        if (kecil && !a.setuju) return tolak(403, `Jurnal ini hanya menutup ${rupiah(j.sisa)} dari ${rupiah(x.nilai)} yang disetujui. Yang berwenang menyetujui bisa memasangkannya dengan alasan.`);
        if (kecil && !alasan) return tolak(400, "Tulis alasan jurnalnya jauh lebih kecil dari yang disetujui.");
        const isi = { status: "selesai" as const, jurnal };
        await tx.update(anggaranAjuan).set(isi).where(eq(anggaranAjuan.id, id));
        await catat(tx, "ajuan", id, "selesai", a, { ...isi, sisaJurnal: j.sisa, alasan });
        return { id };
    });
}

// ---------------------------------------------------------------- keputusan (Q272, Q273)
export type BarisKeputusan = { id: string; masalah: string; divisi: string; ukuran: Ukuran; saat: { nilai: number | null; sampai: string | null }; saran: string; putusan: string; alasan: string; pic: string; target: number | null; evaluasi: string; status: Hasil; hasil: { nilai: number | null; sampai: string | null } | null; catatan: string; dibuatNama: string; dibuatPada: string; tutupNama: string | null };
/** Angka 28 hari terakhir seluruh perusahaan atau satu divisi, yaitu angka yang juga tampil di Ringkasan. */
export async function angkaKini(divisi: string, x: Pick<Tx, "execute"> = db): Promise<{ angka?: Angka; sampai: string | null }> {
    const [r] = await baris<Angka & { sampai: string }>(sql`SELECT bruto::float8 AS bruto, dpp::float8 AS dpp, pokok::float8 AS pokok, retur::float8 AS retur, retur_pokok::float8 AS "returPokok", faktur, sampai::text AS sampai FROM laba_angka WHERE periode = '28' AND tingkat = ${divisi ? "divisi" : "total"} AND kunci = ${divisi}`, x);
    return { angka: r, sampai: r?.sampai ?? null };
}
export async function simpanKeputusan(b: Isian, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), ukuran = teks(b.ukuran, 20) as Ukuran, divisi = teks(b.divisi, 80).toUpperCase(), evaluasi = tanggal(b.evaluasi), target = b.target === null || b.target === undefined ? null : b.target;
    const isi = { masalah: teks(b.masalah), divisi, ukuran, saran: teks(b.saran), putusan: teks(b.putusan), alasan: teks(b.alasan), pic: teks(b.pic, 80), evaluasi };
    if (!id || !Object.hasOwn(UKURAN, ukuran)) return ASING;
    if (!isi.masalah || !isi.putusan || !isi.alasan || !isi.pic) return tolak(400, "Isi masalah, keputusan, alasan, dan penanggung jawabnya.");
    if (!evaluasi || evaluasi <= hariIni || evaluasi > tambahHari(hariIni, 366)) return tolak(400, "Tanggal evaluasi harus sesudah hari ini, paling lama setahun.");
    if (target !== null && (typeof target !== "number" || !Number.isFinite(target) || Math.abs(target) > BATAS.uang || (UKURAN[ukuran].satuan === "persen" && Math.abs(target) > 1))) return tolak(400, "Targetnya belum benar.");
    return db.transaction(async (tx) => {
        await kunci(tx, `keputusan|${id}`);
        const [lama] = await tx.select().from(keputusan).where(eq(keputusan.id, id));
        if (lama) return isiSama(lama, isi) ? { id } : SUDAH_ADA;
        if (divisi && !(await daftarDivisi(tx)).includes(divisi)) return ASING;
        const k = await angkaKini(divisi, tx), saat = { nilai: nilaiUkuran(ukuran, k.angka), sampai: k.sampai };
        await tx.insert(keputusan).values({ id, ...isi, target, saat, dibuatId: a.id, dibuatNama: a.nama, dibuatPada: new Date() });
        await catat(tx, "keputusan", id, "tambah", a, { ...isi, target, saat });
        return { id };
    });
}
export async function tutupKeputusan(b: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), status = teks(b.status, 20) as Hasil, catatan = teks(b.catatan);
    if (!id || status === "berjalan" || !Object.hasOwn(HASIL, status)) return ASING;
    if (!catatan) return tolak(400, "Tulis apa yang terjadi dan pelajarannya.");
    return db.transaction(async (tx) => {
        const [k] = await tx.select().from(keputusan).where(eq(keputusan.id, id)).for("update");
        if (!k) return tolak(404, "Keputusannya tidak ditemukan. Muat ulang layar.");
        if (k.status !== "berjalan") return tolak(409, "Keputusan ini sudah dievaluasi. Muat ulang layar.");
        const n = await angkaKini(k.divisi, tx), isi = { status, catatan, hasil: { nilai: nilaiUkuran(k.ukuran as Ukuran, n.angka), sampai: n.sampai }, tutupNama: a.nama, tutupPada: new Date() };
        await tx.update(keputusan).set(isi).where(eq(keputusan.id, id));
        await catat(tx, "keputusan", id, status, a, isi);
        return { id };
    });
}
export const daftarKeputusan = () => baris<BarisKeputusan>(sql`SELECT id::text AS id, masalah, divisi, ukuran, saat, saran, putusan, alasan, pic, target::float8 AS target, evaluasi::text AS evaluasi, status, hasil, catatan, dibuat_nama AS "dibuatNama", ${ISO(sql`dibuat_pada`)} AS "dibuatPada", tutup_nama AS "tutupNama" FROM keputusan ORDER BY status <> 'berjalan', evaluasi, dibuat_pada DESC LIMIT 300`);

/** Yang menunggu orang yang memutuskan: usulan anggaran, pengajuan pemakaian, dan keputusan yang sudah waktunya dievaluasi. */
export async function menunggu(hariIni: string): Promise<{ anggaran: number; ajuan: number; evaluasi: number }> {
    const [r] = await baris<{ anggaran: number; ajuan: number; evaluasi: number }>(sql`SELECT (SELECT count(*) FROM anggaran WHERE status = 'usulan')::int AS anggaran, (SELECT count(*) FROM anggaran_ajuan WHERE status = 'diajukan')::int AS ajuan, (SELECT count(*) FROM keputusan WHERE status = 'berjalan' AND evaluasi <= ${hariIni}::date)::int AS evaluasi`);
    return r;
}
