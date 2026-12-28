/* Tujuan: docs/handover/RBAC_PRESET_POSISI.sql (owner 28 Des 2026): semua kuncinya terdaftar, penyusun dan pengesah tidak satu grup, kunci yang menulis ke Accurate tidak dibagikan,
 *   grup lama tidak tersentuh, dan jalan kedua tidak menambah apa pun. Caller: `npm test` (isi berkas), `npm run test:pg` (AM040_DATABASE_URL).
 * Dependensi: pg. Side Effects: satu transaksi di skema sementara, selalu ROLLBACK. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import { allPermissionKeys } from "./registry.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "", pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set";
const berkas = () => readFile(new URL("../../docs/handover/RBAC_PRESET_POSISI.sql", import.meta.url), "utf8");
const grup = (sql: string) => [...sql.matchAll(/^ {4}\('([^']+)', '([^']+)', '([^']+)'\),?\r?$/gm)].map((m) => ({ nama: m[1], izin: m[3].split(" ") }));

test("kuncinya terdaftar, tidak ada nama ganda, dan penyusun terpisah dari pengesah", async () => {
    const g = grup(await berkas()), sah = allPermissionKeys(); assert.ok(g.length >= 30); assert.equal(new Set(g.map((x) => x.nama)).size, g.length);
    for (const x of g) { assert.deepEqual(x.izin.filter((k) => !sah.has(k)), [], x.nama); assert.equal(new Set(x.izin).size, x.izin.length, x.nama); }
    const pisah = [["gaji.kelola", "gaji.periksa"], ["gaji.kelola", "gaji.sahkan"], ["gaji.periksa", "gaji.sahkan"], ["gaji.sahkan", "gaji.bayar"], ["aturan.susun", "aturan.sahkan"], ["alur.susun", "alur.sahkan"], ["pemasok.kelola", "pemasok.sahkan"],
        ["dokumen.kelola", "dokumen.sahkan"], ["pelatihan.kelola", "pelatihan.sahkan"], ["rekrutmen.kelola", "rekrutmen.sahkan"], ["kinerja.kelola", "kinerja.sahkan"], ["materi_jualan.tulis", "materi_jualan.sahkan"], ["nka.kelola", "nka.sahkan"], ["buku.catat", "buku.setuju"], ["gudang.catat", "gudang.setuju"], ["dana.catat", "dana.setuju"], ["kredit.periksa_bukti", "kredit.putus"], ["umum.kelola", "umum.setuju"], ["umum.setuju", "umum.atur"], ["pusat_barang.usul", "pusat_barang.sahkan"]];
    for (const [a, b] of pisah) assert.deepEqual(g.filter((x) => x.izin.includes(a) && x.izin.includes(b)).map((x) => x.nama), [], `${a} + ${b}`);
    const semua = new Set(g.flatMap((x) => x.izin)); for (const k of ["pusat_barang.ganti_nama", "order.robot_dome", "form_kontrol.lokasi_bebas", "form_kontrol.noo_tautkan", "users.manage", "api_wrapper.execute", "pelunasan.kirim"]) assert.ok(!semua.has(k), k);
    // Petugas gudang menghitung tanpa melihat jumlah stok.
    assert.deepEqual(g.find((x) => x.nama === "Petugas Gudang")!.izin.filter((k) => k === "gudang.lihat" || k.startsWith("stok.")), []);
});

test("grup dibuat sekali tanpa anggota, grup lama tidak berubah", { skip: pgSkip }, async () => {
    const sql = (await berkas()).replace(/^(BEGIN|COMMIT);\r?$/gm, ""), n = grup(sql).length, pool = new Pool({ connectionString: PG_URL, max: 1 }), k = await pool.connect();
    const jalan = async () => { const r = await k.query(sql) as unknown as { rows: Record<string, string>[] }[]; return r.find((x) => x.rows?.[0]?.grup_dibuat !== undefined)!.rows[0]; };
    try {
        await k.query("BEGIN"); await k.query("CREATE SCHEMA uji_posisi"); for (const t of ["access_group", "group_permission", "user_group", "permission_audit_log"]) await k.query(`CREATE TABLE uji_posisi.${t} (LIKE public.${t} INCLUDING ALL)`);
        await k.query("SET LOCAL search_path = uji_posisi, pg_catalog"); await k.query("INSERT INTO access_group (id, name, description, is_preset, created_at, updated_at) VALUES ('lama', 'HRD', 'Sudah diatur admin', false, now(), now())"); await k.query("INSERT INTO group_permission (group_id, permission_key) VALUES ('lama', 'karyawan.lihat')");
        const satu = await jalan(); assert.deepEqual([Number(satu.grup_dibuat), Number(satu.audit), satu.sudah_ada_dilewati], [n - 1, n - 1, "HRD"]);
        assert.deepEqual((await k.query("SELECT permission_key FROM group_permission WHERE group_id = 'lama'")).rows, [{ permission_key: "karyawan.lihat" }]); assert.equal((await k.query("SELECT 1 FROM user_group")).rowCount, 0);
        assert.equal((await k.query("SELECT 1 FROM access_group g WHERE g.id <> 'lama' AND NOT EXISTS (SELECT 1 FROM group_permission p WHERE p.group_id = g.id AND p.permission_key = 'dashboard.view')")).rowCount, 0);
        const dua = await jalan(); assert.deepEqual([Number(dua.grup_dibuat), Number(dua.izin_dipasang), Number(dua.audit)], [0, 0, 0]);
    } finally { await k.query("ROLLBACK"); k.release(); await pool.end(); }
});
