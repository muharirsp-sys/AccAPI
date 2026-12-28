/*
 * Tujuan: Uji kunci kunjungan (owner 28 Des 2026): halaman yang tetap terbuka selama belum check-out, dan gabungan bacaan server dengan antrean ponsel.
 * Caller: npm test. Dependensi: ./terbuka, ./luring. Main Functions: uji. Side Effects: tidak ada.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { kunciKunjungan, type ItemLuring } from "./luring";
import { bolehDibuka, gabungAntrean, type KunjunganTerbuka } from "./terbuka";

const HARI = "2026-12-28";
const k = (custCode: string, lain: Partial<KunjunganTerbuka> = {}): KunjunganTerbuka => ({ salesCode: "S-01", custCode, principle: "CABANG A", date: HARI, custName: `TOKO ${custCode}`, sejak: `${HARI}T01:00:00.000Z`, ...lain });
const kirim = (x: KunjunganTerbuka, jalur: ItemLuring["jalur"], lain: Partial<ItemLuring> = {}): ItemLuring => ({ id: jalur, kunci: kunciKunjungan(x), jalur, namaToko: x.custName, dibuatPada: `${HARI}T02:00:00.000Z`,
    body: { salesCode: x.salesCode, custCode: x.custCode, principle: x.principle, date: x.date, waktuPerangkat: `${HARI}T01:30:00.000Z` }, ...lain });
const buka = (alamat: string, terbuka = [k("C/01")]) => { const u = new URL(alamat, "http://x"); return bolehDibuka(u.pathname, u.searchParams, terbuka, HARI); };

test("selama kunjungan belum check-out, hanya kunjungan itu, ordernya, laporan sudah bayar, dan cara manual yang terbuka", () => {
    const q = `salesCode=S-01&principle=CABANG+A&date=${HARI}`;
    for (const a of [`/form-kontrol/visit/C%2F01?${q}`, `/form-kontrol/visit/C%2F01/order?${q}`, "/form-kontrol/visit/C%2F01?salesCode=S-01&principle=CABANG+A", "/kredit?lapor=C-01", "/pemulihan?dari=/"]) assert.equal(buka(a), true, a);
    for (const a of ["/", "/form-kontrol?tab=laporan", "/form-kontrol", `/form-kontrol/visit/C-02?${q}`, `/form-kontrol/visit/C%2F01?${q.replace("CABANG+A", "CABANG+B")}`, `/form-kontrol/visit/C%2F01?${q.replace("28", "27")}`,
        "/kredit", "/kredit?lapor=", "/saya", "/form-kontrol/spv-dashboard"]) assert.equal(buka(a), false, a);
    assert.equal(buka(`/form-kontrol/visit/C-02?${q}`, [k("C/01"), k("C-02")]), true, "dua kunjungan terbuka dari sebelum aturan ini: keduanya bisa diselesaikan");
});

test("antrean ponsel: check-in yang belum terkirim ikut mengunci, check-out yang belum terkirim atau ditolak tidak mengunci lagi", () => {
    const a = k("A"), b = k("B");
    assert.deepEqual(gabungAntrean([a], [], []), [a]);
    assert.deepEqual(gabungAntrean([], [kirim(b, "checkin")], [b]), [{ ...b, sejak: `${HARI}T01:30:00.000Z` }]);
    assert.deepEqual(gabungAntrean([a], [kirim(a, "checkout")], [a]), []);
    assert.deepEqual(gabungAntrean([a], [kirim(a, "checkout", { gagal: { pesan: "di luar radius" } }), kirim(b, "checkin")], [b]).map((x) => x.custCode), ["B"]);
    assert.deepEqual(gabungAntrean([], [kirim(b, "checkin"), kirim(b, "stok"), kirim(b, "checkout")], [b]), []);
    assert.deepEqual(gabungAntrean([a], [kirim(a, "checkin")], [a]), [a], "jam server menang atas jam ponsel");
    assert.deepEqual(gabungAntrean([], [kirim(b, "checkin", { gagal: { pesan: "tidak ada di rute", kode: "BUKAN_RUTE_HARI_INI" } }), kirim(b, "stok")], [b]), [], "check-in yang ditolak server tidak mengunci: layarnya bisa tidak terbuka lagi");
    assert.deepEqual(gabungAntrean([], [kirim(b, "checkin")], []), [], "check-in akun lain di ponsel yang sama tidak mengunci akun ini");
});
