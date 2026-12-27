/*
 * Tujuan: Bahan rapat pimpinan (owner Q284, Q336): PowerPoint ringkas dan Excel lengkap dari angka yang sama dengan layar Manajemen. PowerPoint bisa disamarkan (Q337); Excel selalu lengkap.
 * Caller: app/api/manajemen/unduh. Uji: ./manajemen-pg.test.ts. Dependensi: ./lihat, ./aturan, lib/pptx, xlsx. Main Functions: berkasPptx, berkasExcel. Side Effects: DB read.
 */
import * as XLSX from "xlsx";
import { buatPptx, type Slide } from "@/lib/pptx";
import { tanggalWita as tanggal } from "@/lib/tampil";
import { HASIL, KELOMPOK, KONDISI, UKURAN, samarkan, totalBiaya, uangTeks, type Kelompok } from "./aturan";
import { isiKeputusan, laba, perkiraan, rinci, ringkas } from "./lihat";
import { TINGKAT, type Tingkat } from "./pilihan";

const bulan = (k: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${k}-01T00:00:00Z`));
const BUKAN_BERSIH = "Gaji, sewa, dan penyusutan hampir tidak dicatat di Accurate, jadi ini bukan laba bersih.";
export async function berkasPptx(hariIni: string, izin: ReadonlySet<string>, samar: boolean): Promise<Buffer> {
    const [r, p, k] = await Promise.all([ringkas(hariIni, izin), perkiraan(hariIni), isiKeputusan(hariIni)]), l = await laba(hariIni, r.bulan?.periode ?? "");
    const uang = (n: number) => (samar ? "Rp •••" : uangTeks(n)), persen = (n: number | null) => (n === null ? "-" : samar ? "•••%" : `${(n * 100).toLocaleString("id-ID", { maximumFractionDigits: 1 })}%`), ubah = (n: number) => `${n < 0 ? "berkurang" : "bertambah"} ${uang(Math.abs(n))}`, teks = (t: string) => (samar ? samarkan(t) : t);
    const slide: Slide[] = [], b = r.bulan, ramal = r.ramal, nilai = ramal?.koreksi?.nilai ?? ramal?.nilai;
    if (b) slide.push({ judul: `Untung ${bulan(b.periode)}`, kalimat: [`Penjualan sesudah retur ${uang(b.kini.bersih)}, untung kotor ${uang(b.kini.untung)} (${persen(b.kini.margin)}).`, `Sesudah biaya yang tercatat ${uang(b.kini.akhir)}.`,
        ...(b.dulu ? [`Dibanding bulan lalu pada hari kerja yang sama, untung kotor ${ubah(b.kini.untung - b.dulu.untung)}.`] : []), ...(ramal && nilai !== undefined ? [`Penjualan ${bulan(ramal.bulan)} diperkirakan ${uang(nilai)} sebelum retur, antara ${uang(ramal.rendah)} dan ${uang(ramal.tinggi)}${ramal.target ? `. Target ${uang(ramal.target)}${ramal.tanpaTarget ? `, ${ramal.tanpaTarget} divisi belum punya target` : ""}` : ""}.`] : [])], catatan: `Sampai ${tanggal(b.sampai)}. ${BUKAN_BERSIH}` });
    if (l.masa && l.sebab) slide.push({ judul: "Penyebab perubahannya", kalimat: [], tabel: { kolom: ["Penyebab", "Pengaruh ke untung sesudah biaya", "Paling berpengaruh"], kanan: [1], baris: l.sebab.filter((s) => Math.abs(s.nilai) >= 1).map((s) => [s.nama, `${s.nilai < 0 ? "-" : "+"}${uang(Math.abs(s.nilai))}`, s.isi.slice(0, 2).map((x) => x.nama).join(", ") || "-"]) }, catatan: "Jumlah semua baris sama dengan perubahan untung sesudah biaya yang tercatat." });
    if (l.masa && l.bulan.length > 1) slide.push({ judul: "Untung kotor tiap bulan", kalimat: [], batang: [...l.bulan].reverse().slice(-6).map((x) => ({ label: bulan(x.periode) + (x.periode === hariIni.slice(0, 7) ? ", berjalan" : ""), nilai: Math.max(0, x.untung), teks: uang(x.untung) })) });
    const perlu = r.divisi.filter((d) => d.masalah.length);
    slide.push({ judul: "Divisi yang perlu dilihat", kalimat: perlu.length ? [] : ["Tidak ada divisi yang melewati batas dalam 28 hari terakhir."], ...(perlu.length ? { tabel: { kolom: ["Divisi", "Kondisi", "Yang paling merugikan", "Untung kotor"], kanan: [3], baris: perlu.slice(0, 10).map((d) => [d.divisi, KONDISI[d.kondisi], teks(d.masalah[0].teks), uang(d.kini.untung)]) } } : {}), catatan: "28 hari terakhir dibanding 28 hari sebelumnya." });
    const target = p.rows.filter((x) => x.bulan === p.kini && x.divisi && x.target);
    if (target.length) slide.push({ judul: `Perkiraan penjualan ${bulan(p.kini)}`, kalimat: [], catatan: "Penjualan sebelum PPN dan sebelum retur.", tabel: { kolom: ["Divisi", "Sudah terjual", "Perkiraan", "Target", "Dibanding target"], kanan: [1, 2, 3, 4], baris: target.map((x) => { const n = x.koreksi?.nilai ?? x.nilai; return [x.divisi, uang(x.berjalan), uang(n), uang(x.target!), persen(n / x.target!)]; }) } });
    const jalan = k.rows.filter((x) => x.status === "berjalan");
    if (jalan.length) slide.push({ judul: "Keputusan yang berjalan", kalimat: [], tabel: { kolom: ["Keputusan", "Divisi", "Penanggung jawab", "Dievaluasi"], kanan: [], baris: jalan.map((x) => [teks(x.putusan), x.divisi || "Semua", x.pic, tanggal(x.evaluasi)]) } });
    return buatPptx({ judul: "Laporan manajemen", subjudul: [`Disiapkan ${tanggal(hariIni)}`, r.kepala.sampai ? `data Accurate sampai ${tanggal(r.kepala.sampai)}` : ""].filter(Boolean).join(", "), kaki: "CV. Surya Perkasa. Hanya untuk internal.", slide });
}
type Baris = (string | number | null)[];
/** Nominal ditulis sebagai angka, supaya bisa dijumlahkan lagi di Excel. */
export async function berkasExcel(hariIni: string): Promise<Buffer> {
    const [l, p, k] = await Promise.all([laba(hariIni, ""), perkiraan(hariIni), isiKeputusan(hariIni)]), wb = XLSX.utils.book_new(), masa = l.masa;
    const lembar = (nama: string, kolom: string[], rows: Baris[], atas: Baris[] = [], persen: readonly number[] = []) => {
        const ws = XLSX.utils.aoa_to_sheet([...atas, kolom, ...rows]);
        ws["!cols"] = kolom.map((h, i) => ({ wch: Math.min(50, Math.max(h.length + 2, ...rows.slice(0, 200).map((r) => (typeof r[i] === "number" ? 18 : String(r[i] ?? "").length + 2)))) }));
        for (let b = atas.length + 1; b <= atas.length + rows.length; b++) kolom.forEach((_, i) => { const s = ws[XLSX.utils.encode_cell({ r: b, c: i })] as XLSX.CellObject | undefined; if (s?.t === "n") s.z = persen.includes(i) ? "0.0%" : "#,##0"; });
        XLSX.utils.book_append_sheet(wb, ws, nama);
    };
    const KEL = Object.keys(KELOMPOK) as Kelompok[], judul = masa ? [[`Data Accurate sampai ${tanggal(l.kepala.sampai!)}`], [BUKAN_BERSIH], []] : [["Belum ada bulan yang terhitung"], []];
    lembar("Bulan ke bulan", ["Bulan", "Penjualan sebelum potongan", "Potongan di faktur", "Retur", "Penjualan bersih", "Harga pokok", "Untung kotor", "Untung kotor (%)", ...KEL.map((x) => KELOMPOK[x]), "Untung sesudah biaya yang tercatat"], l.bulan.map((x) => [bulan(x.periode), x.bruto, x.dpp - x.bruto, -x.retur, x.bersih, -(x.pokok - x.returPokok), x.untung, x.margin, ...KEL.map((g) => -(x.biaya[g] ?? 0)), x.akhir]), judul, [7]);
    if (masa) {
        const isi = [[`${tanggal(masa.dari)} sampai ${tanggal(masa.sampai)}`], []];
        lembar("Tiap divisi", ["Divisi", "Penjualan bersih", "Untung kotor", "Untung kotor (%)", "Biaya", "Untung sesudah biaya", "Penjualan bersih sebelumnya", "Untung kotor sebelumnya"], l.divisi.map((x) => [x.divisi, x.bersih, x.untung, x.margin, totalBiaya(x.biaya), x.akhir, x.dulu?.bersih ?? null, x.dulu?.untung ?? null] as Baris).concat(totalBiaya(l.sisaBagi) ? [["Tidak dibagi ke divisi", null, null, null, totalBiaya(l.sisaBagi), -totalBiaya(l.sisaBagi), null, null]] : []), isi, [3]);
        if (l.sebab) lembar("Penyebab", ["Penyebab", "Pengaruh ke untung sesudah biaya", "Paling berpengaruh"], l.sebab.map((s) => [s.nama, s.nilai, s.isi.map((x) => x.nama).join(", ")]), isi);
        lembar("Biaya", ["Akun", "Nama akun", "Kelompok", "Mengurangi untung", "Sebelumnya"], l.akun.map((x) => [x.akun, x.nama, KELOMPOK[x.kelompok], x.nilai, l.banding ? x.dulu : null]), isi);
        const tingkat: readonly Tingkat[] = ["principal", "toko", "sales", "kota", "barang"], per = await Promise.all(tingkat.map((t) => rinci(hariIni, masa.periode, t, "penjualan", "", 5000)));
        tingkat.forEach((t, i) => lembar(TINGKAT[t], ["Kode", "Nama", "Penjualan bersih", "Untung kotor", "Untung kotor (%)", "Retur", "Penjualan bersih sebelumnya", "Untung kotor sebelumnya"], (per[i]?.rows ?? []).map((x) => [x.kunci, x.nama, x.bersih, x.untung, x.margin, x.retur, x.dulu?.bersih ?? null, x.dulu?.untung ?? null]), [...isi.slice(0, 1), ...(t === "principal" || t === "barang" ? [["Untungnya perkiraan: harga pokok faktur dibagi ke barangnya menurut jumlah dan harga beli"]] : []), ...(per[i] && per[i]!.semua > per[i]!.rows.length ? [[`Hanya ${per[i]!.rows.length.toLocaleString("id-ID")} terbesar dari ${per[i]!.semua.toLocaleString("id-ID")}`]] : []), []], [4]));
    }
    lembar("Perkiraan", ["Bulan", "Divisi", "Sudah terjual", "Perkiraan", "Kalau lemah", "Kalau kuat", "Koreksi", "Alasan koreksi", "Target", "Tahun lalu"], p.rows.map((x) => [bulan(x.bulan), x.divisi || "Seluruh perusahaan", x.berjalan, x.nilai, x.rendah, x.tinggi, x.koreksi?.nilai ?? null, x.koreksi?.alasan ?? "", x.target, x.tahunLalu]));
    // Ukuran yang berupa persen ditulis beserta tandanya; angka polos dibulatkan jadi nol oleh format rupiah.
    const ukur = (x: (typeof k.rows)[number], n: number | null) => (n !== null && UKURAN[x.ukuran].satuan === "persen" ? `${(n * 100).toLocaleString("id-ID", { maximumFractionDigits: 1 })}%` : n);
    lembar("Keputusan", ["Masalah", "Divisi", "Keputusan", "Alasan", "Penanggung jawab", "Dinilai dari", "Saat diputuskan", "Target", "Sekarang atau saat dievaluasi", "Tanggal evaluasi", "Status", "Hasilnya"], k.rows.map((x) => [x.masalah, x.divisi || "Seluruh perusahaan", x.putusan, x.alasan, x.pic, UKURAN[x.ukuran].nama, ukur(x, x.saat.nilai), ukur(x, x.target), ukur(x, x.status === "berjalan" ? x.kini : x.hasil?.nilai ?? null), tanggal(x.evaluasi), HASIL[x.status], x.catatan ?? ""]));
    return XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true }) as Buffer;
}
