/*
 * Tujuan: Pusat Persetujuan (owner Q794-Q803, Q1136). GET ?bagian=tunggu|tanya|riwayat|wakil, ?jumlah=1 untuk Beranda. POST { aksi, ... }.
 * Caller: app/(dashboard)/persetujuan, app/(dashboard)/page.tsx (ubin). Dependensi: lib/persetujuan/{db,lihat}, lib/rbac/resolve. Main Functions: GET, POST.
 * Izin: terbuka untuk setiap akun yang masuk karena pengaju menjawab pertanyaan di sini; tiap baris dan putusannya diperiksa terhadap izin bagiannya (lib/persetujuan/aturan bolehPutus).
 * Side Effects: lihat lib/persetujuan/db. Tidak menulis ke Accurate.
 */
import { witaToday } from "@/lib/beranda";
import { teks } from "@/lib/gudang/aturan";
import type { Isian } from "@/lib/hr/dasar";
import { bacaKiriman, galat, jawab } from "@/lib/hr/rute";
import { jenisSah } from "@/lib/persetujuan/aturan";
import { akunSetuju, cabutWakil, jawabTanya, minta, putus, putusBanyak, tunjukWakil, type AktorSetuju } from "@/lib/persetujuan/db";
import { isiRiwayat, isiTanya, isiTunggu, isiWakil, jumlahTunggu } from "@/lib/persetujuan/lihat";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const hariIni = witaToday(), a = await akunSetuju(gate.session, gate.perms, hariIni), q = new URL(req.url).searchParams, dasar = { hariIni, kini: new Date().toISOString() };
        if (q.get("jumlah") === "1") return jawab(await jumlahTunggu(a, hariIni));
        switch (q.get("bagian") ?? "tunggu") {
            case "tunggu": return jawab({ ...dasar, ...await isiTunggu(a, hariIni) });
            case "tanya": return jawab({ ...dasar, ...await isiTanya(a, hariIni) });
            case "riwayat": { const jenis = q.get("jenis") ?? ""; return jawab({ ...dasar, ...await isiRiwayat(a, { jenis: jenisSah(jenis) ? jenis : "", cari: teks(q.get("cari"), 80) }) }); }
            case "wakil": return jawab({ ...dasar, ...await isiWakil(a) });
        }
        return galat(400, "Bagian tidak dikenal.");
    } catch (e) { console.error("[persetujuan] baca", sebabGalat(e)); return galat(500, "Daftar persetujuan gagal dibaca."); }
}

const TINDAKAN: Record<string, (b: Isian, a: AktorSetuju, hariIni: string) => Promise<object>> = { putus, putusBanyak, minta, jawab: jawabTanya, tunjuk: tunjukWakil, cabut: cabutWakil };
export async function POST(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const k = await bacaKiriman(req);
        if (k instanceof Response) return k;
        const aksi = k.b.aksi, t = typeof aksi === "string" && Object.hasOwn(TINDAKAN, aksi) ? TINDAKAN[aksi] : null, hariIni = witaToday();
        if (!t || k.berkas) return galat(400, "Tindakan tidak dikenal.");
        return jawab(await t(k.b, await akunSetuju(gate.session, gate.perms, hariIni), hariIni));
    } catch (e) { console.error("[persetujuan] tulis", sebabGalat(e)); return galat(500, "Belum pasti tersimpan. Muat ulang layar, lalu periksa di bagian Riwayat sebelum mencoba lagi."); }
}
