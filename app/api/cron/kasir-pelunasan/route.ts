/*
 * Tujuan: Cron pembaca pelunasan Kasir ↔ Incaso (K1b, BL-59): segarkan cache pelunasan Accurate hari ini (WITA) + hari sebelumnya
 *   sampai hari kerja sebelumnya (Senin: Sabtu & Minggu), berurutan — status tersimpan per tanggal terlihat di UI/Beranda.
 * Caller: crontab VPS (Bearer CRON_SECRET), dipasang IT. Usul jadwal K-2: tiap 15 menit 07.00–21.00 WITA Senin–Sabtu + `?penuh=1`
 *   sekali 19.30 WITA (faktur yang disunting mengganti salesman TANPA mengubah lastUpdate pelunasan).
 * Dependensi: lib/kasir/baca-pelunasan, lib/kasir/pembaca (tanggalCron), lib/pelunasan/tutup-terbukti, lib/api-security (requireCronSecret).
 * Main Functions: GET ?tanggal=YYYY-MM-DD (satu tanggal), ?penuh=1 (baca ulang semua detail), ?check=1 (laporan status tanpa Accurate).
 *   Bawaan juga membaca tanggal ≤ 16 hari yang masih bertanda baca penuh tertunda (mis. Sabtu/Minggu yang ditandai Senin) — klaimnya otomatis
 *   penuh; penanda lebih lama kedaluwarsa (tidak dijalankan otomatis: `?tanggal=…&penuh=1`) — DAN tanggal ≤ 16 hari yang belum `lengkap` (P0.4;
 *   paling cepat tiap 1 jam per tanggal, tidak pernah penuh). `penuh=1` (malam) sesudah itu membaca ulang DAFTAR 14 hari terakhir + maks. 14
 *   tanggal lebih lama yang kasusnya masih terbuka + maks. 14 tanggal giro (nomor cek belum terbaca / giro ditolak, lib/kasir/giro-db) (bukan penuh): pelunasan yang diinput mundur, diubah, atau dihapus di Accurate ikut terbaca.
 *   Sesudah satu tanggal terbaca lengkap: kasus selisih tanggal itu diperbarui (lib/kasir/hari perbaruiKasus). Tiap run juga mencatat bagian Sales yang
 *   baru selesai di Penutupan Hari (catatSalesSelesai; tidak bergantung sesi Accurate). Di akhir run, pelunasan "Tidak pasti" yang terbukti sudah
 *   ada di salinan itu ditutup sendiri (lib/pelunasan/tutup-terbukti); galatnya tidak menggagalkan pembacaan.
 *   200 bila SEMUA tanggal lengkap; 202 bila sisanya hanya `sedang_dibaca` (tombol/cron lain memegang lease — bukan galat); sesi sinkron
 *   mati -> 503; selain itu 502 dengan rincian. `penuh=1` yang bertemu lease pemegang lain MENUNGGU (tiap 5 dtk) sampai lease selesai /
 *   kedaluwarsa, baru menyerah `PENUH_TERTUNDA` (502) — baca penuh 19.30 tidak hilang karena bertabrakan dengan cron tiap 15 menit.
 * Side Effects: GET Accurate sales-receipt list.do/detail.do (baca-saja) + tulis cache kasir_pelunasan, kasir_pelunasan_faktur, kasir_pelunasan_baca +
 *   INSERT kasir_kasus, kasir_kasus_event, tutup_hari_event + UPDATE idempotency_log dan INSERT idempotency_resolution (yang terbukti). ?check=1 = SELECT saja.
 */
import { NextResponse } from "next/server";
import { requireCronSecret } from "@/lib/api-security";
import { todayWita } from "@/lib/insentif-payment-date";
import { bacaPelunasanHari, bawaan, LEASE_DETIK, publikkan, statusBaca, type HasilBaca } from "@/lib/kasir/baca-pelunasan";
import { bawaanHari, perbaruiKasus } from "@/lib/kasir/hari";
import { ubahanKalender } from "@/lib/kasir/kalender";
import { tanggalBacaGiro } from "@/lib/kasir/giro-db";
import { tanggalKasusTerbuka } from "@/lib/kasir/kasus-db";
import { PESAN_SESI_SINKRON, tanggalCron, tanggalSah } from "@/lib/kasir/pembaca";
import { catatSalesSelesai } from "@/lib/kasir/tutup-hari-db";
import { tutupTerbukti } from "@/lib/pelunasan/tutup-terbukti";
import { db } from "@/lib/db";
import { sebabGalat } from "@/lib/sebab-galat";
import { rute } from "@/lib/otomatis/catat";

export const runtime = "nodejs";
export const maxDuration = 900;

/** Putaran `sebagian` (batas waktu 45 dtk per putaran) dilanjutkan paling banyak sekian kali per tanggal per run. */
const MAKS_LANJUT = 3;
/** Baca penuh menunggu lease pemegang lain: jeda antarpercobaan dan batas tunggu per tanggal (> lease 2 mnt). */
const JEDA_TUNGGU_MS = 5_000;
const TUNGGU_PENUH_MS = (LEASE_DETIK + 30) * 1000;
/** Tidak memulai putaran baru sesudah ini (curl --max-time 900; satu putaran ≤ ±70 dtk). */
const BATAS_ROUTE_MS = 780_000;
/** Baca ulang malam (`penuh=1`): daftar sekian hari terakhir. ponytail: suntingan salesman faktur lama tanpa lastUpdate tidak terbaca (butuh penuh). */
const MALAM_HARI = 14;
/** Tanggal belum lengkap / penuh tertunda yang ikut cron bawaan: dua hari lebih panjang dari jendela malam, supaya tanggal yang gagal pada
 * baca ulang malam TERAKHIRNYA (lengkap -> gagal) masih diulang hari kerja berikutnya (Sabtu malam -> Senin). */
const TERTUNDA_HARI = MALAM_HARI + 2;
/** Jeda antartanggal baca ulang malam (batas laju Accurate dipakai bersama sync lain). */
const JEDA_MALAM_MS = 1_000;

export const GET = rute("kasir", async (req) => {
    const gate = requireCronSecret(req);
    if (gate.response) return gate.response;
    const sp = new URL(req.url).searchParams;
    const hariIni = todayWita(new Date());
    const satu = sp.get("tanggal");
    if (satu !== null && (!tanggalSah(satu) || satu > hariIni)) {
        return NextResponse.json({ ok: false, error: `tanggal wajib YYYY-MM-DD dan tidak melewati hari ini (${hariIni} WITA)` }, { status: 400 });
    }
    const mintaPenuh = sp.get("penuh") === "1";
    try {
        const databaseId = (await bawaan.sesi().catch(() => ({ userId: "", databaseId: "" }))).databaseId.trim();
        const mundur = (n: number) => new Date(Date.parse(`${hariIni}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
        const sejak = mundur(TERTUNDA_HARI);
        const tertunda = !satu && databaseId ? await bawaan.toko().tanggalTertunda(databaseId, sejak) : [];
        const pokok = satu ? [satu] : tanggalCron(hariIni, await ubahanKalender(db, mundur(MALAM_HARI * 2), hariIni));
        const utama = [...new Set([...pokok, ...tertunda])];
        const lama = mintaPenuh && !satu && databaseId ? await tanggalKasusTerbuka(databaseId, mundur(MALAM_HARI), MALAM_HARI)
            .catch((e) => { console.error("[KASIR KASUS] tanggal terbuka", e); return [] as string[]; }) : [];
        const giro = mintaPenuh && !satu && databaseId ? await tanggalBacaGiro(databaseId, mundur(MALAM_HARI), MALAM_HARI)
            .catch((e) => { console.error("[KASIR GIRO] tanggal baca", e); return [] as string[]; }) : [];
        const malam = mintaPenuh && !satu ? [...new Set([...Array.from({ length: MALAM_HARI }, (_, i) => mundur(i + 1)), ...lama, ...giro])].filter((t) => !utama.includes(t)) : [];
        const daftar = [...utama, ...malam];
        if (sp.get("check") === "1") {
            return NextResponse.json({ ok: true, checkOnly: true, penuh: mintaPenuh, tanggal: daftar, sesiSinkron: Boolean(databaseId),
                status: databaseId ? await Promise.all(daftar.map(async (t) => publikkan(await statusBaca(databaseId, t)))) : [] });
        }
        await catatSalesSelesai().catch((e) => console.error("[TUTUP HARI SALES]", sebabGalat(e)));
        const batasRoute = bawaan.sekarang() + BATAS_ROUTE_MS;
        const hasil: Record<string, unknown>[] = [];
        for (const tanggal of daftar) {
            // Penuh hanya tanggal pokok. Tanggal gagal/sebagian dilanjutkan biasa (yang bertanda penuh tertunda tetap diklaim penuh oleh pembaca).
            const penuh = mintaPenuh && pokok.includes(tanggal);
            if (bawaan.sekarang() >= batasRoute) {
                // Baca penuh yang tak sempat = tertunda (klaim berikutnya membaca penuh; tanggal ≤ 7 hari ikut cron berikut).
                if (penuh && databaseId) await bawaan.toko().tandaiPenuhTertunda(databaseId, tanggal);
                hasil.push({ tanggal, status: "tidak_sempat", kode: "BATAS_ROUTE", pesan: "Batas waktu cron habis sebelum tanggal ini dibaca." });
                continue;
            }
            if (malam.includes(tanggal)) await bawaan.tidur(JEDA_MALAM_MS);
            let h: HasilBaca = await bacaPelunasanHari({ tanggal, pemicu: "cron", penuh });
            if (penuh) {
                const batasTunggu = Math.min(bawaan.sekarang() + TUNGGU_PENUH_MS, batasRoute);
                while (h.jenis === "sedang_dibaca" && bawaan.sekarang() + JEDA_TUNGGU_MS <= batasTunggu) {
                    await bawaan.tidur(JEDA_TUNGGU_MS);
                    h = await bacaPelunasanHari({ tanggal, pemicu: "cron", penuh });
                }
            }
            // Lanjutan TANPA penuh: baca penuh menandai cache basi, jadi sisa yang belum terbaca tetap dibaca.
            for (let i = 0; i < MAKS_LANJUT && h.jenis === "selesai" && h.status.status === "sebagian" && bawaan.sekarang() < batasRoute; i++) {
                h = await bacaPelunasanHari({ tanggal, pemicu: "cron" });
            }
            if (h.jenis === "kredensial") {
                return NextResponse.json({ ok: false, kode: "SESI_SINKRON", error: PESAN_SESI_SINKRON, detail: h.pesan, hasil }, { status: 503 });
            }
            const s = h.status;
            // Kasus selisih mengikuti angka terbaru; galatnya tidak menggagalkan pembacaan (dicatat di hasil, dicoba lagi run berikut).
            // Tanggal yang dibaca hanya untuk gironya tidak membuat kasus baru di hari lama.
            const kasus = h.jenis === "selesai" && s.status === "lengkap" && !(giro.includes(tanggal) && !lama.includes(tanggal) && !utama.includes(tanggal)) ? await perbaruiKasus(tanggal, s.databaseId, bawaanHari)
                .catch((e) => { console.error("[KASIR KASUS]", tanggal, e); return "gagal" as const; }) : null;
            const sibuk = h.jenis === "sedang_dibaca" || h.jenis === "lease_hilang";
            // PENUH_TERTUNDA dicatat di baris status (terlihat UI) dan klaim berikutnya (cron 15 menit / tombol) menjalankan baca penuh.
            if (penuh && sibuk) await bawaan.toko().tandaiPenuhTertunda(s.databaseId, tanggal);
            hasil.push({ tanggal, jenis: h.jenis, status: sibuk ? "sedang_dibaca" : s.status, sebab: s.sebab, pesan: s.pesan, jumlahDaftar: s.jumlahDaftar,
                sisaDetail: s.sisaDetail, ditolak: s.ditolak.length,
                ...(kasus ? { kasus } : {}),
                ...(sibuk ? penuh ? { kode: "PENUH_TERTUNDA", keterangan: "Baca penuh menunggu pembaca lain sampai batas waktu. Sudah dicatat; klaim berikutnya membaca penuh." }
                    : { keterangan: "Sedang dibaca proses lain. Tanggal ini dilewati, bukan gagal." } : {}) });
        }
        const tidakPasti = await tutupTerbukti(db).catch((e) => { console.error("[PELUNASAN TERBUKTI]", sebabGalat(e)); return "gagal" as const; });
        const lengkap = hasil.every((r) => r.status === "lengkap");
        // Cron biasa yang bertemu lease pemegang lain bukan galat (202); baca penuh yang menyerah sesudah menunggu = galat (PENUH_TERTUNDA).
        const terima = !lengkap && hasil.every((r) => r.status === "lengkap" || (r.status === "sedang_dibaca" && !r.kode));
        const sesi = hasil.some((r) => r.sebab === "sesi_sinkron");
        return NextResponse.json({ ok: lengkap || terima, ...(sesi ? { kode: "SESI_SINKRON", error: PESAN_SESI_SINKRON } : {}), hasil, tidakPasti },
            { status: lengkap ? 200 : terima ? 202 : sesi ? 503 : 502 });
    } catch (error) {
        console.error("[CRON KASIR PELUNASAN]", error);
        return NextResponse.json({ ok: false, error: "Gagal membaca pelunasan Accurate." }, { status: 500 });
    }
});
