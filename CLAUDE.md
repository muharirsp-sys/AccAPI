<!--
Tujuan: Aturan kerja Claude Code di repo ini, untuk sesi laptop dan cloud.
Caller: Claude Code saat sesi dimulai.
Dependensi: AGENTS.md (diimpor), SYSTEM_MAP.md, PRODUCT.md, DESIGN.md, docs/UI_DESIGN_SYSTEM.md, .claude/skills/verify/SKILL.md.
Side Effects: Tidak ada.
-->
# CLAUDE.md

@AGENTS.md

## Cara kerja (aturan pemilik)

Bahasa kerja dengan pemilik: Indonesia.

1. **Peta dulu.** `SYSTEM_MAP.md` adalah kompas, tetapi ukurannya ±385 KB: jangan dibaca utuh. Cari bagiannya dengan
   `grep -n '^#' SYSTEM_MAP.md`, lalu baca bagian itu saja dengan `sed -n 'AWAL,AKHIRp'`. Bila isinya tidak cocok dengan kode,
   perbarui bagian itu dulu secara ringkas.
2. **Telusuri alurnya.** Pemicu (layar, API, cron, webhook) → handler → logika bisnis → akses data → penyimpanan.
3. **Hemat.** Jangan pakai `rg`. Berkas di atas 500 baris dibaca per blok fungsi. Lewati folder dependensi, build, dan cache.
4. **Catat sebelum mengedit.** Satu atau dua kalimat: berkas target dan alur yang disentuh.
5. **Jangan melebar.** Perubahan di luar permintaan harus ditanyakan dulu.
6. **Pecah per tanggung jawab.** Modul kecil, satu urusan per berkas.
7. **Header doc wajib** di setiap berkas yang dibuat atau diubah: Tujuan, Caller, Dependensi, Main Functions, Side Effects. Logic berubah =
   header ikut berubah. Berkas yang harus diawali frontmatter: header tepat sesudahnya.
8. **Peta ikut berubah.** Menambah atau menghapus berkas, atau mengubah alur utama = perbarui bagian terkait `SYSTEM_MAP.md` di sesi yang sama.
9. **Database setara DBA senior.** I/O, biaya, dan penguncian minimum. Periksa selektivitas filter, indeks, urutan join, dan N+1. Pilih upsert,
   batch, atau inkremental sesuai konteks. Untuk perubahan berat, tulis alasan efisiensi, trade-off, dan risiko yang dihindari.

## Cabang dan rilis

- Kerja di cabang baru dari `origin/main` terbaru, lalu buka PR. Push cabang dan PR hanya menjalankan uji.
- **Merge ke `main` = rilis ke produksi.** Merge hanya bila pemilik memintanya untuk PR itu. Jangan push langsung ke `main`.
- Jangan menekan "Run workflow" pada **Deploy to Coolify** dari cabang selain `main`: alur itu juga membangun dan merilis cabang tersebut.
- Repo ini **publik**. Jangan menulis kredensial, data pelanggan atau karyawan, syarat dagang principal, atau rincian celah keamanan ke berkas, PR,
  issue, atau komentar. Data contoh harus generik (PRINCIPLE A, SALES A).

## Butuh persetujuan pemilik

Boleh dibuatkan drafnya, tetapi tandai "BUTUH PERSETUJUAN PEMILIK" di PR: tulis ke Accurate, uang dan rekening, login dan izin, penjaga dokumen ganda
(idempotensi), pemetaan barang/harga/gudang per principal, serta skema dan migrasi. Jangan pernah menjalankan tulis ke Accurate dari laptop atau cloud.

## Selesai berarti terbukti

Jalankan skill `verify` sebelum menyebut selesai, lalu tulis apa yang dijalankan dan hasilnya. Untuk perubahan di daftar persetujuan di atas,
jalankan juga `/code-review` dan perbaiki temuannya sebelum PR diserahkan.

## Konteks produk dan rupa

- `PRODUCT.md`: pengguna, tujuan, prinsip produk. `DESIGN.md`: arah visual. Keduanya di root; jangan buat salinan di `docs/`.
- `docs/MESIN_STATUS.md`: wajib sebelum menyentuh nilai status.

Project instructions for Claude Code. The general working rules live in `AGENTS.md` (imported above);
the implemented UI conventions live in `docs/UI_DESIGN_SYSTEM.md`. The current look is "Kaca Tenang"
(`AGENTS.md` › Rupa yang berlaku); every new or in-progress screen follows it.

## UI/UX Rule

Never redesign UI based on aesthetic preference alone.

Before modifying an existing screen:
1. inspect the rendered page,
2. understand its workflow,
3. identify the concrete UX problem,
4. preserve business semantics and information density,
5. implement the smallest coherent improvement,
6. verify it in the browser.

Do not introduce generic AI-dashboard patterns.

When using external UI libraries, reuse individual primitives/components
instead of replacing the project's visual identity.

For frontend/library questions, consult current documentation through Context7
when available.

For completed UI work, validate the rendered result using Playwright and,
when relevant, Chrome DevTools.
