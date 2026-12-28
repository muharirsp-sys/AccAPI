/*
 * Tujuan: Kredit lintas principal (owner Q1025, Q1061-Q1063). GET ?bagian=pengajuan[&selesai=1] | satu&id= | order | antre | cek&ref=&no= | toko[&cari=] | rinci&no= | pengecualian.
 *   POST { aksi: ajukan|teruskan|bukti|verifikasi|putus|batal, ... } sebagai JSON, atau multipart `data` + `bukti` untuk ajukan yang membawa foto.
 * Caller: app/(dashboard)/kredit, components/order/PeriksaKredit, app/(dashboard)/antrean-faktur. Dependensi: lib/kredit/{aturan,db}, lib/kasir/bukti (berkas), lib/order-cabang (cakupan divisi), FastAPI GET /orders/{id}, lib/rbac/resolve.
 * Izin: rincian piutang divisi lain hanya Credit Control. Admin Order hanya tahu ada risiko, tanpa nama principal dan angkanya; Sales hanya pengajuannya sendiri.
 * Main Functions: GET, POST. Side Effects: tulis lewat lib/kredit/db; berkas bukti ke volume data. Tidak memanggil Accurate.
 */
import { NextResponse } from "next/server";
import { BuktiRusak, MAKS_BADAN_SETORAN_BYTES, MAKS_BUKTI_BYTES, BadanTerlaluBesar, bacaBadanTerbatas, hapusBukti, jenisBukti, normalkanBukti, simpanBukti } from "@/lib/kasir/bukti";
import { IZIN_AJUKAN, IZIN_KREDIT, IZIN_KREDIT_HALAMAN, IZIN_VERIFIKASI, type Aksi } from "@/lib/kredit/aturan";
import * as kredit from "@/lib/kredit/db";
import { cakupanCabang, jawabGalat, type GalatOrder } from "@/lib/order-cabang";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";

const BACKEND = process.env.FASTAPI_BASE_URL || process.env.NEXT_PUBLIC_FASTAPI_BASE_URL || "http://localhost:8000";
const galat = (status: number, error: string, kode = "DITOLAK") => NextResponse.json({ ok: false, kode, error }, { status });
const jawab = (h: object) => ("galat" in h ? jawabGalat(h.galat as GalatOrder) : NextResponse.json({ ok: true, ...h }));
const punya = (izin: ReadonlySet<string>, daftar: readonly string[]) => daftar.some((k) => izin.has(k));

async function masuk(req: Request): Promise<{ response: NextResponse } | { response?: undefined; aktor: kredit.Aktor }> {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return { response: gate.response };
    const izin = gate.perms as ReadonlySet<string>, u = gate.session.user;
    return punya(izin, IZIN_KREDIT_HALAMAN) || izin.has("order.view") ? { aktor: { id: u.id, nama: u.name ?? u.id, izin } } : { response: galat(403, "Akun Anda belum diberi izin pemeriksaan kredit. Hubungi Admin.") };
}

export async function GET(req: Request) {
    try {
        const g = await masuk(req);
        if (g.response) return g.response;
        const q = new URL(req.url).searchParams, a = g.aktor, rinci = kredit.lihatRincian(a.izin), t = (k: string) => (q.get(k) ?? "").trim().slice(0, 120), bagian = q.get("bagian");
        const izin = { rincian: rinci, putus: a.izin.has(IZIN_KREDIT.putus), petugas: rinci || a.izin.has("order.edit"), ajukan: punya(a.izin, IZIN_AJUKAN), periksa: punya(a.izin, [IZIN_KREDIT.bukti, ...IZIN_VERIFIKASI]) };
        if (["order", "toko", "rinci", "pengecualian"].includes(bagian ?? "") && !rinci) return galat(403, "Piutang toko di semua principal hanya untuk Credit Control.");
        switch (bagian) {
            case "pengajuan": return jawab({ rows: await kredit.daftarPengajuan(q.get("selesai") === "1", a), izin });
            case "satu": { const id = Number(t("id")); return Number.isSafeInteger(id) && id > 0 ? jawab(await kredit.rinciPengajuan(id, a)) : galat(400, "Nomor pengajuan salah."); }
            case "antre": {
                if (!rinci && !a.izin.has("order.view")) return galat(403, "Akses antrean faktur tidak diizinkan.");
                const h = await kredit.orderAntre();
                return jawab({ periksa: h.periksa, risiko: h.berisiko.map((o) => o.ref), izin });
            }
            case "cek": {
                if (!rinci && !a.izin.has("order.view")) return galat(403, "Akses order tidak diizinkan.");
                const c = rinci ? { cakupan: { semua: true } as const } : await cakupanCabang(a.id, a.izin);
                return "galat" in c ? jawabGalat(c.galat) : jawab({ ...await kredit.cekOrder(t("ref"), t("no"), c.cakupan), izin });
            }
            case "order": return jawab({ rows: (await kredit.orderAntre()).berisiko, izin });
            case "toko": return jawab({ rows: await kredit.daftarToko(t("cari")), izin });
            case "rinci": return jawab(await kredit.rinciToko(t("no"), a));
            case "pengecualian": return jawab({ rows: await kredit.daftarPengecualian(), izin });
            default: return galat(400, "Bagian tidak dikenal.");
        }
    } catch (e) { console.error("[kredit] baca", sebabGalat(e)); return galat(500, "Data kredit gagal dibaca. Coba lagi.", "GAGAL"); }
}

type Badan = { isi: Record<string, unknown> | null; berkas: File | null };
async function badan(req: Request): Promise<Badan> {
    const mentah = await bacaBadanTerbatas(req, MAKS_BADAN_SETORAN_BYTES), jenis = req.headers.get("content-type") ?? "";
    const urai = (s: unknown) => { try { const v = typeof s === "string" ? JSON.parse(s) : null; return v && typeof v === "object" ? v as Record<string, unknown> : null; } catch { return null; } };
    if (!jenis.toLowerCase().startsWith("multipart/form-data")) return { isi: urai(new TextDecoder().decode(mentah)), berkas: null };
    const fd = await new Response(mentah as BodyInit, { headers: { "content-type": jenis } }).formData().catch(() => null), b = fd?.get("bukti");
    return { isi: urai(fd?.get("data")), berkas: b instanceof File && b.size > 0 ? b : null };
}
/** Order web yang belum masuk antrean, dibaca dengan sesi pengajunya. null = tidak terbaca atau bukan order web. */
async function orderWeb(req: Request, ref: string): Promise<{ customerNo: string; nilai: number } | null> {
    if (!ref || ref.includes(":")) return null;
    const r = await fetch(`${BACKEND}/orders/${encodeURIComponent(ref)}`, { headers: { cookie: req.headers.get("cookie") ?? "" }, cache: "no-store", signal: AbortSignal.timeout(20_000) }).catch(() => null);
    const o = r?.ok ? (await r.json().catch(() => null) as { order?: { customer_no?: string; result?: { net?: unknown } } } | null)?.order : null, nilai = Number(o?.result?.net ?? 0);
    return o?.customer_no ? { customerNo: o.customer_no, nilai: Number.isFinite(nilai) ? nilai : 0 } : null;
}

export async function POST(req: Request) {
    let berkas: string | null = null;
    try {
        const g = await masuk(req);
        if (g.response) return g.response;
        const a = g.aktor, { isi: b, berkas: f } = await badan(req), t = (k: string, n = 500) => (typeof b?.[k] === "string" ? (b[k] as string).trim().slice(0, n) : ""), angka = (k: string) => (typeof b?.[k] === "number" && Number.isFinite(b[k]) ? b[k] as number : null);
        const aksi = t("aksi", 20), id = angka("id") ?? 0;
        switch (aksi) {
            case "ajukan": {
                if (!punya(a.izin, IZIN_AJUKAN)) return galat(403, "Akun Anda tidak punya izin mengajukan pemeriksaan kredit.");
                const c = kredit.lihatRincian(a.izin) ? { cakupan: { semua: true } as const } : await cakupanCabang(a.id, a.izin);
                if ("galat" in c) return jawabGalat(c.galat);
                if (f) {
                    const mentah = new Uint8Array(await f.arrayBuffer()), jenis = jenisBukti(mentah);
                    if (f.size > MAKS_BUKTI_BYTES || !jenis) return galat(400, "Bukti harus foto JPG, PNG, atau PDF, paling besar 5 MB.", "BUKTI_SALAH");
                    const n = await normalkanBukti(mentah, jenis);
                    berkas = await simpanBukti(n.isi, n.jenis);
                }
                const ref = t("orderRef", 200), h = await kredit.ajukan({ sebab: t("sebab", 20), catatan: t("catatan"), buktiRef: t("buktiRef", 100), buktiNominal: angka("buktiNominal"), buktiTanggal: t("buktiTanggal", 10), customerNo: t("customerNo", 60), orderRef: ref, berkas }, await orderWeb(req, ref), c.cakupan, a);
                if ("galat" in h) await hapusBukti(berkas);
                return jawab(h);
            }
            case "teruskan": return jawab(await kredit.teruskan(t("orderRef", 200), a));
            case "bukti": case "verifikasi": case "putus": case "batal":
                return jawab(await kredit.tindak(id, aksi satisfies Aksi, { cocok: typeof b?.cocok === "boolean" ? b.cocok : undefined, keputusan: t("keputusan", 20), alasan: t("alasan"), pesan: t("pesan", 300), nilai: angka("nilai"), sampai: t("sampai", 10), versi: angka("versi") ?? -1 }, a));
            default: return galat(400, "Tindakan tidak dikenal.");
        }
    } catch (e) {
        if (e instanceof BadanTerlaluBesar) return galat(413, "Bukti paling besar 5 MB.", "BUKTI_SALAH");
        if (e instanceof BuktiRusak) return galat(400, "Foto bukti tidak terbaca. Ambil ulang fotonya.", "BUKTI_SALAH");
        // Hasil tulisnya belum pasti (koneksi putus saat menyimpan): berkas yang mungkin sudah terikat tidak dihapus.
        console.error("[kredit] tulis", sebabGalat(e), berkas ? "berkas bukti dibiarkan" : "");
        return galat(500, "Perubahan gagal disimpan. Muat ulang lalu periksa dulu sebelum mengulang.", "GAGAL");
    }
}
