// Unduhan lokal Incaso. Snapshot form yang diserahkan, bukan saldo hasil penagihan berikutnya.
// Susunan kolom mengikuti form tagihan Incaso yang sudah dipakai (owner 19 Des 2026): No., Nomor Nota, Tanggal Nota, Nama Toko, Umur Nota, TOP,
// Over Due, Jumlah / Sisa Tagihan, Ket. Byr, lalu kolom isian tangan Tunai, Transfer, Nilai BG / Cek, Keterangan; tanda tangan Dibuat, Diterima,
// Diketahui. A4 mendatar; sampai NOTA_SETENGAH nota = dua salinan setengah lembar (Incaso + Sales), selebihnya NOTA_PENUH per halaman.
import { PDFDocument, StandardFonts, grayscale } from "pdf-lib";
import { waktuWita } from "@/lib/tampil";

type Nota = { custName: string | null; custCode: string; nomor: string; tanggalFaktur: string | null;
    jatuhTempo: string | null; sisa: number; nilai?: number | null; principle: string; dibuangPada: string | null };
type Form = { formId: number; salesName: string; salesCode: string; dibuatPada: string; nota: Nota[] };

export const NOTA_SETENGAH = 7;
export const NOTA_PENUH = 22;
const W = 841.89, H = 595.28; // A4 mendatar (pt)
const tgl = (s: string | null) => s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(2, 4)}` : "-";
const uang = (n: number) => Math.round(n).toLocaleString("en-US");
const aman = (s: string) => s.replace(/[^ -~\u00a0-\u00ff]/g, " ").replace(/\s+/g, " ").trim();
const hari = (a: string | null, b: string | null) => a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) : null;

/**
 * Umur = tanggal form − tanggal nota; TOP = jatuh tempo − tanggal nota; Over Due = umur − TOP (tidak negatif).
 * Ket. Byr (owner 19 Des 2026): BB = belum bayar sama sekali, C = cicil, sudah pernah dibayar tetapi belum lunas (sisa < nilai nota).
 */
export function angkaNota(n: Pick<Nota, "tanggalFaktur" | "jatuhTempo" | "sisa" | "nilai">, tanggal: string) {
    const umur = hari(n.tanggalFaktur, tanggal), top = hari(n.tanggalFaktur, n.jatuhTempo);
    return { umur, top, overDue: umur === null || top === null ? null : Math.max(0, umur - top),
        ket: n.nilai != null && Number(n.nilai) - Number(n.sisa) > 0.5 ? "C" : "BB" };
}

/**
 * Jam data di kaki cetakan (owner 22 Des 2026). Sisa di form = saat form disusun, jadi jam cocok dengan Accurate hanya disebut bila sapuannya
 * SELESAI sebelum form disusun (form yang disusun di tengah sapuan, atau sapuan siang, tidak membawa angka hasil sapuan itu).
 */
export function kalimatJamData(dibuatPada: string, sapuan?: { mulai: string; selesai: string } | null) {
    const cocok = sapuan && Date.parse(sapuan.selesai) <= Date.parse(dibuatPada) ? `, data dicocokkan dengan Accurate ${waktuWita(sapuan.mulai)} WITA` : "";
    return `Sisa tagihan saat form disusun, ${waktuWita(dibuatPada)} WITA${cocok}.`;
}

export async function formTagihanPdf(form: Form, tanggal: string, sapuan?: { mulai: string; selesai: string } | null, incaso?: string) {
    const rows = form.nota.filter(n => !n.dibuangPada);
    if (!rows.length) throw Error("Tidak ada nota aktif untuk dicetak.");
    const doc = await PDFDocument.create();
    doc.setTitle(`Form tagihan ${form.salesCode} ${tanggal}`);
    const regular = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const total = (a: Nota[]) => uang(a.reduce((s, n) => s + Math.round(Number(n.sisa) * 100), 0) / 100);
    const singkat = rows.length <= NOTA_SETENGAH;
    const batas = singkat ? NOTA_SETENGAH : NOTA_PENUH;
    const halaman = Math.ceil(rows.length / batas);
    const x = 24, width = W - 2 * x;
    const kolom: [string, number, "kiri" | "tengah" | "kanan"][] = [
        ["No.", 22, "tengah"], ["Nomor Nota", 98, "kiri"], ["Tanggal Nota", 50, "tengah"], ["Nama Toko", 172, "kiri"], ["Umur Nota", 38, "tengah"],
        ["TOP", 26, "tengah"], ["Over Due", 36, "tengah"], ["Jumlah / Sisa Tagihan", 76, "kanan"], ["Ket. Byr", 32, "tengah"],
        ["Tunai", 60, "tengah"], ["Transfer", 60, "tengah"], ["Nilai BG / Cek", 60, "tengah"], ["Keterangan", 0, "tengah"],
    ];
    kolom[kolom.length - 1][1] = width - kolom.reduce((t, k) => t + k[1], 0);
    for (let i = 0; i < halaman; i++) {
        const p = doc.addPage([W, H]);
        const list = rows.slice(i * batas, (i + 1) * batas);
        for (const copy of singkat ? [0, 1] : [0]) {
            const top = H - copy * H / 2;
            const line = (x1: number, y1: number, x2: number, y2: number, thickness = 0.5) =>
                p.drawLine({ start: { x: x1, y: top - y1 }, end: { x: x2, y: top - y2 }, thickness, color: grayscale(0.25) });
            const txt = (s: string, left: number, y: number, max: number, size = 8.5, strong = false, rata: "kiri" | "tengah" | "kanan" = "kiri") => {
                const font = strong ? bold : regular;
                const value = aman(s);
                const actual = Math.min(size, size * max / Math.max(1, font.widthOfTextAtSize(value, size)));
                const lebar = font.widthOfTextAtSize(value, actual);
                p.drawText(value, { x: left + (rata === "kanan" ? max - lebar : rata === "tengah" ? (max - lebar) / 2 : 0), y: top - y, font, size: actual });
            };
            txt("FORM TAGIHAN", x, 26, 120, 13, true);
            txt(`${form.salesName} (${form.salesCode})   /   ${[...new Set(list.map(n => n.principle))].join(", ")}${incaso ? `   /   ${incaso}` : ""}`, x + 130, 26, 400, 10, true);
            txt(`Tanggal ${tgl(tanggal)}   |   FT-${tanggal.replaceAll("-", "")}-${form.formId}   |   Hal. ${i + 1}/${halaman}${singkat ? `   |   ${copy ? "Arsip Sales" : "Arsip Incaso"}` : ""}`,
                x + 540, 26, width - 540, 9, false, "kanan");
            let y = 34;
            const baris = (isi: string[], tinggi: number, header = false, arsir = false) => {
                let a = x;
                if (header || arsir) p.drawRectangle({ x, y: top - y - tinggi, width, height: tinggi, color: grayscale(header ? 0.82 : 0.94) });
                line(x, y, x + width, y);
                isi.forEach((v, j) => {
                    const [, w, rata] = kolom[j];
                    line(a, y, a, y + tinggi);
                    txt(v, a + 3, y + tinggi / 2 + 3, w - 6, header ? 7.6 : 8.5, header, header ? "tengah" : rata);
                    a += w;
                });
                line(a, y, a, y + tinggi);
                y += tinggi;
            };
            baris(kolom.map(k => k[0]), 20, true);
            list.forEach((n, k) => {
                const a = angkaNota(n, tanggal);
                const angka = (v: number | null) => v === null ? "-" : String(v);
                baris([String(i * batas + k + 1), n.nomor, tgl(n.tanggalFaktur), `${n.custName ?? ""} {${n.custCode}}`, angka(a.umur), angka(a.top), angka(a.overDue),
                    uang(Number(n.sisa)), a.ket, "", "", "", ""], 18, false, k % 2 === 0);
            });
            baris(["", "", "", `Jumlah ${list.length} nota${halaman > 1 ? ` (form: ${rows.length} nota, Rp ${total(rows)})` : ""}`, "", "", "", total(list), "", "", "", "", ""], 18);
            line(x, y, x + width, y);
            y += 6;
            // Tanda tangan dalam satu kotak, seperti form yang dipakai Incaso.
            const tinggiTtd = 58;
            p.drawRectangle({ x, y: top - y - tinggiTtd, width, height: tinggiTtd, borderColor: grayscale(0.25), borderWidth: 0.5 });
            ["Di buat oleh,", "Di terima oleh,", "Di ketahui oleh,"].forEach((s, j) => {
                const a = x + width * (j * 2 + 1) / 6 - 90;
                txt(s, a, y + 12, 180, 8.5, false, "tengah");
                txt("................................................", a, y + 50, 180, 8.5, false, "tengah");
            });
            txt("BB = belum bayar, C = cicil (sudah dibayar sebagian). Umur, TOP, dan Over Due dalam hari.", x, y + tinggiTtd + 10, width / 2, 7);
            txt(kalimatJamData(form.dibuatPada, sapuan), x + width / 2, y + tinggiTtd + 10, width / 2, 7, false, "kanan");
        }
        if (singkat) p.drawLine({ start: { x: 12, y: H / 2 }, end: { x: W - 12, y: H / 2 }, dashArray: [4, 5], thickness: 0.45 });
    }
    return doc.save();
}
