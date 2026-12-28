/*
 * Tujuan: Aturan analisis Sales (P1.4; owner Q70–Q76, Q1011, Q1163–Q1169): perkiraan akhir bulan, penyebab perubahan omzet, simulasi strategi, hasil promo, tinjauan frekuensi
 *   sesudah satu putaran, dan status tindakan dari temuan. Alat bantu SPV/SM; bukan penilaian orang dan tidak dipakai hitungan insentif.
 * Caller: lib/analisis-sales-db, lib/tindakan-sales-db, app/(dashboard)/form-kontrol/{tabs/TabAnalisis,tabs/TabKinerja,Tindakan}.tsx. Dependensi: ./kpi-sales (tipe).
 * Main Functions: proyeksi, kalimatPerubahan, simulasi, nilaiPromo, nilaiFrekuensi, ukuranTemuan, bandingUkuran, periksaTindakan. Side Effects: tidak ada (murni).
 */
import { kunjunganJualan, rasioKunjungan, type Bukti } from "./kpi-sales";

const rp = (n: number) => `Rp ${new Intl.NumberFormat("id-ID").format(Math.round(n))}`;
const bulat1 = (n: number) => Math.round(n * 10) / 10;

// ── Perkiraan akhir bulan (Q74) ──────────────────────────────────────────────
export type Hari = { lewat: number; total: number };
/**
 * Selisih perkiraan dari angka akhir bulan pada 80% kejadian, menurut bagian hari kerja yang sudah lewat. Diukur 23 Des 2026 dari faktur Juli–November 2026
 * (±600 bulan-Sales, 91 bulan-principal): rata-rata per hari kerja sama tepatnya dengan pola bulan lalu, jadi yang dipakai yang paling mudah dijelaskan.
 */
const KISARAN = { sales: [[0.8, 0.18], [0.65, 0.28], [0.4, 0.43]], tim: [[0.8, 0.15], [0.65, 0.2], [0.4, 0.29]] } as const;
export type Proyeksi = {
    /** null = hari kerja yang lewat belum cukup untuk memperkirakan. */
    nilai: number | null; rendah: number | null; tinggi: number | null; persenTarget: number | null;
    sisaHari: number; perHari: number; /** Rata-rata per hari kerja tersisa supaya target tercapai; null = tanpa target atau bulan sudah habis. */ perluPerHari: number | null };
export function proyeksi(nyata: number, target: number | null, hari: Hari, jenis: keyof typeof KISARAN, akhir = hari.lewat > 0 ? (nyata / hari.lewat) * hari.total : 0, kini = nyata): Proyeksi | null {
    if (hari.lewat <= 0 || hari.total <= 0) return null;
    const sisaHari = Math.max(0, hari.total - hari.lewat), k = KISARAN[jenis].find(([b]) => hari.lewat / hari.total >= b)?.[1] ?? null, e = sisaHari === 0 ? 0 : k;
    const minimal = (n: number) => (e === null ? null : Math.round(Math.max(kini, n)));
    return { nilai: minimal(akhir), rendah: minimal(akhir * (1 - (e ?? 0))), tinggi: minimal(akhir * (1 + (e ?? 0))),
        persenTarget: e === null || !target ? null : bulat1((Math.max(kini, akhir) / target) * 100), sisaHari, perHari: nyata / hari.lewat, perluPerHari: target && sisaHari > 0 ? Math.max(0, target - kini) / sisaHari : null };
}

// ── Penyebab omzet berubah (Q73) ─────────────────────────────────────────────
export type SebabOmzet = "toko_baru" | "toko_berhenti" | "pindah_masuk" | "pindah_keluar" | "barang_baru" | "barang_berhenti" | "jumlah" | "harga";
export const LABEL_SEBAB: Record<SebabOmzet, string> = {
    toko_baru: "Toko yang bulan lalu tidak beli", toko_berhenti: "Toko belum beli lagi", pindah_masuk: "Toko masuk dari Sales lain", pindah_keluar: "Toko pindah ke Sales lain",
    barang_baru: "Barang yang bulan lalu tidak dibeli", barang_berhenti: "Barang tidak dibeli lagi", jumlah: "Jumlah beli per barang", harga: "Harga dan diskon" };
export type PerubahanOmzet = { kini: number; lalu: number; sampai: string; /** Hari kerja yang sama di bulan lalu; null = beberapa principal dengan kalender berbeda. */ pembanding: string | null; hariKe: number;
    sebab: { jenis: SebabOmzet; nilai: number }[]; toko: { kode: string; nama: string; kini: number; lalu: number }[]; barang: { kode: string; nama: string; kini: number; lalu: number; harga: number; /** Perubahan harga bersih per satuan (persen); null = tidak dibeli di kedua bulan. */ persenHarga: number | null }[] };
/** Satu kalimat: arah perubahan dan sebab terbesar yang searah. */
export function kalimatPerubahan(p: Pick<PerubahanOmzet, "kini" | "lalu" | "sebab">): string {
    const beda = p.kini - p.lalu, utama = p.sebab.filter((s) => Math.sign(s.nilai) === Math.sign(beda) && s.nilai !== 0).sort((a, z) => Math.abs(z.nilai) - Math.abs(a.nilai))[0];
    if (p.lalu <= 0) return p.kini > 0 ? "Bulan lalu belum ada omzet di hari kerja yang sama." : "Belum ada omzet di kedua bulan.";
    if (Math.abs(beda) < 1 || !utama) return "Omzet sama dengan bulan lalu di hari kerja yang sama.";
    return `Omzet ${beda > 0 ? "naik" : "turun"} ${rp(Math.abs(beda))} (${bulat1((Math.abs(beda) / p.lalu) * 100).toLocaleString("id-ID")}%). Penyebab terbesar: ${LABEL_SEBAB[utama.jenis].toLowerCase()}, ${rp(Math.abs(utama.nilai))}.`;
}

// ── Simulasi strategi (Q76) ──────────────────────────────────────────────────
export type Ungkit = { /** Persen toko aktif. */ ao: number; /** Persen transaksi per toko. */ beli: number; /** Persen nilai per transaksi. */ nilai: number };
export const UNGKIT_MIN = -50, UNGKIT_MAKS = 100;
/** Value = toko aktif × transaksi per toko × nilai per transaksi. Perubahan hanya mengenai sisa hari bulan ini; `sebulan` = bila berlaku sejak awal bulan. */
export function simulasi(d: { nyata: number; akhir: number }, u: Ungkit): { bulanIni: number; sebulan: number; tambahan: number } {
    const faktor = (1 + u.ao / 100) * (1 + u.beli / 100) * (1 + u.nilai / 100), sisa = Math.max(0, d.akhir - d.nyata);
    return { bulanIni: Math.round(d.nyata + sisa * faktor), sebulan: Math.round(d.akhir * faktor), tambahan: Math.round(sisa * (faktor - 1)) };
}

// ── Hasil program promo (Q75) ────────────────────────────────────────────────
export type HasilPromo = "naik" | "sama" | "turun" | "belum";
export const LABEL_PROMO: Record<HasilPromo, string> = { naik: "Naik di atas barang lain", sama: "Sama dengan barang lain", turun: "Di bawah barang lain", belum: "Belum dapat dinilai" };
export type AngkaPromo = { kini: number; lalu: number; toko: number; tokoLalu: number };
const AMBANG_PROMO = 10, MIN_TOKO = 5;
/** Barang promo dibanding barang lain principal yang sama di hari kerja yang sama bulan lalu: musim dan jumlah hari sudah keluar dari hitungan. Petunjuk, bukan bukti sebab akibat. */
export function nilaiPromo(promo: AngkaPromo, lain: AngkaPromo): { hasil: HasilPromo; persen: number | null; persenLain: number | null; efek: number | null; sebab: string } {
    const persen = promo.lalu > 0 ? bulat1((promo.kini / promo.lalu - 1) * 100) : null, persenLain = lain.lalu > 0 ? bulat1((lain.kini / lain.lalu - 1) * 100) : null;
    const belum = (sebab: string) => ({ hasil: "belum" as const, persen, persenLain, efek: null, sebab });
    if (promo.tokoLalu < MIN_TOKO || persen === null) return belum("Bulan lalu barang ini hampir tidak terjual, jadi tidak ada pembanding.");
    if (lain.tokoLalu < MIN_TOKO || persenLain === null || lain.kini <= 0) return belum("Tidak ada barang lain yang cukup terjual sebagai pembanding.");
    const efek = bulat1((promo.kini / promo.lalu / (lain.kini / lain.lalu) - 1) * 100);
    return { hasil: efek >= AMBANG_PROMO ? "naik" : efek <= -AMBANG_PROMO ? "turun" : "sama", persen, persenLain, efek, sebab: "" };
}

// ── Tinjauan frekuensi sesudah satu putaran (Q1169) ──────────────────────────
/** Satu putaran JKS: empat minggu. */
export const PUTARAN_HARI = 28;
export type AngkaFrekuensi = { kunjungan: number; beli: number; nilai: number };
export function nilaiFrekuensi(naikkan: boolean, sebelum: AngkaFrekuensi, sesudah: AngkaFrekuensi): { saran: "pertahankan" | "kembalikan" | "pantau"; kalimat: string } {
    const r = sebelum.nilai > 0 ? sesudah.nilai / sebelum.nilai : sesudah.nilai > 0 ? Infinity : 1;
    if (naikkan) {
        if (r >= 1.1) return { saran: "pertahankan", kalimat: "Pembelian naik sesudah kunjungan ditambah." };
        return sesudah.kunjungan <= sebelum.kunjungan ? { saran: "pantau", kalimat: "Kunjungan belum benar-benar bertambah, jadi hasilnya belum bisa dinilai." } : { saran: "kembalikan", kalimat: "Kunjungan bertambah tetapi pembelian tidak naik." };
    }
    if (r >= 0.9) return { saran: "pertahankan", kalimat: "Pembelian bertahan walaupun kunjungan dikurangi." };
    return r <= 0.7 ? { saran: "kembalikan", kalimat: "Pembelian turun 30% atau lebih sesudah kunjungan dikurangi." } : { saran: "pantau", kalimat: "Pembelian turun sedikit. Pantau satu putaran lagi." };
}

// ── Ukuran temuan: dibekukan saat tindakan dibuat, dibaca lagi saat ditinjau ─
export type Ukuran = { nilai: number; satuan: "%" | "toko" | "kali" | "faktur"; /** Arah yang berarti membaik. */ baik: "naik" | "turun"; /** Mulai dari nol tiap awal bulan. */ bulanan: boolean };
export function ukuranTemuan(b: Bukti, kode: string): Ukuran | null {
    const r = rasioKunjungan(b.kunjungan), p = (a: number, z: number) => (z > 0 ? bulat1((a / z) * 100) : null);
    const u = (nilai: number | null, satuan: Ukuran["satuan"], baik: Ukuran["baik"], bulanan: boolean): Ukuran | null => (nilai === null ? null : { nilai, satuan, baik, bulanan });
    switch (kode) {
        case "data": return u(b.fakturTanpaRincian, "faktur", "turun", true);
        case "konsentrasi": return u(b.konsentrasi === null ? null : bulat1(b.konsentrasi * 100), "%", "turun", true);
        case "jks": return u(b.tokoJksBelumBeli, "toko", "turun", true);
        case "repeat": return u(b.tokoRepeat, "toko", "turun", false);
        case "turun": return u(b.tokoTurun, "toko", "turun", false);
        case "kredit": return u(b.tokoLewatTempo, "toko", "turun", false);
        case "cakupan": return u(r.cakupan, "%", "naik", true);
        case "konversi": return u(kunjunganJualan(b.kunjungan) > 0 ? r.konversi : null, "%", "naik", true);
        case "alasan": return u(b.alasanTeratas?.jumlah ?? 0, "kali", "turun", true);
        case "retur": return u(b.retur === null || !b.nilaiFaktur ? null : p(b.retur, b.nilaiFaktur), "%", "turun", true);
        case "tim": return u(b.rataTim ? p(b.value, b.rataTim) : null, "%", "naik", true);
        default: return null;
    }
}
/** Ukuran pada satu tanggal; `periode` = YYYY-MM supaya angka bulan berbeda tidak dibandingkan begitu saja. */
export type Potret = { periode: string; laju: { value: number | null; ao: number | null; ec: number | null }; ukuran: Ukuran | null };
export type Banding = "membaik" | "memburuk" | "tetap" | "belum_sebanding";
export const LABEL_BANDING: Record<Banding, string> = { membaik: "Membaik", memburuk: "Memburuk", tetap: "Belum berubah", belum_sebanding: "Belum sebanding" };
export function bandingUkuran(awal: Potret | null, kini: Potret | null): Banding {
    const a = awal?.ukuran, k = kini?.ukuran;
    if (!a || !k || (a.bulanan && awal!.periode !== kini!.periode)) return "belum_sebanding";
    return a.nilai === k.nilai ? "tetap" : (k.nilai > a.nilai) === (a.baik === "naik") ? "membaik" : "memburuk";
}
export const teksUkuran = (u: Ukuran | null | undefined) => (!u ? "tidak ada angka" : u.satuan === "%" ? `${u.nilai.toLocaleString("id-ID")}%` : `${u.nilai.toLocaleString("id-ID")} ${u.satuan}`);

// ── Tindakan dari temuan (Q70, Q71, Q1011) ───────────────────────────────────
export type StatusTindakan = "terbuka" | "dikerjakan" | "selesai" | "dibatalkan";
export type JenisTindakan = "tugas" | "pendampingan";
export type AksiTindakan = "lapor" | "berhasil" | "belum_berhasil" | "lanjutkan" | "batalkan";
export const LABEL_TINDAKAN: Record<StatusTindakan, string> = { terbuka: "Berjalan", dikerjakan: "Menunggu tinjauan", selesai: "Selesai", dibatalkan: "Dibatalkan" };
const DARI: Record<AksiTindakan, readonly StatusTindakan[]> = { lapor: ["terbuka"], berhasil: ["dikerjakan"], belum_berhasil: ["dikerjakan"], lanjutkan: ["dikerjakan"], batalkan: ["terbuka", "dikerjakan"] };
export const AKSI_TINDAKAN = Object.keys(DARI) as AksiTindakan[];
export const TEKS_MIN = 5, TEKS_MAKS = 500, TENGGAT_MAKS = 92;
/** `atasan` = SPV/SM/Admin yang cakupannya memuat Sales itu. null = boleh. */
export function periksaTindakan(t: { status: StatusTindakan; picId: string; dibuatOleh: string }, aksi: AksiTindakan, a: { id: string; atasan: boolean }): { status: number; kode: string; error: string } | null {
    if (aksi === "lapor" ? !(t.picId === a.id || (a.atasan && t.dibuatOleh === a.id)) : !a.atasan) return { status: 403, kode: "FORBIDDEN", error: aksi === "lapor" ? "Hasil diisi oleh penanggung jawabnya." : "Hanya SPV, SM, atau Admin tim ini yang dapat meninjau." };
    return DARI[aksi].includes(t.status) ? null : { status: 409, kode: "STATUS_BERUBAH", error: `Tindakan ini sudah berstatus ${LABEL_TINDAKAN[t.status].toLowerCase()}. Muat ulang daftar.` };
}
