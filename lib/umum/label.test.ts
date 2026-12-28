/* Uji label aset: pola QR sama persis dengan pembuat QR lain (reportlab) untuk teks yang sama, dan lembar label terbagi 24 per halaman. */
import test from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { kotakQr, labelAset, MAKS_QR } from "./label.ts";

test("QR: pola yang sama dengan pembuat QR lain, dan teks terlalu panjang ditolak", () => {
    assert.equal(kotakQr("https://web-super.online/saya?bagian=barang&kode=AST-0001").map((r) => parseInt(r.map(Number).join(""), 2).toString(36)).join(" "),
        "1qnqx6db w7qosht 19xhd8pp 19y2omzh 1a46ixy5 w6oq1j5 1qt5f2wv 48ueps 15ytdceq cwtk0st w78g44r 19lazjaa r69hmg3 43f6z0j 1qzrjzb k5bvjir w4oj9tn hwv6rph 17buj857 17svjdia 12gky9j4 10jcoezv sb2wyhx roqgikx 13bx8dp7 msq96pv 14fp7xbr pvhcats 13f7fu9c 7kvlzv 1qq31bh7 w4xapln 1a3io92y 19vski41 1a4345y5 w48mx8a 1qvg1h6z");
    assert.throws(() => kotakQr("x".repeat(MAKS_QR + 1)));
});
test("lembar label: 24 per halaman A4, nama panjang dan huruf di luar Latin tidak menggagalkan cetak", async () => {
    const n = (i: number) => ({ kode: `AST-${String(i).padStart(4, "0")}`, nama: i % 2 ? "Laptop contoh dengan nama yang sangat panjang sekali untuk satu label" : "Kursi 椅子", ket: "Kantor" });
    for (const [jumlah, lembar] of [[1, 1], [24, 1], [25, 2]]) assert.equal((await PDFDocument.load(await labelAset(Array.from({ length: jumlah }, (_, i) => n(i + 1)), (kode) => `https://app.test/saya?bagian=barang&kode=${kode}`))).getPageCount(), lembar);
});
