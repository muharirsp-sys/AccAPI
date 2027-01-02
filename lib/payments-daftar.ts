/*
 * Tujuan: Aturan isi dan urutan daftar Rekaman pembayaran: sembilan status diringkas menjadi empat kelompok, daftar dibuka dengan yang perlu
 *   dikerjakan saja, dan urut jatuh tempo. Status per baris tetap dari lib/payments-ui (statusRekaman).
 * Caller: app/(dashboard)/payments/Rekaman.tsx, payments-daftar.test.ts. Dependensi: lib/payments-ui.
 * Main Functions: KELOMPOK_REKAMAN, kelompokDari, lolosStatus, jatuhTempo, urutKerja, rincianKelompok. Side Effects: Tidak ada.
 */
import { STATUS_REKAMAN, keYmd, statusRekaman, type Rekaman, type StatusRekaman } from "@/lib/payments-ui";

export type KelompokRekaman = "lengkapi" | "ajukan" | "finance" | "selesai";
export const KELOMPOK_REKAMAN: Record<KelompokRekaman, { label: string; kosong: string; isi: readonly StatusRekaman[] }> = {
    lengkapi: { label: "Perlu dilengkapi", kosong: "tidak ada yang kurang", isi: ["setor", "cbd_lepas", "draf"] },
    ajukan: { label: "Siap diajukan", kosong: "belum ada yang siap", isi: ["siap", "ulang"] },
    finance: { label: "Menunggu Finance", kosong: "tidak ada yang menunggu", isi: ["diajukan"] },
    selesai: { label: "Selesai", kosong: "belum ada", isi: ["transfer", "cbd", "lunas"] },
};
const URUT = Object.keys(KELOMPOK_REKAMAN) as KelompokRekaman[];
const KELOMPOK = Object.fromEntries(URUT.flatMap((k) => KELOMPOK_REKAMAN[k].isi.map((s) => [s, k]))) as Record<StatusRekaman, KelompokRekaman>;
export const kelompokDari = (s: StatusRekaman) => KELOMPOK[s];

/** null = bawaan: yang perlu dikerjakan pemakai layar ini. */
export type SaringStatus = KelompokRekaman | StatusRekaman | "semua" | null;
/** `mencari` = ada kata cari, saran, atau rentang tanggal: orangnya mencari baris tertentu, jadi tanpa pilihan status semua status ikut. */
export function lolosStatus(s: StatusRekaman, saring: SaringStatus, mencari: boolean): boolean {
    const k = kelompokDari(s);
    if (saring === null) return mencari || k === "lengkapi" || k === "ajukan";
    return saring === "semua" || saring === s || saring === k;
}

/** Jatuh tempo invoice; selama belum diisi, dipakai jatuh tempo Faktur Pembelian di Accurate. "" = belum ada keduanya. */
export function jatuhTempo(r: Rekaman): { tanggal: string; dariAccurate: boolean } {
    const isian = keYmd(r.jt_invoice);
    return isian ? { tanggal: isian, dariAccurate: false } : { tanggal: keYmd(r.tgl_jtempo_win || r.jt_win), dariAccurate: true };
}

/** Baru ditambahkan dulu, lalu yang belum selesai urut jatuh tempo (tanpa tanggal di akhir), lalu yang selesai dari yang terbaru. */
export function urutKerja(rows: readonly Rekaman[], baru: ReadonlySet<string>): Rekaman[] {
    return rows.map((r) => ({ r, baru: baru.has(r.record_id) ? 0 : 1, selesai: kelompokDari(statusRekaman(r)) === "selesai", jt: jatuhTempo(r).tanggal }))
        .sort((a, b) => a.baru - b.baru || Number(a.selesai) - Number(b.selesai)
            || (a.selesai ? (a.jt < b.jt ? 1 : a.jt > b.jt ? -1 : 0) : (a.jt || "9999").localeCompare(b.jt || "9999")))
        .map((x) => x.r);
}

/** Isi kecil di kotak, mis. "12 belum disetor · 3 draf, belum lengkap". */
export function rincianKelompok(k: KelompokRekaman, n: Record<StatusRekaman, number>): string {
    const isi = KELOMPOK_REKAMAN[k].isi.filter((s) => n[s] > 0);
    return isi.length ? isi.map((s) => `${n[s].toLocaleString("id-ID")} ${STATUS_REKAMAN[s].label.replace(" · ", ", ").replace(/^[A-Z](?=[a-z])/, (x) => x.toLowerCase())}`).join(" · ") : KELOMPOK_REKAMAN[k].kosong;
}
