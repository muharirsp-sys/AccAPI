/*
 * Tujuan: Satu NOO (toko baru, owner 13 Okt 2026). GET = rincian (NIK TERSAMAR, tanpa foto KTP) + pembanding duplikat + saran pelanggan
 *   untuk penautan (Admin, status disetujui; ?cari= = cari nama/kode di cabang NOO) + toko yang tampak sama (SPV, Admin). POST = aksi: setujui / tolak (SPV tim,
 *   SM atas SPV bawahannya; KTP wajib dibuka dulu), setujui_tax / tolak_tax (tim Tax), daftarkan ke Accurate / tolak_admin / tautkan (grup Admin), kunjungi (salesman
 *   pengaju, hari ini). Owner 29 Des 2026.
 * Caller: app/(dashboard)/form-kontrol/tabs/TabNoo.tsx.
 * Dependensi: lib/toko-baru/{accurate,cek,daftar}, lib/form-kontrol/noo, lib/form-kontrol (getJksPrinciples), lib/order-cabang (cakupanCabang, jawabGalat), lib/beranda (witaToday).
 * Main Functions: GET, POST { aksi: "setujui", butir, konfirmasiPemilikSama? } | { aksi: "tolak", alasan } | { aksi: "tautkan", customerId } |
 *   { aksi: "setujui_tax", butir, nik, namaKtp, alamatKtp } | { aksi: "tolak_tax" | "tolak_admin", alasan } | { aksi: "daftarkan", nama, alamat, kota, tipe,
 *   golongan, wilayah, termin } | { aksi: "kunjungi", principle }.
 * Side Effects: POST daftarkan = menulis pelanggan di Accurate (lib/toko-baru/daftar); POST = UPDATE noo_toko / INSERT kunjungan_luar_rute + kontrol_audit_log (lib/form-kontrol/noo).
 *
 * Izin per aksi (gerbang + hakNoo): setujui/tolak = form_kontrol.noo_setujui; tautkan = form_kontrol.noo_tautkan (HANYA grup Admin, owner
 * 13 Okt malam), juga daftarkan dan tolak_admin; setujui_tax/tolak_tax = form_kontrol.noo_pajak; kunjungi = form_kontrol.submit.
 * NOO di luar cakupan = 404 NOO_TIDAK_ADA (keberadaannya tidak dibuka).
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { getJksPrinciples } from "@/lib/form-kontrol";
import { aksesNoo, ambilNoo, hakNoo, kunjungiNoo, lihatPembanding, putuskanNoo, putuskanPajak, ringkasPembanding, saranPelanggan, tampilanNoo, tautkanNoo, tolakAdmin } from "@/lib/form-kontrol/noo";
import { bukaAccurate, tidakTerbaca } from "@/lib/toko-baru/accurate";
import { cariTokoSama } from "@/lib/toko-baru/cek";
import { daftarkanNoo, infoDivisi, periksaIsianDaftar } from "@/lib/toko-baru/daftar";
import { cakupanCabang, jawabGalat } from "@/lib/order-cabang";
import { witaToday } from "@/lib/beranda";
import { galatRute } from "@/lib/form-kontrol/galat-rute";

type Konteks = { params: Promise<{ id: string }> };
const TIDAK_ADA = { status: 404, kode: "NOO_TIDAK_ADA", error: "Pengajuan toko baru ini tidak ditemukan atau bukan milik tim Anda. Muat ulang daftarnya." };
const IZIN_AKSI = { setujui: "form_kontrol.noo_setujui", tolak: "form_kontrol.noo_setujui", setujui_tax: "form_kontrol.noo_pajak", tolak_tax: "form_kontrol.noo_pajak",
    tautkan: "form_kontrol.noo_tautkan", daftarkan: "form_kontrol.noo_tautkan", tolak_admin: "form_kontrol.noo_tautkan", kunjungi: "form_kontrol.submit" } as const;

export async function GET(req: Request, { params }: Konteks) {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    try {
        const { id } = await params;
        const a = await aksesNoo(gate.session, gate.perms!);
        const r = await ambilNoo(id);
        if (!r || !hakNoo(a, r).baca) return jawabGalat(TIDAK_ADA);
        const cari = new URL(req.url).searchParams.get("cari") ?? "", h = hakNoo(a, r);
        const [serupa, tt, mt] = await Promise.all([
            // Tanpa bertanya ke Accurate: layar ini dibuka berulang, dan nomor HP sudah diperiksa saat pengajuan.
            h.putuskan || h.tautkan ? cariTokoSama({ nama: r.namaToko, alamat: r.alamat, lat: r.lat, lng: r.lng, hp: r.noHp, branchId: r.branchId, salesCode: r.salesCode, kecualiNoo: r.id }, null) : null,
            h.tautkan ? infoDivisi(r.branchId, "TT") : null, h.tautkan ? infoDivisi(r.branchId, "MT") : null,
        ]);
        return NextResponse.json({
            // Peninjau A R3: NOO pembanding (toko, alamat, salesman) hanya untuk non-salesman / salesman pemilik pembanding itu.
            ok: true, row: tampilanNoo(r, a, true), pembanding: lihatPembanding(a, r.duplikatSalesCode) ? await ringkasPembanding(r.duplikatDengan) : null,
            saran: h.tautkan ? await saranPelanggan(r, cari) : null, serupa, divisi: tt && mt ? { nama: tt.branchName, akhiran: tt.akhiran, TT: { limit: tt.limit, umur: tt.umur }, MT: { limit: mt.limit, umur: mt.umur } } : null,
        }, { headers: { "Cache-Control": "private, no-store" } });
    } catch (e) {
        return galatRute("noo/[id] GET", e, { ok: false, error: "Internal server error" });
    }
}

export async function POST(req: Request, { params }: Konteks) {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const aksi = typeof body?.aksi === "string" ? body.aksi : "";
    if (!(aksi in IZIN_AKSI)) {
        // Tetap di belakang sesi: tanpa gerbang izin yang dikenal, minta izin baca dulu supaya 401/403 tidak bocor sebagai 400.
        const g = await requirePermissionH("form_kontrol.view");
        if (g.response) return g.response;
        return jawabGalat({ status: 400, kode: "AKSI_TIDAK_DIKENAL", error: "Permintaan tidak dikenal. Muat ulang halaman." });
    }
    const gate = await requirePermissionH(IZIN_AKSI[aksi as keyof typeof IZIN_AKSI]);
    if (gate.response) return gate.response;
    const session = gate.session;
    try {
        const { id } = await params;
        const a = await aksesNoo(session, gate.perms!);
        const aktorNama = session.user.name ?? null;
        const alasan = typeof body?.alasan === "string" ? body.alasan : "", dasar = { id, alasan, a, aktorNama };
        if (aksi === "daftarkan") {
            const r = await ambilNoo(id), isian = periksaIsianDaftar(body ?? {});
            if (!r || !hakNoo(a, r).baca) return jawabGalat(TIDAK_ADA);
            if (!hakNoo(a, r).tautkan) return jawabGalat({ status: 409, kode: "BELUM_SIAP_DIDAFTARKAN", error: "Toko ini belum selesai diperiksa Tax, atau sudah terdaftar. Muat ulang daftarnya." });
            if (typeof isian === "string") return jawabGalat({ status: 400, kode: "ISIAN_TIDAK_SAH", error: isian });
            const acc = await bukaAccurate();
            if (typeof acc === "string") return jawabGalat({ status: 503, kode: "ACCURATE_TIDAK_TERBUKA", error: `Accurate belum bisa dibuka: ${acc}. Belum ada yang terkirim.` });
            const hasil = await daftarkanNoo({ id, isian, tanggal: witaToday(), aktorId: a.userId, aktorNama, acc }).catch(tidakTerbaca);
            if ("galat" in hasil) return jawabGalat(hasil.galat);
            return NextResponse.json({ ok: true, row: tampilanNoo(hasil.row, a, true), beda: hasil.beda });
        }
        if (aksi === "setujui" || aksi === "tolak" || aksi === "setujui_tax" || aksi === "tolak_tax" || aksi === "tolak_admin") {
            const keputusan = aksi.startsWith("setujui") ? "setujui" : "tolak", acc = aksi === "setujui_tax" ? await bukaAccurate().catch(() => null) : null;
            const hasil = aksi === "tolak_admin" ? await tolakAdmin({ ...dasar, buka: bukaAccurate }).catch(tidakTerbaca)
                : aksi.endsWith("_tax") ? await putuskanPajak({ ...dasar, keputusan, butir: body?.butir, nik: body?.nik, namaKtp: body?.namaKtp, alamatKtp: body?.alamatKtp, acc: typeof acc === "string" ? null : acc })
                    : await putuskanNoo({ ...dasar, keputusan, butir: body?.butir, konfirmasiPemilikSama: body?.konfirmasiPemilikSama === true });
            if ("galat" in hasil) return jawabGalat(hasil.galat);
            return NextResponse.json({ ok: true, row: tampilanNoo(hasil.row, a, true) });
        }
        if (aksi === "tautkan") {
            const customerId = typeof body?.customerId === "number" && Number.isSafeInteger(body.customerId) ? body.customerId : null;
            if (customerId === null) return jawabGalat({ status: 400, kode: "INPUT_TIDAK_VALID", error: "Pilih pelanggan Accurate yang akan dihubungkan." });
            const hasil = await tautkanNoo({ id, customerId, a, aktorNama, buka: bukaAccurate }).catch(tidakTerbaca);
            if ("galat" in hasil) return jawabGalat(hasil.galat);
            return NextResponse.json({ ok: true, row: tampilanNoo(hasil.row, a, true) });
        }
        // kunjungi: principal = JKS aktif / cabang Accurate salesman (sama dengan luar rute); tanggal = hari ini WITA server.
        const principle = typeof body?.principle === "string" ? body.principle.trim() : "";
        if (!principle) return jawabGalat({ status: 400, kode: "INPUT_TIDAK_VALID", error: "Pilih principal kunjungannya." });
        if (!a.scope.salesCode) return jawabGalat({ status: 403, kode: "BUKAN_PEMILIK", error: "Kunjungan toko baru ini hanya bisa ditambahkan salesman yang mengajukannya." });
        const c = await cakupanCabang(String(session.user.id), gate.perms!);
        if ("galat" in c) return jawabGalat(c.galat);
        const jks = await getJksPrinciples([a.scope.salesCode]);
        const boleh = jks.length ? jks : !c.cakupan.semua && c.cakupan.branchName ? [c.cakupan.branchName] : [];
        if (!boleh.includes(principle)) {
            return jawabGalat({ status: 403, kode: "PRINCIPAL_LUAR_CAKUPAN", error: `Principal ${principle} bukan principal Anda (${boleh.join(", ") || "belum ada JKS maupun cabang Accurate"}).` });
        }
        const hasil = await kunjungiNoo({ id, principle, tanggal: witaToday(), a, aktorNama });
        if ("galat" in hasil) return jawabGalat(hasil.galat);
        return NextResponse.json({ ok: true, baru: hasil.baru, row: hasil.row }, { status: hasil.baru ? 201 : 200 });
    } catch (e) {
        return galatRute("noo/[id] POST", e, { ok: false, error: "Internal server error" });
    }
}
