/*
 * Tujuan: Kalender kerja Sales. GET ?tahun= = ubahan tahun itu; POST { tanggal, principle, kerja, keterangan } = tambah ubahan (yang terbaru berlaku, riwayat tetap).
 * Caller: tabs/TabKinerja.tsx. Dependensi: lib/kpi-sales-db, lib/rbac/resolve (form_kontrol.view / manage). Main Functions: GET, POST.
 * Side Effects: INSERT kalender_kerja + audit. Tidak mengubah hitungan insentif.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { resolveScope, writeKontrolAudit } from "@/lib/form-kontrol";
import { bacaKalender, tambahKalender } from "@/lib/kpi-sales-db";
import { jawabGalat } from "@/lib/order-cabang";
import { witaToday } from "@/lib/beranda";

const teks = (v: unknown) => (typeof v === "string" ? v.trim() : "");
export async function GET() {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    try {
        const y = Number(witaToday().slice(0, 4)), scope = await resolveScope(gate.session);
        return NextResponse.json({ rows: await bacaKalender(`${y}-01-01`, `${y + 1}-12-31`), bolehUbah: scope.allowedSalesCodes === null && gate.perms.has("form_kontrol.manage") });
    } catch (e) {
        console.error("[kalender-kerja] gagal membaca", e instanceof Error ? e.message : e);
        return NextResponse.json({ error: "Kalender kerja gagal dibaca." }, { status: 500 });
    }
}
export async function POST(req: Request) {
    const gate = await requirePermissionH("form_kontrol.manage");
    if (gate.response) return gate.response;
    try {
        const b = await req.json().catch(() => null) as Record<string, unknown> | null, scope = await resolveScope(gate.session);
        if (scope.allowedSalesCodes !== null) return NextResponse.json({ kode: "FORBIDDEN", error: "Kalender kerja diatur oleh Admin." }, { status: 403 });
        if (typeof b?.kerja !== "boolean") return NextResponse.json({ kode: "INPUT_TIDAK_VALID", error: "Pilih libur atau hari kerja." }, { status: 400 });
        const hasil = await tambahKalender({ tanggal: teks(b.tanggal), principle: teks(b.principle), kerja: b.kerja, keterangan: teks(b.keterangan), oleh: gate.session.user.id });
        if ("galat" in hasil) return jawabGalat(hasil.galat);
        await writeKontrolAudit("kalender_kerja", hasil.id, "tambah", gate.session.user.id, gate.session.user.name, b);
        return NextResponse.json({ success: true, id: hasil.id });
    } catch (e) {
        console.error("[kalender-kerja] gagal menyimpan", e instanceof Error ? e.message : e);
        return NextResponse.json({ kode: "GAGAL_DISIMPAN", error: "Kalender belum tersimpan. Coba lagi." }, { status: 500 });
    }
}
