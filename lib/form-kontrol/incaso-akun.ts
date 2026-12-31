/*
 * Tujuan: Akun Incaso (owner 30 Des 2026: "hanya muncul hasil tagihan salesnya saja, jangan semua"). Akun yang dikaitkan ke satu nama Incaso hanya membaca dan
 *   mengubah nota yang dipegang Incaso itu; ditegakkan di server. Tanpa kaitan, atau pemegang users.manage (pengatur kaitan) = tidak dibatasi.
 * Caller: app/api/form-kontrol/tagihan/{route,form/route,incaso/route,kasir/route}.ts. Uji: ./incaso-akun-pg.test.ts.
 * Dependensi: ./incaso (pencariIncaso), ./constants (notaRebutanMenunggu), db/schema (incasoBagian, formTagihan, user, grup), lib/rbac, lib/pemulihan/jejak.
 * Main Functions: batasIncaso, saringForm, bolehNota, bolehForm, muatAkunIncaso, simpanAkunIncaso.
 * Side Effects: SELECT; simpanAkunIncaso menulis incaso_bagian (jenis akun) + kontrol_audit_log. Tidak menulis ke Accurate.
 */
import { and, eq, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { formTagihan, formTagihanNota, groupPermission, incasoBagian, user, userGroup } from "@/db/schema";
import { db } from "@/lib/db";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import { IZIN_TAGIHAN_KUNJUNGAN, permissionMapForUser } from "@/lib/rbac";
import { notaRebutanMenunggu } from "./constants";
import { pencariIncaso, type AkunIncaso } from "./incaso";
import type { FormTagihanSales } from "./nota-db";

const PENGATUR = "users.manage";
export type Batas = { incaso: string; /** Kode sales yang dipegang. */ sales: string[]; /** Memegang toko khusus, jadi notanya bisa ditambah ke form sales lain. */ tokoKhusus: boolean; /** Nota (atau salesnya saja, custCode null) dipegang Incaso akun ini. */ milik: (custCode: string | null, salesCode: string) => boolean };

/** null = akun ini tidak dibatasi. Galat baca sengaja dilempar: layar gagal dimuat, bukan terbuka semuanya. */
export async function batasIncaso(userId: string, perms: ReadonlySet<string> | null | undefined): Promise<Batas | null> {
    if (perms?.has(PENGATUR)) return null;
    const [akun] = await db.select({ incaso: incasoBagian.incaso }).from(incasoBagian).where(and(eq(incasoBagian.jenis, "akun"), eq(incasoBagian.kode, userId)));
    const incaso = akun?.incaso;
    if (!incaso) return null;
    // Semua bagian dibaca, bukan hanya miliknya: toko khusus Incaso lain menang atas sales yang dipegang akun ini.
    const bagian = await db.select({ jenis: incasoBagian.jenis, kode: incasoBagian.kode, incaso: incasoBagian.incaso }).from(incasoBagian).where(and(ne(incasoBagian.jenis, "akun"), isNotNull(incasoBagian.incaso)));
    const cari = pencariIncaso(bagian);
    const punya = bagian.filter((b) => b.incaso === incaso);
    return { incaso, sales: punya.filter((b) => b.jenis === "sales").map((b) => b.kode), tokoKhusus: punya.some((b) => b.jenis === "toko"), milik: (custCode, salesCode) => cari(custCode, salesCode) === incaso };
}

/**
 * Form milik akun ini: notanya saja, plus form salesnya yang kosong. Rebutan dihitung dari SEMUA form dulu (nota yang sudah dibawa sales Incaso lain bukan
 * rebutan lagi), lalu hanya pengklaim yang dipegang akun ini yang bisa dipilih.
 */
export function saringForm(form: readonly FormTagihanSales[], b: Batas) {
    const toko = new Map(form.flatMap((f) => f.nota.map((n) => [n.fakturId, n.custCode] as const)));
    return {
        // Nama form lain saja, tanpa notanya: tujuan "Tambah nota" untuk toko khusus.
        tujuanLain: b.tokoKhusus ? form.map(({ formId, salesCode, salesName }) => ({ formId, salesCode, salesName })) : [],
        form: form.map((f) => ({ ...f, nota: f.nota.filter((n) => b.milik(n.custCode, f.salesCode)) })).filter((f) => f.nota.length > 0 || b.milik(null, f.salesCode)),
        rebutan: notaRebutanMenunggu(form).map((r) => ({ ...r, pengklaim: r.pengklaim.filter((p) => b.milik(toko.get(r.fakturId) ?? null, p.salesCode)) })).filter((r) => r.pengklaim.length > 0),
    };
}

/** Semua nota yang disebut ada di form itu dan dipegang akun ini. */
export async function bolehNota(b: Batas, formId: number, fakturIds: readonly number[]): Promise<boolean> {
    const rows = await db.select({ custCode: formTagihanNota.custCode, salesCode: formTagihan.salesCode }).from(formTagihanNota).innerJoin(formTagihan, eq(formTagihan.id, formTagihanNota.formId))
        .where(and(eq(formTagihanNota.formId, formId), inArray(formTagihanNota.fakturId, [...fakturIds])));
    return rows.length === new Set(fakturIds).size && rows.every((r) => b.milik(r.custCode, r.salesCode));
}

/** Semua form yang disebut tampil di layar akun ini (salesnya, atau memuat notanya). */
export async function bolehForm(b: Batas, formIds: readonly number[]): Promise<boolean> {
    const rows = await db.select({ id: formTagihan.id, salesCode: formTagihan.salesCode, custCode: formTagihanNota.custCode }).from(formTagihan)
        .leftJoin(formTagihanNota, eq(formTagihanNota.formId, formTagihan.id)).where(inArray(formTagihan.id, [...formIds]));
    const boleh = new Set(rows.filter((r) => b.milik(null, r.salesCode) || (r.custCode !== null && b.milik(r.custCode, r.salesCode))).map((r) => r.id));
    return formIds.every((id) => boleh.has(id));
}

/** Akun aktif yang bisa membuka Tagihan Kunjungan (grup, atau peran lama bila belum punya grup) dan bukan pengatur; ditambah yang sudah dikaitkan. */
export async function muatAkunIncaso(): Promise<AkunIncaso[]> {
    const rows = await db.select({ id: user.id, nama: user.name, email: user.email, role: user.role, permissions: user.permissions, incaso: incasoBagian.incaso,
        grup: sql<number>`count(${userGroup.groupId})::int`, kunci: sql<string[]>`coalesce(array_agg(${groupPermission.permissionKey}) FILTER (WHERE ${groupPermission.permissionKey} IS NOT NULL), '{}')` })
        .from(user).leftJoin(userGroup, eq(userGroup.userId, user.id))
        .leftJoin(groupPermission, and(eq(groupPermission.groupId, userGroup.groupId), inArray(groupPermission.permissionKey, [...IZIN_TAGIHAN_KUNJUNGAN, PENGATUR])))
        .leftJoin(incasoBagian, and(eq(incasoBagian.jenis, "akun"), eq(incasoBagian.kode, user.id)))
        // Blokir yang sudah lewat waktunya = aktif. Akun nonaktif yang masih dikaitkan tetap tampil supaya kaitannya bisa dilepas.
        .where(or(sql`${user.banned} IS NOT TRUE`, sql`${user.banExpires} <= now()`, isNotNull(incasoBagian.incaso))).groupBy(user.id, incasoBagian.incaso).orderBy(user.name);
    return rows.filter((r) => {
        const kunci = new Set(r.grup > 0 ? r.kunci : Object.entries(permissionMapForUser(r.role, r.permissions)).flatMap(([m, aksi]) => (aksi ?? []).map((x) => `${m}.${x}`)));
        return !kunci.has(PENGATUR) && (r.incaso !== null || IZIN_TAGIHAN_KUNJUNGAN.some((k) => kunci.has(k)));
    }).map(({ id, nama, email, incaso }) => ({ id, nama, email, incaso }));
}

/** Kaitkan akun ke nama Incaso yang sudah ada di pembagian; null = tidak dibatasi lagi. Kembali = pesan bila ditolak. */
export async function simpanAkunIncaso(userId: string, incaso: string | null, oleh: { id: string; nama: string }): Promise<string | { berubah: number }> {
    const akun = (await muatAkunIncaso()).find((a) => a.id === userId);
    if (!akun) return "Akun tidak ditemukan atau tidak punya izin membuka Tagihan Kunjungan. Muat ulang halaman.";
    return db.transaction(async (tx) => {
        // Kunci yang sama dengan simpan pembagian dan ganti nama: nama tidak bisa berubah di antara pemeriksaan dan penyimpanan.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('incaso_bagian'))`);
        if (incaso !== null) {
            const [ada] = await tx.select({ kode: incasoBagian.kode }).from(incasoBagian).where(and(ne(incasoBagian.jenis, "akun"), eq(incasoBagian.incaso, incaso))).limit(1);
            if (!ada) return `Incaso ${incaso} belum memegang sales atau toko. Atur pembagiannya dulu.`;
        }
        const [lama] = await tx.select({ incaso: incasoBagian.incaso }).from(incasoBagian).where(and(eq(incasoBagian.jenis, "akun"), eq(incasoBagian.kode, userId)));
        if ((lama?.incaso ?? null) === incaso) return { berubah: 0 };
        const isi = { incaso, olehNama: oleh.nama, pada: new Date() };
        await tx.insert(incasoBagian).values({ jenis: "akun", kode: userId, ...isi }).onConflictDoUpdate({ target: [incasoBagian.jenis, incasoBagian.kode], set: isi });
        await tulisJejak(tx, "incaso_bagian", "akun", "ubah", oleh, { userId, akun: akun.nama, dari: lama?.incaso ?? null, ke: incaso });
        return { berubah: 1 };
    });
}
