/*
 * Tujuan: Pemeriksaan otomatis atas SEMUA transaksi yang tersalin (owner Q587, Q588, Q596-Q611). Tiap pemeriksaan berdiri sendiri: yang gagal dibaca memakai hasil sebelumnya, tidak dianggap bersih.
 *   Yang sudah tidak cocok lagi dengan syaratnya keluar dari daftar dengan sendirinya; putusan orang disimpan terpisah (uji_putusan) dan hanya berlaku selama isinya sama (`sidik`).
 * Caller: ./jadwal, ./db (batas). Uji: ./periksa-pg.test.ts. Dependensi: ./aturan, ./setelan, lib/buku/{aturan,cermin,jurnal,lihat,setelan,syarat}, lib/rbac. Main Functions: jalankanUji. Side Effects: tulis uji_hasil, sync_state('uji:<kunci>'). Tidak memanggil Accurate.
 */
import { sql, type SQL } from "drizzle-orm";
import { bulanGeser, namaMasa } from "@/lib/buku/aturan";
import { bulanTutup } from "@/lib/buku/cermin";
import { muatJurnal } from "@/lib/buku/jurnal";
import { isiUbahan } from "@/lib/buku/lihat";
import { muatSetelan as setelanBuku } from "@/lib/buku/setelan";
import { kirimanBelumPasti, sebutFaktur } from "@/lib/buku/syarat";
import { db } from "@/lib/db";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { tandai } from "@/lib/gudang/cermin";
import { baris } from "@/lib/gudang/db";
import { rupiah } from "@/lib/laporan-harian/ui";
import { namaSaja } from "@/lib/nama";
import { permissionMapForUser } from "@/lib/rbac";
import { sebabGalat } from "@/lib/sebab-galat";
import { tanggalWita } from "@/lib/tampil";
import { UJI, UJI_SAH, izinBertabrakan, type Hasil, type KunciUji } from "./aturan";
import { muatSetelan } from "./setelan";

const TGL = (k: string) => sql.raw(`to_date(${k}, 'DD/MM/YYYY')`), persen = (n: number) => `${(n * 100).toLocaleString("id-ID", { maximumFractionDigits: 0 })}%`, angka = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 2 });
const tokonya = (nama: string, kode: string) => (nama && nama !== kode ? `${namaSaja(nama)} (${kode})` : kode);
type Bahan = { hariIni: string; batas: number };
const h = (x: Omit<Hasil, "sidik" | "tautan"> & { sidik?: string; tautan?: string | null }): Hasil => ({ tautan: null, ...x, sidik: x.sidik ?? String(x.nilai ?? "") });

const CEK: Record<KunciUji, (b: Bahan) => Promise<Hasil[]>> = {
    // Wajar bila tiap pembayaran menunjuk LPB yang berbeda, atau ada LPB bernilai sama sebanyak pembayarannya.
    bayar_sama: async ({ batas }) => (await baris<{ pemasok: string; nilai: number; n: number; akhir: string; nomor: string[] }>(sql`WITH g AS (SELECT pemasok, nilai, tanggal, nomor, tanggal - lag(tanggal) OVER w AS sebelum, lead(tanggal) OVER w - tanggal AS sesudah FROM kas_bayar WHERE nilai > 0 WINDOW w AS (PARTITION BY pemasok, nilai ORDER BY tanggal, nomor)),
            d AS (SELECT g.*, (SELECT min(a.nomor) FROM kas_ajuan a WHERE a.bayar_nomor = g.nomor) AS lpb FROM g WHERE sebelum <= ${batas} OR sesudah <= ${batas})
        SELECT pemasok, nilai::float8 AS nilai, count(*)::int AS n, max(tanggal)::text AS akhir, jsonb_agg(nomor ORDER BY tanggal, nomor) AS nomor FROM d GROUP BY pemasok, nilai
        HAVING count(DISTINCT lpb) < count(*) AND (SELECT count(*) FROM kas_utang u WHERE u.pemasok = d.pemasok AND u.nilai = d.nilai) < count(*) ORDER BY nilai DESC`))
        .map((r) => h({ kunci: `${r.pemasok}|${r.nilai}`, judul: r.pemasok, rincian: `${r.n} pembayaran masing-masing ${rupiah(r.nilai)}: ${r.nomor.join(", ")}`, nilai: r.nilai * (r.n - 1), tanggal: r.akhir, sidik: r.nomor.join(","), tautan: "/kas-bank" })),
    lpb_ganda: async () => (await baris<{ nomor: string; principal: string; n: number; transfer: number; nilai: number; akhir: string }>(sql`SELECT nomor, max(principal) AS principal, count(*)::int AS n, (count(*) FILTER (WHERE ditransfer))::int AS transfer, max(nilai)::float8 AS nilai, max(tanggal)::text AS akhir FROM kas_ajuan WHERE jenis = 'LPB' AND nomor <> '' GROUP BY nomor HAVING count(*) > 1`))
        .map((r) => h({ kunci: r.nomor, judul: `${r.nomor}, ${r.principal}`, rincian: `Ada di ${r.n} pengajuan, ${r.transfer ? `${r.transfer} sudah ditransfer` : "belum ada yang ditransfer"}`, nilai: r.nilai, tanggal: r.akhir, sidik: `${r.n}|${r.transfer}`, tautan: "/payments" })),
    tanggal_depan: async ({ hariIni }) => (await baris<{ id: string; nomor: string; t: string; dibuat: string | null; ket: string; total: number }>(sql`SELECT id::text AS id, nomor, tanggal::text AS t, to_char(dibuat_pada AT TIME ZONE 'Asia/Makassar', 'YYYY-MM-DD') AS dibuat, ket, total::float8 AS total FROM jurnal_daftar WHERE tanggal > ${hariIni}::date ORDER BY tanggal DESC LIMIT 500`))
        .map((r) => h({ kunci: r.id, judul: r.nomor, rincian: `Bertanggal ${tanggalWita(r.t)}${r.dibuat ? `, dicatat ${tanggalWita(r.dibuat)}` : ""}${r.ket ? `. ${r.ket}` : ""}`, nilai: r.total, tanggal: r.t, sidik: `${r.t}|${r.total}` })),
    tanggal_mundur: async ({ hariIni, batas }) => (await baris<{ id: string; nomor: string; t: string; dibuat: string; hari: number; ket: string; total: number }>(sql`SELECT * FROM (SELECT id::text AS id, nomor, tanggal::text AS t, to_char(dibuat_pada AT TIME ZONE 'Asia/Makassar', 'YYYY-MM-DD') AS dibuat, (dibuat_pada AT TIME ZONE 'Asia/Makassar')::date - tanggal AS hari, ket, total::float8 AS total FROM jurnal_daftar WHERE dibuat_pada >= ${tambahHari(hariIni, -90)}::date) x WHERE hari >= ${batas} ORDER BY total DESC LIMIT 500`))
        .map((r) => h({ kunci: r.id, judul: r.nomor, rincian: `Bertanggal ${tanggalWita(r.t)}, baru dicatat ${tanggalWita(r.dibuat)} (${r.hari} hari sesudahnya)${r.ket ? `. ${r.ket}` : ""}`, nilai: r.total, tanggal: r.dibuat, sidik: `${r.t}|${r.total}` })),
    jurnal: async ({ hariIni }) => (await muatJurnal(tambahHari(hariIni, -60), hariIni, ["tangan"], new Set(Object.keys((await setelanBuku()).perantara)))).filter((j) => j.tanda.length && !(j.periksa?.berlaku && j.periksa.hasil === "sesuai"))
        .map((j) => h({ kunci: String(j.id), judul: `${j.nomor}${j.divisi ? `, ${j.divisi}` : ""}`, rincian: `${j.tanda.join(". ")}.${j.ket ? ` Keterangannya: ${j.ket}` : ""}`, nilai: j.total, tanggal: j.tanggal, sidik: `${j.sidik}|${j.tanda.length}`, tautan: `/tutup-buku?bagian=jurnal&masa=${j.tanggal.slice(0, 7)}` })),
    ubah_tutup: async ({ hariIni }) => (await Promise.all([...(await bulanTutup()).keys()].map(async (b) => ({ b, ...(await isiUbahan(b, 0)).jumlah })))).filter((r) => r.n > 0)
        .map((r) => h({ kunci: r.b, judul: namaMasa(r.b), rincian: `${r.n} jurnal berubah sesudah bulannya disahkan`, nilai: r.nilai, tanggal: hariIni, sidik: `${r.n}|${r.nilai}`, tautan: `/tutup-buku?bagian=ubahan&masa=${r.b}` })),
    faktur_nol: async ({ hariIni }) => (await baris<{ nomor: string; toko: string; divisi: string; t: string }>(sql`SELECT number AS nomor, coalesce(customer_name, customer_no, '') AS toko, coalesce(cabang_faktur, '') AS divisi, ${TGL("trans_date")}::text AS t FROM sales_invoice WHERE number LIKE 'INV%' AND total_amount = 0 AND ${TGL("trans_date")} >= ${tambahHari(hariIni, -90)}::date ORDER BY id DESC LIMIT 500`))
        .map((r) => h({ kunci: r.nomor, judul: `${r.nomor}, ${namaSaja(r.toko)}`, rincian: `Faktur ${r.divisi} tanggal ${tanggalWita(r.t)} tanpa nilai`, nilai: null, tanggal: r.t, sidik: "0" })),
    retur_tinggi: async ({ hariIni, batas }) => (await baris<{ k: string; nama: string; jual: number; retur: number; akhir: string }>(sql`WITH x AS (SELECT btrim(customer_no) AS k, sum(total_amount) AS jual, 0::float8 AS retur, NULL::date AS t FROM sales_invoice WHERE number LIKE 'INV%' AND ${TGL("trans_date")} > ${tambahHari(hariIni, -90)}::date GROUP BY 1 UNION ALL SELECT btrim(customer_no), 0, sum(total_amount), max(${TGL("trans_date")}) FROM sales_return WHERE ${TGL("trans_date")} > ${tambahHari(hariIni, -90)}::date GROUP BY 1)
        SELECT x.k, coalesce(max(c.name), x.k) AS nama, sum(jual) AS jual, sum(retur) AS retur, max(t)::text AS akhir FROM x LEFT JOIN customer c ON c."customerNo" = x.k GROUP BY x.k HAVING sum(retur) >= 1000000 AND sum(retur) * 100 >= ${batas} * sum(jual) ORDER BY sum(retur) DESC LIMIT 500`))
        .map((r) => h({ kunci: r.k, judul: tokonya(r.nama, r.k), rincian: `Retur 90 hari ${rupiah(r.retur)}${r.jual > 0 ? `, ${persen(r.retur / r.jual)} dari penjualan ${rupiah(r.jual)}` : ", tanpa penjualan pada masa yang sama"}`, nilai: r.retur, tanggal: r.akhir, sidik: r.akhir, tautan: "/pelanggan" })),
    stok_minus: async ({ hariIni }) => (await baris<{ gudang: string; no: string; nama: string; n: number; nonaktif: boolean }>(sql`SELECT 'GD01' AS gudang, no, name AS nama, quantity AS n, coalesce(suspended, false) AS nonaktif FROM item WHERE quantity < 0 UNION ALL SELECT s.gudang, s.item_no, coalesce(i.name, s.item_no), s.jumlah::float8, coalesce(i.suspended, false) FROM gudang_stok s LEFT JOIN item i ON i.no = s.item_no WHERE s.jumlah < 0 AND s.gudang <> 'GD01' ORDER BY 4 LIMIT 500`))
        .map((r) => h({ kunci: `${r.gudang}|${r.no}`, judul: `${r.nama} (${r.no})`, rincian: `Stok di ${r.gudang} tercatat ${angka(r.n)}${r.nonaktif ? ", dan barangnya sudah nonaktif" : ""}`, nilai: null, tanggal: hariIni, sidik: String(r.n), tautan: "/gudang" })),
    stok_nonaktif: async ({ hariIni }) => (await baris<{ gudang: string; no: string; nama: string; n: number }>(sql`SELECT * FROM (SELECT 'GD01' AS gudang, no, name AS nama, quantity AS n FROM item WHERE suspended AND quantity > 0 UNION ALL SELECT s.gudang, i.no, i.name, s.jumlah::float8 FROM gudang_stok s JOIN item i ON i.no = s.item_no WHERE i.suspended AND s.jumlah > 0 AND s.gudang <> 'GD01') x ORDER BY n DESC LIMIT 500`))
        .map((r) => h({ kunci: `${r.gudang}|${r.no}`, judul: `${r.nama} (${r.no})`, rincian: `Masih ada ${angka(r.n)} di ${r.gudang}`, nilai: null, tanggal: hariIni, sidik: String(r.n), tautan: "/gudang" })),
    sesuai_besar: async ({ hariIni, batas }) => (await baris<{ id: string; nomor: string; t: string; divisi: string; ket: string; total: number }>(sql`SELECT id::text AS id, nomor, tanggal::text AS t, divisi, ket, total::float8 AS total FROM jurnal_daftar WHERE jenis = 'sesuai' AND total >= ${batas} AND tanggal > ${tambahHari(hariIni, -90)}::date ORDER BY total DESC LIMIT 500`))
        .map((r) => h({ kunci: r.id, judul: `${r.nomor}${r.divisi ? `, ${r.divisi}` : ""}`, rincian: `Penyesuaian ${rupiah(r.total)} tanggal ${tanggalWita(r.t)}. ${r.ket || "Tanpa keterangan"}`, nilai: r.total, tanggal: r.t })),
    lintas_divisi: async ({ hariIni }) => (await baris<{ nomor: string; bayar: string; principal: string; beli: string; asal: string; nilai: number; t: string }>(sql`SELECT a.nomor, a.bayar_nomor AS bayar, a.principal, l.divisi AS beli, b.divisi AS asal, a.nilai::float8 AS nilai, b.tanggal::text AS t FROM kas_ajuan a JOIN jurnal_daftar b ON b.nomor = a.bayar_nomor AND b.jenis = 'bayar' JOIN jurnal_daftar l ON l.nomor = a.nomor AND l.jenis = 'beli' WHERE a.bayar_nomor <> '' AND b.divisi <> '' AND l.divisi <> '' AND b.divisi <> l.divisi AND b.tanggal > ${tambahHari(hariIni, -90)}::date ORDER BY b.tanggal DESC LIMIT 500`))
        .map((r) => h({ kunci: `${r.bayar}|${r.nomor}`, judul: `${r.nomor}, ${r.principal}`, rincian: `Faktur pembeliannya di ${r.beli}, pembayarannya ${r.bayar} dicatat di ${r.asal}`, nilai: r.nilai, tanggal: r.t, sidik: `${r.beli}|${r.asal}`, tautan: "/finance" })),
    kredit_toko: async ({ hariIni, batas }) => (await baris<{ k: string; nama: string; n: number }>(sql`SELECT btrim("customerNo") AS k, max(name) AS nama, sum(balance)::float8 AS n FROM customer WHERE balance < 0 GROUP BY 1 HAVING sum(balance) <= -${batas}::float8 ORDER BY 3 LIMIT 500`))
        .map((r) => h({ kunci: r.k, judul: tokonya(r.nama, r.k), rincian: `Lebih bayar ${rupiah(-r.n)}, belum dipotongkan ke faktur`, nilai: -r.n, tanggal: hariIni, tautan: "/pelanggan" })),
    pelunasan_hilang: async ({ hariIni }) => (await kirimanBelumPasti()).filter((r) => r.terkirim && !r.ada && r.dikirim < hariIni && (r.nilai ?? 0) > 0 && (r.sisa ?? 0) >= r.nilai! / 2)
        .map((r) => h({ kunci: r.k, judul: tokonya(r.nama, r.toko), rincian: `Pelunasan ${rupiah(r.nilai!)} tanggal ${tanggalWita(r.t)} untuk ${sebutFaktur(r.faktur)} ${r.terbaca ? "tidak terlihat di Accurate" : "belum bisa dipastikan, karena penerimaan tanggal itu belum terbaca lengkap dari Accurate"}. Sisa fakturnya masih ${rupiah(r.sisa!)}`, nilai: r.nilai, tanggal: r.t, sidik: `${r.nilai}|${r.terbaca}`, tautan: "/pelunasan" })),
    selisih_kasir: async ({ hariIni, batas }) => (await baris<{ nomor: string; t: string; orang: string; pic: string; nilai: number }>(sql`SELECT k.nomor, k.tanggal::text AS t, k.orang, k.pic, k.nominal::float8 AS nilai FROM kasir_kasus k WHERE k.tanggal <= ${tambahHari(hariIni, -batas)}::date AND NOT EXISTS (SELECT 1 FROM kasir_kasus_event e WHERE e.kasus_id = k.id AND e.jenis <> 'catatan') ORDER BY k.tanggal LIMIT 500`))
        .map((r) => h({ kunci: r.nomor, judul: `${r.nomor}, ${r.orang}`, rincian: `Selisih ${rupiah(r.nilai)} tanggal ${tanggalWita(r.t)} belum selesai di ${r.pic === "incaso" ? "Incaso" : "Finance"}`, nilai: Math.abs(r.nilai), tanggal: r.t, tautan: "/kasus-kasir" })),
    biaya_naik: async ({ hariIni, batas }) => {
        const lalu = bulanGeser(hariIni.slice(0, 7), -1), dari = bulanGeser(lalu, -3);
        return (await baris<{ akun: string; nama: string; divisi: string; kini: number; rata: number; n: number }>(sql`WITH s AS (SELECT akun, divisi, to_char(tanggal, 'YYYY-MM') AS b, sum(nilai) AS n FROM laba_baris WHERE tanggal >= ${`${dari}-01`}::date AND tanggal < ${`${hariIni.slice(0, 7)}-01`}::date GROUP BY 1, 2, 3),
                a AS (SELECT DISTINCT ON (akun) akun, nama, jenis FROM akun_saldo ORDER BY akun, tanggal DESC), m AS (SELECT count(DISTINCT to_char(tanggal, 'YYYY-MM'))::int AS n FROM laba_hari WHERE tanggal >= ${`${dari}-01`}::date AND tanggal < ${`${lalu}-01`}::date)
            SELECT s.akun, max(a.nama) AS nama, s.divisi, coalesce(sum(s.n) FILTER (WHERE s.b = ${lalu}), 0)::float8 AS kini, (coalesce(sum(s.n) FILTER (WHERE s.b < ${lalu}), 0) / max(m.n))::float8 AS rata, max(m.n) AS n
            FROM s JOIN a ON a.akun = s.akun AND a.jenis IN ('EXPENSE', 'OTHER_EXPENSE') CROSS JOIN m WHERE m.n >= 2 GROUP BY s.akun, s.divisi`)).filter((r) => r.kini > 2 * r.rata && r.kini - r.rata >= batas).sort((a, b) => b.kini - b.rata - a.kini + a.rata)
            .map((r) => h({ kunci: `${lalu}|${r.akun}|${r.divisi}`, judul: `${r.nama}${r.divisi ? `, ${r.divisi}` : ""}`, rincian: `${namaMasa(lalu)} ${rupiah(r.kini)}, biasanya ${rupiah(r.rata)} sebulan (rata-rata ${r.n} bulan sebelumnya)`, nilai: r.kini - r.rata, tanggal: `${lalu}-01`, tautan: "/manajemen?bagian=laba" }));
    },
    izin_ganda: async ({ hariIni }) => (await baris<{ id: string; nama: string; role: string | null; permissions: string | null; grup: boolean; izin: string[] }>(sql`SELECT u.id, u.name AS nama, u.role, u.permissions, count(g.group_id) > 0 AS grup, coalesce(jsonb_agg(DISTINCT p.permission_key) FILTER (WHERE p.permission_key IS NOT NULL), '[]') AS izin FROM "user" u LEFT JOIN user_group g ON g.user_id = u.id LEFT JOIN group_permission p ON p.group_id = g.group_id WHERE NOT coalesce(u.banned, false) GROUP BY u.id ORDER BY u.name`))
        // Akun tanpa grup memakai izin jabatan lamanya, sama seperti lib/rbac/resolve.
        .map((u) => ({ u, d: izinBertabrakan(new Set(u.grup ? u.izin : Object.entries(permissionMapForUser(u.role, u.permissions)).flatMap(([m, a]) => (a ?? []).map((x) => `${m}.${x}`)))) })).filter((x) => x.d.length)
        .map(({ u, d }) => h({ kunci: u.id, judul: u.nama, rincian: `Izin yang sebaiknya dipegang orang berbeda: ${d.map((x) => x.toLowerCase()).join("; ")}`, nilai: null, tanggal: hariIni, sidik: d.join("|"), tautan: "/admin/groups" })),
    izin_sendiri: async ({ hariIni }) => (await baris<{ id: string; siapa: string; nama: string; aksi: string; t: string }>(sql`SELECT l.id, l.actor_user_id AS siapa, coalesce(l.actor_name, '') AS nama, l.action AS aksi, to_char(l.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Makassar', 'YYYY-MM-DD') AS t FROM permission_audit_log l WHERE l.created_at >= ${tambahHari(hariIni, -90)}::date AND (l.actor_user_id = l.target_user_id OR (l.target_user_id IS NULL AND l.action LIKE 'group%' AND EXISTS (SELECT 1 FROM user_group g WHERE g.user_id = l.actor_user_id AND g.group_id = l.target_group_id))) ORDER BY l.created_at DESC LIMIT 200`))
        .map((r) => h({ kunci: r.id, judul: r.nama, rincian: `${tanggalWita(r.t)}: mengubah ${r.aksi.startsWith("group") ? "izin grup yang diikutinya sendiri" : "grup untuk akunnya sendiri"}`, nilai: null, tanggal: r.t, sidik: r.siapa, tautan: "/admin/groups" })),
    akun_diam: async ({ hariIni, batas }) => (await baris<{ id: string; nama: string; akhir: string | null; dibuat: string }>(sql`SELECT * FROM (SELECT u.id, u.name AS nama, to_char((greatest((SELECT max(s."updatedAt") FROM session s WHERE s."userId" = u.id), (SELECT max(k.created_at) FROM kontrol_audit_log k WHERE k.actor_id = u.id))) + interval '8 hours', 'YYYY-MM-DD') AS akhir, to_char(u."createdAt" + interval '8 hours', 'YYYY-MM-DD') AS dibuat FROM "user" u WHERE NOT coalesce(u.banned, false)) x WHERE coalesce(akhir, dibuat) <= ${tambahHari(hariIni, -batas)} ORDER BY coalesce(akhir, dibuat) LIMIT 500`))
        .map((r) => h({ kunci: r.id, judul: r.nama, rincian: r.akhir ? `Terakhir terlihat dipakai ${tanggalWita(r.akhir)}` : `Dibuat ${tanggalWita(r.dibuat)}, tidak ada catatan dipakai`, nilai: null, tanggal: r.akhir ?? r.dibuat, sidik: r.akhir ?? "", tautan: "/admin/groups" })),
    pengecualian: async ({ hariIni, batas }) => (await baris<{ id: string; nama: string; n: number; akhir: string }>(sql`SELECT o.actor AS id, coalesce(max(u.name), o.actor) AS nama, count(*)::int AS n, max(to_char(o.created_at AT TIME ZONE 'Asia/Makassar', 'YYYY-MM-DD')) AS akhir FROM idempotency_override o LEFT JOIN "user" u ON u.id = o.actor WHERE o.created_at >= ${tambahHari(hariIni, -30)}::date GROUP BY o.actor HAVING count(*) >= ${batas} ORDER BY 3 DESC`))
        .map((r) => h({ kunci: r.id, judul: r.nama, rincian: `${r.n} kali dalam 30 hari, terakhir ${tanggalWita(r.akhir)}`, nilai: null, tanggal: r.akhir, sidik: String(r.n), tautan: "/pelunasan" })),
};
export const modulUji = (k: KunciUji) => `uji:${k}`;
const berisi = (...t: string[]) => () => sql.join(t.map((x) => sql`EXISTS (SELECT 1 FROM ${sql.raw(x)})`), sql` AND `);
/** Data yang harus sudah ada. Selama belum, pemeriksaannya tidak dijalankan dan tidak dicatat berjalan, supaya yang belum terbaca tidak tampil sebagai "tidak ada". */
const SUMBER: Partial<Record<KunciUji, (hariIni: string) => SQL>> = {
    bayar_sama: berisi("kas_bayar"), lpb_ganda: berisi("kas_ajuan"), lintas_divisi: berisi("kas_ajuan", "jurnal_daftar"), tanggal_depan: berisi("jurnal_daftar"), tanggal_mundur: berisi("jurnal_daftar"), jurnal: berisi("jurnal_daftar"), sesuai_besar: berisi("jurnal_daftar"),
    faktur_nol: berisi("sales_invoice"), retur_tinggi: berisi("sales_invoice", "sales_return"), stok_minus: berisi("item"), stok_nonaktif: berisi("item"), kredit_toko: berisi("customer"),
    biaya_naik: (hariIni) => { const kini = `${hariIni.slice(0, 7)}-01`, lalu = `${bulanGeser(hariIni.slice(0, 7), -1)}-01`, dari = `${bulanGeser(hariIni.slice(0, 7), -4)}-01`; return sql`EXISTS (SELECT 1 FROM akun_saldo) AND EXISTS (SELECT 1 FROM laba_hari WHERE tanggal >= ${lalu}::date AND tanggal < ${kini}::date) AND (SELECT count(DISTINCT date_trunc('month', tanggal)) FROM laba_hari WHERE tanggal >= ${dari}::date AND tanggal < ${lalu}::date) >= 2`; },
};
/** Jalankan pemeriksaan yang diminta (bawaan semuanya) dan ganti hasilnya; `pertama` dipertahankan supaya umur masalahnya terlihat. */
export async function jalankanUji(hariIni: string, pilih: readonly KunciUji[] = UJI_SAH, kini = new Date()): Promise<string[]> {
    const { batas, mati } = await muatSetelan(), gagal: string[] = [], pada = sql`${kini.toISOString()}::timestamptz`;
    for (const k of pilih) {
        try {
            const perlu = SUMBER[k]?.(hariIni);
            if (perlu && !mati.includes(k) && !(await baris<{ ada: boolean }>(sql`SELECT ${perlu} AS ada`))[0].ada) continue;
            const rows = mati.includes(k) ? [] : await CEK[k]({ hariIni, batas: batas[k] ?? 0 }), unik = [...new Map(rows.map((r) => [r.kunci, r])).values()];
            await db.transaction(async (tx) => {
                await tx.execute(sql`INSERT INTO uji_hasil (uji, kunci, judul, rincian, bagian, nilai, tanggal, tautan, sidik, pertama, terakhir) SELECT ${k}, kunci, left(judul, 300), left(rincian, 1000), ${UJI[k].bagian}, nilai, tanggal, tautan, sidik, ${pada}, ${pada} FROM jsonb_to_recordset(${JSON.stringify(unik)}::jsonb) AS x(kunci text, judul text, rincian text, nilai numeric, tanggal date, tautan text, sidik text)
                    ON CONFLICT (uji, kunci) DO UPDATE SET judul = excluded.judul, rincian = excluded.rincian, bagian = excluded.bagian, nilai = excluded.nilai, tanggal = excluded.tanggal, tautan = excluded.tautan, sidik = excluded.sidik, terakhir = excluded.terakhir WHERE uji_hasil.terakhir <= excluded.terakhir`);
                await tx.execute(sql`DELETE FROM uji_hasil WHERE uji = ${k} AND terakhir < ${pada}`);
                await tandai(modulUji(k), kini.toISOString(), tx);
            });
        } catch (e) { gagal.push(k); console.error(`[periksa] ${k} gagal`, sebabGalat(e)); }
    }
    return gagal;
}
