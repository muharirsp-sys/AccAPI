/*
 * Tujuan: NOO — toko baru dari kunjungan salesman (owner 13 Okt 2026; brief scratch/fiori-redesign/briefs/NOO-brief-toko-baru.md). Salesman
 *   mengajukan toko yang BELUM ada di Accurate (toko + pemilik + KTP + foto + GPS) → kunjungan hari ini bertanda NOO (baris kunjungan_luar_rute
 *   biasa, cust_code = kode NOO). Owner 29 Des 2026: toko yang tampak sama ditunjukkan dulu ke Sales → SPV tim / SM di atasnya memeriksa (KTP wajib dibuka) →
 *   Tax memeriksa KTP → Admin mendaftarkan ke Accurate (lib/toko-baru/daftar) atau menghubungkan pelanggan yang didaftarkan manual → terdaftar.
 *   Tiap tahap bisa menolak dengan alasan. Berkas ini sendiri tidak menulis ke Accurate.
 * Caller: app/api/form-kontrol/noo/** (route), ./tulis.ts (galatOrderNoo).
 * Dependensi: db (noo_toko, kunjungan_luar_rute, customer, sales_profile, kontrol_audit_log), ./scope (canAccessSales), ./db (computeGpsFlag),
 *   ./uploads (NOO_DIR, olahFoto, labelWaktu), ./noo-aturan, lib/order-cabang (GalatOrder, polaLike), lib/toko-baru/{cek,daftar}.
 * Main Functions: hakNoo, bolehTolakSpv, bolehBacaNoo, tampilanNoo, buatNoo, daftarNoo, ambilNoo, putuskanNoo, putuskanPajak, tolakAdmin, tautkanNoo, kunjungiNoo, lihatKtp,
 *   bacaFotoToko, saranPelanggan, galatOrderNoo.
 * Side Effects: INSERT/UPDATE noo_toko, INSERT kunjungan_luar_rute, INSERT kontrol_audit_log (entity `noo`; `lihat_ktp` tiap KTP dibuka);
 *   tulis/baca/unlink berkas di NOO_DIR (data/private/noo). Tidak pernah DELETE baris.
 *
 * DATA PRIBADI (wajib, brief §Data pribadi): NIK + foto KTP tidak pernah ditulis ke log, pesan galat, payload audit, atau respons daftar/rincian
 * (rincian = NIK tersamar). NIK lengkap + foto KTP HANYA lewat lihatKtp (izin hakNoo().ktp; tercatat audit SEBELUM data dikembalikan).
 * Galat DB/berkas tidak dicatat ke console di modul ini (route menjawab 500 umum).
 */
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { db } from "@/lib/db";
import { customer, kontrolAuditLog, kunjunganLuarRute, nooToko, salesProfile } from "@/db/schema";
import { polaLike, type GalatOrder } from "@/lib/order-cabang";
import { canAccessSales, resolveScope, type UserScope } from "./scope";
import { computeGpsFlag } from "./db";
import { NOO_DIR, labelWaktu, olahFoto } from "./uploads";
import type { Accurate } from "@/lib/toko-baru/accurate";
import { cariAjuan, cariTokoSama, kodeDasar, pemakaiNik } from "@/lib/toko-baru/cek";
import { kirimanHidup, masukJadwal, tutupKiriman } from "@/lib/toko-baru/daftar";
import { BUTIR_SPV, BUTIR_TAX, LABEL_STATUS_NOO, butirLengkap, isKodeNoo, periksaNik, samarkanNik, type IsianNoo, type StatusNoo } from "./noo-aturan";

export type BarisNoo = typeof nooToko.$inferSelect;
type Hasil<T> = T | { galat: GalatOrder };
const galat = (status: number, kode: string, error: string, lain: Record<string, unknown> = {}): { galat: GalatOrder } =>
    ({ galat: { status, kode, error, ...lain } });

// ---------------------------------------------------------------- hak akses

/** Akses pemanggil: cakupan Form Kontrol (resolveScope), kunci izin, id akun sesi. */
export type AksesNoo = { scope: UserScope; perms: ReadonlySet<string>; userId: string };
const KUNCI = { manage: "form_kontrol.manage", setujui: "form_kontrol.noo_setujui", ktp: "form_kontrol.noo_ktp", tautkan: "form_kontrol.noo_tautkan", pajak: "form_kontrol.noo_pajak" } as const;

/** AksesNoo dari sesi + izin gerbang route (requirePermissionH). */
export async function aksesNoo(session: { user: { id: string; name?: string | null; role?: string | null } }, perms: ReadonlySet<string>): Promise<AksesNoo> {
    return { scope: await resolveScope(session), perms, userId: String(session.user.id) };
}

/**
 * Boleh MEMBACA NOO salesman ini (daftar, rincian tanpa NIK, foto toko): salesman = miliknya; SPV/SM = timnya (resolveScope); peran
 * berakses global (admin/manager/admin_sales) HANYA dengan form_kontrol.manage / noo_setujui / noo_ktp / noo_tautkan — form_kontrol.view saja
 * tidak cukup. Owner 13 Okt malam: Manager (preset: view/submit/manage) boleh MELIHAT daftar/rincian, tanpa KTP dan tanpa menautkan.
 * Tax (noo_pajak) tidak punya tim Sales: membaca semua yang sudah lolos SPV.
 */
export function bolehBacaNoo(a: AksesNoo, r: Pick<BarisNoo, "salesCode" | "status" | "ditolakTahap">): boolean {
    if (a.perms.has(KUNCI.pajak) && lolosSpv(r)) return true;
    return a.scope.allowedSalesCodes === null ? pembacaSemua(a) : canAccessSales(a.scope, r.salesCode);
}
const lolosSpv = (r: Pick<BarisNoo, "status" | "ditolakTahap">) => r.status !== "menunggu_spv" && r.ditolakTahap !== "spv";
const pembacaSemua = (a: AksesNoo) => Object.values(KUNCI).some((k) => k !== KUNCI.pajak && a.perms.has(k));
/** Boleh membuka daftar toko baru? `salesCode` kosong = semua yang boleh dilihatnya. */
export const bolehDaftarNoo = (a: AksesNoo, salesCode: string) => a.perms.has(KUNCI.pajak) || (a.scope.allowedSalesCodes === null ? pembacaSemua(a) : !salesCode || canAccessSales(a.scope, salesCode));

/**
 * Hak atas SATU NOO (owner 13 Okt P2 + keputusan 13 Okt malam):
 *   putuskan = noo_setujui + dapat membaca + akun SPV tim atau SM atas SPV bawahannya + bukan pembuatnya + menunggu. Admin tidak menggantikan SPV (owner 29 Des 2026: "pastikan spv harus periksa");
 *   pajak    = form_kontrol.noo_pajak (grup Tax) + bukan akun salesman + bukan pembuatnya + menunggu_tax;
 *   ktp      = noo_ktp (grup Admin) · grup Tax sesudah lolos SPV · SPV/SM pemegang noo_setujui untuk timnya (SM = pengganti, atas SPV bawahannya) · salesman pembuat SELAMA
 *              menunggu_spv. Admin Sales dan Manager TIDAK;
 *   tautkan  = form_kontrol.noo_tautkan (HANYA grup Admin — bukan form_kontrol.manage yang juga dipegang Manager/Admin Sales) + bukan akun
 *              salesman + status disetujui; juga untuk mendaftarkan ke Accurate dan menolak di tahap Admin;
 *   kunjungi = salesman pemiliknya, selama belum ditolak dan belum terdaftar (sesudah terdaftar: kunjungan luar rute biasa berkode pelanggan Accurate).
 */
export function hakNoo(a: AksesNoo, r: Pick<BarisNoo, "salesCode" | "dibuatOleh" | "status" | "ditolakTahap">) {
    const baca = bolehBacaNoo(a, r);
    const bukanSalesman = !a.scope.salesCode, atasan = a.scope.role === "spv" || a.scope.role === "sm";
    return {
        baca,
        putuskan: baca && atasan && a.perms.has(KUNCI.setujui) && r.dibuatOleh !== a.userId && r.status === "menunggu_spv",
        pajak: baca && bukanSalesman && a.perms.has(KUNCI.pajak) && r.dibuatOleh !== a.userId && r.status === "menunggu_tax",
        ktp: baca && (a.perms.has(KUNCI.ktp) || (a.perms.has(KUNCI.pajak) && lolosSpv(r)) || (atasan && a.perms.has(KUNCI.setujui))
            || (r.dibuatOleh === a.userId && r.status === "menunggu_spv")),
        tautkan: baca && bukanSalesman && a.perms.has(KUNCI.tautkan) && r.status === "disetujui",
        kunjungi: Boolean(a.scope.salesCode) && a.scope.salesCode === r.salesCode && r.status !== "ditolak" && r.status !== "terdaftar",
    };
}

/** Menolak di tahap SPV: SPV/SM, juga Admin, supaya pengajuan Sales yang belum punya SPV aktif tidak tertahan selamanya. Menyetujui tetap hanya SPV/SM (hakNoo). */
export const bolehTolakSpv = (a: AksesNoo, r: Pick<BarisNoo, "salesCode" | "dibuatOleh" | "status" | "ditolakTahap">) =>
    bolehBacaNoo(a, r) && !a.scope.salesCode && a.perms.has(KUNCI.setujui) && r.dibuatOleh !== a.userId && r.status === "menunggu_spv";

// ---------------------------------------------------------------- tampilan (TANPA NIK)

/**
 * Peninjau A R3 (privasi lintas tim): NOO PEMBANDING duplikat (kode, nama toko, alamat, salesman) hanya terlihat oleh akun non-salesman yang
 * boleh membaca NOO ini (SPV/SM pemutus, Admin, Manager/Admin Sales) atau salesman PEMILIK NOO pembanding itu. Salesman lain hanya tahu
 * "NIK/HP sudah dipakai pengajuan lain" — 409 duplikat dan tanda duplikat tidak menjadi oracle NIK/HP → toko orang lain.
 */
export const lihatPembanding = (a: AksesNoo, salesCodePembanding: string | null | undefined) =>
    !a.scope.salesCode || (Boolean(salesCodePembanding) && a.scope.salesCode === salesCodePembanding);

export type BarisTampil = BarisNoo & { salesName?: string | null; duplikatSalesCode?: string | null };

/** Bentuk respons. Daftar = ringkas; rincian = + pemilik, HP, nama KTP, NIK TERSAMAR, GPS, foto toko (URL berotorisasi). Tidak pernah NIK/KTP. */
export function tampilanNoo(r: BarisTampil, a: AksesNoo, rinci = false) {
    const h = hakNoo(a, r);
    const ringkas = {
        id: r.id, kode: r.kode, salesCode: r.salesCode, salesName: r.salesName ?? null, principle: r.principle, branchId: r.branchId,
        branchName: r.branchName, tanggal: r.tanggal, namaToko: r.namaToko, alamat: r.alamat, status: r.status as StatusNoo, gpsFlag: r.gpsFlag,
        duplikat: r.duplikatDengan !== null, duplikatDengan: lihatPembanding(a, r.duplikatSalesCode) ? r.duplikatDengan : null,
        dibuatOlehNama: r.dibuatOlehNama, dibuatPada: r.dibuatPada,
        diputuskanOlehNama: r.diputuskanOlehNama, diputuskanPada: r.diputuskanPada, alasanTolak: r.alasanTolak,
        kota: r.kota, pajakOlehNama: r.pajakOlehNama, pajakPada: r.pajakPada, ditolakTahap: r.ditolakTahap, ditolakOlehNama: r.ditolakOlehNama, ditolakPada: r.ditolakPada,
        customerNo: r.customerNo, ditautkanOlehNama: r.ditautkanOlehNama, ditautkanPada: r.ditautkanPada,
        boleh: { putuskan: h.putuskan, tolak: bolehTolakSpv(a, r), pajak: h.pajak, ktp: h.ktp, tautkan: h.tautkan, kunjungi: h.kunjungi },
    };
    if (!rinci) return ringkas;
    return {
        ...ringkas, namaPemilik: r.namaPemilik, noHp: r.noHp, namaKtp: r.namaKtp, nikTersamar: samarkanNik(r.nik),
        lat: r.lat, lng: r.lng, akurasi: r.akurasi, alasanDuplikat: r.alasanDuplikat, duplikatDikonfirmasi: r.duplikatDikonfirmasi,
        mirip: r.mirip ?? [], alasanBeda: r.alasanBeda,
        fotoToko: `/api/form-kontrol/noo/${encodeURIComponent(r.id)}/foto-toko`,
    };
}

// ---------------------------------------------------------------- berkas privat

const POLA_BERKAS = /^[0-9a-f-]{36}\.jpg$/;
const jalurBerkas = (nama: string) => {
    if (!POLA_BERKAS.test(nama)) throw new Error("nama berkas NOO tidak sah");
    return path.join(NOO_DIR, nama);
};
/**
 * Satu berkas bernama acak; tulis gagal (ENOSPC/EACCES) → sisa setengah-tulis di-unlink lalu galat diteruskan (peninjau A R2).
 * `tulisFile` hanya untuk uji (writeFile yang gagal di tengah jalan, peninjau A R-A2).
 */
export async function tulisBerkas(isi: Buffer, tulisFile: typeof writeFile = writeFile): Promise<string> {
    const nama = `${randomUUID()}.jpg`;
    await mkdir(NOO_DIR, { recursive: true });
    try {
        await tulisFile(jalurBerkas(nama), isi, { flag: "wx" });
    } catch (e) {
        await unlink(jalurBerkas(nama)).catch(() => undefined);
        throw e;
    }
    return nama;
}
// Keputusan owner 14 Okt 2026: foto KTP (dan foto toko) DISIMPAN SELAMANYA — tidak ada penghapusan/retensi otomatis, juga sesudah NOO
// ditautkan/ditolak. buangBerkas HANYA membuang berkas pengajuan yang GAGAL dibuat (belum pernah punya baris noo_toko).
const buangBerkas = (nama: string[]) => Promise.all(nama.map((n) => unlink(jalurBerkas(n)).catch(() => undefined)));

// ---------------------------------------------------------------- buat

const ABJAD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford base32 (tanpa I/L/O/U); 256 % 32 = 0 → seragam.
// ponytail: kode acak 32^8 ≈ 1,1 triliun tanpa cek ulang; tabrakan → UNIQUE idx_noo_kode menolak transaksi (500, kirim ulang = kode baru).
export const buatKodeNoo = () => `NOO-${[...randomBytes(8)].map((b) => ABJAD[b % 32]).join("")}`;

type Cocok = ("NIK" | "No. HP")[];
export type Pembanding = { kode: string; namaToko: string; status: StatusNoo; salesCode: string; cocok: Cocok };

/** NOO lain yang BELUM ditolak (menunggu/disetujui/terdaftar) dengan NIK atau No. HP sama. Tanpa NIK/HP di hasil. */
async function cariPembanding(q: Pick<typeof db, "select">, nik: string, noHp: string): Promise<Pembanding[]> {
    const rows = await q.select({ kode: nooToko.kode, namaToko: nooToko.namaToko, status: nooToko.status, salesCode: nooToko.salesCode,
        samaNik: sql<boolean>`${nooToko.nik} = ${nik}`, samaHp: sql<boolean>`${nooToko.noHp} = ${noHp}` })
        .from(nooToko).where(and(ne(nooToko.status, "ditolak"), or(eq(nooToko.nik, nik), eq(nooToko.noHp, noHp))))
        .orderBy(asc(nooToko.dibuatPada), asc(nooToko.kode));
    return rows.map((r) => ({ kode: r.kode, namaToko: r.namaToko, status: r.status as StatusNoo, salesCode: r.salesCode,
        cocok: [...(r.samaNik ? ["NIK" as const] : []), ...(r.samaHp ? ["No. HP" as const] : [])] }));
}
/**
 * 409 NOO_DUPLIKAT untuk salesman `salesCode` (peninjau A R3): NOO pembanding MILIKNYA disebut (kode, toko, status); milik salesman lain hanya
 * "pengajuan lain" + isian yang sama (NIK/HP = ketikan salesman sendiri), tanpa kode/nama/alamat/salesman.
 */
function galatDuplikat(p: Pembanding[], salesCode: string, pelanggan: { kode: string; nama: string }[] = []) {
    const milik = p.filter((x) => x.salesCode === salesCode).map((x) => ({ kode: x.kode, namaToko: x.namaToko, status: x.status, cocok: x.cocok }));
    const lain = p.filter((x) => x.salesCode !== salesCode).map((x) => ({ cocok: x.cocok }));
    const bagian = [
        ...milik.map((x) => `${x.kode} ${x.namaToko} (${x.cocok.join(" & ")} sama)`),
        ...pelanggan.map((x) => `${x.nama} (${x.kode}, KTP sama)`),
        ...(lain.length ? [`${lain.length} pengajuan lain di luar milik Anda (${[...new Set(lain.flatMap((x) => x.cocok))].join(" & ")} sama)`] : []),
    ];
    return galat(409, "NOO_DUPLIKAT", `KTP atau nomor HP ini sudah dipakai toko lain: ${bagian.join("; ")}. `
        + "Bila pemiliknya memang sama, nyatakan itu beserta alasannya, lalu kirim lagi.", { pembanding: milik, lain, pelanggan });
}

/** Isian yang menentukan isi pengajuan — id sama dengan isian berbeda = pengajuan lain (peninjau B R6), bukan kirim ulang. */
const sidikIsian = (x: { salesCode: string; principle: string; namaToko: string; namaPemilik: string; alamat: string; kota: string | null; noHp: string; nik: string; namaKtp: string; alamatKtp: string | null }) =>
    JSON.stringify([x.salesCode, x.principle, x.namaToko, x.namaPemilik, x.alamat, x.kota, x.noHp, x.nik, x.namaKtp, x.alamatKtp]);

/**
 * Pengajuan NOO salesman (cakupan + cabang + principal + hari ini SUDAH diperiksa route). Urutan: id sama milik pembuat sama DENGAN isian sama =
 * baris lama (kirim ulang aman, 200), isian berbeda = 409 ID_BEDA_ISI (perubahan tidak terbuang diam-diam); NIK/HP sama dengan NOO belum ditolak → 409 NOO_DUPLIKAT kecuali `duplikat` (pengajuan ulang "pemilik sama" +
 * alasan → tanda duplikat, WAJIB dikonfirmasi pemutus); foto diolah (cap toko + pita KTP) lalu ditulis ke NOO_DIR; satu transaksi
 * (kunci advisory pembuatan NOO) cek ulang ganda → INSERT noo_toko + kunjungan_luar_rute hari ini + audit `noo/buat`. Gagal apa pun →
 * berkas yang baru ditulis di-unlink.
 * Owner 29 Des 2026: toko yang tampak sama (pelanggan semua divisi + pengajuan yang masih berjalan) → 409 TOKO_SAMA beserta tokonya, kecuali semuanya sudah
 * dinyatakan berbeda (`beda`); KTP dicari juga di pelanggan Accurate. Accurate tidak terbaca (`acc` null) tidak menahan Sales di lapangan: dicatat, Tax memeriksa lagi.
 */
export async function buatNoo(d: {
    id: string; salesCode: string; salesName: string | null; principle: string; tanggal: string; branchId: number; branchName: string | null;
    isian: IsianNoo; fotoToko: Buffer; fotoKtp: Buffer; duplikat: { alasan: string } | null; beda: { kode: string[]; alasan: string } | null; acc: Accurate | null; aktorId: string; aktorNama: string | null;
}, tulis: (isi: Buffer) => Promise<string> = tulisBerkas): Promise<Hasil<{ row: BarisNoo; baru: boolean }>> {
    const sidik = sidikIsian({ salesCode: d.salesCode, principle: d.principle, ...d.isian });
    const lama = (r: BarisNoo | undefined) => {
        if (!r) return null;
        if (r.dibuatOleh !== d.aktorId) return galat(409, "ID_TERPAKAI", "Pengajuan ini sudah dipakai akun lain; muat ulang formulir.");
        if (sidikIsian(r) !== sidik) {
            return galat(409, "ID_BEDA_ISI", `Pengajuan ini sudah tersimpan sebelumnya sebagai ${r.kode} ${r.namaToko} dengan isian berbeda; perubahan sesudahnya tidak dikirim. `
                + "Periksa di tab Toko Baru; bila memang toko lain, mulai pengajuan baru.", { kodeNoo: r.kode });
        }
        return { row: r, baru: false };
    };
    const awal = lama((await db.select().from(nooToko).where(eq(nooToko.id, d.id)).limit(1))[0]);
    if (awal) return awal;
    const cari = { nama: d.isian.namaToko, alamat: d.isian.alamat, lat: d.isian.lat, lng: d.isian.lng, hp: d.isian.noHp, branchId: d.branchId, salesCode: d.salesCode };
    const [sama, banding, ktp] = await Promise.all([cariTokoSama(cari, d.acc), cariPembanding(db, d.isian.nik, d.isian.noHp), pemakaiNik(d.isian.nik, d.acc)]);
    const mirip = [...sama.toko, ...sama.ajuan].map((x) => x.kode), belumDijawab = (kode: string[]) => kode.some((k) => !d.beda?.kode.includes(k));
    const TOKO_SAMA = "Toko ini tampak sama dengan toko yang sudah ada atau sudah diajukan. Pilih tokonya, atau nyatakan bahwa ini toko yang berbeda.";
    if (belumDijawab(mirip)) return galat(409, "TOKO_SAMA", TOKO_SAMA, { sama });
    const pelanggan = ktp.toko.filter((x) => !isKodeNoo(x.kode));
    if ((banding.length || pelanggan.length) && !d.duplikat) return galatDuplikat(banding, d.salesCode, pelanggan);

    const kode = buatKodeNoo();
    const waktu = `${labelWaktu()} WITA`;
    let fotoToko: Buffer, fotoKtp: Buffer;
    try {
        fotoToko = await olahFoto(d.fotoToko, [`${d.salesName || d.salesCode} | ${d.isian.namaToko}`, `${waktu} | ${d.isian.lat.toFixed(6)}, ${d.isian.lng.toFixed(6)}`]);
        fotoKtp = await olahFoto(d.fotoKtp, [`KHUSUS PENDAFTARAN PELANGGAN · ${kode}`, waktu]);
    } catch {
        return galat(400, "FOTO_TIDAK_SAH", "Foto toko atau foto KTP tidak terbaca sebagai gambar; ambil ulang fotonya.");
    }
    const berkas: string[] = [];
    let jadi = false;
    try {
        // Berurutan + dicatat SEGERA (peninjau A R2): tulis KTP gagal → foto toko yang sudah tertulis ikut dibuang di finally.
        for (const f of [fotoToko, fotoKtp]) berkas.push(await tulis(f));
        const hasil = await db.transaction(async (tx) => {
            // ponytail: satu kunci untuk SEMUA pembuatan NOO (volume kecil; pengajuan serentak berurutan). Plafon: antrean panjang bila
            //   ratusan pengajuan/detik — ganti dengan kunci per NIK + per HP.
            await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('noo_toko:buat'))`);
            const ulang = lama((await tx.select().from(nooToko).where(eq(nooToko.id, d.id)).limit(1))[0]);
            if (ulang) return ulang;
            const pembanding = await cariPembanding(tx, d.isian.nik, d.isian.noHp);
            if (pembanding.length && !d.duplikat) return galatDuplikat(pembanding, d.salesCode);
            // Sales lain yang mengirim toko sama sesaat sebelumnya sudah tersimpan sebelum kunci di atas dilepas.
            const ajuan = await cariAjuan(cari, tx);
            if (belumDijawab(ajuan.map((x) => x.kode))) return galat(409, "TOKO_SAMA", TOKO_SAMA, { sama: { toko: sama.toko, ajuan } });
            const dinyatakan = [...new Set([...pembanding, ...pelanggan].map((x) => x.kode))], pemilikSama = dinyatakan[0] ?? null, now = new Date();
            const [row] = await tx.insert(nooToko).values({
                id: d.id, kode, salesCode: d.salesCode, principle: d.principle, branchId: d.branchId, branchName: d.branchName, tanggal: d.tanggal,
                namaToko: d.isian.namaToko, namaPemilik: d.isian.namaPemilik, alamat: d.isian.alamat, noHp: d.isian.noHp, nik: d.isian.nik,
                namaKtp: d.isian.namaKtp, kota: d.isian.kota, alamatKtp: d.isian.alamatKtp, mirip: mirip.length ? mirip : null, alasanBeda: mirip.length ? d.beda!.alasan : null, fotoToko: berkas[0], fotoKtp: berkas[1], lat: d.isian.lat, lng: d.isian.lng, akurasi: d.isian.akurasi,
                gpsFlag: computeGpsFlag(d.isian.lat, d.isian.lng, d.isian.akurasi),
                duplikatDengan: pemilikSama, alasanDuplikat: pemilikSama ? d.duplikat!.alasan : null, pemilikSama: pemilikSama ? dinyatakan : null,
                dibuatOleh: d.aktorId, dibuatOlehNama: d.aktorNama, dibuatPada: now,
            }).returning();
            await tx.insert(kunjunganLuarRute).values({
                id: randomUUID(), salesCode: d.salesCode, principle: d.principle, tanggal: d.tanggal, custCode: kode, custName: d.isian.namaToko,
                alamat: d.isian.alamat, customerId: null, dibuatOleh: d.aktorId, dibuatOlehNama: d.aktorNama,
            });
            await tx.insert(kontrolAuditLog).values({ id: randomUUID(), entity: "noo", entityId: row.id, action: "buat", actorId: d.aktorId,
                actorName: d.aktorNama, createdAt: now, payload: { kode, salesCode: d.salesCode, principle: d.principle, branchId: d.branchId,
                    tanggal: d.tanggal, duplikatDengan: row.duplikatDengan, mirip, ktpDiperiksaAccurate: ktp.accurate } });
            return { row, baru: true };
        });
        jadi = "row" in hasil && hasil.baru;
        return hasil;
    } finally {
        if (!jadi) await buangBerkas(berkas);
    }
}

// ---------------------------------------------------------------- baca

const AKTIF: StatusNoo[] = ["menunggu_spv", "menunggu_tax", "disetujui"];
const SELESAI: StatusNoo[] = ["ditolak", "terdaftar"];
export const BATAS_SELESAI = 300;
const pembandingNoo = alias(nooToko, "noo_pembanding");
const kueriNoo = () => db.select({ n: nooToko, salesName: salesProfile.salesName, duplikatSalesCode: pembandingNoo.salesCode }).from(nooToko)
    .leftJoin(salesProfile, eq(salesProfile.salesCode, nooToko.salesCode))
    .leftJoin(pembandingNoo, eq(pembandingNoo.kode, nooToko.duplikatDengan));
const keBaris = (r: { n: BarisNoo; salesName: string | null; duplikatSalesCode: string | null }): BarisTampil =>
    ({ ...r.n, salesName: r.salesName, duplikatSalesCode: r.duplikatSalesCode });

/**
 * NOO dalam cakupan pemanggil (bolehBacaNoo sudah memutuskan global/tim); saring status/salesman opsional. Peninjau A T1: status AKTIF
 * (menunggu_spv, menunggu_tax, disetujui) SELALU lengkap tanpa batas — antrean SPV/Admin tidak pernah kehilangan pengajuan lama; yang SELESAI (ditolak,
 * terdaftar) hanya BATAS_SELESAI terbaru, `selesaiTerpotong` = ada yang tidak dimuat.
 */
export async function daftarNoo(a: AksesNoo, saring: { status?: StatusNoo[]; salesCode?: string }) {
    const kode = a.scope.allowedSalesCodes, tim = kode === null ? (pembacaSemua(a) ? sql`true` : undefined) : kode.length ? inArray(nooToko.salesCode, kode) : undefined;
    // Sama dengan bolehBacaNoo: tim sendiri, atau semua yang sudah lolos SPV untuk Tax.
    const pajak = a.perms.has(KUNCI.pajak) ? and(ne(nooToko.status, "menunggu_spv"), sql`${nooToko.ditolakTahap} IS DISTINCT FROM 'spv'`) : undefined;
    if (!tim && !pajak) return { rows: [] as BarisTampil[], selesaiTerpotong: false };
    const cakupan = [
        or(tim, pajak),
        saring.salesCode ? eq(nooToko.salesCode, saring.salesCode) : undefined,
    ];
    const pilih = (kelompok: StatusNoo[]) => (saring.status?.length ? kelompok.filter((s) => saring.status!.includes(s)) : kelompok);
    const [aktif, selesai] = [pilih(AKTIF), pilih(SELESAI)];
    const barisAktif = aktif.length
        ? await kueriNoo().where(and(...cakupan, inArray(nooToko.status, aktif))).orderBy(desc(nooToko.dibuatPada), asc(nooToko.kode)) : [];
    const barisSelesai = selesai.length
        ? await kueriNoo().where(and(...cakupan, inArray(nooToko.status, selesai))).orderBy(desc(nooToko.dibuatPada), asc(nooToko.kode)).limit(BATAS_SELESAI + 1)
        : [];
    return { rows: [...barisAktif, ...barisSelesai.slice(0, BATAS_SELESAI)].map(keBaris), selesaiTerpotong: barisSelesai.length > BATAS_SELESAI };
}

/** Satu NOO + nama salesman (+ salesman NOO pembanding), atau null. Pemanggil memeriksa hakNoo (luar cakupan = 404). */
export async function ambilNoo(id: string): Promise<BarisTampil | null> {
    const [r] = await kueriNoo().where(eq(nooToko.id, id)).limit(1);
    return r ? keBaris(r) : null;
}

/** Ringkasan NOO pembanding (pengajuan "pemilik sama") untuk pemutus — tanpa NIK/HP. Pembanding berupa kode toko = pelanggan Accurate. */
export async function ringkasPembanding(kode: string | null) {
    if (!kode) return null;
    if (!isKodeNoo(kode)) {
        const [c] = await db.select({ namaToko: customer.name, alamat: customer.alamat, customerNo: customer.customerNo }).from(customer).where(sql`upper(${customer.customerNo}) LIKE ${`${kode}-%`}`).limit(1);
        return { kode, namaToko: c?.namaToko.replace(/\s*\{[^}]*\}/g, "") ?? kode, status: null, salesCode: null, alamat: c?.alamat ?? null, customerNo: kode };
    }
    const [r] = await db.select({ kode: nooToko.kode, namaToko: nooToko.namaToko, status: nooToko.status, salesCode: nooToko.salesCode,
        alamat: nooToko.alamat, customerNo: nooToko.customerNo }).from(nooToko).where(eq(nooToko.kode, kode)).limit(1);
    return r ?? null;
}

const TIDAK_ADA = galat(404, "NOO_TIDAK_ADA", "Pengajuan toko baru ini tidak ditemukan atau bukan milik tim Anda. Muat ulang daftarnya.");

// ---------------------------------------------------------------- keputusan per tahap

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Tahap = "spv" | "tax" | "admin";
const TAHAP: Record<Tahap, { status: StatusNoo; hak: "putuskan" | "pajak" | "tautkan"; lanjut: StatusNoo; siapa: string }> = {
    spv: { status: "menunggu_spv", hak: "putuskan", lanjut: "menunggu_tax", siapa: "SPV tim, atau SM di atasnya" },
    tax: { status: "menunggu_tax", hak: "pajak", lanjut: "disetujui", siapa: "tim Tax" },
    admin: { status: "disetujui", hak: "tautkan", lanjut: "terdaftar", siapa: "Admin" },
};
export type Putusan = { id: string; keputusan: "setujui" | "tolak"; alasan: string; a: AksesNoo; aktorNama: string | null };

/**
 * Satu putusan pada tahapnya. FOR UPDATE: dua putusan serentak = satu berhasil, satu 409 SUDAH_DIPUTUSKAN; UPDATE bersyarat status = lapis kedua. Menolak wajib
 * beralasan (dibaca Sales). `periksa` = syarat menyetujui tahap itu; mengembalikan kolom yang ikut disimpan. Audit `noo/<keputusan>` tanpa isi alasan.
 */
function putuskan(d: Putusan, tahap: Tahap, periksa: (r: BarisNoo, tx: Tx) => Promise<Hasil<Partial<BarisNoo>>>, catatan: Record<string, unknown> = {}, hilang: string[] = []): Promise<Hasil<{ row: BarisNoo }>> {
    const t = TAHAP[tahap];
    return db.transaction(async (tx) => {
        const [r] = await tx.select().from(nooToko).where(eq(nooToko.id, d.id)).for("update").limit(1);
        if (!r || !bolehBacaNoo(d.a, r)) return TIDAK_ADA;
        if (r.status !== t.status) {
            const oleh = r.ditolakOlehNama ?? r.ditautkanOlehNama ?? r.pajakOlehNama ?? r.diputuskanOlehNama;
            return galat(409, "SUDAH_DIPUTUSKAN", `${r.kode} ${r.namaToko} sekarang berstatus "${LABEL_STATUS_NOO[r.status as StatusNoo]}"${oleh ? `, terakhir oleh ${oleh}` : ""}. Muat ulang daftarnya.`);
        }
        if (!(tahap === "spv" && d.keputusan === "tolak" ? bolehTolakSpv(d.a, r) : hakNoo(d.a, r)[t.hak])) {
            return galat(403, "BUKAN_PEMUTUS", r.dibuatOleh === d.a.userId ? "Anda tidak bisa memutuskan pengajuan Anda sendiri."
                : `Akun Anda tidak berhak memutuskan toko baru ini. Yang bisa: ${t.siapa}.`);
        }
        const alasan = d.alasan.replace(/\s+/g, " ").trim(), tolak = d.keputusan === "tolak", now = new Date();
        if (tolak && alasan.length < 5) return galat(400, "ALASAN_WAJIB", "Alasan penolakan wajib diisi (minimal 5 huruf).");
        if (alasan.length > 500) return galat(400, "ALASAN_TERLALU_PANJANG", "Alasan maksimal 500 huruf.");
        // Dibaca sesudah barisnya dikunci: pendaftaran yang mulai sesudah ini melihat putusan ini sebelum mengirim (daftarkanNoo `masih`).
        if (tahap === "admin" && (await kirimanHidup(`noo:${r.id}`, tx)).some((k) => !hilang.includes(k.customerNo))) return SEDANG_DIKIRIM;
        const isi = tolak ? {} : await periksa(r, tx);
        if ("galat" in isi) return isi as { galat: GalatOrder };
        const oleh = tahap === "spv" ? { diputuskanOleh: d.a.userId, diputuskanOlehNama: d.aktorNama, diputuskanPada: now } : tahap === "tax" ? { pajakOleh: d.a.userId, pajakOlehNama: d.aktorNama, pajakPada: now } : {};
        const [row] = await tx.update(nooToko).set({ ...isi, ...oleh, ...(tolak ? { status: "ditolak", alasanTolak: alasan, ditolakTahap: tahap, ditolakOlehNama: d.aktorNama, ditolakPada: now } : { status: t.lanjut }) })
            .where(and(eq(nooToko.id, r.id), eq(nooToko.status, t.status))).returning();
        if (!row) return galat(409, "SUDAH_DIPUTUSKAN", `${r.kode} ${r.namaToko} baru saja diputuskan pengguna lain. Muat ulang daftarnya.`);
        await tx.insert(kontrolAuditLog).values({ id: randomUUID(), entity: "noo", entityId: r.id, action: tahap === "spv" ? d.keputusan : `${d.keputusan}_${tahap}`, actorId: d.a.userId,
            actorName: d.aktorNama, createdAt: now, payload: { kode: r.kode, salesCode: r.salesCode, peran: d.a.scope.role, duplikatDengan: r.duplikatDengan, duplikatDikonfirmasi: row.duplikatDikonfirmasi, ...catatan } });
        return { row };
    });
}

/** Foto KTP pernah dibuka akun ini (audit `lihat_ktp`); syarat menyetujui di tahap SPV dan Tax. */
async function sudahBukaKtp(tx: Tx, nooId: string, userId: string): Promise<boolean> {
    const [buka] = await tx.select({ id: kontrolAuditLog.id }).from(kontrolAuditLog)
        .where(and(eq(kontrolAuditLog.entity, "noo"), eq(kontrolAuditLog.entityId, nooId), eq(kontrolAuditLog.action, "lihat_ktp"), eq(kontrolAuditLog.actorId, userId))).limit(1);
    return Boolean(buka);
}
const KTP_BELUM_DIBUKA = galat(409, "KTP_BELUM_DIBUKA", "Buka foto KTP-nya dulu sebelum menyetujui.");

/**
 * SPV tim, atau SM di atasnya. Menyetujui hanya sesudah KTP-nya dibuka dan dengan semua butir pemeriksaan (BUTIR_SPV). Pengajuan bertanda duplikat ("pemilik sama") hanya disetujui
 * dengan `konfirmasiPemilikSama` eksplisit (409 KONFIRMASI_DUPLIKAT_WAJIB; CHECK noo_toko_duplikat menjaga hal yang sama di DB); tolak tetap bisa.
 */
export const putuskanNoo = (d: Putusan & { konfirmasiPemilikSama: boolean; butir: unknown }) => putuskan(d, "spv", async (r, tx) => {
    if (!(await sudahBukaKtp(tx, r.id, d.a.userId))) return KTP_BELUM_DIBUKA;
    if (!butirLengkap(BUTIR_SPV, d.butir)) return galat(400, "BELUM_DIPERIKSA", "Centang semua yang sudah Anda periksa sebelum menyetujui.");
    if (r.duplikatDengan && !d.konfirmasiPemilikSama) {
        return galat(409, "KONFIRMASI_DUPLIKAT_WAJIB", `${r.kode} memakai KTP atau nomor HP yang sama dengan ${r.duplikatDengan}. Centang konfirmasi "pemilik toko memang sama" untuk menyetujui, atau tolak.`);
    }
    return { duplikatDikonfirmasi: Boolean(r.duplikatDengan) };
});

/**
 * Tim Tax memeriksa KTP: fotonya wajib dibuka dulu (dibuktikan audit `lihat_ktp` akun ini), butirnya dicentang, dan NIK dicari langsung di pelanggan Accurate.
 * Salah ketik boleh dibetulkan di sini; audit hanya mencatat isian mana yang dibetulkan, tanpa nilainya.
 */
export async function putuskanPajak(d: Putusan & { butir: unknown; nik: unknown; namaKtp: unknown; alamatKtp: unknown; acc: Accurate | null }) {
    const teks = (v: unknown, maks: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, maks), dibetulkan: string[] = [], nik = periksaNik(d.nik);
    // Accurate ditanya sebelum barisnya dikunci, supaya jawaban yang lambat tidak menahan basis data.
    const ktp = nik && d.keputusan === "setujui" ? await pemakaiNik(nik, d.acc, d.id) : null;
    return putuskan(d, "tax", async (r, tx) => {
        if (!(await sudahBukaKtp(tx, r.id, d.a.userId))) return KTP_BELUM_DIBUKA;
        if (!butirLengkap(BUTIR_TAX, d.butir)) return galat(400, "BELUM_DIPERIKSA", "Centang semua yang sudah Anda periksa sebelum menyetujui.");
        const namaKtp = teks(d.namaKtp, 120), alamatKtp = teks(d.alamatKtp, 300);
        if (!nik || !ktp) return galat(400, "NIK_TIDAK_SAH", "NIK harus tepat 16 angka sesuai KTP.");
        if (!namaKtp || !alamatKtp) return galat(400, "ISIAN_WAJIB", "Nama dan alamat sesuai KTP wajib diisi.");
        if (!ktp.accurate) return galat(503, "ACCURATE_TIDAK_TERBACA", "Accurate sedang tidak terbaca, jadi KTP ini belum bisa dicek ke toko lain. Coba lagi sebentar lagi.");
        // Pernyataan Sales hanya berlaku untuk toko yang ditunjukkan kepadanya, bukan untuk pemakai KTP yang baru ketahuan di sini.
        const dinyatakan = r.pemilikSama ?? (r.duplikatDengan ? [r.duplikatDengan] : []), pemakai = ktp.toko.filter((x) => !x.dinyatakan && ![x.kode, x.kodeNoo].some((k) => k !== null && dinyatakan.includes(k)));
        if (pemakai.length) {
            return galat(409, "KTP_DIPAKAI_TOKO_LAIN", `KTP ini sudah dipakai ${pemakai.slice(0, 3).map((x) => `${x.nama} (${x.kode})`).join(", ")}, dan Sales belum menyatakan pemiliknya sama. Tolak dengan alasan itu supaya Sales mengajukan lagi.`);
        }
        if (nik !== r.nik) dibetulkan.push("nik");
        if (namaKtp !== r.namaKtp) dibetulkan.push("namaKtp");
        if (alamatKtp !== r.alamatKtp) dibetulkan.push("alamatKtp");
        return { nik, namaKtp, alamatKtp };
    }, { dibetulkan });
}

const SUDAH_DIKIRIM = (no: string) => galat(409, "SUDAH_DIKIRIM", `Toko ini sudah terdaftar di Accurate sebagai ${no}. Lanjutkan pendaftarannya, atau hubungkan pelanggan itu.`);
const SEDANG_DIKIRIM = galat(409, "MASIH_DIPROSES", "Admin lain sedang mendaftarkan toko ini ke Accurate. Tunggu 2 menit, lalu muat ulang daftarnya.");
/** Kiriman yang pernah keluar ditelusuri dulu di Accurate, sebelum barisnya dikunci. */
async function telusuriKiriman(id: string, aktorId: string, buka: () => Promise<Accurate | string>) {
    const [r] = await db.select({ nama: nooToko.namaToko, nik: nooToko.nik }).from(nooToko).where(eq(nooToko.id, id)).limit(1);
    return r ? tutupKiriman(`noo:${id}`, r, aktorId, buka) : { masuk: null, hilang: [] as string[] };
}

/** Admin menolak di tahap terakhir, asal tokonya terbukti belum terdaftar di Accurate. */
export async function tolakAdmin(d: Omit<Putusan, "keputusan"> & { buka: () => Promise<Accurate | string> }): Promise<Hasil<{ row: BarisNoo }>> {
    const t = await telusuriKiriman(d.id, d.a.userId, d.buka);
    if ("galat" in t) return t;
    if (t.masuk !== null) return SUDAH_DIKIRIM(t.masuk);
    return putuskan({ ...d, keputusan: "tolak" }, "admin", async () => ({}), {}, t.hilang);
}

// ---------------------------------------------------------------- tautkan (Admin)

/**
 * Admin sudah mendaftarkan toko di Accurate SECARA MANUAL; tautkan pelanggan hasil sync: hanya dari `disetujui`; pelanggan ada, tidak
 * suspended, cabang = cabang NOO, belum tertaut NOO lain (UNIQUE idx_noo_customer juga menjaga serentak) → `terdaftar` + audit.
 */
export async function tautkanNoo(d: { id: string; customerId: number; a: AksesNoo; aktorNama: string | null; buka: () => Promise<Accurate | string> }): Promise<Hasil<{ row: BarisNoo }>> {
    const t = await telusuriKiriman(d.id, d.a.userId, d.buka);
    if ("galat" in t) return t;
    try {
        return await db.transaction(async (tx) => {
            const [r] = await tx.select().from(nooToko).where(eq(nooToko.id, d.id)).for("update").limit(1);
            if (!r || !bolehBacaNoo(d.a, r)) return TIDAK_ADA;
            if (r.status === "terdaftar") return galat(409, "SUDAH_TERDAFTAR", `${r.kode} sudah dihubungkan ke pelanggan ${r.customerNo}.`);
            if (r.status !== "disetujui") return galat(409, "BELUM_DISETUJUI", `${r.kode} belum lolos pemeriksaan SPV dan Tax. Hanya toko baru yang sudah lolos yang bisa dihubungkan.`);
            if (!hakNoo(d.a, r).tautkan) return galat(403, "BUKAN_ADMIN", "Hanya grup Admin yang bisa menghubungkan pelanggan.");
            const [c] = await tx.select({ id: customer.id, customerNo: customer.customerNo, name: customer.name, branchId: customer.branchId,
                suspended: customer.suspended }).from(customer).where(eq(customer.id, d.customerId)).limit(1);
            if (!c) return galat(404, "PELANGGAN_TIDAK_DITEMUKAN", "Pelanggan itu belum ada di data sinkron. Tunggu sinkron pelanggan berikutnya, lalu cari lagi.");
            if (c.suspended) return galat(409, "PELANGGAN_NONAKTIF", `${c.customerNo} ${c.name} nonaktif di Accurate.`);
            if (Number(c.branchId) !== Number(r.branchId)) {
                return galat(409, "CABANG_BERBEDA", `${c.customerNo} ${c.name} bukan pelanggan cabang ${r.branchName || r.branchId}. Hubungkan pelanggan cabang yang sama.`);
            }
            // Toko ini sudah terdaftar dari pengajuan ini: menghubungkannya ke pelanggan lain meninggalkan dua pelanggan untuk satu toko.
            const no = c.customerNo.trim().toUpperCase(), kiriman = (await kirimanHidup(`noo:${r.id}`, tx)).find((k) => !t.hilang.includes(k.customerNo) && (k.status !== "posted" || k.customerNo !== no));
            if (kiriman) return kiriman.status === "posted" ? SUDAH_DIKIRIM(kiriman.customerNo) : SEDANG_DIKIRIM;
            const [lain] = await tx.select({ kode: nooToko.kode }).from(nooToko).where(and(eq(nooToko.customerId, c.id), ne(nooToko.id, r.id))).limit(1);
            if (lain) return galat(409, "PELANGGAN_SUDAH_TERTAUT", `${c.customerNo} sudah dihubungkan ke ${lain.kode}.`);
            const now = new Date();
            // Peninjau A S1: UPDATE BERSYARAT status (lapis kedua di samping FOR UPDATE).
            const [row] = await tx.update(nooToko).set({ status: "terdaftar", customerId: Number(c.id), customerNo: c.customerNo,
                ditautkanOleh: d.a.userId, ditautkanOlehNama: d.aktorNama, ditautkanPada: now })
                .where(and(eq(nooToko.id, r.id), eq(nooToko.status, "disetujui"))).returning();
            if (!row) return galat(409, "SUDAH_TERDAFTAR", `${r.kode} baru saja dihubungkan pengguna lain. Muat ulang daftarnya.`);
            await masukJadwal(tx, row, kodeDasar(c.customerNo), { nama: r.namaToko, alamat: r.alamat, kota: r.kota ?? "", tipe: "TT" }, now);
            await tx.insert(kontrolAuditLog).values({ id: randomUUID(), entity: "noo", entityId: r.id, action: "tautkan", actorId: d.a.userId,
                actorName: d.aktorNama, createdAt: now, payload: { kode: r.kode, customerId: Number(c.id), customerNo: c.customerNo } });
            return { row };
        });
    } catch (e) {
        // UNIQUE idx_noo_customer: penautan serentak pelanggan yang sama ke NOO lain menang lebih dulu.
        if ((e as { code?: string; cause?: { code?: string } })?.code === "23505" || (e as { cause?: { code?: string } })?.cause?.code === "23505") {
            return galat(409, "PELANGGAN_SUDAH_TERTAUT", "Pelanggan itu baru saja dihubungkan ke toko baru lain. Muat ulang daftarnya.");
        }
        throw e;
    }
}

/**
 * Saran pelanggan untuk penautan (cabang NOO, tidak suspended, belum tertaut NOO): `cari` = nama/kode berisi teks itu (maks 20);
 * tanpa `cari` = pelanggan yang masuk/berubah di sync sejak NOO diajukan, diurut kemiripan kata nama toko (+ alamat), 5 teratas.
 * ponytail: kemiripan = irisan kata (Jaccard) di JS atas ≤ 500 kandidat terbaru; No. HP tidak dipakai (sync pelanggan tidak memintanya,
 *   keputusan orkestrator P4). Plafon: kandidat lama yang tidak berubah sejak NOO diajukan hanya ketemu lewat `cari`.
 */
export async function saranPelanggan(r: BarisNoo, cari: string) {
    const syarat = [eq(customer.branchId, r.branchId), eq(customer.suspended, false),
        sql`NOT EXISTS (SELECT 1 FROM ${nooToko} n WHERE n.customer_id = ${customer.id})`];
    const kolom = { id: customer.id, customerNo: customer.customerNo, name: customer.name, alamat: customer.alamat };
    const q = cari.trim().slice(0, 80);
    if (q) {
        return (await db.select(kolom).from(customer).where(and(...syarat, or(sql`${customer.name} ILIKE ${polaLike(q)}`,
            sql`${customer.customerNo} ILIKE ${polaLike(q)}`))).orderBy(sql`(upper(${customer.customerNo}) = upper(${q})) desc`, asc(customer.name)).limit(20))
            .map((c) => ({ ...c, id: Number(c.id), skor: null as number | null }));
    }
    const kandidat = await db.select(kolom).from(customer).where(and(...syarat, sql`${customer.syncedAt} >= ${r.dibuatPada}`))
        .orderBy(desc(customer.syncedAt)).limit(500);
    const kata = (s: string | null) => new Set(String(s ?? "").toUpperCase().split(/[^0-9A-Z]+/).filter((w) => w.length > 1));
    const mirip = (a: Set<string>, b: Set<string>) => { const i = [...a].filter((w) => b.has(w)).length; return i ? i / (a.size + b.size - i) : 0; };
    const nama = kata(r.namaToko), alamat = kata(r.alamat);
    return kandidat.map((c) => ({ ...c, id: Number(c.id), skor: Math.round((mirip(nama, kata(c.name)) + 0.5 * mirip(alamat, kata(c.alamat))) * 100) / 100 }))
        .filter((c) => c.skor > 0).sort((x, y) => y.skor - x.skor || x.name.localeCompare(y.name)).slice(0, 5);
}

// ---------------------------------------------------------------- kunjungan ulang (salesman)

/**
 * "Kunjungi lagi hari ini": NOO milik salesman (menunggu/disetujui) masuk kunjungan `tanggal` sebagai baris kunjungan_luar_rute (cust_code =
 * kode NOO). Sudah ada (belum batal) = baris yang sama. Terdaftar → 409 (pakai kunjungan luar rute berkode pelanggan Accurate).
 */
export async function kunjungiNoo(d: { id: string; principle: string; tanggal: string; a: AksesNoo; aktorNama: string | null }):
    Promise<Hasil<{ row: typeof kunjunganLuarRute.$inferSelect; baru: boolean }>> {
    const r = await ambilNoo(d.id);
    if (!r || !bolehBacaNoo(d.a, r)) return TIDAK_ADA;
    if (r.status === "terdaftar") {
        return galat(409, "SUDAH_TERDAFTAR", `${r.namaToko} sudah terdaftar sebagai ${r.customerNo}; tambahkan lewat Kunjungan luar rute dengan kode pelanggan itu (order bisa dibuat).`);
    }
    if (r.status === "ditolak") return galat(409, "NOO_DITOLAK", `${r.kode} ${r.namaToko} ditolak; ajukan toko baru bila perlu.`);
    if (!hakNoo(d.a, r).kunjungi) return galat(403, "BUKAN_PEMILIK", "Kunjungan toko baru ini hanya bisa ditambahkan salesman yang mengajukannya.");
    const kunci = and(eq(kunjunganLuarRute.salesCode, r.salesCode), eq(kunjunganLuarRute.custCode, r.kode), eq(kunjunganLuarRute.principle, d.principle),
        eq(kunjunganLuarRute.tanggal, d.tanggal), isNull(kunjunganLuarRute.dibatalkanPada));
    return db.transaction(async (tx) => {
        const masuk = await tx.insert(kunjunganLuarRute).values({ id: randomUUID(), salesCode: r.salesCode, principle: d.principle, tanggal: d.tanggal,
            custCode: r.kode, custName: r.namaToko, alamat: r.alamat, customerId: null, dibuatOleh: d.a.userId, dibuatOlehNama: d.aktorNama })
            .onConflictDoNothing().returning({ id: kunjunganLuarRute.id });
        const [row] = await tx.select().from(kunjunganLuarRute).where(kunci).limit(1);
        if (masuk.length) {
            await tx.insert(kontrolAuditLog).values({ id: randomUUID(), entity: "luar_rute", entityId: row.id, action: "tambah", actorId: d.a.userId,
                actorName: d.aktorNama, createdAt: new Date(), payload: { salesCode: r.salesCode, principle: d.principle, tanggal: d.tanggal, custCode: r.kode, nooId: r.id } });
        }
        return { row, baru: masuk.length > 0 };
    });
}

// ---------------------------------------------------------------- KTP & foto (berkas privat)

/**
 * "Lihat KTP": hanya hakNoo().ktp (luar cakupan = 404; dalam cakupan tanpa hak = 403). Audit `noo/lihat_ktp` (payload: kode saja) DITULIS
 * SEBELUM NIK + foto dikembalikan — gagal mencatat = tidak ada data.
 */
export async function lihatKtp(d: { id: string; a: AksesNoo; aktorNama: string | null }): Promise<Hasil<{ nik: string; namaKtp: string; alamatKtp: string | null; foto: Buffer; kode: string }>> {
    const r = await ambilNoo(d.id);
    if (!r || !bolehBacaNoo(d.a, r)) return TIDAK_ADA;
    if (!hakNoo(d.a, r).ktp) {
        return galat(403, "KTP_TIDAK_BOLEH", r.dibuatOleh === d.a.userId
            ? "KTP hanya bisa dibuka salesman yang mengajukan, selama menunggu persetujuan SPV."
            : "KTP lengkap hanya untuk SPV dan SM salesman yang mengajukan, tim Tax, serta Admin. NIK di layar tetap disamarkan.");
    }
    let foto: Buffer;
    try { foto = await readFile(jalurBerkas(r.fotoKtp)); } catch { return galat(404, "BERKAS_KTP_HILANG", "Foto KTP tidak ditemukan di server. Hubungi Admin."); }
    await db.insert(kontrolAuditLog).values({ id: randomUUID(), entity: "noo", entityId: r.id, action: "lihat_ktp", actorId: d.a.userId,
        actorName: d.aktorNama, createdAt: new Date(), payload: { kode: r.kode } });
    return { nik: r.nik, namaKtp: r.namaKtp, alamatKtp: r.alamatKtp, foto, kode: r.kode };
}

/** Foto toko (bukan data pribadi KTP): siapa pun yang boleh membaca NOO ini. Luar cakupan = 404. */
export async function bacaFotoToko(d: { id: string; a: AksesNoo }): Promise<Hasil<{ foto: Buffer }>> {
    const r = await ambilNoo(d.id);
    if (!r || !bolehBacaNoo(d.a, r)) return TIDAK_ADA;
    try { return { foto: await readFile(jalurBerkas(r.fotoToko)) }; } catch { return galat(404, "BERKAS_HILANG", "Foto toko tidak ditemukan di server."); }
}

// ---------------------------------------------------------------- ORDER ditolak untuk kunjungan NOO

/**
 * Owner 13 Okt (P7): kunjungan NOO memakai alasan tidak-order yang ada; status ORDER/aktif untuk kode NOO DITOLAK (409 NOO_BELUM_TERDAFTAR) —
 * toko belum punya kode pelanggan Accurate. Dipanggil tulisStatus (./tulis.ts) SEBELUM upsert. Bukan bentuk kode NOO = tanpa kueri.
 */
export async function galatOrderNoo(custCode: unknown, status: unknown): Promise<GalatOrder | null> {
    if ((status !== "ordered" && status !== "active") || !isKodeNoo(custCode)) return null;
    const [r] = await db.select({ namaToko: nooToko.namaToko, status: nooToko.status, customerNo: nooToko.customerNo }).from(nooToko)
        .where(eq(nooToko.kode, custCode as string)).limit(1);
    if (!r) return null;
    const sesudah = r.status === "terdaftar" && r.customerNo
        ? ` Toko ini sudah terdaftar sebagai ${r.customerNo}: kunjungi lewat Kunjungan luar rute dengan kode itu untuk mencatat order.`
        : " Order bisa dicatat sesudah Admin mendaftarkan toko ini di Accurate.";
    return { status: 409, kode: "NOO_BELUM_TERDAFTAR",
        error: `${r.namaToko} adalah toko baru (NOO) tanpa kode pelanggan Accurate, jadi hasil kunjungannya hanya "Tidak order" dengan alasan.${sesudah}` };
}
