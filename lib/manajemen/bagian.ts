/*
 * Tujuan: Satu halaman ukuran setiap bagian (owner Q275, Q276, Q284): yang menunggu, yang sudah lewat batasnya, dan layar tempat pekerjaannya dibuka. Tidak menghitung dengan cara baru: tiap angka memakai hitungan layar asalnya.
 * Caller: app/api/manajemen. Uji: ./manajemen-pg.test.ts. Dependensi: penghitung tiap modul (lib/{gudang,pengiriman,retur,kasir,kas,pembelian,buku,claim-workflow}), laba_angka, ramal_jual, kasus, invoice_outbox, sales_invoice.
 * Main Functions: setiapBagian, keadaan. Side Effects: DB read.
 *
 * Satu bagian yang gagal dibaca ditulis belum terbaca dan tidak menutup bagian lain. Merah hanya untuk yang lewat batas waktu atau salah, kuning untuk yang menunggu dikerjakan; angka tanpa batas yang ditetapkan tidak diberi warna.
 */
import { sql } from "drizzle-orm";
import { menunggu as bukuMenunggu } from "@/lib/buku/lihat";
import { antreanTax } from "@/lib/claim-workflow/tax-db";
import { db } from "@/lib/db";
import { baris } from "@/lib/gudang/db";
import { tugasSemua } from "@/lib/gudang/persediaan";
import { ringkasanIdempotensi } from "@/lib/idempotency-summary";
import { DIVISI, type Divisi } from "@/lib/kasus/aturan";
import { muatRingkasan } from "@/lib/kasir/ringkasan";
import { jumlahTugas as tugasKas } from "@/lib/kas/lihat";
import { jumlahTugasBeli } from "@/lib/pembelian/saran";
import { canAccessPathWithKeys } from "@/lib/rbac";
import { hitungRetur } from "@/lib/retur/db";
import { sebabGalat } from "@/lib/sebab-galat";
import { penjualanHilang } from "@/lib/stok/db";
import { BATAS, BERAT, type Kondisi } from "./aturan";

export type Ukuran = { nama: string; nilai: number; rupiah?: boolean; ket?: string; /** null = keterangan saja, tidak dinilai. */ kondisi: Kondisi | null; ke: string };
export type IsiBagian = { kunci: string; nama: string; kondisi: Kondisi; ukuran: Ukuran[]; /** Ukurannya gagal dibaca; bagian lain tetap tampil. */ gagal: boolean };

const n = (x: number) => x.toLocaleString("id-ID"), rp = (x: number) => `Rp\u00a0${Math.round(x).toLocaleString("id-ID")}`;
/** Pekerjaan yang menunggu: `lewat` yang melewati batas waktunya atau salah. */
const kerja = (nama: string, nilai: number, lewat: number, ke: string, ket?: string): Ukuran => ({ nama, nilai, ke, ket, kondisi: lewat > 0 ? "tangani" : nilai > 0 ? "lihat" : "baik" });
const info = (nama: string, nilai: number, ke: string, ket?: string, rupiah = false): Ukuran => ({ nama, nilai, ke, ket, rupiah, kondisi: null });
/** Keadaan satu bagian = keadaan ukurannya yang paling berat. */
export const keadaan = (u: readonly Ukuran[], gagal: boolean): Kondisi => { const k = u.map((x) => x.kondisi).filter((x): x is Kondisi => x !== null).sort((a, b) => BERAT[b] - BERAT[a])[0] ?? "baik"; return gagal && BERAT[k] < BERAT.kurang ? "kurang" : k; };

type Baca = (hariIni: string) => Promise<Ukuran[]>;
const satu = async <T extends Record<string, unknown>>(q: ReturnType<typeof sql>) => (await baris<T>(q))[0];
const BAGIAN: { kunci: string; nama: string; kasus: Divisi[]; baca: Baca[] }[] = [
    { kunci: "sales", nama: "Sales", kasus: ["sales", "jks"], baca: [
        async (h) => {
            const r = await satu<{ nilai: number; tinggi: number; target: number | null; belum: number }>(sql`SELECT r.nilai::float8 AS nilai, r.tinggi::float8 AS tinggi, r.target::float8 AS target, (SELECT count(*) FROM (SELECT DISTINCT ON (divisi) target, nilai FROM ramal_jual WHERE bulan = r.bulan AND divisi <> '' ORDER BY divisi, dasar DESC) x WHERE x.target IS NULL AND x.nilai > 0)::int AS belum
                FROM ramal_jual r WHERE r.divisi = '' AND r.bulan = ${h.slice(0, 7)} ORDER BY r.dasar DESC LIMIT 1`);
            if (!r) return [];
            const cukup = r.target && !r.belum;
            return [{ nama: "Perkiraan penjualan bulan ini", nilai: r.nilai, rupiah: true, ke: "/manajemen?bagian=perkiraan", ket: cukup ? `Target ${rp(r.target!)}` : r.target ? `Target ${n(r.belum)} divisi belum diisi` : "Target belum diisi", kondisi: !cukup ? null : r.nilai >= r.target! ? "baik" : r.tinggi >= r.target! ? "lihat" : "tangani" }];
        },
        async () => {
            const r = await satu<{ kini: number; dulu: number }>(sql`SELECT (count(*) FILTER (WHERE periode = '28'))::int AS kini, (count(*) FILTER (WHERE periode = '28-1'))::int AS dulu FROM laba_angka WHERE tingkat = 'toko' AND periode IN ('28', '28-1') AND dpp > 0`);
            return [{ nama: "Toko yang membeli, 28 hari", nilai: r.kini, ke: "/manajemen?bagian=laba&periode=28&tingkat=toko", ket: r.dulu ? `28 hari sebelumnya ${n(r.dulu)}` : undefined, kondisi: !r.dulu ? null : r.kini < r.dulu * (1 - BATAS.turunBerat) ? "tangani" : r.kini < r.dulu * (1 - BATAS.turunRingan) ? "lihat" : "baik" }];
        },
        async (h) => { const r = await satu<{ masuk: number; belum: number }>(sql`SELECT count(*)::int AS masuk, (count(*) FILTER (WHERE checkout_at IS NULL))::int AS belum FROM ao_control_daily WHERE date = ${h} AND checkin_at IS NOT NULL`); return [info("Kunjungan hari ini", r.masuk, "/form-kontrol?tab=ao", r.belum ? `${n(r.belum)} belum check-out` : undefined)]; }] },
    { kunci: "order", nama: "Fakturist", kasus: ["order", "master"], baca: [
        // Batas dua jam dan pengecualian putusan kredit sama dengan layar Antrean Faktur.
        async () => { const r = await satu<{ n: number; lewat: number; ragu: number }>(sql`SELECT count(*)::int AS n, (count(*) FILTER (WHERE created_at < now() - interval '2 hours' AND NOT (state = 'queued' AND tahan_kredit)))::int AS lewat, (count(*) FILTER (WHERE state = 'unknown'))::int AS ragu FROM invoice_outbox WHERE state <> 'posted'`);
            return [kerja("Order belum menjadi faktur", r.n, r.lewat + r.ragu, "/antrean-faktur", [r.lewat ? `${n(r.lewat)} lebih dari dua jam` : "", r.ragu ? `${n(r.ragu)} hasil kirimnya belum pasti` : ""].filter(Boolean).join(", ") || undefined)]; }] },
    { kunci: "gudang", nama: "Gudang", kasus: [], baca: [
        async () => { const t = await tugasSemua(), m = t.filter((x) => x.mendesak), j = (x: typeof t) => x.reduce((a, y) => a + y.jumlah, 0), atas = [...m, ...t.filter((x) => !x.mendesak)][0]; return [kerja("Pekerjaan gudang", j(t), j(m), "/gudang", atas ? `Terutama: ${atas.judul.toLowerCase()} ${n(atas.jumlah)}` : undefined)]; }] },
    { kunci: "distribusi", nama: "Distribusi", kasus: ["distribusi"], baca: [
        async (h) => {
            const r = await satu<Record<"belum" | "lewat" | "tindak" | "jalan" | "lama", number>>(sql`SELECT (count(*) FILTER (WHERE n.hasil = 'menunggu'))::int AS belum, (count(*) FILTER (WHERE n.hasil = 'menunggu' AND n.batas < ${h}::date))::int AS lewat, (count(*) FILTER (WHERE n.hasil IN ('sebagian', 'gagal') AND n.tindak_pada IS NULL))::int AS tindak,
                (SELECT count(*) FROM kirim_perjalanan WHERE status IN ('berangkat', 'kembali'))::int AS jalan, (SELECT count(*) FROM kirim_perjalanan WHERE status IN ('berangkat', 'kembali') AND tanggal < ${h}::date)::int AS lama FROM kirim_nota n JOIN kirim_perjalanan p ON p.id = n.perjalanan_id WHERE n.aktif AND p.status <> 'dibatalkan'`);
            return [kerja("Nota belum diantar", r.belum, r.lewat, "/pengiriman", r.lewat ? `${n(r.lewat)} lewat batas kirim` : undefined), kerja("Kiriman gagal atau sebagian", r.tindak, 0, "/pengiriman", r.tindak ? "Belum ada tindak lanjutnya" : undefined), kerja("Perjalanan belum ditutup", r.jalan, r.lama, "/pengiriman", r.lama ? `${n(r.lama)} dari hari sebelumnya` : undefined)];
        }] },
    { kunci: "incaso", nama: "Incaso", kasus: ["incaso"], baca: [
        async (h) => { const r = await satu<{ n: number; nilai: number; semua: number }>(sql`WITH s AS (SELECT outstanding::float8 AS o, CASE WHEN due_date ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$' THEN to_date(due_date, 'DD/MM/YYYY') < ${h}::date END AS lewat FROM sales_invoice WHERE outstanding > 0.5) SELECT (count(*) FILTER (WHERE lewat))::int AS n, coalesce(sum(o) FILTER (WHERE lewat), 0)::float8 AS nilai, coalesce(sum(o), 0)::float8 AS semua FROM s`);
            return [info("Piutang lewat jatuh tempo", r.nilai, "/kas-bank", r.semua > 0 ? `${n(r.n)} faktur, ${Math.round(r.nilai / r.semua * 100)}% dari seluruh piutang` : undefined, true)]; },
        async () => { const r = await satu<{ n: number }>(sql`SELECT count(*)::int AS n FROM kirim_nota WHERE nota = 'kembali' AND hasil IN ('diterima', 'sebagian')`); return [kerja("Nota kembali belum diterima Incaso", r.n, 0, "/pengiriman")]; }] },
    { kunci: "kasir", nama: "Kasir", kasus: [], baca: [
        async (h) => { const r = await muatRingkasan(h); return [...(r.selisih ? [kerja("Selisih setoran belum dijelaskan", r.selisih.jumlah, r.selisih.jumlah, "/kasir")] : []), ...(r.belumSetor ? [kerja("Sales belum menyetor hari ini", r.belumSetor.jumlah, 0, "/kasir")] : []), kerja("Hari kerja belum ditutup", r.hariBelumDitutup.jumlah, r.hariBelumDitutup.tanggal.filter((t) => t < h).length, "/kasir")]; }] },
    { kunci: "retur", nama: "Retur", kasus: [], baca: [
        async (h) => { const [j, r] = await Promise.all([hitungRetur(true, true), satu<{ n: number }>(sql`SELECT count(*)::int AS n FROM srb WHERE status = 'terbit' AND berlaku_sampai < ${h}::date`)]); return [kerja("Barang dan dokumen retur tertunda", j, 0, "/retur"), kerja("Surat retur lewat masa berlaku", r.n, r.n, "/retur")]; }] },
    { kunci: "claim", nama: "Claim dan promo", kasus: ["promo"], baca: [
        async () => { const r = await satu<{ n: number; nilai: number; lama: number }>(sql`SELECT count(*)::int AS n, coalesce(sum(sisa), 0)::float8 AS nilai, (count(*) FILTER (WHERE sejak < now() - interval '90 days'))::int AS lama FROM (SELECT greatest(s.total_claim - coalesce((SELECT sum(p.payment_amount) FROM claim_payment p WHERE p.claim_submission_id = s.id AND p.voided_at IS NULL), 0), 0) AS sisa, coalesce(s.submitted_to_principal_at, s.created_at) AS sejak
            FROM claim_submission s WHERE s.status IN ('Submitted to Principal', 'Partially Paid', 'Outstanding')) x WHERE sisa > 0`); return [{ ...kerja("Klaim belum dibayar principal", r.n, r.lama, "/claim-workflow", r.n ? `${rp(r.nilai)}${r.lama ? `, ${n(r.lama)} lebih dari 90 hari` : ""}` : undefined) }]; },
        async () => { const r = await satu<{ n: number }>(sql`SELECT count(*)::int AS n FROM promo_pengajuan WHERE status LIKE 'menunggu%'`); return [kerja("Promo menunggu persetujuan", r.n, 0, "/persetujuan-promo")]; }] },
    { kunci: "finance", nama: "Finance", kasus: ["finance"], baca: [
        async (h) => { const r = await tugasKas(h); return [kerja("Kas dan bank yang perlu diputuskan", r.jumlah, r.mendesak, "/kas-bank", r.mendesak ? `${n(r.mendesak)} mendesak` : undefined)]; },
        async () => { const r = (await ringkasanIdempotensi(db, new Date())).uncertain.total; return [kerja("Pelunasan toko belum pasti tercatat", r, r, "/pelunasan")]; }] },
    { kunci: "pembelian", nama: "Pembelian", kasus: ["pembelian"], baca: [
        async (h) => [kerja("Pesanan ke principal perlu ditindak", await jumlahTugasBeli(h, { id: "", nama: "", catat: true, atur: true, harga: false }), 0, "/pembelian")],
        async () => { const r = (await penjualanHilang()).rows.filter((x) => x.kini); return [kerja("Barang laku yang sedang kosong", r.length, 0, "/stok?bagian=hilang", r.length ? `Perkiraan penjualan hilang 30 hari ${rp(r.reduce((a, x) => a + x.perkiraanRp, 0))}` : undefined)]; }] },
    { kunci: "tax", nama: "Tax", kasus: [], baca: [async () => [kerja("Berkas klaim menunggu diperiksa", (await antreanTax(db)).length, 0, "/claim-workflow")]] },
    { kunci: "accounting", nama: "Accounting", kasus: [], baca: [async () => { const r = await bukuMenunggu(); return [kerja("Bulan dan jurnal menunggu pengesahan", r.masa + r.usulan, 0, "/tutup-buku")]; }] },
];

let simpanan: { hari: string; pada: number; isi: Promise<IsiBagian[]> } | null = null;
async function hitung(hariIni: string): Promise<IsiBagian[]> {
    const kasus = baris<{ divisi: Divisi; n: number; lewat: number }>(sql`SELECT divisi, count(*)::int AS n, (count(*) FILTER (WHERE status <> 'menunggu' AND tenggat_selesai < now()))::int AS lewat FROM kasus WHERE status <> 'selesai' GROUP BY 1`), hasil: IsiBagian[] = [];
    kasus.catch(() => {}); // Dibaca lagi per bagian di bawah; gagalnya dicatat di sana.
    // Tiga bagian sekaligus, supaya layar pimpinan tidak menghabiskan sambungan basis data yang dipakai layar lain.
    for (let i = 0; i < BAGIAN.length; i += 3) hasil.push(...await Promise.all(BAGIAN.slice(i, i + 3).map(async (b): Promise<IsiBagian> => {
        const baca: Promise<Ukuran[]>[] = b.baca.map((f) => f(hariIni));
        if (b.kasus.length) baca.push(kasus.then((k) => { const x = k.filter((y) => b.kasus.includes(y.divisi)), j = x.reduce((a, y) => a + y.n, 0), l = x.reduce((a, y) => a + y.lewat, 0); return [kerja("Kasus antar bagian belum selesai", j, l, "/kasus", l ? `${n(l)} lewat batas waktu, ${b.kasus.map((d) => DIVISI[d]).join(" dan ")}` : undefined)]; }));
        const s = await Promise.allSettled(baca), ukuran = s.flatMap((x) => (x.status === "fulfilled" ? x.value : [])), rusak = s.filter((x) => x.status === "rejected");
        for (const x of rusak) console.error(`[manajemen] bagian ${b.kunci}`, sebabGalat((x as PromiseRejectedResult).reason));
        return { kunci: b.kunci, nama: b.nama, ukuran, gagal: rusak.length > 0, kondisi: keadaan(ukuran, rusak.length > 0) };
    })));
    return hasil;
}
/** Hasilnya dipakai bersama selama lima menit; `buka` = alamat yang boleh dibuka akun ini. */
export async function setiapBagian(hariIni: string, izin: ReadonlySet<string>, kini = Date.now()): Promise<{ pada: string; bagian: IsiBagian[]; buka: string[] }> {
    if (!simpanan || simpanan.hari !== hariIni || kini - simpanan.pada > 5 * 60_000) simpanan = { hari: hariIni, pada: kini, isi: hitung(hariIni) };
    const x = simpanan, bagian = await x.isi.catch((e) => { if (simpanan === x) simpanan = null; throw e; });
    return { pada: new Date(x.pada).toISOString(), bagian, buka: [...new Set(bagian.flatMap((b) => b.ukuran.map((u) => u.ke)))].filter((k) => canAccessPathWithKeys(k.split("?")[0], izin)) };
}
