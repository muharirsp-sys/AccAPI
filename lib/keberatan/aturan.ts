/*
 * Tujuan: Bantuan menjawab keberatan toko (owner Q61): keberatan yang umum, yang perlu ditanyakan dulu, data toko itu yang relevan, jumlah yang masuk akal ditawarkan, dan draf pesannya.
 *   Kalimat tentang produk dan promo hanya dari dua sumber: materi jualan yang sudah disahkan (materi_jualan) dan Aturan Promo yang berlaku untuk toko itu.
 * Caller: visit/[custCode]/JawabKeberatan.tsx, app/(dashboard)/materi-jualan, app/api/{materi-jualan,form-kontrol/keberatan,form-kontrol/super-ai}, ./db, lib/super-ai/jelaskan. Uji: ./aturan.test.ts.
 * Dependensi: lib/form-kontrol/saran-stok (hitungan jumlah), lib/promo-ui, lib/tampil. Main Functions: KEBERATAN, dariAlasan, susunJawaban, buatPesan, uraiMateri, periksaPutusan. Side Effects: tidak ada (murni, aman di klien dan tanpa sinyal).
 */
import { HARI_RIWAYAT, ketahanan, pilihanSaran, teksJumlah, type BarangStok, type Pilihan, type ProgramStok } from "../form-kontrol/saran-stok";
import type { PromoToko } from "../program-toko/aturan";
import { rupiah } from "../promo-ui";
import { tanggalWita } from "../tampil";

/** tulis = menyusun materi; sahkan = menerima, menolak, atau mencabut (bukan penulisnya). Sales membaca materi principalnya dari layar kunjungan tanpa izin tambahan. */
export const IZIN_MJ = { tulis: "materi_jualan.tulis", sahkan: "materi_jualan.sahkan" } as const;
export const IZIN_MJ_SEMUA = Object.values(IZIN_MJ);

/** `alasan` = kode alasan tidak order yang artinya sama (lib/form-kontrol/constants), supaya Sales tidak memilih dua kali. */
export const KEBERATAN = {
    mahal: { label: "Harganya terlalu mahal", tanya: "Tanya dibandingkan dengan harga siapa dan ukuran yang mana. Bandingkan dalam satuan yang sama.", alasan: [] },
    stok: { label: "Barangnya masih banyak", tanya: "Hitung stoknya bersama toko, lalu tanya barang yang paling lambat terjual.", alasan: ["R01"] },
    kurang_laku: { label: "Barangnya kurang laku", tanya: "Tanya barang yang mana, sejak kapan, dan lihat letaknya di rak.", alasan: ["R03", "R04"] },
    promo_lain: { label: "Promo merek lain lebih baik", tanya: "Tanya promonya apa, syaratnya, dan sampai kapan. Tulis di catatan kunjungan supaya kantor tahu.", alasan: [] },
    belum_ada_uang: { label: "Belum ada uang untuk belanja", tanya: "Tanya berapa yang sanggup dibelanjakan hari ini dan kapan toko biasa belanja.", alasan: [] },
    tunggu_habis: { label: "Menunggu barang sebelumnya habis", tanya: "Lihat sisa barangnya bersama toko, lalu hitung cukup sampai kapan.", alasan: [] },
    belum_kenal: { label: "Belum kenal atau belum percaya produknya", tanya: "Tanya apa yang ingin diketahui toko sebelum mencoba.", alasan: ["R05", "R06"] },
} as const satisfies Record<string, { label: string; tanya: string; alasan: readonly string[] }>;
export type KodeKeberatan = keyof typeof KEBERATAN;
export const KODE_KEBERATAN = Object.keys(KEBERATAN) as KodeKeberatan[];
export const keberatanSah = (v: unknown): v is KodeKeberatan => typeof v === "string" && Object.hasOwn(KEBERATAN, v);
export const dariAlasan = (kode: string | null | undefined): KodeKeberatan | null => KODE_KEBERATAN.find((k) => (KEBERATAN[k].alasan as readonly string[]).includes(kode ?? "")) ?? null;

export type Bahan = { barang: readonly BarangStok[]; /** Stok yang sudah diisi, satuan terkecil; null = belum. */ stok: Readonly<Record<string, number | null>>; /** Hari sampai kunjungan berikutnya. */ jarak: number;
    program: readonly ProgramStok[]; /** null = belum terbaca, bukan berarti tidak ada promo. */ promo: readonly PromoToko[] | null };
export type Tawaran = Pilihan & { alasan: string };
export type Jawaban = { data: string[]; tawaran: Tawaran | null };

/** `hari` sudah termasuk kiriman yang sedang jalan; null = pemakaian hariannya belum diketahui, jadi tidak pernah disebut cukup. */
type Dicek = { b: BarangStok; hari: number | null; kosong: boolean };
const TAMPIL = 3;
const sebut = (x: readonly Dicek[]) => x.slice(0, TAMPIL).map(({ b, hari, kosong }) => `${b.nama} (${kosong ? "kosong" : `${hari ? `sekitar ${hari} hari` : "kurang dari 1 hari"}${b.perjalanan > 0 ? ", termasuk kiriman yang sedang jalan" : ""}`})`).join(", ") + (x.length > TAMPIL ? `, dan ${x.length - TAMPIL} lainnya` : "");
const nama = (x: readonly BarangStok[]) => x.slice(0, TAMPIL).map((b) => b.nama).join(", ") + (x.length > TAMPIL ? `, dan ${x.length - TAMPIL} lainnya` : "");
export const teksPromo = (p: PromoToko) => `${p.label || p.surat}${p.syarat[0] ? `: ${p.syarat[0].replace(/\.$/, "")}` : ""}, sampai ${tanggalWita(p.sampai)}${p.poPertama ? ", hanya untuk pembelian pertama" : ""}`;
/** Daftar promo hanya memuat promo dari surat. Potongan milik satu toko dan aturan tanpa tanggal hanya terlihat sebagai tanda di barangnya, jadi tidak boleh disebut tidak ada. Aturan Promo juga belum tentu lengkap: suratnya bisa belum dimasukkan. */
const kalimatPromo = ({ promo, program, barang }: Bahan) => promo === null || (promo.length === 0 && barang.length === 0) ? ["Promo untuk toko ini belum terbaca. Jangan menjanjikan potongan dulu."]
    : promo.length === 0 ? [program.length > 0 || barang.some((b) => b.tanda.includes("promo")) ? "Ada potongan lain di Aturan Promo untuk toko atau barang ini. Pastikan syaratnya ke kantor sebelum menyebutnya." : "Belum ada promo untuk toko ini di Aturan Promo. Tanyakan ke kantor sebelum menyebut potongan apa pun."] : promo.slice(0, TAMPIL).map((p) => `Promo yang berlaku: ${teksPromo(p)}.`);

/** Data toko ini untuk satu keberatan, dan jumlah yang masuk akal ditawarkan. Tidak ada angka yang ditebak: barang yang stoknya belum diisi tidak ikut. */
export function susunJawaban(kode: KodeKeberatan, d: Bahan): Jawaban {
    // Isian yang belum sah (NaN) sama dengan belum diisi.
    const isi: Dicek[] = d.barang.filter((b) => Number.isFinite(d.stok[b.kode])).map((b) => { const ada = d.stok[b.kode]! + b.perjalanan; return { b, kosong: ada <= 0, hari: ada <= 0 ? 0 : ketahanan(ada, b.harian) }; });
    const terurut = isi.filter((x): x is Dicek & { hari: number } => x.hari !== null).sort((a, z) => a.hari - z.hari), habis = terurut.filter((x) => x.hari < d.jarak && !(x.kosong && !x.b.terakhirBeli)) /* belum pernah dibeli = bukan habis */, cukup = terurut.filter((x) => x.hari >= d.jarak);
    const pilihan = pilihanSaran(d.barang, d.stok, d.jarak, d.program), kunjungan = `kunjungan berikutnya (${d.jarak} hari lagi)`;
    /** Hanya barang yang habis sebelum kunjungan berikutnya; nilainya dihitung ulang supaya sama dengan yang ditawarkan. */
    const tawar = (p: Pilihan, alasan: string, hanyaHabis = true): Tawaran | null => {
        const b = d.barang.filter((x) => (p.jumlah[x.kode] ?? 0) > 0 && (!hanyaHabis || habis.some((h) => h.b.kode === x.kode)));
        return b.length === 0 ? null : { alasan, jumlah: Object.fromEntries(b.map((x) => [x.kode, p.jumlah[x.kode]])), nilai: Math.round(b.reduce((n, x) => n + (x.harga ?? 0) * p.jumlah[x.kode], 0)), tanpaHarga: b.filter((x) => x.harga === null).length };
    };
    const belumDicek = isi.length === 0 ? ["Stok toko belum diisi, jadi jumlah yang cocok ditawarkan belum bisa dihitung."] : [], lama = d.barang.filter((b) => b.tanda.includes("lama_tidak_beli")), rutin = d.barang.filter((b) => b.utama && !lama.includes(b));
    const gelap = isi.length - terurut.length, diketahui = cukup.length + habis.length, belumBeli = terurut.length - diketahui, semuaCukup = cukup.length > 0 && cukup.length === isi.length, kiriman = cukup.some((x) => x.b.perjalanan > 0) ? ", termasuk kiriman yang sedang jalan" : "";
    const keadaan = [...(semuaCukup ? [`Semua barang yang dicek masih cukup sampai ${kunjungan}${kiriman}.`] : diketahui ? [`${cukup.length} dari ${diketahui} barang yang bisa dihitung masih cukup sampai ${kunjungan}${kiriman}.`] : []),
        ...(gelap ? [`${gelap} barang belum diketahui pemakaian hariannya. Tanyakan ke toko.`] : []),
        ...(belumBeli ? [`${belumBeli} barang diisi kosong, tetapi tidak ada pembeliannya dalam ${HARI_RIWAYAT} hari terakhir.`] : [])];
    const palingLama = cukup.length ? [`Paling lama habis: ${sebut([...cukup].reverse())}.`] : [], lebihDulu = habis.length ? [`Habis sebelum ${kunjungan}: ${sebut(habis)}.`] : [];
    if (kode === "mahal") {
        const harga = d.barang.filter((b) => b.utama && b.harga !== null).slice(0, TAMPIL).map((b) => { const besar = b.satuan.at(-1)!; return `${b.nama}: ${rupiah(Math.round(b.harga!))} per ${b.satuan[0].nama}${besar.isi > 1 ? `, ${rupiah(Math.round(b.harga! * besar.isi))} per ${besar.nama} isi ${besar.isi}` : ""}`; });
        return { data: [...harga.map((x) => `Harga daftar ${x}.`), ...kalimatPromo(d), ...belumDicek], tawaran: tawar(pilihan.minimum, "Mulai dari jumlah paling kecil supaya barangnya tidak kosong.") };
    }
    if (kode === "stok") return { data: [...belumDicek, ...keadaan, ...lebihDulu, ...palingLama],
        tawaran: tawar(pilihan.ideal, "Tawarkan hanya barang yang akan habis, bukan semuanya.") };
    if (kode === "tunggu_habis") return { data: habis.length ? [...lebihDulu, "Kalau baru dipesan sesudah habis, raknya kosong sampai kiriman datang."] : [...belumDicek, ...keadaan, ...(semuaCukup ? ["Tidak perlu memaksa order hari ini."] : [])],
        tawaran: tawar(pilihan.minimum, "Cukup untuk menyambung sampai kunjungan berikutnya.") };
    if (kode === "belum_ada_uang") { const kecil = tawar(pilihan.minimum, "Jumlah paling kecil supaya barang utama tidak kosong."), n = Object.keys(kecil?.jumlah ?? {}).length;
        return { data: [...belumDicek, ...(kecil ? [`Order paling kecil: ${n} barang${kecil.tanpaHarga ? ", harganya belum lengkap" : `, ${rupiah(kecil.nilai)}`}.`, "Kalau masih terlalu besar, dahulukan barang yang paling cepat habis."] : keadaan), ...lebihDulu], tawaran: kecil }; }
    if (kode === "kurang_laku") { const data = [...(rutin.length ? [`Yang rutin dibeli toko ini: ${nama(rutin)}.`] : []), ...(lama.length ? [`Sudah lama tidak dibeli: ${nama(lama)}.`] : []), ...palingLama, ...belumDicek];
        return { data: data.length ? data : keadaan, tawaran: tawar(pilihan.ideal, "Tawarkan barang yang memang cepat habis di toko ini.") }; }
    if (kode === "promo_lain") { const p = d.promo === null ? null : pilihan.promo; // daftar promo belum terbaca: jangan menawarkan jumlah untuk mengejar promo
        return { data: [...kalimatPromo(d), ...(p ? [`Tambah ${teksJumlah(p.tambahan, d.barang.find((b) => b.nama === p.barang)?.satuan ?? [])} ${p.barang} untuk mendapat ${p.manfaat} (${p.program}). Tambahannya habis dalam sekitar ${p.hari} hari.`] : []), ...belumDicek],
            tawaran: p ? tawar(p, "Jumlah ini memenuhi syarat promonya.", false) : tawar(pilihan.ideal, "Tawarkan sesuai kebutuhan toko.") }; }
    const pernah = d.barang.filter((b) => b.terakhirBeli), baru = d.barang.filter((b) => !b.terakhirBeli && b.tanda.includes("item_super")), akhir = pernah.map((b) => b.terakhirBeli).sort().at(-1);
    return { data: [pernah.length ? `Dalam ${HARI_RIWAYAT} hari terakhir toko ini membeli ${pernah.length} barang dari principal ini, terakhir ${tanggalWita(akhir!)}.` : `Tidak ada pembelian barang principal ini dalam ${HARI_RIWAYAT} hari terakhir.`, ...(baru.length ? [`Banyak dibeli toko lain di jenis toko yang sama: ${nama(baru)}.`] : [])], tawaran: null };
}

export const PESAN_MAKS = 3000;
/** Draf untuk dikirim Sales sendiri; selalu bisa diubah dulu. Hanya memuat jumlah, harga daftar, dan promo yang sah. */
export function buatPesan(x: { salesName: string; custName: string; barang: readonly BarangStok[]; tawaran: Tawaran | null; promo: readonly PromoToko[] | null }): string {
    const b = x.tawaran ? x.barang.filter((v) => (x.tawaran!.jumlah[v.kode] ?? 0) > 0) : [];
    return [`Halo, saya ${x.salesName}. Berikut penawaran untuk ${x.custName}.`,
        ...(b.length ? ["", ...b.map((v) => `- ${v.nama}: ${teksJumlah(x.tawaran!.jumlah[v.kode], v.satuan)}${v.harga === null ? "" : `, ${rupiah(Math.round(v.harga * x.tawaran!.jumlah[v.kode]))}`}`), ...(x.tawaran!.tanpaHarga === 0 ? [`Perkiraan total: ${rupiah(x.tawaran!.nilai)}`] : [])] : []),
        ...(x.promo?.length ? ["", "Promo yang berlaku untuk barang tertentu:", ...x.promo.slice(0, TAMPIL).map((p) => `- ${teksPromo(p)}`)] : []),
        "", "Harga dan promo dipastikan lagi saat order diproses."].join("\n").replaceAll("\u00a0", " ");
}

// ---- materi jualan
export type StatusMateri = "menunggu" | "berlaku" | "ditolak" | "dicabut";
export const STATUS_MATERI: Record<StatusMateri, { label: string; tone: "pos" | "warn" | "neg" | "info" | "neu" }> = { menunggu: { label: "Menunggu disahkan", tone: "warn" }, berlaku: { label: "Disahkan", tone: "pos" }, ditolak: { label: "Ditolak", tone: "neg" }, dicabut: { label: "Dicabut", tone: "neu" } };
export type Materi = { id: string; principal: string; keberatan: KodeKeberatan[]; judul: string; isi: string; sumber: string; dari: string; sampai: string | null };
export type IsianMateri = Materi & { /** Materi berlaku yang digantikan begitu yang ini disahkan. */ mengganti: string | null };
export const JUDUL_MAKS = 120, ISI_MAKS = 1500, SUMBER_MAKS = 200, ALASAN_MIN = 5, ID_MATERI = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const teks = (v: unknown) => (typeof v === "string" ? v.trim() : ""), tanggal = (v: unknown) => { const t = teks(v); return /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(t)) && new Date(t).toISOString().startsWith(t) ? t : ""; };
export function uraiMateri(v: unknown): { isi: IsianMateri } | { error: string } {
    const x = (v ?? {}) as Record<string, unknown>, keberatan = Array.isArray(x.keberatan) ? KODE_KEBERATAN.filter((k) => (x.keberatan as unknown[]).includes(k)) : [], sampai = tanggal(x.sampai), mengganti = teks(x.mengganti).toLowerCase();
    const isi = { id: teks(x.id).toLowerCase(), principal: teks(x.principal).toUpperCase(), keberatan, judul: teks(x.judul), isi: teks(x.isi), sumber: teks(x.sumber), dari: tanggal(x.dari), sampai: sampai || null, mengganti: mengganti || null };
    if (!ID_MATERI.test(isi.id) || (mengganti && !ID_MATERI.test(mengganti))) return { error: "Isian tidak terbaca. Muat ulang layar." };
    if (!isi.principal) return { error: "Pilih principalnya." };
    if (keberatan.length === 0) return { error: "Pilih sedikitnya satu keberatan yang dijawab materi ini." };
    if (isi.judul.length < 5 || isi.judul.length > JUDUL_MAKS) return { error: `Tulis judulnya, 5 sampai ${JUDUL_MAKS} huruf.` };
    if (isi.isi.length < 20 || isi.isi.length > ISI_MAKS) return { error: `Tulis isinya, 20 sampai ${ISI_MAKS} huruf.` };
    if (isi.sumber.length < 5 || isi.sumber.length > SUMBER_MAKS) return { error: "Tulis sumbernya, misalnya nama brosur atau nomor surat principal." };
    if (!isi.dari) return { error: "Isi tanggal mulai berlakunya." };
    if (teks(x.sampai) && !sampai) return { error: "Tanggal berakhirnya tidak terbaca." };
    if (sampai && sampai < isi.dari) return { error: "Tanggal berakhir lebih awal dari tanggal mulainya." };
    return { isi };
}
export type AksiMateri = "sahkan" | "tolak" | "cabut";
/** Yang menulis tidak mengesahkan sendiri. Penulis boleh membatalkan tulisannya yang belum diputuskan. `semula` = status yang dilihat di layar. */
export function periksaPutusan(m: { status: StatusMateri; dibuatId: string }, aksi: AksiMateri, alasan: string, a: { id: string; sahkan: boolean }, semula: string): { status: number; error: string } | null {
    const milik = m.dibuatId === a.id, tolak = (status: number, error: string) => ({ status, error });
    if (m.status !== semula) return tolak(409, "Materi ini sudah diputuskan orang lain. Muat ulang layar.");
    if (!(aksi === "cabut" ? m.status === "berlaku" || m.status === "menunggu" : m.status === "menunggu")) return tolak(409, `Materi ini sudah ${STATUS_MATERI[m.status].label.toLowerCase()}.`);
    if (!a.sahkan && !(aksi === "cabut" && milik && m.status === "menunggu")) return tolak(403, "Mengesahkan, menolak, dan mencabut materi hanya untuk yang diberi izin mengesahkan.");
    if (milik && aksi !== "cabut") return tolak(403, "Anda yang menulis materi ini, jadi harus diputuskan orang lain.");
    if (aksi !== "sahkan" && alasan.trim().length < ALASAN_MIN) return tolak(400, `Tulis alasannya, minimal ${ALASAN_MIN} huruf.`);
    return null;
}
