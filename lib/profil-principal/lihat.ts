/*
 * Tujuan: Isi layar Profil Principal (owner Q248-Q258): daftar dengan delapan penilaian, satu profil berisi dua belas bagian, perbandingan, dan ringkasan tiap jabatan. Semuanya dari salinan Accurate dan catatan AccAPI; bagian yang
 *   sumbernya belum terisi menyebutkan sebabnya. Harga beli, utang, dan untung tidak pernah dikirim ke akun tanpa izin angka. Nilai klaim dan dana dikirim ke akun berizin angka atau dana.*, sama seperti di Dana Marketing.
 * Caller: app/api/profil-principal, ./rapat, lib/super-ai/keahlian. Uji: ./profil-pg.test.ts. Dependensi: ./aturan, ./peta, ./db, lib/dana/{aturan,db,lihat}, lib/pembelian/db, tabel principal_angka, principal_barang, dana_baris, kas_utang, kas_bayar.
 * Main Functions: muatSemua, daftarPrincipal, profilPrincipal, bandingkan, wilayah, ringkasan. Side Effects: DB read.
 */
import { sql } from "drizzle-orm";
import { klaimTerbaca } from "@/lib/dana/lihat";
import { muatSumber, type Isi as IsiDana, type SumberIni } from "@/lib/dana/db";
import { JENIS_MUTASI, MASA, jumlahBuku } from "@/lib/dana/aturan";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { baris } from "@/lib/gudang/db";
import { BATAS as BATAS_KAS } from "@/lib/kas/aturan";
import { tokoSql } from "@/lib/kas/ramal";
import { masihDitunggu } from "@/lib/pembelian/aturan";
import { daftarPesanan, type RingkasPesanan } from "@/lib/pembelian/db";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalWita as tanggal, waktuWita } from "@/lib/tampil";
import { BAGIAN_PROFIL, BATAS, JABATAN, JANGKA, JENIS_KESEPAKATAN, bahanNegosiasi, bagi, berhentiTerjual, hitungUntung, jualBersih, kondisiPrincipal, margin, nilaiSehat, pertumbuhan, perputaran, potongan, returKurang, teksPersen, untungKlaim,
    type Angka, type Biaya, type Fakta, type Jabatan, type Jangka, type KodeBagian, type Kondisi, type Negosiasi, type Sehat, type Untung } from "./aturan";
import { daftarKesepakatan, muatBiaya, type Kesepakatan } from "./db";
import { muatPeta, type Peta } from "./peta";

export type Hak = { angka: boolean; catat: boolean; atur: boolean; dana: boolean };
export type BarangIni = { itemNo: string; nama: string; dpp28: number; dpp28Lalu: number; qty28: number; toko28: number; tokoBerhenti: number; dpp90: number; retur90: number; harga: number | null; stok: number; lpbAkhir: string | null };
const angka = (n: number, d = 0) => n.toLocaleString("id-ID", { maximumFractionDigits: d }), jumlah = <T,>(x: readonly T[], f: (r: T) => number) => x.reduce((n, r) => n + f(r), 0);
const RENTANG = ["28h", "28h-1", "28h-2", "28h-3"] as const, NOL = (dari: string, sampai: string): Angka => ({ dari, sampai, dpp: 0, bruto: 0, dppPokok: 0, pokok: 0, toko: 0, barang: 0, retur: 0, pembelian: null });
/** Stok barang itu cukup untuk sekian hari; null = tidak terjual 28 hari terakhir. */
export const hariBarang = (b: Pick<BarangIni, "stok" | "qty28">) => (b.qty28 > 0 ? Math.floor(b.stok / (b.qty28 / 28) + 1e-9) : null);
const menumpuk = (b: BarangIni) => { const h = hariBarang(b); return b.stok > 0 && (h === null || h > BATAS.stokBanyak); };

// ---------------------------------------------------------------- semua principal sekaligus
type Utang = { nomor: string; pemasok: string; jatuhTempo: string; sisa: number };
export type IsiPrincipal = { code: string; nama: string; aktif: boolean; angka: Map<string, Angka>; barang: BarangIni[]; fakta: Fakta; utang: Utang[]; /** Retur ke principal yang belum dipotongkan dari tagihannya di Accurate (sisanya minus). */ retur: Utang[]; /** Nilainya, tanpa yang lewat BATAS_KAS.utangLama hari, sama seperti utangnya; `utang` belum dikurangi ini. */ kredit: number; pesanan: RingkasPesanan[]; sumber: SumberIni[] };
export type Semua = { peta: Peta; per: Map<string, IsiPrincipal>; /** Hari terakhir yang dihitung dan kapan dihitung. null = belum pernah. */ sampai: string | null; pada: string | null; /** Pembelian baru terbaca sejak tanggal ini. */ lpbSejak: string | null; klaim: Awaited<ReturnType<typeof klaimTerbaca>>; biaya: Biaya | null; total: Map<string, Angka>; dana: IsiDana };
export async function muatSemua(hariIni: string): Promise<Semua> {
    const [peta, a, b, utang, terbaca, klaim, dana, pesanan, kasus, retur, [lpb], biaya] = await Promise.all([
        muatPeta(),
        baris<Omit<Angka, "pembelian"> & { principal: string; periode: string; pembelian: number; pada: string }>(sql`SELECT principal, periode, dari::text AS dari, sampai::text AS sampai, dpp::float8 AS dpp, bruto::float8 AS bruto, dpp_pokok::float8 AS "dppPokok", pokok::float8 AS pokok, toko, barang, retur::float8 AS retur, pembelian::float8 AS pembelian, dihitung_pada AS pada FROM principal_angka`),
        baris<BarangIni & { principal: string }>(sql`SELECT item_no AS "itemNo", principal, nama, dpp28::float8 AS dpp28, dpp28_lalu::float8 AS "dpp28Lalu", qty28::float8 AS qty28, toko28, toko_berhenti AS "tokoBerhenti", dpp90::float8 AS dpp90, retur90::float8 AS retur90, harga::float8 AS harga, stok::float8 AS stok, lpb_akhir::text AS "lpbAkhir" FROM principal_barang`),
        baris<Utang>(sql`SELECT nomor, pemasok, jatuh_tempo::text AS "jatuhTempo", sisa::float8 AS sisa FROM kas_utang WHERE sisa <> 0 ORDER BY jatuh_tempo, nomor`), klaimTerbaca(hariIni),
        baris<{ principal: string; jenis: string; rentang: number; nilai: number }>(sql`SELECT principal, jenis, ((${hariIni}::date - 1 - tanggal) / 28)::int AS rentang, sum(nilai)::float8 AS nilai FROM dana_baris WHERE tanggal < ${hariIni}::date AND tanggal >= ${hariIni}::date - 112 AND principal <> '' GROUP BY 1, 2, 3`),
        muatSumber(hariIni), daftarPesanan(hariIni, { id: "", nama: "", catat: false, atur: false, harga: false }),
        baris<{ principal: string; terbuka: number; lewat: number }>(sql`SELECT principal, (count(*) FILTER (WHERE status <> 'selesai'))::int AS terbuka, (count(*) FILTER (WHERE status <> 'selesai' AND tenggat_selesai < now()))::int AS lewat FROM kasus WHERE principal <> '' GROUP BY 1`),
        baris<{ semua: number; baca: number }>(sql`SELECT count(*)::int AS semua, count(b.retur_id)::int AS baca FROM sales_return r LEFT JOIN retur_barang b ON b.retur_id = r.id AND abs(b.total - coalesce(r.total_amount, 0)) < 0.01 WHERE to_date(r.trans_date, 'DD/MM/YYYY') >= ${hariIni}::date - 90`),
        baris<{ t: string | null }>(sql`SELECT min(tanggal)::text AS t FROM gudang_lpb`), muatBiaya()]);
    const lpbSejak = lpb?.t ?? null, per = new Map<string, IsiPrincipal>(), total = new Map<string, Angka>(), r28 = a.find((x) => x.periode === "28h"), sampai = r28?.sampai ?? null;
    const kelompok = <T,>(x: readonly T[], kode: (r: T) => string | null) => { const m = new Map<string, T[]>(); for (const r of x) { const k = kode(r); if (k) m.set(k, [...m.get(k) ?? [], r]); } return m; };
    const angkaPer = kelompok(a, (x) => x.principal), utangPer = kelompok(utang, (x) => peta.kode(x.pemasok)), klaimPer = kelompok(klaim, (x) => x.principal), pesananPer = kelompok(pesanan.rows, (x) => peta.kode(x.pemasok)), kasusPer = kelompok(kasus, (x) => peta.kode(x.principal)), danaPer = kelompok(dana.sumber, (x) => x.principal), barangPer = new Map<string, BarangIni[]>();
    for (const { principal, ...x } of b) { const l = barangPer.get(principal); if (l) l.push(x); else barangPer.set(principal, [x]); }
    for (const x of a) { const t = total.get(x.periode) ?? NOL(x.dari, x.sampai); for (const k of ["dpp", "bruto", "dppPokok", "pokok", "retur"] as const) t[k] += x[k]; total.set(x.periode, t); }
    // Rentang yang seluruh perusahaannya tanpa penjualan berarti datanya belum ada.
    const terisi = RENTANG.findIndex((k) => !((total.get(k)?.dpp ?? 0) > 0)), berdata = RENTANG.slice(0, terisi < 0 ? RENTANG.length : terisi), rentangTotal = berdata.map((k) => total.get(k)!), gantiTotal = RENTANG.map((_, i) => jumlah(klaim.filter((x) => x.jenis === "beli" && x.rentang === i), (x) => x.nilai)), marginSemua = untungKlaim(rentangTotal, terbaca.lengkap ? gantiTotal : null), returTerbaca = retur[0]?.semua ? retur[0].baca / retur[0].semua : null;
    for (const p of peta.principal.values()) {
        // Pembelian sebelum LPB pertama yang tersimpan bukan nol, melainkan belum terbaca.
        const n = new Map((angkaPer.get(p.code) ?? []).map((x): [string, Angka] => [x.periode, { dari: x.dari, sampai: x.sampai, dpp: x.dpp, bruto: x.bruto, dppPokok: x.dppPokok, pokok: x.pokok, toko: x.toko, barang: x.barang, retur: x.retur, pembelian: lpbSejak && x.dari >= lpbSejak ? x.pembelian : null }]));
        const milik = barangPer.get(p.code) ?? [], tagihan = utangPer.get(p.code) ?? [], u = tagihan.filter((x) => x.sisa > 0), kl = klaimPer.get(p.code) ?? [], ps = pesananPer.get(p.code) ?? [], ks = kasusPer.get(p.code), s = danaPer.get(p.code) ?? [], masih = (x: Utang) => x.jatuhTempo >= tambahHari(hariIni, -BATAS_KAS.utangLama), berlaku = u.filter(masih), kembali = tagihan.filter((x) => x.sisa < 0);
        if (!p.aktif && !milik.some((x) => x.dpp90 > 0 || x.stok > 0) && !u.length) continue;
        const klaimIni = (jenis: string) => RENTANG.map((_, i) => jumlah(kl.filter((x) => x.jenis === jenis && x.rentang === i), (x) => x.nilai)), jalan = ps.filter((x) => masihDitunggu(x.keadaan)), hampir = s.filter((x) => x.aktif && x.masa === "hampir" && x.buku.tersedia > 0);
        const rentang = berdata.map((k) => { const { dari, sampai: s2 } = total.get(k)!; return n.get(k) ?? { ...NOL(dari, s2), pembelian: lpbSejak && dari >= lpbSejak ? 0 : null }; });
        while (rentang.length && rentang[rentang.length - 1].dpp === 0) rentang.pop();
        const fakta: Fakta = {
            rentang, total: RENTANG.map((k) => total.get(k)?.dpp ?? 0), marginSemua,
            stok: { nilai: jumlah(milik, (x) => x.stok * (x.harga ?? 0)), barang: milik.filter((x) => x.stok > 0).length, tanpaHarga: milik.filter((x) => x.stok > 0 && x.harga === null).length, menumpuk: jumlah(milik.filter(menumpuk), (x) => x.stok * (x.harga ?? 0)) },
            utang: utang.length ? { nilai: jumlah(berlaku, (x) => x.sisa), lewat: jumlah(berlaku.filter((x) => x.jatuhTempo < hariIni), (x) => x.sisa), faktur: berlaku.length } : null,
            klaim: terbaca.lengkap ? { toko: klaimIni("toko"), ganti: klaimIni("beli") } : null,
            dana: s.length ? { tersedia: jumlah(s.filter((x) => x.aktif), (x) => x.buku.tersedia), hampir: hampir.length ? { nilai: jumlah(hampir, (x) => x.buku.tersedia), berakhir: hampir.map((x) => x.berakhir).sort()[0] } : null, kurang: jumlah(s, (x) => jumlah(Object.values(x.kurang), (v) => v)) } : null,
            pesanan: ps.length ? { jalan: jalan.length, telat: jalan.filter((x) => x.telat > 0).length, hari: Math.max(0, ...jalan.map((x) => x.telat)) } : null,
            kasus: ks ? { terbuka: jumlah(ks, (x) => x.terbuka), lewat: jumlah(ks, (x) => x.lewat) } : null,
            retur: milik.filter((x) => x.retur90 >= BATAS.returNilai && x.dpp90 > 0 && x.retur90 / x.dpp90 >= BATAS.retur).sort((x, y) => y.retur90 - x.retur90).map((x) => ({ nama: x.nama, bagian: x.retur90 / x.dpp90, nilai: x.retur90 })), returTerbaca,
        };
        per.set(p.code, { code: p.code, nama: p.nama, aktif: p.aktif, angka: n, barang: milik, fakta, utang: u, retur: kembali, kredit: Math.abs(jumlah(kembali.filter(masih), (x) => x.sisa)), pesanan: ps, sumber: s });
    }
    return { peta, per, sampai, pada: r28 ? String(new Date(a[0].pada).toISOString()) : null, lpbSejak, klaim: terbaca, biaya, total, dana };
}

/** Keadaan dana hanya untuk akun yang boleh melihat dana atau angka. */
const terlihat = (f: Fakta, h: Hak): Fakta => (h.dana || h.angka ? f : { ...f, dana: null });

// ---------------------------------------------------------------- daftar (Q251, Q253)
export type BarisDaftar = { code: string; nama: string; dpp28: number; tumbuh: number | null; toko: number; hariStok: number | null; sehat: Sehat[]; kondisi: Kondisi[] };
export function daftarPrincipal(s: Semua, h: Hak): BarisDaftar[] {
    return [...s.per.values()].map((p) => ({ code: p.code, nama: p.nama, dpp28: p.fakta.rentang[0]?.dpp ?? 0, tumbuh: pertumbuhan(p.fakta), toko: p.fakta.rentang[0]?.toko ?? 0, hariStok: perputaran(p.fakta).kini, sehat: nilaiSehat(p.fakta, h.angka), kondisi: kondisiPrincipal(terlihat(p.fakta, h), h.angka) })).sort((x, y) => y.dpp28 - x.dpp28 || x.nama.localeCompare(y.nama));
}

// ---------------------------------------------------------------- satu profil (Q249)
export type Isian = { label: string; nilai: string; ket?: string };
export type Tabel = { judul: string; kolom: string[]; /** Nomor kolom yang rata kanan. */ kanan: number[]; baris: string[][]; sisa?: number };
export type IsiBagian = { kode: KodeBagian; nama: string; isi: Isian[]; tabel: Tabel[]; catatan: string[]; tautan?: { label: string; href: string } };
export type Profil = { code: string; nama: string; aktif: boolean; sampai: string | null; pada: string | null; sehat: Sehat[]; kondisi: Kondisi[]; untung: Untung | null; biaya: Biaya | null; negosiasi: Negosiasi[]; bagian: IsiBagian[]; grafik: { bulan: string; dpp: number; penuh: boolean }[]; kesepakatan: Kesepakatan[] };
const MAKS_TABEL = 15;
const tabel = (judul: string, kolom: string[], kanan: number[], isi: string[][]): Tabel[] => (isi.length ? [{ judul, kolom, kanan, baris: isi.slice(0, MAKS_TABEL), ...(isi.length > MAKS_TABEL ? { sisa: isi.length - MAKS_TABEL } : {}) }] : []);
const naik = (kini: number, lalu: number) => (lalu > 0 ? `${kini >= lalu ? "naik" : "turun"} ${teksPersen(Math.abs(kini / lalu - 1))}` : "");
const namaBulan = (k: string) => new Intl.DateTimeFormat("id-ID", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${k}-01T00:00:00Z`));

type Surat = { surat: string; mulai: string | null; akhir: string | null; aktif: boolean; barang: number; hari: number; dpp: number; sebelum: number };
/** Surat promo principal: penjualan harian barangnya selama program dibanding 28 hari sebelum program mulai. */
const programPromo = (nama: readonly string[], sampai: string) => (nama.length ? baris<Surat>(sql`WITH s AS (SELECT surat_program AS surat, min(period_start) AS mulai, max(period_end) AS akhir, bool_or(active) AS aktif, array_agg(DISTINCT item_code) AS kode, count(DISTINCT item_code)::int AS barang FROM promo_rule WHERE principal = ANY(${larik(nama)}::text[]) AND surat_program <> '' GROUP BY 1),
        b AS (SELECT * FROM s WHERE akhir >= ${sampai}::date - 60 AND mulai <= ${sampai}::date ORDER BY mulai DESC LIMIT 20)
        SELECT b.surat, b.mulai::text AS mulai, b.akhir::text AS akhir, b.aktif, b.barang, (least(b.akhir, ${sampai}::date) - b.mulai + 1)::int AS hari, coalesce(j.dpp, 0)::float8 AS dpp, coalesce(j.sebelum, 0)::float8 AS sebelum
        FROM b LEFT JOIN LATERAL (SELECT sum(o.dpp) FILTER (WHERE o.tanggal >= b.mulai) AS dpp, sum(o.dpp) FILTER (WHERE o.tanggal < b.mulai) AS sebelum FROM omzet_barang_hari o WHERE o.tanggal BETWEEN b.mulai - 28 AND least(b.akhir, ${sampai}::date) AND o.item_no = ANY(b.kode)) j ON true ORDER BY b.mulai DESC, b.surat`) : Promise.resolve([]));
const larik = (x: readonly string[]) => `{${x.map((n) => JSON.stringify(n)).join(",")}}`;

export async function profilPrincipal(code: string, hariIni: string, h: Hak, s?: Semua): Promise<Profil | null> {
    const semua = s ?? await muatSemua(hariIni), p = semua.per.get(code);
    if (!p) return null;
    const { fakta: f } = p, a = f.rentang[0] ?? null, b = p.angka.get("28h-1") ?? null, bulanIni = hariIni.slice(0, 7), sampai = semua.sampai ?? tambahHari(hariIni, -1), kini = [...p.angka].filter(([k]) => /^\d{4}-\d{2}$/.test(k)).sort(([x], [y]) => x.localeCompare(y)), bulan = p.angka.get(bulanIni) ?? null;
    // Nama yang dipakai tabel lain untuk principal ini, dikenali dengan cara yang sama.
    const milikKode = (nama: string) => semua.peta.kode(nama) === code, bolehDana = h.dana || h.angka;
    const [targetSemua, kiriman, suratNama, klaimBaris, klaimKita, bayar, terima, exp, pajak, dokumen, jejak, padanan, kesepakatan] = await Promise.all([
        baris<{ nama: string; target: number; toko: number }>(sql`SELECT principle AS nama, coalesce(sum(target_toko) FILTER (WHERE target_toko > 0), 0)::float8 AS target, count(DISTINCT cust_code)::int AS toko FROM jks_master WHERE is_active GROUP BY 1`),
        baris<{ lpb: number; akhir: string | null }>(sql`SELECT count(DISTINCT g.lpb_id)::int AS lpb, max(g.tanggal)::text AS akhir FROM gudang_lpb g JOIN principal_barang b ON b.item_no = g.item_no WHERE b.principal = ${code} AND g.tanggal >= ${hariIni}::date - 28`),
        baris<{ n: string }>(sql`SELECT DISTINCT principal AS n FROM promo_rule`),
        baris<{ jenis: string; nomor: string; tanggal: string; pihak: string; faktur: string; nilai: number; ket: string }>(sql`SELECT jenis, nomor, tanggal::text AS tanggal, pihak, faktur, nilai::float8 AS nilai, ket FROM dana_baris WHERE principal = ${code} AND tanggal >= ${hariIni}::date - 112 ORDER BY tanggal DESC, nomor DESC`),
        baris<{ no: string; status: string; total: number; dibayar: number; dikirim: string | null }>(sql`SELECT coalesce(no_claim, claim_workflow_no) AS no, status, total_claim AS total, total_paid AS dibayar, submitted_to_principal_at::date::text AS dikirim FROM claim_workflow WHERE principle_code = ${code} AND EXISTS (SELECT 1 FROM off_batch o WHERE o.id = off_batch_id AND coalesce(o.created_by, '') <> 'dummy-spv') ORDER BY created_at DESC LIMIT 200`),
        baris<{ nomor: string; tanggal: string; pemasok: string; nilai: number }>(sql`SELECT nomor, tanggal::text AS tanggal, pemasok, nilai::float8 AS nilai FROM kas_bayar WHERE tanggal >= ${hariIni}::date - 90 ORDER BY tanggal DESC, nomor DESC`),
        baris<{ nomor: string; tanggal: string; barang: number; nilai: number }>(sql`SELECT g.nomor, g.tanggal::text AS tanggal, count(DISTINCT g.item_no)::int AS barang, sum(g.jumlah * coalesce(g.harga, 0))::float8 AS nilai FROM gudang_lpb g JOIN principal_barang b ON b.item_no = g.item_no WHERE b.principal = ${code} AND g.tanggal >= ${hariIni}::date - 60 GROUP BY 1, 2 ORDER BY 2 DESC, 1 DESC LIMIT 100`),
        baris<{ nama: string; kedaluwarsa: string; gudang: string; sisa: number }>(sql`SELECT b.nama, g.kedaluwarsa::text AS kedaluwarsa, g.gudang, sum(g.sisa)::float8 AS sisa FROM gudang_isi g JOIN principal_barang b ON b.item_no = g.item_no WHERE b.principal = ${code} AND NOT g.tutup AND g.sisa > 0 AND g.kedaluwarsa <= ${hariIni}::date + 180 GROUP BY 1, 2, 3 ORDER BY 2 LIMIT 100`),
        baris<{ no: string; jenis: string; oleh: string; pada: string }>(sql`SELECT DISTINCT ON (r.claim_submission_id) coalesce(w.no_claim, w.claim_workflow_no) AS no, r.jenis, coalesce(r.oleh_nama, r.oleh) AS oleh, to_char(r.pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS pada FROM claim_tax_review r JOIN claim_workflow w ON w.id = r.claim_workflow_id WHERE w.principle_code = ${code} ORDER BY r.claim_submission_id, r.pada DESC, r.id DESC LIMIT 200`),
        baris<{ principal: string; nama: string; berkas: string; pada: string | null; sah: boolean }>(sql`SELECT principal, surat_program AS nama, file_name AS berkas, to_char(uploaded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS pada, confirmed AS sah FROM promo_letter_approval ORDER BY uploaded_at DESC NULLS LAST LIMIT 1000`),
        baris<{ pada: string; oleh: string; isi: string }>(sql`SELECT to_char(pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS pada, oleh, isi FROM (
            SELECT dibuat_pada AS pada, dibuat_nama AS oleh, 'Mencatat sumber dana ' || nama AS isi FROM dana_sumber WHERE ${bolehDana} AND principal = ${code}
            UNION ALL SELECT m.pada, m.oleh_nama, 'Mencatat ' || m.jenis || '|' || s.nama FROM dana_mutasi m JOIN dana_sumber s ON s.id = m.sumber_id WHERE ${bolehDana} AND s.principal = ${code}
            UNION ALL SELECT p.putus_pada, p.putus_nama, 'Pemindahan dana dari ' || s.nama || ' ' || p.status FROM dana_pindah p JOIN dana_sumber s ON s.id = p.dari_id WHERE ${bolehDana} AND s.principal = ${code} AND p.putus_pada IS NOT NULL AND p.status <> 'batal'
            UNION ALL SELECT dibuat_pada, dibuat_nama, 'Menulis kesepakatan ' || judul FROM principal_kesepakatan WHERE principal = ${code}
            UNION ALL SELECT konfirmasi_pada, konfirmasi_nama, 'Mengonfirmasi kesepakatan ' || judul FROM principal_kesepakatan WHERE principal = ${code} AND konfirmasi_pada IS NOT NULL
            UNION ALL SELECT l.waktu, l.aktor, 'Mengubah Data Principal' FROM principal_log l JOIN principal r ON r.id = l.principal_id WHERE r.code = ${code}) x ORDER BY pada DESC LIMIT 40`),
        baris<{ principal: string; kind: string; n: number }>(sql`SELECT principal, kind, count(*)::int AS n FROM principal_mapping GROUP BY 1, 2`), daftarKesepakatan(hariIni, code)]);
    const target = targetSemua.filter((x) => milikKode(x.nama) && x.target > 0), nilaiTarget = jumlah(target, (x) => x.target), surat = await programPromo(suratNama.map((x) => x.n).filter(milikKode), sampai), kepada = (x: { pemasok: string }) => milikKode(x.pemasok), bayarIni = bayar.filter(kepada), padan = padanan.filter((x) => milikKode(x.principal)), dokumenIni = dokumen.filter((x) => milikKode(x.principal));
    const toko = klaimBaris.filter((x) => x.jenis === "toko"), ganti = klaimBaris.filter((x) => x.jenis === "beli"), belumSelesai = klaimKita.filter((x) => x.total - x.dibayar > 1), tolak = klaimKita.filter((x) => /reject|tolak|cancel/i.test(x.status)), putar = perputaran(f), dana = p.sumber, buku = jumlahBuku(dana.filter((x) => x.aktif).map((x) => x.buku));
    // Nol yang datanya belum selesai dibaca disebut belum terbaca, bukan Rp 0.
    const uang = (n: number) => rupiah(n), belumBaca = (n: number, kurang: boolean) => (n === 0 && kurang ? "Belum terbaca" : rupiah(n)), returSebagian = returKurang(f.returTerbaca), klaimSebagian = !semua.klaim.lengkap, klaimBelum = semua.klaim.lengkap ? [] : [`Klaim di Accurate baru terbaca ${semua.klaim.hari} dari ${semua.klaim.semua} hari. Angkanya belum lengkap.`], bagian: IsiBagian[] = [];
    const tambah = (kode: KodeBagian, isi: (Isian | false | null)[], x: Partial<Pick<IsiBagian, "tabel" | "catatan" | "tautan">> = {}) => bagian.push({ kode, nama: BAGIAN_PROFIL[kode], isi: isi.filter((y): y is Isian => Boolean(y)), tabel: x.tabel ?? [], catatan: x.catatan ?? [], ...(x.tautan ? { tautan: x.tautan } : {}) });
    const TANPA_ANGKA = "Nilai rupiahnya hanya tampil untuk akun yang boleh melihat angka keuntungan dan utang.";

    tambah("penjualan", [a && { label: "28 hari terakhir", nilai: uang(a.dpp), ket: b ? naik(a.dpp, b.dpp) + " dari 28 hari sebelumnya" : undefined }, bulan && { label: `Bulan ini sampai ${tanggal(bulan.sampai)}`, nilai: uang(bulan.dpp) },
        nilaiTarget > 0 && { label: "Target JKS", nilai: uang(nilaiTarget), ket: bulan ? `tercapai ${teksPersen(bulan.dpp / nilaiTarget)}` : undefined }, a && { label: "Toko yang membeli", nilai: angka(a.toko), ket: b ? naik(a.toko, b.toko) : undefined }, a && { label: "Barang yang terjual", nilai: angka(a.barang) },
        a && f.total[0] > 0 && { label: "Bagian dari seluruh penjualan", nilai: teksPersen(a.dpp / f.total[0]) }], {
        tabel: [...tabel("Penjualan tiap bulan", ["Bulan", "Penjualan", "Toko", "Barang"], [1, 2, 3], [...kini].reverse().map(([k, x]) => [k === bulanIni ? `${namaBulan(k)} sampai ${tanggal(x.sampai)}` : namaBulan(k), uang(x.dpp), angka(x.toko), angka(x.barang)])),
            ...tabel("Barang dengan penjualan terbesar, 28 hari", ["Barang", "Penjualan", "28 hari sebelumnya", "Toko", "Toko berhenti"], [1, 2, 3, 4], [...p.barang].filter((x) => x.dpp28 > 0).sort((x, y) => y.dpp28 - x.dpp28).map((x) => [x.nama, uang(x.dpp28), uang(x.dpp28Lalu), angka(x.toko28), angka(x.tokoBerhenti)]))],
        catatan: [target.length ? `Target dari JKS ${target.map((x) => x.nama).join(", ")}. Toko di JKS gabungan (MIX) tidak ikut targetnya, sedangkan penjualannya ikut.` : "Target principal ini belum ada sendiri di JKS, atau masih digabung di JKS MIX.", "Penjualan belum termasuk PPN dan belum dikurangi retur."] });
    const mulaiBeli = semua.lpbSejak;
    tambah("pembelian", [a && a.pembelian !== null && h.angka && { label: "Dibeli 28 hari terakhir", nilai: uang(a.pembelian), ket: b && b.pembelian !== null ? naik(a.pembelian, b.pembelian) + " dari 28 hari sebelumnya" : undefined }, { label: "LPB 28 hari terakhir", nilai: mulaiBeli ? angka(kiriman[0]?.lpb ?? 0) : "Belum terbaca", ket: kiriman[0]?.akhir ? `terakhir ${tanggal(kiriman[0].akhir)}` : undefined },
        f.pesanan && { label: "Pesanan berjalan", nilai: angka(f.pesanan.jalan), ket: f.pesanan.telat ? `${f.pesanan.telat} lewat janji` : "tidak ada yang lewat janji" }, p.pesanan.length > 0 && { label: "Pesanan yang barangnya kurang", nilai: angka(p.pesanan.filter((x) => x.keadaan === "sebagian").length) }], {
        tabel: [...tabel("Pesanan yang belum lengkap", ["Pesanan", "Tanggal", "Dijanjikan", "Terlambat", "Barang belum datang"], [3, 4], p.pesanan.filter((x) => masihDitunggu(x.keadaan)).map((x) => [x.nomor, tanggal(x.tanggal), x.janji ? tanggal(x.janji) : "Belum dijanjikan", x.telat ? `${x.telat} hari` : "-", angka(x.barangSisa)])),
            ...tabel("Penerimaan 60 hari terakhir", ["LPB", "Tanggal", "Barang", ...(h.angka ? ["Nilai"] : [])], [2, 3], terima.map((x) => [x.nomor, tanggal(x.tanggal), angka(x.barang), ...(h.angka ? [uang(x.nilai)] : [])]))],
        catatan: [...(p.pesanan.length ? [] : ["Belum ada pesanan principal ini yang dicatat di Pembelian, jadi kekurangan dan keterlambatan kirim belum bisa dihitung."]), ...(mulaiBeli ? [`Penerimaan terbaca sejak ${tanggal(mulaiBeli)}.`] : [])], tautan: { label: "Buka Pembelian", href: "/pembelian" } });
    const terlalu = (x: Utang) => x.jatuhTempo < tambahHari(hariIni, -BATAS_KAS.utangLama), lama = p.utang.filter(terlalu), returLama = p.retur.filter(terlalu);
    tambah("keuangan", h.angka ? [f.utang ? { label: "Utang belum dibayar", nilai: uang(f.utang.nilai), ket: `${angka(f.utang.faktur)} faktur` } : { label: "Utang belum dibayar", nilai: "Belum terbaca" }, f.utang && { label: "Sudah lewat jatuh tempo", nilai: uang(f.utang.lewat) }, p.kredit > 0 && { label: "Retur yang belum dipotongkan", nilai: uang(p.kredit), ket: "mengurangi utang bila dipotongkan di Accurate" }, bayar.length ? { label: "Dibayar 90 hari terakhir", nilai: uang(jumlah(bayarIni, (x) => x.nilai)), ket: `${angka(bayarIni.length)} pembayaran` } : { label: "Dibayar 90 hari terakhir", nilai: "Belum terbaca" },
        semua.klaim.lengkap && { label: "Klaim yang dipotong dari pembayaran", nilai: uang(jumlah(ganti, (x) => x.nilai)), ket: "16 minggu terakhir" }, f.utang && { label: "Uang di stok dikurangi utang", nilai: uang(f.stok.nilai - f.utang.nilai + p.kredit), ket: p.kredit > 0 ? "menurut harga beli terakhir, retur sudah diperhitungkan" : "menurut harga beli terakhir" }] : [], {
        tabel: h.angka ? [...tabel("Tagihan yang paling dekat jatuh tempo", ["Faktur pembelian", "Jatuh tempo", "Sisa"], [2], p.utang.filter((x) => !lama.includes(x)).map((x) => [x.nomor, tanggal(x.jatuhTempo), uang(x.sisa)])), ...tabel("Pembayaran terakhir", ["Pembayaran", "Tanggal", "Nilai"], [2], bayarIni.map((x) => [x.nomor, tanggal(x.tanggal), uang(x.nilai)]))] : [],
        catatan: [...(h.angka ? [] : [TANPA_ANGKA]), ...(h.angka && lama.length ? [`${angka(lama.length)} faktur ${uang(jumlah(lama, (x) => x.sisa))} lewat lebih dari ${BATAS_KAS.utangLama} hari dan tidak dihitung. Cocokkan dulu dengan principal, mungkin sudah dibayar tetapi belum dicatat.`] : []), ...(h.angka && returLama.length ? [`${angka(returLama.length)} retur ${uang(-jumlah(returLama, (x) => x.sisa))} belum dipotongkan lebih dari ${BATAS_KAS.utangLama} hari dan tidak dihitung.`] : [])], ...(h.angka ? { tautan: { label: "Buka Kas dan Bank", href: "/kas-bank?bagian=bayar" } } : {}) });
    tambah("klaim", bolehDana ? [{ label: "Kwitansi promo toko", nilai: belumBaca(jumlah(toko, (x) => x.nilai), klaimSebagian), ket: "16 minggu terakhir" }, { label: "Diganti principal", nilai: belumBaca(jumlah(ganti, (x) => x.nilai), klaimSebagian), ket: "dipotong dari pembayaran, 16 minggu" }, klaimKita.length > 0 && { label: "Pengajuan klaim di AccAPI", nilai: angka(klaimKita.length), ket: `${angka(belumSelesai.length)} belum dibayar penuh` }, klaimKita.length > 0 && { label: "Ditolak atau dibatalkan", nilai: angka(tolak.length) }] : [], {
        tabel: bolehDana ? [...tabel("Klaim yang belum dibayar penuh", ["Klaim", "Status", "Dikirim", "Sisa"], [3], belumSelesai.map((x) => [x.no, x.status, x.dikirim ? tanggal(x.dikirim) : "Belum dikirim", uang(x.total - x.dibayar)])), ...tabel("Diganti lewat potongan pembayaran", ["Pembayaran", "Tanggal", "Keterangan", "Nilai"], [3], ganti.map((x) => [x.nomor, tanggal(x.tanggal), x.ket || "Tanpa keterangan", uang(x.nilai)])),
            ...tabel("Kwitansi promo toko", ["Pelunasan", "Tanggal", "Toko", "Nilai"], [3], toko.map((x) => [x.nomor, tanggal(x.tanggal), x.pihak, uang(x.nilai)]))] : [],
        catatan: [...(bolehDana ? klaimBelum : [TANPA_ANGKA]), ...(klaimKita.length ? [] : ["Belum ada klaim principal ini di Claim Workflow, jadi lamanya proses dan penolakannya belum bisa dihitung."]), "Penggantian principal tidak menyebutkan kwitansi mana yang diganti, jadi keduanya tidak dikurangkan satu sama lain."], tautan: { label: "Buka Claim Workflow", href: "/claim-workflow" } });
    tambah("dana", bolehDana && dana.length ? [{ label: "Dana tersedia", nilai: uang(buku.tersedia) }, { label: "Sudah terpakai", nilai: uang(buku.realisasi) }, { label: "Dicadangkan", nilai: uang(buku.cadang), ket: "disetujui OM, belum dibayar" }, { label: "Masih direncanakan", nilai: uang(buku.rencana) }, f.dana!.kurang > 0 && { label: "Kekurangan dana", nilai: uang(f.dana!.kurang) }] : [], {
        tabel: bolehDana ? tabel("Sumber dana", ["Nama", "Masa pakai", "Keadaan", "Tersedia"], [3], dana.map((x) => [x.nama, `${tanggal(x.mulai)} sampai ${tanggal(x.berakhir)}`, x.aktif ? MASA[x.masa].label : "Ditutup", uang(x.buku.tersedia)])) : [], catatan: dana.length ? (bolehDana ? [] : [TANPA_ANGKA]) : ["Belum ada sumber dana principal ini yang dicatat."], tautan: { label: "Buka Dana Marketing", href: `/dana-marketing?principal=${encodeURIComponent(code)}` } });
    const banyak = p.barang.filter(menumpuk).sort((x, y) => y.stok * (y.harga ?? 0) - x.stok * (x.harga ?? 0)), habis = p.barang.filter((x) => x.dpp28 > 0 && (hariBarang(x) ?? 0) < BATAS.stokTipis).sort((x, y) => y.dpp28 - x.dpp28), tua = p.barang.filter((x) => x.stok > 0 && x.lpbAkhir !== null && x.lpbAkhir < tambahHari(hariIni, -60));
    const teksHari = (x: BarangIni) => { const n = hariBarang(x); return n === null ? "Tidak terjual" : `${angka(n)} hari`; };
    tambah("persediaan", [{ label: "Stok cukup untuk", nilai: putar.kini === null ? "Belum bisa dihitung" : `${angka(putar.kini)} hari`, ket: putar.lalu === null ? undefined : `28 hari yang lalu ${angka(putar.lalu)} hari` }, h.angka && { label: "Nilai stok", nilai: uang(f.stok.nilai), ket: "menurut harga beli terakhir" }, { label: "Barang berstok", nilai: angka(f.stok.barang) }, { label: "Barang menumpuk", nilai: angka(banyak.length), ket: `cukup lebih dari ${BATAS.stokBanyak} hari` }, { label: "Barang hampir habis", nilai: angka(habis.length), ket: `kurang dari ${BATAS.stokTipis} hari` }, { label: "Terakhir datang lebih dari 60 hari", nilai: angka(tua.length) }], {
        tabel: [...tabel("Hampir habis", ["Barang", "Stok", "Cukup untuk", "Penjualan 28 hari"], [1, 2, 3], habis.map((x) => [x.nama, angka(x.stok), teksHari(x), uang(x.dpp28)])), ...tabel("Menumpuk", ["Barang", "Stok", "Cukup untuk", ...(h.angka ? ["Nilai"] : [])], [1, 2, 3], banyak.map((x) => [x.nama, angka(x.stok), teksHari(x), ...(h.angka ? [x.harga === null ? "Harga belum ada" : uang(x.stok * x.harga)] : [])])),
            ...tabel("Kedaluwarsa dalam 6 bulan", ["Barang", "Tanggal", "Gudang", "Sisa"], [3], exp.map((x) => [x.nama, tanggal(x.kedaluwarsa), x.gudang, angka(x.sisa)]))],
        catatan: [...(exp.length ? [] : ["Belum ada tanggal kedaluwarsa barang principal ini yang dicatat Gudang."]), ...(h.angka && f.stok.tanpaHarga ? [`${angka(f.stok.tanpaHarga)} barang belum punya harga beli, jadi nilainya belum ikut.`] : []), "Stok semua gudang, dalam satuan terkecil."], tautan: { label: "Buka Gudang", href: "/gudang" } });
    const d28 = a ? potongan(a) : null;
    tambah("promo", [a && d28 !== null && { label: "Potongan harga 28 hari", nilai: uang(Math.max(0, a.bruto - a.dpp)), ket: `${teksPersen(d28)} dari harga jual` }, { label: "Surat program tersimpan", nilai: angka(surat.length), ket: "berlaku dalam 60 hari terakhir" }], {
        tabel: tabel("Hasil program", ["Surat", "Berlaku", "Barang", "Per hari sebelum program", "Per hari selama program"], [2, 3, 4], surat.map((x) => [x.surat, `${x.mulai ? tanggal(x.mulai) : "-"} sampai ${x.akhir ? tanggal(x.akhir) : "-"}`, angka(x.barang), uang(x.sebelum / 28), x.hari > 0 ? uang(x.dpp / x.hari) : "-"])),
        catatan: [surat.length ? "Yang dibandingkan adalah penjualan barang program ke semua toko. Kenaikannya belum tentu karena program." : "Belum ada surat program principal ini di Aturan Promo, jadi hasil programnya belum bisa dinilai."], tautan: { label: "Buka Aturan Promo", href: "/aturan-promo" } });
    const nilaiRetur90 = jumlah(p.barang, (x) => x.retur90), jual90 = jumlah(p.barang, (x) => x.dpp90);
    tambah("retur", [a && { label: "Retur 28 hari terakhir", nilai: belumBaca(a.retur, returSebagian), ket: a.dpp > 0 && !(a.retur === 0 && returSebagian) ? `${teksPersen(a.retur / a.dpp)} dari penjualan` : undefined }, { label: "Retur 90 hari terakhir", nilai: belumBaca(nilaiRetur90, returSebagian), ket: jual90 > 0 && !(nilaiRetur90 === 0 && returSebagian) ? `${teksPersen(nilaiRetur90 / jual90)} dari penjualan` : undefined }, { label: "Barang sering diretur", nilai: angka(f.retur.length), ket: `mulai ${teksPersen(BATAS.retur, 0)} dari penjualannya` }], {
        tabel: tabel("Barang dengan retur terbesar, 90 hari", ["Barang", "Retur", "Dari penjualan"], [1, 2], p.barang.filter((x) => x.retur90 > 0).sort((x, y) => y.retur90 - x.retur90).map((x) => [x.nama, uang(x.retur90), x.dpp90 > 0 ? teksPersen(x.retur90 / x.dpp90) : "Tidak ada penjualan"])),
        catatan: f.returTerbaca !== null && returSebagian ? [`Baru ${teksPersen(f.returTerbaca, 0)} dokumen retur 90 hari terakhir yang rincian barangnya terbaca, jadi retur sebenarnya lebih besar.`] : [] });
    const TAX: Record<string, string> = { kirim: "Menunggu Tax", setujui: "Disetujui Tax", kembalikan: "Dikembalikan Tax" };
    tambah("pajak", pajak.length ? [{ label: "Klaim menunggu Tax", nilai: angka(pajak.filter((x) => x.jenis === "kirim").length) }, { label: "Dikembalikan Tax", nilai: angka(pajak.filter((x) => x.jenis === "kembalikan").length) }, { label: "Disetujui Tax", nilai: angka(pajak.filter((x) => x.jenis === "setujui").length) }] : [], { tabel: tabel("Pemeriksaan pajak klaim", ["Klaim", "Status", "Oleh", "Waktu"], [], pajak.map((x) => [x.no, TAX[x.jenis] ?? x.jenis, x.oleh, waktuWita(new Date(x.pada))])), catatan: [...(pajak.length ? [] : ["Belum ada klaim principal ini yang diperiksa Tax."]), "Faktur pajak pembelian belum disimpan di AccAPI."] });
    tambah("produk", [{ label: "Barang di Accurate", nilai: angka(p.barang.length), ket: "berstok, terjual, atau pernah datang" }, { label: "Terjual 28 hari terakhir", nilai: angka(p.barang.filter((x) => x.dpp28 > 0).length) }, { label: "Kode principal yang dipasangkan", nilai: angka(jumlah(padan.filter((x) => x.kind === "item"), (x) => x.n)) }], {
        tabel: tabel("Daftar barang", ["Kode", "Barang", "Stok", ...(h.angka ? ["Harga beli terakhir"] : [])], [2, 3], [...p.barang].sort((x, y) => y.dpp28 - x.dpp28).map((x) => [x.itemNo, x.nama, angka(x.stok), ...(h.angka ? [x.harga === null ? "Belum ada" : rupiah(x.harga)] : [])])), catatan: ["Kemasan, foto, dan harga jual ada di Pusat Barang."], tautan: { label: "Buka Pusat Barang", href: "/pusat-barang" } });
    const surat2 = [...dokumenIni.map((x) => [`Surat program ${x.nama}`.trim(), x.berkas || "Tanpa berkas", x.pada ? waktuWita(new Date(x.pada)) : "-", x.sah ? "Sudah diperiksa" : "Belum diperiksa"]), ...(bolehDana ? dana.map((x) => [`Bukti dana ${x.nama}`, x.bukti, tanggal(x.mulai), "Dicatat"]) : []), ...kesepakatan.filter((x) => x.status === "berlaku").map((x) => [`Kesepakatan ${JENIS_KESEPAKATAN[x.jenis].toLowerCase()}`, x.judul, tanggal(x.tanggal), "Berlaku"])];
    tambah("dokumen", [{ label: "Surat program", nilai: angka(dokumenIni.length) }, bolehDana && { label: "Bukti dana", nilai: angka(dana.length) }, { label: "Kesepakatan berlaku", nilai: angka(kesepakatan.filter((x) => x.status === "berlaku").length) }], { tabel: tabel("Dokumen", ["Dokumen", "Nama atau nomor", "Tanggal", "Status"], [], surat2), catatan: surat2.length ? [] : ["Belum ada surat, bukti, atau kesepakatan principal ini yang tersimpan."] });
    tambah("aktivitas", [], { tabel: tabel("Aktivitas terakhir", ["Waktu", "Oleh", "Kegiatan"], [], jejak.map((x) => { const [kiri, nama] = x.isi.split("|"), j = kiri.replace("Mencatat ", ""); return [waktuWita(new Date(x.pada)), x.oleh, nama ? `Mencatat ${(JENIS_MUTASI[j as keyof typeof JENIS_MUTASI] ?? j).toLowerCase()} di ${nama}` : x.isi]; })), catatan: jejak.length ? [] : ["Belum ada kegiatan yang dicatat untuk principal ini."] });

    return { code, nama: p.nama, aktif: p.aktif, sampai: semua.sampai, pada: semua.pada, sehat: nilaiSehat(f, h.angka), kondisi: kondisiPrincipal(terlihat(f, h), h.angka), untung: h.angka && a ? hitungUntung(a, f.stok.nilai, f.klaim ? f.klaim.ganti[0] : null, semua.biaya, f.returTerbaca) : null, biaya: h.angka ? semua.biaya : null, negosiasi: h.angka ? bahanNegosiasi(f) : [], bagian,
        grafik: kini.map(([k, x]) => ({ bulan: k, dpp: x.dpp, penuh: k !== bulanIni })), kesepakatan };
}

// ---------------------------------------------------------------- perbandingan (Q252)
export type BarisBanding = { code: string; nama: string; dpp28: number; tumbuh: number | null; bagian: number | null; toko: number; barang: number; hariStok: number | null; potongan: number | null; retur: number | null; /** null = akun ini tidak boleh melihatnya, atau belum bisa dihitung. */ untung: number | null; modal: number | null; putar: number | null };
/** `modal` = nilai stok dikurangi utang yang tersisa sesudah retur; `putar` = untung kotor setahun dibanding nilai stok, supaya principal besar dan kecil bisa dibandingkan. */
export function bandingkan(s: Semua, h: Hak): BarisBanding[] {
    return [...s.per.values()].flatMap((p) => {
        const f = p.fakta, a = f.rentang[0];
        if (!a) return [];
        const m = h.angka ? untungKlaim(f.rentang, f.klaim?.ganti ?? null) : null;
        return [{ code: p.code, nama: p.nama, dpp28: a.dpp, tumbuh: pertumbuhan(f), bagian: bagi(a.dpp, f.total[0]), toko: a.toko, barang: a.barang, hariStok: perputaran(f).kini, potongan: potongan(a), retur: bagi(a.retur, a.dpp), untung: m, modal: h.angka && f.utang ? f.stok.nilai - f.utang.nilai + p.kredit : null, putar: m === null ? null : bagi(jualBersih(f.rentang) * m / f.rentang.length * 13, f.stok.nilai) }];
    }).sort((x, y) => y.dpp28 - x.dpp28);
}
export type BarisWilayah = { wilayah: string; nilai: Record<string, number>; total: number };
/** Penjualan 28 hari terakhir tiap kota menurut JKS tokonya. Toko yang tidak ada di JKS berkumpul di satu baris. */
export async function wilayah(s: Semua): Promise<{ rows: BarisWilayah[] }> {
    if (!s.sampai) return { rows: [] };
    const r = await baris<{ kota: string; principal: string; dpp: number }>(sql`WITH t AS MATERIALIZED (SELECT customer_no, ${tokoSql(sql`customer_no`)} AS toko FROM (SELECT DISTINCT customer_no FROM omzet_barang_hari WHERE tanggal > ${s.sampai}::date - 28 AND tanggal <= ${s.sampai}::date) x),
        j AS MATERIALIZED (SELECT DISTINCT ON (1) ${tokoSql(sql`cust_code`)} AS toko, upper(btrim(kota)) AS kota FROM jks_master WHERE is_active AND btrim(coalesce(kota, '')) <> '' ORDER BY 1, updated_at DESC)
        SELECT coalesce(j.kota, '') AS kota, b.principal, sum(o.dpp)::float8 AS dpp FROM omzet_barang_hari o JOIN principal_barang b ON b.item_no = o.item_no JOIN t ON t.customer_no = o.customer_no LEFT JOIN j ON j.toko = t.toko WHERE o.tanggal > ${s.sampai}::date - 28 AND o.tanggal <= ${s.sampai}::date GROUP BY 1, 2`), per = new Map<string, BarisWilayah>();
    for (const x of r) { const k = x.kota || "Belum ada di JKS", w = per.get(k) ?? { wilayah: k, nilai: {}, total: 0 }; w.nilai[x.principal] = x.dpp; w.total += x.dpp; per.set(k, w); }
    return { rows: [...per.values()].sort((x, y) => Number(x.wilayah === "Belum ada di JKS") - Number(y.wilayah === "Belum ada di JKS") || y.total - x.total) };
}

// ---------------------------------------------------------------- ringkasan tiap jabatan (Q258)
export type ButirRingkas = { judul: string; teks: string; mendesak: boolean; code?: string };
export async function ringkasan(s: Semua, jabatan: Jabatan, jangka: Jangka, hariIni: string, h: Hak): Promise<{ periode: string; butir: ButirRingkas[]; tertutup: string[] }> {
    const [k, l] = JANGKA[jangka].periode, butir: ButirRingkas[] = [], tertutup: string[] = [], semua = [...s.per.values()], kini = s.total.get(k), lalu = s.total.get(l), isi: readonly string[] = JABATAN[jabatan].isi;
    const tulis = (judul: string, teks: string, mendesak = false, code?: string) => butir.push({ judul, teks, mendesak, ...(code ? { code } : {}) }), angkaSaja = (judul: string) => { if (!h.angka) tertutup.push(judul); return h.angka; };
    const ubah = semua.flatMap((p) => { const x = p.angka.get(k), y = p.angka.get(l); return x && y && y.dpp > 0 ? [{ p, beda: x.dpp - y.dpp, x, y }] : []; });
    if (isi.includes("pertumbuhan") && kini && lalu) {
        tulis("Penjualan", `${rupiah(kini.dpp)}, ${naik(kini.dpp, lalu.dpp) || "belum ada pembandingnya"} dari ${rupiah(lalu.dpp)}.`);
        for (const u of [...ubah].sort((x, y) => x.beda - y.beda).slice(0, 3).filter((x) => x.beda < 0)) tulis(`${u.p.nama} turun`, `${rupiah(u.x.dpp)}, ${naik(u.x.dpp, u.y.dpp)}.`, u.x.dpp < u.y.dpp * (1 - BATAS.turunTajam), u.p.code);
        for (const u of [...ubah].sort((x, y) => y.beda - x.beda).slice(0, 2).filter((x) => x.beda > 0)) tulis(`${u.p.nama} naik`, `${rupiah(u.x.dpp)}, ${naik(u.x.dpp, u.y.dpp)}.`, false, u.p.code);
    }
    if (isi.includes("target")) {
        const t = await baris<{ nama: string; target: number }>(sql`SELECT principle AS nama, coalesce(sum(target_toko) FILTER (WHERE target_toko > 0), 0)::float8 AS target FROM jks_master WHERE is_active GROUP BY 1`), per = new Map<string, number>(), akhir = new Date(Date.UTC(+hariIni.slice(0, 4), +hariIni.slice(5, 7), 0)).getUTCDate(), bagianHari = s.sampai?.startsWith(hariIni.slice(0, 7)) ? +s.sampai.slice(8) / akhir : 0;
        for (const x of t) { const c = s.peta.kode(x.nama); if (c && x.target > 0) per.set(c, (per.get(c) ?? 0) + x.target); }
        const jauh = [...per].flatMap(([c, target]) => { const p = s.per.get(c), n = p?.angka.get(hariIni.slice(0, 7))?.dpp ?? 0; return p && bagianHari > 0 && n / target < bagianHari * 0.9 ? [{ p, n, target }] : []; }).sort((x, y) => (y.target * bagianHari - y.n) - (x.target * bagianHari - x.n));
        tulis("Target JKS", bagianHari === 0 ? "Bulan ini belum punya hari yang bisa dihitung." : jauh.length ? `${jauh.length} dari ${per.size} principal tertinggal dari target bulan ini.` : `Semua ${per.size} principal yang punya target sejalan dengan targetnya.`, jauh.length > 0);
        for (const x of jauh.slice(0, 3)) tulis(x.p.nama, `Baru ${teksPersen(x.n / x.target)} dari target ${rupiah(x.target)}, sedangkan bulan ini sudah berjalan ${teksPersen(bagianHari, 0)}.`, false, x.p.code);
    }
    if (isi.includes("toko")) for (const p of semua.map((x) => ({ x, n: jumlah(x.barang.filter((b) => b.dpp28Lalu > 0 && b.tokoBerhenti > 0), (b) => b.tokoBerhenti), utama: [...x.barang].sort((y, z) => z.tokoBerhenti - y.tokoBerhenti)[0] })).filter((y) => y.n > 0).sort((y, z) => z.utama.tokoBerhenti - y.utama.tokoBerhenti).slice(0, 3)) tulis(`Toko berhenti membeli ${p.x.nama}`, `${p.utama.nama} ditinggalkan ${angka(p.utama.tokoBerhenti)} toko yang dulu membelinya.`, false, p.x.code);
    if (isi.includes("retur")) for (const p of semua.filter((x) => x.fakta.retur.length).sort((x, y) => jumlah(y.fakta.retur, (r) => r.nilai) - jumlah(x.fakta.retur, (r) => r.nilai)).slice(0, 3)) tulis(`Retur ${p.nama}`, `${angka(p.fakta.retur.length)} barang sering diretur, terbesar ${p.fakta.retur[0].nama} ${rupiah(p.fakta.retur[0].nilai)} dalam 90 hari.`, false, p.code);
    if (isi.includes("untung") && angkaSaja("keuntungan")) {
        const m = kini ? margin(kini) : null, n = semua.map((p) => ({ p, m: untungKlaim(p.fakta.rentang, p.fakta.klaim?.ganti ?? null) })).filter((x): x is { p: IsiPrincipal; m: number } => x.m !== null).sort((x, y) => x.m - y.m);
        tulis("Untung kotor", kini && m !== null ? `Perkiraan ${rupiah((kini.dpp - kini.retur) * m)} atau ${teksPersen(m)} dari penjualan sesudah retur, sebelum penggantian klaim dan biaya.` : "Belum bisa dihitung karena harga beli belum lengkap.");
        if (n.length) tulis("Untung terkecil", n.slice(0, 3).map((x) => `${x.p.nama} ${teksPersen(x.m)}`).join(", ") + ", sesudah penggantian klaim.", n[0].m <= 0);
        else if (!s.klaim.lengkap) tulis("Untung tiap principal", "Menunggu klaim di Accurate selesai dibaca.");
    }
    if (isi.includes("uang") && angkaSaja("utang")) {
        const u = semua.filter((p) => p.fakta.utang), lewat = jumlah(u, (p) => p.fakta.utang!.lewat), kredit = jumlah(u, (p) => p.kredit), minggu = jumlah(semua.flatMap((p) => p.utang).filter((x) => x.jatuhTempo >= hariIni && x.jatuhTempo <= tambahHari(hariIni, 7)), (x) => x.sisa);
        if (!u.length) tulis("Utang ke principal", "Utang di Accurate belum terbaca.");
        else tulis("Utang ke principal", `${rupiah(jumlah(u, (p) => p.fakta.utang!.nilai))}, ${rupiah(minggu)} jatuh tempo dalam 7 hari.${kredit > 0 ? ` Belum dikurangi retur ${rupiah(kredit)} yang belum dipotongkan.` : ""}`, false);
        if (lewat > 0) tulis("Utang lewat jatuh tempo", `${rupiah(lewat)}, terbesar ${[...u].sort((x, y) => y.fakta.utang!.lewat - x.fakta.utang!.lewat)[0].nama}.`, true);
    }
    if (isi.includes("stok")) {
        const tipis = semua.flatMap((p) => p.barang.filter((x) => x.dpp28 > 0 && (hariBarang(x) ?? 0) < BATAS.stokTipis)), banyak = semua.filter((p) => berhentiTerjual(p.fakta) || (perputaran(p.fakta).kini ?? 0) > BATAS.stokBanyak).sort((x, y) => y.fakta.stok.nilai - x.fakta.stok.nilai);
        tulis("Barang hampir habis", `${angka(tipis.length)} barang yang masih laku cukup kurang dari ${BATAS.stokTipis} hari.`, tipis.length > 0);
        if (banyak.length) tulis("Stok menumpuk", `${banyak.slice(0, 4).map((p) => `${p.nama} ${berhentiTerjual(p.fakta) ? "tidak terjual" : `${angka(perputaran(p.fakta).kini!)} hari`}`).join(", ")}${banyak.length > 4 ? `, dan ${angka(banyak.length - 4)} principal lain` : ""}.${h.angka ? ` Nilai barang yang menumpuk di semua principal ${rupiah(jumlah(semua, (p) => p.fakta.stok.menumpuk))}.` : ""}`);
    }
    if (isi.includes("pesanan")) { const x = semua.filter((p) => p.fakta.pesanan), t = x.filter((p) => p.fakta.pesanan!.telat); tulis("Pesanan ke principal", x.length ? `${angka(jumlah(x, (p) => p.fakta.pesanan!.jalan))} pesanan berjalan${t.length ? `, ${angka(jumlah(t, (p) => p.fakta.pesanan!.telat))} lewat janji: ${t.map((p) => p.nama).slice(0, 4).join(", ")}` : ", tidak ada yang lewat janji"}.` : "Belum ada pesanan yang dicatat di Pembelian.", t.length > 0); }
    if (isi.includes("pembelian") && angkaSaja("pembelian")) { const baca = (x: Angka | undefined) => x !== undefined && s.lpbSejak !== null && x.dari >= s.lpbSejak, n = jumlah(semua, (p) => p.angka.get(k)?.pembelian ?? 0), m = baca(lalu) ? jumlah(semua, (p) => p.angka.get(l)?.pembelian ?? 0) : 0; tulis("Barang yang datang", baca(kini) ? `${rupiah(n)}${m > 0 ? `, ${naik(n, m)}` : ""}.` : s.lpbSejak ? `Penerimaan barang baru terbaca sejak ${tanggal(s.lpbSejak)}.` : "Penerimaan barang di Accurate belum terbaca."); }
    if (isi.includes("kasus")) { const x = semua.filter((p) => p.fakta.kasus?.terbuka); tulis("Kasus principal", x.length ? `${angka(jumlah(x, (p) => p.fakta.kasus!.terbuka))} terbuka, ${angka(jumlah(x, (p) => p.fakta.kasus!.lewat))} lewat batas waktu.` : "Tidak ada kasus principal yang terbuka.", x.some((p) => p.fakta.kasus!.lewat > 0)); }
    if (isi.includes("dana") && (h.dana || h.angka || !tertutup.push("Dana Marketing"))) {
        const x = semua.filter((p) => p.fakta.dana), hampir = x.filter((p) => p.fakta.dana!.hampir), kurang = x.filter((p) => p.fakta.dana!.kurang > 0);
        tulis("Dana Marketing", x.length ? `Tersedia ${rupiah(jumlah(x, (p) => p.fakta.dana!.tersedia))} dari ${angka(x.length)} principal.` : "Belum ada sumber dana yang dicatat.");
        for (const p of hampir.slice(0, 3)) tulis(`Dana ${p.nama} hampir berakhir`, `${rupiah(p.fakta.dana!.hampir!.nilai)} belum terpakai, berakhir ${tanggal(p.fakta.dana!.hampir!.berakhir)}.`, true, p.code);
        for (const p of kurang.slice(0, 3)) tulis(`Dana ${p.nama} kurang`, `Kurang ${rupiah(p.fakta.dana!.kurang)} untuk pengajuan yang sudah masuk.`, true, p.code);
    }
    if (isi.includes("klaim") && (h.dana || h.angka || !tertutup.push("klaim"))) {
        if (!s.klaim.lengkap) tulis("Klaim", `Klaim di Accurate baru terbaca ${s.klaim.hari} dari ${s.klaim.semua} hari.`);
        else { const x = semua.filter((p) => p.fakta.klaim), kt = jumlah(x, (p) => p.fakta.klaim!.toko[0]), kg = jumlah(x, (p) => p.fakta.klaim!.ganti[0]); tulis("Klaim 28 hari terakhir", `Kwitansi promo toko ${rupiah(kt)}, diganti principal ${rupiah(kg)}.`); }
    }
    if (isi.includes("pajak")) { const [x] = await baris<{ n: number }>(sql`SELECT count(*)::int AS n FROM (SELECT DISTINCT ON (claim_submission_id) jenis FROM claim_tax_review ORDER BY claim_submission_id, pada DESC, id DESC) y WHERE jenis = 'kirim'`); tulis("Klaim menunggu Tax", x.n ? `${angka(x.n)} klaim menunggu pemeriksaan.` : "Tidak ada klaim yang menunggu pemeriksaan Tax.", x.n > 0); }
    if (isi.includes("bergantung") && kini && kini.dpp > 0) { const b = semua.map((p) => ({ p, n: (p.angka.get("28h")?.dpp ?? 0) / (s.total.get("28h")?.dpp || 1) })).sort((x, y) => y.n - x.n).slice(0, 3); tulis("Principal terbesar", `${b.map((x) => `${x.p.nama} ${teksPersen(x.n)}`).join(", ")} dari penjualan 28 hari terakhir.`); }
    if (isi.includes("kondisi")) for (const x of semua.flatMap((p) => kondisiPrincipal(terlihat(p.fakta, h), h.angka).map((c) => ({ p, c }))).slice(0, 8)) tulis(`${x.p.nama}: ${x.c.judul.toLowerCase()}`, x.c.bukti, true, x.p.code);
    const a = kini ?? null;
    return { periode: a ? (a.dari === a.sampai ? tanggal(a.sampai) : `${tanggal(a.dari)} sampai ${tanggal(a.sampai)}`) : "", butir: butir.sort((x, y) => Number(y.mendesak) - Number(x.mendesak)), tertutup };
}
