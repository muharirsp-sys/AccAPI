/*
 * Tujuan: PDF daftar muatan (?perjalanan=<id>) dan surat retur barang (?srb=<id>). Caller: layar /pengiriman/[id], /pengiriman/jalan, /retur.
 * Dependensi: lib/pengiriman/{cetak,db}, lib/retur/db. Izin: petugas pengiriman, Admin retur menurut cakupannya, atau driver perjalanannya. Main Functions: GET. Side Effects: tidak ada.
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { resolveScope } from "@/lib/form-kontrol";
import { IZIN_KIRIM } from "@/lib/pengiriman/aturan";
import { muatanPdf, srbPdf } from "@/lib/pengiriman/cetak";
import { rincianPerjalanan } from "@/lib/pengiriman/db";
import { bacaSrb } from "@/lib/retur/db";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
const tidakAda = () => NextResponse.json({ ok: false, error: "Dokumen tidak ditemukan." }, { status: 404 });

export async function GET(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return gate.response;
    const q = new URL(req.url).searchParams, izin = gate.perms as ReadonlySet<string>, id = Number(q.get("perjalanan") ?? q.get("srb"));
    const petugas = [IZIN_KIRIM.lihat, IZIN_KIRIM.atur, IZIN_KIRIM.gudang].some((k) => izin.has(k));
    if (!Number.isSafeInteger(id) || id <= 0) return tidakAda();
    try {
        const pdf = async (isi: Uint8Array, nama: string) => new NextResponse(isi as BodyInit, { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${nama}.pdf"`, "cache-control": "private, no-store" } });
        if (q.get("perjalanan") !== null) {
            const p = petugas || izin.has(IZIN_KIRIM.driver) ? await rincianPerjalanan(id) : null;
            return !p || "galat" in p || (!petugas && p.driverId !== gate.session.user.id) ? tidakAda() : pdf(await muatanPdf(p), `daftar-muatan-${id}`);
        }
        const kode = petugas ? null : izin.has("form_kontrol.manage") ? (await resolveScope(gate.session)).allowedSalesCodes : [], s = kode?.length === 0 ? null : await bacaSrb(id, kode);
        return s ? pdf(await srbPdf(s), s.nomor.replaceAll("/", "-")) : tidakAda();
    } catch (e) { console.error("[pengiriman] cetak", sebabGalat(e)); return NextResponse.json({ ok: false, error: "Dokumen gagal dibuat." }, { status: 500 }); }
}
