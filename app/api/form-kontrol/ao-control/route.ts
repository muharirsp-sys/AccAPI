import { ukurJks } from "@/lib/form-kontrol/pantau";
import { divisiSalesSah, sedangMenggantikan } from "@/lib/form-kontrol/scope";
// NOO (owner 13 Okt 2026, P7): status ORDER/aktif untuk kunjungan toko baru (kode NOO) ditolak 409 berkode — lib/form-kontrol/noo tolakOrderNoo.
import { tolakOrderNoo } from "@/lib/form-kontrol/noo";
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { getTodayRoute, upsertAoControl, getAoForDate, writeKontrolAudit, resolveScope, canAccessSales, getReasons, validateNoOrderReason, galatTanggalSalesman,
    statusKaryawanSales } from "@/lib/form-kontrol";
import { cocokNotaToko, patokanSisaAwal, periksaTagihan } from "@/lib/form-kontrol/nota";
import { bacaNotaToko, menungguPostingFaktur, pastikanFormTagihan, ringkasNotaRute, tagihanHariIni } from "@/lib/form-kontrol/nota-db";
import { UPLOAD_DIR } from "@/lib/form-kontrol/uploads";
import { access } from "node:fs/promises";
import path from "node:path";
import type { AoStatus } from "@/lib/form-kontrol";
import { KODE_KONDISI, periksaCekOutlet, type CekOutlet } from "@/lib/form-kontrol/saran-stok";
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
        const { salesCode, custCode, principle, date, status, isVisited, noOrderReasonCode, noOrderNote } = body;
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
        const noo = await tolakOrderNoo(custCode, status);
        if (noo) return noo;
        // Tagihan nota belum lunas (owner 16 Nov 2026): tidak dikirim = tidak diubah; null = dikosongkan; selain itu harus sah.
        const tagih = periksaTagihan(body.tagihan);
        if ("error" in tagih) return jawabGalat({ status: 400, kode: "TAGIHAN_TIDAK_VALID", error: tagih.error });

        // Q1113–Q1114: pengalihan rute bukan pengalihan nota. Uang hanya dicatat pemegang nota; serah terima nota lewat Incaso.
        // Termasuk null (mengosongkan): hasil tagih yang sudah dicatat pemegang nota tidak boleh hilang.
        if (tagih.tagihan !== undefined && sedangMenggantikan(scope, salesCode)) {
            return jawabGalat({ status: 409, kode: "NOTA_BELUM_DIALIHKAN", error: "Pengganti sementara tidak mencatat hasil tagih. Nota tetap dipegang Sales asal sampai Incaso mencatat serah terima." });
        }

        const reasonCode = typeof noOrderReasonCode === "string" && noOrderReasonCode.trim() ? noOrderReasonCode.trim() : null;
        const existing = (await getAoForDate(salesCode, principle, date)).find((r) => r.custCode === custCode);
        // Tagih per nota (owner 11 Des 2026): nota yang dibayar harus nota belum lunas toko ini menurut server (Accurate langsung, cadangan cache).
        let sisaDicek: string | undefined; // jejak audit: accurate = dicek langsung, sinkron = Accurate tidak terbaca saat itu
        if (tagih.tagihan?.status === "tertagih") {
            let milik: Awaited<ReturnType<typeof bacaNotaToko>>;
            try { milik = await bacaNotaToko(custCode, principle, witaToday(), { baca: "accurate" }); } catch {
                return jawabGalat({ status: 503, kode: "NOTA_TIDAK_TERBACA", error: "Nota toko tidak terbaca dari Accurate maupun data sinkron. Coba lagi sebentar." });
            }
            sisaDicek = milik?.sumber;
            const tersimpan = existing?.tagihNota ?? [];
            // P0.4 (Q1089): batas = dasar tagih (sisa Accurate − uang kunjungan lain, hari apa pun, yang belum diposting), bukan hanya hari ini.
            const menunggu = milik ? await menungguPostingFaktur(new Map(milik.nota.map((n) => [n.id, n.sisa])), witaToday(), { salesCode, custCode, principle, date }) : new Map<number, number>();
            const salah = milik ? cocokNotaToko(tagih.tagihan.nota, milik.nota, tersimpan, menunggu)
                : "Toko ini tidak punya pelanggan di cabang principal ini.";
            if (salah) return jawabGalat({ status: 409, kode: "NOTA_TIDAK_COCOK", error: salah });
            for (const x of tagih.tagihan.nota) {
                const lama = tersimpan.find((n) => n.fakturId === x.fakturId);
                const server = milik?.nota.find((n) => n.id === x.fakturId);
                // Nomor nota disimpan dari bacaan server (Accurate/cache) atau yang sudah tersimpan, bukan teks kiriman layar.
                x.nomor = server?.nomor ?? lama?.nomor ?? x.nomor;
                // P0.4: sisa Accurate saat tagih PERTAMA dicatat; simpan ulang kunjungan yang sama tidak menggeser patokan (patokanSisaAwal).
                const awal = patokanSisaAwal(lama, server?.sisa);
                if (awal !== undefined) x.sisaAwal = awal;
            }
            // Foto bukti wajib (owner 11 Des 2026) + foto per instrumen (P0.4): berkasnya harus benar-benar ada di folder unggahan Form Kontrol.
            const foto = [tagih.tagihan.fotoUrl, ...(tagih.tagihan.pembayaran ?? []).flatMap((b) => b.fotoUrl ? [b.fotoUrl] : [])];
            for (const f of foto) {
                if (!(await access(path.join(UPLOAD_DIR, path.basename(f))).then(() => true, () => false))) {
                    return jawabGalat({ status: 400, kode: "FOTO_TIDAK_ADA", error: "Foto bukti bayar tidak ditemukan di server. Ambil ulang foto." });
                }
            }
        }
        // Cek outlet NKA (Q1154; owner 22 Des 2026): bukan "tidak order" — tanpa alasan R01–R15, dengan hasil pemeriksaan outlet.
        let cekOutlet: CekOutlet[] | null = null;
        if (body.cekOutlet != null) {
            const c = periksaCekOutlet(body.cekOutlet);
            if ("error" in c || status !== "not_order") return jawabGalat({ status: 400, kode: "CEK_OUTLET_TIDAK_VALID", error: "error" in c ? c.error : "Cek outlet tidak disimpan sebagai ORDER." });
            cekOutlet = c.baris;
        }
        // Kondisi toko (Q1048): tidak dikirim = tidak diubah.
        const kondisiKode = typeof body.kondisiToko === "string" ? body.kondisiToko : null;
        if (kondisiKode && !KODE_KONDISI.includes(kondisiKode)) return jawabGalat({ status: 400, kode: "KONDISI_TIDAK_VALID", error: "Kondisi toko tidak dikenal." });
        const reasonError = cekOutlet ? null : validateNoOrderReason(status, reasonCode, (await getReasons()).map((r) => r.reasonCode), existing);
        if (reasonError) return NextResponse.json({ error: reasonError }, { status: 400 });
        // FK-MSM3: hanya toko di rute tanggal itu (JKS atau luar rute belum batal) → selain itu 409 berkode, tanpa baris AO yatim.
        const hasil = await upsertAoControl({
            salesCode, custCode, principle, date,
            status: status as AoStatus,
            isVisited, noOrderReasonCode: cekOutlet ? null : reasonCode, noOrderNote,
            // Sales tipe principal (owner 13 Nov 2026): nomor order di sistem principal (teks bebas ≤ 60); tidak dikirim = tidak diubah.
            nomorOrderPrincipal: typeof body.nomorOrderPrincipal === "string" ? body.nomorOrderPrincipal.slice(0, 60)
                : body.nomorOrderPrincipal === null ? null : undefined,
            createdBy: session.user.id, penulis: { pemilik: scope.salesCode === salesCode, hariIni: witaToday() },
            tagihan: tagih.tagihan, cekOutlet,
            kondisi: body.kondisiToko === undefined ? undefined
                : kondisiKode ? { kode: kondisiKode, catatan: String(body.kondisiCatatan ?? "").trim().slice(0, 300) || null } : null,
        });
        if ("galat" in hasil) return jawabGalat(hasil.galat);
        await writeKontrolAudit("ao", hasil.id, "upsert", session.user.id, session.user.name, sisaDicek ? { ...body, sisaDicek } : body);
        return NextResponse.json({ success: true, id: hasil.id });
    } catch {
        return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    }
}
