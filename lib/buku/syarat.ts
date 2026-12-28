/*
 * Tujuan: Keadaan tiap syarat tutup buku untuk satu bulan, dihitung dari salinan Accurate dan catatan AccAPI (owner Q578-Q582). Yang belum bisa dibaca disebut belum terbaca, tidak dianggap beres.
 *   Syarat yang dinyatakan orang dan pengecualiannya dibaca dari tutup_isi; pengecualian hanya berlaku untuk keadaan yang sama persis dengan saat ditulis.
 * Caller: ./db (ajukan, sahkan), ./lihat, lib/periksa. Uji: ./buku-pg.test.ts. Dependensi: ./aturan, ./cocok, ./setelan, lib/kalender-kerja, lib/kpi-sales-db (ubahan kalender). Main Functions: keadaanSyarat, muatSyarat, kirimanBelumPasti, penghalang, sidikMasa. Side Effects: SELECT saja.
 */
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { hariKerja } from "@/lib/kalender-kerja";
import { baris } from "@/lib/gudang/db";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { bacaKalender } from "@/lib/kpi-sales-db";
import { rupiah } from "@/lib/laporan-harian/ui";
import { namaSaja } from "@/lib/nama";
import { tanggalWita } from "@/lib/tampil";
import { SYARAT, akhirBulan, batasSyarat, nilaiSyarat, sidikJurnal, type BagianBuku, type HasilSyarat, type Keadaan, type KunciSyarat, type Pernyataan, type Rinci } from "./aturan";
import { cocokKas, muatCocok, muatPerantara, type JenisCocok } from "./cocok";
import type { Setelan } from "./setelan";

const /** Rincian yang ditampilkan per syarat; jumlahnya tetap menghitung semuanya. */ MAKS_RINCI = 60;
const sidik = (x: readonly string[]) => createHash("sha256").update([...x].sort().join("\n")).digest("hex").slice(0, 24);
const susun = (r: readonly (Rinci & { k?: string })[], tambah: Partial<Keadaan> = {}): Keadaan => ({ jumlah: r.length, nilai: r.some((x) => x.nilai !== null) ? r.reduce((t, x) => t + Math.abs(x.nilai ?? 0), 0) : null, rinci: r.slice(0, MAKS_RINCI).map(({ nama, ket, nilai }) => ({ nama, ket, nilai })), sidik: sidik(r.map((x) => `${x.k ?? x.nama}|${x.nilai ?? ""}`)), ...tambah });
const belum = (ket: string): Keadaan => ({ jumlah: null, nilai: null, rinci: [], sidik: ket, ket });

export type Kiriman = { k: string; /** Tanggal pelunasannya. */ t: string; dikirim: string; toko: string; nama: string; faktur: string; nilai: number | null; /** Di Accurate terlihat penerimaan pada tanggal yang sama, untuk salah satu fakturnya, dengan nilai yang hampir sama. */ ada: boolean; /** Yang masih terutang di semua fakturnya; null = fakturnya tidak dikenal. */ sisa: number | null; /** false = baru disiapkan, belum pernah diteruskan ke Accurate. */ terkirim: boolean; /** Penerimaan tanggal itu sudah terbaca lengkap dari Accurate sesudah kirimannya; sebelum itu `ada` = false belum berarti hilang. */ terbaca: boolean };
/** Pelunasan yang jawaban kirimannya dari Accurate tidak jelas. Nilainya boleh berbeda sedikit karena biaya transfer. */
export const kirimanBelumPasti = (bulan?: string) => baris<Kiriman>(sql`WITH k AS MATERIALIZED (SELECT key, "customerNo" AS toko, "invoiceNo" AS faktur, to_date("transDate", 'DD/MM/YYYY') AS t, amount::numeric AS n, "createdAt" AS c, "updatedAt" AS u, "databaseId"::text AS db, status FROM idempotency_log
            WHERE status IN ('UNKNOWN', 'SENDING', 'PROCESSING') AND "transDate" ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$' AND ${bulan ? sql`right("transDate", 4) || '-' || substr("transDate", 4, 2) = ${bulan}` : sql`true`}),
        x AS MATERIALIZED (SELECT k.key, k.t, k.n, btrim(no) AS no FROM k, unnest(string_to_array(coalesce(k.faktur, ''), ',')) AS no), s AS (SELECT x.key, sum(i.outstanding) AS sisa FROM x JOIN sales_invoice i ON i.number = x.no GROUP BY 1),
        a AS (SELECT DISTINCT x.key FROM x JOIN kasir_pelunasan_faktur f ON f.nomor_faktur = x.no JOIN kasir_pelunasan p ON p.database_id = f.database_id AND p.pelunasan_id = f.pelunasan_id AND p.tanggal = x.t AND abs(p.cheque_amount - x.n) <= greatest(100000, abs(x.n) * 0.001))
    SELECT md5(k.key) AS k, k.t::text AS t, to_char(k.c + interval '8 hours', 'YYYY-MM-DD') AS dikirim, coalesce(k.toko, '') AS toko, coalesce((SELECT max(name) FROM customer WHERE "customerNo" = k.toko), '') AS nama, coalesce(k.faktur, '') AS faktur, k.n::float8 AS nilai, a.key IS NOT NULL AS ada, s.sisa::float8 AS sisa, k.status <> 'PROCESSING' AS terkirim,
        EXISTS (SELECT 1 FROM kasir_pelunasan_baca b WHERE b.database_id = k.db AND b.tanggal = k.t AND b.lengkap_pada AT TIME ZONE 'UTC' > k.u + interval '10 minutes') AS terbaca
    FROM k LEFT JOIN a ON a.key = k.key LEFT JOIN s ON s.key = k.key ORDER BY abs(k.n) DESC NULLS LAST, k.key`);
/** Nomor faktur satu kiriman; yang banyak cukup jumlahnya. */
export const sebutFaktur = (faktur: string) => { const f = faktur.split(",").filter((x) => x.trim()); return f.length > 2 ? `${f.length} faktur` : f.join(", "); };

export type JurnalSyarat = { id: number; nomor: string; tanggal: string; divisi: string; total: number; ket: string; diubah: string | null; sidikPeriksa: string | null; hasil: "sesuai" | "salah" | null };
/** Jurnal yang dibuat sendiri pada satu bulan beserta pemeriksaan terakhirnya. */
export const jurnalSendiri = (dari: string, sampai: string) => baris<JurnalSyarat>(sql`SELECT d.id::float8 AS id, d.nomor, d.tanggal::text AS tanggal, d.divisi, d.total::float8 AS total, d.ket, to_char(d.diubah_pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS diubah, p.sidik AS "sidikPeriksa", p.hasil
    FROM jurnal_daftar d LEFT JOIN LATERAL (SELECT sidik, hasil FROM jurnal_periksa WHERE jurnal_id = d.id ORDER BY pada DESC LIMIT 1) p ON true WHERE d.jenis = 'tangan' AND d.tanggal BETWEEN ${dari}::date AND ${sampai}::date ORDER BY d.tanggal, d.id`);
export const sudahDiperiksa = (j: Pick<JurnalSyarat, "total" | "diubah" | "sidikPeriksa" | "hasil">) => j.hasil === "sesuai" && j.sidikPeriksa === sidikJurnal(j.total, j.diubah);

export async function keadaanSyarat(bulan: string, hariIni: string, setelan: Setelan): Promise<Record<KunciSyarat, Keadaan>> {
    const awal = `${bulan}-01`, akhir = akhirBulan(bulan), kemarin = tambahHari(hariIni, -1), sampai = akhir < kemarin ? akhir : kemarin, selesai = hariIni > akhir, d1 = sql`${awal}::date`, d2 = sql`${akhir}::date`, perantaraSemua = new Set(Object.keys(setelan.perantara));
    const [salin, isi, hari, kalender, kirim, antre, tulis, transfer, kas, datang, cocok, perantara, jurnal, rancang, lintas] = await Promise.all([
        baris<{ t: string }>(sql`SELECT d::date::text AS t FROM generate_series(${d1}, ${sampai}::date, interval '1 day') d WHERE NOT EXISTS (SELECT 1 FROM jurnal_hari h WHERE h.tanggal = d::date) ORDER BY 1`),
        baris<{ n: number }>(sql`SELECT count(*)::int AS n FROM jurnal_daftar WHERE jenis = 'tangan' AND isi_total IS NULL AND tanggal BETWEEN ${d1} AND ${d2}`),
        baris<{ t: string; jenis: string | null; mulai: string | null }>(sql`WITH m AS (SELECT min(tanggal) AS mulai FROM tutup_hari_event) SELECT d::date::text AS t, (SELECT e.jenis FROM tutup_hari_event e WHERE e.tanggal = d::date AND e.bagian = 'accounting' ORDER BY e.id DESC LIMIT 1) AS jenis, m.mulai::text AS mulai FROM m, generate_series(${d1}, ${sampai}::date, interval '1 day') d`),
        bacaKalender(awal, akhir),
        kirimanBelumPasti(bulan),
        baris<{ k: string; t: string; toko: string; state: string }>(sql`SELECT order_id AS k, order_date::text AS t, customer_no AS toko, state FROM invoice_outbox WHERE state IN ('unknown', 'sending') AND order_date BETWEEN ${d1} AND ${d2} ORDER BY order_date`),
        baris<{ k: string; op: string; t: string }>(sql`SELECT id AS k, operation AS op, to_char(created_at AT TIME ZONE 'Asia/Makassar', 'YYYY-MM-DD') AS t FROM accurate_write_attempt WHERE state IN ('unknown', 'sending') AND (created_at AT TIME ZONE 'Asia/Makassar')::date BETWEEN ${d1} AND ${d2}`),
        baris<{ k: string; nomor: string; jenis: string; principal: string; t: string; nilai: number }>(sql`SELECT id AS k, nomor, jenis, principal, tanggal::text AS t, nilai::float8 AS nilai FROM kas_ajuan WHERE ditransfer AND NOT dibukukan AND tanggal BETWEEN ${d1} AND ${d2} ORDER BY tanggal`),
        selesai ? cocokKas(akhir, hariIni, perantaraSemua) : null,
        baris<{ k: string; gudang: string; divisi: string; t: string; sj: string }>(sql`SELECT id::text AS k, gudang, divisi, tanggal::text AS t, surat_jalan AS sj FROM gudang_datang WHERE status = 'tunggu' AND tanggal BETWEEN ${d1} AND ${d2} ORDER BY tanggal`),
        muatCocok(akhir, hariIni), muatPerantara(setelan, akhir < hariIni ? akhir : hariIni, hariIni), jurnalSendiri(awal, akhir),
        baris<{ k: string; ket: string; status: string; nilai: number }>(sql`SELECT id::text AS k, keterangan AS ket, status, nilai::float8 AS nilai FROM jurnal_rancang WHERE status IN ('usulan', 'disetujui') AND tanggal BETWEEN ${d1} AND ${d2} ORDER BY usul_pada`),
        baris<{ nomor: string; t: string; dibuat: string; ket: string; nilai: number }>(sql`SELECT nomor, tanggal::text AS t, to_char(dibuat_pada AT TIME ZONE 'Asia/Makassar', 'YYYY-MM-DD') AS dibuat, ket, total::float8 AS nilai FROM jurnal_daftar WHERE tanggal > ${d2} AND (dibuat_pada AT TIME ZONE 'Asia/Makassar')::date BETWEEN ${d1} AND ${d2} ORDER BY tanggal DESC`),
    ]);
    const beresSendiri = (r: Kiriman) => r.ada || (r.sisa !== null && r.sisa <= 0), terlihat = kirim.filter(beresSendiri).length, mulaiHari = hari[0]?.mulai ?? null, harusTutup = mulaiHari === null ? [] : hari.filter((h) => h.t >= mulaiHari && hariKerja(h.t, kalender) && h.jenis !== "selesai" && h.jenis !== "setuju");
    const banding = (jenis: JenisCocok): Keadaan => {
        if (!cocok.tanggal || !cocok.jumlah.some((j) => j.jenis === jenis)) return belum("Saldo akun dan rinciannya belum pernah dibandingkan.");
        return susun(cocok.beda.filter((b) => b.jenis === jenis && !b.dijelaskan).map((b) => ({ k: b.kunci, nama: b.nama || b.kunci, ket: b.kunci === "semua" ? "" : b.kunci, nilai: b.selisih })), { ket: `Dibandingkan per ${tanggalWita(cocok.tanggal)}.${cocok.tanggal > akhir ? " Saldo akhir bulan itu tidak sempat tersalin, jadi yang dipakai hari pertama sesudahnya." : ""}` });
    };
    return {
        salinan: susun([...salin.map((r) => ({ k: r.t, nama: tanggalWita(r.t), ket: "Jurnalnya belum terbaca dari Accurate", nilai: null })), ...(isi[0].n ? [{ k: "isi", nama: `${isi[0].n} jurnal`, ket: "Akunnya belum terbaca, dilanjutkan sendiri tiap 10 menit", nilai: null }] : [])]),
        hari: mulaiHari === null || mulaiHari > akhir ? belum("Penutupan Hari belum dipakai pada bulan ini.") : susun(harusTutup.map((h) => ({ k: h.t, nama: tanggalWita(h.t), ket: h.jenis === "ajukan" ? "Menunggu persetujuan" : h.jenis === "buka" ? "Dibuka lagi" : "Accounting belum menutup", nilai: null })), mulaiHari > awal ? { ket: `Dihitung sejak ${tanggalWita(mulaiHari)}, hari pertama Penutupan Hari dipakai.` } : {}),
        pasti: susun([...kirim.filter((r) => !beresSendiri(r)).map((r) => ({ k: r.k, nama: `Pelunasan ${namaSaja(r.nama)} ${r.toko}`.replace(/ +/g, " ").trim(), ket: `${[tanggalWita(r.t), sebutFaktur(r.faktur)].filter(Boolean).join(", ")}. ${!r.terkirim ? "Belum sempat dikirim ke Accurate" : r.terbaca ? "Tidak terlihat di Accurate" : "Penerimaan tanggal itu belum terbaca lengkap dari Accurate"}`, nilai: r.nilai })), ...antre.map((r) => ({ k: r.k, nama: `Faktur ${r.k}`, ket: `${tanggalWita(r.t)} ${r.toko}`, nilai: null })), ...tulis.map((r) => ({ k: r.k, nama: "Pembayaran atau jurnal", ket: tanggalWita(r.t), nilai: null }))], terlihat ? { ket: `${terlihat.toLocaleString("id-ID")} pelunasan lain juga belum ditandai hasilnya, tetapi sudah terlihat di Accurate atau fakturnya sudah lunas.` } : {}),
        transfer: susun(transfer.map((r) => ({ k: r.k, nama: r.nomor, ket: `${r.principal}, ditransfer ${tanggalWita(r.t)}${r.jenis === "CBD" ? ", bayar di muka yang belum dihubungkan ke LPB" : ""}`, nilai: r.nilai }))),
        kas: !kas ? belum("Dihitung sesudah bulannya berakhir.") : !kas.length ? belum("Saldo buku kas dan bank belum pernah terbaca.") : susun(kas.filter((r) => r.saldo === null).map((r) => ({ k: r.akun, nama: `${r.akun} ${r.nama}`, ket: `Belum dikonfirmasi untuk ${tanggalWita(akhir)}`, nilai: null }))),
        datang: susun(datang.map((r) => ({ k: r.k, nama: `${r.divisi}, ${r.gudang}`, ket: `Datang ${tanggalWita(r.t)}${r.sj ? `, surat jalan ${r.sj}` : ""}`, nilai: null }))),
        piutang: banding("piutang"), utang: banding("utang"), persediaan: banding("persediaan"),
        perantara: susun(perantara.filter((p) => p.lama.length).map((p) => ({ k: p.akun, nama: `${p.akun} ${p.nama}`, ket: `${p.lama.length} catatan lebih dari ${p.hari} hari belum berpasangan`, nilai: p.nilaiLama }))),
        jurnal: susun(jurnal.filter((j) => !sudahDiperiksa(j)).map((j) => ({ k: String(j.id), nama: j.nomor, ket: `${tanggalWita(j.tanggal)} ${j.ket}`.trim(), nilai: j.total }))),
        rancangan: susun(rancang.map((r) => ({ k: r.k, nama: r.ket, ket: r.status === "usulan" ? "Menunggu persetujuan" : "Sudah disetujui, belum dibukukan di Accurate", nilai: r.nilai }))),
        tanggal: susun(lintas.map((r) => ({ k: r.nomor, nama: r.nomor, ket: `Dibuat ${tanggalWita(r.dibuat)}, tetapi bertanggal ${tanggalWita(r.t)}. ${r.ket}`.trim(), nilai: r.nilai }))),
    };
}
export type BarisSyarat = { kunci: string; nama: string; bagian: BagianBuku; satuan: string; pic: string; batas: string; lewat: boolean; tautan: string | null; buka: string | null; /** null = dinyatakan orang. */ keadaan: Keadaan | null; pernyataan: Pernyataan | null; hasil: HasilSyarat };
export async function muatSyarat(bulan: string, hariIni: string, setelan: Setelan): Promise<BarisSyarat[]> {
    const [keadaan, isi] = await Promise.all([keadaanSyarat(bulan, hariIni, setelan), baris<Pernyataan & { syarat: string }>(sql`SELECT DISTINCT ON (syarat) syarat, hasil, sidik, nilai::float8 AS nilai, penjelasan, risiko, bukti, pic, target::text AS target, oleh_nama AS "olehNama", to_char(pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS pada FROM tutup_isi WHERE bulan = ${bulan} ORDER BY syarat, tutup_isi.pada DESC`)]);
    const nyata = (k: string) => { const p = isi.find((x) => x.syarat === k); return p && p.hasil !== "dicabut" ? p : null; };
    const susunBaris = (b: Omit<BarisSyarat, "hasil" | "lewat" | "pernyataan">): BarisSyarat => { const p = nyata(b.kunci), hasil = nilaiSyarat(b.keadaan, p); return { ...b, pernyataan: p, hasil, lewat: hasil !== "beres" && hasil !== "dikecualikan" && hariIni > b.batas }; };
    return [...(Object.keys(SYARAT) as KunciSyarat[]).map((k) => { const s = SYARAT[k], a = setelan.syarat[k]; return susunBaris({ kunci: k, nama: s.nama, bagian: s.bagian, satuan: s.satuan, pic: a.pic, batas: batasSyarat(bulan, a.hari), tautan: s.tautan, buka: "buka" in s ? s.buka : null, keadaan: keadaan[k] }); }),
        ...setelan.orang.map((o) => susunBaris({ kunci: o.kunci, nama: o.nama, bagian: o.bagian, satuan: "", pic: o.pic, batas: batasSyarat(bulan, o.hari), tautan: null, buka: null, keadaan: null }))];
}
/** Yang menahan pengajuan; kosong = boleh diajukan. */
export const penghalang = (s: readonly BarisSyarat[]) => s.filter((x) => x.hasil === "belum" || x.hasil === "belum_terbaca");
/** Sidik jari seluruh keadaan saat diajukan, supaya yang mengesahkan melihat isi yang sama. */
export const sidikMasa = (s: readonly BarisSyarat[]) => sidik(s.map((x) => `${x.kunci}|${x.hasil}|${x.keadaan?.sidik ?? ""}|${x.pernyataan?.pada ?? ""}`));
export const ringkasSyarat = (x: BarisSyarat) => ({ kunci: x.kunci, nama: x.nama, hasil: x.hasil, jumlah: x.keadaan?.jumlah ?? null, nilai: x.keadaan?.nilai ?? null, ket: x.pernyataan ? `${x.pernyataan.penjelasan}${x.pernyataan.risiko ? `. Risiko: ${x.pernyataan.risiko}` : ""}${x.pernyataan.nilai !== null ? ` (${rupiah(x.pernyataan.nilai)})` : ""}` : "", oleh: x.pernyataan?.olehNama ?? "" });
