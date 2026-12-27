/*
 * Tujuan: PDF surat karyawan. Rancangan dan surat batal hanya untuk petugas HRD; surat yang sudah terbit juga bisa dibuka orangnya. Caller: layar Karyawan dan Halaman Saya.
 * Dependensi: lib/hr/{dasar,surat,setelan,rute}, lib/rbac/resolve. Main Functions: GET. Side Effects: hanya SELECT.
 */
import { id as idSah } from "@/lib/gudang/aturan";
import { akunHr, karyawanAkun } from "@/lib/hr/dasar";
import { galat } from "@/lib/hr/rute";
import { muatSetelan } from "@/lib/hr/setelan";
import { muatSurat, suratPdf } from "@/lib/hr/surat";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const a = akunHr(gate.session, gate.perms), x = await muatSurat(idSah((await params).id)), k = x && !a.kelola ? await karyawanAkun(a.id) : null;
        if (!x || !(a.kelola || (k?.id === x.karyawanId && x.status === "terbit"))) return galat(404, "Surat itu tidak ditemukan.");
        const nama = `Surat ${x.nomor ?? "rancangan"}`.replace(/[^\w .-]/g, "-");
        return new Response(new Uint8Array(await suratPdf(x, (await muatSetelan()).kop)), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${nama}.pdf"`, "x-content-type-options": "nosniff", "cache-control": "private, no-store" } });
    } catch (e) { console.error("[hrd] surat", sebabGalat(e)); return galat(500, "Suratnya gagal disusun. Coba lagi."); }
}
