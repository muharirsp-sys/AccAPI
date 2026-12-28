/*
 * Tujuan: Kasus antarbagian (P1.5, owner Q37-Q53). GET = kasus terbuka yang boleh dilihat akun ini; ?selesai=1 = yang terakhir ditutup; ?id=<n> = rincian;
 *   ?jumlah=1 = angka Beranda; ?hambatan=1 = bagian mana menunggu bagian mana (Q763, khusus kasus.atur). POST { id, aksi, ... } = tindakan petugas (lib/kasus/aturan AKSI), aksi "periksa" = periksa ulang sekarang, atau aksi "panduan" = usulkan panduan dari kasus selesai (Q745).
 * Caller: app/(dashboard)/kasus, lib/beranda. Dependensi: lib/kasus/db, lib/rbac/resolve. Izin: salah satu IZIN_KASUS; siapa boleh apa = periksaAksi.
 * Main Functions: GET, POST. Side Effects: lihat tindakKasus, usulPanduan, dan sapu. Tidak menulis Accurate.
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { AKSI_SAH, IZIN_ATUR, IZIN_KASUS, type Aksi, type Aktor } from "@/lib/kasus/aturan";
import { daftarKasus, hambatan, jumlahUntukSaya, periksaUlang, rincianKasus, tindakKasus, usulPanduan } from "@/lib/kasus/db";
import { sebabGalat } from "@/lib/sebab-galat";

const jawab = (g: { status: number; error: string }) => NextResponse.json({ error: g.error }, { status: g.status });
async function aktor(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return { response: gate.response };
    if (!IZIN_KASUS.some((k) => gate.perms.has(k))) return { response: jawab({ status: 403, error: "Akun Anda belum diberi izin kasus. Hubungi Admin." }) };
    const u = gate.session.user;
    const a: Aktor = { id: u.id, nama: u.name ?? u.id, punya: (k) => gate.perms.has(k) };
    return { aktor: a };
}

export async function GET(req: Request) {
    const g = await aktor(req);
    if (g.response) return g.response;
    const q = new URL(req.url).searchParams, id = q.get("id");
    try {
        if (q.get("jumlah")) return NextResponse.json({ ok: true, jumlah: await jumlahUntukSaya(g.aktor) });
        if (q.get("hambatan")) return g.aktor.punya(IZIN_ATUR) ? NextResponse.json({ ok: true, rows: await hambatan() }) : jawab({ status: 403, error: "Hambatan antar bagian hanya untuk kepala bagian." });
        if (id === null) return NextResponse.json({ ok: true, rows: await daftarKasus(g.aktor, q.get("selesai") === "1"), atur: g.aktor.punya(IZIN_ATUR) });
        if (!/^\d{1,15}$/.test(id)) return jawab({ status: 400, error: "Nomor kasus tidak valid." });
        const h = await rincianKasus(Number(id), g.aktor);
        return "galat" in h ? jawab(h.galat) : NextResponse.json({ ok: true, ...h });
    } catch (e) { console.error("[kasus] baca", sebabGalat(e)); return jawab({ status: 500, error: "Kasus gagal dibaca." }); }
}

export async function POST(req: Request) {
    const g = await aktor(req);
    if (g.response) return g.response;
    const b = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (!b || typeof b.id !== "number" || !Number.isSafeInteger(b.id) || (b.aksi !== "periksa" && b.aksi !== "panduan" && !AKSI_SAH.includes(b.aksi as Aksi))) return jawab({ status: 400, error: "Tindakan tidak dikenal." });
    try {
        const h = b.aksi === "periksa" ? await periksaUlang(b.id, g.aktor) : b.aksi === "panduan" ? await usulPanduan(b.id, b, g.aktor) : await tindakKasus(b.id, b.aksi as Aksi, b, g.aktor);
        return "galat" in h ? jawab(h.galat) : NextResponse.json({ ok: true, ...h });
    } catch (e) {
        console.error("[kasus] tindakan", sebabGalat(e));
        return jawab({ status: 500, error: b.aksi === "periksa" ? "Pemeriksaan gagal. Kasus tidak berubah." : "Belum tersimpan. Muat ulang sebelum mencoba lagi." });
    }
}
