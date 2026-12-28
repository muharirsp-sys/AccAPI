/*
 * Tujuan: Aturan rapat (owner Q764-Q773): jenis, siapa yang melihat dan boleh apa, isi notulen, keputusan yang menjadi tugas, dan tindak lanjutnya.
 * Caller: ./db, ./lihat, db/schema, app/(dashboard)/rapat, app/(dashboard)/saya, app/api/rapat. Uji: ./rapat.test.ts. Dependensi: tidak ada (aman untuk peramban). Main Functions: peranRapat, uraiAgenda, uraiNotulen, kurangTerbit, keadaanKeputusan, hitungLanjut. Side Effects: tidak ada.
 */
export const IZIN_RAPAT = { buat: "rapat.buat", semua: "rapat.semua" } as const;
export const JENIS_RAPAT = { harian: "Harian", mingguan: "Mingguan", bulanan: "Bulanan", principal: "Evaluasi principal", sales: "Rapat sales", direksi: "Direksi", masalah: "Penyelesaian masalah" } as const;
export type JenisRapat = keyof typeof JENIS_RAPAT;
export const jenisRapat = (v: unknown): v is JenisRapat => typeof v === "string" && Object.hasOwn(JENIS_RAPAT, v);
export const STATUS_RAPAT = { jadwal: "Dijadwalkan", terbit: "Notulen terbit", batal: "Dibatalkan" } as const;
export type StatusRapat = keyof typeof STATUS_RAPAT;
export const STATUS_KEPUTUSAN = { jalan: "Dikerjakan", lapor: "Menunggu diperiksa ketua", selesai: "Selesai", batal: "Dibatalkan" } as const;
export type StatusKeputusanRapat = keyof typeof STATUS_KEPUTUSAN;

export type Peserta = { id: string; nama: string };
/** `ref` = asal usulannya, supaya yang sudah masuk agenda tidak diusulkan lagi. */
export type Agenda = { judul: string; ref: string };
/** Enam pertanyaan panduan (Q767); dipakai hanya bila ketua menyalakannya. */
export const TANYA_WIDGET = { w: "Masalah apa yang sebenarnya terjadi?", i: "Solusi apa yang dapat dilakukan?", d: "Apa risiko dan akibatnya?", g: "Siapa yang menggerakkan pelaksanaannya?", e: "Dukungan apa yang diperlukan?", t: "Bagaimana memastikan hasilnya tercapai?" } as const;
export type KunciWidget = keyof typeof TANYA_WIDGET;
export const KUNCI_WIDGET = Object.keys(TANYA_WIDGET) as KunciWidget[];
export type DrafKeputusan = { id: string; isi: string; picId: string; picNama: string; batas: string; ukuran: string; dukungan: string; evaluasi: string };
export type Notulen = { hadir: string[]; masalah: string; data: string; pilihan: string; beda: string; widget: Record<KunciWidget, string> | null; keputusan: DrafKeputusan[] };
export const ISI_NOTULEN = { masalah: "Permasalahan", data: "Data pendukung", pilihan: "Pilihan solusi", beda: "Pendapat yang belum disepakati" } as const;
export const NOTULEN_KOSONG: Notulen = { hadir: [], masalah: "", data: "", pilihan: "", beda: "", widget: null, keputusan: [] };
export const BATAS_RAPAT = { judul: 150, tempat: 150, tamu: 300, agenda: 20, butir: 200, peserta: 100, notulen: 4000, widget: 1000, keputusan: 30, isi: 500, ukuran: 300, menit: 720, hariKeputusan: 366 } as const;

export type RapatAkun = { ketuaId: string; notulisId: string; peserta: readonly Peserta[] };
/** Yang tidak diundang tidak melihat rapatnya, kecuali yang diberi izin melihat semua. */
export function peranRapat(r: RapatAkun, akunId: string, izin: ReadonlySet<string>) {
    const ketua = r.ketuaId === akunId, notulis = r.notulisId === akunId;
    return { ketua, notulis, tulis: ketua || notulis, lihat: ketua || notulis || r.peserta.some((p) => p.id === akunId) || izin.has(IZIN_RAPAT.semua) };
}
export type PeranRapat = ReturnType<typeof peranRapat>;

const rapi = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, n) : "");
const satuBaris = (v: unknown, n: number) => rapi(v, n * 2).replace(/\s+/g, " ").slice(0, n);
const larik = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object" && !Array.isArray(x)) : []);
export function uraiAgenda(v: unknown): Agenda[] | string {
    const a = larik(v).map((x) => ({ judul: satuBaris(x.judul, BATAS_RAPAT.butir), ref: satuBaris(x.ref, 60) })).filter((x) => x.judul);
    if (a.length > BATAS_RAPAT.agenda) return `Agendanya paling banyak ${BATAS_RAPAT.agenda}.`;
    return new Set(a.map((x) => x.judul.toUpperCase())).size < a.length ? "Ada agenda yang tertulis dua kali." : a;
}
/** Nama penanggung jawab diisi server dari akunnya, bukan dari kiriman. */
export function uraiNotulen(v: unknown, peserta: readonly Peserta[]): Notulen | string {
    const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>, kenal = new Set(peserta.map((p) => p.id)), w = o.widget && typeof o.widget === "object" ? o.widget as Record<string, unknown> : null, n = BATAS_RAPAT.notulen;
    const keputusan = larik(o.keputusan).map((k): DrafKeputusan => ({ id: satuBaris(k.id, 36).toLowerCase(), isi: rapi(k.isi, BATAS_RAPAT.isi), picId: satuBaris(k.picId, 100), picNama: "", batas: satuBaris(k.batas, 10), ukuran: rapi(k.ukuran, BATAS_RAPAT.ukuran), dukungan: rapi(k.dukungan, BATAS_RAPAT.ukuran), evaluasi: satuBaris(k.evaluasi, 10) }));
    if (keputusan.length > BATAS_RAPAT.keputusan) return `Keputusannya paling banyak ${BATAS_RAPAT.keputusan}.`;
    if (keputusan.some((k) => !/^[0-9a-f-]{36}$/.test(k.id)) || new Set(keputusan.map((k) => k.id)).size < keputusan.length) return "Isian ini tidak dikenal. Muat ulang layar.";
    return { hadir: [...new Set(Array.isArray(o.hadir) ? o.hadir.filter((x): x is string => typeof x === "string" && kenal.has(x)) : [])], masalah: rapi(o.masalah, n), data: rapi(o.data, n), pilihan: rapi(o.pilihan, n), beda: rapi(o.beda, n), widget: w && (Object.fromEntries(KUNCI_WIDGET.map((k) => [k, rapi(w[k], BATAS_RAPAT.widget)])) as Record<KunciWidget, string>), keputusan };
}
const TANGGAL = /^\d{4}-\d{2}-\d{2}$/;
/** Yang masih kurang sebelum notulennya bisa diterbitkan. Kosong = siap. */
export function kurangTerbit(n: Notulen, agenda: readonly Agenda[], hariIni: string): string[] {
    const k = n.keputusan, nomor = (f: (x: DrafKeputusan) => boolean) => k.flatMap((x, i) => (f(x) ? [i + 1] : [])).join(", "), kurang: string[] = [];
    if (!agenda.length) kurang.push("Agendanya belum ditulis");
    if (!n.hadir.length) kurang.push("Yang hadir belum dicatat");
    if (!n.masalah && !k.length && !n.widget?.w) kurang.push("Tulis permasalahan yang dibahas atau keputusannya");
    for (const [f, teks] of [[(x: DrafKeputusan) => !x.isi, "belum berisi"], [(x: DrafKeputusan) => !x.picId, "belum ada penanggung jawabnya"], [(x: DrafKeputusan) => !TANGGAL.test(x.batas) || x.batas < hariIni, "batas waktunya kosong atau sudah lewat"], [(x: DrafKeputusan) => x.evaluasi !== "" && (!TANGGAL.test(x.evaluasi) || x.evaluasi < x.batas), "tanggal evaluasinya sebelum batas waktu"]] as const) if (nomor(f)) kurang.push(`Keputusan ${nomor(f)} ${teks}`);
    return kurang;
}

export type KeputusanWaktu = { status: StatusKeputusanRapat; batas: string; evaluasi: string | null; dampak: string };
export type KeadaanKeputusan = "terlambat" | "jalan" | "lapor" | "selesai" | "evaluasi" | "batal";
/** `evaluasi` = pekerjaannya selesai dan tanggal menilai dampaknya sudah tiba (Q773). */
export const keadaanKeputusan = (k: KeputusanWaktu, hariIni: string): KeadaanKeputusan => (k.status === "jalan" ? (k.batas < hariIni ? "terlambat" : "jalan") : k.status === "selesai" && k.evaluasi && k.evaluasi <= hariIni && !k.dampak ? "evaluasi" : k.status);
/** Ringkasan rapat sebelumnya (Q771). Yang dibatalkan tidak dihitung. */
export function hitungLanjut(rows: readonly KeputusanWaktu[], hariIni: string) {
    const h = { semua: 0, selesai: 0, proses: 0, terlambat: 0 };
    for (const r of rows) { const s = keadaanKeputusan(r, hariIni); if (s === "batal") continue; h.semua++; if (s === "terlambat") h.terlambat++; else if (s === "jalan" || s === "lapor") h.proses++; else h.selesai++; }
    return h;
}
