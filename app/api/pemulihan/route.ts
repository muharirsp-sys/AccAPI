/*
 * Tujuan: Pusat Pemulihan (owner 23 Des 2026; Q973, Q1144). GET = gangguan + formulir; ?kandidat=<nomor> = kemungkinan duplikat; ?jks=<tanggal> = daftar
 *   kunjungan per Sales untuk F01. POST { aksi, … } = cetak | catat | tandai | putuskan | buka | pulih | tutup.
 * Caller: app/(dashboard)/pemulihan/Pemulihan.tsx. Dependensi: lib/pemulihan/db, lib/form-kontrol (rute, cakupan), lib/rbac/resolve.
 * Izin: GET dasar = semua akun masuk (hanya gangguan yang berjalan); rincian = salah satu kunci pemulihan; pemulihan.isi = cetak, catat, tandai;
 *   pemulihan.periksa = kandidat, putuskan; pemulihan.kelola = buka, pulih, tutup. ?jks mengikuti cakupan Form Kontrol.
 * Main Functions: GET, POST. Side Effects: lihat lib/pemulihan/db. Tidak menulis Accurate.
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { jawabGalat, type GalatOrder } from "@/lib/order-cabang";
import { getAllSalesProfiles, resolveScope, ruteSemuaSalesman } from "@/lib/form-kontrol";
import { bukaInsiden, catatDokumen, daftarPemulihan, kandidatDuplikat, pesanNomor, pulihkanInsiden, putuskanDokumen, tandaiDokumen, tutupInsiden } from "@/lib/pemulihan/db";
import { witaToday } from "@/lib/beranda";
import { sebabGalat } from "@/lib/sebab-galat";

const KUNCI = { isi: "pemulihan.isi", periksa: "pemulihan.periksa", kelola: "pemulihan.kelola" } as const;
const AKSI = {
    cetak: [KUNCI.isi, (b, o) => pesanNomor(b, witaToday(), o)], catat: [KUNCI.isi, catatDokumen], tandai: [KUNCI.isi, tandaiDokumen], putuskan: [KUNCI.periksa, putuskanDokumen],
    buka: [KUNCI.kelola, bukaInsiden], pulih: [KUNCI.kelola, pulihkanInsiden], tutup: [KUNCI.kelola, tutupInsiden],
} satisfies Record<string, [string, (b: Record<string, unknown>, o: { id: string; nama: string }) => Promise<{ galat: GalatOrder } | object>]>;
const TANPA_IZIN: GalatOrder = { status: 403, kode: "FORBIDDEN", error: "Akun Anda belum diberi izin untuk tindakan ini. Hubungi Admin." };
const gagal = (e: unknown, kalimat: string) => { console.error("[pemulihan]", sebabGalat(e)); return NextResponse.json({ error: kalimat }, { status: 500 }); };

export async function GET(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return gate.response;
    const q = new URL(req.url).searchParams, kandidat = q.get("kandidat"), jks = q.get("jks");
    try {
        if (kandidat) {
            if (!gate.perms.has(KUNCI.periksa)) return jawabGalat(TANPA_IZIN);
            const h = await kandidatDuplikat(kandidat);
            return "galat" in h ? jawabGalat(h.galat) : NextResponse.json(h);
        }
        if (jks !== null) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(jks) || Number.isNaN(Date.parse(jks))) return jawabGalat({ status: 400, kode: "INPUT_TIDAK_VALID", error: "Tanggal tidak valid." });
            if (!gate.perms.has("form_kontrol.view")) return jawabGalat(TANPA_IZIN);
            const { allowedSalesCodes: boleh } = await resolveScope(gate.session);
            const nama = new Map((await getAllSalesProfiles()).map((p) => [p.salesCode, p.salesName]));
            const per = new Map<string, { salesCode: string; salesName: string; principle: string; toko: { kode: string; nama: string }[] }>();
            for (const r of await ruteSemuaSalesman(jks)) {
                if (boleh !== null && !boleh.includes(r.salesCode)) continue;
                const k = `${r.salesCode}|${r.principle}`, x = per.get(k) ?? { salesCode: r.salesCode, salesName: nama.get(r.salesCode) ?? r.salesCode, principle: r.principle, toko: [] };
                x.toko.push({ kode: r.custCode, nama: r.custName });
                per.set(k, x);
            }
            const rows = [...per.values()].sort((a, b) => a.principle.localeCompare(b.principle) || a.salesName.localeCompare(b.salesName));
            rows.forEach((r) => r.toko.sort((a, b) => a.nama.localeCompare(b.nama)));
            return NextResponse.json({ rows });
        }
        const izin = { isi: gate.perms.has(KUNCI.isi), periksa: gate.perms.has(KUNCI.periksa), kelola: gate.perms.has(KUNCI.kelola) };
        return NextResponse.json({ ...await daftarPemulihan(izin.isi || izin.periksa || izin.kelola), izin, jks: gate.perms.has("form_kontrol.view"), saya: gate.session.user.id });
    } catch (e) { return gagal(e, "Data pemulihan gagal dibaca."); }
}

export async function POST(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return gate.response;
    const b = await req.json().catch(() => null) as Record<string, unknown> | null;
    const aksi = b && typeof b.aksi === "string" && Object.hasOwn(AKSI, b.aksi) ? AKSI[b.aksi as keyof typeof AKSI] : null;
    if (!b || !aksi) return jawabGalat({ status: 400, kode: "INPUT_TIDAK_VALID", error: "Tindakan tidak dikenal." });
    if (!gate.perms.has(aksi[0])) return jawabGalat(TANPA_IZIN);
    try {
        const h = await aksi[1](b, { id: gate.session.user.id, nama: gate.session.user.name ?? gate.session.user.id });
        return "galat" in h ? jawabGalat(h.galat as GalatOrder) : NextResponse.json({ success: true, ...h });
    } catch (e) { return gagal(e, "Belum tersimpan. Muat ulang daftar sebelum mencoba lagi."); }
}
