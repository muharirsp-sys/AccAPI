/*
 * Tujuan: Aturan Tax per berkas klaim (owner 6 Nov dan 24 Des 2026): kapan wajib, tahap dari kejadian + isi sekarang, siapa yang boleh memutus, beda antar
 *   versi, dan status klaim yang diturunkan dari berkas campuran.
 * Caller: npm test (tanpa Postgres). Bukti di database: tax-pg.test.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { pilahBerkas, ringkasAlasan, ringkasStatus, teksBeda, type SyaratBerkas } from "@/lib/claim-workflow-ui";
import { claimWorkflowStatuses as S } from "./constants";
import { deriveWorkflowAggregateStatus } from "./submissions";
import { alasanBukanPemeriksa, alasanTaxDokumen, bedaIsi, bolehAksiTax, susunIsiTax, tahapTax, teksSidik, type ItemTax, type JenisTax, type KejadianTax } from "./tax";

const item = (id: string, o: Partial<ItemTax> = {}): ItemTax => ({ id, noSurat: `SRT/${id}`, jenisPromosi: "Display", periode: "09/2026", outlet: "TK A", dpp: 1000, ppnRate: 0, ppnAmount: 0, pphRate: 0, pphAmount: 0, nilaiKlaim: 1000, ...o });
const isi = (...items: ItemTax[]) => susunIsiTax({ kode: "KINO", nama: "KINO" }, "01/KN", items);
const PAJAK = isi(item("a", { ppnRate: 11, ppnAmount: 110, nilaiKlaim: 1110 })), NOL = isi(item("a"));
const kejadian = (jenis: JenisTax, versi: number, x = PAJAK, berkas = "s1"): KejadianTax =>
    ({ claimSubmissionId: berkas, versi, jenis, sidik: teksSidik(x), isi: jenis === "kirim" ? x : null, catatan: null, oleh: "u", olehNama: null, pada: "2026-12-24T01:00:00Z" });
const tahap = (x: typeof PAJAK, ...k: KejadianTax[]) => tahapTax("s1", x, teksSidik(x), k);

test("tahap: tanpa PPN/PPh tidak lewat Tax; ber-pajak lewat kirim, putusan, dan terkunci lagi bila isinya berubah", () => {
    assert.equal(tahap(NOL), "tidak_perlu");
    assert.equal(tahap(PAJAK), "belum_dikirim");
    assert.equal(tahap(PAJAK, kejadian("kirim", 1)), "menunggu");
    assert.equal(tahap(PAJAK, kejadian("kirim", 1), kejadian("kembalikan", 1)), "dikembalikan");
    assert.equal(tahap(PAJAK, kejadian("kirim", 1), kejadian("setujui", 1)), "disetujui");
    const ubah = isi(item("a", { ppnRate: 12, ppnAmount: 120, nilaiKlaim: 1120 }));
    assert.equal(tahap(ubah, kejadian("kirim", 1)), "berubah", "berubah selagi menunggu");
    assert.equal(tahap(ubah, kejadian("kirim", 1), kejadian("setujui", 1)), "berubah", "berubah sesudah disetujui");
    assert.equal(tahap(PAJAK, kejadian("kirim", 1), kejadian("kembalikan", 1), kejadian("kirim", 2)), "menunggu", "versi baru");
});

test("pernah dikirim ke Tax = tetap wajib walau pajaknya dinolkan, dipindah, atau digabung ke berkas lain", () => {
    assert.equal(tahap(NOL, kejadian("kirim", 1), kejadian("setujui", 1)), "berubah", "pajak dinolkan sesudah disetujui");
    assert.equal(tahap(NOL, kejadian("kirim", 1), kejadian("kembalikan", 1)), "dikembalikan");
    assert.equal(tahapTax("s2", NOL, teksSidik(NOL), [kejadian("kirim", 1, PAJAK, "s1")]), "belum_dikirim", "item yang pernah dikirim pindah ke berkas lain");
    assert.equal(tahapTax("s2", isi(item("z")), "x", [kejadian("kirim", 1, PAJAK, "s1")]), "tidak_perlu", "berkas lain tanpa item itu");
});

test("sidik: urutan item dan No Claim tidak berpengaruh; nilai, jenis, dan pihak berpengaruh", () => {
    const a = item("a"), b = item("b"), dasar = teksSidik(isi(a, b));
    assert.equal(teksSidik(isi(b, a)), dasar);
    assert.equal(teksSidik({ ...isi(a, b), noClaim: "99/LAIN" }), dasar);
    for (const o of [{ dpp: 1 }, { pphRate: 2 }, { pphAmount: 1 }, { jenisPromosi: "Sewa" }, { outlet: "TK B" }, { noSurat: "X" }, { periode: "10/2026" }]) assert.notEqual(teksSidik(isi({ ...a, ...o }, b)), dasar, JSON.stringify(o));
    assert.notEqual(teksSidik(susunIsiTax({ kode: "KINO", nama: "PT Lain" }, null, [a, b])), dasar, "pihak");
});

test("dokumen: terkunci sampai disetujui; berkas Siap dikirim atau sudah di principal tidak ditahan", () => {
    for (const t of ["belum_dikirim", "menunggu", "dikembalikan", "berubah"] as const) {
        assert.notEqual(alasanTaxDokumen(S.draft, t), "", t);
        assert.notEqual(alasanTaxDokumen(S.needRevision, t), "", t);
        assert.equal(alasanTaxDokumen(S.readyToSubmit, t), "", t);
        assert.equal(alasanTaxDokumen(S.submittedToPrincipal, t), "", t);
    }
    assert.equal(alasanTaxDokumen(S.draft, "disetujui"), "");
    assert.equal(alasanTaxDokumen(S.draft, "tidak_perlu"), "");
    assert.deepEqual((["tidak_perlu", "belum_dikirim", "menunggu", "dikembalikan", "disetujui", "berubah"] as const).filter((t) => bolehAksiTax("kirim", t)), ["belum_dikirim", "dikembalikan", "berubah"]);
});

test("pemeriksa: hanya pemegang tax_review yang bukan Admin dan bukan pengelola klaim", () => {
    const izin = (...k: string[]) => new Set(k.map((x) => `claim_workflow.${x}`));
    assert.equal(alasanBukanPemeriksa("viewer", izin("view", "tax_review")), "");
    assert.equal(alasanBukanPemeriksa("viewer", izin("view", "tax_review", "export")), "");
    assert.notEqual(alasanBukanPemeriksa("viewer", izin("view")), "");
    assert.notEqual(alasanBukanPemeriksa("admin", izin("view", "tax_review")), "");
    assert.notEqual(alasanBukanPemeriksa("claim", izin("view", "tax_review")), "");
    for (const k of ["create", "edit", "update", "submit", "approve"]) assert.notEqual(alasanBukanPemeriksa("viewer", izin("view", "tax_review", k)), "", k);
});

test("beda versi: item baru, keluar, dan nilai yang berubah terbaca sebagai kalimat", () => {
    const lama = isi(item("a", { ppnRate: 11, ppnAmount: 110, nilaiKlaim: 1110 }), item("b")), baru = isi(item("a", { ppnRate: 11.5, ppnAmount: 115, nilaiKlaim: 1115 }), item("c"));
    assert.deepEqual(bedaIsi(lama, baru).map(teksBeda), [
        "SRT/a · TK A: PPN % 11 → 11,5, nilai klaim Rp 1.110 → Rp 1.115", "SRT/c · TK A: item baru (Rp 1.000)", "SRT/b · TK A: item keluar (Rp 1.000)",
    ]);
    assert.deepEqual(bedaIsi(lama, lama), []);
});

test("status klaim dari berkas campuran: yang sudah di principal menentukan, tertinggal di Draf tidak menahan", () => {
    const st = (...s: string[]) => deriveWorkflowAggregateStatus(s.map((status) => ({ status })), "asal");
    assert.equal(st(), "asal");
    assert.equal(st(S.submittedToPrincipal, S.submittedToPrincipal, S.submittedToPrincipal, S.submittedToPrincipal, S.draft), S.submittedToPrincipal);
    assert.equal(st(S.readyToSubmit, S.draft), S.draft);
    assert.equal(st(S.readyToSubmit, S.readyToSubmit), S.readyToSubmit);
    assert.equal(st(S.paid, S.draft), S.submittedToPrincipal);
    assert.equal(st(S.closed, S.draft), S.submittedToPrincipal, "satu ditutup, satu Draf: klaim belum lunas");
    assert.equal(st(S.partiallyPaid, S.draft), S.partiallyPaid);
    assert.equal(st(S.paid, S.closed), S.paid);
    assert.equal(st(S.closed, S.closed), S.closed);
});

test("layar: aksi memilah berkas yang ikut dan yang tertinggal dengan alasannya", () => {
    const b = (o: Partial<SyaratBerkas>): SyaratBerkas => ({ status: S.draft, tahap: "tidak_perlu", alasan: { isi: "", dokumen: "", siap: "" }, alasanPutus: null, ...o });
    const tunggu = "sedang diperiksa Tax";
    const berkas = [b({}), b({}), b({ tahap: "menunggu", alasan: { isi: "", dokumen: tunggu, siap: tunggu }, alasanPutus: "" }), b({ status: S.readyToSubmit }), b({ status: S.submittedToPrincipal })];
    const siap = pilahBerkas("siap", berkas);
    assert.deepEqual([siap.bisa.length, ringkasAlasan(siap.tahan)], [2, "1 berkas sedang diperiksa Tax"]);
    assert.equal(pilahBerkas("kirim", berkas).bisa.length, 1);
    assert.equal(ringkasAlasan(pilahBerkas("kirim", [b({ status: S.readyToSubmit, alasan: { isi: "", dokumen: "", siap: "belum punya kwitansi" } })]).tahan), "1 berkas belum punya kwitansi");
    assert.equal(pilahBerkas("draf", berkas).bisa.length, 1);
    assert.equal(pilahBerkas("setujui_tax", berkas).bisa.length, 1);
    assert.deepEqual(pilahBerkas("kirim_tax", berkas), { bisa: [], tahan: [] });
    assert.equal(ringkasStatus(berkas), "3 Draf · 1 Siap dikirim · 1 Dikirim");
});
