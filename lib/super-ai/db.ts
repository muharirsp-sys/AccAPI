/*
 * Tujuan: Simpanan SuPer AI di Postgres (P1.3): sakelar dan kuota, catatan token, preferensi per akun dan peran, riwayat percakapan, laporan jawaban, dan SOP per versi.
 * Caller: app/api/super-ai/**, ./asisten, ./penyedia (tahan, catatPakai). Dependensi: ./aturan, ./panduan (Artikel), db/schema, lib/pemulihan/jejak (tulisJejak).
 * Main Functions: bacaSetelan, simpanSetelan, tahan, catatPakai, ringkasPemakaian, bacaPreferensi, simpanPreferensi, hapusPreferensi, simpanPesan, daftarPercakapan, bacaPercakapan,
 *   hapusPercakapan, kirimUmpan, daftarUmpan, tutupUmpan, panduanBerlaku, daftarPanduan, simpanPanduan, putuskanPanduan, petugasBagian. Uji: ./super-ai-pg.test.ts.
 * Side Effects: INSERT/UPDATE super_ai_* dan app_setting 'super_ai', DELETE hanya riwayat dan preferensi milik akun itu sendiri, INSERT kontrol_audit_log. Tidak memanggil Accurate.
 */
import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { appSetting, kasusPetugas, superAiPanduan, superAiPemakaian, superAiPercakapan, superAiPesan, superAiPreferensi, superAiUmpan } from "@/db/schema";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import { todayWita } from "@/lib/insentif-payment-date";
import { BELAJAR, FITUR, KEAHLIAN, NILAI, PREFERENSI_BAWAAN, SETELAN_BAWAAN, bagianHalaman, bolehKeahlian, cariKeahlian, kuota, periksaPreferensi, perkiraanHabis, tahanFitur, type Fitur, type Jawaban, type Keaktifan, type KodeKeahlian, type Mode, type Nilai, type Setelan } from "./aturan";
import type { Artikel } from "./panduan";
import type { CatatanPakai, Pemakai } from "./penyedia";

/** Akun yang bertanya. `peran` = grup utama (atau role): preferensi dan catatan token mengikutinya. */
export type Akun = { id: string; nama: string; peran: string; role: string | null; izin: ReadonlySet<string> };
export type Tolak = { galat: { status: number; error: string } };
const tolak = (status: number, error: string): Tolak => ({ galat: { status, error } });
const teks = (v: unknown, maks: number) => (typeof v === "string" ? v.trim().slice(0, maks) : "");
const awalHari = (tanggal: string) => new Date(`${tanggal}T00:00:00+08:00`), geser = (t: string, n: number) => new Date(Date.parse(t) + n * 86_400_000).toISOString().slice(0, 10);
const TOKEN = sql<number>`coalesce(sum(${superAiPemakaian.masuk} + ${superAiPemakaian.keluar}), 0)::float8`;

// ---- setelan dan kuota
const KUNCI = "super_ai", SEGAR_MS = 30_000;
let simpanan: { pada: number; setelan: Setelan; terpakai: number } | null = null;
const bulat = (v: unknown, dari: number, sampai: number): number | null => (typeof v === "number" && Number.isInteger(v) && v >= dari && v <= sampai ? v : null);
const tanggalSah = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
/** Isian yang rusak dianggap tidak ada: sakelar kembali ke bawaan, bukan menyala diam-diam. */
function bacaIsi(mentah: string | undefined): Setelan {
    let d: Partial<Setelan> = {};
    try { d = JSON.parse(mentah ?? "{}") ?? {}; } catch { /* bawaan */ }
    const b = SETELAN_BAWAAN, s = d.saldo;
    return { total: bulat(d.total, 1, 1e13) ?? b.total, hari: bulat(d.hari, 1, 3650) ?? b.hari, mulai: tanggalSah(d.mulai) ? d.mulai : null, batasAkun: bulat(d.batasAkun, 0, 10_000) ?? b.batasAkun,
        saldo: s && bulat(s.nilai, 0, 1e13) !== null && !Number.isNaN(Date.parse(s.pada)) ? { nilai: s.nilai, pada: s.pada } : null,
        fitur: Object.fromEntries(Object.keys(FITUR).map((f) => [f, typeof d.fitur?.[f as Fitur] === "boolean" ? d.fitur[f as Fitur] : b.fitur[f as Fitur]])) as Record<Fitur, boolean> };
}
async function muatSetelan(): Promise<{ setelan: Setelan; terpakai: number }> {
    if (simpanan && Date.now() - simpanan.pada < SEGAR_MS) return simpanan;
    const [r] = await db.select({ value: appSetting.value }).from(appSetting).where(eq(appSetting.key, KUNCI)), setelan = bacaIsi(r?.value);
    const sejak = setelan.saldo ? new Date(setelan.saldo.pada) : setelan.mulai ? awalHari(setelan.mulai) : null;
    const [{ n }] = await db.select({ n: TOKEN }).from(superAiPemakaian).where(sejak ? gte(superAiPemakaian.pada, sejak) : undefined);
    simpanan = { pada: Date.now(), setelan, terpakai: n };
    return simpanan;
}
export const bacaSetelan = async () => (await muatSetelan()).setelan;
/** Uji mengganti isi basis langsung. */ export const lupakanSetelan = () => { simpanan = null; };

export async function simpanSetelan(b: Record<string, unknown>, a: Akun, kini = new Date()): Promise<Tolak | { setelan: Setelan }> {
    simpanan = null;
    const lama = await bacaSetelan(), baru: Setelan = { ...lama, fitur: { ...lama.fitur } };
    if ("fitur" in b) {
        const f = b.fitur;
        if (typeof f !== "string" || !Object.hasOwn(FITUR, f) || typeof b.aktif !== "boolean") return tolak(400, "Fitur tidak dikenal.");
        baru.fitur[f as Fitur] = b.aktif;
    } else {
        const total = bulat(b.total, 1, 1e13), hari = bulat(b.hari, 1, 3650), batasAkun = bulat(b.batasAkun, 0, 10_000);
        if (total === null || hari === null || batasAkun === null) return tolak(400, "Kuota, masa paket, dan batas per akun harus angka bulat.");
        if (b.mulai !== null && !tanggalSah(b.mulai)) return tolak(400, "Tanggal mulai paket tidak sah.");
        Object.assign(baru, { total, hari, batasAkun, mulai: b.mulai });
        if (b.saldo !== undefined) {
            const nilai = b.saldo === null ? null : bulat(b.saldo, 0, 1e13);
            if (b.saldo !== null && nilai === null) return tolak(400, "Sisa token harus angka bulat.");
            if (nilai !== null && nilai > total) return tolak(400, "Sisa token tidak mungkin lebih besar dari kuota paket.");
            baru.saldo = nilai === null ? null : { nilai, pada: kini.toISOString() };
        }
    }
    const isi = { key: KUNCI, value: JSON.stringify(baru), updatedBy: a.nama, updatedAt: kini };
    await db.transaction(async (tx) => {
        await tx.insert(appSetting).values(isi).onConflictDoUpdate({ target: appSetting.key, set: isi });
        await tulisJejak(tx, "super_ai", KUNCI, "ubah_setelan", a, { lama, baru });
    });
    simpanan = null;
    return { setelan: baru };
}

/** Dipanggil ./penyedia tepat sebelum layanan berbayar. */
export async function tahan(fitur: Fitur, p: Pemakai, kini = new Date()): Promise<"mati" | "kuota" | "batas_akun" | null> {
    const { setelan, terpakai } = await muatSetelan(), t = tahanFitur(setelan, fitur, kuota(setelan, terpakai).persen);
    if (t) return t;
    // ponytail: dihitung dari yang sudah tercatat, jadi permintaan serentak bisa lewat paling banyak sebanyak BATAS.bersamaan (4).
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(superAiPemakaian)
        .where(and(eq(superAiPemakaian.userId, p.id), gte(superAiPemakaian.pada, awalHari(todayWita(kini))), inArray(superAiPemakaian.hasil, ["ai", "ditolak", "gagal"])));
    return n >= setelan.batasAkun ? "batas_akun" : null;
}
export async function catatPakai(c: CatatanPakai): Promise<void> {
    await db.insert(superAiPemakaian).values(c);
    if (simpanan) simpanan.terpakai += c.masuk + c.keluar;
}

export async function ringkasPemakaian(kini = new Date()) {
    const hariIni = todayWita(kini), P = superAiPemakaian, awalBulan = awalHari(`${hariIni.slice(0, 7)}-01`), dua = awalHari(geser(hariIni, -13));
    simpanan = null;
    const { setelan, terpakai } = await muatSetelan(), k = kuota(setelan, terpakai);
    const hasil = { panggilan: sql<number>`count(*)::int`, jadi: sql<number>`(count(*) FILTER (WHERE ${P.hasil} = 'ai'))::int`, token: TOKEN };
    const tgl = sql<string>`to_char(${P.pada} AT TIME ZONE 'Asia/Makassar', 'YYYY-MM-DD')`;
    const [harian, fitur, peran, sebab, umpan] = await Promise.all([
        db.select({ tanggal: tgl, ...hasil }).from(P).where(gte(P.pada, dua)).groupBy(sql`1`).orderBy(sql`1`),
        db.select({ fitur: P.fitur, ...hasil }).from(P).where(gte(P.pada, awalBulan)).groupBy(P.fitur),
        db.select({ peran: P.peran, ...hasil }).from(P).where(gte(P.pada, awalBulan)).groupBy(P.peran).orderBy(desc(TOKEN)).limit(20),
        db.select({ hasil: P.hasil, n: sql<number>`count(*)::int` }).from(P).where(gte(P.pada, awalBulan)).groupBy(P.hasil),
        db.select({ nilai: superAiUmpan.nilai, n: sql<number>`count(*)::int` }).from(superAiUmpan).where(gte(superAiUmpan.pada, awalBulan)).groupBy(superAiUmpan.nilai),
    ]);
    // Rata-rata dibagi hari sejak pemakaian pertama di jendela 14 hari, bukan selalu 14: paket yang baru dipakai 2 hari tidak terlihat hemat.
    const pertama = harian[0]?.tanggal, lama = pertama ? Math.round((Date.parse(hariIni) - Date.parse(pertama)) / 86_400_000) + 1 : 1, rata = harian.reduce((n, h) => n + h.token, 0) / lama;
    return { setelan, ...k, terpakai, rataHarian: Math.round(rata), habis: perkiraanHabis(k.sisa, rata, hariIni), akhirPaket: setelan.mulai ? geser(setelan.mulai, setelan.hari) : null, harian, fitur, peran, sebab, umpan, kunciTerisi: Boolean(process.env.ARIASETA_API_KEY) };
}

// ---- preferensi
const P = superAiPreferensi, milik = (a: Akun) => and(eq(P.userId, a.id), eq(P.peran, a.peran));
export type Preferensi = { mode: Mode; keaktifan: Keaktifan; belajar: "ya" | "tidak"; awal: Record<string, KodeKeahlian>; diabaikan: string[] };
export async function bacaPreferensi(a: Akun): Promise<Preferensi> {
    const rows = await db.select().from(P).where(milik(a)), h: Preferensi = { ...PREFERENSI_BAWAAN, awal: {}, diabaikan: [] };
    for (const r of rows) {
        if (r.status === "diabaikan") h.diabaikan.push(r.kunci);
        else if (periksaPreferensi(r.kunci, r.nilai) !== null) continue;
        else if (r.kunci.startsWith("awal:")) h.awal[r.kunci.slice(5)] = r.nilai as KodeKeahlian;
        else Object.assign(h, { [r.kunci]: r.nilai });
    }
    return h;
}
export async function simpanPreferensi(a: Akun, kunci: unknown, nilai: unknown, status: "aktif" | "diabaikan" = "aktif"): Promise<Tolak | { kunci: string }> {
    const salah = periksaPreferensi(kunci, nilai);
    if (salah) return tolak(400, salah);
    const isi = { userId: a.id, peran: a.peran, kunci: kunci as string, nilai: nilai as string, status, diubahPada: new Date() };
    await db.insert(P).values(isi).onConflictDoUpdate({ target: [P.userId, P.peran, P.kunci], set: isi });
    return { kunci: isi.kunci };
}
/** `kunci` null = seluruh ingatan preferensi akun ini di semua peran. */
export async function hapusPreferensi(a: Akun, kunci: string | null): Promise<number> {
    return (await db.delete(P).where(kunci === null ? eq(P.userId, a.id) : and(milik(a), eq(P.kunci, kunci))).returning({ k: P.kunci })).length;
}
/** Usulan dari kebiasaan sendiri, hanya bila pemakai menyalakan belajar. Tidak disimpan sebelum dikonfirmasi. */
export async function usulanPreferensi(a: Akun, p: Preferensi, kini = new Date()): Promise<{ kunci: string; nilai: KodeKeahlian; kali: number }[]> {
    if (p.belajar !== "ya") return [];
    const { rows } = await db.execute<{ bagian: string; keahlian: KodeKeahlian; kali: number }>(sql`SELECT '/' || split_part(m.halaman, '/', 2) AS bagian, m.keahlian, count(*)::int AS kali
        FROM super_ai_pesan m JOIN super_ai_percakapan c ON c.id = m.percakapan_id WHERE c.user_id = ${a.id} AND m.peran = ${a.peran} AND m.dari = 'ai' AND m.keahlian = ANY(${sql.param(KEAHLIAN.map((k) => k.kode))}::text[])
            AND m.pada >= ${geser(todayWita(kini), -BELAJAR.hari)}::date GROUP BY 1, 2 HAVING count(*) >= ${BELAJAR.kali} ORDER BY kali DESC, 1`);
    const lihat = new Set<string>();
    return rows.flatMap((r) => {
        const kunci = `awal:${bagianHalaman(r.bagian)}`;
        if (lihat.has(kunci) || p.awal[kunci.slice(5)] || p.diabaikan.includes(kunci)) return [];
        lihat.add(kunci);
        return [{ kunci, nilai: r.keahlian, kali: r.kali }];
    });
}

// ---- riwayat percakapan
const C = superAiPercakapan, M = superAiPesan, UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, PESAN_MAKS = 100;
export type JejakJawaban = { izin: string[]; cakupan: string[] };
export async function simpanPesan(a: Akun, id: string | null, tanya: string, halaman: string, j: Jawaban, jejak: JejakJawaban): Promise<{ percakapanId: string; pesanId: number }> {
    return db.transaction(async (tx) => {
        const [ada] = id && UUID.test(id) ? await tx.update(C).set({ diubahPada: new Date() }).where(and(eq(C.id, id), eq(C.userId, a.id))).returning({ id: C.id }) : [];
        const percakapanId = ada?.id ?? (await tx.insert(C).values({ id: randomUUID(), userId: a.id, judul: tanya.slice(0, 80) }).returning({ id: C.id }))[0].id;
        await tx.insert(M).values({ percakapanId, dari: "saya", isi: tanya, halaman, peran: a.peran });
        const [p] = await tx.insert(M).values({ percakapanId, dari: "ai", isi: (j.kalimat.join("\n") || "-").slice(0, 4000), jawaban: j, keahlian: j.keahlian, halaman, peran: a.peran, ...jejak }).returning({ id: M.id });
        return { percakapanId, pesanId: p.id };
    });
}
export const daftarPercakapan = (a: Akun) => db.select({ id: C.id, judul: C.judul, diubahPada: C.diubahPada }).from(C).where(eq(C.userId, a.id)).orderBy(desc(C.diubahPada)).limit(50);
export type Pesan = { id: number; dari: "saya" | "ai"; isi: string; jawaban: Jawaban | null; halaman: string; pada: string };
export const JAWABAN_TERTUTUP: Jawaban = { status: "ditolak", keahlian: "", kalimat: ["Jawaban ini memakai data yang tidak lagi boleh Anda buka."], tautan: [], sumber: [], peringatan: [] };
/** `masih` menilai ulang izin dan cakupan tiap jawaban lama: yang tidak lagi berhak tidak ikut terbaca (Q20, Q888). */
export async function bacaPercakapan(a: Akun, id: string, masih: (j: JejakJawaban) => Promise<boolean>): Promise<{ id: string; pesan: Pesan[] } | null> {
    const [c] = UUID.test(id) ? await db.select({ id: C.id }).from(C).where(and(eq(C.id, id), eq(C.userId, a.id))) : [];
    if (!c) return null;
    const rows = (await db.select().from(M).where(eq(M.percakapanId, id)).orderBy(desc(M.id)).limit(PESAN_MAKS)).reverse();
    return { id, pesan: await Promise.all(rows.map(async (m) => {
        const buka = m.dari === "saya" || await masih(m);
        return { id: m.id, dari: m.dari, isi: buka ? m.isi : JAWABAN_TERTUTUP.kalimat[0], jawaban: buka ? m.jawaban : JAWABAN_TERTUTUP, halaman: m.halaman, pada: m.pada.toISOString() };
    })) };
}
/** `id` null = seluruh riwayat akun ini. Catatan token (angka saja) dan laporan yang sengaja dikirim tidak ikut terhapus. */
export async function hapusPercakapan(a: Akun, id: string | null): Promise<number> {
    if (id !== null && !UUID.test(id)) return 0;
    return (await db.delete(C).where(id === null ? eq(C.userId, a.id) : and(eq(C.id, id), eq(C.userId, a.id))).returning({ id: C.id })).length;
}

// ---- penilaian dan laporan jawaban
const U = superAiUmpan;
export async function kirimUmpan(a: Akun, b: Record<string, unknown>): Promise<Tolak | { id: number }> {
    const nilai = b.nilai as Nilai;
    if (typeof b.nilai !== "string" || !Object.hasOwn(NILAI, b.nilai)) return tolak(400, "Penilaian tidak dikenal.");
    const lapor = NILAI[nilai].lapor, pertanyaan = teks(b.pertanyaan, 500), keahlian = teks(b.keahlian, 40);
    if (lapor && !pertanyaan) return tolak(400, "Laporan perlu menyertakan pertanyaannya.");
    // Yang hanya dinilai tidak menyimpan isi percakapan; laporan menyimpannya karena pengguna sengaja mengirimkannya.
    const [r] = await db.insert(U).values({ userId: a.id, nama: a.nama, nilai, keahlian, status: lapor ? "menunggu" : "tercatat", ...(lapor ? { pertanyaan, jawaban: teks(b.jawaban, 2000), catatan: teks(b.catatan, 500) } : {}) }).returning({ id: U.id });
    return { id: r.id };
}
/** Isi jawaban bisa memuat data (nama toko, nominal); pemeriksa tanpa izin keahliannya hanya melihat pertanyaan dan catatannya. */
export async function daftarUmpan(a: Akun) {
    const rows = await db.select().from(U).where(inArray(U.status, ["menunggu", "selesai"])).orderBy(sql`${U.status} = 'selesai'`, desc(U.id)).limit(200);
    return rows.map((r) => { const k = cariKeahlian(r.keahlian); return k && !bolehKeahlian(k, a.izin) ? { ...r, jawaban: `Tidak ditampilkan: data ${k.nama} di luar izin akun Anda.` } : r; });
}
export async function tutupUmpan(a: Akun, id: number, hasil: unknown): Promise<Tolak | { id: number }> {
    const isi = teks(hasil, 500);
    if (isi.length < 5) return tolak(400, "Tulis hasil pemeriksaannya, minimal 5 huruf.");
    const [r] = await db.update(U).set({ status: "selesai", hasil: isi, ditutupNama: a.nama, ditutupPada: new Date() }).where(and(eq(U.id, id), eq(U.status, "menunggu"))).returning({ id: U.id });
    return r ?? tolak(409, "Laporan ini sudah ditutup. Muat ulang daftarnya.");
}

// ---- SOP
const G = superAiPanduan;
/** SOP yang berlaku pada tanggal itu: per kode, versi terbit terbaru yang sudah mulai. Versi yang lebih baru tetapi belum mulai tidak menggantikan yang sekarang. */
export async function panduanBerlaku(tanggal = todayWita(new Date())): Promise<Artikel[]> {
    const rows = await db.selectDistinctOn([G.kode]).from(G).where(and(eq(G.status, "terbit"), sql`${G.berlakuMulai} <= ${tanggal}`)).orderBy(G.kode, desc(G.versi));
    return rows.filter((r) => r.berlakuSampai === null || r.berlakuSampai >= tanggal).map((r) => ({ id: `sop:${r.id}`, judul: r.judul, isi: r.pengecualian ? `${r.isi}\nPengecualian: ${r.pengecualian}` : r.isi, kata: [], tautan: [], sumber: `SOP ${r.kode} versi ${r.versi} (${r.bagian}), berlaku ${r.berlakuMulai}, disahkan ${r.disahkanNama}`, resmi: true, bolehAi: r.bolehAi }));
}
export const daftarPanduan = () => db.select().from(G).orderBy(G.kode, desc(G.versi)).limit(500);
/** `baru` = usulan dari kasus: tidak pernah menimpa draf atau versi yang sudah ada. */
export async function simpanPanduan(a: Pick<Akun, "nama">, b: Record<string, unknown>, baru = false): Promise<Tolak | { id: number; versi: number }> {
    const kode = teks(b.kode, 30).toUpperCase(), judul = teks(b.judul, 120), bagian = teks(b.bagian, 60), isi = teks(b.isi, 8000), pemilik = teks(b.pemilik, 80), pengecualian = teks(b.pengecualian, 2000), dokumen = teks(b.dokumen, 500), sampai = b.berlakuSampai || null;
    if (!/^[A-Z0-9][A-Z0-9-]{1,29}$/.test(kode)) return tolak(400, "Kode SOP hanya huruf, angka, dan tanda hubung.");
    if (judul.length < 5 || bagian.length < 3 || isi.length < 20) return tolak(400, "Judul, bagian, dan isi SOP wajib diisi (isi minimal 20 huruf).");
    if (!tanggalSah(b.berlakuMulai) || (sampai !== null && !tanggalSah(sampai))) return tolak(400, "Tanggal berlaku tidak sah.");
    if (sampai !== null && (sampai as string) < b.berlakuMulai) return tolak(400, "Tanggal akhir lebih awal daripada tanggal mulai.");
    const isian = { judul, bagian, isi, pemilik, pengecualian, dokumen, berlakuMulai: b.berlakuMulai, berlakuSampai: sampai as string | null, bolehAi: b.bolehAi === true, dibuatNama: a.nama, dibuatPada: new Date() };
    return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`super_ai:panduan:${kode}`}, 0))`);
        if (baru && (await tx.select({ id: G.id }).from(G).where(eq(G.kode, kode)).limit(1)).length) return tolak(409, "Panduan dari kasus ini sudah pernah diusulkan.");
        const [draf] = await tx.update(G).set(isian).where(and(eq(G.kode, kode), eq(G.status, "draf"))).returning({ id: G.id, versi: G.versi });
        if (draf) return draf;
        const [{ n }] = await tx.select({ n: sql<number>`coalesce(max(${G.versi}), 0)::int` }).from(G).where(eq(G.kode, kode));
        return (await tx.insert(G).values({ kode, versi: n + 1, ...isian }).returning({ id: G.id, versi: G.versi }))[0];
    });
}
/** terbit = disahkan apa adanya (`dilihat` = waktu simpan draf yang dibaca pengesah); cabut = tidak dipakai lagi, tetap tersimpan. */
export async function putuskanPanduan(a: Akun, id: number, aksi: "terbit" | "cabut", dilihat: unknown = null): Promise<Tolak | { id: number }> {
    const kini = new Date();
    return db.transaction(async (tx) => {
        const [r] = aksi === "terbit"
            ? await tx.update(G).set({ status: "terbit", disahkanNama: a.nama, disahkanPada: kini }).where(and(eq(G.id, id), eq(G.status, "draf"), sql`date_trunc('milliseconds', ${G.dibuatPada}) = ${teks(dilihat, 40) || null}::timestamptz`)).returning({ id: G.id, kode: G.kode, versi: G.versi })
            : await tx.update(G).set({ status: "dicabut" }).where(and(eq(G.id, id), eq(G.status, "terbit"))).returning({ id: G.id, kode: G.kode, versi: G.versi });
        if (!r) return tolak(409, "SOP ini sudah berubah sejak Anda membukanya. Muat ulang, baca lagi, lalu putuskan.");
        await tulisJejak(tx, "super_ai_panduan", String(id), aksi, a, { kode: r.kode, versi: r.versi });
        return { id: r.id };
    });
}

/** Petugas resmi (daftar Kasus) yang bisa ditanya bila panduannya belum ada. */
export async function petugasBagian(divisi: readonly string[]): Promise<string[]> {
    if (!divisi.length) return [];
    return (await db.select({ nama: kasusPetugas.nama }).from(kasusPetugas).where(and(inArray(kasusPetugas.divisi, divisi as never[]), eq(kasusPetugas.principal, ""))).limit(3)).map((r) => r.nama);
}
