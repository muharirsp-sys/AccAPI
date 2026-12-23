/* Fiori S6b Finance: keputusan murni layar — izin di satu fungsi, status transfer ≠ posting, kunci baris, "tidak ada" ≥ 2 menit,
 * penyaring catatan lama. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { AKUN_DISKON_SAH, LABEL_POSTING, alasanCbd, alasanFaktur, alasanTransfer, alasanUlangCbd, bagiCbd, bedaPengajuan, cocokCbd, tanggalCbd, jurnalLebihBayar, nilaiCek, potongKelompok, alasanTidakAda, catatanPosting, izinFinance, kodeTampil, kunciBaris, lepasKunciLokal, saringCatatan, rencanaPelunasan, ruteBankPanin, statusPosting, statusTransfer, tandaSelesai, type AttemptFinance } from "./finance-ui.ts";
import { normalizePurchasePaymentPayload, periksaTerhadapSisa } from "./accurate-write-attempt.ts";

const attempt = (over: Partial<AttemptFinance>): AttemptFinance => ({
    attemptId: "a1", state: "unknown", status: "unknown", stale: false, accurateNumber: "", actorName: "Finance A", clientRef: "K1", targetDbId: "DB-1",
    ageSeconds: 30, createdAt: "2026-10-10T01:00:00.000Z", updatedAt: "2026-10-10T01:00:00.000Z", createdAtWita: "2026-10-10 09:00:00", updatedAtWita: "2026-10-10 09:00:00", message: "", ...over,
});

/** Pemegang kunci Finance lengkap sesudah RBAC_S7_1C_KUNCI.sql (kunci lama + kunci baru S7-1c). */
const PENUH = ["finance.view", "finance.update", "finance.resolve_unknown", "finance.post_accurate", "finance.upload_proof", "finance.transfer", "finance.export"];

test("S7-1c: posting = update ∧ post_accurate ∧ upload_proof ∧ transfer; status = update ∧ transfer; ekspor = view ∧ export; tujuan tetap update", () => {
    const tanpa = (k: string) => izinFinance(new Set(PENUH.filter((x) => x !== k)));
    for (const k of ["finance.update", "finance.post_accurate", "finance.upload_proof", "finance.transfer"]) assert.ok(tanpa(k).posting, `posting tanpa ${k}`);
    assert.ok(tanpa("finance.transfer").status, "status tanpa transfer");
    assert.equal(tanpa("finance.post_accurate").status, undefined, "status tidak butuh post_accurate");
    assert.equal(tanpa("finance.transfer").tujuan, undefined, "tujuan (mapping) tetap finance.update");
    assert.ok(tanpa("finance.upload_proof").bukti && !tanpa("finance.upload_proof").status, "bukti = upload_proof sendiri");
    assert.ok(tanpa("finance.export").ekspor, "ekspor tanpa export");
    assert.ok(tanpa("finance.view").ekspor, "ekspor tanpa view");
    for (const k of ["finance.post_accurate", "finance.transfer", "finance.export"]) {
        for (const v of Object.values(tanpa(k))) assert.doesNotMatch(v ?? "", /finance\.|post_accurate|upload_proof/, "tanpa nama kunci mentah");
    }
});

test("izin: satu fungsi; tanpa kunci = alasan terlihat tanpa nama kunci mentah", () => {
    const semua = izinFinance(new Set(PENUH));
    assert.deepEqual(semua, { posting: undefined, tujuan: undefined, status: undefined, bukti: undefined, selesaikan: undefined, ekspor: undefined });
    const lihat = izinFinance(new Set(["finance.view", "finance.export"]));
    for (const k of ["posting", "tujuan", "status", "bukti", "selesaikan"] as const) {
        assert.ok(lihat[k], `${k} harus nonaktif tanpa izin ubah/selesaikan`);
        assert.doesNotMatch(lihat[k]!, /finance\.|resolve_unknown|\.update/, `${k} menyebut kunci mentah`);
    }
    assert.equal(lihat.ekspor, undefined);
    // D-14: penyelesai tanpa izin ubah tetap bisa menyelesaikan, tetapi tidak memposting.
    const penyelesai = izinFinance(new Set(["finance.view", "finance.resolve_unknown"]));
    assert.equal(penyelesai.selesaikan, undefined);
    assert.ok(penyelesai.posting);
    assert.ok(izinFinance(new Set()).ekspor);
});

test("status transfer dipisah dari status posting", () => {
    assert.deepEqual(statusTransfer("Sudah Transfer", "2026-10-06"), { label: "Ditransfer 06/10/2026", tone: "pos" });
    assert.equal(statusTransfer("Ajukan Ulang").tone, "warn");
    assert.equal(statusTransfer("").label, "Belum transfer");
});

const MILIK = { key: "K1", dbId: "DB-1" };

test("status posting: attempt sending segar = sedang; basi/unknown = tidak pasti; posted server tanpa catatan = catatan tertinggal", () => {
    assert.equal(statusPosting({ accurate_post_status: "" }, attempt({ status: "sending", state: "sending" }), MILIK).kode, "sedang");
    assert.equal(statusPosting({ accurate_post_status: "" }, attempt({ status: "stale", state: "sending", stale: true }), MILIK).kode, "tidak_pasti");
    assert.equal(statusPosting({ accurate_post_status: "unknown" }, null, MILIK).kode, "tidak_pasti");
    assert.equal(statusPosting({ accurate_post_status: "failed" }, attempt({ status: "unknown" }), MILIK).kode, "tidak_pasti", "attempt tidak pasti mengalahkan gagal");
    assert.deepEqual(statusPosting({ accurate_post_status: "posted", accurate_purchase_payment_number: "PP/1" }, null, MILIK), { kode: "terposting", nomor: "PP/1", catatanTertinggal: false });
    assert.deepEqual(statusPosting({ accurate_post_status: "" }, attempt({ status: "posted", state: "posted", accurateNumber: "PP/2" }), MILIK), { kode: "terposting", nomor: "PP/2", catatanTertinggal: true });
    assert.equal(statusPosting({ accurate_post_status: "failed" }, null, MILIK).kode, "gagal");
    assert.equal(statusPosting({ accurate_post_status: "skipped" }, null, MILIK).kode, "belum");
});

test("A-3: attempt posted hanya milik record (clientRef) & database sesi yang sama; selain itu tidak pasti", () => {
    const posted = attempt({ status: "posted", state: "posted", accurateNumber: "PP/2" });
    assert.equal(statusPosting({}, posted, MILIK).kode, "terposting");
    assert.equal(statusPosting({}, posted, { key: "K2", dbId: "DB-1" }).kode, "tidak_pasti", "record lain dengan himpunan faktur sama");
    assert.equal(statusPosting({}, posted, { key: "K1", dbId: "DB-9" }).kode, "tidak_pasti", "database sesi lain");
    assert.equal(statusPosting({}, posted, { key: "K1", dbId: "" }).kode, "tidak_pasti", "database sesi tidak terbaca");
    assert.equal(statusPosting({}, attempt({ status: "posted", state: "posted", clientRef: "" }), MILIK).kode, "tidak_pasti");
    assert.equal(statusPosting({ accurate_post_status: "posted" }, posted, { key: "K2", dbId: "DB-9" }).kode, "terposting", "catatan Finance record ini tetap berlaku");
});

test("B-3: status posting server tak terbaca = 'tidak terbaca' (bukan 'belum'); catatan Finance posted/unknown tetap berlaku; mengunci", () => {
    const tak = { ...MILIK, terbaca: false };
    assert.equal(statusPosting({ accurate_post_status: "" }, null, tak).kode, "tak_terbaca");
    assert.equal(statusPosting({ accurate_post_status: "failed" }, null, tak).kode, "tak_terbaca");
    assert.equal(statusPosting({ accurate_post_status: "posted", accurate_purchase_payment_number: "PP/1" }, null, tak).kode, "terposting");
    assert.equal(statusPosting({ accurate_post_status: "unknown" }, null, tak).kode, "tidak_pasti");
    assert.equal(LABEL_POSTING.tak_terbaca.label, "Status posting tidak terbaca");
    const izin = izinFinance(new Set(PENUH));
    const k = kunciBaris({ posting: { kode: "tak_terbaca", nomor: "", catatanTertinggal: false }, izin });
    assert.match(k.posting!, /tidak terbaca/);
    assert.match(k.status!, /tidak terbaca/);
    assert.equal(kodeTampil("tak_terbaca", true), "tidak_pasti");
});

test("kunci baris: terposting/tidak pasti/sedang/data usang mengunci; gagal jelas boleh dikirim ulang", () => {
    const izin = izinFinance(new Set(PENUH));
    const k = (kode: Parameters<typeof kunciBaris>[0]["posting"]["kode"], over: Partial<Parameters<typeof kunciBaris>[0]> = {}) =>
        kunciBaris({ posting: { kode, nomor: "", catatanTertinggal: false }, izin, ...over });
    assert.match(k("terposting").posting!, /Sudah terposting/);
    assert.match(k("terposting").status!, /tidak bisa dikembalikan/);
    // Alasan tampil ke pengguna: tanpa kode BL mentah.
    for (const kode of ["belum", "sedang", "terposting", "tidak_pasti", "gagal", "tak_terbaca"] as const) {
        for (const alasan of Object.values(k(kode))) if (alasan) assert.doesNotMatch(alasan, /BL-\d/, `${kode}: ${alasan}`);
    }
    assert.match(k("tidak_pasti").posting!, /tidak pasti/);
    assert.match(k("tidak_pasti").status!, /selesaikan dulu/);
    assert.equal(k("tidak_pasti").selesaikan, undefined);
    assert.match(k("sedang").posting!, /Sedang diposting/);
    assert.match(k("sedang").selesaikan!, /Hanya untuk|Sedang/);
    assert.deepEqual(k("gagal"), { posting: undefined, status: undefined, selesaikan: "Hanya untuk posting tidak pasti.", tujuan: undefined });
    assert.match(k("belum", { kunciLokal: true }).posting!, /tidak pasti/, "hasil tidak pasti di tab ini mengunci sampai diselesaikan");
    assert.equal(k("belum", { sumber: "Data gagal dimuat ulang." }).posting, "Data gagal dimuat ulang.");
    assert.equal(kunciBaris({ posting: { kode: "terposting", nomor: "PP/2", catatanTertinggal: true }, izin }).posting, undefined, "catatan tertinggal boleh dicatat");
    const tanpaIzin = kunciBaris({ posting: { kode: "belum", nomor: "", catatanTertinggal: false }, izin: izinFinance(new Set(["finance.view"])) });
    assert.ok(tanpaIzin.posting && tanpaIzin.status && tanpaIzin.tujuan);
});

test("A-2/B-2: kunci lokal hanya untuk belum/gagal — hasil terposting (catatan tertinggal) tetap bisa dicatat di tab yang sama", () => {
    const izin = izinFinance(new Set(PENUH));
    assert.equal(kodeTampil("belum", true), "tidak_pasti");
    assert.equal(kodeTampil("gagal", true), "tidak_pasti");
    for (const kode of ["terposting", "sedang", "tidak_pasti", "belum"] as const) assert.equal(kodeTampil(kode, false), kode);
    assert.equal(kodeTampil("terposting", true), "terposting");
    assert.equal(kodeTampil("sedang", true), "sedang");
    const tertinggal = kunciBaris({ posting: { kode: "terposting", nomor: "PP/2", catatanTertinggal: true }, izin, kunciLokal: true });
    assert.equal(tertinggal.posting, undefined, "Catat hasil posting tidak boleh buntu karena kunci lokal");
    assert.match(tertinggal.selesaikan!, /Hanya untuk posting tidak pasti/);
    assert.match(kunciBaris({ posting: { kode: "gagal", nomor: "", catatanTertinggal: false }, izin, kunciLokal: true }).posting!, /tidak pasti/);
});

test("Putaran 2 B-1: catatan Finance unknown + attempt posted milik sendiri — Catat hasil posting hanya bagi pemegang izin selesaikan", () => {
    const posted = attempt({ status: "posted", state: "posted", accurateNumber: "PP/2" });
    const tidakPasti = statusPosting({ accurate_post_status: "unknown" }, posted, MILIK);
    assert.equal(tidakPasti.kode, "terposting");
    assert.equal(tidakPasti.catatanTertinggal, true);
    const tanpaSelesai = kunciBaris({ posting: tidakPasti, izin: izinFinance(new Set(PENUH.filter((k) => k !== "finance.resolve_unknown"))) });
    assert.match(tanpaSelesai.posting!, /^Catatan Finance pengajuan ini masih Tidak pasti/);
    assert.doesNotMatch(tanpaSelesai.posting!, /finance\.|resolve_unknown/, "tanpa kunci mentah");
    assert.doesNotMatch(tanpaSelesai.posting!, /tekan/i, "tidak menyuruh menekan tombol yang ditolak");
    const finance = izinFinance(new Set(PENUH));
    assert.equal(kunciBaris({ posting: tidakPasti, izin: finance }).posting, undefined, "Finance boleh mencatat");
    // Catatan Finance kosong (bukan unknown): pencatatan posted tidak butuh izin selesaikan.
    const kosong = statusPosting({ accurate_post_status: "" }, posted, MILIK);
    assert.equal(kunciBaris({ posting: kosong, izin: izinFinance(new Set(PENUH.filter((k) => k !== "finance.resolve_unknown"))) }).posting, undefined);
    // Galat server yang memuat nama kunci izin tidak menampilkannya.
    assert.equal(saringCatatan("Penyelesaian status posting TIDAK PASTI hanya untuk kewenangan Finance (finance.resolve_unknown)."),
        "Penyelesaian status posting TIDAK PASTI hanya untuk kewenangan Finance.");
});

test("'Tidak ada di Accurate' hanya setelah percobaan basi ≥ 2 menit; tanpa attempt server boleh", () => {
    assert.equal(alasanTidakAda(null, 0), undefined);
    assert.equal(alasanTidakAda(attempt({ stale: true, ageSeconds: 10 }), 0), undefined);
    assert.match(alasanTidakAda(attempt({ ageSeconds: 30 }), 0)!, /2 menit/);
    assert.equal(alasanTidakAda(attempt({ ageSeconds: 30 }), 95), undefined, "umur bertambah sejak dimuat");
    // Dibuat 10 menit lalu tetapi DIUBAH 30 detik lalu (mis. sending → unknown): server menghitung basi dari updatedAt.
    const baruDiubah = attempt({ ageSeconds: 600, updatedAt: "2026-10-10T01:09:30.000Z" });
    assert.match(alasanTidakAda(baruDiubah, 0)!, /2 menit/);
    assert.equal(alasanTidakAda(baruDiubah, 95), undefined);
    assert.match(alasanTidakAda(attempt({ ageSeconds: 600, updatedAt: "" }), 0)!, /2 menit/, "updatedAt tak terbaca = dianggap baru berubah");
});

test("catatan lama disaring: tanpa 'Coba lagi' dan tanpa alamat server lokal", () => {
    assert.equal(saringCatatan("Accurate tidak merespons dalam 30 detik (timeout). Coba lagi."), "Accurate tidak merespons dalam 30 detik (timeout).");
    assert.equal(saringCatatan("Koneksi ke backend Python gagal. Pastikan localhost:8000 aktif."), "Koneksi ke backend Python gagal. Pastikan server aktif.");
    assert.equal(saringCatatan("gagal http://localhost:8000/payments/x"), "gagal server");
    // Ajakan di tengah kalimat: seluruh kalimat itu dibuang (dulu tersisa potongan "Gagal menyimpan; nanti setelah …").
    assert.equal(saringCatatan("Gagal menyimpan; coba lagi nanti setelah server pulih. Data lain aman."), "Data lain aman.");
    assert.equal(saringCatatan("Status posting tidak bisa dibaca dari database. Coba lagi."), "Status posting tidak bisa dibaca dari database.");
    // Putaran 2 B-5: alamat lokal disaring DULU — kalau tidak, titik di "127.0.0.1" memotong kalimat dan tersisa "127.0.0.".
    assert.equal(saringCatatan("127.0.0.1:8000, coba lagi"), "");
    assert.equal(saringCatatan("Server diam. Gagal menghubungi 127.0.0.1:8000, coba lagi."), "Server diam.");
    assert.equal(saringCatatan("Percobaan yang dicoba lagi tetap tercatat."), "Percobaan yang dicoba lagi tetap tercatat.", "'dicoba lagi' bukan ajakan");
    // Audit desain 001 No 30: kode status dari catatan lama tidak tampil; kalimatnya tetap.
    assert.equal(saringCatatan("Command posting menolak sebelum kirim (HTTP 409)."), "Command posting menolak sebelum kirim.");
    const n = catatanPosting("tidak_pasti", "Accurate tidak merespons (timeout). Coba lagi.", "failed");
    assert.match(n, /^TIDAK PASTI/);
    assert.doesNotMatch(n, /Coba lagi/);
    assert.match(catatanPosting("gagal", "dicek manual: tidak ada di Accurate", "failed"), /Boleh diposting ulang/);
});

test("B-5: baris dibaca ulang sebelum tulis — nilai/faktur/status berubah atau hilang = batal", () => {
    const p = { total_nilai: 1500, status_pembayaran: "Belum Transfer", accurate_post_status: "", detail_invoices: [{ invoiceNo: "A", paymentAmount: 1000 }, { invoiceNo: "B", paymentAmount: 500 }] };
    assert.equal(bedaPengajuan(p, { ...p, detail_invoices: [...p.detail_invoices].reverse() }), undefined, "urutan faktur tidak berpengaruh");
    assert.equal(bedaPengajuan(p, undefined), "pengajuan tidak ada lagi di daftar");
    assert.equal(bedaPengajuan(p, { ...p, total_nilai: 1400 }), "nilai dibayar");
    assert.equal(bedaPengajuan(p, { ...p, detail_invoices: [{ invoiceNo: "A", paymentAmount: 1000 }, { invoiceNo: "C", paymentAmount: 500 }] }), "faktur atau nilainya");
    assert.equal(bedaPengajuan(p, { ...p, detail_invoices: [{ invoiceNo: "A", paymentAmount: 900 }, { invoiceNo: "B", paymentAmount: 600 }] }), "faktur atau nilainya");
    const bagi = (rinci: Record<string, number>) => ({ ...p, detail_invoices: p.detail_invoices.map((d) => ({ ...d, potonganRinci: rinci })) });
    assert.equal(bedaPengajuan(bagi({ klaim: 5 }), bagi({ klaim: 3, pembelian: 2 })), "pembagian potongan");
    assert.equal(bedaPengajuan(bagi({ klaim: 3, pembelian: 2 }), bagi({ pembelian: 2, klaim: 3 })), undefined, "urutan jenis tidak berpengaruh");
    assert.equal(bedaPengajuan(p, { ...p, status_pembayaran: "Ajukan Ulang" }), "status transfer");
    assert.equal(bedaPengajuan(p, { ...p, accurate_post_status: "unknown" }), "status posting");
});

test("A-6: query /attempts dipotong per 100 kelompok DAN per panjang karakter; urutan tetap", () => {
    assert.deepEqual(potongKelompok([]), []);
    const kecil = Array.from({ length: 250 }, (_, i) => `invoices=I${i}`);
    assert.deepEqual(potongKelompok(kecil).map((x) => x.length), [100, 100, 50]);
    const panjang = Array.from({ length: 10 }, () => `invoices=${"X".repeat(2500)}`); // 2509 karakter per kelompok
    const bagian = potongKelompok(panjang);
    assert.deepEqual(bagian.map((x) => x.length), [2, 2, 2, 2, 2]);
    for (const b of bagian) assert.ok(b.map((i) => panjang[i]).join("&").length <= 6000);
    assert.deepEqual(bagian.flat(), panjang.map((_, i) => i), "urutan & kelengkapan");
    assert.deepEqual(potongKelompok([`invoices=${"Y".repeat(7000)}`, "invoices=A"]), [[0], [1]], "kelompok raksasa dikirim sendiri");
});

test("faktur kosong/BELUM ADA menahan posting", () => {
    assert.equal(alasanFaktur([{ invoiceNo: "INV-1" }]), undefined);
    assert.match(alasanFaktur([{ invoiceNo: "INV-1" }, { invoiceNo: "belum ada" }, { invoiceNo: " " }])!, /^2 faktur/);
    assert.ok(alasanFaktur([]));
});

test("Putaran 2 B-4: kunci lokal lepas hanya bila muat ulang menunjukkan status FINAL baru (terposting / diselesaikan sesudah dikunci)", () => {
    const tanpa = { accurate_post_resolution: null };
    const tanda = tandaSelesai(tanpa);
    const st = (kode: Parameters<typeof kodeTampil>[0], catatanTertinggal = false) => ({ kode, nomor: "", catatanTertinggal });
    assert.equal(lepasKunciLokal(tanpa, st("terposting"), tanda), true, "catatan Finance terposting");
    assert.equal(lepasKunciLokal(tanpa, st("terposting", true), tanda), false, "catatan tertinggal belum final");
    for (const kode of ["belum", "gagal", "tidak_pasti", "sedang", "tak_terbaca"] as const) assert.equal(lepasKunciLokal(tanpa, st(kode), tanda), false, kode);
    const selesai = { accurate_post_resolution: { to: "failed", by: "u|finance|b", at: "2026-10-10 09:00:00", note: "dicek manual: tidak ditemukan" } };
    assert.equal(lepasKunciLokal(selesai, st("gagal"), tanda), true, "diselesaikan orang lain sebagai tidak ada");
    assert.equal(lepasKunciLokal(selesai, st("gagal"), tandaSelesai(selesai)), false, "penyelesaian LAMA (sudah ada saat dikunci) bukan bukti");
    assert.equal(lepasKunciLokal(selesai, st("tidak_pasti"), tanda), false, "masih tidak pasti");
});

test("tahap 3: rencana pelunasan = faktur lunas penuh (bayar + potongan berakun + selisih pembulatan), nilai cek = uang transfer", () => {
    // Pola Accurate nyata (nilai rekaan): sisa 6 desimal, transfer bulat sen -> sisanya diskon 600136 berdesimal sama.
    const r = rencanaPelunasan([{ invoiceNo: "LPB/2610/UJI0063", paymentAmount: 12_345_641.88 }], [{ number: "lpb/2610/uji0063", sisa: 12_345_678.626724, vendorNo: "S-UJI", branchId: 850, branchName: "CABANG A" }]);
    assert.ok(r.ok);
    assert.equal(r.vendorNo, "S-UJI");
    assert.equal(r.chequeAmount, 12_345_641.88);
    assert.deepEqual(r.detailInvoice, [{ invoiceNo: "LPB/2610/UJI0063", paymentAmount: 12_345_678.626724, detailDiscount: [{ accountNo: "600136", amount: 36.746724, discountNotes: "Selisih Pembulatan" }] }]);
    // Potongan klaim (akun 110507, catatan dari keterangan) + faktur kedua tanpa selisih: tanpa detailDiscount sama sekali.
    const k = rencanaPelunasan([
        { invoiceNo: "LPB/A1", paymentAmount: 9_000_000, potongan: 1_000_000, potonganRinci: { klaim: 1_000_000 }, catatan: "Klaim display Okt" },
        { invoiceNo: "LPB/A2", paymentAmount: 500_000 },
    ], [{ number: "LPB/A1", sisa: 10_000_000, vendorNo: "S-X", branchId: 850, branchName: "CABANG A" }, { number: "LPB/A2", sisa: 500_000, vendorNo: "S-X", branchId: 850, branchName: "CABANG A" }]);
    assert.ok(k.ok);
    assert.equal(k.chequeAmount, 9_500_000);
    assert.deepEqual(k.detailInvoice, [
        { invoiceNo: "LPB/A1", paymentAmount: 10_000_000, detailDiscount: [{ accountNo: "110507", amount: 1_000_000, discountNotes: "Klaim display Okt" }] },
        { invoiceNo: "LPB/A2", paymentAmount: 500_000 },
    ]);
    const pembelian = rencanaPelunasan([{ invoiceNo: "B", paymentAmount: 90, potongan: 10, potonganRinci: { pembelian: 10 } }], [{ number: "B", sisa: 100, vendorNo: "S", branchId: 850, branchName: "CABANG A" }]);
    assert.ok(pembelian.ok && pembelian.detailInvoice[0].detailDiscount?.[0].accountNo === "710005");
    // Lebih bayar sangat kecil: bayar disesuaikan ke sisa (sisa Accurate 6 desimal).
    const lebih = rencanaPelunasan([{ invoiceNo: "C", paymentAmount: 1_000_001 }], [{ number: "C", sisa: 1_000_000.998, vendorNo: "S", branchId: 850, branchName: "CABANG A" }]);
    assert.ok(lebih.ok && lebih.detailInvoice[0].paymentAmount === 1_000_000.998 && !lebih.detailInvoice[0].detailDiscount && lebih.chequeAmount === 1_000_000.998);
    assert.equal(lebih.lebihBayar, 0); // di bawah 1 sen: tidak dijurnal
});

test("owner 15 Des 2026: klaim DAN potongan pembelian dalam satu faktur = dua diskon berakun, jumlahnya tepat potongan; lolos pemeriksaan server", () => {
    const r = rencanaPelunasan([{ invoiceNo: "LPB/A1", paymentAmount: 8_500_000, potongan: 1_500_000, potonganRinci: { klaim: 1_000_000, pembelian: 500_000 }, catatan: "Klaim display Nov" }],
        [{ number: "LPB/A1", sisa: 10_000_000.25, vendorNo: "S-X", branchId: 850, branchName: "CABANG A" }]);
    assert.ok(r.ok);
    assert.equal(r.chequeAmount, 8_500_000);
    assert.deepEqual(r.detailInvoice[0].detailDiscount, [
        { accountNo: "110507", amount: 1_000_000, discountNotes: "Piutang Claim Principal: Klaim display Nov" },
        { accountNo: "710005", amount: 500_000, discountNotes: "Potongan Pembelian: Klaim display Nov" },
        { accountNo: "600136", amount: 0.25, discountNotes: "Selisih Pembulatan" },
    ]);
    assert.deepEqual(r.baris[0].rincian.map((x) => [x.no, x.jumlah]), [["110507", 1_000_000], ["710005", 500_000]]);
    const server = normalizePurchasePaymentPayload([{ bankNo: "110109", vendorNo: r.vendorNo, chequeAmount: r.chequeAmount, branchId: r.branchId, transDate: "15/12/2026", chequeDate: "15/12/2026", paymentMethod: "BANK_TRANSFER", description: "uji", detailInvoice: r.detailInvoice }]);
    assert.ok("item" in server, JSON.stringify(server));
    // Pecahan sen hasil pembagian proporsional: jumlah baris diskon tetap = potongan dibulatkan sen, jadi tidak pernah melebihi sisa.
    const s = rencanaPelunasan([{ invoiceNo: "P", paymentAmount: 200 / 3, potongan: 100 / 3, potonganRinci: { klaim: 16.67, pembelian: 100 / 3 - 16.67 } }], [{ number: "P", sisa: 100, vendorNo: "S", branchId: 850, branchName: "CABANG A" }]);
    assert.ok(s.ok);
    assert.deepEqual(s.baris[0].rincian.map((x) => x.jumlah), [16.67, 16.66]);
});

test("owner 16 Des 2026: invoice dibulatkan ke rupiah penuh (lebih di bawah Rp 1) = nilai pelunasan mengikuti sisa faktur, lolos pemeriksaan server", () => {
    const a = (number: string, sisa: number) => ({ number, sisa, vendorNo: "S-X", branchId: 850, branchName: "CABANG A" });
    // Nilai rekaan: A lebih 0,85; B kurang 0,24 (pembulatan 600136).
    const faktur = [
        { invoiceNo: "A", paymentAmount: 900_000.4, potongan: 100_000.6, potonganRinci: { klaim: 90_000.6, pembelian: 10_000 } },
        { invoiceNo: "B", paymentAmount: 450_000, potongan: 50_000, potonganRinci: { klaim: 50_000 } },
    ];
    const sisa = [a("A", 1_000_000.15), a("B", 500_000.24)];
    const r = rencanaPelunasan(faktur, sisa);
    assert.ok(r.ok);
    assert.deepEqual(r.baris.map((x) => [x.bayar, x.potongan, x.pembulatan]), [[899_999.55, 100_000.6, 0], [450_000, 50_000, 0.24]]);
    assert.equal(r.chequeAmount, 1_349_999.55);
    assert.equal(r.lebihBayar, 0.85);
    const server = normalizePurchasePaymentPayload([{ bankNo: "110109", vendorNo: r.vendorNo, branchId: r.branchId, chequeAmount: r.chequeAmount, transDate: "16/12/2026", chequeDate: "16/12/2026", paymentMethod: "BANK_TRANSFER", description: "uji", detailInvoice: r.detailInvoice }]);
    assert.ok("item" in server, JSON.stringify(server));
    assert.equal(periksaTerhadapSisa(server.item, sisa), undefined);
});

test("owner 16 Des 2026: lebih bayar sampai Rp 10.000 per faktur = lunas sebesar sisa, kelebihan + pembulatan faktur lain tepat uang yang ditransfer", () => {
    // Nilai rekaan: A lebih 36,2568; B kurang 5,174 (600136); C lebih 9.999,9.
    const sisa = [["A", 840_556.7432], ["B", 127_637.174], ["C", 232_679.1]].map(([number, n]) => ({ number: String(number), sisa: Number(n), vendorNo: "S-X", branchId: 850, branchName: "CABANG A" }));
    const r = rencanaPelunasan([{ invoiceNo: "A", paymentAmount: 840_592.99999997, potongan: 2.98e-8, potonganRinci: {} }, { invoiceNo: "B", paymentAmount: 127_632 }, { invoiceNo: "C", paymentAmount: 242_679 }], sisa);
    assert.ok(r.ok);
    assert.deepEqual(r.detailInvoice.map((d) => d.paymentAmount), sisa.map((x) => x.sisa)); // tidak pernah melunasi lebih dari sisa
    assert.deepEqual(r.baris.map((x) => [x.lebih, x.pembulatan]), [[36.2568, 0], [0, 5.174], [9_999.9, 0]]);
    assert.equal(r.lebihBayar, 10_036.1568);
    assert.equal(Math.round((r.chequeAmount + r.lebihBayar) * 1e6) / 1e6, 1_210_904);
    const server = normalizePurchasePaymentPayload([{ bankNo: "110109", vendorNo: r.vendorNo, branchId: r.branchId, chequeAmount: r.chequeAmount, transDate: "16/12/2026", chequeDate: "16/12/2026", paymentMethod: "BANK_TRANSFER", description: "uji", detailInvoice: r.detailInvoice }]);
    assert.ok("item" in server, JSON.stringify(server));
    assert.equal(periksaTerhadapSisa(server.item, sisa), undefined);
});

test("16 Des 2026: nilai cek persis 6 desimal (tidak pernah melebihi jumlah pelunasan) dan kelebihan transfer = baris jurnal Finance", () => {
    // Bentuk pengajuan yang ditolak Accurate (nilai rekaan): potongan terbagi proporsional, sisa faktur 5 desimal, invoice dibulatkan.
    const sisa = [{ number: "A", sisa: 1_572_799.14976, vendorNo: "S-X", branchId: 850, branchName: "CABANG A" }, { number: "B", sisa: 5_300_016.23968, vendorNo: "S-X", branchId: 850, branchName: "CABANG A" }];
    const faktur = [
        { invoiceNo: "A", paymentAmount: 872_800.126140634, potongan: 699_999.873859366, potonganRinci: { klaim: 699_999.873859366 } },
        { invoiceNo: "B", paymentAmount: 3_300_015.873859366, potongan: 2_000_000.126140634, potonganRinci: { klaim: 2_000_000.126140634 } },
    ];
    const r = rencanaPelunasan(faktur, sisa);
    assert.ok(r.ok);
    assert.equal(r.chequeAmount, 4_172_815.14976); // dulu 4.172.815,15 = lebih 0,00024 -> "Nilai Pembayaran melebihi total pembayaran!"
    assert.equal(r.lebihBayar, 0.85024);
    assert.equal(Math.round((r.chequeAmount + r.lebihBayar) * 1e6) / 1e6, 4_172_816); // tepat uang yang ditransfer
    assert.equal(jurnalLebihBayar(r.lebihBayar, "110109"), "Jurnal Umum Rp 0,85024: debit 210101 Utang Usaha IDR, kredit 110109");
    const kirim = (chequeAmount: number) => normalizePurchasePaymentPayload([{ bankNo: "110109", vendorNo: r.vendorNo, branchId: r.branchId, chequeAmount, transDate: "16/12/2026", chequeDate: "16/12/2026", paymentMethod: "BANK_TRANSFER", description: "uji", detailInvoice: r.detailInvoice }]);
    const server = kirim(r.chequeAmount);
    assert.ok("item" in server, JSON.stringify(server));
    assert.equal(periksaTerhadapSisa(server.item, sisa), undefined);
    // Server menolak nilai cek yang dibulatkan SEBELUM klaim (mis. tab lama), jadi pengajuan tidak terkunci.
    assert.match(String((kirim(4_172_815.15) as { error?: string }).error), /chequeAmount/);
    // Banyak faktur berpecahan: jumlahnya tetap persis, tanpa galat float.
    assert.equal(nilaiCek(Array.from({ length: 200 }, () => ({ invoiceNo: "X", paymentAmount: 33_333_333.100001 }))), 6_666_666_620.0002);
});

test("SPPD mencetak rupiah bulat: kelebihan/pembulatan dihitung dari nominal surat, bukan nilai bayar berpecahan (jurnal 19 Des 2026 kebesaran Rp 0,40)", () => {
    const acc = (xs: Array<[string, number]>) => xs.map(([number, sisa]) => ({ number, sisa, vendorNo: "S-X", branchId: 850, branchName: "CABANG A" }));
    /** [cek, lebih dijurnal, pembulatan 600136 per faktur]; cek + lebih = uang yang ditransfer, dan server menerima kirimannya. */
    const hitung = (bayar: Array<[string, number, number?]>, sisa: Array<[string, number]>, ditransfer?: number) => {
        const r = rencanaPelunasan(bayar.map(([invoiceNo, paymentAmount, potongan = 0]) => ({ invoiceNo, paymentAmount, potongan, potonganRinci: { klaim: potongan } })), acc(sisa), ditransfer);
        assert.ok(r.ok, JSON.stringify(r));
        const server = normalizePurchasePaymentPayload([{ bankNo: "110109", vendorNo: r.vendorNo, branchId: r.branchId, chequeAmount: r.chequeAmount, transDate: "19/12/2026", chequeDate: "19/12/2026", paymentMethod: "BANK_TRANSFER", description: "uji", detailInvoice: r.detailInvoice }]);
        assert.ok("item" in server, JSON.stringify(server));
        assert.equal(periksaTerhadapSisa(server.item, acc(sisa)), undefined);
        if (ditransfer !== undefined) assert.equal(Math.round((r.chequeAmount + r.lebihBayar) * 1e6) / 1e6, ditransfer);
        return [r.chequeAmount, r.lebihBayar, r.baris.map((b) => b.pembulatan)];
    };
    // Bentuk kejadian (angka contoh): bayar …067,40, surat …067, sisa …066,93314 -> jurnal 0,06686, bukan 0,46686.
    assert.deepEqual(hitung([["A", 1_000_067.4]], [["A", 1_000_066.93314]], 1_000_067), [1_000_066.93314, 0.06686, [0]]);
    assert.deepEqual(hitung([["A", 1_000_067.4]], [["A", 1_000_066.93314]]), [1_000_066.93314, 0.46686, [0]], "Non Panin: nilai bayar apa adanya");
    // Dibulatkan ke bawah sampai kurang dari sisa: tetap lunas, kekurangannya pembulatan 600136, bukan ditolak.
    assert.deepEqual(hitung([["A", 1_000_000.4]], [["A", 1_000_000.4]], 1_000_000), [1_000_000, 0, [0.4]]);
    // Dibulatkan ke atas: pas -> lebih dijurnal; tadinya kurang -> menutup kekurangannya dulu.
    assert.deepEqual(hitung([["A", 1_000_000.6]], [["A", 1_000_000.6]], 1_000_001), [1_000_000.6, 0.4, [0]]);
    assert.deepEqual(hitung([["A", 1_000_000.6]], [["A", 1_000_005]], 1_000_001), [1_000_001, 0, [4]]);
    // Beberapa faktur satu surat: turunnya mengurangi faktur yang lebih bayar, tidak jadi jurnal 0,46686 + pembulatan 0,40 di faktur lain.
    for (const urut of [["A", "B"], ["B", "A"]]) {
        const bayar: Record<string, number> = { A: 1_000_067.4, B: 5_000_000 }, sisa: Record<string, number> = { A: 1_000_066.93314, B: 5_000_000 };
        assert.deepEqual(hitung(urut.map((k) => [k, bayar[k]]), urut.map((k) => [k, sisa[k]]), 6_000_067), [6_000_066.93314, 0.06686, [0, 0]], urut.join());
    }
    assert.deepEqual(hitung([["A", 1_000_000.2], ["B", 2_000_000.2]], [["A", 1_000_000], ["B", 2_000_000.1]], 3_000_000), [3_000_000, 0, [0, 0.1]]);
    assert.deepEqual(hitung([["A", 1_000_000.3], ["B", 2_000_000.3]], [["A", 1_000_000.5], ["B", 2_000_000.3]], 3_000_001), [3_000_000.8, 0.2, [0, 0]]);
    // Satu VA untuk dua invoice (surat 1.200.001) dan VA masing-masing (500.001 + 700.001): dua-duanya lunas, selisihnya persis nominal surat.
    const dua: Array<[string, number]> = [["A", 500_000.6], ["B", 700_000.6]];
    assert.deepEqual(hitung(dua, dua, 1_200_001), [1_200_001, 0, [0, 0.2]]);
    assert.deepEqual(hitung(dua, dua, 1_200_002), [1_200_001.2, 0.8, [0, 0]]);
    // Kurangnya sudah hampir Rp 1.000: turunnya surat ditaruh di faktur yang masih punya ruang, jadi urutan faktur tidak membuat ditolak.
    assert.deepEqual(hitung([["A", 5_000_000], ["B", 1_000_000.4]], [["A", 5_000_000], ["B", 1_001_000.2]], 6_000_000), [6_000_000, 0, [0.2, 1000]]);
    assert.deepEqual(hitung([["B", 1_000_000.4], ["A", 5_000_000]], [["B", 1_001_000.2], ["A", 5_000_000]], 6_000_000), [6_000_000, 0, [999.8, 0.4]]);
    const pas = (n: string, bayar: number, sisa: number, ditransfer: number) => rencanaPelunasan([{ invoiceNo: n, paymentAmount: bayar }], acc([[n, sisa]]), ditransfer);
    assert.match(JSON.stringify(pas("A", 1_000_000.4, 1_001_000.2, 1_000_000)), /kurang Rp 1\.000,2 belum dijelaskan/, "tidak ada ruang lagi: batas Rp 1.000 tidak dilonggarkan");
    // Lebihnya sudah hampir Rp 10.000: naiknya surat ditaruh di faktur lain dengan cara yang sama.
    assert.deepEqual(hitung([["A", 5_000_000], ["B", 1_009_999.6]], [["A", 5_000_000], ["B", 1_000_000]], 6_010_000), [6_000_000, 10_000, [0, 0]]);
    assert.deepEqual(hitung([["A", 5_000_000], ["B", 1_009_999.8]], [["A", 5_000_000], ["B", 1_000_000]], 6_010_001), [6_000_000, 10_001, [0, 0]]);
    // Nilai bayar > 2 desimal (potongan dibagi proporsional): cek + jurnal tetap tepat nominal surat, tidak meleset 1 sen.
    for (const ekor of [0.004, 0.006]) {
        const tiga: Array<[string, number]> = [["A", 1_000_100], ["B", 1_000_200], ["C", 1_000_300]];
        assert.equal(hitung(tiga.map(([k, n]) => [k, n + ekor]), tiga.map(([k, n]) => [k, n + 1]), 3_000_600)[0], 3_000_600, String(ekor));
    }
    // Potongan proporsional yang sudah berjumlah bulat: tidak ada yang digeser, hasil sama seperti tanpa nominal surat.
    const bulat: Array<[string, number, number]> = [["A", 872_800.126140634, 699_999.873859366], ["B", 3_300_015.873859366, 2_000_000.126140634]];
    const sisaBulat: Array<[string, number]> = [["A", 1_572_799.14976], ["B", 5_300_016.23968]];
    assert.deepEqual(hitung(bulat, sisaBulat, 4_172_816), hitung(bulat, sisaBulat));
});

test("nominal SPPD beda dari nilai bayar lebih dari pembulatannya = ditahan; perubahannya sejak dimuat membatalkan posting", () => {
    const r = (total_nilai: number, nilai_transfer: number | undefined, faktur = 1, performa: unknown[] = []) => ({ total_nilai, nilai_transfer, detail_invoices: Array.from({ length: faktur }, () => ({ invoiceNo: "A", paymentAmount: 1 })), performa, status_pembayaran: "" });
    assert.equal(alasanTransfer(r(1_000_067.4, 1_000_067)), undefined);
    assert.equal(alasanTransfer(r(1_000_067.4, undefined)), undefined, "Non Panin");
    assert.equal(alasanTransfer(r(1_200_001.2, 1_200_002, 2)), undefined, "dua VA masing-masing dibulatkan");
    assert.equal(alasanTransfer(r(1_200_001.2, 1_200_002, 1, [{}, {}])), undefined, "CBD: dua invoice performa, satu LPB");
    assert.match(alasanTransfer(r(900_000, 1_000_067)) ?? "", /Nominal SPPD \(Rp 1\.000\.067\) berbeda dari nilai bayar pengajuan ini \(Rp 900\.000\)/);
    assert.match(alasanTransfer(r(900_000, Number.NaN)) ?? "", /Nominal SPPD/);
    assert.equal(bedaPengajuan(r(1_000_067.4, 1_000_067), r(1_000_067.4, 1_000_068)), "nilai dibayar");
    assert.equal(bedaPengajuan(r(1_000_067.4, 1_000_067), r(1_000_067.4, 1_000_067)), undefined);
});

test("tahap 3: rencana pelunasan DITOLAK (tidak ada yang dikirim) bila tidak bisa dibuktikan lunas dengan benar", () => {
    const acc = (number: string, sisa: number, vendorNo = "S", branchId = 850) => ({ number, sisa, vendorNo, branchId, branchName: `CABANG ${branchId}` });
    const alasan = (f: Parameters<typeof rencanaPelunasan>[0], a: Parameters<typeof rencanaPelunasan>[1]) => { const r = rencanaPelunasan(f, a); return r.ok ? "" : r.alasan; };
    assert.match(alasan([{ invoiceNo: "X", paymentAmount: 1 }], []), /tidak ditemukan di Accurate/);
    assert.match(alasan([{ invoiceNo: "X", paymentAmount: 1 }], [acc("X", 0)]), /sudah lunas/);
    assert.match(alasan([{ invoiceNo: "X", paymentAmount: 110_000.01 }], [acc("X", 100_000)]), /melebihi sisa tagihan .* lebih dari Rp 10\.000/);
    assert.match(alasan([{ invoiceNo: "X", paymentAmount: 9_000 }], [acc("X", 3_000)]), /lebih dari Rp 3\.000/); // faktur hampir lunas: kelebihan > sisanya sendiri
    assert.match(alasan([{ invoiceNo: "X", paymentAmount: 0.5, potongan: 100, potonganRinci: { klaim: 100 } }], [acc("X", 99.9)]), /menghabiskan sisa tagihan/);
    assert.match(alasan([{ invoiceNo: "X", paymentAmount: 90_000 }], [acc("X", 100_000)]), /kurang Rp 10\.000 belum dijelaskan/);
    assert.match(alasan([{ invoiceNo: "X", paymentAmount: 90, potongan: 10 }], [acc("X", 100)]), /Jenis potongan X belum diisi/);
    assert.match(alasan([{ invoiceNo: "X", paymentAmount: 90, potongan: 10, potonganRinci: { lainnya: 10 } }], [acc("X", 100)]), /Jenis potongan/);
    assert.match(alasan([{ invoiceNo: "X", paymentAmount: 1 }, { invoiceNo: "Y", paymentAmount: 1 }], [acc("X", 1, "S-A"), acc("Y", 1, "S-B")]), /2 pemasok Accurate berbeda/);
    assert.match(alasan([{ invoiceNo: "X", paymentAmount: 0 }], [acc("X", 1)]), /Nilai bayar X kosong/);
    // Tinjauan: faktur sama dua kali = dua pelunasan penuh; jenis potongan aneh (kunci prototipe) bukan akun.
    assert.match(alasan([{ invoiceNo: "X", paymentAmount: 1 }, { invoiceNo: "x ", paymentAmount: 1 }], [acc("X", 1)]), /muncul dua kali/);
    assert.match(alasan([{ invoiceNo: "X", paymentAmount: 90, potongan: 10, potonganRinci: { constructor: 10 } as unknown as Record<string, number> }], [acc("X", 100)]), /Jenis potongan/);
    // Rincian tidak berjumlah sama dengan potongan (mis. potongan diubah setelah diajukan): tidak ditebak.
    assert.match(alasan([{ invoiceNo: "X", paymentAmount: 90, potongan: 10, potonganRinci: { klaim: 4, pembelian: 5 } }], [acc("X", 100)]), /Jenis potongan/);
    // Accurate mewajibkan cabang (kejadian 15 Des 2026): cabang campur / tak terbaca = ditolak, tidak ditebak.
    assert.match(alasan([{ invoiceNo: "X", paymentAmount: 1 }, { invoiceNo: "Y", paymentAmount: 1 }], [acc("X", 1, "S", 350), acc("Y", 1, "S", 850)]), /2 cabang Accurate berbeda \(CABANG 350, CABANG 850\)/);
    assert.match(alasan([{ invoiceNo: "X", paymentAmount: 1 }], [acc("X", 1, "S", 0)]), /Cabang faktur X di Accurate tidak terbaca/);
    const cabang = rencanaPelunasan([{ invoiceNo: "X", paymentAmount: 1 }], [acc("X", 1)]);
    assert.ok(cabang.ok && cabang.branchId === 850 && cabang.branchName === "CABANG 850" && cabang.jejak.includes('"branchId":850'));
    assert.equal(ruteBankPanin("Bank Panin"), true);
    assert.equal(ruteBankPanin("BANK_PANIN"), true);
    assert.equal(ruteBankPanin("Non Panin"), false);
    assert.deepEqual(AKUN_DISKON_SAH, ["110507", "710005", "600136"]);
});

// ── CBD dihubungkan ke LPB (owner 16 Des 2026); nilai rekaan ──
const LPB_CBD = (xs: Array<[string, number]>, over: Partial<{ vendorNo: string; branchId: number }> = {}) => xs.map(([number, sisa], i) => ({ number, sisa, vendorNo: "S-UJI", branchId: 7, branchName: "CAB", tanggal: "2026-12-18", ...(i ? over : {}) }));
/** bagiCbd → rencana → pemeriksaan server (normalisasi + sisa Accurate): jalur yang sama dengan bacaRencana + rute posting. */
function rencanaCbd(dibayar: number, rinci: Record<string, number>, accurate: ReturnType<typeof LPB_CBD>, totalPotongan = Object.values(rinci).reduce((a, b) => a + b, 0)) {
    const bagi = bagiCbd({ dibayar, potonganRinci: rinci, totalPotongan, catatan: "Klaim uji" }, accurate.map((f) => f.number), accurate);
    if (!bagi.ok) return bagi;
    const r = rencanaPelunasan(bagi.faktur, accurate);
    if (!r.ok) return r;
    const n = normalizePurchasePaymentPayload([{ bankNo: "B", vendorNo: r.vendorNo, branchId: r.branchId, chequeAmount: r.chequeAmount, transDate: "18/12/2026", chequeDate: "18/12/2026", paymentMethod: "BANK_TRANSFER", description: "x", detailInvoice: r.detailInvoice }]);
    assert.ok("item" in n, JSON.stringify(n));
    assert.equal(periksaTerhadapSisa(n.item, accurate), undefined);
    return r;
}

test("CBD: satu transfer melunasi semua LPB terhubung penuh; nilai cek = uang transfer persis, pembulatan hanya di LPB terbesar", () => {
    const acc = LPB_CBD([["L1", 480_121.289023], ["L2", 6_413_455.685328], ["L3", 573_846.961]]);
    const r = rencanaCbd(7_467_391, {}, acc);
    assert.ok(r.ok);
    assert.equal(r.chequeAmount, 7_467_391);
    assert.equal(r.lebihBayar, 0);
    assert.deepEqual(r.detailInvoice.map((d) => [d.invoiceNo, d.paymentAmount, d.detailDiscount?.map((x) => [x.accountNo, x.amount])]), [
        ["L1", 480_121.289023, undefined], ["L2", 6_413_455.685328, [["600136", 32.935351]]], ["L3", 573_846.961, undefined]]);
    const satu = rencanaCbd(1_000_000, {}, LPB_CBD([["L1", 1_000_000]]));
    assert.ok(satu.ok && satu.detailInvoice.length === 1 && satu.chequeAmount === 1_000_000);
});

test("CBD: potongan klaim + pembelian di LPB terbesar, meluap bila tidak cukup; jenis kosong = ditahan", () => {
    const acc = LPB_CBD([["L1", 200_000], ["L2", 900_000]]);
    const r = rencanaCbd(950_000, { klaim: 100_000, pembelian: 50_000 }, acc);
    assert.ok(r.ok);
    assert.equal(r.chequeAmount, 950_000);
    assert.deepEqual(r.detailInvoice.map((d) => d.detailDiscount?.map((x) => [x.accountNo, x.amount])), [undefined, [["110507", 100_000], ["710005", 50_000]]]);
    const luap = rencanaCbd(50_000, { klaim: 1_000_000, pembelian: 50_000 }, acc);
    assert.ok(luap.ok);
    assert.equal(luap.chequeAmount, 50_000);
    assert.equal(luap.baris.reduce((t, b) => t + b.potongan, 0), 1_050_000);
    const kosong = rencanaCbd(950_000, {}, acc, 150_000);
    assert.ok(!kosong.ok && /Jenis potongan CBD/.test(kosong.alasan));
});

test("CBD: nilai tidak cocok DITAHAN (owner: ya, tahan) — kurang > Rp 1.000, lebih > Rp 1 per LPB, LPB hilang/lunas, pemasok/cabang campur", () => {
    const acc = LPB_CBD([["L1", 600_000], ["L2", 400_000]]);
    const alasan = (r: ReturnType<typeof rencanaCbd>) => (r.ok ? "LOLOS" : r.alasan);
    assert.equal(rencanaCbd(999_000, {}, acc).ok, true, "kurang tepat Rp 1.000 = pembulatan");
    assert.match(alasan(rencanaCbd(998_999, {}, acc)), /transfernya kurang Rp 1\.001\. Periksa LPB/);
    assert.match(alasan(rencanaCbd(1_000_100, {}, acc)), /transfernya lebih Rp 100\. Hubungkan LPB lain/);
    const lebih = rencanaCbd(1_000_001.5, {}, acc); // dibulatkan ke atas, ≤ Rp 1 per LPB: dijurnal seperti LPB
    assert.ok(lebih.ok);
    assert.deepEqual([lebih.chequeAmount, lebih.lebihBayar], [1_000_000, 1.5]);
    // "Cocok" di dialog Hubungkan = yang benar-benar lolos posting (transfer lebih Rp 500 dulu tampil cocok padahal ditahan).
    for (const [dibayar, boleh] of [[999_000, true], [998_999, false], [1_000_001.5, true], [1_000_002, false], [1_000_500, false]] as const) {
        assert.deepEqual([cocokCbd(1_000_000 - dibayar, 2), rencanaCbd(dibayar, {}, acc).ok], [boleh, boleh], String(dibayar));
    }
    assert.match(alasan(rencanaCbd(1_000_000, {}, LPB_CBD([["L1", 600_000], ["L2", 0]]))), /L2 sudah lunas/);
    assert.deepEqual(bagiCbd({ dibayar: 1, potonganRinci: {}, totalPotongan: 0 }, ["X"], acc), { ok: false, alasan: "Faktur X tidak ditemukan di Accurate." });
    assert.match(alasan(rencanaCbd(1_000_000, {}, LPB_CBD([["L1", 600_000], ["L2", 400_000]], { vendorNo: "S-LAIN" }))), /pemasok Accurate berbeda/);
    assert.match(alasan(rencanaCbd(1_000_000, {}, LPB_CBD([["L1", 600_000], ["L2", 400_000]], { branchId: 8 }))), /cabang Accurate berbeda/);
});

test("CBD rute Panin: uang keluar = nominal SPPD; keputusan ditahan/tidak tetap dari nilai bayar (sama dengan dialog Hubungkan)", () => {
    const acc = LPB_CBD([["L1", 480_121.289023], ["L2", 6_413_455.685328]]);
    const rencana = (dibayar: number, ditransfer: number) => {
        const bagi = bagiCbd({ dibayar, potonganRinci: {}, totalPotongan: 0 }, ["L1", "L2"], acc); // total LPB 6.893.576,974351
        const r = bagi.ok ? rencanaPelunasan(bagi.faktur, acc, ditransfer) : bagi;
        assert.ok(r.ok, JSON.stringify(r));
        assert.equal(Math.round((r.chequeAmount + r.lebihBayar) * 1e6) / 1e6, ditransfer);
        return [r.lebihBayar, Math.round(r.baris.reduce((t, b) => t + b.pembulatan, 0) * 1e6) / 1e6];
    };
    assert.deepEqual(rencana(6_893_577.4, 6_893_577), [0.025649, 0]);
    assert.deepEqual(rencana(6_893_570.4, 6_893_570), [0, 6.974351]);
});

test("CBD: belum terhubung = posting nonaktif berlasan; tanggal Accurate tidak pernah sebelum LPB terakhir; tidak dikembalikan setelah ditransfer", () => {
    assert.match(alasanCbd("CBD", 0) ?? "", /belum dihubungkan ke LPB/);
    assert.deepEqual([alasanCbd("CBD", 2), alasanCbd("LPB", undefined)], [undefined, undefined]);
    assert.match(alasanCbd("NON_LPB", 3) ?? "", /dicatat manual/);
    assert.deepEqual([tanggalCbd("2026-12-16", "2026-12-18"), tanggalCbd("2026-12-20", "2026-12-18")], ["2026-12-18", "2026-12-20"]);
    assert.match(alasanUlangCbd({ tipe_pengajuan: "CBD", status_pembayaran: "Sudah Transfer" }) ?? "", /sudah ditandai ditransfer/);
    assert.match(alasanUlangCbd({ tipe_pengajuan: "CBD", status_pembayaran: "Belum Transfer", lpb_terhubung: 1 }) ?? "", /lepas hubungannya/);
    assert.equal(alasanUlangCbd({ tipe_pengajuan: "LPB", status_pembayaran: "Sudah Transfer" }), undefined);
    const baris = { total_nilai: 1, status_pembayaran: "", detail_invoices: [{ invoiceNo: "L1", paymentAmount: 1 }], potongan_rinci: { klaim: 5 } };
    assert.equal(bedaPengajuan(baris, { ...baris, potongan_rinci: { pembelian: 5 } }), "pembagian potongan");
    assert.equal(bedaPengajuan(baris, { ...baris, detail_invoices: [...baris.detail_invoices, { invoiceNo: "L2", paymentAmount: 1 }] }), "faktur atau nilainya");
});
