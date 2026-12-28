/*
 * Tujuan: Meminta layanan Python menggambar halaman dokumen, dengan sesi petugas yang membagikannya. Caller: app/api/dokumen (tindakan bagikan). Dependensi: python_backend/routers/dokumen_halaman.py. Main Functions: gambarHalaman. Side Effects: HTTP ke FastAPI.
 */
import { tolak } from "@/lib/hr/dasar";
import type { Gambar } from "./luar";

const BACKEND = process.env.FASTAPI_BASE_URL || process.env.NEXT_PUBLIC_FASTAPI_BASE_URL || "http://localhost:8000";
export const gambarHalaman = (cookie: string): Gambar => async (f, cap) => {
    const fd = new FormData();
    fd.set("berkas", new File([new Uint8Array(f.isi)], "dokumen", { type: f.tipe })); fd.set("cap", cap);
    const r = await fetch(`${BACKEND}/dokumen/halaman`, { method: "POST", headers: { cookie }, body: fd, cache: "no-store", signal: AbortSignal.timeout(50_000) }).catch(() => null), j = await r?.json().catch(() => null) as { halaman?: string[]; error?: string } | null;
    return r?.ok && j?.halaman?.length ? j.halaman.map((h) => Buffer.from(h, "base64")) : tolak(r && r.status < 500 ? 400 : 503, r && r.status < 500 && typeof j?.error === "string" ? j.error : "Halaman dokumennya gagal disiapkan. Coba lagi sebentar.");
};
