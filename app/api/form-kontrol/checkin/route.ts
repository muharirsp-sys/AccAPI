import { ukurJks } from "@/lib/form-kontrol/pantau";
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { resolveScope, divisiSalesSah, galatTanggalSalesman } from "@/lib/form-kontrol";
import { sedangMenggantikan } from "@/lib/form-kontrol/scope";
import { jawabGalat } from "@/lib/order-cabang";
import { IZIN_LOKASI_BEBAS } from "@/lib/form-kontrol/gps";
import { witaToday } from "@/lib/beranda";
import { tulisCheckin } from "@/lib/form-kontrol/tulis";
import { galatRute } from "@/lib/form-kontrol/galat-rute";

export async function POST(req: Request) {
    return ukurJks("checkin", req, async () => {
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
            // Isi tulis (GPS, radius, wajah) di lib/form-kontrol/tulis.ts, dipakai juga oleh pengesahan kunjungan susulan. Wajah hanya dinilai untuk
            // check-in dari akun salesman itu sendiri atau pengganti sementaranya (dibandingkan dengan acuannya SENDIRI): SPV/Admin yang check-in atas
            // namanya tidak boleh menjadikan wajahnya acuan salesman.
            const menggantikan = sedangMenggantikan(scope, salesCode);
            const hasil = await tulisCheckin(body, { petugas: { id: session.user.id, nama: session.user.name ?? session.user.id }, hariIni: witaToday(), pemilik: scope.salesCode === salesCode,
                menggantikan, satuPerSatu: Boolean(scope.salesCode), lokasiBebas: gate.perms?.has(IZIN_LOKASI_BEBAS) === true,
                wajah: scope.salesCode && (scope.salesCode === salesCode || menggantikan) ? { acuanSales: scope.salesCode, cookie: req.headers.get("cookie") } : undefined });
            if ("galat" in hasil) return jawabGalat(hasil.galat);
            return NextResponse.json({ success: true, id: hasil.id, diajukanKeIt: hasil.diajukanKeIt, wajah: hasil.wajah });
        } catch (e) {
            return galatRute("checkin POST", e);
        }
    });
}
