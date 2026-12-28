/*
 * Tujuan: Validasi tanggal bayar insentif pilihan pengguna (owner 8 Okt 2026, S4c-2).
 * Caller: app/api/insentif-sales/payments (POST), payments/[id] (PATCH), progress (DELETE).
 * Dependensi: tidak ada.
 * Main Functions: parsePaymentDate/resolvePaidAt (tanggal bayar WITA), tolakMundurLunas, tolakUbahNominalLunas, perubahanLunas (audit timpa lunas),
 *   bacaAlasan (alasan wajib hapus realisasi).
 * Side Effects: tidak ada.
 */

const WITA_MS = 8 * 60 * 60 * 1000;

/**
 * Status pembayaran insentif yang sah — satu daftar untuk POST dan PATCH payments dan tipe kolom
 * incentive_payments.payment_status. Nilai asing ditolak, bukan disimpan (audit 2026-08-28, M5).
 */
export const STATUS_BAYAR_INSENTIF = ["belum", "lunas", "tunggakan"] as const;
export type StatusBayarInsentif = (typeof STATUS_BAYAR_INSENTIF)[number];

export function todayWita(now: Date): string {
    return new Date(now.getTime() + WITA_MS).toISOString().slice(0, 10);
}

/**
 * Tanpa tanggal, atau tanggal = hari ini WITA → `now` (perilaku lama). Tanggal lain disimpan
 * pukul 12.00 WITA: jam tengah hari tetap jatuh di tanggal yang sama bila dibaca dalam WIB/WITA/UTC.
 * Ditolak: format/tanggal kalender salah, masa depan (WITA), lebih awal dari tanggal 1 periode.
 */
export function parsePaymentDate(
    input: unknown,
    period: { periodMonth: number; periodYear: number },
    now: Date,
): { date: Date } | { error: string } {
    if (input === undefined || input === null || input === "") return { date: now };
    // Date.parse menggulirkan 02-30 ke 03-02 dan memberi NaN untuk 02-32; keduanya ditolak.
    const ms = typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input) ? Date.parse(`${input}T00:00:00Z`) : NaN;
    if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== input) {
        return { error: "Tanggal bayar salah. Isi tanggal yang benar, misalnya 2026-12-15." };
    }
    const hariIni = todayWita(now);
    if (input > hariIni) return { error: `Tanggal bayar ${input} di masa depan (hari ini ${hariIni} WITA).` };
    const awalPeriode = `${period.periodYear}-${String(period.periodMonth).padStart(2, "0")}-01`;
    if (input < awalPeriode) {
        return { error: `Tanggal bayar ${input} lebih awal dari awal periode insentif (${awalPeriode}).` };
    }
    return { date: input === hariIni ? now : new Date(`${input}T12:00:00+08:00`) };
}

/**
 * Tanggal bayar yang dipakai sebuah permintaan: hanya status "lunas" yang menyentuh tanggal
 * (null = jangan isi); status lain mengabaikan `paymentDate` sama sekali, POST dan PATCH sama.
 */
export function resolvePaidAt(
    status: unknown,
    input: unknown,
    period: { periodMonth: number; periodYear: number },
    now: Date,
): { date: Date | null } | { error: string } {
    return status === "lunas" ? parsePaymentDate(input, period, now) : { date: null };
}

type JejakLunas = { paymentStatus: string | null; paymentDate: Date | null; paidBy: string | null };

/**
 * null = boleh; selain itu alasan 409. Baris yang SUDAH lunas tidak bisa dipindah ke belum/tunggakan lewat POST/PATCH
 * (owner 17 Nov 2026): dulu boleh, dengan tanggal bayar dan pencatat lama tertinggal dan tanpa jejak audit — uang yang
 * sudah ditransfer muncul kembali sebagai utang. Tanpa `statusBaru` (permintaan tidak menyentuh status) = boleh.
 */
export function tolakMundurLunas(statusLama: string | null | undefined, statusBaru: unknown): string | null {
    if (statusLama !== "lunas" || statusBaru === undefined || statusBaru === null || statusBaru === "" || statusBaru === "lunas") return null;
    return `Pembayaran ini sudah lunas; statusnya tidak bisa dikembalikan ke "${String(statusBaru)}".`;
}

/**
 * null = boleh; selain itu alasan 409. Nominal baris yang SUDAH lunas = uang yang sudah dibayar: kiriman bernominal lain datang dari layar yang
 * belum dimuat ulang, jadi ditolak, bukan ditimpakan.
 */
export function tolakUbahNominalLunas(lama: { paymentStatus: string | null; totalIncentive: number } | undefined, baru: number): string | null {
    if (lama?.paymentStatus !== "lunas" || Math.round(lama.totalIncentive) === baru) return null;
    const rp = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`;
    return `Pembayaran ini sudah lunas ${rp(lama.totalIncentive)}, bukan ${rp(baru)}. Muat ulang halaman ini.`;
}

/**
 * Baris yang SUDAH lunas lalu ditandai lunas lagi menimpa tanggal/pencatat. Kembalikan
 * payload audit (lama → baru) bila ada yang berubah, null bila tidak perlu dicatat.
 */
export function perubahanLunas(lama: JejakLunas | undefined, baru: { paymentDate: Date; paidBy: string }) {
    if (lama?.paymentStatus !== "lunas") return null;
    const tglLama = lama.paymentDate?.toISOString() ?? null;
    const tglBaru = baru.paymentDate.toISOString();
    if (tglLama === tglBaru && lama.paidBy === baru.paidBy) return null;
    return { paymentDate: { lama: tglLama, baru: tglBaru }, paidBy: { lama: lama.paidBy, baru: baru.paidBy } };
}

/** `alasan` wajib (dipangkas, min. 5 karakter, disimpan maks. 500). Bukan string = tidak ada. */
export function bacaAlasan(body: unknown): string | null {
    const a = (body as { alasan?: unknown } | null)?.alasan;
    const t = typeof a === "string" ? a.trim() : "";
    return t.length >= 5 ? t.slice(0, 500) : null;
}
