/*
 * Tujuan: Isi tulis kunjungan (check-in, hasil + tagih, check-out) yang dipakai DUA pintu: kiriman langsung dari ponsel dan pengesahan kunjungan susulan
 *   oleh SPV (owner 23 Des 2026; Q975). Satu isi = satu aturan; yang berbeda hanya siapa yang berhak dan dasar sisa notanya.
 * Caller: app/api/form-kontrol/{checkin,ao-control,checkout}/route.ts, ./susulan-db.ts. Pemanggil SUDAH memeriksa izin, cakupan sales, dan tanggal.
 * Dependensi: ./db, ./gps, ./lokasi-db, ./luring, ./nota, ./nota-db, ./noo, ./saran-stok, ./uploads, ./wajah-db.
 * Main Functions: tulisCheckin, tulisStatus, tulisCheckout.
 * Side Effects: ao_control_daily, pengajuan_lokasi, cek_outlet_kunjungan, kontrol_audit_log, wajah; tulisStatus membaca nota dari Accurate. Tidak menulis Accurate.
 */
import { access } from "node:fs/promises";
import path from "node:path";
import type { GalatOrder } from "@/lib/order-cabang";
import { getAoForDate, getReasons, saveCheckin, saveCheckout, upsertAoControl, writeKontrolAudit, type HasilTulisKunjungan } from "./db";
import { validateNoOrderReason } from "./constants";
import { periksaGps } from "./gps";
import { periksaLokasiKunjungan } from "./lokasi-db";
import { adalahFotoLuring, waktuLuring } from "./luring";
import { cocokNotaToko, patokanSisaAwal, periksaTagihan, type NotaToko } from "./nota";
import { bacaNotaToko, menungguPostingFaktur, notaSaatKunjungan } from "./nota-db";
import { galatOrderNoo } from "./noo";
import { KODE_KONDISI, periksaCekOutlet, type CekOutlet } from "./saran-stok";
import type { AoStatus } from "./types";
import { UPLOAD_DIR } from "./uploads";
import { periksaWajahCheckin } from "./wajah-db";

export type KonteksTulis = {
    /** Petugas yang mengunjungi toko (pada susulan = pengirim asli, bukan SPV yang mengesahkan). */
    petugas: { id: string; nama: string };
    hariIni: string;
    /** Akun ini pemilik rute (untuk kalimat saran luar rute). */
    pemilik: boolean;
    /** Petugas sedang menggantikan Sales pemilik rute: nota tetap di Sales asal, hasil tagih ditolak (Q1113–Q1114). */
    menggantikan: boolean;
    /** Izin Admin lokasi_bebas (owner 12 Des 2026). */
    lokasiBebas?: boolean;
    /** Kunjungan susulan yang disahkan SPV: jam ponsel sah dipakai, dasar sisa nota = sisa pada hari kunjungan. */
    susulan?: boolean;
    /** Pencocokan selfie dengan wajah acuan; tanpa ini = tidak dinilai. */
    wajah?: { acuanSales: string; cookie: string | null };
};
type Isi = Record<string, unknown> & { salesCode: string; custCode: string; principle: string; date: string; lat?: unknown; lng?: unknown; accuracy?: unknown };
type Tolak = { galat: GalatOrder };
const tolak = (status: number, kode: string, error: string): Tolak => ({ galat: { status, kode, error } });
const FOTO_BELUM = tolak(400, "FOTO_BELUM_TERUNGGAH", "Foto belum terunggah; kirim ulang saat ada sinyal.");
const ALASAN_SUSULAN = "Kunjungan susulan tanpa sinyal, disahkan SPV";
/** Mode luring (owner 12 Des 2026): waktuPerangkat = kiriman tertunda; jam ponsel yang sah dipakai, jam tiba dicatat. */
const luringDari = (b: Isi) => (typeof b.waktuPerangkat === "string" ? { waktu: waktuLuring(b.waktuPerangkat, b.date, new Date()) } : undefined);

export async function tulisCheckin(body: Isi, c: KonteksTulis): Promise<Tolak | { id: string; diajukanKeIt: boolean; wajah: Awaited<ReturnType<typeof periksaWajahCheckin>> | null }> {
    const { salesCode, custCode, principle, date } = body, photoUrl = String(body.photoUrl ?? "");
    if (adalahFotoLuring(photoUrl)) return FOTO_BELUM;
    // Owner 14 Nov 2026: GPS wajib saat check-in (titik salesman = bahan analisa kunjungan + briefing); tanpa titik = 400 berkode.
    // Owner 12 Des 2026: izin Admin lokasi_bebas = GPS tidak wajib, radius tidak diperiksa, koordinat tidak disimpan (lib/form-kontrol/gps.ts).
    const gps = c.lokasiBebas ? null : periksaGps(body, "check-in");
    if (gps && "galat" in gps) return gps;
    // Owner 14 Nov 2026: radius titik toko (fix 20 m / validasi 100 m); di luar radius = 409 DI_LUAR_RADIUS, atau ajuan ke IT bila beralasan.
    const lokasi = gps ? await periksaLokasiKunjungan(custCode, gps.titik, body.alasanLuarRadius || (c.susulan ? ALASAN_SUSULAN : undefined), "checkin", c.petugas.id) : {};
    if ("galat" in lokasi) return lokasi;
    // FK-MSM3: toko di luar rute tanggal itu (mis. kunjungan luar rute yang sudah dibatalkan) → 409 berkode, tanpa baris AO.
    const hasil = await saveCheckin({ salesCode, custCode, principle, date, photoUrl, createdBy: c.petugas.id, petugas: c.petugas, penulis: { pemilik: c.pemilik, hariIni: c.hariIni },
        lat: gps?.titik.lat ?? null, lng: gps?.titik.lng ?? null, accuracy: gps?.titik.accuracy ?? null, ajuan: lokasi.ajuan, luring: luringDari(body), lokasiBebas: c.lokasiBebas });
    if ("galat" in hasil) return hasil;
    // Owner 16 Nov 2026: selfie check-in dicocokkan dengan wajah acuan salesman SESUDAH check-in tersimpan; hasil apa pun (beda, tanpa
    // wajah, layanan mati) tidak membatalkan check-in — hanya ditandai untuk SPV. Tidak pernah melempar.
    const wajah = c.wajah ? await periksaWajahCheckin({ acuanSales: c.wajah.acuanSales, salesCode, custCode, principle, date, photoUrl, cookie: c.wajah.cookie }) : null;
    return { id: hasil.id, diajukanKeIt: Boolean(lokasi.ajuan), wajah };
}

export async function tulisCheckout(body: Isi, c: KonteksTulis): Promise<Tolak | { diajukanKeIt: boolean }> {
    const { salesCode, custCode, principle, date } = body, photoUrl = String(body.photoUrl ?? "");
    if (adalahFotoLuring(photoUrl)) return FOTO_BELUM;
    // Owner 14 Nov 2026: GPS dan radius titik toko juga saat check-out (jarak + lama di toko = analisa kunjungan di Supervisor Review).
    const gps = c.lokasiBebas ? null : periksaGps(body, "check-out");
    if (gps && "galat" in gps) return gps;
    const lokasi = gps ? await periksaLokasiKunjungan(custCode, gps.titik, body.alasanLuarRadius || (c.susulan ? ALASAN_SUSULAN : undefined), "checkout", c.petugas.id) : {};
    if ("galat" in lokasi) return lokasi;
    const galat = await saveCheckout({ salesCode, custCode, principle, date, photoUrl, lat: gps?.titik.lat ?? null, lng: gps?.titik.lng ?? null,
        accuracy: gps?.titik.accuracy ?? null, ajuan: lokasi.ajuan, luring: luringDari(body) });
    return galat ?? { diajukanKeIt: Boolean(lokasi.ajuan) };
}

export async function tulisStatus(body: Isi, c: KonteksTulis, aktor: { id: string; nama: string | null } = c.petugas): Promise<HasilTulisKunjungan> {
    const { salesCode, custCode, principle, date } = body, status = String(body.status ?? "");
    const noo = await galatOrderNoo(custCode, status);
    if (noo) return { galat: noo };
    // Tagihan nota belum lunas (owner 16 Nov 2026): tidak dikirim = tidak diubah; null = dikosongkan; selain itu harus sah.
    const tagih = periksaTagihan(body.tagihan);
    if ("error" in tagih) return tolak(400, "TAGIHAN_TIDAK_VALID", tagih.error);

    // Q1113–Q1114: pengalihan rute bukan pengalihan nota. Uang hanya dicatat pemegang nota; serah terima nota lewat Incaso.
    // Termasuk null (mengosongkan): hasil tagih yang sudah dicatat pemegang nota tidak boleh hilang.
    if (tagih.tagihan !== undefined && c.menggantikan) {
        return tolak(409, "NOTA_BELUM_DIALIHKAN", "Pengganti sementara tidak mencatat hasil tagih. Nota tetap dipegang Sales asal sampai Incaso mencatat serah terima.");
    }

    const mentah = body.noOrderReasonCode;
    const reasonCode = typeof mentah === "string" && mentah.trim() ? mentah.trim() : null;
    const existing = (await getAoForDate(salesCode, principle, date)).find((r) => r.custCode === custCode);
    // Tagih per nota (owner 11 Des 2026): nota yang dibayar harus nota belum lunas toko ini menurut server (Accurate langsung, cadangan cache).
    let sisaDicek: string | undefined; // jejak audit: accurate = dicek langsung, sinkron = Accurate tidak terbaca saat itu
    if (tagih.tagihan?.status === "tertagih") {
        const dibayar = tagih.tagihan.nota;
        let milik: NotaToko | null, dasar: NotaToko["nota"], sisa: Map<number, number>;
        try {
            milik = await bacaNotaToko(custCode, principle, c.hariIni, { baca: "accurate" });
            dasar = milik?.nota ?? [];
            sisa = new Map(dasar.map((n) => [n.id, n.sisa]));
            // Susulan (Q978): uang ini diterima pada hari kunjungan. Sisa hari itu menjadi patokan, sehingga pelunasan yang sudah diposting sejak
            // hari itu mengurangi uang yang menunggu posting (menungguPosting), bukan dihitung dua kali.
            if (milik && c.susulan) ({ nota: dasar, sisa } = await notaSaatKunjungan(milik, { custCode, principle, date, fakturId: dibayar.map((n) => n.fakturId), hariIni: c.hariIni }));
        } catch {
            return tolak(503, "NOTA_TIDAK_TERBACA", "Nota toko tidak terbaca dari Accurate maupun data sinkron. Coba lagi sebentar.");
        }
        sisaDicek = milik?.sumber;
        const tersimpan = existing?.tagihNota ?? [];
        // P0.4 (Q1089): batas = dasar tagih (sisa Accurate − uang kunjungan lain, hari apa pun, yang belum diposting), bukan hanya hari ini.
        const menunggu = milik ? await menungguPostingFaktur(sisa, c.hariIni, { salesCode, custCode, principle, date }) : new Map<number, number>();
        const salah = milik ? cocokNotaToko(dibayar, dasar, tersimpan, menunggu) : "Toko ini tidak punya pelanggan di cabang principal ini.";
        if (salah) return tolak(409, "NOTA_TIDAK_COCOK", salah);
        for (const x of dibayar) {
            const lama = tersimpan.find((n) => n.fakturId === x.fakturId);
            const server = dasar.find((n) => n.id === x.fakturId);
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
                return tolak(400, "FOTO_TIDAK_ADA", "Foto bukti bayar tidak ditemukan di server. Ambil ulang foto.");
            }
        }
    }
    // Cek outlet NKA (Q1154; owner 22 Des 2026): bukan "tidak order" — tanpa alasan R01–R15, dengan hasil pemeriksaan outlet.
    let cekOutlet: CekOutlet[] | null = null;
    if (body.cekOutlet != null) {
        const k = periksaCekOutlet(body.cekOutlet);
        if ("error" in k || status !== "not_order") return tolak(400, "CEK_OUTLET_TIDAK_VALID", "error" in k ? k.error : "Cek outlet tidak disimpan sebagai ORDER.");
        cekOutlet = k.baris;
    }
    // Kondisi toko (Q1048): tidak dikirim = tidak diubah.
    const kondisiKode = typeof body.kondisiToko === "string" ? body.kondisiToko : null;
    if (kondisiKode && !KODE_KONDISI.includes(kondisiKode)) return tolak(400, "KONDISI_TIDAK_VALID", "Kondisi toko tidak dikenal.");
    const reasonError = cekOutlet ? null : validateNoOrderReason(status, reasonCode, (await getReasons()).map((r) => r.reasonCode), existing);
    if (reasonError) return tolak(400, "ALASAN_TIDAK_VALID", reasonError);
    // FK-MSM3: hanya toko di rute tanggal itu (JKS atau luar rute belum batal) → selain itu 409 berkode, tanpa baris AO yatim.
    const hasil = await upsertAoControl({
        salesCode, custCode, principle, date, status: status as AoStatus,
        isVisited: body.isVisited as boolean | undefined, noOrderReasonCode: cekOutlet ? null : reasonCode, noOrderNote: body.noOrderNote as string | null | undefined,
        // Sales tipe principal (owner 13 Nov 2026): nomor order di sistem principal (teks bebas ≤ 60); tidak dikirim = tidak diubah.
        nomorOrderPrincipal: typeof body.nomorOrderPrincipal === "string" ? body.nomorOrderPrincipal.slice(0, 60) : body.nomorOrderPrincipal === null ? null : undefined,
        createdBy: c.petugas.id, penulis: { pemilik: c.pemilik, hariIni: c.hariIni },
        tagihan: tagih.tagihan, cekOutlet,
        kondisi: body.kondisiToko === undefined ? undefined
            : kondisiKode ? { kode: kondisiKode, catatan: String(body.kondisiCatatan ?? "").trim().slice(0, 300) || null } : null,
    });
    if ("galat" in hasil) return hasil;
    await writeKontrolAudit("ao", hasil.id, c.susulan ? "upsert_susulan" : "upsert", aktor.id, aktor.nama, sisaDicek ? { ...body, sisaDicek } : body);
    return hasil;
}
