/*
 * Tujuan: Label QR aset (owner Q497) dalam PDF A4, 24 label selembar. Kodenya berisi alamat halaman aset, dan yang bisa melihat isinya tetap ditentukan akun yang membukanya.
 * Caller: app/api/umum/label. Uji: ./label.test.ts (dibandingkan dengan hasil pembuat QR lain). Dependensi: pdf-lib. Main Functions: kotakQr, labelAset. Side Effects: tidak ada.
 */
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

// QR versi 5, koreksi tingkat M, isi byte: 37 x 37 kotak, 84 huruf, dua blok berisi 43 data dan 24 koreksi. Satu ukuran ini cukup untuk alamat halaman aset.
const SISI = 37, DATA = 43, KOREKSI = 24, BLOK = 2;
export const MAKS_QR = 84;
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++, x = x & 128 ? (x << 1) ^ 285 : x << 1) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; }
const kali = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
/** Sisa pembagian Reed-Solomon satu blok. */
function koreksi(data: Uint8Array): Uint8Array {
    let g = [1];
    for (let i = 0; i < KOREKSI; i++) g = [...g, 0].map((x, j) => x ^ (j ? kali(g[j - 1], EXP[i]) : 0));
    const r = new Uint8Array(data.length + KOREKSI); r.set(data);
    for (let i = 0; i < data.length; i++) { const f = r[i]; if (f) for (let j = 1; j <= KOREKSI; j++) r[i + j] ^= kali(g[j], f); }
    return r.slice(data.length);
}
/** Baris berisi kotak gelap (true) dan terang. Pola penutupnya selalu nomor 0. */
export function kotakQr(teks: string): boolean[][] {
    const isi = new TextEncoder().encode(teks);
    if (isi.length > MAKS_QR) throw new Error(`Alamatnya lebih dari ${MAKS_QR} huruf.`);
    const bit: number[] = [], tulis = (n: number, panjang: number) => { for (let i = panjang - 1; i >= 0; i--) bit.push((n >> i) & 1); };
    tulis(4, 4); tulis(isi.length, 8); isi.forEach((b) => tulis(b, 8)); tulis(0, Math.min(4, DATA * BLOK * 8 - bit.length)); while (bit.length % 8) bit.push(0);
    const data = Uint8Array.from({ length: DATA * BLOK }, (_, i) => (i * 8 < bit.length ? parseInt(bit.slice(i * 8, i * 8 + 8).join(""), 2) : (i - bit.length / 8) % 2 ? 17 : 236));
    const blok = Array.from({ length: BLOK }, (_, i) => data.slice(i * DATA, (i + 1) * DATA)), ec = blok.map(koreksi), alir: number[] = [];
    for (const [sumber, n] of [[blok, DATA], [ec, KOREKSI]] as const) for (let i = 0; i < n; i++) for (const b of sumber) alir.push(b[i]);
    const m: (boolean | null)[][] = Array.from({ length: SISI }, () => Array(SISI).fill(null)), taruh = (y: number, x: number, v: boolean) => { if (y >= 0 && x >= 0 && y < SISI && x < SISI) m[y][x] = v; };
    // Tiga sudut, satu penanda dalam, garis bantu, lalu kotak tetap.
    for (const [y0, x0] of [[0, 0], [0, SISI - 7], [SISI - 7, 0]]) for (let y = -1; y < 8; y++) for (let x = -1; x < 8; x++) { const t = Math.max(Math.abs(y - 3), Math.abs(x - 3)); taruh(y0 + y, x0 + x, t !== 2 && t < 4); }
    for (let y = -2; y < 3; y++) for (let x = -2; x < 3; x++) taruh(SISI - 7 + y, SISI - 7 + x, Math.max(Math.abs(y), Math.abs(x)) !== 1);
    for (let i = 8; i < SISI - 8; i++) m[6][i] = m[i][6] = i % 2 === 0;
    // Keterangan format: koreksi M (00), penutup 0, beserta 10 angka koreksinya.
    const FORMAT = 0b101010000010010, f = (i: number) => ((FORMAT >> i) & 1) === 1;
    for (let i = 0; i < 15; i++) { taruh(i < 6 ? i : i < 8 ? i + 1 : SISI - 15 + i, 8, f(i)); taruh(8, i < 8 ? SISI - 1 - i : i === 8 ? 7 : 14 - i, f(i)); }
    m[SISI - 8][8] = true;
    let n = 0;
    for (let kanan = SISI - 1, naik = true; kanan > 0; kanan -= 2, naik = !naik) {
        if (kanan === 6) kanan--;
        for (let i = 0; i < SISI; i++) for (const x of [kanan, kanan - 1]) { const y = naik ? SISI - 1 - i : i; if (m[y][x] !== null) continue; const b = n < alir.length * 8 ? (alir[n >> 3] >> (7 - (n & 7))) & 1 : 0; n++; m[y][x] = (b === 1) !== ((y + x) % 2 === 0); }
    }
    return m as boolean[][];
}

const POTONG = (s: string, maks: number, lebar: (s: string) => number) => { if (lebar(s) <= maks) return s; let t = s; while (t && lebar(`${t}...`) > maks) t = t.slice(0, -1); return `${t.trimEnd()}...`; };
/** Huruf di luar huruf biasa diganti tanda tanya karena fon bawaan PDF tidak memuatnya. */
const latin = (s: string) => s.replace(/[^\x20-\x7e\xa0-\xff]/g, "?");
export async function labelAset(aset: readonly { kode: string; nama: string; ket: string }[], alamat: (kode: string) => string): Promise<Uint8Array> {
    const pdf = await PDFDocument.create(), biasa = await pdf.embedFont(StandardFonts.Helvetica), tebal = await pdf.embedFont(StandardFonts.HelveticaBold), W = 595.28, H = 841.89, kolom = 3, baris = 8, l = W / kolom, t = H / baris, sisi = 74, hitam = rgb(0, 0, 0);
    for (let i = 0; i < aset.length; i++) {
        const ke = i % (kolom * baris), hal = ke ? pdf.getPage(pdf.getPageCount() - 1) : pdf.addPage([W, H]), x0 = (ke % kolom) * l + 14, y0 = H - Math.floor(ke / kolom) * t - (t + sisi) / 2, q = kotakQr(alamat(aset[i].kode)), k = sisi / SISI;
        hal.drawSvgPath(q.flatMap((r, y) => r.flatMap((g, x) => (g ? [`M${x} ${y}h1v1h-1z`] : []))).join(""), { x: x0, y: y0 + sisi, scale: k, color: hitam });
        const xt = x0 + sisi + 8, maks = l - 14 - sisi - 8 - 8;
        hal.drawText(aset[i].kode, { x: xt, y: y0 + sisi - 14, size: 13, font: tebal });
        // Nama paling banyak dua baris.
        const kata = latin(aset[i].nama).split(" "); let satu = "";
        while (kata.length && biasa.widthOfTextAtSize(`${satu} ${kata[0]}`.trim(), 8) <= maks) satu = `${satu} ${kata.shift()}`.trim();
        if (!satu) satu = POTONG(kata.splice(0).join(" "), maks, (s) => biasa.widthOfTextAtSize(s, 8));
        [satu, POTONG(kata.join(" "), maks, (s) => biasa.widthOfTextAtSize(s, 8)), POTONG(latin(aset[i].ket), maks, (s) => biasa.widthOfTextAtSize(s, 8))].filter(Boolean).forEach((s, j) => hal.drawText(s, { x: xt, y: y0 + sisi - 28 - j * 11, size: 8, font: biasa }));
    }
    return pdf.save();
}
