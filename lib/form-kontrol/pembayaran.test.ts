/* P0.4 Pembayaran (owner 21 Des 2026; Q113, Q1083, Q1084, Q1089), bagian murni: instrumen bayar per kunjungan (dua transfer beda bank, giro,
 * bukti per instrumen bila metodenya berulang), alokasi per nota menurut urutan jatuh tempo, tiga saldo (menungguPosting), urutan nota.
 * Uji Postgres: pembayaran-pg.test.ts. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { cocokNotaToko, instrumenTagih, menungguPosting, metodeNota, notaDariBaris, patokanSisaAwal, periksaTagihan } from "./nota.ts";

const FOTO = (n: number) => `/api/uploads/form-kontrol/0b5f3c1e-9a7d-4c2b-8e1f-${String(n).padStart(12, "0")}.jpg`;
const JT = "2027-01-15";
// Rencana P0.4: tunai 2 jt + Maybank 3 jt + BCA 2 jt + giro 3 jt = 10 jt untuk tiga nota bersisa 4, 5, 3 jt (urut jatuh tempo).
const CONTOH = {
    status: "tertagih", fotoUrl: FOTO(1), catatan: null,
    nota: [{ fakturId: 1, nomor: "INV/A", nominal: 4_000_000 }, { fakturId: 2, nomor: "INV/B", nominal: 5_000_000 }, { fakturId: 3, nomor: "INV/C", nominal: 1_000_000 }],
    pembayaran: [
        { cara: "tunai", nominal: 2_000_000 },
        { cara: "transfer", nominal: 3_000_000, bank: "Maybank", referensi: "FT2612A", fotoUrl: FOTO(2) },
        { cara: "transfer", nominal: 2_000_000, bank: "BCA", referensi: "", fotoUrl: FOTO(3) },
        { cara: "giro", nominal: 3_000_000, giroNomor: "BG-7", giroJatuhTempo: JT },
    ],
};

test("Instrumen: tunai + dua transfer beda bank + giro = Rp 10 jt; alokasi per nota beridentitas; sisa nota 0, 0, 2 jt", () => {
    const r = periksaTagihan(CONTOH);
    assert.ok("tagihan" in r && r.tagihan?.status === "tertagih");
    const t = r.tagihan;
    assert.equal(t.nominal, 10_000_000);
    assert.equal(t.cara, "giro");
    assert.equal(t.giroNomor, "BG-7");
    assert.equal(t.giroJatuhTempo, JT);
    assert.deepEqual(t.pembayaran?.map((b) => [b.id, b.cara, b.bank ?? null, b.referensi ?? null, b.fotoUrl ?? null]), [
        ["k1", "tunai", null, null, null], ["k2", "transfer", "Maybank", "FT2612A", FOTO(2)], ["k3", "transfer", "BCA", null, FOTO(3)], ["k4", "giro", null, null, null]]);
    assert.deepEqual(t.nota.map((n) => n.rincian?.map((x) => [x.komponen, x.nominal])), [
        [["k1", 2_000_000], ["k2", 2_000_000]],
        [["k2", 1_000_000], ["k3", 2_000_000], ["k4", 2_000_000]],
        [["k4", 1_000_000]],
    ]);
    const sisaAwal = [4_000_000, 5_000_000, 3_000_000];
    assert.deepEqual(t.nota.map((n, i) => sisaAwal[i] - n.nominal), [0, 0, 2_000_000]);
    // Layar Incaso: instrumen tersimpan tampil apa adanya (dua transfer tidak digabung); ringkasan per metode tanpa id instrumen.
    assert.equal(instrumenTagih(t.pembayaran, t.nota).filter((b) => b.cara === "transfer").length, 2);
    assert.deepEqual(metodeNota(t.nota).map((b) => [b.cara, b.nominal]), [["tunai", 2_000_000], ["transfer", 5_000_000], ["giro", 3_000_000]]);
});

test("Instrumen ditolak: transfer/giro berulang tanpa foto sendiri, tunai dua baris, referensi/BG kembar, giro tanpa BG, lebih dari 6", () => {
    const ganti = (i: number, p: Record<string, unknown>) => ({ ...CONTOH, pembayaran: CONTOH.pembayaran.map((b, j) => j === i ? { ...b, ...p } : b) });
    assert.match((periksaTagihan(ganti(2, { fotoUrl: null })) as { error: string }).error, /transfer harus punya foto buktinya sendiri/);
    assert.match((periksaTagihan({ ...CONTOH, pembayaran: [{ cara: "tunai", nominal: 5_000_000 }, { cara: "tunai", nominal: 5_000_000 }] }) as { error: string }).error, /Tunai cukup satu baris/);
    assert.match((periksaTagihan(ganti(2, { bank: "Maybank", referensi: "FT2612A" })) as { error: string }).error, /tercatat dua kali/);
    assert.match((periksaTagihan(ganti(2, { bank: "maybank", referensi: "ft2612a" })) as { error: string }).error, /tercatat dua kali/, "huruf besar/kecil sama");
    assert.match((periksaTagihan(ganti(2, { fotoUrl: FOTO(2) })) as { error: string }).error, /harus berbeda/);
    assert.match((periksaTagihan(ganti(3, { giroNomor: "" })) as { error: string }).error, /nomor BG/);
    assert.match((periksaTagihan(ganti(1, { referensi: "<script>" })) as { error: string }).error, /referensi/);
    assert.ok("error" in periksaTagihan(ganti(1, { bank: "" })), "bank wajib");
    assert.ok("error" in periksaTagihan(ganti(0, { nominal: 1_999_999 })), "jumlah tidak seimbang");
    const tujuh = Array.from({ length: 7 }, (_, i) => ({ cara: "transfer", nominal: 1, bank: "BRI", referensi: `R${i}`, fotoUrl: FOTO(10 + i) }));
    assert.ok("error" in periksaTagihan({ ...CONTOH, nota: [{ fakturId: 1, nomor: "INV/A", nominal: 7 }], pembayaran: tujuh }));
    // Dua transfer SAH (beda referensi, masing-masing berfoto) diterima — dulu ditolak walau beda bank.
    assert.ok("tagihan" in periksaTagihan({ ...CONTOH, nota: [{ fakturId: 1, nomor: "INV/A", nominal: 300 }], pembayaran: [
        { cara: "transfer", nominal: 100, bank: "BRI", referensi: "A1", fotoUrl: FOTO(4) }, { cara: "transfer", nominal: 200, bank: "BRI", referensi: "A2", fotoUrl: FOTO(5) }] }));
});

test("Kiriman layar lama tetap diterima: satu instrumen per metode tanpa foto/referensi, nomor BG di luar daftar", () => {
    const r = periksaTagihan({ status: "tertagih", fotoUrl: FOTO(1), nota: [{ fakturId: 1, nomor: "INV/A", nominal: 300 }], cara: "tunai",
        giroNomor: "BG-1", giroJatuhTempo: JT, pembayaran: [{ cara: "tunai", nominal: 100 }, { cara: "transfer", nominal: 50, bank: "BRI" }, { cara: "giro", nominal: 150 }] });
    assert.ok("tagihan" in r && r.tagihan?.status === "tertagih");
    assert.deepEqual(r.tagihan.pembayaran?.find((b) => b.cara === "giro"), { id: "k3", cara: "giro", nominal: 150, giroNomor: "BG-1", giroJatuhTempo: JT, fotoUrl: null });
    // Baris tersimpan sebelum P0.4 (tanpa daftar instrumen): instrumen dibangun dari rincian nota.
    assert.deepEqual(instrumenTagih(null, [{ fakturId: 1, nomor: "INV/A", nominal: 100, rincian: [{ cara: "tunai", nominal: 100 }] }]), [{ cara: "tunai", nominal: 100 }]);
});

test("Tiga saldo: menunggu posting = Σ tagih − penurunan sisa Accurate sejak tagih; tidak negatif, tidak melebihi Σ tagih", () => {
    assert.equal(menungguPosting([], 5_000_000), 0);
    // Senin diterima Rp 2 jt saat sisa Rp 5 jt; Selasa sisa masih Rp 5 jt -> 2 jt menunggu, dasar tagih 3 jt (contoh Q1089).
    assert.equal(menungguPosting([{ nominal: 2_000_000, sisaAwal: 5_000_000 }], 5_000_000), 2_000_000);
    // Incaso memposting 2 jt -> sisa 3 jt -> tidak ada yang menunggu.
    assert.equal(menungguPosting([{ nominal: 2_000_000, sisaAwal: 5_000_000 }], 3_000_000), 0);
    // Tagih kedua 1 jt saat sisa 3 jt, belum diposting -> 1 jt menunggu.
    assert.equal(menungguPosting([{ nominal: 2_000_000, sisaAwal: 5_000_000 }, { nominal: 1_000_000, sisaAwal: 3_000_000 }], 3_000_000), 1_000_000);
    // Sisa NAIK (faktur dikoreksi) -> dibatasi Σ tagih.
    assert.equal(menungguPosting([{ nominal: 2_000_000, sisaAwal: 5_000_000 }], 6_000_000), 2_000_000);
    assert.equal(menungguPosting([{ nominal: 0.3, sisaAwal: 10.1 }], 10), 0.2, "sen");
    // Batas simpan: nominal + menunggu ≤ sisa (+Rp 0,50).
    const toko = [{ id: 11, nomor: "INV/1", tanggal: "2026-12-01", jatuhTempo: null, nilai: 5_000_000, tertagih: 0, sisa: 5_000_000, umur: 20, lewatTempo: null }];
    assert.equal(cocokNotaToko([{ fakturId: 11, nomor: "INV/1", nominal: 3_000_000 }], toko, [], new Map([[11, 2_000_000]])), null);
    assert.match(cocokNotaToko([{ fakturId: 11, nomor: "INV/1", nominal: 3_000_001 }], toko, [], new Map([[11, 2_000_000]])) ?? "", /yang masih bisa ditagih 3\.000\.000/);
});

test("Patokan sisaAwal: nota yang sudah tersimpan mempertahankan patokan (juga baris lama tanpa patokan); nota baru = sisa server", () => {
    const lama = { fakturId: 1, nomor: "INV/A", nominal: 100, sisaAwal: 200 };
    assert.equal(patokanSisaAwal(lama, 100), 200, "simpan ulang tidak menggeser patokan");
    assert.equal(patokanSisaAwal({ fakturId: 1, nomor: "INV/A", nominal: 100 }, 100), undefined,
        "baris sebelum P0.4: tidak dicap sisa sekarang (bisa sudah dipotong posting -> angka menunggu palsu)");
    assert.equal(patokanSisaAwal(undefined, 300), 300);
});

test("Urutan nota = jatuh tempo paling awal (Q1084), tanpa jatuh tempo memakai tanggal faktur", () => {
    const baris = (id: number, transDate: string, dueDate: string | null) => ({ id, number: `INV/${id}`, transDate, dueDate, totalAmount: 100, primeOwing: 100 });
    const urut = notaDariBaris([baris(1, "2026-11-01", "2026-12-31"), baris(2, "2026-11-20", "2026-12-05"), baris(3, "2026-11-10", null)], "2026-12-21");
    assert.deepEqual(urut.map((n) => n.id), [3, 2, 1]);
});
