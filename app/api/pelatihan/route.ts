/*
 * Tujuan: Pelatihan dan kemampuan (owner Q415-Q431, Q435, Q436). GET ?bagian=materi|rinci&id=|kemampuan|berkas&id=|syarat&grup=, ?jumlah=1 untuk Beranda. POST { aksi, ... }; berkas materi dikirim sebagai form-data (data = JSON, berkas).
 * Caller: app/(dashboard)/pelatihan, app/(dashboard)/saya (kemampuan tim, berkas materi), app/(dashboard)/admin/groups (syarat), app/(dashboard)/page.tsx (ubin). Dependensi: lib/pelatihan/*, lib/rbac/resolve.
 * Izin: IZIN_LATIH untuk materi; kemampuan juga untuk atasan, hanya timnya; syarat hanya users.manage. Mengerjakan materi lewat /api/saya. Main Functions: GET, POST. Side Effects: lihat lib/pelatihan/db.
 */
import { witaToday } from "@/lib/beranda";
import { id, teks } from "@/lib/gudang/aturan";
import type { Isian } from "@/lib/hr/dasar";
import type { BerkasMasuk } from "@/lib/hr/orang";
import { bacaKiriman, galat, jawab, kirimBerkas } from "@/lib/hr/rute";
import { akunLatih, berkasMateri, catatKemampuan, isiKemampuan, isiPelatihan, jumlahLatih, putusMateri, rinciMateri, simpanKemampuan, simpanMateri, simpanRencana, syaratIzin, tutupRencana, type AktorLatih } from "@/lib/pelatihan/db";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
const TERTUTUP = "Akun Anda belum diberi izin mengelola pelatihan.";
export async function GET(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const a = await akunLatih(gate.session, gate.perms), q = new URL(req.url).searchParams, hariIni = witaToday(), hak = { id: a.id, karyawanId: a.karyawan?.id ?? null, kelola: a.kelola, sahkan: a.sahkan }, penuh = a.kelola || a.sahkan;
        if (q.get("jumlah") === "1") return penuh ? jawab({ jumlah: await jumlahLatih(a, hariIni) }) : galat(403, TERTUTUP);
        switch (q.get("bagian") ?? "materi") {
            case "materi": return penuh ? jawab({ hariIni, hak, ...await isiPelatihan(hariIni) }) : galat(403, TERTUTUP);
            case "rinci": { if (!penuh) return galat(403, TERTUTUP); const r = await rinciMateri(id(q.get("id")), hariIni); return r ? jawab({ hariIni, hak, ...r }) : galat(404, "Materi itu tidak ditemukan."); }
            case "kemampuan": return penuh || a.karyawan ? jawab({ hariIni, hak, ...await isiKemampuan(a, hariIni) }) : galat(403, TERTUTUP);
            case "berkas": { const isi = await berkasMateri(id(q.get("id")), a, hariIni); return (isi && await kirimBerkas(isi)) || galat(404, "Berkas itu tidak ditemukan."); }
            case "syarat": return gate.perms.has("users.manage") ? jawab({ rows: await syaratIzin(teks(q.get("grup"), 100), hariIni) }) : galat(403, "Bagian ini hanya untuk Admin.");
        }
        return galat(400, "Bagian tidak dikenal.");
    } catch (e) { console.error("[pelatihan] baca", sebabGalat(e)); return galat(500, "Data pelatihan gagal dibaca."); }
}

/** Tanpa `kelola`, tindakannya memeriksa sendiri: mengesahkan butuh izinnya, sedangkan kemampuan dan rencana juga boleh ditulis atasan. */
type Tindakan = { kelola?: true; berkas?: true; jalan: (b: Isian, a: AktorLatih, hariIni: string, f: BerkasMasuk | null) => Promise<object> };
const TINDAKAN: Record<string, Tindakan> = {
    materi: { kelola: true, berkas: true, jalan: (b, a, h, f) => simpanMateri(b, f, a, h) }, putus: { jalan: putusMateri }, kemampuan: { kelola: true, jalan: simpanKemampuan }, catat: { jalan: catatKemampuan }, rencana: { jalan: simpanRencana }, tutupRencana: { jalan: tutupRencana },
};
export async function POST(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const k = await bacaKiriman(req);
        if (k instanceof Response) return k;
        const aksi = k.b.aksi, t = typeof aksi === "string" && Object.hasOwn(TINDAKAN, aksi) ? TINDAKAN[aksi] : null, a = await akunLatih(gate.session, gate.perms);
        if (!t || (k.berkas && !t.berkas)) return galat(400, "Tindakan tidak dikenal.");
        return t.kelola && !a.kelola ? galat(403, "Tindakan ini hanya untuk petugas pelatihan.") : jawab(await t.jalan(k.b, a, witaToday(), k.berkas));
    } catch (e) { console.error("[pelatihan] tulis", sebabGalat(e)); return galat(500, "Belum tersimpan. Muat ulang sebelum mencoba lagi."); }
}
