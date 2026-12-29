/* Uji murni mode luring kunjungan (owner 12 Des 2026): waktu perangkat sah, foto luring, antrean -> keadaan kunjungan. */
import assert from "node:assert/strict";
import test from "node:test";
import { fotoLuring, gantiFotoLuring, idFotoLuring, terapkanAntrean, tungguPelengkap, waktuLuring, type ItemLuring } from "./luring";

test("waktuLuring: hanya tanggal kunjungan (WITA) dan tidak di masa depan (toleransi 2 menit)", () => {
    const kini = new Date("2026-12-12T08:00:00Z"); // 16.00 WITA
    assert.equal(waktuLuring("2026-12-12T01:15:00Z", "2026-12-12", kini)?.toISOString(), "2026-12-12T01:15:00.000Z", "09.15 WITA hari itu");
    assert.equal(waktuLuring("2026-12-11T16:00:00Z", "2026-12-12", kini)?.toISOString(), "2026-12-11T16:00:00.000Z", "00.00 WITA = hari itu");
    assert.equal(waktuLuring("2026-12-11T15:59:00Z", "2026-12-12", kini), null, "23.59 WITA kemarin");
    assert.equal(waktuLuring("2026-12-12T08:01:59Z", "2026-12-12", kini)?.toISOString(), "2026-12-12T08:01:59.000Z", "jam ponsel sedikit cepat");
    assert.equal(waktuLuring("2026-12-12T08:03:00Z", "2026-12-12", kini), null, "masa depan");
    for (const v of [undefined, null, "", "bukan tanggal", 123]) assert.equal(waktuLuring(v, "2026-12-12", kini), null);
});

test("foto luring: id dari isian bersarang, diganti url unggahan; yang tak terpetakan tetap", () => {
    const isi = { photoUrl: fotoLuring("a1"), tagihan: { fotoUrl: fotoLuring("b2"), nota: [{ nomor: "INV/1" }] }, lain: [fotoLuring("a1"), "x"] };
    assert.deepEqual(idFotoLuring(isi), ["a1", "b2"]);
    assert.deepEqual(gantiFotoLuring(isi, { a1: "/api/uploads/form-kontrol/a.jpg" }),
        { photoUrl: "/api/uploads/form-kontrol/a.jpg", tagihan: { fotoUrl: fotoLuring("b2"), nota: [{ nomor: "INV/1" }] }, lain: ["/api/uploads/form-kontrol/a.jpg", "x"] });
    assert.equal(isi.photoUrl, fotoLuring("a1"), "masukan tidak diubah");
});

const item = (jalur: ItemLuring["jalur"], body: Record<string, unknown>): ItemLuring => ({ id: jalur, kunci: "k", jalur, body, dibuatPada: "2026-12-12T01:00:00.000Z" });

test("terapkanAntrean: check-in, status + tagih, check-out di atas keadaan server (atau tanpa baris)", () => {
    const ao = terapkanAntrean(null, [
        item("checkin", { photoUrl: fotoLuring("a"), waktuPerangkat: "2026-12-12T01:05:00.000Z" }),
        item("ao-control", { status: "not_order", noOrderReasonCode: "R01", noOrderNote: "stok", tagihan: { status: "tertagih", nominal: 5, nota: [{ fakturId: 1, nomor: "I", nominal: 5 }],
            cara: "tunai", fotoUrl: fotoLuring("b"), giroNomor: null, giroJatuhTempo: null, catatan: null } }),
        item("checkout", { photoUrl: fotoLuring("c") }),
    ]);
    assert.equal(ao?.checkinAt, "2026-12-12T01:05:00.000Z");
    assert.equal(ao?.checkinPhotoUrl, fotoLuring("a"));
    assert.equal(ao?.status, "not_order");
    assert.equal(ao?.noOrderReasonCode, "R01");
    assert.equal(ao?.tagihStatus, "tertagih");
    assert.equal(ao?.tagihFotoUrl, fotoLuring("b"));
    assert.equal(ao?.checkoutAt, "2026-12-12T01:00:00.000Z", "tanpa waktu perangkat = waktu antre");
    const server = { id: "a1", status: "ordered", tagihStatus: "tidak_tertagih", tagihAlasan: "UANG_BELUM_ADA", checkinAt: "x" };
    const t = terapkanAntrean(server, [item("ao-control", { status: "not_order", noOrderReasonCode: "R15" })]);
    assert.equal(t?.tagihStatus, "tidak_tertagih", "tanpa kunci tagihan = tagihan server tidak diubah");
    assert.equal(t?.id, "a1");
    assert.equal(server.status, "ordered", "masukan tidak diubah");
    assert.equal(terapkanAntrean(server, [item("ao-control", { status: "ordered", tagihan: null })])?.tagihStatus, null, "tagihan null = dihapus");
    assert.equal(terapkanAntrean(null, []), null);
    // Item super dan hasil Order yang masih di ponsel: layar yang dibuka ulang tidak menanyakannya lagi.
    const jawab = [{ kodeBarang: "A", ditawarkan: true, dipesan: true, alasan: null, catatan: null }];
    const o = terapkanAntrean({ status: "not_visited" } as { status: string; itemSuperIsi?: unknown; orderDicatatPada?: string | null; invoiceNumber?: string },
        [item("tawaran", { itemSuper: jawab }), item("ao-control", { status: "ordered", nomorOrderPrincipal: "SO-7" })]);
    const p = terapkanAntrean({ status: "not_visited" } as { status: string; teleponIsi?: unknown }, [item("telepon", { belum: "tidak_mau" }), item("telepon", { nomor: "081234567801" })]);
    assert.deepEqual(p?.teleponIsi, { nomor: "081234567801", belum: null }, "jawaban telepon terakhir yang dipakai");
    assert.deepEqual([o?.itemSuperIsi, o?.orderDicatatPada, o?.invoiceNumber], [jawab, "2026-12-12T01:00:00.000Z", "SO-7"]);
});

test("tungguPelengkap: data pelengkap yang macet tidak menahan layar; yang tiba tepat waktu dipakai", async () => {
    const macet = new Promise<string>(() => {}), wajib = Promise.resolve("data toko");
    assert.equal(await tungguPelengkap(wajib, macet, null, 20), null);
    assert.equal(await tungguPelengkap(wajib, new Promise((ok) => setTimeout(() => ok("saran"), 5)), null, 200), "saran");
    // Batas dihitung sejak data wajib tiba, bukan sejak permintaan dikirim: sinyal lambat merata tidak membuang pelengkapnya.
    assert.equal(await tungguPelengkap(new Promise((ok) => setTimeout(ok, 60)), new Promise((ok) => setTimeout(() => ok("stok"), 70)), null, 40), "stok");
});
