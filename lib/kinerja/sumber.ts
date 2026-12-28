/*
 * Tujuan: Angka tiap ukuran penilaian yang bisa dihitung dari aplikasi (owner Q386, Q388, Q389), untuk satu orang, timnya, atau seluruh perusahaan. Penjualan, AO, EC, dan kunjungan memakai hitungan Kinerja Sales apa adanya (faktur Accurate), tidak dihitung dengan cara lain.
 * Caller: ./db. Uji: lib/hr/kinerja-pg.test.ts. Dependensi: ./aturan, lib/kpi-sales-db, lib/hr/hitung, lib/pelatihan/db (wajibOrang). Main Functions: muatAngka. Side Effects: hanya SELECT; tidak memanggil Accurate.
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import type { Tx } from "@/lib/gudang/cermin";
import { baris, berlakuPada, masihBekerja } from "@/lib/hr/dasar";
import { hitungKehadiran } from "@/lib/hr/hitung";
import { kinerjaSales } from "@/lib/kpi-sales-db";
import { wajibOrang } from "@/lib/pelatihan/db";
import { jumlahBahan, otomatis, persenBahan, rentangMasa, rinciBahan, type Bahan, type Sumber, type Ukuran } from "./aturan";

type X = Pick<Tx, "execute">;
type Auto = Exclude<Sumber, "isian">;
/** `per` = per karyawan; `semua` = seluruh perusahaan, termasuk catatan yang orangnya belum terdaftar. */
type Isi = { per: Map<string, Bahan>; semua: Bahan | undefined };
type Orang = { id: string; userId: string | null; kode: string[] };
const teksArr = (v: readonly string[]) => sql`${sql.param([...v])}::text[]`, uuids = (v: readonly string[]) => sql`${sql.param([...v])}::uuid[]`;
const tambah = (m: Map<string, Bahan>, id: string | undefined, b: Bahan) => { if (id) m.set(id, jumlahBahan([m.get(id), b])!); };

/** `orang` = yang dibaca; null = semuanya. `t` = hari terakhir yang ikut dihitung. */
async function muatSumber(perlu: ReadonlySet<Auto>, orang: readonly Orang[], semua: boolean, dari: string, t: string, hariIni: string, kini: Date, x: X): Promise<Map<Auto, Isi>> {
    const hasil = new Map<Auto, Isi>(), ada = (...s: Auto[]) => s.some((k) => perlu.has(k)), isi = (s: Auto) => { const y = hasil.get(s) ?? { per: new Map<string, Bahan>(), semua: undefined }; hasil.set(s, y); return y; };
    const taruh = (s: Auto, id: string | undefined, b: Bahan) => { if (!perlu.has(s)) return; const y = isi(s); tambah(y.per, id, b); y.semua = jumlahBahan([y.semua, b]); };
    const dariKode = new Map(orang.flatMap((o) => o.kode.map((k) => [k, o.id] as const))), dariAkun = new Map(orang.flatMap((o) => (o.userId ? [[o.userId, o.id] as const] : []))), ids = orang.map((o) => o.id), akun = [...dariAkun.keys()];
    const pilih = (k: string) => (semua ? sql`true` : sql`${sql.raw(k)} = ANY(${teksArr(akun)})`);
    await Promise.all([
        ada("penjualan", "ao", "ec", "kunjungan") && (semua || dariKode.size) ? kinerjaSales(semua ? null : [...dariKode.keys()], t).then((k) => {
            const berjalan = t === hariIni;
            for (const b of [...k.baris, ...k.diam]) {
                const id = dariKode.get(b.salesCode), bagian = berjalan ? (b.hari.total ? b.hari.lewat / b.hari.total : 0) : 1;
                for (const [s, kpi] of [["penjualan", "value"], ["ao", "ao"], ["ec", "ec"]] as const) { const target = (b.target[kpi] ?? 0) * bagian; if (target > 0) taruh(s, id, { atas: (berjalan ? b.nyataTuntas : b.nyata)[kpi], bawah: target, luar: 0, ...(berjalan ? { berjalan } : {}), ...(kpi === "value" && b.targetJks ? { jks: true } : {}) }); }
                if (b.kunjungan) taruh("kunjungan", id, { atas: b.kunjungan.terlaksana, bawah: b.kunjungan.terjadwal, luar: 0 });
            }
        }) : null,
        ada("kirim_tepat", "bukti_terima", "nota_kembali") && (semua || akun.length) ? baris<{ akun: string; wajar: number; tepat: number; luar: number; terima: number; foto: number; kembali: number; tahan: number }>(sql`WITH n AS (SELECT p.driver_id AS akun, n.hasil IN ('diterima', 'sebagian') AS terima, p.tanggal <= n.batas AS wajar, (coalesce(n.kejadian_pada, n.masuk_pada) AT TIME ZONE 'Asia/Makassar')::date <= n.batas AS tepat, coalesce(n.foto, '') <> '' AS foto, n.nota
                FROM kirim_perjalanan p JOIN kirim_nota n ON n.perjalanan_id = p.id WHERE p.tanggal BETWEEN ${dari}::date AND ${t}::date AND p.status <> 'dibatalkan' AND n.hasil <> 'menunggu' AND ${pilih("p.driver_id")})
            SELECT akun, count(*) FILTER (WHERE terima AND wajar)::int AS wajar, count(*) FILTER (WHERE terima AND wajar AND tepat)::int AS tepat, count(*) FILTER (WHERE NOT terima OR NOT wajar)::int AS luar, count(*) FILTER (WHERE terima)::int AS terima, count(*) FILTER (WHERE terima AND foto)::int AS foto,
                count(*) FILTER (WHERE terima AND nota IN ('kembali', 'incaso'))::int AS kembali, count(*) FILTER (WHERE terima AND nota = 'ditahan_toko')::int AS tahan FROM n GROUP BY 1`, x).then((r) => {
            for (const n of r) { const id = dariAkun.get(n.akun); taruh("kirim_tepat", id, { atas: n.tepat, bawah: n.wajar, luar: n.luar }); taruh("bukti_terima", id, { atas: n.foto, bawah: n.terima, luar: 0 }); taruh("nota_kembali", id, { atas: n.kembali, bawah: n.terima - n.tahan, luar: n.tahan }); }
        }) : null,
        // Dihitung pada bulan kasusnya selesai atau batas waktunya habis, mana yang lebih dulu.
        ada("kasus_tepat") && (semua || akun.length) ? baris<{ akun: string; tepat: number; telat: number; luar: number }>(sql`SELECT akun, count(*) FILTER (WHERE tepat)::int AS tepat, count(*) FILTER (WHERE NOT tepat AND NOT luar)::int AS telat, count(*) FILTER (WHERE NOT tepat AND luar)::int AS luar
            FROM (SELECT coalesce(k.pic_id, '') AS akun, coalesce(k.selesai_pada <= k.tenggat_selesai, false) AS tepat, (k.tunggu_eksternal > 0 OR k.tunggu_pihak = 'eksternal') IS TRUE AS luar FROM kasus k WHERE least(k.selesai_pada, k.tenggat_selesai) <= ${kini.toISOString()}::timestamptz AND (least(k.selesai_pada, k.tenggat_selesai) AT TIME ZONE 'Asia/Makassar')::date BETWEEN ${dari}::date AND ${t}::date AND ${pilih("k.pic_id")}) y GROUP BY 1`, x)
            .then((r) => { for (const n of r) taruh("kasus_tepat", dariAkun.get(n.akun), { atas: n.tepat, bawah: n.tepat + n.telat, luar: n.luar }); }) : null,
        ada("hadir_tepat") && ids.length ? hitungKehadiran({ dari, sampai: t, orang: ids, kini }, x).then((r) => { for (const h of r) if (h.status === "hadir" || h.status === "telat" || h.status === "belum") taruh("hadir_tepat", h.karyawanId, h.status === "belum" ? { atas: 0, bawah: 0, luar: 1 } : { atas: h.status === "hadir" ? 1 : 0, bawah: 1, luar: 0 }); }) : null,
        ada("latih_wajib") && ids.length ? wajibOrang(ids, t, x).then((r) => { for (const [id, n] of r) taruh("latih_wajib", id, { atas: n.lulus, bawah: n.wajib, luar: 0 }); }) : null,
    ]);
    return hasil;
}

export type Angka = { nyata: number | null; dasar: string };
/** Untuk satu bulan. Kunci hasilnya karyawan, lalu id ukuran. Ukuran yang diisi penilai tidak ikut. */
export async function muatAngka(minta: readonly { karyawanId: string; ukuran: readonly Ukuran[] }[], bulan: string, hariIni: string, kini = new Date(), x: X = db): Promise<Map<string, Map<string, Angka>>> {
    const { dari, sampai } = rentangMasa(bulan), t = sampai < hariIni ? sampai : hariIni, auto = (u: Ukuran) => otomatis(u.sumber), hasil = new Map(minta.map((m) => [m.karyawanId, new Map<string, Angka>()]));
    const pakai = minta.flatMap((m) => m.ukuran.filter(auto).map((u) => ({ id: m.karyawanId, u })));
    if (!pakai.length || dari > hariIni) return hasil;
    const pemimpin = [...new Set(pakai.filter((p) => p.u.lingkup === "tim").map((p) => p.id))], tim = new Map<string, string[]>();
    // Tim = yang atasan utamanya orang itu pada hari terakhir yang dihitung.
    if (pemimpin.length) for (const r of await baris<{ a: string; id: string }>(sql`SELECT DISTINCT t.atasan_id AS a, t.karyawan_id AS id FROM hr.tugas t JOIN hr.karyawan k ON k.id = t.karyawan_id WHERE t.atasan_id = ANY(${uuids(pemimpin)}) AND t.jenis = 'utama' AND k.digabung_ke IS NULL AND ${berlakuPada(t)}`, x)) tim.set(r.a, [...(tim.get(r.a) ?? []), r.id]);
    const muat = async (jenis: (p: (typeof pakai)[number]) => boolean, ids: readonly string[] | null) => {
        const perlu = new Set(pakai.filter(jenis).map((p) => p.u.sumber as Auto));
        if (!perlu.size) return new Map<Auto, Isi>();
        const orang = await baris<Orang>(sql`SELECT k.id, k.user_id AS "userId", coalesce(array_agg(h.kode) FILTER (WHERE h.kode IS NOT NULL), '{}') AS kode FROM hr.karyawan k LEFT JOIN hr.kode h ON h.karyawan_id = k.id WHERE k.digabung_ke IS NULL AND ${ids ? sql`k.id = ANY(${uuids(ids)})` : masihBekerja(sql`k.id`, t, dari)} GROUP BY k.id`, x);
        return muatSumber(perlu, orang, ids === null, dari, t, hariIni, kini, x);
    };
    const [orang, semua] = await Promise.all([muat((p) => p.u.lingkup !== "perusahaan", [...new Set([...pakai.filter((p) => p.u.lingkup === "pribadi").map((p) => p.id), ...[...tim.values()].flat()])]), muat((p) => p.u.lingkup === "perusahaan", null)]);
    for (const { id, u } of pakai) {
        const s = u.sumber as Auto, anggota = tim.get(id) ?? [], b = u.lingkup === "perusahaan" ? semua.get(s)?.semua : u.lingkup === "tim" ? jumlahBahan(anggota.map((k) => orang.get(s)?.per.get(k))) : orang.get(s)?.per.get(id);
        const awal = u.lingkup === "tim" ? (anggota.length ? `Gabungan ${anggota.length} orang di timnya. ` : "Belum ada karyawan yang atasannya orang ini. ") : u.lingkup === "perusahaan" ? "Gabungan seluruh perusahaan. " : "";
        // Rupiah penjualan seluruh perusahaan tidak ikut disebut: kalimat ini dibaca semua karyawan yang memakai ukuran itu, dan persennya sudah menjadi angkanya.
        const persenSaja = u.lingkup === "perusahaan" && s === "penjualan" && b && b.bawah > 0;
        hasil.get(id)!.set(u.id, { nyata: persenBahan(b), dasar: persenSaja ? `Penjualan seluruh perusahaan dibanding targetnya${b.berjalan ? " sampai kemarin" : ""}.` : `${awal}${rinciBahan(s, b)}` });
    }
    return hasil;
}
