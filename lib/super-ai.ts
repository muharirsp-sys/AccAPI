/*
 * Tujuan: SuPer AI (owner 22 Des 2026; Q1124, Q1168): menjelaskan saran order dan diagnosis Sales dengan bahasa sehari-hari. Hanya menjelaskan fakta yang sudah
 *   dihitung server; tidak memutuskan apa pun. Tanpa kunci, tanpa jaringan, atau jawaban menyimpang = penjelasan aturan (`cadangan`), jadi alur kerja tidak bergantung AI.
 * Caller: app/api/form-kontrol/super-ai/route.ts. Dependensi: env ARIASETA_API_KEY, router.ariaseta.com (DeepSeek saja, keputusan owner 14 Des 2026).
 * Main Functions: angkaSah, jelaskan, faktaSaran, faktaDiagnosis. Side Effects: HTTPS berbayar ke Ariaseta. Tidak me-log fakta maupun kunci.
 *
 * Yang dikirim sudah disamarkan: tanpa nama toko, nama Sales, kode, principal, atau nilai rupiah; barang disebut B1, B2, … dan namanya dipasang kembali di server.
 */
import { createHash } from "node:crypto";
import type { BarisKinerja } from "./kpi-sales-db";
import { rasioKunjungan, type Temuan } from "./kpi-sales";
import { ketahanan, saranIdeal, teksJumlah, type BarangStok } from "./form-kontrol/saran-stok";

export type Penjelasan = { sumber: "ai" | "aturan"; poin: string[] };
type Fakta = { tugas: string; fakta: unknown; ganti: Record<string, string>; cadangan: string[] };
const URL_AI = "https://router.ariaseta.com/v1/chat/completions", MODEL = "deepseek-v4.1-flash-1017", MAKS_POIN = 5;
const ATURAN = `Anda SuPer AI, asisten tim penjualan distributor di Indonesia. Jelaskan FAKTA yang diberikan dalam bahasa Indonesia yang sopan, singkat, dan mudah dipahami.
Aturan: pakai hanya fakta dan angka yang ada, jangan menghitung atau menambah angka baru, jangan menilai atau menyalahkan orang, sebut barang persis dengan sandinya (B1, B2), dan tulis langkah yang bisa dikerjakan.
Jawab JSON {"poin": ["..."]}, paling banyak ${MAKS_POIN} poin, tiap poin paling banyak 30 kata.`;

const angka = (s: string) => (s.match(/\d+(?:[.,]\d+)?/g) ?? []).map((x) => x.replace(",", "."));
/** Semua angka di jawaban harus ada di fakta: angka karangan membatalkan seluruh jawaban AI. */
export function angkaSah(poin: readonly string[], fakta: unknown): boolean {
    const ada = new Set(angka(JSON.stringify(fakta)));
    return poin.every((p) => angka(p.replace(/\bB\d+\b/g, "")).every((n) => ada.has(n)));
}
function bacaPoin(isi: unknown): string[] | null {
    try {
        const p = (JSON.parse(String(isi).replace(/^```(?:json)?|```$/g, "").trim()) as { poin?: unknown }).poin;
        return Array.isArray(p) && p.length > 0 && p.every((x) => typeof x === "string" && x.trim().length > 3 && x.length <= 400) ? p.slice(0, MAKS_POIN).map((x: string) => x.trim()) : null;
    } catch { return null; }
}

// ponytail: cache di memori proses (satu kontainer web), 200 fakta terakhir; fakta yang sama tidak dibayar dua kali.
const cache = new Map<string, string[]>();
export async function jelaskan(f: Fakta, kunci = process.env.ARIASETA_API_KEY, ambil: typeof fetch = fetch): Promise<Penjelasan> {
    const aturan: Penjelasan = { sumber: "aturan", poin: f.cadangan };
    if (!kunci) return aturan;
    const isi = JSON.stringify({ tugas: f.tugas, fakta: f.fakta }), k = createHash("sha256").update(isi).digest("hex");
    const pasang = (poin: string[]): Penjelasan => ({ sumber: "ai", poin: poin.map((p) => p.replace(/\bB\d+\b/g, (b) => f.ganti[b] ?? b)) });
    const lama = cache.get(k);
    if (lama) return pasang(lama);
    try {
        const r = await ambil(URL_AI, { method: "POST", headers: { Authorization: `Bearer ${kunci}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(25_000),
            body: JSON.stringify({ model: MODEL, messages: [{ role: "system", content: ATURAN }, { role: "user", content: isi }], response_format: { type: "json_object" }, reasoning_effort: "low", max_tokens: 4000 }) });
        if (!r.ok) { console.warn(`[super-ai] layanan menjawab ${r.status}; memakai penjelasan aturan`); return aturan; }
        const poin = bacaPoin(((await r.json()) as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]?.message?.content);
        const sandi = poin?.join(" ").match(/\bB\d+\b/g) ?? [];
        if (!poin || !angkaSah(poin, f.fakta) || sandi.some((b) => !f.ganti[b])) { console.warn("[super-ai] jawaban tidak sesuai fakta; memakai penjelasan aturan"); return aturan; }
        if (cache.size >= 200) cache.delete(cache.keys().next().value!);
        cache.set(k, poin);
        return pasang(poin);
    } catch (e) { console.warn("[super-ai] tidak terjangkau:", e instanceof Error ? e.name : "galat"); return aturan; }
}

/** Fakta saran order dari stok yang SUDAH tersimpan. Barang paling mendesak dulu, paling banyak 6. null = belum ada stok yang diperiksa. */
export function faktaSaran(barang: readonly BarangStok[], jarak: number): Fakta | null {
    const isi = barang.filter((b) => b.stok !== null);
    if (isi.length === 0) return null;
    const b = isi.map((x) => ({ x, hari: ketahanan(x.stok!, x.harian), saran: saranIdeal(x, x.stok!, jarak) })).filter((y) => y.saran > 0).sort((a, z) => (a.hari ?? 999) - (z.hari ?? 999)).slice(0, 6);
    if (b.length === 0) return { tugas: "Jelaskan mengapa belum perlu order.", fakta: { barangDiperiksa: isi.length, kunjunganBerikutnyaHari: jarak }, ganti: {}, cadangan: [`${isi.length} barang yang diperiksa masih cukup sampai kunjungan berikutnya (${jarak} hari lagi).`] };
    return { tugas: "Jelaskan ke Sales mengapa barang ini disarankan dan mana yang ditawarkan lebih dulu.", ganti: Object.fromEntries(b.map((y, i) => [`B${i + 1}`, y.x.nama])),
        fakta: { kunjunganBerikutnyaHari: jarak, barang: b.map((y, i) => ({ sandi: `B${i + 1}`, stok: teksJumlah(y.x.stok!, y.x.satuan), cukupHari: y.hari, saran: teksJumlah(y.saran, y.x.satuan), tanda: y.x.tanda.map((t) => t.replaceAll("_", " ")) })) },
        cadangan: b.slice(0, MAKS_POIN).map((y) => `${y.x.nama}: ${y.x.stok === 0 ? "stok kosong" : y.hari === null ? "kebutuhan harian belum diketahui" : `stok cukup ±${y.hari} hari`}, kunjungan berikutnya ${jarak} hari lagi. Tawarkan ${teksJumlah(y.saran, y.x.satuan)}.`) };
}
export function faktaDiagnosis(b: BarisKinerja, temuan: readonly Temuan[]): Fakta {
    const r = b.kunjungan && rasioKunjungan(b.kunjungan);
    return { tugas: "Bantu SPV memilih apa yang diperiksa lebih dulu bersama Sales ini, berurutan dari yang paling berpengaruh.", ganti: {},
        fakta: { lajuPersen: b.laju, dugaan: b.diagnosis?.hipotesis ?? null, kunjunganPersen: r, temuan: temuan.map((t) => ({ judul: t.judul, isi: t.isi, tindakan: t.tindakan })) },
        cadangan: temuan.length ? temuan.slice(0, MAKS_POIN).map((t) => `${t.judul}: ${t.isi} ${t.tindakan}`) : ["Tidak ada tanda yang perlu diperiksa dari data bulan ini."] };
}
