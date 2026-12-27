/*
 * Tujuan: Aturan murni pelatihan dan kemampuan (owner Q415-Q431, Q435, Q436): izin, materi dan soalnya, kapan satu orang dianggap lulus, tingkat kemampuan, pekerjaan yang hanya dikuasai satu orang, dan usulan mentor.
 *   Pelatihan yang belum lulus adalah bahan pertimbangan memberi izin, bukan pengunci (Q419).
 * Caller: lib/rbac, lib/pelatihan/db, lib/kinerja/sumber, app/api/{pelatihan,saya,rbac}, app/(dashboard)/{pelatihan,saya,admin}, db/schema (tipe). Uji: ./aturan.test.ts. Dependensi: lib/hr/aturan (geser).
 * Main Functions: uraiSoal, tanpaKunci, periksaJawaban, versiMinimal, keadaanBelajar, untukJabatan, satuOrang, usulMentor. Side Effects: tidak ada.
 */
import { geser } from "../hr/aturan";

export const IZIN_LATIH = { kelola: "pelatihan.kelola", sahkan: "pelatihan.sahkan" } as const;
export const IZIN_LATIH_SEMUA: readonly string[] = Object.values(IZIN_LATIH);

export const STATUS_MATERI = { draf: "Belum disahkan", terbit: "Berlaku", diganti: "Diganti versi baru", dicabut: "Tidak dipakai lagi" } as const;
export type StatusMateri = keyof typeof STATUS_MATERI;
/** `kasus` = cerita singkat yang mendahului pertanyaannya, untuk latihan kasus (Q417). `sebab` ditampilkan sesudah dijawab. */
export type Soal = { id: string; kasus: string; tanya: string; pilihan: string[]; benar: number; sebab: string };
export type SoalTampil = Omit<Soal, "benar" | "sebab">;
export const MAKS_SOAL = 30;
const alinea = (v: unknown, maks: number) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim().slice(0, maks) : "");
export function uraiSoal(v: unknown): Soal[] | string {
    if (!Array.isArray(v) || v.length > MAKS_SOAL) return `Soalnya paling banyak ${MAKS_SOAL}.`;
    const r: Soal[] = [];
    for (const [i, x] of (v as Record<string, unknown>[]).entries()) {
        const s = { id: alinea(x?.id, 40), kasus: alinea(x?.kasus, 1500), tanya: alinea(x?.tanya, 500), pilihan: (Array.isArray(x?.pilihan) ? x.pilihan : []).map((p) => alinea(p, 300)).filter(Boolean), benar: x?.benar as number, sebab: alinea(x?.sebab, 500) };
        if (!s.id || !s.tanya) return `Isi pertanyaan soal ke-${i + 1}.`;
        if (s.pilihan.length < 2 || s.pilihan.length > 6 || new Set(s.pilihan).size !== s.pilihan.length) return `Soal ke-${i + 1} perlu 2 sampai 6 pilihan yang berbeda.`;
        if (!Number.isInteger(s.benar) || s.benar < 0 || s.benar >= s.pilihan.length) return `Tandai jawaban yang benar di soal ke-${i + 1}.`;
        r.push(s);
    }
    return new Set(r.map((s) => s.id)).size === r.length ? r : "Ada soal yang kembar.";
}
/** Yang dikirim ke yang belajar sebelum menjawab: tanpa kunci dan penjelasannya. */
export const tanpaKunci = (s: readonly Soal[]): SoalTampil[] => s.map(({ id, kasus, tanya, pilihan }) => ({ id, kasus, tanya, pilihan }));
export type Periksa = { nilai: number; lulus: boolean; rinci: { id: string; benar: boolean; sebab: string }[] };
/** null = ada soal yang belum dijawab. Materi tanpa soal lulus dengan menyatakan sudah membaca. */
export function periksaJawaban(soal: readonly Soal[], jawab: Readonly<Record<string, number>>, batas: number): Periksa | null {
    if (soal.some((s) => !Number.isInteger(jawab[s.id]) || jawab[s.id] < 0 || jawab[s.id] >= s.pilihan.length)) return null;
    const rinci = soal.map((s) => ({ id: s.id, benar: jawab[s.id] === s.benar, sebab: s.sebab })), nilai = soal.length ? Math.round((rinci.filter((r) => r.benar).length / soal.length) * 100) : 100;
    return { nilai, lulus: nilai >= batas, rinci };
}

export type Versi = { versi: number; ulangi: boolean; terbit: string };
/** Versi paling tua yang kelulusannya masih dianggap berlaku: perubahan kecil tidak menuntut belajar ulang (Q420, Q429). */
export const versiMinimal = (v: readonly Versi[], kini: number): Versi | null => v.filter((x) => x.versi <= kini && (x.ulangi || x.versi === 1)).sort((a, b) => b.versi - a.versi)[0] ?? null;
const tambahBulan = (t: string, n: number) => { const [y, m, d] = t.split("-").map(Number), akhir = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate(); return new Date(Date.UTC(y, m - 1 + n, Math.min(d, akhir))).toISOString().slice(0, 10); };
export const KEADAAN = { lulus: "Lulus", belum: "Belum dikerjakan", gagal: "Belum lulus", ulang: "Perlu diulang", lewat: "Lewat batas waktu" } as const;
export type Keadaan = keyof typeof KEADAAN;
/** `sejak` = mulai memegang jabatan yang mewajibkan materi ini. `berlaku` = tanggal kelulusannya habis, bila materinya harus diulang berkala. */
export function keadaanBelajar(m: { versi: number; versiMin: number; terbitMin: string; batasHari: number; ulangBulan: number | null }, coba: readonly { versi: number; lulus: boolean; tanggal: string }[], sejak: string | null, hariIni: string): { keadaan: Keadaan; batas: string; berlaku: string | null } {
    const sah = coba.filter((c) => c.lulus && c.versi >= m.versiMin).map((c) => c.tanggal).sort().at(-1), berlaku = sah && m.ulangBulan ? tambahBulan(sah, m.ulangBulan) : null;
    if (sah && (!berlaku || berlaku > hariIni)) return { keadaan: "lulus", batas: "", berlaku };
    const mulai = berlaku ?? (sejak && sejak > m.terbitMin ? sejak : m.terbitMin), batas = geser(mulai, m.batasHari);
    if (batas < hariIni) return { keadaan: "lewat", batas, berlaku };
    return { keadaan: coba.some((c) => !c.lulus && c.versi >= m.versiMin) ? "gagal" : coba.some((c) => c.lulus) ? "ulang" : "belum", batas, berlaku };
}
/** Daftar jabatan kosong = untuk semua karyawan. */
export const untukJabatan = (jabatan: readonly string[], punya: readonly string[]) => jabatan.length === 0 || jabatan.some((j) => punya.includes(j));

// ---------------------------------------------------------------- kemampuan (Q421, Q422, Q435, Q436)
export const TINGKAT = { 1: "Belajar", 2: "Pendampingan", 3: "Mandiri", 4: "Mahir" } as const;
export type Tingkat = 0 | keyof typeof TINGKAT;
export const namaTingkat = (t: number) => (t >= 1 && t <= 4 ? TINGKAT[t as 1] : "Belum");
export const MANDIRI = 3;
export type MilikKemampuan = { karyawanId: string; nama: string; kemampuanId: string; tingkat: number; mentor: boolean; bagianId: string | null };
/** Pekerjaan penting yang paling banyak dikuasai satu orang: bila ia tidak masuk, tidak ada penggantinya. */
export const satuOrang = <K extends { id: string; penting: boolean }>(kemampuan: readonly K[], milik: readonly MilikKemampuan[]): (K & { bisa: string[] })[] =>
    kemampuan.filter((k) => k.penting).map((k) => ({ ...k, bisa: milik.filter((m) => m.kemampuanId === k.id && m.tingkat >= MANDIRI).map((m) => m.nama) })).filter((k) => k.bisa.length <= 1);
/** Yang sudah mandiri dan bersedia membimbing. Didahulukan yang bagiannya sama, lebih mahir, dan sedang membimbing lebih sedikit orang. */
export function usulMentor(milik: readonly MilikKemampuan[], x: { karyawanId: string; bagianId: string | null; kemampuanId: string }, bimbingan: ReadonlyMap<string, number>): (MilikKemampuan & { bimbing: number })[] {
    const sama = (m: MilikKemampuan) => Number(m.bagianId !== null && m.bagianId === x.bagianId);
    return milik.filter((m) => m.kemampuanId === x.kemampuanId && m.karyawanId !== x.karyawanId && m.mentor && m.tingkat >= MANDIRI).map((m) => ({ ...m, bimbing: bimbingan.get(m.karyawanId) ?? 0 }))
        .sort((a, b) => sama(b) - sama(a) || b.tingkat - a.tingkat || a.bimbing - b.bimbing || a.nama.localeCompare(b.nama));
}
