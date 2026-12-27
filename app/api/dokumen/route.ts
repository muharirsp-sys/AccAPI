/*
 * Tujuan: Pusat dokumen (owner Q521, Q541, Q542, Q734-Q742). GET ?bagian=daftar|rinci&id=|pilihan, ?jumlah=1 untuk Beranda. POST { aksi, ... } atau multipart (data + berkas).
 * Caller: app/(dashboard)/dokumen, app/(dashboard)/page.tsx (ubin). Dependensi: lib/dokumen/{db,lihat}, lib/rbac/resolve. Izin: IZIN_DOKUMEN; dokumen rahasia disaring di lib/dokumen/lihat. Main Functions: GET, POST. Side Effects: lihat lib/dokumen/db. Tidak memanggil Accurate.
 */
import { witaToday } from "@/lib/beranda";
import type { HakDokumen } from "@/lib/dokumen/aturan";
import { akunDokumen, aturDokumen, langkahDokumen, pinjamDokumen, simpanDokumen, terimaLagi, type AktorDokumen } from "@/lib/dokumen/db";
import { isiDokumen, jumlahDokumen, pilihanDokumen, rinciDokumen } from "@/lib/dokumen/lihat";
import { id } from "@/lib/gudang/aturan";
import type { Isian } from "@/lib/hr/dasar";
import type { BerkasMasuk } from "@/lib/hr/orang";
import { bacaKiriman, galat, jawab } from "@/lib/hr/rute";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
export const maxDuration = 60;

const TERTUTUP = "Akun Anda belum diberi izin Dokumen. Dokumen yang Anda urus ada di Halaman Saya.", boleh = (a: AktorDokumen) => Object.values(a.hak).some(Boolean);
export async function GET(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const a = await akunDokumen(gate.session, gate.perms), q = new URL(req.url).searchParams, hariIni = witaToday(), pilih = id(q.get("id")), hak = { ...a.hak, id: a.id };
        if (!boleh(a)) return galat(403, TERTUTUP);
        if (q.get("jumlah") === "1") return jawab(await jumlahDokumen(a, hariIni));
        switch (q.get("bagian") ?? "daftar") {
            case "daftar": return jawab({ hariIni, hak, rows: await isiDokumen(a) });
            case "rinci": { const r = pilih ? await rinciDokumen(pilih, a) : null; return r ? jawab({ hariIni, hak, ...r }) : galat(404, "Dokumen itu tidak ditemukan."); }
            case "pilihan": return a.hak.kelola ? jawab({ hariIni, ...await pilihanDokumen(hariIni) }) : galat(403, "Akun Anda belum diberi izin untuk tindakan ini.");
        }
        return galat(400, "Bagian tidak dikenal.");
    } catch (e) { console.error("[dokumen] baca", sebabGalat(e)); return galat(500, "Data dokumen gagal dibaca."); }
}

/** `izin` diperiksa di sini sebelum tindakannya berjalan. */
type Tindakan = { izin: (keyof HakDokumen)[]; berkas?: true; jalan: (b: Isian, a: AktorDokumen, hariIni: string, f: BerkasMasuk | null) => Promise<object> };
const TINDAKAN: Record<string, Tindakan> = {
    simpan: { izin: ["kelola"], berkas: true, jalan: (b, a, h, f) => simpanDokumen(b, f, a, h) }, langkah: { izin: ["kelola", "sahkan"], jalan: langkahDokumen }, atur: { izin: ["kelola"], jalan: aturDokumen },
    pinjam: { izin: ["kelola"], jalan: pinjamDokumen }, terimaLagi: { izin: ["kelola"], jalan: terimaLagi },
};
export async function POST(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const k = await bacaKiriman(req);
        if (k instanceof Response) return k;
        const aksi = k.b.aksi, t = typeof aksi === "string" && Object.hasOwn(TINDAKAN, aksi) ? TINDAKAN[aksi] : null, a = await akunDokumen(gate.session, gate.perms);
        if (!t || (k.berkas && !t.berkas)) return galat(400, "Tindakan tidak dikenal.");
        return t.izin.some((x) => a.hak[x]) ? jawab(await t.jalan(k.b, a, witaToday(), k.berkas)) : galat(403, boleh(a) ? "Akun Anda belum diberi izin untuk tindakan ini." : TERTUTUP);
    } catch (e) { console.error("[dokumen] tulis", sebabGalat(e)); return galat(500, "Belum tersimpan. Muat ulang sebelum mencoba lagi."); }
}
