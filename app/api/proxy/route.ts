import { NextRequest, NextResponse } from "next/server";
import { isAllowedAccurateHost, requireApiSession } from "@/lib/api-security";
import { getAccurateSession } from "@/lib/accurate-session";
import { redactAccurateSecrets } from "@/lib/accurate-redact";
import { accurateTimeoutMessage, bacaAccurate, forwardAccurate, forwardAccurateBaca, isAccurateRead, jawaban401, isCatalogWrite, isCustomerWrite, isGuardedAccurateWrite, isSalesInvoiceWrite, isSalesReceiptWrite } from "@/lib/accurate-forward";
import { periksaPenutupanPelanggan } from "@/lib/pelanggan-terlindungi";
import { cariPelangganAccurate, periksaTulisPelangganHendra, tandaiSimpananKonsol } from "@/lib/pelanggan-hendra";
import { authorizeSalesReceiptWrite, checkSalesReceiptWrite, databaseLockBerbeda, sendSalesReceipt, type SalesReceiptDispatch } from "@/lib/sales-receipt-guard";
import { db } from "@/lib/db";
import { memuatPlaceholderAkun } from "@/lib/sales-receipt-upload";
import { periksaRiwayatAccurate, targetRiwayat } from "@/lib/pelunasan/pratinjau-ganda";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";

export async function POST(req: NextRequest) {
    let requestMethod = "";
    try {
        const authCheck = await requireApiSession(req);
        if (authCheck.response) return authCheck.response;

        const body = await req.json();
        const { endpointPath, method, payload } = body;
        requestMethod = typeof method === "string" ? method : "";
        if (typeof endpointPath !== "string" || typeof method !== "string") {
            return NextResponse.json({ error: "endpointPath dan method wajib teks" }, { status: 400 });
        }
        // AM-014 / C.14: tulis purchase-payment hanya lewat command server yang mengklaim attempt
        // sebelum kirim; lewat proxy generik guard pengiriman ganda bisa dilewati.
        if (endpointPath && isGuardedAccurateWrite(String(endpointPath))) {
            return NextResponse.json({
                error: "Posting purchase-payment hanya lewat halaman Finance (pencegahan posting ganda). Proxy generik menolak operasi ini.",
                code: "PURCHASE_PAYMENT_VIA_FINANCE", sent: false,
            }, { status: 403 });
        }
        // S6-0d E4 (owner 9 Okt): faktur penjualan hanya lewat Antrean Faktur (klaim + riwayat + pencarian
        // sebelum kirim ulang). Lewat proxy generik, faktur bisa tertulis tanpa jejak dan tanpa cek ganda.
        if (isSalesInvoiceWrite(String(endpointPath))) {
            return NextResponse.json({
                error: "Faktur penjualan hanya dikirim lewat Antrean Faktur (pencegahan faktur ganda dan riwayat kirim). "
                    + "Proxy generik menolak sales-invoice/save.do dan bulk-save.do.",
                code: "SALES_INVOICE_VIA_OUTBOX", sent: false,
            }, { status: 403 });
        }
        // AM-024 (owner D-18): tulis sales-receipt tidak boleh melewati idempotency — wajib lock milik user
        // ini yang mencakup setiap baris (atau override Finance tercatat). Pemeriksaan murni SEBELUM sesi & DB.
        const salesReceipt = isSalesReceiptWrite(endpointPath);
        const expectedDatabaseId = typeof body.expectedDatabaseId === "string" || typeof body.expectedDatabaseId === "number"
            ? String(body.expectedDatabaseId).trim() : "";
        const write = { lockId: body.idempotencyLockId, userId: String(authCheck.session.user.id), payload, endpointPath, method };
        if (salesReceipt) {
            const bad = checkSalesReceiptWrite(write);
            if (bad) return NextResponse.json({ error: bad, code: "SALES_RECEIPT_LOCK_REQUIRED", sent: false }, { status: 409 });
            // S6e-2 butir 8: akun potongan belum dipilih (penanda alokasi.ts) tidak boleh sampai ke Accurate.
            if (memuatPlaceholderAkun(payload)) {
                return NextResponse.json({ error: "Akun potongan belum dipilih (ISI_KODE_AKUN_…). Pilih akun di langkah Akun. Tidak ada yang dikirim.", code: "PLACEHOLDER_AKUN", sent: false }, { status: 400 });
            }
            // S6e-2 (owner #5): kirim pelunasan = kunci `pelunasan.kirim`, ditegakkan di sini (bukan hanya UI).
            // Hanya cabang tulis sales-receipt — GET & tulis endpoint lain tidak berubah.
            const access = await resolveRequestPermissions(req);
            if (access.response) return access.response;
            if (!access.perms!.has("pelunasan.kirim")) {
                return NextResponse.json({ error: "Kirim pelunasan ke Accurate butuh izin pelunasan.kirim.", code: "PERMISSION_REQUIRED", sent: false }, { status: 403 });
            }
            // S6e-2 butir 2 (pola S6b A-1): kiriman membawa database yang DITAMPILKAN ke pengguna; dibandingkan
            // dengan database sesi di bawah, sebelum SENDING (sesi bisa berganti di tab lain).
            if (!expectedDatabaseId) {
                return NextResponse.json({ error: "expectedDatabaseId wajib (database Accurate tujuan yang ditampilkan). Tidak ada yang dikirim.", code: "DATABASE_REQUIRED", sent: false }, { status: 400 });
            }
        }
        // S7-1b (AM-024; owner PK-1..3 12 Okt): tulis NON-sales-receipt = kunci Konsol `api_wrapper.execute` + hanya save/bulk-save
        // katalog Konsol (delete.do & endpoint lain ditolak). Ditolak SEBELUM sesi Accurate, DB guard, dan jaringan = tidak terkirim.
        // Cabang sales-receipt di atas TIDAK memakai kunci ini (pelunasan.kirim). GET baca kanonik tetap cukup sesi app: Finance &
        // Pelunasan membaca lewat proxy tanpa api_wrapper.* (sengaja menyimpang dari kontrak AM-024 "GET: api_wrapper.view").
        const tulisKonsol = !salesReceipt && !isAccurateRead(endpointPath, method);
        if (tulisKonsol) {
            const access = await resolveRequestPermissions(req);
            if (access.response) return access.response;
            if (!access.perms!.has("api_wrapper.execute")) {
                return NextResponse.json({
                    error: "Tulis ke Accurate lewat Konsol butuh izin Konsol · Eksekusi (api_wrapper.execute). Tidak ada yang dikirim.",
                    code: "PERMISSION_REQUIRED", permission: "api_wrapper.execute", sent: false,
                }, { status: 403 });
            }
            if (!isCatalogWrite(endpointPath, method)) {
                return NextResponse.json({
                    error: "Endpoint ini tidak ada di katalog tulis Konsol (hanya save.do/bulk-save.do katalog; hapus dan endpoint lain ditolak). Tidak ada yang dikirim.",
                    code: "ENDPOINT_TIDAK_DIIZINKAN", sent: false,
                }, { status: 403 });
            }
        }
        const accurateSession = await getAccurateSession(String(authCheck.session.user.id));
        const sessionHost = accurateSession?.sessionHost;
        const sessionId = accurateSession?.sessionId;
        const apiKey = accurateSession?.accessToken;

        if (!endpointPath || !method || !sessionHost || !sessionId || !apiKey || !isAllowedAccurateHost(sessionHost)) {
            // Tanpa sesi tidak ada yang dikirim: guard dinilai TANPA menulis (override & lock tidak hangus).
            if (salesReceipt) {
                const denied = await authorizeSalesReceiptWrite(db, write, { dryRun: true });
                if (typeof denied === "string") return NextResponse.json({ error: denied, code: "SALES_RECEIPT_LOCK_REQUIRED", sent: false }, { status: 409 });
            }
            // S6e-2 butir 4 (C11): ditolak SEBELUM diteruskan = tidak terkirim (boleh diulang), bukan tidak pasti.
            return NextResponse.json({ error: sessionHost && !isAllowedAccurateHost(sessionHost)
                ? "Session host Accurate tidak diizinkan"
                : "Sesi Accurate belum lengkap. Login dan pilih database terlebih dahulu.",
            ...(salesReceipt || tulisKonsol ? { code: "ACCURATE_SESSION_INCOMPLETE", sent: false } : {}) }, { status: 400 });
        }
        if (salesReceipt && String(accurateSession?.databaseId ?? "") !== expectedDatabaseId) {
            return NextResponse.json({
                error: `Database Accurate sesi berubah (kini ${accurateSession?.databaseAlias || accurateSession?.databaseId || "tidak diketahui"}). Muat ulang lalu periksa tujuan. Tidak ada yang dikirim.`,
                code: "database_changed", sent: false,
                databaseId: accurateSession?.databaseId ?? null, databaseAlias: accurateSession?.databaseAlias ?? null,
            }, { status: 409 });
        }
        if (salesReceipt) {
            // S6e-2 butir 2: lock dibuat untuk database lain (atau sebelum database dicatat) = jangan kirim.
            const lockDb = await databaseLockBerbeda(db, String(write.lockId), write.userId, expectedDatabaseId);
            if (lockDb !== null) {
                return NextResponse.json({
                    error: `Lock dibuat untuk database Accurate ${lockDb}, bukan database sesi kini. Ulangi dari Tinjau. Tidak ada yang dikirim.`,
                    code: "database_changed", sent: false, lockDatabaseId: lockDb,
                    databaseId: accurateSession?.databaseId ?? null, databaseAlias: accurateSession?.databaseAlias ?? null,
                }, { status: 409 });
            }
        }
        // Owner 13 Nov 2026: 9 toko NKA/DC tidak boleh dinonaktifkan atau diberi batas piutang / batas umur piutang
        // (lib/pelanggan-terlindungi). Dinilai SETELAH izin, katalog, dan sesi (id dicari lewat customer/detail.do), SEBELUM kirim.
        if (isCustomerWrite(endpointPath)) {
            const cari = cariPelangganAccurate({ sessionHost, sessionId, accessToken: apiKey });
            // Owner 17 Nov 2026: pelanggan bercatatan "Hendra" = keputusan manual — sistem tidak boleh mengubah APA PUN di sana
            // (lib/pelanggan-hendra). Hanya pemulih limit (server, bukan proxy) yang boleh mengembalikan Limit Piutang/Hari
            // (owner 30 Nov 2026: pemulih tidak lagi menyentuh pelanggan Hendra; edit satuan tanpa Hendra yang melonggarkan dikembalikan).
            const hendra = await periksaTulisPelangganHendra(payload, cari.cariId, cari.cariNo);
            if (hendra.kode.length > 0) {
                console.warn(`[PROXY TOLAK] pelanggan Hendra ${String(method).toUpperCase()} ${endpointPath} user=${write.userId}`);
                return NextResponse.json({
                    error: `Pelanggan ${hendra.kode.join(", ")} bercatatan Hendra (keputusan manual) dan tidak boleh diubah sistem. Tidak ada yang dikirim.`,
                    code: "PELANGGAN_HENDRA", sent: false, pelanggan: hendra.kode,
                }, { status: 403 });
            }
            if (hendra.takTerbaca.length > 0) {
                // Bukan penolakan aturan: pelanggan tidak bisa dibaca dari Accurate (gagal / batas laju / payload rusak). Fail-closed.
                return NextResponse.json({
                    error: `Pelanggan ${hendra.takTerbaca.join(", ")} tidak bisa dibaca dari Accurate untuk memeriksa catatan Hendra. `
                        + "Tidak ada yang dikirim; coba lagi.",
                    code: "PELANGGAN_TAK_TERBACA", sent: false,
                }, { status: 503 });
            }
            const tutup = await periksaPenutupanPelanggan(payload, async (id) => (await cari.cariId(id).catch(() => null))?.customerNo || null);
            if (tutup.kode.length > 0 || tutup.idTakTerbaca.length > 0) {
                console.warn(`[PROXY TOLAK] pelanggan terlindungi ${String(method).toUpperCase()} ${endpointPath} user=${write.userId}`);
                return NextResponse.json({
                    error: tutup.kode.length > 0
                        ? `Pelanggan ${tutup.kode.join(", ")} tidak boleh ditutup di Accurate (${tutup.alasan.join(", ")}), di semua divisi. `
                            + "Batas piutang dan batas umur piutang hanya boleh dimatikan. Tidak ada yang dikirim."
                        : `Kode pelanggan untuk id ${tutup.idTakTerbaca.join(", ")} tidak bisa dipastikan dari Accurate, jadi perubahan status/batas `
                            + "pelanggan ditolak. Tidak ada yang dikirim.",
                    code: "PELANGGAN_TERLINDUNGI", sent: false, pelanggan: tutup.kode,
                }, { status: 403 });
            }
        }
        // Re-review d60433f2 MEDIUM: baris ditandai SENDING (dan override dihabiskan) sebelum kirim; hasilnya
        // dicatat server di bawah — kirim ulang dengan lock yang sama / laporan FAILED palsu tidak lolos lagi.
        let dispatch: SalesReceiptDispatch | null = null;
        if (salesReceipt) {
            // Lock dinilai DULU tanpa menulis: kiriman yang tak tercakup lock tidak memicu pembacaan riwayat ke Accurate.
            const pre = await authorizeSalesReceiptWrite(db, write, { dryRun: true });
            if (typeof pre === "string") return NextResponse.json({ error: pre, code: "SALES_RECEIPT_LOCK_REQUIRED", sent: false }, { status: 409 });
            // S6e-2 (owner #6): baris identik KASAR dengan riwayat Accurate (pelanggan + tanggal + {faktur: nominal}, tanpa potongan —
            // orkestrator 11 Okt) ditahan di SERVER tiap paket, tepat sebelum kirim; riwayat yang gagal dibaca = ditahan (fail-closed).
            // Override Finance `ACCURATE_HISTORY` (lock allowHistoryKeys) membukanya.
            const rows = (Array.isArray(payload) ? payload : [payload]) as Record<string, unknown>[];
            const riwayat = await periksaRiwayatAccurate(rows.map(targetRiwayat),
                bacaAccurate({ sessionHost, sessionId, accessToken: apiKey }));
            const r = await authorizeSalesReceiptWrite(db, write, { riwayat });
            if (typeof r === "string") return NextResponse.json({ error: r, code: "SALES_RECEIPT_LOCK_REQUIRED", sent: false }, { status: 409 });
            if ("held" in r) {
                const tidakTerbaca = r.held.filter((h) => h.reason === "ACCURATE_HISTORY_UNREADABLE").length;
                return NextResponse.json({
                    error: `${r.held.length} baris ditahan: mirip pelunasan yang sudah ada di Accurate`
                        + (tidakTerbaca ? ` (${tidakTerbaca} karena riwayat Accurate gagal dibaca)` : "")
                        + ". Butuh izin Finance (finance.override_duplicate) dengan alasan. Tidak ada yang dikirim.",
                    code: "ACCURATE_HISTORY", sent: false, rows: r.held,
                }, { status: 409 });
            }
            dispatch = r;
        }

        // Audit F5: log tanpa query string (bisa berisi data bisnis). S7-1b: tulis mencatat id pengguna (tanpa email/token/payload).
        console.log(`[PROXY FIRE] ${String(method).toUpperCase()} ${endpointPath}${salesReceipt || tulisKonsol ? ` user=${write.userId}` : ""}`);

        // Hasil per baris sales-receipt dicatat SERVER di sendSalesReceipt (timeout/non-JSON/5xx = UNKNOWN).
        const { status, text: rawText, json, data } = await sendSalesReceipt(db, dispatch,
            // BACA kanonik: jatah per sesi + ulang saat batas laju Accurate (pratinjau riwayat Tinjau). Tulis TIDAK pernah diulang.
            () => isAccurateRead(endpointPath, method)
                ? forwardAccurateBaca({ sessionHost, sessionId, accessToken: apiKey }, endpointPath, payload)
                : forwardAccurate({ sessionHost, sessionId, accessToken: apiKey }, endpointPath, method, payload));
        // 401 = token kedaluwarsa / sesi habis (lib/accurate-401): pesan tetap; badan Accurate (menggemakan token) tidak diteruskan
        // ke peramban maupun log. HTTP 200 seperti jawaban Accurate lain yang diteruskan.
        if (status === 401) {
            const ganti = jawaban401(rawText);
            console.error(`[ACCURATE 401] ${ganti.code} ${String(method).toUpperCase()} ${endpointPath}`);
            return NextResponse.json(ganti);
        }
        if (!json) {
            console.error("[ACCURATE API RETURNED NON-JSON]", redactAccurateSecrets(rawText));
            return NextResponse.json({ error: "Accurate mengembalikan respons non-JSON (Gagal)", detail: redactAccurateSecrets(rawText).substring(0, 1000) }, { status: 502 });
        }

        // SERVER LOG FOR DEBUGGING
        const accurateResult = data as { s?: boolean };
        if (status < 200 || status >= 300 || !accurateResult.s) {
            console.error("[ACCURATE API ERROR FORMAT JSON]", redactAccurateSecrets(JSON.stringify(data, null, 2)));
        } else if (isCustomerWrite(endpointPath)) {
            // Owner 30 Nov 2026 (lib/pelanggan-hendra): simpanan pelanggan lewat Konsol = keputusan sah, bukan edit satuan yang
            // dikembalikan pemulih limit. Tidak pernah melempar; gagal hanya dicatat log.
            await tandaiSimpananKonsol({ sessionHost, sessionId, accessToken: apiKey }, endpointPath, payload);
        }

        return NextResponse.json(data);
    } catch (error: unknown) {
        if (error instanceof Error && error.name === "TimeoutError") {
            return NextResponse.json({ error: accurateTimeoutMessage(requestMethod) }, { status: 504 });
        }
        console.error("[PROXY SERVER INTERNAL ERROR]", error);
        return NextResponse.json({ error: error instanceof Error ? error.message : "Proxy request failed" }, { status: 500 });
    }
}
