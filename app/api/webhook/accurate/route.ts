/*
 * Tujuan: Terima webhook Accurate dan segarkan salinan data kita saat itu juga, bukan menunggu cron 4x sehari.
 * Caller: Accurate Online (push, bukan request user). Owner mencentang SEMUA jenis pada 24 Des 2026. Yang diolah = yang punya salinan di sini:
 *         Faktur Penjualan, Perubahan Piutang, Pelanggan, Barang (dibaca ulang dari Accurate), Retur Penjualan (sama), Stok Barang GD01
 *         (nilainya dipakai langsung), Sales Order (sisa yang belum difakturkan, untuk stok yang bisa dipesan), LPB, Pindah Barang, Penyesuaian Persediaan, Retur Pembelian, dan stok gudang lain (layar Gudang). Jenis lain hanya dicatat: pelunasan sudah punya jadwal baca sendiri (15 menit),
 *         sisanya tidak punya salinan di aplikasi.
 * Dependensi: lib/accurate-session (kredensial non-interaktif), lib/sync (upsert faktur, master, retur, stok),
 *             lib/accurate-webhook (parser payload), lib/order-cabang (gudang stok), lib/stok/so (cermin Sales Order), lib/gudang/cermin (LPB, pindah gudang, retur pembelian, stok gudang lain), lib/gudang/hitung (penyesuaian).
 * Side Effects: append webhook_events.log (kiriman + penanda GAGAL untuk faktur yang tidak sempat disegarkan; dicoba lagi tiap menit oleh
 *   cron webhook-backfill) + upsert tabel sales_invoice, customer, item, sales_return, stok_so, dan gudang_*.
 */
import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { resolveSyncCredentials } from '@/lib/accurate-session';
import { AccurateInvoiceGoneError, simpanStokWebhook, upsertMasterById, upsertSalesInvoiceById, upsertSalesReturnById } from '@/lib/sync';
import { GUDANG_STOK } from '@/lib/order-cabang';
import {
    appKeyPelanggan, barisPenandaFaktur, fakturDariPiutang, flattenCustomerIds, folderLogWebhook, flattenItemIds, lpbDariWebhook, payloadUntukLog, penyesuaianDariWebhook, pindahDariWebhook, poDariWebhook, returBeliDariWebhook, returDariWebhook, salesInvoiceEvents, soDariWebhook, stokSemuaGudang,
} from '@/lib/accurate-webhook';
import { segarkanSo } from '@/lib/stok/so';
import { segarkanLpb, segarkanPindah, segarkanReturBeli, simpanStokGudang } from '@/lib/gudang/cermin';
import { segarkanPo } from '@/lib/pembelian/cermin';
import { segarkanPenyesuaian } from '@/lib/gudang/hitung';

const MAX_LOG_BYTES = 20 * 1024 * 1024;

export async function POST(request: Request) {
    try {
        const forwardedFor = request.headers.get("x-forwarded-for");
        const realIp = request.headers.get("x-real-ip");
        const clientIp = forwardedFor ? forwardedFor.split(",")[0].trim() : (realIp || "unknown");

        const allowedIps = ["202.78.195.250", "163.61.77.2", "127.0.0.1", "::1"];
        // Fail-closed: IP "unknown" (header XFF/real-ip absen) ditolak, bukan di-bypass.
        if (!allowedIps.includes(clientIp)) {
            console.warn(`[WEBHOOK BLOCKED] Unauthorized IP: ${clientIp}`);
            return NextResponse.json({ error: "Unauthorized IP Address" }, { status: 403 });
        }

        const payload = await request.json();

        console.log("----------------------------------------");
        console.log("[WEBHOOK ACCURATE DITERIMA]");

        // process.cwd() (/app) TIDAK persisten — hanya /app/data yang di-mount volume (docker-compose.yml).
        // BETTER_AUTH_DB_PATH terbukti TIDAK di-set di production (env kosong), jadi cek langsung
        // keberadaan direktori volumenya daripada bergantung ke env yang mungkin tidak ada.
        const logFilePath = path.join(folderLogWebhook(), 'webhook_events.log');
        const timestamp = new Date().toISOString();
        const logEntry = {
            receivedAt: timestamp,
            clientIp,
            payload: payloadUntukLog(payload)
        };

        // Cap per-entry agar payload jumbo tak membengkakkan disk dalam satu hit.
        // Raw payload ditulis SEBELUM diproses: kalau pemrosesan gagal, event tidak hilang.
        // ponytail: rotasi satu-slot. /app/data adalah volume tanpa logrotate, jadi tanpa ini
        // webhook_events.log tumbuh tanpa batas. Naikkan batas / pindah ke logrotate host kalau
        // butuh riwayat lebih panjang dari ~2x MAX_LOG_BYTES.
        try {
            if (fs.existsSync(logFilePath) && fs.statSync(logFilePath).size > MAX_LOG_BYTES) {
                fs.renameSync(logFilePath, logFilePath + '.1');
            }
        } catch (e) {
            console.warn(`[WEBHOOK] Rotasi log gagal (lanjut append): ${e instanceof Error ? e.message : e}`);
        }

        const entry = JSON.stringify(logEntry);
        fs.appendFileSync(logFilePath, (entry.length > 100_000 ? entry.slice(0, 100_000) : entry) + "\n", 'utf8');
        console.log(`[+] Disimpan ke webhook_events.log`);

        const invoiceEvents = [...salesInvoiceEvents(payload), ...fakturDariPiutang(payload)];
        const customerIds = flattenCustomerIds(payload);
        const itemIds = flattenItemIds(payload);
        const retur = returDariWebhook(payload);
        const so = soDariWebhook(payload);
        const semuaStok = stokSemuaGudang(payload, String(process.env.ACCURATE_INVOICE_DB_ID || "").trim());
        const stok = semuaStok.filter((s) => s.gudang === GUDANG_STOK), stokLain = semuaStok.filter((s) => s.gudang !== GUDANG_STOK && s.itemNo);
        // Yang gagal di sini diisi pencocokan terjadwal tiap 3 jam (lib/stok/so, lib/gudang/jadwal), jadi tidak pernah meminta kirim ulang.
        const susulan = [...so.map((d) => ({ ...d, nama: "SO", jalan: segarkanSo })), ...lpbDariWebhook(payload).map((d) => ({ ...d, nama: "LPB", jalan: segarkanLpb })), ...pindahDariWebhook(payload).map((d) => ({ ...d, nama: "pindah gudang", jalan: segarkanPindah })), ...penyesuaianDariWebhook(payload).map((d) => ({ ...d, nama: "penyesuaian stok", jalan: segarkanPenyesuaian })), ...returBeliDariWebhook(payload).map((d) => ({ ...d, nama: "retur pembelian", jalan: segarkanReturBeli })), ...poDariWebhook(payload).map((d) => ({ ...d, nama: "PO", jalan: segarkanPo }))];
        console.log(`>> ${invoiceEvents.length} faktur, ${customerIds.length} pelanggan, ${itemIds.length} barang, ${retur.length} retur, ${susulan.length} SO/LPB/pindah gudang/penyesuaian/retur pembelian/PO, ${semuaStok.length} stok terdeteksi`);
        if (invoiceEvents.length + customerIds.length + itemIds.length + retur.length + susulan.length + semuaStok.length === 0) {
            // Bukan galat: Accurate juga mengirim tipe lain. Dicatat supaya tipe yang belum
            // dikenali ketahuan dari log, bukan hilang diam-diam.
            const tipe = (Array.isArray(payload) ? payload : [payload])
                .map((e) => (e as { type?: string })?.type ?? "(tanpa type)").join(", ");
            console.log(`>> tidak ada id yang dikenali; tipe pada payload: ${tipe}`);
        }

        // Owner 22 Des 2026: layar kunjungan membaca sisa tagihan dari cache, jadi faktur yang gagal disegarkan harus dicoba lagi.
        const tandaiGagal = (ids: number[]) => {
            if (ids.length === 0) return;
            try { fs.appendFileSync(logFilePath, barisPenandaFaktur(ids, "GAGAL"), "utf8"); }
            catch (e) { console.error(`[WEBHOOK] Penanda gagal tidak tertulis (${ids.join(", ")}): ${e instanceof Error ? e.message : e}`); }
        };
        // Stok lebih dulu: tanpa panggilan Accurate, jadi tidak menunggu faktur dan tetap jalan saat sesi Accurate mati. Gagal = sync terjadwal yang mengisi.
        if (stok.length) {
            try { console.log(`[+] Stok ${GUDANG_STOK}: ${await simpanStokWebhook(stok)} dari ${stok.length} barang berubah`); }
            catch (e) { console.error(`[WEBHOOK] Stok tidak tersimpan: ${e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : e}`); }
        }
        if (stokLain.length) {
            try { console.log(`[+] Stok gudang lain: ${await simpanStokGudang(stokLain)} dari ${stokLain.length} barang berubah`); }
            catch (e) { console.error(`[WEBHOOK] Stok gudang lain tidak tersimpan: ${e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : e}`); }
        }
        // Sisanya membaca Accurate. Tanpa ini, stok dan jenis yang hanya dicatat dibalas 503 selama sesi mati.
        const wajib = invoiceEvents.length + customerIds.length + itemIds.length + retur.length;
        if (wajib + susulan.length === 0) return NextResponse.json({ success: true, processed: [], failed: [] }, { status: 200 });
        const accurate = await resolveSyncCredentials().catch((e: unknown) => ({ creds: undefined, error: e instanceof Error ? e.message : String(e) }));
        if (!accurate.creds) {
            tandaiGagal(invoiceEvents.map((e) => e.id));
            console.error(`[WEBHOOK] Kredensial Accurate tidak siap: ${accurate.error}`);
            // Yang susulan diisi lagi oleh pencocokan terjadwal, jadi tidak perlu dikirim ulang.
            if (!wajib) return NextResponse.json({ success: true, processed: [], failed: [] }, { status: 200 });
            return NextResponse.json({ error: accurate.error }, { status: 503 });
        }

        // ponytail: sekuensial tanpa antrean. Satu event faktur/pelanggan/barang/retur/SO = satu detail.do (~<1s); jenis lain tidak
        // memanggil Accurate. Produksi 24 Des 2026: paling banyak 23 faktur per kiriman. Pindah ke worker/outbox kalau membesar.
        const processed: unknown[] = [];
        const failed: Array<{ id: number; error: string }> = [];
        for (const { id, appKey, savedAt } of invoiceEvents) {
            try {
                // appKey/timestamp amplop = siapa dan kapan faktur disimpan, untuk pencatat perubahan rincian (spec 2026-10-23 §7).
                const summary = await upsertSalesInvoiceById(id, accurate.creds, { source: "webhook", appKey, savedAt });
                console.log(`[+] Faktur tersimpan: ${summary.number ?? id} | ${summary.customerName ?? '-'} | total ${summary.totalAmount} | sisa ${summary.outstanding} | ${summary.status ?? '-'}`);
                processed.push(summary);
            } catch (e) {
                // Faktur dihapus di Accurate (event hapus): cache sudah dibuang di upsertSalesInvoiceById.
                // Bukan kegagalan — 502 hanya membuat Accurate mengirim ulang event yang hasilnya sama.
                if (e instanceof AccurateInvoiceGoneError) {
                    console.log(`[-] Faktur ${id} tidak ada lagi di Accurate; cache dibuang`);
                    continue;
                }
                const message = e instanceof Error ? e.message : String(e);
                console.error(`[WEBHOOK] Gagal proses faktur ${id}: ${message}`);
                failed.push({ id, error: message });
            }
        }

        tandaiGagal(failed.map((f) => f.id));

        // Master menyusul di jalur yang sama: kategori harga pelanggan menentukan harga pada
        // gerbang validasi, jadi menunggu cron berikutnya berarti faktur tertahan tanpa sebab.
        for (const [kind, ids] of [["customer", customerIds], ["item", itemIds]] as const) {
            for (const id of ids) {
                try {
                    // appKey penyimpan ikut ke log pelepas toko terlindungi: alat luar yang mencentang batas jadi bisa dikenali (19 Nov).
                    const summary = await upsertMasterById(kind, id, accurate.creds,
                        kind === "customer" ? `webhook appKey ${appKeyPelanggan(payload).get(id) || "(layar Accurate)"}` : "webhook");
                    console.log(`[+] Master ${kind} tersegarkan: ${summary.code} (id ${id})`);
                    processed.push(summary);
                } catch (e) {
                    const message = e instanceof Error ? e.message : String(e);
                    console.error(`[WEBHOOK] Gagal segarkan ${kind} ${id}: ${message}`);
                    failed.push({ id, error: message });
                }
            }
        }

        for (const { id, dihapus } of retur) {
            try {
                const summary = await upsertSalesReturnById(id, dihapus, accurate.creds);
                console.log(`[+] Retur tersegarkan: ${summary.code} (id ${id})`);
                processed.push(summary);
            } catch (e) {
                const message = e instanceof Error ? e.message : String(e);
                console.error(`[WEBHOOK] Gagal segarkan retur ${id}: ${message}`);
                failed.push({ id, error: message });
            }
        }

        // Sesudah faktur: gagal di sini tidak menjadikan kiriman gagal, karena pencocokan terjadwal (lib/stok/so, lib/gudang/jadwal) mengisinya lagi.
        for (const { id, dihapus, nama, jalan } of susulan) {
            try { processed.push(await jalan(id, dihapus, accurate.creds)); }
            catch (e) { console.error(`[WEBHOOK] Gagal segarkan ${nama} ${id}: ${e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : e}`); }
        }

        console.log("----------------------------------------");

        // Gagal sebagian -> 502 supaya tercatat di webhook-history.do Accurate dan bisa dikirim
        // ulang. Upsert idempoten, jadi pengiriman ulang tidak menggandakan data.
        return NextResponse.json(
            { success: failed.length === 0, processed, failed },
            { status: failed.length === 0 ? 200 : 502 }
        );
    } catch (err: unknown) {
        console.error("[WEBHOOK ERROR]:", err instanceof Error ? err.message : err);
        return NextResponse.json({ error: "Gagal memproses webhook" }, { status: 500 });
    }
}
