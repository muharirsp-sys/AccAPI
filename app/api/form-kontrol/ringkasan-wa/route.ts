/*
 * Tujuan: Setelan + kirim manual Ringkasan WA 16.30 (owner 12 Des 2026: ringkasan sore ke grup WhatsApp tim SPV dan SM; server WA sendiri).
 * Caller: app/(dashboard)/form-kontrol/tabs/RingkasanWa.tsx (di tab Hierarki).
 * Dependensi: lib/ringkasan-wa-db, lib/form-kontrol (resolveScope, namaAkunPeran), lib/order-cabang (jawabGalat).
 * Main Functions: GET -> { siap, status, grupWa[], penerima[], grup, hasil }; PUT { grup } simpan pemetaan; POST { aksi: "pratinjau" | "kirim",
 *   tanggal?, hanya? } -> pesan / hasil kirim.
 * Side Effects: PUT menulis app_setting wa_ringkasan_grup; POST kirim mengirim pesan WhatsApp lewat server WA dan menulis wa_ringkasan_hasil.
 *
 * Hanya cakupan global (admin/manager/admin_sales, izin form_kontrol.manage) — selain itu 403, sama dengan Hierarki.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { namaAkunPeran, resolveScope } from "@/lib/form-kontrol";
import { jawabGalat } from "@/lib/order-cabang";
import { bacaSetelanWa, daftarGrupWa, hariIniWita, jalankanRingkasan, muatBarisRingkasan, pesanUntuk, simpanGrupWa, statusWa, waSiap } from "@/lib/ringkasan-wa-db";
import { galatRute } from "@/lib/form-kontrol/galat-rute";
import { sebabGalat } from "@/lib/sebab-galat";

const TGL = /^\d{4}-\d{2}-\d{2}$/;
const pesanGalat = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function gerbang() {
    const gate = await requirePermissionH("form_kontrol.manage");
    if (gate.response) return { response: gate.response };
    const scope = await resolveScope(gate.session);
    if (scope.allowedSalesCodes !== null) return { response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
    return { session: gate.session };
}

/** Penerima = akun SPV / SM aktif (kunci "SPV:<nama>" / "SM:<nama>"), sama dengan pilihan di Hierarki. */
async function penerima() {
    const [spv, sm] = await Promise.all([namaAkunPeran("spv"), namaAkunPeran("sm")]);
    return [...[...new Set(spv)].sort().map((n) => ({ kunci: `SPV:${n}`, jenis: "SPV", nama: n })),
        ...[...new Set(sm)].sort().map((n) => ({ kunci: `SM:${n}`, jenis: "SM", nama: n }))];
}

export async function GET() {
    const g = await gerbang();
    if (g.response) return g.response;
    try {
        const [setelan, daftar] = await Promise.all([bacaSetelanWa(), penerima()]);
        let status = "BELUM DIPASANG", grupWa: { id: string; nama: string }[] = [], galat: string | null = null;
        if (waSiap()) {
            try { status = await statusWa(); if (status === "WORKING") grupWa = await daftarGrupWa(); }
            catch (e) { status = "TIDAK TERJANGKAU"; galat = pesanGalat(e); }
        }
        return NextResponse.json({ siap: waSiap(), status, galat, grupWa, penerima: daftar, ...setelan });
    } catch (e) {
        return galatRute("ringkasan-wa GET", e);
    }
}

export async function PUT(req: Request) {
    const g = await gerbang();
    if (g.response) return g.response;
    const body = (await req.json().catch(() => null)) as { grup?: unknown } | null;
    if (!body?.grup || typeof body.grup !== "object" || Array.isArray(body.grup)) return jawabGalat({ status: 400, kode: "GRUP_TIDAK_SAH", error: "Pilihan grup tidak terbaca. Muat ulang halaman." });
    try {
        return NextResponse.json({ grup: await simpanGrupWa(body.grup as Record<string, { chatId: string; nama: string } | null>, g.session.user.id) });
    } catch (e) {
        return jawabGalat({ status: 400, kode: "GRUP_TIDAK_SAH", error: pesanGalat(e) });
    }
}

export async function POST(req: Request) {
    const g = await gerbang();
    if (g.response) return g.response;
    const body = (await req.json().catch(() => null)) as { aksi?: unknown; tanggal?: unknown; hanya?: unknown } | null;
    const tanggal = typeof body?.tanggal === "string" && TGL.test(body.tanggal) ? body.tanggal : hariIniWita();
    const hanya = Array.isArray(body?.hanya) ? body.hanya.filter((x): x is string => typeof x === "string") : undefined;
    try {
        if (body?.aksi === "pratinjau") {
            const [baris, daftar] = await Promise.all([muatBarisRingkasan(tanggal), penerima()]);
            const pesan = daftar.filter((p) => !hanya || hanya.includes(p.kunci)).map((p) => ({ kunci: p.kunci, teks: pesanUntuk(p.kunci, tanggal, baris) }));
            return NextResponse.json({ tanggal, pesan });
        }
        if (body?.aksi !== "kirim") return jawabGalat({ status: 400, kode: "AKSI_TIDAK_DIKENAL", error: "Permintaan tidak dikenal. Muat ulang halaman." });
        if (!waSiap()) return jawabGalat({ status: 503, kode: "WA_BELUM_DIPASANG", error: "Server WA belum dipasang (WA_URL kosong)." });
        return NextResponse.json(await jalankanRingkasan(tanggal, { hanya, pemicu: `manual ${g.session.user.name ?? g.session.user.id}` }));
    } catch (e) {
        console.error("[form-kontrol] ringkasan-wa POST", sebabGalat(e));
        return jawabGalat({ status: 500, kode: "RINGKASAN_GAGAL", error: pesanGalat(e) });
    }
}
