/*
 * Tujuan: Rekonsiliasi KPI (P0.6, owner Q286, Q288, Q291-Q294). GET ?periode=YYYY-MM = angka seluruh perusahaan + daftar terbitan; &telusur=<jenis>&principal=&sales=&toko= =
 *   baris sampai dokumen; ?terbitan=<id> = laporan yang dibekukan. POST { periode, ke, catatan } = terbitkan.
 * Caller: app/(dashboard)/kamus-kpi. Dependensi: lib/kpi/db, lib/rbac/resolve. Izin: kpi.lihat (seluruh perusahaan); terbitkan = kpi.lihat dan kpi.sahkan_finance.
 * Main Functions: GET, POST. Side Effects: INSERT kpi_terbitan. Tidak menulis Accurate atau tabel insentif.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { jawabGalat } from "@/lib/order-cabang";
import { witaToday } from "@/lib/beranda";
import { JENIS_TELUSUR, PERIODE, bacaTerbitan, daftarTerbitan, rekonsiliasi, telusur, terbitkan, type JenisTelusur } from "@/lib/kpi/db";
import { sebabGalat } from "@/lib/sebab-galat";

const tolak = (status: number, error: string) => NextResponse.json({ error }, { status });
export async function GET(req: Request) {
    const gate = await requirePermissionH("kpi.lihat");
    if (gate.response) return gate.response;
    const q = new URL(req.url).searchParams, ambil = (k: string) => (q.get(k) ?? "").trim(), periode = ambil("periode"), hariIni = witaToday(), id = q.get("terbitan"), jenis = q.get("telusur");
    try {
        if (id !== null) {
            const t = /^\d{1,15}$/.test(id) ? await bacaTerbitan(Number(id)) : null;
            return t ? NextResponse.json({ ok: true, terbitan: t }) : tolak(404, "Laporan ini tidak ada.");
        }
        if (!PERIODE.test(periode) || periode > hariIni.slice(0, 7)) return tolak(400, "Pilih bulan yang sudah berjalan.");
        if (jenis !== null) {
            const sampai = ambil("sampai");
            if (!JENIS_TELUSUR.includes(jenis as JenisTelusur) || !/^\d{4}-\d{2}-\d{2}$/.test(sampai) || !sampai.startsWith(periode) || Number.isNaN(Date.parse(sampai))) return tolak(400, "Rincian yang diminta tidak dikenal.");
            return NextResponse.json({ ok: true, ...await telusur({ periode, sampai, jenis: jenis as JenisTelusur, principal: ambil("principal"), sales: ambil("sales"), toko: ambil("toko") }, hariIni) });
        }
        const [data, terbitan] = await Promise.all([rekonsiliasi(periode, hariIni), daftarTerbitan(periode)]);
        return NextResponse.json({ ok: true, data, terbitan, bolehTerbit: gate.perms.has("kpi.sahkan_finance") });
    } catch (e) { console.error("[kpi] rekonsiliasi", sebabGalat(e)); return tolak(500, "Rekonsiliasi gagal dibaca."); }
}

export async function POST(req: Request) {
    const gate = await requirePermissionH("kpi.sahkan_finance");
    if (gate.response) return gate.response;
    if (!gate.perms.has("kpi.lihat")) return tolak(403, "Menerbitkan laporan juga membutuhkan izin melihat rekonsiliasi.");
    const b = await req.json().catch(() => null) as Record<string, unknown> | null, u = gate.session.user;
    if (typeof b?.periode !== "string" || !Number.isSafeInteger(b.ke) || (b.ke as number) < 1) return tolak(400, "Muat ulang halaman, lalu terbitkan lagi.");
    try {
        const h = await terbitkan({ periode: b.periode, ke: b.ke as number, catatan: typeof b.catatan === "string" ? b.catatan : "" }, { id: u.id, nama: u.name ?? u.id }, witaToday());
        return "galat" in h ? jawabGalat(h.galat) : NextResponse.json({ ok: true, ...h });
    } catch (e) { console.error("[kpi] terbitkan", sebabGalat(e)); return tolak(500, "Laporan belum terbit. Muat ulang sebelum mencoba lagi."); }
}
