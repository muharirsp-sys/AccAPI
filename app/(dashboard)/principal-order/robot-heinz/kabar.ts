/*
 * Tujuan: Kalimat untuk aksi robot Heinz yang tidak berjawab sukses. Robot bekerja bermenit-menit dan menulis ke Dome atau Accurate, jadi
 *   koneksi putus atau 504 berarti BELUM PASTI (pekerjaannya mungkin tetap jalan), bukan gagal.
 * Caller: RobotHeinz, ProsesDome, SoDitahan, FakturHeinz (semua mengirim lewat `tulis` di ../bersama).
 * Dependensi: ../bersama (TidakPasti). Main Functions: kabarGagal. Side Effects: tidak ada.
 */
import { TidakPasti } from "../bersama";

export type Kabar = { tone: "neg" | "warn"; judul: string; teks: string };

/** `judul` dipakai hanya untuk penolakan yang pasti; `periksa` = tempat melihat hasil sebenarnya. */
export function kabarGagal(e: unknown, judul = "Belum berhasil.", periksa = "Cek riwayat di layar ini"): Kabar {
    if (e instanceof TidakPasti) return { tone: "warn", judul: "Hasilnya belum pasti.", teks: `Koneksi terputus sebelum robot menjawab, dan robot mungkin tetap bekerja. ${periksa} sebelum menekan lagi.` };
    return { tone: "neg", judul, teks: e instanceof Error ? e.message : String(e) };
}
