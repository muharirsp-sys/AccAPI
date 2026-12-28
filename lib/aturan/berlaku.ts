/*
 * Tujuan: Daftar aturan yang sudah berjalan di aplikasi (owner Q824, Q827). Nilainya dibaca dari setelan atau ketetapan yang benar-benar dipakai, tidak ditulis ulang di sini, jadi tidak bisa berbeda dengan yang berjalan.
 * Caller: app/api/aturan. Uji: ./aturan-pg.test.ts. Dependensi: setelan dan ketetapan tiap bagian. Main Functions: daftarBerlaku. Side Effects: baca saja.
 */
import { sql } from "drizzle-orm";
import { UMUR_PERANTARA } from "@/lib/buku/aturan";
import { muatSetelan as setelanBuku } from "@/lib/buku/setelan";
import { BATAS as BATAS_DANA } from "@/lib/dana/aturan";
import { TAHAP_INGAT } from "@/lib/dokumen/aturan";
import { BATAS_LEBIH_BAYAR, BATAS_PEMBULATAN } from "@/lib/finance-ui";
import { MERCHANDISING_AKTIF } from "@/lib/form-kontrol/constants";
import { AMBANG_OMZET, MIN_TRANSAKSI_SALES } from "@/lib/form-kontrol/item-super";
import { MAKS_HARI_PENGGANTI } from "@/lib/form-kontrol/pengganti";
import { RADIUS_M, TOLERANSI_AKURASI_M } from "@/lib/form-kontrol/radius";
import { HARI_KIRIM as KIRIM_TOKO, HARI_PENGAMAN, JARAK_BAWAAN } from "@/lib/form-kontrol/saran-stok";
import { SUSULAN_MAKS_HARI } from "@/lib/form-kontrol/susulan";
import { UBAH_PERSEN } from "@/lib/gaji/aturan";
import { GT_HITLIST_SKU, GT_HITLIST_OUTLET, gtHitlistMati } from "@/lib/gt-hitlist-npl";
import { HARI as HARI_GUDANG } from "@/lib/gudang/aturan";
import { baris, daftarAturan } from "@/lib/gudang/db";
import { muatSetelan as setelanHr } from "@/lib/hr/setelan";
import { getBranchNilaiJual, getGtAoTargetMode, getKonstantaBerlabel } from "@/lib/insentif-settings";
import { KONSTANTA_FIELDS } from "@/lib/insentif-konstanta";
import { BATAS as BATAS_KAS, IZIN_KAS_SEMUA } from "@/lib/kas/aturan";
import { muatSetelan as setelanKas } from "@/lib/kas/db";
import { GIRO_TENGGANG } from "@/lib/kasir/giro";
import { ALASAN_BUKA_MIN, batasKunci } from "@/lib/kasir/rekonsiliasi";
import { BUKA, PRIORITAS, PRIORITAS_SAH, TUTUP, durasi } from "@/lib/kasus/aturan";
import { KAMUS } from "@/lib/kpi/kamus";
import { LEWAT_BERAT_HARI, MASA_PENGECUALIAN_HARI, TARGET_MENIT } from "@/lib/kredit/aturan";
import { IZIN_MANAJEMEN_SEMUA } from "@/lib/manajemen/aturan";
import { muatSetelan as setelanManajemen } from "@/lib/manajemen/db";
import { HARI as HARI_NKA } from "@/lib/nka/aturan";
import { SLA_DAYS } from "@/lib/off-program-control/problematic";
import { DUPLICATE_THRESHOLD } from "@/lib/order-duplicate";
import { SELISIH_MIN } from "@/lib/payments-supervisor";
import { PELANGGAN_TERLINDUNGI } from "@/lib/pelanggan-terlindungi";
import { TOLERANSI_SELISIH } from "@/lib/pelunasan/alokasi";
import { NAIK_PERSEN } from "@/lib/pemasok/aturan";
import { BAWAAN } from "@/lib/pembelian/aturan";
import { muatAturan } from "@/lib/pembelian/db";
import { HARI_KIRIM } from "@/lib/pengiriman/aturan";
import { IZIN_PERIKSA, UJI, UJI_SAH, batasUji } from "@/lib/periksa/aturan";
import { muatSetelan as setelanPeriksa } from "@/lib/periksa/setelan";
import { HARI_WAKIL, MAKS_MASSAL } from "@/lib/persetujuan/aturan";
import { OWNER, PPN, TOLERANCE, TOLERANSI_NOTA } from "@/lib/principal-validation";
import { SUSULAN_HARI } from "@/lib/program-toko/aturan";
import { HARI_BERLAKU, HARI_BERLAKU_MAKS } from "@/lib/retur/aturan";
import { SERI_DIVISI } from "@/lib/retur-divisi";
import { sebabGalat } from "@/lib/sebab-galat";
import { MASA_HARI } from "@/lib/stok/aturan";
import { JARAK_JAUH_M } from "@/lib/supervisor-review/kontrak";
import { MENIT_SINGKAT } from "@/lib/supervisor-review/kontrol";
import { IZIN_UMUM_SEMUA } from "@/lib/umum/aturan";
import { muatSetelan as setelanUmum } from "@/lib/umum/dasar";
import type { Kelompok } from "./aturan";

/** `nilai` null = belum ditetapkan. `atur` = tempat mengubahnya; tanpa itu aturannya ditetapkan di dalam aplikasi. `usulan` = angka awal yang belum ditetapkan pimpinan. */
export type BarisBerlaku = { nama: string; nilai: string | null; ket: string; atur?: { label: string; href: string }; usulan?: true };
const rp = (n: number) => `Rp ${n.toLocaleString("id-ID")}`, hari = (n: number) => `${n.toLocaleString("id-ID")} hari`, persen = (n: number) => `${(Math.round(n * 1000) / 10).toLocaleString("id-ID")}%`, jam = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}.${String(m % 60).padStart(2, "0")}`;
const b = (nama: string, nilai: string | null, ket: string, atur?: BarisBerlaku["atur"], usulan?: true): BarisBerlaku => ({ nama, nilai, ket, ...(atur && { atur }), ...(usulan && { usulan }) });
const di = (label: string, href: string) => ({ label, href }), SEMUA_DIVISI = "Tiap divisi bisa punya angka sendiri. Yang tidak diisi memakai angka ini.";
type Per = Partial<Record<Kelompok, BarisBerlaku[]>>;

/** Tiap bagian dibaca sendiri: satu yang gagal tidak menghilangkan yang lain. `izin` menyembunyikan angka yang memang tertutup di layar asalnya. */
export async function daftarBerlaku(izin: ReadonlySet<string>, hariIni: string): Promise<{ isi: Record<Kelompok, BarisBerlaku[]>; gagal: string[] }> {
    const gagal: string[] = [], isi = { harga: [], kredit: [], persediaan: [], pembelian: [], pembayaran: [], klaim: [], retur: [], setuju: [], kpi: [], kunjungan: [], kasir: [], kasus: [], karyawan: [], dokumen: [], buku: [] } as Record<Kelompok, BarisBerlaku[]>;
    const boleh = (k: readonly string[]) => k.some((x) => izin.has(x)), manajemen = boleh(IZIN_MANAJEMEN_SEMUA);
    /** Angka yang layar asalnya tertutup bagi akun ini disebut ada, tanpa nilainya. */
    const nilai = (k: readonly string[], layar: string, n: string | null) => (n === null || boleh(k) ? n : `Nilainya hanya terbuka di ${layar}`);
    const bagian: [string, () => Promise<Per> | Per][] = [
        ["Promo", async () => {
            const [p] = await baris<{ aturan: number; surat: number }>(sql`SELECT count(*)::int AS aturan, count(DISTINCT surat_program)::int AS surat FROM promo_rule WHERE active AND (period_start IS NULL OR period_start <= ${hariIni}::date) AND (period_end IS NULL OR period_end >= ${hariIni}::date)`);
            return { harga: [b("Program promo yang berlaku hari ini", `${p.aturan.toLocaleString("id-ID")} aturan dari ${p.surat.toLocaleString("id-ID")} surat`, "Tiap aturan menyimpan surat asal, masa berlaku, dan cakupannya.", di("Aturan Promo", "/aturan-promo"))] };
        }],
        ["Harga", () => ({ harga: [
            b("Penanggung tiap kolom diskon", ([["distributor", "Distributor"], ["principal", "Principal"]] as const).map(([k, n]) => `${n}: kolom ${Object.keys(OWNER).filter((x) => OWNER[+x] === k).join(", ")}`).join(". "), "Dipakai saat memeriksa nota terhadap surat program."),
            b("PPN", persen(PPN), "Dipakai menghitung nilai sebelum pajak."), b("Selisih hitungan yang dianggap pembulatan", `${rp(TOLERANCE)} tiap baris, ${rp(TOLERANSI_NOTA)} tiap nota`, "Di atas itu selisihnya ditampilkan."),
            b("Order yang dianggap sama", persen(DUPLICATE_THRESHOLD), "Bagian isi order yang sudah pernah dipesan toko yang sama pada hari yang sama. Di atas itu diminta konfirmasi."),
            b("Barang Hit List yang lepas dari batas kredit", gtHitlistMati() ? "Sedang dimatikan" : `${GT_HITLIST_SKU.size.toLocaleString("id-ID")} barang di ${GT_HITLIST_OUTLET.size.toLocaleString("id-ID")} toko`, "Order yang seluruh isinya barang Hit List tidak ditahan batas piutang, kecuali tokonya sedang ditahan."),
        ] })],
        ["Kredit", () => ({ kredit: [
            b("Order yang diperiksa lintas principal", `Lewat batas umur ditambah ${hari(LEWAT_BERAT_HARI)}`, "Toko yang piutangnya di divisi lain sudah lewat sejauh ini masuk Pemeriksaan Kredit.", undefined, true), b("Target memeriksa kredit", `${TARGET_MENIT} menit kerja`, "Dihitung sejak ordernya masuk pemeriksaan."), b("Pengecualian kredit paling lama", hari(MASA_PENGECUALIAN_HARI), "Batas yang lebih panjang diubah lewat limit di Accurate."),
            b("Toko yang tidak boleh ditutup", `${PELANGGAN_TERLINDUNGI.length} toko`, "Limitnya tidak bisa diturunkan dari aplikasi ini, untuk semua divisi."),
        ] })],
        ["Batas piutang", async () => {
            const [p] = await baris<{ n: number }>(sql`SELECT count(*)::int AS n FROM customer WHERE NOT suspended AND credit_limit_enabled`);
            return { kredit: [b("Toko yang punya batas piutang", `${p.n.toLocaleString("id-ID")} toko`, "Batas nilai dan umur piutang tiap toko dibaca dari Accurate dan hanya diubah di sana.")] };
        }],
        ["Gudang", async () => { const a = await daftarAturan(), ke = di("Isi Gudang", "/gudang?bagian=atur"); return { persediaan: [
            b("Order yang mengurangi stok tersedia", hari(MASA_HARI), "Order lebih lama dari ini dan belum difakturkan tidak lagi dihitung."), b("Pengingat barang mendekati kedaluwarsa", `${hari(HARI_GUDANG.ingat)} sebelumnya`, SEMUA_DIVISI, ke), b("Barang menumpuk", `Stok cukup lebih dari ${hari(HARI_GUDANG.tumpuk)}`, SEMUA_DIVISI, ke),
            b("Divisi dengan aturan gudang sendiri", `${new Set(a.map((x) => x.divisi)).size} divisi`, "Termasuk barang yang wajib dicatat tanggal kedaluwarsa atau nomor batch.", ke), b("Hitung ulang stok", `Tiap ${hari(HARI_GUDANG.hitungUlang)}`, "Barang yang lebih lama tidak dihitung muncul di daftar hitung."), b("Barang dalam perjalanan antar gudang", hari(HARI_GUDANG.dijalan), "Yang sudah selama ini atau lebih lama diberi tanda untuk diperiksa."),
        ] }; }],
        ["Pembelian", async () => { const a = await muatAturan(), ke = di("Pembelian", "/pembelian"); return { pembelian: [
            b("Jarak antar pesanan", hari(BAWAAN.kebutuhan), "Menentukan banyaknya saran pembelian."), b("Lama kirim pemasok", hari(BAWAAN.kirim), "Dipakai bila lama kirim pemasoknya belum diketahui.", ke), b("Stok pengaman", hari(BAWAAN.pengaman), `Dipakai sampai usulan untuk divisinya disahkan. Paling banyak ${hari(BAWAAN.pengamanMaks)}.`, ke),
            b("Aturan khusus divisi atau pemasok", `${a.size} aturan`, "Lama kirim, stok pengaman, dan minimum pesanan yang diisi petugas.", ke), b("Stok berlebih", `Cukup lebih dari ${hari(BAWAAN.berlebih)}`, `Saran retur ke pemasok menyisakan stok untuk ${hari(BAWAAN.sisaRetur)}.`), b("Pesanan yang dianggap masih di jalan", hari(BAWAAN.po), "PO Accurate yang lebih lama dari ini tidak lagi dihitung."),
        ] }; }],
        ["Pembayaran", async () => { const k = await setelanKas(), ke = di("Kas dan Bank", "/kas-bank"); return { pembayaran: [
            b("Lebih bayar yang dicatat otomatis", `Sampai ${rp(BATAS_LEBIH_BAYAR)} tiap faktur`, "Kelebihannya dijurnal. Di atas itu pelunasannya ditolak supaya diperiksa."), b("Kurang bayar yang dianggap pembulatan", `Sampai ${rp(BATAS_PEMBULATAN)} tiap faktur`, "Di atas itu sisanya harus dijelaskan dengan potongan."), b("Beda nilai invoice dan LPB yang diberi tanda", `Mulai ${rp(SELISIH_MIN)}`, "Di bawah itu dianggap pembulatan."),
            b("Saldo paling sedikit di rekening", nilai(IZIN_KAS_SEMUA, "Kas dan Bank", k.minimum === null ? null : rp(k.minimum)), "Dipakai Kas dan Bank untuk mengingatkan sebelum uangnya kurang.", ke), b("Konfirmasi saldo rekening", `Tiap ${hari(BATAS_KAS.konfirmasi)}`, "Saldo yang lebih lama diminta diperbarui."), b("Utang yang diduga sudah dibayar", `Lewat jatuh tempo ${hari(BATAS_KAS.utangLama)}`, "Dipisahkan dari perkiraan kas sampai diperiksa."),
        ] }; }],
        ["Klaim", () => ({ klaim: [
            b("Batas waktu persetujuan OFF Program", `${hari(SLA_DAYS.smApproval)} kerja tiap langkah`, `Perbaikan pengajuan ${hari(SLA_DAYS.revisionAfterReturn)} kerja, pembayaran sesudah batas klaim ${hari(SLA_DAYS.paymentAfterDeadline)} kerja.`), b("Dana yang hampir habis masa pakainya", `${hari(BATAS_DANA.hampir)} sebelumnya`, "Muncul sebagai pengingat di Dana Marketing."), b("Beda tanggal dengan laporan principal", `Sampai ${hari(BATAS_DANA.bedaHari)}`, "Masih dianggap transaksi yang sama."),
            b("Bukti program toko yang menyusul", `Sampai ${hari(SUSULAN_HARI)} sesudah masanya`, "Sesudah itu buktinya tidak diterima lagi."),
        ] })],
        ["Retur", () => ({ retur: [b("Jumlah yang bisa diretur toko", "Otomatis dari riwayat", "Yang pernah diambil dikurangi yang sudah diretur dan yang masih diproses, tiap toko, divisi, dan barang. Admin masih bisa menolaknya sebelum surat retur terbit."), b("Masa berlaku persetujuan retur", hari(HARI_BERLAKU), `Bisa diperpanjang petugas, paling lama ${hari(HARI_BERLAKU_MAKS)}.`, undefined, true), b("Retur dikunci tiap divisi", `${Object.keys(SERI_DIVISI).length} seri nomor`, "Divisi retur dibaca dari seri nomornya, jadi retur satu divisi tidak bisa memotong nota divisi lain.")] })],
        ["Persetujuan", async () => { const s = await setelanUmum(), ke = di("Urusan Umum", "/umum?bagian=atur"); return { setuju: [
            b("Pembelian kantor yang cukup disetujui petugas", nilai(IZIN_UMUM_SEMUA, "Urusan Umum", s.batas === null ? null : `Sampai ${rp(s.batas)}`), "Di atas itu butuh persetujuan pimpinan.", ke), b("Pembelian kantor mendesak", nilai(IZIN_UMUM_SEMUA, "Urusan Umum", s.batasMendesak === null ? null : `Sampai ${rp(s.batasMendesak)}`), "Batas untuk pembelian yang ditandai mendesak.", ke), b("Pembelian yang butuh beberapa penawaran", nilai(IZIN_UMUM_SEMUA, "Urusan Umum", s.tawar ? `Mulai ${rp(s.tawar.dari)}, minimal ${s.tawar.jumlah} penawaran` : null), "Penawarannya dibandingkan sebelum dipilih.", ke),
            b("Penunjukan pengganti", `Paling lama ${hari(HARI_WAKIL)}`, "Berakhir sendiri, atau saat izin orang yang diwakili dicabut."), b("Menyetujui banyak sekaligus", `Paling banyak ${MAKS_MASSAL}`, "Hanya untuk pengajuan yang tidak menyangkut uang."),
        ] }; }],
        ["KPI", async () => { const [mode, k, jual] = await Promise.all([getGtAoTargetMode(), getKonstantaBerlabel(), getBranchNilaiJual()]), ke = di("Pengaturan Insentif", "/insentif-sales/pengaturan"); return { kpi: [
            b("Angka hitungan insentif", k.konstantaSumber === "gagal_baca" ? null : `${KONSTANTA_FIELDS.length} angka`, "Nominal dan syaratnya hanya tampil di Pengaturan Insentif.", ke), b("Target toko aktif GT", mode === "file" ? "Dari berkas target" : "240 toko", "Dipakai menghitung insentif Sales GT.", ke), b("Divisi yang insentifnya dari nilai jual", `${jual.length} divisi`, "Divisi lain memakai nilai sebelum pajak.", ke),
            b("Item Super", `Barang yang membentuk ${persen(AMBANG_OMZET)} penjualan`, `Dihitung ulang tiap malam dari faktur Accurate. Daftar tiap Sales dipakai bila ia punya minimal ${MIN_TRANSAKSI_SALES} transaksi.`), b("Arti dan cara hitung KPI", `${KAMUS.length} KPI`, "Rumus, sumber, dan versinya ada di Kamus KPI.", di("Kamus KPI", "/kamus-kpi")),
        ] }; }],
        ["Kunjungan", () => ({ kunjungan: [
            b("Jarak absen di toko", `${RADIUS_M.fix} meter`, `Untuk toko yang titiknya sudah pasti. Yang masih diperiksa ${RADIUS_M.validasi} meter, ditambah ketelitian GPS paling banyak ${TOLERANSI_AKURASI_M} meter.`), b("Kunjungan jauh dari toko", `Lebih dari ${JARAK_JAUH_M} meter`, "Diberi tanda di Supervisor Review."), b("Kunjungan singkat", `Kurang dari ${MENIT_SINGKAT} menit`, "Diberi tanda di Supervisor Review."),
            b("Saran jumlah order", `Jarak kunjungan ditambah ${hari(KIRIM_TOKO + HARI_PENGAMAN)}`, `Toko tanpa jadwal dianggap dikunjungi tiap ${hari(JARAK_BAWAAN)}.`), b("Kunjungan yang terkirim terlambat", `Sampai ${hari(SUSULAN_MAKS_HARI)}`, "Lebih lama dari itu dicatat lewat formulir manual."), b("Sales pengganti", `Paling lama ${hari(MAKS_HARI_PENGGANTI)}`, "Tiap penunjukan berakhir sendiri."), b("Langkah merchandising", MERCHANDISING_AKTIF ? "Dipakai" : "Tidak dipakai", "Langkah foto rak saat kunjungan."),
            b("Barang harus sampai ke toko", `${HARI_KIRIM} hari kerja`, "Dihitung sejak tanggal fakturnya. Lebih dari itu diberi tanda terlambat."), b("Toko NKA perlu dicek", `Tiap ${hari(HARI_NKA.cek)}`, `Tanpa faktur ${hari(HARI_NKA.tanpaFaktur)} atau kontraknya habis dalam ${hari(HARI_NKA.kontrak)} juga diberi tanda.`, undefined, true),
        ] })],
        ["Kasir", () => ({ kasir: [
            b("Kasir ditutup sendiri", new Date(batasKunci(hariIni).getTime() + 28_800_000).toISOString().slice(11, 16).replace(":", "."), `WITA. Membukanya lagi harus beralasan, minimal ${ALASAN_BUKA_MIN} huruf.`), b("Selisih pelunasan yang dianggap cocok", `Sampai ${rp(TOLERANSI_SELISIH)}`, "Di atas itu diperiksa orang."), b("Giro tanpa kabar bank", `${hari(GIRO_TENGGANG)} kerja sesudah jatuh tempo`, "Sesudah itu muncul sebagai peringatan."),
        ] })],
        ["Kasus", () => ({ kasus: [b("Jam kerja penghitung batas waktu", `${jam(BUKA)} sampai ${jam(TUTUP)}`, "WITA, hari kerja menurut kalender kerja."), ...PRIORITAS_SAH.map((k) => b(`Kasus ${PRIORITAS[k].label.toLowerCase()}`, `Ditanggapi ${durasi(PRIORITAS[k].respons)}, selesai ${durasi(PRIORITAS[k].selesai)}`, "Target menanggapi sudah ditetapkan. Target selesai masih angka awal.", undefined, true))] })],
        ["Karyawan", async () => { const s = await setelanHr(), ke = di("Karyawan", "/karyawan"); return { karyawan: [
            b("Jatah cuti setahun", s.jatahCuti === null ? null : hari(s.jatahCuti), `Mulai berhak sesudah ${s.cutiBulanMulai} bulan bekerja.`, ke), b("Tempat absen kantor", s.kantor.length ? `${s.kantor.length} tempat` : null, "Titik dan jaraknya diisi HRD.", ke), b("Pengingat kontrak karyawan", s.ingat.length ? `${s.ingat.join(", ")} hari sebelumnya` : null, "Dikirim ke HRD di layar Karyawan.", ke),
            b("Perubahan penghasilan yang harus dijelaskan", `${UBAH_PERSEN}% atau lebih`, "Dibandingkan dengan gajian sebelumnya."),
        ] }; }],
        ["Dokumen", () => ({ dokumen: [b("Pengingat dokumen hampir habis", `${TAHAP_INGAT.join(", ")} hari sebelumnya`, "Untuk kontrak, izin, dan langganan."), b("Harga pemasok naik", `${NAIK_PERSEN}% atau lebih`, "Dibandingkan dengan harga biasanya dari pembelian sebelumnya, dan harus dijelaskan.")] })],
        ["Pemeriksaan", async () => { const ke = di("Pemeriksaan", "/pemeriksaan"); if (!izin.has(IZIN_PERIKSA.lihat)) return { buku: [b("Pemeriksaan otomatis", `${UJI_SAH.length} pemeriksaan`, "Yang diperiksa dan batasnya hanya terbuka di layar Pemeriksaan.", ke)] }; const s = await setelanPeriksa(); return { buku: UJI_SAH.map((k) => { const x = batasUji(k), n = s.batas[k]; return b(UJI[k].nama, s.mati.includes(k) ? "Dimatikan" : x && n !== undefined ? ("uang" in x && x.uang ? rp(n) : n.toLocaleString("id-ID")) : "Diperiksa", x ? `${x.nama}.` : UJI[k].kenapa, ke); }) }; }],
        ["Tutup Buku", async () => { const s = await setelanBuku(), ke = di("Tutup Buku", "/tutup-buku"); return { buku: [b("Syarat mengesahkan bulan", `${Object.keys(s.syarat).length + s.orang.length} syarat`, "Yang dihitung sendiri dan yang dinyatakan orang.", ke), b("Sisa di akun perantara", `Paling lama ${hari(UMUR_PERANTARA)}`, `${Object.keys(s.perantara).length} akun dipantau. Tiap akun bisa punya batas sendiri.`, ke)] }; }],
        ["Manajemen", async () => { if (!manajemen) return {}; const s = await setelanManajemen(); return { harga: [b("Batas untung kotor tiap divisi", Object.keys(s.batas).length ? `${Object.keys(s.batas).length} divisi sudah diisi` : null, "Divisi yang untungnya di bawah batas ini diberi tanda.", di("Manajemen", "/manajemen"))] }; }],
    ];
    const hasil = await Promise.all(bagian.map(async ([nama, f]) => { try { return await f(); } catch (e) { gagal.push(nama); console.error("[aturan] baca", nama, sebabGalat(e)); return {}; } }));
    for (const h of hasil) for (const [k, rows] of Object.entries(h)) isi[k as Kelompok].push(...rows!);
    return { isi, gagal };
}
