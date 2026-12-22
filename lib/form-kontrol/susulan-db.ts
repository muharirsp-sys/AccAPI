/*
 * Tujuan: Kunjungan susulan di Postgres (owner 23 Des 2026; Q975, Q978): simpan kiriman ponsel utuh, daftar untuk Sales (kirimannya sendiri) dan SPV
 *   (yang menunggu diperiksa, dibandingkan dengan yang sudah ada di server), dan putusan SPV. Disahkan = tiap langkah ditulis lewat ./tulis.ts dengan
 *   jam ponsel; langkah yang sudah ada di server tidak ditimpa. Gagal di tengah = tetap menunggu, hasil per langkah tersimpan, bisa diulang.
 * Caller: app/api/form-kontrol/susulan/route.ts, lib/pemulihan/db.ts (jumlah menunggu). Uji: ./susulan-pg.test.ts.
 * Dependensi: ./susulan (murni), ./tulis, ./stok-db, ./nota-db, ./pengganti-db, ./db. Main Functions: simpanSusulan, daftarSusulan, putuskanSusulan.
 * Side Effects: INSERT/UPDATE kunjungan_susulan; disahkan = tulisan kunjungan + kontrol_audit_log. Tidak menulis Accurate.
 */
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { aoControlDaily, jksMaster, kunjunganSusulan, salesProfile } from "@/db/schema";
import type { GalatOrder } from "@/lib/order-cabang";
import { getAoForDate, getScopeForUser, writeKontrolAudit } from "./db";
import { notaSaatKunjungan } from "./nota-db";
import type { NotaDibayar } from "./nota";
import { penggantiAktif } from "./pengganti-db";
import { tambahHari } from "./saran-stok";
import { simpanStokKunjungan } from "./stok-db";
import { langkahSudahAda, uangLangkah, type HasilLangkah, type IsianSusulan, type LangkahSusulan } from "./susulan";
import { tulisCheckin, tulisCheckout, tulisStatus, type KonteksTulis } from "./tulis";

const t = kunjunganSusulan;
type Tolak = { galat: GalatOrder };
const tolak = (status: number, kode: string, error: string): Tolak => ({ galat: { status, kode, error } });

/** Kirim ulang `id` yang sama (jawaban tidak pasti) = baris yang sama. Id yang sudah dipakai kiriman orang lain ditolak. */
export async function simpanSusulan(isi: IsianSusulan, oleh: { id: string; nama: string }): Promise<Tolak | { id: string; baru: boolean }> {
    const [toko] = await db.select({ nama: jksMaster.custName }).from(jksMaster).where(eq(jksMaster.custCode, isi.custCode)).limit(1);
    const masuk = await db.insert(t).values({ id: isi.id, salesCode: isi.salesCode, custCode: isi.custCode, custName: toko?.nama ?? isi.custCode, principle: isi.principle,
        tanggal: isi.date, langkah: isi.langkah, sebab: isi.sebab, kejadianPada: isi.kejadianPada, dibuatOleh: oleh.id, dibuatNama: oleh.nama }).onConflictDoNothing({ target: t.id }).returning({ id: t.id });
    if (masuk.length) return { id: isi.id, baru: true };
    const [lama] = await db.select({ oleh: t.dibuatOleh, sales: t.salesCode, toko: t.custCode, tanggal: t.tanggal }).from(t).where(eq(t.id, isi.id));
    return lama?.oleh === oleh.id && lama.sales === isi.salesCode && lama.toko === isi.custCode && lama.tanggal === isi.date ? { id: isi.id, baru: false }
        : tolak(409, "ID_DIPAKAI", "Kiriman ini tidak terbaca. Muat ulang layar lalu coba lagi.");
}

export type UangSusulan = { nomor: string; nominal: number; sisaSaatItu: number | null; dipostingSejak: number };
export type BarisSusulan = {
    id: string; salesCode: string; salesName: string; custCode: string; custName: string; principle: string; tanggal: string; sebab: string; status: string;
    kejadianPada: string | null; diterimaPada: string; dibuatOleh: string; dibuatNama: string; catatan: string | null; diputusNama: string | null; diputusPada: string | null; hasil: HasilLangkah[] | null;
    langkah: (LangkahSusulan & { sudahAda: boolean })[]; uang: UangSusulan[];
};
/** Yang menunggu (semua) + yang diputus 14 hari terakhir. `kode` null = semua Sales; `oleh` = hanya kiriman akun ini (layar Sales). */
export async function daftarSusulan(kode: string[] | null, hariIni: string, oleh?: string): Promise<BarisSusulan[]> {
    if (!oleh && kode?.length === 0) return [];
    const rows = await db.select().from(t).where(and(oleh ? eq(t.dibuatOleh, oleh) : kode === null ? undefined : inArray(t.salesCode, kode),
        sql`(${t.status} = 'menunggu' OR ${t.tanggal} >= ${tambahHari(hariIni, -14)}::date)`)).orderBy(sql`(${t.status} = 'menunggu') DESC`, t.tanggal, desc(t.diterimaPada)).limit(200);
    if (rows.length === 0) return [];
    const nama = new Map((await db.select({ k: salesProfile.salesCode, n: salesProfile.salesName }).from(salesProfile).where(inArray(salesProfile.salesCode, [...new Set(rows.map((r) => r.salesCode))]))).map((x) => [x.k, x.n]));
    const ao = await db.select({ salesCode: aoControlDaily.salesCode, custCode: aoControlDaily.custCode, principle: aoControlDaily.principle, date: aoControlDaily.date, status: aoControlDaily.status,
        checkinAt: aoControlDaily.checkinAt, checkoutAt: aoControlDaily.checkoutAt, stokDicatatPada: aoControlDaily.stokDicatatPada, tagihStatus: aoControlDaily.tagihStatus }).from(aoControlDaily)
        .where(and(inArray(aoControlDaily.salesCode, [...nama.keys(), ...rows.map((r) => r.salesCode)]), inArray(aoControlDaily.date, [...new Set(rows.map((r) => r.tanggal))])));
    const kunci = (x: { salesCode: string; custCode: string; principle: string }, d: string) => `${x.salesCode}|${x.custCode}|${x.principle}|${d}`;
    const aoPer = new Map(ao.map((a) => [kunci(a, a.date), a]));
    return Promise.all(rows.map(async (r) => {
        const a = aoPer.get(kunci(r, r.tanggal));
        return { id: r.id, salesCode: r.salesCode, salesName: nama.get(r.salesCode) ?? r.salesCode, custCode: r.custCode, custName: r.custName, principle: r.principle, tanggal: r.tanggal, sebab: r.sebab,
            status: r.status, kejadianPada: r.kejadianPada?.toISOString() ?? null, diterimaPada: r.diterimaPada.toISOString(), dibuatOleh: r.dibuatOleh, dibuatNama: r.dibuatNama, catatan: r.catatan, diputusNama: r.diputusNama,
            diputusPada: r.diputusPada?.toISOString() ?? null, hasil: r.hasil, langkah: r.langkah.map((l) => ({ ...l, sudahAda: langkahSudahAda(l, a) })),
            // Gagal dibaca = tanpa rincian uang di daftar; pengesahan tetap memeriksa sendiri.
            uang: r.status === "menunggu" && r.langkah.some((l) => uangLangkah(l) > 0) ? await uangSusulan(r, hariIni).catch(() => []) : [] };
    }));
}

/** Uang yang dilaporkan + yang sudah diposting di Accurate sejak hari itu (cache; tidak memanggil Accurate). */
async function uangSusulan(r: typeof t.$inferSelect, hariIni: string): Promise<UangSusulan[]> {
    const nota = r.langkah.flatMap((l) => { const x = (l.body.tagihan as { status?: string; nota?: NotaDibayar[] } | null | undefined); return x?.status === "tertagih" && Array.isArray(x.nota) ? x.nota : []; })
        .filter((n) => Number.isSafeInteger(Number(n?.fakturId)));
    if (!nota.length) return [];
    // terpotong = sisa sekarang diambil dari cache faktur, tanpa daftar Accurate.
    const { nota: saat, dipostingSejak } = await notaSaatKunjungan({ nota: [], terpotong: true }, { custCode: r.custCode, principle: r.principle, date: r.tanggal, fakturId: nota.map((n) => Number(n.fakturId)), hariIni });
    return nota.map((n) => { const s = saat.find((x) => x.id === Number(n.fakturId)); return { nomor: s?.nomor ?? String(n.nomor ?? ""), nominal: Number(n.nominal), sisaSaatItu: s?.sisa ?? null, dipostingSejak: dipostingSejak.get(Number(n.fakturId)) ?? 0 }; });
}

export type PutusanSusulan = { id: string; putusan: "disahkan" | "ditolak"; catatan: string | null; tanpaTagih?: boolean };
/**
 * SPV/SM/Admin dalam cakupan (`kode`, null = semua). Pemeriksa bukan pengirim. `tanpaTagih` = kunjungan disahkan tanpa uangnya (alasan wajib); uangnya tetap
 * tercatat di kiriman untuk ditelusuri bersama Kasir dan Incaso.
 */
export async function putuskanSusulan(p: PutusanSusulan, o: { kode: string[] | null; oleh: { id: string; nama: string }; hariIni: string; cookie: string | null }): Promise<Tolak | { id: string; status: string; hasil: HasilLangkah[] }> {
    const [r] = await db.select().from(t).where(eq(t.id, p.id));
    if (!r || (o.kode !== null && !o.kode.includes(r.salesCode))) return tolak(404, "SUSULAN_TIDAK_ADA", "Kunjungan susulan tidak ditemukan.");
    if (r.status !== "menunggu") return tolak(409, "SUDAH_DIPUTUS", "Kunjungan ini sudah diputus. Muat ulang daftar.");
    if (r.dibuatOleh === o.oleh.id) return tolak(409, "PEMERIKSA_SAMA", "Kunjungan ini kiriman Anda sendiri. Pemeriksanya harus orang lain.");
    const catatan = p.catatan?.trim() || null;
    if ((p.putusan === "ditolak" || p.tanpaTagih) && (catatan ?? "").length < 5) return tolak(400, "ALASAN_KOSONG", "Tulis alasannya (minimal 5 huruf).");
    const selesai = async (status: "disahkan" | "ditolak", hasil: HasilLangkah[]): Promise<Tolak | { id: string; status: string; hasil: HasilLangkah[] }> => {
        const kena = await db.update(t).set({ status, hasil, catatan, diputusOleh: o.oleh.id, diputusNama: o.oleh.nama, diputusPada: new Date() }).where(and(eq(t.id, r.id), eq(t.status, "menunggu"))).returning({ id: t.id });
        if (!kena.length) return tolak(409, "SUDAH_DIPUTUS", "Kunjungan ini baru saja diputus orang lain. Muat ulang daftar.");
        await writeKontrolAudit("susulan", r.id, status, o.oleh.id, o.oleh.nama, { salesCode: r.salesCode, custCode: r.custCode, principle: r.principle, tanggal: r.tanggal, hasil, catatan, tanpaTagih: Boolean(p.tanpaTagih) });
        return { id: r.id, status, hasil };
    };
    if (p.putusan === "ditolak") return selesai("ditolak", r.hasil ?? []);

    const kunci = { salesCode: r.salesCode, custCode: r.custCode, principle: r.principle, date: r.tanggal };
    const profil = await getScopeForUser(r.dibuatOleh);
    const c: KonteksTulis = { petugas: { id: r.dibuatOleh, nama: r.dibuatNama }, hariIni: o.hariIni, pemilik: false, susulan: true,
        // Saat kunjungan terjadi, bukan sekarang: pengganti sementara tidak mencatat uang (Q1113).
        menggantikan: (await penggantiAktif(r.dibuatOleh, r.tanggal)).some((g) => g.salesCode === r.salesCode),
        wajah: profil ? { acuanSales: profil.salesCode, cookie: o.cookie } : undefined };
    const hasil: HasilLangkah[] = [];
    let berhenti = false;
    for (const l of r.langkah) {
        const catat = (h: HasilLangkah["hasil"], pesan?: string) => hasil.push({ jalur: l.jalur, hasil: h, ...(pesan ? { pesan } : {}) });
        if (berhenti) { catat("gagal", "Menunggu langkah sebelumnya."); continue; }
        const ao = (await getAoForDate(r.salesCode, r.principle, r.tanggal)).find((x) => x.custCode === r.custCode);
        const body = { ...l.body, ...kunci };
        const tanpaTagih = p.tanpaTagih && uangLangkah(l) > 0;
        if (tanpaTagih) delete (body as Record<string, unknown>).tagihan;
        if (langkahSudahAda({ jalur: l.jalur, body }, ao)) { catat(tanpaTagih ? "tanpa_tagih" : "sudah_ada"); continue; }
        const h: Tolak | object = l.jalur === "checkin" ? await tulisCheckin(body, c) : l.jalur === "checkout" ? await tulisCheckout(body, c)
            : l.jalur === "ao-control" ? await tulisStatus(body, c, o.oleh) : await tulisStok(l, kunci, r.dibuatOleh, o.hariIni);
        if ("galat" in h) { catat("gagal", (h as Tolak).galat.error); berhenti = true; } else catat(tanpaTagih ? "tanpa_tagih" : "tersimpan");
    }
    if (!berhenti) return selesai("disahkan", hasil);
    await db.update(t).set({ hasil }).where(and(eq(t.id, r.id), eq(t.status, "menunggu")));
    return { id: r.id, status: "menunggu", hasil };
}

/** Stok dari ponsel; barang yang tidak ada lagi di riwayat toko dilewati supaya bukti kunjungan lain tidak ikut tertahan. */
async function tulisStok(l: LangkahSusulan, k: { salesCode: string; custCode: string; principle: string; date: string }, oleh: string, hariIni: string) {
    const isi = new Map((Array.isArray(l.body.stok) ? l.body.stok as { kode?: unknown; stok?: unknown }[] : []).flatMap((x) =>
        typeof x?.kode === "string" && typeof x.stok === "number" && Number.isInteger(x.stok) && x.stok >= 0 && x.stok <= 10_000_000 ? [[x.kode, x.stok] as const] : []));
    const simpan = (m: Map<string, number>) => simpanStokKunjungan({ ...k, isi: m, lewat: typeof l.body.lewat === "string" ? l.body.lewat : null, oleh, penulis: { pemilik: false, hariIni } });
    const h = await simpan(isi);
    return "galat" in h && h.galat.kode === "BARANG_BERUBAH" ? simpan(new Map()) : h;
}
