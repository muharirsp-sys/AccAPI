/*
 * Tujuan: Penutupan harian bertingkat (P0.4 tahap 4B; aturan di ./tutup-hari) dari basis data: rincian satu hari, daftar hari kerja terakhir, jumlah pekerjaan akun,
 *   dan pencatatan tindakan. Tulis = satu transaksi dengan kunci hari yang sama dengan Kasir (`kasir:<tanggal>`), dihitung ulang dari DB, dan ditolak bila angka yang
 *   dilihat petugas sudah berbeda (sidik).
 * Caller: app/api/tutup-hari/route.ts, app/api/cron/kasir-pelunasan/route.ts (catatSalesSelesai).
 * Dependensi: ./hari (muatDalam, transaksiHari, bukaDalam), ./tutup-hari, ./ringkasan (jendela), lib/kalender-kerja, db/schema.
 * Main Functions: muatTutupHari, daftarTutupHari, uraiTindakan, tindakTutupHari, catatSalesSelesai.
 * Side Effects: SELECT; INSERT tutup_hari_event (append-only); menyetujui permintaan Kasir = INSERT kasir_hari_event `buka` (bukaDalam). TANPA Accurate.
 */
import { createHash } from "node:crypto";
import { asc, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { tutupHariEvent } from "@/db/schema";
import { todayWita } from "../insentif-payment-date.ts";
import { hariKerja, type UbahanKalender } from "../kalender-kerja.ts";
import { canAccessPathWithKeys } from "../rbac.ts";
import { sebabGalat } from "../sebab-galat.ts";
import { bawaanHari, bukaDalam, GalatKasir, muatDalam, PENJELASAN_MAKS, transaksiHari, uraiTanggal, type DepsHari, type Muatan } from "./hari.ts";
import { ALASAN_BUKA_MIN, batasKunci, orangDariKode, senKeTeks, statusHari, TANPA_SALESMAN } from "./rekonsiliasi.ts";
import { aksiBagian, BAGIAN, belumTerbaca, IZIN_BAGIAN, IZIN_PEJABAT, LABEL_BAGIAN, memburuk, PERNYATAAN, selesaiSah, susunBagian, tugasSaya, type AksiBagian, type Bagian, type IsiKejadian,
    type Keadaan, type Kejadian, type Pengecualian } from "./tutup-hari.ts";

type Db = NodePgDatabase<Record<string, unknown>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export interface Aktor { id: string; izin: ReadonlySet<string> }

/** Hari kerja sebelum hari ini yang ikut di daftar (sama dengan tile Kasir). */
export const HARI_MUNDUR = 7;
/** Rincian per syarat yang dikirim ke layar; jumlahnya tetap lengkap. */
const RINCI_MAKS = 50;
export const TARGET_MAKS_HARI = 90;
/** Tanggal lama yang benar masih menunggu putusan atau lewat target, yang ditampilkan (terbaru dulu). ponytail: batas supaya daftar tetap cepat; sebanyak ini tertunda = masalah lain. */
const TERTUNDA_MAKS = 60;
const geser = (t: string, n: number) => new Date(Date.parse(`${t}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const kalender = async (tx: Db | Tx, dari: string, sampai: string) => (await tx.execute(sql`SELECT to_char(tanggal, 'YYYY-MM-DD') AS tanggal, principle, kerja, keterangan FROM kalender_kerja
    WHERE tanggal BETWEEN ${dari}::date AND ${sampai}::date ORDER BY id`)).rows as unknown as UbahanKalender[];

/** Tanggal yang kejadian terakhir salah satu bagiannya masih menunggu putusan atau pengecualiannya lewat target. Sales yang sebenarnya sudah beres dirapikan catatSalesSelesai. */
const tanggalTertunda = async (tx: Db | Tx, hariIni: string) => ((await tx.execute(sql`SELECT DISTINCT tanggal::text AS tanggal
    FROM (SELECT DISTINCT ON (tanggal, bagian) tanggal, bagian, jenis, isi, pada FROM tutup_hari_event ORDER BY tanggal, bagian, id DESC) x
    WHERE (jenis = 'ajukan' AND NOT (bagian = 'kasir' AND EXISTS (SELECT 1 FROM kasir_hari_event h WHERE h.tanggal = x.tanggal AND h.jenis = 'buka' AND h.pada >= x.pada)))
        OR (jenis = 'setuju' AND isi -> 'pengecualian' ->> 'target' < ${hariIni}) ORDER BY 1 DESC`)).rows as { tanggal: string }[]).map((r) => r.tanggal);

/** Semua bahan satu hari di transaksi pemanggil. */
async function susun(tx: Db | Tx, tanggal: string, databaseId: string, sekarang: Date) {
    const m = await muatDalam(tx, tanggal, databaseId);
    const kunjungan = (await tx.execute(sql`SELECT sales_code AS sales, count(*)::int AS jumlah, count(*) FILTER (WHERE checkout_at IS NULL)::int AS terbuka
        FROM ao_control_daily WHERE date = ${tanggal} AND checkin_at IS NOT NULL GROUP BY 1 ORDER BY 1`)).rows as { sales: string; jumlah: number; terbuka: number }[];
    // Selesai = nota sudah dikembalikan (di form ini atau form berikutnya), sudah dibawa Sales lain, atau sudah lunas. Dibawa lagi oleh Sales yang sama belum berarti diserahkan.
    const nota = (await tx.execute(sql`SELECT f.sales_code AS sales, count(*)::int AS jumlah, sum(i.outstanding)::numeric(18,2)::text AS sisa
        FROM form_tagihan f JOIN form_tagihan_nota n ON n.form_id = f.id JOIN sales_invoice i ON i.id = n.faktur_id
        WHERE f.tanggal = ${tanggal}::date AND n.dibuang_pada IS NULL AND n.kembali_pada IS NULL AND i.outstanding > 0.5
            AND NOT EXISTS (SELECT 1 FROM form_tagihan f2 JOIN form_tagihan_nota n2 ON n2.form_id = f2.id WHERE f2.tanggal > ${tanggal}::date AND n2.faktur_id = n.faktur_id AND n2.dibuang_pada IS NULL
                AND (n2.kembali_pada IS NOT NULL OR f2.sales_code <> f.sales_code))
        GROUP BY 1 ORDER BY 1`)).rows as { sales: string; jumlah: number; sisa: string }[];
    const event = (await tx.select().from(tutupHariEvent).where(eq(tutupHariEvent.tanggal, tanggal)).orderBy(asc(tutupHariEvent.id)))
        .map((e): Kejadian => ({ id: Number(e.id), bagian: e.bagian, jenis: e.jenis, alasan: e.alasan, isi: e.isi as IsiKejadian | null, oleh: e.oleh, pada: e.pada }));
    const ubahan = await kalender(tx, tanggal, geser(tanggal, 30));
    const lipat = (kode: string) => (kode ? orangDariKode(kode, tanggal, m.peta) : "");
    const nama = (orang: string) => (orang === TANPA_SALESMAN ? "Tanpa salesman" : m.namaKode.has(orang) ? `${m.namaKode.get(orang)} (${orang})` : orang);
    const bagian = susunBagian({ tanggal, sekarang, hasil: m.hasil, lengkap: m.baca?.status === "lengkap", eventKasir: m.events, kasus: m.kasus, lipat, nama, event, ubahan,
        kunjungan: { jumlah: kunjungan.reduce((a, x) => a + x.jumlah, 0), terbuka: kunjungan.filter((x) => x.terbuka).map((x) => ({ sales: x.sales, jumlah: x.terbuka })) },
        nota: nota.map((x) => ({ sales: x.sales, jumlah: x.jumlah, sisa: Math.round(Number(x.sisa) * 100) })) });
    return { m, event, bagian, terkunci: statusHari(tanggal, m.events, sekarang).terkunci };
}

/** Yang dilihat petugas saat menekan tombol; berbeda = angkanya sudah berubah. */
const sidik = (k: Keadaan) => createHash("sha256").update(JSON.stringify([k.status, k.akhir?.id ?? 0, k.angka, k.bank ?? null, k.syarat.map((s) => [s.kunci, s.jumlah, s.nilai, s.rincian.map((r) => r.teks)])])).digest("hex").slice(0, 16);
const isiDari = (k: Keadaan, x: Partial<IsiKejadian> = {}): IsiKejadian => ({ versi: 1, angka: k.angka,
    syarat: k.syarat.map((s) => ({ kunci: s.kunci, label: s.label, jumlah: s.jumlah, nilai: s.nilai === null ? null : senKeTeks(s.nilai) })), ...(k.bank ? { bank: k.bank } : {}), ...x });

/** Transfer per bank menurut tiga sumber, untuk dicocokkan Finance dengan mutasi bank. */
function transferPerBank(m: Muatan) {
    const L = m.baca?.status === "lengkap", per = new Map<string, [number, number, number]>();
    m.hasil.baris.forEach((b) => [b.laporan?.bank ?? {}, b.setoranPerBank, L ? b.pelunasanPerBank : {}].forEach((sumber, i) => Object.entries(sumber).forEach(([bank, sen]) => {
        const x = per.get(bank) ?? [0, 0, 0]; x[i] += sen; per.set(bank, x);
    })));
    return [...per].sort(([a], [b]) => a.localeCompare(b)).map(([bank, x]) => ({ bank, laporan: senKeTeks(x[0]), setoran: senKeTeks(x[1]), pelunasan: L ? senKeTeks(x[2]) : null }));
}

export async function muatTutupHari(tanggal: string, a: Aktor, deps: DepsHari = bawaanHari) {
    const databaseId = (await deps.databaseId()).trim(), sekarang = deps.sekarang();
    const { m, event, bagian, terkunci } = await deps.db.transaction((tx) => susun(tx, tanggal, databaseId, sekarang), { isolationLevel: "repeatable read", accessMode: "read only" });
    const ids = [...new Set([...event, ...m.events].map((e) => e.oleh).filter((x) => x !== "sistem"))];
    const namaUser = ids.length ? await deps.nama(ids).catch(() => new Map<string, string>()) : new Map<string, string>();
    const oleh = (id: string) => (id === "sistem" ? "Sistem" : namaUser.get(id) ?? "(akun tak dikenal)");
    const total = (s: unknown) => { const t = (s as { total?: Record<string, number> } | null)?.total; return t ? { laporan: t.laporan === undefined ? null : senKeTeks(t.laporan), setoran: senKeTeks(t.setoran), pelunasan: senKeTeks(t.pelunasan) } : null; };
    return { ok: true as const, tanggal, hariIni: todayWita(sekarang), sekarang: sekarang.toISOString(), terkunci, lengkap: m.baca?.status === "lengkap", bukaKasir: canAccessPathWithKeys("/kasir", a.izin), bank: transferPerBank(m),
        bagian: BAGIAN.map((b) => bagian[b]).map((k) => ({ bagian: k.bagian, status: k.status, terlambat: k.terlambat, lewatTarget: k.lewatTarget, tenggat: k.tenggat.toISOString(), perubahan: k.perubahan, sidik: sidik(k),
            syarat: k.syarat.map((s) => ({ ...s, nilai: s.nilai === null ? null : senKeTeks(s.nilai), tautan: s.tautan && canAccessPathWithKeys(s.tautan.split("?")[0], a.izin) ? s.tautan : null, jumlahRincian: s.rincian.length, rincian: s.rincian.slice(0, RINCI_MAKS).map((r) => ({ teks: r.teks, nilai: r.nilai === null ? null : senKeTeks(r.nilai) })) })),
            pengajuan: k.pengajuan && { alasan: k.pengajuan.alasan ?? "", oleh: oleh(k.pengajuan.oleh), pada: k.pengajuan.pada.toISOString(), sendiri: k.pengajuan.oleh === a.id, pengecualian: k.pengajuan.isi?.pengecualian ?? null },
            berlaku: k.akhir?.jenis === "setuju" && k.status === "pengecualian" ? k.akhir.isi?.pengecualian ?? null : null,
            aksi: aksiBagian(k, { terkunci, izin: a.izin, userId: a.id }) })),
        riwayat: [...m.events.map((e) => ({ id: `k${e.id}`, bagian: "kasir" as Bagian, jenis: e.jenis as string, alasan: e.alasan ?? null, oleh: oleh(e.oleh), pada: e.pada.toISOString(), angka: total(e.snapshot) })),
            ...event.map((e) => ({ id: `t${e.id}`, bagian: e.bagian, jenis: e.jenis as string, alasan: e.alasan, oleh: oleh(e.oleh), pada: e.pada.toISOString(), angka: e.isi?.angka ?? null }))]
            .sort((x, y) => y.pada.localeCompare(x.pada)) };
}
export type TutupHariRinci = Awaited<ReturnType<typeof muatTutupHari>>;

/** Hari ini dan 7 hari kerja sebelumnya, hari libur di antaranya yang ada kegiatannya, dan tanggal lama yang masih menunggu putusan atau lewat target; terbaru dulu. ponytail: tiap hari dihitung penuh; simpan ringkasannya bila daftar ini melambat. */
export async function daftarTutupHari(a: Aktor, deps: DepsHari = bawaanHari) {
    const databaseId = (await deps.databaseId()).trim(), sekarang = deps.sekarang(), hariIni = todayWita(sekarang);
    const hari = await deps.db.transaction(async (tx) => {
        const ubahan = await kalender(tx, geser(hariIni, -30), hariIni), kerja: string[] = [], libur: string[] = [];
        for (let n = 0, lampau = 0; n <= 30 && lampau < HARI_MUNDUR; n++) {
            const t = geser(hariIni, -n), k = hariKerja(t, ubahan);
            (k ? kerja : libur).push(t);
            if (k && n) lampau++;
        }
        const di = sql.join(libur.map((t) => sql`${t}`), sql`, `);
        const ada = libur.length ? (await tx.execute(sql`SELECT date AS t FROM ao_control_daily WHERE date IN (${di}) AND checkin_at IS NOT NULL UNION SELECT tanggal::text FROM kasir_setoran WHERE tanggal::text IN (${di})
            UNION SELECT tanggal::text FROM kasir_pelunasan WHERE database_id = ${databaseId} AND tanggal::text IN (${di})`)).rows as { t: string }[] : [];
        const dekat = new Set([...kerja, ...ada.map((r) => r.t)]), x = [];
        let lama = 0;
        for (const t of [...new Set([...dekat, ...await tanggalTertunda(tx, hariIni)])].sort().reverse()) {
            if (!dekat.has(t) && lama >= TERTUNDA_MAKS) break;
            const s = await susun(tx, t, databaseId, sekarang), o = { terkunci: s.terkunci, izin: a.izin, userId: a.id };
            if (!dekat.has(t) && !BAGIAN.some((b) => s.bagian[b].status === "menunggu" || s.bagian[b].lewatTarget)) continue;
            if (!dekat.has(t)) lama++;
            x.push({ tanggal: t, tugas: BAGIAN.filter((b) => tugasSaya(s.bagian[b], o)), bagian: BAGIAN.map((b) => s.bagian[b]).map((k) => ({ bagian: k.bagian, status: k.status, selesai: selesaiSah(k), terlambat: k.terlambat, lewatTarget: k.lewatTarget })) });
        }
        return x;
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
    return { ok: true as const, hariIni, jumlah: hari.reduce((n, h) => n + h.tugas.length, 0), hari };
}
export type DaftarTutupHari = Awaited<ReturnType<typeof daftarTutupHari>>;

export interface Tindakan { tanggal: string; bagian: Bagian; aksi: AksiBagian; sidik: string; alasan: string; pernyataan: boolean; pengecualian: Pengecualian | null }

export function uraiTindakan(raw: unknown, sekarang: Date): Tindakan {
    const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const salah = (field: string, pesan: string) => new GalatKasir(400, "INPUT_SALAH", pesan, { field });
    const teks = (o: Record<string, unknown>, k: string, min: number, apa: string) => {
        const t = typeof o[k] === "string" ? (o[k] as string).trim() : "", n = [...t].length;
        if (n < min || n > PENJELASAN_MAKS) throw salah(k, `Isi ${apa.toLowerCase()} ${min} sampai ${PENJELASAN_MAKS} karakter.`);
        return t;
    };
    const tanggal = uraiTanggal(r.tanggal, sekarang), bagian = r.bagian as Bagian, aksi = r.aksi as AksiBagian;
    if (!BAGIAN.includes(bagian)) throw salah("bagian", "Bagian tidak dikenal.");
    if (!["selesai", "ajukan", "setuju", "tolak", "buka"].includes(aksi)) throw salah("aksi", "Tindakan tidak dikenal.");
    const perluAlasan = aksi === "ajukan" || aksi === "tolak" || aksi === "buka";
    const alasan = teks(r, "alasan", perluAlasan ? ALASAN_BUKA_MIN : 0, "Alasan");
    if (aksi === "selesai" && r.pernyataan !== true) throw salah("pernyataan", "Centang pernyataan pemeriksaannya dulu.");
    let pengecualian: Pengecualian | null = null;
    if (aksi === "ajukan" && bagian !== "kasir") {
        const p = (r.pengecualian && typeof r.pengecualian === "object" ? r.pengecualian : {}) as Record<string, unknown>;
        const target = typeof p.target === "string" ? p.target : "", hariIni = todayWita(sekarang);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(target) || Number.isNaN(Date.parse(target)) || target < hariIni || target > geser(hariIni, TARGET_MAKS_HARI)) throw salah("target", `Target selesai harus antara hari ini dan ${TARGET_MAKS_HARI} hari lagi.`);
        pengecualian = { risiko: teks(p, "risiko", 5, "Risiko"), bukti: teks(p, "bukti", 3, "Bukti"), penanggungJawab: teks(p, "penanggungJawab", 3, "Penanggung jawab"), tindakLanjut: teks(p, "tindakLanjut", 10, "Tindak lanjut"), target };
    }
    return { tanggal, bagian, aksi, alasan, pernyataan: r.pernyataan === true, pengecualian, sidik: typeof r.sidik === "string" ? r.sidik : "" };
}

/** Kenapa tindakan ini tidak tersedia bagi akun ini sekarang. */
function alasanTolak(i: Tindakan, k: Keadaan, a: Aktor, terkunci: boolean): GalatKasir {
    const milik = IZIN_BAGIAN[i.bagian].some((x) => a.izin.has(x)), pejabat = a.izin.has(IZIN_PEJABAT);
    const berhak = i.aksi === "setuju" ? pejabat : i.aksi === "selesai" || i.aksi === "ajukan" ? milik : milik || pejabat;
    if (!berhak) return new GalatKasir(403, "BUKAN_PENANGGUNG_JAWAB", i.aksi === "setuju" ? "Hanya OM atau Admin yang bisa menyetujui." : `Bagian ini dikerjakan ${LABEL_BAGIAN[i.bagian]}. Akun Anda hanya bisa melihatnya.`);
    if (i.aksi === "setuju" && k.status === "menunggu" && k.pengajuan?.oleh === a.id) return new GalatKasir(403, "PENGAJU_SENDIRI", "Pengajuan Anda sendiri harus disetujui OM atau Admin lain.");
    if (!terkunci) return new GalatKasir(409, "HARI_BERJALAN", "Hari ini belum ditutup Kasir dan belum lewat 20.00 WITA.");
    if ((i.aksi === "ajukan" || i.aksi === "setuju") && belumTerbaca(k)) {
        return new GalatKasir(409, "BELUM_TERBACA", "Sebagian angka bagian ini belum terbaca, jadi nilainya belum bisa dikecualikan. Muat ulang pelunasan di layar Kasir dulu.");
    }
    if (i.aksi === "selesai" && k.syarat.some((s) => s.jumlah !== 0)) {
        return new GalatKasir(409, "BELUM_TUNTAS", `${LABEL_BAGIAN[i.bagian]} belum bisa diselesaikan: ${k.syarat.filter((s) => s.jumlah !== 0).map((s) => s.label.toLowerCase()).join("; ")}.`);
    }
    return new GalatKasir(409, "KEADAAN_BERUBAH", "Keadaan bagian ini sudah berubah. Muat ulang dan periksa lagi.");
}

export async function tindakTutupHari(i: Tindakan, a: Aktor, deps: DepsHari = bawaanHari) {
    const databaseId = (await deps.databaseId().catch(() => "")).trim();
    return transaksiHari(deps, i.tanggal, async (tx) => {
        if (databaseId) await tx.execute(sql`SELECT 1 FROM kasir_pelunasan_baca WHERE database_id = ${databaseId} AND tanggal = ${i.tanggal}::date FOR SHARE`);
        const sekarang = deps.sekarang(), { m, bagian, terkunci } = await susun(tx, i.tanggal, databaseId, sekarang), k = bagian[i.bagian];
        if (!aksiBagian(k, { terkunci, izin: a.izin, userId: a.id }).includes(i.aksi)) throw alasanTolak(i, k, a, terkunci);
        if (sidik(k) !== i.sidik) throw new GalatKasir(409, "ANGKA_BERUBAH", "Angka bagian ini berubah sejak halaman dimuat. Periksa angka terbaru lalu ulangi.");
        // Permintaan Kasir disetujui = harinya dibuka di transaksi ini juga, lewat aturan buka yang sama (snapshot dan kunci 20.00 tetap berlaku).
        if (i.bagian === "kasir" && i.aksi === "setuju") return { dibuka: true as const, ...(await bukaDalam(tx, m, k.pengajuan!.alasan ?? "", a.id, sekarang)) };
        const isi = i.aksi === "selesai" ? isiDari(k, { pernyataan: PERNYATAAN[i.bagian as keyof typeof PERNYATAAN] })
            : i.aksi === "ajukan" ? isiDari(k, i.pengecualian ? { pengecualian: i.pengecualian } : {})
                : i.aksi === "setuju" ? isiDari(k, { pengecualian: k.pengajuan!.isi?.pengecualian }) : null;
        // Yang disetujui adalah keadaan saat diajukan; bila sesudahnya memburuk, diajukan ulang supaya pejabat tidak menyetujui angka yang tidak pernah dijelaskan.
        if (i.aksi === "setuju" && memburuk(k)) throw new GalatKasir(409, "MEMBURUK", "Yang belum selesai bertambah sejak diajukan. Minta petugas mengajukan ulang dengan angka terbaru.");
        const [r] = await tx.insert(tutupHariEvent).values({ tanggal: i.tanggal, bagian: i.bagian, jenis: i.aksi, alasan: i.alasan || null, isi, oleh: a.id, pada: sekarang }).returning({ id: tutupHariEvent.id });
        return { id: Number(r.id) };
    });
}

/** Sales selesai sendiri: begitu harinya usai (20.00) dan syaratnya terpenuhi, dicatat sekali oleh sistem supaya perubahan sesudahnya terlihat (Q584) dan pengajuan yang
 *  tidak diperlukan lagi tidak menggantung. Dipanggil cron Kasir tiap 15 menit untuk 10 hari terakhir dan tanggal tertunda; satu tanggal yang galat tidak menahan yang lain. */
export async function catatSalesSelesai(deps: DepsHari = bawaanHari): Promise<string[]> {
    const databaseId = (await deps.databaseId().catch(() => "")).trim(), hariIni = todayWita(deps.sekarang()), dicatat: string[] = [];
    for (const tanggal of new Set([...Array.from({ length: 10 }, (_, n) => geser(hariIni, -n)), ...await tanggalTertunda(deps.db, hariIni)])) {
        if (deps.sekarang() < batasKunci(tanggal)) continue;
        try {
            const baru = await transaksiHari(deps, tanggal, async (tx) => {
                const sekarang = deps.sekarang(), k = (await susun(tx, tanggal, databaseId, sekarang)).bagian.sales;
                if (k.status !== "selesai" || k.akhir?.jenis === "selesai") return false;
                await tx.insert(tutupHariEvent).values({ tanggal, bagian: "sales", jenis: "selesai", isi: isiDari(k), oleh: "sistem", pada: sekarang });
                return true;
            });
            if (baru) dicatat.push(tanggal);
        } catch (e) {
            console.error("[TUTUP HARI SALES]", tanggal, sebabGalat(e));
        }
    }
    return dicatat;
}
