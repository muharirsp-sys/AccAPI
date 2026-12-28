/*
 * Tujuan: Aturan MURNI alur toko NKA (owner Q1154, Q1153, Q1162): jenis dan status urusan kantor pusat, hubungan kode Accurate yang harus disahkan orang lain, isian titik dan urusan,
 *   pantauan listing sampai dibeli lagi, dan hal yang perlu ditindaklanjuti Supervisor. Outlet dinilai dari pemeriksaannya, bukan dari omzet.
 * Caller: ./db.ts, app/api/nka, app/(dashboard)/nka, lib/rbac.ts, db/schema.ts (tipe). Uji: ./aturan.test.ts. Dependensi: lib/form-kontrol/saran-stok (tambahHari, selisihHari).
 * Main Functions: uraiAkun, uraiTitik, uraiUrusan, periksaUrusan, periksaHubungan, pantauListing, perluDitindak, urutPerlu. Side Effects: tidak ada.
 */
import { selisihHari, tambahHari } from "../form-kontrol/saran-stok";

export const IZIN_NKA = { lihat: "nka.lihat", kelola: "nka.kelola", sahkan: "nka.sahkan", cek: "nka.cek" } as const;
export const IZIN_NKA_SEMUA: readonly string[] = Object.values(IZIN_NKA);
type Tone = "pos" | "warn" | "neg" | "info" | "neu";

export const JENIS_TITIK = { gudang: "Gudang pusat", outlet: "Outlet" } as const;
export type JenisTitik = keyof typeof JENIS_TITIK;
export type StatusHubungan = "menunggu" | "sah" | "ditolak" | "dilepas";
export const JENIS_URUSAN = { negosiasi: "Negosiasi", listing: "Listing barang", kontrak: "Kontrak", persetujuan: "Persetujuan" } as const;
export type JenisUrusan = keyof typeof JENIS_URUSAN;
export const JENIS_URUSAN_SAH = Object.keys(JENIS_URUSAN) as JenisUrusan[];
export type StatusUrusan = "dikerjakan" | "menunggu" | "disetujui" | "ditolak" | "batal";
export const STATUS_URUSAN: Record<StatusUrusan, { label: string; tone: Tone }> = {
    dikerjakan: { label: "Dikerjakan", tone: "info" }, menunggu: { label: "Menunggu jawaban toko", tone: "warn" }, disetujui: { label: "Disetujui", tone: "pos" }, ditolak: { label: "Ditolak toko", tone: "neg" }, batal: { label: "Dibatalkan", tone: "neu" },
};
export const urusanBerjalan = (s: StatusUrusan) => s === "dikerjakan" || s === "menunggu";

/** Anggapan yang bisa diubah owner: jarak cek outlet, gudang tanpa faktur, pengingat kontrak, dan batas pantauan listing (Q1162). */
export const HARI = { cek: 30, tanpaFaktur: 30, kontrak: 30, pantau: 90 } as const;
export const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, FOTO = /^\/api\/uploads\/form-kontrol\/[\w-]+\.jpg$/;
export const NAMA_MAKS = 120, JUDUL_MAKS = 160, TEKS_MAKS = 500, ALASAN_MIN = 5, TITIK_MAKS = 200, HUBUNGAN_MAKS = 1000, BARANG_MAKS = 100;

type Obj = Record<string, unknown>;
type Tolak = { status: number; error: string };
export const teks = (v: unknown, maks = TEKS_MAKS) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, maks) : "");
export const tanggal = (v: unknown) => { const t = teks(v); return /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(t)) && new Date(t).toISOString().startsWith(t) ? t : ""; };
const id = (v: unknown) => { const t = teks(v).toLowerCase(); return ID.test(t) ? t : ""; };
const MUAT = "Isian tidak terbaca. Muat ulang layar.";

// ---- jaringan, gudang, dan outlet
export type IsianAkun = { id: string; nama: string; pjId: string };
export function uraiAkun(v: unknown): { isi: IsianAkun } | { error: string } {
    const x = (v ?? {}) as Obj, isi = { id: id(x.id), nama: teks(x.nama, NAMA_MAKS).toUpperCase(), pjId: teks(x.pjId) };
    if (!isi.id) return { error: MUAT };
    if (isi.nama.length < 3) return { error: "Tulis nama jaringan tokonya, minimal 3 huruf." };
    return isi.pjId ? { isi } : { error: "Pilih penanggung jawabnya." };
}
/** Isi yang dilihat saat isian dibuka. Yang tersimpan sudah lain = diubah orang lain, jadi tidak ditimpa. Tersimpan sudah sama dengan isian = kirim ulang. */
export function bandingLama<T extends Record<string, string>>(kini: T, isi: T, semula: unknown): "sama" | "ubah" | "berubah" {
    const s = (semula ?? {}) as Obj, k = Object.keys(isi) as (keyof T & string)[];
    return k.every((x) => kini[x] === isi[x]) ? "sama" : k.every((x) => kini[x] === s[x]) ? "ubah" : "berubah";
}
export type IsianTitik = { akunId: string; jenis: JenisTitik; kodeToko: string; gudangId: string; titik: { id: string; nama: string; alamat: string }[] };
/** Satu kode Accurate hanya untuk satu titik; tanpa kode, beberapa outlet boleh didaftarkan sekaligus. */
export function uraiTitik(v: unknown): { isi: IsianTitik } | { error: string } {
    const x = (v ?? {}) as Obj, titik = Array.isArray(x.titik) ? x.titik.map((t) => ({ id: id((t as Obj)?.id), nama: teks((t as Obj)?.nama, NAMA_MAKS).toUpperCase(), alamat: teks((t as Obj)?.alamat, 300) })) : [];
    const isi = { akunId: id(x.akunId), jenis: teks(x.jenis) as JenisTitik, kodeToko: teks(x.kodeToko, 60).toUpperCase(), gudangId: id(x.gudangId), titik };
    if (!isi.akunId || titik.some((t) => !t.id) || (teks(x.gudangId) && !isi.gudangId)) return { error: MUAT };
    if (!Object.hasOwn(JENIS_TITIK, isi.jenis)) return { error: "Pilih gudang pusat atau outlet." };
    if (titik.length === 0) return { error: "Tulis sedikitnya satu nama." };
    if (titik.length > TITIK_MAKS) return { error: `Paling banyak ${TITIK_MAKS} outlet sekali simpan.` };
    if (titik.some((t) => t.nama.length < 3)) return { error: "Tiap nama minimal 3 huruf." };
    if (new Set(titik.map((t) => t.nama)).size !== titik.length || new Set(titik.map((t) => t.id)).size !== titik.length) return { error: "Ada nama yang ditulis dua kali." };
    if (isi.kodeToko && titik.length > 1) return { error: "Satu kode Accurate hanya untuk satu gudang atau outlet." };
    if (isi.jenis === "gudang" && isi.gudangId) return { error: "Gudang pemasok hanya diisi untuk outlet." };
    return { isi };
}

// ---- hubungan data: yang menghubungkan, dan yang mengganti nama titiknya, tidak mengesahkan sendiri
export type AksiHubungan = "sahkan" | "tolak" | "lepas";
export const AKSI_HUBUNGAN: readonly string[] = ["sahkan", "tolak", "lepas"] satisfies AksiHubungan[];
export function periksaHubungan(h: { status: StatusHubungan; dibuatId: string; gantiId: string | null }, aksi: AksiHubungan, alasan: string, a: { id: string; kelola: boolean; sahkan: boolean }): Tolak | null {
    if (aksi === "lepas" ? h.status !== "menunggu" && h.status !== "sah" : h.status !== "menunggu") return { status: 409, error: "Hubungan ini sudah diputuskan orang lain. Muat ulang layar." };
    if (aksi === "lepas" ? !a.kelola : !a.sahkan) return { status: 403, error: aksi === "lepas" ? "Melepas hubungan hanya untuk pengelola NKA." : "Memeriksa hubungan hanya untuk yang diberi izin mengesahkan." };
    if (aksi !== "lepas" && (h.dibuatId === a.id || h.gantiId === a.id)) return { status: 403, error: "Anda yang menghubungkannya atau mengganti namanya, jadi harus diperiksa orang lain." };
    return aksi !== "sahkan" && alasan.length < ALASAN_MIN ? { status: 400, error: `Tulis alasannya, minimal ${ALASAN_MIN} huruf.` } : null;
}

// ---- urusan kantor pusat
export type IsianUrusan = { id: string; akunId: string; jenis: JenisUrusan; principal: string; judul: string; barang: string[]; pjId: string; batas: string };
export function uraiUrusan(v: unknown, hariIni: string): { isi: IsianUrusan } | { error: string } {
    const x = (v ?? {}) as Obj, barang = Array.isArray(x.barang) ? [...new Set(x.barang.map((b) => teks(b, 60)).filter(Boolean))] : [];
    const isi = { id: id(x.id), akunId: id(x.akunId), jenis: teks(x.jenis) as JenisUrusan, principal: teks(x.principal, 80).toUpperCase(), judul: teks(x.judul, JUDUL_MAKS), barang, pjId: teks(x.pjId), batas: tanggal(x.batas) };
    if (!isi.id || !isi.akunId) return { error: MUAT };
    if (!Object.hasOwn(JENIS_URUSAN, isi.jenis)) return { error: "Pilih jenis urusannya." };
    if (isi.judul.length < 5) return { error: "Tulis urusannya, minimal 5 huruf." };
    if (isi.jenis === "listing" && !isi.principal) return { error: "Pilih principal barang yang akan di-listing." };
    if (isi.jenis === "listing" && barang.length === 0) return { error: "Pilih sedikitnya satu barang yang akan di-listing." };
    if (isi.jenis !== "listing" && barang.length > 0) return { error: "Barang hanya diisi untuk urusan listing." };
    if (barang.length > BARANG_MAKS) return { error: `Paling banyak ${BARANG_MAKS} barang dalam satu urusan.` };
    if (!isi.pjId) return { error: "Pilih penanggung jawabnya." };
    return !isi.batas ? { error: "Isi batas tanggalnya." } : isi.batas < hariIni ? { error: "Batas tanggalnya sudah lewat." } : { isi };
}
export type AksiUrusan = "catat" | "setujui" | "tolak" | "batal" | "buka";
export const AKSI_URUSAN: readonly string[] = ["catat", "setujui", "tolak", "batal", "buka"] satisfies AksiUrusan[];
export type UbahUrusan = { status: StatusUrusan; catatan: string; batas?: string; pjId?: string; dokumen?: string; putusTanggal: string | null; berlakuSampai?: string | null };
/** Hasil wajib menyebut dokumennya (Q1154: persetujuan dan kontrak dinilai dari hasilnya). Yang sudah selesai hanya berubah lewat "buka". */
export function periksaUrusan(u: { status: StatusUrusan; jenis: JenisUrusan; batas: string }, aksi: AksiUrusan, v: Obj, hariIni: string): { ubah: UbahUrusan } | { galat: Tolak } {
    const salah = (error: string, status = 400) => ({ galat: { status, error } }), jalan = urusanBerjalan(u.status), catatan = teks(v.catatan);
    if (aksi === "buka" ? jalan : !jalan) return salah("Status urusan ini sudah berubah. Muat ulang layar.", 409);
    if (aksi === "catat" || aksi === "buka") {
        const batas = tanggal(v.batas), pjId = teks(v.pjId), status = v.status === "menunggu" ? "menunggu" : "dikerjakan";
        if (catatan.length < ALASAN_MIN) return salah(aksi === "buka" ? `Tulis alasannya, minimal ${ALASAN_MIN} huruf.` : `Tulis perkembangannya, minimal ${ALASAN_MIN} huruf.`);
        if (!batas) return salah("Isi batas tanggalnya.");
        if (batas < hariIni && (aksi === "buka" || batas !== u.batas)) return salah("Batas tanggalnya sudah lewat.");
        if (!pjId) return salah("Pilih penanggung jawabnya.");
        return { ubah: { status: aksi === "buka" ? "dikerjakan" : status, catatan, batas, pjId, putusTanggal: null, ...(aksi === "buka" ? { dokumen: "", berlakuSampai: null } : {}) } };
    }
    if (aksi !== "setujui") return catatan.length < ALASAN_MIN ? salah(`Tulis alasannya, minimal ${ALASAN_MIN} huruf.`) : { ubah: { status: aksi === "tolak" ? "ditolak" : "batal", catatan, putusTanggal: hariIni } };
    const dokumen = teks(v.dokumen, 200), putus = tanggal(v.tanggal), sampai = tanggal(v.berlakuSampai);
    if (dokumen.length < 3) return salah("Tulis nomor atau nama dokumennya.");
    if (!putus) return salah("Isi tanggal disetujui.");
    if (putus > hariIni) return salah("Tanggal disetujui belum terjadi.");
    if (u.jenis === "kontrak" && !sampai) return salah("Isi tanggal berakhir kontraknya.");
    if (teks(v.berlakuSampai) && !sampai) return salah("Tanggal berakhirnya tidak terbaca.");
    if (sampai && sampai <= putus) return salah("Tanggal berakhir harus sesudah tanggal disetujui.");
    return { ubah: { status: "disetujui", catatan, dokumen, putusTanggal: putus, berlakuSampai: sampai || null } };
}

// ---- listing dipantau sampai dibeli lagi (Q1162)
export type Pantauan = { label: string; tone: Tone; pertama: string | null; lagi: string | null };
/** `beli` = tanggal faktur barang itu sesudah disetujui. Pembelian di tanggal yang sama dihitung sekali. */
export function pantauListing(disetujui: string, beli: readonly string[], hariIni: string): Pantauan {
    const [pertama, lagi] = [...new Set(beli.filter((t) => t >= disetujui && t <= hariIni))].sort();
    if (!pertama) return { label: "Belum dibeli", tone: selisihHari(disetujui, hariIni) > 30 ? "neg" : "warn", pertama: null, lagi: null };
    const jarak = lagi ? selisihHari(pertama, lagi) : null, akhir = tambahHari(pertama, HARI.pantau);
    if (jarak !== null && jarak <= HARI.pantau) return { label: `Dibeli lagi dalam ${jarak <= 30 ? 30 : jarak <= 60 ? 60 : 90} hari`, tone: "pos", pertama, lagi };
    return hariIni <= akhir ? { label: "Menunggu pembelian ulang", tone: "info", pertama, lagi: null } : { label: `Tidak dibeli lagi dalam ${HARI.pantau} hari`, tone: "neg", pertama, lagi: lagi ?? null };
}

// ---- yang perlu ditindaklanjuti
export type RingkasAkun = { outlet: number; gudang: number; /** outlet aktif yang 30 hari terakhir belum dicek */ belumCek: number; temuan: number; urusan: number; urusanLewat: number; kontrakHabis: number; hubunganMenunggu: number; /** pernah belanja, tetapi tidak ada faktur 30 hari terakhir */ tanpaFaktur: number; /** barang yang listing-nya disetujui lebih dari 30 hari lalu dan belum dibeli */ listingBelum: number };
export function perluDitindak(r: RingkasAkun): { teks: string; tone: "neg" | "warn" }[] {
    const x: [number, string, "neg" | "warn"][] = [
        [r.urusanLewat, `${r.urusanLewat} urusan lewat batas tanggal`, "neg"], [r.temuan, `${r.temuan} temuan outlet belum beres`, "neg"], [r.listingBelum, `${r.listingBelum} barang listing belum dibeli sesudah 30 hari`, "warn"], [r.kontrakHabis, `${r.kontrakHabis} kontrak habis atau hampir habis`, "warn"],
        [r.tanpaFaktur, `${r.tanpaFaktur} toko tanpa faktur ${HARI.tanpaFaktur} hari terakhir`, "warn"], [r.belumCek, `${r.belumCek} outlet belum dicek ${HARI.cek} hari terakhir`, "warn"], [r.hubunganMenunggu, `${r.hubunganMenunggu} hubungan menunggu diperiksa`, "warn"],
    ];
    return x.filter(([n]) => n > 0).map(([, t, tone]) => ({ teks: t, tone }));
}
/** Yang merah dulu, lalu yang paling banyak halnya. */
export const urutPerlu = (r: RingkasAkun) => { const p = perluDitindak(r); return p.filter((x) => x.tone === "neg").length * 10 + p.length; };
