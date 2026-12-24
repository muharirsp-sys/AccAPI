import { ukurJks } from "@/lib/form-kontrol/pantau";
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { resolveScope, divisiSalesSah, galatTanggalSalesman } from "@/lib/form-kontrol";
import { witaToday } from "@/lib/beranda";
import { sedangMenggantikan } from "@/lib/form-kontrol/scope";
import { tulisCheckout } from "@/lib/form-kontrol/tulis";
import { IZIN_LOKASI_BEBAS } from "@/lib/form-kontrol/gps";
import { jawabGalat } from "@/lib/order-cabang";
import { galatRute } from "@/lib/form-kontrol/galat-rute";

export async function POST(req: Request) {
    return ukurJks("checkout", req, async () => {
        const gate = await requirePermissionH("form_kontrol.submit");
        if (gate.response) return gate.response;
        const session = gate.session;

        try {
            const body = await req.json();
            const { salesCode, custCode, principle, date, photoUrl } = body;
            if (!salesCode || !custCode || !principle || !date || !photoUrl) {
                return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
            }
            const scope = await resolveScope(session);
            if (!await divisiSalesSah(scope, salesCode, principle, date)) {
                return NextResponse.json({ error: "Forbidden" }, { status: 403 });
            }
            // Owner 16 Nov 2026: akun salesman tidak mengisi tanggal mundur (tanggal = hari ini WITA server).
            const mundur = galatTanggalSalesman(scope, date, witaToday());
            if (mundur) return jawabGalat(mundur);
            const hasil = await tulisCheckout(body, { petugas: { id: session.user.id, nama: session.user.name ?? session.user.id }, hariIni: witaToday(), pemilik: scope.salesCode === salesCode,
                menggantikan: sedangMenggantikan(scope, salesCode), lokasiBebas: gate.perms?.has(IZIN_LOKASI_BEBAS) === true });
            if ("galat" in hasil) return jawabGalat(hasil.galat);
            return NextResponse.json({ success: true, diajukanKeIt: hasil.diajukanKeIt });
        } catch (e) {
            return galatRute("checkout POST", e);
        }
    });
}
