/*
 * Tujuan: Keluhan pelanggan (owner Q1080, Q777). GET = keluhan terbuka yang boleh dilihat akun ini; ?selesai=1 = yang terakhir ditutup; ?id= = rincian; ?cari= = cari toko; ?toko= = transaksi satu toko;
 *   ?salesCode&custCode&principle&date = keluhan dan transaksi toko yang sedang dikunjungi. POST { baru: isian, kunjungan | no } = catat; POST { id, aksi, ... } = satu tindakan.
 * Caller: app/(dashboard)/keluhan, visit/[custCode]/KeluhanToko.tsx. Dependensi: lib/keluhan/{aturan,db}, lib/form-kontrol (rute dan tanggal Sales), lib/pelanggan/db (cariToko), lib/rbac/resolve.
 * Izin: IZIN_KELUHAN; mencatat saat kunjungan = form_kontrol.submit; siapa boleh apa = periksaAksi. Main Functions: GET, POST. Side Effects: lihat catatKeluhan dan tindakKeluhan. Tidak menulis Accurate.
 */
import { NextResponse } from "next/server";
import { access } from "node:fs/promises";
import path from "node:path";
import { db } from "@/lib/db";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { witaToday } from "@/lib/beranda";
import { galatTanggalSalesman, resolveScope } from "@/lib/form-kontrol";
import { galatBukanRute } from "@/lib/form-kontrol/db";
import { divisiSalesSah } from "@/lib/form-kontrol/scope";
import { UPLOAD_DIR } from "@/lib/form-kontrol/uploads";
import { AKSI_KELUHAN_SAH, IZIN_KELUHAN, uraiKeluhan, type AksiKeluhan } from "@/lib/keluhan/aturan";
import { akunKeluhan, catatKeluhan, daftarKeluhan, keluhanToko, rincianKeluhan, tindakKeluhan, tokoKantor, tokoKunjungan, transaksiToko } from "@/lib/keluhan/db";
import { cariToko } from "@/lib/pelanggan/db";
import { sebabGalat } from "@/lib/sebab-galat";

/** `kode` membuat layar kunjungan menampilkan kalimatnya apa adanya (form-kontrol/lapangan kirimFk). */
const galat = (status: number, error: string) => NextResponse.json({ kode: "DITOLAK", error }, { status });
const jawab = (h: object) => { const g = (h as { galat?: { status: number; error: string } }).galat; return g ? galat(g.status, g.error) : NextResponse.json({ ok: true, ...h }); };
const teks = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const kunci = (f: (k: string) => unknown) => ({ salesCode: teks(f("salesCode")), custCode: teks(f("custCode")), principle: teks(f("principle")), date: teks(f("date")) });
const lengkap = (k: ReturnType<typeof kunci>) => Boolean(k.salesCode && k.custCode && k.principle && /^\d{4}-\d{2}-\d{2}$/.test(k.date));
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function masuk(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return { response: gate.response };
    if (!IZIN_KELUHAN.some((k) => gate.perms.has(k))) return { response: galat(403, "Akun Anda belum diberi izin keluhan pelanggan. Hubungi Admin.") };
    return { perms: gate.perms as ReadonlySet<string>, session: gate.session };
}

export async function GET(req: Request) {
    const g = await masuk(req);
    if (g.response) return g.response;
    const q = new URL(req.url).searchParams, id = q.get("id"), cari = q.get("cari"), no = q.get("toko");
    try {
        if (q.has("custCode")) {
            const k = kunci((x) => q.get(x));
            if (!lengkap(k)) return galat(400, "Data kunjungan belum lengkap. Muat ulang halaman.");
            if (!g.perms.has("form_kontrol.view") || !await divisiSalesSah(await resolveScope(g.session), k.salesCode, k.principle, k.date)) return galat(403, "Toko ini bukan di rute Anda.");
            const t = await tokoKunjungan(k.custCode, k.principle), [rows, transaksi] = await Promise.all([keluhanToko(t, g.session.user.id), transaksiToko(t)]);
            return jawab({ rows, transaksi });
        }
        const a = await akunKeluhan(g.session, g.perms);
        if (cari !== null) return jawab({ rows: await cariToko(cari, a.catat) });
        if (no !== null) { const t = await tokoKantor(no, a); return t ? jawab({ toko: t, transaksi: await transaksiToko(t) }) : galat(404, "Toko tidak ditemukan di divisi yang boleh Anda catat."); }
        if (id === null) return jawab({ rows: await daftarKeluhan(a, q.get("selesai") === "1"), bisaCatat: a.catat.divisi?.length !== 0 });
        return ID.test(id) ? jawab(await rincianKeluhan(id, a)) : galat(400, "Nomor keluhan tidak valid.");
    } catch (e) { console.error("[keluhan] baca", sebabGalat(e)); return galat(500, "Keluhan gagal dibaca."); }
}

export async function POST(req: Request) {
    const g = await masuk(req);
    if (g.response) return g.response;
    const b = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (!b) return galat(400, "Isian tidak terbaca.");
    try {
        if (b.baru === undefined) {
            if (!ID.test(teks(b.id)) || !AKSI_KELUHAN_SAH.includes(b.aksi as AksiKeluhan)) return galat(400, "Tindakan tidak dikenal.");
            const a = await akunKeluhan(g.session, g.perms), k = kunci((x) => (b.kunjungan as Record<string, unknown> | undefined)?.[x]);
            // Pengganti sementara menjawab dari layar kunjungannya: divisi rute yang digantikan ikut terbaca selama kunjungan itu sah.
            if (a.lihat.divisi && lengkap(k) && await divisiSalesSah(await resolveScope(g.session), k.salesCode, k.principle, k.date)) a.lihat = { ...a.lihat, divisi: [...a.lihat.divisi, (await tokoKunjungan(k.custCode, k.principle)).divisi] };
            return jawab(await tindakKeluhan(teks(b.id), b.aksi as AksiKeluhan, b, a));
        }
        const u = uraiKeluhan(b.baru);
        if ("error" in u) return galat(400, u.error);
        if (u.isi.fotoUrl && !await access(path.join(UPLOAD_DIR, path.basename(u.isi.fotoUrl))).then(() => true, () => false)) return galat(400, "Foto tidak ditemukan di server. Ambil ulang fotonya.");
        if (b.kunjungan) {
            const k = kunci((x) => (b.kunjungan as Record<string, unknown>)[x]), scope = await resolveScope(g.session);
            if (!lengkap(k)) return galat(400, "Data kunjungan belum lengkap. Muat ulang halaman.");
            if (!g.perms.has("form_kontrol.submit") || !await divisiSalesSah(scope, k.salesCode, k.principle, k.date)) return galat(403, "Toko ini bukan di rute Anda.");
            const mundur = galatTanggalSalesman(scope, k.date, witaToday()) ?? await db.transaction((tx) => galatBukanRute(tx, k));
            if (mundur) return galat(mundur.status, mundur.error);
            return jawab(await catatKeluhan({ ...u.isi, sumber: "kunjungan" }, await tokoKunjungan(k.custCode, k.principle), { id: g.session.user.id, nama: g.session.user.name ?? g.session.user.id }, k.salesCode));
        }
        if (u.isi.sumber === "kunjungan") return galat(400, "Pilih dari mana keluhan ini diterima.");
        const a = await akunKeluhan(g.session, g.perms), t = await tokoKantor(teks(b.no), a);
        return t ? jawab(await catatKeluhan(u.isi, t, a, null)) : galat(404, "Toko tidak ditemukan di divisi yang boleh Anda catat.");
    } catch (e) { console.error("[keluhan] tulis", sebabGalat(e)); return galat(500, "Belum tersimpan. Muat ulang sebelum mencoba lagi."); }
}
