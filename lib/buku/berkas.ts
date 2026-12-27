/*
 * Tujuan: Berkas bulanan Accounting dalam satu Excel (owner Q576, Q585): syarat dan penjelasannya, saldo akun, pencocokan, jurnal yang dibuat sendiri, rancangan koreksi, dan perubahan sesudah ditutup. Angkanya sama dengan layar.
 * Caller: app/api/tutup-buku/unduh. Uji: ./buku-pg.test.ts. Dependensi: ./lihat, ./aturan, xlsx. Main Functions: berkasBulan. Side Effects: DB read.
 */
import * as XLSX from "xlsx";
import { tanggalWita as tanggal } from "@/lib/tampil";
import { BAGIAN_BUKU, HASIL_SYARAT, LABEL_EVENT, STATUS_MASA, namaMasa } from "./aturan";
import { COCOK } from "./cocok";
import { isiAkun, isiCocok, isiJurnal, isiMasa, isiUbahan } from "./lihat";

type Baris = (string | number | null)[];
const UBAH = { masuk: "Baru masuk", ubah: "Diubah", pindah: "Pindah tanggal", hapus: "Hilang" } as const, RANCANG = { usulan: "Menunggu persetujuan", disetujui: "Disetujui, belum dibukukan", ditolak: "Ditolak", dibukukan: "Sudah dibukukan", batal: "Dibatalkan" } as const;
export async function berkasBulan(bulan: string, hariIni: string): Promise<Buffer> {
    const [m, c, a, j, u] = await Promise.all([isiMasa(bulan, hariIni), isiCocok(bulan, hariIni), isiAkun(bulan, hariIni), isiJurnal(bulan, 50_000), isiUbahan(bulan, 50_000)]), wb = XLSX.utils.book_new();
    const lembar = (nama: string, atas: string[], kolom: string[], rows: Baris[]) => {
        const kepala: Baris[] = [...atas.map((x) => [x]), ...(atas.length ? [[]] : [])], ws = XLSX.utils.aoa_to_sheet([...kepala, kolom, ...rows]);
        ws["!cols"] = kolom.map((h, i) => ({ wch: Math.min(60, Math.max(h.length + 2, ...rows.slice(0, 200).map((r) => (typeof r[i] === "number" ? 18 : String(r[i] ?? "").length + 2)))) }));
        for (let b = kepala.length + 1; b <= kepala.length + rows.length; b++) kolom.forEach((_, i) => { const s = ws[XLSX.utils.encode_cell({ r: b, c: i })] as XLSX.CellObject | undefined; if (s?.t === "n") s.z = "#,##0"; });
        XLSX.utils.book_append_sheet(wb, ws, nama);
    };
    lembar("Syarat", [`Tutup buku ${namaMasa(bulan)}: ${STATUS_MASA[m.kini.status].label.toLowerCase()}`, `Disusun ${tanggal(hariIni)} dari salinan Accurate`], ["Syarat", "Bagian", "Penanggung jawab", "Batas waktu", "Keadaan", "Jumlah", "Nilai", "Penjelasan", "Risiko", "Ditulis oleh"],
        m.syarat.map((s) => [s.nama, BAGIAN_BUKU[s.bagian], s.pic, tanggal(s.batas), HASIL_SYARAT[s.hasil].label, s.keadaan?.jumlah ?? null, s.keadaan?.nilai ?? null, s.pernyataan?.penjelasan ?? s.keadaan?.ket ?? "", s.pernyataan?.risiko ?? "", s.pernyataan?.olehNama ?? ""]));
    lembar("Riwayat", [], ["Waktu", "Kejadian", "Oleh", "Alasan"], m.riwayat.map((r) => [tanggal(r.pada), LABEL_EVENT[r.jenis], r.olehNama, r.alasan]));
    lembar("Saldo akun", a.tanggal ? [`Saldo per ${tanggal(a.tanggal)}`] : ["Saldo belum tersalin"], ["Akun", "Nama akun", "Saldo", "Akhir bulan sebelumnya"], a.rows.map((r) => [r.akun, r.nama, r.saldo, r.dulu]));
    const beda = (b: (typeof c.cocok.beda)[number]) => [COCOK[b.jenis].nama, b.kunci, b.nama, b.buku, b.rinci, b.selisih, b.dijelaskan ? "Sudah dijelaskan" : "Belum dijelaskan", b.catatan?.sebab ?? "", b.catatan?.pic ?? "", b.catatan ? tanggal(b.catatan.target) : ""];
    lembar("Pencocokan", c.cocok.tanggal ? [`Dibandingkan per ${tanggal(c.cocok.tanggal)}`] : ["Belum pernah dibandingkan"], ["Yang dibandingkan", "Kode", "Nama", "Saldo Accurate", "Rinciannya", "Selisih", "Keadaan", "Sebab", "Penanggung jawab", "Target"], [...c.cocok.jumlah.map((b) => [COCOK[b.jenis].nama, "", "Jumlah", b.buku, b.rinci, b.selisih, "", "", "", ""]), ...c.cocok.beda.map(beda),
        ...c.kas.map((k): Baris => [COCOK.kas.nama, k.akun, k.nama, k.buku, k.saldo, k.buku !== null && k.saldo !== null ? Math.round((k.buku - k.saldo) * 100) / 100 : null, k.saldo === null ? "Belum dikonfirmasi" : k.dijelaskan ? "Sudah dijelaskan" : "", k.catatan?.sebab ?? "", k.catatan?.pic ?? "", k.catatan ? tanggal(k.catatan.target) : ""])]);
    lembar("Akun perantara", [], ["Akun", "Nama akun", "Saldo", "Belum berpasangan", "Lebih dari batas", "Nilai yang lewat batas", "Paling lama", "Penanggung jawab"], a.perantara.map((p) => [p.akun, p.nama, p.saldo, p.sisa, p.lama, p.nilaiLama, p.tertua ? tanggal(p.tertua) : "", p.pic]));
    lembar("Jurnal dibuat sendiri", [], ["Tanggal", "Nomor", "Divisi", "Nilai", "Keterangan", "Akun", "Yang perlu dilihat", "Hasil diperiksa", "Catatan"], j.jurnal.map((x) => [tanggal(x.tanggal), x.nomor, x.divisi, x.total, x.ket, (x.baris ?? []).map((b) => `${b.akun} ${b.nama}: ${b.nilai.toLocaleString("id-ID")}`).join("; "), x.tanda.join("; "), !x.periksa?.berlaku ? "Belum diperiksa" : x.periksa.hasil === "sesuai" ? "Sesuai" : "Salah", x.periksa?.catatan ?? ""]));
    lembar("Rancangan koreksi", [], ["Tanggal", "Divisi", "Keterangan", "Nilai", "Akun", "Alasan", "Keadaan", "Nomor jurnal", "Diusulkan oleh", "Diputuskan oleh"], j.rancangan.map((r) => [tanggal(r.tanggal), r.divisi, r.keterangan, r.nilai, r.baris.map((b) => `${b.akun} ${b.nama}: ${b.nilai.toLocaleString("id-ID")}`).join("; "), r.alasan, RANCANG[r.status], r.nomorJurnal, r.usulNama, r.putusNama ?? ""]));
    if (u.status === "ditutup" || u.rows.length) lembar("Berubah sesudah ditutup", [], ["Terlihat", "Nomor", "Jenis", "Divisi", "Tanggal jurnal", "Tanggal baru", "Semula", "Menjadi"], u.rows.map((r) => [tanggal(r.dilihat), r.nomor, UBAH[r.jenis], r.divisi, tanggal(r.tanggal), r.tanggalBaru ? tanggal(r.tanggalBaru) : "", r.semula, r.menjadi]));
    return XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true }) as Buffer;
}
