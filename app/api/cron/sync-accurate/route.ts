/*
 * Tujuan: Trigger sync terjadwal Accurate -> cache lokal (Audit F2+F3, prasyarat PRD 02/03/04).
 * Caller: Scheduler eksternal (Coolify scheduled task / cron) dengan Bearer CRON_SECRET.
 * Kredensial Accurate: userId dari env ACCURATE_SYNC_USER_ID, fallback sesi OAuth terbaru milik admin.
 * Side Effects: tulis tabel item/customer/sales_invoice/sales_return + sync_state. Sesudah modul customer sukses: pemulih limit
 *   pelanggan (lib/pelanggan-hendra, owner 30 Nov 2026) — customer/save.do 4 kolom limit untuk edit satuan tanpa Hendra yang melonggarkan.
 */
import { NextResponse } from "next/server";
import { requireCronSecret } from "@/lib/api-security";
import { resolveSyncCredentials } from "@/lib/accurate-session";
import { SYNC_MODULE_NAMES, syncModule, type SyncModuleName } from "@/lib/sync";
import { jalankanPulihLimitHendra, ringkasPulih } from "@/lib/pelanggan-hendra";
import { rute } from "@/lib/otomatis/catat";

export const maxDuration = 3600; // sync penuh bisa lama; jalan out-of-band, bukan request user

export const GET = rute("sinkron", async (req) => {
    const gate = requireCronSecret(req);
    if (gate.response) return gate.response;

    const url = new URL(req.url);
    const requested = (url.searchParams.get("modules") || "").split(",").map((s) => s.trim()).filter(Boolean);
    const modules = (requested.length > 0 ? requested : SYNC_MODULE_NAMES)
        .filter((m): m is SyncModuleName => (SYNC_MODULE_NAMES as string[]).includes(m));
    if (modules.length === 0) {
        return NextResponse.json({ ok: false, error: `modules tidak valid. Pilihan: ${SYNC_MODULE_NAMES.join(",")}` }, { status: 400 });
    }

    // Refresh X-Session-ID ikut ditangani di sini — dulu cron berhenti total sampai ada
    // yang membuka UI /api-wrapper.
    const accurate = await resolveSyncCredentials();
    if (!accurate.creds) {
        return NextResponse.json({ ok: false, error: accurate.error }, { status: 503 });
    }

    const creds = accurate.creds;
    const results: Record<string, unknown> = {};
    // Sequential — hormati rate limit Accurate; durasi per modul dicatat sebagai bukti beban.
    for (const mod of modules) {
        results[mod] = await syncModule(mod, creds);
    }
    const ok = Object.values(results).every((r) => (r as { success: boolean }).success);
    // Owner 17 Nov 2026 (aturan 30 Nov 2026): sesudah salinan pelanggan segar penuh, pemulih limit pelanggan jalan (lib/pelanggan-hendra)
    // — cadangan cron 15 menit. Galatnya dilaporkan terpisah dan TIDAK mengubah `ok` sync. Modul pelanggan yang DILEWATI (putaran lain
    // memegang kuncinya, lib/sync) belum menyegarkan apa pun, jadi pemulih tidak dijalankan dari sini.
    let pulihLimitHendra: unknown;
    const pelanggan = results.customer as { success?: boolean; dilewati?: boolean } | undefined;
    if (pelanggan?.success && !pelanggan.dilewati) {
        try {
            const h = await jalankanPulihLimitHendra({ sessionHost: creds.sessionHost, sessionId: creds.sessionId, accessToken: creds.apiKey });
            console.log(`[PULIH LIMIT HENDRA] (sync) ${"mati" in h ? "dimatikan (PULIH_LIMIT_HENDRA=mati)" : "tertunda" in h ? h.tertunda : ringkasPulih(h)}`);
            pulihLimitHendra = h;
        } catch (e) {
            console.error("[PULIH LIMIT HENDRA] (sync) galat", e instanceof Error ? e.message : e);
            pulihLimitHendra = { error: e instanceof Error ? e.message : String(e) };
        }
    }
    return NextResponse.json({ ok, results, ...(pulihLimitHendra ? { pulihLimitHendra } : {}) }, { status: ok ? 200 : 502 });
});
