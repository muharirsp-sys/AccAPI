/*
 * Tujuan: Mencari toko dari namanya di SuPer AI (31 Des 2026: 22 dari 24 pertanyaan Sales yang tidak terjawab ternyata nama toko dari jadwalnya sendiri). Yang dicari hanya jadwal dalam cakupan akun.
 * Caller: ./keahlian (KERJA.toko); ./asisten memanggilnya juga saat pertanyaannya hanya sebuah nama. Dependensi: ./aturan (kataToko), ./hasil, lib/form-kontrol/{constants,luar-rute,scope}.
 * Main Functions: kerjaToko. Side Effects: SELECT saja. Uji: ./super-ai-pg.test.ts.
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { terjadwalPada } from "@/lib/form-kontrol/constants";
import { labelMinggu } from "@/lib/form-kontrol/luar-rute";
import { bolehMenugaskan } from "@/lib/form-kontrol/scope";
import { todayWita } from "@/lib/insentif-payment-date";
import { kataToko } from "./aturan";
import { TANPA_SALES, angka, h, langsung, lingkup, type Hasil, type Konteks } from "./hasil";

type Baris = { kode: string; sales: string; toko: string; nama: string; principle: string; hari: string | null; pola: string; masuk: boolean; keluar: boolean; luar: boolean };
const PILIHAN = 6;
/** Tiap kata harus menjadi awal sebuah kata di nama toko (kata pendek harus utuh, supaya "noo" bukan "Noor"), atau awal kodenya. */
async function cari(kata: readonly string[], kode: readonly string[] | null, hariIni: string): Promise<Baris[]> {
    const nama = sql`' ' || regexp_replace(lower(j.cust_name), '[^a-z0-9]+', ' ', 'g') || ' '`, bersih = (x: string) => x.replace(/[^a-z0-9]+/g, " ");
    // ponytail: cakupan semua Sales memindai JKS aktif (±25 ribu baris); indeks trigram bila JKS tumbuh berkali lipat. Cakupan Sales dan SPV memakai indeks sales_code.
    return (await db.execute(sql`SELECT j.sales_code AS kode, j.sales_name AS sales, j.cust_code AS toko, j.cust_name AS nama, j.principle, j.hari_kunjungan AS hari, j.minggu_pattern AS pola,
            coalesce(a.checkin_at IS NOT NULL, false) AS masuk, coalesce(a.checkout_at IS NOT NULL, false) AS keluar, l.id IS NOT NULL AS luar
        FROM jks_master j LEFT JOIN ao_control_daily a ON a.sales_code = j.sales_code AND a.cust_code = j.cust_code AND a.principle = j.principle AND a.date = ${hariIni}
            LEFT JOIN kunjungan_luar_rute l ON l.sales_code = j.sales_code AND l.cust_code = j.cust_code AND l.principle = j.principle AND l.tanggal = ${hariIni} AND l.dibatalkan_pada IS NULL
        WHERE j.is_active AND ${kode === null ? sql`true` : sql`j.sales_code = ANY(${sql.param([...kode])}::text[])`} AND ${sql.join(kata.map((x) => sql`(starts_with(lower(j.cust_code), ${x}) OR strpos(${nama}, ${` ${bersih(x)}${x.length <= 3 ? " " : ""}`}) > 0)`), sql` AND `)}
        ORDER BY lower(j.cust_code) <> ${kata.join(" ")}, NOT starts_with(${nama}, ${` ${bersih(kata.join(" "))}`}), j.cust_name, j.cust_code, j.sales_code LIMIT 200`)).rows as Baris[];
}

export async function kerjaToko(k: Konteks): Promise<Hasil> {
    const kata = kataToko(k.tanya), s = await lingkup(k.akun), tim = bolehMenugaskan(s), kode = tim ? s.allowedSalesCodes : s.salesCode ? [s.salesCode, ...(s.menggantikan ?? []).map((g) => g.salesCode)] : [];
    if (kode?.length === 0) return h([TANPA_SALES], { status: "tidak_tahu" });
    if (!kata.length) return h(["Tulis nama atau kode tokonya, misalnya: Sinar Jaya."], { status: "pilih" });
    const hariIni = todayWita(k.kini), semua = await cari(kata, kode, hariIni), tepat = semua.filter((b) => b.toko.toLowerCase() === kata.join(" ")), baris = tepat.length ? tepat : semua, toko = [...new Map(baris.map((b) => [b.toko, b])).values()], jadwalnya = tim ? "jadwal tim Anda" : "jadwal Anda";
    const dasar = { izin: ["form_kontrol.view"], cakupan: kode === null ? ["*"] : [...new Set(baris.map((b) => b.kode))], sumber: [langsung("Jadwal kunjungan (JKS)", k.kini)], tautan: [{ label: "Buka Form Kontrol", href: "/form-kontrol" }] }, tambah = "Untuk mengunjunginya sekarang, tekan Tambah toko luar rute di Form Kontrol.";
    if (!toko.length) return h([`Tidak ada toko "${kata.join(" ")}" di ${jadwalnya}.`, ...(tim ? [] : [tambah])], { ...dasar, status: "tidak_tahu" });
    if (toko.length > 1) return h([`Ada ${semua.length === 200 ? "banyak" : angka(toko.length)} toko yang cocok di ${jadwalnya}.${toko.length > PILIHAN ? ` Ini ${PILIHAN} yang paling dekat; tambah satu kata supaya lebih tepat.` : " Pilih salah satu."}`], { ...dasar, status: "pilih", kandidat: toko.slice(0, PILIHAN).map((b) => ({ label: `${b.nama} (${b.toko})`, tanya: `Cari toko ${b.toko}` })) });
    const b = baris.find((x) => x.kode === s.salesCode) ?? baris[0], jadwal = (x: Baris) => `${x.hari || "hari belum diisi"}, ${labelMinggu(x.pola)}`, rute = b.luar || b.masuk || terjadwalPada(hariIni)({ hariKunjungan: b.hari, mingguPattern: b.pola }), nama = `${b.nama} (${b.toko})`;
    const tabel = { kolom: ["Sales", "Principal", "Jadwal"], baris: baris.slice(0, 10).map((x) => [`${x.sales} (${x.kode})`, x.principle, jadwal(x)]) };
    if (tim) return h([`${nama} ada di jadwal ${angka(new Set(baris.map((x) => x.kode)).size)} Sales.`], { ...dasar, tabel });
    return h([b.masuk ? `${nama} ${b.keluar ? "sudah selesai dikunjungi" : "sedang dikunjungi dan belum check-out"} hari ini.` : rute ? `${nama} ada di rute hari ini.` : `${nama} tidak ada di rute hari ini. Jadwalnya ${jadwal(b)}.`, ...(rute ? [] : [tambah])], { ...dasar,
        tautan: [...(rute ? [{ label: "Buka kunjungannya", href: `/form-kontrol/visit/${encodeURIComponent(b.toko)}?${new URLSearchParams({ salesCode: b.kode, principle: b.principle, date: hariIni })}` }] : []), ...dasar.tautan], ...(baris.length > 1 ? { tabel } : {}) });
}
