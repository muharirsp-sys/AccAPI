/*
 * Tujuan: Aturan Profil Principal (owner Q248-Q258), murni tanpa DB: untung bersih (Q250), delapan penilaian (Q251), delapan kondisi (Q253), bahan negosiasi (Q255), dan rancangan kesepakatan dari catatan rapat (Q256).
 *   Yang datanya belum ada selalu berbunyi "belum ada data", tidak pernah nol. Untung selalu perkiraan karena harga pokoknya memakai harga beli terakhir, bukan harga beli barang yang benar-benar terjual.
 * Caller: ./hitung, ./lihat, ./db, ./rapat, app/(dashboard)/profil-principal (tipe dan label). Uji: ./aturan.test.ts. Dependensi: lib/tampil (rupiah), lib/form-kontrol/saran-stok (tanggal).
 * Main Functions: hitungUntung, nilaiSehat, kondisiPrincipal, bahanNegosiasi, susunKesepakatan. Side Effects: tidak ada.
 */
import { selisihHari } from "../form-kontrol/saran-stok";

export const IZIN_PROFIL = { lihat: "profil_principal.lihat", angka: "profil_principal.angka", catat: "profil_principal.catat", atur: "profil_principal.atur" } as const;
export const IZIN_PROFIL_SEMUA: readonly string[] = Object.values(IZIN_PROFIL);

/** Batas yang dipakai menilai. Semuanya disebut di layar bersama alasannya. */
export const BATAS = {
    /** Naik atau turun sekian bagian dari rata-rata dianggap berubah. */ berubah: 0.05, turunTajam: 0.15, naikBeli: 0.15,
    /** Stok cukup untuk sekian hari penjualan. */ stokTipis: 10, stokBaik: 45, stokBanyak: 90,
    /** Bagian stok yang harga belinya harus diketahui sebelum untung dihitung. */ cakupan: 0.8,
    /** Barang disebut sering diretur bila returnya sekian bagian dari penjualannya, dan nilainya cukup berarti. */ retur: 0.03, returNilai: 1_000_000,
    /** Bagian potongan harga naik sekian poin. */ potongan: 0.01, /** Bagian penjualan perusahaan. */ bergantung: 0.15, naikBergantung: 0.02, utangLewat: 0.1, bedaMargin: 0.02,
} as const;

export type Angka = { dari: string; sampai: string; dpp: number; bruto: number; dppPokok: number; pokok: number; toko: number; barang: number; retur: number; pembelian: number | null };
/** Cara membagi biaya (Q250), disahkan Finance. `distribusi` = persen dari penjualan, `simpan` = persen dari nilai stok per bulan. */
export type Biaya = { distribusi: number | null; simpan: number | null; dasar: string; oleh: string; pada: string };

export const bagi = (a: number, b: number) => (b > 0 ? a / b : null);
export const margin = (a: Pick<Angka, "dpp" | "dppPokok" | "pokok">) => (a.dppPokok > 0 && a.dppPokok >= BATAS.cakupan * a.dpp ? 1 - a.pokok / a.dppPokok : null);
export const potongan = (a: Pick<Angka, "dpp" | "bruto">) => (a.bruto > 0 ? Math.max(0, 1 - a.dpp / a.bruto) : null);
const persen = (n: number, d = 1) => `${(n * 100).toLocaleString("id-ID", { maximumFractionDigits: d })}%`;
export const teksPersen = persen;
const rupiah = (n: number) => `${n < 0 ? "-" : ""}Rp ${Math.abs(Math.round(n)).toLocaleString("id-ID")}`;
const rata = (x: readonly number[]) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : null);

// ---------------------------------------------------------------- untung (Q250)
export type Untung = {
    /** Dari Accurate. */ penjualan: number; retur: number; diganti: number | null;
    /** Perkiraan. null = belum bisa dihitung. */ margin: number | null; kotor: number | null; distribusi: number | null; simpan: number | null; bersih: number | null;
    /** Bagian penjualan yang harga belinya diketahui. */ cakupan: number | null; /** Bagian retur yang rincian barangnya sudah terbaca, 0-1. */ returTerbaca: number | null; belum: string[] };
/** Retur yang belum semuanya terbaca membuat nilainya terlalu kecil. */
export const returKurang = (terbaca: number | null) => terbaca !== null && terbaca < 0.99;
/**
 * Untung kotor = (penjualan - retur) x margin menurut harga beli terakhir. Penggantian dari principal (klaim yang dipotong dari pembayaran pemasok) ditambahkan karena potongan harganya sudah mengurangi penjualan.
 * Untung bersih baru muncul bila Finance sudah mengesahkan cara membagi biaya distribusi dan penyimpanan.
 */
export function hitungUntung(a: Angka, stokNilai: number, diganti: number | null, biaya: Biaya | null, returTerbaca: number | null = 1): Untung {
    const m = margin(a), hari = selisihHari(a.dari, a.sampai) + 1, kotor = m === null ? null : (a.dpp - a.retur) * m, distribusi = biaya?.distribusi == null ? null : a.dpp * biaya.distribusi / 100, simpan = biaya?.simpan == null ? null : stokNilai * biaya.simpan / 100 * hari / 30, belum: string[] = [];
    if (m === null) belum.push(a.dpp > 0 ? "Harga beli belum diketahui untuk cukup banyak barang yang terjual." : "Tidak ada penjualan dalam 28 hari terakhir.");
    if (returKurang(returTerbaca)) belum.push(`Baru ${persen(returTerbaca!, 0)} retur yang rincian barangnya terbaca, jadi untung sebenarnya bisa lebih kecil.`);
    if (distribusi === null) belum.push("Biaya distribusi belum disahkan Finance.");
    if (simpan === null) belum.push("Biaya penyimpanan belum disahkan Finance.");
    if (diganti === null) belum.push("Penggantian klaim di Accurate belum selesai dibaca.");
    belum.push("Barang rusak dan klaim yang tidak tertagih belum tercatat nilainya, jadi belum mengurangi untung.");
    return { penjualan: a.dpp, retur: a.retur, diganti, margin: m, kotor, distribusi, simpan, bersih: kotor === null || distribusi === null || simpan === null || diganti === null ? null : kotor + diganti - distribusi - simpan, cakupan: bagi(a.dppPokok, a.dpp), returTerbaca, belum };
}

// ---------------------------------------------------------------- bahan penilaian
export type Fakta = {
    /** Sampai empat rentang 28 hari yang berurutan, selalu mulai dari 28 hari terakhir. Rentang tanpa penjualan tetap ada dengan nilai nol; yang dibuang hanya rentang lama sebelum principal ini pertama kali terjual. */ rentang: readonly Angka[];
    /** Penjualan semua principal pada rentang yang sama. */ total: readonly number[]; /** Untung kotor seluruh perusahaan sesudah penggantian principal, cara hitungnya sama dengan untungKlaim. */ marginSemua: number | null;
    stok: { nilai: number; barang: number; /** Barang berstok yang harga belinya belum diketahui. */ tanpaHarga: number; /** Nilai stok barang yang cukup lebih dari 90 hari atau tidak terjual. */ menumpuk: number };
    utang: { nilai: number; lewat: number; faktur: number } | null;
    /** Kwitansi promo yang diberikan ke toko dan klaim yang diganti principal, per 28 hari, terbaru lebih dulu. null = Accurate belum selesai dibaca. */ klaim: { toko: readonly number[]; ganti: readonly number[] } | null;
    /** null = belum memakai buku dana. */ dana: { tersedia: number; hampir: { nilai: number; berakhir: string } | null; kurang: number } | null;
    /** null = belum ada pesanan tercatat. */ pesanan: { jalan: number; telat: number; hari: number } | null;
    /** null = belum ada kasus tercatat. */ kasus: { terbuka: number; lewat: number } | null;
    retur: readonly { nama: string; bagian: number; nilai: number }[];
    /** Retur yang barangnya sudah terbaca, 0-1. */ returTerbaca: number | null;
};
/** Rata-rata rentang sebelumnya; perlu minimal dua supaya satu rentang yang ganjil tidak menjadi patokan. */
const sebelum = (f: Fakta, ambil: (a: Angka) => number | null) => { const x = f.rentang.slice(1).map(ambil).filter((n): n is number => n !== null); return x.length >= 2 ? rata(x) : null; };
export const pertumbuhan = (f: Pick<Fakta, "rentang">) => { const lalu = sebelum(f as Fakta, (a) => a.dpp), kini = f.rentang[0]?.dpp; return kini === undefined || !lalu ? null : kini / lalu - 1; };
/** Stok cukup untuk sekian hari pada penjualan 28 hari itu, keduanya menurut harga beli. */
export const cukupHari = (stok: number, pokok28: number) => (pokok28 > 0 ? Math.round(stok / (pokok28 / 28)) : null);
/** Stok 28 hari yang lalu diperkirakan dari stok sekarang, pembelian, dan pengeluaran sejak itu. */
export function perputaran(f: Fakta): { kini: number | null; lalu: number | null } {
    // Harga beli yang belum diketahui untuk banyak barang membuat pengeluarannya terlalu kecil dan harinya terlalu panjang.
    const [a, b] = f.rentang, cukup = (x: Angka | undefined) => x !== undefined && x.dppPokok > 0 && x.dppPokok >= BATAS.cakupan * x.dpp;
    return { kini: cukup(a) ? cukupHari(f.stok.nilai, a.pokok) : null, lalu: cukup(a) && cukup(b) && a.pembelian !== null ? cukupHari(Math.max(0, f.stok.nilai - a.pembelian + a.pokok), b.pokok) : null };
}

export const jualBersih = (rentang: readonly Angka[]) => rentang.reduce((n, a) => n + a.dpp - a.retur, 0);
/**
 * Untung kotor sebagai bagian penjualan sesudah retur, sudah ditambah klaim yang diganti principal, dari semua rentang yang ada. Penggantian datang berbulan-bulan sesudah penjualannya, jadi satu rentang saja menyesatkan: principal yang
 * promonya besar tampak rugi di bulan penjualannya dan sangat untung di bulan penggantiannya. Retur di rentang tanpa penjualan memakai margin rata-rata rentang lainnya. null = harga beli atau penggantiannya belum lengkap terbaca.
 */
export function untungKlaim(rentang: readonly Angka[], ganti: readonly number[] | null): number | null {
    const m = rentang.map(margin), dpp = jualBersih(rentang);
    if (!ganti || !(dpp > 0) || ganti.length < rentang.length || m.some((x, i) => x === null && rentang[i].dpp > 0)) return null;
    const rata2 = rentang.reduce((n, a, i) => n + a.dpp * (m[i] ?? 0), 0) / rentang.reduce((n, a) => n + a.dpp, 0);
    return rentang.reduce((n, a, i) => n + (a.dpp - a.retur) * (m[i] ?? rata2) + ganti[i], 0) / dpp;
}

/** Barangnya masih ada di gudang, tetapi 28 hari terakhir tidak ada yang terjual. */
export const berhentiTerjual = (f: Pick<Fakta, "rentang" | "total" | "stok">) => f.stok.barang > 0 && (f.rentang[0] ? f.rentang[0].dpp <= 0 : (f.total[0] ?? 0) > 0);

// ---------------------------------------------------------------- delapan penilaian (Q251)
export type Nilai = "baik" | "perhatian" | "buruk" | "belum";
export const NILAI: Record<Nilai, { label: string; tone: "pos" | "warn" | "neg" | "neu" }> = { baik: { label: "Baik", tone: "pos" }, perhatian: { label: "Perlu dilihat", tone: "warn" }, buruk: { label: "Bermasalah", tone: "neg" }, belum: { label: "Belum ada data", tone: "neu" } };
export const PENILAIAN = { pertumbuhan: "Pertumbuhan", untung: "Keuntungan", stok: "Persediaan", klaim: "Klaim", beli: "Pembelian", promo: "Promo", uang: "Keuangan", kerja: "Operasional" } as const;
export type KodeNilai = keyof typeof PENILAIAN;
/** `catatan` = keterbatasan data kita, tidak ikut ke berkas untuk principal. */
export type Sehat = { kode: KodeNilai; nilai: Nilai; alasan: string; batas: string; catatan?: string };
/** `angka` = boleh melihat nilai beli, utang, dan untung. Tanpa itu kalimatnya tidak menyebut rupiahnya, dan penilaian keuntungan tidak dibuat sama sekali. */
export function nilaiSehat(f: Fakta, angka: boolean): Sehat[] {
    const h: Sehat[] = [], isi = (kode: KodeNilai, nilai: Nilai, alasan: string, batas: string, catatan = "") => h.push({ kode, nilai, alasan, batas, ...(catatan ? { catatan } : {}) }), [a] = f.rentang;
    const t = pertumbuhan(f);
    isi("pertumbuhan", t === null ? "belum" : t < -BATAS.turunTajam ? "buruk" : t < -BATAS.berubah ? "perhatian" : "baik", t === null ? "Penjualan sebelumnya belum cukup untuk dibandingkan." : `Penjualan 28 hari terakhir ${t >= 0 ? "naik" : "turun"} ${persen(Math.abs(t))} dari rata-rata sebelumnya.`,
        `Turun lebih dari ${persen(BATAS.berubah, 0)} perlu dilihat, lebih dari ${persen(BATAS.turunTajam, 0)} bermasalah.`);
    if (angka) {
        const m = untungKlaim(f.rentang, f.klaim?.ganti ?? null), s = f.marginSemua;
        isi("untung", m === null || s === null ? "belum" : m <= 0 ? "buruk" : m < s - BATAS.bedaMargin ? "perhatian" : "baik", m === null ? (f.klaim ? (jualBersih(f.rentang) > 0 ? "Harga beli belum diketahui untuk cukup banyak barang." : "Tidak ada penjualan yang bisa dihitung.") : "Penggantian klaim di Accurate belum selesai dibaca, jadi untungnya belum bisa dinilai.") : `Untung kotor ${persen(m)} dari penjualan bersih, sesudah penggantian klaim${s === null ? "" : `, rata-rata perusahaan ${persen(s)}`}.`,
            `Lebih dari ${persen(BATAS.bedaMargin, 0)} di bawah rata-rata perusahaan perlu dilihat, rugi berarti bermasalah. Dihitung dari ${f.rentang.length * 28} hari terakhir.`, m !== null && returKurang(f.returTerbaca) ? `Baru ${persen(f.returTerbaca!, 0)} retur yang terbaca, jadi untung sebenarnya bisa lebih kecil.` : "");
    }
    const p = perputaran(f).kini, diam = berhentiTerjual(f);
    isi("stok", diam ? "buruk" : p === null ? "belum" : p > BATAS.stokBanyak ? "buruk" : p > BATAS.stokBaik || p < BATAS.stokTipis ? "perhatian" : "baik", diam ? `Tidak ada penjualan dalam 28 hari terakhir, sedangkan ${f.stok.barang.toLocaleString("id-ID")} barang masih ada stoknya.` : p === null ? "Stok atau harga belinya belum cukup diketahui." : `Stok cukup untuk ${p.toLocaleString("id-ID")} hari penjualan.${p < BATAS.stokTipis ? " Terlalu tipis." : ""}`,
        `${BATAS.stokTipis} sampai ${BATAS.stokBaik} hari baik, lebih dari ${BATAS.stokBanyak} hari bermasalah.`, p !== null && f.stok.tanpaHarga > 0 ? `${f.stok.tanpaHarga.toLocaleString("id-ID")} barang belum punya harga beli, jadi stoknya belum ikut dihitung.` : "");
    const k = f.klaim, naikK = klaimMenumpuk(f), adaK = k !== null && [...k.toko, ...k.ganti].some((n) => n > 0);
    isi("klaim", !adaK ? "belum" : naikK ? "perhatian" : "baik", k === null ? "Klaim di Accurate belum selesai dibaca." : !adaK ? "Belum ada klaim principal ini di Accurate empat bulan terakhir."
        : angka ? `Kwitansi promo toko ${rupiah(k.toko[0] ?? 0)}, diganti principal ${rupiah(k.ganti[0] ?? 0)} dalam 28 hari.` : naikK ? "Kwitansi promo toko naik, penggantian principal turun." : "Kwitansi promo toko tidak bertambah lebih cepat daripada penggantiannya.", "Perlu dilihat bila kwitansi toko naik sedangkan penggantiannya turun.");
    const o = f.pesanan;
    isi("beli", o === null ? "belum" : o.telat > 0 ? (o.hari > 7 ? "buruk" : "perhatian") : "baik", o === null ? "Belum ada pesanan yang dicatat di Pembelian." : o.telat ? `${o.telat} pesanan lewat tanggal janji, paling lama ${o.hari} hari.` : `${o.jalan} pesanan berjalan, tidak ada yang lewat janji.`, "Lewat janji perlu dilihat, lebih dari 7 hari bermasalah.");
    const d = a ? potongan(a) : null, dl = sebelum(f, potongan), naikP = d !== null && dl !== null && d - dl > BATAS.potongan;
    isi("promo", d === null || dl === null ? "belum" : naikP && (t ?? 0) <= BATAS.berubah ? "perhatian" : "baik", d === null || dl === null ? "Harga sebelum potongan belum cukup terbaca." : `Potongan harga ${persen(d)} dari harga jual, rata-rata sebelumnya ${persen(dl)}.`, `Perlu dilihat bila potongan naik lebih dari ${persen(BATAS.potongan, 0)} tanpa kenaikan penjualan.`);
    const u = f.utang, lewat = u && u.nilai > 0 ? u.lewat / u.nilai : 0;
    isi("uang", u === null ? "belum" : u.lewat <= 0 ? "baik" : lewat > BATAS.utangLewat ? "buruk" : "perhatian", u === null ? "Utang di Accurate belum terbaca." : u.lewat <= 0 ? `Tidak ada utang yang lewat jatuh tempo.${angka ? ` Utang berjalan ${rupiah(u.nilai)}.` : ""}` : angka ? `${persen(lewat)} utang sudah lewat jatuh tempo. Nilainya ${rupiah(u.lewat)} dari ${rupiah(u.nilai)}.` : "Ada utang yang sudah lewat jatuh tempo.", `Lebih dari ${persen(BATAS.utangLewat, 0)} utang lewat jatuh tempo berarti bermasalah.`);
    const q = f.kasus;
    isi("kerja", q === null ? "belum" : q.lewat > 0 ? "perhatian" : "baik", q === null ? "Belum ada kasus yang dicatat untuk principal ini." : `${q.terbuka} kasus terbuka, ${q.lewat} lewat batas waktu.`, "Perlu dilihat bila ada kasus yang lewat batas waktu.");
    return h;
}
const naikDari = (x: readonly number[]) => { const l = rata(x.slice(1)); return x.length >= 3 && l !== null && l > 0 ? x[0] / l - 1 : null; };
const klaimMenumpuk = (f: Fakta) => { if (!f.klaim) return false; const a = naikDari(f.klaim.toko), b = naikDari(f.klaim.ganti); return a !== null && a > BATAS.turunTajam && (b === null || b < 0); };

// ---------------------------------------------------------------- delapan kondisi (Q253)
/** `catatan` = keterbatasan data kita, tidak ikut ke berkas untuk principal. */
export type Kondisi = { kode: string; judul: string; bukti: string; dampak: string; pic: string; saran: string; catatan?: string };
/** Kondisi tentang untung hanya dibuat bila `angka`; yang lain tetap muncul, dengan bagian atau hari sebagai buktinya. */
export function kondisiPrincipal(f: Fakta, angka: boolean): Kondisi[] {
    const h: Kondisi[] = [], [a, b] = f.rentang, t = pertumbuhan(f), m = a ? margin(a) : null, ml = sebelum(f, margin), d = a ? potongan(a) : null, dl = sebelum(f, potongan), p = perputaran(f), ganti = f.klaim?.ganti[0] ?? 0;
    // Retur lama yang belum terbaca membuat untung dulu tampak lebih besar, jadi retur baru ikut dibandingkan bila semuanya sudah terbaca.
    const bersih = (x: Angka) => x.dpp - (returKurang(f.returTerbaca) ? 0 : x.retur), kotorLalu = sebelum(f, (x) => { const y = margin(x); return y === null ? null : bersih(x) * y; }), kotor = a && m !== null ? bersih(a) * m : null, sebutan = returKurang(f.returTerbaca) ? "untung kotor sebelum dikurangi retur" : "untung kotor", belumGanti = ganti > 0 ? ` Belum termasuk penggantian principal ${rupiah(ganti)}.` : "";
    if (angka && t !== null && t > BATAS.berubah && kotor !== null && kotorLalu !== null && kotor < kotorLalu)
        h.push({ kode: "untung_turun", judul: "Penjualan naik, untung turun", bukti: `Penjualan naik ${persen(t)}, ${sebutan} dari ${rupiah(kotorLalu)} menjadi ${rupiah(kotor)}.${belumGanti}`, dampak: `${sebutan.replace(/^u/, "U")} berkurang ${rupiah(kotorLalu - kotor)} dalam 28 hari.`, pic: "Finance dan Sales Manager", saran: "Periksa potongan harga dan barang bermargin rendah yang paling banyak terjual." });
    const beliLalu = sebelum(f, (x) => x.pembelian), beli = a?.pembelian ?? null;
    if (beli !== null && beliLalu && beli > beliLalu * (1 + BATAS.naikBeli) && p.kini !== null && p.lalu !== null && p.kini > p.lalu)
        h.push({ kode: "stok_lambat", judul: "Pembelian naik, stok makin lambat habis", bukti: `Pembelian 28 hari terakhir naik ${persen(beli / beliLalu - 1, 0)}${angka ? ` menjadi ${rupiah(beli)}` : ""}. Stok cukup ${p.kini} hari, 28 hari yang lalu ${p.lalu} hari.`, dampak: angka ? `Uang yang tertahan di stok bertambah sekitar ${rupiah(Math.max(0, beli - (a?.pokok ?? 0)))}.` : "Uang yang tertahan di stok bertambah.", pic: "Pembelian", saran: `Kurangi pesanan berikutnya sampai stok kembali di bawah ${BATAS.stokBaik} hari.` });
    if (klaimMenumpuk(f)) {
        const [kt, kg] = [f.klaim!.toko, f.klaim!.ganti], rt = rata(kt.slice(1))!, rg = rata(kg.slice(1)) ?? 0;
        h.push({ kode: "klaim", judul: "Klaim bertambah lebih cepat daripada penggantiannya", bukti: `Kwitansi promo toko naik ${persen(kt[0] / rt - 1, 0)}${angka ? ` menjadi ${rupiah(kt[0])}` : ""}. Penggantian principal ${angka ? `${rupiah(kg[0])}, biasanya ${rupiah(rg)}` : "lebih kecil dari biasanya"}.`, dampak: "Uang promo yang sudah diberikan ke toko lebih lama kembali.", pic: "Claim", saran: "Cocokkan kwitansi yang belum ditagih, lalu kirim klaimnya." });
    }
    if (angka && d !== null && dl !== null && d - dl > BATAS.potongan && t !== null && t > BATAS.berubah && m !== null && ml !== null && m < ml)
        h.push({ kode: "promo_beban", judul: "Promo menaikkan penjualan, untungnya berkurang", bukti: `Potongan harga dari ${persen(dl)} menjadi ${persen(d)}, margin dari ${persen(ml)} menjadi ${persen(m)}.${belumGanti}`, dampak: `Potongan harga 28 hari terakhir ${rupiah(a!.bruto - a!.dpp)}.`, pic: "Promo dan Finance", saran: "Pastikan potongan yang ditanggung principal sudah ditagih, lalu nilai lagi potongan yang ditanggung distributor." });
    if (f.retur.length) h.push({ kode: "retur", judul: `${f.retur.length} barang sering diretur`, bukti: `Retur dibanding penjualannya dalam 90 hari: ${f.retur.slice(0, 3).map((r) => `${r.nama} ${persen(r.bagian)}`).join(", ")}.`, ...(returKurang(f.returTerbaca) ? { catatan: `Baru ${persen(f.returTerbaca!, 0)} retur yang rincian barangnya terbaca.` } : {}),
        dampak: `Nilai returnya ${rupiah(f.retur.reduce((n, r) => n + r.nilai, 0))}.`, pic: "Sales Manager dan Gudang", saran: "Lihat alasan returnya, lalu bicarakan mutu atau cara kirimnya dengan principal." });
    if (f.pesanan?.telat) h.push({ kode: "telat", judul: "Principal terlambat mengirim", bukti: `${f.pesanan.telat} pesanan lewat tanggal janji, paling lama ${f.pesanan.hari} hari.`, dampak: p.kini === null ? "Stok bisa kosong sebelum barang datang." : `Stok yang ada cukup untuk ${p.kini} hari penjualan.`, pic: "Pembelian", saran: "Minta tanggal kirim yang baru, dan pesan pengganti untuk barang yang hampir habis." });
    if (f.dana?.hampir) h.push({ kode: "dana", judul: "Dana Marketing hampir berakhir", bukti: `${angka ? `${rupiah(f.dana.hampir.nilai)} belum terpakai` : "Masih ada dana yang belum terpakai"}, berakhir ${f.dana.hampir.berakhir.split("-").reverse().join("/")}.`, dampak: "Dana yang tidak terpakai bisa hangus.", pic: "Promo", saran: "Buka Pilihan pemakaian di Dana Marketing, atau minta perpanjangan ke principal." });
    const bagian = a && f.total[0] > 0 ? a.dpp / f.total[0] : null, bl = b ? rata(f.rentang.slice(1).map((x, i) => (f.total[i + 1] > 0 ? x.dpp / f.total[i + 1] : 0))) : null;
    if (bagian !== null && bl !== null && f.rentang.length >= 3 && bagian >= BATAS.bergantung && bagian - bl > BATAS.naikBergantung)
        h.push({ kode: "bergantung", judul: "Perusahaan makin bergantung pada principal ini", bukti: `${persen(bagian)} dari seluruh penjualan, sebelumnya ${persen(bl)}.`, dampak: "Perubahan syarat dagang principal ini berpengaruh lebih besar ke perusahaan.", pic: "Direksi", saran: "Dorong principal lain yang masih tumbuh, dan amankan syarat dagang principal ini secara tertulis." });
    return h;
}

// ---------------------------------------------------------------- bahan negosiasi (Q255)
export type Negosiasi = { usul: string; dasar: string };
export function bahanNegosiasi(f: Fakta): Negosiasi[] {
    const h: Negosiasi[] = [], [a] = f.rentang, m = untungKlaim(f.rentang, f.klaim?.ganti ?? null), t = pertumbuhan(f), p = perputaran(f), d = a ? potongan(a) : null;
    if (a && m !== null && f.marginSemua !== null && m < f.marginSemua - BATAS.bedaMargin) h.push({ usul: "Tambahan margin", dasar: `Untung kotor dari principal ini ${persen(m)} sesudah penggantian klaim, rata-rata perusahaan ${persen(f.marginSemua)}. Menyamakannya bernilai ${rupiah((f.marginSemua - m) * (a.dpp - a.retur))} per 28 hari.` });
    if (t !== null && t > BATAS.berubah) h.push({ usul: "Dukungan distribusi", dasar: `Penjualan naik ${persen(t)} dari rata-rata sebelumnya, dilayani ke ${a!.toko.toLocaleString("id-ID")} toko.` });
    if (p.kini !== null && p.kini > BATAS.stokBaik) h.push({ usul: "Pengurangan target pembelian", dasar: `Stok masih cukup ${p.kini.toLocaleString("id-ID")} hari, senilai ${rupiah(f.stok.nilai)}. ${rupiah(f.stok.menumpuk)} di antaranya barang yang cukup lebih dari ${BATAS.stokBanyak} hari.` });
    if (f.stok.menumpuk > 0 && d !== null) h.push({ usul: "Tambahan anggaran promo", dasar: `Barang senilai ${rupiah(f.stok.menumpuk)} perlu didorong. Potongan harga sekarang ${persen(d)} dari harga jual.${f.dana ? ` Dana Marketing yang tersedia ${rupiah(f.dana.tersedia)}.` : ""}` });
    if (f.klaim && f.klaim.toko.some((n) => n > 0)) h.push({ usul: "Ketentuan klaim", dasar: `Empat bulan terakhir distributor membayar kwitansi promo toko ${rupiah(f.klaim.toko.reduce((x, y) => x + y, 0))}, dan principal mengganti ${rupiah(f.klaim.ganti.reduce((x, y) => x + y, 0))} lewat potongan pembayaran. Minta batas waktu penggantian yang tertulis.` });
    if (f.pesanan?.telat) h.push({ usul: "Kepastian pengiriman", dasar: `${f.pesanan.telat} pesanan lewat tanggal janji, paling lama ${f.pesanan.hari} hari.` });
    return h;
}

// ---------------------------------------------------------------- kesepakatan (Q256)
export const JENIS_KESEPAKATAN = { rapat: "Rapat", syarat: "Syarat dagang", target: "Target", promo: "Promo dan dana", kirim: "Pengiriman", klaim: "Klaim", lain: "Lainnya" } as const;
export type JenisKesepakatan = keyof typeof JENIS_KESEPAKATAN;
/** `pihak` = yang harus mengerjakan: kita atau principal. */
export type Janji = { id: string; isi: string; pic: string; pihak: "kita" | "principal"; batas: string | null; selesai: string | null; selesaiNama: string };
export const MAKS_JANJI = 40;
const BULAN: Record<string, number> = Object.fromEntries("januari februari maret april mei juni juli agustus september oktober november desember".split(" ").flatMap((b, i) => [[b, i + 1], [b.slice(0, 3), i + 1]]).concat([["agt", 8], ["agu", 8], ["sept", 9], ["nop", 11]]));
const sah = (y: number, m: number, d: number) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null; };
const SATUAN = "%|persen|karton|ktn|dus|box|pcs|lusin|pack|pak|bal|kg|gram|gr|liter|ml|hari|minggu|bulan|tahun|jam|menit|toko|outlet|kali|x|juta|jt|ribu|rb|miliar|orang|barang|item";
const ANGKA_TANGGAL = /(?<![\d/.-]|versi[\s:]{1,3})(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})(?![\d/-])/gi, TANPA_TAHUN = new RegExp(`\\b(?:tanggal|tgl\\.?|sebelum|lambat|sampai|hingga|per|batas(?:\\s+waktu)?)\\s*:?\\s*(\\d{1,2})[/-](\\d{1,2})(?![\\d/-]|[.,]\\d)(?!\\s*(?:${SATUAN})(?![a-z]))`, "i");
/** "1/1/2027-31/3/2027" atau "1 Januari sampai 31 Maret": yang dipakai tanggal akhirnya. */
const NAMA_BULAN = Object.keys(BULAN).join("|"), AWAL_RENTANG = [/\d{1,2}([/.-])\d{1,2}\1\d{2,4}\s*(?:-|–|s\/d|sampai|hingga)\s*(?=\d{1,2}([/.-])\d{1,2}\2\d)/gi, new RegExp(`\\b\\d{1,2}(?:\\s+(?:${NAMA_BULAN})\\.?)?(?:\\s+\\d{4})?\\s*(?:-|–|s/d|sampai|hingga)\\s*(?=\\d{1,2}\\s+(?:${NAMA_BULAN})\\b)`, "gi")];
/** Tanggal pertama di kalimat. Tanpa tahun = tanggal terdekat sesudah rapatnya. "10-12 persen" atau "1/2 karton" bukan tanggal, jadi angka tanpa tahun hanya diterima sesudah kata seperti "tanggal" atau "sebelum". */
export function tanggalDi(kalimat: string, rapat: string): string | null {
    // Bertitik dengan tahun dua angka hanya tanggal bila hari dan bulannya juga dua angka; "versi 2.1.25" bukan.
    const teks = AWAL_RENTANG.reduce((t, r) => t.replace(r, ""), kalimat), a = [...teks.matchAll(ANGKA_TANGGAL)].find((x) => x[2] !== "." || x[4].length === 4 || x[1].length + x[3].length === 4), c = TANPA_TAHUN.exec(teks), b = [...teks.matchAll(/\b(\d{1,2})\s+([a-z]{3,9})\.?(?:\s+(\d{4}))?\b/gi)].find((x) => BULAN[x[2].toLowerCase()]), pilih = b ? { d: +b[1], m: BULAN[b[2].toLowerCase()], y: b[3] } : a ? { d: +a[1], m: +a[3], y: a[4] } : c ? { d: +c[1], m: +c[2], y: undefined } : null;
    if (!pilih) return null;
    const thn = Number(rapat.slice(0, 4));
    if (pilih.y) { const y = pilih.y.length === 2 ? 2000 + +pilih.y : +pilih.y; return Math.abs(y - thn) <= 5 ? sah(y, pilih.m, pilih.d) : null; }
    const t = sah(thn, pilih.m, pilih.d);
    return t && t < rapat ? sah(thn + 1, pilih.m, pilih.d) : t;
}
/** Kata berhuruf besar yang bukan nama orang: "oleh Budi Santoso Jumat depan" tetap Budi Santoso. */
const BUKAN_NAMA = /^(principal|prinsipal|pabrik|kita|kami|distributor|senin|selasa|rabu|kamis|jumat|jum'at|sabtu|minggu|besok|lusa|paling|sebelum|tanggal|tgl|pt|cv|ud)$/i;
const orang = (nama: string, principal: ReadonlySet<string>) => { const k = nama.trim().split(/\s+/), i = k.map((x) => x.replace(/\.$/, "")).findIndex((x, n) => BUKAN_NAMA.test(x) || principal.has(x.toLowerCase()) || (n > 0 && Boolean(BULAN[x.toLowerCase()]))); return (i < 0 ? k : k.slice(0, i)).join(" ").replace(/\.$/, ""); };
/** Kata yang menandai pekerjaan atau keputusan. Baris lain tetap ada di notulen, hanya tidak diusulkan sebagai janji. */
const KERJA = /\b(akan|harus|wajib|perlu|sepakat|disepakati|setuju|disetujui|kirim|mengirim|dikirim|menyiapkan|siapkan|membayar|dibayar|menambah|ditambah|mengganti|diganti|paling lambat|sebelum|target|batas|tunggu|menunggu)\b/i;
/** Usulan janji dari catatan rapat. Tidak ada yang tersimpan sebelum diperiksa orang. `nama` = nama principal, untuk mengenali siapa yang harus mengerjakan. */
export function susunKesepakatan(catatan: string, rapat: string, nama: readonly string[]): Omit<Janji, "id" | "selesai" | "selesaiNama">[] {
    // Di rapat orang menyebut kata pertama namanya ("Kenari"), bukan "PT KENARI SEJAHTERA".
    const sebutan = nama.map((n) => n.replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).find((k) => k.length >= 3 && !/^(TBK|PERSERO)$/i.test(k)) ?? "").filter(Boolean), kata = new Set(nama.flatMap((n) => n.toLowerCase().match(/\p{L}+/gu) ?? [])), pihakPrincipal = new RegExp(`\\b(${["principal", "prinsipal", "pabrik", ...sebutan].join("|")})\\b`, "iu");
    return catatan.split(/\r?\n+/).flatMap((x) => x.split(/(?<=[.;])(?<!\b(?:[A-Z]|PT|CV|UD|Bpk|Tn|Ny)\.)\s+(?=[A-Z])/)).map((x) => x.replace(/^\s*(?:[-*•]|\d{1,2}[.)])\s*/, "").trim()).filter((x) => x.length >= 8 && KERJA.test(x)).slice(0, MAKS_JANJI).map((isi) => {
        const pic = /\b(?:[Pp][Ii][Cc]|[Oo]leh|OLEH|[Pp]enanggung [Jj]awab)\s*:?\s*(\p{Lu}[\p{L}.]*(?:\s+\p{Lu}[\p{L}.]*){0,2})/u.exec(isi)?.[1] ?? /\(([\p{Lu}][\p{L}. ]{1,30})\)\s*$/u.exec(isi)?.[1] ?? "";
        // Yang disebut lebih dulu di kalimatnya yang mengerjakan: "Heinz akan mengirim ..." berbeda dari "Kita mengirim ... ke Heinz".
        const p = isi.search(pihakPrincipal), k = isi.search(/\b(kita|kami|distributor)\b/i);
        return { isi: isi.slice(0, 300), pic: orang(pic, kata), pihak: p >= 0 && (k < 0 || p < k) ? "principal" as const : "kita" as const, batas: tanggalDi(isi, rapat) };
    });
}

// ---------------------------------------------------------------- bagian, rapat, dan ringkasan
export const BAGIAN_PROFIL = { penjualan: "Penjualan", pembelian: "Pembelian", keuangan: "Keuangan", klaim: "Klaim", dana: "Dana Marketing", persediaan: "Persediaan", promo: "Promo", retur: "Retur", pajak: "Pajak", produk: "Produk", dokumen: "Dokumen", aktivitas: "Aktivitas" } as const;
export type KodeBagian = keyof typeof BAGIAN_PROFIL;
/** Yang perlu dilihat tiap jabatan (Q258). `untung` hanya tampil untuk akun berizin angka. */
export const JABATAN = {
    owner: { nama: "Owner", isi: ["untung", "uang", "stok", "kondisi"] }, direksi: { nama: "Direksi", isi: ["pertumbuhan", "bergantung", "untung", "kondisi"] }, sm: { nama: "Sales Manager", isi: ["pertumbuhan", "target", "toko", "retur"] },
    om: { nama: "Operational Manager", isi: ["kasus", "pesanan", "stok", "dana"] }, finance: { nama: "Finance", isi: ["uang", "klaim", "dana"] }, claim: { nama: "Claim", isi: ["klaim", "dana"] }, tax: { nama: "Tax", isi: ["pajak"] },
    beli: { nama: "Pembelian", isi: ["pesanan", "stok", "pembelian"] }, gudang: { nama: "Gudang", isi: ["stok", "retur", "pesanan"] },
} as const;
export type Jabatan = keyof typeof JABATAN;
export const JANGKA = { hari: { nama: "Harian", periode: ["1h", "1h-1"], ket: "Kemarin dibanding hari sebelumnya" }, minggu: { nama: "Mingguan", periode: ["7h", "7h-1"], ket: "7 hari terakhir dibanding 7 hari sebelumnya" }, bulan: { nama: "Bulanan", periode: ["28h", "28h-1"], ket: "28 hari terakhir dibanding 28 hari sebelumnya" } } as const;
export type Jangka = keyof typeof JANGKA;
