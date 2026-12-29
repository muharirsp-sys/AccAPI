/*
 * Tujuan: SATU pintu ke penyedia AI (owner Q15, Q24, Q697, Q874): sakelar per fitur, kuota paket, batas per akun, batas bersamaan, batas waktu dan token, pemeriksaan isi keluar,
 *   dan pencatatan token. Tertahan atau gagal = null; pemanggil selalu punya jawaban tanpa AI. Summary Promo tetap memakai jalurnya sendiri (Q7).
 * Caller: ./jelaskan (saran, diagnosis), ./asisten, lib/master-barang/uraikan (pembagian nama barang baru). Dependensi: ./aturan, ./samar (periksaKeluar), ./db (pintu bawaan), env ARIASETA_API_KEY, router.ariaseta.com
 *   (DeepSeek saja, keputusan owner 14 Des 2026). Main Functions: panggil. Uji: ./penyedia.test.ts.
 * Side Effects: HTTPS berbayar ke Ariaseta; satu baris super_ai_pemakaian per percobaan (angka saja). Tidak me-log pertanyaan, jawaban, maupun kunci.
 */
import type { Fitur } from "./aturan";
import { sebabGalat } from "../sebab-galat";
import { periksaKeluar } from "./samar";

const URL_AI = "https://router.ariaseta.com/v1/chat/completions", MODEL = "deepseek-v4.1-flash-1017";
export const BATAS = { waktuMs: 25_000, token: 4000, isi: 12_000, bersamaan: 4 } as const;
/** `ai` = jawaban model diterima. Selebihnya pengguna mendapat jawaban aturan. */
export type HasilPanggil = "ai" | "ditolak" | "gagal" | "ditahan" | "sibuk" | "mati" | "kuota" | "batas_akun";
export type Pemakai = { id: string; peran: string };
export type CatatanPakai = { fitur: Fitur; keahlian: string; userId: string; peran: string; hasil: HasilPanggil; masuk: number; keluar: number; ms: number };
export type Pintu = { tahan: (fitur: Fitur, pemakai: Pemakai) => Promise<"mati" | "kuota" | "batas_akun" | null>; catat: (c: CatatanPakai) => Promise<void> };
export type Layanan = { kunci?: string; ambil?: typeof fetch; pintu?: Pintu };

// Uji unit memakai pintu tiruan; basis data baru dibuka saat benar-benar dipakai.
const pintuBawaan: Pintu = { tahan: async (f, p) => (await import("./db")).tahan(f, p), catat: async (c) => (await import("./db")).catatPakai(c) };
let berjalan = 0;
// ponytail: simpanan di memori proses (satu kontainer web), 200 jawaban terakhir. Isinya jawaban tersamar, jadi tidak membawa data akun lain.
const simpanan = new Map<string, unknown>();

export async function panggil<T>(p: { fitur: Fitur; keahlian: string; pemakai: Pemakai; sistem: string; isi: string; rahasia: readonly string[]; /** "none" untuk pekerjaan memilah: berpikir menghabiskan jatah token sebelum jawabannya ditulis. */ pikir?: "none"; /** null = jawaban menyimpang, dibuang. */ baca: (teks: string) => T | null; /** Isi yang sama tidak dibayar dua kali. */ simpan?: string }, l: Layanan = {}): Promise<T | null> {
    const kunci = l.kunci ?? process.env.ARIASETA_API_KEY, ambil = l.ambil ?? fetch, pintu = l.pintu ?? pintuBawaan, mulai = Date.now();
    if (!kunci) return null;
    let masuk = 0, keluar = 0;
    const tutup = async (hasil: HasilPanggil, nilai: T | null = null) => {
        await pintu.catat({ fitur: p.fitur, keahlian: p.keahlian, userId: p.pemakai.id, peran: p.pemakai.peran, hasil, masuk, keluar, ms: Date.now() - mulai }).catch((e) => console.error("[super-ai] pemakaian tidak tercatat:", sebabGalat(e)));
        return nilai;
    };
    // Sakelar atau kuota yang tidak terbaca = jangan memanggil layanan berbayar.
    const tahan = await pintu.tahan(p.fitur, p.pemakai).catch(() => "mati" as const);
    if (tahan !== "mati" && p.simpan && simpanan.has(p.simpan)) return simpanan.get(p.simpan) as T;
    if (tahan) return tutup(tahan);
    const bocor = p.isi.length > BATAS.isi ? "terlalu panjang" : periksaKeluar(p.isi, p.rahasia);
    if (bocor) { console.warn(`[super-ai] tidak dikirim: isi memuat ${bocor} (${p.fitur}/${p.keahlian})`); return tutup("ditahan"); }
    if (berjalan >= BATAS.bersamaan) return tutup("sibuk");
    berjalan++;
    try {
        const r = await ambil(URL_AI, { method: "POST", headers: { Authorization: `Bearer ${kunci}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(BATAS.waktuMs),
            body: JSON.stringify({ model: MODEL, messages: [{ role: "system", content: p.sistem }, { role: "user", content: p.isi }], response_format: { type: "json_object" }, reasoning_effort: p.pikir ?? "low", ...(p.pikir ? { temperature: 0 } : {}), max_tokens: BATAS.token }) });
        if (!r.ok) { console.warn(`[super-ai] layanan menjawab ${r.status}`); return await tutup("gagal"); }
        const d = (await r.json()) as { choices?: { message?: { content?: unknown } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
        const teks = String(d.choices?.[0]?.message?.content ?? ""), bulat = (x: unknown, cadangan: number) => (Number.isFinite(x) && Number(x) >= 0 ? Math.round(Number(x)) : cadangan);
        // Penyedia yang tidak melaporkan pemakaian ditaksir 4 huruf per token, supaya kuota tidak terlihat utuh.
        masuk = bulat(d.usage?.prompt_tokens, Math.ceil((p.sistem.length + p.isi.length) / 4)); keluar = bulat(d.usage?.completion_tokens, Math.ceil(teks.length / 4));
        const nilai = p.baca(teks);
        if (nilai === null) console.warn(`[super-ai] jawaban tidak sesuai aturan (${p.fitur}/${p.keahlian})`);
        if (nilai !== null && p.simpan) { if (simpanan.size >= 200) simpanan.delete(simpanan.keys().next().value!); simpanan.set(p.simpan, nilai); }
        return await tutup(nilai === null ? "ditolak" : "ai", nilai);
    } catch (e) {
        console.warn("[super-ai] tidak terjangkau:", e instanceof Error ? e.name : "galat");
        return tutup("gagal");
    } finally { berjalan--; }
}
