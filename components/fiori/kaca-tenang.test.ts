/*
 * Tujuan: Menjaga semua layar, termasuk yang masuk dari cabang lain, tetap memakai token Kaca Tenang: tanpa warna hex/rgb dan tanpa kelas
 *   palet Tailwind di app/(dashboard), app/(auth), dan components.
 * Caller: npm test (PR dan gerbang deploy).
 * Dependensi: node:fs, node:test. Lembar cetak app/(cetak) tidak ikut: kertas memakai tintanya sendiri.
 * Main Functions: warnaLiar.
 * Side Effects: Membaca berkas .tsx.
 */
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";

/** Pengecualian yang disengaja: kamera layar penuh, kanvas foto KTP (JPEG tanpa transparansi), dan latar bawaan Dialog yang ditimpa .fi-dialog. */
const BOLEH = new Set(["components/form-kontrol/camera-capture.tsx", "app/(dashboard)/form-kontrol/tabs/NooFormulir.tsx", "components/ui/Dialog.tsx"]);
const PALET = "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const POLA = [
    new RegExp(`\\b(?:bg|text|border|ring|from|via|to|shadow|fill|stroke|outline|divide|accent)-(?:(?:${PALET})-\\d{2,3}|white|black)\\b`),
    /-\[(?:#|rgb|hsl)/, // bg-[#fff]
    /["'`:]\s*#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})["'`; ]/i, // color: "#fff"
    /["'`:]\s*(?:rgba?|hsla?)\(/i,
];

/** Baris berwarna langsung; komentar dilewati (nomor PR "#132" bukan warna). */
export function warnaLiar(isi: string): string[] {
    return isi.replace(/\/\*[\s\S]*?\*\//g, (k) => k.replace(/[^\n]/g, " ")).split("\n")
        .flatMap((baris, i) => (POLA.some((p) => p.test(baris.replace(/(^|\s)\/\/.*$/, ""))) ? [`${i + 1}: ${baris.trim().slice(0, 100)}`] : []));
}

test("semua layar memakai token Kaca Tenang, bukan warna langsung", () => {
    const berkas = globSync(["app/(dashboard)/**/*.tsx", "app/(auth)/**/*.tsx", "components/**/*.tsx"]).map((f) => f.replaceAll("\\", "/"));
    assert.ok(berkas.length > 100, `hanya ${berkas.length} berkas terbaca; pola glob salah?`);
    const temuan = berkas.filter((f) => !BOLEH.has(f)).flatMap((f) => warnaLiar(readFileSync(f, "utf8")).map((b) => `${f}:${b}`));
    assert.deepEqual(temuan, [], "Pakai token app/fiori.css (mis. var(--ink-muted), var(--pos)) atau komponen components/fiori.");
});

test("penjaga warna mengenali pelanggaran dan tidak salah tangkap", () => {
    for (const x of ['<p className="text-slate-500">', '<b className="bg-white">', 'style={{ color: "#fff" }}', 'className="bg-[#0071e3]"', 'background: "rgba(0,0,0,.4)"']) assert.equal(warnaLiar(x).length, 1, x);
    for (const x of ["// kontrak #132", "/* #134 */", '<a href="#item">', 'color: "var(--ink)"', 'className="text-ink-muted bg-surface"', 'title="PR #367"']) assert.equal(warnaLiar(x).length, 0, x);
});
