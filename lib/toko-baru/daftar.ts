/*
 * Tujuan: Mendaftarkan SATU pelanggan ke Accurate (owner 29 Des 2026): toko baru yang lolos SPV, Tax, dan Admin, dengan kode outlet yang belum pernah dipakai;
 *   dan toko yang sudah terdaftar di divisi lain, yang langsung didaftarkan di divisi Sales saat ia membuat order di kunjungan luar rute.
 * Caller: app/api/form-kontrol/noo/[id]/route.ts, app/api/form-kontrol/luar-rute/{route,toko/route,daftar/route}.ts.
 * Dependensi: ./accurate (pintu Accurate), ./aturan (kode, isi kiriman), ./cek (kode dasar), lib/accurate-write-attempt (kirim sekali), lib/pelanggan-terlindungi.
 * Main Functions: infoDivisi, daftarkanNoo, tutupKiriman, kirimanHidup, bacaTokoLain, daftarkanDiDivisi. Side Effects: menulis pelanggan di Accurate, accurate_write_attempt, customer, noo_toko, jks_master,
 *   toko_koordinat, kunjungan_luar_rute, kontrol_audit_log.
 *
 * Tidak mungkin dobel: kodenya dipesan dulu di basis data, dicari dulu di Accurate, lalu dikirim lewat runGuardedWrite (satu kiriman per kode pelanggan). Kiriman
 * tanpa jawaban pasti dicari ulang di Accurate, bukan dikirim ulang. Kode yang sama belum tentu toko yang sama: NIK-nya ikut dicocokkan (samaToko). Toko yang
 * ditolak atau dihubungkan Admin lain sesaat sebelumnya tidak jadi dikirim: statusnya dibaca lagi sesudah kiriman dicatat, tepat sebelum dikirim.
 * DATA PRIBADI: isi kiriman tidak pernah disimpan; yang tercatat hanya sidik dan kodenya.
 */
import { and, arrayContains, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { accurateWriteAttempt, customer, jksMaster, kontrolAuditLog, kunjunganLuarRute, nooToko, salesProfile, tokoKoordinat } from "@/db/schema";
import { resolveAttempt, runGuardedWrite } from "@/lib/accurate-write-attempt";
import { db } from "@/lib/db";
import { DAY_TO_HARI, paritasMinggu } from "@/lib/form-kontrol/constants";
import type { GalatOrder } from "@/lib/order-cabang";
import { isPelangganTerlindungi } from "@/lib/pelanggan-terlindungi";
import { AccurateTidakTerbaca, type Accurate } from "./accurate";
import { GOLONGAN, KOTA, TERMIN, WILAYAH, awalanKode, bedaPelanggan, kirimanPelanggan, kodeBerikut, miripNama, namaAccurate, provinsiKota, samaToko, terminTerketat, type DataPelanggan, type Tipe } from "./aturan";
import { kodeBerHp, kodeDasar, pelangganDivisi, pelangganToko } from "./cek";

export const OPERASI = "customer/save";
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Galat = { galat: GalatOrder };
const galat = (status: number, kode: string, error: string): Galat => ({ galat: { status, kode, error } });
/** `beda` = isian yang tersimpan lain di Accurate; null = belum sempat dibaca ulang. */
type Terkirim = { customerId: number; customerNo: string; beda: string[] | null };
/** Saklar darurat di server. Menghubungkan pelanggan yang didaftarkan manual tetap bisa. */
const dimatikan = () => (process.env.DAFTAR_PELANGGAN === "mati" ? galat(503, "PENDAFTARAN_DIMATIKAN", "Pendaftaran otomatis ke Accurate sedang dimatikan. Admin bisa mendaftarkannya di Accurate, lalu menghubungkannya di sini.") : null);

// ---------------------------------------------------------------- kebiasaan divisi

const AKHIRAN = sql<string>`upper(substring(trim(${customer.customerNo}) from '^[^-]+-[^-]+-(.+)$'))`;
const terbanyak = (isi: number[]) => { const n = new Map<number, number>(); for (const x of isi) n.set(x, (n.get(x) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1])[0]?.[0]; };
/** Contoh paling sedikit sebelum kebiasaan divisi dipercaya; di bawahnya memakai nilai yang paling umum di semua divisi (29 Des 2026). */
const MIN_CONTOH = 5, LIMIT_UMUM = 200_000, UMUR_UMUM = 14;

/** Akhiran kode dan batas piutang yang lazim di divisi ini, dibaca dari pelanggannya sendiri. null = akhiran kodenya belum bisa dipastikan. */
export async function infoDivisi(branchId: number, tipe: Tipe): Promise<{ akhiran: string; branchName: string; limit: number; umur: number } | null> {
    const [akhiran, contoh] = await Promise.all([
        db.select({ akhiran: AKHIRAN, nama: sql<string>`max(${customer.branchName})`, n: sql<number>`count(*)::int` }).from(customer)
            .where(and(eq(customer.branchId, branchId), eq(customer.suspended, false), sql`${AKHIRAN} IS NOT NULL`)).groupBy(AKHIRAN).orderBy(sql`count(*) DESC`),
        db.select({ limit: customer.creditLimitAmount, umur: customer.creditAgeLimitDays }).from(customer)
            .where(and(eq(customer.branchId, branchId), eq(customer.suspended, false), eq(customer.categoryName, tipe), eq(customer.creditLimitEnabled, true), eq(customer.creditAgeLimitEnabled, true),
                sql`${customer.creditLimitAmount} > 1 AND ${customer.creditAgeLimitDays} > 1`)).orderBy(desc(customer.id)).limit(100),
    ]);
    const semua = akhiran.reduce((a, x) => a + x.n, 0), [utama] = akhiran, cukup = contoh.length >= MIN_CONTOH;
    if (!utama?.nama || utama.n < MIN_CONTOH || utama.n * 2 < semua) return null;
    return { akhiran: utama.akhiran, branchName: utama.nama, limit: (cukup && terbanyak(contoh.map((c) => Number(c.limit)))) || LIMIT_UMUM, umur: (cukup && terbanyak(contoh.map((c) => Number(c.umur)))) || UMUR_UMUM };
}
const TANPA_AKHIRAN = galat(409, "DIVISI_BELUM_JELAS", "Akhiran kode pelanggan divisi ini belum bisa dipastikan dari Accurate. Minta Admin mendaftarkannya di Accurate, lalu menghubungkannya.");

// ---------------------------------------------------------------- kirim satu pelanggan

const MASIH_DIPROSES = galat(409, "MASIH_DIPROSES", "Pengiriman sebelumnya masih diproses Accurate. Tunggu 2 menit, lalu coba lagi.");
const kirimanMilik = (clientRef: string) => and(eq(accurateWriteAttempt.operation, OPERASI), eq(accurateWriteAttempt.clientRef, clientRef));
/** Kiriman pengajuan ini yang sudah atau mungkin masuk ke Accurate. */
export const kirimanHidup = (clientRef: string, q: Pick<typeof db, "select"> = db) => q.select({ customerNo: accurateWriteAttempt.subjectKey, status: accurateWriteAttempt.state }).from(accurateWriteAttempt)
    .where(and(kirimanMilik(clientRef), inArray(accurateWriteAttempt.state, ["sending", "posted", "unknown"])));
const selesaikan = (customerNo: string, ada: boolean, aktorId: string, acc: Accurate) => resolveAttempt({ db, operation: OPERASI, subjectKey: customerNo, decision: ada ? "posted" : "absent", accurateNumber: ada ? customerNo : "",
    reason: ada ? "Dicari langsung ke Accurate: pelanggan ini ada." : "Dicari langsung ke Accurate: pelanggan ini tidak ada.", checkedSource: "daftar pelanggan Accurate", actor: aktorId, resolverDbId: acc.db });
const rinciPasti = async (id: number, acc: Accurate) => { const r = await acc.rinci(id); if (!r) throw new AccurateTidakTerbaca("customer/detail.do kosong"); return r; };

/**
 * Sebelum Admin menolak atau menghubungkan manual: kiriman yang hasilnya belum pasti dicari di Accurate. `masuk` = kode pelanggan yang ternyata sudah terdaftar dari
 * pengajuan ini; `hilang` = pernah terdaftar tetapi terbukti sudah tidak ada di Accurate, jadi tidak menahan lagi.
 */
export async function tutupKiriman(clientRef: string, toko: { nama: string; nik: string }, aktorId: string, buka: () => Promise<Accurate | string>): Promise<{ masuk: string | null; hilang: string[] } | Galat> {
    const hidup = await kirimanHidup(clientRef), hilang: string[] = [];
    if (!hidup.length) return { masuk: null, hilang };
    const acc = await buka();
    if (typeof acc === "string") return galat(503, "ACCURATE_TIDAK_TERBUKA", `Toko ini pernah dikirim ke Accurate, sedangkan Accurate belum bisa dibuka untuk memeriksanya: ${acc}.`);
    for (const h of hidup) {
        const c = (await acc.cari(h.customerNo)).find((x) => x.customerNo === h.customerNo);
        if (h.status === "posted") {
            if (c) return { masuk: h.customerNo, hilang };
            hilang.push(h.customerNo);
            continue;
        }
        const ada = c !== undefined && samaToko(toko.nama, toko.nik, await rinciPasti(c.id, acc)), b = await selesaikan(h.customerNo, ada, aktorId, acc);
        if (!b.ok && b.code !== "no_open_attempt") return MASIH_DIPROSES;
        if (ada) return { masuk: h.customerNo, hilang };
    }
    return { masuk: null, hilang };
}

type Kiriman = {
    /** Pemilik kiriman ini. */
    clientRef: string; aktorId: string; acc: Accurate;
    /** Kodenya baru dipesan, jadi pelanggan mana pun yang sudah memakainya adalah toko lain, kecuali dari kiriman ini sendiri. */
    kodeBaru: boolean;
    /** false = pengajuannya sudah diputuskan orang lain, jadi tidak jadi dikirim. */
    masih?: () => Promise<boolean>;
};
/** Menulis satu pelanggan. 409 KODE_TERPAKAI = kodenya dipakai toko lain di Accurate dan kiriman kita terbukti tidak masuk; pemanggil boleh memakai kode lain. */
async function kirimPelanggan(d: DataPelanggan, { clientRef, aktorId, acc, kodeBaru, masih }: Kiriman): Promise<Terkirim | Galat> {
    const kode = kodeDasar(d.customerNo), isi = kirimanPelanggan(d);
    const cari = async (): Promise<number | null | "lain"> => {
        const ada = (await acc.cari(kode)).filter((c) => kodeDasar(c.customerNo) === kode), c = ada.find((x) => x.customerNo === d.customerNo);
        if (!c) return kodeBaru && ada.length ? "lain" : null;
        const dulu = await db.select({ status: accurateWriteAttempt.state }).from(accurateWriteAttempt).where(and(kirimanMilik(clientRef), eq(accurateWriteAttempt.subjectKey, d.customerNo)));
        if (dulu.some((x) => x.status === "posted")) return c.id;
        if (kodeBaru && !dulu.length) return "lain";
        const r = await rinciPasti(c.id, acc);
        // Toko lama yang sudah didaftarkan orang di divisi ini, tetapi belum masuk ke data kita: kodenya sama dan namanya mirip.
        return samaToko(d.nama, d.pajak?.nomor, r) || (!kodeBaru && miripNama(d.nama, String(r.name ?? "")) >= 0.8) ? c.id : "lain";
    };
    let id = await cari(), gugur = false;
    for (let ulang = false; id === null; ulang = true) {
        const h = await runGuardedWrite({ db, operation: OPERASI, subjectKey: d.customerNo, clientRef, targetDbId: acc.db, actor: aktorId, payload: isi, send: async () => {
            // Kiriman ini sudah tercatat, jadi yang memutuskan sesudah ini akan melihatnya. ENOTFOUND = dicatat "tidak pernah dikirim" (classifyProviderReply).
            if (masih && !(await masih())) { gugur = true; throw Object.assign(new Error("pengajuan sudah diputuskan"), { cause: { code: "ENOTFOUND" } }); }
            return acc.kirim(isi);
        } });
        if (gugur) return galat(409, "SUDAH_DIPUTUSKAN", "Pengajuan ini baru saja diselesaikan pengguna lain, jadi tidak dikirim ke Accurate. Muat ulang daftarnya.");
        if (h.claimed) {
            id = h.outcome.state === "posted" ? Number(h.outcome.id) : await cari().catch(() => null);
            if (id !== null) break;
            const d0 = (h.response as { d?: unknown } | null)?.d, pesan = [d0].flat().filter((x): x is string => typeof x === "string").join(" ");
            return galat(502, "ACCURATE_BELUM_MENERIMA", pesan ? `Accurate menolak: ${pesan.slice(0, 300)} Betulkan isiannya, lalu coba lagi sesudah 2 menit.` : "Accurate belum memberi jawaban. Coba lagi sesudah 2 menit; sistem memeriksa dulu supaya tidak terdaftar dua kali.");
        }
        if (h.live?.state === "posted") return galat(409, "PELANGGAN_HILANG", `${d.customerNo} pernah didaftarkan, tetapi sekarang tidak ada di Accurate dengan kode itu. Periksa di Accurate, lalu hubungkan manual.`);
        // Kiriman lama tanpa jawaban pasti, dan pencarian di atas membuktikan pelanggannya tidak ada: boleh dikirim lagi sesudah 2 menit.
        if (ulang || !(await selesaikan(d.customerNo, false, aktorId, acc)).ok) return MASIH_DIPROSES;
    }
    // "lain": kodenya dipakai toko lain. Kiriman kita yang belum pasti harus terbukti tidak masuk dulu, supaya kode berikutnya tidak menjadi pelanggan kedua.
    const b = await selesaikan(d.customerNo, id !== "lain", aktorId, acc);
    if (id === "lain") {
        if (!b.ok && b.code !== "no_open_attempt") return MASIH_DIPROSES;
        return galat(409, "KODE_TERPAKAI", `Kode ${d.customerNo} sudah dipakai toko lain di Accurate. Periksa di Accurate, lalu hubungkan bila memang tokonya.`);
    }
    const rinci = await acc.rinci(id).catch(() => null);
    // Salinan gagal diperbarui = menyusul lewat kiriman Accurate dan pencocokan harian; pelanggannya sendiri sudah terdaftar.
    await acc.segarkan(id).catch((e: unknown) => console.error("[toko-baru] salinan pelanggan belum diperbarui:", id, e instanceof Error ? e.message : "galat"));
    return { customerId: id, customerNo: d.customerNo, beda: rinci ? bedaPelanggan(d, rinci) : null };
}

// ---------------------------------------------------------------- toko baru (Admin)

/** Semua kode berawalan ini yang pernah dipakai, termasuk toko lama yang sudah tidak ada di Accurate. */
const kodeTerpakai = async (tx: Tx, awalan: string) => { const pola = `C-${awalan}%`; return (await tx.execute<{ kode: string }>(sql`SELECT upper(trim("customerNo")) AS kode FROM customer WHERE upper("customerNo") LIKE ${pola}
    UNION SELECT upper(trim(cust_code)) FROM jks_master WHERE upper(cust_code) LIKE ${pola} UNION SELECT upper(trim(cust_code)) FROM riwayat_lama WHERE upper(cust_code) LIKE ${pola}
    UNION SELECT upper(trim(cust_code)) FROM toko_koordinat WHERE upper(cust_code) LIKE ${pola} UNION SELECT kode_outlet FROM noo_toko WHERE kode_outlet LIKE ${pola}`)).rows.map((r) => r.kode); };

/** Kode outlet milik pengajuan ini. Dipesan sebelum dikirim, jadi mencoba lagi memakai kode yang sama, kecuali kode itu ternyata dipakai toko lain di Accurate (`lewati`). */
const pesanKode = (id: string, nama: string, lewati: string[]) => db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('noo_toko:kode'))`);
    const [r] = await tx.select({ kode: nooToko.kodeOutlet }).from(nooToko).where(eq(nooToko.id, id));
    if (r?.kode && !lewati.includes(r.kode)) return r.kode;
    const awalan = awalanKode(nama), baru = kodeBerikut(awalan, [...await kodeTerpakai(tx, awalan), ...lewati]);
    await tx.update(nooToko).set({ kodeOutlet: baru }).where(eq(nooToko.id, id));
    return baru;
});

export type IsianDaftar = { nama: string; alamat: string; kota: string; tipe: Tipe; golongan: string | null; wilayah: string | null; termin: string };
/** Isian Admin → sah, atau kalimat penolakan. */
export function periksaIsianDaftar(b: Record<string, unknown>): IsianDaftar | string {
    const teks = (v: unknown, maks: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, maks), pilih = (v: unknown, daftar: readonly string[]) => { const t = teks(v, 60); return daftar.includes(t) ? t : null; };
    const nama = teks(b.nama, 100).toUpperCase(), alamat = teks(b.alamat, 300).toUpperCase(), kota = pilih(b.kota, KOTA), tipe = pilih(b.tipe, ["TT", "MT"]) as Tipe | null, termin = pilih(b.termin, TERMIN);
    const golongan = pilih(b.golongan, GOLONGAN), wilayah = pilih(b.wilayah, WILAYAH);
    if (nama.length < 3) return "Nama toko wajib diisi.";
    if (alamat.length < 5) return "Alamat toko wajib diisi.";
    if (!kota) return "Pilih kota atau kabupaten toko.";
    if (!tipe) return "Pilih tipe toko: TT atau MT.";
    if (!termin) return "Pilih termin pembayaran.";
    if ((golongan === null) !== (wilayah === null)) return "Golongan dan wilayah diisi dua-duanya, atau dikosongkan dua-duanya.";
    return { nama, alamat, kota, tipe, golongan, wilayah, termin };
}

/**
 * Toko ini sudah didaftarkan orang lain langsung di Accurate sesudah diperiksa Tax: divisi dan KTP atau nomor HP-nya sama, namanya mirip. Tidak termasuk toko yang
 * sudah dinyatakan Sales sebagai toko lain (di pengajuan ini atau di pengajuan toko itu), dan kiriman pengajuan ini sendiri. Nomor HP isian diabaikan, sama seperti
 * saat pengajuan: toko yang tidak pernah ditunjukkan ke Sales tidak bisa dinyatakan lain, jadi pengajuannya akan buntu.
 */
async function sudahDidaftarkan(r: typeof nooToko.$inferSelect, nama: string, akhiran: string, acc: Accurate): Promise<{ customerNo: string; name: string } | undefined> {
    const dinyatakan = [...(r.pemilikSama ?? []), ...(r.mirip ?? [])], [nik, hp, kiriman, noo] = await Promise.all([acc.cariNik(r.nik), acc.cari(r.noHp.slice(-8)),
        db.select({ no: accurateWriteAttempt.subjectKey }).from(accurateWriteAttempt).where(kirimanMilik(`noo:${r.id}`)),
        db.select({ kode: nooToko.kodeOutlet, no: nooToko.customerNo }).from(nooToko)
            .where(or(dinyatakan.length ? inArray(nooToko.kode, dinyatakan) : undefined, arrayContains(nooToko.pemilikSama, [r.kode]), arrayContains(nooToko.mirip, [r.kode])))]), berHp = await kodeBerHp(r.noHp, hp);
    const lain = new Set([...dinyatakan, ...kiriman.map((k) => k.no), ...noo.flatMap((n) => [n.kode, n.no])].filter((k): k is string => k !== null).map(kodeDasar));
    return [...nik, ...hp.filter((c) => berHp.has(kodeDasar(c.customerNo)))].find((c) => c.customerNo.endsWith(`-${akhiran}`) && !lain.has(kodeDasar(c.customerNo)) && miripNama(nama, c.name) >= 0.6);
}

/** Hak Admin dan keadaan pengajuan sudah diperiksa pemanggil; status diperiksa lagi di sini sesudah dikunci. */
export async function daftarkanNoo(d: { id: string; isian: IsianDaftar; tanggal: string; aktorId: string; aktorNama: string | null; acc: Accurate }): Promise<{ row: typeof nooToko.$inferSelect; beda: string[] | null } | Galat> {
    const mati = dimatikan(), [r] = await db.select().from(nooToko).where(eq(nooToko.id, d.id)).limit(1);
    if (mati) return mati;
    if (r?.status !== "disetujui" || !r.alamatKtp) return galat(409, "BELUM_SIAP_DIDAFTARKAN", "Pengajuan ini belum selesai diperiksa Tax, atau sudah terdaftar. Muat ulang daftarnya.");
    const info = await infoDivisi(r.branchId, d.isian.tipe);
    if (!info) return TANPA_AKHIRAN;
    const manual = await sudahDidaftarkan(r, d.isian.nama, info.akhiran, d.acc);
    if (manual) return galat(409, "SUDAH_DI_ACCURATE", `Toko ini tampaknya sudah didaftarkan di Accurate: ${manual.name} (${manual.customerNo}). Hubungkan pengajuan ini ke pelanggan itu. Bila memang toko lain, tolak supaya Sales menyatakannya saat mengajukan lagi.`);
    // FOR SHARE menunggu Admin lain yang sedang menolak atau menghubungkan pengajuan ini (FOR UPDATE), lalu membaca putusannya.
    const masih = async () => (await db.execute(sql`SELECT 1 FROM noo_toko WHERE id = ${r.id} AND status = 'disetujui' FOR SHARE`)).rows.length > 0;
    const lewati: string[] = [], pajak = { nomor: r.nik, nama: r.namaKtp.toUpperCase(), alamat: r.alamatKtp.toUpperCase() };
    let kode = "", h: Terkirim | Galat;
    do {
        kode = await pesanKode(r.id, d.isian.nama, lewati);
        h = await kirimPelanggan({
            customerNo: `${kode}-${info.akhiran}`, nama: namaAccurate(d.isian.nama, kode), tanggal: d.tanggal, branchName: info.branchName, tipe: d.isian.tipe, termin: d.isian.termin, limit: info.limit, umur: info.umur,
            golongan: d.isian.golongan ? `${d.isian.golongan}_${d.isian.wilayah}` : null, alamat: d.isian.alamat, kota: d.isian.kota, provinsi: provinsiKota(d.isian.kota), hp: r.noHp, pemilik: r.namaPemilik.toUpperCase(), pajak,
        }, { clientRef: `noo:${r.id}`, aktorId: d.aktorId, acc: d.acc, kodeBaru: true, masih });
    } while ("galat" in h && h.galat.kode === "KODE_TERPAKAI" && lewati.push(kode) < 5);
    if ("galat" in h) return h.galat.kode === "KODE_TERPAKAI" ? galat(409, "KODE_TERPAKAI", "Beberapa kode berikutnya sudah dipakai di Accurate tetapi belum masuk ke data kita. Coba lagi beberapa menit lagi.") : h;
    const terkirim = h;
    return db.transaction(async (tx) => {
        const now = new Date();
        const [row] = await tx.update(nooToko).set({ status: "terdaftar", customerId: terkirim.customerId, customerNo: terkirim.customerNo, ditautkanOleh: d.aktorId, ditautkanOlehNama: d.aktorNama, ditautkanPada: now })
            .where(and(eq(nooToko.id, r.id), eq(nooToko.status, "disetujui"))).returning();
        if (!row) return galat(409, "SUDAH_TERDAFTAR", `${r.namaToko} baru saja diselesaikan pengguna lain. Muat ulang daftarnya.`);
        await masukJadwal(tx, row, kode, d.isian, now);
        await tx.insert(kontrolAuditLog).values({ id: randomUUID(), entity: "noo", entityId: r.id, action: "daftarkan", actorId: d.aktorId, actorName: d.aktorNama, createdAt: now,
            payload: { kode: r.kode, customerId: terkirim.customerId, customerNo: terkirim.customerNo, beda: terkirim.beda } });
        return { row, beda: terkirim.beda };
    });
}

/**
 * Toko yang baru terdaftar masuk jadwal kunjungan Sales pengajunya: hari yang sama dengan pengajuan, dua minggu sekali pada minggu yang sama, supaya tidak dikunjungi
 * lagi minggu depan. Jadwal yang masih berjalan (Sales sudah memasukkannya sendiri) tidak diubah.
 */
export async function masukJadwal(tx: Tx, r: typeof nooToko.$inferSelect, kode: string, isian: Pick<IsianDaftar, "alamat" | "kota" | "tipe" | "nama">, now: Date) {
    const milik = await tx.select({ kode: jksMaster.custCode }).from(jksMaster).where(and(eq(jksMaster.salesCode, r.salesCode), eq(jksMaster.principle, r.principle), eq(jksMaster.isActive, true), sql`upper(trim(${jksMaster.custCode})) LIKE ${`${kode}%`}`));
    const [prof] = await tx.select({ nama: salesProfile.salesName }).from(salesProfile).where(eq(salesProfile.salesCode, r.salesCode)).limit(1);
    const jadwal = { hariKunjungan: DAY_TO_HARI[new Date(`${r.tanggal}T00:00:00Z`).getUTCDay()] ?? "Senin", mingguPattern: paritasMinggu(r.tanggal), visitFrequency: 2, kategori: "OUTLET BARU", isActive: true, updatedAt: now };
    if (!milik.some((j) => kodeDasar(j.kode) === kode)) await tx.insert(jksMaster).values({ id: randomUUID(), salesCode: r.salesCode, salesName: prof?.nama ?? r.salesCode, custCode: kode, custName: isian.nama, alamat: isian.alamat,
        kota: isian.kota || null, principle: r.principle, channel: isian.tipe, createdAt: now, ...jadwal }).onConflictDoUpdate({ target: [jksMaster.salesCode, jksMaster.custCode, jksMaster.principle], set: jadwal, setWhere: eq(jksMaster.isActive, false) });
    // Batas wilayah = CHECK toko_koordinat_wilayah. Ponsel yang kurang teliti = titik yang masih perlu dipastikan (radius lebih longgar).
    if (r.lat >= -11 && r.lat <= 6 && r.lng >= 95 && r.lng <= 141) await tx.insert(tokoKoordinat).values({ custCode: kode, lat: r.lat, lng: r.lng, status: r.akurasi <= 20 ? "fix" : "validasi", diperbaruiOleh: r.dibuatOleh }).onConflictDoNothing();
}

// ---------------------------------------------------------------- toko di divisi lain (Sales, saat membuat order)

const angka = (v: unknown) => String(v ?? "").replace(/\D/g, ""), teks = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const namaDari = (v: unknown) => teks((v as { name?: unknown } | null | undefined)?.name);

/** Toko ini di divisi lain, untuk ditampilkan sebelum dikunjungi. Kosong = kodenya tidak dikenal atau sudah tidak aktif di mana pun. */
export const tokoDivisiLain = async (kode: string, branchId: number) => (await pelangganToko([kodeDasar(kode)])).filter((r) => !r.suspended && Number(r.branchId) !== branchId);
/** Kategori yang boleh disalin sendiri oleh Sales. Toko NKA, gudang ekspedisi, dan motoris punya aturan harga dan batas sendiri. */
const BOLEH_DISALIN = ["TT", "MT", "UMUM"];
export const bisaDisalin = (kode: string, kategori: string | null) => !isPelangganTerlindungi(kodeDasar(kode)) && BOLEH_DISALIN.includes(teks(kategori).toUpperCase());

/** Kalimat bila toko ini tidak boleh didaftarkan sendiri oleh Sales; null = boleh. Penahanan berlaku per divisi, jadi toko yang masih dilayani di divisi lain tetap boleh. */
function sebabTidakDisalin(kode: string, nama: string, sumber: Awaited<ReturnType<typeof tokoDivisiLain>>): string | null {
    const boleh = sumber.filter((s) => bisaDisalin(kode, s.kategori));
    if (!boleh.length) return `${nama} punya aturan khusus. Minta Admin mendaftarkannya di divisi Anda.`;
    return boleh.every((s) => s.ditahan) ? `${nama} sedang ditahan di semua divisinya. Minta Admin mendaftarkannya di divisi Anda bila memang boleh dilayani.` : null;
}

export type TokoLain = { kode: string; nama: string; alamat: string | null; divisi: string[]; /** Kode pelanggannya di divisi ini, bila sudah ada dan aktif. */ disini: string | null; /** Kalimat bila tidak bisa dikunjungi sendiri. */ sebab: string | null };
/** Satu kode toko, dilihat dari divisi Sales: sudah terdaftar di divisinya, atau hanya di divisi lain. null = kodenya tidak dikenal. */
export async function bacaTokoLain(kode: string, branchId: number): Promise<TokoLain | null> {
    const dasar = kodeDasar(kode), [milik, lain] = await Promise.all([pelangganDivisi(dasar, branchId), tokoDivisiLain(dasar, branchId)]);
    const sini = milik[0] ?? null, ini = sini ?? lain[0];
    if (!ini) return null;
    const nama = ini.name.replace(/\s*\{[^}]*\}/g, "").trim();
    return { kode: dasar, nama, alamat: ini.alamat, divisi: [...new Set(lain.map((x) => x.branchName).filter((x): x is string => Boolean(x)))].sort(), disini: sini && !sini.suspended ? sini.customerNo.trim() : null,
        sebab: sini ? (sini.suspended ? `${sini.customerNo.trim()} sudah ada di divisi Anda tetapi tidak aktif di Accurate. Minta Admin mengaktifkannya.` : null) : sebabTidakDisalin(dasar, nama, lain) };
}

/** Menyalin data toko dari divisi lain. Yang sudah punya pelanggan aktif di divisi ini tidak didaftarkan lagi. */
export async function daftarkanDiDivisi(d: { kunjunganId: string | null; kode: string; branchId: number; tanggal: string; aktorId: string; aktorNama: string | null; salesCode: string; acc: Accurate }): Promise<(Terkirim & { baru: boolean }) | Galat> {
    const kode = kodeDasar(d.kode), hubungkan = (tx: Tx, id: number) => tx.update(kunjunganLuarRute).set({ customerId: id }).where(and(eq(kunjunganLuarRute.id, d.kunjunganId!), isNull(kunjunganLuarRute.customerId)));
    const milik = await pelangganDivisi(kode, d.branchId);
    if (milik[0] && !milik[0].suspended) {
        if (d.kunjunganId) await db.transaction((tx) => hubungkan(tx, milik[0].id));
        return { customerId: Number(milik[0].id), customerNo: milik[0].customerNo, beda: [], baru: false };
    }
    if (milik[0]) return galat(409, "PELANGGAN_NONAKTIF", `${milik[0].customerNo} sudah ada di divisi Anda tetapi tidak aktif di Accurate. Minta Admin mengaktifkannya.`);
    const mati = dimatikan(), sumber = await tokoDivisiLain(kode, d.branchId);
    if (mati) return mati;
    if (!sumber.length) return galat(404, "TOKO_TIDAK_DITEMUKAN", `${kode} tidak ada di divisi mana pun, atau sudah tidak aktif. Ajukan lewat Toko Baru.`);
    const sebab = sebabTidakDisalin(kode, sumber[0].name, sumber);
    if (sebab) return galat(409, "TOKO_KHUSUS", sebab);
    // Tiga pelanggan terbaru cukup; yang NIK atau NPWP-nya lengkap didahulukan.
    const dibaca = (await Promise.all(sumber.filter((x) => bisaDisalin(kode, x.kategori) && !x.ditahan).slice(0, 3).map((s) => d.acc.rinci(Number(s.id))))).filter((x) => x !== null);
    const r = dibaca.find((c) => [15, 16].includes(angka(c.npwpNo).length) && teks(c.wpName)) ?? dibaca[0];
    if (!r) return galat(502, "ACCURATE_TIDAK_TERBACA", "Data toko ini belum bisa dibaca dari Accurate. Coba lagi sebentar lagi.");
    const tipe: Tipe = namaDari(r.category).toUpperCase() === "MT" ? "MT" : "TT", info = await infoDivisi(d.branchId, tipe), nomor = angka(r.npwpNo), nama = teks(r.name).replace(/\{[^}]*\}/g, " ");
    if (!info) return TANPA_AKHIRAN;
    const kontak = Array.isArray(r.detailContact) ? r.detailContact[0] : null, hp = teks(r.mobilePhone);
    const h = await kirimPelanggan({
        customerNo: `${kode}-${info.akhiran}`, nama: namaAccurate(nama, kode), tanggal: d.tanggal, branchName: info.branchName, tipe, golongan: teks(r.charField3) || null, limit: info.limit, umur: info.umur,
        // Termin paling ketat dari divisi asalnya, termasuk C.B.D: toko yang wajib bayar di muka tidak boleh mendapat tempo di divisi ini.
        termin: terminTerketat(dibaca.map((c) => namaDari(c.term))) ?? "net 10", alamat: teks(r.billStreet), kota: teks(r.billCity), provinsi: teks(r.billProvince), hp: hp || null,
        pemilik: namaDari(kontak) || teks(r.wpName) || nama.trim(), pajak: [15, 16].includes(nomor.length) && teks(r.wpName) ? { nomor, nama: teks(r.wpName), alamat: teks(r.taxStreet) || teks(r.billStreet) } : null,
    }, { clientRef: `luar:${kode}:${d.branchId}`, aktorId: d.aktorId, acc: d.acc, kodeBaru: false });
    if ("galat" in h) return h;
    await db.transaction(async (tx) => {
        if (d.kunjunganId) await hubungkan(tx, h.customerId);
        await tx.insert(kontrolAuditLog).values({ id: randomUUID(), entity: "luar_rute", entityId: d.kunjunganId ?? kode, action: "daftarkan_divisi", actorId: d.aktorId, actorName: d.aktorNama, createdAt: new Date(),
            payload: { salesCode: d.salesCode, branchId: d.branchId, custCode: kode, customerId: h.customerId, customerNo: h.customerNo, beda: h.beda } });
    });
    return { ...h, baru: true };
}
