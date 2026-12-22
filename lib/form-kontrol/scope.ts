/*
 * Tujuan: Enforcement scope server-side untuk Form Kontrol — cegah user akses data salesCode/SPV lain.
 * Caller: semua route app/api/form-kontrol/* yang menerima salesCode/spvName/smName dari klien.
 * Dependensi: getScopeForUser (sales_profile), tabel user (namaAkunPeran).
 * Catatan: allowedSalesCodes === null = akses global (admin/manager/admin_sales).
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { user } from "@/db/schema";
import { getScopeForUser, getSalesCodesForSpv, getSalesCodesForSm, getSpvNamesForSm } from "./db";
import { kunciNama } from "./constants";
import { penggantiAktif, type Digantikan } from "./pengganti-db";
import { todayWita } from "@/lib/insentif-payment-date";

export interface UserScope {
    role: string;
    salesCode?: string;
    salesName?: string;
    spvName?: string | null;
    smName?: string | null;
    allowedSalesCodes: string[] | null; // null = semua (admin)
    /** Rute yang sedang digantikan akun ini (pengganti sementara). HANYA membuka endpoint kunjungan (divisiSalesSah), bukan laporan, target, atau insentif. */
    menggantikan?: Digantikan[];
}

// Strip suffix "(SPV)"/"(SM)" dari nama auth user agar cocok dengan spvName/smName di sales_profile.
export function stripRoleSuffix(name: string | null | undefined): string {
    return (name ?? "").replace(/\s*\((SPV|SM)\)\s*$/i, "").trim();
}

// Replikasi logika my-scope — satu sumber untuk UI scope & enforcement.
export async function resolveScope(session: { user: { id: string; name?: string | null; role?: string | null } }): Promise<UserScope> {
    const role = session.user.role ?? "staff";
    if (role === "admin" || role === "manager" || role === "admin_sales") {
        return { role, allowedSalesCodes: null };
    }

    // SPV: allowedSalesCodes = semua salesCode anak buah yang spvName-nya cocok.
    if (role === "spv") {
        const spvName = stripRoleSuffix(session.user.name);
        const codes = await getSalesCodesForSpv(spvName);
        return { role: "spv", salesName: spvName, spvName, allowedSalesCodes: codes };
    }

    // SM: allowedSalesCodes = semua salesCode di bawah SM ini.
    if (role === "sm") {
        const smName = stripRoleSuffix(session.user.name);
        const codes = await getSalesCodesForSm(smName);
        return { role: "sm", salesName: smName, smName, allowedSalesCodes: codes };
    }

    const profile = await getScopeForUser(session.user.id);
    if (profile) {
        return {
            role: role === "staff" ? "salesman" : role,
            salesCode: profile.salesCode,
            salesName: profile.salesName,
            spvName: profile.spvName ?? null,
            smName: profile.smName ?? null,
            allowedSalesCodes: [profile.salesCode],
            // Gagal dibaca = tanpa akses pengganti (gagal tertutup); rute sendiri tetap jalan.
            menggantikan: await penggantiAktif(session.user.id, todayWita(new Date())).catch(() => []),
        };
    }
    return { role, allowedSalesCodes: [] };
}

/**
 * Nama akun AKTIF (tidak dinonaktifkan; banned berakhir = aktif) ber-role spv/sm, akhiran dibuang persis seperti resolveScope — nama yang
 * bisa memberi cakupan. Kosong dibuang; ganda TIDAK dibuang (pilihNamaAkun menolak nama ganda). Urut nama (localeCompare "id", tidak bergantung collation DB).
 */
export async function namaAkunPeran(role: "spv" | "sm"): Promise<string[]> {
    const rows = await db.select({ name: user.name }).from(user).where(and(eq(user.role, role),
        sql`NOT (COALESCE(${user.banned}, false) AND (${user.banExpires} IS NULL OR ${user.banExpires} > now()))`));
    return rows.map((r) => stripRoleSuffix(r.name)).filter(Boolean).sort((a, b) => a.localeCompare(b, "id"));
}

/**
 * Cakupan kunjungan = akses hierarki (canAccessSales) DAN principal itu milik salesman tersebut: nama divisi karyawan Accurate-nya yang aktif,
 * atau principal di JKS aktifnya sendiri. Berlaku juga saat admin/SPV membuka rute orang lain. Menutup celah lama: salesman CUSSONS meminta
 * nota/kunjungan dengan principal GODREJ.
 * JKS sendiri ikut diterima supaya label principal JKS yang tidak persis sama dengan nama divisi (atau karyawan yang sedang bermasalah di
 * master Accurate) tidak menolak seluruh kunjungan dengan 403 — pelanggan, limit, dan nota tetap hanya dicari di divisi bernama principal itu
 * (db.ts pelangganCabang), jadi yang tidak cocok tampil kosong, bukan milik divisi lain.
 * `tanggal` (kunjungan yang dibuka/ditulis): pengganti sementara hanya untuk tanggal di dalam masa tugasnya.
 */
export async function divisiSalesSah(scope: UserScope, salesCode: string, principle: string, tanggal?: string) {
    const g = scope.menggantikan?.find((x) => x.salesCode === salesCode), dalamMasa = g !== undefined && (!tanggal || (tanggal >= g.dari && tanggal <= g.sampai));
    if (!(canAccessSales(scope, salesCode) || dalamMasa) || typeof principle !== "string" || !principle.trim()) return false;
    const p = principle.trim().toUpperCase();
    const { rows } = await db.execute(sql`
        SELECT 1 FROM sales_profile sp
        JOIN accurate_employee e ON upper(trim(e.number)) = upper(trim(sp.sales_code))
        JOIN branch b ON b.id = e.branch_id
        WHERE sp.sales_code = ${salesCode} AND sp.accurate_linked AND e.salesman
            AND e.suspended IS NOT TRUE AND b.suspended IS NOT TRUE AND upper(trim(b.name)) = ${p}
        UNION ALL
        SELECT 1 FROM jks_master j WHERE j.sales_code = ${salesCode} AND j.is_active AND upper(trim(j.principle)) = ${p}
        LIMIT 1`);
    return rows.length > 0;
}

/** Akun Sales yang sedang menjadi pengganti sementara rute `salesCode`. */
export const sedangMenggantikan = (scope: UserScope, salesCode: string) => scope.menggantikan?.some((g) => g.salesCode === salesCode) === true;
/** SPV, SM, dan Admin (cakupan semua) boleh menugaskan pengganti; Sales tidak. */
export const bolehMenugaskan = (scope: UserScope) => scope.allowedSalesCodes === null || scope.role === "spv" || scope.role === "sm";

export function canAccessSales(scope: UserScope, salesCode: string | null | undefined): boolean {
    if (scope.allowedSalesCodes === null) return true;        // admin/manager
    if (!salesCode) return false;
    return scope.allowedSalesCodes.includes(salesCode);
}

// Untuk route SPV/SM: non-admin dipaksa ke nama dirinya; admin boleh pilih lewat param.
export function effectiveSupervisorName(scope: UserScope, requested: string | null, fallbackName?: string): string | null {
    if (scope.allowedSalesCodes === null) return requested || fallbackName || null; // admin bebas
    return scope.spvName || scope.smName || scope.salesName || fallbackName || null;
}

/**
 * Nama SPV yang boleh dibaca/ditulis briefing-nya (FK-MSM putaran 2) — dari sesi, bukan dari parameter klien. null = semua (admin/manager/
 * admin_sales). SPV: namanya; SM: namanya + SPV di bawahnya; salesman: hanya MEMBACA briefing SPV-nya (profil), tidak menulis.
 */
export async function namaSpvBoleh(scope: UserScope, untuk: "baca" | "tulis"): Promise<string[] | null> {
    if (scope.allowedSalesCodes === null) return null;
    if (scope.role === "spv") return scope.spvName ? [scope.spvName] : [];
    if (scope.role === "sm") return scope.smName ? [scope.smName, ...await getSpvNamesForSm(scope.smName)] : [];
    return untuk === "baca" && scope.spvName ? [scope.spvName] : [];
}

/** Nama SM yang boleh dibaca/ditulis Kontrol SM-nya: null = semua (admin); SM = namanya; peran lain tidak ada. */
export const namaSmBoleh = (scope: UserScope): string[] | null =>
    scope.allowedSalesCodes === null ? null : scope.role === "sm" && scope.smName ? [scope.smName] : [];

/**
 * Nama yang dipakai route: `diminta` harus ada di `boleh` (trim + tanpa beda huruf) — selain itu `tolak`; kosong = nama pertama yang boleh.
 * Admin (`boleh` null) bebas; null = tidak ada nama.
 */
export function namaDalamCakupan(boleh: string[] | null, diminta: unknown): { nama: string | null } | { tolak: true } {
    const d = typeof diminta === "string" ? diminta.trim() : "";
    if (boleh === null) return { nama: d || null };
    if (!d) return boleh[0] ? { nama: boleh[0].trim() } : { tolak: true };
    const cocok = boleh.find((n) => kunciNama(n) === kunciNama(d));
    return cocok ? { nama: cocok.trim() } : { tolak: true };
}
