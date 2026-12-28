/*
 * Tujuan: Cetakan daftar muatan satu perjalanan (gudang menyiapkan dan menyerahkan barang) dan surat retur barang (SRB) yang dibawa driver ke toko.
 * Caller: app/api/pengiriman/cetak/route.ts. Dependensi: pdf-lib. Main Functions: muatanPdf, srbPdf, rekapBarang. Side Effects: tidak ada.
 */
import { PDFDocument, StandardFonts, grayscale, type PDFFont, type PDFPage } from "pdf-lib";
import { labelKondisiRetur } from "@/lib/form-kontrol/saran-stok";
import type { PerjalananRinci } from "./db";
import type { SrbRinci } from "@/lib/retur/db";
import { sisaAmbil } from "@/lib/retur/aturan";

const W = 595.28, H = 841.89, X = 32, LEBAR = W - 2 * X; // A4 tegak (pt)
const aman = (s: string) => s.replace(/[^ -~\u00a0-\u00ff]/g, " ").replace(/\s+/g, " ").trim();
const tgl = (s: string) => s.split("-").reverse().join("/");
const angka = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 4 });
type Kolom = [judul: string, lebar: number, rata?: "kanan"];

/** Jumlah tiap barang di seluruh nota, untuk menyiapkan muatan sekali jalan. Satuan berbeda tidak dijumlahkan. */
export function rekapBarang(nota: readonly { barang: readonly { kode: string; nama: string; satuan: string; dikirim: number }[] }[]) {
    const per = new Map<string, { kode: string; nama: string; satuan: string; jumlah: number; nota: number }>();
    for (const n of nota) for (const b of n.barang) {
        const k = `${b.kode}|${b.satuan}`, x = per.get(k) ?? { kode: b.kode, nama: b.nama, satuan: b.satuan, jumlah: 0, nota: 0 };
        x.jumlah = Math.round((x.jumlah + b.dikirim) * 10_000) / 10_000; x.nota++; per.set(k, x);
    }
    return [...per.values()].sort((a, b) => a.nama.localeCompare(b.nama, "id"));
}

async function lembar(judul: string, kanan: string) {
    const doc = await PDFDocument.create(), biasa = await doc.embedFont(StandardFonts.Helvetica), tebal = await doc.embedFont(StandardFonts.HelveticaBold);
    doc.setTitle(judul);
    let p: PDFPage, y = 0, hal = 0;
    const tulis = (s: string, x: number, maks: number, ukuran = 9, f: PDFFont = biasa, rataKanan = false) => {
        let v = aman(s);
        while (v.length > 1 && f.widthOfTextAtSize(v, ukuran) > maks) v = v.slice(0, -1);
        p.drawText(v, { x: rataKanan ? x + maks - f.widthOfTextAtSize(v, ukuran) : x, y: H - y, size: ukuran, font: f });
    };
    const halaman = () => { p = doc.addPage([W, H]); hal++; y = 40; tulis(judul, X, 340, 14, tebal); tulis(`${kanan}   Hal. ${hal}`, X + 340, LEBAR - 340, 9, biasa, true); y += 20; };
    const garis = (t = 0.5) => p.drawLine({ start: { x: X, y: H - y + 11 }, end: { x: X + LEBAR, y: H - y + 11 }, thickness: t, color: grayscale(0.3) });
    const muat = (perlu: number) => { if (y + perlu > H - 40) { halaman(); return true; } return false; };
    halaman();
    return {
        teks: (s: string, kuat = false) => { muat(14); tulis(s, X, LEBAR, 9.5, kuat ? tebal : biasa); y += 14; },
        jarak: (n: number) => { y += n; },
        tabel: (kolom: readonly Kolom[], isi: readonly string[][]) => {
            const baris = (v: readonly string[], f: PDFFont) => { let x = X; kolom.forEach(([, w, r], i) => { tulis(v[i], x + 2, w - 4, 8.5, f, r === "kanan"); x += w; }); y += 15; garis(); };
            const kepala = () => { garis(1); baris(kolom.map((k) => k[0]), tebal); };
            muat(45); y += 4; kepala();
            for (const v of isi) { if (muat(18)) kepala(); baris(v, biasa); }
            y += 6;
        },
        ttd: (nama: readonly string[]) => { muat(90); y += 8; nama.forEach((n, i) => { const w = LEBAR / nama.length; tulis(n, X + i * w, w - 10); }); y += 55; nama.forEach((_, i) => tulis("(..............................)", X + i * (LEBAR / nama.length), LEBAR / nama.length)); y += 14; },
        simpan: () => doc.save(),
    };
}

export async function muatanPdf(p: PerjalananRinci) {
    const d = await lembar("DAFTAR MUATAN", `Perjalanan ${p.id}   ${tgl(p.tanggal)}`), tanpa = p.nota.filter((n) => !n.barang.length);
    d.teks(`Kendaraan ${p.plat} (${p.jenis})   Driver ${p.driverNama}${p.kernet ? `   Kernet ${p.kernet}` : ""}`, true);
    d.teks(`${p.nota.length} nota${p.srb.length ? `, ${p.srb.length} SRB` : ""}. Barang di bawah menurut faktur Accurate.`);
    if (tanpa.length) d.teks(`Rincian ${tanpa.length} nota belum terbaca, lihat fakturnya: ${tanpa.slice(0, 6).map((n) => n.nomor).join(", ")}${tanpa.length > 6 ? ", dan lainnya" : ""}.`, true);
    const rekap = rekapBarang(p.nota);
    if (rekap.length) { d.jarak(6); d.teks("Jumlah barang yang dimuat", true); d.tabel([["Kode", 90], ["Nama barang", 281], ["Jumlah", 60, "kanan"], ["Satuan", 50], ["Nota", 50, "kanan"]], rekap.map((b) => [b.kode, b.nama, angka(b.jumlah), b.satuan, String(b.nota)])); }
    if (p.nota.length) { d.jarak(6); d.teks("Nota yang dibawa", true); d.tabel([["No.", 24], ["Nomor faktur", 105], ["Toko", 172], ["Area", 90], ["Paling lambat", 65], ["COD", 75, "kanan"]], p.nota.map((n, i) => [String(i + 1), n.nomor, `${n.toko} (${n.customerNo})`, n.area || "-", tgl(n.batas), n.cod ? angka(n.nilai) : "-"])); }
    if (p.srb.length) { d.jarak(6); d.teks("Barang retur yang diambil", true); d.tabel([["SRB", 90], ["Toko", 170], ["Barang", 191], ["Boleh diambil", 80, "kanan"]], p.srb.flatMap((s) => s.baris.map((b) => [s.nomor, s.toko, b.nama, `${angka(b.disetujui - b.diambil)} ${b.satuan}`]))); }
    d.ttd(["Disiapkan gudang,", "Dibawa driver,", "Diperiksa,"]);
    return d.simpan();
}

export async function srbPdf(s: SrbRinci) {
    const d = await lembar("SURAT RETUR BARANG", s.nomor);
    d.teks(`${s.toko} (${s.customerNo})`, true);
    d.teks(`Divisi ${s.principle}   Sales ${s.salesCode}   Berlaku sampai ${tgl(s.berlakuSampai)}`);
    d.teks("Hanya barang dan jumlah di bawah yang boleh diambil. Barang lain perlu persetujuan baru.");
    d.tabel([["Kode", 85], ["Nama barang", 206], ["Alasan", 90], ["Boleh diambil", 80, "kanan"], ["Diambil", 70, "kanan"]], s.baris.map((b) => [b.kode, b.nama, labelKondisiRetur(b.kondisi), `${angka(sisaAmbil(b))} ${b.satuan}`, ""]));
    d.teks("Dokumen ini bukan nota retur. Potongan tagihan mengikuti nota retur resmi dari kantor.");
    d.ttd(["Diserahkan toko,", "Diambil driver,", "Diterima gudang,"]);
    return d.simpan();
}
