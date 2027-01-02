/*
 * Tujuan: Akses data Form Kontrol: JKS dan rute harian, check-in/check-out, status dan order kunjungan, laporan harian, Dashboard SPV, briefing, Kontrol SM.
 * Caller: app/api/form-kontrol/*, app/api/customers/rute, lib/form-kontrol (indeks) dan modul lain yang membaca rute.
 * Dependensi: lib/db, db/schema, ./constants (aturan pure, termasuk belumAdaHasil dan tidakDikunjungi), ./radius, ./luring, ./terbuka-db, lib/order-cabang.
 * Main Functions: getTodayRoute, upsertJksRows, saveCheckin, saveCheckout, upsertAoControl, saveReport, getReport, acknowledgeReport, getVisitDetail, getSpvDashboard.
 * Side Effects: DB read/write (jks_master, ao_control_daily, salesman_daily_report, spv_briefing, sm_control, kontrol_audit_log, stok_toko_kunjungan).
 */
import { and, asc, desc, eq, getTableColumns, inArray, isNotNull, isNull, like, sql, type AnyColumn } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import {
    jksMaster, aoControlDaily, noOrderReason,
    merchandisingCheck, salesmanDailyReport,
    spvBriefing, smControl, kontrolAuditLog, salesProfile, kunjunganLuarRute, nooToko, tokoKoordinat, tawaranItemSuper, pengajuanLokasi,
    salesInvoiceCache, customer, branch, stokTokoKunjungan, cekOutletKunjungan,
} from "@/db/schema";
import { INPUT_WEB_JKS, REF_KUNJUNGAN, REF_PRINCIPAL, gabungRefOrder, type IsianStok, type LimitToko } from "./order-kunjungan";
import type { Tagihan } from "./nota";
import type { CekOutlet } from "./saran-stok";
import { benderaWajah } from "./wajah";
import { cocokKodeRute, type GalatOrder } from "@/lib/order-cabang";
import { tanggalPanjang } from "@/lib/rekapan-nota/ui";
import { DAY_TO_HARI, NO_ORDER_REASONS, POLA_JKS, belumAdaHasil, frekuensiBawaan, hariBaku, kodeJksUntuk, kunciHari, kunciNama, labelAlasanLuarRute, polaBerlaku,
    statusPelanggan, tidakDikunjungi, type CalonPelanggan, type StatusKaryawan, type StatusPelanggan } from "./constants";
import { kunciKunjungan } from "./luring";
import { namaSaja } from "@/lib/nama";
import { isKodeNoo, type StatusNoo } from "./noo-aturan";
import { periksaRadius, statusTitik, type HasilRadius, type StatusTitik, type TitikToko } from "./radius";
import { kunjunganTerbuka } from "./terbuka-db";
import type { AoStatus, MingguPattern, TodayRouteRow } from "./types";

// Pola minggu = polaBerlaku (constants.ts: paritas acuan owner 12 Okt 2026 + minggu siklus m1..m4 owner 13 Nov 2026), dari tanggal WITA layar.

// FK-MSM butir 2: JKS dibandingkan lewat kunci hari (huruf besar tanpa spasi/tanda) dan pola minggu huruf kecil ter-trim, sehingga JKS lama
// ("SENIN", " Senin ", "JUM'AT", "GENAP") terbaca tanpa unggah ulang. Kunci = kunciHari (constants.ts). ponytail: ekspresi tidak memakai
// indeks (principle, hari_kunjungan); baris sudah disaring sales_code + principle lewat idx_jks_sales_principle.
// F8 (owner 13 Nov 2026): hari JKS boleh beberapa hari dipisah koma ("Senin, Kamis") → kunci per bagian (constants.ts daftarKunciHari).
const kunciHariSql = sql`string_to_array(regexp_replace(upper(coalesce(${jksMaster.hariKunjungan}, '')), '[^A-Z,]', '', 'g'), ',')`;
const hariIni = (dayName: string) => sql`${kunciHari(dayName)} = ANY(${kunciHariSql})`;
/** Pola minggu yang berlaku pada tanggal WITA itu (constants.ts polaBerlaku: all + paritas + minggu siklus m1..m4 + pola tiga minggu F3). */
const polaMinggu = (dateStr: string) =>
    sql`lower(trim(${jksMaster.mingguPattern})) in (${sql.join(polaBerlaku(dateStr).map((p) => sql`${p}`), sql`, `)})`;

// FK-MSM butir 5: nama SPV/SM Hierarki dibandingkan sesudah trim + tanpa beda huruf (kunciNama, constants.ts); nama kosong tidak cocok apa pun.
const samaNama = (kolom: AnyColumn, nama: string) => sql`upper(trim(${kolom})) = ${kunciNama(nama)}`;

/** Keterangan JKS Web-LL kosong — untuk baris tiruan kunjungan luar rute (bukan baris jks_master). */
const INFO_JKS_KOSONG = { urutan: null, kategori: null, kelasA: null, targetToko: null, omzetRata: null, statusJks: null, salesSebelum: null,
    lokasiDari: null } as const;

export function parseDateString(dateStr: string): Date {
    const [y, m, d] = dateStr.split("-").map(Number);
    return new Date(y, m - 1, d);
}

// ── JKS ─────────────────────────────────────────────────────────────────────

/**
 * FK-MSM2 butir 3: jejak baris JKS yang DITAMBAHKAN SALESMAN (konfirmasi kunjungan luar rute) — siapa, kapan, dari kunjungan tanggal berapa;
 * null = baris unggahan. Sumbernya kunjungan_luar_rute.jks_id (jks_master tidak diberi kolom baru); konfirmasi paling awal bila lebih dari satu.
 * `jks_master.id` ditulis LITERAL: di kolom select Drizzle merender ${jksMaster.id} tanpa nama tabel ("id" = k.id di subkueri).
 */
export type JejakTambahanSalesman = { oleh: string | null; pada: string; dariKunjungan: string } | null;
const jejakTambahanSalesman = sql<JejakTambahanSalesman>`(SELECT json_build_object('oleh', k.dikonfirmasi_oleh_nama, 'pada', k.dikonfirmasi_pada,
    'dariKunjungan', k.tanggal) FROM ${kunjunganLuarRute} k WHERE k.jks_id = jks_master.id AND k.konfirmasi = 'jks'
    ORDER BY k.dikonfirmasi_pada LIMIT 1)`;

export async function getJksList(filters: {
    salesCode?: string;
    /** Cakupan pemakai (FK-MSM butir 4): hanya kode sales ini; undefined = semua (admin). */
    salesCodes?: string[];
    principle?: string;
    hariKunjungan?: string;
    isActive?: boolean;
} = {}, limit = 100, offset = 0) {
    if (filters.salesCodes?.length === 0) return { rows: [], total: 0 };
    const conditions = [];
    if (filters.salesCode)     conditions.push(eq(jksMaster.salesCode, filters.salesCode));
    if (filters.salesCodes)    conditions.push(inArray(jksMaster.salesCode, filters.salesCodes));
    if (filters.principle)     conditions.push(eq(jksMaster.principle, filters.principle));
    if (filters.hariKunjungan) conditions.push(hariIni(filters.hariKunjungan));
    if (filters.isActive !== undefined) conditions.push(eq(jksMaster.isActive, filters.isActive));

    const [rows, countResult] = await Promise.all([
        db.select({ ...getTableColumns(jksMaster), tambahanSalesman: jejakTambahanSalesman }).from(jksMaster)
            .where(conditions.length ? and(...conditions) : undefined)
            .orderBy(asc(jksMaster.salesCode), asc(jksMaster.custCode))
            .limit(limit).offset(offset),
        db.select({ count: sql<number>`count(*)` }).from(jksMaster)
            .where(conditions.length ? and(...conditions) : undefined),
    ]);
    return { rows, total: countResult[0]?.count ?? 0 };
}

/**
 * Principal JKS AKTIF dalam cakupan (FK-MSM butir 1) — pengganti daftar principal tetap di layar. `salesCodes` null = semua (admin);
 * [] = tanpa kueri. ponytail: gabungan seluruh cakupan (tim SPV), bukan per salesman; SPV memilih principal dari gabungan timnya.
 */
export async function getJksPrinciples(salesCodes: string[] | null): Promise<string[]> {
    if (salesCodes?.length === 0) return [];
    const rows = await db.selectDistinct({ principle: jksMaster.principle }).from(jksMaster)
        .where(and(eq(jksMaster.isActive, true), salesCodes ? inArray(jksMaster.salesCode, salesCodes) : undefined))
        .orderBy(asc(jksMaster.principle));
    return rows.map((r) => r.principle).filter(Boolean);
}

/**
 * Tulis JKS satu berkas dalam SATU transaksi (kunci baris sales_code + cust_code + principle): gagal di mana pun = tidak ada yang berubah, dan
 * rute tidak pernah terbaca setengah jadi. `q` = transaksi pemanggil bila ada tulisan lain yang harus ikut berhasil. Hari disimpan dalam bentuk BAKU ("SENIN"/"jum'at" → "Senin"/"Jumat");
 * hari tak dikenal (mis. "Minggu", salah ketik) → baris TIDAK ditulis dan dilaporkan di `ditolak` (indeks baris masukan, 0-based).
 * Unggah TIDAK menghapus/menonaktifkan baris yang tidak ada di berkas — termasuk baris tambahan salesman (FK-MSM2 butir 4). Satu-satunya
 * pengecualian (FK-MSM2): baris tambahan salesman berkode LENGKAP (C-1-CBA) yang tokonya ada di berkas dengan kode JKS lain yang cocok
 * (C-1, cocokKodeRute) untuk salesman + principal yang sama → baris tambahan itu DINONAKTIFKAN (tidak dihapus; jejaknya tetap) dan
 * dilaporkan di `digantikan`, supaya toko yang sama tidak dua kali di rute. Kode persis sama = baris yang sama (upsert biasa).
 * `ganti` (JKS MSM 2 Nov 2026: berkas baru menggantikan JKS lama): setiap principal di berkas, baris aktif yang TIDAK ada di berkas (kunci persis
 * sales + toko + principal) DINONAKTIFKAN (tidak dihapus; unggah ulang menghidupkannya) dan dihitung per salesman di `dinonaktifkan`; baris
 * tambahan salesman (konfirmasi luar rute) tetap. Satu baris cacat (kolom wajib kosong / hari tak dikenal) = `gantiBatal`, TIDAK ada yang ditulis —
 * kalau ditulis sebagian, toko di baris cacat ikut hilang dari rute.
 */
export async function upsertJksRows(rows: {
    salesCode: string; salesName: string; custCode: string; custName: string;
    market?: string; alamat?: string; kota?: string; hariKunjungan?: string;
    mingguPattern?: string; area?: string; rayon?: string; principle: string;
    channel?: string; visitFrequency?: number;
    /** JKS Web-LL (lib/form-kontrol/jks-webll.ts); tidak ada = NULL (JKS berformat lama). */
    urutan?: number | null; kategori?: string | null; kelasA?: boolean | null; targetToko?: number | null; omzetRata?: number | null;
    statusJks?: string | null; salesSebelum?: string | null; lokasiDari?: string | null;
}[], opsi: { ganti?: boolean } = {}, q: Pick<typeof db, "transaction"> = db) {
    const now = new Date();
    let imported = 0, skipped = 0;
    const ditolak: { indeks: number; custCode: string; hari: string }[] = [];
    const dinonaktifkan: { salesCode: string; principle: string; jumlah: number }[] = [];
    if (opsi.ganti) {
        for (const [indeks, r] of rows.entries()) {
            if (!r.salesCode || !r.custCode || !r.principle) skipped++;
            else if (hariBaku(r.hariKunjungan) === null) ditolak.push({ indeks, custCode: String(r.custCode), hari: String(r.hariKunjungan) });
        }
        if (skipped || ditolak.length) return { imported, skipped, ditolak, digantikan: [], dinonaktifkan, gantiBatal: true };
    }
    /** salesCode + principal → kode toko (huruf besar) yang ditulis berkas ini. */
    const tertulis = new Map<string, Set<string>>();
    /** Toko yang sama dua kali di berkas: baris terakhir yang menang (satu INSERT tidak boleh menyentuh baris yang sama dua kali). */
    const tulis = new Map<string, typeof jksMaster.$inferInsert>();
    for (const [indeks, r] of rows.entries()) {
        if (!r.salesCode || !r.custCode || !r.principle) { skipped++; continue; }
        const hari = hariBaku(r.hariKunjungan);
        if (hari === null) { ditolak.push({ indeks, custCode: String(r.custCode), hari: String(r.hariKunjungan) }); continue; }
        const polaMasuk = String(r.mingguPattern ?? "").trim().toLowerCase();
        const pattern = ((POLA_JKS as readonly string[]).includes(polaMasuk) ? polaMasuk : "all");
        const freq = r.visitFrequency ?? frekuensiBawaan(pattern, hari);
        // Keterangan Web-LL: baris berformat lama menulis NULL (unggah ulang format lama menghapus keterangan lama — sumbernya berkas itu).
        const info = {
            urutan: r.urutan ?? null, kategori: r.kategori ?? null, kelasA: r.kelasA ?? null, targetToko: r.targetToko ?? null,
            omzetRata: r.omzetRata ?? null, statusJks: r.statusJks ?? null, salesSebelum: r.salesSebelum ?? null, lokasiDari: r.lokasiDari ?? null,
        };
        tulis.set(`${r.salesCode}\u0000${r.custCode}\u0000${r.principle}`, {
            id: randomUUID(), salesCode: r.salesCode, salesName: r.salesName,
            custCode: r.custCode, custName: r.custName, market: r.market ?? null,
            alamat: r.alamat ?? null, kota: r.kota ?? null,
            hariKunjungan: hari || null, mingguPattern: pattern,
            area: r.area ?? null, rayon: r.rayon ?? null, principle: r.principle,
            channel: r.channel ?? "TT", visitFrequency: freq,
            isActive: true, createdAt: now, updatedAt: now, ...info,
        });
        imported++;
        const k = `${r.salesCode}\u0000${r.principle}`;
        // Peninjau A R-3: baris berkas TANPA hari tidak menggantikan baris tambahan salesman yang berhari (toko tidak keluar dari rute).
        if (hari) tertulis.set(k, (tertulis.get(k) ?? new Set()).add(String(r.custCode).trim().toUpperCase()));
    }
    const digantikan: { salesCode: string; principle: string; custCode: string; custName: string; kodeBerkas: string }[] = [];
    // Kunci baris dan waktu dibuat tidak ditimpa; sisanya mengikuti berkas.
    const timpa = Object.fromEntries(Object.entries(getTableColumns(jksMaster))
        .filter(([k]) => !["id", "salesCode", "custCode", "principle", "createdAt"].includes(k)).map(([k, c]) => [k, sql.raw(`excluded."${c.name}"`)]));
    await q.transaction(async (tx) => {
        // Dua impor bersamaan diantrekan, bukan saling mengunci baris.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('jks_master:impor'))`);
        const daftar = [...tulis.values()];
        for (let i = 0; i < daftar.length; i += 500) {
            await tx.insert(jksMaster).values(daftar.slice(i, i + 500))
                .onConflictDoUpdate({ target: [jksMaster.salesCode, jksMaster.custCode, jksMaster.principle], set: timpa });
        }
        for (const [k, kode] of tertulis) {
            const [salesCode, principle] = k.split("\u0000");
            const tambahan = await tx.select({ id: jksMaster.id, custCode: jksMaster.custCode, custName: jksMaster.custName }).from(jksMaster)
                .where(and(eq(jksMaster.salesCode, salesCode), eq(jksMaster.principle, principle), eq(jksMaster.isActive, true),
                    sql`EXISTS (SELECT 1 FROM ${kunjunganLuarRute} k WHERE k.jks_id = jks_master.id AND k.konfirmasi = 'jks')`));
            for (const t of tambahan) {
                if (kode.has(t.custCode.trim().toUpperCase())) continue;
                const kodeBerkas = [...kode].find((u) => cocokKodeRute(u, t.custCode));
                if (!kodeBerkas) continue;
                await tx.update(jksMaster).set({ isActive: false, updatedAt: now }).where(eq(jksMaster.id, t.id));
                digantikan.push({ salesCode, principle, custCode: t.custCode, custName: t.custName, kodeBerkas });
            }
        }
        if (opsi.ganti) {
            const diBerkas = new Set(rows.map((r) => `${r.salesCode}\u0000${r.custCode}\u0000${r.principle}`));
            for (const principle of new Set(rows.map((r) => r.principle))) {
                const lama = await tx.select({ id: jksMaster.id, salesCode: jksMaster.salesCode, custCode: jksMaster.custCode }).from(jksMaster)
                    .where(and(eq(jksMaster.principle, principle), eq(jksMaster.isActive, true),
                        sql`NOT EXISTS (SELECT 1 FROM ${kunjunganLuarRute} k WHERE k.jks_id = jks_master.id AND k.konfirmasi = 'jks')`))
                    .orderBy(asc(jksMaster.salesCode));
                const buang = lama.filter((l) => !diBerkas.has(`${l.salesCode}\u0000${l.custCode}\u0000${principle}`));
                if (buang.length) await tx.update(jksMaster).set({ isActive: false, updatedAt: now }).where(inArray(jksMaster.id, buang.map((b) => b.id)));
                const per = new Map<string, number>();
                for (const b of buang) per.set(b.salesCode, (per.get(b.salesCode) ?? 0) + 1);
                for (const [salesCode, jumlah] of per) dinonaktifkan.push({ salesCode, principle, jumlah });
            }
        }
    });
    return { imported, skipped, ditolak, digantikan, dinonaktifkan, gantiBatal: false };
}

/** Baris JKS tambahan salesman = hasil konfirmasi kunjungan luar rute (FK-MSM2), bukan dari berkas unggahan. */
const barisTambahanSalesman = sql`EXISTS (SELECT 1 FROM ${kunjunganLuarRute} k WHERE k.jks_id = jks_master.id AND k.konfirmasi = 'jks')`;

/** Ringkasan JKS AKTIF per principal untuk dialog Hapus JKS: jumlah baris + berapa di antaranya tambahan salesman. */
export async function ringkasanJksAktif(): Promise<{ principle: string; aktif: number; tambahan: number }[]> {
    const rows = await db.select({ principle: jksMaster.principle, aktif: sql<number>`count(*)::int`,
        tambahan: sql<number>`(count(*) FILTER (WHERE ${barisTambahanSalesman}))::int` })
        .from(jksMaster).where(eq(jksMaster.isActive, true)).groupBy(jksMaster.principle).orderBy(asc(jksMaster.principle));
    return rows.map((r) => ({ principle: r.principle, aktif: Number(r.aktif), tambahan: Number(r.tambahan) }));
}

/**
 * Hapus JKS (owner 14 Nov 2026: "hapus semua JKS yang ada agar saya bisa upload ulang JKS yang benar"): baris AKTIF principal itu
 * (null = semua principal) DINONAKTIFKAN, sama dengan impor mode ganti — bukan DELETE. Akibat: toko principal itu hilang dari Rute hari ini
 * sampai JKS diunggah ulang; riwayat kunjungan (ao_control_daily), jejak luar rute, dan koordinat toko tetap; unggah ulang menghidupkan lagi
 * baris yang ada di berkas. `pertahankanTambahan` = baris tambahan salesman (konfirmasi kunjungan luar rute, tidak ada di berkas JKS) tetap aktif.
 */
export async function hapusJks(o: { principle: string | null; pertahankanTambahan: boolean }) {
    const rows = await db.update(jksMaster).set({ isActive: false, updatedAt: new Date() })
        .where(and(eq(jksMaster.isActive, true), o.principle ? eq(jksMaster.principle, o.principle) : undefined,
            o.pertahankanTambahan ? sql`NOT ${barisTambahanSalesman}` : undefined))
        .returning({ principle: jksMaster.principle, salesCode: jksMaster.salesCode });
    const per = new Map<string, { baris: number; sales: Set<string> }>();
    for (const r of rows) {
        const x = per.get(r.principle) ?? { baris: 0, sales: new Set<string>() };
        x.baris++; x.sales.add(r.salesCode);
        per.set(r.principle, x);
    }
    return { jumlah: rows.length, perPrincipal: [...per].map(([principle, x]) => ({ principle, baris: x.baris, salesman: x.sales.size }))
        .sort((a, b) => a.principle.localeCompare(b.principle)) };
}

/**
 * Titik GPS LAPANGAN dari berkas JKS Web-LL -> toko_koordinat, HANYA untuk toko yang belum berkoordinat (ON CONFLICT DO NOTHING): koordinat
 * unggahan Admin (tab Koordinat Toko) tidak pernah ditimpa. Lokasi perkiraan tidak sampai ke sini (jks-webll.ts LOKASI_LAPANGAN).
 */
export async function isiKoordinatLapangan(titik: { custCode: string; lat: number; lng: number }[], oleh: string, q: Pick<typeof db, "insert"> = db): Promise<number> {
    let baru = 0;
    for (let i = 0; i < titik.length; i += 500) {
        const r = await q.insert(tokoKoordinat).values(titik.slice(i, i + 500).map((t) => ({ ...t, diperbaruiOleh: oleh })))
            .onConflictDoNothing({ target: tokoKoordinat.custCode }).returning({ c: tokoKoordinat.custCode });
        baru += r.length;
    }
    return baru;
}

// ── Today's route with AO status ──────────────────────────────────────────

/**
 * Rute tanggal itu = toko JKS (hari + pola minggu) DITAMBAH kunjungan luar rute salesman tanggal itu (FK-MSM2, `luarRute: true`; juga pada
 * salesman tanpa JKS dan hari tanpa jadwal). Baris luar rute berkode persis sama dengan toko JKS hari itu tidak diulang.
 */
export async function getTodayRoute(salesCode: string, principle: string, dateStr: string): Promise<TodayRouteRow[]> {
    const date = parseDateString(dateStr);
    const dayName = DAY_TO_HARI[date.getDay()];

    const [jksDb, luar] = await Promise.all([
        dayName ? db.select().from(jksMaster).where(
            and(
                eq(jksMaster.salesCode, salesCode),
                eq(jksMaster.principle, principle),
                hariIni(dayName),
                polaMinggu(dateStr),
                eq(jksMaster.isActive, true),
            )
        ) : Promise.resolve([]),
        db.select().from(kunjunganLuarRute).where(and(eq(kunjunganLuarRute.salesCode, salesCode),
            eq(kunjunganLuarRute.principle, principle), eq(kunjunganLuarRute.tanggal, dateStr), isNull(kunjunganLuarRute.dibatalkanPada)))
            .orderBy(asc(kunjunganLuarRute.custName)),
    ]);
    // Satu toko satu kartu (peninjau A R-1): kode persis sama = baris JKS; kode berbeda tetapi cocok (JKS "C-1" diunggah sesudah pelanggan
    // "C-1-CBA" ditambah luar rute) = baris luar rute, karena kunjungan hari itu tercatat di kodenya.
    const jksTampil = jksDb.filter((j) => !luar.some((l) => l.custCode !== j.custCode && cocokKodeRute(j.custCode, l.custCode)));
    const kodeJks = new Set(jksTampil.map((j) => j.custCode));
    const jksRows: (typeof jksDb[number] & { luarRute?: boolean })[] = [...jksTampil, ...luar.filter((l) => !kodeJks.has(l.custCode)).map((l) => ({
        id: l.id, salesCode: l.salesCode, salesName: "", custCode: l.custCode, custName: l.custName, market: null, alamat: l.alamat, kota: null,
        hariKunjungan: null, mingguPattern: "all", area: null, rayon: null, principle: l.principle, channel: "", visitFrequency: 0,
        isActive: true, createdAt: l.dibuatPada, updatedAt: l.dibuatPada, luarRute: true, ...INFO_JKS_KOSONG,
    }))];

    if (jksRows.length === 0) return [];

    const custCodes = jksRows.map(r => r.custCode);
    const aoRows = await db.select().from(aoControlDaily).where(
        and(
            eq(aoControlDaily.salesCode, salesCode),
            eq(aoControlDaily.principle, principle),
            eq(aoControlDaily.date, dateStr),
            inArray(aoControlDaily.custCode, custCodes),
        )
    );

    const aoMap = new Map(aoRows.map(r => [r.custCode, r]));

    // Satu agregasi untuk kunjungan berhasil dan kunjungan tanpa order.
    const monthlyAo = await db.select({
        custCode: aoControlDaily.custCode,
        count: sql<number>`count(*) filter (where ${aoControlDaily.status} in ('ordered','active'))::int`,
        gagal: sql<number>`count(*) filter (where ${aoControlDaily.status}='not_order' and ${aoControlDaily.tujuan} is null)::int`,
    }).from(aoControlDaily).where(and(eq(aoControlDaily.salesCode, salesCode), eq(aoControlDaily.principle, principle),
        eq(aoControlDaily.periodMonth, date.getMonth()+1), eq(aoControlDaily.periodYear, date.getFullYear()),
        inArray(aoControlDaily.custCode, custCodes))).groupBy(aoControlDaily.custCode);
    const monthlyMap = new Map(monthlyAo.map(r => [r.custCode, r.count]));
    const attentionSet = new Set(monthlyAo.filter(r => r.gagal >= 2).map(r => r.custCode));

    // R4: status pengajuan untuk baris ber-kode NOO — SATU query IN (bukan per baris), hanya kolom non-pribadi (tanpa NIK/KTP/foto/No. HP).
    // Toko DITOLAK tetap di rute (kunjungannya sudah terjadi); alasan tolak hanya dibawa bila status = ditolak. Kode NOO unik; saringan salesCode =
    // lapis kedua supaya NOO milik salesman lain (baris rute berkode tak lazim) tidak membocorkan status/alasan ke rute ini.
    const kodeNoo = custCodes.filter(isKodeNoo);
    const [nooRows, titik, realisasi, limit, identitas] = await Promise.all([
        kodeNoo.length === 0 ? [] : db.select({ kode: nooToko.kode, status: nooToko.status, alasanTolak: nooToko.alasanTolak })
            .from(nooToko).where(and(inArray(nooToko.kode, kodeNoo), eq(nooToko.salesCode, salesCode))),
        titikToko(custCodes),
        realisasiBulanToko(custCodes, principle, dateStr),
        limitToko(custCodes, principle),
        // P0.2: kueri yang SAMA dengan limit/realisasi (digabung pelangganCabang dalam jendela 6 ms) — tanpa beban tambahan. Gagal = tidak tampil.
        pelangganCabang(custCodes.filter((c) => !isKodeNoo(c)), principle).catch(() => null),
    ]);
    const nooMap = new Map(nooRows.map(r => [r.kode, r]));

    return jksRows.map(j => {
        const ao = aoMap.get(j.custCode);
        const noo = nooMap.get(j.custCode);
        const t = titik(j.custCode);
        const r = realisasi(j.custCode);
        const l = limit(j.custCode);
        return {
            ...j,
            lat: t?.lat ?? null,
            lng: t?.lng ?? null,
            realisasiBulan: r?.total ?? null,
            fakturBulan: r?.faktur ?? null,
            // Limit kredit toko (owner 14 Nov 2026); adaLimit false = toko tanpa pelanggan cabang / server tidak tahu (tidak tampil).
            adaLimit: l !== null,
            limitKredit: l?.limit ?? null,
            piutang: l?.piutang ?? null,
            orderRef: ao?.orderRef ?? null,
            mingguPattern: j.mingguPattern as MingguPattern,
            aoStatus: (ao?.status as AoStatus | undefined) ?? null,
            noOrderReasonCode: ao?.noOrderReasonCode ?? null,
            noOrderNote: ao?.noOrderNote ?? null,
            tujuan: ao?.tujuan ?? null,
            isVisited: ao?.isVisited ?? null,
            checkinAt: ao?.checkinAt ?? null,
            checkinPhotoUrl: ao?.checkinPhotoUrl ?? null,
            checkoutAt: ao?.checkoutAt ?? null,
            checkoutPhotoUrl: ao?.checkoutPhotoUrl ?? null,
            monthlyOrderCount: monthlyMap.get(j.custCode) ?? 0,
            needsAttention: attentionSet.has(j.custCode),
            luarRute: j.luarRute === true,
            nooStatus: (noo?.status as StatusNoo | undefined) ?? null,
            nooAlasanTolak: noo?.status === "ditolak" ? noo.alasanTolak : null,
            // P0.2: toko NOO memang belum di Accurate (status pengajuannya sudah tampil) -> null.
            statusPelanggan: isKodeNoo(j.custCode) ? null : identitas?.status(j.custCode) ?? null,
        };
    });
}

/**
 * Laporan kesiapan identitas rute satu tanggal (P0.2, Q1042; owner 21 Des 2026): setiap penugasan JKS terjadwal (ruteSemuaSalesman) dinilai
 * status pelanggannya (pelangganCabang, aturan yang sama dengan Rute/Kunjungan) dan status karyawan salesman-nya. `salesCodes` null = semua
 * (admin), selain itu cakupan peran (SPV timnya). Hanya membaca; toko NOO tidak dinilai (memang belum di Accurate).
 */
export async function kesiapanIdentitas(tanggal: string, salesCodes: readonly string[] | null) {
    const boleh = salesCodes === null ? null : new Set(salesCodes);
    const rute = (await ruteSemuaSalesman(tanggal)).filter((r) => boleh === null || boleh.has(r.salesCode));
    const perPrincipal = new Map<string, string[]>();
    for (const r of rute) if (!isKodeNoo(r.custCode)) perPrincipal.set(r.principle, [...(perPrincipal.get(r.principle) ?? []), r.custCode]);
    const [cari, karyawan] = await Promise.all([
        Promise.all([...perPrincipal].map(async ([p, kode]) => [p, await pelangganCabang(kode, p)] as const)).then((x) => new Map(x)),
        statusKaryawanSales(rute.map((r) => r.salesCode)),
    ]);
    const baris = rute.map((r) => ({ salesCode: r.salesCode, principle: r.principle, custCode: r.custCode, custName: r.custName,
        pelanggan: isKodeNoo(r.custCode) ? null : cari.get(r.principle)?.status(r.custCode) ?? null, karyawan: karyawan.get(r.salesCode) ?? null }));
    const salahPelanggan = (b: (typeof baris)[number]) => b.pelanggan !== null && b.pelanggan.status !== "cocok";
    const salahKaryawan = (b: (typeof baris)[number]) => b.karyawan !== null && b.karyawan !== "aktif";
    const masalah = baris.filter((b) => salahPelanggan(b) || salahKaryawan(b));
    const hitung = (s: StatusPelanggan["status"]) => baris.filter((b) => b.pelanggan?.status === s).length;
    return {
        tanggal,
        ringkas: {
            penugasan: baris.length, sales: new Set(baris.map((b) => b.salesCode)).size, cocok: hitung("cocok"), ganda: hitung("ganda"),
            nonaktif: hitung("nonaktif"), divisiLain: hitung("divisi_lain"), tidakAda: hitung("tidak_ada"),
            karyawanBermasalah: new Set(baris.filter(salahKaryawan).map((b) => b.salesCode)).size,
            terdampak: masalah.length, salesTerdampak: new Set(masalah.map((b) => b.salesCode)).size,
        },
        masalah,
    };
}

/**
 * Status karyawan Accurate per kode salesman (P0.2), aturan sama dengan lib/order-cabang cakupanCabang: profil harus ditautkan
 * (`accurate_linked`) ke karyawan bernomor itu yang bertanda salesman dan tidak nonaktif. Kode tanpa profil tidak ada di peta.
 */
export async function statusKaryawanSales(kode: readonly string[]): Promise<Map<string, StatusKaryawan>> {
    const unik = [...new Set(kode.map((k) => k.trim()).filter(Boolean))];
    if (unik.length === 0) return new Map();
    const { rows } = await db.execute(sql`
        SELECT sp.sales_code AS kode, bool_or(sp.accurate_linked) AS terhubung, count(e.id)::int AS karyawan,
            bool_or(e.salesman IS TRUE AND e.suspended IS NOT TRUE) AS aktif, bool_or(e.suspended IS TRUE) AS nonaktif
        FROM sales_profile sp LEFT JOIN accurate_employee e ON upper(trim(e.number)) = upper(trim(sp.sales_code))
        WHERE sp.sales_code = ANY(${sql.param(unik)}::text[]) GROUP BY sp.sales_code`);
    return new Map((rows as Array<{ kode: string; terhubung: boolean | null; karyawan: number; aktif: boolean | null; nonaktif: boolean | null }>)
        .map((r): [string, StatusKaryawan] => [r.kode, !r.terhubung ? "tidak_terhubung" : r.karyawan === 0 ? "tanpa_karyawan"
            : r.aktif ? "aktif" : r.nonaktif ? "nonaktif" : "bukan_salesman"]));
}

/**
 * Toko JKS aktif terjadwal pada tanggal itu untuk SEMUA salesman (aturan hari + pola minggu sama dengan getTodayRoute) — bahan Form Tagihan.
 * Kunjungan luar rute tidak ikut (ditambah sesudah form disusun).
 */
export async function ruteSemuaSalesman(dateStr: string) {
    const dayName = DAY_TO_HARI[parseDateString(dateStr).getDay()];
    if (!dayName) return [];
    return db.selectDistinct({ salesCode: jksMaster.salesCode, principle: jksMaster.principle, custCode: jksMaster.custCode, custName: jksMaster.custName })
        .from(jksMaster).where(and(eq(jksMaster.isActive, true), hariIni(dayName), polaMinggu(dateStr)));
}

/**
 * Titik toko (toko_koordinat) untuk tombol Google Maps rute/kunjungan (owner 14 Nov 2026): SATU query IN atas kode + kode tanpa akhiran cabang
 * (kodeJksUntuk: pelanggan luar rute "C-1-CBA" memakai titik JKS "C-1"). Kembali = pencari kode -> titik | undefined.
 */
async function titikToko(kode: string[]) {
    const semua = [...new Set(kode.flatMap((c) => [c, ...kodeJksUntuk(c)]))];
    const rows = semua.length === 0 ? [] : await db.select({ custCode: tokoKoordinat.custCode, lat: tokoKoordinat.lat, lng: tokoKoordinat.lng,
        status: tokoKoordinat.status }).from(tokoKoordinat).where(inArray(tokoKoordinat.custCode, semua));
    const peta = new Map(rows.map((r): [string, TitikToko] => [r.custCode.trim().toUpperCase(), { lat: r.lat, lng: r.lng, status: statusTitik(r.status) }]));
    return (c: string): TitikToko | undefined => [c.trim().toUpperCase(), ...kodeJksUntuk(c)].map((k) => peta.get(k)).find(Boolean);
}

/**
 * Realisasi toko bulan berjalan (owner 14 Nov 2026: "jumlah total transaksi toko yang sudah realisasi di Accurate sampai saat ini, per bulan"):
 * faktur INV tanggal 1 s.d. `dateStr` (trans_date teks dd/MM/yyyy, berindeks) untuk kode toko rute — kode persis atau kode + akhiran cabang
 * ("C-1" -> "C-1-KN") — dari pelanggan yang cabangnya = principal rute (satu outlet punya satu customerNo PER CABANG; db/schema customer).
 * total = Σ total_amount per nomor faktur (termasuk PPN, sama dengan target toko JKS; BELUM dikurangi retur); faktur = jumlah nomor faktur.
 * SEMUA salesman di cabang itu (beda dengan Kontrol bulan ini Supervisor Review yang per salesman).
 * Kembali = pencari kode -> {total, faktur} | null. null (tidak tampil, bukan nol palsu) bila principal rute bukan nama cabang Accurate (mis.
 * principal di cabang gabungan MIX FOOD) atau kueri gagal — angka ini tambahan, rute/kunjungan tetap termuat.
 * Gunakan nomor lengkap hasil pencocokan divisi supaya indeks customer_no bisa digunakan.
 */
async function realisasiBulanToko(kode: string[], principle: string, dateStr: string): Promise<(c: string) => { total: number; faktur: number } | null> {
    const tidakTahu = () => null;
    const rute = new Set(kode.map((c) => c.trim().toUpperCase()));
    const [y, m, d] = dateStr.split("-");
    if (rute.size === 0 || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return tidakTahu;
    try {
        const hari = Array.from({ length: Number(d) }, (_, i) => `${String(i + 1).padStart(2, "0")}/${m}/${y}`);
        const cari = await pelangganCabang(kode, principle);
        const nomor = [...new Set(kode.flatMap(c => cari(c)?.customerNo ?? []))];
        const fakturDb = !nomor.length ? [] : await db.select({ number: salesInvoiceCache.number,
            customerNo: salesInvoiceCache.customerNo, total: salesInvoiceCache.totalAmount }).from(salesInvoiceCache)
            .where(and(sql`${salesInvoiceCache.transDate} = ANY(${sql.param(hari)}::text[])`, like(salesInvoiceCache.number, "INV%"),
                sql`${salesInvoiceCache.customerNo} = ANY(${sql.param(nomor)}::text[])`));
        // Satu nomor faktur sekali (baris cache kembar tidak menggandakan total).
        const per = new Map<string, Map<string, number>>();
        for (const f of fakturDb) {
            const k = kodeJksUntuk(f.customerNo ?? "").find((x) => rute.has(x));
            if (!k) continue;
            const x = per.get(k) ?? new Map<string, number>();
            x.set(f.number ?? "", f.total ?? 0);
            per.set(k, x);
        }
        return (c: string) => {
            if (!cari(c)) return null;
            const x = per.get(c.trim().toUpperCase());
            return { total: x ? [...x.values()].reduce((a, b) => a + b, 0) : 0, faktur: x?.size ?? 0 };
        };
    } catch {
        return tidakTahu;
    }
}

/**
 * Limit kredit toko (owner 14 Nov 2026, "tambahkan juga limitnya"): pelanggan Accurate yang cabangnya = principal rute dan kodenya = kode toko
 * rute persis atau + akhiran cabang (pola sama dengan realisasiBulanToko). limit = customer.credit_limit_amount bila credit_limit_enabled, selain
 * itu null (tidak diatur di Accurate); piutang = customer.balance (saldo sinkron terakhir, bukan saat ini). Lebih dari satu pelanggan aktif
 * untuk kode yang sama = nominal disembunyikan sampai diperiksa. Kembali = pencari kode -> LimitToko | null; null (tidak tampil) bila principal bukan nama cabang
 * Accurate, toko tanpa pelanggan cabang, atau kueri gagal — angka ini tambahan, rute/kunjungan tetap termuat.
 */
async function limitToko(kode: string[], principle: string): Promise<(c: string) => LimitToko | null> {
    try {
        const cari = await pelangganCabang(kode, principle);
        return (c: string) => {
            const r = cari(c);
            return r ? { limit: r.aktif && r.limit != null ? r.limit : null, piutang: r.piutang ?? null } : null;
        };
    } catch {
        return () => null;
    }
}

/**
 * Pelanggan Accurate (cache customer) untuk kode toko rute di cabang principal (owner 14 Nov 2026; dipakai limitToko + nota belum lunas
 * 16 Nov): cabang = principal rute, kode = kode toko persis atau + akhiran cabang ("C-1" -> "C-1-KN"). Hanya satu pelanggan aktif boleh dipakai.
 * Beberapa kecocokan dikembalikan sebagai null agar saldo tidak tercampur.
 * Melempar bila kueri gagal (pemanggil memutuskan tampil/tidak).
 */
// Batasi kerja bersamaan per divisi. Gabungkan permintaan yang berdekatan, tanpa menyimpan saldo setelah pembacaan.
type PelangganCabangRow = { id: number; customerNo: string; branchId: number | null; kategori: string | null; aktif: boolean | null; limit: number | null; piutang: number | null };
/** Pencari kode -> pelanggan cabang (null = tidak dipakai), plus `status` identitas kode itu (P0.2; null = kode di luar permintaan pemanggil). */
type Pencari = ((c: string) => PelangganCabangRow | null) & { status: (c: string) => StatusPelanggan | null };
const kumpulan = new Map<string, { kode: Set<string>; hasil: Promise<Pencari> }>();
export async function pelangganCabang(kode: string[], principle: string): Promise<Pencari> {
    const p = principle.trim().toUpperCase();
    const sendiri = new Set(kode.map(c => c.trim().toUpperCase()));
    let batch = kumpulan.get(p);
    if (!batch) {
        const semua = new Set<string>();
        const hasil = new Promise<void>(r => setTimeout(r, 6)).then(() => {
            kumpulan.delete(p);
            return bacaPelangganCabang([...semua], p);
        });
        batch = { kode: semua, hasil };
        kumpulan.set(p, batch);
    }
    for (const c of sendiri) batch.kode.add(c);
    const cari = await batch.hasil;
    const milik = (c: string) => sendiri.has(c.trim().toUpperCase());
    return Object.assign((c: string) => milik(c) ? cari(c) : null, { status: (c: string) => milik(c) ? cari.status(c) : null });
}

async function bacaPelangganCabang(kode: string[], principle: string): Promise<Pencari> {
    const rute = new Set(kode.map((c) => c.trim().toUpperCase()));
    const p = principle.trim().toUpperCase();
    const per = new Map<string, PelangganCabangRow>();
    // P0.2: kandidat dari SEMUA divisi, termasuk yang nonaktif, hanya untuk status identitas (constants.ts statusPelanggan). Pencari tetap memakai
    // pelanggan AKTIF di divisi bernama principal itu dengan aturan ganda yang sama persis seperti sebelumnya.
    const calon = new Map<string, CalonPelanggan[]>();
    if (rute.size > 0) {
        const no = sql`upper(btrim(${customer.customerNo}))`;
        const dasar = sql`regexp_replace(${no}, '-[^-]+$', '')`;
        const rows = await db.select({ id: customer.id, customerNo: customer.customerNo, branchId: customer.branchId, kategori: customer.categoryName, aktif: customer.creditLimitEnabled,
            limit: customer.creditLimitAmount, piutang: customer.balance, divisi: sql<string>`upper(btrim(${branch.name}))`,
            sah: sql<boolean>`(${branch.suspended} is not true and ${customer.suspended} is not true)` }).from(customer)
            .innerJoin(branch, eq(branch.id, customer.branchId))
            .where(sql`(${no} = ANY(${sql.param([...rute])}::text[]) OR ${dasar} = ANY(${sql.param([...rute])}::text[]))`);
        const ganda = new Set<string>();
        for (const r of rows) {
            const nomor = (r.customerNo ?? "").trim().toUpperCase();
            for (const k of kodeJksUntuk(nomor)) {
                if (!rute.has(k)) continue;
                calon.set(k, [...(calon.get(k) ?? []), { customerNo: nomor, divisi: r.divisi ?? "", aktif: r.sah === true }]);
                if (r.divisi !== p || r.sah !== true || ganda.has(k)) continue;
                if (per.has(k)) { ganda.add(k); per.delete(k); continue; }
                per.set(k, { id: Number(r.id), customerNo: r.customerNo, branchId: r.branchId, kategori: r.kategori, aktif: r.aktif, limit: r.limit, piutang: r.piutang });
            }
        }
    }
    return Object.assign((c: string): PelangganCabangRow | null => per.get(c.trim().toUpperCase()) ?? null,
        { status: (c: string): StatusPelanggan => statusPelanggan(calon.get(c.trim().toUpperCase()) ?? [], p) });
}

/**
 * Radius check-in/check-out (owner 14 Nov 2026; lib/form-kontrol/radius.ts): titik salesman vs titik toko (toko_koordinat, kode lengkap lalu
 * tanpa akhiran cabang). Toko tanpa titik = dalam (tanpa radius; titiknya bahan Antrean perbaikan lokasi).
 */
export async function cekRadiusKunjungan(custCode: string, sales: { lat: number; lng: number; accuracy?: number | null }): Promise<HasilRadius> {
    return periksaRadius(sales, (await titikToko([custCode]))(custCode) ?? null);
}

/** Pengajuan lokasi ke IT yang ditulis BERSAMA check-in/check-out di luar radius (satu transaksi). */
export type AjuanLokasi = {
    tahap: "checkin" | "checkout"; lat: number; lng: number; akurasi: number; titikLat: number; titikLng: number; statusTitik: StatusTitik;
    jarakM: number; radiusM: number; alasan: string; diajukanOleh: string | null;
};
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
async function tulisAjuan(tx: Tx, k: KunciKunjungan, a: AjuanLokasi) {
    const isi = { lat: a.lat, lng: a.lng, akurasi: a.akurasi, titikLat: a.titikLat, titikLng: a.titikLng, statusTitik: a.statusTitik, jarakM: a.jarakM,
        radiusM: a.radiusM, alasan: a.alasan, diajukanOleh: a.diajukanOleh };
    await tx.insert(pengajuanLokasi).values({ id: randomUUID(), salesCode: k.salesCode, custCode: k.custCode, principle: k.principle, tanggal: k.date,
        tahap: a.tahap, ...isi, status: "menunggu" })
        .onConflictDoUpdate({ target: [pengajuanLokasi.salesCode, pengajuanLokasi.custCode, pengajuanLokasi.principle, pengajuanLokasi.tanggal, pengajuanLokasi.tahap],
            set: { ...isi, diajukanPada: sql`now()` },
            // Keputusan IT (disetujui/ditolak) tidak terhapus oleh pengajuan ulang di tahap yang sama; kunjungannya tetap tersimpan.
            setWhere: eq(pengajuanLokasi.status, "menunggu") });
}

// ── Penjaga tulis kunjungan (FK-MSM3) ───────────────────────────────────────

/**
 * `penulis` = siapa menulis (dari sesi, oleh route): salesman pemilik rute (`pemilik`) dan hari ini WITA server — hanya untuk kalimat
 * penolakan (peninjau A R-4: saran "tambahkan lewat Kunjungan luar rute" hanya bisa diikuti pemilik, hari ini).
 */
export type KunciKunjungan = { salesCode: string; custCode: string; principle: string; date: string; penulis?: { pemilik: boolean; hariIni: string } };
/** Hasil tulis kunjungan: id baris, atau penolakan berkode (route → jawabGalat). */
export type HasilTulisKunjungan = { id: string } | { galat: GalatOrder };
/** Kunci unik baris AO (idx_ao_unique) — target ON CONFLICT check-in/status. */
const KUNCI_AO = [aoControlDaily.salesCode, aoControlDaily.custCode, aoControlDaily.principle, aoControlDaily.date];

/**
 * FK-MSM3 (peninjau A R-D1, owner 13 Okt 2026): check-in, status AO, dan merchandising hanya untuk toko di RUTE salesman pada `date` —
 * baris JKS aktif hari + pola minggu tanggal itu (kode PERSIS, saringan sama dengan getTodayRoute), atau kunjungan luar rute BELUM batal.
 * Baris luar rute dikunci FOR SHARE di transaksi tulis pemanggil, sehingga berserialisasi dengan batalLuarRute (FOR UPDATE): batal lebih
 * dulu → kunci ini membaca ulang baris yang sudah batal → 409; tulis lebih dulu → batal menunggu commit lalu melihat baris AO/merchandising
 * → 409 SUDAH_DIKUNJUNGI. Tanpa ini tulis dari halaman basi meninggalkan baris AO yatim (tanpa kartu rute, tanpa nama di Dashboard SPV).
 * Tidak di rute → 409 KUNJUNGAN_DIBATALKAN (toko itu punya kunjungan luar rute tanggal itu yang sudah dibatalkan) / BUKAN_RUTE_HARI_INI.
 * Toko JKS hari itu: satu SELECT tanpa kunci (perilaku lama).
 * Owner 13 Okt (peninjau A R-3): toko yang SUDAH punya baris AO salesman ini pada tanggal itu tetap lolos — status/merchandising lanjutan
 * sesudah check-in tidak putus bila JKS dipindah hari di tengah kunjungan. Aman terhadap batal: batal menolak toko yang punya baris AO.
 */
export async function galatBukanRute(q: Pick<typeof db, "select">, d: KunciKunjungan): Promise<GalatOrder | null> {
    const hari = DAY_TO_HARI[parseDateString(d.date).getDay()];
    if (hari) {
        const [j] = await q.select({ id: jksMaster.id }).from(jksMaster).where(and(eq(jksMaster.salesCode, d.salesCode),
            eq(jksMaster.principle, d.principle), eq(jksMaster.custCode, d.custCode), hariIni(hari), polaMinggu(d.date),
            eq(jksMaster.isActive, true))).limit(1);
        if (j) return null;
    }
    const k = kunjunganLuarRute;
    const kunci = and(eq(k.salesCode, d.salesCode), eq(k.custCode, d.custCode), eq(k.principle, d.principle), eq(k.tanggal, d.date));
    const [aktif] = await q.select({ id: k.id }).from(k).where(and(kunci, isNull(k.dibatalkanPada))).for("share").limit(1);
    if (aktif) return null;
    const [ao] = await q.select({ id: aoControlDaily.id }).from(aoControlDaily).where(and(eq(aoControlDaily.salesCode, d.salesCode),
        eq(aoControlDaily.custCode, d.custCode), eq(aoControlDaily.principle, d.principle), eq(aoControlDaily.date, d.date))).limit(1);
    if (ao) return null;
    const [batal] = await q.select({ custName: k.custName }).from(k).where(and(kunci, isNotNull(k.dibatalkanPada))).limit(1);
    const [jks] = batal ? [] : await q.select({ custName: jksMaster.custName }).from(jksMaster).where(eq(jksMaster.custCode, d.custCode)).limit(1);
    const tgl = tanggalPanjang(d.date);
    const hariIniPenulis = d.penulis?.hariIni;
    const saran = d.penulis?.pemilik && d.date === hariIniPenulis
        ? (batal ? "Bila toko ini memang dikunjungi, tambahkan lagi lewat Kunjungan luar rute." : "Tambahkan dulu lewat Kunjungan luar rute di Rute hari ini.")
        : hariIniPenulis && d.date !== hariIniPenulis
            ? "Kunjungan luar rute hanya bisa ditambah pada hari kunjungannya sendiri, jadi tanggal ini tidak bisa dilengkapi lewat luar rute."
            : "Hanya salesman pemilik rute yang bisa menambahkannya sebagai kunjungan luar rute.";
    return batal
        ? { status: 409, kode: "KUNJUNGAN_DIBATALKAN", error: `Kunjungan luar rute ${batal.custName} pada ${tgl} sudah dibatalkan, jadi tidak dicatat. ${saran}` }
        : { status: 409, kode: "BUKAN_RUTE_HARI_INI", error: `${jks?.custName ? `${jks.custName} (${d.custCode})` : `Toko ${d.custCode}`} tidak ada di rute ${d.salesCode} (${d.principle}) pada ${tgl}, jadi tidak dicatat. ${saran}` };
}

/**
 * Penjaga yang sama untuk layar Kunjungan (GET visit, peninjau B R-1): toko di luar rute tanggal itu ditolak SEBELUM salesman mengambil foto
 * check-in (dulu foto terunggah dulu, baru check-in 409). Di luar transaksi: FOR SHARE dilepas seketika; tulis tetap menjaga sendiri.
 */
export function cekRuteKunjungan(d: KunciKunjungan): Promise<GalatOrder | null> {
    return galatBukanRute(db, d);
}

// ── AO Control ───────────────────────────────────────────────────────────────

export async function upsertAoControl(data: KunciKunjungan & {
    status: AoStatus; isVisited?: boolean; noOrderReasonCode?: string | null;
    noOrderNote?: string | null; createdBy?: string;
    /**
     * Dua tipe sales (owner 13 Nov 2026): nomor order di SISTEM PRINCIPAL untuk salesman `sumber_order = principal`, disimpan di kolom
     * ao_control_daily.invoice_number (sebelumnya tidak dipakai). undefined = tidak diubah; status selain ORDER mengosongkannya.
     */
    nomorOrderPrincipal?: string | null;
    /** Hasil dari layar kunjungan: ORDER sekaligus menyelesaikan ordernya. Status yang ditandai di Rute hari ini atau dikoreksi Admin tidak. */
    dariKunjungan?: boolean;
    /** Hasil tagih nota belum lunas (owner 16 Nov 2026; 0044): undefined = tidak diubah, null = dikosongkan. */
    tagihan?: Tagihan | null;
    /** Kondisi toko (Q1048; 0056): undefined = tidak diubah. Tidak pernah menonaktifkan pelanggan. */
    kondisi?: { kode: string; catatan: string | null } | null;
    /** Hasil cek outlet NKA (Q1154; 0056) yang SUDAH diperiksa (periksaCekOutlet). Terisi = tujuan cek_outlet; selain itu tujuan dikosongkan. */
    cekOutlet?: CekOutlet[] | null;
    /** Kunjungan susulan: hasil kunjungan di server tetap, yang diperbarui hanya hasil tagihnya. */
    hanyaTagih?: boolean;
}): Promise<HasilTulisKunjungan> {
    const now = new Date();
    const [yearStr] = data.date.split("-");
    const periodYear = parseInt(yearStr, 10);
    const periodMonth = parseInt(data.date.split("-")[1], 10);

    return db.transaction(async (tx) => {
        const galat = await galatBukanRute(tx, data);
        if (galat) return { galat };
        // Peninjau A R-2: satu INSERT … ON CONFLICT (idx_ao_unique), bukan SELECT lalu INSERT — check-in + status serentak pada toko tanpa
        // baris AO dulu berakhir 23505 → 500. Yang diperbarui hanya kolom STATUS; check-in/check-out tidak disentuh; is_visited tanpa nilai
        // = tetap (dulu ditimpa null sesudah check-in menulis true).
        const order = data.status === "ordered" || data.status === "active";
        // Barang pesanan tidak diinput di web (owner 28 Des 2026): langkah order selesai bersama hasilnya, tanpa halaman order.
        const selesai = order && data.dariKunjungan === true, [profil] = selesai ? await tx.select({ sumberOrder: salesProfile.sumberOrder }).from(salesProfile).where(eq(salesProfile.salesCode, data.salesCode)).limit(1) : [];
        const ref = !selesai ? null : profil?.sumberOrder === "principal" ? REF_PRINCIPAL : INPUT_WEB_JKS ? null : REF_KUNJUNGAN, lamaRef = aoControlDaily.orderRef;
        const nomor = !order ? null : data.nomorOrderPrincipal === undefined ? undefined : (data.nomorOrderPrincipal?.trim() || null);
        const t = data.tagihan;
        const bayar = t?.status === "tertagih" ? t : null;
        const tagih = t === undefined ? {} : {
            tagihStatus: t?.status ?? null,
            tagihNominal: bayar?.nominal ?? null,
            tagihAlasan: t?.status === "tidak_tertagih" ? t.alasan : null,
            tagihCatatan: t?.catatan ?? null,
            // Tagih per nota (0047): semua NULL bila bukan tertagih (CHECK ao_control_daily_tagih_bayar).
            tagihNota: bayar?.nota ?? null,
            tagihCara: bayar?.cara ?? null,
            tagihFotoUrl: bayar?.fotoUrl ?? null,
            tagihGiroNomor: bayar?.giroNomor ?? null,
            tagihGiroJatuhTempo: bayar?.giroJatuhTempo ?? null,
            // P0.4 (0052): daftar instrumen; layar lama tanpa daftar = NULL (instrumen dibangun dari rincian nota).
            tagihPembayaran: bayar?.pembayaran ?? null,
        };
        const kunjungan = { tujuan: data.cekOutlet ? "cek_outlet" : null,
            ...(data.kondisi === undefined ? {} : { kondisiToko: data.kondisi?.kode ?? null, kondisiCatatan: data.kondisi?.catatan ?? null }) };
        if (data.cekOutlet) {
            const isi = { isi: data.cekOutlet, dibuatOleh: data.createdBy ?? "", diperbaruiPada: now }, c = cekOutletKunjungan;
            await tx.insert(c).values({ id: randomUUID(), salesCode: data.salesCode, custCode: data.custCode, principle: data.principle, tanggal: data.date, ...isi })
                .onConflictDoUpdate({ target: [c.salesCode, c.custCode, c.principle, c.tanggal], set: isi });
        }
        const [row] = await tx.insert(aoControlDaily).values({
            id: randomUUID(), salesCode: data.salesCode, custCode: data.custCode,
            principle: data.principle, date: data.date,
            periodMonth, periodYear,
            status: data.status, isVisited: data.isVisited ?? null,
            noOrderReasonCode: data.noOrderReasonCode ?? null,
            noOrderNote: data.noOrderNote ?? null,
            invoiceNumber: nomor ?? null, orderRef: ref, orderDicatatPada: ref ? now : null,
            ...tagih, ...kunjungan,
            autoMatched: false, source: "manual",
            createdBy: data.createdBy ?? null,
            createdAt: now, updatedAt: now,
        }).onConflictDoUpdate({ target: KUNCI_AO, set: data.hanyaTagih ? { ...tagih, updatedAt: now } : {
            status: data.status,
            isVisited: sql`coalesce(excluded.is_visited, ao_control_daily.is_visited)`,
            noOrderReasonCode: data.noOrderReasonCode ?? null,
            noOrderNote: data.noOrderNote ?? null,
            ...(nomor === undefined ? {} : { invoiceNumber: nomor }),
            ...tagih, ...kunjungan,
            // Order kunjungan (0043): hasil bukan ORDER = langkah Order tidak lagi selesai; order_ref TETAP sebagai jejak (order Web Sales yang
            // sudah terkirim tidak batal karena status diubah). Kembali ke ORDER = halaman order dibuka lagi (bila barangnya diinput di web).
            ...(!order ? { orderDicatatPada: null } : !ref ? {} : { orderDicatatPada: sql`coalesce(${aoControlDaily.orderDicatatPada}, ${now})`,
                orderRef: sql`CASE WHEN ${lamaRef} IS NULL THEN ${ref} WHEN ${ref} = ANY(string_to_array(${lamaRef}, ',')) THEN ${lamaRef} ELSE ${lamaRef} || ',' || ${ref} END` }),
            updatedAt: now,
        } }).returning({ id: aoControlDaily.id });
        return { id: row.id };
    });
}

export async function getAoForDate(salesCode: string, principle: string, dateStr: string) {
    return db.select().from(aoControlDaily).where(
        and(
            salesCode ? eq(aoControlDaily.salesCode, salesCode) : undefined,
            principle ? eq(aoControlDaily.principle, principle) : undefined,
            eq(aoControlDaily.date, dateStr),
        )
    );
}

// ── Reasons ──────────────────────────────────────────────────────────────────

// ponytail: kode di NO_ORDER_REASONS yang belum ada barisnya di DB (mis. R15 Toko tutup) ikut
// tampil tanpa migrasi data; baris DB (termasuk yang dinonaktifkan) tetap menang.
export async function getReasons() {
    const rows = await db.select().from(noOrderReason).orderBy(asc(noOrderReason.sortOrder));
    const inDb = new Set(rows.map((r) => r.reasonCode));
    return [...rows.filter((r) => r.isActive), ...NO_ORDER_REASONS.filter((r) => !inDb.has(r.reasonCode))]
        .sort((a, b) => a.sortOrder - b.sortOrder);
}

// ── Merchandising ─────────────────────────────────────────────────────────────

export async function saveMerchandising(data: KunciKunjungan & {
    produkJelas: boolean; displayRapi: boolean; dibersihkan: boolean;
    ditataulang: boolean; posisiMudah: boolean; semuaSku: boolean;
    photoUrl?: string | null; stepPhotos?: Record<string, string> | null; note?: string | null;
    /** Penawaran item super (owner 13 Nov 2026) yang SUDAH diperiksa route (item-super.ts periksaTawaran); ditulis di transaksi yang sama. */
    tawaran?: { kodeBarang: string; namaBarang: string; ditawarkan: boolean; dipesan: boolean | null; alasan: string | null; catatan: string | null }[];
    dibuatOleh?: string;
}): Promise<HasilTulisKunjungan> {
    const values = {
        produkJelas: data.produkJelas, displayRapi: data.displayRapi,
        dibersihkan: data.dibersihkan, ditataulang: data.ditataulang,
        posisiMudah: data.posisiMudah, semuaSku: data.semuaSku,
        photoUrl: data.photoUrl ?? null,
        stepPhotos: data.stepPhotos ?? null,
        note: data.note ?? null,
    };

    return db.transaction(async (tx) => {
        // Dua simpan kunjungan yang sama bersamaan (ketuk dua kali, antrean + layar): yang kedua menunggu lalu memperbarui baris yang sama.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('merchandising'), hashtext(${[data.salesCode, data.custCode, data.principle, data.date].join("|")}))`);
        const galat = await galatBukanRute(tx, data);
        if (galat) return { galat };
        await tulisTawaran(tx, data, data.tawaran ?? [], data.dibuatOleh ?? "");
        const existing = await tx.select({ id: merchandisingCheck.id })
            .from(merchandisingCheck)
            .where(and(
                eq(merchandisingCheck.salesCode, data.salesCode),
                eq(merchandisingCheck.custCode, data.custCode),
                eq(merchandisingCheck.principle, data.principle),
                eq(merchandisingCheck.date, data.date),
            )).limit(1);

        if (existing.length > 0) {
            await tx.update(merchandisingCheck).set(values)
                .where(eq(merchandisingCheck.id, existing[0].id));
            return { id: existing[0].id };
        }

        const id = randomUUID();
        await tx.insert(merchandisingCheck).values({
            id, salesCode: data.salesCode, custCode: data.custCode,
            principle: data.principle, date: data.date,
            ...values, createdAt: new Date(),
        });
        return { id };
    });
}

type BarisTawaran = { kodeBarang: string; namaBarang: string; ditawarkan: boolean; dipesan: boolean | null; alasan: string | null; catatan: string | null };

/** Upsert penawaran item super satu kunjungan (idx_tis_unik); dipakai langkah Item super, merchandising, dan halaman order. */
async function tulisTawaran(tx: Tx, k: KunciKunjungan, tawaran: readonly BarisTawaran[], oleh: string) {
    for (const t of tawaran) {
        const isi = { namaBarang: t.namaBarang, ditawarkan: t.ditawarkan, dipesan: t.dipesan, alasan: t.alasan, catatan: t.catatan,
            dibuatOleh: oleh, diperbaruiPada: new Date() };
        await tx.insert(tawaranItemSuper).values({ id: randomUUID(), salesCode: k.salesCode, custCode: k.custCode, principle: k.principle,
            tanggal: k.date, kodeBarang: t.kodeBarang, ...isi })
            .onConflictDoUpdate({ target: [tawaranItemSuper.salesCode, tawaranItemSuper.custCode, tawaranItemSuper.principle, tawaranItemSuper.tanggal,
                tawaranItemSuper.kodeBarang], set: isi });
    }
}

/** Langkah Item super kunjungan (jawaban SUDAH diperiksa: periksaTawaran). Toko harus sudah check-in hari itu. */
export async function simpanTawaran(data: KunciKunjungan & { tawaran: readonly BarisTawaran[]; dibuatOleh: string }): Promise<HasilTulisKunjungan> {
    return db.transaction(async (tx) => {
        const galat = await galatBukanRute(tx, data);
        if (galat) return { galat };
        const [ao] = await tx.select({ id: aoControlDaily.id }).from(aoControlDaily).where(and(eq(aoControlDaily.salesCode, data.salesCode), eq(aoControlDaily.custCode, data.custCode),
            eq(aoControlDaily.principle, data.principle), eq(aoControlDaily.date, data.date), isNotNull(aoControlDaily.checkinAt))).for("update").limit(1);
        if (!ao) return { galat: { status: 409, kode: "BELUM_CHECKIN", error: "Toko ini belum check-in hari ini. Check-in dulu, lalu tawarkan item super." } };
        await tulisTawaran(tx, data, data.tawaran, data.dibuatOleh);
        return { id: ao.id };
    });
}

// ── Order kunjungan (owner 14 Nov 2026, 0043) ────────────────────────────────

/**
 * Halaman order kunjungan: penawaran item super (SUDAH diperiksa route: periksaTawaran) + stok toko (periksaStok) untuk kunjungan berstatus
 * ORDER, dalam satu transaksi. `selesai` = langkah Order kunjungan selesai: ref (periksaRefOrder: websales:<id> | principal) DITAMBAHKAN ke
 * ao_control_daily.order_ref + order_dicatat_pada; salesman tipe principal boleh membawa nomor order sistem principal (kolom invoice_number,
 * sama dengan kolom yang dipakai Hasil kunjungan; undefined = tidak diubah). Tidak ada yang dikirim ke Accurate dari sini.
 * Penolakan: toko tidak di rute (galatBukanRute), hasil kunjungan belum / bukan ORDER (409 STATUS_BUKAN_ORDER).
 */
export async function simpanOrderKunjungan(data: KunciKunjungan & {
    tawaran: readonly BarisTawaran[]; stok: readonly IsianStok[]; dibuatOleh: string;
    selesai?: { ref: string; nomorOrderPrincipal?: string | null } | null;
}): Promise<HasilTulisKunjungan> {
    return db.transaction(async (tx) => {
        const galat = await galatBukanRute(tx, data);
        if (galat) return { galat };
        const kunci = and(eq(aoControlDaily.salesCode, data.salesCode), eq(aoControlDaily.custCode, data.custCode),
            eq(aoControlDaily.principle, data.principle), eq(aoControlDaily.date, data.date));
        const [ao] = await tx.select({ id: aoControlDaily.id, status: aoControlDaily.status, orderRef: aoControlDaily.orderRef })
            .from(aoControlDaily).where(kunci).for("update").limit(1);
        if (!ao || (ao.status !== "ordered" && ao.status !== "active")) {
            return { galat: { status: 409, kode: "STATUS_BUKAN_ORDER",
                error: "Hasil kunjungan toko ini belum tersimpan sebagai Order, jadi ordernya belum dicatat. Kembali ke langkah Hasil kunjungan, pilih Order, lalu simpan." } };
        }
        await tulisTawaran(tx, data, data.tawaran, data.dibuatOleh);
        for (const s of data.stok) {
            const isi = { namaBarang: s.namaBarang, stok: s.stok, rataBulan: s.rataBulan, dibuatOleh: data.dibuatOleh, diperbaruiPada: new Date() };
            await tx.insert(stokTokoKunjungan).values({ id: randomUUID(), salesCode: data.salesCode, custCode: data.custCode, principle: data.principle,
                tanggal: data.date, kodeBarang: s.kodeBarang, satuan: s.satuan, ...isi })
                .onConflictDoUpdate({ target: [stokTokoKunjungan.salesCode, stokTokoKunjungan.custCode, stokTokoKunjungan.principle,
                    stokTokoKunjungan.tanggal, stokTokoKunjungan.kodeBarang, stokTokoKunjungan.satuan], set: isi });
        }
        if (data.selesai) {
            const nomor = data.selesai.nomorOrderPrincipal;
            await tx.update(aoControlDaily).set({
                orderRef: gabungRefOrder(ao.orderRef, data.selesai.ref), orderDicatatPada: new Date(), updatedAt: new Date(),
                ...(nomor === undefined ? {} : { invoiceNumber: nomor?.trim() || null }),
            }).where(eq(aoControlDaily.id, ao.id));
        }
        return { id: ao.id };
    });
}

/** Stok toko yang sudah tersimpan untuk satu kunjungan (halaman order dimuat ulang = isian kembali). */
export async function bacaStokKunjungan(k: { salesCode: string; custCode: string; principle: string; date: string }) {
    return db.select({ kodeBarang: stokTokoKunjungan.kodeBarang, satuan: stokTokoKunjungan.satuan, stok: stokTokoKunjungan.stok })
        .from(stokTokoKunjungan).where(and(eq(stokTokoKunjungan.salesCode, k.salesCode), eq(stokTokoKunjungan.custCode, k.custCode),
            eq(stokTokoKunjungan.principle, k.principle), eq(stokTokoKunjungan.tanggal, k.date)));
}

export async function getMerchandisingForDate(salesCode: string, principle: string, dateStr: string) {
    return db.select().from(merchandisingCheck).where(
        and(
            eq(merchandisingCheck.salesCode, salesCode),
            eq(merchandisingCheck.principle, principle),
            eq(merchandisingCheck.date, dateStr),
        )
    );
}

// ── Salesman Daily Report ────────────────────────────────────────────────────

// ponytail: satu sumber agregat — dipakai saveReport (persist) & getReport (preview live).
// totalActive = jumlah toko berstatus "priority".
async function computeReportSummary(salesCode: string, dateStr: string) {
    const aoRows = await db.select().from(aoControlDaily).where(
        and(eq(aoControlDaily.salesCode, salesCode), eq(aoControlDaily.date, dateStr))
    );

    const totalOrder      = aoRows.filter(r => r.status === "ordered" || r.status === "active").length;
    const totalNotOrder   = aoRows.filter(r => r.status === "not_order" && !r.tujuan).length;
    const totalNotVisited = aoRows.filter(tidakDikunjungi).length;
    // Hanya angka live: salesman_daily_report tidak punya kolomnya, jadi laporan yang sudah terkirim tidak memuatnya.
    const totalBelumHasil = aoRows.filter(belumAdaHasil).length;
    const totalActive     = aoRows.filter(r => r.status === "priority").length;

    const reasonSummary: Record<string, number> = {};
    for (const r of aoRows) {
        if (r.noOrderReasonCode) reasonSummary[r.noOrderReasonCode] = (reasonSummary[r.noOrderReasonCode] ?? 0) + 1;
    }

    const date = parseDateString(dateStr);
    const dayName = DAY_TO_HARI[date.getDay()];
    let totalTokoJks = aoRows.length;
    if (dayName) {
        const cnt = await db.select({ count: sql<number>`count(*)` }).from(jksMaster).where(
            and(
                eq(jksMaster.salesCode, salesCode),
                hariIni(dayName),
                polaMinggu(dateStr),
                eq(jksMaster.isActive, true),
            )
        );
        totalTokoJks = cnt[0]?.count ?? aoRows.length;
    }

    return { totalTokoJks, totalOrder, totalActive, totalNotOrder, totalNotVisited, totalBelumHasil, reasonSummary };
}

export async function saveReport(data: {
    salesCode: string; date: string; tindakLanjut: string;
}) {
    const periodYear = parseInt(data.date.split("-")[0], 10);
    const periodMonth = parseInt(data.date.split("-")[1], 10);
    const now = new Date();

    const { totalTokoJks, totalOrder, totalActive, totalNotOrder, totalNotVisited, reasonSummary } =
        await computeReportSummary(data.salesCode, data.date);

    const existing = await db.select({ id: salesmanDailyReport.id })
        .from(salesmanDailyReport)
        .where(and(eq(salesmanDailyReport.salesCode, data.salesCode), eq(salesmanDailyReport.date, data.date)))
        .limit(1);

    if (existing.length > 0) {
        await db.update(salesmanDailyReport).set({
            totalTokoJks, totalOrder, totalActive,
            totalNotOrder, totalNotVisited,
            reasonSummary, tindakLanjut: data.tindakLanjut, submittedAt: now,
        }).where(eq(salesmanDailyReport.id, existing[0].id));
        return existing[0].id;
    }

    const id = randomUUID();
    await db.insert(salesmanDailyReport).values({
        id, salesCode: data.salesCode, date: data.date,
        periodMonth, periodYear,
        totalTokoJks, totalOrder, totalActive,
        totalNotOrder, totalNotVisited,
        reasonSummary, tindakLanjut: data.tindakLanjut, submittedAt: now,
    });
    return id;
}

export async function getReport(salesCode: string, dateStr: string) {
    const saved = await db.select().from(salesmanDailyReport).where(
        and(eq(salesmanDailyReport.salesCode, salesCode), eq(salesmanDailyReport.date, dateStr))
    ).limit(1);
    if (saved.length > 0) return saved;

    // ponytail: belum submit → kirim angka LIVE dari AO (submittedAt:null) biar salesman & SPV
    // lihat progres tanpa nunggu salesman klik submit. Baris sintetis, tidak dipersist.
    const live = await computeReportSummary(salesCode, dateStr);
    return [{
        id: null, salesCode, date: dateStr,
        periodMonth: parseInt(dateStr.split("-")[1], 10),
        periodYear: parseInt(dateStr.split("-")[0], 10),
        ...live,
        tindakLanjut: "", submittedAt: null,
        spvAck: false, spvAckBy: null, spvAckAt: null,
    }];
}

// SPV acknowledge laporan harian salesman. Non-admin: hanya boleh ack anak buahnya
// (salesProfile.spvName/smName == nama supervisor). Return null jika tak berhak / report belum ada.
// ack=false (S5-4a) = batalkan tanda dibaca; cakupan sama. Jejak siapa/kapan (beserta nilai sebelumnya)
// ditulis ke kontrol_audit_log dalam transaksi yang sama (kolom spvAckBy/At ikut dikosongkan saat batal).
export async function acknowledgeReport(data: {
    salesCode: string; date: string; ackBy: string;
    supervisorName?: string | null; isAdmin: boolean; ack?: boolean;
    actorId: string; actorName: string | null;
}): Promise<boolean> {
    if (!data.isAdmin) {
        const prof = await db.select({ spvName: salesProfile.spvName, smName: salesProfile.smName })
            .from(salesProfile).where(eq(salesProfile.salesCode, data.salesCode)).limit(1);
        const p = prof[0];
        const saya = kunciNama(data.supervisorName);
        if (!p || !saya || (kunciNama(p.spvName) !== saya && kunciNama(p.smName) !== saya)) return false;
    }
    const existing = await db.select({ id: salesmanDailyReport.id, spvAckBy: salesmanDailyReport.spvAckBy, spvAckAt: salesmanDailyReport.spvAckAt })
        .from(salesmanDailyReport)
        .where(and(eq(salesmanDailyReport.salesCode, data.salesCode), eq(salesmanDailyReport.date, data.date))).limit(1);
    if (existing.length === 0) return false; // laporan belum disubmit
    const ack = data.ack !== false;
    const prev = existing[0];
    const now = new Date();
    await db.transaction(async (tx) => {
        await tx.update(salesmanDailyReport)
            .set(ack ? { spvAck: true, spvAckBy: data.ackBy, spvAckAt: now } : { spvAck: false, spvAckBy: null, spvAckAt: null })
            .where(eq(salesmanDailyReport.id, prev.id));
        await tx.insert(kontrolAuditLog).values({
            id: randomUUID(), entity: "report", entityId: prev.id, action: ack ? "ack" : "ack_cancel",
            actorId: data.actorId, actorName: data.actorName,
            payload: { salesCode: data.salesCode, date: data.date, prevAckBy: prev.spvAckBy, prevAckAt: prev.spvAckAt },
            createdAt: now,
        });
    });
    return true;
}

// ── Briefing ─────────────────────────────────────────────────────────────────

export async function saveBriefing(data: {
    spvName: string; date: string; session: "pagi" | "sore";
    agenda?: unknown; tokoDialas?: unknown; penyebab?: string; solusi?: string;
    createdBy?: string;
}) {
    const id = randomUUID();
    await db.insert(spvBriefing).values({
        id, spvName: data.spvName.trim(), date: data.date, session: data.session,
        agenda: data.agenda ?? null, tokoDialas: data.tokoDialas ?? null,
        penyebab: data.penyebab ?? null, solusi: data.solusi ?? null,
        createdBy: data.createdBy ?? null, createdAt: new Date(),
    });
    return id;
}

export async function getBriefings(spvName: string, dateStr: string) {
    if (!kunciNama(spvName)) return [];
    return db.select().from(spvBriefing).where(
        and(samaNama(spvBriefing.spvName, spvName), eq(spvBriefing.date, dateStr))
    );
}

// Semua salesCode di bawah satu SPV — untuk RBAC scope SPV.
export async function getSalesCodesForSpv(spvName: string): Promise<string[]> {
    if (!kunciNama(spvName)) return [];
    const rows = await db.select({ salesCode: salesProfile.salesCode })
        .from(salesProfile).where(samaNama(salesProfile.spvName, spvName));
    return rows.map(r => r.salesCode).filter(Boolean) as string[];
}

// Semua salesCode di bawah satu SM — untuk RBAC scope SM.
export async function getSalesCodesForSm(smName: string): Promise<string[]> {
    if (!kunciNama(smName)) return [];
    const rows = await db.select({ salesCode: salesProfile.salesCode })
        .from(salesProfile).where(samaNama(salesProfile.smName, smName));
    return rows.map(r => r.salesCode).filter(Boolean) as string[];
}

// SPV di bawah satu SM + briefing mereka hari itu — untuk Kontrol SM (ganti hardcode).
/** Nama SPV (unik menurut trim + tanpa beda huruf; tampil = ejaan pertama ter-trim) di bawah satu SM. */
export async function getSpvNamesForSm(smName: string): Promise<string[]> {
    if (!kunciNama(smName)) return [];
    const profiles = await db.select({ spvName: salesProfile.spvName })
        .from(salesProfile).where(samaNama(salesProfile.smName, smName)).orderBy(asc(salesProfile.salesCode));
    const unik = new Map<string, string>();
    for (const p of profiles) { const k = kunciNama(p.spvName); if (k && !unik.has(k)) unik.set(k, p.spvName!.trim()); }
    return [...unik.values()];
}

export async function getSmSpvBriefings(smName: string, dateStr: string) {
    const spvNames = await getSpvNamesForSm(smName);
    if (spvNames.length === 0) return [];
    // KC2: cocok trim + tanpa beda huruf, satu baris per SPV (" spv a " dan "SPV A" = satu).
    const briefings = await db.select().from(spvBriefing).where(
        and(eq(spvBriefing.date, dateStr), inArray(sql`upper(trim(${spvBriefing.spvName}))`, spvNames.map(kunciNama)))
    );
    return spvNames.map(name => ({
        spvName: name,
        briefings: briefings.filter(b => kunciNama(b.spvName) === kunciNama(name)).map(b => ({
            session: b.session, penyebab: b.penyebab ?? null, solusi: b.solusi ?? null,
        })),
    }));
}

// ── SM Control ────────────────────────────────────────────────────────────────

export async function saveSmControl(data: {
    smName: string; date: string; spvChecked?: unknown;
    jksChecked?: boolean; fotoChecked?: boolean;
    coachingNote?: string; deviations?: unknown; followUp?: string; createdBy?: string;
}) {
    const id = randomUUID();
    await db.insert(smControl).values({
        id, smName: data.smName.trim(), date: data.date,
        spvChecked: data.spvChecked ?? null,
        jksChecked: data.jksChecked ?? false,
        fotoChecked: data.fotoChecked ?? false,
        coachingNote: data.coachingNote ?? null,
        deviations: data.deviations ?? null,
        followUp: data.followUp ?? null,
        createdBy: data.createdBy ?? null,
        createdAt: new Date(),
    });
    return id;
}

export async function getSmControl(smName: string, dateStr: string) {
    if (!kunciNama(smName)) return [];
    return db.select().from(smControl).where(
        and(samaNama(smControl.smName, smName), eq(smControl.date, dateStr))
    ).orderBy(desc(smControl.createdAt)).limit(1);
}

// ── Frequency ────────────────────────────────────────────────────────────────

export async function getFrequencyData(salesCode: string, principle: string, periodMonth: number, periodYear: number) {
    const jksRows = await db.select().from(jksMaster).where(
        and(
            eq(jksMaster.salesCode, salesCode),
            eq(jksMaster.principle, principle),
            eq(jksMaster.isActive, true),
        )
    );

    if (jksRows.length === 0) return { rows: [], simulation: null };

    const custCodes = jksRows.map(r => r.custCode);
    const aoRows = await db.select({
        custCode: aoControlDaily.custCode,
        count: sql<number>`count(*)`,
    }).from(aoControlDaily).where(
        and(
            eq(aoControlDaily.salesCode, salesCode),
            eq(aoControlDaily.principle, principle),
            eq(aoControlDaily.periodMonth, periodMonth),
            eq(aoControlDaily.periodYear, periodYear),
            inArray(aoControlDaily.custCode, custCodes),
        )
    ).groupBy(aoControlDaily.custCode);

    const visitMap = new Map(aoRows.map(r => [r.custCode, r.count]));

    const rows = jksRows.map(j => ({
        ...j,
        actualVisits: visitMap.get(j.custCode) ?? 0,
        overVisit: (visitMap.get(j.custCode) ?? 0) > j.visitFrequency,
    }));

    const WORK_DAYS = 24, VISITS_PER_DAY = 20;
    const totalSlots = WORK_DAYS * VISITS_PER_DAY;
    const simulation = {
        workDays: WORK_DAYS, visitsPerDay: VISITS_PER_DAY, totalSlots,
        capacity1x: totalSlots,
        capacity2x: Math.floor(totalSlots / 2),
        capacity4x: Math.floor(totalSlots / 4),
    };

    return { rows, simulation };
}

// ── Scope ─────────────────────────────────────────────────────────────────────

export async function getScopeForUser(userId: string) {
    const profile = await db.select().from(salesProfile)
        .where(eq(salesProfile.userId, userId)).limit(1);
    return profile[0] ?? null;
}

export async function getAllSalesProfiles() {
    return db.select().from(salesProfile).orderBy(asc(salesProfile.salesName));
}

/**
 * false = tidak ada profil berkode sales itu (tidak ada yang ditulis). `undefined` = kolom tidak diubah (Supervisor Review 16 Okt: tab
 * Hierarki boleh mengirim No HP saja). noHp sudah kanonik 08… (normalHp) atau null = hapus; CHECK sales_profile_no_hp menjaga di DB.
 */
export async function updateSalesHierarchy(salesCode: string, spvName: string | null | undefined, smName: string | null | undefined,
    noHp?: string | null, sumberOrder?: "accapi" | "principal"): Promise<boolean> {
    // Disimpan ter-trim (butir 5); isian bukan teks/kosong = null.
    const bersih = (v: unknown) => (typeof v === "string" ? v.trim() : "") || null;
    const ditulis = await db.update(salesProfile)
        .set({ ...(spvName !== undefined && { spvName: bersih(spvName) }), ...(smName !== undefined && { smName: bersih(smName) }),
            ...(noHp !== undefined && { noHp }), ...(sumberOrder !== undefined && { sumberOrder }), updatedAt: new Date() })
        .where(eq(salesProfile.salesCode, salesCode)).returning({ id: salesProfile.id });
    return ditulis.length > 0;
}

// ── Check-in / Check-out ──────────────────────────────────────────────────────

// ponytail: heuristik fake-GPS sederhana, FLAG saja (tidak memblok kunjungan).
// accuracy>1000m terdeteksi sekarang. Jarak-dari-toko & GPS-vs-IP butuh koordinat toko / lookup IP
// yang belum tersedia — tambah kalau jksMaster sudah punya lat/lng atau ada provider IP geo.
export function computeGpsFlag(lat: number | null, lng: number | null, accuracy: number | null): string | null {
    const flags: string[] = [];
    if (lat === null || lng === null) flags.push("tanpa_lokasi");
    if (accuracy !== null && accuracy > 1000) flags.push("akurasi_rendah");
    return flags.length ? flags.join(",") : null;
}

export async function saveCheckin(data: KunciKunjungan & {
    photoUrl: string; createdBy?: string;
    /** Akun yang check-in (0057): Sales pemilik, pengganti sementara, atau SPV/Admin. */
    petugas?: { id: string; nama: string };
    lat?: number | null; lng?: number | null; accuracy?: number | null;
    /** Di luar radius titik toko (owner 14 Nov 2026): pengajuan ke IT ditulis di transaksi yang sama. */
    ajuan?: AjuanLokasi;
    /** Mode luring (owner 12 Des 2026): kiriman tertunda. `waktu` = jam perangkat yang sah (lib/form-kontrol/luring) atau null; `tiba` = jam tiba di
     *  server bila bukan sekarang (kunjungan susulan yang disahkan kemudian). */
    luring?: { waktu: Date | null; tiba?: Date };
    /** Izin Admin lokasi_bebas (owner 12 Des 2026): tanpa koordinat, gps_flag `lokasi_bebas` (bukan "tanpa_lokasi"). */
    lokasiBebas?: boolean;
    /** Akun Sales (owner 28 Des 2026): ditolak selama kunjungan lain miliknya hari itu belum check-out. */
    satuPerSatu?: { menungguKirim: readonly string[] };
}): Promise<HasilTulisKunjungan> {
    const now = new Date();
    const checkinAt = data.luring?.waktu ?? now, checkinTerkirimAt = data.luring ? data.luring.tiba ?? now : null;
    const periodYear = parseInt(data.date.split("-")[0], 10);
    const periodMonth = parseInt(data.date.split("-")[1], 10);
    const lat = data.lat ?? null, lng = data.lng ?? null, accuracy = data.accuracy ?? null;
    const gpsFlag = data.lokasiBebas ? "lokasi_bebas" : computeGpsFlag(lat, lng, accuracy);

    return db.transaction(async (tx) => {
        const galat = await galatBukanRute(tx, data);
        if (galat) return { galat };
        if (data.satuPerSatu && data.petugas) {
            await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('kunjungan_petugas'), hashtext(${data.petugas.id}))`);
            const boleh = new Set([kunciKunjungan(data), ...data.satuPerSatu.menungguKirim]);
            const lain = (await kunjunganTerbuka(tx, data.petugas.id, data.date)).find((k) => !boleh.has(kunciKunjungan(k)));
            if (lain) return { galat: { status: 409, kode: "KUNJUNGAN_BELUM_SELESAI", error: `Kunjungan di ${namaSaja(lain.custName)} belum check-out. Selesaikan dulu, baru check-in di toko ini.` } };
        }
        // Peninjau A R-2: INSERT … ON CONFLICT (idx_ao_unique); yang diperbarui hanya kolom CHECK-IN — status/alasan milik upsertAoControl.
        const [row] = await tx.insert(aoControlDaily).values({
            id: randomUUID(), salesCode: data.salesCode, custCode: data.custCode,
            principle: data.principle, date: data.date,
            periodMonth, periodYear,
            status: "not_visited", isVisited: true,
            checkinAt, checkinTerkirimAt, checkinPhotoUrl: data.photoUrl || null,
            checkinLat: lat, checkinLng: lng, checkinAccuracy: accuracy, gpsFlag,
            noOrderReasonCode: null, noOrderNote: null,
            checkoutAt: null, checkoutPhotoUrl: null,
            autoMatched: false, source: "manual",
            petugasId: data.petugas?.id ?? null, petugasNama: data.petugas?.nama ?? null,
            createdBy: data.createdBy ?? null, createdAt: now, updatedAt: now,
        }).onConflictDoUpdate({ target: KUNCI_AO, set: {
            petugasId: data.petugas?.id ?? null, petugasNama: data.petugas?.nama ?? null,
            checkinAt, checkinTerkirimAt, checkinPhotoUrl: data.photoUrl || null,
            checkinLat: lat, checkinLng: lng, checkinAccuracy: accuracy, gpsFlag,
            isVisited: true, updatedAt: now,
        } }).returning({ id: aoControlDaily.id });
        if (data.ajuan) await tulisAjuan(tx, data, data.ajuan);
        return { id: row.id };
    });
}

/** Jawaban check-out tanpa check-in (BL-28). Diekspor untuk tes. */
export const BELUM_CHECKIN: GalatOrder = { status: 409, kode: "BELUM_CHECKIN", error: "Toko ini belum check-in hari ini. Check-in dulu, lalu check-out." };

export async function saveCheckout(data: {
    salesCode: string; custCode: string; principle: string; date: string;
    photoUrl: string;
    /** Owner 14 Nov 2026: GPS wajib saat check-out (route memeriksa lewat lib/form-kontrol/gps.ts periksaGps); null = izin Admin lokasi_bebas. */
    lat: number | null; lng: number | null; accuracy: number | null;
    /** Di luar radius titik toko: pengajuan ke IT ditulis di transaksi yang sama. */
    ajuan?: AjuanLokasi;
    /** Mode luring (owner 12 Des 2026): seperti saveCheckin; jam perangkat check-out tidak pernah sebelum check-in tersimpan. */
    luring?: { waktu: Date | null; tiba?: Date };
}): Promise<{ galat: GalatOrder } | null> {
    const now = new Date();
    const w = data.luring?.waktu;
    return db.transaction(async (tx) => {
        // BL-28 (owner 17 Nov 2026): check-out hanya untuk kunjungan yang SUDAH check-in. Dulu UPDATE tanpa syarat —
        // tanpa baris AO tidak ada yang berubah tetapi jawabannya tetap sukses, dan pengajuan lokasi tetap tertulis.
        const kena = await tx.update(aoControlDaily).set({
            checkoutAt: w ? sql`GREATEST(${w.toISOString()}::timestamp, ${aoControlDaily.checkinAt})` : now, checkoutTerkirimAt: data.luring ? data.luring.tiba ?? now : null,
            checkoutPhotoUrl: data.photoUrl || null, updatedAt: now,
            checkoutLat: data.lat, checkoutLng: data.lng, checkoutAccuracy: data.accuracy,
        }).where(and(
            eq(aoControlDaily.salesCode, data.salesCode),
            eq(aoControlDaily.custCode, data.custCode),
            eq(aoControlDaily.principle, data.principle),
            eq(aoControlDaily.date, data.date),
            isNotNull(aoControlDaily.checkinAt),
        )).returning({ id: aoControlDaily.id });
        if (!kena.length) return { galat: BELUM_CHECKIN };
        if (data.ajuan) await tulisAjuan(tx, data, data.ajuan);
        return null;
    });
}

// ── Visit detail ──────────────────────────────────────────────────────────────

export async function getVisitDetail(
    salesCode: string, custCode: string, principle: string, dateStr: string
) {
    const [storeRows, aoRows, merchRows] = await Promise.all([
        db.select().from(jksMaster).where(
            and(
                eq(jksMaster.salesCode, salesCode),
                eq(jksMaster.custCode, custCode),
                eq(jksMaster.principle, principle),
            )
        ).limit(1),
        db.select().from(aoControlDaily).where(
            and(
                eq(aoControlDaily.salesCode, salesCode),
                eq(aoControlDaily.custCode, custCode),
                eq(aoControlDaily.principle, principle),
                eq(aoControlDaily.date, dateStr),
            )
        ).limit(1),
        db.select().from(merchandisingCheck).where(
            and(
                eq(merchandisingCheck.salesCode, salesCode),
                eq(merchandisingCheck.custCode, custCode),
                eq(merchandisingCheck.principle, principle),
                eq(merchandisingCheck.date, dateStr),
            )
        ).limit(1),
    ]);

    let store: (typeof storeRows[number] & { luarRute?: boolean }) | undefined = storeRows[0];
    if (!store) {
        // FK-MSM2: toko tidak di JKS → kunjungan luar rute salesman ini pada TANGGAL itu (tanpa baris luar rute = tetap "tidak ditemukan").
        const [l] = await db.select({ k: kunjunganLuarRute, salesName: salesProfile.salesName }).from(kunjunganLuarRute)
            .leftJoin(salesProfile, eq(salesProfile.salesCode, kunjunganLuarRute.salesCode))
            .where(and(eq(kunjunganLuarRute.salesCode, salesCode), eq(kunjunganLuarRute.custCode, custCode),
                eq(kunjunganLuarRute.principle, principle), eq(kunjunganLuarRute.tanggal, dateStr), isNull(kunjunganLuarRute.dibatalkanPada))).limit(1);
        if (l) store = { id: l.k.id, salesCode, salesName: l.salesName ?? "", custCode, custName: l.k.custName, market: null, alamat: l.k.alamat,
            kota: null, hariKunjungan: null, mingguPattern: "all", area: null, rayon: null, principle, channel: "", visitFrequency: 0, isActive: true,
            createdAt: l.k.dibuatPada, updatedAt: l.k.dibuatPada, luarRute: true, ...INFO_JKS_KOSONG };
    }
    if (!store) return null;
    // Dua tipe sales (owner 13 Nov 2026): `principal` = order diinput di sistem principal → langkah Hasil kunjungan meminta nomor order principal.
    const [[profil], titik, realisasi, limit, stok, identitas, [cek]] = await Promise.all([
        db.select({ sumberOrder: salesProfile.sumberOrder }).from(salesProfile).where(eq(salesProfile.salesCode, salesCode)).limit(1),
        titikToko([custCode]),
        realisasiBulanToko([custCode], principle, dateStr),
        limitToko([custCode], principle),
        bacaStokKunjungan({ salesCode, custCode, principle, date: dateStr }),
        isKodeNoo(custCode) ? null : pelangganCabang([custCode], principle).catch(() => null),
        db.select({ isi: cekOutletKunjungan.isi }).from(cekOutletKunjungan).where(and(eq(cekOutletKunjungan.salesCode, salesCode), eq(cekOutletKunjungan.custCode, custCode),
            eq(cekOutletKunjungan.principle, principle), eq(cekOutletKunjungan.tanggal, dateStr))).limit(1),
    ]);
    return {
        store,
        /** Outlet NKA (kategori pelanggan Accurate): kunjungan boleh berupa cek outlet (Q1154). */
        nka: (identitas?.(custCode)?.kategori ?? "").trim().toUpperCase() === "NKA",
        cekOutlet: cek?.isi ?? null,
        ao: aoRows[0] ?? null,
        merch: merchRows[0] ?? null,
        sumberOrder: (profil?.sumberOrder === "principal" ? "principal" : "accapi") as "principal" | "accapi",
        /** Titik toko (toko_koordinat) + status radius (fix 100 m / validasi 150 m) untuk tombol Google Maps; null = cari alamat, tanpa radius. */
        titik: titik(custCode) ?? null,
        /** Realisasi faktur Accurate bulan berjalan s.d. tanggal kunjungan (owner 14 Nov 2026). */
        realisasi: realisasi(custCode),
        /** Limit kredit toko di cabang principal (limitToko); null = tidak diketahui (tidak tampil). */
        limit: limit(custCode),
        /** Stok toko yang sudah dicatat di halaman order kunjungan ini (0043). */
        stok,
        /** P0.2: status identitas toko terhadap pelanggan Accurate (constants.ts statusPelanggan); null = NOO / tidak terbaca (tidak tampil). */
        statusPelanggan: identitas?.status(custCode) ?? null,
    };
}

// ── SPV Dashboard ─────────────────────────────────────────────────────────────

export async function getSpvDashboard(spvName: string, dateStr: string) {
    if (!kunciNama(spvName)) return [];
    const profiles = await db.select().from(salesProfile)
        .where(samaNama(salesProfile.spvName, spvName));

    if (profiles.length === 0) return [];

    const salesCodes = profiles.map(p => p.salesCode);
    const periodYear  = parseInt(dateStr.split("-")[0], 10);
    const periodMonth = parseInt(dateStr.split("-")[1], 10);

    const [aoRows, reportRows, jksRows, merchRows, luarRows] = await Promise.all([
        db.select({
            salesCode: aoControlDaily.salesCode,
            custCode: aoControlDaily.custCode,
            status: aoControlDaily.status,
            checkinAt: aoControlDaily.checkinAt,
            checkoutAt: aoControlDaily.checkoutAt,
            gpsFlag: aoControlDaily.gpsFlag,
            tujuan: aoControlDaily.tujuan, wajahStatus: aoControlDaily.wajahStatus,
            checkinTerkirimAt: aoControlDaily.checkinTerkirimAt,
            checkoutTerkirimAt: aoControlDaily.checkoutTerkirimAt,
            checkinPhotoUrl: aoControlDaily.checkinPhotoUrl,
            checkoutPhotoUrl: aoControlDaily.checkoutPhotoUrl,
        }).from(aoControlDaily).where(
            and(
                eq(aoControlDaily.date, dateStr),
                inArray(aoControlDaily.salesCode, salesCodes),
            )
        ),
        db.select().from(salesmanDailyReport).where(
            and(
                eq(salesmanDailyReport.date, dateStr),
                inArray(salesmanDailyReport.salesCode, salesCodes),
            )
        ),
        db.select({ custCode: jksMaster.custCode, custName: jksMaster.custName })
            .from(jksMaster).where(inArray(jksMaster.salesCode, salesCodes)),
        db.select().from(merchandisingCheck).where(
            and(
                eq(merchandisingCheck.date, dateStr),
                inArray(merchandisingCheck.salesCode, salesCodes),
            )
        ),
        db.select({ salesCode: kunjunganLuarRute.salesCode, custCode: kunjunganLuarRute.custCode, custName: kunjunganLuarRute.custName,
            alasan: kunjunganLuarRute.alasan, alasanCatatan: kunjunganLuarRute.alasanCatatan })
            .from(kunjunganLuarRute).where(and(eq(kunjunganLuarRute.tanggal, dateStr), inArray(kunjunganLuarRute.salesCode, salesCodes),
                isNull(kunjunganLuarRute.dibatalkanPada))),
    ]);

    const reportMap = new Map(reportRows.map(r => [r.salesCode, r]));
    const custNameMap = new Map([...luarRows, ...jksRows].map(j => [j.custCode, j.custName]));
    // FK-MSM2: kunjungan luar rute ditandai di detail kunjungan SPV.
    const luarSet = new Set(luarRows.map((l) => `${l.salesCode}|${l.custCode}`));
    // Owner 19 Des 2026: alasan kunjungan luar rute ikut tampil untuk SPV ("" = baris lama / toko baru NOO).
    const alasanLuar = new Map(luarRows.map((l) => [`${l.salesCode}|${l.custCode}`, labelAlasanLuarRute(l.alasan, l.alasanCatatan)]));
    // merch per toko per sales: hitung 6 item + simpan stepPhotos untuk dilihat SPV
    const merchMap = new Map(merchRows.map(m => [`${m.salesCode}|${m.custCode}`, m]));

    return profiles.map(p => {
        const rows = aoRows.filter(r => r.salesCode === p.salesCode);
        const report = reportMap.get(p.salesCode);
        const totalRoute = rows.length;

        // Also count JKS total for today
        const ordered    = rows.filter(r => r.status === "ordered" || r.status === "active").length;
        const notOrder   = rows.filter(r => r.status === "not_order" && !r.tujuan).length;
        const notVisited = rows.filter(tidakDikunjungi).length;
        const belumHasil = rows.filter(belumAdaHasil).length;
        const checkedIn  = rows.filter(r => r.checkinAt !== null).length;
        const checkedOut = rows.filter(r => r.checkoutAt !== null).length;

        // P4/P5: durasi per toko (on-the-fly, tanpa kolom baru) + flag durasi & GPS untuk review SPV.
        const visits = rows
            .filter(r => r.checkinAt !== null)
            .map(r => {
                const ci = r.checkinAt ? r.checkinAt.getTime() : null;
                const co = r.checkoutAt ? r.checkoutAt.getTime() : null;
                const durationMinutes = (ci !== null && co !== null) ? Math.max(0, Math.round((co - ci) / 60000)) : null;
                const durFlag = durationMinutes === null ? null
                    : durationMinutes < 5 ? "durasi_singkat"
                    : durationMinutes > 120 ? "durasi_lama" : null;
                const m = merchMap.get(`${p.salesCode}|${r.custCode}`);
                const merchDone = m
                    ? [m.produkJelas, m.displayRapi, m.dibersihkan, m.ditataulang, m.posisiMudah, m.semuaSku].filter(Boolean).length
                    : 0;
                return {
                    custCode: r.custCode,
                    custName: custNameMap.get(r.custCode) ?? r.custCode,
                    luarRute: luarSet.has(`${p.salesCode}|${r.custCode}`),
                    alasanLuarRute: alasanLuar.get(`${p.salesCode}|${r.custCode}`) || null,
                    status: r.status,
                    checkinAt: r.checkinAt ? r.checkinAt.toISOString() : null,
                    checkoutAt: r.checkoutAt ? r.checkoutAt.toISOString() : null,
                    durationMinutes,
                    gpsFlag: r.gpsFlag ?? null,
                    durFlag,
                    // Owner 16 Nov 2026: selfie check-in tidak cocok / tanpa wajah = tanda SPV (lib/form-kontrol/wajah.ts).
                    wajahFlag: benderaWajah(r.wajahStatus),
                    // Mode luring (owner 12 Des 2026): check-in/out diisi tanpa sinyal, terkirim tertunda (jam = jam ponsel; cap foto memuat jam tiba).
                    // Tunda = jam tiba − jam ponsel (menit, terbesar dari check-in/out): jam ponsel yang dimundurkan terlihat SPV.
                    luringFlag: r.checkinTerkirimAt || r.checkoutTerkirimAt ? "luring" : null,
                    luringTundaMenit: r.checkinTerkirimAt || r.checkoutTerkirimAt ? Math.max(0, ...[[r.checkinAt, r.checkinTerkirimAt], [r.checkoutAt, r.checkoutTerkirimAt]]
                        .map(([at, tiba]) => (at && tiba ? Math.round((tiba.getTime() - at.getTime()) / 60000) : 0))) : null,
                    checkinPhotoUrl: r.checkinPhotoUrl ?? null,
                    checkoutPhotoUrl: r.checkoutPhotoUrl ?? null,
                    merchDone,
                    merchTotal: 6,
                    merchStepPhotos: (m?.stepPhotos as Record<string, string> | null) ?? null,
                };
            })
            .sort((a, b) => (a.checkinAt ?? "").localeCompare(b.checkinAt ?? ""));

        const totalFieldMinutes = visits.reduce((a, v) => a + (v.durationMinutes ?? 0), 0);

        return {
            salesCode: p.salesCode,
            salesName: p.salesName,
            totalRoute,
            ordered,
            notOrder,
            notVisited,
            belumHasil,
            checkedIn,
            checkedOut,
            submittedAt: report?.submittedAt ?? null,
            tindakLanjut: report?.tindakLanjut ?? null,
            spvAck: report?.spvAck ?? false,
            spvAckAt: report?.spvAckAt ? report.spvAckAt.toISOString() : null,
            visits,
            totalFieldMinutes,
            // Additional month context
            periodMonth,
            periodYear,
        };
    });
}

// ── Audit log ─────────────────────────────────────────────────────────────────

export async function writeKontrolAudit(
    entity: string, entityId: string, action: string,
    actorId: string | null, actorName: string | null, payload?: unknown, q: Pick<typeof db, "insert"> = db
) {
    await q.insert(kontrolAuditLog).values({
        id: randomUUID(), entity, entityId, action,
        actorId, actorName, payload: payload ?? null,
        createdAt: new Date(),
    });
}
