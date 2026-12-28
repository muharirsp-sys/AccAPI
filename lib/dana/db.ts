/*
 * Tujuan: Buku Dana Marketing (owner Q241-Q246): sumber dana, dana masuk dan keluar yang dicatat orang, dokumen yang memakainya, pemindahan, dan laporan principal.
 *   Pemakaian tidak pernah diketik: pengajuan OFF Program (item berbeban DM) dan dokumen Accurate dibaca dari tempat aslinya, buku ini hanya menyimpan sumber dana yang dipilih. Data contoh OFF Program tidak ikut.
 * Caller: app/api/dana, ./lihat, ./jadwal, app/api/off-program-control/batches/[id]/finance-payment (periksaBayarDana). Uji: ./dana-pg.test.ts. Dependensi: ./aturan, lib/gudang/{aturan,db}, lib/pemulihan/jejak, lib/tampil.
 * Main Functions: akunDana, muatSumber, simpanSumber, catatMutasi, batalMutasi, pilihSumber, kaitkanOtomatis, izinkanBayar, wajibSumber, periksaBayarDana, mintaPindah, putusPindah, simpanLaporan, batalLaporan.
 * Side Effects: tulis dana_sumber, dana_mutasi, dana_kaitan, dana_pindah, dana_laporan, kontrol_audit_log. Tidak menulis ke Accurate dan tidak mengubah pengajuan OFF Program.
 */
import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { danaKaitan, danaLaporan, danaMutasi, danaPindah, danaSumber } from "@/db/schema";
import { db } from "@/lib/db";
import { ID, id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import { SUDAH_ADA, baris, tolak, type Tolak } from "@/lib/gudang/db";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import { tanggalWita } from "@/lib/tampil";
import { BATAS, IZIN_DANA, IZIN_DANA_SEMUA, JENIS_MUTASI, JENIS_SUMBER, hitungBuku, masaDana, masihBisaDibayar, nilaiOff, perluSetuju, urutKekurangan, type BarisDana, type Buku, type Catatan, type JenisMutasi, type JenisSumber, type Masa, type Pemakaian, type StatusOff } from "./aturan";

export type Aktor = { id: string; nama: string; catat: boolean; setuju: boolean };
type Sesi = { user: { id: string; name?: string | null } };
export function akunDana(session: Sesi, izin: ReadonlySet<string>): Aktor | null {
    if (!IZIN_DANA_SEMUA.some((k) => izin.has(k))) return null;
    return { id: session.user.id, nama: session.user.name ?? session.user.id, catat: izin.has(IZIN_DANA.catat), setuju: izin.has(IZIN_DANA.setuju) };
}
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Baca = Pick<Tx, "execute">;
const jejak = (tx: Tx, entity: string, id: string, aksi: string, a: Pick<Aktor, "id" | "nama">, isi: unknown) => tulisJejak(tx, `dana_${entity}`, id, aksi, a, isi);
/** Semua perubahan yang memengaruhi saldo bergiliran, jadi dua orang tidak memakai sisa dana yang sama. */
const kunci = (tx: Tx) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('dana_marketing'))`);
const BERUBAH = tolak(409, "Data ini baru saja diubah orang lain. Muat ulang layar, lalu periksa lagi."), ASING = tolak(400, "Isian ini tidak dikenal. Muat ulang layar."), TIADA = tolak(404, "Sumber dananya tidak ditemukan. Muat ulang layar.");
const uangSah = (v: unknown, min: number) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= 1e13 ? Math.round(v * 100) / 100 : null);
const WAKTU = (k: ReturnType<typeof sql>) => sql`to_char(${k} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
const rupiah = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`;

// ---------------------------------------------------------------- pemakaian OFF Program
/** Pengajuan OFF Program yang memuat item berbeban DM. `dm` = nilai item DM-nya saja. */
export type PakaiOff = StatusOff & Pemakaian & { id: string; nomor: string; principal: string; bulan: string; pada: string; dm: number; dibayar: number; /** Tanggal WITA pembayaran terakhir item DM-nya. */ dibayarPada: string | null; /** Yang dibayar: tanggal transfer, nilai, dan waktu dicatat; kosong = tidak tercatat. */ harian: [string | null, number, string | null][]; /** Yang dikembalikan toko tiap tanggal, bagian DM saja. */ balik: [string | null, number][]; toko: number; program: string };
/** Tanggal yang diisi orang; bila bukan tanggal, hari WITA saat dicatat. */
const HARI = (isi: ReturnType<typeof sql>, dicatat: ReturnType<typeof sql>) => sql`CASE WHEN ${isi} ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' THEN ${isi} ELSE (${dicatat} AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Makassar')::date::text END`;
/** Pengembalian dari toko dibagi menurut bagian DM di uang yang sudah dibayar. */
export async function muatPakaiOff(x: Baca = db): Promise<PakaiOff[]> {
    const r = await baris<StatusOff & { id: string; nomor: string; principal: string; bulan: string; pada: string; dm: number; dibayar: number; dibayarPada: string | null; harian: PakaiOff["harian"]; semua: number; balik: [string | null, number][]; toko: number; program: string }>(sql`
        SELECT b.id, b.no_pengajuan AS nomor, b.principle_code AS principal, b.tahun || '-' || lpad(b.bulan, 2, '0') AS bulan, to_char(coalesce(b.submitted_at, b.created_at) AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Makassar', 'YYYY-MM-DD"T"HH24:MI:SS') AS pada, b.status, b.sm_status AS "smStatus", b.claim_status AS "claimStatus",
            b.om_status AS "omStatus", b.finance_status AS "financeStatus", b.final_status AS "finalStatus", i.dm, i.dibayar, i.akhir AS "dibayarPada", i.harian, i.semua, i.toko, i.program,
            coalesce((SELECT jsonb_agg(jsonb_build_array(h, n)) FROM (SELECT ${HARI(sql`refund_date`, sql`verified_at`)} AS h, sum(refund_amount)::float8 AS n FROM off_refund WHERE batch_id = b.id AND status = 'Verified' GROUP BY 1) z), '[]'::jsonb) AS balik
        FROM off_batch b JOIN LATERAL (WITH y AS MATERIALIZED (SELECT nominal, toko, nama_program, ${HARI(sql`p.payment_date`, sql`t.finance_paid_at`)} AS hari, to_char(t.finance_paid_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS dicatat, upper(btrim(coalesce(beban, ''))) = 'DM' AS d, CASE WHEN finance_payment_status = 'paid' THEN coalesce(nullif(finance_paid_amount, 0), nominal) ELSE 0 END AS bayar FROM off_batch_item t LEFT JOIN off_payment p ON p.id = t.finance_payment_id WHERE t.batch_id = b.id)
            SELECT coalesce(sum(nominal) FILTER (WHERE d), 0)::float8 AS dm, coalesce(sum(bayar) FILTER (WHERE d), 0)::float8 AS dibayar, max(hari) FILTER (WHERE d AND bayar > 0) AS akhir, coalesce((SELECT jsonb_agg(jsonb_build_array(hari, n, dicatat)) FROM (SELECT hari, dicatat, sum(bayar)::float8 AS n FROM y WHERE d AND bayar > 0 GROUP BY 1, 2) z), '[]'::jsonb) AS harian, coalesce(sum(bayar), 0)::float8 AS semua, (count(DISTINCT toko) FILTER (WHERE d))::int AS toko,
                coalesce(string_agg(DISTINCT nama_program, ', ') FILTER (WHERE d), '') AS program
            FROM y) i ON i.dm > 0
        WHERE coalesce(b.created_by, '') <> 'dummy-spv' ORDER BY pada, b.id`, x);
    return r.map(({ semua, ...b }) => { const balik = b.balik.map(([h, n]): [string | null, number] => [h, semua > 0 ? n * (b.dibayar / semua) : 0]); return { ...b, balik, ...nilaiOff(b, b.dm, b.dibayar, balik.reduce((n, [, v]) => n + v, 0)) }; });
}

// ---------------------------------------------------------------- sumber dan bukunya
type KaitanTersimpan = { id: string; jenis: "off" | "toko" | "beli"; rujukan: string; sumberId: string; /** Nilai saat dipilih. */ dipilih: number; cara: string; izinNama: string | null; izinAlasan: string; izinNilai: number | null };
/** `masuk`, `rencana`, `cadang`, dan `realisasi` = yang benar-benar dihitung di bukunya, dari nilai dokumennya sekarang. `abai` = sebab dokumennya tidak dihitung. */
export type Kaitan = KaitanTersimpan & Pemakaian & { masuk: number; abai: string };
export type SumberIni = { id: string; principal: string; nama: string; jenis: JenisSumber; cabang: string; area: string; merek: string; program: string; mulai: string; berakhir: string; bolehPindah: boolean; ketentuan: string; bukti: string; aktif: boolean; versi: string;
    /** Saldo awal = sisa dana pada awal hari ini, jadi pemakaian sebelumnya sudah termasuk di dalamnya. */ awalPada: string | null; /** Waktu saldo awal pertama kali dimasukkan, termasuk yang sudah dibatalkan: membatalkan lalu memasukkannya lagi tidak menghapus potongan yang sudah ada. */ awalDicatat: string | null; masa: Masa; buku: Buku; /** Kekurangan dana tiap pengajuan yang memakai sumber ini. */ kurang: Record<string, number> };
export type Isi = { sumber: SumberIni[]; off: PakaiOff[]; kaitan: Kaitan[] };
const dua = (n: number) => Math.round(n * 100) / 100;
export const LAIN = "Sekarang tercatat milik principal lain";
/** Pembayaran dianggap sudah termasuk di saldo awal hanya bila ditransfer sebelum tanggalnya dan dicatat sebelum saldo awal itu dimasukkan. Yang baru dicatat sesudahnya tetap memotong, supaya tanggal yang diisi mundur tidak membuat dananya tampak masih utuh. */
export const termasukAwal = (s: Pick<SumberIni, "awalPada" | "awalDicatat">, [hari, , dicatat]: PakaiOff["harian"][number]) => Boolean(s.awalPada && s.awalDicatat && hari && dicatat && hari < s.awalPada && dicatat < s.awalDicatat);
export async function muatSumber(hariIni: string, x: Baca = db): Promise<Isi> {
    // Satu transaksi memakai satu koneksi, jadi dibaca berurutan.
    const s = await baris<Omit<SumberIni, "masa" | "buku" | "kurang">>(sql`SELECT id::text AS id, principal, nama, jenis, cabang, area, merek, program, mulai::text AS mulai, berakhir::text AS berakhir, boleh_pindah AS "bolehPindah", ketentuan, bukti, aktif, ${WAKTU(sql`diubah_pada`)} AS versi, (SELECT min(m.tanggal)::text FROM dana_mutasi m WHERE m.sumber_id = dana_sumber.id AND m.jenis = 'saldo_awal' AND m.batal_pada IS NULL) AS "awalPada", (SELECT ${WAKTU(sql`min(m.pada)`)} FROM dana_mutasi m WHERE m.sumber_id = dana_sumber.id AND m.jenis = 'saldo_awal') AS "awalDicatat" FROM dana_sumber ORDER BY principal, berakhir, nama`, x);
    const tersimpan = await baris<KaitanTersimpan>(sql`SELECT id::text AS id, jenis, rujukan, sumber_id::text AS "sumberId", nilai::float8 AS dipilih, cara, izin_nama AS "izinNama", izin_alasan AS "izinAlasan", izin_nilai::float8 AS "izinNilai" FROM dana_kaitan WHERE batal_pada IS NULL`, x);
    const uang = await baris<{ s: string; jenis: Catatan["jenis"]; nilai: number }>(sql`SELECT sumber_id::text AS s, CASE jenis WHEN 'saldo_awal' THEN 'awal' ELSE jenis END AS jenis, sum(nilai)::float8 AS nilai FROM dana_mutasi WHERE batal_pada IS NULL GROUP BY 1, 2
        UNION ALL SELECT dari_id::text, 'pindahKeluar', sum(nilai)::float8 FROM dana_pindah WHERE status = 'disetujui' GROUP BY 1 UNION ALL SELECT ke_id::text, 'pindahMasuk', sum(nilai)::float8 FROM dana_pindah WHERE status = 'disetujui' GROUP BY 1`, x);
    const dok = await baris<{ id: string; nilai: number; tanggal: string; principal: string; sudahDi: string | null }>(sql`SELECT k.id::text AS id, b.nilai::float8 AS nilai, b.tanggal::text AS tanggal, b.principal, o.nomor AS "sudahDi" FROM dana_kaitan k JOIN dana_baris b ON b.jenis = k.jenis AND k.rujukan = b.dokumen_id || ':' || b.urut
        LEFT JOIN ${OFF_POTONG} ON b.jenis = 'toko' AND o.faktur = upper(btrim(b.faktur)) AND ${UANG_SAMA} WHERE k.batal_pada IS NULL AND k.jenis <> 'off'`, x);
    const off = await muatPakaiOff(x), perOff = new Map(off.map((o) => [o.id, o])), dokumen = new Map(dok.map((d) => [d.id, d])), milik = new Map(s.map((r) => [r.id, r])), catatan = new Map<string, Catatan[]>(), pakai = new Map<string, PakaiOff[]>();
    const tambah = <T,>(m: Map<string, T[]>, k: string, ...v: T[]) => { const a = m.get(k); if (a) a.push(...v); else m.set(k, [...v]); };
    for (const u of uang) tambah(catatan, u.s, { jenis: u.jenis, nilai: u.nilai });
    const kaitan = tersimpan.map((k): Kaitan => {
        const t = milik.get(k.sumberId)!, nol = { ...k, masuk: 0, rencana: 0, cadang: 0, realisasi: 0, abai: "" };
        if (k.jenis === "off") {
            const o = perOff.get(k.rujukan);
            if (!o) return nol;
            if (o.principal !== t.principal) return { ...nol, abai: LAIN };
            // Minus = uang yang dibayar sebelum saldo awal dikembalikan toko sesudahnya, jadi dananya bertambah.
            const keluar = o.harian.reduce((n, h) => (termasukAwal(t, h) ? n : n + h[1]), 0), balik = o.balik.reduce((n, [h, v]) => (h !== null && t.awalPada && h >= t.awalPada ? n + v : n), 0);
            return { ...nol, rencana: o.rencana, cadang: o.cadang, realisasi: t.awalPada ? dua(keluar - balik) : o.realisasi };
        }
        const d = dokumen.get(k.id);
        if (!d) return nol;
        const abai = d.sudahDi ? `Sudah memotong dana lewat pengajuan ${d.sudahDi}` : d.principal && d.principal !== t.principal ? LAIN : t.awalPada && d.tanggal < t.awalPada ? "Sebelum saldo awal, jadi sudah termasuk di dalamnya" : "";
        return abai ? { ...nol, abai } : { ...nol, [k.jenis === "beli" ? "masuk" : "realisasi"]: d.nilai };
    });
    for (const k of kaitan) {
        for (const jenis of ["masuk", "rencana", "cadang", "realisasi"] as const) if (k[jenis]) tambah<Catatan>(catatan, k.sumberId, { jenis, nilai: k[jenis] });
        const o = k.jenis === "off" && !k.abai && perOff.get(k.rujukan);
        if (o) tambah(pakai, k.sumberId, o);
    }
    return { off, kaitan, sumber: s.map((r) => { const buku = hitungBuku(catatan.get(r.id) ?? []); return { ...r, masa: masaDana(r.mulai, r.berakhir, hariIni), buku, kurang: Object.fromEntries(urutKekurangan(buku, pakai.get(r.id) ?? [])) }; }) };
}

const TEKS_SUMBER = ["cabang", "area", "merek", "program"] as const;
export async function simpanSumber(b: Record<string, unknown>, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), principal = teks(b.principal, 20), nama = teks(b.nama, 120), jenis = teks(b.jenis, 20), mulai = tanggal(b.mulai), berakhir = tanggal(b.berakhir), bolehPindah = b.bolehPindah === true, ketentuan = teks(b.ketentuan, BATAS.teks), bukti = teks(b.bukti, 200), aktif = b.aktif !== false;
    if (!id || !Object.hasOwn(JENIS_SUMBER, jenis)) return ASING;
    if (!nama) return tolak(400, "Isi nama dananya.");
    if (!mulai || !berakhir || berakhir < mulai) return tolak(400, "Periksa masa pakainya. Tanggal akhir tidak boleh sebelum tanggal mulai.");
    if (!bukti) return tolak(400, "Isi nomor surat atau dokumen dari principal.");
    if (bolehPindah && !ketentuan) return tolak(400, "Tulis ketentuan principal yang membolehkan dananya dipindah.");
    const isi = { principal, nama, jenis: jenis as JenisSumber, ...Object.fromEntries(TEKS_SUMBER.map((k) => [k, teks(b[k], 80)])) as Record<(typeof TEKS_SUMBER)[number], string>, mulai, berakhir, bolehPindah, ketentuan, bukti, aktif };
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [lama] = await tx.select().from(danaSumber).where(eq(danaSumber.id, id)), pada = new Date();
        if (!(await baris(sql`SELECT 1 FROM principal WHERE code = ${principal} AND (is_active OR ${lama?.principal ?? ""} = code)`, tx)).length) return tolak(400, "Pilih principalnya dari daftar.");
        if (lama && (Object.keys(isi) as (keyof typeof isi)[]).every((k) => lama[k] === isi[k])) return { ulang: true };
        if (lama ? lama.diubahPada.toISOString() !== b.versi : Boolean(b.versi)) return lama && !b.versi ? SUDAH_ADA : BERUBAH;
        if (lama) {
            const s = await muatSumber(hariIni, tx), ini = s.sumber.find((r) => r.id === id)!, terpakai = s.kaitan.some((k) => k.sumberId === id);
            if (lama.principal !== principal && (terpakai || Object.values(ini.buku).some((n) => n !== 0))) return tolak(409, "Principalnya tidak bisa diganti karena dana ini sudah punya catatan. Buat sumber dana baru.");
            if (lama.aktif && !aktif) {
                if (ini.buku.cadang + ini.buku.rencana > 0) return tolak(409, "Masih ada pengajuan yang memakai dana ini. Pindahkan dulu ke sumber dana lain.");
                if ((await baris(sql`SELECT 1 FROM dana_pindah WHERE status = 'menunggu' AND (dari_id = ${id}::uuid OR ke_id = ${id}::uuid)`, tx)).length) return tolak(409, "Masih ada pemindahan dana yang menunggu keputusan.");
            }
            // Menutup sumber atau mengubah tanggalnya tidak boleh menjadi jalan membayar pengajuan yang sedang ditahan.
            const punya = new Set(s.kaitan.filter((k) => k.jenis === "off" && !k.abai).map((k) => k.rujukan)), nanti = { sumber: s.sumber.map((r) => (r.id === id ? { ...r, principal, mulai, aktif } : r)) }, bebas = a.setuju ? [] : s.off.filter((o) => masihBisaDibayar(o) && !punya.has(o.id) && wajibSumber(s, o) && !wajibSumber(nanti, o));
            if (bebas.length) return tolak(409, `Sesudah perubahan ini, ${bebas.length} pengajuan bisa dibayar tanpa sumber dana, misalnya ${bebas[0].nomor}. Pilihkan dulu sumber dananya, atau minta penyetuju yang mengubahnya.`);
            await tx.update(danaSumber).set({ ...isi, diubahNama: a.nama, diubahPada: pada }).where(eq(danaSumber.id, id));
        } else await tx.insert(danaSumber).values({ id, ...isi, dibuatNama: a.nama, dibuatPada: pada, diubahNama: a.nama, diubahPada: pada });
        await jejak(tx, "sumber", id, lama ? "ubah" : "tambah", a, { lama: lama ?? null, baru: isi });
        return { ulang: false };
    });
}

// ---------------------------------------------------------------- dana masuk dan keluar
export async function catatMutasi(b: Record<string, unknown>, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), sumberId = idSah(b.sumberId), jenis = teks(b.jenis, 20) as JenisMutasi, hari = tanggal(b.tanggal), bukti = teks(b.bukti, 200), keterangan = teks(b.keterangan, BATAS.teks);
    if (!id || !sumberId || !Object.hasOwn(JENIS_MUTASI, jenis)) return ASING;
    if (perluSetuju(jenis) && !a.setuju) return tolak(403, "Koreksi hanya untuk penyetuju Dana Marketing.");
    const nilai = uangSah(b.nilai, jenis === "koreksi" ? -1e13 : 0.01);
    if (nilai === null || nilai === 0) return tolak(400, jenis === "koreksi" ? "Isi nilainya. Pakai tanda minus bila mengurangi." : "Isi nilainya dengan angka rupiah lebih dari nol.");
    if (!hari || hari > hariIni) return tolak(400, "Tanggalnya tidak boleh melewati hari ini.");
    if (!bukti) return tolak(400, "Isi nomor buktinya.");
    if (jenis === "koreksi" && !keterangan) return tolak(400, "Tulis alasan koreksinya.");
    const isi = { sumberId, jenis, tanggal: hari, nilai, bukti, keterangan };
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(danaMutasi).where(eq(danaMutasi.id, id));
        if (ada) return !ada.batalPada && (Object.keys(isi) as (keyof typeof isi)[]).every((k) => ada[k] === isi[k]) ? { ulang: true } : SUDAH_ADA;
        const s = (await muatSumber(hariIni, tx)).sumber.find((r) => r.id === sumberId);
        if (!s) return TIADA;
        if (!s.aktif) return tolak(409, "Sumber dana ini sudah ditutup.");
        if (jenis === "saldo_awal" && (await baris(sql`SELECT 1 FROM dana_mutasi WHERE sumber_id = ${sumberId}::uuid AND jenis = 'saldo_awal' AND batal_pada IS NULL`, tx)).length) return tolak(409, "Saldo awalnya sudah dicatat. Batalkan yang lama bila salah.");
        if (jenis === "saldo_awal" && (await baris(sql`SELECT 1 FROM dana_mutasi WHERE sumber_id = ${sumberId}::uuid AND batal_pada IS NULL AND tanggal < ${hari}::date UNION ALL SELECT 1 FROM dana_pindah WHERE status = 'disetujui' AND ${sumberId}::uuid IN (dari_id, ke_id) AND (putus_pada AT TIME ZONE 'Asia/Makassar')::date < ${hari}::date`, tx)).length) return tolak(409, "Sudah ada catatan yang lebih lama dari tanggal ini. Pakai tanggal saldo awal yang lebih lama, atau batalkan dulu catatannya.");
        if (jenis !== "saldo_awal" && s.awalPada && hari < s.awalPada) return tolak(409, `Saldo awal dana ini mulai ${tanggalWita(s.awalPada)}. Catatan sebelum tanggal itu sudah termasuk di dalamnya.`);
        if (jenis === "kembali" && nilai > s.buku.tersedia) return tolak(409, `Dana yang tersedia hanya ${rupiah(s.buku.tersedia)}.`);
        await tx.insert(danaMutasi).values({ id, ...isi, olehId: a.id, olehNama: a.nama, pada: new Date() });
        await jejak(tx, "mutasi", id, "catat", a, { ...isi, tersediaSebelum: s.buku.tersedia });
        return { ulang: false };
    });
}
export async function batalMutasi(id: string, alasan: unknown, a: Aktor): Promise<object | Tolak> {
    const sebab = teks(alasan, BATAS.teks);
    if (!sebab) return tolak(400, "Tulis alasan pembatalannya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [lama] = await tx.select().from(danaMutasi).where(and(eq(danaMutasi.id, id), isNull(danaMutasi.batalPada)));
        if (!lama) return tolak(409, "Catatan ini sudah dibatalkan. Muat ulang layar.");
        if (perluSetuju(lama.jenis) && !a.setuju) return tolak(403, "Koreksi hanya bisa dibatalkan penyetuju Dana Marketing.");
        await tx.update(danaMutasi).set({ batalNama: a.nama, batalPada: new Date(), batalAlasan: sebab }).where(eq(danaMutasi.id, id));
        await jejak(tx, "mutasi", id, "batal", a, { alasan: sebab, lama });
        return {};
    });
}

// ---------------------------------------------------------------- dokumen yang memakai dana
const OTOMATIS = { id: "jadwal", nama: "Otomatis" };
const pilihan = (s: Pick<SumberIni, (typeof TEKS_SUMBER)[number]>) => TEKS_SUMBER.every((k) => s[k] === "");
/** Bulan pengajuan bersinggungan dengan masa pakai dana. */
const semasa = (s: Pick<SumberIni, "mulai" | "berakhir">, bulan: string) => s.mulai.slice(0, 7) <= bulan && s.berakhir.slice(0, 7) >= bulan;
/** Hanya bila principalnya punya tepat satu sumber yang berlaku dan sumber itu tidak dibatasi cabang, area, merek, atau program. Selain itu petugas yang memilih. */
async function kaitkan(tx: Tx, isi: Isi, hanya?: string): Promise<number> {
    const sudah = new Set(isi.kaitan.filter((k) => k.jenis === "off").map((k) => k.rujukan)), pada = new Date();
    let n = 0;
    for (const o of isi.off) {
        if (sudah.has(o.id) || (hanya && o.id !== hanya) || o.rencana + o.cadang + o.dibayar <= 0) continue;
        const c = isi.sumber.filter((s) => s.aktif && s.principal === o.principal && semasa(s, o.bulan));
        if (c.length !== 1 || !pilihan(c[0])) continue;
        const id = randomUUID();
        await tx.insert(danaKaitan).values({ id, sumberId: c[0].id, jenis: "off", rujukan: o.id, nilai: o.dm, cara: "otomatis", olehNama: OTOMATIS.nama, pada });
        await jejak(tx, "kaitan", id, "otomatis", OTOMATIS, { sumberId: c[0].id, rujukan: o.id, nomor: o.nomor, nilai: o.dm });
        n++;
    }
    return n;
}
export const kaitkanOtomatis = (hariIni: string) => db.transaction(async (tx) => { await kunci(tx); return kaitkan(tx, await muatSumber(hariIni, tx)); });

/** Faktur toko yang promonya dibayar OFF Program lewat potong tagihan. Kwitansi `b` di Accurate yang nilainya sama, sendiri atau dijumlahkan semua kwitansi fakturnya, adalah uang yang sama, jadi tidak boleh memotong dana dua kali. Kwitansi lain di faktur itu bisa promo yang berbeda, jadi petugas yang menilai. */
export const OFF_POTONG = sql`(SELECT upper(btrim(p.invoice_no)) AS faktur, min(b.no_pengajuan) AS nomor, sum(p.amount) AS total, array_agg(p.amount) AS satuan, max(k.nilai) AS kwitansi FROM off_potong_tagihan p JOIN off_batch b ON b.id = p.batch_id LEFT JOIN (SELECT upper(btrim(faktur)) AS faktur, sum(nilai)::float8 AS nilai FROM dana_baris WHERE jenis = 'toko' GROUP BY 1) k ON k.faktur = upper(btrim(p.invoice_no)) WHERE coalesce(b.created_by, '') <> 'dummy-spv' GROUP BY 1) o`;
export const UANG_SAMA = sql`(abs(o.total - b.nilai::float8) < 1 OR abs(o.total - o.kwitansi) < 1 OR EXISTS (SELECT 1 FROM unnest(o.satuan) n WHERE abs(n - b.nilai::float8) < 1))`;
/** Memilih atau mengganti sumber dana satu dokumen. `sumberId` kosong = lepaskan. Pilihan lama tetap tersimpan sebagai dibatalkan, dan izin bayar dana yang lama tidak ikut pindah. */
export async function pilihSumber(b: Record<string, unknown>, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const jenis = teks(b.jenis, 10) as Kaitan["jenis"], rujukan = teks(b.rujukan, 80), sumberId = b.sumberId ? idSah(b.sumberId) : null, lamaId = b.kaitanId ? idSah(b.kaitanId) : null;
    if (!["off", "toko", "beli"].includes(jenis) || !rujukan || sumberId === "" || (!sumberId && !lamaId)) return ASING;
    return db.transaction(async (tx) => {
        await kunci(tx);
        const isi = await muatSumber(hariIni, tx), kini = isi.kaitan.find((k) => k.jenis === jenis && k.rujukan === rujukan) ?? null, s = sumberId ? isi.sumber.find((r) => r.id === sumberId) : null;
        if (kini && sumberId && kini.sumberId === sumberId) return { ulang: true };
        if ((kini?.id ?? null) !== lamaId) return BERUBAH;
        if (sumberId && !s) return TIADA;
        if (s && !s.aktif) return tolak(409, "Sumber dana ini sudah ditutup.");
        const off = jenis === "off" ? isi.off.find((o) => o.id === rujukan) : null;
        const dok = jenis === "off" ? null : (await baris<{ nilai: number; principal: string; nomor: string; sudahDi: string | null }>(sql`SELECT b.nilai::float8 AS nilai, b.principal, b.nomor, o.nomor AS "sudahDi" FROM dana_baris b LEFT JOIN ${OFF_POTONG} ON b.jenis = 'toko' AND o.faktur = upper(btrim(b.faktur)) AND ${UANG_SAMA} WHERE b.jenis = ${jenis} AND b.dokumen_id || ':' || b.urut = ${rujukan}`, tx))[0];
        if (s && !off && !dok) return tolak(404, "Dokumennya tidak ditemukan. Muat ulang layar.");
        // Uangnya sudah keluar: melepas atau memindahkannya mengembalikan dana, jadi bukan keputusan petugas sendiri.
        if (kini && !kini.abai && off && off.dibayar > 0 && !a.setuju) return tolak(403, "Pengajuan ini sudah dibayar, jadi sumber dananya hanya bisa diganti penyetuju Dana Marketing.");
        const milik = off?.principal ?? dok?.principal ?? "";
        if (s && dok?.sudahDi) return tolak(409, `Kwitansi ini sudah memotong dana lewat pengajuan ${dok.sudahDi}.`);
        if (s && milik && milik !== s.principal) return tolak(409, "Dana ini milik principal lain.");
        const pada = new Date(), id = randomUUID(), nilai = off?.dm ?? dok?.nilai ?? 0;
        if (kini) await tx.update(danaKaitan).set({ batalNama: a.nama, batalPada: pada }).where(eq(danaKaitan.id, kini.id));
        if (s) await tx.insert(danaKaitan).values({ id, sumberId: s.id, jenis, rujukan, nilai, cara: "dipilih", olehNama: a.nama, pada });
        await jejak(tx, "kaitan", s ? id : kini!.id, s ? "pilih" : "lepas", a, { jenis, rujukan, nomor: off?.nomor ?? dok?.nomor ?? "", nilai, dari: kini?.sumberId ?? null, ke: s?.id ?? null });
        return { ulang: false };
    });
}
/** Q243: penyetuju membolehkan pembayaran walaupun dananya kurang. Berlaku sampai kekurangan yang dilihatnya; bila bertambah, harus diputuskan lagi. */
export async function izinkanBayar(b: Record<string, unknown>, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.kaitanId), alasan = teks(b.alasan, BATAS.teks), dilihat = uangSah(b.kurang, 0.01);
    if (!id || dilihat === null) return ASING;
    if (!alasan) return tolak(400, "Tulis dari mana dananya akan dipenuhi.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const isi = await muatSumber(hariIni, tx), k = isi.kaitan.find((x) => x.id === id && x.jenis === "off"), kurang = k ? isi.sumber.find((s) => s.id === k.sumberId)?.kurang[k.rujukan] ?? 0 : 0;
        if (!k) return BERUBAH;
        if (kurang <= 0) return tolak(409, "Dananya sudah cukup, jadi tidak perlu izin.");
        if (Math.abs(kurang - dilihat) > BATAS.rupiah) return BERUBAH;
        await tx.update(danaKaitan).set({ izinNama: a.nama, izinPada: new Date(), izinAlasan: alasan, izinNilai: kurang }).where(eq(danaKaitan.id, id));
        await jejak(tx, "kaitan", id, "izin_bayar", a, { rujukan: k.rujukan, kurang, alasan });
        return {};
    });
}
/** Principalnya sudah memakai buku dana pada bulan pengajuan itu, jadi sumber dananya harus dipilih sebelum dibayar. */
export const wajibSumber = (isi: Pick<Isi, "sumber">, o: Pick<PakaiOff, "principal" | "bulan">) => isi.sumber.some((s) => s.aktif && s.principal === o.principal && s.mulai.slice(0, 7) <= o.bulan);
/** Q243: pembayaran item DM menunggu keputusan bila dananya kurang atau sumbernya belum dipilih. null = boleh. Principal yang belum memakai buku dana, atau pengajuan sebelum buku itu dipakai, tidak ditahan. */
export async function periksaBayarDana(batchId: string, hariIni: string): Promise<string | null> {
    const isi = await db.transaction(async (tx) => { await kunci(tx); const x = await muatSumber(hariIni, tx); return x.sumber.length && (await kaitkan(tx, x, batchId)) ? muatSumber(hariIni, tx) : x; });
    const k = isi.kaitan.find((x) => x.jenis === "off" && x.rujukan === batchId && !x.abai), o = isi.off.find((x) => x.id === batchId);
    if (!k) return o && wajibSumber(isi, o) ? "Pengajuan ini belum punya sumber dana. Pilih dulu di Dana Marketing, bagian Sumber tiap dokumen." : null;
    const s = isi.sumber.find((x) => x.id === k.sumberId), kurang = s ? s.kurang[batchId] ?? 0 : 0;
    if (!k || !s || kurang <= (k.izinNilai ?? 0) + (k.izinNama ? BATAS.rupiah : 0)) return null;
    return `Dana "${s.nama}" kurang ${rupiah(kurang)} untuk pengajuan ini. Tambah dananya, pilih sumber lain, atau minta izin penyetuju di Dana Marketing.`;
}

// ---------------------------------------------------------------- pemindahan (Q245)
export async function mintaPindah(b: Record<string, unknown>, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), dariId = idSah(b.dariId), keId = idSah(b.keId), nilai = uangSah(b.nilai, 0.01), alasan = teks(b.alasan, BATAS.teks), bukti = teks(b.bukti, 200);
    if (!id || !dariId || !keId || dariId === keId) return tolak(400, "Pilih dua sumber dana yang berbeda.");
    if (nilai === null) return tolak(400, "Isi nilainya dengan angka rupiah lebih dari nol.");
    if (!alasan || !bukti) return tolak(400, "Isi alasan dan buktinya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(danaPindah).where(eq(danaPindah.id, id));
        if (ada) return ada.dariId === dariId && ada.keId === keId && ada.nilai === nilai && ada.alasan === alasan && ada.bukti === bukti ? { ulang: true } : SUDAH_ADA;
        const g = bolehPindah((await muatSumber(hariIni, tx)).sumber, dariId, keId, nilai);
        if ("galat" in g) return g;
        await tx.insert(danaPindah).values({ id, dariId, keId, nilai, alasan, bukti, mintaId: a.id, mintaNama: a.nama, mintaPada: new Date() });
        await jejak(tx, "pindah", id, "minta", a, { dariId, keId, nilai, alasan, bukti });
        return { ulang: false };
    });
}
function bolehPindah(sumber: readonly SumberIni[], dariId: string, keId: string, nilai: number): Tolak | { dari: SumberIni; ke: SumberIni } {
    const dari = sumber.find((s) => s.id === dariId), ke = sumber.find((s) => s.id === keId);
    if (!dari || !ke) return TIADA;
    if (!dari.aktif || !ke.aktif) return tolak(409, "Salah satu sumber dananya sudah ditutup.");
    if (dari.principal !== ke.principal) return tolak(409, "Dana hanya bisa dipindah dalam principal yang sama.");
    if (!dari.bolehPindah) return tolak(409, `Ketentuan "${dari.nama}" tidak membolehkan dananya dipindah.`);
    if (dari.masa === "lewat") return tolak(409, `Masa pakai "${dari.nama}" sudah lewat.`);
    if (nilai > dari.buku.tersedia) return tolak(409, `Dana yang tersedia di "${dari.nama}" hanya ${rupiah(dari.buku.tersedia)}.`);
    return { dari, ke };
}
export async function putusPindah(b: Record<string, unknown>, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), putus = teks(b.putusan, 12), catatan = teks(b.catatan, BATAS.teks);
    if (!id || !["disetujui", "ditolak", "batal"].includes(putus)) return ASING;
    if (putus === "ditolak" && !catatan) return tolak(400, "Tulis alasan penolakannya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [p] = await tx.select().from(danaPindah).where(eq(danaPindah.id, id));
        if (!p || p.status !== "menunggu") return tolak(409, "Permintaan ini sudah diputuskan. Muat ulang layar.");
        if (putus === "batal" ? p.mintaId !== a.id : !a.setuju) return tolak(403, putus === "batal" ? "Hanya yang meminta yang bisa membatalkannya." : "Keputusan ini hanya untuk penyetuju Dana Marketing.");
        if (putus === "disetujui" && p.mintaId === a.id) return tolak(403, "Permintaan Anda sendiri harus disetujui orang lain.");
        const isi = { status: putus as "disetujui" | "ditolak" | "batal", putusId: a.id, putusNama: a.nama, putusPada: new Date(), putusCatatan: catatan };
        let saldo = {};
        if (putus === "disetujui") {
            const g = bolehPindah((await muatSumber(hariIni, tx)).sumber, p.dariId, p.keId, p.nilai);
            if ("galat" in g) return g;
            const [d, k] = [g.dari.buku.tersedia, g.ke.buku.tersedia], r = (n: number) => Math.round(n * 100) / 100;
            saldo = { dariSebelum: d, dariSesudah: r(d - p.nilai), keSebelum: k, keSesudah: r(k + p.nilai) };
        }
        await tx.update(danaPindah).set({ ...isi, ...saldo }).where(eq(danaPindah.id, id));
        await jejak(tx, "pindah", id, putus, a, { dariId: p.dariId, keId: p.keId, nilai: p.nilai, catatan, ...saldo });
        return {};
    });
}

// ---------------------------------------------------------------- laporan principal (Q246)
export async function simpanLaporan(b: Record<string, unknown>, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), sumberId = idSah(b.sumberId), nama = teks(b.nama, 200), saldoAkhir = b.saldoAkhir === null || b.saldoAkhir === undefined ? null : uangSah(b.saldoAkhir, -1e13), rows = Array.isArray(b.baris) ? b.baris as Record<string, unknown>[] : [];
    if (!id || !sumberId || (b.saldoAkhir != null && saldoAkhir === null)) return ASING;
    if (!rows.length || rows.length > BATAS.laporan) return tolak(400, `Laporannya kosong atau lebih dari ${BATAS.laporan.toLocaleString("id-ID")} baris.`);
    const isi = rows.map((r): BarisDana | null => { const t = tanggal(r?.tanggal), n = uangSah(r?.nilai, -1e13); return t && n ? { tanggal: t, ket: teks(r.ket, 300), nilai: n } : null; });
    if (isi.includes(null)) return tolak(400, "Ada baris yang tanggal atau nilainya tidak terbaca.");
    const baca = isi as BarisDana[], hari = baca.map((x) => x.tanggal).sort();
    if (hari[hari.length - 1] > hariIni) return tolak(422, "Ada baris yang tanggalnya melewati hari ini. Periksa berkasnya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select({ id: danaLaporan.id }).from(danaLaporan).where(eq(danaLaporan.id, id));
        if (ada) return { ulang: true };
        if (!(await baris(sql`SELECT 1 FROM dana_sumber WHERE id = ${sumberId}::uuid`, tx)).length) return TIADA;
        await tx.insert(danaLaporan).values({ id, sumberId, nama: nama || "Laporan principal", dari: hari[0], sampai: hari[hari.length - 1], saldoAkhir, baris: baca, olehNama: a.nama, pada: new Date() });
        await jejak(tx, "laporan", id, "unggah", a, { sumberId, nama, baris: baca.length, saldoAkhir });
        return { ulang: false };
    });
}
export async function batalLaporan(id: string, a: Aktor): Promise<object | Tolak> {
    if (!ID.test(id)) return ASING;
    return db.transaction(async (tx) => {
        const [r] = await tx.update(danaLaporan).set({ batalNama: a.nama, batalPada: new Date() }).where(and(eq(danaLaporan.id, id), isNull(danaLaporan.batalPada))).returning({ nama: danaLaporan.nama });
        if (!r) return tolak(409, "Laporan ini sudah dihapus. Muat ulang layar.");
        await jejak(tx, "laporan", id, "batal", a, r);
        return {};
    });
}
