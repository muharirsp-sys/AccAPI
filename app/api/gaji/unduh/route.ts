/*
 * Tujuan: Unduhan Gaji (owner Q383). GET ?id=<periode> = rincian semua orang dan daftar pembayaran, perlu izin mengunduh sendiri dan dicatat; GET ?format=isian|nilai|banding = format kosong berisi nomor dan nama, tanpa nominal.
 * Caller: app/(dashboard)/gaji. Dependensi: lib/gaji/{dasar,lihat,unggah}. Main Functions: GET. Side Effects: hr.gaji_jejak tiap unduhan bernominal.
 */
import { witaToday } from "@/lib/beranda";
import { masukGaji, muatPeriode } from "@/lib/gaji/dasar";
import { berkasGaji, catatBuka } from "@/lib/gaji/lihat";
import { GUNA, formatGaji, type Guna } from "@/lib/gaji/unggah";
import { id } from "@/lib/gudang/aturan";
import { galat } from "@/lib/hr/rute";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
export const maxDuration = 60;
const kirim = (nama: string, isi: Buffer) => new Response(new Uint8Array(isi), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${nama}"`, "Cache-Control": "private, no-store" } });

export async function GET(req: Request) {
    try {
        const { response, a } = masukGaji(await resolveRequestPermissions(req));
        if (response) return response;
        const q = new URL(req.url).searchParams, f = q.get("format") ?? "", p = id(q.get("id"));
        if (f) {
            if (!Object.hasOwn(GUNA, f)) return galat(400, "Format itu tidak dikenal.");
            return a.kelola ? kirim(`Format ${GUNA[f as Guna]}.xlsx`, await formatGaji(f as Guna, (p ? await muatPeriode(p) : null)?.absenSampai ?? witaToday())) : galat(403, "Format ini hanya untuk penyusun gaji.");
        }
        if (!a.unduh) return galat(403, "Akun Anda belum diberi izin mengunduh gaji.");
        const b = p ? await berkasGaji(p) : null;
        if (!b) return galat(404, "Periode gaji itu tidak ditemukan.");
        await catatBuka(a, "unduh", `Mengunduh ${b.nama}`, { periodeId: p });
        return kirim(b.nama, b.isi);
    } catch (e) { console.error("[gaji] unduh", sebabGalat(e)); return galat(500, "Berkasnya gagal disusun. Coba lagi."); }
}
