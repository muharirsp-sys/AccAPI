/*
 * Tujuan: Rekrutmen (owner Q406-Q414). GET ?bagian=daftar|butuh&id=|kandidat&id=|uraian|hasil|berkas&id=, ?jumlah=1 untuk Beranda. POST { aksi, ... }; lamaran dikirim sebagai form-data (data = JSON, berkas).
 * Caller: app/(dashboard)/rekrutmen, app/(dashboard)/page.tsx (ubin). Dependensi: lib/rekrutmen/*, lib/rbac/resolve. Izin: IZIN_REKRUT; yang hanya mengajukan melihat permintaannya sendiri beserta kandidatnya.
 * Main Functions: GET, POST. Side Effects: lihat lib/rekrutmen/db. Tidak memanggil Accurate dan tidak mengirim data pelamar ke mana pun.
 */
import { witaToday } from "@/lib/beranda";
import { id } from "@/lib/gudang/aturan";
import type { Isian } from "@/lib/hr/dasar";
import type { BerkasMasuk } from "@/lib/hr/orang";
import { bacaKiriman, galat, jawab, kirimBerkas } from "@/lib/hr/rute";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { IZIN_REKRUT_SEMUA } from "@/lib/rekrutmen/aturan";
import { akunRekrut, berkasKandidat, hasilAsal, isiRekrutmen, isiUraian, jumlahRekrutmen, langkahButuh, putusKandidat, putusUraian, rinciButuh, rinciKandidat, simpanButuh, simpanKandidat, simpanUraian, terima, type AktorRekrut } from "@/lib/rekrutmen/db";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
const TERTUTUP = "Akun Anda belum diberi izin Rekrutmen. Hubungi Admin.", punya = (izin: ReadonlySet<string>) => IZIN_REKRUT_SEMUA.some((k) => izin.has(k));
export async function GET(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        if (!punya(gate.perms)) return galat(403, TERTUTUP);
        const a = akunRekrut(gate.session, gate.perms), q = new URL(req.url).searchParams, hariIni = witaToday(), hak = { id: a.id, ajukan: a.ajukan, kelola: a.kelola, sahkan: a.sahkan }, penuh = a.kelola || a.sahkan;
        if (q.get("jumlah") === "1") return jawab({ jumlah: await jumlahRekrutmen(a) });
        switch (q.get("bagian") ?? "daftar") {
            case "daftar": return jawab({ hariIni, hak, ...await isiRekrutmen(a) });
            case "butuh": { const r = await rinciButuh(id(q.get("id")), a); return r ? jawab({ hariIni, hak, ...r }) : galat(404, "Permintaan itu tidak ditemukan."); }
            case "kandidat": { const r = await rinciKandidat(id(q.get("id")), a); return r ? jawab({ hariIni, hak, ...r }) : galat(404, "Kandidat itu tidak ditemukan."); }
            case "uraian": return penuh ? jawab({ hariIni, hak, ...await isiUraian() }) : galat(403, "Uraian jabatan diatur HRD.");
            case "hasil": return penuh ? jawab({ hariIni, hak, ...await hasilAsal(hariIni) }) : galat(403, "Hasil rekrutmen hanya untuk HRD.");
            case "berkas": { const isi = await berkasKandidat(id(q.get("id")), a); return (isi && await kirimBerkas(isi)) || galat(404, "Berkas itu tidak ditemukan."); }
        }
        return galat(400, "Bagian tidak dikenal.");
    } catch (e) { console.error("[rekrutmen] baca", sebabGalat(e)); return galat(500, "Data rekrutmen gagal dibaca."); }
}

type Tindakan = { boleh?: (a: AktorRekrut) => boolean; tolak?: string; berkas?: true; jalan: (b: Isian, a: AktorRekrut, hariIni: string, f: BerkasMasuk | null) => Promise<object> };
const hrd = { boleh: (a: AktorRekrut) => a.kelola, tolak: "Tindakan ini hanya untuk petugas rekrutmen." };
/** Tanpa `boleh`, tindakannya memeriksa sendiri, karena yang berhak berbeda per tahap. */
const TINDAKAN: Record<string, Tindakan> = {
    uraian: { ...hrd, jalan: simpanUraian }, putusUraian: { jalan: putusUraian }, butuh: { boleh: (a) => a.ajukan || a.kelola, tolak: "Akun Anda belum diberi izin mengajukan permintaan karyawan.", jalan: simpanButuh }, langkah: { jalan: langkahButuh },
    kandidat: { ...hrd, berkas: true, jalan: (b, a, h, f) => simpanKandidat(b, f, a, h) }, putus: { jalan: putusKandidat }, terima: { ...hrd, jalan: terima },
};
export async function POST(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        if (!punya(gate.perms)) return galat(403, TERTUTUP);
        const a = akunRekrut(gate.session, gate.perms);
        const k = await bacaKiriman(req);
        if (k instanceof Response) return k;
        const aksi = k.b.aksi, t = typeof aksi === "string" && Object.hasOwn(TINDAKAN, aksi) ? TINDAKAN[aksi] : null;
        if (!t || (k.berkas && !t.berkas)) return galat(400, "Tindakan tidak dikenal.");
        return !t.boleh || t.boleh(a) ? jawab(await t.jalan(k.b, a, witaToday(), k.berkas)) : galat(403, t.tolak!);
    } catch (e) { console.error("[rekrutmen] tulis", sebabGalat(e)); return galat(500, "Belum tersimpan. Muat ulang sebelum mencoba lagi."); }
}
