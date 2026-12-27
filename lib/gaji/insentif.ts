/*
 * Tujuan: Hak insentif per orang dan principal (owner Q378, Q395-Q404). Nilainya selalu dari hitungan Insentif Sales yang sedang berlaku (lib/insentif-hitung); di sini hanya diputuskan siapa penerimanya, dibagi bila salesnya berganti, dan dimasukkan ke gaji. Yang berubah sesudah dibayar menjadi selisih yang diputuskan orang, bukan potongan otomatis.
 * Caller: app/api/gaji, ./lihat, ./saya. Uji: ./gaji-pg.test.ts. Dependensi: lib/insentif-hitung, lib/insentif-sales, ./jalur, ./periode. Main Functions: muatInsentif, tertinggal, pilihanBagi, setujuHak, lepasHak, selesaikanSelisih, tautkanPenerima, syaratInsentif. Side Effects: tulis hr.insentif_hak, hr.kode, hr.gaji_isian, hr.gaji_jejak.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { hrGajiPeriode, hrInsentifHak, hrKode } from "@/db/schema";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { geser } from "@/lib/hr/aturan";
import { catat, kunci, muatKaryawan } from "@/lib/hr/dasar";
import { hitungInsentifSales, hitungInsentifSm, hitungInsentifSpv } from "@/lib/insentif-hitung";
import type { Konstanta } from "@/lib/insentif-konstanta";
import { PAYEE_PRINCIPLE_ALL, parsePayee, payeeCode, type PayeeRole } from "@/lib/insentif-payee";
import { pphInsentif } from "@/lib/insentif-pph";
import { getMergeMap } from "@/lib/insentif-sales";
import { hariKerja, progresBulan } from "@/lib/kalender-kerja";
import { applyMergeMap } from "@/lib/sales-code-merge";
import { CARA_BAGI, HAK_SIAP, SLIP_TERBUKA, TERKUNCI, bagiHak, rupiah, statusHak, type CaraBagi, type StatusGaji, type StatusHak } from "./aturan";
import { ASING, BERUBAH, SENDIRI, TIADA, baris, catatGaji, kunciBulan, kunciGaji, namaBulan, jalankan, tolak, type AktorGaji, type Isian, type Tolak } from "./dasar";
import { kunciHak, kunciHakSama, type KunciHak } from "./jalur";
import { orangGaji, tulisKoreksi } from "./periode";

export type Syarat = { nama: string; capai: number; perlu: number; kurang: number; satuan: "rupiah" | "angka" };
export type BagianHak = { id: string; karyawanId: string; nama: string; bruto: number; pph: number; status: "gaji" | "dibayar"; periode: string; cara: CaraBagi; terkunci: boolean };
export type BarisHak = KunciHak & { nama: string; peran: PayeeRole; branch: string; nilai: number; pph: number; status: StatusHak; beda: number; /** Selisih yang diterima atau dikembalikan, sesudah PPh. */ bedaBersih: number; pemilik: { id: string; nama: string; nomor: string } | null; bagian: BagianHak[]; lunas: { nilai: number; tanggal: string | null } | null; gabungan: string[]; syarat: Syarat[] };
type BarisSales = Awaited<ReturnType<typeof hitungInsentifSales>>["rows"][number];

/** Yang masih kurang supaya tiap syaratnya mulai menghasilkan (Q401). Value Sales Mix GT dinilai gabungan semua principalnya, sama dengan hitungannya. */
export function syaratInsentif(r: BarisSales, semua: readonly BarisSales[], k: Konstanta): Syarat[] {
    const s = (nama: string, capai: number, perlu: number, satuan: Syarat["satuan"] = "angka"): Syarat[] => (perlu > 0 ? [{ nama, capai, perlu, kurang: Math.max(0, perlu - capai), satuan }] : []), b = k.gt.ambangBayar;
    if (r.channel === "MT") return [...s("Value", r.real.value, r.target.value * b, "rupiah"), ...s("Effective Call", r.real.ec, Math.ceil(r.target.ec * b)), ...s("Outlet aktif", r.real.ao, Math.ceil(r.ambangAo * b)), ...s("Item aktif per outlet", r.real.isq, r.target.isq * k.mt.ambangIa)];
    const kelompok = r.tipeSales === "mix" ? semua.filter((x) => x.salesCode === r.salesCode && x.tipeSales === "mix" && x.channel !== "MT" && x.statusInsentif !== "principle" && x.target.value > 0) : [r];
    return [...s(kelompok.length > 1 ? "Value semua principalnya" : "Value", kelompok.reduce((n, x) => n + x.real.value, 0), kelompok.reduce((n, x) => n + x.target.value, 0) * b, "rupiah"), ...s("Outlet aktif", r.real.ao, Math.ceil(r.ambangAo * b))];
}
const akhirBulan = (tahun: number, bulan: number) => geser(`${bulan === 12 ? tahun + 1 : tahun}-${String(bulan === 12 ? 1 : bulan + 1).padStart(2, "0")}-01`, -1);
export const GAGAL_KETENTUAN = "Ketentuan insentif gagal dibaca, jadi nilainya belum bisa dipakai. Coba lagi sebentar.";

/** Semua hak satu bulan. `hanya` = kode milik satu orang, untuk Halaman Saya. */
export async function muatInsentif(tahun: number, bulan: number, hariIni: string, hanya?: ReadonlySet<string>): Promise<{ rows: BarisHak[]; gagal: boolean; sisaHari: number }> {
    const punya = (awal: string) => !hanya || [...hanya].some((k) => k.startsWith(awal)), kosong = Promise.resolve(null);
    const [sales, spv, sm, dukungan, terakhir, lunas, hak, pemilik, selesai, gabung] = await Promise.all([
        hitungInsentifSales(bulan, tahun, hanya ? new Set(hanya) : null), punya("SPV:") ? hitungInsentifSpv(bulan, tahun, null) : kosong, punya("SM:") ? hitungInsentifSm(bulan, tahun, null) : kosong,
        baris<{ k: string }>(sql`SELECT sales_code || '|' || principle AS k FROM incentive_support WHERE period_month = ${bulan} AND period_year = ${tahun}`),
        baris<{ principle: string; t: string }>(sql`SELECT principle, max(date) AS t FROM sales_daily_progress WHERE period_month = ${bulan} AND period_year = ${tahun} GROUP BY 1`),
        baris<{ k: string; nilai: number; tanggal: string | null }>(sql`SELECT sales_code || '|' || principle AS k, total_incentive::float8 AS nilai, to_char(payment_date AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Makassar', 'YYYY-MM-DD') AS tanggal FROM incentive_payments WHERE period_month = ${bulan} AND period_year = ${tahun} AND payment_status = 'lunas'`),
        baris<Omit<BagianHak, "terkunci"> & { k: string; gaji: StatusGaji | null }>(sql`SELECT h.id, h.sales_code || '|' || h.principle AS k, h.karyawan_id AS "karyawanId", o.nama, h.bruto::float8 AS bruto, h.pph::float8 AS pph, h.status, h.cara, p.bulan AS periode, g.status AS gaji FROM hr.insentif_hak h JOIN hr.karyawan o ON o.id = h.karyawan_id JOIN hr.gaji_periode p ON p.id = h.periode_id LEFT JOIN hr.gaji_orang g ON g.periode_id = h.periode_id AND g.karyawan_id = h.karyawan_id WHERE h.bulan = ${bulan} AND h.tahun = ${tahun} AND h.status <> 'lepas' ORDER BY h.pada, h.bruto DESC`),
        baris<{ kode: string; id: string; nama: string; nomor: string }>(sql`SELECT h.kode, k.id, k.nama, k.nomor FROM hr.kode h JOIN hr.karyawan k ON k.id = h.karyawan_id`),
        baris<{ hak: string; bruto: number }>(sql`SELECT DISTINCT ON (hak) hak, hak_bruto::float8 AS bruto FROM hr.gaji_isian WHERE hak LIKE ${`%|${kunciBulan(tahun, bulan)}`} AND batal_alasan = '' ORDER BY hak, pada DESC`),
        getMergeMap(bulan, tahun),
    ]);
    const S = new Set(dukungan.map((r) => r.k)), T = new Map(terakhir.map((r) => [r.principle, r.t])), L = new Map(lunas.map((r) => [r.k, r])), O = new Map(pemilik.map((r) => [r.kode, r])), D = new Map(selesai.map((r) => [r.hak, r.bruto]));
    const H = new Map<string, typeof hak>(); for (const h of hak) H.set(h.k, [...(H.get(h.k) ?? []), h]);
    let tutup = akhirBulan(tahun, bulan); const berjalan = hariIni <= tutup, ujung = tutup; while (!hariKerja(tutup) && tutup > `${kunciBulan(tahun, bulan)}-01`) tutup = geser(tutup, -1);
    const lengkap = (principals: readonly string[]) => principals.every((p) => (T.get(p) ?? "") >= tutup), tarif = sales.konstanta.pph.rate;
    const kurangDukungan = new Set(sales.rows.filter((r) => r.statusInsentif === "distributor_principle" && !S.has(`${r.salesCode}|${r.principle}`)).map((r) => (r.tipeSales === "mix" ? r.salesCode : `${r.salesCode}|${r.principle}`)));
    const satu = (x: { kode: string; principle: string; nama: string; peran: PayeeRole; branch: string; total: number; dukungan: boolean; lengkap: boolean; syarat: Syarat[] }): BarisHak => {
        const k = `${x.kode}|${x.principle}`, nilai = Math.round(x.total), h = H.get(k) ?? [], l = L.get(k), id: KunciHak = { kode: x.kode, principle: x.principle, tahun, bulan }, bruto = h.reduce((s, y) => s + y.bruto, 0);
        const st = statusHak({ nilai, berjalan, lengkap: x.lengkap, dukungan: x.dukungan, lunas: l?.nilai ?? null, hak: h.length ? { bruto, dibayar: h.every((y) => y.status === "dibayar"), siap: h.every((y) => y.gaji && SLIP_TERBUKA.includes(y.gaji)) } : null, selesai: D.get(kunciHakSama(id)) ?? null }), o = O.get(x.kode), pph = pphInsentif(nilai, tarif);
        return { ...id, nama: x.nama, peran: x.peran, branch: x.branch, nilai, pph, ...st, bedaBersih: Math.round(st.beda - pph + pphInsentif(nilai - st.beda, tarif)), pemilik: o ? { id: o.id, nama: o.nama, nomor: o.nomor } : null, bagian: h.map(({ gaji, id: hid, karyawanId, nama, bruto: b, pph: pajak, status, periode, cara }) => ({ id: hid, karyawanId, nama, bruto: b, pph: pajak, status, periode, cara, terkunci: Boolean(gaji && TERKUNCI.includes(gaji)) })), lunas: l ? { nilai: l.nilai, tanggal: l.tanggal } : null, gabungan: [...gabung].filter(([dari]) => dari !== x.kode && applyMergeMap(dari, gabung) === x.kode).map(([dari]) => dari), syarat: nilai ? [] : x.syarat };
    };
    const rows = sales.rows.filter((r) => r.statusInsentif !== "principle").map((r) => satu({ kode: r.salesCode, principle: r.principle, nama: r.salesName, peran: "sales", branch: r.branch, total: r.incentive.total, dukungan: kurangDukungan.has(r.tipeSales === "mix" ? r.salesCode : `${r.salesCode}|${r.principle}`), lengkap: lengkap([r.principle]), syarat: syaratInsentif(r, sales.rows, sales.konstanta) }));
    const semuaPrincipal = [...T.keys()];
    for (const r of spv?.rows ?? []) { const kode = payeeCode("spv", r.spvName); if (!hanya || hanya.has(kode)) rows.push(satu({ kode, principle: PAYEE_PRINCIPLE_ALL, nama: r.spvName, peran: "spv", branch: "", total: r.total, dukungan: false, lengkap: lengkap(r.rincian.map((x) => x.principle)), syarat: [] })); }
    for (const r of sm?.rows ?? []) { const kode = payeeCode("sm", r.smName); if ((!hanya || hanya.has(kode)) && (r.berhak || r.total)) rows.push(satu({ kode, principle: PAYEE_PRINCIPLE_ALL, nama: r.smName, peran: "sm", branch: "", total: r.total, dukungan: false, lengkap: lengkap(semuaPrincipal), syarat: [] })); }
    const p = progresBulan(hariIni < ujung ? hariIni : ujung);
    return { rows, gagal: [sales, spv, sm].some((x) => x?.konstantaSumber === "gagal_baca"), sisaHari: berjalan ? p.total - p.lewat : 0 };
}
/** Yang belum selesai dari tiga bulan sebelumnya, supaya hak yang tertunda tidak terlupa (Q402). */
export async function tertinggal(tahun: number, bulan: number, hariIni: string): Promise<BarisHak[]> {
    const lalu = [1, 2, 3].map((n) => { const i = tahun * 12 + bulan - 1 - n; return [Math.floor(i / 12), (i % 12) + 1] as const; });
    return (await Promise.all(lalu.map(([t, b]) => muatInsentif(t, b, hariIni)))).flatMap((x) => x.rows.filter((r) => !["dibayar", "tidak", "setuju", "siap"].includes(r.status)));
}

// ---------------------------------------------------------------- pembagian saat sales berganti (Q398, Q399)
export type SumberBagi = { label: string; kode: string; pemilik: BarisHak["pemilik"]; transaksi: number; hari: number; target: number };
/** Bobot tiap orang yang mengisi satu hak: dari kode yang digabung, atau dari tanggal pergantian bila kodenya sama. */
export async function sumberBagi(h: KunciHak, ganti: string): Promise<SumberBagi[]> {
    const gabung = await getMergeMap(h.bulan, h.tahun), kode = [h.kode, ...[...gabung.keys()].filter((k) => k !== h.kode && applyMergeMap(k, gabung) === h.kode)];
    const [harian, target, pemilik] = await Promise.all([
        baris<{ kode: string; tanggal: string; nilai: number }>(sql`SELECT sales_code AS kode, date AS tanggal, sum(achieved_value_dpp)::float8 AS nilai FROM sales_daily_progress WHERE period_month = ${h.bulan} AND period_year = ${h.tahun} AND principle = ${h.principle} AND sales_code = ANY(${sql.param(kode)}::text[]) GROUP BY 1, 2`),
        baris<{ kode: string; nilai: number }>(sql`SELECT sales_code AS kode, sum(target_value)::float8 AS nilai FROM sales_targets WHERE period_month = ${h.bulan} AND period_year = ${h.tahun} AND principle = ${h.principle} AND sales_code = ANY(${sql.param(kode)}::text[]) GROUP BY 1`),
        baris<{ kode: string; id: string; nama: string; nomor: string }>(sql`SELECT h.kode, k.id, k.nama, k.nomor FROM hr.kode h JOIN hr.karyawan k ON k.id = h.karyawan_id WHERE h.kode = ANY(${sql.param(kode)}::text[])`),
    ]);
    const orang = (k: string) => { const o = pemilik.find((p) => p.kode === k); return o ? { id: o.id, nama: o.nama, nomor: o.nomor } : null; }, jumlah = (rows: typeof harian) => ({ transaksi: rows.reduce((s, r) => s + r.nilai, 0), hari: new Set(rows.filter((r) => r.nilai).map((r) => r.tanggal)).size }), T = (k: string) => target.find((t) => t.kode === k)?.nilai ?? 0;
    const terisi = kode.filter((k) => harian.some((r) => r.kode === k));
    if (terisi.length > 1) return terisi.map((k) => ({ label: k, kode: k, pemilik: orang(k), ...jumlah(harian.filter((r) => r.kode === k)), target: T(k) }));
    if (!ganti) return [];
    const awal = `${kunciBulan(h.tahun, h.bulan)}-01`, akhir = akhirBulan(h.tahun, h.bulan), kerja = (d: string, s: string) => { let n = 0; for (let t = d; t <= s; t = geser(t, 1)) if (hariKerja(t)) n++; return n; }, total = kerja(awal, akhir) || 1, utuh = T(h.kode);
    return ([["Sebelum berganti", awal, geser(ganti, -1)], ["Sesudah berganti", ganti, akhir]] as const).map(([label, d, s]) => ({ label, kode: h.kode, pemilik: null, ...jumlah(harian.filter((r) => r.tanggal >= d && r.tanggal <= s)), target: (utuh * kerja(d, s)) / total }));
}
export const CARA_BOBOT = ["transaksi", "hari", "target"] as const satisfies readonly CaraBagi[];
export async function pilihanBagi(h: KunciHak, ganti: string, hariIni: string) {
    const [sumber, { rows, gagal }] = await Promise.all([sumberBagi(h, ganti), muatInsentif(h.tahun, h.bulan, hariIni, new Set([h.kode]))]), nilai = rows.find((r) => r.kode === h.kode && r.principle === h.principle)?.nilai ?? 0;
    return { nilai, gagal, sumber, pilihan: Object.fromEntries(CARA_BOBOT.map((c) => [c, sumber.length ? bagiHak(nilai, sumber.map((s) => s[c])) : null])) as Record<(typeof CARA_BOBOT)[number], number[] | null> };
}

// ---------------------------------------------------------------- tindakan
const bacaHak = (v: Isian): KunciHak | null => { const kode = teks(v.kode, 80), principle = teks(v.principle, 80), tahun = v.tahun, bulan = v.bulan; return kode && principle && typeof tahun === "number" && Number.isInteger(tahun) && tahun >= 2020 && tahun <= 2100 && typeof bulan === "number" && Number.isInteger(bulan) && bulan >= 1 && bulan <= 12 ? { kode, principle, tahun, bulan } : null; };
type BagianMasuk = { karyawanId: string; nilai: number };
/** Memasukkan hak ke gaji. `item[].nilai` = nilai yang dilihat pemutus; bila hitungannya sudah berubah, semuanya ditolak. Cara "penuh" selalu untuk pemilik kodenya. Membagi hak hanya oleh yang mengesahkan (Q399). */
export async function setujuHak(v: Isian, a: AktorGaji, hariIni: string): Promise<object | Tolak> {
    const periodeId = idSah(v.periodeId), alasan = teks(v.alasan, 300), item = (Array.isArray(v.item) ? v.item as Isian[] : []).slice(0, 500).map((i) => ({ h: bacaHak(i), nilai: i.nilai, cara: teks(i.cara, 20) as CaraBagi, ganti: tanggal(i.ganti), bagian: (Array.isArray(i.bagian) ? i.bagian as Isian[] : []).slice(0, 6).map((b): BagianMasuk => ({ karyawanId: idSah(b.karyawanId), nilai: typeof b.nilai === "number" && Number.isInteger(b.nilai) && b.nilai >= 0 ? b.nilai : -1 })) }));
    if (!periodeId || !item.length || item.some((i) => !i.h || !Object.hasOwn(CARA_BAGI, i.cara) || i.bagian.some((b) => !b.karyawanId))) return ASING;
    const kunciItem = item.map((i) => kunciHakSama(i.h!));
    if (new Set(kunciItem).size !== item.length) return ASING;
    if (item.some((i) => i.cara !== "penuh")) { if (!a.sahkan) return tolak(403, "Pembagian insentif ditentukan yang diberi izin mengesahkan."); if (!alasan) return tolak(400, "Tulis alasan pembagiannya."); }
    const bulan = new Map(item.map((i) => [kunciBulan(i.h!.tahun, i.h!.bulan), i.h!])), hitung = new Map<string, BarisHak>();
    for (const h of bulan.values()) { const x = await muatInsentif(h.tahun, h.bulan, hariIni); if (x.gagal) return tolak(409, GAGAL_KETENTUAN); for (const r of x.rows) hitung.set(kunciHakSama(r), r); }
    const siap: { r: BarisHak; cara: CaraBagi; bagian: BagianMasuk[] }[] = [];
    for (const i of item) {
        const r = hitung.get(kunciHakSama(i.h!));
        if (!r || !HAK_SIAP.includes(r.status) || r.nilai !== i.nilai) return tolak(409, `Insentif ${i.h!.kode} ${i.h!.principle} baru saja berubah. Muat ulang, lalu periksa lagi.`);
        if (r.status !== "periksa" && !alasan) return tolak(400, r.status === "dukungan" ? `Dukungan principal untuk ${r.nama} belum diisi. Tulis alasan tetap memasukkannya.` : `Penjualan sebulan ${r.nama} belum lengkap. Tulis alasan tetap memasukkannya.`);
        let bagian = i.bagian;
        if (i.cara === "penuh") { if (!r.pemilik) return tolak(409, `${r.nama} belum dihubungkan ke data karyawan.`); bagian = [{ karyawanId: r.pemilik.id, nilai: r.nilai }]; }
        else if (i.cara !== "sendiri") {
            const s = await sumberBagi(i.h!, i.ganti), n = bagiHak(r.nilai, s.map((x) => x[i.cara as (typeof CARA_BOBOT)[number]]));
            if (!n || n.length !== bagian.length) return tolak(409, "Haknya tidak bisa dibagi dengan cara itu. Muat ulang, lalu pilih cara lain.");
            // Yang disimpan selalu yang dilihat pemutus: hitungan yang berubah ditolak, bukan diganti diam-diam.
            if (bagian.some((b, j) => b.nilai !== n[j])) return tolak(409, "Pembagiannya baru saja berubah. Muat ulang, lalu periksa lagi.");
        }
        bagian = bagian.filter((b) => b.nilai !== 0);
        if (bagian.some((b) => b.nilai < 0) || bagian.reduce((s, b) => s + b.nilai, 0) !== r.nilai) return tolak(400, "Jumlah pembagiannya harus sama dengan insentifnya.");
        if (new Set(bagian.map((b) => b.karyawanId)).size !== bagian.length) return tolak(400, "Orang yang sama terpilih dua kali.");
        siap.push({ r, cara: i.cara, bagian });
    }
    const tarif = new Map([...hitung.values()].map((r) => [r, r.nilai ? r.pph / r.nilai : 0]));
    return jalankan(async (tx) => {
        await kunciGaji(tx);
        for (const s of [...siap].sort((p, q) => (kunciHakSama(p.r) < kunciHakSama(q.r) ? -1 : 1))) await kunciHak(tx, s.r);
        const [p] = await tx.select().from(hrGajiPeriode).where(eq(hrGajiPeriode.id, periodeId));
        if (!p) return TIADA;
        for (const { r, cara, bagian } of siap) {
            const [ada] = await baris<{ lunas: boolean; hak: boolean }>(sql`SELECT EXISTS (SELECT 1 FROM incentive_payments WHERE sales_code = ${r.kode} AND principle = ${r.principle} AND period_year = ${r.tahun} AND period_month = ${r.bulan} AND payment_status = 'lunas') AS lunas, EXISTS (SELECT 1 FROM hr.insentif_hak WHERE sales_code = ${r.kode} AND principle = ${r.principle} AND tahun = ${r.tahun} AND bulan = ${r.bulan} AND status <> 'lepas') AS hak`, tx);
            if (ada.lunas || ada.hak) return tolak(409, `Insentif ${r.nama} ${r.principle === PAYEE_PRINCIPLE_ALL ? "" : r.principle} ${ada.lunas ? "sudah dibayar di Insentif Sales" : "sudah ada di gaji"}.`);
            if (kunciBulan(r.tahun, r.bulan) > p.bulan) return tolak(400, `Insentif ${namaBulan(kunciBulan(r.tahun, r.bulan))} tidak bisa masuk gaji ${namaBulan(p.bulan)}.`);
            let sisaPph = r.pph;
            for (const [j, b] of bagian.entries()) {
                const k = await muatKaryawan(b.karyawanId, tx), g = await orangGaji(tx, periodeId, b.karyawanId), pph = j === bagian.length - 1 ? sisaPph : Math.min(sisaPph, Math.round(b.nilai * (tarif.get(r) ?? 0)));
                if (!k) return TIADA;
                if (k.userId === a.id) return SENDIRI;
                if (g && TERKUNCI.includes(g.status)) return tolak(409, `Gaji ${k.nama} bulan ${namaBulan(p.bulan)} sudah disahkan. Pilih gajian berikutnya.`);
                sisaPph -= pph;
                await tx.insert(hrInsentifHak).values({ id: crypto.randomUUID(), salesCode: r.kode, salesName: r.nama, principle: r.principle, branch: r.branch, tahun: r.tahun, bulan: r.bulan, karyawanId: k.id, periodeId, bruto: b.nilai, pph, cara, alasan, olehId: a.id, olehNama: a.nama, pada: new Date() });
                await catatGaji(tx, a, "hak", `Memasukkan insentif ${r.kode} ${r.principle} ${namaBulan(kunciBulan(r.tahun, r.bulan))} ke gaji ${k.nama}${cara === "penuh" ? "" : `, dibagi ${CARA_BAGI[cara].toLowerCase()}`}`, { periodeId, karyawanId: k.id, isi: { nilai: b.nilai, pph, alasan, status: r.status } });
            }
        }
        return { jumlah: siap.length };
    });
}
const nomorHak = (h: KunciHak) => and(eq(hrInsentifHak.salesCode, h.kode), eq(hrInsentifHak.principle, h.principle), eq(hrInsentifHak.tahun, h.tahun), eq(hrInsentifHak.bulan, h.bulan));
/** Mengeluarkan satu hak dari gaji beserta semua bagiannya, selama belum ada yang disahkan. Sesudah itu bisa dibayar di Insentif Sales lagi. */
export async function lepasHak(v: Isian, a: AktorGaji): Promise<object | Tolak> {
    const h = bacaHak(v), alasan = teks(v.alasan, 200);
    if (!h) return ASING;
    if (!alasan) return tolak(400, "Tulis alasan mengeluarkannya dari gaji.");
    return jalankan(async (tx) => {
        await kunciGaji(tx); await kunciHak(tx, h);
        const rows = await tx.select().from(hrInsentifHak).where(and(nomorHak(h), sql`${hrInsentifHak.status} <> 'lepas'`));
        if (!rows.length || rows.some((r) => r.status !== "gaji")) return BERUBAH;
        for (const r of rows) { const g = await orangGaji(tx, r.periodeId, r.karyawanId); if (g && TERKUNCI.includes(g.status)) return tolak(409, `Gaji ${g.nama} yang memuat insentif ini sudah disahkan. Selisihnya diselesaikan sebagai koreksi.`); }
        await tx.update(hrInsentifHak).set({ status: "lepas", lepasAlasan: alasan }).where(inArray(hrInsentifHak.id, rows.map((r) => r.id)));
        for (const r of rows) await catatGaji(tx, a, "lepas_hak", `Mengeluarkan insentif ${h.kode} ${h.principle} ${namaBulan(kunciBulan(h.tahun, h.bulan))} dari gaji: ${alasan}`, { periodeId: r.periodeId, karyawanId: r.karyawanId, isi: { nilai: r.bruto } });
        return { jumlah: rows.length };
    });
}
/** Keputusan atas selisih sesudah dibayar (Q403). Nilai 0 = selisihnya diterima apa adanya; keduanya mencatat hitungan terbarunya. Paling banyak sebesar selisihnya sesudah PPh, dan hanya untuk penerima haknya. */
export async function selesaikanSelisih(v: Isian, a: AktorGaji, hariIni: string): Promise<object | Tolak> {
    const h = bacaHak(v), id = idSah(v.id), periodeId = idSah(v.periodeId), karyawanId = idSah(v.karyawanId), nilai = v.nilai, alasan = teks(v.alasan, 300);
    if (!h || !id || !periodeId || !karyawanId) return ASING;
    if (!(typeof nilai === "number" && Number.isInteger(nilai) && Math.abs(nilai) <= 1e12)) return tolak(400, "Isi nilainya dengan angka bulat; 0 bila tidak ada yang ditambah atau dikurangi.");
    if (!alasan) return tolak(400, "Tulis alasannya.");
    const x = await muatInsentif(h.tahun, h.bulan, hariIni), r = x.rows.find((y) => kunciHakSama(y) === kunciHakSama(h));
    if (x.gagal) return tolak(409, GAGAL_KETENTUAN);
    if (r?.status !== "koreksi" || r.beda !== v.beda) return BERUBAH;
    if (r.bagian.some((b) => b.status === "gaji" && !b.terkunci)) return tolak(409, "Gajinya belum disahkan. Keluarkan insentifnya dari gaji, lalu masukkan lagi dengan nilai terbaru.");
    if (!(r.bagian.length ? r.bagian.map((b) => b.karyawanId) : [r.pemilik?.id]).includes(karyawanId)) return tolak(409, "Selisihnya hanya bisa dicatat untuk penerima insentif ini.");
    if (nilai && (nilai > 0 !== r.bedaBersih > 0 || Math.abs(nilai) > Math.abs(r.bedaBersih))) return tolak(400, `Selisihnya sesudah PPh ${rupiah(r.bedaBersih)}, jadi tidak bisa lebih dari itu.`);
    return jalankan(async (tx) => {
        await kunciGaji(tx); await kunciHak(tx, h);
        // Dibaca ulang di dalam kunci, supaya dua pemutus yang membuka layar bersamaan tidak sama-sama mencatatnya.
        const [kini] = await baris<{ acuan: number | null }>(sql`SELECT coalesce((SELECT hak_bruto FROM hr.gaji_isian WHERE hak = ${kunciHakSama(h)} AND batal_alasan = '' ORDER BY pada DESC LIMIT 1), (SELECT sum(bruto) FROM hr.insentif_hak WHERE sales_code = ${h.kode} AND principle = ${h.principle} AND tahun = ${h.tahun} AND bulan = ${h.bulan} AND status <> 'lepas'), (SELECT total_incentive FROM incentive_payments WHERE sales_code = ${h.kode} AND principle = ${h.principle} AND period_year = ${h.tahun} AND period_month = ${h.bulan} AND payment_status = 'lunas'))::float8 AS acuan`, tx);
        if (kini.acuan === null || Math.abs(kini.acuan - (r.nilai - r.beda)) > 0.01) return BERUBAH;
        return tulisKoreksi(tx, { id, periodeId, karyawanId, nama: `Selisih insentif ${h.principle === PAYEE_PRINCIPLE_ALL ? "" : `${h.principle} `}${namaBulan(kunciBulan(h.tahun, h.bulan))}`, nilai, asalId: null, alasan: `${nilai ? `Selisih ${rupiah(r.beda)}, PPh ${rupiah(r.beda - r.bedaBersih)}. ` : ""}${alasan}`, hak: kunciHakSama(h), hakBruto: r.nilai }, a);
    });
}
/** Penerima SPV dan SM dicatat dengan nama, jadi dihubungkan sekali ke karyawannya (Q396). Kode sales biasanya sudah dihubungkan di layar Karyawan. */
export async function tautkanPenerima(v: Isian, a: AktorGaji): Promise<object | Tolak> {
    const kode = teks(v.kode, 80), karyawanId = idSah(v.karyawanId);
    if (!kode || !karyawanId) return ASING;
    return jalankan(async (tx: Tx) => {
        await kunci(tx);
        const p = parsePayee(kode), k = await muatKaryawan(karyawanId, tx), [ada] = await tx.select().from(hrKode).where(eq(hrKode.kode, kode));
        const [kenal] = await baris<{ ya: boolean }>(p.role === "sales" ? sql`SELECT EXISTS (SELECT 1 FROM sales_targets WHERE sales_code = ${kode}) AS ya` : p.role === "spv" ? sql`SELECT EXISTS (SELECT 1 FROM sales_targets WHERE spv_name = ${p.name}) OR EXISTS (SELECT 1 FROM spv_sales_assignment WHERE spv_name = ${p.name}) AS ya` : sql`SELECT EXISTS (SELECT 1 FROM sales_targets WHERE sm_name = ${p.name}) OR EXISTS (SELECT 1 FROM sm_spv_assignment WHERE sm_name = ${p.name}) AS ya`, tx);
        if (!k || !kenal.ya) return TIADA;
        if (k.userId === a.id) return SENDIRI;
        if (ada?.karyawanId && ada.karyawanId !== k.id && v.pindah !== true) return tolak(409, `${kode} sekarang milik ${(await muatKaryawan(ada.karyawanId, tx))?.nama ?? "orang lain"}.`);
        const isi = { karyawanId: k.id, alasan: "", olehNama: a.nama, pada: new Date() };
        await tx.insert(hrKode).values({ kode, ...isi }).onConflictDoUpdate({ target: hrKode.kode, set: isi });
        await catat(tx, k.id, "kode", `Penerima insentif ${kode} dihubungkan ke ${k.nama}`, a);
        return { kode };
    });
}
