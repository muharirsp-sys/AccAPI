/*
 * Tujuan: Pintu penerima dokumen dari luar perusahaan (owner Q743), TANPA akun. POST { aksi: buka|halaman|berkas|setuju, token, kode, ... }. Setiap permintaan membawa kunci tautan dan kodenya di badan kiriman, tidak pernah di alamat, supaya tidak tercatat di log.
 * Caller: app/(luar)/berbagi. Dependensi: lib/dokumen/luar (pemeriksaan kunci, kode, masa berlaku, dan catatannya), lib/kasir/bukti (batas ukuran badan). Main Functions: POST. Side Effects: tulis dokumen_tautan_catat, dokumen_setuju. Tidak memanggil Accurate.
 */
import { asal, berkasTautan, bukaTautan, halamanTautan, setujuTautan } from "@/lib/dokumen/luar";
import { galat, jawab } from "@/lib/hr/rute";
import { bacaBadanTerbatas } from "@/lib/kasir/bukti";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
const TINDAKAN = { buka: bukaTautan, halaman: halamanTautan, berkas: berkasTautan, setuju: setujuTautan };
export async function POST(req: Request) {
    const kirim = async (): Promise<Response> => {
        const b = await bacaBadanTerbatas(req, 4_000).then((x) => JSON.parse(new TextDecoder().decode(x)) as Record<string, unknown> | null, () => null).catch(() => null), aksi = b?.aksi;
        if (!b || typeof b !== "object" || typeof aksi !== "string" || !Object.hasOwn(TINDAKAN, aksi) || JSON.stringify(b).includes("\\u0000")) return galat(400, "Kiriman tidak terbaca. Muat ulang halaman.");
        const h = await TINDAKAN[aksi as keyof typeof TINDAKAN](b, asal(req));
        if (!("berkas" in h) || !h.berkas) return jawab(h);
        const f = h.berkas as { nama: string; tipe: string; isi: Buffer };
        return new Response(new Uint8Array(f.isi), { headers: { "content-type": f.tipe, "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.nama || "halaman.jpg")}`, "x-content-type-options": "nosniff", "content-security-policy": "sandbox" } });
    };
    const r = await kirim().catch((e) => { console.error("[berbagi]", sebabGalat(e)); return galat(500, "Dokumennya gagal dibuka. Coba lagi."); });
    r.headers.set("cache-control", "private, no-store"); r.headers.set("x-robots-tag", "noindex"); r.headers.set("referrer-policy", "no-referrer");
    return r;
}
