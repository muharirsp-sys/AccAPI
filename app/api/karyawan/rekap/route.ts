/*
 * Tujuan: Rekap kehadiran satu bulan per orang (owner Q366, Q371): GET ?bulan=YYYY-MM; ?unduh=1 = Excel. Caller: app/(dashboard)/karyawan (Kehadiran).
 * Dependensi: lib/hr/{dasar,lihat,rute}, xlsx, lib/rbac/resolve. Izin: yang boleh melihat data karyawan. Main Functions: GET. Side Effects: hanya SELECT.
 */
import * as XLSX from "xlsx";
import { witaToday } from "@/lib/beranda";
import { masukHr } from "@/lib/hr/dasar";
import { isiRekap } from "@/lib/hr/lihat";
import { galat, jawab } from "@/lib/hr/rute";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
export const maxDuration = 60;
export async function GET(req: Request) {
    try {
        const { response, a } = masukHr(await resolveRequestPermissions(req));
        if (response) return response;
        if (!a.lihat) return galat(403, "Akun Anda belum diberi izin melihat data karyawan.");
        const q = new URL(req.url).searchParams, bulan = q.get("bulan") ?? "", hariIni = witaToday();
        if (!/^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(bulan) || bulan > hariIni.slice(0, 7)) return galat(400, "Pilih bulan yang sudah berjalan.");
        const r = await isiRekap(bulan, hariIni);
        if (q.get("unduh") !== "1") return jawab(r);
        const wb = XLSX.utils.book_new(), ws = XLSX.utils.aoa_to_sheet([["Nomor", "Nama", "Bagian", "Jabatan", "Hadir", "Terlambat", "Menit terlambat", "Cuti", "Izin", "Sakit", "Belum ada catatan", "Lembur (menit)"], ...r.rows.map((x) => [x.nomor, x.nama, x.bagian, x.jabatan, x.hadir, x.telat, x.menitTelat, x.cuti, x.izin, x.sakit, x.belum, x.lembur])]);
        ws["!cols"] = [10, 28, 20, 22, 8, 10, 15, 8, 8, 8, 18, 15].map((wch) => ({ wch }));
        XLSX.utils.book_append_sheet(wb, ws, "Kehadiran");
        return new Response(new Uint8Array(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="Kehadiran-${bulan}.xlsx"`, "Cache-Control": "private, no-store" } });
    } catch (e) { console.error("[hrd] rekap", sebabGalat(e)); return galat(500, "Rekapnya gagal disusun. Coba lagi."); }
}
