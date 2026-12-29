/*
 * Tujuan: SUMBER TUNGGAL daftar permission key valid untuk Dynamic RBAC (Fase 2/4 — Opsi A).
 * Caller: lib/rbac/resolve.ts (guard route), UI admin RBAC (P6), registry.test.ts (guard test).
 * Main Functions: PERMISSION_REGISTRY, allPermissionKeys, isValidPermissionKey, CAPABILITY_KEYS, moduleAllOn, toggleModuleKeys.
 * Side Effects: Tidak ada; pure registry permission in-memory.
 * Dependensi: TIDAK ADA (pure data) — sengaja bebas import agar bisa di-test di mana saja.
 * Catatan: permission baru = tambah action di sini → otomatis terbaca RBAC. Default-deny:
 *   key yang TIDAK ada di registry ditolak; test-guard gagal kalau route pakai key tak terdaftar.
 *   `moduleActions` di lib/rbac.ts tetap ada untuk preset legacy selama transisi.
 */

// module -> daftar action valid. Permission key = `${module}.${action}`.
export const PERMISSION_REGISTRY = {
    dashboard: ["view"],
    api_wrapper: ["view", "execute"],
    // Order Masuk internal. Tanpa pendaftaran di sini, Access Group TIDAK BISA memberi
    // izin ini (registry adalah satu-satunya daftar key yang boleh disimpan) — jadi
    // modulnya hanya bisa dipakai admin. Ketinggalan saat modul order dibuat.
    // resolve_unknown (S6-0d E6/D-17, owner 9 Okt 2026) = selesaikan faktur antrean TIDAK PASTI
    //   (Tetapkan terposting / tidak terposting, wajib hasil pencarian + alasan). Kunci kapabilitas:
    //   order.edit TIDAK memberinya dan centang modul tidak menyalakannya; IT Support menambahkan ke grup.
    // robot_dome (owner 3 Des 2026) = saklar/jam/"Jalankan sekarang" robot Heinz yang MENULIS di Dome (setujui kredit, approve, load
    //   plan, terbitkan invoice). Kunci kapabilitas: order.create/edit tidak memberinya; admin memegangnya, grup lain dicentang satu-satu.
    order: ["view", "create", "edit", "export", "resolve_unknown", "robot_dome"],
    // Order Sales (Web Sales). SENGAJA terpisah dari `order`: `order.create` membuka
    // POST /orders internal yang menerima harga dari klien, sedangkan sales hanya boleh
    // mengirim kode/satuan/jumlah. Akun sales cukup `websales.view` + `websales.create`.
    websales: ["view", "create"],
    payments: ["view", "create", "edit", "update", "delete", "upload", "export", "submit"],
    sppd: ["view", "edit_settings", "upload_excel", "generate", "download"],
    // Aksi yang MEMBUKA kiriman ulang ke Accurate (owner D-14/D-15/D-18, 2026-09-30) = kewenangan Finance,
    //   satu kunci per kapabilitas (tidak saling menggantikan, ditegakkan backend):
    //   resolve_unknown    = selesaikan attempt purchase-payment sending/unknown (D-14);
    //   override_duplicate = override blok duplikat sales-receipt (D-18);
    //   repost_payment     = reopen/repost purchase-payment posted yang dihapus/void di Accurate (D-15,
    //                        belum ada route — menunggu ADR-004).
    //   retry_post = kunci lama; TIDAK memberi satu pun kapabilitas di atas (tidak ditegakkan, lihat D-01).
    finance: ["view", "approve", "transfer", "upload_proof", "post_accurate", "retry_post", "export", "update", "resolve_unknown", "override_duplicate", "repost_payment"],
    principles: ["view", "upload", "delete"],
    master_barang: ["view", "create", "upload", "edit", "generate", "export", "manage"],
    summary: ["view", "upload", "generate", "email", "export", "edit", "update"],
    reconciliation: ["view", "run", "manage"],
    // S7-1b (AM-042, D-01 §D): create/update/export DIPENSIUNKAN (KUNCI_PENSIUN di bawah) — diganti kunci granular; approve ikut di
    //   S7-3 (profil Beranda dari ★ grup utama, PK-O2; persetujuan SM = sm_approve/sm_return).
    off_program_control: [
        "view",
        // workflow granular (mirror OffAction) — chain SPV→SM→Claim→OM→Finance:
        "create_batch", "edit_returned_batch", "submit_batch", "sm_approve", "sm_return",
        "claim_review", "claim_final", "om_approve", "om_cancel", "finance_payment",
        "submit_refund", "audit_read", "audit_export", "audit_correct", "period_close",
        "period_unlock", "discount_view", "discount_manage",
        // Owner 3 Nov 2026: item Potong Tagihan dicatat Incaso (nomor faktur), bukan Keuangan; salesman memantau pengajuan principalnya.
        "potong_tagihan", "pantau_sales",
    ],
    // tax_review (owner 6 Nov 2026) = tim Tax memutus berkas klaim ber-PPN/PPh sebelum dokumennya dibuat. KAPABILITAS: centang modul Claim Workflow tidak
    //   memberinya. Pengelola klaim dan Admin tetap ditolak server walau tercentang (lib/claim-workflow/tax alasanBukanPemeriksa). Grup "Tax" lewat
    //   docs/handover/RBAC_PRESET_CLAIM_TAX.sql.
    claim_workflow: ["view", "create", "edit", "update", "submit", "approve", "export", "tax_review"],
    // S7-1b: create_user/edit_user/delete_user/set_role/set_permission DIPENSIUNKAN -> users.manage (KUNCI_PENSIUN).
    users: ["view", "manage"],
    // Modul yang sebelumnya TIDAK terdaftar di RBAC (temuan Fase 3 — page-guard gap):
    // NOO toko baru (owner 13 Okt 2026, P2 + keputusan 13 Okt malam): noo_setujui = setujui/tolak NOO dalam cakupan (SPV tim, SM atas SPV
    //   bawahannya, grup Admin); SPV/SM pemegangnya juga melihat KTP lengkap NOO timnya. noo_ktp = lihat KTP lengkap semua NOO (grup Admin;
    //   KAPABILITAS, tiap buka dicatat kontrol_audit_log). noo_tautkan = tautkan NOO ke pelanggan Accurate (HANYA grup Admin; KAPABILITAS —
    //   form_kontrol.manage milik Manager/Admin Sales tidak cukup). Ke grup lewat docs/handover/RBAC_PRESET_NOO.sql.
    // lokasi_bebas (owner 12 Des 2026) = check-in/check-out kunjungan di luar lokasi toko: GPS tidak wajib, radius tidak diperiksa, koordinat
    //   tidak disimpan (lib/form-kontrol/gps.ts IZIN_LOKASI_BEBAS). KAPABILITAS, hanya grup Admin.
    // noo_pajak (owner 29 Des 2026) = memeriksa KTP toko baru yang sudah lolos SPV, untuk grup Tax; KAPABILITAS karena membuka KTP.
    form_kontrol: ["view", "submit", "manage", "noo_setujui", "noo_ktp", "noo_tautkan", "noo_pajak", "lokasi_bebas"],
    // view          = boleh membuka halaman & membaca angkanya (dipakai semua GET modul ini)
    // view_dashboard= tab Dashboard SM. Terpisah dari `view` supaya Finance yang cuma
    //                 memverifikasi pembayaran tidak ikut melihat layar performa tim.
    // view_all      = lihat seluruh perusahaan tanpa identitas hierarki. Kodenya sudah
    //                 menerima key ini sejak 2026-08-29 (LIHAT_SEMUA_KEYS di
    //                 lib/insentif-hierarchy-scope) dan grup Manager sudah memakainya
    //                 di produksi; pendaftarannya di sini sempat tertunda.
    insentif_sales: [
        "view", "view_dashboard", "view_all", "manage", "upload_target", "upload_progress",
        "input_support", "manage_payment", "manage_hierarchy",
    ],
    // History Penjualan (cascade No Faktur -> Detail). manage = upload/import CSV e-Faktur.
    sales_history: ["view", "export", "manage"],
    // Laporan Harian per SPV/SM (upload FIX -> feed dashboard + email). send = kirim email (gated); manage = ubah mapping penerima.
    laporan_harian: ["view", "upload", "send", "manage"],
    // Rekapan Nota (wave-based picking). print = cetak lembar picking/TTF;
    // approve_takeout = melepas nota dari wave (butuh persetujuan gudang, Q9).
    rekapan_nota: ["view", "manage", "print", "approve_takeout"],
    // kirim (S6e-2, owner #5 10 Okt 2026) = kirim pelunasan (sales-receipt) ke Accurate. Ditegakkan server di
    //   /api/proxy cabang tulis sales-receipt dan /api/idempotency/lock non-pratinjau (api_wrapper.execute tidak diminta dan tidak
    //   cukup). Tulis Konsol lain lewat /api/proxy = api_wrapper.execute + katalog Konsol (S7-1b, AM-024; GET baca = sesi app).
    //   Belum ada di preset grup mana pun — IT Support menambahkannya ke grup pengirim (D-17).
    pelunasan: ["kirim"],
    // Kasir ↔ Incaso (K1a BL-59, owner 11 Okt 2026). catat = catat/koreksi setoran + jelaskan selisih; tutup = tutup hari;
    //   buka = buka kembali hari terkunci (alasan tercatat) — kunci KAPABILITAS untuk OM/Admin (CAPABILITY_KEYS). Kasir/Incaso tidak
    //   memegang buka (D-01). Ke grup lewat docs/handover/RBAC_PRESET_KASIR.sql (sesudah RBAC_PRESET_BL37.sql S7-1).
    //   tutup_accounting = menyatakan bagian Accounting selesai di Penutupan Hari (P0.4 4B); kapabilitas, dicentang satu per satu.
    kasir: ["view", "catat", "tutup", "buka", "tutup_accounting"],
    // Supervisor Review (owner 16 Okt 2026; spec docs/superpowers/specs/2026-10-16-supervisor-review-design.md §3.4): ringkasan harian per
    //   salesman + rincian kunjungan + peta, cakupan hierarki (resolveScope). Ke grup SPV/SM/Manager/Admin lewat
    //   docs/handover/RBAC_PRESET_SUPERVISOR_REVIEW.sql (sesudah image).
    supervisor_review: ["view"],
    // Pusat Pemulihan (owner 23 Des 2026): halaman, formulir kosong, dan gangguan yang berjalan terbuka untuk semua akun. isi = cetak bernomor dan
    //   catat isi formulir; periksa = putusan hasil (pemeriksa bukan pencatat); kelola = buka, pulihkan, dan tutup gangguan resmi.
    pemulihan: ["isi", "periksa", "kelola"],
    // Persetujuan promo (owner Q795A-C): sm = langkah Sales Manager; accounting = langkah terakhir, aturannya langsung masuk gerbang faktur, dan
    //   melanjutkan program yang dihentikan. Mengajukan = summary.edit. Aturan lengkap: lib/promo-persetujuan.ts.
    persetujuan_promo: ["sm", "accounting"],
    // Kasus antarbagian (P1.5, owner Q37-Q53): satu kunci per divisi penanggung jawab; atur = kepala bagian/Manager (semua kasus, petugas dan pengganti,
    //   pengecualian dokumen, menyalakan pemeriksaan). Aturan lengkap: lib/kasus/aturan.ts periksaAksi.
    kasus: ["jks", "master", "order", "promo", "incaso", "finance", "distribusi", "sales", "pembelian", "atur"],
    // Kamus KPI (P0.6, owner Q285-Q294): definisinya terbuka untuk semua akun. lihat = angka rekonsiliasi SELURUH perusahaan; sahkan_finance = definisi nilai uang dan
    //   menerbitkan laporan; sahkan_sales = definisi distribusi dan aktivitas. Tidak satu pun menyentuh insentif.
    kpi: ["lihat", "sahkan_finance", "sahkan_sales"],
    // Pusat Barang (P1.2, owner Q94, Q99, Q160, Q1157): lihat = seluruh halaman; usul = barang sementara, kemasan, dan rencana ganti nama; sahkan = Admin Master (identitas
    //   barang, mapping); relasi = BD (katalog dan hubungan komersial); gudang = hasil cek fisik kemasan lama; ganti_nama = menulis nama baru ke Accurate.
    pusat_barang: ["lihat", "usul", "sahkan", "relasi", "gudang", "ganti_nama"],
    // SuPer AI (P1.3): bertanya terbuka untuk semua akun, datanya mengikuti izin akun itu. kelola = kuota token dan sakelar tiap fitur; panduan = menulis dan mengesahkan SOP,
    //   memeriksa laporan jawaban.
    super_ai: ["kelola", "panduan"],
    // Pelanggan 360 (P1.6, owner Q10, Q63-Q67): lihat = toko di divisi menurut penugasan akun (Sales, SPV, SM); semua_divisi = seluruh divisi dan hasil peluang (BD, Owner,
    //   Finance); sahkan_toko = petugas yang mengesahkan beberapa kode sebagai satu toko, tanpa melihat nilai transaksinya.
    pelanggan: ["lihat", "semua_divisi", "sahkan_toko"],
    // Pengiriman (owner Q174-Q190): lihat = petugas yang memantau; atur = menyusun perjalanan, membetulkan, dan menutup; driver = bukti dari toko untuk perjalanannya sendiri;
    //   gudang = menghitung barang kembali, nota asli, dan barang retur. Uang COD = kasir.catat, nota asli ke Incaso = pelunasan.kirim (lib/pengiriman/aturan).
    pengiriman: ["lihat", "atur", "driver", "gudang"],
    // Stok yang bisa dipesan (owner Q168, Q1064, Q1065): lihat = semua divisi, perkiraan penjualan hilang, dan SO lama; atur = menahan barang dan melepas order yang tidak jadi.
    //   Tanpa izin ini, Sales dan Admin Order tetap melihat sisa barang di formulir order dan di halaman Stok (lib/stok/aturan IZIN_STOK_HALAMAN).
    stok: ["lihat", "atur"],
    // Pemeriksaan kredit (owner Q1025, Q1061-Q1063): lihat = piutang satu toko di SEMUA principal; putus = Credit Control, memutus pengajuan dan memberi pengecualian;
    //   periksa_bukti = Admin Collection. Memastikan uangnya masuk = kasir.catat, pelunasan.kirim, atau finance.update (lib/kredit/aturan). Tanpa izin ini, Admin Order hanya tahu ada risiko.
    kredit: ["lihat", "periksa_bukti", "putus"],
    // Kewajiban program per toko (owner Q1092, Q217, Q1018): lihat = program di divisi tugasnya (SPV, SM); kelola = Admin Promo, membuat program dan pesertanya; periksa = menerima atau
    //   menolak bukti (bukan yang mengirimnya). Sales mengirim bukti dari kunjungannya tanpa izin tambahan. Aturan lengkap: lib/program-toko/aturan.ts.
    program_toko: ["lihat", "kelola", "periksa"],
    // Materi jualan (owner Q61): tulis = menyusun jawaban keberatan toko dari materi principal; sahkan = menerima, menolak, atau mencabut (bukan penulisnya).
    //   Sales membaca materi principalnya dari layar kunjungan tanpa izin tambahan. Aturan lengkap: lib/keberatan/aturan.ts.
    materi_jualan: ["tulis", "sahkan"],
    // Alur toko NKA (owner Q1154): lihat = jaringan toko di divisi tugasnya; kelola = Supervisor NKA dan BD, mengatur jaringan, gudang, outlet, dan urusan kantor pusat; sahkan = memeriksa
    //   hubungan kode Accurate (bukan yang menghubungkannya); cek = mengecek outlet dari ponsel. Aturan lengkap: lib/nka/aturan.ts.
    nka: ["lihat", "kelola", "sahkan", "cek"],
    // Isi gudang (owner Q148-Q173): lihat = stok, tanggal kedaluwarsa, dan riwayat barang (SM, Pembelian, PIC principal); catat = petugas gudang, tidak melihat jumlah stok supaya hitungannya jujur;
    //   atur = Kepala Gudang: rak, putusan barang bermasalah, selisih LPB, dan jadwal hitung; setuju = Accounting menyetujui selisih stok. Aturan lengkap: lib/gudang/aturan.ts.
    gudang: ["lihat", "catat", "atur", "setuju"],
    // Pembelian barang dagangan (owner Q442-Q467): lihat = saran beli, pesanan, dan PO; catat = mencatat pesanan, jawaban principal, dan pasangan LPB; atur = aturan beli, stok pengaman, dan target principal;
    //   harga = harga beli, nilai pesanan, dan margin (Q464: jangan diberikan ke Sales). Aturan lengkap: lib/pembelian/aturan.ts.
    pembelian: ["lihat", "catat", "atur", "harga"],
    // Kas dan Bank (owner Q109-Q112, Q304-Q314): lihat = posisi uang, arus kas, dan modal kerja (manajemen); catat = petugas Finance: konfirmasi saldo, impor rekening koran, pasangan mutasi, biaya rutin;
    //   atur = Kepala Finance: saldo minimum dan akun yang dihitung. Aturan lengkap: lib/kas/aturan.ts.
    kas: ["lihat", "catat", "atur"],
    // Dana Marketing (owner Q241-Q247): lihat = saldo dana tiap principal (manajemen); catat = petugas Promo: sumber dana, dana masuk, pilihan sumber, laporan principal, dan permintaan pindah;
    //   setuju = OM atau Finance: koreksi, pemindahan yang diminta orang lain, dan izin membayar saat dana kurang. Aturan lengkap: lib/dana/aturan.ts.
    dana: ["lihat", "catat", "setuju"],
    // Profil Principal (owner Q248-Q258): lihat = profil, perbandingan, dan bahan rapat tanpa harga beli; angka = untung, utang, harga beli, dan bahan negosiasi (jangan diberikan ke Sales);
    //   catat = kesepakatan dan janji; atur = Kepala Finance mengesahkan cara membagi biaya. Aturan lengkap: lib/profil-principal/aturan.ts.
    profil_principal: ["lihat", "angka", "catat", "atur"],
    // Manajemen (owner Q267-Q284, Q295-Q342): lihat = laba, perkiraan, keputusan, dan simulasi (pimpinan); catat = petugas anggaran, tidak melihat laba; setuju = memutuskan anggaran dan mencatat keputusan;
    //   atur = batas untung, cara membagi biaya, dan koreksi perkiraan. setuju dan atur ikut melihat laba. Aturan lengkap: lib/manajemen/aturan.ts.
    manajemen: ["lihat", "catat", "setuju", "atur"],
    // Tutup Buku (owner Q552-Q586): lihat = saldo akun, pencocokan, dan jurnal; catat = Accounting: penjelasan selisih, pernyataan syarat, pemeriksaan jurnal, rancangan koreksi, dan pengajuan; setuju = Kepala Accounting:
    //   mengesahkan, mengembalikan, dan membuka lagi; atur = penanggung jawab syarat dan akun perantara. Aturan lengkap: lib/buku/aturan.ts.
    buku: ["lihat", "catat", "setuju", "atur"],
    // Pemeriksaan (owner Q587-Q633): lihat = hasil dan laporan (Owner, Direksi); catat = Internal Audit; tanggapi = penanggung jawab bagian, hanya melihat temuan yang ditugaskan kepadanya; rahasia = temuan sensitif;
    //   atur = batas pemeriksaan otomatis, risiko, dan kewajiban. Bagian yang diperiksa tidak bisa menutup temuannya sendiri. Aturan lengkap: lib/periksa/aturan.ts.
    periksa: ["lihat", "catat", "tanggapi", "rahasia", "atur"],
    // Karyawan (owner Q343-Q371, Q438): lihat = daftar, susunan, kehadiran, dan pengajuan tanpa data pribadi; kelola = petugas HRD; pribadi = data pribadi dan dokumen; hadir = petugas kehadiran; aduan = penerima
    //   pengaduan yang ditunjuk; atur = lokasi kantor, jam kerja, jatah cuti, dan contoh surat. pribadi dan aduan = kunci kapabilitas. Halaman Saya terbuka untuk semua akun. Aturan lengkap: lib/hr/aturan.ts.
    karyawan: ["lihat", "kelola", "pribadi", "hadir", "aduan", "atur"],
    // Gaji (owner Q372-Q384, Q395-Q404): lihat = nominal semua orang; kelola = penyusun; periksa = pemeriksa dan yang memasukkan insentif; sahkan = pengesah cara hitung, nilai, dan gaji; unduh = Excel bernominal; bayar = mencatat
    //   pembayaran. Semuanya kunci kapabilitas. Slip milik sendiri terbuka di Halaman Saya tanpa izin ini. Aturan lengkap: lib/gaji/aturan.ts.
    gaji: ["lihat", "kelola", "periksa", "sahkan", "unduh", "bayar"],
    // Penilaian (owner Q385-Q394): lihat = nilai semua orang; kelola = petugas penilaian; sahkan = pengesah susunan ukuran. Atasan menilai timnya dan karyawan menanggapi lewat Halaman Saya tanpa izin ini. Aturan: lib/kinerja/aturan.ts.
    kinerja: ["lihat", "kelola", "sahkan"],
    // Rekrutmen (owner Q406-Q414): ajukan = kepala bagian, hanya melihat permintaannya sendiri; kelola = petugas rekrutmen; sahkan = menyetujui permintaan, uraian jabatan, dan kandidat. Aturan: lib/rekrutmen/aturan.ts.
    rekrutmen: ["ajukan", "kelola", "sahkan"],
    // Pelatihan (owner Q415-Q431, Q435, Q436): kelola = materi, soal, dan kemampuan; sahkan = materi berlaku. Belajar terbuka untuk semua akun lewat Halaman Saya. Aturan: lib/pelatihan/aturan.ts.
    pelatihan: ["kelola", "sahkan"],
    // Urusan Umum (owner Q468-Q534): kelola = petugas umum; setuju = menyetujui pembelian sampai batas nilai; setuju_atas = di atas batas, dan melepas aset; bayar = Finance yang mengganti uang karyawan; atur = batas nilai, target perbaikan,
    //   dan daftar pemeriksaan kendaraan. Permintaan dan laporan rusak terbuka untuk semua karyawan lewat Halaman Saya. setuju, setuju_atas, dan bayar = kunci kapabilitas. Aturan: lib/umum/aturan.ts.
    umum: ["kelola", "setuju", "setuju_atas", "bayar", "atur"],
    // Pemasok (owner Q478-Q491): kelola = mendaftarkan, membetulkan, dan mengusulkan rekening atau penggabungan; sahkan = memutuskan usulan orang lain dan menahan pemasok (kunci kapabilitas). Aturan: lib/pemasok/aturan.ts.
    pemasok: ["lihat", "kelola", "sahkan"],
    // Dokumen (owner Q521, Q541, Q542, Q734-Q742): kelola = mencatat, memperbarui, dan meminjamkan; sahkan = menyatakan berlaku; rahasia = membuka dokumen rahasia orang lain; bagikan = membuat tautan untuk pihak luar (Q743). sahkan, rahasia, dan bagikan = kunci kapabilitas. Aturan: lib/dokumen/aturan.ts.
    dokumen: ["lihat", "kelola", "sahkan", "rahasia", "bagikan"],
    // Rapat (owner Q764-Q773): buat = menjadwalkan; semua = membaca semua rapat, termasuk direksi, dan memeriksa hasilnya bila ketuanya sudah tidak ada (kunci kapabilitas). Tanpa izin pun tiap akun membuka rapat yang diikutinya. Aturan: lib/rapat/aturan.ts.
    rapat: ["buat", "semua"],
    // Pekerjaan Otomatis (owner Q834-Q843): view = keadaan tiap pekerjaan; atur = menetapkan pemilik dan menjeda. Aturan: lib/otomatis/aturan.ts.
    otomatis: ["view", "atur"],
    // Usulan Perbaikan (owner Q854-Q863): nilai = menerima, menolak, dan menilai hasil; semua = membaca semua usulan, lama tiap tahap, dan laporan. Tanpa izin pun tiap akun bisa mengusulkan. Aturan: lib/perbaikan/aturan.ts.
    perbaikan: ["nilai", "semua"],
    // Pusat Aturan (owner Q824-Q833, Q845-Q852): view = membaca aturan yang berlaku; susun = menyusun aturan dan mengusulkan pengecualian; sahkan = mengesahkan yang disusun orang lain dan menghentikannya (kunci kapabilitas). Tanpa izin pun tiap akun membuka tugasnya. Aturan: lib/aturan/aturan.ts.
    aturan: ["view", "susun", "sahkan"],
    // Alur Kerja (owner Q814-Q823, Q849): view = membaca semua alur dan pekerjaan; susun = menyusun alur dan langkah bersama; sahkan = mengesahkan yang disusun orang lain, mengalihkan langkah, dan memindahkan pekerjaan ke versi baru (kunci kapabilitas). Tanpa izin pun tiap akun memulai alur yang terbuka untuknya dan mengerjakan tugasnya. Aturan: lib/alur/aturan.ts.
    alur: ["view", "susun", "sahkan"],
} as const;

export type PermissionModule = keyof typeof PERMISSION_REGISTRY;
export type PermissionKey = string; // "module.action"

export const PERMISSION_MODULES = Object.keys(PERMISSION_REGISTRY) as PermissionModule[];

export function allPermissionKeys(): Set<string> {
    const keys = new Set<string>();
    for (const [moduleName, actions] of Object.entries(PERMISSION_REGISTRY)) {
        for (const action of actions) keys.add(`${moduleName}.${action}`);
    }
    return keys;
}

export function isValidPermissionKey(key: string): boolean {
    return allPermissionKeys().has(key);
}

/**
 * S7-1b (AM-042, D-01 §D "Pensiunkan"): kunci yang dihapus dari registry. Masih bisa tersimpan di group_permission sampai
 * docs/handover/RBAC_S7_1B_PENSIUN.sql dijalankan (SESUDAH image) — PATCH grup membuangnya dari kiriman tanpa 400 dan mencatatnya
 * di `removed` audit `group_permission.sync`. TIDAK dipetakan ke kunci granular (memetakan = memperluas akses).
 * S7-3: + off_program_control.approve (dulu hanya penanda profil Beranda SM; kini ★ grup utama, PK-O2).
 */
export const KUNCI_PENSIUN: ReadonlySet<string> = new Set([
    "off_program_control.create", "off_program_control.update", "off_program_control.export", "off_program_control.approve",
    "users.create_user", "users.edit_user", "users.delete_user", "users.set_role", "users.set_permission",
]);

/** Kunci kapabilitas yang membuka kiriman ulang ke Accurate (D-14/D-15/D-18), menetapkan nasib faktur
 * tidak pasti (order.resolve_unknown, S6-0d E6), membuka kembali hari Kasir yang terkunci (kasir.buka, K1a), atau membuka DATA PRIBADI
 * KTP semua NOO (form_kontrol.noo_ktp, owner 13 Okt 2026), atau menautkan NOO ke pelanggan Accurate (form_kontrol.noo_tautkan, hanya grup Admin),
 * atau check-in/check-out di luar lokasi toko (form_kontrol.lokasi_bebas, owner 12 Des 2026, hanya grup Admin),
 * atau memutus pajak klaim (claim_workflow.tax_review, owner 6 Nov 2026, hanya grup Tax).
 * UI grup tidak menyalakannya lewat centang modul — harus dicentang satu per satu (AM-057). UI bukan otoritas;
 * backend tetap menegakkan. */
export const CAPABILITY_KEYS: ReadonlySet<string> = new Set([
    "finance.resolve_unknown", "finance.override_duplicate", "finance.repost_payment", "order.resolve_unknown", "order.robot_dome",
    "kasir.buka", "kasir.tutup_accounting", "form_kontrol.noo_ktp", "form_kontrol.noo_tautkan", "form_kontrol.noo_pajak", "form_kontrol.lokasi_bebas",
    "claim_workflow.tax_review", "karyawan.pribadi", "karyawan.aduan",
    "gaji.lihat", "gaji.kelola", "gaji.periksa", "gaji.sahkan", "gaji.unduh", "gaji.bayar",
    "umum.setuju", "umum.setuju_atas", "umum.bayar",
    "pemasok.sahkan", "dokumen.sahkan", "dokumen.rahasia", "dokumen.bagikan", "rapat.semua", "aturan.sahkan", "alur.sahkan",
]);

const moduleKeys = (mod: PermissionModule) => PERMISSION_REGISTRY[mod].map((a) => `${mod}.${a}`);

/** Modul yang semua kuncinya kapabilitas (gaji): tidak bisa dinyalakan sekaligus, hanya dicabut sekaligus. */
export const moduleKhusus = (mod: PermissionModule) => moduleKeys(mod).every((k) => CAPABILITY_KEYS.has(k));
/** Status centang modul di UI grup: semua kunci NON-kapabilitas modul aktif; modul khusus = ada kunci yang aktif. */
export function moduleAllOn(current: ReadonlySet<string>, mod: PermissionModule): boolean {
    return moduleKhusus(mod) ? moduleKeys(mod).some((k) => current.has(k)) : moduleKeys(mod).filter((k) => !CAPABILITY_KEYS.has(k)).every((k) => current.has(k));
}

/** Centang modul di UI grup: sudah `moduleAllOn` -> cabut SEMUA kunci modul (termasuk kapabilitas); selain itu
 * nyalakan kunci non-kapabilitas saja. */
export function toggleModuleKeys(current: ReadonlySet<string>, mod: PermissionModule): Set<string> {
    const keys = moduleKeys(mod);
    const next = new Set(current);
    if (moduleAllOn(current, mod)) keys.forEach((k) => next.delete(k));
    else keys.filter((k) => !CAPABILITY_KEYS.has(k)).forEach((k) => next.add(k));
    return next;
}
