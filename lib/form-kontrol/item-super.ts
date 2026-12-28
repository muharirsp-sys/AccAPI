/*
 * Tujuan: Item Super di Form Kontrol (owner 13 Nov 2026; sejak 22 Des 2026 dihitung dari faktur Accurate) — pilih barang pembentuk 80% omzet, pilih
 *   saran untuk satu toko, dan periksa isian penawaran.
 * Caller: app/api/form-kontrol/item-super/** (server), lib/form-kontrol/item-super-db.ts, visit Kunjungan (klien).
 * Dependensi: ../insentif-sm-calc (isOfficeRow) — MURNI, tanpa impor server, aman di klien.
 * Main Functions: hitungItemSuper, channelToko, pilihSaran, periksaTawaran, alasanTagihanBaru, ALASAN_ITEM_SUPER, MAKS_SARAN_WAJIB.
 * Side Effects: tidak ada.
 *
 * Aturan:
 *  - Item super = barang yang bersama-sama membentuk 80% omzet 6 bulan penuh terakhir, per principal, lalu channel (GT, MT, OFFICE), lalu salesman
 *    (owner 22 Des 2026). OFFICE = akun salesman kantor (OFFICE_…) dan toko NKA.
 *  - "Gabung jadi satu saran": kode bertiga belas digit pertama sama (varian promo/banded/akhiran N/P) = SATU saran; kode utama = omzet terbesar
 *    yang masih aktif, varian di kodeLain; toko yang membeli kode mana pun dianggap sudah membeli item itu.
 *  - Saran per toko = daftar salesman itu bila ada, selain itu daftar channel; yang BELUM dibeli toko dalam RIWAYAT_HARI terakhir didahulukan
 *    menurut peringkat, maksimal MAKS_SARAN_WAJIB wajib dijawab.
 *  - Penawaran: ditawarkan ya/tidak; ditawarkan → dipesan ya/tidak; tidak dipesan (termasuk tidak ditawarkan) → alasan wajib.
 *  - Ditanyakan di setiap kunjungan sebelum hasil kunjungan (owner 28 Des 2026), kecuali saat menawarkan memang tidak mungkin (STOK_TANPA_TAWAR).
 */
import { isOfficeRow } from "../insentif-sm-calc";

/** Bagian omzet yang harus dibentuk item super (owner 22 Des 2026). */
export const AMBANG_OMZET = 0.8;
/** Daftar per salesman hanya bila ia punya sekurangnya sekian transaksi (toko × tanggal) di jendela; kurang = memakai daftar channel. */
export const MIN_TRANSAKSI_SALES = 30;
/** ponytail: 10 saran wajib per kunjungan (beban isi salesman ±1 menit); naikkan bila SPV meminta. */
export const MAKS_SARAN_WAJIB = 10;
/** Alasan melewati stok (saran-stok STOK_LEWAT) yang juga melewati penawaran: tokonya tutup, menolak dikunjungi, atau cek outlet NKA. Kunjungan khusus tagih tetap menawarkan. */
export const STOK_TANPA_TAWAR: readonly string[] = ["toko_tutup", "menolak", "cek_outlet"];
/** Riwayat beli toko yang dianggap "sudah membeli" (hari). */
export const RIWAYAT_HARI = 90;

export const ALASAN_ITEM_SUPER = [
    { kode: "STOK_ADA", label: "Stok di toko masih ada" },
    { kode: "TIDAK_LAKU", label: "Kurang laku / tidak ada permintaan di toko ini" },
    { kode: "HARGA", label: "Harga dianggap mahal / kalah pesaing" },
    { kode: "MODAL", label: "Modal toko terbatas" },
    { kode: "TAGIHAN", label: "Masih ada tagihan belum lunas" },
    { kode: "RAK_PENUH", label: "Tidak ada tempat display" },
    { kode: "BELI_LAIN", label: "Toko membeli dari pihak lain" },
    { kode: "STOK_KOSONG", label: "Stok di gudang kita kosong" },
    { kode: "PIC_TIDAK_ADA", label: "Pemilik/PIC tidak ada di tempat" },
    { kode: "TIDAK_SEMPAT", label: "Tidak sempat ditawarkan" },
    { kode: "LAINNYA", label: "Lainnya (tulis catatan)" },
] as const;
export const KODE_ALASAN_ITEM_SUPER: readonly string[] = ALASAN_ITEM_SUPER.map((a) => a.kode);

export type Channel = "GT" | "MT" | "OFFICE";
export type SaranItemSuper = {
    principle: string; channel: Channel; salesCode: string; kodeBarang: string; kodeLain: string[]; namaBarang: string; peringkat: number;
    kontribusi: number | null; omzetRata: number | null; jumlahToko: number | null;
};

const teks = (v: unknown) => String(v ?? "").trim();

/** Omzet satu kelompok varian di satu principal × channel (`salesCode` "" = semua salesman channel itu). `kode` urut omzet terbesar dulu. */
export type OmzetKelompok = { principle: string; channel: Channel; salesCode: string; omzet: number; toko: number;
    kode: { kode: string; nama: string; aktif: boolean }[] };

/**
 * Omzet per kelompok -> daftar item super. Urut omzet, ambil sampai kumulatif mencapai AMBANG_OMZET (kelompok yang melewati ambang ikut).
 * Kelompok yang semua kodenya nonaktif tetap dihitung di omzet, tetapi tidak ditawarkan. `transaksi` = kunci principal|channel|sales -> jumlah.
 */
export function hitungItemSuper(baris: readonly OmzetKelompok[], transaksi: ReadonlyMap<string, number>, bulan: number): SaranItemSuper[] {
    const daftar = new Map<string, OmzetKelompok[]>();
    for (const b of baris) {
        const k = kunciDaftar(b);
        if (b.omzet <= 0 || (b.salesCode && (transaksi.get(k) ?? 0) < MIN_TRANSAKSI_SALES)) continue;
        daftar.set(k, [...(daftar.get(k) ?? []), b]);
    }
    return [...daftar.values()].flatMap((g) => {
        const total = g.reduce((n, b) => n + b.omzet, 0);
        const hasil: SaranItemSuper[] = [];
        let kumulatif = 0;
        for (const b of [...g].sort((x, y) => y.omzet - x.omzet || (x.kode[0]?.kode ?? "").localeCompare(y.kode[0]?.kode ?? ""))) {
            if (kumulatif >= AMBANG_OMZET * total - 1e-6) break;
            kumulatif += b.omzet;
            const utama = b.kode.find((x) => x.aktif);
            if (!utama) continue;
            hasil.push({ principle: b.principle, channel: b.channel, salesCode: b.salesCode, kodeBarang: utama.kode, namaBarang: utama.nama || utama.kode,
                kodeLain: b.kode.filter((x) => x !== utama).map((x) => x.kode).sort(), peringkat: hasil.length + 1, kontribusi: b.omzet / total,
                omzetRata: Math.round(b.omzet / bulan), jumlahToko: b.toko });
        }
        return hasil;
    });
}
export const kunciDaftar = (b: { principle: string; channel: string; salesCode: string }) => `${b.principle}|${b.channel}|${b.salesCode}`;

/** Channel JKS toko + salesmannya -> channel item super (TT dan lainnya = GT; NKA dan akun kantor = OFFICE). */
export const channelToko = (c: string | null | undefined, namaSales = ""): Channel => {
    const x = teks(c).toUpperCase();
    return x === "NKA" || x === "OFFICE" || isOfficeRow("", namaSales) ? "OFFICE" : x === "MT" ? "MT" : "GT";
};

export type SaranToko = SaranItemSuper & { terakhirDibeli: string | null };
/**
 * Saran untuk satu toko: daftar salesman itu bila ada untuk channel itu, selain itu daftar channel. `riwayat` = kode barang
 * -> tanggal beli terakhir (YYYY-MM-DD) toko itu dalam RIWAYAT_HARI. wajib = belum dibeli (kode utama maupun varian), urut peringkat,
 * maks. MAKS_SARAN_WAJIB; lain = sisanya (sudah dibeli / di luar batas), hanya informasi.
 */
export function pilihSaran(semua: readonly SaranItemSuper[], toko: { principle: string; channel: Channel; salesCode: string },
    riwayat: ReadonlyMap<string, string>): { wajib: SaranToko[]; lain: SaranToko[] } {
    const khusus = semua.filter((s) => s.principle === toko.principle && s.channel === toko.channel && s.salesCode === toko.salesCode && s.salesCode);
    const daftar = (khusus.length ? khusus : semua.filter((s) => s.principle === toko.principle && s.channel === toko.channel && !s.salesCode))
        .slice().sort((a, b) => a.peringkat - b.peringkat)
        .map((s) => ({ ...s, terakhirDibeli: [s.kodeBarang, ...s.kodeLain].map((k) => riwayat.get(k) ?? "").sort().at(-1) || null }));
    const belum = daftar.filter((s) => !s.terakhirDibeli);
    const wajib = belum.slice(0, MAKS_SARAN_WAJIB);
    const kodeWajib = new Set(wajib.map((s) => s.kodeBarang));
    return { wajib, lain: daftar.filter((s) => !kodeWajib.has(s.kodeBarang)) };
}

/** Ada jawaban beralasan "tagihan" yang belum tersimpan begitu di kunjungan ini. */
export const alasanTagihanBaru = (baris: readonly IsianTawaran[], tersimpan: readonly { kodeBarang: string; alasan: string | null }[]) =>
    baris.some((b) => b.alasan === "TAGIHAN" && tersimpan.find((t) => t.kodeBarang === b.kodeBarang)?.alasan !== "TAGIHAN");
export type IsianTawaran = { kodeBarang: string; ditawarkan: boolean; dipesan: boolean | null; alasan: string | null; catatan: string | null };
/**
 * Isian penawaran dari layar -> baris sah atau kalimat penolakan. Semua saran `wajib` harus dijawab; kode di luar saran toko ditolak (layar basi).
 * Tidak ditawarkan -> dipesan null; tidak dipesan -> alasan ALASAN_ITEM_SUPER wajib; LAINNYA -> catatan ≥ 5 huruf.
 * `terlambat` = kiriman yang baru sampai sesudah daftar sarannya bisa berubah: barang di luar saran dilewati (`dilewati`), saran yang belum dijawab tidak menahan.
 */
export function periksaTawaran(isian: unknown, saran: { wajib: readonly { kodeBarang: string }[]; lain: readonly { kodeBarang: string }[] }, terlambat = false):
    { baris: IsianTawaran[]; dilewati: string[] } | { error: string } {
    const dilewati: string[] = [];
    if (isian == null) return saran.wajib.length && !terlambat ? { error: `Jawab penawaran ${saran.wajib.length} item super dulu.` } : { baris: [], dilewati };
    if (!Array.isArray(isian)) return { error: "Isian item super tidak terbaca." };
    const boleh = new Set([...saran.wajib, ...saran.lain].map((s) => s.kodeBarang));
    const baris: IsianTawaran[] = [];
    for (const x of isian as Record<string, unknown>[]) {
        const kodeBarang = teks(x?.kodeBarang);
        if (!boleh.has(kodeBarang) && kodeBarang && terlambat) { dilewati.push(kodeBarang); continue; }
        if (!boleh.has(kodeBarang)) return { error: `Item ${kodeBarang || "(tanpa kode)"} bukan saran item super toko ini; muat ulang kunjungan.` };
        if (baris.some((b) => b.kodeBarang === kodeBarang)) return { error: `Item ${kodeBarang} terkirim dua kali.` };
        if (typeof x.ditawarkan !== "boolean") return { error: `Pilih apakah item ${kodeBarang} ditawarkan.` };
        const dipesan = x.ditawarkan ? (typeof x.dipesan === "boolean" ? x.dipesan : undefined) : null;
        if (dipesan === undefined) return { error: `Pilih apakah item ${kodeBarang} dipesan toko.` };
        const alasan = dipesan === true ? null : teks(x.alasan) || null;
        if (dipesan !== true && (!alasan || !KODE_ALASAN_ITEM_SUPER.includes(alasan))) return { error: `Pilih alasan item ${kodeBarang} tidak dipesan.` };
        const catatan = teks(x.catatan).slice(0, 300) || null;
        if (alasan === "LAINNYA" && (catatan ?? "").length < 5) return { error: `Tulis catatan alasan "Lainnya" untuk item ${kodeBarang}.` };
        baris.push({ kodeBarang, ditawarkan: x.ditawarkan, dipesan, alasan, catatan });
    }
    const kurang = saran.wajib.filter((s) => !baris.some((b) => b.kodeBarang === s.kodeBarang));
    if (kurang.length && !terlambat) return { error: `${kurang.length} item super belum dijawab.` };
    return { baris, dilewati };
}
