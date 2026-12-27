/*
 * Tujuan: Surat administrasi karyawan (owner Q355): isinya disusun dari contoh di Pengaturan dan data karyawan yang berlaku pada tanggal surat, disunting HRD, lalu diterbitkan dengan nomor resmi. Tidak ditulis AI. Yang sudah terbit tidak bisa diubah, hanya dibatalkan.
 * Caller: app/api/karyawan, app/api/saya, ./lihat. Uji: ./hr-pg.test.ts. Dependensi: ./aturan (isiContoh), ./dasar, ./setelan, pdf-lib. Main Functions: rancangSurat, simpanSurat, terbitkanSurat, batalSurat, suratPdf. Side Effects: tulis hr.surat, jejak.
 */
import { eq, sql } from "drizzle-orm";
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { hrAjuan, hrSurat } from "@/db/schema";
import { db } from "@/lib/db";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { IKATAN, JENIS_SURAT, isiContoh, type Ikatan, type JenisSurat } from "./aturan";
import { ASING, BERUBAH, SUDAH_ADA, TIADA, baris, catat, kunci, muatKaryawan, tolak, type Aktor, type Isian, type Tolak } from "./dasar";
import { daftarOrang } from "./hitung";
import { muatSetelan, paragraf, type Kop } from "./setelan";

const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"], ROMAWI = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
export const tanggalPanjang = (t: string) => { const [y, m, d] = t.split("-").map(Number); return `${d} ${BULAN[m - 1]} ${y}`; };
export async function rancangSurat(jenis: JenisSurat, karyawanId: string, tgl: string, isi: string): Promise<{ judul: string; isi: string; kurang: string[] } | Tolak> {
    const [s, [o], [m], k] = await Promise.all([muatSetelan(), daftarOrang(tgl, db, [karyawanId]), baris<{ ikatan: Ikatan; awal: string }>(sql`SELECT ikatan, to_char(awal, 'YYYY-MM-DD') AS awal FROM hr.masa_kerja WHERE karyawan_id = ${karyawanId}::uuid AND batal_alasan = '' AND mulai <= ${tgl}::date ORDER BY mulai DESC LIMIT 1`), muatKaryawan(karyawanId)]);
    if (!k) return TIADA;
    const c = s.surat[jenis], r = isiContoh(c.isi, { nama: k.nama, nomor: k.nomor, jabatan: o?.jabatan, bagian: o?.bagian, ikatan: m && IKATAN[m.ikatan].toLowerCase(), mulai_kerja: m && tanggalPanjang(m.awal), tanggal: tanggalPanjang(tgl), isi });
    return { judul: c.judul, isi: r.teks, kurang: r.kurang };
}
const BELUM = /\{[a-z_]+\}/;
export async function simpanSurat(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), jenis = teks(v.jenis, 20) as JenisSurat, karyawanId = idSah(v.karyawanId), ajuanId = v.ajuanId ? idSah(v.ajuanId) : null, judul = teks(v.judul, 120), isi = paragraf(v.isi, 8000), tgl = tanggal(v.tanggal);
    if (!id || !karyawanId || !Object.hasOwn(JENIS_SURAT, jenis) || (v.ajuanId && !ajuanId)) return ASING;
    if (!judul || !isi || !tgl) return tolak(400, "Isi judul, isi, dan tanggal suratnya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [lama] = await tx.select().from(hrSurat).where(eq(hrSurat.id, id)), pada = new Date();
        if (lama && (lama.status !== "draf" || lama.karyawanId !== karyawanId || lama.jenis !== jenis)) return BERUBAH;
        if (lama && teks(v.versi, 40) !== lama.diubahPada.toISOString()) return lama.isi === isi && lama.judul === judul && lama.tanggal === tgl ? { id, versi: lama.diubahPada.toISOString() } : v.versi ? BERUBAH : SUDAH_ADA;
        if (!await muatKaryawan(karyawanId, tx)) return TIADA;
        if (ajuanId && !(await tx.select({ id: hrAjuan.id }).from(hrAjuan).where(eq(hrAjuan.id, ajuanId))).length) return BERUBAH;
        if (lama) await tx.update(hrSurat).set({ judul, isi, tanggal: tgl, diubahPada: pada }).where(eq(hrSurat.id, id));
        else await tx.insert(hrSurat).values({ id, jenis, karyawanId, ajuanId, judul, isi, tanggal: tgl, dibuatNama: a.nama, dibuatPada: pada, diubahPada: pada });
        return { id, versi: pada.toISOString() };
    });
}
export async function terbitkanSurat(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), dasar = teks(v.dasar, 300);
    if (!id) return ASING;
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [x] = await tx.select().from(hrSurat).where(eq(hrSurat.id, id)), s = await muatSetelan(tx);
        if (!x) return TIADA;
        if (x.status === "terbit") return { id, nomor: x.nomor };
        if (x.status !== "draf" || x.diubahPada.toISOString() !== teks(v.versi, 40)) return BERUBAH;
        const sisa = BELUM.exec(x.isi)?.[0];
        if (sisa) return tolak(409, `Suratnya masih memuat ${sisa}. Isi dulu bagian itu.`);
        if (!s.kop.perusahaan || !s.kop.penanda || !s.kop.jabatan) return tolak(409, "Isi nama perusahaan dan penanda tangan surat di Pengaturan dulu.");
        if (x.jenis === "peringatan" && !dasar) return tolak(400, "Sebutkan pemeriksaan yang sudah disahkan sebagai dasar surat peringatan ini.");
        const [thn, bln] = x.tanggal.split("-"), [{ n }] = await baris<{ n: number }>(sql`SELECT coalesce(max(split_part(nomor, '/', 1)::int), 0) + 1 AS n FROM hr.surat WHERE nomor LIKE ${`%/${thn}`}`, tx), nomor = `${String(n).padStart(3, "0")}/${s.kodeSurat}/${ROMAWI[Number(bln) - 1]}/${thn}`, pada = new Date();
        await tx.update(hrSurat).set({ status: "terbit", nomor, terbitNama: a.nama, terbitPada: pada, diubahPada: pada }).where(eq(hrSurat.id, id));
        await catat(tx, x.karyawanId, "surat", `${x.judul} nomor ${nomor} diterbitkan`, a, { isi: dasar ? { dasar } : null });
        return { id, nomor };
    });
}
export async function batalSurat(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), alasan = teks(v.alasan, 300);
    if (!id) return ASING;
    if (!alasan) return tolak(400, "Tulis alasan membatalkannya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [x] = await tx.select().from(hrSurat).where(eq(hrSurat.id, id));
        if (!x) return TIADA;
        if (x.status === "batal") return x.alasanBatal === alasan ? { id } : BERUBAH;
        await tx.update(hrSurat).set({ status: "batal", alasanBatal: alasan, diubahPada: new Date() }).where(eq(hrSurat.id, id));
        if (x.nomor) await catat(tx, x.karyawanId, "surat", `${x.judul} nomor ${x.nomor} dibatalkan: ${alasan}`, a);
        return { id };
    });
}

type Surat = typeof hrSurat.$inferSelect;
export const muatSurat = async (id: string, x: Pick<Tx, "select"> = db): Promise<Surat | null> => (id ? (await x.select().from(hrSurat).where(eq(hrSurat.id, id)))[0] : null) ?? null;
/** Huruf di luar yang dikenal fon bawaan PDF diganti supaya suratnya tetap tercetak. */
const rapi = (t: string) => t.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/\u00a0/g, " ").replace(/[^\n\x20-\x7e\u00a1-\u00ff]/g, "?");
function pecah(t: string, f: PDFFont, ukuran: number, lebar: number): string[] {
    return rapi(t).split("\n").flatMap((p) => {
        const h: string[] = []; let b = "";
        for (const kata of p.split(" ").flatMap((k) => (f.widthOfTextAtSize(k, ukuran) > lebar ? k.match(/.{1,40}/g) ?? [k] : [k]))) { const n = b ? `${b} ${kata}` : kata; if (b && f.widthOfTextAtSize(n, ukuran) > lebar) { h.push(b); b = kata; } else b = n; }
        return [...h, b];
    });
}
/** A4. Rancangan dan surat yang dibatalkan ditulis jelas di atasnya, supaya tidak dipakai sebagai surat resmi. */
export async function suratPdf(x: Surat, kop: Kop): Promise<Uint8Array> {
    const pdf = await PDFDocument.create(), f = await pdf.embedFont(StandardFonts.TimesRoman), tebal = await pdf.embedFont(StandardFonts.TimesRomanBold), KIRI = 68, LEBAR = 595 - KIRI * 2, U = 11.5, J = 17, tinta = rgb(0.1, 0.1, 0.12);
    let hal = pdf.addPage([595, 842]), y = 782;
    const ruang = (n: number) => { if (y - n < 64) { hal = pdf.addPage([595, 842]); y = 782; } }, tulis = (t: string, o: { font?: PDFFont; ukuran?: number; tengah?: boolean; x?: number } = {}) => { const font = o.font ?? f, size = o.ukuran ?? U, s = rapi(t); ruang(J); hal.drawText(s, { x: o.tengah ? (595 - font.widthOfTextAtSize(s, size)) / 2 : o.x ?? KIRI, y, size, font, color: tinta }); y -= Math.max(J, size * 1.4); };
    if (x.status !== "terbit") tulis(x.status === "batal" ? "DIBATALKAN, TIDAK BERLAKU" : "RANCANGAN, BELUM DITERBITKAN", { font: tebal, ukuran: 10, tengah: true });
    if (kop.perusahaan) tulis(kop.perusahaan, { font: tebal, ukuran: 15, tengah: true });
    for (const b of kop.alamat ? pecah(kop.alamat, f, 10, LEBAR) : []) tulis(b, { ukuran: 10, tengah: true });
    hal.drawLine({ start: { x: KIRI, y: y + 6 }, end: { x: 595 - KIRI, y: y + 6 }, thickness: 1, color: tinta }); y -= 22;
    tulis(x.judul.toUpperCase(), { font: tebal, ukuran: 13, tengah: true }); tulis(`Nomor: ${x.nomor ?? "belum ada"}`, { tengah: true }); y -= 14;
    for (const b of pecah(x.isi, f, U, LEBAR)) if (b.trim()) tulis(b); else y -= J * 0.6;
    ruang(150); y -= 18;
    const kanan = 340; tulis(`${kop.kota ? `${kop.kota}, ` : ""}${tanggalPanjang(x.tanggal)}`, { x: kanan }); tulis(kop.jabatan, { x: kanan }); y -= 56; tulis(kop.penanda, { x: kanan, font: tebal });
    pdf.setTitle(`${x.judul}${x.nomor ? ` ${x.nomor}` : ""}`);
    return pdf.save();
}
