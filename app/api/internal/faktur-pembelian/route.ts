/*
 * Tujuan: Pembaca status Faktur Pembelian (LPB) Accurate untuk server Pembayaran (FastAPI) — owner 10 Des 2026: LPB yang sudah lunas di
 *   Accurate tidak boleh diajukan lagi. FastAPI tidak memegang kredensial Accurate; ia bertanya ke sini (layanan ke layanan).
 * Caller: python_backend/shared.py baca_status_faktur (Bearer CRON_SECRET): Segarkan status / sinkron terjadwal, pemeriksaan langsung
 *   saat keranjang dibuat dan saat Ajukan.
 * Dependensi: lib/api-security (requireCronSecret), lib/accurate-session (resolveSyncCredentials: kredensial sistem), lib/pembayaran/
 *   faktur-pembelian, lib/accurate-401.
 * Main Functions: POST {semua?: true} | {nomor: string[] ≤ 500} [+ bayarUntuk: string[] ≤ 150] -> {ok, faktur: FakturStatus[], pembayaran};
 *   POST {rincian: string} -> {ok, rincian: RincianFaktur | null} (barang satu faktur, tahap 2: layar rincian rekaman).
 * Side Effects: HTTP GET ke Accurate (baca saja); {semua: true} juga memperbarui salinan utang kas_utang (lib/kas/cermin).
 */
import { NextResponse } from "next/server";
import { requireCronSecret } from "@/lib/api-security";
import { resolveSyncCredentials } from "@/lib/accurate-session";
import { SesiAccurateHabis, TokenAccurateMati } from "@/lib/accurate-401";
import { bacaPembayaranTerakhir, bacaRincianFaktur, bacaStatusFaktur } from "@/lib/pembayaran/faktur-pembelian";
import { simpanUtang } from "@/lib/kas/cermin";

export const runtime = "nodejs";
export const maxDuration = 180;

const MAKS_NOMOR = 500;
/** Nomor pembayaran dibaca lewat 2 detail.do per faktur: dibatasi per panggilan supaya selesai < 2 menit; sisanya pada sinkron berikut. */
const MAKS_BAYAR = 150;

const daftarTeks = (v: unknown, maks: number): string[] | null => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.length > maks || !v.every((x) => typeof x === "string")) return null;
    return [...new Set(v.map((x) => x.trim()).filter(Boolean))];
};

export async function POST(request: Request) {
    const gate = requireCronSecret(request);
    if (gate.response) return gate.response;
    const body = await request.json().catch(() => null) as { semua?: unknown; nomor?: unknown; bayarUntuk?: unknown; rincian?: unknown } | null;
    const satu = typeof body?.rincian === "string" ? body.rincian.trim().slice(0, 64) : "";
    const semua = body?.semua === true;
    const nomor = daftarTeks(body?.nomor, MAKS_NOMOR);
    const bayarUntuk = daftarTeks(body?.bayarUntuk, MAKS_BAYAR);
    if (nomor === null || bayarUntuk === null) {
        return NextResponse.json({ ok: false, error: `nomor (≤ ${MAKS_NOMOR}) dan bayarUntuk (≤ ${MAKS_BAYAR}) wajib daftar teks` }, { status: 400 });
    }
    if (!satu && !semua && !nomor.length && !bayarUntuk.length) return NextResponse.json({ ok: true, faktur: [], pembayaran: {} });

    const akses = await resolveSyncCredentials();
    if (!akses.creds) return NextResponse.json({ ok: false, error: akses.error }, { status: 503 });
    try {
        if (satu) return NextResponse.json({ ok: true, rincian: await bacaRincianFaktur(akses.creds, satu) });
        const mulai = new Date(), faktur = semua || nomor.length ? await bacaStatusFaktur(akses.creds, { semua, nomor }) : [];
        // Daftar lengkap ini juga utang di layar Kas dan Bank; gagal menyimpannya tidak menggagalkan jawaban untuk Pembayaran.
        if (semua) await simpanUtang(faktur, mulai).catch((e) => console.error("[kas] faktur pembelian belum tersimpan", (e as Error).message));
        let pembayaran = {};
        if (bayarUntuk.length) {
            // Id faktur dibutuhkan detail.do: dari hasil di atas bila ada, selain itu dibaca dulu (nomor yang tak ada dilewati).
            const kenal = new Map(faktur.map((f) => [f.number.toUpperCase(), f]));
            const kurang = bayarUntuk.filter((n) => !kenal.has(n.toUpperCase()));
            for (const f of kurang.length ? await bacaStatusFaktur(akses.creds, { nomor: kurang }) : []) kenal.set(f.number.toUpperCase(), f);
            const sasaran = bayarUntuk.map((n) => kenal.get(n.toUpperCase())).filter((f): f is NonNullable<typeof f> => Boolean(f && f.status === "lunas"));
            pembayaran = await bacaPembayaranTerakhir(akses.creds, sasaran.map((f) => ({ number: f.number, id: f.id })));
        }
        return NextResponse.json({ ok: true, faktur, pembayaran });
    } catch (e) {
        const pesan = e instanceof TokenAccurateMati || e instanceof SesiAccurateHabis
            ? "Login Accurate milik sistem sudah habis. Masuk ulang di halaman Sesi Accurate." : (e as Error).message;
        console.error("[internal/faktur-pembelian]", pesan);
        return NextResponse.json({ ok: false, error: `Status faktur pembelian Accurate tidak terbaca: ${pesan}` }, { status: 503 });
    }
}
