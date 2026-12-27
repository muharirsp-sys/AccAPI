/*
 * Tujuan: Bahan rapat dengan principal (owner Q254): slide disusun dari Profil Principal, dipilih orang, lalu ditulis ke PowerPoint. Slide untuk principal dihitung tanpa izin angka, jadi harga beli, untung, dan utang tidak ada di
 *   dalamnya; slide yang hanya untuk kita terpisah dan tidak ikut kecuali dicentang.
 * Caller: app/api/profil-principal (daftar slide), app/api/profil-principal/rapat (unduh). Uji: ./profil-pg.test.ts. Dependensi: ./lihat, ./aturan, lib/dana/lihat, lib/pptx. Main Functions: susunRapat, berkasRapat. Side Effects: DB read.
 */
import { pilihanDana } from "@/lib/dana/lihat";
import { rupiah } from "@/lib/laporan-harian/ui";
import { buatPptx, type Slide } from "@/lib/pptx";
import { tanggalWita as tanggal } from "@/lib/tampil";
import { teksPersen, type KodeBagian } from "./aturan";
import { muatSemua, profilPrincipal, type Hak, type IsiBagian, type Tabel } from "./lihat";

export type SlideRapat = Slide & { kode: string; /** Memuat hal yang tidak dibicarakan dengan principal. */ internal: boolean };
export type IsiRapat = { code: string; nama: string; sampai: string | null; slide: SlideRapat[] };
/** Kondisi yang menyebut kepentingan kita sendiri. */
const KITA_SAJA = new Set(["bergantung", "untung_turun", "promo_beban"]);
const POTONG = 10;
export async function susunRapat(code: string, hariIni: string, h: Hak): Promise<IsiRapat | null> {
    const semua = await muatSemua(hariIni), luar: Hak = { angka: false, catat: false, atur: false, dana: h.dana || h.angka }, [p, dalam] = await Promise.all([profilPrincipal(code, hariIni, luar, semua), h.angka ? profilPrincipal(code, hariIni, h, semua) : null]);
    if (!p) return null;
    const bagian = new Map(p.bagian.map((b) => [b.kode, b])), slide: SlideRapat[] = [], b = (k: KodeBagian): IsiBagian => bagian.get(k)!;
    const isi = (k: KodeBagian, ...label: string[]) => b(k).isi.filter((x) => label.some((l) => x.label.startsWith(l))).map((x) => `${x.label}: ${x.nilai}${x.ket ? ` (${x.ket})` : ""}`);
    const tabel = (k: KodeBagian, awal: string, kolom?: number[]): Potongan | undefined => { const t = b(k).tabel.find((x) => x.judul.startsWith(awal)); return t && potong(t, kolom); };
    const tambah = (kode: string, judul: string, kalimat: (string | false | null | undefined)[], { tabel: t, ...x }: Omit<Partial<Slide>, "tabel"> & { tabel?: Potongan } = {}, internal = false) => {
        const k = kalimat.filter((y): y is string => Boolean(y)), catatan = [t && t.semua > t.baris.length ? `Yang tampil ${t.baris.length} dari ${t.semua.toLocaleString("id-ID")}.` : "", x.catatan].filter(Boolean).join(" ");
        if (k.length || t || x.batang?.length) slide.push({ kode, judul, kalimat: k, ...x, ...(t ? { tabel: { kolom: t.kolom, kanan: t.kanan, baris: t.baris } } : {}), ...(catatan ? { catatan } : {}), internal });
    };
    const sampai = p.sampai ? `Data sampai ${tanggal(p.sampai)}.` : "";

    const nilai = new Map(p.sehat.map((s) => [s.kode, s])), pokok = ["pertumbuhan", "stok", "beli", "promo"] as const;
    tambah("ringkas", "Ringkasan", [...isi("penjualan", "28 hari terakhir", "Target JKS"), ...pokok.flatMap((k) => { const s = nilai.get(k); return s && s.nilai !== "belum" && k !== "pertumbuhan" ? [s.alasan] : []; }), ...p.kondisi.filter((k) => !KITA_SAJA.has(k.kode)).slice(0, 3).map((k) => `${k.judul}. ${k.bukti}`)]);
    const penuh = p.grafik.filter((g) => g.dpp > 0);
    tambah("target", "Penjualan dan target", isi("penjualan", "Bulan ini", "Target JKS", "Toko yang membeli"), { batang: penuh.slice(-6).map((g) => ({ label: bulan(g.bulan) + (g.penuh ? "" : ", berjalan"), nilai: g.dpp, teks: rupiah(g.dpp) })), catatan: "Penjualan belum termasuk PPN dan belum dikurangi retur." });
    tambah("produk", "Penjualan tiap barang", isi("penjualan", "Barang yang terjual"), { tabel: tabel("penjualan", "Barang dengan penjualan terbesar", [0, 1, 2, 3]), catatan: `28 hari terakhir dibanding 28 hari sebelumnya. ${sampai}`.trim() });
    const isiP = semua.per.get(code)!, henti = [...isiP.barang].filter((x) => x.tokoBerhenti > 0).sort((x, y) => y.tokoBerhenti - x.tokoBerhenti);
    tambah("distribusi", "Sebaran toko", [...isi("penjualan", "Toko yang membeli"), henti.length ? "Barang di bawah ini paling banyak ditinggalkan toko yang dulu membelinya." : ""], henti.length ? { tabel: potong({ judul: "", kolom: ["Barang", "Toko sekarang", "Toko berhenti"], kanan: [1, 2], baris: henti.map((x) => [x.nama, x.toko28.toLocaleString("id-ID"), x.tokoBerhenti.toLocaleString("id-ID")]) }) } : {});
    tambah("stok", "Persediaan", isi("persediaan", "Stok cukup", "Barang menumpuk", "Barang hampir habis"), { tabel: tabel("persediaan", "Hampir habis", [0, 1, 2]) ?? tabel("persediaan", "Menumpuk", [0, 1, 2]) });
    if (semua.klaim.lengkap) tambah("klaim", "Klaim", [...isi("klaim", "Kwitansi promo toko", "Diganti principal", "Pengajuan klaim", "Ditolak")], { tabel: tabel("klaim", "Klaim yang belum dibayar penuh") });
    if (luar.dana && isiP.sumber.length) tambah("dana", "Dana Marketing", isi("dana", "Dana tersedia", "Sudah terpakai", "Dicadangkan", "Kekurangan"), { tabel: tabel("dana", "Sumber dana") });
    tambah("promo", "Hasil program promo", isi("promo", "Potongan harga"), { tabel: tabel("promo", "Hasil program"), ...(tabel("promo", "Hasil program") ? { catatan: "Penjualan barang program ke semua toko. Kenaikannya belum tentu karena program." } : {}) });
    const masalah = p.kondisi.filter((k) => ["retur", "telat", "stok_lambat", "klaim"].includes(k.kode));
    tambah("masalah", "Yang perlu diselesaikan", masalah.map((k) => `${k.judul}. ${k.bukti}`), { tabel: tabel("pembelian", "Pesanan yang belum lengkap") ?? tabel("retur", "Barang dengan retur terbesar") });
    const tersedia = luar.dana ? Math.max(0, isiP.fakta.dana?.tersedia ?? 0) : 0, pakai = tersedia > 0 ? (await pilihanDana(code, tersedia, 5, 28, false)).pilihan : [], numpuk = isiP.barang.filter((x) => x.stok > 0 && x.qty28 > 0 && x.stok / (x.qty28 / 28) > 90).sort((x, y) => y.dpp28 - x.dpp28);
    tambah("usul", "Usulan program", [...(numpuk.length ? [`Program untuk ${numpuk.length} barang yang stoknya cukup lebih dari 90 hari: ${numpuk.slice(0, 5).map((x) => x.nama).join(", ")}.`] : []), ...(henti.length ? [`Program untuk mengajak kembali toko yang berhenti membeli ${henti[0].nama}${henti.length > 1 ? ` dan ${(henti.length - 1).toLocaleString("id-ID")} barang lain` : ""}.`] : []),
        ...pakai.slice(0, 2).map((x) => `Dana ${rupiah(tersedia)} dengan potongan 5% sanggup membiayai penjualan ${rupiah(x.sanggup)} untuk ${x.barang.length} barang, ${x.naik === null ? "sedangkan sekarang barangnya tidak terjual" : `penjualan biasanya ${rupiah(x.biasa)}`} dalam 28 hari.`)]);

    const terbuka = p.kesepakatan.filter((k) => k.status === "berlaku").flatMap((k) => k.janji.filter((j) => !j.selesai).map((j) => [j.isi, j.pihak === "kita" ? "Distributor" : p.nama, j.batas ? tanggal(j.batas) : "Belum ditentukan"]));
    if (terbuka.length) tambah("janji", "Janji yang belum selesai", [], { tabel: potong({ judul: "", kolom: ["Yang harus dikerjakan", "Oleh", "Batas waktu"], kanan: [], baris: terbuka }) });

    if (dalam) {
        const u = dalam.untung;
        if (u) tambah("untung", "Keuntungan", [u.margin !== null && `Untung kotor perkiraan ${rupiah(u.kotor!)}, ${teksPersen(u.margin)} dari penjualan sesudah retur, sebelum penggantian klaim.`, u.diganti !== null && `Diganti principal 28 hari terakhir ${rupiah(u.diganti)}.`, u.bersih !== null && `Untung bersih perkiraan ${rupiah(u.bersih)}.`, ...u.belum], { catatan: "Memakai harga beli terakhir, bukan harga beli barang yang benar-benar terjual." }, true);
        tambah("keuangan", "Utang dan stok", dalam.bagian.find((x) => x.kode === "keuangan")!.isi.map((x) => `${x.label}: ${x.nilai}${x.ket ? ` (${x.ket})` : ""}`), {}, true);
        tambah("nego", "Bahan negosiasi", dalam.negosiasi.map((n) => `${n.usul}. ${n.dasar}`), {}, true);
        tambah("kondisi", "Catatan untuk kita", dalam.kondisi.map((k) => `${k.judul}. ${k.saran}`), {}, true);
    }
    return { code, nama: p.nama, sampai: p.sampai, slide };
}
const bulan = (k: string) => new Intl.DateTimeFormat("id-ID", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${k}-01T00:00:00Z`));
type Potongan = NonNullable<Slide["tabel"]> & { semua: number };
/** Sepuluh baris pertama, supaya terbaca di layar rapat. `semua` = jumlah aslinya, disebut di catatan slide. */
function potong(t: Tabel, kolom = t.kolom.map((_, i) => i)): Potongan {
    return { semua: t.baris.length + (t.sisa ?? 0), kolom: kolom.map((i) => t.kolom[i]), kanan: kolom.flatMap((i, j) => (t.kanan.includes(i) ? [j] : [])), baris: t.baris.slice(0, POTONG).map((r) => kolom.map((i) => r[i])) };
}

/** `pilih` = kode slide yang dicentang. Yang tidak dikenal diabaikan; kosong = null. */
export function berkasRapat(r: IsiRapat, pilih: readonly string[], hariIni: string): Buffer | null {
    const slide = r.slide.filter((s) => pilih.includes(s.kode));
    if (!slide.length) return null;
    const dalam = slide.some((s) => s.internal);
    return buatPptx({ judul: `Rapat dengan ${r.nama}`, subjudul: [`Disiapkan ${tanggal(hariIni)}`, r.sampai ? `data sampai ${tanggal(r.sampai)}` : ""].filter(Boolean).join(", "), kaki: dalam ? "CV. Surya Perkasa. Hanya untuk internal." : "CV. Surya Perkasa", slide });
}
