/*
 * Tujuan: Isi layar Kas dan Bank yang hanya membaca (owner Q109, Q110, Q112, Q304, Q308-Q314): posisi uang, yang perlu diputuskan, arus kas tiga keadaan, percobaan keadaan, urutan bayar pemasok, penerimaan per toko, modal kerja, dan telusur.
 *   Semua angka dari salinan Accurate dan Kasir yang sudah ada di sini; tidak ada panggilan ke Accurate saat layar dibuka. Yang belum terbaca atau belum dikonfirmasi disebut, tidak dianggap nol.
 * Caller: app/api/kas. Uji: ./kas-pg.test.ts. Dependensi: ./aturan, ./db, ./ramal, lib/kasir/giro-db.
 * Main Functions: muatDasar, hariIniKas, jumlahTugas, arusKas, cobaKeadaan, urutanBayar, penerimaan, tokoIni, modalKerja, telusur. Side Effects: SELECT saja.
 */
import { sql } from "drizzle-orm";
import { BATAS_PEMBULATAN } from "@/lib/finance-ui";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { teks } from "@/lib/gudang/aturan";
import { baris } from "@/lib/gudang/db";
import { daftarGiro } from "@/lib/kasir/giro-db";
import { polaLike } from "@/lib/order-cabang";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalWita } from "@/lib/tampil";
import { BATAS, HORIZON, NORMAL, SKENARIO, hariRencana, jadwalBayar, langkah, penyebab, proyeksi, simulasi, umurModal, urutBayar, type Bahan, type HariKas, type Keadaan, type Keluar, type KodeSkenario, type Modal, type RamalHari, type Telat, type UrutanBayar, type Utang } from "./aturan";
import { BAYAR, daftarRencana, muatAkun, muatSetelan, saldoAwal, type AkunIni, type Setelan } from "./db";
import { KUNCI_RAMAL, tokoSql, type InfoRamal } from "./ramal";

const jumlah = <T>(x: readonly T[], f: (y: T) => number) => x.reduce((t, y) => t + f(y), 0);
const ISO = (k: ReturnType<typeof sql>) => sql`to_char(${k} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
/** Pengajuan yang tanggal transfernya lewat lebih lama dari ini tidak lagi dipercaya sebagai rencana bayar. */
const AJUAN_LAMA = 30;

// ---------------------------------------------------------------- bahan perkiraan
type Ajuan = { id: string; nomor: string; jenis: string; principal: string; tanggal: string; nilai: number; ditransfer: boolean; sppd: string; bayarNomor: string; dibukukan: boolean; /** LPB yang dibayar lewat CBD; `nilai` = bagian yang tertutup. */ muka: boolean };
const AJUAN = sql`id, nomor, jenis, principal, tanggal::text AS tanggal, nilai::float8 AS nilai, ditransfer, sppd, bayar_nomor AS "bayarNomor", dibukukan, muka`;
export type Kelompok = { n: number; nilai: number };
const kelompok = (x: readonly { nilai: number }[]): Kelompok => ({ n: x.length, nilai: jumlah(x, (y) => y.nilai) });
export type DasarKas = {
    akun: AkunIni[]; setelan: Setelan; awal: ReturnType<typeof saldoAwal>; bahan: Bahan; info: InfoRamal | null; utang: Utang[]; telat: Telat[]; adaRencana: boolean;
    /** Faktur pembelian yang lewat lebih dari BATAS.utangLama hari: tidak ikut perkiraan. */ utangLama: { pemasok: string; jatuhTempo: string; nilai: number }[];
    /** Pengajuan bertanggal lama yang belum ditransfer: tidak ikut perkiraan. */ ajuanLama: Kelompok; terjadwal: Kelompok; /** Sudah ditransfer, pembayarannya belum dibukukan. */ belumBuku: Kelompok;
};
export async function muatDasar(hariIni: string): Promise<DasarKas> {
    const setelan = await muatSetelan(), akhir = tambahHari(hariIni, BATAS.ramal);
    const [akun, ramal, pasti, utangSemua, ajuan, beli, rencana, info, telat, kosong, bayarIni] = await Promise.all([
        muatAkun(hariIni, setelan),
        baris<{ siapa: string; nama: string } & RamalHari>(sql`WITH r AS (SELECT * FROM kas_ramal WHERE dasar = (SELECT max(dasar) FROM kas_ramal WHERE dasar < ${hariIni}::date) AND hari >= ${hariIni}::date),
            n AS (SELECT DISTINCT ON (1) ${tokoSql(sql`"customerNo"`)} AS toko, name FROM customer WHERE EXISTS (SELECT 1 FROM r WHERE r.siapa <> '') ORDER BY 1, suspended, id DESC)
            SELECT r.siapa, coalesce(n.name, r.siapa) AS nama, r.hari::text AS hari, r.lama::float8 AS lama, r.tepat::float8 AS tepat, r.baru::float8 AS baru FROM r LEFT JOIN n ON n.toko = r.siapa ORDER BY r.hari`),
        // Giro yang sudah dicatat dan baru cair hari ini atau sesudahnya; fakturnya sudah tidak terbuka, jadi tidak ada di perkiraan.
        baris<{ hari: string; nilai: number }>(sql`SELECT cheque_date::text AS hari, sum(cheque_amount)::float8 AS nilai FROM kasir_pelunasan WHERE metode = 'BANK_CHEQUE' AND cheque_date >= ${hariIni}::date AND tanggal < ${hariIni}::date GROUP BY 1`),
        baris<{ id: string; nomor: string; pemasok: string; divisi: string; jatuhTempo: string; nilai: number }>(sql`WITH l AS (SELECT DISTINCT ON (lpb_id) lpb_id, upper(btrim(divisi)) AS divisi FROM gudang_lpb WHERE btrim(divisi) <> '')
            SELECT u.id::text AS id, u.nomor, u.pemasok, coalesce(l.divisi, '') AS divisi, u.jatuh_tempo::text AS "jatuhTempo", u.sisa::float8 AS nilai FROM kas_utang u LEFT JOIN l ON l.lpb_id = u.id WHERE u.sisa > 0`),
        baris<Ajuan & { terbaca: boolean; utangTertinggal: boolean }>(sql`SELECT ${AJUAN}, bayar_nomor IN (SELECT nomor FROM kas_bayar) AS terbaca, coalesce((SELECT max(dibaca_pada) FROM kas_utang) < (SELECT max(dibaca_pada) FROM kas_bayar), false) AS "utangTertinggal" FROM kas_ajuan`),
        // Pembelian 90 hari terakhir menurut jangka waktunya: dasar pembayaran untuk pembelian berikutnya.
        baris<{ n: number; nilai: number }>(sql`SELECT least(greatest(jatuh_tempo - tanggal, 0), ${BATAS.ramal})::int AS n, (sum(nilai) / 90)::float8 AS nilai FROM kas_utang WHERE tanggal > ${hariIni}::date - 91 AND tanggal < ${hariIni}::date GROUP BY 1`),
        daftarRencana(),
        baris<{ value: string }>(sql`SELECT value FROM app_setting WHERE key = ${KUNCI_RAMAL}`).then(([r]) => (r ? JSON.parse(r.value) as InfoRamal : null)),
        baris<Telat>(sql`WITH f AS (SELECT customer_no AS k, max(customer_name) AS nama, sum(outstanding) AS v FROM sales_invoice WHERE outstanding > 0.5 AND due_date ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$' AND to_date(due_date, 'DD/MM/YYYY') < ${hariIni}::date GROUP BY 1)
            SELECT max(f.nama) AS nama, sum(f.v)::float8 AS nilai, coalesce(max(k.lewat), 0)::int AS hari FROM f LEFT JOIN kas_kebiasaan k ON k.customer_no = f.k GROUP BY ${tokoSql(sql`f.k`)} ORDER BY 2 DESC LIMIT 10`),
        baris<{ divisi: string; n: number }>(sql`SELECT upper(btrim(b.name)) AS divisi, count(*)::int AS n FROM stok_kosong s JOIN item i ON i.no = s.item_no JOIN branch b ON b.id = i.branch_id WHERE s.selesai IS NULL GROUP BY 1`),
        // Uang yang keluar hari ini atau sesudahnya: utangnya sudah hilang dari Accurate, tetapi saldo awal hari ini belum terpotong.
        baris<{ id: string; pemasok: string; akun: string; hari: string; nilai: number }>(sql`SELECT id::text AS id, pemasok, akun, tanggal::text AS hari, nilai::float8 AS nilai FROM ${BAYAR} b WHERE tanggal >= ${hariIni}::date`),
    ]);
    const awal = saldoAwal(akun), rapi = (t: string) => t.toUpperCase().replace(/\s+/g, ""), habis = new Map(kosong.map((k) => [k.divisi, k.n])), lamaSebelum = tambahHari(hariIni, -AJUAN_LAMA);
    // Bayar di muka mengurangi utang LPB-nya sebesar yang tertutup, selama uangnya sudah keluar atau CBD-nya sendiri masih ikut perkiraan. Kurang dari batas pembulatan = tertutup.
    const muka = new Map(ajuan.filter((x) => x.muka && (x.ditransfer || x.tanggal >= lamaSebelum)).map((x) => [rapi(x.nomor), x.nilai]));
    const utangSisa = utangSemua.flatMap((u) => { const m = muka.get(rapi(u.nomor)) ?? 0, nilai = u.nilai - m; return m && nilai <= BATAS_PEMBULATAN ? [] : [{ ...u, nilai, muka: m }]; });
    const belum = ajuan.filter((x) => !x.ditransfer && !x.muka), baru = belum.filter((x) => x.tanggal >= lamaSebelum), perLpb = new Map(baru.filter((x) => x.jenis === "LPB").map((x) => [rapi(x.nomor), x]));
    // Sudah ditransfer tetapi belum dibukukan: uangnya sudah keluar, dan belum terpotong bila saldonya dikonfirmasi sebelum tanggal transfer itu.
    const belumBuku = ajuan.filter((x) => x.ditransfer && !x.dibukukan && !x.muka && x.tanggal >= lamaSebelum);
    // Uangnya sudah keluar, pembayarannya belum terbaca dari Accurate (belum dibukukan, atau nomornya sudah ada tetapi bacaannya tertunda jam sinkron). LPB yang lewat dari AJUAN_LAMA hari kembali dihitung sebagai utang.
    const sudahKeluar = ajuan.filter((x) => x.ditransfer && !x.muka && (x.jenis !== "LPB" || x.tanggal >= lamaSebelum)), belumTerbaca = sudahKeluar.filter((x) => !x.dibukukan || (x.bayarNomor !== "" && !x.terbaca));
    // LPB-nya tidak dihitung lagi sebagai utang, juga selama salinan fakturnya lebih lama daripada salinan pembayarannya. Dengan begitu tiap pembayaran terhitung tepat sekali.
    const dibayar = new Set([...belumTerbaca, ...sudahKeluar.filter((x) => x.dibukukan && x.utangTertinggal)].filter((x) => x.jenis === "LPB").map((x) => rapi(x.nomor)));
    const terbuka = utangSisa.filter((u) => u.jatuhTempo >= tambahHari(hariIni, -BATAS.utangLama) || perLpb.has(rapi(u.nomor))), utangLama = utangSisa.filter((u) => !terbuka.includes(u));
    const pernah = new Map(ajuan.filter((x) => x.ditransfer && !x.muka && x.jenis === "LPB").map((x) => [rapi(x.nomor), x.tanggal]));
    const utang = terbuka.filter((u) => !dibayar.has(rapi(u.nomor))).map((u): Utang => { const x = perLpb.get(rapi(u.nomor)); return { ...u, nilai: x ? x.nilai : u.nilai, diajukan: x?.tanggal ?? null, ditransfer: pernah.get(rapi(u.nomor)), kosong: habis.get(u.divisi) ?? 0 }; });
    // Yang tanggalnya sudah lewat hanya dihitung sejak rekeningnya sendiri dikonfirmasi, karena sebelum itu sudah terpotong di saldonya.
    const perAkun = new Map(akun.filter((a) => a.jenis !== "tidak").map((a) => [a.akun, a])), sejak = (no: string) => { const k = awal.saldo === null ? null : perAkun.get(no)?.konfirmasi; return k ? tambahHari(k.tanggal, 1) : hariIni; };
    const nyala = rencana.filter((r) => r.aktif), jadwal = (masuk: boolean) => nyala.filter((r) => r.masuk === masuk).flatMap((r) => hariRencana(r, sejak(r.akun), akhir).map((hari) => ({ id: `R:${r.id}:${hari}`, siapa: r.keterangan, hari, nilai: r.nominal })));
    const keluar: Keluar[] = [
        ...utang.map((u): Keluar => ({ id: u.id, siapa: u.pemasok, hari: u.diajukan ?? u.jatuhTempo, nilai: u.nilai, jenis: "utang" })),
        ...baru.filter((x) => x.jenis !== "LPB").map((x): Keluar => ({ id: `A:${x.id}`, siapa: x.principal, hari: x.tanggal, nilai: x.nilai, jenis: "utang" })),
        ...belumTerbaca.filter((x) => awal.sejak !== null && x.tanggal > awal.sejak).map((x): Keluar => ({ id: `T:${x.id}`, siapa: x.principal, hari: x.tanggal, nilai: x.nilai, jenis: "utang" })),
        ...bayarIni.filter((x) => perAkun.has(x.akun)).map((x): Keluar => ({ id: `B:${x.id}`, siapa: x.pemasok, hari: x.hari, nilai: x.nilai, jenis: "utang" })),
        ...jadwal(false).map((r): Keluar => ({ ...r, jenis: "rencana" }))];
    const perJangka = new Array<number>(BATAS.ramal + 1).fill(0), berikut: number[] = [];
    for (const b of beli) perJangka[b.n] += Math.max(b.nilai, 0);
    for (let i = 0, t = 0; i <= BATAS.ramal; i++) { t += perJangka[i]; berikut.push(t); }
    const besar = new Map<string, { kode: string; nama: string; perHari: Record<string, number>; total: number }>();
    for (const r of ramal) if (r.siapa) { const b = besar.get(r.siapa) ?? { kode: r.siapa, nama: r.nama, perHari: {}, total: 0 }; b.perHari[r.hari] = r.lama; b.total += r.lama; besar.set(r.siapa, b); }
    return {
        akun, setelan, awal, info, utang, telat, adaRencana: nyala.some((r) => !r.masuk), utangLama, ajuanLama: kelompok(belum.filter((x) => x.tanggal < lamaSebelum)), terjadwal: kelompok(baru), belumBuku: kelompok(belumBuku),
        bahan: { mulai: hariIni, saldo: awal.saldo, minimum: setelan.minimum ?? 0, masuk: ramal.filter((r) => !r.siapa), besar: [...besar.values()].sort((a, b) => b.total - a.total), pasti: [...pasti, ...jadwal(true)], keluar, beli: berikut },
    };
}

// ---------------------------------------------------------------- hari ini
export type Tugas = { kunci: string; judul: string; ket: string; nilai?: number; jumlah?: number; bagian: string; mendesak: boolean };
export type Sumber = { nama: string; pada: string | null; /** Lebih lama dari yang seharusnya. */ lama: boolean; ket?: string };
const tugasDari = (d: DasarKas, x: { asing: number; belumLengkap: number }): Tugas[] => {
    const hitung = d.akun.filter((a) => a.jenis !== "tidak"), belum = hitung.filter((a) => !a.konfirmasi), lama = hitung.filter((a) => a.lama), p = d.bahan.saldo === null ? null : proyeksi(d.bahan, 30);
    return [
        ...(p?.kurang ? [{ kunci: "kurang", judul: "Kas diperkirakan kurang", ket: `Mulai ${tanggalWita(p.kurang.mulai)}, paling besar pada ${tanggalWita(p.kurang.pada)}`, nilai: p.kurang.nilai, bagian: "arus", mendesak: true }] : []),
        ...(belum.length ? [{ kunci: "konfirmasi", judul: "Saldo belum dikonfirmasi", ket: belum.map((a) => a.nama).join(", "), jumlah: belum.length, bagian: "hari", mendesak: true }] : []),
        ...(lama.length ? [{ kunci: "lama", judul: `Konfirmasi saldo sudah lebih dari ${BATAS.konfirmasi} hari`, ket: lama.map((a) => a.nama).join(", "), jumlah: lama.length, bagian: "hari", mendesak: false }] : []),
        ...(d.awal.beda ? [{ kunci: "beda", judul: "Saldo dikonfirmasi pada tanggal berbeda", ket: "Uang yang pindah antar rekening di antara tanggal itu bisa terhitung dua kali. Konfirmasi semuanya pada tanggal yang sama", bagian: "hari", mendesak: false }] : []),
        ...(d.belumBuku.n ? [{ kunci: "buku", judul: "Sudah ditransfer, belum dibukukan", ket: "Pembayarannya belum ada di Accurate. Bayar di muka dibukukan sesudah barangnya datang", nilai: d.belumBuku.nilai, jumlah: d.belumBuku.n, bagian: "bayar", mendesak: false }] : []),
        ...(d.ajuanLama.n ? [{ kunci: "ajuan", judul: "Pengajuan lama belum ditransfer", ket: `Tanggal transfernya lewat lebih dari ${AJUAN_LAMA} hari. LPB-nya dihitung menurut jatuh tempo selama belum lewat ${BATAS.utangLama} hari, yang lain tidak ikut perkiraan`, nilai: d.ajuanLama.nilai, jumlah: d.ajuanLama.n, bagian: "bayar", mendesak: false }] : []),
        ...(d.utangLama.length ? [{ kunci: "utang", judul: "Faktur pembelian lama belum lunas", ket: `Lewat lebih dari ${BATAS.utangLama} hari, mungkin sudah dibayar tetapi belum dibukukan. Tidak ikut perkiraan`, nilai: jumlah(d.utangLama, (u) => u.nilai), jumlah: d.utangLama.length, bagian: "bayar", mendesak: false }] : []),
        ...(x.asing ? [{ kunci: "asing", judul: "Mutasi belum teridentifikasi", ket: "Belum diketahui milik dokumen mana", jumlah: x.asing, bagian: "mutasi", mendesak: false }] : []),
        ...(x.belumLengkap ? [{ kunci: "pelunasan", judul: "Tanggal pelunasan belum terbaca lengkap", ket: "Dibaca ulang dari Accurate satu per satu. Perkiraan penerimaan membaik sesudahnya", jumlah: x.belumLengkap, bagian: "terima", mendesak: false }] : []),
        ...(d.setelan.minimum === null ? [{ kunci: "minimum", judul: "Saldo minimum belum ditetapkan", ket: "Peringatan kekurangan memakai batas nol", bagian: "atur", mendesak: false }] : []),
        ...(!d.adaRencana ? [{ kunci: "rencana", judul: "Pengeluaran rutin belum diisi", ket: "Gaji, sewa, pajak, dan cicilan belum ikut dihitung, jadi perkiraan kas masih terlalu longgar", bagian: "atur", mendesak: false }] : []),
    ];
};
const muatPemeriksaan = async () => (await baris<{ asing: number; belumLengkap: number }>(sql`SELECT (SELECT count(*) FROM mutasi_bank m WHERE m.aktif AND NOT EXISTS (SELECT 1 FROM mutasi_pasangan p WHERE p.mutasi_id = m.id AND p.batal_pada IS NULL))::int AS asing,
    (SELECT count(*) FROM kasir_pelunasan_baca WHERE status IN ('gagal', 'sebagian') AND tanggal < (now() AT TIME ZONE 'Asia/Makassar')::date - 1)::int AS "belumLengkap"`))[0];
export const jumlahTugas = async (hariIni: string) => { const [d, x] = await Promise.all([muatDasar(hariIni), muatPemeriksaan()]), t = tugasDari(d, x); return { jumlah: t.length, mendesak: t.filter((y) => y.mendesak).length }; };

export type Posisi = { kunci: string; nama: string; nilai: number | null; jumlah?: number; ket: string };
export async function hariIniKas(hariIni: string, izin: ReadonlySet<string>) {
    const [d, x, giro, [p], sumber, [s]] = await Promise.all([muatDasar(hariIni), muatPemeriksaan(), daftarGiro(izin),
        baris<{ n: number; nilai: number; lewat: number }>(sql`SELECT count(*)::int AS n, coalesce(sum(outstanding), 0)::float8 AS nilai, coalesce(sum(outstanding) FILTER (WHERE due_date ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$' AND to_date(due_date, 'DD/MM/YYYY') < ${hariIni}::date), 0)::float8 AS lewat FROM sales_invoice WHERE outstanding > 0.5`),
        baris<{ nama: string; pada: string | null; jam: number }>(sql`SELECT 'Saldo buku Accurate' AS nama, ${ISO(sql`max(dibaca_pada)`)} AS pada, 3 AS jam FROM kas_saldo UNION ALL SELECT 'Piutang toko', ${ISO(sql`max(synced_at)`)}, 7 FROM sales_invoice
            UNION ALL SELECT 'Pelunasan toko', ${ISO(sql`max(lengkap_pada)`)}, 14 FROM kasir_pelunasan_baca UNION ALL SELECT 'Faktur pembelian', ${ISO(sql`max(dibaca_pada)`)}, 12 FROM kas_utang
            UNION ALL SELECT 'Pembayaran ke pemasok', ${ISO(sql`max(dibaca_pada)`)}, 4 FROM kas_bayar UNION ALL SELECT 'Pengajuan pembayaran', ${ISO(sql`max(dibaca_pada)`)}, 3 FROM kas_ajuan`),
        // Setoran tunai Sales ke Kasir 14 hari terakhir yang belum terlihat di rekening koran.
        baris<{ berkas: number; nilai: number; hari: number }>(sql`WITH s AS (SELECT tanggal, sum(tunai) AS v FROM (SELECT DISTINCT ON (tanggal, salesman_kode) tanggal, tunai FROM kasir_setoran WHERE tanggal > ${hariIni}::date - 15 ORDER BY tanggal, salesman_kode, revisi DESC) x GROUP BY 1)
            SELECT (SELECT count(*) FROM mutasi_berkas WHERE batal_pada IS NULL AND sampai > ${hariIni}::date - 8)::int AS berkas, coalesce(sum(s.v - coalesce(m.v, 0)) FILTER (WHERE s.v > coalesce(m.v, 0)), 0)::float8 AS nilai, count(*) FILTER (WHERE s.v > coalesce(m.v, 0))::int AS hari
            FROM s LEFT JOIN (SELECT rujukan, sum(nilai) AS v FROM mutasi_pasangan WHERE jenis = 'setoran' AND batal_pada IS NULL GROUP BY 1) m ON m.rujukan = s.tanggal::text`)]);
    const kini = Date.now(), hitung = d.akun.filter((a) => a.jenis !== "tidak"), saldo = (j: "bank" | "tunai") => { const a = hitung.filter((y) => y.jenis === j), ada = a.filter((y) => y.kini !== null); return { nilai: ada.length === a.length && a.length ? jumlah(ada, (y) => y.kini!) : null, ket: a.length === 0 ? "Belum ada akun yang dipilih" : ada.length === a.length ? `${a.length} akun, akhir kemarin` : `${a.length - ada.length} dari ${a.length} akun belum dikonfirmasi` }; };
    const buka = giro.lembar.filter((l) => l.status === "diterima" || l.status === "disetor"), nilaiGiro = (l: (typeof buka)[number]) => Number(l.nominal ?? 0);
    const posisi: Posisi[] = [
        { kunci: "bank", nama: "Saldo bank", ...saldo("bank") }, { kunci: "tunai", nama: "Kas fisik", ...saldo("tunai") },
        { kunci: "khusus", nama: "Dana khusus", nilai: d.awal.khusus, ket: "Bagian dari saldo yang tidak boleh dipakai" },
        s.berkas ? { kunci: "setoran", nama: "Setoran dalam perjalanan", nilai: s.nilai, jumlah: s.hari, ket: "Tunai yang diterima Kasir 14 hari terakhir dan belum terlihat di rekening koran" } : { kunci: "setoran", nama: "Setoran dalam perjalanan", nilai: null, ket: "Baru bisa dihitung sesudah rekening koran diimpor" },
        { kunci: "giro", nama: "Giro belum cair", ...(giro.sesiSinkron ? { nilai: jumlah(buka, nilaiGiro), jumlah: buka.length, ket: "Masih dipegang atau sudah disetor ke bank" } : { nilai: null, ket: "Baru bisa dihitung sesudah sambungan Accurate pulih" }) },
        { kunci: "piutang", nama: "Piutang toko", nilai: p.nilai, jumlah: p.n, ket: "Tagihan yang belum lunas" }, { kunci: "lewat", nama: "Piutang lewat jatuh tempo", nilai: p.lewat, ket: "Bagian dari piutang toko" },
        { kunci: "terjadwal", nama: "Pembayaran terjadwal", nilai: d.terjadwal.nilai, jumlah: d.terjadwal.n, ket: "Sudah diajukan, belum ditransfer" },
        { kunci: "transfer", nama: "Transfer belum dibukukan", nilai: d.belumBuku.nilai, jumlah: d.belumBuku.n, ket: "Sudah ditransfer, belum ada pembayarannya di Accurate" }];
    return {
        tersedia: d.awal.saldo, belum: d.awal.belum, minimum: d.setelan.minimum, akun: d.akun, posisi, tugas: tugasDari(d, x),
        sumber: [...sumber.map((r): Sumber => ({ nama: r.nama, pada: r.pada, lama: !r.pada || kini - Date.parse(r.pada) > r.jam * 3_600_000 })), { nama: "Perkiraan penerimaan", pada: d.info?.pada ?? null, lama: !d.info || kini - Date.parse(d.info.pada) > 3 * 3_600_000 }],
    };
}

// ---------------------------------------------------------------- arus kas
const KODE = Object.keys(SKENARIO) as KodeSkenario[];
export type BarisArus = { dari: string; sampai: string; masuk: number; keluar: number; saldo: Record<KodeSkenario, number> };
/** Harian sampai 30 hari, mingguan sampai 13 minggu, dan bulanan untuk 12 bulan. */
function kelompokkan(hari: readonly HariKas[]): [number, number][] {
    if (hari.length <= 31) return hari.map((_, i) => [i, i]);
    const hasil: [number, number][] = [];
    for (let i = 0; i < hari.length;) { let j = i; while (j + 1 < hari.length && (hari.length <= 100 ? j + 1 - i < 7 : hari[j + 1].hari.slice(0, 7) === hari[i].hari.slice(0, 7))) j++; hasil.push([i, j]); i = j + 1; }
    return hasil;
}
export type HarianKas = { hari: string } & Record<KodeSkenario, number>;
export type Ketepatan = { dari: string; sampai: string; hari: number; perkiraan: number; nyata: number };
/** Perkiraan yang disimpan dulu dibandingkan dengan uang yang benar diterima. */
export const ketepatan = (hariIni: string) => baris<Ketepatan>(sql`WITH d AS (SELECT DISTINCT dasar FROM kas_ramal WHERE dasar IN (${hariIni}::date - 8, ${hariIni}::date - 29)),
    r AS (SELECT d.dasar, coalesce(sum(k.lama + k.baru), 0) AS v FROM d LEFT JOIN kas_ramal k ON k.dasar = d.dasar AND k.siapa = '' AND k.hari < ${hariIni}::date GROUP BY 1),
    p AS (SELECT CASE WHEN metode = 'BANK_CHEQUE' THEN coalesce(cheque_date, tanggal) ELSE tanggal END AS hari, sum(cheque_amount) AS v FROM kasir_pelunasan WHERE metode <> 'OTHERS' AND tanggal > ${hariIni}::date - 60 GROUP BY 1)
    SELECT (r.dasar + 1)::text AS dari, (${hariIni}::date - 1)::text AS sampai, (${hariIni}::date - 1 - r.dasar)::int AS hari, r.v::float8 AS perkiraan, coalesce((SELECT sum(p.v) FROM p WHERE p.hari > r.dasar AND p.hari < ${hariIni}::date), 0)::float8 AS nyata FROM r ORDER BY r.dasar DESC`);
export async function arusKas(hariIni: string, panjang: number) {
    const n = HORIZON.some((h) => h.hari === panjang) ? panjang : 30, [d, tepat] = await Promise.all([muatDasar(hariIni), ketepatan(hariIni)]), b = d.bahan;
    const p = Object.fromEntries(KODE.map((k) => [k, proyeksi(b, n, SKENARIO[k].keadaan)])) as Record<KodeSkenario, ReturnType<typeof proyeksi>>, u = p.utama, sampai = tambahHari(hariIni, n - 1), dalam = (h: string) => h <= sampai;
    const rows = kelompokkan(u.hari).map(([i, j]): BarisArus => { const x = u.hari.slice(i, j + 1); return { dari: x[0].hari, sampai: x[x.length - 1].hari, masuk: jumlah(x, (y) => y.masuk), keluar: jumlah(x, (y) => y.keluar), saldo: Object.fromEntries(KODE.map((k) => [k, p[k].hari[j].saldo])) as Record<KodeSkenario, number> }; });
    const acuan = p.utama.kurang ?? p.hati.kurang, tunda = jadwalkan(d, hariIni).rows.filter((r) => r.tingkat === 4 && r.usul > r.semula && !r.takCukup), masuk = b.masuk.filter((r) => dalam(r.hari));
    return {
        hari: n, sampai, saldo: b.saldo, belum: d.awal.belum, minimum: d.setelan.minimum, adaRencana: d.adaRencana, info: d.info, ketepatan: tepat, rows, harian: u.hari.map((h, i): HarianKas => ({ hari: h.hari, hati: Math.round(p.hati.hari[i].saldo), utama: Math.round(h.saldo), baik: Math.round(p.baik.hari[i].saldo) })), utangLama: kelompok(d.utangLama),
        skenario: KODE.map((k) => ({ kode: k, label: SKENARIO[k].label, ket: SKENARIO[k].ket, masuk: p[k].masuk, keluar: p[k].keluar, akhir: p[k].hari[n - 1].saldo, terendah: p[k].terendah, kurang: p[k].kurang })),
        rincian: { lama: jumlah(masuk, (r) => r.lama), baru: jumlah(masuk, (r) => r.baru), pasti: jumlah(b.pasti.filter((r) => dalam(r.hari)), (r) => r.nilai), utang: jumlah(b.keluar.filter((x) => x.jenis === "utang" && dalam(x.hari)), (x) => x.nilai), rencana: jumlah(b.keluar.filter((x) => x.jenis === "rencana" && dalam(x.hari)), (x) => x.nilai), beli: jumlah(b.beli.slice(0, n), (x) => x) },
        sebab: acuan ? penyebab(b, acuan.mulai, d.telat) : [], langkah: acuan ? langkah(acuan.nilai, b, d.telat, jumlah(tunda, (r) => r.nilai)) : [],
    };
}
const MINGGU13 = 91;
export async function cobaKeadaan(hariIni: string, k: Keadaan) {
    const d = await muatDasar(hariIni), h = simulasi(d.bahan, MINGGU13, k), ringkas = (p: ReturnType<typeof proyeksi>) => ({ masuk: p.masuk, keluar: p.keluar, akhir: p.hari[p.hari.length - 1].saldo, terendah: p.terendah, kurang: p.kurang });
    const tunda = jadwalkan(d, hariIni).rows.filter((r) => r.tingkat === 4);
    return { saldo: d.bahan.saldo, belum: d.awal.belum, minimum: d.setelan.minimum, normal: ringkas(h.awal), hasil: ringkas(h.hasil), tambahan: h.tambahan, besar: d.bahan.besar.slice(0, 10).map((b) => ({ nama: b.nama, nilai: jumlah(Object.values(b.perHari), (x) => x) })),
        rows: kelompokkan(h.awal.hari).map(([i, j]) => ({ dari: h.awal.hari[i].hari, sampai: h.awal.hari[j].hari, normal: h.awal.hari[j].saldo, hasil: h.hasil.hari[j].saldo })),
        langkah: langkah(h.hasil.kurang?.nilai ?? h.tambahan, d.bahan, d.telat, jumlah(tunda.filter((r) => r.jatuhTempo <= tambahHari(hariIni, BATAS.tunda)), (r) => r.nilai)) };
}

// ---------------------------------------------------------------- pembayaran pemasok
export type BarisBayar = UrutanBayar & { semula: string; /** null = saldo belum dikonfirmasi, jadi belum bisa diusulkan. */ usul: string; takCukup: boolean };
/** Utang yang jatuh sampai 30 hari ke depan beserta usulan tanggal bayarnya. */
function jadwalkan(d: DasarKas, hariIni: string): { rows: BarisBayar[]; bisa: boolean } {
    const batas = tambahHari(hariIni, 30), pilih = d.utang.filter((u) => (u.diajukan ?? u.jatuhTempo) <= batas), urut = urutBayar(pilih, hariIni), id = new Set(pilih.map((u) => u.id));
    const tanpa = proyeksi({ ...d.bahan, keluar: d.bahan.keluar.filter((x) => !id.has(x.id)) }, 31 + BATAS.tunda, NORMAL).hari.map((h) => h.saldo), bisa = d.bahan.saldo !== null;
    const usul = new Map((bisa ? jadwalBayar(urut, tanpa, hariIni, d.setelan.minimum ?? 0) : []).map((x) => [x.id, x]));
    return { bisa, rows: urut.map((u) => { const x = usul.get(u.id), semula = u.diajukan ?? u.jatuhTempo; return { ...u, semula, usul: x?.usul ?? (semula < hariIni ? hariIni : semula), takCukup: x?.takCukup ?? false }; }) };
}
export async function urutanBayar(hariIni: string) {
    const d = await muatDasar(hariIni), { rows, bisa } = jadwalkan(d, hariIni);
    // Faktur bersisa minus = retur ke pemasok yang belum dipotongkan. Tidak mengurangi jadwal, karena belum tentu dipotong pada pembayaran yang mana.
    const retur = await baris<{ pemasok: string; n: number; nilai: number; tertua: string }>(sql`SELECT pemasok, count(*)::int AS n, -sum(sisa)::float8 AS nilai, min(tanggal)::text AS tertua FROM kas_utang WHERE sisa <= -0.5 GROUP BY 1 ORDER BY 3 DESC, 1`);
    const ajuan = await baris<Ajuan>(sql`SELECT ${AJUAN} FROM kas_ajuan WHERE NOT muka AND ((NOT ditransfer AND tanggal < ${hariIni}::date - ${AJUAN_LAMA}::int) OR (ditransfer AND NOT dibukukan AND tanggal >= ${hariIni}::date - ${AJUAN_LAMA}::int)) ORDER BY ditransfer DESC, tanggal`);
    const lama = new Map<string, { pemasok: string; n: number; nilai: number; tertua: string }>();
    for (const u of d.utangLama) { const x = lama.get(u.pemasok) ?? { pemasok: u.pemasok, n: 0, nilai: 0, tertua: u.jatuhTempo }; lama.set(u.pemasok, { ...x, n: x.n + 1, nilai: x.nilai + u.nilai, tertua: u.jatuhTempo < x.tertua ? u.jatuhTempo : x.tertua }); }
    return { rows, bisa, belum: d.awal.belum, minimum: d.setelan.minimum, lama: [...lama.values()].sort((a, b) => b.nilai - a.nilai), retur, ajuan };
}

// ---------------------------------------------------------------- penerimaan per toko
export type BarisTerima = { kode: string; nama: string; divisi: string; faktur: number; sisa: number; lewat: number; /** Jatuh tempo resmi terdekat yang belum lewat, atau yang tertua bila semua lewat. */ tempo: string | null; /** Menurut kebiasaan tokonya; null = belum cukup riwayat, atau semua sudah lebih tua dari kebiasaannya. */ kira: string | null; umur: number | null; umurAkhir: number | null; lewatBiasa: number | null };
const TERBUKA = sql`SELECT id, number, customer_no AS k, customer_name AS nama, coalesce(nullif(upper(btrim(cabang_faktur)), ''), '') AS divisi, to_date(trans_date, 'DD/MM/YYYY') AS t, to_date(nullif(due_date, ''), 'DD/MM/YYYY') AS jt, outstanding AS o, total_amount AS v FROM sales_invoice WHERE outstanding > 0.5 AND trans_date ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$'`;
export async function penerimaan(hariIni: string, cari: string): Promise<{ rows: BarisTerima[]; semua: number }> {
    const q = teks(cari, 80), rows = await baris<BarisTerima & { semua: number }>(sql`WITH f AS (${TERBUKA})
        SELECT f.k AS kode, max(f.nama) AS nama, max(f.divisi) AS divisi, count(*)::int AS faktur, sum(f.o)::float8 AS sisa, coalesce(sum(f.o) FILTER (WHERE f.jt < ${hariIni}::date), 0)::float8 AS lewat, coalesce(min(f.jt) FILTER (WHERE f.jt >= ${hariIni}::date), min(f.jt))::text AS tempo,
            min(f.t + k.umur) FILTER (WHERE f.t + k.umur >= ${hariIni}::date)::text AS kira, max(k.umur) AS umur, max(k.umur_akhir) AS "umurAkhir", max(k.lewat) AS "lewatBiasa", count(*) OVER ()::int AS semua
        FROM f LEFT JOIN kas_kebiasaan k ON k.customer_no = f.k WHERE ${q ? sql`(f.nama ILIKE ${polaLike(q)} OR f.k ILIKE ${polaLike(q)})` : sql`true`} GROUP BY f.k ORDER BY sum(f.o) DESC LIMIT 200`);
    return { rows, semua: rows[0]?.semua ?? 0 };
}
export async function tokoIni(kode: string, hariIni: string) {
    const [faktur, tagih, [k]] = await Promise.all([
        baris<{ id: number; nomor: string; nama: string; tanggal: string; tempo: string | null; total: number; sisa: number; kira: string | null }>(sql`WITH f AS (${TERBUKA} AND customer_no = ${kode}) SELECT f.id::float8 AS id, f.number AS nomor, f.nama, f.t::text AS tanggal, f.jt::text AS tempo, f.v::float8 AS total, f.o::float8 AS sisa,
            CASE WHEN f.t + k.umur >= ${hariIni}::date THEN (f.t + k.umur)::text END AS kira FROM f LEFT JOIN kas_kebiasaan k ON k.customer_no = f.k ORDER BY f.jt, f.id LIMIT 300`),
        baris<{ tanggal: string; status: string; nominal: number | null; alasan: string | null; catatan: string | null }>(sql`SELECT date::text AS tanggal, tagih_status AS status, tagih_nominal::float8 AS nominal, tagih_alasan AS alasan, tagih_catatan AS catatan FROM ao_control_daily WHERE cust_code = ${kode} AND tagih_status IS NOT NULL AND date > ${tambahHari(hariIni, -60)} ORDER BY date DESC LIMIT 10`),
        baris<{ faktur: number; awal: number; umur: number; akhir: number; lewat: number }>(sql`SELECT faktur, umur_awal AS awal, umur, umur_akhir AS akhir, lewat FROM kas_kebiasaan WHERE customer_no = ${kode}`)]);
    return { faktur, tagih, kebiasaan: k ?? null };
}

// ---------------------------------------------------------------- modal kerja
export type BarisModal = { bulan: string; divisi: string } & Modal & ReturnType<typeof umurModal>;
export async function modalKerja() {
    const r = await baris<{ bulan: string; divisi: string } & Modal>(sql`SELECT bulan, divisi, piutang::float8 AS piutang, penjualan::float8 AS penjualan, persediaan::float8 AS persediaan, pokok::float8 AS pokok, utang::float8 AS utang, pembelian::float8 AS pembelian FROM kas_modal ORDER BY bulan DESC, divisi`);
    const bulan = [...new Set(r.map((x) => x.bulan))], hitung = (x: { bulan: string; divisi: string } & Modal): BarisModal => ({ ...x, divisi: x.divisi === "?" ? "Divisi belum diketahui" : x.divisi, ...umurModal(x) });
    const total = (b: string): BarisModal => { const x = r.filter((y) => y.bulan === b), j = (k: keyof Modal) => jumlah(x, (y) => y[k]); return hitung({ bulan: b, divisi: "", piutang: j("piutang"), penjualan: j("penjualan"), persediaan: j("persediaan"), pokok: j("pokok"), utang: j("utang"), pembelian: j("pembelian") }); };
    const [cakupan] = await baris<{ ada: number; semua: number }>(sql`SELECT count(*) FILTER (WHERE harga > 0)::int AS ada, count(*)::int AS semua FROM gudang_lpb WHERE tanggal > (now() AT TIME ZONE 'Asia/Makassar')::date - 90`);
    return { bulan, total: bulan.map(total), rows: r.filter((x) => x.bulan === bulan[0]).map(hitung), lalu: r.filter((x) => x.bulan === bulan[1]).map(hitung), cakupan };
}

// ---------------------------------------------------------------- telusur (Q112)
export type Langkah = { nama: string; nomor: string; tanggal: string; nilai: number; ket: string };
export async function telusur(cari: string) {
    const q = teks(cari, 60);
    if (q.length < 4) return { temuan: [] };
    const [jual, beli] = await Promise.all([
        baris<{ id: number; nomor: string; nama: string; tanggal: string; tempo: string; total: number; sisa: number }>(sql`SELECT id::float8 AS id, number AS nomor, customer_name AS nama, trans_date AS tanggal, due_date AS tempo, total_amount::float8 AS total, outstanding::float8 AS sisa FROM sales_invoice WHERE number = upper(${q}) OR number = ${q} LIMIT 3`),
        baris<{ id: number; nomor: string; pemasok: string; tanggal: string; tempo: string; nilai: number; sisa: number }>(sql`SELECT id::float8 AS id, nomor, pemasok, tanggal::text AS tanggal, jatuh_tempo::text AS tempo, nilai::float8 AS nilai, sisa::float8 AS sisa FROM kas_utang WHERE upper(nomor) = upper(${q}) LIMIT 3`)]);
    const mutasi = (jenis: string, rujukan: string[]) => baris<{ rujukan: string; tanggal: string; nilai: number; ket: string }>(sql`SELECT p.rujukan, m.tanggal::text AS tanggal, p.nilai::float8 AS nilai, m.ket FROM mutasi_pasangan p JOIN mutasi_bank m ON m.id = p.mutasi_id WHERE p.batal_pada IS NULL AND p.jenis = ${jenis} AND p.rujukan IN (${sql.join([...rujukan, ""].map((x) => sql`${x}`), sql`, `)})`);
    const iso = (d: string) => d.split("/").reverse().join("-");
    const temuan = await Promise.all([
        ...jual.map(async (f) => {
            const p = await baris<{ id: string; nomor: string; tanggal: string; nilai: number; metode: string; cek: string | null; cair: string | null }>(sql`SELECT p.pelunasan_id::text AS id, p.nomor, p.tanggal::text AS tanggal, x.invoice_payment::float8 AS nilai, p.metode, p.cheque_no AS cek, p.cheque_date::text AS cair FROM kasir_pelunasan_faktur x JOIN kasir_pelunasan p USING (database_id, pelunasan_id) WHERE x.faktur_id = ${f.id} ORDER BY p.tanggal, p.nomor LIMIT 50`);
            const m = await mutasi("pelunasan", p.map((x) => x.id));
            return { jenis: "jual" as const, judul: f.nomor, pihak: f.nama, sisa: f.sisa, langkah: [{ nama: "Faktur penjualan", nomor: f.nomor, tanggal: iso(f.tanggal), nilai: f.total, ket: f.tempo ? `Jatuh tempo ${f.tempo}` : "" }, ...p.flatMap((x): Langkah[] => [{ nama: x.metode === "BANK_CHEQUE" ? "Pelunasan dengan giro" : "Pelunasan", nomor: x.nomor, tanggal: x.tanggal, nilai: x.nilai, ket: x.cek ? `Giro ${x.cek}${x.cair ? `, cair ${x.cair}` : ""}` : "" }, ...m.filter((y) => y.rujukan === x.id).map((y): Langkah => ({ nama: "Masuk rekening bank", nomor: "", tanggal: y.tanggal, nilai: y.nilai, ket: y.ket }))])], ujung: f.sisa > 0.5 ? "Masih ada sisa tagihan." : m.length ? "" : "Lunas di Accurate. Mutasi banknya belum dipasangkan." };
        }),
        ...beli.map(async (f) => {
            const semua = await baris<Ajuan>(sql`SELECT ${AJUAN} FROM kas_ajuan WHERE upper(nomor) = upper(${f.nomor}) ORDER BY tanggal LIMIT 20`), a = semua.filter((x) => !x.muka), cbd = semua.find((x) => x.muka), no = a.map((x) => x.bayarNomor).filter(Boolean);
            const b = no.length ? await baris<{ id: string; nomor: string; tanggal: string; nilai: number }>(sql`SELECT id::text AS id, nomor, tanggal::text AS tanggal, nilai::float8 AS nilai FROM kas_bayar WHERE nomor IN (${sql.join(no.map((x) => sql`${x}`), sql`, `)}) LIMIT 20`) : [], m = await mutasi("pembayaran", b.map((x) => x.id));
            return { jenis: "beli" as const, judul: f.nomor, pihak: f.pemasok, sisa: f.sisa, langkah: [{ nama: "Faktur pembelian", nomor: f.nomor, tanggal: f.tanggal, nilai: f.nilai, ket: `Jatuh tempo ${f.tempo}` }, ...a.map((x): Langkah => ({ nama: x.ditransfer ? "Pengajuan, sudah ditransfer" : "Pengajuan, belum ditransfer", nomor: x.sppd, tanggal: x.tanggal, nilai: x.nilai, ket: "" })), ...b.flatMap((x): Langkah[] => [{ nama: "Pembayaran di Accurate", nomor: x.nomor, tanggal: x.tanggal, nilai: x.nilai, ket: "Bisa mencakup beberapa faktur" }, ...m.filter((y) => y.rujukan === x.id).map((y): Langkah => ({ nama: "Keluar dari rekening bank", nomor: "", tanggal: y.tanggal, nilai: y.nilai, ket: y.ket }))])], ujung: f.sisa > 0.5 ? (!cbd ? "Belum lunas di Accurate." : !cbd.ditransfer ? `Masuk pengajuan bayar di muka (CBD) senilai ${rupiah(cbd.nilai)} yang belum ditransfer.` : f.sisa - cbd.nilai > BATAS_PEMBULATAN ? `${rupiah(cbd.nilai)} sudah dibayar di muka lewat CBD, sisanya ${rupiah(f.sisa - cbd.nilai)}. Pelunasannya belum dibukukan di Accurate.` : "Sudah dibayar di muka lewat CBD. Pelunasannya belum dibukukan di Accurate.") : m.length ? "" : b.length ? "Lunas di Accurate. Mutasi banknya belum dipasangkan." : "Lunas di Accurate. Nomor pembayarannya tidak tercatat pada pengajuan LPB ini." };
        })]);
    return { temuan };
}

// Bentuk jawaban untuk layarnya.
export type IsiHariIni = Awaited<ReturnType<typeof hariIniKas>>;
export type IsiArus = Awaited<ReturnType<typeof arusKas>>;
export type IsiCoba = Awaited<ReturnType<typeof cobaKeadaan>>;
export type IsiBayar = Awaited<ReturnType<typeof urutanBayar>>;
export type IsiTerima = Awaited<ReturnType<typeof penerimaan>>;
export type IsiToko = Awaited<ReturnType<typeof tokoIni>>;
export type IsiModal = Awaited<ReturnType<typeof modalKerja>>;
export type IsiTelusur = Awaited<ReturnType<typeof telusur>>;
