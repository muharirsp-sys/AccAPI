// Tujuan: Memuat konfigurasi Sentry sesuai runtime Next.js dan meneruskan request error.
// Caller: Next.js instrumentation hook.
// Dependensi: @sentry/nextjs, sentry.server.config.ts, dan sentry.edge.config.ts.
// Main Functions: register, onRequestError.
// Side Effects: Menginisialisasi SDK dan mengirim error request ke Sentry.
import * as Sentry from "@sentry/nextjs";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
    // Ringkasan WA 16.30 WITA (owner 12 Des 2026). Tanpa WA_URL tidak ada yang dikirim; di produksi tetap dimuat supaya layar Pekerjaan Otomatis menyebutnya dimatikan.
    if ((process.env.WA_URL || (process.env.NODE_ENV === "production" && process.env.DATABASE_URL?.startsWith("postgres"))) && process.env.NEXT_PHASE !== "phase-production-build") {
      const { mulaiJadwalRingkasanWa } = await import("./lib/ringkasan-wa-db");
      mulaiJadwalRingkasanWa();
    }
    // Item Super bulanan 01.00–04.59 WITA (owner 22 Des 2026). Produksi saja: dev dan CI tidak punya faktur untuk dihitung.
    if (process.env.NODE_ENV === "production" && process.env.DATABASE_URL?.startsWith("postgres") && process.env.NEXT_PHASE !== "phase-production-build") {
      const { mulaiJadwalItemSuper } = await import("./lib/form-kontrol/item-super-db");
      mulaiJadwalItemSuper();
      // Angka penjualan dihitung ulang sepanjang hari, sebelum layarnya dibuka (owner 24 Des 2026).
      const { mulaiJadwalOmzet } = await import("./lib/form-kontrol/omzet-segar");
      mulaiJadwalOmzet();
      // Kasus antarbagian (P1.5): hanya pemeriksaan yang sudah dinyalakan kepala bagian yang berjalan.
      const { mulaiJadwalKasus } = await import("./lib/kasus/db");
      mulaiJadwalKasus();
      // Ganti nama barang (P1.2): hanya bila sakelarnya dinyalakan di Pusat Barang, dan hanya rencana yang sudah disahkan.
      const { mulaiJadwalGantiNama } = await import("./lib/pusat-barang/db");
      mulaiJadwalGantiNama();
      // Stok yang bisa dipesan (Q1065): cocokkan Sales Order Accurate yang belum difakturkan tiap 3 jam; di antaranya webhook yang menyegarkan.
      const { mulaiJadwalStok } = await import("./lib/stok/so");
      mulaiJadwalStok();
      // Gudang (Q148-Q173): sisa tiap tanggal kedaluwarsa mengikuti stok, dan LPB, pindah gudang, serta stok gudang lain dicocokkan dengan Accurate.
      const { mulaiJadwalGudang } = await import("./lib/gudang/jadwal");
      mulaiJadwalGudang();
      // Kas dan Bank (Q109, Q304): saldo buku, utang, pembayaran, pengajuan, dan perkiraan penerimaan disiapkan sebelum layarnya dibuka.
      const { mulaiJadwalKas } = await import("./lib/kas/jadwal");
      mulaiJadwalKas();
      // Dana Marketing dan Profil Principal (Q241-Q258): angka tiap principal, potongan pembayaran pemasok, dan kwitansi promo toko disiapkan sebelum layarnya dibuka.
      const { mulaiJadwalDana } = await import("./lib/dana/jadwal");
      mulaiJadwalDana();
      // Manajemen (Q267-Q342): jurnal Accurate tiap tanggal, laba, dan perkiraan penjualan disiapkan di luar jam sinkron.
      const { mulaiJadwalManajemen } = await import("./lib/manajemen/jadwal");
      mulaiJadwalManajemen();
      // Tutup Buku dan Pemeriksaan (Q552-Q633): saldo akun harian, jurnal yang berubah, pencocokan, dan pemeriksaan otomatis disiapkan di luar jam sinkron.
      const { mulaiJadwalBuku } = await import("./lib/buku/jadwal");
      mulaiJadwalBuku();
      const { mulaiJadwalPeriksa } = await import("./lib/periksa/jadwal");
      mulaiJadwalPeriksa();
      // Pusat Aturan (Q824-Q833): aturan yang sudah disahkan dijalankan tiap jam di luar jam sinkron, supaya yang kena sudah siap sebelum layarnya dibuka.
      const { mulaiJadwalAturan } = await import("./lib/aturan/jalan");
      mulaiJadwalAturan();
    }
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
}

export const onRequestError = Sentry.captureRequestError;
