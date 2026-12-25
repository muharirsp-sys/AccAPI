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

/** Toko dari layar kunjungan: rute hari itu, luar rute, atau pengganti sementara. `tulis` = harus kunjungan yang sedang berjalan milik akun yang boleh mengisi. */
async function tokoDikunjungi(session: Parameters<typeof resolveScope>[0], perms: ReadonlySet<string>, k: ReturnType<typeof kunci>, tulis: boolean) {
    if (!lengkap(k)) return { galat: { status: 400, error: "Data kunjungan belum lengkap. Muat ulang halaman." } };
    const scope = await resolveScope(session);
    if (!perms.has(tulis ? "form_kontrol.submit" : "form_kontrol.view") || !await divisiSalesSah(scope, k.salesCode, k.principle, k.date)) return { galat: { status: 403, error: "Toko ini bukan di rute Anda." } };
    const salah = (tulis ? galatTanggalSalesman(scope, k.date, witaToday()) : null) ?? await db.transaction((tx) => galatBukanRute(tx, k));
    return salah ? { galat: { status: salah.status, error: salah.error } } : { toko: await tokoKunjungan(k.custCode, k.principle) };
}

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
            const h = await tokoDikunjungi(g.session, g.perms, kunci((x) => q.get(x)), false);
            if (!h.toko) return jawab(h);
            const [rows, transaksi] = await Promise.all([keluhanToko(h.toko, g.session.user.id), transaksiToko(h.toko)]);
            return jawab({ rows, transaksi });
        }
        const a = await akunKeluhan(g.session, g.perms);
        if (cari !== null) return jawab({ rows: await cariToko(cari, a.lihat) });
        if (no !== null) { const t = await tokoKantor(no, a); return t ? jawab({ toko: t, transaksi: await transaksiToko(t) }) : galat(404, "Toko tidak ditemukan di divisi yang boleh Anda lihat."); }
        if (id === null) return jawab({ rows: await daftarKeluhan(a, q.get("selesai") === "1"), bisaCatat: a.lihat.divisi?.length !== 0 });
        return ID.test(id) ? jawab(await rincianKeluhan(id, a)) : galat(400, "Nomor keluhan tidak valid.");
    } catch (e) { console.error("[keluhan] baca", sebabGalat(e)); return galat(500, "Keluhan gagal dibaca."); }
}

export async function POST(req: Request) {
    const g = await masuk(req);
    if (g.response) return g.response;
    const b = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (!b) return galat(400, "Isian tidak terbaca.");
    try {
        const k = kunci((x) => (b.kunjungan as Record<string, unknown> | undefined)?.[x]), dikunjungi = b.kunjungan ? await tokoDikunjungi(g.session, g.perms, k, true) : null;
        if (dikunjungi && !dikunjungi.toko) return jawab(dikunjungi);
        if (b.baru === undefined) {
            if (!ID.test(teks(b.id)) || !AKSI_KELUHAN_SAH.includes(b.aksi as AksiKeluhan)) return galat(400, "Tindakan tidak dikenal.");
            return jawab(await tindakKeluhan(teks(b.id), b.aksi as AksiKeluhan, b, { ...await akunKeluhan(g.session, g.perms), toko: dikunjungi?.toko }));
        }
        const u = uraiKeluhan(b.baru);
        if ("error" in u) return galat(400, u.error);
        if (u.isi.fotoUrl && !await access(path.join(UPLOAD_DIR, path.basename(u.isi.fotoUrl))).then(() => true, () => false)) return galat(400, "Foto tidak ditemukan di server. Ambil ulang fotonya.");
        if (dikunjungi) return jawab(await catatKeluhan({ ...u.isi, sumber: "kunjungan" }, dikunjungi.toko, { id: g.session.user.id, nama: g.session.user.name ?? g.session.user.id }, k.salesCode));
        if (u.isi.sumber === "kunjungan") return galat(400, "Pilih dari mana keluhan ini diterima.");
        const a = await akunKeluhan(g.session, g.perms), t = await tokoKantor(teks(b.no), a);
        return t ? jawab(await catatKeluhan(u.isi, t, a, null)) : galat(404, "Toko tidak ditemukan di divisi yang boleh Anda lihat.");
    } catch (e) { console.error("[keluhan] tulis", sebabGalat(e)); return galat(500, "Belum tersimpan. Muat ulang sebelum mencoba lagi."); }
}
