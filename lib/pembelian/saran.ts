/*
 * Tujuan: Saran beli per barang (owner Q98, Q444-Q449, Q453-Q455, Q466), harga beli yang berubah dan akibatnya ke margin (Q464), target principal (Q452), dan daftar pekerjaan Pembelian.
 * Caller: app/api/pembelian. Uji: ./pembelian-pg.test.ts. Dependensi: ./aturan, ./db, lib/gudang/persediaan (siapkanLaku), lib/stok/db (tersedia), lib/gudang/db.
 * Main Functions: saranBeli, ringkasanDivisi, perubahanHarga, daftarPo, targetBulan, tugasBeli, jumlahTugasBeli.
 * Side Effects: tidak ada; hanya SELECT. Stok, order berjalan, LPB, dan penjualan semuanya dari salinan Accurate yang disegarkan webhook dan jadwal.
 */
import { sql } from "drizzle-orm";
import { beliPo } from "@/db/schema";
import { db } from "@/lib/db";
import { selisihHari } from "@/lib/form-kontrol/saran-stok";
import { bulat } from "@/lib/gudang/aturan";
import { baris, teksJumlah } from "@/lib/gudang/db";
import { siapkanLaku, type Laku } from "@/lib/gudang/persediaan";
import { GUDANG_STOK, rasioSatuan } from "@/lib/order-cabang";
import { tersedia } from "@/lib/stok/db";
import { BAWAAN, KELOMPOK_PO, aturanUntuk, cukupHari, hitungSaran, kelompokPo, perkiraanHarian, perluTindakan, selisihTerbuka, stokBerlebih, usulPengaman, type KelompokPo } from "./aturan";
import { dalamPerjalanan, daftarPesanan, lamaKirim, muatAturan, muatSemua, type Aktor, type SemuaPesanan } from "./db";

/** Margin dari harga jual rata-rata (sebelum PPN) 30 hari terakhir, atau 90 hari bila 30 hari ini tidak ada penjualan. */
const hargaJual = (l: Laku | undefined) => (!l ? null : l.laku30 > 0 && l.dpp30 > 0 ? l.dpp30 / l.laku30 : l.laku > 0 && l.dpp > 0 ? l.dpp / l.laku : null);
const marginDari = (jual: number | null, beli: number | null) => (jual && beli ? (jual - beli) / jual : null);
const urutSatuan = (rasio: Record<string, number>) => Object.entries(rasio).sort((a, b) => b[1] - a[1]).map(([nama, isi]) => ({ nama, isi })), SATUAN_KOSONG = { nama: "", isi: 1 };
const satuanBesar = (rasio: Record<string, number>) => urutSatuan(rasio)[0] ?? SATUAN_KOSONG;
/** Satuan terbesar yang masih membagi habis kelipatan pesannya, supaya jumlahnya selalu angka bulat. */
const satuanPesan = (rasio: Record<string, number>, kelipatan: number) => urutSatuan(rasio).find((s) => Number.isInteger(bulat(kelipatan / s.isi))) ?? SATUAN_KOSONG;

type Bahan = { no: string; kodePrincipal: string; nama: string; divisi: string; pemasok: string; harga: number | null; rasio: Record<string, number> };
async function bahan(divisi: string | null, no: string | null = null): Promise<Bahan[]> {
    const rows = await baris<Omit<Bahan, "rasio"> & Parameters<typeof rasioSatuan>[0]>(sql`WITH l AS (SELECT DISTINCT ON (item_no) item_no, pemasok FROM gudang_lpb WHERE pemasok <> '' ORDER BY item_no, tanggal DESC, lpb_id DESC),
            h AS (SELECT DISTINCT ON (item_no) item_no, harga FROM gudang_lpb WHERE harga > 0 ORDER BY item_no, tanggal DESC, lpb_id DESC),
            k AS (SELECT DISTINCT ON (target_code) target_code, source_code FROM principal_mapping WHERE kind = 'item' ORDER BY target_code, updated_at DESC, source_code)
        SELECT DISTINCT ON (i.no) i.no, coalesce(k.source_code, '') AS "kodePrincipal", i.name AS nama, upper(btrim(b.name)) AS divisi, coalesce(l.pemasok, '') AS pemasok, h.harga::float8 AS harga, i.unit1_name AS "unit1Name", i.unit2_name AS "unit2Name", i.unit3_name AS "unit3Name", i.unit4_name AS "unit4Name", i.unit5_name AS "unit5Name", i.ratio2, i.ratio3, i.ratio4, i.ratio5
        FROM item i JOIN branch b ON b.id = i.branch_id LEFT JOIN l ON l.item_no = i.no LEFT JOIN h ON h.item_no = i.no LEFT JOIN k ON k.target_code = i.no
        WHERE NOT i.suspended AND (${divisi}::text IS NULL OR upper(btrim(b.name)) = ${divisi}) AND (${no}::text IS NULL OR i.no = ${no}) ORDER BY i.no`);
    return rows.map((r) => ({ ...r, rasio: rasioSatuan(r) }));
}
/** 6 bulan penuh terakhir dan bulan ini, seperti kolom penjualan di formulir PO. */
const bulanTerakhir = (hariIni: string) => Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(Number(hariIni.slice(0, 4)), Number(hariIni.slice(5, 7)) - 7 + i, 1)).toISOString().slice(0, 7));
async function terjualPerBulan(kode: readonly string[], bulan: readonly string[]): Promise<Map<string, number[]>> {
    const per = new Map<string, number[]>();
    for (const r of await baris<{ no: string; bulan: string; n: number }>(sql`SELECT item_no AS no, to_char(tanggal, 'YYYY-MM') AS bulan, sum(qty)::float8 AS n FROM omzet_barang_hari WHERE tanggal >= ${`${bulan[0]}-01`}::date AND item_no = ANY(${sql.param(kode)}::text[]) GROUP BY 1, 2`)) {
        const i = bulan.indexOf(r.bulan);
        if (i >= 0) { const isi = per.get(r.no) ?? bulan.map(() => 0); isi[i] = r.n; per.set(r.no, isi); }
    }
    return per;
}
export type KeadaanSaran = "beli" | "cukup" | "periksa" | "berhenti";
export type BarisSaran = {
    no: string; kodePrincipal: string; nama: string; pemasok: string; rasio: Record<string, number>; /** Satuan untuk memesan. */ satuan: { nama: string; isi: number }; kelipatan: number;
    stok: string | null; ditahan: string; dipesan: string; perjalanan: string; kebutuhan: string; /** Satuan terkecil. */ saran: number; saranTeks: string;
    perHari: number; /** Terjual tiap bulan di `HasilSaranBeli.bulan`, satuan terkecil; kosong = tidak dimuat atau tidak terjual. */ terjual: number[]; /** Stok layak jual ditambah yang dalam perjalanan dan sisa kode lamanya. */ punya: number; habisHari: number | null; kebutuhanHari: number; pengamanHari: number; usulPengaman: number | null; /** null = belum diketahui, dihitung BAWAAN.kirim. */ kirimHari: number | null;
    /** Kosong sebelum barang berikutnya datang (Q447); hanya bila lama kirimnya diketahui. */ kosong: { hari: number; teks: string } | null;
    keadaan: KeadaanSaran; alasan: string; banding: string | null; kurangOrder: boolean; /** Satuan terkecil; 0 = tidak berlebih. */ berlebih: number; harga: number | null; margin: number | null;
};
export type HasilSaranBeli = { rows: BarisSaran[]; bulan: string[]; minimum: { pemasok: string; nilai: number }[]; /** Tanpa pesanan tercatat, yang dalam perjalanan belum tentu benar. */ adaPesanan: boolean; peringatan: string | null };
type Perlengkapan = { laku: Map<string, Laku>; /** Isi gudang yang sudah lewat tanggal, per barang. */ lewat: Map<string, number>; aturan: Awaited<ReturnType<typeof muatAturan>>; semua: SemuaPesanan; po: Map<string, number> };
async function siapkan(hariIni: string, semua?: SemuaPesanan): Promise<Perlengkapan> {
    const [laku, aturan, s, po, lewat] = await Promise.all([siapkanLaku(), muatAturan(), semua ?? muatSemua(hariIni), db.select().from(beliPo),
        baris<{ no: string; n: number }>(sql`SELECT item_no AS no, sum(sisa)::float8 AS n FROM gudang_isi WHERE gudang = ${GUDANG_STOK} AND NOT tutup AND kedaluwarsa < (now() AT TIME ZONE 'Asia/Makassar')::date GROUP BY 1`)]), sisa = new Map<string, number>();
    for (const p of po) if (kelompokPo(p.barang, p.tanggal, hariIni) === "baru") for (const b of p.barang) if (b.sisa > 0) sisa.set(b.itemNo, bulat((sisa.get(b.itemNo) ?? 0) + b.sisa));
    return { laku, aturan, semua: s, po: sisa, lewat: new Map(lewat.map((r) => [r.no, r.n])) };
}
async function hitung(semuaBarang: readonly Bahan[], x: Perlengkapan, a: Aktor): Promise<{ rows: (BarisSaran & { divisi: string })[]; peringatan: string | null }> {
    /** Pembanding yang tidak dibeli lagi = kode lama barang ini: penjualan dan sisa stoknya pindah ke kode baru, seperti kode lama yang digabung di formulir PO. */
    const kodeLama = (banding: string | null) => (banding && x.aturan.get(`barang|${banding}`)?.berhenti ? banding : null);
    const { barang: stok, peringatan } = await tersedia([...new Set(semuaBarang.flatMap((b) => [b.no, kodeLama(x.aturan.get(`barang|${b.no}`)?.bandingItemNo ?? null) ?? b.no]))], { semua: true } as Parameters<typeof tersedia>[1]), jalan = dalamPerjalanan(x.semua), lama = lamaKirim(x.semua);
    const tertahan = (no: string) => bulat((stok[no]?.pemeriksaan ?? 0) + (stok[no]?.cadangan ?? 0) + (x.lewat.get(no) ?? 0));
    /** Satu kode lama bisa dipecah ke beberapa kode baru: sisa stoknya dibagi menurut persennya, tidak dihitung penuh di tiap kode. */
    const porsi = new Map<string, number>();
    for (const u of x.aturan.values()) if (u.jenis === "barang" && u.bandingItemNo && !u.berhenti) porsi.set(u.bandingItemNo, (porsi.get(u.bandingItemNo) ?? 0) + (u.bandingPersen ?? 0));
    const sisaDari = (no: string, bagian: number) => Math.floor(Math.max(0, (stok[no]?.stok ?? 0) - tertahan(no) - (stok[no]?.dipesan ?? 0)) * bagian / Math.max(100, porsi.get(no) ?? 0));
    const rows = semuaBarang.flatMap((b): (BarisSaran & { divisi: string })[] => {
        const s = stok[b.no], u = aturanUntuk(x.aturan, b.divisi, b.pemasok, b.no), r = x.laku.get(b.no), t = (n: number) => teksJumlah(n, b)!;
        const lamanya = kodeLama(u.bandingItemNo), mirip = u.bandingItemNo && (lamanya || !(r && r.laku > 0)) ? x.laku.get(u.bandingItemNo) : undefined, perHari = perkiraanHarian(r) + (mirip ? perkiraanHarian(mirip) * (u.bandingPersen! / 100) : 0), sisaLama = lamanya ? sisaDari(lamanya, u.bandingPersen!) : 0;
        // Satu kiriman bisa tercatat di pesanan dan di PO Accurate; yang lebih besar dipakai supaya tidak terhitung dua kali (Q445).
        const perjalanan = Math.max(jalan.get(b.no) ?? 0, x.po.get(b.no) ?? 0), ditahan = tertahan(b.no), dipesan = s?.dipesan ?? 0;
        if (!perHari && !dipesan && !perjalanan && !(s?.stok ?? 0) && !u.berhenti) return []; // tidak ada stok, penjualan, maupun pesanan
        const kelipatan = u.kelipatan ?? satuanBesar(b.rasio).isi, satuan = satuanPesan(b.rasio, kelipatan), kebutuhanHari = u.kebutuhanHari ?? BAWAAN.kebutuhan, pengamanHari = u.pengamanHari ?? BAWAAN.pengaman, kirimHari = u.kirimHari ?? lama.get(b.pemasok) ?? null, tutupHari = kebutuhanHari + (kirimHari ?? BAWAAN.kirim);
        const h = hitungSaran({ stok: s?.stok ?? null, ditahan, dipesan, perjalanan: bulat(perjalanan + sisaLama), perHari, kebutuhanHari: tutupHari, pengamanHari, minimum: u.minimum, kelipatan, berhenti: u.berhenti }), punya = bulat(h.layak + perjalanan + sisaLama), habisHari = lamanya ? cukupHari(h.layak + sisaLama, perHari) : h.habisHari, kosongHari = kirimHari !== null && habisHari !== null ? kirimHari - habisHari : 0;
        const keadaan: KeadaanSaran = u.berhenti ? "berhenti" : h.saran > 0 ? "beli" : s?.stok == null || h.jarang !== null || (!perHari && punya > 0) ? "periksa" : "cukup", harga = b.harga;
        return [{
            divisi: b.divisi, no: b.no, kodePrincipal: b.kodePrincipal, nama: b.nama, pemasok: b.pemasok, rasio: b.rasio, satuan, kelipatan, stok: s?.stok == null ? null : t(s.stok), ditahan: ditahan ? t(ditahan) : "", dipesan: dipesan ? t(dipesan) : "", perjalanan: perjalanan ? t(perjalanan) : "", kebutuhan: t(Math.ceil(h.kebutuhan)), saran: h.saran, saranTeks: h.saran ? t(h.saran) : "",
            perHari, terjual: [], punya, habisHari, kebutuhanHari, pengamanHari, usulPengaman: usulPengaman(r, tutupHari) ?? (lamanya ? usulPengaman(x.laku.get(lamanya), tutupHari) : null), kirimHari, kosong: kosongHari > 0 && !u.berhenti ? { hari: kosongHari, teks: t(Math.ceil(kosongHari * perHari)) } : null, keadaan,
            alasan: u.berhenti ? u.alasan : s?.stok == null ? "Stoknya belum terbaca dari Accurate." : h.jarang !== null ? `Terjual sangat sedikit 90 hari terakhir${h.layak ? "" : ", bisa jadi karena stoknya kosong"}. Pesanan terkecilnya cukup untuk ${h.jarang.toLocaleString("id-ID")} hari.` : keadaan === "periksa" ? "Ada stok, tetapi tidak ada penjualan 90 hari terakhir." : "", banding: lamanya ? `${lamanya}, kode lama${sisaLama ? `, sisa stoknya yang dihitung ${t(sisaLama)}` : ""}` : mirip ? u.bandingItemNo : null, kurangOrder: dipesan > h.layak, berlebih: stokBerlebih(h.layak, bulat(perjalanan + sisaLama), perHari, tutupHari + pengamanHari, satuanBesar(b.rasio).isi),
            harga: a.harga ? harga : null, margin: a.harga ? marginDari(hargaJual(r), harga) : null,
        }];
    });
    return { rows, peringatan };
}
const URUT: KeadaanSaran[] = ["beli", "periksa", "cukup", "berhenti"];
export async function saranBeli(divisi: string, hariIni: string, a: Aktor): Promise<HasilSaranBeli> {
    const bulan = bulanTerakhir(hariIni), [b, x] = await Promise.all([bahan(divisi), siapkan(hariIni)]), [h, terjual] = await Promise.all([hitung(b, x, a), terjualPerBulan(b.map((y) => y.no), bulan)]), pemasok = [...new Set(b.map((y) => y.pemasok).filter(Boolean))];
    return { bulan, rows: h.rows.map((r) => ({ ...r, terjual: terjual.get(r.no) ?? [] })).sort((p, q) => URUT.indexOf(p.keadaan) - URUT.indexOf(q.keadaan) || Number(q.kurangOrder) - Number(p.kurangOrder) || (p.habisHari ?? 1e9) - (q.habisHari ?? 1e9) || p.nama.localeCompare(q.nama)), peringatan: h.peringatan, adaPesanan: x.semua.pesanan.some((p) => p.kepala.divisi === divisi),
        minimum: !a.harga ? [] : pemasok.flatMap((p) => { const n = aturanUntuk(x.aturan, divisi, p, "").minimumNilai; return n ? [{ pemasok: p, nilai: n }] : []; }) };
}
/** Satu barang, untuk menghitung untung rugi program principal (Q450). null = tidak ada stok, penjualan, maupun pesanan. */
export async function saranBarang(no: string, hariIni: string, a: Aktor): Promise<{ barang: BarisSaran | null }> {
    const [b, x] = await Promise.all([bahan(null, no), siapkan(hariIni)]);
    return { barang: (await hitung(b, x, a)).rows[0] ?? null };
}
export type RingkasDivisi = { divisi: string; beli: number; kosong: number; hampir: number; nilai: number | null };
/** Semua divisi sekaligus: berapa barang laku yang kosong, hampir habis, dan perlu dibeli. */
export async function ringkasanDivisi(hariIni: string, a: Aktor, semua?: SemuaPesanan): Promise<RingkasDivisi[]> {
    const [b, x] = await Promise.all([bahan(null), siapkan(hariIni, semua)]), { rows } = await hitung(b, x, a), per = new Map<string, RingkasDivisi>();
    for (const r of rows) {
        const d = per.get(r.divisi) ?? { divisi: r.divisi, beli: 0, kosong: 0, hampir: 0, nilai: a.harga ? 0 : null }, laku = r.habisHari !== null && (r.keadaan === "beli" || r.keadaan === "cukup");
        if (r.keadaan === "beli") { d.beli++; if (d.nilai !== null) d.nilai += r.saran * (r.harga ?? 0); }
        if (laku && r.habisHari === 0) d.kosong++; else if (laku && r.habisHari! < 7) d.hampir++;
        per.set(r.divisi, d);
    }
    return [...per.values()].filter((d) => d.beli + d.kosong + d.hampir > 0).sort((p, q) => q.kosong - p.kosong || q.beli - p.beli || p.divisi.localeCompare(q.divisi));
}

// ---------------------------------------------------------------- harga beli
export type BarisHarga = { itemNo: string; nama: string; divisi: string; nomor: string; tanggal: string; satuan: string; /** Per satuan itu, sebelum PPN. */ lama: number; baru: number; persen: number; marginLama: number | null; marginBaru: number | null };
/** Harga LPB 30 hari terakhir yang berbeda dari LPB barang itu sebelumnya; barang bonus (harga nol) tidak ikut. Naik lebih dulu. */
export async function perubahanHarga(): Promise<{ rows: BarisHarga[]; belumTerbaca: number }> {
    const [rows, laku, [k]] = await Promise.all([baris<{ no: string; nama: string; divisi: string; nomor: string; tanggal: string; lama: number; baru: number } & Parameters<typeof rasioSatuan>[0]>(sql`
        WITH h AS (SELECT item_no, lpb_id, min(nomor) AS nomor, min(tanggal) AS tanggal, sum(jumlah * harga) / sum(jumlah) AS harga FROM gudang_lpb WHERE harga > 0 AND jumlah > 0 GROUP BY 1, 2),
            u AS (SELECT *, lag(harga) OVER (PARTITION BY item_no ORDER BY tanggal, lpb_id) AS lama FROM h)
        SELECT DISTINCT ON (u.tanggal, u.lpb_id, u.item_no) u.item_no AS no, i.name AS nama, coalesce(upper(btrim(b.name)), '') AS divisi, u.nomor, u.tanggal::text AS tanggal, u.lama::float8 AS lama, u.harga::float8 AS baru, i.unit1_name AS "unit1Name", i.unit2_name AS "unit2Name", i.unit3_name AS "unit3Name", i.unit4_name AS "unit4Name", i.unit5_name AS "unit5Name", i.ratio2, i.ratio3, i.ratio4, i.ratio5
        FROM u JOIN item i ON i.no = u.item_no LEFT JOIN branch b ON b.id = i.branch_id WHERE u.tanggal > (now() AT TIME ZONE 'Asia/Makassar')::date - 30 AND abs(u.harga - u.lama) >= u.lama * ${BAWAAN.hargaBeda}::numeric ORDER BY u.tanggal DESC, u.lpb_id DESC, u.item_no, i.suspended`), siapkanLaku(),
        baris<{ n: number }>(sql`SELECT count(*)::int AS n FROM gudang_lpb WHERE harga IS NULL AND tanggal > (now() AT TIME ZONE 'Asia/Makassar')::date - 90`)]);
    return { belumTerbaca: k.n, rows: rows.map((r): BarisHarga => { const s = satuanBesar(rasioSatuan(r)), jual = hargaJual(laku.get(r.no)); return { itemNo: r.no, nama: r.nama, divisi: r.divisi, nomor: r.nomor, tanggal: r.tanggal, satuan: s.nama, lama: Math.round(r.lama * s.isi), baru: Math.round(r.baru * s.isi), persen: (r.baru - r.lama) / r.lama, marginLama: marginDari(jual, r.lama), marginBaru: marginDari(jual, r.baru) }; })
        .sort((x, y) => Number(y.persen > 0) - Number(x.persen > 0) || Math.abs(y.persen) - Math.abs(x.persen)) };
}

// ---------------------------------------------------------------- PO Accurate dan target
export type BarisDaftarPo = { id: number; nomor: string; tanggal: string; umur: number; pemasok: string; keterangan: string; kelompok: KelompokPo; barang: { itemNo: string; nama: string; jumlah: number; sisa: number }[] };
export async function daftarPo(hariIni: string): Promise<{ rows: BarisDaftarPo[] }> {
    const urut = Object.keys(KELOMPOK_PO).reverse();
    return { rows: (await db.select().from(beliPo)).map((p) => ({ id: p.id, nomor: p.nomor, tanggal: p.tanggal, umur: selisihHari(p.tanggal, hariIni), pemasok: p.pemasok, keterangan: p.keterangan, kelompok: kelompokPo(p.barang, p.tanggal, hariIni), barang: p.barang.filter((b) => b.sisa > 0) })).sort((x, y) => urut.indexOf(x.kelompok) - urut.indexOf(y.kelompok) || y.umur - x.umur) };
}
export type BarisTarget = { divisi: string; target: number | null; datang: number; perjalanan: number; saran: number; /** Yang masih harus dibeli untuk mencapai target. */ kurang: number | null; /** Kekurangan target yang tidak didukung penjualan: bahan bicara dengan principal. */ lebih: number | null; oleh: string | null };
/** Target principal dibandingkan dengan yang sudah datang, dalam perjalanan, dan yang memang dibutuhkan (Q452). Nilai sebelum PPN. */
export async function targetBulan(bulan: string, hariIni: string, a: Aktor): Promise<{ rows: BarisTarget[] }> {
    const [b, x, target, datang] = await Promise.all([bahan(null), siapkan(hariIni), baris<{ divisi: string; nilai: number; oleh: string }>(sql`SELECT divisi, nilai::float8 AS nilai, diubah_nama AS oleh FROM beli_target WHERE bulan = ${bulan}`),
        baris<{ divisi: string; n: number }>(sql`SELECT upper(btrim(b.name)) AS divisi, sum(l.jumlah * l.harga)::float8 AS n FROM gudang_lpb l JOIN (SELECT DISTINCT ON (no) no, branch_id FROM item ORDER BY no, suspended) i ON i.no = l.item_no JOIN branch b ON b.id = i.branch_id WHERE to_char(l.tanggal, 'YYYY-MM') = ${bulan} AND l.harga IS NOT NULL GROUP BY 1`)]);
    const kini = bulan === hariIni.slice(0, 7), { rows } = kini ? await hitung(b, x, a) : { rows: [] }, jalan = dalamPerjalanan(x.semua), harga = new Map(b.map((y) => [y.no, y])), saran = new Map<string, number>(), perjalanan = new Map<string, number>(), tambah = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) ?? 0) + n);
    for (const r of rows) tambah(saran, r.divisi, r.saran * (r.harga ?? 0));
    if (kini) for (const no of new Set([...jalan.keys(), ...x.po.keys()])) { const y = harga.get(no); if (y) tambah(perjalanan, y.divisi, Math.max(jalan.get(no) ?? 0, x.po.get(no) ?? 0) * (y.harga ?? 0)); }
    return { rows: [...new Set([...target.map((t) => t.divisi), ...datang.map((d) => d.divisi)])].sort().map((d): BarisTarget => {
        const t = target.find((y) => y.divisi === d), masuk = Math.round(datang.find((y) => y.divisi === d)?.n ?? 0), j = Math.round(perjalanan.get(d) ?? 0), s = Math.round(saran.get(d) ?? 0), kurang = t ? Math.max(0, t.nilai - masuk - j) : null;
        return { divisi: d, target: t?.nilai ?? null, datang: masuk, perjalanan: j, saran: s, kurang, lebih: kurang === null || !kini ? null : Math.max(0, kurang - s), oleh: t?.oleh ?? null };
    }) };
}

// ---------------------------------------------------------------- pekerjaan
export type BagianBeli = "saran" | "pesanan" | "harga" | "program" | "po" | "aturan";
export type TugasBeli = { kunci: string; judul: string; ket: string; jumlah: number; mendesak: boolean; bagian: BagianBeli };
export async function tugasBeli(hariIni: string, a: Aktor, s?: SemuaPesanan): Promise<TugasBeli[]> {
    const [{ rows }, po] = await Promise.all([daftarPesanan(hariIni, a, s), daftarPo(hariIni)]), ada = (jumlah: number, t: Omit<TugasBeli, "jumlah">): TugasBeli[] => (jumlah ? [{ ...t, jumlah }] : []);
    return [
        ...ada(rows.filter((r) => r.telat > 0).length, { kunci: "telat", judul: "Lewat tanggal janji", ket: "Tanyakan ke principal, lalu perbarui tanggalnya atau batalkan sisanya.", mendesak: true, bagian: "pesanan" }),
        ...ada(rows.filter((r) => selisihTerbuka(r).length > 0).length, { kunci: "selisih", judul: "Berbeda dengan yang datang", ket: "Jumlah, barang, atau harganya tidak sama dengan pesanan.", mendesak: true, bagian: "pesanan" }),
        ...ada(rows.filter((r) => r.keadaan === "menunggu").length, { kunci: "konfirmasi", judul: "Menunggu konfirmasi principal", ket: "Catat jumlah yang disanggupi dan tanggal datangnya.", mendesak: false, bagian: "pesanan" }),
        ...ada(rows.filter((r) => r.keadaan === "nihil").length, { kunci: "nihil", judul: "Tidak ada yang dikirim", ket: "Semua barangnya batal atau tidak disanggupi. Tutup pesanannya, atau perbarui jawaban principal.", mendesak: false, bagian: "pesanan" }),
        ...ada(po.rows.filter((p) => p.kelompok !== "baru").length, { kunci: "po", judul: "PO lama yang belum selesai di Accurate", ket: "Tutup di Accurate bila sisanya memang tidak dikirim lagi.", mendesak: false, bagian: "po" }),
    ];
}
/** Untuk Beranda: pesanan yang perlu ditindak. PO lama tidak ikut supaya angkanya tidak menetap berbulan-bulan. */
export const jumlahTugasBeli = async (hariIni: string, a: Aktor) => (a.catat || a.atur ? (await daftarPesanan(hariIni, a)).rows.filter(perluTindakan).length : 0);
