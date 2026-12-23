/*
 * Tujuan: Pengiriman perubahan SuPer AI; galat dari server dilempar sebagai kalimat yang bisa ditampilkan.
 * Caller: components/super-ai/**, app/(dashboard)/super-ai/**. Dependensi: lib/tampil (sebabHttp). Main Functions: kirimAi. Side Effects: HTTP.
 */
import { sebabHttp } from "@/lib/tampil";
export async function kirimAi(url: string, isi?: Record<string, unknown>, metode: "POST" | "PATCH" | "DELETE" = "POST"): Promise<Record<string, unknown>> {
    const res = await fetch(url, { method: metode, ...(isi ? { headers: { "content-type": "application/json" }, body: JSON.stringify(isi) } : {}) }).catch(() => { throw new Error(sebabHttp(0)); });
    const j = await res.json().catch(() => ({})) as Record<string, unknown>;
    if (!res.ok) throw new Error(typeof j.error === "string" ? j.error : sebabHttp(res.status));
    return j;
}
