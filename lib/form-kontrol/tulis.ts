/*
 * Tujuan: Isi tulis kunjungan (check-in, item super, hasil + tagih, check-out) yang dipakai DUA pintu: kiriman langsung dari ponsel dan pengesahan kunjungan susulan
 *   oleh SPV (owner 23 Des 2026; Q975). Satu isi = satu aturan; yang berbeda hanya siapa yang berhak dan dasar sisa notanya.
 * Caller: app/api/form-kontrol/{checkin,tawaran,ao-control,checkout}/route.ts, ./susulan-db.ts. Pemanggil SUDAH memeriksa izin, cakupan sales, dan tanggal.
 * Dependensi: ./db, ./gps, ./item-super(-db), ./kredit-toko, ./lokasi-db, ./luring, ./nota, ./nota-db, ./noo, ./saran-stok, ./uploads, ./wajah-db.
 * Main Functions: tulisCheckin, tulisItemSuper, tulisStatus, tulisCheckout.
 * Side Effects: ao_control_daily, pengajuan_lokasi, tawaran_item_super, cek_outlet_kunjungan, kontrol_audit_log, wajah; tulisStatus membaca nota dari Accurate. Tidak menulis Accurate.
 */
import { access } from "node:fs/promises";
import path from "node:path";
import type { GalatOrder } from "@/lib/order-cabang";
import { getAoForDate, getReasons, saveCheckin, saveCheckout, simpanTawaran, upsertAoControl, writeKontrolAudit, type HasilTulisKunjungan } from "./db";
import { TAGIHAN_OD_CODE, TOKO_TUTUP_CODE, validateNoOrderReason } from "./constants";
import { periksaGps } from "./gps";
import { STOK_TANPA_TAWAR, alasanTagihanBaru, periksaTawaran } from "./item-super";
import { muatSaranKunjungan } from "./item-super-db";
import { tolakAlasanTagihan } from "./kredit-toko";
import { periksaLokasiKunjungan } from "./lokasi-db";
import { adalahFotoLuring, jamSusulan, waktuLuring } from "./luring";
import { cocokNotaToko, notaDariBaris, patokanSisaAwal, periksaTagihan, type Nota } from "./nota";
import { bacaFakturBayar, bacaNotaToko, menungguPostingFaktur } from "./nota-db";
import { galatOrderNoo } from "./noo";
import { isKodeNoo } from "./noo-aturan";
import { alasanAjuanSah } from "./radius";
import { KODE_KONDISI, periksaCekOutlet, type CekOutlet } from "./saran-stok";
import { bagianDiposting, type PilihanPelunasan } from "./susulan";
import type { AoStatus } from "./types";
import { STOK_TANPA_TELEPON } from "./telepon";
import { teleponToko } from "./telepon-db";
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
    /** Akun Sales: check-in ditolak selama kunjungan lainnya belum check-out (owner 28 Des 2026). */
    satuPerSatu?: boolean;
    /**
     * Kunjungan susulan yang disahkan SPV. `diterima` = jam kiriman tiba di server (dipakai bila jam ponsel tidak terbaca). `pelunasan` = pilihan SPV:
     * pelunasan mana di Accurate yang berasal dari uang ini. `hanyaTagih` = hasil kunjungan sudah ada di server, yang ditulis hanya uangnya.
     */
    susulan?: { diterima: Date; pelunasan: PilihanPelunasan | null; hanyaTagih?: boolean };
    /** Pencocokan selfie dengan wajah acuan; tanpa ini = tidak dinilai. */
    wajah?: { acuanSales: string; cookie: string | null };
};
type Isi = Record<string, unknown> & { salesCode: string; custCode: string; principle: string; date: string; lat?: unknown; lng?: unknown; accuracy?: unknown };
type Tolak = { galat: GalatOrder };
const tolak = (status: number, kode: string, error: string): Tolak => ({ galat: { status, kode, error } });
const FOTO_BELUM = tolak(400, "FOTO_BELUM_TERUNGGAH", "Foto belum terunggah. Kirim ulang saat ada sinyal.");
const ALASAN_SUSULAN = "Kunjungan susulan tanpa sinyal, disahkan SPV";
/** Mode luring (owner 12 Des 2026): waktuPerangkat = kiriman tertunda; jam ponsel yang sah dipakai, jam tiba dicatat. */
const luringDari = (b: Isi, c: KonteksTulis): { waktu: Date | null; tiba?: Date } | undefined => c.susulan ? { waktu: jamSusulan(b.waktuPerangkat, b.date, c.susulan.diterima) ?? c.susulan.diterima, tiba: c.susulan.diterima }
    : typeof b.waktuPerangkat === "string" ? { waktu: waktuLuring(b.waktuPerangkat, b.date, new Date()) } : undefined;
/** GPS + radius satu tahap. Susulan tidak pernah tertahan di sini (SPV sudah melihatnya): tanpa titik = tercatat tanpa lokasi, alasan kurang dilengkapi. */
async function periksaTempat(b: Isi, c: KonteksTulis, tahap: "checkin" | "checkout") {
    const gps = c.lokasiBebas ? null : periksaGps(b, tahap === "checkin" ? "check-in" : "check-out");
    if (gps && "galat" in gps) return c.susulan ? { titik: null, ajuan: undefined } : gps;
    const alasan = !c.susulan || alasanAjuanSah(b.alasanLuarRadius) ? b.alasanLuarRadius : [String(b.alasanLuarRadius ?? "").trim().slice(0, 100), ALASAN_SUSULAN].filter(Boolean).join(". ");
    const lokasi = gps ? await periksaLokasiKunjungan(b.custCode, gps.titik, alasan, tahap, c.petugas.id) : {};
    return "galat" in lokasi ? lokasi : { titik: gps?.titik ?? null, ajuan: lokasi.ajuan };
}

export async function tulisCheckin(body: Isi, c: KonteksTulis): Promise<Tolak | { id: string; diajukanKeIt: boolean; wajah: Awaited<ReturnType<typeof periksaWajahCheckin>> | null }> {
    const { salesCode, custCode, principle, date } = body, photoUrl = String(body.photoUrl ?? "");
    if (adalahFotoLuring(photoUrl)) return FOTO_BELUM;
    // Owner 14 Nov 2026: GPS wajib saat check-in (titik salesman = bahan analisa kunjungan + briefing); tanpa titik = 400 berkode.
    // Owner 12 Des 2026: izin Admin lokasi_bebas = GPS tidak wajib, radius tidak diperiksa, koordinat tidak disimpan (lib/form-kontrol/gps.ts).
    // Owner 14 Nov 2026: radius titik toko (fix 100 m / validasi 150 m); di luar radius = 409 DI_LUAR_RADIUS, atau ajuan ke IT bila beralasan.
    const tempat = await periksaTempat(body, c, "checkin");
    if ("galat" in tempat) return tempat;
    const luring = luringDari(body, c);
    // Kiriman tertunda dari ponsel sudah terjadi, jadi urutannya tidak diperiksa lagi. `menungguKirim` = check-out yang masih di ponsel saat kiriman ini dibuat.
    const satuPerSatu = c.satuPerSatu && !luring ? { menungguKirim: Array.isArray(body.menungguKirim) ? body.menungguKirim.slice(0, 50).map(String) : [] } : undefined;
    // FK-MSM3: toko di luar rute tanggal itu (mis. kunjungan luar rute yang sudah dibatalkan) → 409 berkode, tanpa baris AO.
    const hasil = await saveCheckin({ salesCode, custCode, principle, date, photoUrl, createdBy: c.petugas.id, petugas: c.petugas, penulis: { pemilik: c.pemilik, hariIni: c.hariIni },
        lat: tempat.titik?.lat ?? null, lng: tempat.titik?.lng ?? null, accuracy: tempat.titik?.accuracy ?? null, ajuan: tempat.ajuan, luring, satuPerSatu, lokasiBebas: c.lokasiBebas });
    if ("galat" in hasil) return hasil;
    // Owner 16 Nov 2026: selfie check-in dicocokkan dengan wajah acuan salesman SESUDAH check-in tersimpan; hasil apa pun (beda, tanpa
    // wajah, layanan mati) tidak membatalkan check-in — hanya ditandai untuk SPV. Tidak pernah melempar.
    const wajah = c.wajah && photoUrl ? await periksaWajahCheckin({ acuanSales: c.wajah.acuanSales, salesCode, custCode, principle, date, photoUrl, cookie: c.wajah.cookie }) : null;
    return { id: hasil.id, diajukanKeIt: Boolean(tempat.ajuan), wajah };
}

export async function tulisCheckout(body: Isi, c: KonteksTulis): Promise<Tolak | { diajukanKeIt: boolean }> {
    const { salesCode, custCode, principle, date } = body, photoUrl = String(body.photoUrl ?? "");
    if (adalahFotoLuring(photoUrl)) return FOTO_BELUM;
    // Owner 14 Nov 2026: GPS dan radius titik toko juga saat check-out (jarak + lama di toko = analisa kunjungan di Supervisor Review).
    const tempat = await periksaTempat(body, c, "checkout");
    if ("galat" in tempat) return tempat;
    const galat = await saveCheckout({ salesCode, custCode, principle, date, photoUrl, lat: tempat.titik?.lat ?? null, lng: tempat.titik?.lng ?? null,
        accuracy: tempat.titik?.accuracy ?? null, ajuan: tempat.ajuan, luring: luringDari(body, c) });
    return galat ?? { diajukanKeIt: Boolean(tempat.ajuan) };
}

/**
 * Langkah Item super (owner 28 Des 2026): jawaban tiap saran disimpan SEBELUM hasil kunjungan, jadi penolakan tercatat juga saat toko akhirnya tidak order.
 * Kiriman tertunda dan susulan: barang yang bukan lagi saran dilewati, supaya hasil dan check-out sesudahnya tidak tertahan.
 */
export async function tulisItemSuper(body: Isi, c: KonteksTulis): Promise<Tolak | { id: string; dilewati: string[] }> {
    const { salesCode, custCode, principle, date } = body, terlambat = Boolean(c.susulan) || body.tertunda === true;
    const saran = await muatSaranKunjungan({ salesCode, custCode, principle, tanggal: date });
    const cek = periksaTawaran(body.itemSuper ?? null, saran, terlambat);
    if ("error" in cek) return tolak(400, "ITEM_SUPER_BELUM_LENGKAP", cek.error);
    // Owner 26 Des 2026: tagihan bukan alasan selama Accurate masih menerima order toko itu.
    const tagihan = !terlambat && alasanTagihanBaru(cek.baris, saran.tersimpan) ? await tolakAlasanTagihan(custCode, principle) : null;
    if (tagihan) return { galat: tagihan };
    const nama = new Map([...saran.wajib, ...saran.lain].map((x) => [x.kodeBarang, x.namaBarang]));
    const hasil = await simpanTawaran({ salesCode, custCode, principle, date, penulis: { pemilik: c.pemilik, hariIni: c.hariIni }, dibuatOleh: c.petugas.id,
        tawaran: cek.baris.map((b) => ({ ...b, namaBarang: nama.get(b.kodeBarang) ?? b.kodeBarang })) });
    return "galat" in hasil ? hasil : { id: hasil.id, dilewati: cek.dilewati };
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
        const tersimpan = existing?.tagihNota ?? [];
        let dasar: Nota[], adaPelanggan = true;
        /** Susulan (Q978): bagian uang ini yang sudah diposting menurut SPV; sisa sekarang + bagian itu = dasar tagih kunjungan ini. */
        let diposting = new Map<number, number>();
        try {
            if (c.susulan) {
                const faktur = await bacaFakturBayar({ custCode, principle, sejak: date, fakturId: dibayar.map((n) => n.fakturId) });
                const bagian = bagianDiposting(faktur.map((f) => ({ fakturId: f.id, nomor: f.nomor, sisa: f.sisa, pelunasan: f.pelunasan, nominal: dibayar.find((n) => n.fakturId === f.id)?.nominal ?? 0 })), c.susulan.pelunasan);
                if (!bagian) return tolak(409, "PELUNASAN_BERUBAH", "Pelunasan nota ini di Accurate berbeda dari yang tampil. Buka lagi kunjungan ini, lalu pilih pelunasan yang berasal dari uang ini.");
                diposting = bagian;
                dasar = notaDariBaris(faktur.map((f) => ({ ...f.baris, primeOwing: f.sisa + (bagian.get(f.id) ?? 0) })), c.hariIni);
                const lunas = faktur.find((f) => !dasar.some((n) => n.id === f.id));
                if (lunas) return tolak(409, "NOTA_SUDAH_LUNAS", `Nota ${lunas.nomor} sudah lunas di Accurate, tetapi tidak ada pelunasan yang dipilih sebagai uang ini. Pilih pelunasannya, atau tekan Setujui tanpa uang.`);
                sisaDicek = "accurate";
            } else {
                const milik = await bacaNotaToko(custCode, principle, c.hariIni, { baca: "accurate" });
                adaPelanggan = milik !== null;
                dasar = milik?.nota ?? [];
                sisaDicek = milik?.sumber;
            }
        } catch {
            return tolak(503, "NOTA_TIDAK_TERBACA", c.susulan ? "Nota tidak terbaca dari Accurate. Coba lagi sebentar, atau tekan Setujui tanpa uang."
                : "Nota toko tidak terbaca dari Accurate maupun data sinkron. Coba lagi sebentar.");
        }
        // P0.4 (Q1089): batas = dasar tagih (sisa Accurate − uang kunjungan lain, hari apa pun, yang belum diposting), bukan hanya hari ini.
        const menunggu = await menungguPostingFaktur(new Map(dasar.map((n) => [n.id, n.sisa])), c.hariIni, { salesCode, custCode, principle, date });
        const salah = adaPelanggan ? cocokNotaToko(dibayar, dasar, tersimpan, menunggu) : "Toko ini tidak punya pelanggan di cabang principal ini.";
        if (salah) return tolak(409, "NOTA_TIDAK_COCOK", salah);
        for (const x of dibayar) {
            const lama = tersimpan.find((n) => n.fakturId === x.fakturId);
            const server = dasar.find((n) => n.id === x.fakturId), sudah = diposting.get(x.fakturId) ?? 0;
            // Nomor nota disimpan dari bacaan server (Accurate/cache) atau yang sudah tersimpan, bukan teks kiriman layar.
            x.nomor = server?.nomor ?? lama?.nomor ?? x.nomor;
            // P0.4: sisa Accurate saat tagih PERTAMA dicatat; simpan ulang kunjungan yang sama tidak menggeser patokan (patokanSisaAwal).
            // Susulan: patokan = sisa yang benar-benar terbaca saat disahkan, dengan bagian yang sudah diposting dicatat terpisah.
            const awal = c.susulan && server ? Math.round((server.sisa - sudah) * 100) / 100 : patokanSisaAwal(lama, server?.sisa);
            if (awal !== undefined) x.sisaAwal = awal;
            const lunas = c.susulan ? sudah : Math.min(lama?.diposting ?? 0, x.nominal);
            if (lunas > 0) x.diposting = lunas;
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
        if ("error" in k || status !== "not_order") return tolak(400, "CEK_OUTLET_TIDAK_VALID", "error" in k ? k.error : "Cek outlet tidak disimpan sebagai Order.");
        cekOutlet = k.baris;
    }
    // Kondisi toko (Q1048): tidak dikirim = tidak diubah.
    const kondisiKode = typeof body.kondisiToko === "string" ? body.kondisiToko : null;
    if (kondisiKode && !KODE_KONDISI.includes(kondisiKode)) return tolak(400, "KONDISI_TIDAK_VALID", "Kondisi toko tidak dikenal.");
    const reasonError = cekOutlet || c.susulan?.hanyaTagih ? null : validateNoOrderReason(status, reasonCode, (await getReasons()).map((r) => r.reasonCode), existing);
    if (reasonError) return tolak(400, "ALASAN_TIDAK_VALID", reasonError);
    // Owner 26 Des 2026: tagihan OD bukan alasan selama Accurate masih menerima order toko itu. `tertunda` = dari antrean ponsel: dipilih saat kreditnya belum tentu terbaca, dan menolaknya menahan check-out sesudahnya, jadi tetap diterima dan tercatat di audit.
    if (!cekOutlet && !c.susulan && status === "not_order" && reasonCode === TAGIHAN_OD_CODE && existing?.noOrderReasonCode !== TAGIHAN_OD_CODE && body.tertunda !== true) {
        const galat = await tolakAlasanTagihan(custCode, principle);
        if (galat) return { galat };
    }
    // Owner 29 Des 2026: kunjungan pertama ke toko memastikan nomor teleponnya. Syaratnya sama dengan item super di bawah; nomor yang gagal dibaca tidak menahan kunjungan.
    if (body.kunjungan === true && body.tertunda !== true && !c.susulan && reasonCode !== TOKO_TUTUP_CODE && !isKodeNoo(custCode) && !STOK_TANPA_TELEPON.includes(existing?.stokLewat ?? "")
        && (await teleponToko({ salesCode, custCode, principle, date }).catch(() => null))?.sudah === false) {
        return tolak(409, "TELEPON_BELUM_DIJAWAB", "Nomor telepon toko ini belum dipastikan. Muat ulang halaman, isi nomornya, lalu simpan hasil kunjungan.");
    }
    // Owner 28 Des 2026: item super dijawab sebelum hasil kunjungan. `kunjungan` = dikirim layar kunjungan; koreksi Admin/SPV, kiriman tertunda, dan susulan tidak ditahan.
    if (body.kunjungan === true && body.tertunda !== true && !c.susulan && !cekOutlet && reasonCode !== TOKO_TUTUP_CODE && !isKodeNoo(custCode) && !STOK_TANPA_TAWAR.includes(existing?.stokLewat ?? "")) {
        const s = await muatSaranKunjungan({ salesCode, custCode, principle, tanggal: date });
        // Riwayat beli yang tidak terbaca membuat semua item tampak wajib: jangan menahan hasil kunjungan karena itu.
        if (s.riwayatTerbaca && s.wajib.some((w) => !s.tersimpan.some((x) => x.kodeBarang === w.kodeBarang))) return tolak(409, "ITEM_SUPER_BELUM_LENGKAP", "Ada item super yang belum dijawab. Jawab dulu, lalu simpan hasil kunjungan.");
        if (status === "not_order" && s.tersimpan.some((x) => x.dipesan === true)) return tolak(409, "ITEM_SUPER_DIPESAN", "Ada item super yang dipesan, jadi hasil kunjungan ini Order. Ubah jawaban item super bila toko batal memesan.");
    }
    // FK-MSM3: hanya toko di rute tanggal itu (JKS atau luar rute belum batal) → selain itu 409 berkode, tanpa baris AO yatim.
    const hasil = await upsertAoControl({
        salesCode, custCode, principle, date, status: status as AoStatus,
        isVisited: body.isVisited as boolean | undefined, noOrderReasonCode: cekOutlet ? null : reasonCode, noOrderNote: body.noOrderNote as string | null | undefined,
        // Sales tipe principal (owner 13 Nov 2026): nomor order di sistem principal (teks bebas ≤ 60); tidak dikirim = tidak diubah.
        nomorOrderPrincipal: typeof body.nomorOrderPrincipal === "string" ? body.nomorOrderPrincipal.slice(0, 60) : body.nomorOrderPrincipal === null ? null : undefined,
        createdBy: c.petugas.id, penulis: { pemilik: c.pemilik, hariIni: c.hariIni },
        dariKunjungan: body.kunjungan === true, tagihan: tagih.tagihan, cekOutlet, hanyaTagih: c.susulan?.hanyaTagih,
        kondisi: body.kondisiToko === undefined ? undefined
            : kondisiKode ? { kode: kondisiKode, catatan: String(body.kondisiCatatan ?? "").trim().slice(0, 300) || null } : null,
    });
    if ("galat" in hasil) return hasil;
    await writeKontrolAudit("ao", hasil.id, c.susulan ? "upsert_susulan" : "upsert", aktor.id, aktor.nama, sisaDicek ? { ...body, sisaDicek } : body);
    return hasil;
}
