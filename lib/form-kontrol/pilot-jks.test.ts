import { test } from "node:test";
import assert from "node:assert/strict";
import { periksaTagihan, metodeNota } from "./nota";
import { angkaNota, formTagihanPdf, kalimatJamData } from "./form-tagihan-pdf";
import { PDFDocument } from "pdf-lib";
import { loginBersama } from "../batas-login";
import { REF_KUNJUNGAN, periksaRefOrder } from "./order-kunjungan";
import { labelAlasanLuarRute, periksaAlasanLuarRute } from "./constants";

const contoh = {
    status: "tertagih", fotoUrl: "/api/uploads/form-kontrol/12345678-1234-1234-1234-123456789012.jpg",
    nota: [{ fakturId: 1, nomor: "INV/1", nominal: 125.01 }, { fakturId: 2, nomor: "INV/2", nominal: 225.02 }],
    pembayaran: [{ cara: "tunai", nominal: 110 }, { cara: "transfer", nominal: 140.03, bank: "Permata" }, { cara: "giro", nominal: 100 }],
    giroNomor: "BG-1", giroJatuhTempo: "2027-01-04",
};

test("Incaso menerima jumlah per metode, per nota, termasuk giro dan pecahan sen", () => {
    const r = periksaTagihan(contoh);
    assert.ok("tagihan" in r && r.tagihan?.status === "tertagih");
    assert.equal(r.tagihan.nominal, 350.03);
    assert.deepEqual(metodeNota(r.tagihan.nota), contoh.pembayaran);
    assert.equal(r.tagihan.cara, "giro");
    assert.equal(r.tagihan.nota[0].rincian?.[1].nominal, 15.01);
    assert.equal(r.tagihan.nota[1].rincian?.[0].nominal, 125.02);
    assert.equal(r.tagihan.giroNomor, "BG-1");
});
test("Tolak total tidak seimbang, bank kosong, transfer ganda, tanpa BG, dan bukti kosong", () => {
    for (const perubahan of [
        { pembayaran: [{ cara: "tunai", nominal: 350.02 }] },
        { pembayaran: [{ cara: "transfer", nominal: 350.03 }] },
        { pembayaran: [{ cara: "transfer", nominal: 100, bank: "BRI" }, { cara: "transfer", nominal: 250.03, bank: "BRI" }] },
        { giroNomor: "" }, { fotoUrl: "" },
    ]) assert.ok("error" in periksaTagihan({ ...contoh, ...perubahan }));
});
test("Konfirmasi kunjungan tidak menyamar sebagai order DMS", () => {
    assert.ok(periksaRefOrder(REF_KUNJUNGAN, "principal"));
    if (process.env.NEXT_PUBLIC_JKS_ORDER_WEB !== "true") assert.equal(periksaRefOrder(REF_KUNJUNGAN, "accapi"), null);
});
test("PDF A4 mendatar: daftar panjang dipisah per 22 nota, nota dibuang tidak dicetak; umur, TOP, over due, BB/C", async () => {
    const nota = Array.from({length:23}, (_,i) => ({ nomor:"INV/"+i, tanggalFaktur:"2026-12-12", custName:"Toko",
        custCode:"C-0", sisa:5000, nilai:5000, jatuhTempo:"2026-12-26" as string | null, dibuangPada:null as string | null, principle:"CUSSONS" }));
    const buat = async () => PDFDocument.load(await formTagihanPdf({salesCode:"S-1",salesName:"Sales",formId:1,dibuatPada:"2026-12-20T22:10:00.000Z",nota}, "2026-12-21"));
    assert.equal((await buat()).getPageCount(), 2);
    nota[0].dibuangPada = "2026-12-21";
    assert.equal((await buat()).getPageCount(), 1);
    assert.equal(Math.round((await buat()).getPage(0).getWidth()), 842);
    assert.deepEqual(angkaNota({ tanggalFaktur:"2026-10-28", jatuhTempo:"2026-11-11", sisa:19865536, nilai:19865536 }, "2026-12-19"), { umur:52, top:14, overDue:38, ket:"BB" });
    assert.deepEqual(angkaNota({ tanggalFaktur:"2026-12-12", jatuhTempo:"2026-12-26", sisa:100, nilai:500 }, "2026-12-21"), { umur:9, top:14, overDue:0, ket:"C" });
    assert.deepEqual(angkaNota({ tanggalFaktur:null, jatuhTempo:null, sisa:100, nilai:null }, "2026-12-21"), { umur:null, top:null, overDue:null, ket:"BB" });
});
test("Jam data di kaki form: jam susun WITA; jam cocok hanya bila sapuannya selesai sebelum form disusun", () => {
    const susun = "2026-12-20T22:10:00.000Z"; // 21 Des 06.10 WITA
    const mulai = "2026-12-20T21:00:00.000Z"; // 05.00 WITA
    assert.equal(kalimatJamData(susun, { mulai, selesai: "2026-12-20T21:08:00.000Z" }),
        "Sisa tagihan saat form disusun, 21/12/2026 06.10 WITA, data dicocokkan dengan Accurate 21/12/2026 05.00 WITA.");
    const siang = { mulai: "2026-12-21T04:30:00.000Z", selesai: "2026-12-21T04:36:00.000Z" }, tengah = { mulai, selesai: "2026-12-20T22:11:00.000Z" };
    for (const s of [siang, tengah, null, undefined]) assert.equal(kalimatJamData(susun, s), "Sisa tagihan saat form disusun, 21/12/2026 06.10 WITA.");
});
test("Antrean login jaringan bersama tidak mengunci akun lain setelah 6 kegagalan satu akun", async () => {
    const coba = (email:string, status:number) => loginBersama(new Request("http://localhost", {method:"POST",
        headers:{"Content-Type":"application/json"},body:JSON.stringify({ email }) }), async()=>new Response("", {status}));
    for (let i=0;i<6;i++) assert.equal((await coba("s1@example.invalid",401)).status,401);
    assert.equal((await coba("S1@example.invalid",200)).status,429);
    for (let i=0;i<5;i++) assert.equal((await coba("s2@example.invalid",401)).status,401);
    const serentak=await Promise.all(Array.from({length:6},()=>coba("s2@example.invalid",401)));
    assert.equal(serentak.filter(x=>x.status===401).length,1);
    assert.equal(serentak.filter(x=>x.status===429).length,5);
    const semua=await Promise.all(Array.from({length:105},(_,i)=>coba("ok"+i+"@example.invalid",200)));
    assert.equal(semua.filter(x=>x.ok).length,105);
});
test("Kunjungan luar rute wajib beralasan: pilihan sah, Lainnya wajib ditulis, label untuk SPV", () => {
    assert.deepEqual(periksaAlasanLuarRute("TAGIH_NOTA", ""), { alasan: "TAGIH_NOTA", catatan: null });
    assert.deepEqual(periksaAlasanLuarRute("LAINNYA", "  bantu   sales lain "), { alasan: "LAINNYA", catatan: "bantu sales lain" });
    for (const [a, c] of [["", ""], [undefined, "x"], ["BUKAN_KODE", ""], ["LAINNYA", ""], ["LAINNYA", "abc"], ["TAGIH_NOTA", "x".repeat(201)]] as const)
        assert.ok("error" in periksaAlasanLuarRute(a, c), `${a}/${String(c).slice(0, 5)}`);
    assert.equal(labelAlasanLuarRute("TAGIH_NOTA", null), "Menagih nota");
    assert.equal(labelAlasanLuarRute("LAINNYA", "bantu sales lain"), "bantu sales lain");
    assert.equal(labelAlasanLuarRute(null), "");
});
