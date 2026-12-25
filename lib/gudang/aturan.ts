/*
 * Tujuan: Aturan MURNI gudang (owner Q148-Q161, Q170-Q173, Q192): urutan barang keluar menurut tanggal kedaluwarsa, sisa tiap tanggal, pencocokan barang datang dengan LPB, penilaian
 *   hitung stok (dua orang, transaksi di tengah hitungan), prioritas hitung, dan persediaan yang perlu dilihat. Accurate tetap acuan jumlah.
 * Caller: lib/gudang/*, app/api/gudang, app/(dashboard)/gudang, lib/rbac.ts, db/schema.ts (tipe). Uji: ./aturan.test.ts. Dependensi: lib/form-kontrol/saran-stok (selisihHari).
 * Main Functions: susut, tidakHabis, keadaanTanggal, aturanBarang, bandingLpb, pilihLpb, nilaiHitung, prioritasHitung, nilaiPersediaan, uraiDatang, uraiHitung. Side Effects: tidak ada.
 */
import { selisihHari } from "../form-kontrol/saran-stok";

export const IZIN_GUDANG = { lihat: "gudang.lihat", catat: "gudang.catat", atur: "gudang.atur", setuju: "gudang.setuju" } as const;
export const IZIN_GUDANG_SEMUA: readonly string[] = Object.values(IZIN_GUDANG);
export type Tone = "pos" | "warn" | "neg" | "info" | "neu";
type Status = Readonly<{ label: string; tone: Tone }>;

/** Kata "stok" di layar gudang utama; gudang barang rusak tempat barang tidak layak dipindahkan di Accurate. */
export const GUDANG_RUSAK = "GD0BS";
export const HARI = { ingat: 90, tumpuk: 180, laku: 90, baru: 30, hitungUlang: 90, dijalan: 2, /** LPB sekian hari terakhir dibaca ulang berkala. */ lpb: 14, /** LPB untuk satu barang datang dicari dari sekian hari sebelum sampai sekian hari sesudah tanggalnya: LPB sering menyusul, dan barangnya sering baru dicatat besoknya. */ lpbSebelum: 7, lpbSesudah: 60, lpbAwal: 90, /** Dokumen Accurate boleh bertanggal paling lama sekian hari sebelum catatannya (barang keluar dulu, baru dilaporkan). */ dokumenMundur: 31 } as const;
export const MAKS = { baris: 200, hitung: 400, jumlah: 10_000_000, teks: 500 } as const;

export const SEBAB_MASALAH = { rusak: "Rusak", kedaluwarsa: "Lewat tanggal kedaluwarsa", dekat_tanggal: "Terlalu dekat tanggal kedaluwarsa", salah_kirim: "Salah kirim", lain: "Lainnya" } as const;
export type SebabMasalah = keyof typeof SEBAB_MASALAH;
export type StatusMasalah = "menunggu" | "layak" | "tidak_layak" | "selesai";
export const STATUS_MASALAH: Record<StatusMasalah, Status> = {
    menunggu: { label: "Menunggu diperiksa", tone: "warn" }, layak: { label: "Layak dijual", tone: "pos" }, tidak_layak: { label: "Tidak layak, belum dikeluarkan", tone: "neg" }, selesai: { label: "Sudah dikeluarkan", tone: "neu" },
};
export const TUJUAN_MASALAH = { pindah: "Pindahkan ke gudang barang rusak", kembali: "Kembalikan ke principal", musnah: "Musnahkan" } as const;
export type TujuanMasalah = keyof typeof TUJUAN_MASALAH;
/** Dokumen Accurate yang membuktikan barangnya sudah keluar. */
export const DOKUMEN_TUJUAN: Record<TujuanMasalah, string> = { pindah: "Pindah Barang", kembali: "Retur Pembelian", musnah: "Penyesuaian Persediaan" };

export type StatusDatang = "tunggu" | "cocok" | "beda" | "tuntas";
export const STATUS_DATANG: Record<StatusDatang, Status> = {
    tunggu: { label: "Menunggu LPB", tone: "info" }, cocok: { label: "Cocok dengan LPB", tone: "pos" }, beda: { label: "Berbeda dengan LPB", tone: "neg" }, tuntas: { label: "Selisih sudah diselesaikan", tone: "neu" },
};
export const PENYEBAB = { pembelian: "Pembelian", gudang: "Gudang", principal: "Principal" } as const;
export type Penyebab = keyof typeof PENYEBAB;

export type StatusBarangHitung = "belum" | "ulang" | "cocok" | "beda" | "dijelaskan" | "disetujui" | "tercatat" | "dilewati";
export const STATUS_HITUNG: Record<StatusBarangHitung, Status> = {
    belum: { label: "Belum dihitung", tone: "neu" }, ulang: { label: "Hitung ulang", tone: "warn" }, cocok: { label: "Cocok", tone: "pos" }, beda: { label: "Berselisih, tulis sebabnya", tone: "neg" }, dijelaskan: { label: "Menunggu persetujuan", tone: "warn" },
    disetujui: { label: "Disetujui, belum dicatat di Accurate", tone: "info" }, tercatat: { label: "Sudah disesuaikan di Accurate", tone: "pos" }, dilewati: { label: "Tidak jadi dihitung", tone: "neu" },
};
/** Masih menunggu seseorang. */
export const hitungTerbuka = (s: StatusBarangHitung) => !["cocok", "tercatat", "dilewati"].includes(s);

export type RincianHitung = { rakId: string | null; kedaluwarsa: string | null; batch: string; jumlah: number };
export type BarisPindah = { itemNo: string; nama: string; jumlah: number; diterima: number };
export type BarisTerima = { itemNo: string; jumlah: number };

type Obj = Record<string, unknown>;
export const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const bulat = (n: number) => Math.round(n * 1e4) / 1e4;
export const teks = (v: unknown, maks: number = MAKS.teks) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, maks) : "");
export const id = (v: unknown) => { const t = teks(v).toLowerCase(); return ID.test(t) ? t : ""; };
export const tanggal = (v: unknown) => { const t = teks(v); return /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(t)) && new Date(t).toISOString().startsWith(t) ? t : ""; };
/** Jumlah dalam satuan dasar; null = bukan angka yang bisa dipakai. */
export const jumlah = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= MAKS.jumlah ? bulat(v) : null);
const total = <T>(x: readonly T[], f: (y: T) => number) => bulat(x.reduce((n, y) => n + f(y), 0));

// ---- dokumen Accurate yang mengeluarkan barang
/** Barang per baris di satu dokumen Accurate, satuan dasar. Penyesuaian yang mengurangi bernilai minus. */
export function barangDokumen(d: Obj, jalur: string): { itemNo: string; gudang: string; n: number }[] {
    return (Array.isArray(d.detailItem) ? d.detailItem as Obj[] : []).flatMap((L) => {
        const no = String((L.item as Obj | null)?.no ?? ""), gudang = String((L.warehouse as Obj | null)?.name ?? (d.warehouse as Obj | null)?.name ?? ""), q = Number(L.quantity) * (Number(L.unitRatio) || 1);
        return no && Number.isFinite(q) ? [{ itemNo: no, gudang, n: bulat(jalur === "item-adjustment" && L.itemAdjustmentType === "ADJUSTMENT_OUT" ? -q : q) }] : [];
    });
}
/** Yang keluar dari gudang menurut dokumen itu; penyesuaian yang menambah stok bukan bukti barang keluar. */
export const keluarDokumen = (d: Obj, jalur: string) => barangDokumen(d, jalur).map((b) => (jalur === "item-adjustment" ? { ...b, n: -b.n } : b));
/** Dokumen untuk barang yang tidak tertulis di LPB, jadi tidak pernah masuk stok Accurate. */
export const TANPA_DOKUMEN = "Tidak masuk stok Accurate";
/** Catatan yang ditutup oleh `n` barang keluar: semuanya bila jumlahnya tepat sama, atau satu catatan yang jumlahnya tepat sama. Selain itu orang yang menentukan. */
export function pilihKeluar<T extends { jumlah: number }>(catatan: readonly T[], n: number): T[] {
    if (n <= 0 || !catatan.length) return [];
    return total(catatan, (c) => c.jumlah) === n ? [...catatan] : catatan.filter((c) => c.jumlah === n).slice(0, 1);
}

// ---- tanggal kedaluwarsa
export type Lot = { id: number; sisa: number; kedaluwarsa: string | null; masuk: string };
/** Yang keluar lebih dulu (Q158): tanpa tanggal menurut hari masuknya, lalu yang tanggalnya paling dekat. Yang bertanggal diperkirakan tersisa lebih lama supaya peringatannya tidak hilang. */
export const urutKeluar = <T extends Omit<Lot, "sisa">>(lot: readonly T[]): T[] => [...lot].sort((a, b) => (a.kedaluwarsa ?? "").localeCompare(b.kedaluwarsa ?? "") || a.masuk.localeCompare(b.masuk) || a.id - b.id);
/** Sisa tiap tanggal mengikuti stok yang layak jual. Hanya turun: stok yang bertambah berarti barang baru yang belum dicatat tanggalnya, bukan barang lama yang kembali. */
export function susut(lot: readonly Lot[], stok: number): { id: number; sisa: number }[] {
    let lebih = bulat(total(lot, (l) => l.sisa) - Math.max(0, stok));
    const ubah: { id: number; sisa: number }[] = [];
    for (const l of urutKeluar(lot)) {
        if (lebih <= 0) break;
        const ambil = Math.min(l.sisa, lebih);
        if (ambil > 0) ubah.push({ id: l.id, sisa: bulat(l.sisa - ambil) });
        lebih = bulat(lebih - ambil);
    }
    return ubah;
}
export type KeadaanTanggal = "lewat" | "dekat" | "aman";
export const keadaanTanggal = (kedaluwarsa: string | null, hariIni: string, ingat: number): KeadaanTanggal | null =>
    (!kedaluwarsa ? null : kedaluwarsa < hariIni ? "lewat" : selisihHari(hariIni, kedaluwarsa) <= ingat ? "dekat" : "aman");
/** Yang diperkirakan belum terjual saat tanggalnya tiba, bila keluarnya berurutan dan penjualannya seperti 90 hari terakhir. Kunci = id. */
export function tidakHabis(lot: readonly Lot[], perHari: number, hariIni: string): Map<number, number> {
    const hasil = new Map<number, number>();
    let hari = 0;
    for (const l of urutKeluar(lot)) {
        const waktu = l.kedaluwarsa ? Math.max(0, selisihHari(hariIni, l.kedaluwarsa) - hari) : Infinity, laku = perHari > 0 ? Math.min(l.sisa, perHari * waktu) : 0;
        if (perHari > 0) hari += laku / perHari;
        if (l.kedaluwarsa && bulat(l.sisa - laku) >= 1) hasil.set(l.id, Math.floor(l.sisa - laku));
    }
    return hasil;
}

export type Aturan = { divisi: string; kategori: string; wajibTanggal: boolean; wajibBatch: boolean; ingatHari: number; tumpukHari: number };
const BAWAAN = { wajibTanggal: false, wajibBatch: false, ingatHari: HARI.ingat, tumpukHari: HARI.tumpuk };
/** Kategori menang atas divisi (Q157). */
export const aturanBarang = (semua: readonly Aturan[], divisi: string, kategori: string): Omit<Aturan, "divisi" | "kategori"> =>
    semua.find((a) => a.divisi === divisi && a.kategori !== "" && a.kategori === kategori) ?? semua.find((a) => a.divisi === divisi && a.kategori === "") ?? BAWAAN;
export function uraiAturan(v: unknown): { isi: Aturan } | { error: string } {
    const x = (v ?? {}) as Obj, isi = { divisi: teks(x.divisi, 80).toUpperCase(), kategori: teks(x.kategori, 80).toUpperCase(), wajibTanggal: x.wajibTanggal === true, wajibBatch: x.wajibBatch === true, ingatHari: Number(x.ingatHari), tumpukHari: Number(x.tumpukHari) };
    if (!isi.divisi) return { error: "Pilih divisinya." };
    if (!Number.isInteger(isi.ingatHari) || isi.ingatHari < 1 || isi.ingatHari > 730) return { error: "Hari peringatan kedaluwarsa harus 1 sampai 730." };
    if (!Number.isInteger(isi.tumpukHari) || isi.tumpukHari < 7 || isi.tumpukHari > 1500) return { error: "Batas hari menumpuk harus 7 sampai 1500." };
    return { isi };
}

// ---- barang datang
export type BarisDatang = { itemNo: string; sementaraId: number | null; baik: number; masalah: number; sebab: SebabMasalah | null; kedaluwarsa: string | null; batch: string; rakId: string | null };
export type IsianDatang = { id: string; gudang: string; divisi: string; tanggal: string; suratJalan: string; catatan: string; barang: BarisDatang[] };
/** `aturan` = kewajiban tanggal dan batch tiap barang; `nama` = nama barang untuk pesan. */
export function uraiDatang(v: unknown, hariIni: string): { isi: IsianDatang } | { error: string } {
    const x = (v ?? {}) as Obj, baris = Array.isArray(x.barang) ? x.barang as Obj[] : [];
    const isi: IsianDatang = { id: id(x.id), gudang: teks(x.gudang, 60), divisi: teks(x.divisi, 80).toUpperCase(), tanggal: tanggal(x.tanggal), suratJalan: teks(x.suratJalan, 80), catatan: teks(x.catatan), barang: [] };
    if (!isi.id || !isi.gudang) return { error: "Isian tidak terbaca. Muat ulang layar." };
    if (!isi.divisi) return { error: "Pilih divisinya." };
    if (!isi.tanggal || isi.tanggal > hariIni || selisihHari(isi.tanggal, hariIni) > 30) return { error: "Tanggal datang harus dalam 30 hari terakhir." };
    if (!baris.length) return { error: "Tambahkan sedikitnya satu barang." };
    if (baris.length > MAKS.baris) return { error: `Paling banyak ${MAKS.baris} baris sekali simpan.` };
    for (const [i, b] of baris.entries()) {
        const baik = jumlah(b?.baik), masalah = jumlah(b?.masalah), sementaraId = Number(b?.sementaraId) || null, itemNo = teks(b?.itemNo, 60), sebab = teks(b?.sebab) as SebabMasalah, ke = `Baris ${i + 1}`;
        if (!itemNo === !sementaraId) return { error: `${ke}: pilih barangnya.` };
        if (baik === null || masalah === null || baik + masalah <= 0) return { error: `${ke}: isi jumlahnya.` };
        if (masalah > 0 && (!Object.hasOwn(SEBAB_MASALAH, sebab) || sebab === "lain")) return { error: `${ke}: pilih masalah barangnya.` };
        if (teks(b.kedaluwarsa) && !tanggal(b.kedaluwarsa)) return { error: `${ke}: tanggal kedaluwarsa tidak terbaca.` };
        isi.barang.push({ itemNo, sementaraId, baik, masalah, sebab: masalah > 0 ? sebab : null, kedaluwarsa: tanggal(b.kedaluwarsa) || null, batch: teks(b.batch, 60).toUpperCase(), rakId: id(b.rakId) || null });
    }
    return { isi };
}
export type BandingLpb = { itemNo: string; nama: string; datang: number; lpb: number };
/** Semua barang di kedua sisi, yang berbeda lebih dulu. Barang yang belum punya kode Accurate selalu berbeda. */
export function bandingLpb(datang: readonly { itemNo: string | null; nama: string; baik: number; masalah: number }[], lpb: readonly { itemNo: string; nama: string; jumlah: number }[]): BandingLpb[] {
    const m = new Map<string, BandingLpb>(), ke = (kunci: string, nama: string) => m.get(kunci) ?? m.set(kunci, { itemNo: kunci, nama, datang: 0, lpb: 0 }).get(kunci)!;
    for (const b of lpb) { const x = ke(b.itemNo, b.nama); x.lpb = bulat(x.lpb + b.jumlah); }
    for (const b of datang) { const x = ke(b.itemNo ?? `Belum berkode: ${b.nama}`, b.nama); x.datang = bulat(x.datang + b.baik + b.masalah); }
    return [...m.values()].sort((a, b) => Number(b.datang !== b.lpb) - Number(a.datang !== a.lpb) || a.nama.localeCompare(b.nama));
}
export const lpbCocok = (b: readonly BandingLpb[]) => b.every((x) => x.datang === x.lpb);
/** LPB yang seluruh barang dan jumlahnya sama. Lebih dari satu = orang yang memilih, bukan ditebak. */
export function pilihLpb<T extends { barang: readonly { itemNo: string; nama: string; jumlah: number }[] }>(datang: Parameters<typeof bandingLpb>[0], kandidat: readonly T[]): T | null {
    const sama = kandidat.filter((k) => lpbCocok(bandingLpb(datang, k.barang)));
    return sama.length === 1 ? sama[0] : null;
}

// ---- hitung stok
export type Hitungan = { olehId: string; jumlah: number; disiapkan: number; /** Stok seharusnya saat hitungan disimpan. */ stok: number; /** Perubahan stok sejak hitungan ini dimulai. */ bergerak: number };
/** Barang yang sudah difaktur tetapi masih di gudang bukan lagi stok. */
export const selisihHitung = (h: Pick<Hitungan, "jumlah" | "disiapkan" | "stok">) => bulat(h.jumlah - h.disiapkan - h.stok);
/**
 * Nasib satu barang sesudah hitungan terakhirnya. Stok yang bergerak selama dihitung tidak menyalahkan penghitung: hasil di antara stok awal dan akhir dianggap cocok (Q172).
 * Selisih baru dipercaya bila orang lain mendapat selisih yang sama, atau sesudah tiga hitungan.
 */
export function nilaiHitung(h: readonly Hitungan[]): { status: "cocok" | "ulang" | "beda"; selisih: number } {
    const akhir = h[h.length - 1], lalu = h[h.length - 2], selisih = selisihHitung(akhir), dulu = bulat(selisih + akhir.bergerak);
    if (selisih === 0 || dulu === 0 || (akhir.bergerak !== 0 && Math.sign(selisih) !== Math.sign(dulu))) return { status: "cocok", selisih: 0 };
    return { status: (lalu && lalu.olehId !== akhir.olehId && selisihHitung(lalu) === selisih) || h.length >= 3 ? "beda" : "ulang", selisih };
}
export type IsianHitung = { id: string; hitungId: string; itemNo: string; disiapkan: number; rincian: RincianHitung[] };
export function uraiHitung(v: unknown): { isi: IsianHitung; jumlah: number } | { error: string } {
    const x = (v ?? {}) as Obj, baris = Array.isArray(x.rincian) ? x.rincian as Obj[] : [], disiapkan = jumlah(x.disiapkan ?? 0), rincian: RincianHitung[] = [];
    const isi = { id: id(x.id), hitungId: id(x.hitungId), itemNo: teks(x.itemNo, 60) };
    if (!isi.id || !isi.hitungId || !isi.itemNo) return { error: "Isian tidak terbaca. Muat ulang layar." };
    if (!baris.length || baris.length > MAKS.baris) return { error: "Isi jumlah yang dihitung. Tulis 0 bila barangnya tidak ada." };
    for (const b of baris) {
        const n = jumlah(b?.jumlah);
        if (n === null) return { error: "Isi jumlah yang dihitung. Tulis 0 bila barangnya tidak ada." };
        if (teks(b.kedaluwarsa) && !tanggal(b.kedaluwarsa)) return { error: "Tanggal kedaluwarsa tidak terbaca." };
        rincian.push({ rakId: id(b.rakId) || null, kedaluwarsa: tanggal(b.kedaluwarsa) || null, batch: teks(b.batch, 60).toUpperCase(), jumlah: n });
    }
    const semua = total(rincian, (r) => r.jumlah);
    if (disiapkan === null || disiapkan > semua) return { error: "Barang yang sudah difaktur tidak boleh lebih banyak dari yang dihitung." };
    return { isi: { ...isi, disiapkan, rincian }, jumlah: semua };
}

export type BahanPrioritas = { stok: number; nilai: number; /** Banyaknya hari barang ini terjual dalam 90 hari. */ hariLaku: number; terakhirHitung: string | null; selisihTerakhir: boolean; dekat: boolean };
/** Alasan barang ini sebaiknya dihitung (Q171, Q173), yang terpenting lebih dulu. Jadwalnya tetap ditentukan Kepala Gudang. */
export function prioritasHitung(b: BahanPrioritas, hariIni: string): { skor: number; alasan: string[] } {
    const lama = b.terakhirHitung ? selisihHari(b.terakhirHitung, hariIni) : null, a: [number, string][] = [];
    if (b.stok < 0) a.push([100, "Stok di Accurate minus"]);
    if (b.selisihTerakhir) a.push([60, "Hitungan terakhir berselisih"]);
    if (b.nilai >= 50_000_000) a.push([30, "Nilai stoknya besar"]);
    if (b.hariLaku >= 45) a.push([25, "Keluar hampir setiap hari"]);
    if (b.dekat) a.push([20, "Ada yang dekat tanggal kedaluwarsa"]);
    if (lama === null) a.push([10, "Belum pernah dihitung di aplikasi"]);
    else if (lama > HARI.hitungUlang) a.push([20, `Terakhir dihitung ${lama} hari lalu`]);
    const skor = a.reduce((n, [s]) => n + s, 0) - (lama !== null && lama < 14 && !b.selisihTerakhir && b.stok >= 0 ? 80 : 0);
    return { skor, alasan: a.map(([, t]) => t) };
}

// ---- persediaan yang perlu dilihat
export const PERSEDIAAN = {
    minus: { label: "Stok minus", tone: "neg" }, lewat: { label: "Lewat tanggal kedaluwarsa", tone: "neg" }, dekat: { label: "Dekat tanggal kedaluwarsa", tone: "warn" }, tak_habis: { label: "Tidak akan habis sebelum tanggalnya", tone: "warn" },
    diam: { label: "Tidak terjual 90 hari", tone: "warn" }, menumpuk: { label: "Stok menumpuk", tone: "info" },
} as const satisfies Record<string, Status>;
export type Persediaan = keyof typeof PERSEDIAAN;
export const URUT_PERSEDIAAN = Object.keys(PERSEDIAAN) as Persediaan[];
export type BahanPersediaan = { stok: number; /** Terjual 90 hari, satuan dasar. */ laku: number; /** Datang dalam 30 hari: belum adil disebut tidak laku. */ baru: boolean; lot: readonly Lot[] };
export function nilaiPersediaan(b: BahanPersediaan, a: Pick<Aturan, "ingatHari" | "tumpukHari">, hariIni: string): { masalah: Persediaan[]; cukupHari: number | null; tanggal: string | null; jumlahTanggal: number; takHabis: number } {
    const perHari = Math.max(0, b.laku) / HARI.laku, lot = b.lot.filter((l) => l.sisa > 0), cukupHari = perHari > 0 && b.stok > 0 ? Math.round(b.stok / perHari) : null, masalah: Persediaan[] = [];
    const di = (k: KeadaanTanggal) => lot.filter((l) => keadaanTanggal(l.kedaluwarsa, hariIni, a.ingatHari) === k), lewat = di("lewat"), dekat = di("dekat");
    const sisa = perHari > 0 ? tidakHabis(lot.filter((l) => !lewat.includes(l)), perHari, hariIni) : new Map<number, number>(), takHabis = [...sisa.values()].reduce((n, x) => n + x, 0);
    if (b.stok < 0) masalah.push("minus");
    if (lewat.length) masalah.push("lewat");
    if (dekat.length) masalah.push("dekat");
    if (takHabis > 0) masalah.push("tak_habis");
    if (b.stok > 0 && b.laku <= 0 && !b.baru) masalah.push("diam");
    if (cukupHari !== null && cukupHari > a.tumpukHari) masalah.push("menumpuk");
    const pokok = lewat.length ? lewat : dekat;
    return { masalah, cukupHari, tanggal: pokok.map((l) => l.kedaluwarsa!).sort()[0] ?? null, jumlahTanggal: total(pokok, (l) => l.sisa), takHabis };
}

// ---- pindah gudang
export type KeadaanPindah = "jalan" | "sampai" | "beda" | "selesai";
export const KEADAAN_PINDAH: Record<KeadaanPindah, Status> = {
    jalan: { label: "Belum diterima", tone: "warn" }, sampai: { label: "Sudah sampai, belum diterima di Accurate", tone: "info" }, beda: { label: "Jumlah yang sampai berbeda", tone: "neg" }, selesai: { label: "Diterima", tone: "pos" },
};
/** Accurate yang menutupnya; hitungan fisik hanya menjelaskan keadaan sebelum itu. */
export const keadaanPindah = (status: string, cocok: boolean | null): KeadaanPindah => (status === "FULL_RECEIVED" ? "selesai" : cocok === null ? "jalan" : cocok ? "sampai" : "beda");
/** Kiriman yang sudah lama di jalan perlu ditanyakan (Q170). Accurate mengeluarkan stoknya dari gudang asal sejak dikirim. */
export const lamaDiJalan = (tanggalKirim: string, hariIni: string) => Math.max(0, selisihHari(tanggalKirim, hariIni));
export const terimaCocok = (kirim: readonly BarisPindah[], terima: readonly BarisTerima[]) => {
    const per = (x: readonly { itemNo: string; jumlah: number }[]) => x.reduce((m, b) => m.set(b.itemNo, bulat((m.get(b.itemNo) ?? 0) + b.jumlah)), new Map<string, number>()), a = per(kirim), b = per(terima);
    return a.size === b.size && [...a].every(([k, n]) => b.get(k) === n);
};
