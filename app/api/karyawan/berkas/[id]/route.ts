/*
 * Tujuan: Membuka dokumen karyawan (GET /[id]) atau lampiran pengajuan (GET /[id]?lampiran=1). Caller: layar Karyawan dan Halaman Saya.
 * Dependensi: lib/hr/{dasar,saya,rute}, lib/rbac/resolve. Izin: pemiliknya sendiri; selain itu `karyawan.pribadi` untuk dokumen dan `karyawan.kelola` untuk lampiran (lib/hr/saya bolehBerkas). Main Functions: GET. Side Effects: hanya SELECT.
 */
import { id as idSah } from "@/lib/gudang/aturan";
import { akunHr, karyawanAkun } from "@/lib/hr/dasar";
import { galat, kirimBerkas } from "@/lib/hr/rute";
import { bolehBerkas } from "@/lib/hr/saya";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const a = akunHr(gate.session, gate.perms), id = idSah((await params).id), isi = id ? await bolehBerkas(id, new URL(req.url).searchParams.get("lampiran") === "1" ? "lampiran" : "berkas", a, await karyawanAkun(a.id)) : null;
        return (isi && await kirimBerkas(isi)) || galat(404, "Berkas itu tidak ditemukan.");
    } catch (e) { console.error("[hrd] berkas", sebabGalat(e)); return galat(500, "Berkasnya gagal dibaca. Coba lagi."); }
}
