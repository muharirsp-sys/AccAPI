/* Uji murni nota belum lunas + tagihan kunjungan + penjaga tanggal salesman (owner 16 Nov 2026). */
import assert from "node:assert/strict";
import test from "node:test";
import { cocokNotaToko, cocokSetoran, dataNotaBerlaku, hasilNotaForm, notaDariBaris, periksaTagihan, ringkasNota, sapuanBerlaku, tagihanTokoTutup, tanggalIso, type KunjunganTagih } from "./nota";
import { galatTanggalSalesman } from "./constants";

test("tanggalIso: dd/MM/yyyy Accurate dan ISO; selain itu null", () => {
    assert.equal(tanggalIso("02/10/2026"), "2026-10-02");
    assert.equal(tanggalIso("2026-10-02T00:00:00"), "2026-10-02");
    assert.equal(tanggalIso(""), null);
    assert.equal(tanggalIso("2 Okt 2026"), null);
});

test("sapuanBerlaku: sapuan 05.00 berlaku sampai 19.00; kosong, rusak, basi, atau masa depan = tidak", () => {
    const pagi = "2026-12-22T21:00:00.000Z"; // 23 Des 05.00 WITA
    const di = (jam: string) => sapuanBerlaku(pagi, Date.parse(`2026-12-23T${jam}:00+08:00`));
    assert.deepEqual(["05:00", "07:30", "19:00", "19:01", "04:59"].map(di), [true, true, true, false, false]);
    for (const x of [null, undefined, "", "bukan jam"]) assert.equal(sapuanBerlaku(x), false);
});

test("dataNotaBerlaku: Accurate diam lebih dari 3 jam = data kita tidak dipakai lagi walau sapuannya masih berlaku", () => {
    const pagi = "2026-12-22T21:00:00.000Z", pada = (jam: string) => Date.parse(`2026-12-23T${jam}:00+08:00`);
    assert.equal(dataNotaBerlaku(pagi, null, pada("08:00")), true, "3 jam pertama sesudah sapuan");
    assert.equal(dataNotaBerlaku(pagi, null, pada("08:01")), false);
    assert.equal(dataNotaBerlaku(pagi, pada("11:30"), pada("14:30")), true);
    assert.equal(dataNotaBerlaku(pagi, pada("11:30"), pada("14:31")), false, "webhook berhenti 11.30");
    assert.equal(dataNotaBerlaku(pagi, pada("19:00"), pada("19:01")), false, "webhook hidup tidak memperpanjang sapuan basi");
    assert.equal(dataNotaBerlaku(null, pada("08:00"), pada("08:01")), false);
});

test("notaDariBaris: keluar/tertagih/sisa, umur, lewat tempo, lunas & rusak dibuang, urut tertua", () => {
    const n = notaDariBaris([
        { id: 1, number: "INV/1", transDate: "01/11/2026", dueDate: "15/11/2026", totalAmount: 1_000_000, primeOwing: 400_000 },
        { id: 2, number: "INV/2", transDate: "02/10/2026", dueDate: "01/11/2026", totalAmount: "2000000", primeOwing: "2000000" },
        { id: 3, number: "INV/3", transDate: "05/11/2026", dueDate: null, totalAmount: 500_000, primeOwing: 0.4 }, // lunas (pembulatan)
        { id: 4, number: "RJN/1", transDate: "05/11/2026", totalAmount: -50_000, primeOwing: -50_000 }, // retur
        { id: 5, number: "INV/5", transDate: "tanggal rusak", totalAmount: 1, primeOwing: 1 },
        { id: 1, number: "INV/1", transDate: "01/11/2026", dueDate: "15/11/2026", totalAmount: 1_000_000, primeOwing: 400_000 }, // kembar
    ], "2026-11-16");
    assert.deepEqual(n.map((x) => x.nomor), ["INV/2", "INV/1"]);
    assert.deepEqual(n[0], { id: 2, nomor: "INV/2", tanggal: "2026-10-02", jatuhTempo: "2026-11-01", nilai: 2_000_000, tertagih: 0, sisa: 2_000_000,
        umur: 45, lewatTempo: 15 });
    assert.equal(n[1].tertagih, 600_000);
    assert.equal(n[1].lewatTempo, 1);
    assert.deepEqual(ringkasNota(n), { jumlah: 2, nilai: 3_000_000, tertagih: 600_000, sisa: 2_400_000, umurMaks: 45, lewatTempo: 2 });
    assert.deepEqual(ringkasNota([]), { jumlah: 0, nilai: 0, tertagih: 0, sisa: 0, umurMaks: 0, lewatTempo: 0 });
});

test("periksaTagihan: undefined = tidak diubah, null = kosong, tertagih per nota + cara + foto, tidak tertagih butuh alasan dikenal", () => {
    assert.deepEqual(periksaTagihan(undefined), { tagihan: undefined });
    assert.deepEqual(periksaTagihan(null), { tagihan: null });
    const FOTO = "/api/uploads/form-kontrol/0b5f3c1e-9a7d-4c2b-8e1f-123456789abc.jpg";
    const sah = { status: "tertagih", cara: "tunai", fotoUrl: FOTO, catatan: "  lunas dua ",
        nota: [{ fakturId: 11, nomor: "INV/1", nominal: "150000.456" }, { fakturId: "12", nomor: " INV/2 ", nominal: 50_000 }] };
    assert.deepEqual(periksaTagihan(sah), { tagihan: { status: "tertagih", nominal: 200_000.46, pembayaran: null, cara: "tunai", fotoUrl: FOTO, giroNomor: null,
        giroJatuhTempo: null, catatan: "lunas dua", nota: [{ fakturId: 11, nomor: "INV/1", nominal: 150_000.46 }, { fakturId: 12, nomor: "INV/2", nominal: 50_000 }] } });
    assert.ok("error" in periksaTagihan({ status: "tertagih", nominal: 150_000 }), "bentuk lama tanpa nota ditolak (layar lama)");
    assert.ok("error" in periksaTagihan({ ...sah, nota: [] }));
    assert.ok("error" in periksaTagihan({ ...sah, nota: [{ fakturId: 11, nomor: "INV/1", nominal: 0.004 }] }), "dibulatkan = Rp 0,00 (CHECK DB > 0)");
    assert.ok("error" in periksaTagihan({ ...sah, nota: [{ fakturId: 11, nomor: "INV/1", nominal: 2e10 }] }));
    assert.ok("error" in periksaTagihan({ ...sah, nota: [sah.nota[0], { ...sah.nota[0], nominal: 1 }] }), "nota kembar");
    assert.ok("error" in periksaTagihan({ ...sah, nota: [{ fakturId: -1, nomor: "X", nominal: 1 }] }));
    assert.ok("error" in periksaTagihan({ ...sah, cara: "kripto" }));
    assert.ok("error" in periksaTagihan({ ...sah, fotoUrl: "" }), "foto wajib untuk semua cara (owner 11 Des)");
    assert.ok("error" in periksaTagihan({ ...sah, fotoUrl: "https://contoh.com/a.jpg" }), "hanya unggahan Form Kontrol");
    assert.ok("error" in periksaTagihan({ ...sah, cara: "giro" }), "giro wajib nomor + jatuh tempo");
    assert.ok("error" in periksaTagihan({ ...sah, cara: "giro", giroNomor: "BG 1", giroJatuhTempo: "2026-13-45" }), "tanggal tidak nyata = 400, bukan 500 DB");
    const giro = periksaTagihan({ ...sah, cara: "giro", giroNomor: " BG 123 ", giroJatuhTempo: "20/12/2026" });
    assert.ok("tagihan" in giro && giro.tagihan?.status === "tertagih" && giro.tagihan.giroNomor === "BG 123" && giro.tagihan.giroJatuhTempo === "2026-12-20");
    const tunaiGiro = periksaTagihan({ ...sah, giroNomor: "BG 9", giroJatuhTempo: "2026-12-20" });
    assert.ok("tagihan" in tunaiGiro && tunaiGiro.tagihan?.status === "tertagih" && tunaiGiro.tagihan.giroNomor === null, "nomor BG dibuang bila bukan giro");
    assert.deepEqual(periksaTagihan({ status: "tidak_tertagih", alasan: "JANJI_BAYAR" }),
        { tagihan: { status: "tidak_tertagih", alasan: "JANJI_BAYAR", catatan: null } });
    assert.ok("error" in periksaTagihan({ status: "tidak_tertagih", alasan: "NGARANG" }));
    assert.ok("error" in periksaTagihan({ status: "tidak_tertagih", alasan: "LAINNYA" }), "Lainnya wajib bercatatan");
    assert.ok("tagihan" in periksaTagihan({ status: "tidak_tertagih", alasan: "LAINNYA", catatan: "pemilik sakit" }));
    assert.ok("error" in periksaTagihan({ status: "entah" }));
    assert.ok("error" in periksaTagihan([1]));
    assert.deepEqual(tagihanTokoTutup("R15"), { status: "tidak_tertagih", alasan: "TOKO_TUTUP", catatan: null });
    assert.equal(tagihanTokoTutup("R01"), null);
});

test("cocokNotaToko: nota harus milik toko dan ≤ sisa (+0,50); yang sudah tersimpan dengan nominal sama boleh walau kini lunas", () => {
    const toko = notaDariBaris([{ id: 11, number: "INV/1", transDate: "01/12/2026", totalAmount: 300_000, primeOwing: 100_000 }], "2026-12-11");
    assert.equal(cocokNotaToko([{ fakturId: 11, nomor: "INV/1", nominal: 100_000.5 }], toko), null);
    assert.match(cocokNotaToko([{ fakturId: 11, nomor: "INV/1", nominal: 100_001 }], toko) ?? "", /melebihi sisanya/);
    assert.match(cocokNotaToko([{ fakturId: 99, nomor: "INV/9", nominal: 1 }], toko) ?? "", /bukan nota belum lunas toko ini/);
    const lama = [{ fakturId: 99, nomor: "INV/9", nominal: 5 }];
    assert.equal(cocokNotaToko(lama, toko, lama), null, "simpan ulang sesudah Incaso melunasi");
    assert.ok(cocokNotaToko([{ fakturId: 99, nomor: "INV/9", nominal: 6 }], toko, lama), "nominal diubah = diperiksa lagi");
    assert.match(cocokNotaToko([{ fakturId: 11, nomor: "INV/1", nominal: 60_000 }], toko, [], new Map([[11, 50_000]])) ?? "", /sudah diterima 50\.000 di kunjungan lain dan belum diposting Incaso; yang masih bisa ditagih 50\.000/,
        "dua kunjungan sehari pada nota sama tidak boleh melebihi sisa");
    assert.equal(cocokNotaToko([{ fakturId: 11, nomor: "INV/1", nominal: 50_000 }], toko, [], new Map([[11, 50_000]])), null);
});

test("hasilNotaForm: tertagih per nota, nota lain dibayar, tidak tertagih, tanpa hasil, tidak dikunjungi; kode berakhiran cabang cocok", () => {
    const n = { fakturId: 11, custCode: "C-SAN040", principle: "HEINZ" };
    const k = (x: Partial<KunjunganTagih>): KunjunganTagih => ({ custCode: "C-SAN040", principle: "HEINZ", checkinAt: "2026-12-11T01:00:00Z",
        tagihStatus: null, tagihAlasan: null, tagihNota: null, ...x });
    assert.deepEqual(hasilNotaForm(n, [k({ tagihStatus: "tertagih", tagihNota: [{ fakturId: 11, nomor: "INV/1", nominal: 70_000 }] })]),
        { hasil: "tertagih", nominal: 70_000 });
    assert.deepEqual(hasilNotaForm(n, [k({ custCode: "C-SAN040-HZ", tagihStatus: "tertagih", tagihNota: [{ fakturId: 12, nomor: "INV/2", nominal: 1 }] })]),
        { hasil: "tidak_dibayar" });
    assert.deepEqual(hasilNotaForm(n, [k({ tagihStatus: "tidak_tertagih", tagihAlasan: "JANJI_BAYAR" })]), { hasil: "tidak_tertagih", alasan: "JANJI_BAYAR" });
    assert.deepEqual(hasilNotaForm({ ...n, custCode: "C-SAN040-HZ" }, [k({ tagihStatus: "tidak_tertagih", tagihAlasan: "JANJI_BAYAR" })]),
        { hasil: "tidak_tertagih", alasan: "JANJI_BAYAR" }, "nota tambahan berkode pelanggan, kunjungan berkode JKS");
    assert.deepEqual(hasilNotaForm(n, [k({})]), { hasil: "tidak_dicatat" });
    assert.deepEqual(hasilNotaForm(n, [k({ checkinAt: null })]), { hasil: "tidak_dikunjungi" });
    assert.deepEqual(hasilNotaForm(n, [k({ principle: "KINO NON FOOD" })]), { hasil: "tidak_dikunjungi" }, "principal lain");
    assert.deepEqual(hasilNotaForm({ ...n, principle: "Heinz " }, [k({})]), { hasil: "tidak_dicatat" }, "principal beda huruf/spasi tetap cocok");
});

test("cocokSetoran: dalam sen; cocok persis atau dibulatkan ke atas Rp 100; kurang, lebih, belum setor", () => {
    const t = { tunai: 150_050, transfer: 200_000, giro: 0 };
    assert.equal(cocokSetoran(t, { tunai: 150_050, transfer: 200_000, giro: 0 }).status, "cocok");
    assert.equal(cocokSetoran(t, { tunai: 150_100, transfer: 200_000, giro: 0 }).status, "cocok", "Rp 350.050 -> Rp 350.100");
    const kurang = cocokSetoran(t, { tunai: 100_000, transfer: 200_000, giro: 0 });
    assert.deepEqual(kurang, { status: "kurang", selisih: { tunai: -50_050, transfer: 0, giro: 0, total: -50_050 } });
    assert.equal(cocokSetoran(t, { tunai: 0, transfer: 400_000, giro: 0 }).status, "lebih");
    assert.equal(cocokSetoran(t, null).status, "belum_setor");
    assert.equal(cocokSetoran({ tunai: 0.1, transfer: 0.2, giro: 0 }, { tunai: 0.3, transfer: 0, giro: 0 }).status, "cocok", "tanpa galat floating");
});

test("galatTanggalSalesman: akun salesman hanya hari ini; SPV/Admin (tanpa salesCode) bebas", () => {
    assert.equal(galatTanggalSalesman({ salesCode: "S1" }, "2026-11-16", "2026-11-16"), null);
    assert.equal(galatTanggalSalesman({ salesCode: "S1" }, "2026-11-15", "2026-11-16")?.kode, "TANGGAL_BUKAN_HARI_INI");
    assert.equal(galatTanggalSalesman({ salesCode: "S1" }, "2026-11-17", "2026-11-16")?.status, 409);
    assert.equal(galatTanggalSalesman({}, "2026-11-01", "2026-11-16"), null);
});
