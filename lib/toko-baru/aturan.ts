/*
 * Tujuan: Aturan MURNI toko baru sampai menjadi pelanggan Accurate (owner 29 Des 2026): kode outlet, kemiripan dua toko, dan isi NIK.
 * Caller: ./cek.ts, ./daftar.ts, lib/form-kontrol/{noo,telepon-db}.ts, tabs/{NooFormulir,TabNoo}.tsx. Uji: ./aturan.test.ts.
 * Dependensi: lib/supervisor-review/ringkasan (haversineM); aman di klien. Main Functions: awalanKode, kodeBerikut, bandingkanToko, nilaiLetak, bacaNik, namaAccurate.
 * Side Effects: tidak ada.
 */
import { haversineM } from "../supervisor-review/ringkasan";

const kata = (s: string | null | undefined) => String(s ?? "").toUpperCase().replace(/\{[^}]*\}/g, " ").replace(/(\d)\.(?=\d)/g, "$1").split(/[^0-9A-Z]+/).filter(Boolean);
const UMUM = new Set(["TOKO", "TK", "UD", "CV", "PT", "KIOS"]);
/** Kata pembeda nama toko: TOKO, TK, UD dan sejenisnya dibuang, kecuali namanya memang hanya itu. */
const kataNama = (nama: string) => { const semua = kata(nama), inti = semua.filter((k) => !UMUM.has(k)); return inti.length ? inti : semua; };

/**
 * Huruf sesudah "C-": tiga huruf pertama kata pertama nama toko; kata pertama yang hanya 1 atau 2 huruf memakai huruf yang ada: C MART = C-C00001,
 * AL CONTOH = C-AL0001 (owner 30 Des 2026).
 * Nama yang diawali angka memakai tiga huruf pertama nama lengkapnya (TOKO 88 = TOK), sama dengan kode yang sudah ada di Accurate.
 */
export function awalanKode(nama: string): string {
    const huruf = (s: string) => s.replace(/[^A-Z]/g, ""), semua = kata(nama).join("");
    return (huruf(kataNama(nama)[0] ?? "") || huruf(semua) || "TOK").slice(0, 3);
}
/** Kode outlet berikutnya: sesudah nomor tertinggi yang pernah dipakai; bila angkanya habis, nomor kosong terkecil. Panjangnya selalu enam sesudah "C-". */
export function kodeBerikut(awalan: string, terpakai: Iterable<string>): string {
    const digit = 6 - awalan.length, batas = 10 ** digit - 1, pakai = new Set<number>();
    for (const k of terpakai) { const m = new RegExp(`^C-${awalan}(\\d+)(?:-|$)`).exec(k.trim().toUpperCase()); if (m) pakai.add(Number(m[1])); }
    let n = Math.max(0, ...pakai) + 1;
    if (n > batas) for (n = 1; pakai.has(n); n++);
    return `C-${awalan}${String(n).padStart(digit, "0")}`;
}
/** Bentuk nama pelanggan di Accurate: NAMA TOKO {kode tanpa akhiran divisi}. */
export const namaAccurate = (nama: string, kode: string) => `${nama.replace(/\{[^}]*\}/g, " ").replace(/\s+/g, " ").trim().toUpperCase()} {${kode}}`;

// ---------------------------------------------------------------- toko yang sama

const pasang = (s: string) => { const m = new Map<string, number>(); for (let i = 0; i < s.length - 1; i++) { const p = s.slice(i, i + 2); m.set(p, (m.get(p) ?? 0) + 1); } return m; };
/** Kata yang membuat dua lapak di pasar yang sama tampak mirip padahal orangnya berbeda: STAND BAHAR dan STAND IQBAL. */
const SAPAAN = new Set(["STAND", "STAN", "LOS", "LAPAK", "H", "HJ", "HAJI", "HAJJAH", "IBU", "BAPAK", "PAK", "BU"]);
const intiNama = (nama: string) => { const k = kataNama(nama), inti = k.filter((x) => !SAPAAN.has(x)); return (inti.length ? inti : k).join(""); };
export const siapNama = (nama: string) => { const inti = intiNama(nama); return { inti, pasang: pasang(inti) }; };
type SiapNama = ReturnType<typeof siapNama>;
/** miripNama untuk nama yang sudah diuraikan. */
export function samaNama({ inti: x, pasang: p }: SiapNama, { inti: y, pasang: q }: SiapNama): number {
    if (x === y) return x ? 1 : 0;
    let sama = 0;
    for (const [k, n] of p) sama += Math.min(n, q.get(k) ?? 0);
    return x.length + y.length > 2 ? (2 * sama) / (x.length + y.length - 2) : 0;
}
/** 0 sampai 1. Spasi diabaikan, jadi SINARJAYA sama dengan SINAR JAYA. */
export const miripNama = (a: string, b: string) => samaNama(siapNama(a), siapNama(b));
const UMUM_ALAMAT = new Set(["JL", "JLN", "JALAN", "NO", "NOMOR", "BLOK", "RT", "RW", "KEL", "KELURAHAN", "KEC", "KECAMATAN", "KOTA", "KAB", "KABUPATEN", "DESA", "DUSUN", "POROS", "RAYA",
    "DEPAN", "SAMPING", "DEKAT", "DKT", "PASAR", "PSR", "LOS", "STAND", "RUKO", "TOKO", "TK", "SULSEL", "SULAWESI", "SELATAN", "INDONESIA", "MAKASSAR", "GOWA", "MAROS", "PANGKEP", "TAKALAR", "JENEPONTO",
    "BANTAENG", "BULUKUMBA", "SINJAI", "BONE", "SOPPENG", "SENGKANG", "SIDRAP", "PINRANG", "ENREKANG", "BARRU", "PARE", "PAREPARE", "PALOPO", "TORAJA", "LUWU"]);
const kataAlamat = (s: string | null) => new Set(kata(s).filter((k) => !UMUM_ALAMAT.has(k)));
/** Bagian kata alamat yang lebih pendek yang juga ada di alamat lainnya; null = salah satunya kosong. */
export function miripAlamat(a: string | null, b: string | null): number | null {
    const [x, y] = [kataAlamat(a), kataAlamat(b)];
    if (!x.size || !y.size) return null;
    return [...x].filter((k) => y.has(k)).length / Math.min(x.size, y.size);
}

/** `siap` = nama yang sudah diuraikan (siapNama); diisi bila satu toko dibandingkan berkali-kali. */
export type Banding = { nama: string; alamat: string | null; lat: number | null; lng: number | null; siap?: SiapNama };
/** `sebab` = kalimat untuk layar; `skor` hanya untuk mengurutkan. */
export type HasilBanding = { sebab: string[]; skor: number };
/** Jarak yang masih masuk akal untuk toko yang sama: titik toko lama dan ponsel Sales sama-sama bisa meleset puluhan meter. */
const DEKAT_M = 100;
export const SEKITAR_M = 300;
/** Kemungkinan toko yang sama, atau null. Nama yang sama di jalan lain bukan toko yang sama (banyak SINAR JAYA). */
export function bandingkanToko(baru: Banding, lama: Banding, hpSama = false): HasilBanding | null {
    const nama = samaNama(baru.siap ?? siapNama(baru.nama), lama.siap ?? siapNama(lama.nama));
    // Semua aturan di bawah butuh nama yang mirip, kecuali nomor HP-nya sama. Ribuan toko berhenti di sini.
    if (nama < 0.6 && !hpSama) return null;
    const alamat = miripAlamat(baru.alamat, lama.alamat);
    const titik = baru.lat !== null && baru.lng !== null && lama.lat !== null && lama.lng !== null;
    const jarak = titik ? Math.round(haversineM({ lat: baru.lat!, lng: baru.lng! }, { lat: lama.lat!, lng: lama.lng! })) : null;
    const sama = hpSama || (jarak !== null && ((jarak <= DEKAT_M && nama >= 0.6) || (jarak <= SEKITAR_M && nama >= 0.8)))
        || (nama >= 0.8 && (alamat ?? 0) >= 0.5) || (nama === 1 && alamat === null && jarak === null);
    if (!sama) return null;
    const sebab = [nama === 1 ? "namanya sama" : nama >= 0.6 ? "namanya mirip" : null, (alamat ?? 0) >= 0.5 ? "alamatnya mirip" : null,
        jarak !== null && jarak <= SEKITAR_M ? `jaraknya ${jarak} m` : null, hpSama ? "nomor HP-nya sama" : null].filter((x): x is string => x !== null);
    return { sebab, skor: nama + (alamat ?? 0) + (hpSama ? 1 : 0) + (jarak !== null && jarak <= DEKAT_M ? 1 : 0) };
}

/**
 * Seberapa kuat letak dua toko bernama mirip menunjukkan tokonya sama; null = tidak cukup. Lebih ketat dari bandingkanToko: dipakai untuk menawarkan nomor telepon toko lain,
 * jadi alamat yang mirip tidak berlaku bila titik keduanya ternyata berjauhan, dan nama saja tidak pernah cukup.
 */
export function nilaiLetak(a: Omit<Banding, "nama" | "siap">, b: Omit<Banding, "nama" | "siap">): number | null {
    const alamat = miripAlamat(a.alamat, b.alamat) ?? 0;
    if (a.lat === null || a.lng === null || b.lat === null || b.lng === null) return alamat >= 0.5 ? alamat : null;
    const jarak = haversineM({ lat: a.lat, lng: a.lng }, { lat: b.lat, lng: b.lng });
    return jarak <= DEKAT_M ? 1 + alamat : jarak <= SEKITAR_M && alamat >= 0.5 ? alamat : null;
}

// ---------------------------------------------------------------- NIK

export type IsiNik = { lahir: string | null; kelamin: "Laki-laki" | "Perempuan" | null; sulsel: boolean; janggal: string[] };
const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
/**
 * Yang tertulis di dalam 16 angka NIK, supaya tim Tax bisa membandingkannya dengan foto KTP. `janggal` = susunan yang tidak mungkin; tidak menolak, karena KTP lama
 * kadang memang salah cetak. Tidak bisa membuktikan KTP itu terdaftar di Dukcapil.
 */
export function bacaNik(nik: string, hariIni: string): IsiNik {
    const janggal: string[] = [], prov = Number(nik.slice(0, 2)), hr = Number(nik.slice(6, 8)), bln = Number(nik.slice(8, 10)), th = Number(nik.slice(10, 12));
    if (prov < 11 || prov > 97) janggal.push("Dua angka pertama bukan kode provinsi.");
    if (nik.slice(2, 4) === "00" || nik.slice(4, 6) === "00") janggal.push("Kode kabupaten atau kecamatannya nol.");
    if (nik.endsWith("0000")) janggal.push("Empat angka terakhir nol.");
    const hari = hr > 40 ? hr - 40 : hr, kini = Number(hariIni.slice(0, 4)), tahun = th + (2000 + th > kini - 17 ? 1900 : 2000);
    const tgl = new Date(Date.UTC(tahun, bln - 1, hari)), sah = bln >= 1 && bln <= 12 && hari >= 1 && tgl.getUTCMonth() === bln - 1 && tgl.getUTCDate() === hari;
    if (!sah) janggal.push("Tanggal lahir di dalam NIK tidak mungkin.");
    return { lahir: sah ? `${hari} ${BULAN[bln - 1]} ${tahun}` : null, kelamin: sah ? (hr > 40 ? "Perempuan" : "Laki-laki") : null, sulsel: prov === 73, janggal };
}

// ---------------------------------------------------------------- isi pelanggan Accurate

export const TIPE = ["TT", "MT"] as const;
export type Tipe = (typeof TIPE)[number];
/** Nama persis di Accurate; `Set Manual` dan `C.B.D` sengaja tidak ditawarkan untuk toko baru. Salinan dari divisi lain memakai termin asalnya apa pun itu. */
export const TERMIN = ["C.O.D", "net 7", "net 10", "net 15", "net 20", "net 30", "net 45", "net 60"] as const;
/** Termin paling ketat: C.B.D, lalu C.O.D, lalu tempo terpendek. Yang lain (Set Manual) hanya dipakai bila tidak ada pilihan lain; null = semuanya kosong. */
export function terminTerketat(daftar: string[]): string | null {
    const hari = (t: string) => { const u = t.toUpperCase(), n = /^NET (\d+)$/.exec(u); return u === "C.B.D" ? -1 : u === "C.O.D" ? 0 : n ? Number(n[1]) : Infinity; };
    return daftar.filter(Boolean).sort((a, b) => hari(a) - hari(b))[0] ?? null;
}
export const GOLONGAN = ["RTL BIG (600 KE ATAS)", "RTL SMALL (600 KE BAWAH)", "WHOSELLER (6 JT KEATAS)", "LOKAL MINI MARKET", "LOKAL SUPER MARKET", "COSMETIK", "APOTIK & TOKO OBAT", "BABY SHOP", "HOREKA", "KOPERASI", "OTHER"] as const;
export const WILAYAH = ["UTARA KOTA", "UTARA PINGGIRAN", "SELATAN KOTA", "SELATAN PINGGIRAN", "LUAR KOTA"] as const;
const SULBAR = ["KAB.MAMUJU", "KAB.MAJENE", "KAB.POLEWALI MANDAR"];
export const KOTA: readonly string[] = ["MAKASSAR", "KAB.GOWA", "KAB.MAROS", "KAB.PANGKEP", "KAB.TAKALAR", "KAB.BARRU", "PARE-PARE", "KAB.JENEPONTO", "KAB.BANTAENG", "KAB.BULUKUMBA", "KAB.SINJAI", "KAB.SELAYAR", "KAB.BONE", "KAB.SOPPENG", "KAB.WAJO",
    "KAB.SIDRAP", "KAB.PINRANG", "KAB.ENREKANG", "KAB.TANA TORAJA", "KAB.TORAJA UTARA", "PALOPO", "KAB.LUWU", "KAB.LUWU UTARA", "KAB.LUWU TIMUR", ...SULBAR];
export const provinsiKota = (kota: string) => (SULBAR.includes(kota) ? "SULAWESI BARAT" : "SULAWESI SELATAN");

export type DataPelanggan = {
    customerNo: string; nama: string; tanggal: string; branchName: string; tipe: Tipe; golongan: string | null; termin: string; limit: number; umur: number;
    alamat: string; kota: string; provinsi: string; hp: string | null; pemilik: string;
    /** NIK atau NPWP beserta nama dan alamat pajaknya; null = toko lama yang memang tidak punya di Accurate. */
    pajak: { nomor: string; nama: string; alamat: string } | null;
};
/** Kode pelanggan tanpa akhiran divisinya. */
const dasar = (customerNo: string) => customerNo.replace(/-[^-]*$/, "");
/** Isi customer/save.do, sama dengan bentuk pelanggan baru yang dibuat Admin di Accurate (30 pelanggan terakhir, 29 Des 2026). Kode pajak 22 angka = NIK + 000000. */
export function kirimanPelanggan(d: DataPelanggan): Record<string, unknown> {
    const alamat = (awal: "bill" | "ship") => ({ [`${awal}Street`]: d.alamat, [`${awal}City`]: d.kota, [`${awal}Province`]: d.provinsi, [`${awal}Country`]: "INDONESIA" });
    const pajak = d.pajak ? { npwpNo: d.pajak.nomor, wpNumber: d.pajak.nomor, wpName: d.pajak.nama, wpType: "NPWP", taxSameAsBill: false, taxStreet: d.pajak.alamat, ...(d.pajak.nomor.length === 16 ? { nitku: `${d.pajak.nomor}000000` } : {}) } : {};
    return {
        customerNo: d.customerNo, name: d.nama, transDate: d.tanggal.split("-").reverse().join("/"), branchName: d.branchName, categoryName: d.tipe, priceCategoryName: d.tipe, discountCategoryName: "Umum", termName: d.termin,
        customerLimitAmount: true, customerLimitAmountValue: d.limit, customerLimitAge: true, customerLimitAgeValue: d.umur, ...alamat("bill"), shipSameAsBill: false, ...alamat("ship"),
        ...(d.hp ? { mobilePhone: d.hp, "detailContact[0].mobilePhone": d.hp } : {}), "detailContact[0].name": d.pemilik, ...pajak,
        customerTaxType: "CTAS_DPP_NILAI_LAIN", defaultIncTax: false, charField1: dasar(d.customerNo), charField2: d.tipe, ...(d.golongan ? { charField3: d.golongan } : {}),
    };
}
/** Pelanggan berkode sama yang ditemukan di Accurate memang toko ini: NIK atau NPWP-nya sama; bila salah satunya kosong, namanya mirip. */
export function samaToko(nama: string, nomorPajak: string | null | undefined, r: Record<string, unknown>): boolean {
    const [ini, itu] = [nomorPajak, r.npwpNo].map((x) => String(x ?? "").replace(/\D/g, ""));
    return ini && itu ? ini === itu : miripNama(nama, String(r.name ?? "")) >= 0.8;
}
/** Isian yang tersimpan berbeda di Accurate, dibaca ulang dari customer/detail.do. Hanya nama isiannya, tanpa nilainya: memuat data pribadi. */
export function bedaPelanggan(d: DataPelanggan, r: Record<string, unknown>): string[] {
    const teks = (v: unknown) => String(v ?? "").trim().toUpperCase(), nama = (v: unknown) => teks((v as { name?: unknown } | null | undefined)?.name);
    const cek: [string, boolean][] = [["Nama", teks(r.name) === teks(d.nama)], ["Divisi", teks(r.customerBranchName) === teks(d.branchName)], ["Kategori", nama(r.category) === d.tipe], ["Kategori harga", nama(r.priceCategory) === d.tipe],
        ["Termin", nama(r.term) === teks(d.termin)], ["Batas piutang", r.customerLimitAmount === true && Number(r.customerLimitAmountValue) === d.limit], ["Batas umur piutang", r.customerLimitAge === true && Number(r.customerLimitAgeValue) === d.umur],
        ["Alamat", teks(r.billStreet) === teks(d.alamat)], ["NIK atau NPWP", !d.pajak || teks(r.npwpNo).replace(/\D/g, "") === d.pajak.nomor.replace(/\D/g, "")], ["Nama pajak", !d.pajak || teks(r.wpName) === teks(d.pajak.nama)],
        ["Alamat pajak", !d.pajak || teks(r.taxStreet) === teks(d.pajak.alamat)], ["Kode toko", teks(r.charField1) === dasar(d.customerNo)], ["Tipe toko", teks(r.charField2) === d.tipe]];
    return cek.filter(([, sama]) => !sama).map(([label]) => label);
}
