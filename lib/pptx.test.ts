/* Uji pembuat PowerPoint (lib/pptx.ts): ZIP bisa dibaca lagi, semua bagian yang dirujuk ada, XML-nya sah, dan teks berkarakter khusus tidak merusak berkas. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { crc32, inflateRawSync } from "node:zlib";
import { buatPptx, type Slide } from "./pptx.ts";

/** Membaca ZIP dari daftar isinya, sama seperti PowerPoint. */
function buka(b: Buffer): Map<string, string> {
    const akhir = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])), jumlah = b.readUInt16LE(akhir + 10), isi = new Map<string, string>();
    let p = b.readUInt32LE(akhir + 16);
    for (let i = 0; i < jumlah; i++) {
        assert.equal(b.readUInt32LE(p), 0x02014b50);
        const crc = b.readUInt32LE(p + 16), padat = b.readUInt32LE(p + 20), n = b.readUInt16LE(p + 28), letak = b.readUInt32LE(p + 42), nama = b.subarray(p + 46, p + 46 + n).toString("utf8"), mulai = letak + 30 + b.readUInt16LE(letak + 26), asli = inflateRawSync(b.subarray(mulai, mulai + padat));
        assert.equal(crc32(asli), crc, nama); assert.equal(b.subarray(letak + 30, letak + 30 + n).toString("utf8"), nama);
        isi.set(nama, asli.toString("utf8")); p += 46 + n;
    }
    return isi;
}
/** Tag yang dibuka harus ditutup dengan urutan yang benar. */
function sah(x: string, nama: string) {
    const tumpuk: string[] = [];
    for (const m of x.replace(/<\?[^>]*\?>/, "").matchAll(/<(\/?)([\w:]+)(?:\s[^<>]*?)?(\/?)>/g)) { if (m[1]) assert.equal(tumpuk.pop(), m[2], nama); else if (!m[3]) tumpuk.push(m[2]); }
    assert.deepEqual(tumpuk, [], nama);
    assert.doesNotMatch(x.replace(/<[^<>]*>/g, ""), /[<>]|&(?!amp;|lt;|gt;|quot;)/, `${nama} memuat karakter yang belum diubah`);
}
const slide: Slide[] = [{ judul: "Penjualan & target", kalimat: ["Naik 5% <dari> \"biasanya\"", "Baris\u0000 dengan karakter kendali"], batang: [{ label: "Nov 2026", nilai: 100, teks: "Rp 100" }, { label: "Des 2026", nilai: 0, teks: "Rp 0" }], tabel: { kolom: ["Barang", "Nilai"], kanan: [1], baris: Array.from({ length: 20 }, (_, i) => [`Barang ${i + 1}`, `${i}`]) } }, { judul: "Kosong", kalimat: [] }];
test("berkas PowerPoint lengkap dan bisa dibaca lagi", () => {
    const b = buatPptx({ judul: "Rapat <uji> & coba", subjudul: "27 Des 2026", kaki: "CV. Contoh", slide }), isi = buka(b);
    for (const [nama, x] of isi) sah(x, nama);
    assert.equal([...isi.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).length, 4, "sampul, slide pertama dengan lanjutannya, dan slide kosong");
    for (const [nama, x] of isi) if (nama.endsWith(".rels")) { // Setiap rujukan punya berkasnya.
        const dasar = nama === "_rels/.rels" ? "" : nama.replace(/_rels\/[^/]+$/, "");
        for (const m of x.matchAll(/Target="([^"]+)"/g)) assert.ok(isi.has(new URL(m[1], `http://x/${dasar}`).pathname.slice(1)), `${nama} -> ${m[1]}`);
    }
    for (const n of isi.keys()) if (n.endsWith(".xml") && n !== "[Content_Types].xml") assert.ok(isi.get("[Content_Types].xml")!.includes(`PartName="/${n}"`), n);
    const s = isi.get("ppt/slides/slide2.xml")!;
    assert.match(s, /Naik 5% &lt;dari&gt; &quot;biasanya&quot;/); assert.doesNotMatch(s, /\u0000/);
    const semua = [...isi].filter(([n]) => n.startsWith("ppt/slides/slide")).map(([, x]) => x).join("");
    for (let i = 1; i <= 20; i++) assert.ok(semua.includes(`<a:t>Barang ${i}</a:t>`), `baris ${i} tidak boleh hilang`);
    assert.match(isi.get("ppt/slides/slide3.xml")!, /Penjualan &amp; target \(lanjutan\)/);
    assert.deepEqual(buatPptx({ judul: "a", subjudul: "", kaki: "", slide }), buatPptx({ judul: "a", subjudul: "", kaki: "", slide }), "isi yang sama menghasilkan berkas yang sama");
});
test("isi slide tidak keluar dari halaman dan tidak bertumpuk, berapa pun panjang teksnya", () => {
    const panjang = "Stok BARANG CONTOH ISI 24 cukup untuk 120 hari penjualan. ".repeat(12), kata = "A".repeat(3000);
    const berat: Slide[] = [{ judul: "Panjang", kalimat: Array.from({ length: 14 }, (_, i) => `${i} ${panjang}`), batang: slide[0].batang, tabel: { kolom: ["Barang", "Catatan", "Nilai"], kanan: [2], baris: Array.from({ length: 15 }, (_, i) => [`BARANG CONTOH DENGAN NAMA PANJANG SEKALI NOMOR ${i}`, panjang.slice(0, 200), "Rp 1.000.000"]) }, catatan: "Catatan kaki" }, { judul: "Satu kata", kalimat: [kata] }];
    const isi = buka(buatPptx({ judul: "PT PRINCIPAL DENGAN NAMA YANG SANGAT PANJANG ".repeat(3), subjudul: "", kaki: "", slide: [...slide, ...berat] })), teks = [...isi].filter(([n]) => n.startsWith("ppt/slides/slide")).map(([, x]) => x).join("");
    for (let i = 0; i < 14; i++) assert.ok(teks.includes(`<a:t>${i} Stok`), `kalimat ${i} tidak boleh hilang`);
    assert.equal(teks.match(/A{100,}/g)!.reduce((n, x) => n + x.length, 0), 1200, "satu kata tanpa spasi dipotong, bukan mendorong isi keluar");
    for (const [nama, x] of isi) if (/slides\/slide\d/.test(nama) && !nama.includes("_rels")) {
        const kotak = [...x.matchAll(/name="([^"]*)"[\s\S]*?<a:off x="(-?\d+)" y="(-?\d+)"\/><a:ext cx="(-?\d+)" cy="(-?\d+)"/g)].slice(1).map((m) => ({ nama: m[1], x: +m[2], y: +m[3], w: +m[4], h: +m[5] })), badan = kotak.filter((k) => ["Isi", "Tabel", "Catatan", "Kaki", "Batang"].includes(k.nama)).sort((a, b) => a.y - b.y);
        assert.equal(kotak.length + 1, x.match(/<a:off /g)!.length, nama);
        for (const k of kotak) assert.ok(k.x >= 0 && k.y >= 0 && k.w > 0 && k.h > 0, `${nama} ${k.nama} bernilai minus`);
        for (const [i, k] of badan.entries()) if (i) assert.ok(badan[i - 1].y + badan[i - 1].h <= k.y, `${nama}: ${badan[i - 1].nama} menimpa ${k.nama}`);
        const t = kotak.find((k) => k.nama === "Tabel"), tinggi = [...x.matchAll(/<a:tr h="(\d+)"/g)].reduce((n, m) => n + +m[1], 0);
        if (t) assert.equal(tinggi, t.h, "tinggi tabel = jumlah tinggi barisnya");
    }
    for (const [nama, x] of isi) if (/slides\/slide\d/.test(nama) && !nama.includes("_rels")) for (const m of x.matchAll(/<a:off x="(\d+)" y="(\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"/g)) { assert.ok(+m[1] + +m[3] <= 12_192_000, `${nama} melewati kanan`); assert.ok(+m[2] + +m[4] <= 6_858_000, `${nama} melewati bawah`); }
});
