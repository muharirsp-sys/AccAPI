/*
 * Tujuan: Mencegah tombol yang tampak terkunci tetapi tetap bisa diklik (audit 24 Des 2026): `disabledReason` pada Button hanya penjelasan,
 *   yang mengunci adalah `disabled`. Puluhan tombol memberi alasan tetap dan menentukan terkunci lewat `disabled`, jadi Button tidak boleh
 *   menebak dari alasannya; setiap pemakaian wajib menulis keduanya.
 * Caller: npm test (PR dan gerbang deploy).
 * Dependensi: typescript (pengurai JSX), node:fs, node:test.
 * Main Functions: tanpaKunci.
 * Side Effects: Membaca berkas .tsx.
 */
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

/** Baris `<Button>` yang memberi disabledReason tanpa disabled. */
export function tanpaKunci(isi: string): string[] {
    const sf = ts.createSourceFile("x.tsx", isi, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), temuan: string[] = [];
    const telusuri = (n: ts.Node) => {
        if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.tagName.getText() === "Button") {
            const punya = new Set(n.attributes.properties.map((a) => (ts.isJsxAttribute(a) ? a.name.getText() : "")));
            if (punya.has("disabledReason") && !punya.has("disabled")) temuan.push(`${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}: ${n.getText().replace(/\s+/g, " ").slice(0, 120)}`);
        }
        ts.forEachChild(n, telusuri);
    };
    telusuri(sf);
    return temuan;
}

test("tombol yang memberi alasan terkunci juga benar-benar dikunci", () => {
    const berkas = globSync(["app/**/*.tsx", "components/**/*.tsx"]).map((f) => f.replaceAll("\\", "/"));
    assert.ok(berkas.length > 100, `hanya ${berkas.length} berkas terbaca; pola glob salah?`);
    const temuan = berkas.flatMap((f) => { const isi = readFileSync(f, "utf8"); return isi.includes("disabledReason") ? tanpaKunci(isi).map((b) => `${f}:${b}`) : []; });
    assert.deepEqual(temuan, [], "Tambahkan disabled={...}: disabledReason hanya menjelaskan, tidak mengunci tombol.");
});

test("penjaga mengenali pelanggaran dan tidak salah tangkap", () => {
    assert.equal(tanpaKunci('const x = <Button disabledReason={kurang} onClick={f}>Simpan</Button>;').length, 1);
    assert.equal(tanpaKunci('const x = <Button busy={b} disabledReason="Isi dulu" />;').length, 1);
    assert.equal(tanpaKunci('const x = <><Button disabled={!sah} disabledReason="Isi dulu" /><Button onClick={f}>Batal</Button><Foto disabledReason={k} /></>;').length, 0);
});
