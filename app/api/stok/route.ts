/*
 * Tujuan: Stok yang bisa dipesan (owner Q168, Q169, Q326, Q1023, Q1064, Q1065). GET ?bagian=cek&kode=..&kode=..[&untuk=web:<id order>] = sisa per barang untuk formulir order;
 *   barang[&cari=] = daftar; rinci&no= = order yang mengurangi satu barang; gudang&no= = stok gudang lain dari Accurate; kurang[&selesai=1]; hilang; so_lama. POST { aksi, ... }.
 * Caller: components/order/KurangStok, app/(dashboard)/stok. Dependensi: lib/stok/{db,so,aturan}, lib/order-cabang (cakupan divisi), lib/rbac/resolve.
 * Izin: membaca dan mencatat kekurangan = IZIN_STOK_HALAMAN, Sales hanya divisinya dan tanpa nama toko pemesan lain; hilang dan so_lama = petugas stok; menahan dan melepas = stok.atur.
 * Main Functions: GET, POST. Side Effects: tulis stok_tahan, stok_lepas, stok_kurang; gudang dan so_lama membaca Accurate.
 */
import { NextResponse } from "next/server";
import { resolveSyncCredentials } from "@/lib/accurate-session";
import { cakupanCabang, jawabGalat, type Cakupan, type GalatOrder } from "@/lib/order-cabang";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";
import { IZIN_STOK, IZIN_STOK_HALAMAN } from "@/lib/stok/aturan";
import * as stok from "@/lib/stok/db";
import { soLama } from "@/lib/stok/so";

export const runtime = "nodejs";

const galat = (status: number, error: string, kode = "DITOLAK") => NextResponse.json({ ok: false, kode, error }, { status });
const jawab = (h: object) => ("galat" in h ? jawabGalat(h.galat as GalatOrder) : NextResponse.json({ ok: true, ...h }));

type Masuk = { response: NextResponse } | { response?: undefined; aktor: stok.Aktor; cakupan: Cakupan; petugas: boolean };
async function masuk(req: Request): Promise<Masuk> {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return { response: gate.response };
    const izin = gate.perms as ReadonlySet<string>, u = gate.session.user;
    if (!IZIN_STOK_HALAMAN.some((k) => izin.has(k))) return { response: galat(403, "Akun Anda belum diberi izin melihat stok. Hubungi Admin.") };
    const aktor = { id: u.id, nama: u.name ?? u.id, izin };
    if (izin.has(IZIN_STOK.lihat) || izin.has(IZIN_STOK.atur)) return { aktor, cakupan: { semua: true }, petugas: true };
    const c = await cakupanCabang(u.id, izin);
    return "galat" in c ? { response: jawabGalat(c.galat) } : { aktor, cakupan: c.cakupan, petugas: c.cakupan.semua };
}

export async function GET(req: Request) {
    try {
        const g = await masuk(req);
        if (g.response) return g.response;
        const q = new URL(req.url).searchParams, no = (q.get("no") ?? "").slice(0, 60), khusus = g.aktor.izin.has(IZIN_STOK.lihat) || g.aktor.izin.has(IZIN_STOK.atur);
        switch (q.get("bagian")) {
            case "cek": {
                const kode = q.getAll("kode").map((k) => k.trim()).filter((k) => k && k.length <= 60);
                return kode.length > 200 ? galat(400, "Paling banyak 200 barang sekali cek.") : jawab(await stok.tersedia(kode, g.cakupan, q.get("untuk") ?? undefined));
            }
            case "barang": return jawab({ ...await stok.daftarBarang(q.get("cari") ?? "", g.cakupan), izin: { khusus, atur: g.aktor.izin.has(IZIN_STOK.atur), petugas: g.petugas } });
            case "rinci": return jawab(await stok.rinciBarang(no, g.cakupan, g.petugas));
            case "gudang": return jawab(await stok.gudangLain(no, g.cakupan, g.petugas));
            case "kurang": return jawab(await stok.daftarKurang(q.get("selesai") !== "1", g.petugas, g.aktor));
            case "hilang": return khusus ? jawab(await stok.penjualanHilang()) : galat(403, "Hanya petugas stok yang melihat perkiraan penjualan hilang.");
            case "so_lama": {
                if (!khusus) return galat(403, "Hanya petugas stok yang melihat Sales Order lama.");
                const a = await resolveSyncCredentials();
                return a.creds ? jawab({ rows: await soLama(a.creds) }) : galat(503, a.error, "SESI_ACCURATE");
            }
            default: return galat(400, "Bagian tidak dikenal.");
        }
    } catch (e) { console.error("[stok] baca", sebabGalat(e)); return galat(500, "Data stok gagal dibaca. Coba lagi.", "GAGAL"); }
}

const ATUR = new Set(["tahan", "tahan_lepas", "order_lepas", "order_hitung"]);
export async function POST(req: Request) {
    try {
        const g = await masuk(req);
        if (g.response) return g.response;
        const b = await req.json().catch(() => null) as Record<string, unknown> | null, aksi = String(b?.aksi ?? "");
        const t = (k: string) => (typeof b?.[k] === "string" ? (b[k] as string).slice(0, 500) : ""), id = typeof b?.id === "number" && Number.isSafeInteger(b.id) ? b.id : 0;
        if (ATUR.has(aksi) && !g.aktor.izin.has(IZIN_STOK.atur)) return galat(403, "Akun Anda tidak punya izin mengatur stok.");
        switch (aksi) {
            case "tahan": return jawab(await stok.tambahTahan({ itemNo: t("itemNo"), jenis: t("jenis"), jumlah: typeof b!.jumlah === "number" && Number.isFinite(b!.jumlah) ? b!.jumlah : null, satuan: t("satuan"), alasan: t("alasan"), sampai: t("sampai") }, g.aktor));
            case "tahan_lepas": return jawab(await stok.lepasTahan(id, t("alasan"), g.aktor));
            case "order_lepas": case "order_hitung": return jawab(await stok.aturLepas({ dokumen: t("dokumen"), aktif: aksi === "order_lepas", alasan: t("alasan") }, g.aktor));
            case "kurang_tutup": return jawab(await stok.tutupKurang({ id, status: t("status"), catatan: t("catatan") }, g.aktor));
            case "kurang_catat": {
                const baris = (Array.isArray(b!.baris) ? b!.baris as (Record<string, unknown> | null)[] : []).map((x) => ({ code: String(x?.code ?? "").trim(), unit: String(x?.unit ?? ""), quantity: String(x?.quantity ?? "").trim(), kurang: Number(x?.kurang), pilihan: String(x?.pilihan ?? ""),
                    ...(typeof x?.ganti === "string" && x.ganti ? { ganti: x.ganti } : {}) }));
                return jawab(await stok.catatKurang({ kunci: t("kunci"), orderRef: t("orderRef"), customerNo: t("customerNo"), tanggal: t("tanggal"), baris }, g.cakupan, g.aktor));
            }
            default: return galat(400, "Tindakan tidak dikenal.");
        }
    } catch (e) { console.error("[stok] tulis", sebabGalat(e)); return galat(500, "Perubahan stok gagal disimpan. Coba lagi.", "GAGAL"); }
}
