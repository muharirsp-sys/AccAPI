/**
 * Tujuan: riwayat pelunasan PER FAKTUR dari Accurate — `sales-invoice/detail.do` membawa `receiptHistory` (semua pelunasan yang menyentuh
 *   faktur/RJN itu, tanggal berapa pun, siapa pun yang menginput). Dipakai bukti baris "perlu cek" (Tinjau) dan rekonsiliasi akhir (Hasil):
 *   dulu bukti dicari lewat pelunasan pelanggan 60 hari terakhir — buta bila Code Outlet berkas salah/beda dari Accurate (5 Des 2026:
 *   INV/2612/HZ00077 berkas C-KRI007, Accurate C-AND070-HZ; "C-R S001-KN" berspasi) dan mahal (detail.do per pelunasan pelanggan).
 * Bukti 5 Des 2026 (baca-saja): INV/2610/HZ02233 → 13 pelunasan, dua pasang dobel (13/11 07339+07340 Rp800.000; 28/11 16019+16020
 *   Rp700.000); INV/2608/GD00712 → 40.000 pada 22/10 dan 23/10 (dobel beda tanggal); RJN → nilai negatif. `receiptHistory` TIDAK ada di
 *   OpenAPI resmi Accurate (open-api/json.do) — bentuk tak dikenal = galat (tidak pernah dianggap "tanpa pelunasan").
 *   historyDate = tanggal CEK untuk BG (110104.2026.12.00132 transaksi 04/12, riwayat 19/12 = jatuh tempo), tanggal transaksi untuk lainnya.
 * Caller: lib/pelunasan/parser.ts (buktiPerluCek), app/(dashboard)/pelunasan/LangkahKirim.tsx (rekonsiliasi akhir).
 * Main Functions: riwayatDariDetail, bacaRiwayatFaktur, uraikanRiwayat.
 * Side Effects: GET Accurate `sales-invoice/detail.do?number=` lewat `accurateFetch` DIINJEKSI (baca-saja), ≤ 3 serentak.
 */
import type { Bebas } from "./sel.ts";
import type { AccurateFetch } from "./retur.ts";

/** Satu pelunasan yang menyentuh faktur. `nilai` = paymentAmount baris faktur itu (termasuk potongan; RJN negatif). */
export type PelunasanFaktur = { nomor: string; tanggal: string; nilai: number; cara: string; batal: boolean };

/** `receiptHistory` detail.do → daftar pelunasan; null = bentuk tidak dikenal (bukan daftar / butir tanpa nomor, tanggal, atau nilai angka). */
export function riwayatDariDetail(d: Bebas): PelunasanFaktur[] | null {
    if (!Array.isArray(d?.receiptHistory)) return null;
    const out: PelunasanFaktur[] = [];
    for (const h of d.receiptHistory as Bebas[]) {
        const nilai = typeof h?.historyAmount === "number" ? h.historyAmount : Number.NaN;
        if (typeof h?.historyNumber !== "string" || !h.historyNumber || typeof h?.historyDate !== "string" || !Number.isFinite(nilai)) return null;
        out.push({ nomor: h.historyNumber, tanggal: h.historyDate, nilai, cara: String(h.historyPaymentName || h.historyPaymentId || ""), batal: h.historyIsVoidReceipt === true });
    }
    return out;
}

/** No. Nota → riwayat, atau teks galat (tidak terbaca / tidak ditemukan / bentuk tak dikenal). */
export async function bacaRiwayatFaktur(nota: string[], accurateFetch: AccurateFetch, konkurensi = 3) {
    const hasil = new Map<string, PelunasanFaktur[] | string>();
    const antre = [...new Set(nota.map((n) => n.trim()).filter(Boolean))];
    await Promise.all(Array.from({ length: Math.min(konkurensi, antre.length) }, async () => {
        for (let no = antre.shift(); no !== undefined; no = antre.shift()) {
            try {
                const j = await accurateFetch("/api/sales-invoice/detail.do", "GET", { number: no });
                if (j?.s !== true) { hasil.set(no, Array.isArray(j?.d) ? j.d.join("; ") : "jawaban tidak terbaca"); continue; }
                hasil.set(no, riwayatDariDetail(j.d) ?? "isi riwayat pelunasan tidak dikenali");
            } catch (e) {
                hasil.set(no, e instanceof Error ? e.message : String(e));
            }
        }
    }));
    return hasil;
}

const rp = (n: number) => `Rp ${n.toLocaleString("id-ID", { maximumFractionDigits: 2 })}`;
/** Paling banyak sekian pelunasan terakhir ditulis (cicilan mingguan bisa puluhan). */
const MAKS_TAMPIL = 12;

/**
 * Kalimat bukti untuk laporan: daftar pelunasan faktur di Accurate + DUGAAN INPUT DOBEL = dua pelunasan (tidak batal) bertanggal dan bernilai
 * sama. ponytail: nilai sama di tanggal berbeda TIDAK ditandai dobel — pelanggan cicilan membayar nilai sama tiap minggu (HZ02233 Rp800.000);
 * pembaca menilai dari daftar. BG: tanggal = jatuh tempo cek.
 */
export function uraikanRiwayat(r: PelunasanFaktur[] | string | undefined): string {
    if (r === undefined) return "Riwayat pelunasan faktur: tidak dibaca.";
    if (typeof r === "string") return `Riwayat pelunasan faktur tidak terbaca (${r}); ulangi untuk melihatnya.`;
    const hidup = r.filter((x) => !x.batal);
    if (!hidup.length) return "Riwayat pelunasan faktur di Accurate: belum ada.";
    const tampil = hidup.slice(-MAKS_TAMPIL);
    const kembar = hidup.filter((x, i) => hidup.some((y, j) => j !== i && y.tanggal === x.tanggal && Math.abs(y.nilai - x.nilai) < 0.01));
    return `Riwayat pelunasan faktur di Accurate${hidup.length > tampil.length ? ` (${tampil.length} terakhir dari ${hidup.length})` : ""}: `
        + tampil.map((x) => `${x.nomor} (${x.tanggal}${x.cara ? `, ${x.cara}` : ""}) ${rp(x.nilai)}`).join("; ")
        + (kembar.length ? `. Dugaan diinput dua kali: ${kembar.map((x) => x.nomor).join(", ")} (tanggal & nilai sama).` : ".");
}
