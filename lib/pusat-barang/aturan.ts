/*
 * Tujuan: Aturan murni Pusat Barang (P1.2, owner Q94-Q94B, Q99-Q99A, Q155, Q160-Q160C, Q198-Q198A, Q460, Q600, Q1157-Q1158): mengurai nama barang Accurate, membandingkan
 *   calon barang baru dengan barang yang ada, syarat ganti nama (stok kemasan lama terbukti habis di semua gudang), dan pembanding rincian sebelum/sesudah.
 * Caller: ./db, ./accurate, ./katalog, app/api/pusat-barang, app/(dashboard)/pusat-barang, lib/rbac. Dependensi: tidak ada (dipakai layar dan server). Uji: ./aturan.test.ts.
 * Main Functions: uraiNama, bandingkan, cariMirip, syaratGanti, bedaRincian, periksaNamaBaru. Side Effects: tidak ada.
 *
 * Kemiripan hanya menghasilkan USULAN beserta alasannya; tidak ada fungsi di sini yang menggabungkan barang (Q94).
 */
export const IZIN_PB = {
    lihat: "pusat_barang.lihat", usul: "pusat_barang.usul", sahkan: "pusat_barang.sahkan", relasi: "pusat_barang.relasi",
    gudang: "pusat_barang.gudang", gantiNama: "pusat_barang.ganti_nama",
} as const;
export const IZIN_PB_SEMUA = Object.values(IZIN_PB);

export type StatusSementara = "menunggu" | "final" | "batal";
export type StatusUsulan = "usulan" | "sah" | "ditolak";
export type StatusGanti = "usulan" | "menunggu_stok" | "dijalankan" | "selesai" | "periksa" | "ditolak" | "batal";
export type Hubungan = "pelengkap" | "pengganti" | "kategori_sama";
export const LABEL_SEMENTARA: Record<StatusSementara, string> = { menunggu: "Menunggu master", final: "Sudah terhubung", batal: "Dibatalkan" };
export const LABEL_USULAN: Record<StatusUsulan, string> = { usulan: "Usulan", sah: "Disetujui", ditolak: "Ditolak" };
export const LABEL_GANTI: Record<StatusGanti, string> = {
    usulan: "Menunggu persetujuan", menunggu_stok: "Menunggu stok lama habis", dijalankan: "Sedang dijalankan", selesai: "Selesai",
    periksa: "Perlu diperiksa", ditolak: "Ditolak", batal: "Dibatalkan",
};
export const LABEL_HUBUNGAN: Record<Hubungan, string> = { pelengkap: "Pelengkap", pengganti: "Pengganti", kategori_sama: "Kategori sama" };
/** Status yang masih memegang barangnya: satu barang hanya punya satu rencana berjalan. */
export const GANTI_BERJALAN: readonly StatusGanti[] = ["usulan", "menunggu_stok", "dijalankan", "periksa"];
const PINDAH_GANTI: Record<StatusGanti, readonly StatusGanti[]> = {
    usulan: ["menunggu_stok", "ditolak", "batal"], menunggu_stok: ["dijalankan", "batal"], dijalankan: ["selesai", "periksa"],
    periksa: ["menunggu_stok", "selesai", "batal"], selesai: [], ditolak: [], batal: [],
};
export const bolehPindahGanti = (dari: StatusGanti, ke: StatusGanti) => PINDAH_GANTI[dari].includes(ke);

export const CATATAN_MIN = 10, NAMA_MAKS = 100;
/** Pengecekan gudang yang lebih tua dari ini harus diulang: barang lama bisa masuk lagi lewat retur atau mutasi. */
export const UMUR_CEK_HARI = 7;

const rapi = (s: unknown) => String(s ?? "").toUpperCase().replace(/\s+/g, " ").trim();
export const rapiKode = (s: unknown) => rapi(s).replace(/\s/g, "");
/** Barcode dibandingkan sebagai angka saja; di bawah 8 digit bukan barcode dagang. */
export const rapiBarcode = (s: unknown) => { const a = String(s ?? "").replace(/\D/g, ""); return a.length >= 8 && a.length <= 14 ? a : ""; };

const SATUAN = "PCS|BTL|PCH|KLG|TUBE|BOX|SCH|BAG|PACK|KRT|JRG|PUMP|ROLL|JAR|CUP|CAN|DOS|SET|LSN|PAX|TPL|REN|BKS|STP|TOP|CTN";
const RE_UKURAN = /(\d+(?:[.,]\d+)?)\s*(KG|GRAM|GR|G|ML|LTR|LT|L|CC)(?![A-Z])/g;
const RE_ISI = new RegExp(`(\\d+)\\s*(?:${SATUAN})(?![A-Z])`);
const KALI: Record<string, [number, string]> = { KG: [1000, "GR"], GRAM: [1, "GR"], GR: [1, "GR"], G: [1, "GR"], ML: [1, "ML"], CC: [1, "ML"], LTR: [1000, "ML"], LT: [1000, "ML"], L: [1000, "ML"] };
/** Kata yang hanya menandai versi kemasan: tidak ikut dihitung sebagai beda produk. */
const KATA_VERSI = new Set(["NEW", "BARU", "OLD", "LAMA"]);

export type Urai = { kode: string[]; ukuran: string[]; isi: number | null; kata: string[]; bonus: boolean };
/** Nama Accurate menyimpan kode principal sesudah tanda kutip (`... X 75ML "100726`), ukuran, isi per karton, dan awalan `B>` untuk barang bonus. */
export function uraiNama(nama: string): Urai {
    const n = rapi(nama), [depan, ...ekor] = n.split('"');
    const ukuran = [...new Set([...depan.matchAll(RE_UKURAN)].map((m) => { const [k, s] = KALI[m[2]]; return `${Number((Number(m[1].replace(",", ".")) * k).toFixed(3))} ${s}`; }))];
    const isi = RE_ISI.exec(depan.replace(RE_UKURAN, " "));
    const kata = depan.replace(RE_UKURAN, " ").replace(new RegExp(`\\d+\\s*(?:${SATUAN})(?![A-Z])`, "g"), " ").replace(/[^A-Z0-9]+/g, " ").split(" ")
        .filter((w) => w.length > 1 && !KATA_VERSI.has(w) && !new RegExp(`^(?:X?${SATUAN.split("|").join("|X?")})$`).test(w));
    return { kode: ekor.map(rapiKode).filter(Boolean), ukuran, isi: isi ? Number(isi[1]) : null, kata: [...new Set(kata)], bonus: /^B\s?>/.test(n) || /\bBOGOF\b/.test(n) };
}

/** Singkatan umum di nama barang dihitung sama: `SHMP` terhadap `SHAMPOO` (urutan hurufnya cocok, awal sama, minimal 3 huruf). */
export function samaKata(a: string, b: string): boolean {
    if (a === b) return true;
    const [p, q] = a.length <= b.length ? [a, b] : [b, a];
    if (p.length < 3 || p[0] !== q[0] || /\d/.test(p + q)) return false;
    let i = 0;
    for (const c of q) if (c === p[i]) i++;
    return i === p.length;
}
/** 0..1: bagian kata yang berpasangan di kedua nama. */
export function kemiripan(a: readonly string[], b: readonly string[]): number {
    if (!a.length || !b.length) return 0;
    const sisa = [...b];
    let n = 0;
    for (const w of [...a].sort((x, y) => y.length - x.length)) { const i = sisa.findIndex((x) => samaKata(w, x)); if (i >= 0) { n++; sisa.splice(i, 1); } }
    return (2 * n) / (a.length + b.length);
}

export type BarangBaru = { nama: string; barcode: string; kodePrincipal: string; isi: number | null; harga: number | null };
/** `kodeResmi` = dari mapping atau kemasan principal yang sama; kode di ekor nama dibaca sendiri oleh uraiNama. */
export type BarangAda = { no: string; nama: string; nonaktif: boolean; barcode: string[]; kodeResmi: string[]; isi: number | null; harga: number | null; stok: number | null };
export type Tingkat = "sama" | "ganti_nama" | "bertentangan" | "ukuran_lain" | "mirip";
export const LABEL_TINGKAT: Record<Tingkat, string> = {
    sama: "Sudah terdaftar", ganti_nama: "Mungkin ganti nama atau kemasan", bertentangan: "Datanya bertentangan", ukuran_lain: "Produk sama, ukuran lain", mirip: "Nama mirip",
};
const URUT: Tingkat[] = ["sama", "bertentangan", "ganti_nama", "mirip", "ukuran_lain"];
export type Banding = { no: string; nama: string; nonaktif: boolean; stok: number | null; tingkat: Tingkat; skor: number; sama: string[]; beda: string[] };
const AMBANG_NAMA = 0.6, AMBANG_KODE = 0.25;

/** null = tidak ada petunjuk yang berarti. */
export function bandingkan(baru: BarangBaru, ada: BarangAda): Banding | null {
    const a = uraiNama(baru.nama), b = uraiNama(ada.nama), sama: string[] = [], beda: string[] = [];
    const skor = Math.round(kemiripan(a.kata, b.kata) * 100) / 100;
    const kode = [...new Set([rapiKode(baru.kodePrincipal), ...a.kode].filter(Boolean))], bc = rapiBarcode(baru.barcode);
    const barcode = Boolean(bc) && ada.barcode.some((x) => rapiBarcode(x) === bc);
    // Kode di ekor nama pendek dan bisa sama antar principal, jadi baru dihitung bila namanya juga punya kesamaan.
    const kodeSama = kode.some((k) => ada.kodeResmi.some((x) => rapiKode(x) === k)) || (skor >= AMBANG_KODE && kode.some((k) => b.kode.includes(k)));
    if (!barcode && !kodeSama && skor < AMBANG_NAMA) return null;
    if (barcode) sama.push("Barcode sama");
    else if (bc && ada.barcode.some((x) => rapiBarcode(x))) beda.push("Barcode berbeda");
    if (kodeSama) sama.push("Kode principal sama");
    if (skor >= AMBANG_NAMA) sama.push(skor >= 0.99 ? "Kata pada nama sama" : `Nama mirip ${Math.round(skor * 100)}%`);
    let bentuk = false;
    if (a.ukuran.length && b.ukuran.length) {
        if (a.ukuran.some((u) => b.ukuran.includes(u))) sama.push(`Ukuran sama (${a.ukuran.join(" / ")})`);
        else { beda.push(`Ukuran ${a.ukuran.join(" / ")}, yang ada ${b.ukuran.join(" / ")}`); bentuk = true; }
    }
    const isiA = baru.isi ?? a.isi, isiB = ada.isi ?? b.isi;
    if (isiA && isiB) { if (isiA === isiB) sama.push(`Isi per karton sama (${isiA})`); else { beda.push(`Isi per karton ${isiA}, yang ada ${isiB}`); bentuk = true; } }
    if (a.bonus !== b.bonus) { beda.push("Yang satu barang bonus, yang lain barang jual"); bentuk = true; }
    if (baru.harga && ada.harga) { if (Math.abs(baru.harga - ada.harga) <= ada.harga * 0.02) sama.push("Harga sama"); else beda.push("Harga berbeda"); }
    const kuat = barcode || kodeSama;
    const tingkat: Tingkat = kuat ? (bentuk ? "bertentangan" : skor >= 0.99 ? "sama" : "ganti_nama") : bentuk ? "ukuran_lain" : "mirip";
    return { no: ada.no, nama: ada.nama, nonaktif: ada.nonaktif, stok: ada.stok, tingkat, skor, sama, beda };
}
export const cariMirip = (baru: BarangBaru, semua: readonly BarangAda[], maks = 10): Banding[] => semua.flatMap((x) => bandingkan(baru, x) ?? [])
    .sort((x, y) => URUT.indexOf(x.tingkat) - URUT.indexOf(y.tingkat) || y.skor - x.skor || Number(x.nonaktif) - Number(y.nonaktif) || x.no.localeCompare(y.no)).slice(0, maks);

// ---- ganti nama
export type StokGudang = { gudang: string; jumlah: number };
/** Jejak penulisan ke Accurate: `beda` = kolom selain nama yang ikut berubah, `jawaban` = ringkasan jawaban Accurate. */
export type HasilGanti = { pesan: string; beda: string[]; jawaban: string; stok: StokGudang[]; otomatis: boolean };
export type CekGudang = { gudang: string; sisa: number; bersih: boolean; pada: string | Date };
export type Syarat = { siap: boolean; kurang: string[] };
export const RE_TRANSIT = /^transit\b/i;
/**
 * Q94A, Q160B: nama baru berlaku sesudah kemasan lama terverifikasi habis di SEMUA gudang. `stok` null = Accurate gagal dibaca, bukan nol. Total stok tidak
 * membedakan kemasan lama dan baru, jadi setiap gudang yang masih berisi harus dicek fisik; `bersih` = tidak ada kemasan lama di mutasi atau retur yang belum diterima.
 * Gudang "Transit (AOL System)" = pindah gudang yang belum diterima (probe 23 Des 2026): tidak bisa dicek fisik, jadi harus kosong.
 */
export function syaratGanti(stok: readonly StokGudang[] | null, cek: readonly CekGudang[], kini: Date): Syarat {
    if (!stok) return { siap: false, kurang: ["Stok Accurate belum terbaca"] };
    const akhir = new Map<string, CekGudang>();
    for (const c of cek) { const g = rapi(c.gudang), x = akhir.get(g); if (!x || +new Date(c.pada) >= +new Date(x.pada)) akhir.set(g, c); }
    const kurang: string[] = [], batas = +kini - UMUR_CEK_HARI * 86_400_000;
    for (const s of stok) {
        if (s.jumlah === 0) continue;
        if (RE_TRANSIT.test(s.gudang)) kurang.push(`${s.gudang}: masih ada ${s.jumlah} dalam perjalanan antar gudang`);
        else if (!akhir.has(rapi(s.gudang))) kurang.push(`${s.gudang}: belum dicek`);
    }
    for (const c of akhir.values()) {
        if (c.sisa > 0) kurang.push(`${c.gudang}: masih ada ${c.sisa} kemasan lama`);
        else if (!c.bersih) kurang.push(`${c.gudang}: masih ada mutasi atau retur kemasan lama yang belum diterima`);
        else if (+new Date(c.pada) < batas) kurang.push(`${c.gudang}: pengecekan sudah lebih dari ${UMUR_CEK_HARI} hari`);
    }
    if (!akhir.size && !kurang.length) kurang.push("Belum ada pengecekan gudang");
    return { siap: kurang.length === 0, kurang };
}

/** Pesan penolakan, atau null bila nama baru layak diajukan. */
export function periksaNamaBaru(lama: string, baru: string): string | null {
    const b = baru.trim();
    if (b.length < 5) return "Isi nama baru dengan lengkap.";
    if (b.length > NAMA_MAKS) return `Nama baru terlalu panjang (${b.length} huruf, paling banyak ${NAMA_MAKS}).`;
    if (rapi(lama) === rapi(b)) return "Nama baru sama dengan nama sekarang.";
    const x = uraiNama(lama), y = uraiNama(b);
    if (x.bonus !== y.bonus) return "Barang jual dan barang bonus tidak boleh ditukar lewat ganti nama.";
    if (x.ukuran.length && y.ukuran.length && !x.ukuran.some((u) => y.ukuran.includes(u))) return `Ukurannya berubah dari ${x.ukuran.join(" / ")} menjadi ${y.ukuran.join(" / ")}. Itu barang lain: buat kode baru.`;
    return null;
}

/** Bagian rincian barang yang wajar berubah sendiri (nama yang memang diganti, waktu, versi, stok, dan biaya yang bergerak karena transaksi). */
const BERGERAK = /^(name|shortName|nameWithIndent(Strip)?|lastUpdate(View)?|optLock|lockTime|detailWarehouseData)$|balance|availableToSell|onSales|onPurchase|cost|quantityInAllUnit|^quantity$/i;
/** Kolom rincian Accurate yang ikut berubah padahal hanya nama yang dikirim. Kolom yang hilang juga dihitung berubah. */
export function bedaRincian(sebelum: Record<string, unknown>, sesudah: Record<string, unknown>): string[] {
    // Urutan larik dan nomor versi di dalam objek bisa berubah antar bacaan tanpa ada yang diedit.
    const j = (v: unknown): string => Array.isArray(v) ? `[${v.map(j).sort().join()}]` : v && typeof v === "object"
        ? `{${Object.entries(v).filter(([k]) => k !== "optLock").sort(([x], [y]) => x.localeCompare(y)).map(([k, x]) => `${k}:${j(x)}`).join()}}` : JSON.stringify(v ?? null);
    return [...new Set([...Object.keys(sebelum), ...Object.keys(sesudah)])].filter((k) => !BERGERAK.test(k) && j(sebelum[k]) !== j(sesudah[k])).sort();
}
