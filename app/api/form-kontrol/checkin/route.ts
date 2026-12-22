import { ukurJks } from "@/lib/form-kontrol/pantau";
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { saveCheckin, resolveScope, divisiSalesSah, galatTanggalSalesman } from "@/lib/form-kontrol";
import { sedangMenggantikan } from "@/lib/form-kontrol/scope";
import { jawabGalat } from "@/lib/order-cabang";
import { IZIN_LOKASI_BEBAS, periksaGps } from "@/lib/form-kontrol/gps";
import { periksaLokasiKunjungan } from "@/lib/form-kontrol/lokasi-db";
import { witaToday } from "@/lib/beranda";
import { adalahFotoLuring, waktuLuring } from "@/lib/form-kontrol/luring";
import { periksaWajahCheckin } from "@/lib/form-kontrol/wajah-db";

export async function POST(req: Request) {
    return ukurJks("checkin", req, async () => {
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
            // Owner 14 Nov 2026: GPS wajib saat check-in (titik salesman = bahan analisa kunjungan + briefing); tanpa titik = 400 berkode.
            // Owner 12 Des 2026: izin Admin lokasi_bebas = GPS tidak wajib, radius tidak diperiksa, koordinat tidak disimpan (lib/form-kontrol/gps.ts).
            const lokasiBebas = gate.perms?.has(IZIN_LOKASI_BEBAS) === true;
            const gps = lokasiBebas ? null : periksaGps({ lat, lng, accuracy }, "check-in");
            if (gps && "galat" in gps) return jawabGalat(gps.galat);
            const scope = await resolveScope(session);
            if (!await divisiSalesSah(scope, salesCode, principle, date)) {
                return NextResponse.json({ error: "Forbidden" }, { status: 403 });
            }
            // Owner 16 Nov 2026: akun salesman tidak mengisi tanggal mundur (tanggal = hari ini WITA server).
            const mundur = galatTanggalSalesman(scope, date, witaToday());
            if (mundur) return jawabGalat(mundur);
            // Owner 14 Nov 2026: radius titik toko (fix 20 m / validasi 100 m); di luar radius = 409 DI_LUAR_RADIUS, atau ajuan ke IT bila beralasan.
            const lokasi = gps ? await periksaLokasiKunjungan(custCode, gps.titik, alasanLuarRadius, "checkin", session.user.id) : {};
            if ("galat" in lokasi) return jawabGalat(lokasi.galat);
            // FK-MSM3: toko di luar rute tanggal itu (mis. kunjungan luar rute yang sudah dibatalkan) → 409 berkode, tanpa baris AO.
            const hasil = await saveCheckin({
                salesCode, custCode, principle, date, photoUrl, createdBy: session.user.id, petugas: { id: session.user.id, nama: session.user.name ?? session.user.id },
                penulis: { pemilik: scope.salesCode === salesCode, hariIni: witaToday() },
                lat: gps?.titik.lat ?? null, lng: gps?.titik.lng ?? null, accuracy: gps?.titik.accuracy ?? null, ajuan: lokasi.ajuan, luring, lokasiBebas,
            });
            if ("galat" in hasil) return jawabGalat(hasil.galat);
            // Owner 16 Nov 2026: selfie check-in dicocokkan dengan wajah acuan salesman SESUDAH check-in tersimpan; hasil apa pun (beda, tanpa
            // wajah, layanan mati) tidak membatalkan check-in — hanya ditandai untuk SPV. Tidak pernah melempar. Hanya check-in dari akun salesman
            // itu sendiri: SPV/Admin yang check-in atas namanya tidak boleh menjadikan wajahnya acuan salesman (tanpa penilaian wajah = null).
            // Pengganti sementara dibandingkan dengan acuannya SENDIRI (acuanSales), tidak pernah menjadi acuan Sales yang digantikan.
            const wajah = scope.salesCode && (scope.salesCode === salesCode || sedangMenggantikan(scope, salesCode))
                ? await periksaWajahCheckin({ acuanSales: scope.salesCode, salesCode, custCode, principle, date, photoUrl, cookie: req.headers.get("cookie") }) : null;
            return NextResponse.json({ success: true, id: hasil.id, diajukanKeIt: Boolean(lokasi.ajuan), wajah });
        } catch {
            return NextResponse.json({ error: "Internal server error" }, { status: 500 });
        }
    });
}
