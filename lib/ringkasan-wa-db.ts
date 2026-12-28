/*
 * Tujuan: Ringkasan Form Kontrol harian ke grup WhatsApp tim (owner 12 Des 2026: 16.30 WITA, Senin–Sabtu, server WA sendiri di VPS = WAHA):
 *   muat angka per salesman, setelan grup per SPV/SM (app_setting), kirim lewat WAHA, klaim harian atomik (sekali per hari walau server
 *   dimulai ulang atau lebih dari satu proses), penjadwal tiap menit di proses Next (instrumentation.ts).
 * Caller: instrumentation.ts (mulaiJadwalRingkasanWa), app/api/form-kontrol/ringkasan-wa/route.ts.
 * Dependensi: lib/db, db/schema (appSetting, salesProfile, aoControlDaily, salesmanDailyReport, kunjunganLuarRute), lib/form-kontrol/db
 *   (ruteSemuaSalesman), lib/form-kontrol/nota-db (muatFormTagihan), lib/ringkasan-wa (murni). Env: WA_URL, WA_API_KEY, WA_SESSION.
 * Main Functions: bacaSetelanWa, simpanGrupWa, muatBarisRingkasan, statusWa, daftarGrupWa, kirimWa, jalankanRingkasan, mulaiJadwalRingkasanWa.
 * Side Effects: SELECT Form Kontrol; tulis app_setting (wa_ringkasan_grup / _tanggal / _hasil); HTTP ke server WA. Tidak menulis ke Accurate.
 *
 * ponytail: penjadwal = setInterval 60 dtk di proses Next (tanpa cron/Coolify baru). Klaim hari = UPSERT app_setting bersyarat, jadi dua
 *   proses atau restart tidak mengirim dua kali; kiriman yang GAGAL tidak diulang otomatis (hindari banjir pesan) — Admin memakai
 *   "Kirim sekarang" di Hierarki. Bila nanti ada lebih dari satu jadwal, pindahkan ke cron ber-CRON_SECRET.
 */
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { aoControlDaily, appSetting, kunjunganLuarRute, salesmanDailyReport, salesProfile } from "@/db/schema";
import { ruteSemuaSalesman } from "@/lib/form-kontrol/db";
import { muatFormTagihan } from "@/lib/form-kontrol/nota-db";
import { kunciNama } from "@/lib/form-kontrol/constants";
import { terjadwal, tulisHasil } from "@/lib/otomatis/catat";
import { bacaGrupWa, pukulWita, susunPesanSm, susunPesanSpv, tanggalWita, waktunyaKirim, type BarisSales } from "@/lib/ringkasan-wa";

const K_GRUP = "wa_ringkasan_grup", K_TGL = "wa_ringkasan_tanggal", K_HASIL = "wa_ringkasan_hasil";
/** Kunci penerima: "SPV:<nama akun SPV>" atau "SM:<nama SM>". */
export type GrupWa = Record<string, { chatId: string; nama: string }>;
export type HasilRingkasan = { tanggal: string; pada: string; pemicu: string; terkirim: string[]; gagal: { kunci: string; pesan: string }[]; lewati: string[] };

const env = () => ({ url: (process.env.WA_URL ?? "").replace(/\/+$/, ""), key: process.env.WA_API_KEY ?? "", sesi: process.env.WA_SESSION || "default" });
export const waSiap = () => Boolean(env().url);

async function baca<T>(key: string, awal: T): Promise<T> {
    const [r] = await db.select({ value: appSetting.value }).from(appSetting).where(eq(appSetting.key, key)).limit(1);
    try { return r ? JSON.parse(r.value) as T : awal; } catch { return awal; }
}
async function tulis(key: string, value: unknown, oleh: string | null) {
    const v = JSON.stringify(value), now = new Date();
    await db.insert(appSetting).values({ key, value: v, updatedBy: oleh, updatedAt: now })
        .onConflictDoUpdate({ target: appSetting.key, set: { value: v, updatedBy: oleh, updatedAt: now } });
}

export async function bacaSetelanWa() {
    return { grup: await baca<GrupWa>(K_GRUP, {}), hasil: await baca<HasilRingkasan | null>(K_HASIL, null) };
}

/** Simpan peta penerima -> grup; nilai null/chatId kosong = penerima itu tidak dikirimi. */
export async function simpanGrupWa(grup: Record<string, { chatId: string; nama: string } | null>, oleh: string) {
    const bersih: GrupWa = {};
    for (const [k, v] of Object.entries(grup)) {
        if (!/^(SPV|SM):.+/.test(k) || !v) continue;
        const chatId = String(v.chatId ?? "").trim();
        if (!/^[0-9-]+@g\.us$/.test(chatId)) throw new Error(`Grup untuk ${k} tidak terbaca. Pilih ulang grupnya.`);
        bersih[k] = { chatId, nama: String(v.nama ?? "").slice(0, 120) };
    }
    await tulis(K_GRUP, bersih, oleh);
    return bersih;
}

/** Angka satu tanggal per salesman ber-SPV/SM: rute (JKS hari itu + luar rute), kunjungan, order, tagih, Form Tagihan, laporan sore. */
export async function muatBarisRingkasan(tanggal: string): Promise<BarisSales[]> {
    const profil = await db.select({ salesCode: salesProfile.salesCode, salesName: salesProfile.salesName, spvName: salesProfile.spvName, smName: salesProfile.smName })
        .from(salesProfile).where(sql`${salesProfile.spvName} IS NOT NULL OR ${salesProfile.smName} IS NOT NULL`);
    if (profil.length === 0) return [];
    const kode = profil.map((p) => p.salesCode);
    const [rute, luar, ao, lapor, form] = await Promise.all([
        ruteSemuaSalesman(tanggal),
        db.select({ s: kunjunganLuarRute.salesCode, n: sql<number>`count(*)::int` }).from(kunjunganLuarRute)
            .where(and(eq(kunjunganLuarRute.tanggal, tanggal), isNull(kunjunganLuarRute.dibatalkanPada), inArray(kunjunganLuarRute.salesCode, kode)))
            .groupBy(kunjunganLuarRute.salesCode),
        db.select({ s: aoControlDaily.salesCode,
            dikunjungi: sql<number>`count(*) FILTER (WHERE ${aoControlDaily.checkinAt} IS NOT NULL)::int`,
            order: sql<number>`count(*) FILTER (WHERE ${aoControlDaily.status} IN ('ordered', 'active'))::int`,
            tidakOrder: sql<number>`count(*) FILTER (WHERE ${aoControlDaily.status} = 'not_order' AND ${aoControlDaily.tujuan} IS NULL)::int`,
            tertagih: sql<string>`coalesce(sum(${aoControlDaily.tagihNominal}) FILTER (WHERE ${aoControlDaily.tagihStatus} = 'tertagih'), 0)`,
            notaTertagih: sql<number>`coalesce(sum(jsonb_array_length(${aoControlDaily.tagihNota})) FILTER (WHERE ${aoControlDaily.tagihStatus} = 'tertagih'), 0)::int`,
            tidakTertagih: sql<number>`count(*) FILTER (WHERE ${aoControlDaily.tagihStatus} = 'tidak_tertagih')::int` })
            .from(aoControlDaily).where(and(eq(aoControlDaily.date, tanggal), inArray(aoControlDaily.salesCode, kode))).groupBy(aoControlDaily.salesCode),
        db.select({ s: salesmanDailyReport.salesCode }).from(salesmanDailyReport)
            .where(and(eq(salesmanDailyReport.date, tanggal), isNotNull(salesmanDailyReport.submittedAt), inArray(salesmanDailyReport.salesCode, kode))),
        muatFormTagihan(tanggal, kode),
    ]);
    const toko = new Map<string, Set<string>>();
    for (const r of rute) toko.set(r.salesCode, (toko.get(r.salesCode) ?? new Set()).add(`${r.principle}|${r.custCode}`));
    const nLuar = new Map(luar.map((x) => [x.s, Number(x.n)]));
    const nAo = new Map(ao.map((x) => [x.s, x]));
    const sudah = new Set(lapor.map((x) => x.s));
    const nForm = new Map(form.map((f) => { const a = f.nota.filter((n) => !n.dibuangPada); return [f.salesCode, { n: a.length, sisa: a.reduce((s, n) => s + Number(n.sisa), 0) }]; }));
    return profil.map((p) => {
        const a = nAo.get(p.salesCode), f = nForm.get(p.salesCode);
        return { salesCode: p.salesCode, salesName: p.salesName, spvName: p.spvName, smName: p.smName,
            rute: (toko.get(p.salesCode)?.size ?? 0) + (nLuar.get(p.salesCode) ?? 0), dikunjungi: Number(a?.dikunjungi ?? 0), order: Number(a?.order ?? 0),
            tidakOrder: Number(a?.tidakOrder ?? 0), tertagih: Number(a?.tertagih ?? 0), notaTertagih: Number(a?.notaTertagih ?? 0),
            tidakTertagih: Number(a?.tidakTertagih ?? 0), formNota: f?.n ?? 0, formSisa: f?.sisa ?? 0, laporan: sudah.has(p.salesCode) };
    }).filter((b) => b.rute > 0 || b.dikunjungi > 0);
}

async function waFetch(path: string, init?: RequestInit) {
    const e = env();
    if (!e.url) throw new Error("Server WA belum dipasang (WA_URL kosong).");
    const r = await fetch(`${e.url}${path}`, { ...init, headers: { "Content-Type": "application/json", ...(e.key ? { "X-Api-Key": e.key } : {}), ...init?.headers },
        cache: "no-store", signal: AbortSignal.timeout(15_000) });
    const teks = await r.text();
    if (!r.ok) throw new Error(`Server WA menjawab ${r.status}: ${teks.slice(0, 160)}`);
    try { return teks ? JSON.parse(teks) : null; } catch { return teks; }
}

/** Status sesi WA (WORKING = siap kirim; SCAN_QR_CODE = nomor bot belum ditautkan). */
export async function statusWa(): Promise<string> {
    const d = await waFetch(`/api/sessions/${encodeURIComponent(env().sesi)}`);
    return String((d as Record<string, unknown> | null)?.status ?? "TIDAK DIKENAL");
}
export async function daftarGrupWa() {
    return bacaGrupWa(await waFetch(`/api/${encodeURIComponent(env().sesi)}/groups`));
}
export async function kirimWa(chatId: string, text: string) {
    await waFetch("/api/sendText", { method: "POST", body: JSON.stringify({ session: env().sesi, chatId, text }) });
}

/** Pesan untuk satu kunci penerima ("SPV:x" / "SM:y") dari baris tanggal itu; null = penerima tanpa salesman hari itu. */
export function pesanUntuk(kunci: string, tanggal: string, baris: readonly BarisSales[], pukul = pukulWita(new Date())): string | null {
    const [jenis, nama] = [kunci.slice(0, kunci.indexOf(":")), kunci.slice(kunci.indexOf(":") + 1)];
    const xs = baris.filter((b) => kunciNama(jenis === "SPV" ? b.spvName : b.smName) === kunciNama(nama));
    if (xs.length === 0) return null;
    return jenis === "SPV" ? susunPesanSpv(tanggal, nama, xs, pukul) : susunPesanSm(tanggal, nama, xs, pukul);
}

/** Kirim ringkasan tanggal itu ke semua grup terpetakan (atau `hanya` kunci tertentu); hasil disimpan untuk layar Hierarki. */
export async function jalankanRingkasan(tanggal: string, o: { hanya?: string[]; pemicu: string }): Promise<HasilRingkasan> {
    const [{ grup }, baris] = await Promise.all([bacaSetelanWa(), muatBarisRingkasan(tanggal)]);
    const hasil: HasilRingkasan = { tanggal, pada: new Date().toISOString(), pemicu: o.pemicu, terkirim: [], gagal: [], lewati: [] };
    for (const [kunci, g] of Object.entries(grup)) {
        if (o.hanya && !o.hanya.includes(kunci)) continue;
        const teks = pesanUntuk(kunci, tanggal, baris);
        if (!teks) { hasil.lewati.push(kunci); continue; }
        // ponytail: jeda 2 dtk antar-grup (nomor bot tidak resmi; kiriman beruntun mudah dianggap spam). 15 grup = ±30 dtk.
        if (hasil.terkirim.length + hasil.gagal.length > 0) await new Promise((r) => setTimeout(r, 2_000));
        try { await kirimWa(g.chatId, teks); hasil.terkirim.push(kunci); }
        catch (e) { hasil.gagal.push({ kunci, pesan: e instanceof Error ? e.message : String(e) }); }
    }
    // Pesan sudah terkirim: gagal mencatat hasil tidak boleh membuat pemanggil mengira kiriman gagal (lalu mengulang = pesan dobel).
    await tulis(K_HASIL, hasil, null).catch((e) => console.error("[ringkasan-wa] hasil tidak tercatat", e));
    return hasil;
}

/** Klaim tanggal pengiriman otomatis: true sekali per tanggal (UPSERT bersyarat; proses lain / restart mendapat false). */
export async function klaimHari(tanggal: string): Promise<boolean> {
    const r = await db.execute(sql`INSERT INTO app_setting (key, value, updated_by, updated_at) VALUES (${K_TGL}, ${JSON.stringify(tanggal)}, 'sistem', now())
        ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now() WHERE app_setting.value <> excluded.value RETURNING key`);
    return (r.rows?.length ?? 0) > 0;
}

/** Penjadwal 16.30 WITA (instrumentation.ts). Tanpa WA_URL hanya mencatat bahwa pengirimannya dimatikan. Satu interval per proses. */
export function mulaiJadwalRingkasanWa() {
    const g = globalThis as { __jadwalRingkasanWa?: NodeJS.Timeout };
    if (g.__jadwalRingkasanWa) return;
    const mati = () => tulisHasil("ringkasan", { mulai: Date.now(), dijeda: true, mati: true });
    if (!waSiap()) void mati();
    let sudah = "", kosong = "";
    g.__jadwalRingkasanWa = setInterval(() => {
        const t = waktunyaKirim(new Date());
        if (!t || t === sudah) return;
        if (!waSiap()) { sudah = t; return void mati(); }
        // Belum ada grup terpetakan = hari TIDAK diklaim (grup yang dipilih sore itu tetap dikirimi pada menit berikutnya).
        void bacaSetelanWa().then(({ grup }) => (Object.keys(grup).length === 0 ? null : klaimHari(t))).then(async (menang) => {
            // Belum ada grup yang dipilih: dicatat sekali sehari supaya layarnya tidak menyebutnya terlambat.
            if (menang === null) { if (kosong !== t) { kosong = t; await mati(); } return; }
            sudah = t;
            if (!menang) return;
            await terjadwal("ringkasan", async () => {
                const h = await jalankanRingkasan(t, { pemicu: "jadwal 16.30" });
                console.log(`[ringkasan-wa] ${t}: terkirim ${h.terkirim.length}, gagal ${h.gagal.length}, lewati ${h.lewati.length}`);
                return h.gagal.length ? [`pengiriman pesan (${h.gagal.length} gagal)`] : [];
            });
        }).catch((e) => console.error("[ringkasan-wa] gagal", e));
    }, 60_000);
    g.__jadwalRingkasanWa.unref?.();
}

export const hariIniWita = () => tanggalWita(new Date());
