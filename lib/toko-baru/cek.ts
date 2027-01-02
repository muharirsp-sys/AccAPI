/*
 * Tujuan: Mencari toko yang sama sebelum toko baru diterima (owner 29 Des 2026): "kamu validasi apakah tidak ada toko yang sama, jika ada, langsung berikan
 *   tokonya ke sales", "jika ada dua sales mengajukan toko yang sama, beritahu ke sales lain kalau sudah diajukan", dan KTP yang sudah dipakai toko lain.
 * Caller: app/api/form-kontrol/noo/{route,periksa/route}.ts, lib/form-kontrol/noo.ts, lib/form-kontrol/telepon-db.ts (tokoSenama), ./daftar.ts.
 * Dependensi: db (customer, toko_koordinat, toko_telepon, noo_toko), ./aturan, ./accurate (boleh null: Accurate sedang tidak terbaca).
 * Main Functions: cariTokoSama, cariAjuan, pemakaiNik, pelangganToko, pelangganDivisi, tokoSenama. Side Effects: hanya membaca; daftar nama toko disimpan di memori proses.
 * Beban (owner 29 Des 2026: tidak memberatkan server saat 105 Sales membuka bersamaan): nama ±7 ribu toko dibaca sekali lalu dipakai bersama; dibaca lagi begitu
 *   ada pelanggan baru, paling lama 15 menit. Divisi dan status aktif toko yang cocok selalu dibaca langsung lewat indeks.
 */
import { and, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { customer, nooToko, tokoKoordinat } from "@/db/schema";
import { normalHp, type StatusNoo } from "@/lib/form-kontrol/noo-aturan";
import type { Accurate } from "./accurate";
import { bandingkanToko, samaNama, SEKITAR_M, siapNama, type Banding, type HasilBanding } from "./aturan";

export type TokoSama = { kode: string; nama: string; alamat: string | null; divisi: string[]; sebab: string[]; /** Toko itu di divisi pengaju; null = belum terdaftar di divisinya. */ disini: { customerNo: string; aktif: boolean } | null };
/** Pengajuan Sales lain yang masih berjalan. Tanpa nama Sales, pemilik, dan nomor HP. */
export type AjuanSama = { kode: string; namaToko: string; divisi: string | null; tanggal: string; status: StatusNoo; milikSendiri: boolean };
export type MasukanCek = { nama: string; alamat: string; lat: number | null; lng: number | null; hp: string | null; branchId: number; salesCode: string; kecualiNoo?: string };

/** Kode toko tanpa akhiran divisinya: C-CON013-AB menjadi C-CON013. Sama dengan DASAR di bawah. */
export const kodeDasar = (no: string) => no.trim().toUpperCase().replace(/^([^-]+-[^-]+)-.+$/, "$1");
const DASAR = sql<string>`regexp_replace(upper(trim(${customer.customerNo})), '^([^-]+-[^-]+)-.+$', '\\1')`;
const MAKS = 5;

type TokoDikenal = Banding & { kode: string; ids: number[] };
const UMUR_DAFTAR_MS = 15 * 60_000;
let dikenal: { pada: number; maks: number; isi: Promise<Map<string, TokoDikenal>> } | null = null;
async function bacaSemuaToko() {
    const urut = sql`ORDER BY ${customer.suspended}, ${customer.id} DESC`;
    const rows = await db.select({ kode: DASAR, nama: sql<string>`(array_agg(${customer.name} ${urut}))[1]`, alamat: sql<string | null>`(array_agg(${customer.alamat} ${urut}))[1]`, ids: sql<string[]>`array_agg(${customer.id})` })
        .from(customer).groupBy(DASAR);
    return new Map(rows.map((r) => [r.kode, { kode: r.kode, nama: r.nama, alamat: r.alamat, lat: null, lng: null, ids: r.ids.map(Number), siap: siapNama(r.nama) }]));
}
/** Semua toko di Accurate, satu per kode dasar. Pelanggan baru selalu bernomor lebih besar, jadi satu pembacaan nomor terbesar cukup untuk tahu daftarnya sudah lama. */
async function tokoDikenal() {
    const maks = Number((await db.select({ n: sql<string | null>`max(${customer.id})` }).from(customer))[0]?.n ?? 0);
    if (!dikenal || dikenal.maks !== maks || Date.now() - dikenal.pada > UMUR_DAFTAR_MS) {
        const baru = { pada: Date.now(), maks, isi: bacaSemuaToko() };
        dikenal = baru;
        baru.isi.catch(() => { if (dikenal === baru) dikenal = null; });
    }
    return dikenal.isi;
}
/** Toko ini dan toko berkode lain yang namanya mirip. Alamat dan letaknya belum dibandingkan; `ini` null = tokonya belum ada di Accurate. */
export async function tokoSenama(kode: string): Promise<{ ini: TokoDikenal | null; lain: TokoDikenal[] }> {
    const semua = await tokoDikenal(), ini = semua.get(kodeDasar(kode)) ?? null;
    return { ini, lain: ini ? [...semua.values()].filter((c) => c.kode !== ini.kode && samaNama(ini.siap!, c.siap!) >= 0.8) : [] };
}
const NOMOR = sql`upper(btrim(${customer.customerNo}))`;
/** Semua pelanggan (tiap divisi) milik kode toko ini, terbaru dulu. Dua syarat terakhir memakai indeks customer; `ids` untuk kode berbagian empat yang tidak terjangkau indeks. */
export async function pelangganToko(kode: string[]) {
    if (!kode.length) return [];
    const daftar = await tokoDikenal(), ids = kode.flatMap((k) => daftar.get(k)?.ids ?? []);
    const rows = await db.select({ id: customer.id, customerNo: customer.customerNo, name: customer.name, alamat: customer.alamat, branchId: customer.branchId, branchName: customer.branchName, kategori: customer.categoryName, suspended: customer.suspended,
        ditahan: sql<boolean>`coalesce((${customer.creditLimitEnabled} AND ${customer.creditLimitAmount} <= 1) OR (${customer.creditAgeLimitEnabled} AND ${customer.creditAgeLimitDays} <= 1), false)` })
        .from(customer).where(or(ids.length ? inArray(customer.id, ids) : undefined, inArray(sql`regexp_replace(${NOMOR}, '-[^-]+$', '')`, kode), inArray(NOMOR, kode))).orderBy(desc(customer.id));
    return rows.filter((r) => kode.includes(kodeDasar(r.customerNo)));
}
/** Satu nomor yang dipakai lebih banyak toko dari ini adalah nomor isian (nomor kantor atau Sales), bukan tanda toko yang sama. */
const NOMOR_ISIAN = 5;

/** Kode dasar toko yang memakai nomor HP ini: konfirmasi Sales di aplikasi + hasil pencarian nomor itu di Accurate. */
export async function kodeBerHp(hp: string, diAccurate: { customerNo: string; hp: string | null }[]): Promise<Set<string>> {
    const kode = new Set((await db.execute<{ kode: string }>(sql`SELECT kode_toko AS kode FROM (SELECT DISTINCT ON (kode_toko) kode_toko, nomor FROM toko_telepon WHERE nomor IS NOT NULL
        ORDER BY kode_toko, pada DESC) t WHERE nomor = ${hp}`)).rows.map((r) => kodeDasar(r.kode)));
    for (const c of diAccurate) if (normalHp(c.hp) === hp) kode.add(kodeDasar(c.customerNo));
    return kode.size > NOMOR_ISIAN ? new Set() : kode;
}

/** Pengajuan toko baru yang masih berjalan dan tampak sama. Juga dipanggil di dalam transaksi pembuatan, supaya dua Sales yang mengirim bersamaan tetap ketahuan. */
export async function cariAjuan(d: MasukanCek, q: Pick<typeof db, "select"> = db): Promise<AjuanSama[]> {
    const berjalan = await q.select({ kode: nooToko.kode, namaToko: nooToko.namaToko, alamat: nooToko.alamat, lat: nooToko.lat, lng: nooToko.lng, noHp: nooToko.noHp, branchName: nooToko.branchName, tanggal: nooToko.tanggal, status: nooToko.status, salesCode: nooToko.salesCode }).from(nooToko).where(and(inArray(nooToko.status, ["menunggu_spv", "menunggu_tax", "disetujui"]), d.kecualiNoo ? ne(nooToko.id, d.kecualiNoo) : undefined));
    return berjalan.filter((n) => bandingkanToko(d, { nama: n.namaToko, alamat: n.alamat, lat: n.lat, lng: n.lng }, d.hp !== null && n.noHp === d.hp)).slice(0, MAKS)
        .map((n) => ({ kode: n.kode, namaToko: n.namaToko, divisi: n.branchName, tanggal: n.tanggal, status: n.status as StatusNoo, milikSendiri: n.salesCode === d.salesCode }));
}

export async function cariTokoSama(d: MasukanCek, acc: Accurate | null): Promise<{ toko: TokoSama[]; ajuan: AjuanSama[] }> {
    const jauh = SEKITAR_M / 111_000;
    const [semua, titik, berHp, ajuan] = await Promise.all([
        tokoDikenal(),
        d.lat === null || d.lng === null ? [] : db.select({ kode: tokoKoordinat.custCode, lat: tokoKoordinat.lat, lng: tokoKoordinat.lng }).from(tokoKoordinat)
            .where(sql`${tokoKoordinat.lat} BETWEEN ${d.lat - jauh} AND ${d.lat + jauh} AND ${tokoKoordinat.lng} BETWEEN ${d.lng - jauh * 1.05} AND ${d.lng + jauh * 1.05}`),
        // Accurate tidak terbaca = tanda HP dari aplikasi saja; tahap Tax dan pendaftaran memeriksa lagi.
        d.hp ? Promise.resolve(acc?.cari(d.hp.slice(-8)).catch(() => []) ?? []).then((a) => kodeBerHp(d.hp!, a)) : new Set<string>(),
        cariAjuan(d),
    ]);
    const letak = new Map(titik.map((t) => [kodeDasar(t.kode), t])), ini = { ...d, siap: siapNama(d.nama) }, cocok: { c: TokoDikenal; b: HasilBanding }[] = [];
    for (const c of semua.values()) { const t = letak.get(c.kode), b = bandingkanToko(ini, t ? { ...c, lat: t.lat, lng: t.lng } : c, berHp.has(c.kode)); if (b) cocok.push({ c, b }); }
    cocok.sort((a, z) => z.b.skor - a.b.skor || a.c.kode.localeCompare(z.c.kode)).splice(MAKS);
    const baris = await pelangganToko(cocok.map((x) => x.c.kode));
    return {
        toko: cocok.flatMap(({ c, b }) => {
            const milik = baris.filter((x) => kodeDasar(x.customerNo) === c.kode), sini = milik.filter((x) => Number(x.branchId) === d.branchId).sort((a, z) => Number(a.suspended) - Number(z.suspended))[0];
            // Pelanggannya sudah dihapus di Accurate sejak daftar dibaca.
            if (!milik.length) return [];
            return [{ kode: c.kode, nama: c.nama.replace(/\s*\{[^}]*\}/g, "").trim(), alamat: c.alamat, sebab: b.sebab, divisi: [...new Set(milik.filter((x) => !x.suspended && x.branchName).map((x) => x.branchName!))].sort(),
                disini: sini ? { customerNo: sini.customerNo.trim(), aktif: !sini.suspended } : null }];
        }),
        ajuan,
    };
}

/**
 * Toko lain yang memakai KTP ini: pelanggan Accurate + pengajuan yang belum ditolak. Hanya kode dan nama tokonya; `kodeNoo` = kode pengajuannya, bila dari sini. `dinyatakan` = pengajuan toko itu sudah
 * menyatakan pemiliknya sama, jadi pengajuan yang lebih dulu tidak perlu menyatakannya lagi. `accurate: false` = Accurate sedang tidak terbaca.
 */
export async function pemakaiNik(nik: string, acc: Accurate | null, kecualiNoo?: string): Promise<{ toko: { kode: string; nama: string; kodeNoo: string | null; dinyatakan: boolean }[]; accurate: boolean }> {
    const [ajuan, temuan] = await Promise.all([
        db.select({ kode: nooToko.kode, nama: nooToko.namaToko, customerNo: nooToko.customerNo, duplikatDengan: nooToko.duplikatDengan }).from(nooToko)
            .where(and(eq(nooToko.nik, nik), ne(nooToko.status, "ditolak"), kecualiNoo ? ne(nooToko.id, kecualiNoo) : undefined)),
        acc ? acc.cariNik(nik).catch(() => null) : null,
    ]);
    const toko = new Map<string, { nama: string; kodeNoo: string | null; dinyatakan: boolean }>((temuan ?? []).map((c) => [kodeDasar(c.customerNo), { nama: c.name.replace(/\s*\{[^}]*\}/g, "").trim(), kodeNoo: null, dinyatakan: false }]));
    for (const a of ajuan) { const k = a.customerNo ? kodeDasar(a.customerNo) : a.kode; toko.set(k, { nama: toko.get(k)?.nama ?? a.nama, kodeNoo: a.kode, dinyatakan: a.duplikatDengan !== null }); }
    return { toko: [...toko].map(([kode, t]) => ({ kode, ...t })), accurate: temuan !== null };
}

/** Kode pelanggan pada divisi ini untuk satu toko (kode dasar): yang aktif didahulukan. */
export const pelangganDivisi = async (kode: string, branchId: number) => (await pelangganToko([kodeDasar(kode)])).filter((r) => Number(r.branchId) === branchId).sort((a, z) => Number(a.suspended) - Number(z.suspended) || z.id - a.id);
