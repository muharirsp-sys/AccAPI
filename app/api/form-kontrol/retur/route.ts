/*
 * Tujuan: Permintaan retur kunjungan. GET ?salesCode&custCode&principle&date = retur kunjungan itu. POST { …kunci, isian } = ajukan, langsung diputuskan dari riwayat toko;
 *   POST { id, putusan, jumlah?, catatan? } = penolakan Admin sebelum SRB (atau putusan permintaan lama), atau `dibatalkan` oleh Sales pemilik selama masih diajukan atau belum masuk SRB. Sales hanya melihat riwayat barang yang kurang (tanpaRiwayat).
 * Caller: visit/[custCode]/ReturKunjungan.tsx, tabs/TabTindakLanjut.tsx. Dependensi: lib/form-kontrol/{retur-db,saran-stok,scope}.
 * Izin: ajukan/batal = form_kontrol.submit; putusan = form_kontrol.manage dengan cakupan semua (Admin/Manager/Admin Sales), bukan Sales atau SPV.
 * Main Functions: GET, POST. Side Effects: retur_kunjungan + kontrol_audit_log. Tidak menulis Accurate.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { galatTanggalSalesman, resolveScope, writeKontrolAudit } from "@/lib/form-kontrol";
import { divisiSalesSah } from "@/lib/form-kontrol/scope";
import { ajukanRetur, daftarRetur, putuskanRetur, type PutusanRetur } from "@/lib/form-kontrol/retur-db";
import { periksaRetur } from "@/lib/form-kontrol/saran-stok";
import { jawabGalat } from "@/lib/order-cabang";
import { tanpaRiwayat } from "@/lib/retur/sisa";
import { witaToday } from "@/lib/beranda";

const teks = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const kunci = (f: (k: string) => unknown) => ({ salesCode: teks(f("salesCode")), custCode: teks(f("custCode")), principle: teks(f("principle")), date: teks(f("date")) });
const sah = (k: ReturnType<typeof kunci>) => Boolean(k.salesCode && k.custCode && k.principle && /^\d{4}-\d{2}-\d{2}$/.test(k.date));
const tolak = (status: number, kode: string, error: string) => NextResponse.json({ kode, error }, { status });

export async function GET(req: Request) {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    try {
        const p = new URL(req.url).searchParams, k = kunci((x) => p.get(x)), scope = await resolveScope(gate.session);
        if (!sah(k)) return tolak(400, "INPUT_TIDAK_VALID", "Data kunjungan belum lengkap. Muat ulang halaman.");
        if (!await divisiSalesSah(scope, k.salesCode, k.principle, k.date)) return tolak(403, "FORBIDDEN", "Forbidden");
        const rows = await daftarRetur([k.salesCode], k);
        return NextResponse.json({ rows: scope.salesCode ? rows.map(tanpaRiwayat) : rows });
    } catch (e) {
        console.error("[retur-kunjungan] gagal membaca", e instanceof Error ? e.message : e);
        return tolak(500, "RETUR_GAGAL_DIBACA", "Daftar retur gagal dibaca.");
    }
}

export async function POST(req: Request) {
    const gate = await requirePermissionH("form_kontrol.submit");
    if (gate.response) return gate.response;
    try {
        const body = await req.json().catch(() => null) as Record<string, unknown> | null, scope = await resolveScope(gate.session), oleh = gate.session.user.id;
        if (!body) return tolak(400, "INPUT_TIDAK_VALID", "Isian tidak terbaca.");
        if (body.putusan !== undefined) {
            const putusan = teks(body.putusan) as PutusanRetur["putusan"];
            if (!["disetujui", "sebagian", "ditolak", "dibatalkan"].includes(putusan) || !teks(body.id)) return tolak(400, "INPUT_TIDAK_VALID", "Permintaan tidak dikenal. Muat ulang halaman.");
            const pejabat = scope.allowedSalesCodes === null && gate.perms.has("form_kontrol.manage");
            if (!pejabat && !(putusan === "dibatalkan" && scope.salesCode)) return tolak(403, "FORBIDDEN", "Retur hanya bisa diputuskan Admin.");
            const hasil = await putuskanRetur({ id: teks(body.id), putusan, jumlah: typeof body.jumlah === "number" ? body.jumlah : null, catatan: teks(body.catatan).slice(0, 300) || null, fakturAsal: teks(body.fakturAsal).slice(0, 80) || null, oleh,
                salesCode: pejabat ? null : [scope.salesCode!, ...(scope.menggantikan ?? []).map((g) => g.salesCode)] });
            if ("galat" in hasil) return jawabGalat(hasil.galat);
            await writeKontrolAudit("retur", hasil.id, putusan, oleh, gate.session.user.name, body);
            return NextResponse.json({ success: true, id: hasil.id });
        }
        const k = kunci((x) => body[x]);
        if (!sah(k)) return tolak(400, "INPUT_TIDAK_VALID", "Data kunjungan belum lengkap. Muat ulang halaman.");
        if (!await divisiSalesSah(scope, k.salesCode, k.principle, k.date)) return tolak(403, "FORBIDDEN", "Forbidden");
        const mundur = galatTanggalSalesman(scope, k.date, witaToday());
        if (mundur) return jawabGalat(mundur);
        const cek = periksaRetur(body);
        if ("error" in cek) return tolak(400, "RETUR_TIDAK_VALID", cek.error);
        const hasil = await ajukanRetur({ ...k, isi: cek.isi, oleh, penulis: { pemilik: scope.salesCode === k.salesCode, hariIni: witaToday() } });
        if ("galat" in hasil) return jawabGalat(hasil.galat);
        await writeKontrolAudit("retur", hasil.id, "ajukan", oleh, gate.session.user.name, body);
        return NextResponse.json({ success: true, id: hasil.id });
    } catch (e) {
        console.error("[retur-kunjungan] gagal menyimpan", e instanceof Error ? e.message : e);
        return tolak(500, "RETUR_GAGAL_DISIMPAN", "Permintaan retur belum tersimpan. Coba lagi.");
    }
}
