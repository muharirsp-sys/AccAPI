import { test } from "node:test";
import assert from "node:assert/strict";
import { PgDialect } from "drizzle-orm/pg-core";
import { HARI_MAKS, daftarTanggalFaktur, fakturDalamRentang } from "./tgl-faktur";

const teks = (s: Parameters<PgDialect["sqlToQuery"]>[0]) => new PgDialect().sqlToQuery(s);

test("daftarTanggalFaktur: inklusif, lintas bulan/tahun kabisat, bentuk dd/MM/yyyy Accurate", () => {
    assert.deepEqual(daftarTanggalFaktur("2026-12-30", "2027-01-02"), ["30/12/2026", "31/12/2026", "01/01/2027", "02/01/2027"]);
    assert.equal(daftarTanggalFaktur("2028-02-01", "2028-02-29")?.length, 29);
    assert.equal(daftarTanggalFaktur("2026-12-01", "2026-12-31")?.length, 31);
    assert.deepEqual(daftarTanggalFaktur("2026-12-05", "2026-12-04"), []);
    assert.equal(daftarTanggalFaktur("2020-01-01", "2026-12-31"), null);
    assert.equal(daftarTanggalFaktur("2026-01-01", "2026-01-01")?.[0], "01/01/2026");
    for (const salah of ["2026-02-31", "01/12/2026", "2026-12-1", ""]) assert.throws(() => daftarTanggalFaktur(salah, "2026-12-31"), /YYYY-MM-DD/);
});

test("fakturDalamRentang: daftar tanggal lewat indeks trans_date; tanpa batas atas = sampai 31 hari sesudah hari ini; sangat panjang = to_date", () => {
    const a = teks(fakturDalamRentang("2026-12-01", "2026-12-03"));
    assert.match(a.sql, /"trans_date" = ANY\(\$1::text\[\]\)/);
    assert.deepEqual(a.params, [["01/12/2026", "02/12/2026", "03/12/2026"]]);
    const b = teks(fakturDalamRentang("2026-12-18", null, new Date("2026-12-19T03:00:00Z")));
    const hari = b.params[0] as string[];
    assert.equal(hari[0], "18/12/2026");
    assert.equal(hari.at(-1), "19/01/2027");
    assert.match(teks(fakturDalamRentang("2020-01-01", "2026-12-31")).sql, /to_date/);
    assert.ok((new Date("2026-12-31").getTime() - new Date("2020-01-01").getTime()) / 86_400_000 > HARI_MAKS);
    assert.equal(teks(fakturDalamRentang("2026-12-05", "2026-12-04")).sql, "false");
});
