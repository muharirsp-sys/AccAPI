/*
 * Tujuan: Menjaga teks layar tetap memakai bahasa sehari-hari (pemilik, 25 Des 2026: "gunakan bahasa umum, kenapa pencapaian jadi Laju").
 * Caller: npm test. Dependensi: typescript (parser), git ls-files.
 * Main Functions: teksLayar (teks JSX, atribut, string, dan templat yang bisa tampil), daftar JANGAN beserta gantinya.
 * Side Effects: baca berkas sumber saja.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import ts from "typescript";

/** Kata yang tidak dipakai orang kantor -> gantinya. Padanan lengkap dan alasannya: DESIGN.md bagian Bahasa. */
const JANGAN: Array<[RegExp, string]> = [
    [/\blaju(nya)?\b/i, "pencapaian / membatasi permintaan"],
    [/\bcapaian/i, "pencapaian"],
    [/\bgerbang/i, "pemeriksaan / syarat"],
    [/\bgalat/i, "kesalahan / gagal"],
    [/\bperamban/i, "browser"],
    [/\btemplat(nya)?\b/i, "template"],
    [/\b(di|ter|ke)?saring(an(nya)?|kan)?\b/i, "filter"],
    [/\b(di|ter|me|peny)?(segarkan|nyegarkan|egaran)\b|\btersegarkan\b/i, "muat ulang"],
    [/\btenggat/i, "batas waktu"],
    [/\bambang(nya)?\b/i, "batas"],
    [/\bklop\b/i, "cocok"],
    [/\bbertuan\b/i, "belum dikenali"],
    [/\bpenyebut(nya)?\b/i, "pembagi"],
    [/\bkonstanta/i, "ketentuan"],
    [/\bpreset\b/i, "bawaan"],
    [/\bpool\b/i, "daftar tunggu / total dana"],
    [/\bstrata\b/i, "tingkat"],
    [/\busang\b/i, "sudah lama"],
    [/\bambigu\b/i, "lebih dari satu yang cocok"],
    [/\boverride\b/i, "tetap kirim"],
    [/\bterpetakan\b/i, "sudah dihubungkan"],
    [/\bjejak/i, "riwayat"],
    [/\bhierarki/i, "struktur tim"],
    [/\bpemegang izin\b/i, "yang punya izin"],
    [/\bbaca-saja\b/i, "hanya bisa dilihat"],
    [/\b(luring|daring)\b/i, "tanpa sinyal / online"],
    [/\bantarbagian\b/i, "antar bagian"],
    [/\b(registry|idempoten|kapabilitas|pramuat|cacahan)\b/i, "kata biasa"],
];

/** Teks yang bukan untuk pengguna, dicocokkan dengan "berkas teks". Setiap baris butuh alasan. */
const KECUALI: Array<[RegExp, string]> = [
    [/^app\/\(cetak\)\/layout\.tsx @page/, "CSS halaman cetak"],
    [/^app\/\S+Stok(Saran|Toko)\.tsx …-galat$/, "id elemen HTML"],
    [/^app\/.* \/api\/rekapan-nota\/pool\?/, "alamat API"],
    [/^lib\/pelunasan\/uji\//, "data uji"],
    [/ Galat(Baca|Kirim)$/, "nama kelas kesalahan"],
    [/^lib\/kasir\/rekonsiliasi\.ts klop/, "pesan untuk pemrogram (nilai negatif tidak pernah sampai ke sini)"],
    [/^lib\/pptx\.ts [^]*<Override PartName="\/ppt\//, "nama tag baku di dalam berkas PowerPoint"],
    [/^lib\/principal\/laporan\.ts /, "berkas SQL untuk IT, bukan layar"],
    [/^lib\/sales-history\/fuzzy\.ts ambang AUTO$/, "catatan hitungan yang tidak ditampilkan"],
    [/^lib\/super-ai\/(aturan|kata-umum)\.ts /, "kata yang dikenali dari pertanyaan pengguna"],
    [/^lib\/tindakan-sales-db\.ts /, "potongan SQL"],
];

export function teksLayar(berkas: string, isi: string): Array<{ baris: number; teks: string }> {
    const sf = ts.createSourceFile(berkas, isi, ts.ScriptTarget.Latest, true, berkas.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const hasil: Array<{ baris: number; teks: string }> = [];
    const catat = (n: ts.Node, teks: string) => hasil.push({ baris: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1, teks: teks.replace(/\s+/g, " ").trim() });
    const jalan = (n: ts.Node): void => {
        if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n) || ts.isLiteralTypeNode(n)) return;
        if (ts.isCallExpression(n) && /^console\./.test(n.expression.getText(sf))) return;
        if (ts.isJsxAttribute(n) && /^(className|href|id|key|name|value|src|htmlFor|data-.*)$/.test(n.name.getText(sf)) && n.initializer && ts.isStringLiteral(n.initializer)) return;
        if (ts.isJsxText(n)) catat(n, n.text);
        // Kode tanpa spasi berhuruf kecil (nilai enum, kunci objek, nama izin) bukan teks layar.
        else if (ts.isStringLiteralLike(n) && (/\s/.test(n.text) || /^[A-Z][a-z]/.test(n.text))) catat(n, n.text);
        else if (ts.isTemplateExpression(n)) catat(n, [n.head.text, ...n.templateSpans.map((s) => `…${s.literal.text}`)].join(""));
        ts.forEachChild(n, jalan);
    };
    jalan(sf);
    return hasil.filter((h) => h.teks);
}

const SQL = /\b(SELECT|INSERT INTO|UPDATE|DELETE FROM|CREATE|ALTER|WHERE|COALESCE)\b/;

test("teks layar memakai bahasa sehari-hari", () => {
    const berkas = execFileSync("git", ["ls-files", "app", "components", "lib"], { encoding: "utf8" }).split("\n")
        .filter((f) => /\.tsx?$/.test(f) && !/\.(test|spec|d)\.tsx?$/.test(f) && f.startsWith(process.env.BAHASA_FOLDER ?? ""));
    const salah: string[] = [];
    for (const f of berkas) {
        for (const { baris, teks } of teksLayar(f, readFileSync(f, "utf8"))) {
            if (SQL.test(teks) || KECUALI.some(([p]) => p.test(`${f} ${teks}`))) continue;
            const kena = JANGAN.filter(([p]) => p.test(teks));
            if (kena.length) salah.push(`${f}:${baris} "${teks.slice(0, 120)}" -> ${kena.map(([, g]) => g).join("; ")}`);
        }
    }
    assert.equal(salah.length, 0, `${salah.length} teks memakai kata yang tidak umum:\n${salah.join("\n")}`);
});

test("teksLayar: teks JSX, string, dan templat terbaca; kode dan console tidak", () => {
    const t = teksLayar("a.tsx", 'const a = <b className="laju x" title="Laju tim">Laju {n}%</b>; const k = "laju_tim"; console.error("galat laju"); const s = `Gerbang ${x} tutup`;');
    assert.deepEqual(t.map((x) => x.teks), ["Laju tim", "Laju", "%", "Gerbang … tutup"]);
});
