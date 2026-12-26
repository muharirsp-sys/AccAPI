/*
 * Tujuan: Mutasi bank yang diimpor (owner Q141, Q142, Q305, Q307, Q576): menyimpan berkas rekening koran, mencarikan pasangannya, dan mencatat keputusan Finance.
 *   Hanya pasangan dengan nomor atau nama yang tertulis di keterangan bank yang dipasang sendiri. Semua penulisan pasangan memegang satu kunci dan menghitung ulang sisa dokumennya, jadi satu dokumen tidak pernah terpakai melebihi nilainya.
 * Caller: app/api/kas, ./jadwal. Uji: ./kas-pg.test.ts. Dependensi: ./mutasi (murni), ./db.
 * Main Functions: periksaBerkas, simpanBerkas, batalBerkas, cocokkanOtomatis, daftarMutasi, cariCalon, pasangkan, lepaskan, daftarBerkas.
 * Side Effects: tulis mutasi_berkas, mutasi_bank, mutasi_pasangan, kas_konfirmasi, kontrol_audit_log. Tidak menulis ke Accurate.
 */
import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { kasKonfirmasi, mutasiBank, mutasiBerkas, mutasiPasangan } from "@/db/schema";
import { db } from "@/lib/db";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { teks } from "@/lib/gudang/aturan";
import { baris, tolak, type Tolak } from "@/lib/gudang/db";
import { sebabGalat } from "@/lib/sebab-galat";
import { tanggalWita } from "@/lib/tampil";
import { BAYAR, jejak, muatAkun, muatSetelan, tulisKonfirmasi, uangSah, type AkunIni, type Aktor, type Tx } from "./db";
import { JENIS_PASANGAN, cocokkan, sidikBaris, uraiRekening, type Calon, type JenisPasangan, type KeadaanMutasi, type Mutasi, type Sel, type Uraian } from "./mutasi";

export const MAKS_BARIS = 10_000;
/** Dokumen dicari sampai sekian hari di sekitar mutasinya. */
const HARI_CALON = 45, OTOMATIS = "Otomatis";
const kunci = (tx: Tx) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('mutasi_pasangan'))`);
const AKTIF = isNull(mutasiPasangan.batalPada);

// ---------------------------------------------------------------- impor
type Berkas = { akun: AkunIni; nama: string; urai: Uraian; sidik: string[]; dari: string; sampai: string };
async function bacaBerkas(b: Record<string, unknown>, hariIni: string): Promise<Berkas | Tolak> {
    const rows = b.rows, nama = teks(b.nama, 200);
    if (!Array.isArray(rows) || !rows.length || rows.length > MAKS_BARIS || !rows.every((r) => Array.isArray(r) && r.length <= 60)) return tolak(400, `Berkasnya kosong atau lebih dari ${MAKS_BARIS.toLocaleString("id-ID")} baris.`);
    const akun = (await muatAkun(hariIni, await muatSetelan())).find((a) => a.akun === teks(b.akun, 30));
    if (!akun || akun.jenis !== "bank") return tolak(400, "Pilih rekening banknya.");
    const urai = uraiRekening(rows as Sel[][], Number(hariIni.slice(0, 4)));
    if (!urai) return tolak(422, "Tabel mutasinya tidak dikenali. Berkas harus memuat judul kolom tanggal, keterangan, dan debit serta kredit atau jumlah.");
    const hari = urai.baris.map((x) => x.tanggal).sort(), dari = hari[0], sampai = hari[hari.length - 1];
    if (sampai > hariIni) return tolak(422, `Ada mutasi bertanggal ${tanggalWita(sampai)}, melewati hari ini. Periksa berkasnya.`);
    return { akun, nama: nama || "Rekening koran", urai, sidik: sidikBaris(urai.baris), dari, sampai };
}
const sudahAda = async (akun: string, sidik: readonly string[], x: Pick<Tx, "select"> = db) => {
    const ada = new Set<string>();
    for (let i = 0; i < sidik.length; i += 1000) for (const r of await x.select({ s: mutasiBank.sidik }).from(mutasiBank).where(and(eq(mutasiBank.akun, akun), eq(mutasiBank.aktif, true), inArray(mutasiBank.sidik, sidik.slice(i, i + 1000))))) ada.add(r.s);
    return ada;
};
export async function periksaBerkas(b: Record<string, unknown>, hariIni: string): Promise<object | Tolak> {
    const k = await bacaBerkas(b, hariIni);
    if ("galat" in k) return k;
    const ada = await sudahAda(k.akun.akun, k.sidik), { baris: isi, ...lain } = k.urai;
    return { ...lain, dari: k.dari, sampai: k.sampai, jumlah: isi.length, baru: k.sidik.filter((s) => !ada.has(s)).length, masuk: isi.reduce((t, x) => t + Math.max(x.nilai, 0), 0), keluar: isi.reduce((t, x) => t - Math.min(x.nilai, 0), 0), contoh: isi.slice(0, 8), buku: k.akun.buku };
}
export async function simpanBerkas(b: Record<string, unknown>, hariIni: string, a: Aktor): Promise<{ id: number; baru: number; /** null = mutasinya tersimpan, pencariannya gagal dan diulang jadwal tiap jam. */ terpasang: number | null; dikonfirmasi: boolean } | Tolak> {
    const k = await bacaBerkas(b, hariIni);
    if ("galat" in k) return k;
    const { akun } = k, sidik = createHash("sha256").update(k.sidik.join("\n")).digest("hex"), { urai } = k;
    const h = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`mutasi_berkas|${akun.akun}`}))`);
        const ada = await sudahAda(akun.akun, k.sidik, tx), baru = urai.baris.map((x, i) => ({ ...x, i })).filter((x) => !ada.has(k.sidik[x.i]));
        if (!baru.length) return tolak(409, "Semua mutasi di berkas ini sudah tersimpan sebelumnya.");
        const pada = new Date(), [r] = await tx.insert(mutasiBerkas).values({ akun: akun.akun, nama: k.nama, sidik, dari: k.dari, sampai: k.sampai, saldoAwal: urai.saldoAwal, saldoAkhir: urai.saldoAkhir, baris: urai.baris.length, baru: baru.length, olehId: a.id, olehNama: a.nama, pada }).returning({ id: mutasiBerkas.id });
        for (let i = 0; i < baru.length; i += 1000) await tx.insert(mutasiBank).values(baru.slice(i, i + 1000).map((x) => ({ berkasId: r.id, akun: akun.akun, tanggal: x.tanggal, ket: x.ket, nilai: x.nilai, saldo: x.saldo, urut: x.i, sidik: k.sidik[x.i] })));
        await jejak(tx, "berkas", String(r.id), "impor", a, { akun: akun.akun, nama: k.nama, dari: k.dari, sampai: k.sampai, baris: urai.baris.length, baru: baru.length, saldoAkhir: urai.saldoAkhir });
        // Saldo hanya dipakai bila semua barisnya menyambung, dan tidak menggantikan konfirmasi yang lebih baru.
        const pakai = b.konfirmasi === true && urai.saldoAkhir !== null && urai.putus === 0 && urai.dilewati === 0 && urai.mundur === 0 && !urai.duaArti && (!akun.konfirmasi || akun.konfirmasi.tanggal <= k.sampai);
        if (pakai) { const t = await tulisKonfirmasi(tx, { id: randomUUID(), akun: akun.akun, tanggal: k.sampai, saldo: urai.saldoAkhir!, danaKhusus: Math.min(akun.konfirmasi?.danaKhusus ?? 0, Math.max(urai.saldoAkhir!, 0)), sumber: "rekening_koran", catatan: "", berkasId: r.id }, a); if ("galat" in t) throw new Error(t.galat.error); }
        return { id: r.id, baru: baru.length, dikonfirmasi: pakai };
    });
    return "galat" in h ? h : { ...h, terpasang: await cocokkanOtomatis().catch((e) => { console.error("[kas] pasangan mutasi sesudah impor", sebabGalat(e)); return null; }) };
}
export async function batalBerkas(id: number, alasan: unknown, a: Aktor): Promise<object | Tolak> {
    const sebab = teks(alasan, 300);
    if (!sebab) return tolak(400, "Isi alasannya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [b] = await tx.select().from(mutasiBerkas).where(eq(mutasiBerkas.id, id));
        if (!b) return tolak(404, "Berkas ini tidak ditemukan.");
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`mutasi_berkas|${b.akun}`}))`);
        const { rows: [k] } = await tx.execute(sql`SELECT batal_pada IS NOT NULL AS batal, (SELECT nama FROM mutasi_berkas y WHERE y.akun = x.akun AND y.id > x.id AND y.batal_pada IS NULL AND y.dari <= x.sampai AND y.sampai >= x.dari ORDER BY y.id DESC LIMIT 1) AS sesudah FROM mutasi_berkas x WHERE id = ${id}`);
        if (k.batal) return tolak(409, "Berkas ini sudah dibatalkan.");
        // Mutasi yang sama tidak disimpan dua kali, jadi berkas sesudahnya bisa bergantung pada baris di sini.
        if (k.sesudah) return tolak(409, `Batalkan dulu berkas ${String(k.sesudah)}, karena tanggalnya bertumpuk dengan berkas ini.`);
        const pada = new Date(), milik = sql`${mutasiPasangan.mutasiId} IN (SELECT id FROM mutasi_bank WHERE berkas_id = ${id})`, lawan = sql`(${mutasiPasangan.jenis} = 'antarbank' AND ${mutasiPasangan.rujukan} IN (SELECT id::text FROM mutasi_bank WHERE berkas_id = ${id}))`;
        const lepas = await tx.update(mutasiPasangan).set({ batalNama: a.nama, batalPada: pada }).where(and(AKTIF, sql`(${milik} OR ${lawan})`)).returning({ id: mutasiPasangan.id });
        await tx.update(mutasiBank).set({ aktif: false }).where(eq(mutasiBank.berkasId, id));
        await tx.update(kasKonfirmasi).set({ batalNama: a.nama, batalPada: pada }).where(and(eq(kasKonfirmasi.berkasId, id), isNull(kasKonfirmasi.batalPada)));
        await tx.update(mutasiBerkas).set({ batalNama: a.nama, batalPada: pada, batalAlasan: sebab }).where(eq(mutasiBerkas.id, id));
        await jejak(tx, "berkas", String(id), "batal", a, { alasan: sebab, pasanganDilepas: lepas.length });
        return { dilepas: lepas.length };
    });
}
export type BarisBerkas = { id: number; akun: string; namaAkun: string; nama: string; dari: string; sampai: string; saldoAkhir: number | null; baris: number; baru: number; olehNama: string; pada: string; batalNama: string | null; batalAlasan: string };
export const daftarBerkas = () => baris<BarisBerkas>(sql`SELECT b.id::float8 AS id, b.akun, coalesce(s.nama, b.akun) AS "namaAkun", b.nama, b.dari::text AS dari, b.sampai::text AS sampai, b.saldo_akhir::float8 AS "saldoAkhir", b.baris, b.baru, b.oleh_nama AS "olehNama", to_char(b.pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS pada, b.batal_nama AS "batalNama", b.batal_alasan AS "batalAlasan"
    FROM mutasi_berkas b LEFT JOIN (SELECT DISTINCT ON (akun) akun, nama FROM kas_saldo ORDER BY akun, tanggal DESC) s ON s.akun = b.akun ORDER BY b.id DESC LIMIT 100`);

// ---------------------------------------------------------------- dokumen yang bisa dipasangkan
type CalonIni = Calon & { judul: string };
/** Dokumen yang sisanya belum terpasang. Rekeningnya hanya dipakai bila itu rekening bank: giro dicatat di akun penampungan, dan cairnya di rekening mana pun. */
async function muatCalon(dari: string, sampai: string, x: Pick<Tx, "execute"> = db): Promise<CalonIni[]> {
    const setelan = await muatSetelan(), bank = new Set((await muatAkun(sampai, setelan)).filter((a) => a.jenis === "bank").map((a) => a.akun));
    const r = await baris<{ jenis: Calon["jenis"]; rujukan: string; masuk: boolean; akun: string; tanggal: string; nilai: number; nama: string; pihak: string; nomor: string[]; judul: string }>(sql`
        WITH pakai AS MATERIALIZED (SELECT jenis, rujukan, sum(nilai) AS v FROM mutasi_pasangan WHERE batal_pada IS NULL AND jenis IN ('pelunasan', 'pembayaran', 'setoran') GROUP BY 1, 2),
            p AS MATERIALIZED (SELECT * FROM kasir_pelunasan WHERE metode NOT IN ('OTHERS', 'CASH_OTHER') AND coalesce(cheque_date, tanggal) BETWEEN ${dari}::date AND ${sampai}::date),
            f AS MATERIALIZED (SELECT x.database_id, x.pelunasan_id, max(s.customer_name) AS nama, min(regexp_replace(s.customer_no, '-[^-]+$', '')) AS pihak, array_remove(array_agg(x.nomor_faktur), NULL) AS nomor FROM p JOIN kasir_pelunasan_faktur x USING (database_id, pelunasan_id) LEFT JOIN sales_invoice s ON s.id = x.faktur_id GROUP BY 1, 2),
            a AS MATERIALIZED (SELECT bayar_nomor, array_agg(DISTINCT sppd) FILTER (WHERE sppd <> '') || array_agg(DISTINCT nomor) AS nomor FROM kas_ajuan WHERE bayar_nomor <> '' GROUP BY 1),
            st AS (SELECT tanggal, sum(tunai) AS v FROM (SELECT DISTINCT ON (tanggal, salesman_kode) tanggal, tunai FROM kasir_setoran WHERE tanggal BETWEEN ${dari}::date AND ${sampai}::date ORDER BY tanggal, salesman_kode, revisi DESC) z GROUP BY 1),
            d AS (SELECT 'pelunasan' AS jenis, p.pelunasan_id::text AS rujukan, true AS masuk, split_part(p.nomor, '.', 1) AS akun, coalesce(p.cheque_date, p.tanggal) AS tanggal, p.cheque_amount AS nilai, coalesce(f.nama, '') AS nama, coalesce(f.pihak, p.pelunasan_id::text) AS pihak, array_remove(p.cheque_no || p.nomor || f.nomor, NULL) AS nomor, p.nomor AS judul FROM p LEFT JOIN f USING (database_id, pelunasan_id)
                UNION ALL SELECT 'pembayaran', b.id::text, false, b.akun, b.tanggal, b.nilai, b.pemasok, b.pemasok, array_remove(b.nomor || a.nomor, NULL), b.nomor FROM ${BAYAR} b LEFT JOIN a ON a.bayar_nomor = b.nomor WHERE b.tanggal BETWEEN ${dari}::date AND ${sampai}::date
                UNION ALL SELECT 'setoran', tanggal::text, true, '', tanggal, v, 'Setoran tunai Kasir', 'setoran', ARRAY[]::text[], tanggal::text FROM st)
        SELECT d.jenis, d.rujukan, d.masuk, d.akun, d.tanggal::text AS tanggal, (d.nilai - coalesce(k.v, 0))::float8 AS nilai, d.nama, d.pihak, d.nomor, d.judul FROM d LEFT JOIN pakai k ON k.jenis = d.jenis AND k.rujukan = d.rujukan WHERE d.nilai - coalesce(k.v, 0) > 0.5 ORDER BY d.tanggal, d.jenis, d.rujukan`, x);
    return r.map((c) => ({ ...c, akun: bank.has(c.akun) ? c.akun : null }));
}
/** Terlama lebih dulu; bila lebih dari batasnya, yang terbaru yang dipertahankan. */
const muatBebas = (x: Pick<Tx, "execute"> = db) => baris<Mutasi>(sql`SELECT * FROM (SELECT id::float8 AS id, akun, tanggal::text AS tanggal, ket, nilai::float8 AS nilai FROM mutasi_bank m WHERE aktif AND NOT EXISTS (SELECT 1 FROM mutasi_pasangan p WHERE p.mutasi_id = m.id AND p.batal_pada IS NULL) ORDER BY m.tanggal DESC, m.id DESC LIMIT ${MAKS_BARIS}) t ORDER BY tanggal, id`, x);
const sekitar = (m: readonly { tanggal: string }[]): [string, string] => [tambahHari(m.reduce((t, x) => (x.tanggal < t ? x.tanggal : t), "9999-12-31"), -HARI_CALON), tambahHari(m.reduce((t, x) => (x.tanggal > t ? x.tanggal : t), "0000-01-01"), HARI_CALON)];

/** Memasang yang buktinya cukup. Yang pernah dilepas petugas tidak dipasang lagi ke dokumen yang sama. */
export async function cocokkanOtomatis(): Promise<number> {
    return db.transaction(async (tx) => {
        await kunci(tx);
        const m = await muatBebas(tx);
        if (!m.length) return 0;
        const pernah = new Set((await baris<{ k: string }>(sql`SELECT DISTINCT mutasi_id || '|' || jenis || '|' || rujukan AS k FROM mutasi_pasangan WHERE batal_pada IS NOT NULL AND mutasi_id IN (SELECT id FROM mutasi_bank WHERE aktif)`, tx)).map((r) => r.k));
        const pada = new Date(), yakin = cocokkan(m, await muatCalon(...sekitar(m), tx)).filter((h) => h.yakin && !h.pasang.some((p) => pernah.has(`${h.mutasiId}|${p.jenis}|${p.rujukan}`)));
        const isi = yakin.flatMap((h) => h.pasang.map((p) => ({ ...p, mutasiId: h.mutasiId, cara: "otomatis", bukti: h.bukti, olehNama: OTOMATIS, pada })));
        for (let i = 0; i < isi.length; i += 1000) await tx.insert(mutasiPasangan).values(isi.slice(i, i + 1000));
        return yakin.length;
    });
}

// ---------------------------------------------------------------- daftar dan keputusan
export type PasanganIni = { jenis: JenisPasangan; rujukan: string; nilai: number; judul: string; cara: "otomatis" | "petugas"; bukti: string; olehNama: string };
export type BarisMutasiIni = { id: number; akun: string; namaAkun: string; tanggal: string; ket: string; nilai: number; pasangan: PasanganIni[]; usulan: { pasang: { jenis: JenisPasangan; rujukan: string; nilai: number; judul: string }[]; bukti: string } | null };
const TAMPIL = 300;
export async function daftarMutasi(q: { keadaan: string; akun: string }): Promise<{ rows: BarisMutasiIni[]; hitung: Record<KeadaanMutasi, number> }> {
    const nama = new Map((await baris<{ akun: string; nama: string }>(sql`SELECT DISTINCT ON (akun) akun, nama FROM kas_saldo ORDER BY akun, tanggal DESC`)).map((r) => [r.akun, r.nama])), dari = q.akun ? sql`AND m.akun = ${q.akun}` : sql``;
    const semua = await muatBebas(), bebas = semua.filter((m) => !q.akun || m.akun === q.akun), calon = semua.length ? await muatCalon(...sekitar(semua)) : [], judul = new Map(calon.map((c) => [`${c.jenis}|${c.rujukan}`, `${c.judul}${c.nama ? `, ${c.nama}` : ""}`])), usul = new Map(cocokkan(semua, calon).map((h) => [h.mutasiId, h]));
    const [{ n }] = await baris<{ n: number }>(sql`SELECT count(*)::int AS n FROM mutasi_bank m WHERE m.aktif ${dari} AND EXISTS (SELECT 1 FROM mutasi_pasangan p WHERE p.mutasi_id = m.id AND p.batal_pada IS NULL)`), ada = bebas.filter((m) => usul.has(m.id)), hitung = { asing: bebas.length - ada.length, usulan: ada.length, pasang: n };
    const susun = (m: Mutasi): BarisMutasiIni => { const h = usul.get(m.id); return { ...m, namaAkun: nama.get(m.akun) ?? m.akun, pasangan: [], usulan: h ? { bukti: h.bukti, pasang: h.pasang.map((p) => ({ ...p, judul: judul.get(`${p.jenis}|${p.rujukan}`) ?? JENIS_PASANGAN[p.jenis] })) } : null }; };
    if (q.keadaan !== "pasang") return { hitung, rows: (q.keadaan === "usulan" ? ada : bebas.filter((m) => !usul.has(m.id))).reverse().slice(0, TAMPIL).map(susun) };
    const m = await baris<Mutasi>(sql`SELECT id::float8 AS id, akun, tanggal::text AS tanggal, ket, nilai::float8 AS nilai FROM mutasi_bank m WHERE m.aktif ${dari} AND EXISTS (SELECT 1 FROM mutasi_pasangan p WHERE p.mutasi_id = m.id AND p.batal_pada IS NULL) ORDER BY m.tanggal DESC, m.id DESC LIMIT ${TAMPIL}`);
    const p = m.length ? await baris<PasanganIni & { mutasiId: number }>(sql`SELECT p.mutasi_id::float8 AS "mutasiId", p.jenis, p.rujukan, p.nilai::float8 AS nilai, p.cara, p.bukti, p.oleh_nama AS "olehNama", coalesce(CASE p.jenis WHEN 'pelunasan' THEN (SELECT k.nomor FROM kasir_pelunasan k WHERE k.pelunasan_id::text = p.rujukan LIMIT 1) WHEN 'pembayaran' THEN (SELECT b.nomor || ', ' || b.pemasok FROM kas_bayar b WHERE b.id::text = p.rujukan)
        WHEN 'antarbank' THEN (SELECT x.tanggal::text || ' ' || x.akun FROM mutasi_bank x WHERE x.id::text = p.rujukan) ELSE p.rujukan END, p.rujukan) AS judul FROM mutasi_pasangan p WHERE p.batal_pada IS NULL AND p.mutasi_id IN (${sql.join(m.map((x) => sql`${x.id}`), sql`, `)}) ORDER BY p.id`) : [];
    return { hitung, rows: m.map((x) => ({ ...susun(x), pasangan: p.filter((y) => y.mutasiId === x.id) })) };
}
export type CalonLihat = { jenis: JenisPasangan; rujukan: string; judul: string; nama: string; tanggal: string; nilai: number };
/** Dokumen untuk dipilih petugas: yang nilainya paling dekat lebih dulu; dengan kata cari, hanya yang nomor atau namanya memuat kata itu. */
export async function cariCalon(id: number, cari: string): Promise<{ rows: CalonLihat[] } | Tolak> {
    const [m] = await baris<Mutasi>(sql`SELECT id::float8 AS id, akun, tanggal::text AS tanggal, ket, nilai::float8 AS nilai FROM mutasi_bank WHERE id = ${id} AND aktif`), q = teks(cari, 60).toUpperCase();
    if (!m) return tolak(404, "Mutasi ini tidak ditemukan.");
    const n = Math.abs(m.nilai), dok = (await muatCalon(...sekitar([m]))).filter((c) => c.masuk === m.nilai > 0 && (!q || c.nama.toUpperCase().includes(q) || c.nomor.some((x) => x.toUpperCase().includes(q))));
    const lawan = (await muatBebas()).filter((x) => x.akun !== m.akun && Math.abs(x.nilai + m.nilai) < 0.5 && (!q || x.ket.toUpperCase().includes(q))).map((x): CalonLihat => ({ jenis: "antarbank", rujukan: String(x.id), judul: "Transfer antar rekening sendiri", nama: x.ket, tanggal: x.tanggal, nilai: n }));
    return { rows: [...lawan, ...dok.map((c): CalonLihat => ({ jenis: c.jenis, rujukan: c.rujukan, judul: c.judul, nama: c.nama, tanggal: c.tanggal, nilai: c.nilai }))].sort((a, b) => Math.abs(a.nilai - n) - Math.abs(b.nilai - n)).slice(0, 40) };
}
export async function pasangkan(b: Record<string, unknown>, a: Aktor): Promise<object | Tolak> {
    const id = Number(b.mutasiId), catatan = teks(b.catatan, 300), isi = Array.isArray(b.pasang) ? b.pasang as Record<string, unknown>[] : [];
    const pasang = isi.map((p) => ({ jenis: teks(p?.jenis, 20) as JenisPasangan, rujukan: teks(p?.rujukan, 60), nilai: uangSah(p?.nilai, 0.01) }));
    if (!Number.isSafeInteger(id) || !pasang.length || pasang.length > 200 || pasang.some((p) => !Object.hasOwn(JENIS_PASANGAN, p.jenis) || p.nilai === null || (!["bank", "lain"].includes(p.jenis) && !p.rujukan)) || new Set(pasang.map((p) => `${p.jenis}|${p.rujukan}`)).size !== pasang.length) return tolak(400, "Pasangannya tidak dikenal. Muat ulang layar.");
    if (pasang.some((p) => p.jenis === "lain") && !catatan) return tolak(400, "Isi catatannya untuk pasangan lainnya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const bebas = await muatBebas(tx), m = bebas.find((x) => x.id === id);
        if (!m) return tolak(409, "Mutasi ini sudah dipasangkan atau dibatalkan. Muat ulang layar.");
        const n = Math.abs(m.nilai), total = pasang.reduce((t, p) => t + p.nilai!, 0);
        if (Math.abs(total - n) > 0.5) return tolak(400, "Jumlah pasangannya harus sama dengan nilai mutasinya. Selisih biaya bank bisa ditambahkan sebagai biaya bank.");
        const dok = new Map((await muatCalon(...sekitar([m]), tx)).map((c) => [`${c.jenis}|${c.rujukan}`, c])), pada = new Date(), umum = { cara: "petugas", bukti: catatan || "Dipilih petugas", olehNama: a.nama, pada };
        for (const p of pasang) {
            if (p.jenis === "bank" || p.jenis === "lain") continue;
            if (p.jenis === "antarbank") { const l = bebas.find((x) => String(x.id) === p.rujukan); if (pasang.length > 1 || !l || l.akun === m.akun || Math.abs(l.nilai + m.nilai) > 0.5) return tolak(409, "Mutasi lawannya tidak cocok atau sudah dipasangkan."); continue; }
            const c = dok.get(`${p.jenis}|${p.rujukan}`);
            if (!c || c.masuk !== m.nilai > 0) return tolak(409, "Salah satu dokumennya sudah dipasangkan ke mutasi lain, atau arahnya berbeda. Muat ulang layar.");
            if (p.nilai! > c.nilai + 0.5) return tolak(409, `Sisa ${c.judul} lebih kecil daripada yang dipasangkan.`);
        }
        await tx.insert(mutasiPasangan).values(pasang.flatMap((p) => [{ ...umum, mutasiId: id, jenis: p.jenis, rujukan: p.rujukan, nilai: p.nilai! }, ...(p.jenis === "antarbank" ? [{ ...umum, mutasiId: Number(p.rujukan), jenis: p.jenis, rujukan: String(id), nilai: p.nilai! }] : [])]));
        await jejak(tx, "mutasi", String(id), "pasang", a, { pasang, catatan });
        return {};
    });
}
export async function lepaskan(id: number, a: Aktor): Promise<object | Tolak> {
    return db.transaction(async (tx) => {
        await kunci(tx);
        const r = await tx.update(mutasiPasangan).set({ batalNama: a.nama, batalPada: new Date() }).where(and(AKTIF, sql`(${mutasiPasangan.mutasiId} = ${id} OR (${mutasiPasangan.jenis} = 'antarbank' AND ${mutasiPasangan.rujukan} = ${String(id)}))`)).returning({ jenis: mutasiPasangan.jenis, rujukan: mutasiPasangan.rujukan, nilai: mutasiPasangan.nilai });
        if (!r.length) return tolak(409, "Mutasi ini tidak sedang dipasangkan. Muat ulang layar.");
        await jejak(tx, "mutasi", String(id), "lepas", a, { dilepas: r });
        return {};
    });
}
