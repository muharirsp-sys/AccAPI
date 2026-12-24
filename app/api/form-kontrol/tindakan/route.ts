/*
 * Tujuan: Tugas dan pendampingan Sales (P1.4). GET = daftar menurut akun (atasan: timnya; Sales: miliknya); ?salesCode= menyaring; ?id= angka temuan sekarang untuk tinjauan;
 *   ?hitung=1 = jumlah untuk Beranda. POST { salesCode, jenis, temuan, judul, isi, pic, tenggat, tinjauMulai } = buat; POST { id, aksi, catatan, tenggat?, tinjauMulai? } = lapor atau tinjau.
 * Caller: app/(dashboard)/form-kontrol/Tindakan.tsx, app/(dashboard)/Beranda.tsx. Dependensi: lib/tindakan-sales-db, lib/form-kontrol/scope, lib/rbac/resolve (form_kontrol.view / submit).
 * Main Functions: GET, POST. Side Effects: POST menulis tindakan_sales + audit.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { resolveScope, writeKontrolAudit } from "@/lib/form-kontrol";
import { bolehMenugaskan } from "@/lib/form-kontrol/scope";
import { AKSI_TINDAKAN, type AksiTindakan } from "@/lib/analisis-sales";
import { buatTindakan, daftarTindakan, jumlahTindakan, potretTindakan, ubahTindakan } from "@/lib/tindakan-sales-db";
import { jawabGalat } from "@/lib/order-cabang";
import { sebabGalat } from "@/lib/sebab-galat";
import { witaToday } from "@/lib/beranda";

const teks = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const pelaku = async (session: Parameters<typeof resolveScope>[0] & { user: { id: string; name?: string | null } }) => ({ id: session.user.id, nama: session.user.name ?? "", scope: await resolveScope(session) });

export async function GET(req: Request) {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    try {
        const p = await pelaku(gate.session), q = new URL(req.url).searchParams, id = teks(q.get("id")), hariIni = witaToday();
        if (q.get("hitung") === "1") return NextResponse.json({ ok: true, jumlah: await jumlahTindakan(p, hariIni) });
        if (id) {
            const a = await potretTindakan(id, p, hariIni);
            return "galat" in a ? jawabGalat(a.galat) : NextResponse.json({ ok: true, ...a });
        }
        return NextResponse.json({ ok: true, rows: await daftarTindakan(p, hariIni, teks(q.get("salesCode"))), atasan: bolehMenugaskan(p.scope), hariIni });
    } catch (e) {
        console.error("[tindakan-sales] gagal membaca", sebabGalat(e));
        return NextResponse.json({ error: "Tugas dan pendampingan gagal dibaca." }, { status: 500 });
    }
}

export async function POST(req: Request) {
    const gate = await requirePermissionH("form_kontrol.submit");
    if (gate.response) return gate.response;
    try {
        const b = await req.json().catch(() => null) as Record<string, unknown> | null, p = await pelaku(gate.session), hariIni = witaToday(), id = teks(b?.id), aksi = teks(b?.aksi);
        if (id) {
            if (!(AKSI_TINDAKAN as string[]).includes(aksi)) return NextResponse.json({ kode: "AKSI_TIDAK_VALID", error: "Permintaan tidak dikenal. Muat ulang halaman." }, { status: 400 });
            const d = { aksi: aksi as AksiTindakan, catatan: teks(b?.catatan), tenggat: teks(b?.tenggat), tinjauMulai: teks(b?.tinjauMulai) }, r = await ubahTindakan(id, d, p, hariIni);
            if ("galat" in r) return jawabGalat(r.galat);
            await writeKontrolAudit("tindakan_sales", id, aksi, p.id, p.nama, { ...d, salesCode: r.salesCode, status: r.status });
            return NextResponse.json({ success: true, id });
        }
        const d = { salesCode: teks(b?.salesCode), jenis: teks(b?.jenis), temuan: teks(b?.temuan), judul: teks(b?.judul), isi: teks(b?.isi), pic: teks(b?.pic), tenggat: teks(b?.tenggat), tinjauMulai: teks(b?.tinjauMulai) };
        if (!d.salesCode) return NextResponse.json({ kode: "INPUT_TIDAK_VALID", error: "Pilih salesman dulu." }, { status: 400 });
        const r = await buatTindakan(d, p, hariIni);
        if ("galat" in r) return jawabGalat(r.galat);
        await writeKontrolAudit("tindakan_sales", r.id, "buat", p.id, p.nama, d);
        return NextResponse.json({ success: true, id: r.id });
    } catch (e) {
        console.error("[tindakan-sales] gagal menyimpan", sebabGalat(e));
        return NextResponse.json({ kode: "GAGAL_DISIMPAN", error: "Belum tersimpan. Coba lagi." }, { status: 500 });
    }
}
