import { ukurJks } from "@/lib/form-kontrol/pantau";
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { saveCheckout, resolveScope, divisiSalesSah, galatTanggalSalesman } from "@/lib/form-kontrol";
import { witaToday } from "@/lib/beranda";
import { adalahFotoLuring, waktuLuring } from "@/lib/form-kontrol/luring";
import { IZIN_LOKASI_BEBAS, periksaGps } from "@/lib/form-kontrol/gps";
import { jawabGalat } from "@/lib/order-cabang";
import { periksaLokasiKunjungan } from "@/lib/form-kontrol/lokasi-db";

export async function POST(req: Request) {
    return ukurJks("checkout", req, async () => {
        const gate = await requirePermissionH("form_kontrol.submit");
        if (gate.response) return gate.response;
        const session = gate.session;

        try {
            const body = await req.json();
            const { salesCode, custCode, principle, date, photoUrl, lat, lng, accuracy, alasanLuarRadius } = body;
            // Mode luring (owner 12 Des 2026): foto harus sudah terunggah; waktuPerangkat = kiriman tertunda (jam perangkat sah dipakai, jam tiba dicatat).
            if (adalahFotoLuring(photoUrl)) return jawabGalat({ status: 400, kode: "FOTO_BELUM_TERUNGGAH", error: "Foto belum terunggah; kirim ulang saat ada sinyal." });
            const luring = typeof body.waktuPerangkat === "string" ? { waktu: waktuLuring(body.waktuPerangkat, date, new Date()) } : undefined;
            if (!salesCode || !custCode || !principle || !date || !photoUrl) {
                return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
            }
            // Owner 14 Nov 2026: GPS wajib juga saat check-out (jarak check-out ke toko + lama di toko = analisa kunjungan di Supervisor Review).
            // Owner 12 Des 2026: izin Admin lokasi_bebas = GPS tidak wajib, radius tidak diperiksa, koordinat tidak disimpan (lib/form-kontrol/gps.ts).
            const lokasiBebas = gate.perms?.has(IZIN_LOKASI_BEBAS) === true;
            const gps = lokasiBebas ? null : periksaGps({ lat, lng, accuracy }, "check-out");
            if (gps && "galat" in gps) return jawabGalat(gps.galat);
            const scope = await resolveScope(session);
            if (!await divisiSalesSah(scope, salesCode, principle, date)) {
                return NextResponse.json({ error: "Forbidden" }, { status: 403 });
            }
            // Owner 16 Nov 2026: akun salesman tidak mengisi tanggal mundur (tanggal = hari ini WITA server).
            const mundur = galatTanggalSalesman(scope, date, witaToday());
            if (mundur) return jawabGalat(mundur);
            // Owner 14 Nov 2026: radius titik toko juga saat check-out; di luar radius = 409 DI_LUAR_RADIUS, atau ajuan ke IT bila beralasan.
            const lokasi = gps ? await periksaLokasiKunjungan(custCode, gps.titik, alasanLuarRadius, "checkout", session.user.id) : {};
            if ("galat" in lokasi) return jawabGalat(lokasi.galat);
            const tolak = await saveCheckout({ salesCode, custCode, principle, date, photoUrl, lat: gps?.titik.lat ?? null, lng: gps?.titik.lng ?? null,
                accuracy: gps?.titik.accuracy ?? null, ajuan: "ajuan" in lokasi ? lokasi.ajuan : undefined, luring });
            if (tolak) return jawabGalat(tolak.galat);
            return NextResponse.json({ success: true, diajukanKeIt: Boolean(lokasi.ajuan) });
        } catch {
            return NextResponse.json({ error: "Internal server error" }, { status: 500 });
        }
    });
}
