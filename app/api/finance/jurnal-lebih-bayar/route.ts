/**
 * Tujuan: Buat Jurnal Umum kelebihan bayar satu Purchase Payment yang SUDAH terposting lewat aplikasi (owner 16 Des 2026; DRAFT zona
 *   Accurate write — butuh review manusia). Nilainya dari percobaan Purchase Payment di Postgres; tanggal, rekening, pemasok, dan
 *   cabangnya dibaca langsung dari pembayaran itu di Accurate — tidak satu pun dari peramban.
 * Caller: app/(dashboard)/finance/posting.ts (buatJurnalLebihBayar: otomatis sesudah posting, atau tombol Buat Jurnal Umum).
 * Dependensi: lib/jurnal-lebih-bayar, lib/accurate-write-attempt, lib/accurate-forward, lib/accurate-session, lib/rbac/resolve.
 * Main Functions: POST {invoiceNos, expectedDatabaseId} -> {state: "posted"|"tidak_perlu"|"unknown"|"not_sent", number, lebihBayar}.
 *   Aman diulang: nomor jurnal tetap (nomorJurnal) dan dicari dulu di Accurate; sudah ada = posted tanpa kiriman. Percobaan yang tidak
 *   pasti dan nomornya TIDAK ada di Accurate sesudah 2 menit dibuka lalu dikirim ulang. Galat sebelum kirim = {claimed:false}.
 * Side Effects: INSERT/UPDATE accurate_write_attempt; GET purchase-payment & journal-voucher list.do; POST journal-voucher/bulk-save.do.
 */
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/rbac/resolve";
import { getAccurateSession } from "@/lib/accurate-session";
import { isAllowedAccurateHost } from "@/lib/api-security";
import { bacaAccurate, forwardAccurate, forwardAccurateBaca } from "@/lib/accurate-forward";
import { SesiAccurateHabis, TokenAccurateMati, galat401 } from "@/lib/accurate-401";
import { latestAttemptsBySubject, PURCHASE_PAYMENT_OPERATION, purchasePaymentSubject, resolveAttempt, runGuardedWrite } from "@/lib/accurate-write-attempt";
import { JURNAL_OPERATION, jurnalSubject, lebihTercatat, nomorJurnal, susunJurnal } from "@/lib/jurnal-lebih-bayar";

const ENDPOINT = "/api/journal-voucher/bulk-save.do";
const tolak = (status: number, error: string, code?: string) => NextResponse.json({ error, claimed: false, ...(code ? { code } : {}) }, { status });

export async function POST(request: Request) {
    const gate = await requirePermission(request, "finance.update");
    if (gate.response) return gate.response;
    if (!gate.perms!.has("finance.post_accurate")) return tolak(403, "Akun Anda belum punya izin posting ke Accurate (finance.post_accurate).");
    const body = await request.json().catch(() => null) as { invoiceNos?: unknown; expectedDatabaseId?: unknown } | null;
    const faktur = Array.isArray(body?.invoiceNos) ? body.invoiceNos.map((x) => String(x ?? "").trim()).filter(Boolean) : [];
    const databaseId = String(body?.expectedDatabaseId ?? "").trim();
    if (!faktur.length || !databaseId) return tolak(400, "Faktur dan database Accurate tujuan wajib disebut.");

    try {
        const userId = String(gate.session.user.id);
        const session = await getAccurateSession(userId);
        if (!session?.sessionHost || !session.sessionId || !session.accessToken || !session.databaseId) return tolak(400, "Sesi Accurate belum lengkap. Masuk dan buka database Accurate dulu.");
        if (!isAllowedAccurateHost(session.sessionHost)) return tolak(400, "Alamat server Accurate di sesi ini tidak dikenali.");
        if (String(session.databaseId) !== databaseId) return tolak(409, "Database Accurate berganti sejak halaman dimuat. Tidak ada yang dikirim ke Accurate; muat ulang dulu.", "database_changed");
        const target = { sessionHost: session.sessionHost, sessionId: session.sessionId, accessToken: session.accessToken };

        const subjekBayar = purchasePaymentSubject({ detailInvoice: faktur.map((invoiceNo) => ({ invoiceNo, paymentAmount: 0 })) });
        const bayar = (await latestAttemptsBySubject(db, PURCHASE_PAYMENT_OPERATION, [subjekBayar])).get(subjekBayar);
        if (!bayar || bayar.state !== "posted" || !bayar.accurateNumber) return tolak(409, "Pembayaran Pembelian pengajuan ini belum terposting lewat aplikasi; jurnalnya belum bisa dibuat.");
        if (bayar.targetDbId !== databaseId) return tolak(409, "Pembayaran Pembelian pengajuan ini ada di database Accurate lain. Buka database itu dulu.");
        const lebihBayar = lebihTercatat(bayar.outcome);
        if (!lebihBayar) return NextResponse.json({ state: "tidak_perlu", number: "", lebihBayar: 0 });

        const nomor = bayar.accurateNumber.trim();
        const sama = (x: unknown, n: string) => String(x ?? "").trim().toUpperCase() === n.toUpperCase();
        const pp = await bacaAccurate(target)("/api/purchase-payment/list.do", "GET", { fields: "id,number,transDate,bank,vendor,branch", "filter.number.op": "EQUAL", "filter.number.val[0]": nomor });
        if (!pp?.s || !Array.isArray(pp.d)) throw new Error("jawaban purchase-payment/list.do tidak sah");
        const p = (pp.d as Array<Record<string, any>>).find((x) => sama(x.number, nomor)); // eslint-disable-line @typescript-eslint/no-explicit-any -- JSON Accurate
        if (!p) return tolak(409, `Pembayaran ${nomor} tidak ditemukan di Accurate. Jurnal kelebihan bayarnya tidak dibuat.`);
        const jurnal = susunJurnal({ number: nomor, transDate: String(p.transDate ?? ""), bankNo: String(p.bank?.no ?? ""), vendorNo: String(p.vendor?.vendorNo ?? ""), branchId: Number(p.branch?.id) || 0 },
            lebihBayar, bayar.clientRef.split("|").slice(0, 3).join(" "));
        if ("error" in jurnal) return tolak(409, `${jurnal.error}. Tidak ada yang dikirim ke Accurate.`);

        // Nomor jurnal dicari dulu: sudah ada = selesai tanpa kiriman. Pembacaan ini juga membuktikan izin jurnal ada SEBELUM klaim.
        const cari = await forwardAccurateBaca(target, "/api/journal-voucher/list.do", { fields: "id,number", "filter.number.op": "EQUAL", "filter.number.val[0]": jurnal.item.number });
        if (/insufficient_scope/i.test(cari.text)) {
            return tolak(409, "Sambungan Accurate Anda belum punya izin Jurnal Umum. Masuk ulang Accurate di halaman Sesi Accurate, lalu tekan Buat Jurnal Umum.", "izin_jurnal");
        }
        if (cari.status === 401) throw galat401(cari.text);
        const isi = JSON.parse(cari.text) as { s?: unknown; d?: unknown };
        if (cari.status !== 200 || isi.s !== true || !Array.isArray(isi.d)) throw new Error(`journal-voucher/list.do HTTP ${cari.status}`);
        const ada = (isi.d as Array<{ number?: unknown }>).some((x) => sama(x.number, jurnal.item.number));

        const subjectKey = jurnalSubject(databaseId, nomor);
        const selesaikan = (decision: "posted" | "absent") => resolveAttempt({
            db, operation: JURNAL_OPERATION, subjectKey, decision, accurateNumber: ada ? jurnal.item.number : "", actor: userId, resolverDbId: databaseId,
            reason: `Nomor ${jurnal.item.number} ${ada ? "ditemukan" : "tidak ditemukan"} di daftar Jurnal Umum Accurate (dibaca server)`, checkedSource: "journal-voucher/list.do",
        });
        if (ada) {
            await selesaikan("posted"); // menutup percobaan yang tidak pasti; tanpa percobaan terbuka = tidak mengubah apa pun
            return NextResponse.json({ state: "posted", number: jurnal.item.number, lebihBayar });
        }
        const payload = [jurnal.item];
        const kirim = () => runGuardedWrite({
            db, operation: JURNAL_OPERATION, subjectKey, clientRef: bayar.clientRef, targetDbId: databaseId, actor: userId, payload,
            send: () => forwardAccurate(target, ENDPOINT, "POST", payload),
        });
        let hasil = await kirim();
        if (!hasil.claimed) {
            // Baru terposting (< 2 menit) = tab lain yang membuatnya di antara pencarian dan klaim ini; lebih lama dan tidak ada = dihapus orang.
            if (hasil.live?.state === "posted" && !hasil.live.stale) return NextResponse.json({ state: "posted", number: hasil.live.accurateNumber || jurnal.item.number, lebihBayar });
            if (hasil.live?.state === "posted") return tolak(409, `Jurnal ${hasil.live.accurateNumber || nomorJurnal(nomor)} pernah dibuat, tetapi tidak ada lagi di Accurate. Aplikasi tidak membuatnya dua kali; buat manual bila masih perlu.`);
            const buka = await selesaikan("absent");
            if (!buka.ok) return tolak(409, "Percobaan membuat jurnal ini baru saja dikirim. Tunggu 2 menit, lalu tekan Buat Jurnal Umum lagi.", "sedang_dikirim");
            hasil = await kirim();
            if (!hasil.claimed) return tolak(409, "Jurnal ini sedang dibuat dari sesi lain. Muat ulang lalu periksa.", "sedang_dikirim");
        }
        return NextResponse.json({ state: hasil.outcome.state, number: hasil.outcome.number || (hasil.outcome.state === "posted" ? jurnal.item.number : ""), lebihBayar, message: hasil.outcome.message });
    } catch (err) {
        // runGuardedWrite tidak melempar sesudah klaim (galat kirim = outcome), jadi yang sampai di sini belum mengirim apa pun.
        console.error("[finance/jurnal-lebih-bayar] gagal sebelum kirim:", err);
        const sesi = err instanceof TokenAccurateMati || err instanceof SesiAccurateHabis ? err.message : "Data jurnal tidak terbaca dari Accurate atau database.";
        return tolak(503, `${sesi} Tidak ada jurnal yang dikirim ke Accurate.`);
    }
}
