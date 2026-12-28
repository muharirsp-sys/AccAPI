/*
 * Tujuan: Satu pintu tulis layar Rekapan Nota. Koneksi putus, 502 ke atas, atau badan bukan JSON tidak pernah dilempar mentah ("Failed to
 *   fetch") dan tidak disebut gagal: `pasti` = false dan pesannya menyuruh memeriksa dulu, karena datanya mungkin sudah tersimpan.
 * Caller: RekapanNota, area/Area, kanvas/Kanvas, wave/[id]/WaveDetail.
 * Dependensi: form-kontrol/lapangan (ambilJson), principal-order/bersama (PESAN_TIDAK_PASTI). Main Functions: kirimJson. Side Effects: HTTP tulis.
 */
import { ambilJson } from "../form-kontrol/lapangan";
import { PESAN_TIDAK_PASTI } from "../principal-order/bersama";

/** Tidak pernah melempar. Pemanggil memuat ulang data saat `ok` salah (kalimat belum pasti menyebutnya). FormData dikirim apa adanya. */
export async function kirimJson<T extends object = Record<string, unknown>>(url: string, method: string, body: unknown): Promise<{ ok: boolean; pasti: boolean; status: number; payload: Partial<T> & { error?: string } }> {
    const r = await ambilJson(url, body instanceof FormData ? { method, body } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const pasti = r.status !== 0 && r.data !== null && (r.status < 502 || typeof r.data.error === "string");
    return { ok: pasti && r.status >= 200 && r.status < 300, pasti, status: r.status, payload: (pasti ? r.data : { error: PESAN_TIDAK_PASTI }) as Partial<T> & { error?: string } };
}
