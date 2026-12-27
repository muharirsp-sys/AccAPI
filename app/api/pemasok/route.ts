/*
 * Tujuan: Daftar pemasok (owner Q478-Q491). GET ?bagian=daftar|rinci&id=, ?jumlah=1 untuk Beranda. POST { aksi, ... } atau multipart (data + berkas).
 * Caller: app/(dashboard)/pemasok, app/(dashboard)/page.tsx (ubin). Dependensi: lib/pemasok/{db,lihat}, lib/dokumen/lihat, lib/rbac/resolve. Izin: IZIN_PEMASOK; harga beli barang dagangan juga butuh izin Pembelian. Main Functions: GET, POST.
 * Side Effects: lihat lib/pemasok/db. Tidak menulis ke Accurate dan tidak mengubah rekening pembayaran principal.
 */
import { sql } from "drizzle-orm";
import { witaToday } from "@/lib/beranda";
import { akunDokumen } from "@/lib/dokumen/db";
import { isiDokumen } from "@/lib/dokumen/lihat";
import { id } from "@/lib/gudang/aturan";
import type { Isian } from "@/lib/hr/dasar";
import type { BerkasMasuk } from "@/lib/hr/orang";
import { bacaKiriman, galat, jawab } from "@/lib/hr/rute";
import type { HakPemasok } from "@/lib/pemasok/aturan";
import { ajukanUlang, akunPemasok, bedakan, putusUsul, simpanPemasok, statusPemasok, usulGabung, usulRekening, type AktorPemasok } from "@/lib/pemasok/db";
import { isiPemasok, jumlahPemasok, rinciPemasok } from "@/lib/pemasok/lihat";
import { IZIN_BELI } from "@/lib/pembelian/aturan";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
export const maxDuration = 60;

const TERTUTUP = "Akun Anda belum diberi izin Pemasok. Hubungi Admin.", boleh = (a: AktorPemasok) => Object.values(a.hak).some(Boolean);
export async function GET(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const a = akunPemasok(gate.session, gate.perms), q = new URL(req.url).searchParams, hariIni = witaToday(), pilih = id(q.get("id")), hak = { ...a.hak, id: a.id };
        if (!boleh(a)) return galat(403, TERTUTUP);
        if (q.get("jumlah") === "1") return jawab(await jumlahPemasok(a));
        switch (q.get("bagian") ?? "daftar") {
            case "daftar": return jawab({ hariIni, hak, ...await isiPemasok(a, hariIni) });
            case "rinci": {
                const r = pilih ? await rinciPemasok(pilih, a, gate.perms.has(IZIN_BELI.harga), hariIni) : null, d = r ? await akunDokumen(gate.session, gate.perms) : null;
                return r && d ? jawab({ hariIni, hak, ...r, dokumen: (await isiDokumen(d, sql`d.pemasok_id = ${pilih}::uuid`)).map((x) => ({ id: x.id, nomor: x.nomor, judul: x.judul, jenis: x.jenis, sampai: x.sampai, tanpaBatas: x.tanpaBatas, status: x.status })), bukaDokumen: Object.values(d.hak).some(Boolean) }) : galat(404, "Pemasok itu tidak ditemukan.");
            }
        }
        return galat(400, "Bagian tidak dikenal.");
    } catch (e) { console.error("[pemasok] baca", sebabGalat(e)); return galat(500, "Data pemasok gagal dibaca."); }
}

/** `izin` diperiksa di sini sebelum tindakannya berjalan. Yang mengusulkan tidak bisa mengesahkan usulannya sendiri. */
type Tindakan = { izin: (keyof HakPemasok)[]; berkas?: true; jalan: (b: Isian, a: AktorPemasok, hariIni: string, f: BerkasMasuk | null) => Promise<object> };
const TINDAKAN: Record<string, Tindakan> = {
    simpan: { izin: ["kelola"], jalan: simpanPemasok }, status: { izin: ["sahkan"], jalan: statusPemasok }, rekening: { izin: ["kelola"], berkas: true, jalan: (b, a, h, f) => usulRekening(b, f, a, h) },
    ulang: { izin: ["kelola"], jalan: ajukanUlang }, gabung: { izin: ["kelola"], jalan: usulGabung }, beda: { izin: ["kelola"], jalan: bedakan }, putus: { izin: ["kelola", "sahkan"], jalan: putusUsul },
};
export async function POST(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const k = await bacaKiriman(req);
        if (k instanceof Response) return k;
        const aksi = k.b.aksi, t = typeof aksi === "string" && Object.hasOwn(TINDAKAN, aksi) ? TINDAKAN[aksi] : null, a = akunPemasok(gate.session, gate.perms);
        if (!t || (k.berkas && !t.berkas)) return galat(400, "Tindakan tidak dikenal.");
        return t.izin.some((x) => a.hak[x]) ? jawab(await t.jalan(k.b, a, witaToday(), k.berkas)) : galat(403, boleh(a) ? "Akun Anda belum diberi izin untuk tindakan ini." : TERTUTUP);
    } catch (e) { console.error("[pemasok] tulis", sebabGalat(e)); return galat(500, "Belum tersimpan. Muat ulang sebelum mencoba lagi."); }
}
