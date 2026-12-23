import { ukurJks } from "@/lib/form-kontrol/pantau";
import { divisiSalesSah, sedangMenggantikan } from "@/lib/form-kontrol/scope";
import { tulisStatus } from "@/lib/form-kontrol/tulis";
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { getTodayRoute, getAoForDate, resolveScope, canAccessSales, galatTanggalSalesman,
    statusKaryawanSales } from "@/lib/form-kontrol";
import { pastikanFormTagihan, ringkasNotaRute, tagihanHariIni } from "@/lib/form-kontrol/nota-db";
import { jawabGalat } from "@/lib/order-cabang";
import { witaToday } from "@/lib/beranda";

export async function GET(req: Request) {
    return ukurJks("rute", req, proses);
}

async function proses(req: Request) {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    const session = gate.session;

    try {
        const { searchParams } = new URL(req.url);
        const salesCode = searchParams.get("salesCode") ?? "";
        const principle = searchParams.get("principle") ?? "";
        const today = new Date();
        const dateStr = searchParams.get("date") ??
            `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

        const scope = await resolveScope(session);
        if (salesCode && (principle ? !await divisiSalesSah(scope, salesCode, principle, dateStr) : !canAccessSales(scope, salesCode))) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }
        // non-admin tanpa salesCode eksplisit → batasi ke miliknya, jangan bocorkan global
        if (!salesCode && scope.allowedSalesCodes !== null) {
            return NextResponse.json({ rows: [], summary: { total: 0, ordered: 0, notOrder: 0, notVisited: 0, priority: 0 } });
        }

        if (!salesCode || !principle) {
            const rows = await getAoForDate(salesCode, principle, dateStr);
            // Mulai dari 0: baris di sini SUDAH baris AO (bukan rute), jadi "belum dikunjungi" = yang berstatus not_visited saja.
            const summary = { total: rows.length, ordered: 0, notOrder: 0, notVisited: 0, priority: 0 };
            for (const r of rows) {
                if (r.status === "ordered" || r.status === "active") summary.ordered++;
                else if (r.status === "not_order") { if (!r.tujuan) summary.notOrder++; }
                else if (r.status === "not_visited") summary.notVisited++;
                else if (r.status === "priority") summary.priority++;
            }
            return NextResponse.json({ rows, summary });
        }

        // Form Tagihan (owner 11 Des 2026): disusun otomatis saat pertama dibuka hari itu; gagal menyusun tidak menahan rute.
        const persiapan = dateStr === witaToday() ? pastikanFormTagihan(dateStr, { perlu: salesCode }).catch((e) => console.error("[form-tagihan] gagal menyusun", e)) : Promise.resolve();
        const [rute, tagihan, karyawan] = await Promise.all([getTodayRoute(salesCode, principle, dateStr),
            persiapan.then(() => tagihanHariIni(salesCode, principle, dateStr)).catch(() => null),
            // P0.2: karyawan Accurate nonaktif/tak tertaut = riwayat beli & order ditolak (lib/order-cabang); rute tetap jalan, layar memberi tahu.
            statusKaryawanSales([salesCode]).then((m) => m.get(salesCode) ?? null).catch(() => null)]);
        // Nota belum lunas per toko (owner 16 Nov 2026): ringkasan dari cache (satu kueri). null = tidak tampil.
        const nota = await ringkasNotaRute(rute.map((r) => r.custCode), principle, witaToday());
        const route = rute.map((r) => ({ ...r, nota: nota(r.custCode) }));
        const summary = { total: route.length, ordered: 0, notOrder: 0, notVisited: 0, priority: 0 };
        for (const r of route) {
            if (!r.aoStatus || r.aoStatus === "not_visited") summary.notVisited++;
            else if (r.aoStatus === "ordered" || r.aoStatus === "active") summary.ordered++;
            else if (r.aoStatus === "not_order") { if (!r.tujuan) summary.notOrder++; }
            else if (r.aoStatus === "priority") summary.priority++;
        }
        return NextResponse.json({ rows: route, summary, date: dateStr, tagihan, karyawan });
    } catch {
        return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    }
}

export async function POST(req: Request) {
    const gate = await requirePermissionH("form_kontrol.submit");
    if (gate.response) return gate.response;
    const session = gate.session;

    try {
        const body = await req.json();
        const { salesCode, custCode, principle, date, status } = body;
        if (!salesCode || !custCode || !principle || !date || !status) {
            return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
        }
        const scope = await resolveScope(session);
        if (!await divisiSalesSah(scope, salesCode, principle, date)) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }
        // Owner 16 Nov 2026: akun salesman tidak mengisi tanggal mundur (tanggal = hari ini WITA server).
        const mundur = galatTanggalSalesman(scope, date, witaToday());
        if (mundur) return jawabGalat(mundur);
        // Isi tulis (NOO, tagih per nota, cek outlet, kondisi, alasan) di lib/form-kontrol/tulis.ts, dipakai juga oleh pengesahan kunjungan susulan.
        const hasil = await tulisStatus(body, { petugas: { id: session.user.id, nama: session.user.name ?? session.user.id }, hariIni: witaToday(), pemilik: scope.salesCode === salesCode,
            menggantikan: sedangMenggantikan(scope, salesCode) }, { id: session.user.id, nama: session.user.name ?? null });
        if ("galat" in hasil) return jawabGalat(hasil.galat);
        return NextResponse.json({ success: true, id: hasil.id });
    } catch {
        return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    }
}
