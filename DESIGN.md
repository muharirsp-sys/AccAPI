---
name: AccAPI — Kaca Tenang
description: Ruang kerja operasional distributor CV. Surya Perkasa di atas Accurate Online; padat, tenang, jujur soal status.
colors:
  primary: "#1b1b1f"
  primary-hover: "#35353b"
  primary-active: "#000000"
  on-primary: "#ffffff"
  brand-text: "#151517"
  logo: "#dc0105"
  accent: "#d00005"
  on-accent: "#ffffff"
  shell: "#0d0d0f"
  track: "#e9e9ec"
  brand-tint: "#e9e9ec"
  brand-tint-strong: "#dcdce0"
  canvas: "#f6f6f7"
  surface: "#ffffff"
  surface-2: "#f1f1f3"
  surface-3: "#e7e7ea"
  line: "#e9e9ec"
  line-strong: "#d5d5da"
  field-border: "#8c8c93"
  ink: "#151517"
  ink-muted: "#55555d"
  ink-subtle: "#66666e"
  ink-disabled: "#a3a3ab"
  pos: "#176b32"
  pos-bg: "#e2f6e8"
  warn: "#8f4a00"
  warn-bg: "#fff1dc"
  neg: "#c0271d"
  neg-bg: "#fdeae8"
  info: "#4b45b8"
  info-bg: "#eeedfd"
  neu: "#55555d"
  neu-bg: "#ededf0"
typography:
  display:
    fontFamily: "Inter, system-ui, Segoe UI, sans-serif"
    fontSize: "2rem"
    fontWeight: 700
    lineHeight: "2.5rem"
    letterSpacing: "-0.028em"
  kpi:
    fontFamily: "Inter, system-ui, Segoe UI, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 650
    lineHeight: "2.25rem"
    letterSpacing: "-0.03em"
    fontFeature: "tnum"
  headline:
    fontFamily: "Inter, system-ui, Segoe UI, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: "2rem"
    letterSpacing: "-0.022em"
  title:
    fontFamily: "Inter, system-ui, Segoe UI, sans-serif"
    fontSize: "1.1875rem"
    fontWeight: 650
    lineHeight: "1.625rem"
  title-small:
    fontFamily: "Inter, system-ui, Segoe UI, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 620
    lineHeight: "1.375rem"
  body:
    fontFamily: "Inter, system-ui, Segoe UI, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: "1.25rem"
  body-touch:
    fontFamily: "Inter, system-ui, Segoe UI, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: "1.375rem"
  small:
    fontFamily: "Inter, system-ui, Segoe UI, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: "1.125rem"
  label:
    fontFamily: "Inter, system-ui, Segoe UI, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: "1rem"
  mono:
    fontFamily: "Geist Mono, ui-monospace, Cascadia Mono, Consolas, monospace"
    fontSize: "0.92em"
rounded:
  xs: "6px"
  sm: "9px"
  md: "10px"
  lg: "18px"
  xl: "26px"
  pill: "999px"
spacing:
  half: "2px"
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
  "6": "24px"
  "8": "32px"
  "10": "40px"
  "12": "48px"
  "16": "64px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.md}"
    height: "32px"
    padding: "0 12px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    height: "32px"
    padding: "0 12px"
  button-secondary-hover:
    backgroundColor: "{colors.surface-2}"
  button-negative:
    backgroundColor: "{colors.neg-bg}"
    textColor: "{colors.neg}"
    rounded: "{rounded.md}"
    height: "32px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    height: "32px"
    padding: "0 10px"
  badge-pos:
    backgroundColor: "{colors.pos-bg}"
    textColor: "{colors.pos}"
    rounded: "8px"
    height: "22px"
  badge-neg:
    backgroundColor: "{colors.neg-bg}"
    textColor: "{colors.neg}"
    rounded: "8px"
    height: "22px"
  panel:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: "16px"
---

<!--
Tujuan: Arah visual tunggal (DESIGN.md, format google-labs-code/design.md) untuk agen dan skill desain.
Caller: Impeccable (detect/critique/audit), Taste, antislop, dan siapa pun yang membuat layar baru.
Dependensi: nilai token dari app/fiori.css; aturan komponen dan enam keadaan di docs/UI_DESIGN_SYSTEM.md.
Main Functions: token (frontmatter), arah, aturan bernama, larangan.
Side Effects: Tidak ada. Bila app/fiori.css berubah, frontmatter ini ikut diperbarui.
-->

# Design System: AccAPI — Kaca Tenang

## Overview

**Creative North Star: "Buku Besar yang Tenang"**

AccAPI adalah meja kerja, bukan etalase. Setiap layar dipakai berjam-jam oleh fakturist, kasir, admin klaim, finance,
dan supervisor untuk memindahkan dokumen yang berakibat akuntansi nyata di Accurate. Karena itu sistemnya tenang dan
padat: kontrol hitam, satu aksen merah merek, kartu putih bulat di kanvas abu netral, tipografi Inter yang rapat, dan angka tabular. Ekspresi merek ada di presisi, bukan dekorasi. Acuannya pola SAP Fiori (List Report, Object Page, Worklist,
Flexible Column Layout) yang disetujui owner pada 6 Okt 2026.

Yang paling keras dalam sistem ini adalah kejujuran status: memuat, kosong, dan galat tidak pernah tampil sama; status
selalu ikon + label + warna; aksi tulis selalu lewat dialog yang menyebut jumlah, nilai, dan tujuannya. Penolakan visual
yang sudah dikonfirmasi owner: tema Neon dan Office Calm pensiun (6 Okt 2026); pola dasbor AI generik dilarang
(`CLAUDE.md` › UI/UX Rule).

**Revisi 23 Des 2026 (Kaca Tenang).** Arah rupa diganti mengikuti gambar referensi komponen yang diminta 23 Des 2026: kanvas netral,
kartu 18 px berbayang lembut, kontrol segmen berpil putih, tombol utama berpijar, dan lapisan kaca. Ini menggantikan larangan gaya iOS
dan kaca dari 6 Okt 2026. Yang tidak berubah: pola halaman Fiori, kerapatan (kontrol 32 px, baris 36 px), kejujuran status, dialog untuk
semua aksi tulis, dan kontras AA.

**Revisi 30 Des 2026 (hitam merah).** Pemilik mengganti logo CV. Surya Perkasa menjadi lambang SP merah di atas hitam dan meminta temanya
mengikuti. Biru dihapus: kontrol dan tautan menjadi hitam, bilah atas dan panel masuk hitam, menu aktif merah. Bentuk, kerapatan, dan alur tidak berubah.

**Key Characteristics:**
- Hitam untuk kontrol (`#1b1b1f`), merah merek (`#d00005`) hanya untuk identitas; semantik terpisah dari merek.
- Padat di mouse (kontrol 32 px), lega di layar sentuh (44 px) lewat kerapatan Otomatis.
- Kartu diam berbayang tipis; kaca (tembus + kabur) hanya untuk lapisan yang dilewati isi saat digulir.
- Angka tabular dan nomor dokumen mono; nominal rata kanan.
- Terang dan gelap setara; mode mengikuti sistem kecuali dipilih.

## Colors

Palet netral dan tertahan: hitam, satu merah merek, abu tanpa rona, dan lima nada semantik yang tidak pernah dipinjam merek.

### Primary
- **Hitam Aksi** (`primary`; putih di mode gelap): isi tombol utama (satu per kelompok aksi), cincin fokus, langkah aktif, kotak centang. Hover dan tekan
  bergeser tipis (`primary-hover`, `primary-active`).
- **Tinta Tautan** (`brand-text`, token CSS `--brand`/`--link`): tautan dan tombol tersier. Sewarna teks, jadi tautan di kalimat dan tabel selalu
  bergaris bawah.
- **Merah SP** (`accent`, token CSS `--accent`; warna logo sendiri `logo`): menu aktif (samping dan bawah) dan titik kabar SuPer AI. Tidak dipakai
  untuk tombol, angka, isian, atau baris.
- **Hitam Bilah** (`shell`, token CSS `--shell`): bilah atas, panel merek halaman masuk, alas ikon, warna PWA; sama di dua mode.
- **Abu Pilih** (`brand-tint`, `brand-tint-strong`): latar hover tombol tersier, baris terpilih, ikon tile.

### Neutral
- **Kanvas** (`canvas`): latar halaman dan di belakang menu samping.
- **Trek** (`track`): alas kontrol segmen; pilihan aktifnya pil putih.
- **Kertas** (`surface`), **Kertas Bayang** (`surface-2`, `surface-3`): panel, sel kepala tabel, isian baca-saja.
- **Tinta** (`ink`), **Tinta Redup** (`ink-muted`), **Tinta Halus** (`ink-subtle`): teks utama, label, meta.
  `ink-disabled` hanya untuk kontrol nonaktif, tidak untuk teks yang harus dibaca.
- **Garis Rambut** (`line`, `line-strong`, `field-border`): pemisah, tepi panel, tepi isian (≥ 3:1 terhadap latar).

### Semantik (bukan merek)
- **Hijau Lunas** (`pos`): selesai, cocok, lunas. **Jingga Tunda** (`warn`): perlu perhatian, draf, lewat batas.
  **Merah Tolak** (`neg`): galat, ditolak, tindakan merusak. **Nila Info** (`info`): informasi netral berjalan.
  **Abu Netral** (`neu`): belum mulai, nonaktif. Masing-masing punya `-bg` (latar badge/strip) dan `-solid` (ikon, grafik).

### Named Rules
**The One Voice Rule.** Merah SP adalah satu-satunya aksen. Tidak ada gradien, tidak ada aksen kedua, tidak ada ungu
dekoratif. Nila `info` hanya muncul sebagai nada status.

**The Brand ≠ Status Rule.** Merah SP tidak pernah menandai status: ia hanya ada di logo dan navigasi, sedangkan merah di isi halaman selalu
berarti Merah Tolak (`neg`). Tombol tidak pernah memakai hijau/merah kecuali
aksi merusak (`negative`).

**The No-Hex Rule.** Halaman tidak menulis warna heksa atau kelas warna Tailwind mentah; hanya token.

## Typography

**Body Font:** Inter (fallback system-ui, Segoe UI)
**Label/Mono Font:** Geist Mono (fallback ui-monospace, Cascadia Mono, Consolas)

**Character:** Satu keluarga sans netral dengan angka tabular yang rapat untuk semua hal; mono hanya untuk identitas dokumen. Hierarki
dibangun dari bobot (550–700) dan ukuran, bukan dari warna.

### Hierarchy
- **Display** (700, 2rem/2.5rem, −0.028em): judul Beranda saja.
- **KPI** (650, 1.875rem/2.25rem, −0.03em, tabular; 1.375rem di kartu ringkas ponsel): angka tile hanya bila angka itu inti tugas.
- **Headline** (700, 1.5rem/2rem, −0.022em): `h1` Object Page dan judul halaman.
- **Title** (650, 1.1875rem/1.625rem) dan **Title small** (620, 0.9375rem/1.375rem): judul seksi dan panel.
- **Body** (400, 0.875rem/1.25rem; 0.9375rem/1.375rem di layar sentuh): isi, sel tabel, isian.
- **Small** (400, 0.8125rem/1.125rem): bantuan isian, meta daftar.
- **Label** (500, 0.75rem/1rem, `ink-muted`): label isian, kepala kolom, `dt`.
- **Mono** (0.92em): nomor faktur/SO/klaim, kode barang, kode outlet.

### Named Rules
**The Tabular Rule.** Semua angka yang dibandingkan memakai digit tabular; nominal di tabel rata kanan dan tidak patah.

**The 16 px Touch Rule.** Isian di layar sentuh minimal 16 px supaya Safari iOS tidak memperbesar halaman.

## Layout

Grid 4 px (`spacing`). Breakpoint: S < 600, M 600–1023, L 1024–1439, XL ≥ 1440. Tabel memakai container query (lebar
wadah, bukan layar): < 760 px kolom sekunder pindah ke bawah kolom pertama, < 600 px tabel menjadi daftar.

Pola halaman Fiori: **List Report** (saringan + tabel), **Worklist** (tile = saringan + daftar), **Object Page** (header
dengan atribut kunci, alur status, anchor bar lengket, footer aksi lengket kanan bawah), **Flexible Column Layout**
(daftar + detail berdampingan ≥ 1024 px, satu kolom di bawahnya), **Wizard** (langkah di header, aksi di footer).

Kerapatan: Padat (kontrol 32 px, baris 36 px) untuk mouse; Lega (44/48 px) otomatis untuk `pointer: coarse` (pilihan Otomatis).
Nama teknisnya `html[data-density="compact|cozy"]`; label di layar selalu Otomatis / Padat / Lega. Ponsel
360–400 px tidak boleh menggulir menyamping; gulir menyamping hanya di dalam wadah tabel.

Ponsel < 600 px: kartu ringkas/saringan (`.fi-kcards`) dua kolom, tugas Beranda berupa baris (ikon, judul, angka di kanan), supaya daftar
kerja terlihat tanpa menggulir dua layar. Desktop: menu samping bisa disembunyikan (tombol di kiri logo, diingat per peramban) sehingga
tabel memakai lebar penuh.

## Elevation & Depth

Kartu diam punya garis rambut dan bayangan sangat tipis di kanvas netral; bayangan jelas hanya untuk benda yang mengambang di atas isi.
Di mode gelap bayangan kartu diganti garis.

### Shadow Vocabulary
- **Kartu** (`--shadow-1`: cincin 1 px + 8/24 px samar): panel dan kartu diam, menu samping.
- **Kontrol** (`--shadow-ctl`): tombol sekunder, pil aktif di trek segmen, kotak cari.
- **Pijar** (`--glow`): tombol utama saja.
- **Mengambang** (`--shadow-2`: 14/40 px): navigasi bawah ponsel, kartu masuk.
- **Dialog** (`--shadow-3`: 28/80 px): dialog modal dan menu.
- **Bilah** (`--shadow-bar`): footer aksi yang lengket.

### Named Rules
**The Flat-At-Rest Rule.** Hover tidak menambah bayangan; hanya latar yang berubah.

**The Glass-Only-When-Passing Rule.** Kaca (`--glass`, `--glass-track`, 88% pekat + `--blur`) hanya untuk lapisan yang benar-benar dilewati
isi: footer aksi, anchor bar, menu. Kartu, tabel, isian, dan dialog selalu pekat. `prefers-reduced-transparency` membuat semuanya pekat.

## Shapes

Lengkung lembut dan konsisten: kontrol 10 px (`md`; 13 px di layar sentuh), isian 9 px (`sm`; 12 px), panel 18 px (`lg`), dialog 22 px,
sheet 26 px (`xl`), badge 8 px, strip pesan 14 px, tombol ikon bulat. Tidak ada tepi tebal berwarna di satu sisi kartu; penekanan memakai badge atau strip pesan.

## Components

Aturan perilaku lengkap (varian, keadaan, a11y) ada di `docs/UI_DESIGN_SYSTEM.md` › Komponen dan › Enam keadaan per
layar; implementasinya `components/fiori/core.tsx` dan `components/fiori/interactive.tsx`. Ringkasnya:

### Buttons
- **Shape:** 10 px, tinggi = `--ctl-h` (32/44 px); ditekan menyusut ke 97%.
- **Primary:** Hitam Aksi berpijar, teks putih (terbalik di mode gelap), satu per kelompok aksi; label kata kerja.
- **Secondary / Tertiary:** kertas bertinta hitam + bayangan kontrol / teks hitam transparan.
- **Negative:** teks merah di latar merah muda, hanya untuk aksi merusak.
- **Busy / Disabled:** ikon berputar; nonaktif selalu disertai alasan tertulis.

### Chips (badge status)
- **Style:** 8 px, latar `-bg`, teks nada, selalu ikon + label. Tidak pernah warna saja.

### Cards / Containers
- **Corner Style:** 18 px. **Background:** kertas. **Shadow Strategy:** Kartu. **Internal Padding:** 16–18 px. Kepala tabel berupa pil abu
  di dalam kartunya.

### Segmented (anchor bar, navigasi modul, pengalih)
- Trek abu, pilihan aktif = pil putih berbayang kontrol. Anchor bar menandai bagian yang sedang dibaca (`aria-current="location"`).

### Alur status
- Satu baris "✓ Draf — 2 Kirim — 3 Selesai" di wadah ≥ 560 px; angka di atas label di wadah lebih sempit supaya semua tahap terlihat.

### Inputs / Fields
- **Style:** garis `field-border`, 9 px, label di atas (Label), tanda wajib merah.
- **Focus:** garis + cincin 1 px hitam + lingkar lembut 4 px. **Error:** garis merah + garis bawah 2 px + pesan berikon.

### Navigation
- Shell bar 52/56 px berwarna hitam di dua mode dengan tombol menu samping, logo resmi, cari menu (Ctrl K), menu profil (Mode, Kerapatan, Bantuan, Keluar); navigasi
  samping berkelompok dari izin berupa kartu mengambang; ponsel: drawer + navigasi bawah berupa pil (Beranda + 3 pintasan peran) dan
  tombol Menu bulat terpisah, tetap di alur halaman (tidak menutupi isi).

### Message Strip (signature)
- Strip berikon dengan nada semantik untuk informasi yang harus terbaca di halaman; galat `role="alert"`.

### Confirm Dialog (signature)
- Semua aksi tulis: judul berupa pertanyaan, fakta (jumlah, nilai, tujuan), alasan bila wajib, tombol berlabel aksi.

## Do's and Don'ts

### Do:
- **Do** bangun layar dari komponen `components/fiori/*` di dalam `<FioriScope>`.
- **Do** tampilkan memuat, kosong, dan gagal sebagai tiga keadaan yang berbeda; muat ulang tidak mengosongkan data lama.
- **Do** tulis tanggal `dd/mm/yyyy` WITA, nominal rata kanan tabular, nomor dokumen mono.
- **Do** pakai bahasa tugas Indonesia; istilah Accurate dan principal dipertahankan apa adanya.
- **Do** pakai kata yang diucapkan orang kantor sehari-hari (pemilik, 25 Des 2026: "gunakan bahasa umum, kenapa pencapaian jadi Laju"). Pakai: pencapaian,
  pemeriksaan, kesalahan, browser, template, filter, muat ulang, batas waktu, batas, cocok, belum dikenali, ketentuan, tingkat, sudah lama, riwayat, struktur tim,
  tanpa sinyal. Jangan: laju, gerbang, galat, peramban, templat, saringan, segarkan, tenggat, ambang, klop, tak bertuan, konstanta, strata, usang, jejak, hierarki,
  luring. Istilah kerja tim tetap: AO, EC, JKS, SRB, wave, mapping, closing, Time Gone. Dijaga `lib/bahasa-umum.test.ts`.
- **Do** tulis teks layar satu atau dua kalimat pendek; aturan rinci masuk lipatan ("Cara hitung"). Satu baris satu fakta, angka di kanan.
- **Do** pakai data contoh generik (PRINCIPLE A, CABANG A, SALES A) di templat, mock, dan kit.

### Don't:
- **Don't** pakai gradien, neon, kaca di kartu/tabel/isian, pijar selain di tombol utama, atau aksen ungu/sian dekoratif.
- **Don't** pakai `window.confirm`, `alert`, atau toast untuk galat validasi.
- **Don't** tampilkan kode status mentah, nama model AI, atau endpoint ke pengguna.
- **Don't** cetak nama mentah dari Accurate (`TOKO A {C-01}`, `BUDI_ AB2`) atau butir "nama: angka (angka menjadi angka)"; pakai `Nama` dan `DaftarNilai`.
- **Don't** campur kelas warna Tailwind lama (`text-slate-*`, `bg-[#…]`) di halaman Fiori, atau kelas `fi-*` di halaman lama.
- **Don't** tambah tepi tebal satu sisi, animasi pantul, atau angka KPI besar yang bukan inti tugas.
