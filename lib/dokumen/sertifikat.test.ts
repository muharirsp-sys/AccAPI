import assert from "node:assert/strict";
import test from "node:test";
import { bacaTanda } from "./sertifikat";
import { tandaEc, tandaRsa } from "./uji/tanda";

const ganti = (b: Buffer, dari: string, ke: string) => { assert.equal(dari.length, ke.length); const x = Buffer.from(b), i = x.indexOf(dari, 0, "latin1"); assert.ok(i >= 0); x.write(ke, i, "latin1"); return x; };
test("Q801: tanda tangan bersertifikat dibaca nama, penerbit, dan masa berlakunya", () => {
    for (const [b, nama, penerbit] of [[tandaRsa, "Budi Contoh", "Penyelenggara Contoh"], [tandaEc, "Sari Contoh", "Penerbit Contoh EC"]] as const) {
        const t = bacaTanda(b)!; assert.deepEqual([t.rows.length, t.rows[0].nama, t.rows[0].penerbit, t.rows[0].utuh, t.rows[0].akhir], [1, nama, penerbit, true, true]); assert.match(t.rows[0].pada!, /^2026-12-28T/); assert.match(t.rows[0].sampai, /^20\d\d-\d\d-\d\d$/);
    }
});
test("isi yang diubah, isi yang ditambahkan, dan tanda tangan yang diganti ketahuan", () => {
    assert.equal(bacaTanda(ganti(tandaRsa, "/MediaBox [0 0 300 200]", "/MediaBox [0 0 900 200]"))!.rows[0].utuh, false);
    assert.deepEqual([bacaTanda(Buffer.concat([tandaRsa, Buffer.from("7 0 obj\n<< /Isi (tambahan) >>\nendobj\n")]))!.rows[0].akhir, bacaTanda(Buffer.concat([tandaRsa, Buffer.from("\r\n")]))!.rows[0].akhir], [false, true]);
    // Tanda tangan orang lain ditempel ke berkas ini: sertifikatnya sah, isinya tidak cocok.
    const isi = (b: Buffer) => { const m = /\/ByteRange \[0 (\d+)\s+(\d+)/.exec(b.toString("latin1"))!; return [Number(m[1]), Number(m[2])] as const; }, [a, z] = isi(tandaRsa), [a2, z2] = isi(tandaEc), lain = ganti(tandaRsa, "/Rect [0 0 0 0]", "/Rect [9 9 9 9]"), tempel = Buffer.concat([lain.subarray(0, a), tandaEc.subarray(a2, z2), lain.subarray(z)]);
    assert.deepEqual([bacaTanda(tempel)!.rows[0].nama, bacaTanda(tempel)!.rows[0].utuh], ["Sari Contoh", false]);
    // Celah yang lebih lebar dari isian tanda tangannya = ada bagian yang tidak ikut ditandatangani.
    const m = /\/ByteRange \[0 (\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(tandaRsa.toString("latin1"))!, geser = ganti(tandaRsa, m[0], `/ByteRange [0 ${String(Number(m[1]) - 5)} ${m[2]} ${m[3]}`.padEnd(m[0].length - 1) + "]"); assert.equal(bacaTanda(geser), null);
});
/** Isi DER yang bersisa satu bita: dulu berputar sampai memori aplikasinya habis. */
const bitaSisa = (() => { const k = "%PDF-1.7 /ByteRange [0 41 49 1] /Contents "; return Buffer.from(`${k.replace("41", String(k.length)).replace("49", String(k.length + 8))}<300100>\n`); })();
test("berkas tanpa tanda tangan dan yang rusak tidak menggagalkan penyimpanan", () => {
    for (const b of [Buffer.from("%PDF-1.4\nkosong"), Buffer.from("bukan pdf"), Buffer.alloc(0), Buffer.from("%PDF-1.7 /ByteRange [0 5 9 1] <00>"), bitaSisa, ganti(tandaRsa, "/Contents <3082", "/Contents <ffff"), tandaRsa.subarray(0, 700)]) assert.equal(bacaTanda(b), null);
});
