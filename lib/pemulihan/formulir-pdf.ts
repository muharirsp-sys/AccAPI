/*
 * Tujuan: Cetakan formulir manual F01–F20 (Q961–Q965, Q1097; rancangan 12-Formulir-manual-Sales) dibuat di peramban: lembar kosong, lembar bernomor,
 *   F01 yang sudah terisi dari JKS, dan paket lengkap dengan halaman cara kerja saat gangguan.
 * Caller: app/(dashboard)/pemulihan/Pemulihan.tsx. Uji: ./aturan.test.ts. Dependensi: pdf-lib, ./formulir, ./aturan.
 * Main Functions: formulirPdf. Side Effects: tidak ada (mengembalikan byte PDF).
 */
import { PDFDocument, StandardFonts, grayscale, type PDFFont, type PDFPage } from "pdf-lib";
import { JENIS_GANGGUAN, LANGKAH_PEMULIHAN } from "./aturan";
import { FORMULIR, KEPALA_UMUM, type Formulir } from "./formulir";

/** `kepala` = nilai yang sudah diketahui per label; `baris` = isi tabel (halaman bertambah bila tidak muat). */
export type Lembar = { kode: string; nomor?: string; kepala?: Record<string, string>; baris?: string[][] };
const aman = (s: string) => s.replace(/[–—]/g, "-").replace(/[^ -~\u00a0-\u00ff]/g, " ").trim();
const ABU = grayscale(0.35), M = 32;
const JUMLAH_BARIS = { tegak: 12, datar: 14 };

function pecah(font: PDFFont, s: string, size: number, lebar: number): string[] {
    const keluar: string[] = [];
    let kini = "";
    for (const k of aman(s).split(/ +/)) { const coba = kini ? `${kini} ${k}` : k; if (kini && font.widthOfTextAtSize(coba, size) > lebar) { keluar.push(kini); kini = k; } else kini = coba; }
    return kini ? [...keluar, kini] : keluar;
}

export async function formulirPdf(lembar: readonly Lembar[], o: { sampul?: boolean } = {}): Promise<Uint8Array> {
    const doc = await PDFDocument.create();
    doc.setTitle(o.sampul ? "Paket formulir manual" : `Formulir manual ${[...new Set(lembar.map((l) => l.kode))].join(", ")}`);
    const biasa = await doc.embedFont(StandardFonts.Helvetica), tebal = await doc.embedFont(StandardFonts.HelveticaBold);
    const alat = (p: PDFPage) => {
        const H = p.getHeight();
        return {
            H, W: p.getWidth(),
            /** Teks satu baris, dikecilkan bila tidak muat. `y` = dari atas halaman ke garis dasar. */
            tulis: (s: string, x: number, y: number, maks: number, size = 9, kuat = false) => {
                const f = kuat ? tebal : biasa, v = aman(s);
                p.drawText(v, { x, y: H - y, font: f, size: Math.min(size, size * maks / Math.max(1, f.widthOfTextAtSize(v, size))) });
            },
            kotak: (x: number, y: number, w: number, h: number, isi?: number) => p.drawRectangle({ x, y: H - y - h, width: w, height: h, borderColor: ABU, borderWidth: 0.6, ...(isi ? { color: grayscale(isi) } : {}) }),
        };
    };
    if (o.sampul) sampul(alat(doc.addPage([595.28, 841.89])), biasa);
    for (const l of lembar) {
        const f = FORMULIR.find((x) => x.kode === l.kode);
        if (!f) throw Error(`Formulir ${l.kode} tidak dikenal.`);
        const muat = f.mendatar ? JUMLAH_BARIS.datar : JUMLAH_BARIS.tegak, isi = l.baris ?? [], hal = Math.max(1, Math.ceil(isi.length / muat));
        for (let i = 0; i < hal; i++) satu(alat(doc.addPage(f.mendatar ? [841.89, 595.28] : [595.28, 841.89])), biasa, f, l, isi.slice(i * muat, (i + 1) * muat), muat, i, hal);
    }
    return doc.save();
}
type Alat = { H: number; W: number; tulis: (s: string, x: number, y: number, maks: number, size?: number, kuat?: boolean) => void; kotak: (x: number, y: number, w: number, h: number, isi?: number) => void };

function satu(a: Alat, font: PDFFont, f: Formulir, l: Lembar, isi: string[][], muat: number, hal: number, jumlah: number) {
    const lebar = a.W - 2 * M;
    a.tulis("CV SURYA PERKASA  /  FORMULIR MANUAL", M, 32, 260, 8);
    a.tulis(l.nomor ?? "", a.W - M - 230, 32, 230, 11, true);
    a.tulis(f.kode, M, 58, 50, 20, true);
    a.tulis(f.judul, M + 52, 57, lebar - 200, 15, true);
    a.tulis(`Pemilik: ${f.pemilik}${jumlah > 1 ? `   Hal. ${hal + 1}/${jumlah}` : ""}`, a.W - M - 160, 57, 160, 8.5);
    let y = 70;
    const kolomKepala = f.mendatar ? 4 : 2, semua = [...KEPALA_UMUM, ...f.kepala], w = lebar / kolomKepala, t = 31;
    semua.forEach((k, i) => {
        const x = M + (i % kolomKepala) * w, yy = y + Math.floor(i / kolomKepala) * t;
        a.kotak(x, yy, w, t);
        a.tulis(k, x + 4, yy + 9, w - 8, 7);
        const nilai = k === KEPALA_UMUM[0] ? l.nomor : l.kepala?.[k];
        if (nilai) a.tulis(nilai, x + 4, yy + 23, w - 8, 10, true);
    });
    y += Math.ceil(semua.length / kolomKepala) * t + 12;
    for (const s of pecah(font, f.petunjuk, 8.5, lebar)) { a.tulis(s, M, y, lebar, 8.5); y += 11; }
    y -= 3;
    // Kolom pertama (nama barang, toko, nota) lebih lebar dari yang lain.
    const no = 24, bagian = f.mendatar ? f.kolom.map((k) => k === "Nama toko" || k === "Catatan" ? 1.7 : k === "TOP" || k.startsWith("Umur") || k.startsWith("OD") ? 0.6 : 1) : f.kolom.map((_, i) => i === 0 ? 1.7 : i === f.kolom.length - 1 ? 1.3 : 0.9);
    const satuan = (lebar - no) / bagian.reduce((x, b) => x + b, 0), lebarKolom = [no, ...bagian.map((b) => b * satuan)];
    const bawah = f.mendatar ? 100 : 190, tinggi = (a.H - y - 18 - bawah) / muat;
    const baris = (sel: string[], h: number, kepala = false) => {
        let x = M;
        lebarKolom.forEach((lw, j) => { a.kotak(x, y, lw, h, kepala ? 0.88 : undefined); if (sel[j]) a.tulis(sel[j], x + 3, y + h / 2 + 3, lw - 6, kepala ? 8 : 9, kepala); x += lw; });
        y += h;
    };
    baris(["No.", ...f.kolom], 18, true);
    for (let i = 0; i < muat; i++) baris([String(hal * muat + i + 1), ...(isi[i] ?? [])], tinggi);
    y += 6;
    if (!f.mendatar) { a.kotak(M, y, lebar, 44); a.tulis("Bukti terlampir, pengecualian, dan tindakan berikutnya", M + 4, y + 10, lebar - 8, 7); y += 50; }
    const wt = lebar / f.ttd.length;
    f.ttd.forEach((s, i) => { a.kotak(M + i * wt, y, wt, 56); a.tulis(s, M + i * wt + 4, y + 11, wt - 8, 8, true); a.tulis("Nama, tanda tangan, dan jam", M + i * wt + 4, y + 51, wt - 8, 7); });
    y += 62;
    // Diisi petugas pemulihan sesudah sistem kembali (Q974: jam kejadian terpisah dari jam input ulang).
    if (!f.mendatar) {
        a.kotak(M, y, lebar, 40, 0.95);
        a.tulis("PEMULIHAN", M + 4, y + 13, 70, 8, true);
        a.tulis("Tanggal dan jam input ulang ____________________    Nomor hasil __________________________", M + 74, y + 13, lebar - 78, 8);
        a.tulis("Pemeriksa ____________________    Hasil: sudah ada / diinput ulang / belum pasti    Nomor F19 ______________", M + 4, y + 31, lebar - 8, 8);
    } else a.tulis("PEMULIHAN   Jam input ulang ______________   Nomor hasil ____________________   Pemeriksa ____________________   Nomor F19 ______________", M, y + 10, lebar, 8);
}

function sampul(a: Alat, font: PDFFont) {
    const lebar = a.W - 2 * M;
    a.tulis("CV SURYA PERKASA", M, 40, 260, 9);
    a.tulis("Cara kerja saat gangguan", M, 66, lebar, 20, true);
    let y = 92;
    const bagian = (judul: string) => { y += 8; a.tulis(judul, M, y, lebar, 12, true); y += 16; };
    const isi = (s: string, kiri = 0) => { for (const b of pecah(font, s, 10, lebar - kiri)) { a.tulis(b, M + kiri, y, lebar - kiri, 10); y += 13; } y += 3; };
    bagian("Yang selalu berlaku");
    for (const s of ["Setiap lembar punya satu nomor. Batal, rusak, dan hilang tetap dilaporkan.", "Tulis jam kejadian yang sebenarnya, bukan jam menyalin.",
        "Uang diterima dengan F17 dan diserahkan dengan F18, dihitung berdua.", "Yang sudah telanjur dikirim ke Accurate dan hasilnya belum pasti tidak dikirim ulang. Cari dulu.",
        "Barang keluar tanpa faktur hanya dengan F11 yang disetujui Sales dan Finance."]) isi(`-  ${s}`);
    bagian("Menurut jenis gangguan");
    for (const g of Object.values(JENIS_GANGGUAN)) { a.tulis(g.label, M, y, 130, 10, true); isi(g.cara, 136); }
    bagian("Sesudah pulih");
    LANGKAH_PEMULIHAN.forEach((s, i) => isi(`${i + 1}.  ${s}`));
    bagian("Daftar formulir");
    const separuh = Math.ceil(FORMULIR.length / 2), y0 = y;
    FORMULIR.forEach((f, i) => a.tulis(`${f.kode}  ${f.judul} (${f.pemilik})`, M + (i < separuh ? 0 : lebar / 2), y0 + (i % separuh) * 13, lebar / 2 - 10, 9));
    y = y0 + separuh * 13;
    bagian("Orang yang dihubungi");
    for (const s of ["IT", "Kepala departemen", "Penanggung jawab keadaan darurat"]) { a.tulis(s, M, y, 180, 10); a.tulis("________________________    Pengganti  ________________________", M + 186, y, lebar - 186, 10); y += 18; };
}
