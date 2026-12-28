/* Pengiriman, bukti terima, dan SRB (0068) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): skema sekali-pakai, data rekaan. Tanpa env dilewati. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import type { Aktor } from "./db.ts";
import type { IsianHasil } from "./aturan.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const TABEL = ["user", "access_group", "group_permission", "user_group", "customer", "branch", "item", "sales_invoice", "sales_return", "omzet_barang_hari", "toko_koordinat", "kalender_kerja", "kontrol_audit_log", "retur_kunjungan", "barang_ganti_nama", "barang_kemasan"];
const skema = `uji_kirim_${randomUUID().slice(0, 8)}`, HARI = "2026-12-24", JAM = new Date("2026-12-24T09:00:00+08:00");
let admin: Pool, pool: Pool, kp: typeof import("./db.ts"), rt: typeof import("../retur/db.ts");
const q = async (t: string, v?: unknown[]) => (await pool.query(t, v)).rows;
const kode = (h: object) => (h as { galat?: { kode: string } }).galat?.kode;
const aktor = (id: string, ...izin: string[]): Aktor => ({ id, nama: `NAMA ${id}`, izin: new Set(izin) });
const ATUR = aktor("u-atur", "pengiriman.atur"), DRV = aktor("u-drv", "pengiriman.driver"), DRV2 = aktor("u-drv2", "pengiriman.driver"), GDG = aktor("u-gdg", "pengiriman.gudang"), KSR = aktor("u-ksr", "kasir.catat"), INC = aktor("u-inc", "pelunasan.kirim");
const hasil = (x: Partial<IsianHasil> & { notaId: number }): IsianHasil => ({ kiriman: randomUUID(), hasil: "diterima", alasan: null, catatan: null, penerima: "Ibu Contoh", barang: [], nota: "dibawa", notaCatatan: null, cod: null, tiba: null, pada: null, lat: null, lng: null, ...x });
const rinci = async (id: number) => { const r = await kp.rincianPerjalanan(id); assert.ok(!("galat" in r)); return r; };
const FAKTUR = (id: number, cust: string, baris: [string, string, number, number?][] | null, tgl = "23/12/2026") => q(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, customer_name, cabang_faktur, total_amount, jumlah_item, raw_data) VALUES ($1, $2, $3, $4, $5, 'DIVISI A', 100000, $6, to_jsonb($7::text))`,
    [id, `INV/2612/AB${id}`, tgl, cust, `TOKO ${cust} {${cust}}`, baris?.length ?? null, JSON.stringify({ paymentTerm: { name: "C.O.D" }, ...(baris ? { detailItem: baris.map(([no, nama, jml, ret]) => ({ item: { no, name: nama }, detailName: nama, itemUnit: { name: "PCS" }, quantity: jml, returnQuantity: ret ?? 0 })) } : {}) })]);
async function perjalanan(faktur: number[]) {
    const [k] = await q("SELECT id::int FROM kirim_kendaraan LIMIT 1"), p = await kp.simpanPerjalanan({ tanggal: HARI, kendaraanId: k.id, driverId: "u-drv", kernet: "" }, ATUR, HARI);
    assert.ok("id" in p);
    if (faktur.length) assert.equal(kode(await kp.tambahNota(p.id, faktur, ATUR)), undefined);
    return p.id;
}

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) {
        await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
        const w = await admin.query(`SELECT column_name k FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND is_nullable = 'NO' AND column_default IS NULL`, [skema, t]);
        for (const { k } of w.rows) await admin.query(`ALTER TABLE ${skema}."${t}" ALTER COLUMN "${k}" DROP NOT NULL`).catch(() => {});
    }
    const u = new URL(PG_URL); u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 4 });
    const { migrations } = await import(new URL("../../scripts/migrate-pg.mjs", import.meta.url).href) as { migrations: { nama: string; sql: string; sudahAda: string }[] }, m = migrations.find((x) => x.nama === "pengiriman dan SRB")!;
    assert.equal((await pool.query(m.sudahAda)).rowCount, 0, "belum ada");
    for (let i = 0; i < 2; i++) await pool.query(m.sql); // idempoten
    await pool.query(await readFile(new URL("../../db/migrations/0068_pengiriman_srb.sql", import.meta.url), "utf8")); // berkas = entri
    assert.equal((await pool.query(m.sudahAda)).rowCount, 1, "sudah ada");
    await pool.query(migrations.find((x) => x.nama === "urusan umum")!.sql); // kesiapan kendaraan dibaca saat menyusun dan berangkat
    await q(`ALTER TABLE retur_kunjungan ADD COLUMN IF NOT EXISTS hitung jsonb`); // 0078
    await q(`INSERT INTO "user" (id, name, email, "emailVerified") SELECT 'u-' || x, 'NAMA u-' || x, x || '@contoh.test', true FROM unnest(ARRAY['atur', 'drv', 'drv2', 'gdg']) x`);
    await q(`INSERT INTO access_group (id, name) VALUES ('g-drv', 'DRIVER')`);
    await q(`INSERT INTO group_permission (group_id, permission_key) VALUES ('g-drv', 'pengiriman.driver')`);
    await q(`INSERT INTO user_group (user_id, group_id, assigned_at) VALUES ('u-drv', 'g-drv', now()), ('u-drv2', 'g-drv', now())`);
    await q(`INSERT INTO branch (id, name, suspended) VALUES (1, 'DIVISI A', false), (2, 'DIVISI B', false)`);
    await q(`INSERT INTO customer (id, "customerNo", name, branch_id, branch_name, area, alamat, suspended) VALUES (1, 'C-AA01-AB', 'TOKO SATU', 1, 'DIVISI A', NULL, 'Jalan Contoh 1', false), (2, 'C-AA01-HZ', 'TOKO SATU', 2, 'DIVISI B', 'UTARA', '', false), (3, 'C-AA02-AB', 'TOKO DUA', 1, 'DIVISI A', 'SELATAN', '', false)`);
    await q(`INSERT INTO item (id, no, name, unit1_name) VALUES (1, 'A01', 'SABUN CONTOH', 'PCS'), (2, 'A02', 'KECAP CONTOH', 'PCS')`);
    await FAKTUR(1, "C-AA01-AB", [["A01", "SABUN CONTOH", 10], ["A02", "KECAP CONTOH", 5]]);
    await FAKTUR(2, "C-AA02-AB", [["A01", "SABUN CONTOH", 4]]);
    await FAKTUR(3, "C-AA02-AB", null);
    await FAKTUR(4, "C-AA02-AB", [["A01", "SABUN CONTOH", 2]]);
    await FAKTUR(5, "C-AA01-HZ", [["A01", "SABUN CONTOH", 20, 6]], "01/12/2026");
    process.env.DATABASE_URL = u.toString();
    kp = await import("./db.ts"); rt = await import("../retur/db.ts");
    assert.ok("id" in await kp.simpanKendaraan({ plat: "zz 1 aa", jenis: "Mobil boks", kapasitasKg: 1000, driverId: "u-drv" }, ATUR));
});
after(async () => {
    if (!PG_URL) return;
    await (await import("../db.ts")).pool?.end?.();
    await pool?.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end();
});

test("menyusun: plat kembar, driver tanpa izin, faktur ganda, area dari kode divisi lain, batas H+2", { skip: pgSkip }, async () => {
    assert.equal(kode(await kp.simpanKendaraan({ plat: "ZZ1AA", jenis: "Mobil" }, ATUR)), "PLAT_SUDAH_ADA");
    const [k] = await q("SELECT id::int FROM kirim_kendaraan");
    assert.equal(kode(await kp.simpanPerjalanan({ tanggal: HARI, kendaraanId: k.id, driverId: "u-gdg" }, ATUR, HARI)), "DRIVER_TIDAK_SAH");
    assert.equal(kode(await kp.simpanPerjalanan({ tanggal: "2026-12-23", kendaraanId: k.id, driverId: "u-drv" }, ATUR, HARI)), "INPUT_SALAH", "tanggal lampau");
    const daftar = await kp.daftarFaktur("2026-12-23");
    assert.deepEqual(daftar.map((f) => [f.nomor, f.area, f.barang, f.keadaan]), [["INV/2612/AB2", "SELATAN", 1, "bebas"], ["INV/2612/AB3", "SELATAN", null, "bebas"], ["INV/2612/AB4", "SELATAN", 1, "bebas"], ["INV/2612/AB1", "UTARA", 2, "bebas"]]);
    const a = await perjalanan([1, 2]), b = await perjalanan([]);
    assert.equal(kode(await kp.tambahNota(b, [2, 4], ATUR)), "FAKTUR_TERPAKAI");
    assert.equal(kode(await kp.tambahNota(b, [99], ATUR)), "FAKTUR_TIDAK_ADA");
    const r = await rinci(a);
    assert.deepEqual(r.nota.map((n) => [n.nomor, n.batas, n.termin, n.barang.length]), [["INV/2612/AB2", "2026-12-26", "C.O.D", 1], ["INV/2612/AB1", "2026-12-26", "C.O.D", 2]].map((x) => [x[0], r.nota[0].batas, x[2], x[3]]));
    assert.ok(r.nota[0].batas > "2026-12-23");
    assert.equal(kode(await kp.batalkan(a, "Kendaraan rusak", ATUR)), undefined);
    assert.equal(kode(await kp.tambahNota(b, [1, 2], ATUR)), undefined, "faktur perjalanan yang dibatalkan bebas lagi");
    assert.deepEqual(await kp.lepasNota(b, (await rinci(b)).nota.map((n) => n.id), ATUR), { dilepas: 2 });
    assert.equal(kode(await kp.berangkat(b, ATUR, JAM)), "KOSONG");
    assert.equal(kode(await kp.batalkan(b, "Tidak jadi jalan", ATUR)), undefined);
});

test("jalan: hanya driver perjalanannya, kiriman ulang aman, dua ponsel tidak saling menimpa, COD hanya bila diizinkan", { skip: pgSkip }, async () => {
    const id = await perjalanan([1, 2, 3]), n = Object.fromEntries((await rinci(id)).nota.map((x) => [x.nomor.slice(-1), x.id]));
    assert.equal(kode(await kp.catatHasil(hasil({ notaId: n[1] }), "f.jpg", DRV, JAM)), "BELUM_BERANGKAT");
    assert.equal(kode(await kp.aturCod(n[1], true, ATUR)), undefined);
    assert.equal(kode(await kp.berangkat(id, DRV2, JAM)), "TIDAK_ADA", "bukan perjalanannya");
    await q("DELETE FROM sales_invoice WHERE id = 2");
    assert.equal(kode(await kp.berangkat(id, DRV, JAM)), "FAKTUR_TIDAK_ADA");
    await FAKTUR(2, "C-AA02-AB", [["A01", "SABUN CONTOH", 6]]);
    assert.equal(kode(await kp.berangkat(id, DRV, JAM)), undefined);
    assert.equal((await rinci(id)).nota.find((x) => x.id === n[2])!.barang[0].dikirim, 6, "muatan mengikuti faktur terbaru saat berangkat");
    assert.equal(kode(await kp.tambahNota(id, [4], ATUR)), "SUDAH_BERANGKAT");
    assert.equal(kode(await kp.catatHasil(hasil({ notaId: n[1] }), "f.jpg", DRV2, JAM)), "TIDAK_ADA");
    assert.equal(kode(await kp.catatHasil(hasil({ notaId: n[1] }), "f.jpg", DRV, JAM)), "COD_KOSONG");
    assert.equal(kode(await kp.catatHasil(hasil({ notaId: n[2], cod: { nominal: 5, metode: "tunai" } }), "f.jpg", DRV, JAM)), "COD_TIDAK_DIIZINKAN");
    const sebagian = (barang: IsianHasil["barang"]) => hasil({ notaId: n[1], hasil: "sebagian", barang, cod: { nominal: 70000, metode: "tunai" }, pada: "2026-12-24T10:00:00+08:00" }), nanti = new Date("2026-12-24T11:00:00+08:00");
    assert.equal(kode(await kp.catatHasil(sebagian([{ baris: 1, diterima: 11, alasan: null }]), "f.jpg", DRV, nanti)), "JUMLAH_LEBIH");
    assert.equal((await rinci(id)).nota.find((x) => x.id === n[1])!.hasil, "menunggu", "yang ditolak tidak tersimpan sebagian");
    assert.equal(kode(await kp.catatHasil(sebagian([{ baris: 1, diterima: 7, alasan: null }]), "f.jpg", DRV, nanti)), "ALASAN_KOSONG");
    const sah = sebagian([{ baris: 1, diterima: 7, alasan: "rusak" }]), dua = await Promise.all([kp.catatHasil(sah, "f.jpg", DRV, nanti), kp.catatHasil(sah, "f.jpg", DRV, nanti)]);
    assert.deepEqual(dua.map((x) => ("ulang" in x ? x.ulang : kode(x))).sort(), [false, true]);
    assert.equal(kode(await kp.catatHasil(hasil({ notaId: n[1], cod: { nominal: 1, metode: "tunai" } }), "f.jpg", ATUR, nanti)), "SUDAH_ADA_HASIL");
    const x = (await rinci(id)).nota.find((y) => y.id === n[1])!;
    assert.deepEqual([x.barang.map((b) => b.diterima), x.kejadianPada, x.masukPada], [[7, 5], "2026-12-24T02:00:00.000Z", "2026-12-24T03:00:00.000Z"], "jam kejadian dan jam diterima server terpisah");
    // Faktur 3 dicatat sebelum rinciannya terbaca; rinciannya menyusul dari Accurate.
    assert.equal(kode(await kp.catatHasil(hasil({ notaId: n[3], hasil: "gagal", alasan: "toko_tutup", penerima: null }), "f.jpg", DRV, nanti)), undefined);
    await q(`UPDATE sales_invoice SET jumlah_item = 1, raw_data = to_jsonb($1::text) WHERE id = 3`, [JSON.stringify({ detailItem: [{ item: { no: "A02", name: "KECAP CONTOH" }, itemUnit: { name: "PCS" }, quantity: 3 }] })]);
    assert.deepEqual((await rinci(id)).nota.find((y) => y.id === n[3])!.barang.map((b) => [b.nama, b.dikirim, b.diterima]), [["KECAP CONTOH", 3, 0]]);
    assert.equal(kode(await kp.catatHasil(hasil({ notaId: n[2] }), "f.jpg", DRV, nanti)), undefined);
    assert.deepEqual([await kp.hitungTugas(ATUR, HARI), await kp.hitungTugas(DRV, HARI)], [{ jumlah: 2, jalan: 0 }, { jumlah: 0, jalan: 0 }], "sebagian dan gagal menunggu diurus");

    // rekonsiliasi
    assert.equal(kode(await kp.tutup(id, null, ATUR, nanti)), "BELUM_KEMBALI");
    assert.equal(kode(await kp.kembali(id, DRV, nanti)), undefined);
    assert.equal(kode(await kp.tutup(id, null, ATUR, nanti)), "BELUM_BERES");
    assert.deepEqual((await rinci(id)).halangan.map((h) => [h.kunci, h.jumlah]).sort(), [["cod", 1], ["hitung", 2], ["nota", 3]]);
    assert.equal(kode(await kp.terimaGudang(id, { barang: [], nota: [{ id: n[1], status: "kembali", catatan: "" }] }, { ...DRV, izin: new Set(["pengiriman.gudang"]) }, nanti)), "PENERIMA_SAMA");
    assert.equal(kode(await kp.terimaGudang(id, { barang: [{ notaId: n[1], baris: 2, fisik: 1 }], nota: [] }, GDG, nanti)), "MUATAN_BERUBAH", "barang yang diterima penuh tidak dihitung");
    assert.equal(kode(await kp.terimaGudang(id, { barang: [{ notaId: n[1], baris: 1, fisik: 2 }], nota: [{ id: n[2], status: "hilang", catatan: "" }] }, GDG, nanti)), "CATATAN_KOSONG");
    assert.equal((await rinci(id)).nota.find((y) => y.id === n[1])!.barang[0].fisik, null, "satu baris salah = tidak ada yang tersimpan");
    assert.equal(kode(await kp.terimaGudang(id, { barang: [{ notaId: n[1], baris: 1, fisik: 2 }, { notaId: n[3], baris: 1, fisik: 3 }], nota: [n[1], n[2], n[3]].map((i) => ({ id: i, status: "kembali" as const, catatan: "" })) }, GDG, nanti)), undefined);
    assert.equal(kode(await kp.terimaKasir([n[1]], DRV, nanti)), "PENERIMA_SAMA");
    assert.deepEqual(await kp.terimaKasir([n[1]], KSR, nanti), { diterima: 1 });
    assert.equal(kode(await kp.terimaKasir([n[1]], KSR, nanti)), "SUDAH_BERUBAH");
    assert.equal(kode(await kp.batalHasil(n[1], "Salah pilih hasil", ATUR)), "SUDAH_DITERIMA");
    assert.deepEqual((await rinci(id)).halangan.map((h) => h.kunci), ["selisih"], "seharusnya 3, dihitung 2");
    assert.equal(kode(await kp.tutup(id, { penanggungJawab: "Bapak Contoh", alasan: "pendek" }, ATUR, nanti)), "INPUT_SALAH");
    assert.equal(kode(await kp.tutup(id, { penanggungJawab: "Bapak Contoh", alasan: "Satu barang masih dicari di kendaraan" }, ATUR, nanti)), undefined);
    assert.equal((await rinci(id)).pengecualian?.halangan[0].kunci, "selisih");
    assert.equal(kode(await kp.terimaIncaso([n[1]], GDG, nanti)), "PENERIMA_SAMA");
    assert.deepEqual((await kp.notaDanUang()).map((x) => [x.nomor, x.untuk]).sort(), [["INV/2612/AB1", "incaso"], ["INV/2612/AB2", "incaso"]], "nota gagal kirim tidak ke Incaso");
    assert.deepEqual(await kp.terimaIncaso([n[1], n[2]], INC, nanti), { diterima: 2 });

    // gagal kirim: dijadwalkan ulang sebagai baris baru; yang lama hilang dari tindak lanjut
    assert.deepEqual((await kp.daftarFaktur(null)).map((f) => [f.nomor, f.keadaan]), [["INV/2612/AB3", "ulang"]]);
    const ulang = await perjalanan([3]);
    assert.deepEqual((await kp.tindakLanjut()).map((t) => [t.nomor, t.barang.map((b) => [b.dikirim, b.diterima, b.alasan])]), [["INV/2612/AB1", [[10, 7, "rusak"]]]]);
    assert.equal(kode(await kp.lepasNota(ulang, (await rinci(ulang)).nota.map((x) => x.id), ATUR)), undefined);
    assert.equal((await kp.tindakLanjut()).length, 2, "batal dijadwalkan: kembali menunggu diurus");
    assert.equal(kode(await kp.selesaiTindak(n[1], "Kekurangan sudah diretur di Accurate", ATUR)), undefined);
    assert.equal((await kp.tindakLanjut()).length, 1);
    assert.deepEqual((await kp.kirimToko("C-AA01-AB", HARI)).map((x) => [x.nomor, x.hasil, x.barang.length]), [["INV/2612/AB1", "sebagian", 1]]);
    await kp.batalkan(ulang, "Perjalanan uji selesai", ATUR);
});

test("SRB: terbit satu toko, menempel ke perjalanan, diambil tidak lebih dari izin, diperiksa orang lain, dicatat ke retur yang benar", { skip: pgSkip }, async () => {
    const minta = (id: string, cust: string, jumlah: number, setuju: number | null) => q(`INSERT INTO retur_kunjungan (id, sales_code, cust_code, cust_name, principle, tanggal, kode_barang, nama_barang, satuan, jumlah, kondisi, foto_url, status, jumlah_disetujui, diputus_oleh, dibuat_oleh)
        VALUES ($1, 'S01', $2, 'TOKO SATU {C-AA01}', 'DIVISI A', '2026-12-23', 'A01', 'SABUN CONTOH', 'PCS', $3, 'salah_order', '/x.jpg', CASE WHEN $4::numeric IS NULL THEN 'diajukan' WHEN $4::numeric = $3::numeric THEN 'disetujui' ELSE 'sebagian' END, $4, CASE WHEN $4::numeric IS NULL THEN NULL ELSE 'u-atur' END, 'u-sales')`, [id, cust, jumlah, setuju]);
    await minta("retur-aaaa1", "C-AA01", 8, 8); await minta("retur-aaaa2", "C-AA01", 5, 4); await minta("retur-bbbb1", "C-AA02", 2, 2); await minta("retur-aaaa3", "C-AA01", 1, null);
    assert.equal(kode(await rt.terbitSrb(["retur-aaaa1", "retur-aaaa3"], null, ATUR, HARI)), "SUDAH_BERUBAH", "yang belum diputus tidak ikut");
    assert.equal(kode(await rt.terbitSrb(["retur-aaaa1", "retur-bbbb1"], null, ATUR, HARI)), "BEDA_TOKO");
    const s = await rt.terbitSrb(["retur-aaaa1", "retur-aaaa2"], null, ATUR, HARI);
    assert.ok("id" in s);
    assert.equal(s.nomor, "SRB/2612/00001");
    assert.equal(kode(await rt.terbitSrb(["retur-aaaa1"], null, ATUR, HARI)), "SUDAH_BERUBAH", "satu permintaan satu SRB");
    // cermin retur Accurate hanya kepala dokumen: daftarnya tetap tampil, terkunci per divisi, dan yang lewat setahun tidak ikut
    await q(`INSERT INTO sales_return (id, number, trans_date, customer_no) VALUES (91, 'RJN/2612/HZ0091', '20/12/2026', 'C-AA01-HZ'), (92, 'RJN/2611/ZZ0092', '20/11/2026', 'C-AA01-AB'), (93, 'RJN/2511/HZ0093', '20/11/2025', 'C-AA01-HZ')`);
    const t = await rt.telusurRetur("retur-aaaa1", null, HARI), sempit = await rt.telusurRetur("retur-aaaa1", ["S01"], HARI);
    assert.ok(!("galat" in t) && !("galat" in sempit));
    assert.deepEqual([t.toko.map((x) => x.customerNo), sempit.toko.map((x) => x.customerNo)], [["C-AA01-AB", "C-AA01-HZ"], ["C-AA01-AB"]], "akun terbatas tidak melihat divisi lain");
    assert.deepEqual([t.retur, sempit.retur], [[{ nomor: "RJN/2612/HZ0091", tanggal: "2026-12-20", divisi: "HEINZ" }, { nomor: "RJN/2611/ZZ0092", tanggal: "2026-11-20", divisi: "" }], []]);
    assert.equal(kode(await rt.telusurRetur("retur-aaaa1", ["S02"], HARI)), "RETUR_TIDAK_ADA");

    await FAKTUR(6, "C-AA01-AB", [["A01", "SABUN CONTOH", 2]]);
    const id = await perjalanan([6]);
    assert.deepEqual((await rinci(id)).srb.map((x) => x.nomor), ["SRB/2612/00001"], "menempel sendiri karena tokonya disinggahi");
    assert.deepEqual([(await rinci(id)).srb[0].toko, (await rinci(id)).nota[0].toko], ["TOKO SATU", "TOKO C-AA01-AB"], "kode di dalam nama Accurate tidak ikut tampil");
    await kp.berangkat(id, DRV, JAM);
    const ambil = (baris: { returId: string; jumlah: number }[], kiriman: string = randomUUID()) => rt.ambilRetur({ kiriman, srbId: s.id, perjalananId: id, catatan: null, pada: null, baris: baris.map((b) => ({ ...b, kondisi: "sesuai" as const })) }, "r.jpg", DRV, HARI, JAM);
    assert.equal(kode(await ambil([{ returId: "retur-bbbb1", jumlah: 1 }])), "DI_LUAR_SRB");
    assert.equal(kode(await ambil([{ returId: "retur-aaaa2", jumlah: 5 }])), "LEBIH_DARI_IZIN");
    const balap = await Promise.all([ambil([{ returId: "retur-aaaa1", jumlah: 5 }]), ambil([{ returId: "retur-aaaa1", jumlah: 5 }])]);
    assert.deepEqual(balap.map((x) => kode(x) ?? "ok").sort(), ["LEBIH_DARI_IZIN", "ok"], "dua ponsel bersamaan tetap tidak melebihi izin");
    const kunci = randomUUID();
    assert.equal(kode(await ambil([{ returId: "retur-aaaa1", jumlah: 3 }], kunci)), undefined);
    assert.deepEqual(await ambil([{ returId: "retur-aaaa1", jumlah: 3 }], kunci), { id: s.id, ulang: true });
    assert.equal(kode(await rt.ubahSrb(s.id, { aksi: "batal", alasan: "Tidak jadi", sampai: "" }, ATUR, HARI)), "SUDAH_DIAMBIL");
    assert.equal(kode(await rt.ubahSrb(s.id, { aksi: "tutup", alasan: "Sisanya dijual toko", sampai: "" }, ATUR, HARI)), "BELUM_DIPERIKSA");
    assert.ok((await rinci(id)).halangan.some((h) => h.kunci === "retur"));

    const amb = (await rt.bacaSrb(s.id, null))!.baris.flatMap((b) => b.ambil);
    assert.equal(kode(await rt.periksaAmbil(amb[0].id, { hasil: "sesuai", jumlah: amb[0].jumlah, catatan: "" }, DRV)), "PEMERIKSA_SAMA");
    assert.equal(kode(await rt.periksaAmbil(amb[0].id, { hasil: "sesuai", jumlah: amb[0].jumlah - 1, catatan: "" }, GDG)), "JUMLAH_TIDAK_COCOK");
    assert.equal(kode(await rt.periksaAmbil(amb[0].id, { hasil: "kurang", jumlah: amb[0].jumlah - 1, catatan: "Kurang satu" }, GDG)), undefined);
    assert.equal(kode(await rt.periksaAmbil(amb[0].id, { hasil: "sesuai", jumlah: amb[0].jumlah, catatan: "" }, GDG)), "SUDAH_DIPERIKSA");
    assert.deepEqual(await rt.periksaAmbil(amb[1].id, { hasil: "sesuai", jumlah: amb[1].jumlah, catatan: "" }, GDG), { id: s.id, selesai: false }, "retur-aaaa2 belum diambil");
    assert.equal(kode(await rt.catatReturAccurate(s.id, "RJN/2612/AB0001", "", ATUR)), "BELUM_SELESAI");
    assert.equal(kode(await rt.ubahSrb(s.id, { aksi: "tutup", alasan: "Sisanya dijual toko", sampai: "" }, ATUR, HARI)), undefined);

    await q(`UPDATE srb SET principle = 'ABC' WHERE id = $1`, [s.id]); // seri AB = divisi ABC (lib/retur-divisi)
    await q(`INSERT INTO sales_return (id, number, trans_date, customer_no) VALUES (1, 'RJN/2612/AB0001', '24/12/2026', 'C-AA01-AB'), (2, 'RJN/2612/HZ0001', '24/12/2026', 'C-AA01-AB')`);
    assert.equal(kode(await rt.catatReturAccurate(s.id, "RJN/2612/AB0001", "", ATUR)), "PERLU_KEPUTUSAN", "ada hasil periksa yang tidak sesuai");
    const putus = "Kekurangan satu ditanggung ekspedisi";
    assert.equal(kode(await rt.catatReturAccurate(s.id, "RJN/2612/AB9999", putus, ATUR)), "RETUR_TIDAK_ADA");
    assert.equal(kode(await rt.catatReturAccurate(s.id, "RJN/2612/HZ0001", putus, ATUR)), "RETUR_BEDA", "retur divisi lain ditolak");
    assert.equal(kode(await rt.catatReturAccurate(s.id, "rjn/2612/ab0001", putus, ATUR)), undefined);
    const toko = await rt.returToko("C-AA01", "DIVISI A", HARI);
    assert.deepEqual(toko.map((x) => [x.id, x.tahap.label, x.diambil]).sort(), [["retur-aaaa1", "Selesai, tercatat di Accurate", 8], ["retur-aaaa2", "Selesai, tercatat di Accurate", 0], ["retur-aaaa3", "Menunggu putusan Admin", 0]]);
    assert.equal((await rt.daftarSrb(["S02"], HARI)).length, 0, "Sales lain tidak melihatnya");
    assert.equal((await rt.antreanRetur(null)).map((r) => r.id).join(), "retur-aaaa3,retur-bbbb1");
    assert.deepEqual([await rt.hitungRetur(true, true), await rt.hitungRetur(false, true)], [2, 0]);
});

test("temuan pemeriksa: laporan terlambat, hasil dibatalkan, SRB pilihan petugas, SRB tanpa catatan, driver memeriksa sendiri", { skip: pgSkip }, async () => {
    for (const [i, c] of [[21, "C-AA01-AB"], [22, "C-AA02-AB"], [23, "C-AA01-AB"], [24, "C-AA02-AB"]] as const) await FAKTUR(i, c, [["A01", "SABUN CONTOH", 3]]);
    await q(`INSERT INTO retur_kunjungan (id, sales_code, cust_code, cust_name, principle, tanggal, kode_barang, nama_barang, satuan, jumlah, kondisi, foto_url, status, jumlah_disetujui, diputus_oleh, dibuat_oleh)
        SELECT x, 'S01', CASE x WHEN 'retur-cccc1' THEN 'C-AA01' ELSE 'C-AA02' END, 'TOKO', 'DIVISI A', '2026-12-23', 'A01', 'SABUN CONTOH', 'PCS', 4, 'salah_order', '/x.jpg', 'disetujui', 4, 'u-atur', 'u-sales' FROM unnest(ARRAY['retur-cccc1', 'retur-dddd1']) x`);
    const terbit = async (id: string) => { const s = await rt.terbitSrb([id], null, ATUR, HARI); assert.ok("id" in s, JSON.stringify(s)); return s; };
    const s1 = await terbit("retur-cccc1"), s2 = await terbit("retur-dddd1");

    // Mengeluarkan faktur hanya melepas SRB toko yang notanya habis dikeluarkan; SRB toko lain yang dipasang petugas tetap.
    const susun = await perjalanan([21, 23]), isi = async () => (await rinci(susun)).srb.map((x) => x.id).sort();
    assert.equal(kode(await kp.pasangSrb(susun, s2.id, true, ATUR)), undefined);
    const nota = Object.fromEntries((await rinci(susun)).nota.map((x) => [x.fakturId, x.id]));
    await kp.lepasNota(susun, [nota[23]], ATUR);
    assert.deepEqual(await isi(), [s1.id, s2.id].sort(), "toko itu masih punya nota lain");
    await kp.lepasNota(susun, [nota[21]], ATUR);
    assert.deepEqual(await isi(), [s2.id]);
    await kp.batalkan(susun, "Perjalanan uji selesai", ATUR);

    // Laporan driver datang sesudah gudang menerima atau menyatakan hilang nota aslinya.
    const id = await perjalanan([21, 22]), n = Object.fromEntries((await rinci(id)).nota.map((x) => [x.fakturId, x.id])), satu = async (i: number) => (await rinci(id)).nota.find((x) => x.id === n[i])!;
    await kp.berangkat(id, DRV, JAM); await kp.kembali(id, DRV, JAM);
    assert.equal(kode(await kp.terimaGudang(id, { barang: [], nota: [{ id: n[21], status: "kembali", catatan: "" }, { id: n[22], status: "hilang", catatan: "Jatuh di jalan" }] }, GDG, JAM)), undefined);
    assert.equal(kode(await kp.terimaIncaso([n[21]], INC, JAM)), "SUDAH_BERUBAH", "belum ada hasil pengirimannya");
    const telat = hasil({ notaId: n[21] });
    assert.deepEqual(await kp.catatHasil(telat, "f.jpg", DRV, JAM), { id: n[21], ulang: false });
    assert.equal(kode(await kp.catatHasil(hasil({ notaId: n[22], nota: "ditahan_toko", notaCatatan: "Ditinggal di toko" }), "f.jpg", DRV, JAM)), undefined);
    assert.deepEqual([(await satu(21)).nota, (await satu(22)).nota, (await satu(22)).notaCatatan], ["kembali", "hilang", "Jatuh di jalan"]);

    // Hasil yang dibatalkan tidak hidup lagi oleh kirim ulang laporan yang sama; laporan baru tetap bisa masuk.
    assert.equal(kode(await kp.batalHasil(n[21], "Salah pilih nota toko", ATUR)), undefined);
    assert.deepEqual(await kp.catatHasil(telat, "f.jpg", DRV, JAM), { id: n[21], ulang: true });
    assert.equal((await satu(21)).hasil, "menunggu");
    assert.equal(kode(await kp.catatHasil(hasil({ notaId: n[21] }), "f.jpg", ATUR, JAM)), undefined);
    assert.equal(kode(await kp.batalHasil(n[21], "Salah pilih nota toko lagi", ATUR)), undefined);
    assert.deepEqual([await kp.catatHasil(telat, "f.jpg", DRV, JAM), (await satu(21)).hasil], [{ id: n[21], ulang: true }, "menunggu"], "laporan pertama tetap batal walau sesudahnya ada laporan lain");
    assert.equal(kode(await kp.catatHasil(hasil({ notaId: n[21], hasil: "gagal", alasan: "toko_tutup", penerima: null }), "f.jpg", DRV, JAM)), undefined);
    assert.equal((await satu(21)).hasil, "gagal");

    // SRB yang dibawa menahan penutupan sampai ada catatan pengambilan atau dinyatakan tidak jadi diambil.
    const halangan = async () => (await rinci(id)).halangan.find((h) => h.kunci === "ambil")?.contoh;
    assert.deepEqual((await halangan())?.length, 2);
    const ambil = (srbId: number, returId: string, a: Aktor) => rt.ambilRetur({ kiriman: randomUUID(), srbId, perjalananId: id, catatan: null, pada: null, baris: [{ returId, jumlah: 2, kondisi: "sesuai" }] }, "ambil.jpg", a, HARI, JAM);
    assert.equal(kode(await ambil(s1.id, "retur-cccc1", ATUR)), undefined, "dicatatkan petugas");
    assert.equal(kode(await kp.pasangSrb(id, s1.id, false, ATUR)), "SUDAH_DIAMBIL");
    assert.equal(kode(await kp.pasangSrb(id, s2.id, false, ATUR)), undefined);
    assert.equal(await halangan(), undefined);
    assert.equal(kode(await kp.pasangSrb(id, s2.id, true, ATUR)), "SUDAH_BERANGKAT", "sesudah kembali hanya bisa dilepas");
    assert.equal(kode(await ambil(s2.id, "retur-dddd1", DRV)), "TIDAK_DI_PERJALANAN", "driver diberi tahu, bukan sekadar tidak ditemukan");
    assert.equal(kode(await ambil(s2.id, "retur-dddd1", DRV2)), "TIDAK_ADA");

    // Driver tidak memeriksa barang yang diambil di perjalanannya walau petugas yang mencatatkan.
    const amb = (await rt.bacaSrb(s1.id, null))!.baris[0].ambil[0];
    assert.equal(kode(await rt.periksaAmbil(amb.id, { hasil: "sesuai", jumlah: 2, catatan: "" }, { ...DRV, izin: new Set(["pengiriman.gudang"]) })), "PEMERIKSA_SAMA");
    assert.equal(kode(await rt.periksaAmbil(amb.id, { hasil: "sesuai", jumlah: 2, catatan: "" }, GDG)), undefined);

    // SRB yang sisanya ditutup Admin, atau yang barangnya sudah habis diambil, tidak menahan perjalanan berikutnya.
    const susul = async (srbId: number) => { const p = await perjalanan([]); return { p, k: kode(await kp.pasangSrb(p, srbId, true, ATUR)) }; }, kembalikan = async (p: number) => { await kp.berangkat(p, DRV, JAM); await kp.kembali(p, DRV, JAM); };
    assert.equal(kode(await kp.tutup(id, { penanggungJawab: "Bapak Contoh", alasan: "Sisa barang masih dihitung gudang" }, ATUR, JAM)), undefined);
    const b1 = await susul(s1.id); await kembalikan(b1.p);
    assert.deepEqual([b1.k, (await rinci(b1.p)).halangan.map((h) => h.kunci)], [undefined, ["ambil"]], "sisa 2 dari 4");
    assert.equal(kode(await rt.ubahSrb(s1.id, { aksi: "tutup", alasan: "Sisanya dijual toko", sampai: "" }, ATUR, HARI)), undefined);
    assert.deepEqual([(await rinci(b1.p)).srb.length, (await rinci(b1.p)).halangan.length], [0, 0]);
    assert.equal(kode(await kp.tutup(b1.p, null, ATUR, JAM)), undefined, "tanpa pengecualian");
    const b2 = await susul(s2.id); await kembalikan(b2.p);
    assert.equal(kode(await ambil(s2.id, "retur-dddd1", DRV)), "TIDAK_DI_PERJALANAN", "laporan dari perjalanan lama tidak tercatat di perjalanan berikutnya");
    assert.equal(kode(await rt.ambilRetur({ kiriman: randomUUID(), srbId: s2.id, perjalananId: b2.p, catatan: null, pada: null, baris: [{ returId: "retur-dddd1", jumlah: 4, kondisi: "sesuai" }] }, "r.jpg", DRV, HARI, JAM)), undefined);
    assert.equal(kode(await kp.tutup(b2.p, { penanggungJawab: "Bapak Contoh", alasan: "Retur diperiksa besok pagi" }, ATUR, JAM)), undefined);
    const b3 = await susul(s2.id);
    assert.equal(b3.k, "SRB_HABIS");
    assert.equal(kode(await kp.tambahNota(b3.p, [24], ATUR)), undefined);
    assert.equal((await rinci(b3.p)).srb.length, 0, "tidak menempel sendiri");
    await kp.batalkan(b3.p, "Perjalanan uji selesai", ATUR);

    // Foto pengambilan retur untuk Admin divisi: hanya Sales dalam cakupannya.
    const spv = aktor("u-spv", "form_kontrol.manage");
    assert.deepEqual([await kp.bolehFoto("ambil.jpg", spv, ["S01"]), await kp.bolehFoto("ambil.jpg", spv, ["S02"]), await kp.bolehFoto("ambil.jpg", spv)], [true, false, false]);

    // Catatan petugas pada percobaan gagal tetap ada sesudah dimuat ulang lalu dikeluarkan lagi.
    assert.equal(kode(await kp.selesaiTindak(n[21], "Toko minta dikirim minggu depan", ATUR)), undefined);
    const lagi = await perjalanan([21]);
    await kp.lepasNota(lagi, (await rinci(lagi)).nota.map((x) => x.id), ATUR);
    const r = await satu(21);
    assert.deepEqual([r.aktif, r.tindakCatatan, r.tindakNama], [true, "Toko minta dikirim minggu depan", ATUR.nama]);
    await kp.batalkan(lagi, "Perjalanan uji selesai", ATUR);
});
