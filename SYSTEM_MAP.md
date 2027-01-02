<!--
Tujuan: Peta navigasi arsitektur, alur fungsi, dan status modul utama repository.
Caller: Developer/agent sebelum trace, analisis, atau perubahan kode.
Dependensi: Struktur source repository dan flow runtime yang telah diverifikasi.
Main Functions: Menunjukkan entry point, handler, business logic, data access, storage, dan test kunci.
Side Effects: Tidak ada; dokumen ini hanya menjadi kompas dan wajib disinkronkan saat flow berubah.
-->
# SYSTEM_MAP.md

## Pilot JKS 21 Desember 2026

- Login email melalui `app/api/auth/[...all]` dan `lib/batas-login.ts`. Satu proses membatasi pekerjaan hash, jumlah kegagalan per akun dan IP, serta total percobaan. `lib/db.ts` memakai satu pool PostgreSQL per proses di luar pengujian. `lib/form-kontrol/pantau.ts` menambahkan Server-Timing dan log durasi, status, pemakaian serta antrean koneksi tanpa nama pelanggan. Pool menyisakan 4 koneksi hangat di produksi (`PG_POOL_MIN`), dan `pantau.ts` mencatat `[loop]` bila proses web tertahan lebih dari 1 detik.
- Pencarian, riwayat, dan pencocokan rute menggunakan `lib/order-cabang.ts`. Form Kontrol menggunakan `divisiSalesSah` di `scope.ts` untuk memeriksa Sales dan principalnya (divisi karyawan aktif atau principal di JKS aktifnya sendiri). Kode rute mengarah ke satu pelanggan aktif per divisi. Rute utama, pemeriksaan stok dan tagihan memakai data lokal tersinkron. Nota kunjungan tetap mencoba baca langsung ke Accurate. `public/sw.js` dan `luring.ts` menyebar pramuat antarponsel; pramuat mengalah 1–5 detik bila jawaban server lebih dari 0,7 detik.
- Urutan kunjungan (owner 28 Des 2026): Check-in, Stok, Telepon toko (hanya bila nomornya belum pernah dipastikan), Item super, Hasil kunjungan, Check-out. `POST /api/form-kontrol/tawaran` (`tulis.ts` `tulisItemSuper`, `db.ts` `simpanTawaran`) menyimpan jawaban item super sebelum hasil, jadi penolakan tercatat juga saat toko tidak order. `ao-control` dari layar kunjungan (`kunjungan: true`) menolak hasil bila ada saran yang belum dijawab atau "Tidak order" padahal ada item super dipesan. Langkah itu dilewati bila tidak ada saran wajib, toko baru, atau stok dilewati karena toko tutup, menolak, atau cek outlet (`STOK_TANPA_TAWAR`). Toko tutup dipilih di langkah Stok dan langsung ke foto bukti.
- Telepon toko (owner 29 Des 2026; `toko_telepon` 0096, hanya tambah baris): pada kunjungan pertama Sales memastikan nomor toko, atau memintanya bila belum ada. `lib/form-kontrol/telepon.ts` (murni: `periksaNomor`, `ALASAN_TELEPON`, `STOK_TANPA_TELEPON`) dan `telepon-db.ts` (`teleponToko`, `tulisTelepon`, `daftarTelepon`). Berlaku per kode dasar toko, jadi satu kali untuk semua divisi; nomor dari pengajuan toko baru yang sudah terdaftar (`noo_toko.no_hp`) ikut dihitung. Toko yang sama tetapi berkode sama sekali lain di divisi lain (owner 2 Jan 2027): `nomorKembaran` (nama mirip lewat `tokoSenama` di `lib/toko-baru/cek.ts`, letak lewat `nilaiLetak` di `aturan.ts`) menawarkan nomor yang sudah ada sebagai `telepon.sama`; Sales menjawab "Ya, toko yang sama" atau "Bukan", tanpa meminta ke toko. Nomor awal dibaca dari salinan pelanggan Accurate; nomor HP Sales tidak pernah dipakai. `GET /api/form-kontrol/visit` membawa `telepon`, `POST /api/form-kontrol/telepon` menyimpan nomor atau alasan belum dapat, dan `ao-control` dari layar kunjungan menolak hasil (409 `TELEPON_BELUM_DIJAWAB`) sebelum ada jawaban hari itu. Alasan "belum dapat" ditanyakan lagi pada kunjungan berikutnya. Tanpa sinyal jawabannya ikut antrean ponsel (`luring.ts` jalur `telepon`). Layar: `visit/[custCode]/TeleponToko.tsx`; kantor melihat dan mengunduhnya di tab Form Kontrol "Telepon Toko" (`tabs/TabTelepon.tsx`, sesuai cakupan akun). Nomor belum ditulis balik ke Accurate. Uji: `telepon.test.ts`, `stok-pg.test.ts`, `tests/fiori-form-kontrol-telepon.spec.ts`.
- Hasil Order langsung menyelesaikan ordernya (`order_ref` = `principal` beserta nomor order principal, atau `kunjungan`). Halaman `visit/[custCode]/order` hanya terbuka bila `NEXT_PUBLIC_JKS_ORDER_WEB=true` saat build dan Sales input di AccAPI.
- `Nota.tsx` mengirim satu hingga tiga metode bayar. `lib/form-kontrol/nota.ts` memeriksa jumlah sampai sen dan mengalokasikan per nota sesuai urutan layar. Rincian disimpan di JSON tagih_nota dan dibaca oleh Incaso serta Cocok Kasir. Cara lama dipakai untuk data lama tanpa rincian. Tidak ada posting pelunasan.
- `nota-db.ts` menyiapkan form per tanggal, mencegah penugasan nota ganda (toko di JKS dua Sales sedivisi: nota masuk form Sales pemilik fakturnya), memasukkan nota aktif di luar JKS berjarak hingga 2 km dari titik tetap rute milik Sales dan divisi sama. Pengecualian diperiksa Incaso. `form-tagihan-pdf.ts` membuat PDF A4 mendatar di perangkat dengan kolom form Incaso (No., Nomor Nota, Tanggal Nota, Nama Toko, Umur Nota, TOP, Over Due, Jumlah / Sisa Tagihan, Ket. Byr (BB = belum bayar, C = cicil), Tunai, Transfer, Nilai BG / Cek, Keterangan), maksimal 7 nota dua salinan setengah lembar, selebihnya 22 per halaman.
- Nota dari data kita (owner 22 Des 2026): sapuan harian `webhook-backfill ?hantu=sisa` (05.00 WITA) menyamakan sisa tagihan cache dengan Accurate dan mencatat jamnya di `sync_state` modul `sisa_tagihan` hanya bila tuntas. `bacaNotaToko` membaca cache selama `dataNotaBerlaku`: jam itu belum lewat 14 jam DAN sapuan/kabar webhook terakhir (jam ubah `webhook_events.log`) belum lewat 3 jam; selain itu Accurate langsung. Menyimpan pembayaran (`ao-control`) dan tombol Periksa langsung ke Accurate membaca Accurate; bila Accurate mati, pembayaran dinilai dengan cache dan jejak auditnya `sisaDicek: "sinkron"`. Webhook yang gagal menyegarkan faktur menulis penanda GAGAL di log; penambal menitan mencobanya lagi (PULIH/DELETE menutupnya). Nota yang sudah dicentang Sales tetapi lunas pada bacaan terbaru tetap tampil dan harus dilepas sebelum simpan. Jam data tampil di panel nota, layar Form Tagihan (peringatan bila basi), dan kaki PDF (hanya bila sapuan SELESAI sebelum form disusun).
- Kunjungan luar rute wajib beralasan (`ALASAN_LUAR_RUTE` di `constants.ts`, kolom `kunjungan_luar_rute.alasan` / `alasan_catatan`, migrasi 0049); alasannya tampil di Dashboard SPV bersama foto check-in dan check-out. Toko berkategori JKS OUTLET POTENSI tanpa pelanggan divisi tampil sebagai "Toko potensi" di langkah Order.
- Supervisor Review > Kontrol bulan ini: ORDER di Form Kontrol harus berfaktur di Accurate pada hari kunjungan yang sama (`BATAS_FAKTUR_HARI` = 0 untuk kedua tipe sales); yang tidak, masuk daftar SPV mulai keesokan harinya.
- Percepatan 19 Des 2026 (diukur di produksi): `lib/tgl-faktur.ts` mengubah rentang tanggal faktur menjadi daftar dd/MM/yyyy supaya memakai indeks `trans_date` (Drop Size, Rekap Promo, validasi order principal, backfill); Daftar Faktur mencoba jendela 7 lalu 60 hari sebelum memindai semuanya; `/api/customers/rute` dan `pelangganCabang` memakai bentuk berindeks (kode persis atau kode tanpa satu akhiran); migrasi 0050 menambah empat indeks (galat = peringatan, tidak mematikan container). SQLite History Penjualan SINKRON dan menahan seluruh proses web: cron `sales-history-accurate` kini membandingkan `last_update` di memori dan memberi giliran di sela tulisannya, Laporan Top 30 menyimpan hasil pindaian 60 detik.

> Navigasi utama proyek — dibuat otomatis via trace-by-function/flow.
> Update file ini setiap kali ada modul baru atau perubahan arsitektur signifikan.

---

## Project Summary

**Tujuan:** ERP internal CV. Surya Perkasa — distributor yang mengelola biaya promosi off-program (OPC), klaim ke principal, pembayaran, SPPD, validasi data penjualan, dan integrasi Accurate ERP.

**Tech Stack Utama:**

| Layer | Teknologi |
|---|---|
| Frontend/API | Next.js 16 (App Router), React 19, TypeScript |
| Backend Sidecar | Python FastAPI (port 8000) |
| Database | PostgreSQL via `pg` + Drizzle (D4 code cutover); Sales History tetap SQLite terpisah |
| ORM | Drizzle ORM + drizzle-kit |
| Auth | Better Auth 1.x (email/password, admin plugin, RBAC) |
| PDF | pdf-lib |
| Excel | xlsx |
| Email | nodemailer (SMTP) |
| Styling | Tailwind CSS 4 |
| State/Form | React Hook Form, Zod, TanStack React Table |
| Search (opsional) | Elasticsearch (fallback ke in-memory fuzzy) |
| ERP Eksternal | Accurate Online API (OAuth2 + proxy) |
| AI/OCR (opsional) | SumoPod API, OpenAI (Python backend) |

**Pola Arsitektur:**
- **Next.js App Router monorepo** — satu repo, dua runtime (Next.js + Python FastAPI).
- **Route Group** `(auth)` untuk halaman login/register, `(dashboard)` untuk seluruh halaman aplikasi yang dilindungi guard layout.
- Layer `lib/*` memisahkan business logic dari route handler.
- `lib/db.ts`, `lib/auth.ts`, `db/schema.ts`, dan `drizzle.config.ts` memakai PostgreSQL. `sqlite.db` adalah sumber/rollback migrasi lama, bukan runtime route Next.js.
- RBAC: **Dynamic Permission-Group** (access_group + group_permission + user_group, default-deny) OTORITATIF begitu user punya ≥1 group; legacy **role global** / **custom permissions** (user.permissions) hanya fallback untuk user yang belum pernah ber-group. Resolver tunggal `getUserPermissions()` di `lib/rbac/resolve.ts`. FastAPI tidak menghitung izin sendiri: `/api/auth/verify` mengirim `effectivePermissions` dari resolver yang sama dan `python_backend/shared.py` `user_has_permission` memakainya (ADR-001, `docs/modernization/ARCHITECTURE_ADR.md`).
- Permission key format: `"module.action"` (mis. `"off_program_control.sm_approve"`). Sumber tunggal: `lib/rbac/registry.ts` (111 key sesudah S7-1b; kunci pensiun = `KUNCI_PENSIUN`, nasib 31 kunci D-01 §D = `lib/rbac/nasib-kunci.test.ts`). Endpoint wajib pakai `requirePermission`/`requirePermissionH` — key tidak terdaftar → 403.
- Email-domain role inference dihapus. OFF-specific role (`resolveOffRoleFromUser`) tetap ada untuk audit/state-machine, TIDAK untuk authz.

---

## Core Logic Flow (Function-Level Flowchart)

### Rekonsiliasi Return KINO — koreksi dengan PAJAK_NO INV
Pasangan tambahan dikonfirmasi pengguna: KINO `C-AL0063` → Accurate `C-ALF052`, dengan aturan fallback yang sama (kode asli pada invoice yang sama selalu didahulukan).
Pasangan tambahan lain: KINO `C-HE0027` → Accurate `C-MIT058` dan KINO `322630771184` → Accurate `C-CIT780`, menggunakan fallback yang sama. Semua pasangan hanya berlaku pada Return KINO.
Mapping pelanggan lokal yang dikonfirmasi pengguna 22 Okt 2026: KINO `C-IN0050` → Accurate `C-IN0087` hanya sebagai fallback lintas invoice Return KINO. Pasangan `C-IN0050` pada invoice yang sama selalu diprioritaskan; alias hanya dipakai bila kode asli tidak ada dan `C-IN0087` ada pada invoice tersebut di Accurate. `customerCodeRaw` menyimpan kode sumber; kode pelanggan lain dan data Accurate tidak berubah. PERLU PERSETUJUAN PEMILIK sebelum rilis.
`/reconciliation` → `/api/reconciliation/kino/returns` → `reconcileKinoReturns` di `lib/off-program-control/return-reconciliation.ts`.
Baris Sales Detail `RET01` dengan `PAJAK_NO` berawalan `INV` (abaikan besar/kecil huruf dan spasi tepi) dicocokkan dengan pasangan Accurate terverifikasi. Jika qty sama dan selisih DPP dalam toleransi, hasilnya `MATCH` dengan keterangan Tidak ada selisih. Jika belum cocok atau belum ada pasangan, hasilnya `KOREKSI` dengan penyebab; KOREKSI tidak dihitung sebagai masalah. Pasangan Accurate hanya disertakan jika invoice KINO, mapping produk, dan referensi INV lengkap di REM cocok; retur aktif dengan invoice/produk yang sama tetap diperiksa. Kolom PAJAK_NO tidak ada/kosong mengikuti aturan biasa. Nomor baris sumber, invoice, referensi INV, produk, nilai, dan keterangan tetap tersedia untuk audit.
Layar menampilkan KOREKSI di tabel hasil dan filter; ekspor XLSX menaruhnya pada lembar `Detail` dengan keterangan koreksi dan selisih kosong. `reconciliation-store.ts` menyimpan hasil koreksi di JSON riwayat yang sudah ada; hitungan masalah mengecualikan KOREKSI. Riwayat lama dengan `ignoredLines` tetap terbaca. Tidak mengubah skema atau mapping. Uji: `kino-return-validation.test.ts`, `reconciliation-store.test.ts`, `tests/kino-return-inv.spec.ts`. Tidak memanggil Accurate.

### Detail Pengaturan Summary dan realisasi program (September 2026)
`/summary` -> `/summary/settings` -> API `/summary/review` -> `summary_review.py`
-> tabel SQLite `summary_review_package` pada volume Summary yang sama.

- `app/(dashboard)/summary/settings/page.tsx`: ringkasan pendek sesuai contoh URC/Priskila; buka paket rujukan dari volume (label tombol dari
  `GET /summary/review/reference`, nonaktif beralasan bila paket tidak ada), koreksi detail, periksa kesiapan, lalu publikasi eksplisit.
- `python_backend/routers/summary_review.py`: auth Summary view/edit + CSRF, batas JSON 8 MB, endpoint list/import/get/update/readiness/publish.
  Paket rujukan (audit desain 001 No 81, 27 Okt 2026): `GET /summary/review/reference` (izin `summary.view`; baca-saja: `{tersedia, sebab, periode, judul}` dari
  berkas env `SUMMARY_REVIEW_REFERENCE`; terdaftar SEBELUM `GET /{package_id}`), `POST /summary/review/reference` (izin `summary.edit` + CSRF; impor lewat
  `import_package`, idempoten per owner+hash) dan alias lama `POST /reference/september` (fungsi sama). Tidak ada berkas 404, > 8 MB 413, JSON/paket
  rusak 400. Judul paket `judul_paket(raw)` = "Summary <Bulan> <Tahun>" dari field `created` (tanpa `created` sah: "Paket Summary Program").
- `python_backend/summary_review.py`: validasi relasi ID dan master, kepemilikan, deduplikasi `(owner, source_hash)`, revisi optimistis; nilai sumber sebelum koreksi tetap disimpan.
- `python_backend/summary_review_publish.py`: validasi setting per faktur yang didukung -> satu transaksi `summary_review_package` + `summary_draft(status=published)`. Batas historis, grade, alokasi, wilayah, pilihan bonus mix, dan klaim di luar faktur ditahan dengan alasan; tidak diabaikan. `test_summary_review_publish.py` membuktikan publikasi -> perhitungan order.
- `python_backend/test_summary_review.py`: runnable check impor/koreksi/auth/CAS dengan SQLite sementara; dapat diberi path paket OCR asli.
- Efisiensi: list mengambil metadata saja memakai indeks owner/tanggal; detail mengambil satu primary key. Satu perubahan menulis satu paket dalam transaksi singkat dengan pemeriksaan revisi; maksimum 8 MB per paket, tanpa HTTP di dalam transaksi.

`summary_draft published` -> `routers/orders.py: published_rules/store_order` -> order menyimpan aturan, sumber, hasil -> `GET /orders/{id}` menyertakan aturan beku -> `POST /api/orders/{id}/invoice` (`salesman` WAJIB saat antre, C7: `lib/order-salesman` cek `accurate_employee` aktif -> `masterSalesmanId` + `salesmanListNumber` di setiap baris, bentuk sama dengan Order Principal; daftar pilihan `GET /api/orders/salesmen`) -> PostgreSQL `invoice_outbox` menyimpan payload dan snapshot program dalam satu insert. Status per order di daftar Order Masuk: `GET /api/orders/invoice-status?ids=` (baca saja).

- `lib/accurate-invoice-write.ts`: membawa bonus SKU pasti sebagai baris gratis; bonus yang SKU-nya belum dipilih menahan pembuatan payload.
- `lib/program-realization.ts`: cocokkan database (caller), record ID, pelanggan, tanggal, cabang, SKU, unit, harga, jumlah, dan diskon. Mismatch tidak menjadi realisasi; biaya bonus kosong, bukan nol.
- `lib/program-realization-store.ts`: baca faktur Accurate dan simpan hasil verifikasi pada antrean yang beridentitas tepat. Pemicu: setelah cron mengirim faktur, detail webhook/sync, atau tombol Periksa Accurate.
- `/summary/program` (`app/(dashboard)/summary/program/SummaryProgram.tsx`) -> FastAPI `/summary/program/{ekstrak,form,setujui}`: Summary Program On Faktur jalur AI (`summary_ai`: router Ariaseta, cadangan Mistral) tiga pembaca + penjaga; peringatan dijawab per baris di samping kutipan surat, Setujui terkunci sampai 0 peringatan, Form PDF ReportLab. Tidak menulis aturan promo; tombol masuk dari header /summary.
- `/summary/realization` -> `/api/summary/realization`: laporan per periode, paginasi keyset 100 order, rencana vs realisasi terverifikasi per program, jumlah bonus, waktu pemeriksaan, ekspor CSV. Nilai sebelum retur; penyesuaian retur dan harga pokok bonus belum otomatis.
- Klik nomor faktur -> `/faktur?invoiceId=&databaseId=` -> panel detail yang sudah ada -> API faktur memeriksa database sesi sebelum mengambil record. Tidak mencari atau memasangkan lewat nomor faktur.
- POST pemeriksaan realisasi memakai `lib/request-origin.ts`: Origin harus cocok dengan alamat publik terkonfigurasi (BETTER_AUTH_URL/NEXT_PUBLIC_APP_URL), bukan alamat internal proxy. Konfigurasi produksi kosong dan origin asing ditolak; `request-origin.test.ts` menguji batas ini.
- `db/migrations/0005_program_realization.sql`: tiga kolom nullable pada outbox + indeks periode dan identitas faktur; baris lama tidak diberi snapshot karangan. `lib/program-realization.test.ts` menguji diskon per PCS, bonus, mismatch, dan pengulangan pemeriksaan.
- Pengiriman Accurate tetap memerlukan gate aktif, database tujuan cocok, petugas eksplisit, dan pemeriksaan satu faktur uji. Memasang fitur tidak mengirim faktur atau mengaktifkan draft secara otomatis.

Surat Kino berlapis teks -> `python_backend/kino_letter.py` -> draft; scan memakai Mistral OCR 4.1. Kelompok/varian/kemasan/kode diisi otomatis oleh `kino_letter.match_groups` (kata surat dijelaskan nama master, atau padanan `ALIAS_KELOMPOK`), diterima hanya bila `_apply_native_kelompok` menurunkan kode yang sama; yang tidak pasti tetap kosong untuk operator. Surat "KHUSUS LD JAWA" tidak dibuat barisnya. `summary_rules.py` memeriksa kelas outlet; `outlet_class.py` menyimpan keanggotaan kode outlet dasar, `import_outlet_class.py` memuat hit list. Kelas belum dimuat menahan program. `test_kino_letter.py` dan `test_summary_rules.py` menguji parser, tier, dan kelas outlet.

### Order per cabang Accurate (O1, Oktober 2026 — DRAFT zona §3; putaran perbaikan 1)
Keputusan owner 12 Okt: pelanggan cabang X hanya dipesankan barang ber-cabang X; cabang salesman = cabang karyawannya di Accurate;
`FRN` -> SHINZUI; promo terhubung di Order Sales DAN Order Baru dengan pratinjau = tersimpan.
Kontrak O2: `docs/handover/O1-KONTRAK-ORDER-CABANG.md`. Skema: `db/migrations/0033_order_cabang.sql` / `docs/handover/DDL_O1.sql`.

`lib/sync.ts` item/list.do (`charField2` tag divisi, `suspended`) -> `barisItem` -> `lib/order-cabang.ts cabangDariTag` (konstanta `TAG_KE_CABANG` + tabel `branch`) -> `item.branch_id` (NULL = tak bisa diorder; tag tak dikenal dihitung di `tagTakDikenal` hasil sync; jawaban tanpa key `charField2` = cabang lama tetap, `tagBila`); customer/list.do `suspended` -> `customer.suspended` (field absen di detail.do webhook tidak menimpa).
Order Sales/Order Baru -> `GET /api/customers/search`, `GET /api/items/search` (`cabangTanpaBarang`; `stok`/`gudangStok`/`stokPer` = stok gudang GD01 dari webhook `ITEM_QUANTITY` (24 Des 2026, `simpanStokWebhook`; kiriman > 5 menit diabaikan) dan sync `item_stock` 4x sehari (selalu putaran penuh dari halaman 1, checkpoint diabaikan; sapuan nol melewati barang yang berubah selama putaran), tampil di hasil, info saja), `GET /api/items/stok?no=` (12 Nov 2026: kartu barang terpilih `PemilihBarang` -> Accurate `item/get-stock.do?warehouseName=GD01` lewat `resolveSyncCredentials` + `lib/accurate-baca` `ambil`, `jumlahGetStock`/`teksStok`; baca saja, tidak menulis `item`; gagal = angka sync + "per sinkron"; `raw=1` = bentuk jawaban Accurate), `GET /api/customers/lookup` (salesman per cabang), `GET /api/customers/rute` (FK-MSM: kode toko JKS tanpa akhiran -> pelanggan cabang salesman, `cocokKodeRute`/`pilihPelangganRute`; dipakai pemilih "Toko di rute hari ini") -> `POST /api/orders/preview` -> `cakupanCabang` (`tripwireIzin`; internal `order.view` = semua; sales = `sales_profile.sales_code` + `accurate_linked` -> `accurate_employee.branch_id`) + `periksaOrder` (pelanggan aktif/bercabang/dalam cakupan, barang = cabang pelanggan, harga per baris `putusanHarga`: master `hargaSah` = tier cabang PELANGGAN/default > 0 bila ada — harga petugas di baris itu 409 `HARGA_PETUGAS_TIDAK_DIIZINKAN`; harga petugas `order.create` > 0 hanya baris tanpa master sah) -> FastAPI `/orders/preview` (`customer_no` diteruskan) -> `hitung_promo` (aturan terbit + kelas outlet + channel) -> `result` per baris + `sidik`.
Simpan (WAJIB `sidik`, `cocokkan` -> `PRATINJAU_BERUBAH`): Order Sales FastAPI `POST /websales/orders` -> `hitung_order` (channel master + `order_cabang.periksa` cookie sesi sales -> `POST /api/orders/harga` + `hitung_promo`) -> permintaan (kuantitas + sidik); tarik `pull_once` (halaman keyset) -> `store_order` -> `hitung_order` (CRON_SECRET) -> cocok sidik -> DIBEKUKAN `draft` (lines berharga + `sumber_harga`, rules, sources, result); tidak cocok/aturan cabang/channel = `rejected` permanen (`websales_store.mark_rejected`); Next tak pasti / CRON_SECRET beda = 503 berhenti. Order Baru FastAPI `POST /orders` -> `store_order` sama (harga petugas hanya baris tanpa master sah, tidak ditimpa). Rilis O1 + O2 bersamaan (owner sesi 13).
Beban & letak diskon (owner 1 Nov 2026): benefit Summary `8+3+1.5D` -> `Tier.beban` (D = tanggungan distributor); `summary_rules.rantai_posisi` menulis sell-in (program kuota) di DEPAN dan lainnya rata kanan ke kolom 5 dalam urutan surat (distributor terakhir), kecuali principal Kino/Dahlia/Forisa (`POSISI_LAMA`, urutan lama); principal program dari kolom `principle` baris Summary. `summary-bridge` memuat satu `promo_rule` per komponen (tingkat i*100+k) dengan bebannya; program kuota = beban SELLIN. `promo-recap` menggolongkan menurut beban ATURAN (selain Kino/Dahlia/Forisa boleh lintas kolom, `POSISI_KETAT`), SELLIN ke kartu Sell-in (tidak diklaim) dan memeriksa kuota beli (`/orders/kuota`, budget per surat+kode) secara berurutan tanggal; yang lewat = tak bertuan. Bonus berambang karton dibandingkan dalam karton (isi dari faktur).
Kuota promo sell-in (owner 1 Nov 2026, surat MSM): program Summary yang keterangannya memuat "kuota beli" -> `Program.kuota`. Budget per surat + kode di SQLite `promo_kuota` (satuan terkecil), diisi lewat `/orders/kuota` (`KuotaPromo.tsx`): unggah Rincian Faktur Pembelian + Penjualan Accurate -> `kuota_beli.hitung_budget` (beli berdiskon surat - jual berdiskon sama sebelum program mulai) -> POST `/orders/kuota` (izin `summary.edit`). `hitung_promo` memberi `calculate` sisa = budget - `result.kuota` order beku; baris yang melebihi sisa tanpa diskon, bonus melebihi sisa tidak diberikan; bonus berkuota = barang yang sama berharga + diskon 100% (`FrozenBonus.price`, `buildInvoicePayload`). `store_order` menghitung ulang sisa di dalam `BEGIN IMMEDIATE` -> 409 `KUOTA_BERUBAH`. Tier `kelipatan` = langkah bonus berbeda dari minimum ("Beli 40 KRT, kelipatan 5 KRT"). Uji: `python_backend/test_kuota_beli.py`.
Satuan lintas baris (owner 16 Okt 2026): `periksaOrder` menyertakan `rasio` per baris (`rasioSatuan`: unit1 = 1, unit2..5 = ratio item Accurate) di jawaban `/api/orders/harga` dan badan pratinjau ke FastAPI; `order_cabang.periksa` meneruskannya; `summary_rules.calculate`/`suggestions` mengonversi jumlah ke satuan program (`jumlah_dalam`; CTN = KRT) untuk ambang/kelipatan/potongan per satuan, semua baris yang terhitung ikut diskon; rasio yang dibutuhkan kosong -> `RasioKosong` -> `hitung_promo` 409 `RASIO_SATUAN_KOSONG` (order ditahan). Tanpa `rasio` (simulasi Summary) = satuan sama saja. "Setiap Pengambilan"/tanpa minimum = satuan `SEMUA`, hanya diskon persen.
Putaran 2: bonus promo -> `periksaBonus` (pratinjau sesudah promo; FastAPI `order_cabang.periksa_bonus` -> `/api/orders/harga` mode bonus saat simpan/tarik) -> `BONUS_TIDAK_BISA_DIORDER`; `published_rules` rusak -> `ATURAN_TERBIT_RUSAK` GLOBAL (tarikan berhenti); `outlet_channel` 401/403 -> `ChannelKonfigurasi` -> `KONFIGURASI_SERVER`; `sumber_harga` `master_default`; tautan `pindahkanProfil`. -> `POST /api/orders/[id]/invoice` memakai harga beku; salesman wajib cabang pelanggan (`salesmanBedaCabang`). Antre Faktur: `GET /api/orders/salesmen?branchId=`. Tautan akun↔karyawan: `GET|PUT|DELETE /api/admin/users/[id]/salesman` (DELETE = lepas `accurate_linked`, profil Form Kontrol tetap; ganti kode berlaporan = `KODE_DIPAKAI_FORM_KONTROL`; audit `salesman.link/unlink`). `requireCronSecret` = Bearer konstan-waktu saja.
Uji: `lib/order-cabang.test.ts` (tanpa DB), `lib/order-cabang-pg.test.ts` (PG + E2E promo lintas proses dengan `python_backend/e2e_order_promo.py`), `lib/order-route.test.ts`, `lib/order-salesman.test.ts`, `python_backend/test_order_cabang.py`, `test_websales_pull.py`, `test_orders.py`, `test_order_duplicate_gate.py`, `test_outlet_channel.py`.

UI O2 (Oktober 2026, tahap 1): `components/order/*` — `order-cabang.ts` (logika murni: kode galat O1 -> kalimat + tindakan `galatDariJawaban`, URL pencarian, `barisBedaCabang`, promo per baris/order `promoBaris`/`ringkasPromo`), `order-cabang-api.ts` (cari pelanggan/barang + probe "cabang tanpa barang", `muatCakupan`, `hitungPratinjau` yang selalu mengirim `customer_no`), `useCari.ts` (jeda 300 ms, min 2 huruf, `AbortController`), `PemilihPelanggan.tsx`, `PemilihBarang.tsx`, `PanelPromo.tsx`. Dipakai `app/(dashboard)/sales/OrderSales.tsx` (salesman; probe `GET /api/customers/search?limit=1` = cakupan cabang, `SALESMAN_BELUM_TERHUBUNG`/`SALESMAN_TIDAK_AKTIF` = penjelasan "hubungi Admin" menggantikan formulir; draf ponsel disimpan sebagai kode lalu pelanggan + barang dibaca ulang saat Pulihkan) dan `orders/OrderBaru.tsx` (petugas, semua cabang + saringan cabang, ganti pelanggan beda cabang = konfirmasi buang baris). `orders/AntreFaktur.tsx`: cabang pelanggan dari pratinjau `branch.branchId` -> `GET /api/orders/salesmen?branchId=`. `components/admin/TautanSalesman.tsx` (bagian "Karyawan Accurate (salesman)" di layar User; `GET|PUT|DELETE /api/admin/users/[id]/salesman`). Tahap 2 (kontrak O1 putaran 2): pratinjau membawa `sidik`; simpan Order Sales + Order Baru mengirim `sidik` pratinjau TERAKHIR (kunci pratinjau = channel, tanggal, pelanggan, kode/satuan/jumlah/harga petugas tiap baris — isian berubah = sidik lama usang = simpan terkunci); `PRATINJAU_BERUBAH` (409) = belum tersimpan, angka lama -> baru ditampilkan, pratinjau dihitung ulang, simpan lagi lewat dialog konfirmasi; harga petugas HANYA untuk baris tanpa harga master sah (master baca-saja, `price` tidak pernah dikirim untuk baris master); ORDER_GANDA = centang konfirmasi -> `confirm_duplicate`; kode galat O1 lainnya dipetakan di `order-cabang.ts` (`ATURAN`); ringkasan berlabel "sebelum PPN"; harga cabang default bertanda. Layar User: lepas = tautan mati (profil tetap), ganti kode berlaporan = konfirmasi (`konfirmasiGantiKode`), profil akun lain = pindahkan (`pindahkanProfil`). Promo "hampir dapat" (`suggestions[]` server, bentuk `summary_rules.suggestions`): `bacaSaran`/`pecahSaran` -> kartu kemajuan per baris (`KartuPromoBaris` di `PanelPromo.tsx`); tombol "Tambah N UNIT" HANYA program jumlah satu kode = kode baris dengan satuan program (dibaca dari kalimat server) = satuan baris — tombol hanya mengubah jumlah (pratinjau dihitung ulang, sidik lama batal, tidak pernah menyimpan); mix tanpa tombol ("Dihitung dari" di baris pertama), program nilai di ringkasan order; program tercapai = penanda "Program X terpakai". Uji: `components/order/order-cabang.test.ts`; Playwright `tests/fiori-order-cabang.spec.ts` + mock bersama `tests/helpers/order-cabang-mock.ts`.
O3 riwayat beli toko (12 Okt 2026 sesi 13): panel "Biasa diambil toko ini" `components/order/RiwayatBeli.tsx` (Order Sales + Order Baru, sesudah pelanggan dipilih) -> `GET /api/customers/riwayat-beli?customerNo=&bulan=3` (izin/cakupan = `customers/search`; `cakupanCabang` + `tolakCabangLain`) -> SATU kueri `sales_invoice` per pelanggan (indeks `customer_no`; `trans_date` teks dd/MM/yyyy, `raw_data` string JSON -> `detailItem[]` hanya untuk faktur di jendela 90 hari, CTE `w` MATERIALIZED = diurai sekali per faktur; faktur rusak — tanggal mustahil / raw_data bukan JSON — dilewati + dihitung `ringkasan.dilewati`, bukan 500; faktur yang dihapus di Accurate masih terhitung: cache tanpa penanda) -> `lib/riwayat-beli.ts` (murni: `ringkasRiwayat` per barang + satuan, `bulanTeramati` = definisi rata-rata, bonus harga 0 tidak dihitung, faktur tanpa rincian dilaporkan) + master `item` (`alasanBonus` = barang yang kini tak bisa diorder bertanda). Tombol Tambah: `bacaBarangKode` (items/search cabang pelanggan; dibatalkan bila pelanggan diganti sebelum jawaban tiba) + `satuanTambah` -> `sisipkanBaris` (jumlah = `saranTambah` = rata-rata − stok toko, ke atas; 12 Nov 2026: sales WAJIB isi stok toko per barang+satuan (`bacaStokToko`, bulat ≥ 0), 0 = "Stok toko cukup" tanpa tombol; petugas kosong = 0; stok toko hanya di layar) -> pratinjau dihitung ulang (sidik). Uji: `lib/riwayat-beli.test.ts`, `lib/riwayat-beli-pg.test.ts`, Playwright `tests/fiori-order-cabang.spec.ts` (O3). Kontrak: `docs/handover/O1-KONTRAK-ORDER-CABANG.md` §3.

### Aturan Promo, Rekap Promo & Normalisasi Diskon (Oktober 2026)
Persetujuan promo (23 Des 2026, owner Q795A-C): `/summary` (LangkahGerbang) -> `POST /api/promo-rule/from-summary {draftId, catatan}` -> `ajukanPromo` (`lib/promo-persetujuan-db.ts`) menyimpan salinan beku di `promo_pengajuan` (0059; aturan, outlet, peserta, sidik bukti), BUKAN langsung `promo_rule`. `/persetujuan-promo` -> `GET/POST /api/promo-rule/pengajuan` -> `rincianPengajuan` (uji periode + ambang, tabrakan surat lain, beda, dampak `omzet_barang_hari`) / `putuskanPromo`: SM (`persetujuan_promo.sm`) -> Accounting (`persetujuan_promo.accounting`), tiga orang berbeda; persetujuan Accounting baru memuat salinan itu ke `promo_rule` source 'surat'. Versi baru mengganti SEMUA aturan barang surat itu (juga ketikan/Excel) mulai tanggal berlakunya; masa sebelumnya tetap memakai aturan lama (kelompok berakhiran `[s.d. TANGGAL]`). Hentikan = semua aturan barang surat itu, termasuk sisa versi lama yang masih berjalan, dipotong sampai kemarin; lanjutkan = isi versi itu saja, mulai hari ini, oleh orang ketiga. Tarif khusus toko (`customer_code`) di luar pengajuan dan hanya disebut ke pemeriksa.
- Surat yang sudah disetujui terkunci (`suratTerkendali`, tanpa melihat principal) di `/api/promo-rule`, impor Excel `/api/promo-recap` (baris dilewati dan disebut), dan `/api/promo-outlet` (tunjuk); ubah lewat pengajuan baru. Bukti dan pernyataan di `/api/promo-rule/approval` terkunci per draf selama diajukan atau berlaku (`buktiTerkunci`). Aturan ketikan dan impor Excel untuk surat lain tetap seperti dulu.
- Peserta yang disetujui disalin ke `promo_outlet` sebagai daftar beku `NAMA #<id pengajuan>` yang tidak bisa ditulis lewat `/api/promo-outlet`. Daftar asal bebas diubah, tetapi baru berpengaruh sesudah promonya diajukan ulang.
- Mesin order: `python_backend/promo_disetujui.py` -> `GET /api/promo-rule/disetujui` (CRON_SECRET, cache 60 detik, gagal tertutup) menjawab program dan masanya dari `promo_rule` (`masaProgram`; juga baris surat yang dibetulkan di Aturan Promo, dan semua program yang dilebur jadi satu baris tingkat nota) -> `orders.aturan_dipakai(order_date)` hanya memakai program yang ada di gerbang faktur pada tanggal order; tidak ada satu pun = 409 `ATURAN_BELUM_DISETUJUI`.
`/aturan-promo` -> `GET/POST/PATCH/DELETE/PUT /api/promo-rule` -> tabel `promo_rule` (sama dengan importir Rekap Promo dan jembatan Summary).
`/rekap-promo`, `/normalisasi-diskon` -> `GET /api/promo-recap` -> `lib/promo-recap.ts recap()` atas `sales_invoice.raw_data` + `promo_rule` aktif + `promo_outlet` + `discount_normalization`.
- Kecepatan Rekap Promo (19 Des 2026): nama cabang dibaca dari kolom `sales_invoice.cabang_faktur` (0051; diisi `ringkasFaktur` saat sinkron + `scripts/backfill-cabang-faktur.mjs`), baris yang masih NULL jatuh ke `raw_data`; riwayat PO pertama hanya dibongkar untuk pelanggan di rekap itu yang mungkin peserta (`outletPertama`), tanpa saringan cabang; `recap()` mencocokkan tiap baris dengan aturan barang itu + tarif outlet itu saja (`calonAturan`), bukan seluruh aturan. `raw_data` dibaca 100 faktur per giliran supaya proses web tidak tertahan. Uji: `lib/promo-recap-pg.test.ts`.

- Saringan **Periode** Aturan Promo: `?dari=&sampai=` (ISO), semantik BERSINGGUNGAN (`bersinggungan()` di `lib/promo-recap.ts`): ujung kosong = tak terbatas di aturan maupun saringan; digabung dengan principal/jenis/beban/q di server. Rentang terbalik -> 400.
- **Normalisasi wajib beraturan**: `alasanTakBerlaku(rule, baris, golongan, daftarOutlet, poPertama)` = satu-satunya definisi "aturan berlaku" — principal = cabang faktur, tanggal dalam periode, outlet diizinkan daftar peserta / tarif milik outlet, bentuk potongan (tingkat faktur ↔ aturan seluruh nota; per barang ↔ aturan barang itu atau tarif outlet), PO pertama, beban (Disc Claim = PRINCIPAL, Disc Distributor = DISTRIBUTOR). Nilai/posisi sengaja tidak dicocokkan.
  - Rujukan keputusan = KUNCI aturan `kunciAturan()` (principal, surat, kelompok, barang, outlet, tingkat = kolom `idx_promo_rule_key`), id hanya jejak/cadangan. Impor Summary/Excel yang mengganti id tidak memutus keputusan; isi aturan tetap dinilai ulang tiap rekap.
  - `recap()` mengisi `calonAturan` per baris tak bertuan dan hanya memakai keputusan yang aturannya masih berlaku; `aturanId` = id aturan yang berlaku SEKARANG. Disc Claim yang dipakai masuk program surat yang dirujuk (`ProgramRecap.normalisasi/normalisasiBaris` = bagiannya, tampil "termasuk Rp … dari normalisasi" di Rekap Promo); tidak ada lagi baris program "NORMALISASI".
  - Keputusan yang TIDAK dipakai (lama tanpa aturan — keputusan pengguna 2 Okt 2026; aturan hilang/nonaktif/tak berlaku; nominal berubah) tetap tersimpan dan melekat di barisnya (`bekasNormalisasi` + sebab), bisa disaring di Normalisasi Diskon dan dirujukkan ulang (simpan menimpa keputusan lama).
  - Pilihan di layar = SURAT yang punya aturan berlaku untuk setiap potongan terpilih; tiap potongan memakai aturannya sendiri (aturan surat dibuat per barang). `POST /api/promo-recap/normalisasi` wajib `rows[].promoRuleId` per baris (`promoRuleId` di badan = cadangan); opsi layar "Otomatis per baris" hanya memilih bila potongan punya TEPAT SATU aturan bernilai sama (selain itu dilewati); aturan hilang/nonaktif -> 409, tidak berlaku -> 422 dengan sebabnya. Syarat PO pertama hanya dinilai rekap (butuh riwayat).
  - PO pertama (`pemberianPertama` riwayat + `temuanPoPertama` gerbang, `lib/promo-recap.ts`) hanya menilai outlet PESERTA aturannya: parameter wajib `berhak` (gerbang = daftar + channel seperti `berlaku`; Rekap = `berhakDaftar(members)`). 23 Nov 2026: surat listing Indomaret BP2609008707 sempat menahan Lotte Mart C-LO0013 yang 3%-nya tarif outlet D1.
  - `db/migrations/0025_discount_normalization_rule.sql`: `discount_normalization.promo_rule_id bigint` + `promo_rule_key text`, NULL-able, TANPA FK (impor mengganti id aturan; keputusan yang kuncinya hilang tidak dipakai rekap, bukan dihapus).
- Uji: `lib/promo-recap.test.ts` (penjaga + periode, logika murni), `tests/normalisasi-aturan-promo.spec.ts` (Playwright, API dipalsukan).

### Stok yang bisa dipesan (24 Des 2026, owner Q168, Q169, Q326, Q1023, Q1064, Q1065, Q1067)
Bisa dipesan = stok gudang utama (`item.quantity`, webhook + sync) - order yang belum difakturkan - barang ditahan. Accurate tidak mengurangi stok gudang dengan Sales Order, jadi pengurangannya hanya di sini. Tidak menulis Accurate dan tidak memblokir order di server. Status dan penjaganya: `docs/MESIN_STATUS.md` butir 17. Tabel: `db/migrations/0069_stok_order.sql`.
- Alokasi (`lib/stok/db.ts` `alokasiBerjalan`, simpanan 3 detik): `stok_so` (SO Accurate) + permintaan dan order web (FastAPI `GET /orders/berjalan`, token layanan, `python_backend/routers/orders.py`) dikurangi yang sudah `posted` di `invoice_outbox`. Bila FastAPI tidak terjawab, atau SO belum dicocokkan lebih dari 4 jam, angkanya tetap keluar dengan `peringatan`. Order dari Order Sales membawa `minta` dan `pada` permintaannya, jadi urutan rebutan stok mengikuti jam Sales mengirim.
- `stok_so` diisi webhook `SALES_ORDER` (`lib/accurate-webhook.ts` `soDariWebhook` -> `lib/stok/so.ts` `segarkanSo`) dan pencocokan tiap 3 jam (`instrumentation.ts` -> `mulaiJadwalStok` -> `cocokkanSo`, GET Accurate). Putaran yang sama mencatat barang laku yang kosong (`sapuKosong` -> `stok_kosong`).
- Order Sales dan Order baru: `components/order/KurangStok.tsx` -> `GET /api/stok?bagian=cek&kode=...`; kurang = pilih penyelesaian (tunggu, cek gudang lain, sisanya menyusul, ganti, batal), dibaca ulang tepat sebelum kirim, lalu dicatat `POST /api/stok { aksi: "kurang_catat" }` sesudah order tersimpan atau hasil kirimnya belum pasti (gagal = tersimpan di perangkat, bisa diulang). Ganti toko = kekurangan toko sebelumnya tidak ikut. Rincian order memakai `untuk=web:<id>`: hanya order yang masuk lebih dulu yang mengurangi.
- `/stok` (`app/(dashboard)/stok/Stok.tsx`, `?bagian=`, `?barang=`): Sisa barang (tahan, lepas, cek gudang lain dari Accurate), Barang kurang, Penjualan hilang (perkiraan), Sales Order lama. Izin `stok.lihat` dan `stok.atur`; Sales melihat barang divisinya tanpa nama toko pemesan lain, dan hanya kekurangan yang ia catat.
- Uji: `lib/stok/*.test.ts`, `python_backend/test_websales_pull.py`, `tests/fiori-stok.spec.ts`.

### Pemeriksaan kredit lintas principal (24 Des 2026, owner Q1025, Q1037, Q1038, Q1061-Q1063)

Piutang satu toko di semua divisi untuk Credit Control, dan jalan pengajuan saat ordernya perlu dilihat. Status dan penjaganya: `docs/MESIN_STATUS.md` butir 18. Tabel: `db/migrations/0070_kredit_periksa.sql`. Tidak menulis Accurate.
- Toko yang sama = kode dasar pelanggan yang sama dan namanya cocok, atau disahkan di `toko_grup`. Jumlah semua principal hanya ditampilkan untuk yang disahkan. Angka dari cache `sales_invoice` + `customer` (webhook), dihitung saat dibuka (`lib/kredit/db.ts` `SETOKO`).
- `/kredit` (`app/(dashboard)/kredit/{Kredit,Toko}.tsx`, `?bagian=`, `?id=`, `?lapor=<kode pelanggan>`): Pengajuan, Order berisiko, Toko, Pengecualian. Rincian piutang divisi lain hanya untuk `kredit.lihat` dan `kredit.putus`; yang lain hanya melihat pengajuannya sendiri atau yang menunggu langkahnya.
- `GET/POST /api/kredit`, `GET /api/kredit/bukti`. Admin Order mendapat tanda ya/tidak saja (`bagian=antre`, `bagian=cek`) di Antrean Faktur dan Order Masuk (`components/order/PeriksaKredit.tsx`), tanpa nama principal dan angka.
- Faktur yang diajukan tidak dikirim: `invoice_outbox.tahan_kredit`, dibaca `lib/invoice-sender.ts` (antrean dan klaim), diisi `lib/kredit/db.ts` dan `lib/invoice-outbox-actions.ts` `antrekan`.
- Sales melapor "toko sudah bayar" dari panel nota kunjungan atau `/kredit`; bukti (JPG, PNG, PDF, paling besar 5 MB) disimpan bersama bukti Kasir (`lib/kasir/bukti.ts`) dan disajikan lewat `/api/kredit/bukti`.
- Uji: `lib/kredit/*.test.ts` (`kredit-pg` butuh Postgres), `tests/fiori-kredit.spec.ts`.

### Pengiriman, bukti terima, dan SRB (24 Des 2026, owner Q102-Q107, Q174-Q190, Q1026, Q1070-Q1079)
Tidak menulis Accurate, tidak membuat pelunasan, dan tidak mengubah stok. Status dan penjaganya: `docs/MESIN_STATUS.md` butir 15-16. Tabel: `db/migrations/0068_pengiriman_srb.sql`.
- `/pengiriman` (petugas; tab Perjalanan, Tindak lanjut, Nota dan uang, Kendaraan; `?bagian=`) dan `/pengiriman/[id]` -> `GET|POST /api/pengiriman` (`{ aksi }`, izin tiap aksi di route) -> `lib/pengiriman/db.ts`. Izin: `pengiriman.lihat`, `.atur` (susun, berangkat, tutup), `.gudang` (hitung barang dan nota kembali, periksa retur), `.driver`; COD diterima pemegang `kasir.catat`, nota asli diterima pemegang `pelunasan.kirim`.
- `/pengiriman/jalan` (driver) -> `GET /api/pengiriman?jalan=1` (hanya perjalanannya sendiri) dan `POST /api/pengiriman/hasil` (form + foto). Tanpa sinyal: `public/sw.js` menyimpan daftarnya, `jalan/antrean.ts` (IndexedDB `kirim-luring`) menyimpan laporan beserta fotonya dan mengirim ulang; `kiriman` mencegah laporan ganda dan laporan akun lain tidak ikut terkirim.
- Faktur dimuat dari cermin `sales_invoice`; barangnya dibekukan saat berangkat. Rincian faktur yang belum terbaca ditandai, bukan dianggap kosong. Batas kirim = H+2 hari kerja (`batasKirim`, `lib/kalender-kerja.ts`).
- Foto bukti: folder privat `data/private/pengiriman`, dibaca lewat `/api/pengiriman/foto/[file]` (login + hak atas notanya), dihapus cron `cleanup-uploads` sesudah 120 hari. Cetak surat jalan dan SRB: `/api/pengiriman/cetak`.
- `/retur` -> `GET|POST /api/retur` -> `lib/retur/db.ts`: penolakan Admin sebelum SRB, dan putusan permintaan sebelum 28 Des 2026 (`form-kontrol/PutusanRetur.tsx`, `?telusur=` mencari faktur asal di semua divisi toko yang sama, permintaan sebelumnya, dan nomor retur terakhir toko itu; `sales_return` tidak menyimpan barangnya) -> `terbitSrb` -> ikut perjalanan saat tokonya dimuat -> `ambilRetur` (driver) -> `periksaAmbil` (gudang) -> `catatReturAccurate` (nomor retur yang dibuat orang di Accurate, dicocokkan dengan cermin `sales_return`, toko, dan divisi).
- Sales: `form-kontrol/visit/[custCode]/PengirimanToko.tsx` -> `GET /api/form-kontrol/pengiriman` (cakupan rute Sales; divisi menurut principal kunjungannya).
- Uji: `lib/pengiriman/*.test.ts`, `lib/form-kontrol/stok-pg.test.ts`, `tests/fiori-pengiriman.spec.ts`, `tests/fiori-retur.spec.ts`.

### Pelanggan 360 (P1.6, 23 Des 2026, owner Q10, Q63-Q67, Q1157-Q1162)
- `/pelanggan` (menu Operasional Sales) -> `GET|POST /api/pelanggan` -> `lib/pelanggan/db.ts`. Izin: `pelanggan.lihat` (divisi menurut penugasan akun: cabang karyawan Accurate + principal di JKS), `pelanggan.semua_divisi`, `pelanggan.sahkan_toko`. Setiap kueri disaring `cakupanPelanggan`, dan transaksi disaring lagi menurut cabang fakturnya (`cabangBoleh`; satu kode kadang difakturkan di dua divisi). Retur disaring menurut seri nomornya (`divisiRetur`, `lib/retur-divisi.ts`; dipakai juga Kinerja Sales dan Rekonsiliasi KPI), dan retur yang nomornya tidak menyebut divisi hanya untuk akun semua divisi; toko divisi lain dijawab "tidak ditemukan".
- Satu toko (`?no=`): `bacaToko` membaca `omzet_barang_hari` (sampai kemarin), `sales_invoice`, `sales_return`, `ao_control_daily`, `jks_master`, `invoice_outbox`, `peluang_jual`, `toko_catatan`. Tidak memanggil Accurate dan tidak dikirim ke layanan AI. Piutang tetap per divisi, tidak dijumlahkan ke limit apa pun.
- Kondisi (`lib/pelanggan/aturan.ts`): toko dibanding kebiasaannya sendiri (berisiko bila melewati 2 kali jarak belanja biasa, sedikitnya +7 hari; tidak aktif 90 hari atau 3 kali jarak biasa). Hanya urutan tindak lanjut, bukan penilaian kredit. `sebabMungkin` menampilkan data tertinggal, kode lain, order tertahan, barang kosong, nota lewat tempo, dan retur sebelum toko disebut berhenti.
- Kelompok toko (`toko_grup`, 0064): kode dasar yang sama baru dibaca bersama setelah disahkan petugas (`sahkanCocok` massal bila kode, nama, dan jenis sama; `putusGrup` satu per satu dengan alasan). `nama_sah` menyimpan nama saat disahkan: nama yang berubah keluar sendiri sampai diperiksa lagi. Tidak mengubah pelanggan, kode, limit, atau izin.
- Peluang lintas principal (`lib/form-kontrol/peluang-db.ts`): daftar bulanan memakai kode + nama yang sama ATAU kelompok yang disahkan, dan mengeluarkan yang diputus "bukan toko yang sama". Faktor "kesesuaian kebutuhan" (25%) dari `barang_relasi` + `barang_katalog` yang sudah disahkan BD di Pusat Barang; belum ada = faktor dilewati. `usulPeluang` dari halaman toko (principal di luar tugas pengusul; jawabannya sama walau sudah ada di daftar) -> `usulkanPeluang`: ke Sales bila kelompok sah, terdaftar, dan pemilik JKS jelas; selain itu ke BD. `hasilPeluang`: pembelian ulang 30/60/90 hari dengan pembanding.
- Uji: `lib/pelanggan/*.test.ts` (aturan, izin route, Postgres evaluasi), `tests/fiori-pelanggan.spec.ts`.

### SuPer AI (P1.3, 23 Des 2026, owner Q3-Q5, Q15-Q24, Q31, Q425, Q439, Q697-Q702, Q744-Q750, Q864-Q911, Q950, Q1126-Q1140)
Satu asisten, empat pintu (panel samping, halaman `/super-ai`, Cari menu Ctrl K, penjelasan di layar Form Kontrol), satu riwayat. **AccAPI yang membaca data dan menghitung; AI hanya memilih keahlian yang diizinkan, merangkum panduan, atau menjelaskan fakta yang sudah disamarkan.** Tidak ada jalur tulis dan tidak ada panggilan Accurate.
- Alur: `components/super-ai/{Tombol,Panel,Percakapan,Jawaban}.tsx` (dimuat saat dibuka) -> `POST /api/super-ai` -> `lib/super-ai/asisten.ts` `tanyaSuperAi`: judul panduan persis -> `pilihKeahlian` (`aturan.ts`, 22 keahlian, izin tiap keahlian di tabel `KEAHLIAN`) -> `keahlian.ts` `KERJA` (SELECT saja, cakupan akun yang sama dengan layarnya) atau `panduan.ts` (SOP resmi, Kamus KPI, `lib/chatbot/faq.json`, menu) -> bila belum yakin, AI memilih -> kandidat atau petugas yang bisa ditanya. Perintah mengubah data (`mintaUbah`) dijawab dengan panduan atau layarnya, tidak pernah dengan data. Bentuk jawaban dan penulis angkanya di `hasil.ts`.
- Keahlian `kegiatan` (31 Des 2026, `kegiatan.ts` murni + `kegiatan-db.ts`): kerja harian Sales untuk hari ini, kemarin, tanggal tertentu, atau paling banyak 7 hari: check-in, kunjungan, order dan alasannya, tagihan. Atasan melihat timnya, Sales dirinya sendiri; nama Sales atau SPV di pertanyaan mempersempitnya. Persentase jadwal tidak dihitung untuk hari yang JKS-nya diganti sesudah 08.00 WITA atau rencananya tidak tercatat (`rencana_kunjungan_hari`); hari libur kalender kerja tidak menagih check-in. Nama dan rupiah tidak dikirim ke AI.
- Keahlian `toko` (31 Des 2026, `toko.ts`): cari toko di JKS aktif dalam cakupan akun. Ketikan pendek tanpa kata tanya (`tampakNamaToko`) dicari sebagai toko dulu sebelum panduan ditawarkan, karena Sales mengetik nama toko di Cari menu.
- Keahlian `kinerja` menyebut bila targetnya jumlah target toko di JKS (target resmi belum diisi), dan tidak menilai pemenuhan kunjungan bila sebagian rencananya hanya perkiraan.
- Satu-satunya pintu keluar ke AI: `penyedia.ts` `panggil` (Ariaseta/DeepSeek, `ARIASETA_API_KEY`). Sebelum keluar: sakelar fitur, kuota, batas per akun, lalu `samar.ts` `periksaKeluar` (nama, kontak, nominal = tidak dikirim). Jawaban yang memuat angka di luar fakta dibuang; layanan putus = jawaban aturan. Tanya jawab AI bawaannya mati.
- Data (`0063_super_ai.sql`): `super_ai_percakapan`/`_pesan` (milik akun, dihapus pemiliknya; jawaban lama dinilai ulang izin dan cakupannya), `_preferensi` (per akun dan peran, sesudah dikonfirmasi), `_pemakaian` (token, hanya bertambah, tanpa isi), `_umpan`, `_panduan` (SOP per versi). Kuota dan sakelar: `app_setting` `super_ai`.
- `/api/super-ai/{ingatan,umpan}` cukup sesi (milik sendiri); `/kelola` = `super_ai.kelola`; `/panduan` tulis dan pemeriksaan laporan = `super_ai.panduan` (isi jawaban yang dilaporkan tertutup bila pemeriksa tidak punya izin datanya). Pencapaian: Sales mendapat angkanya sendiri, temuan dan sebabnya hanya SPV ke atas.
- Summary Promo (`python_backend/summary_ai.py`) memakai paket token yang sama tetapi tidak tercatat di pusat pemakaian; sisa token dicocokkan manual.
- Uji: `lib/super-ai/*.test.ts` (kasus acuan per peran di `acuan.json`, samaran, penyedia, alur, Postgres evaluasi), `tests/super-ai.spec.ts`.

### Pusat Barang (P1.2, 23 Des 2026, owner Q94-Q94B, Q99-Q99A, Q155, Q160-Q160C, Q198, Q600, Q833, Q1157-Q1158)
`lib/pusat-barang/aturan.ts` (murni) = izin, status, perbandingan barang, syarat ganti nama; `db.ts` = data; `accurate.ts` = satu-satunya jalur ke Accurate; `katalog.ts` = pembaca Excel. Kemiripan hanya menghasilkan usulan: tidak ada fungsi yang menggabungkan barang sendiri.
- `/pusat-barang` (izin `pusat_barang.*`: lihat, usul, sahkan = Admin Master, relasi = BD, gudang, ganti_nama) -> `GET /api/pusat-barang` (`?bagian=`, `?barang=`, `?keadaan=`) dan `POST { aksi }`; izin tiap aksi di tabel `AKSI` route. Semua perubahan dicatat di `barang_log` (append-only) dengan isi sebelumnya.
- Perlu dibereskan: `mappingRusak` (tujuan `principal_mapping` tidak ada/nonaktif di `item`, dengan pemakaian 90 hari) -> `gantiKode` / `hapusMapping` (hanya yang tujuannya tidak ada); `kodeAsing` = kode di berkas order 30 hari yang belum dipetakan.
- Barang baru: `cekBarang` -> `cariMirip` atas semua `item` + kemasan + mapping (barcode, kode principal, ukuran, isi, harga, nama) -> `buatKemasan` (kode principal lain untuk barang yang sama) atau `buatSementara` (`TEMP-<kode principal>-00001`, tidak pernah diposting, dan belum dipakai layar order atau penerimaan). `putusSementara` / `putusKemasan` mengisi `principal_mapping` lewat `hubungkan`, yang tidak menimpa kode milik barang hidup lain; berkas order yang perlu divalidasi ulang disebutkan.
- Ganti nama: `usulGanti` -> disahkan -> `catatSisa` per gudang -> `jalankanGanti` (**menulis Accurate `item/save.do`**, zona bahaya): baca rincian + stok semua gudang -> `syaratGanti` -> klaim baris di DB -> tulis satu kali -> baca ulang -> `bedaRincian`. Selesai hanya bila nama berubah dan kolom lain utuh; selain itu `periksa`, diputus manusia, tidak pernah dikirim ulang sendiri. `periksaLagi` membandingkan ulang dengan rincian yang disimpan sebelum ditulis; `putusGanti` selesai menuntut nama di Accurate sudah nama baru. Kiriman tanpa jawaban baru boleh diantre ulang atau dibatalkan sesudah 20 menit, dan jawaban terlambat tidak menimpa keputusan orang (`hasil_terlambat` di `barang_log`). Stok gagal dibaca bukan nol; barang di "Transit" menahan.
- Otomatis: `instrumentation.ts` -> `mulaiJadwalGantiNama` tiap 30 menit, 07.00-20.59 WITA, hanya bila `app_setting` `pusat_barang.ganti_nama_otomatis` = nyala (bawaan mati), berhenti selama ada satu rencana `dijalankan`/`periksa`; keduanya dibaca ulang tepat sebelum setiap kiriman.
- `/api/items/search` ikut mencari nama lama/baru dan nama kemasan (`lib/pusat-barang/nama-lain.ts`). `item.upc_no` (barcode) diisi sync barang dari `item/list.do`; NULL = belum dibaca.
- Katalog: `POST /api/pusat-barang/katalog` (xlsx lembar Master + Relasi, `pusat_barang.relasi`) -> `imporKatalog` sebagai usulan; yang sudah diputus tidak ditimpa. `putusKelompok` / `putusRelasi`. Hubungan yang sah dibaca faktor kesesuaian kebutuhan di peluang jual (Pelanggan 360).
- Uji: `lib/pusat-barang/*.test.ts` (aturan, katalog, izin route, Postgres evaluasi dengan Accurate tiruan), `tests/fiori-pusat-barang.spec.ts`.

### Kamus dan rekonsiliasi KPI (P0.6, 23 Des 2026, owner Q285-Q294, Q390, Q398, Q678, Q1163-Q1166)
`lib/kpi/kamus.ts` `KAMUS` = arti resmi tiap indikator (rumus, sumber, periode, pembaruan, pengecualian, penanggung jawab, versi). Hitungan di kode yang berubah WAJIB mengubah teks dan menaikkan `versi`-nya; `DEFINISI_KPI` di Kinerja Sales mengambil dari sini. Tidak ada yang menyentuh rumus insentif.
- `/kamus-kpi` (semua akun, `HALAMAN_SEMUA_AKUN`) -> `GET|POST /api/kpi` -> `bacaKamus` / `sahkan` -> `kpi_pengesahan` (append-only, menyimpan salinan isi). Yang mengesahkan: `kpi.sahkan_finance` (nilai uang) atau `kpi.sahkan_sales` (lapangan), `periksaPengesahan`.
- `/kamus-kpi?lihat=angka` -> `GET /api/kpi/rekonsiliasi` (`kpi.lihat`, seluruh perusahaan) -> `rekonsiliasi` (`lib/kpi/db.ts`, baca-saja): `sales_invoice` (faktur, DPP, total), `omzet_barang_hari` (bruto, AO, EC, golongan Sales), `sales_return`, `sales_daily_progress` (closing), `kasir_pelunasan*` (kas, hanya `METODE_UANG`; OTHERS bukan uang), `customer` (outlet fisik) -> `jumlahkan` / `pemeriksaan` / `turunan` (`lib/kpi/nilai.ts`, murni). Data yang belum ada = null = "Belum dapat dinilai", bukan nol. File closing dipilih menurut bulan closing seperti Insentif, dibandingkan sampai tanggal terakhirnya, dan kelengkapannya dilihat per Sales (`closing`); baris Laporan Harian memakai nama supervisor di `branch`, jadi principal yang tercampur tidak dinilai (`closingAsing`).
- `&telusur=sales|toko|faktur|retur|tanpa_rincian|nomor_ganda|outlet_periksa` -> `telusur`: jumlahnya dari seluruh baris, layar menampilkan 300 terbesar. `POST` (`kpi.lihat` + `kpi.sahkan_finance`) -> `terbitkan` (ditolak selama bruto belum selesai dihitung) -> `kpi_terbitan` (append-only, angka + versi definisi dibekukan); `bandingTerbitan` = perubahan sejak terbit.
- Analisis Sales (P1.4, 0065; hanya membaca `omzet_barang_hari`, tidak menulis Accurate): tab Form Kontrol "Analisis Tim" (`tabs/TabAnalisis.tsx`) dan rincian Kinerja Sales -> `GET /api/form-kontrol/analisis?lihat=tim|omzet|promo|frekuensi` (SPV/SM/Admin dalam cakupan) -> `lib/analisis-sales-db.ts` (`ringkasTim`, `uraiOmzet` delapan sebab = selisih, `hasilPromo`, `tinjauanFrekuensi`); aturan murni `lib/analisis-sales.ts` (perkiraan + kisaran, simulasi, penilaian). POST = putusan tinjauan. Tindakan dari temuan: `/api/form-kontrol/tindakan` -> `lib/tindakan-sales-db.ts` -> `tindakan_sales`; layar `form-kontrol/Tindakan.tsx` di Kinerja Sales, Tindak Lanjut, Beranda Sales; tile Beranda `tindakanSales` (`?hitung=1`). Jadwal malam Item Super -> `catatFrekuensiDiterapkan` mencatat hari JKS mulai memakai frekuensi yang disetujui.
- Isi faktur dan retur ringkas (owner 28 Des 2026): `lib/isi-faktur.ts` memilih isian Accurate yang dibaca aplikasi beserta diskon dan keterangannya, nama isian sama dengan Accurate. Dipakai `lib/sync.ts` saat menulis `sales_invoice.raw_data`, `sales_return.raw_data`, dan `retur_barang` (diskon dan keterangan, 0095). Pembaca isian baru = tambah dulu di daftar itu (`isi-faktur.test.ts` memeriksa kuerinya). Data yang sudah ada diringkas sekali dengan `scripts/ringkas-isi-faktur.mjs` (`--cek` = menghitung saja). Faktur sebelum Juni 2026 dan retur lama diisi bertahap oleh `isiFakturLama` dan `isiReturLama` (`omzet-segar.ts`), toko di JKS dulu.
- Angka penjualan terkini (owner 24 Des 2026: data siap sebelum layar dibuka): `instrumentation.ts` -> `mulaiJadwalOmzet` (`lib/form-kontrol/omzet-segar.ts`, tiap 5 menit, produksi saja) -> `isiRincianKosong` (faktur bulan lalu + bulan berjalan yang tersimpan tanpa rincian, atau yang totalnya di daftar sudah berbeda dari rinciannya karena diubah selagi kiriman Accurate mati, diambil lewat detail.do, paling banyak 40 per putaran, yang gagal dijeda 10 menit sampai sejam) -> `isiReturToko` (barang retur: program toko, lalu 112 hari terakhir untuk angka principal, lalu toko rute; batasnya sama) -> `segarkanOmzet` (`tanggalBasi` + `hitungHari` sampai HARI INI). Hitungan malam Item Super tetap ada untuk 6 bulan. `kinerjaSales`: `nyata` termasuk hari ini; `nyataTuntas`, `hari`, laju, perkiraan, dan banding bulan lalu (`uraiOmzet`, `hasilPromo`, tinjauan frekuensi) berhenti di `tuntas` = tanggal terakhir sebelum hari ini. Umur angkanya disebut layar lewat `teksSampai`.
- Rencana harian: jadwal malam Item Super -> `catatRencana` (`lib/kpi/rencana-db.ts`) -> `rencana_kunjungan_hari` (jumlah toko, terjadwal, target per Sales per tanggal). Dibaca `kinerjaSales` supaya mutasi JKS tidak mengubah tanggal yang sudah lewat; tanggal tanpa catatan memakai JKS sekarang dan ditandai perkiraan.

### Kasus antarbagian (P1.5, 23 Des 2026, owner Q37-Q53, Q838-Q843, Q1134, Q1135)
`instrumentation.ts` -> `mulaiJadwalKasus` (`lib/kasus/db.ts`, tiap 5 menit, 07.00-20.59 WITA) -> `putaranKasus` -> `isiPetugas` (juga saat pemeriksaan dijeda) lalu `sapu(jenis)` untuk pemeriksaan yang menyala di `kasus_sapuan` (0060; bawaan mati) -> `SUMBER[jenis]` (`lib/kasus/sumber.ts`, baca-saja: Order Principal, antrean faktur, kunci pelunasan, kasus Kasir, order kunjungan vs faktur, JKS vs master) -> `lib/kasus/kelompok.ts` (satu sebab = satu kasus) -> `rencanaSapuan` (`lib/kasus/aturan.ts`) -> `kasus`, `kasus_dokumen`, `kasus_event` (append-only).
- Pembaca yang gagal, atau salinan master/faktur yang kosong, melempar: kasus tidak disentuh dan galatnya tampil di Pengaturan. Kasus hanya tertutup oleh pemeriksaan ulang; dokumen yang belum bisa dipastikan (`terjangkau`: di luar jendela, sedang dikirim ulang, masih ditunggu) tidak dianggap beres. Pemeriksaan yang dijeda tidak bisa dijalankan dari tombol Periksa ulang. Lebih dari `BARU_MAKS` kasus baru sekaligus ditahan sampai kepala bagian melihat pratinjaunya. Tidak ada penulis ke Accurate.
- Order tanpa faktur (`orderBelumBerfaktur`): batas hari dan gangguan resmi sama dengan `hitungKontrol`, tetapi tokonya tidak harus di JKS dan faktur susulan menutupnya selama terbit sebelum order berikutnya di toko itu.
- `/kasus` -> `GET|POST /api/kasus` (izin divisi `kasus.jks|master|order|promo|incaso|finance|distribusi|sales|pembelian`, `kasus.atur` melihat semua) -> `daftarKasus` / `rincianKasus` / `tindakKasus` (baris terkunci, `periksaAksi`) / `periksaUlang`. `/kasus?lihat=atur` -> `/api/kasus/atur` (`kasus.atur`): pratinjau tanpa tulis, nyalakan/jeda beralasan, petugas + pengganti berperiode (`kasus_petugas`), beban kerja. Kasus yang belum diambil selalu mengikuti petugas hari itu (`isiPetugas`), kecuali kepala bagian memilih orangnya (`pic_dipilih`); yang dibuka lagi ditempatkan dari awal.
- Beranda: ubin `kasus` (`lib/beranda.ts`) = `jumlahUntukSaya`. Pemberitahuan hanya di aplikasi (Q46). Kasus selisih Kasir tetap ditindak di `/kasus-kasir`; di sini hanya cerminnya.

### Keluhan pelanggan (25 Des 2026, owner Q1080, Q777)
`/keluhan` (kantor) dan kartu `KeluhanToko` di layar kunjungan -> `GET|POST /api/keluhan` -> `lib/keluhan/db.ts` (`catatKeluhan`, `tindakKeluhan`; aturan murni `lib/keluhan/aturan.ts`) -> `keluhan`, `keluhan_event` (append-only, 0071) -> `perbaruiKasus` -> `sapu("keluhan")`: satu keluhan = satu kasus di bagian yang menangani. Penyerahan, bantuan, batas waktu, dan pengganti petugas memakai mesin Kasus antarbagian; kasusnya tertutup sendiri saat keluhannya selesai atau dibatalkan.
- Urutan: pastikan transaksi -> putuskan -> laksanakan -> jawaban toko, dicatat orang selain yang melaksanakan: pencatatnya, Sales yang mengunjungi toko itu, atau bagian yang menangani. "Belum beres" membuka putaran baru. Tidak ada penulis ke Accurate: retur, faktur, dan stok tetap lewat halamannya sendiri.
- Cakupan: toko dan transaksi per divisi (faktur INV menurut cabang faktur, retur menurut `divisiRetur`, SRB menurut principal). Yang melihat: pencatat, kepala bagian, bagian pemegang kasusnya (termasuk bantuan), Sales rutenya, dan pembaca Pelanggan 360 di divisi itu; keluhan `pelayanan_sales` tidak terbuka lewat rute, divisi, maupun Pelanggan 360. Mencatat dari kantor butuh `pelanggan.lihat` (divisinya) atau `pelanggan.semua_divisi`; izin kasus saja tidak membuka toko mana pun.
- Dari kunjungan: rute hari itu, luar rute, atau pengganti sementara (`galatBukanRute`, `divisiSalesSah`). Butuh sinyal, tidak diantrekan. Id dari ponsel membuat kirim ulang tidak menggandakan. Foto yang keluhannya belum ditutup tidak dihapus `cron/cleanup-uploads`; dibaca lewat `GET /api/keluhan/foto?id=` menurut hak akun.
- Izin: `form_kontrol.view`, `pelanggan.lihat`, `pelanggan.semua_divisi`, atau izin kasus (`IZIN_KELUHAN`); dua izin bagian baru `kasus.distribusi` dan `kasus.sales`.

### Program toko (25 Des 2026, owner Q1092, Q217, Q1018, Q1110)
`/program-toko` (Admin Promo) dan kartu `ProgramToko` di layar kunjungan -> `GET|POST /api/program-toko` -> `lib/program-toko/db.ts` (aturan murni `lib/program-toko/aturan.ts`) -> `program_toko`, `program_toko_peserta`, `program_toko_bukti`, `program_toko_event` (append-only, 0072). Status tiap toko tidak disimpan: dihitung `statusToko` dari bukti (display, listing, sewa, event) atau dari `omzet_barang_hari` dikurangi retur (target pembelian). Barang tiap retur disimpan di `retur_barang`: diisi webhook retur (`upsertSalesReturnById`), dan yang belum ada diambil tiap 5 menit untuk toko peserta target pembelian lalu toko rute (`isiReturToko`, lib/form-kontrol/omzet-segar). Isian awal dan daftar promo di kartu kunjungan dibaca dari `promo_rule` + `promo_outlet` dengan mesin peserta yang sama dengan pemeriksaan faktur; tidak ada yang ditulis ke sana. Toko dari kunjungan diperiksa `lib/form-kontrol/toko-kunjungan.ts` (dipakai juga keluhan). Tampil juga di Beranda Sales (`perluProgram`) dan Pelanggan 360 (`programToko`). Foto bukti disimpan sampai 400 hari sesudah program berakhir (`fotoDisimpan`, cron cleanup-uploads).

### Menjawab keberatan toko dan Materi Jualan (25 Des 2026, owner Q61)
Kartu `JawabKeberatan` di layar kunjungan (Stok sampai Check-out) menghitung sendiri dengan `lib/keberatan/aturan.ts` `susunJawaban`: yang ditanyakan dulu, data toko (stok yang sudah diisi + `GET /api/form-kontrol/stok`), barang yang habis sebelum kunjungan berikutnya, dan draf pesan yang dibagikan Sales sendiri. Tidak menyimpan apa pun; alasan tidak order tetap dicatat di langkah Hasil kunjungan.
- Kalimat tentang produk hanya dari `materi_jualan` (0073): `/materi-jualan` -> `GET|POST /api/materi-jualan` -> `lib/keberatan/db.ts`. Isinya tidak pernah diubah; perbaikan = materi baru yang `mengganti` materi lama, dan yang lama dicabut tepat saat penggantinya disahkan. Riwayat keputusan di `kontrol_audit_log` (`materi_jualan`).
- Sales membaca `GET /api/form-kontrol/keberatan` (satu alamat per principal per hari, dijaga `divisiSalesSah`), disiapkan sekali bersama rute (`siapkanLuring`) dan terbaca tanpa sinyal. Promo diambil dari kartu `ProgramToko` (`promoToko`), jadi tidak dibaca dua kali; yang belum terbaca disebut belum terbaca, bukan tidak ada.
- SuPer AI (`faktaKeberatan`) hanya menyusun cara bicara dari stok yang disamarkan. Materi resmi dan promo tidak dikirim, dan jawaban yang menyebut mutu, khasiat, atau promo dibuang.

### Toko NKA (25 Des 2026, owner Q1154, Q1153, Q1160, Q1162)
`/nka` (`?akun=<id>`) -> `GET|POST /api/nka` -> `lib/nka/db.ts` (aturan murni `lib/nka/aturan.ts`) -> `nka_akun` (jaringan toko), `nka_titik` (gudang pusat dan outlet), `nka_hubungan`, `nka_urusan`, `nka_cek` (0074). Tidak ada penulis ke Accurate dan JKS tidak diubah. Riwayat perubahan di `kontrol_audit_log` (`nka_*`).
- Hubungan data: titik ke kode Accurate (kode tanpa akhiran divisi, `kodeDasar`), atau outlet ke gudang pemasoknya. Faktur, retur, order (`stok_so`), dan penerimaan (`kirim_nota`) hanya dibaca dari kode yang sudah `sah`, dan pengesahnya bukan yang menghubungkan (juga CHECK di database). Mengganti nama titik mengajukan ulang hubungannya, karena yang disahkan adalah kecocokan namanya; penghubung asal dan yang mengganti namanya (`ganti_id`) sama-sama tidak boleh mengesahkan. Nomor PO tidak ditebak: keterangan fakturnya ditampilkan apa adanya.
- Outlet dinilai dari pemeriksaan, bukan omzet: `nka_cek` (butir dan aturannya `lib/form-kontrol/saran-stok` `periksaCekOutlet`) digabung dengan `cek_outlet_kunjungan` untuk toko yang ada di JKS. Temuan baru beres sesudah butir yang sama dicek ulang dan hasilnya sesuai; "tidak bisa dicek" tidak menutup temuan.
- Kantor pusat: `nka_urusan` (negosiasi, listing, kontrak, persetujuan). Disetujui wajib menyebut dokumennya. Barang listing dipantau dari `omzet_barang_hari` sejak tanggal disetujui: pembelian pertama lalu pembelian ulang 30, 60, 90 hari (`pantauListing`). Peluang listing = dibeli sedikitnya dua jaringan lain 90 hari terakhir dan belum pernah dibeli jaringan itu.
- Foto cek lewat `GET|POST /api/nka/foto` (cap nama, waktu, lokasi), disimpan 90 hari seperti foto kunjungan. Butuh sinyal; tidak diantrekan.
- Izin (`IZIN_NKA`): `nka.lihat` dan `nka.cek` terkunci di divisi tugasnya (`cakupanPelanggan`; retur menurut `divisiRetur`), `nka.kelola` (Supervisor NKA, BD) dan `nka.sahkan` melihat semua principal, begitu juga pemegang `pelanggan.semua_divisi`.
- Kirim ulang dengan id yang sama hanya dijawab tersimpan bila seluruh isinya sama; selain itu 409. Ubah jaringan dan titik membawa `semula` (isi yang dilihat), urusan membawa `versi`.

### Isi Gudang (25 Des 2026, owner Q148-Q161, Q170-Q173, Q192, Q195)
`/gudang` (`?gudang=&bagian=`) -> `GET|POST /api/gudang` -> `lib/gudang/{datang,db,hitung,pindah,persediaan}.ts` (aturan murni `lib/gudang/aturan.ts`) -> 14 tabel `gudang_*` (0075). Accurate tetap acuan jumlah dan tidak pernah ditulis dari sini; yang dicatat hanya yang tidak ada di sana: rak, tanggal kedaluwarsa, batch, barang bermasalah, dan hitungan fisik. Riwayat perubahan di `kontrol_audit_log` (`gudang_*`). Status dan penjaganya: `docs/MESIN_STATUS.md`.
- Salinan Accurate (`lib/gudang/cermin.ts`): `gudang_lpb` (webhook `PURCHASE_INVOICE`), `gudang_pindah` (`ITEM_TRANSFER`, hanya dokumen pengirimannya), `gudang_stok` (`ITEM_QUANTITY` selain GD01; GD01 tetap `item.quantity`). Jadwal `instrumentation.ts` -> `mulaiJadwalGudang`: tiap 10 menit pekerjaan ikutan di bawah, tiap 3 jam dokumennya dicocokkan ulang (juga penyesuaian dan retur pembelian, hanya bila ada yang menunggunya: `cocokkanDokumen`), sekali semalam stok gudang lain dibaca.
- Barang datang (`gudang_datang`): dipasangkan ke LPB hanya bila tepat satu LPB sama persis (`pilihLpb`); selain itu orang yang memilih. Statusnya dihitung ulang tiap LPB itu berubah atau dihapus (`nilaiLpb`). Barang yang ada di gudang tetapi belum ada di stok Accurate selalu dihitung dari catatan datang dikurangi LPB-nya (`belumStokSql`), tidak pernah disimpan di catatan raknya; LPB barang yang sama yang jumlahnya berbeda dan belum dipasangkan orang ikut dikurangkan, karena stoknya sudah bertambah. Yang tidak tertulis di LPB dilepas dari isi gudang saat selisihnya diselesaikan (`gudang_isi.lepas`, `rapikanDatang`) dan kembali bila LPB-nya kemudian menyebutnya. Barang sementara (`barang_sementara`) tersambung sendiri begitu kodenya final (`ikutiSementara`).
- Sisa tiap tanggal (`gudang_isi`, `ikutiStok` -> `susut`): turun mengikuti stok, yang paling dekat tanggalnya lebih dulu. Tidak pernah naik sendiri: stok yang bertambah berarti barang baru yang belum dicatat tanggalnya. Karena itu catatan tidak dipotong sebelum seluruh stok gudang itu dibaca ulang, sesudah catatannya dibuat dan sesudah LPB barangnya terakhir berubah (`sync_state` `item_stock`, atau `gudang_stok:<gudang>` yang hanya maju bila gudang itu berhasil dibaca).
- Barang bermasalah (`gudang_masalah`) mengurangi stok yang bisa dipesan di gudang utama (`lib/stok/db.ts` -> `masalahDiStok`) sampai dinyatakan layak atau dikeluarkan, kecuali sebanyak barang yang memang belum ada di stok Accurate. "Dikeluarkan" menunggu dokumen Accurate: ditutup otomatis bila barang dan jumlahnya sama (`tutupKeluar`; webhook `ITEM_TRANSFER`, `PURCHASE_RETURN`, `ITEM_ADJUSTMENT`), selain itu petugas menyebut nomornya dan dokumennya dibaca dari Accurate (`dokumenAccurate`); keluar bertahap boleh.
- Hitung stok: petugas tidak melihat stoknya. Stok dibaca saat mulai dan saat menyimpan, jadi transaksi di tengah hitungan tidak menjadi selisih (`nilaiHitung`). Selisih dihitung ulang oleh orang lain, diberi sebab, disetujui Accounting, lalu ditutup dengan nomor penyesuaian Accurate yang barang, gudang, dan jumlahnya cocok.
- Pindah gudang: `gudang_pindah_terima` = hitungan fisik penerima. Penerimaan resminya tetap di Accurate (`FULL_RECEIVED`).
- Foto barang bermasalah lewat `GET /api/gudang/foto/[file]`, berkas privat bersama foto pengiriman (`lib/pengiriman/foto.ts`).
- Izin (`IZIN_GUDANG`): `gudang.lihat` (semua bagian termasuk jumlah stok), `gudang.catat` (petugas, tanpa jumlah stok), `gudang.atur` (Kepala Gudang), `gudang.setuju` (Accounting). Yang memutuskan bukan yang melaporkan atau menghitung. Yang tidak melihat stok hanya boleh ditolak "melebihi stok" tiga kali per barang dalam 24 jam, supaya stoknya tidak bisa ditebak (`bolehCoba`).
- Kirim ulang dengan id yang sama hanya dijawab tersimpan bila seluruh isinya sama; selain itu 409 (`isiSama`, `SUDAH_ADA`). Letak dan pindah rak sebagian memakai `gudang_isi.kirim_id`.
- Uji: `lib/gudang/{aturan,cermin,gudang-pg}.test.ts`, `lib/webhook-jenis-pg.test.ts`, `tests/fiori-gudang.spec.ts` (API dipalsukan).

### Pembelian (26 Des 2026, owner Q98-Q101, Q442-Q467)
`/pembelian` (`?bagian=&divisi=&id=`) -> `GET|POST /api/pembelian` -> `lib/pembelian/{db,saran}.ts` (aturan murni `lib/pembelian/aturan.ts`) -> `beli_pesanan`, `beli_baris`, `beli_lpb`, `beli_aturan`, `beli_target`, `beli_po` (0077). Tidak ada penulis ke Accurate. PO di Accurate umumnya baru dibuat saat barang datang, jadi pesanan yang masih ditunggu dicatat di sini. Riwayat perubahan di `kontrol_audit_log` (`beli_*`).
- Saran (`saranBeli`, `hitungSaran`): sasaran stok = penjualan harian (`perkiraanHarian`, dari `omzet_barang_hari`) x (jarak antar pesanan + lama kirim), atau order pelanggan bila lebih besar, ditambah stok pengaman (angka umum di `BAWAAN`, bisa diatur per divisi dan barang); dikurangi stok yang bisa dijual (stok Accurate dikurangi yang ditahan, bermasalah, atau lewat tanggal) dan pesanan yang masih dalam perjalanan; dibulatkan ke kelipatan pesan. Barang pembanding dipakai hanya selama barang baru belum punya penjualan; bila pembandingnya sudah tidak dibeli lagi (kode lama), penjualan dan sisa stoknya terus ditambahkan. Jumlah yang diubah dari saran wajib beralasan (`beli_baris.alasan`, `ALASAN_BEDA`). `stokBerlebih` = stok yang bisa ditawarkan untuk retur atau program. Kode principal di daftar pesanan dari `principal_mapping`. Tidak ada saran yang disimpan.
- Yang sudah datang selalu dibaca dari LPB Accurate (`gudang_lpb`), dipasangkan ke pesanan terlama yang masih menunggu barangnya (`alokasikan`); orang boleh menentukan lain (`beli_lpb`). Pembanding fisiknya dari `gudang_datang`.
- Harga beli = `purchaseAmountBase` LPB dibagi jumlah satuan terkecil (`gudang_lpb.harga`, sebelum PPN, sesudah potongan). LPB 90 hari terakhir dibaca ulang sekali sesudah 0077 (`lib/gudang/jadwal.ts`, penanda `gudang_lpb_harga`).
- `beli_po` = salinan PO Accurate yang belum selesai (`lib/pembelian/cermin.ts`; webhook `PURCHASE_ORDER` dan pencocokan tiap 3 jam di `mulaiJadwalGudang`). Hanya ditampilkan (`KELOMPOK_PO`); menutupnya di Accurate.
- Izin (`IZIN_BELI`): `pembelian.lihat`, `.catat` (petugas), `.atur` (Kepala Pembelian), `.harga` (harga, margin, nilai, target). Tanpa `.harga` semua angka rupiah dibuang di server, bukan disembunyikan di layar.
- Selisih pesanan yang belum diselesaikan menjadi kasus `selisih_beli` (`lib/kasus/sumber.ts`, bagian `kasus.pembelian`). Beranda: ubin `pembelian`.
- Uji: `lib/pembelian/{aturan,cermin,pembelian-pg}.test.ts`, `lib/webhook-jenis-pg.test.ts`, `tests/fiori-pembelian.spec.ts` (API dipalsukan).

### Kas dan Bank (26 Des 2026, owner Q109-Q112, Q141-Q142, Q304-Q314, Q576)
`/kas-bank` (`?bagian=`) -> `GET|POST /api/kas` -> `lib/kas/{lihat,db,mutasi-db}.ts` (aturan murni `lib/kas/{aturan,mutasi}.ts`) -> tabel 0080. Tidak ada penulis ke Accurate, dan tidak ada panggilan ke Accurate saat layar dibuka.
- Salinan Accurate (`lib/kas/cermin.ts`, `lib/kas/jadwal.ts` lewat `instrumentation.ts`): `kas_saldo` (saldo buku per akun per hari), `kas_utang` (ikut pembacaan faktur pembelian untuk Pembayaran tiap 30 menit), `kas_bayar`, dan `kas_ajuan` (FastAPI `GET /payments/kas/pengajuan`, `X-Cron-Secret`). LPB yang dibayar di muka lewat CBD bertanda `muka` senilai uang CBD-nya: bagian itu tidak dihitung sebagai utang dan tidak diusulkan dibayar lagi, sisanya tetap utang. Uang ke pemasok dihitung keluar pada tanggal transfer di pengajuannya (`BAYAR` di `lib/kas/db.ts`), bukan tanggal pembayaran di Accurate, karena CBD dibukukan bertanggal LPB-nya. Piutang dari `sales_invoice`, uang masuk dari `kasir_pelunasan*`, giro dari Kasir.
- Uang yang bisa dipakai = saldo yang dikonfirmasi orang (`kas_konfirmasi`) dikurangi dana khusus. Saldo buku Accurate hanya pembanding. Selama ada akun yang belum dikonfirmasi, kekurangan kas tidak dinyatakan.
- Perkiraan penerimaan (`lib/kas/ramal.ts`): umur faktur saat dibayar per toko dari pelunasan nyata, disimpan harian di `kas_ramal` supaya ketepatannya bisa dibandingkan di layar. Tagihan yang lebih tua dari semua kebiasaan tidak diperkirakan dan jumlahnya disebut.
- Pelunasan yang pembacaannya terputus karena batas permintaan Accurate dilengkapi satu tanggal per putaran (`lengkapiPelunasan`), di luar jam sinkron.
- Mutasi bank: berkas xlsx/csv dibaca di layar, diuraikan di server (`uraiRekening`), disimpan ke `mutasi_berkas` + `mutasi_bank`. Dipasangkan sendiri hanya bila nomornya, atau namanya dengan paling sedikit dua kata khas, tertulis di keterangan bank; nama satu kata dan nominal yang sama hanya usulan. Baris yang tanggal atau nilainya tidak terbaca dihitung dan menahan saldo akhir berkas dari konfirmasi.
- Modal kerja (`kas_modal`, per divisi per bulan): persediaan memakai harga beli LPB terakhir, jadi barang tanpa LPB berharga tidak ikut. Faktur lama tanpa divisi masuk "Divisi belum diketahui".
- Izin (`IZIN_KAS`): `kas.lihat`, `kas.catat` (Finance: saldo, mutasi, pengeluaran rutin), `kas.atur` (Kepala Finance: saldo minimum dan akun yang dihitung). Persetujuan bayar tetap di Pembayaran dan Finance. Beranda: ubin `kas`.
- SuPer AI: keahlian `kas` (Q111) menjawab posisi, cukup atau kurangnya kas, dan 30 hari ke depan dari fungsi yang sama dengan layarnya. Nominalnya tidak dikirim ke AI.
- Uji: `lib/kas/{aturan,mutasi,ramal,kas-pg}.test.ts`, `python_backend/test_kas_pengajuan.py`, `tests/fiori-kas-bank.spec.ts` (API dipalsukan).

### Dana Marketing (27 Des 2026, owner Q241-Q247)
`/dana-marketing` (`?bagian=saldo|dokumen|pindah|pilihan`) -> `GET|POST /api/dana` -> `lib/dana/{lihat,db}.ts` (aturan murni `lib/dana/aturan.ts`) -> tabel 0081 `dana_*`. Tidak ada penulis ke Accurate dan tidak mengubah pengajuan OFF Program.
- Dana Marketing = item OFF Program berbeban DM (`bebanItem`). Item CL ditagih ke principal dan tidak pernah memotong buku ini.
- Saldo tidak disimpan: `hitungBuku` menghitungnya dari `dana_mutasi` (dicatat orang, wajib bernomor bukti) dan `dana_kaitan` (dokumen yang memakai dana). Nilai OFF Program dibaca langsung dari pengajuannya: menunggu -> dicadangkan sesudah OM -> terpakai sesudah Finance membayar. Pengajuan data contoh (`OFF_NYATA`) tidak dihitung.
- Saldo awal = sisa dana pada awal hari tanggalnya. Pemakaian yang dibayar sebelum tanggal itu, sudah memotong lewat pengajuan lain, atau kini milik principal lain tetap tampil di Rincian sebagai "Tidak dihitung" beserta sebabnya. Catatan sebelum saldo awal ditolak. Tanggal OFF Program memakai tanggal transfer yang diisi Finance (`off_payment.payment_date`). Pembayaran dianggap sudah termasuk di saldo awal hanya bila ditransfer sebelum tanggalnya dan dicatat sebelum saldo awal pertama kali dimasukkan (`termasukAwal`), supaya tanggal yang diisi mundur tetap memotong. Pengembalian toko sesudah saldo awal menambah dana.
- `kaitkanOtomatis` memilih sumber hanya bila tepat satu sumber aktif tanpa batasan cabang, area, merek, atau program; selain itu petugas yang memilih.
- Penahan bayar (Q243): `POST /api/off-program-control/batches/[id]/finance-payment` memanggil `periksaBayarDana`. Dana kurang = 409 sampai dananya cukup atau penyetuju mengizinkan; izin berlaku sampai kekurangan yang dilihat penyetuju. Sesudah principal punya buku dana, pengajuan DM yang belum dipilihkan sumbernya juga ditahan (`wajibSumber`), termasuk Potong Tagihan, karena dicatat selagi fakturnya belum dibayar. Principal tanpa buku dana, atau pengajuan sebelum bukunya dipakai, tidak ditahan. Menutup sumber atau mengubah tanggalnya sehingga pengajuan yang belum dibayar lepas dari penahan ini hanya bisa oleh penyetuju. Diperiksa sesudah izin, alokasi, dan bukti; sebelum PDF dan transaksi.
- Salinan Accurate (`lib/dana/cermin.ts`, `jadwal.ts` lewat `instrumentation.ts`, di luar jam sinkron): kwitansi promo toko (potongan 110512 di pelunasan) dan penggantian principal (110507 dan 710005 di pembayaran pembelian) -> `dana_baris`; hari yang sudah dibaca di `dana_baca`. Dokumen yang gagal dibaca tidak menghentikan yang lain: dicoba lagi 20 menit kemudian lalu makin jarang, dan harinya belum ditandai selesai. Enam kegagalan berturut-turut menghentikan putaran itu. Kwitansi yang nilainya, atau jumlah semua kwitansi fakturnya, sama dengan Potong Tagihan OFF Program di faktur yang sama tidak dihitung lagi (`UANG_SAMA`); yang nilainya berbeda dinilai petugas.
- Laporan saldo principal (xlsx/csv, Q246) dibaca di layar, diuraikan di server, lalu dibandingkan dengan buku dana (`bandingkanLaporan`).
- Izin (`IZIN_DANA`): `dana.lihat`, `dana.catat`, `dana.setuju` (pindah dana, koreksi, izin bayar). Beranda: ubin `dana`.
- Uji: `lib/dana/{aturan,dana-pg}.test.ts`, `tests/fiori-dana-marketing.spec.ts` (API dipalsukan).

### Profil Principal (27 Des 2026, owner Q248-Q258)
`/profil-principal` (`?bagian=`, `?code=`) -> `GET|POST /api/profil-principal` -> `lib/profil-principal/{lihat,db,rapat}.ts` (aturan murni `aturan.ts`); unduhan `GET /api/profil-principal/rapat` -> `lib/pptx.ts` (tanpa pustaka tambahan; isi yang tidak muat dilanjutkan di slide berikutnya).
- Angka disiapkan sebelum dibuka: `hitungPrincipal` (tiap 3 jam atau saat hari berganti, `lib/dana/jadwal.ts`) menulis ulang `principal_angka` dan `principal_barang` dari `sales_invoice`, retur, `gudang_lpb`, dan stok. Dasarnya sampai kemarin.
- Pengenal principal (`peta.ts`): dua huruf awal kode barang (alias `kode_master_barang` di Data Principal), pemasok dan nama JKS dari pencocokan nama. Nama yang cocok dengan dua principal tidak ditebak.
- Untung memakai harga LPB terakhir, jadi selalu disebut perkiraan. Untung bersih kosong sampai Finance mengesahkan biaya (`app_setting('principal_biaya')`). Barang tanpa harga beli dihitung terpisah, tidak dianggap nol. Untung kotor selalu dari penjualan sesudah retur; retur yang belum semuanya terbaca disebut, dan nol yang belum terbaca ditulis "Belum terbaca".
- Rentang 28 hari selalu mulai dari 28 hari terakhir. Principal yang berhenti terjual bernilai nol di rentang itu, tidak digeser ke rentang yang lama.
- Harga beli, untung, dan nilai atau persentase utang tidak dikirim ke akun tanpa `profil_principal.angka`; yang tampil hanya penilaiannya. Retur ke principal yang belum dipotongkan (faktur pembelian bersisa minus di `kas_utang`) ditampilkan tersendiri dan mengurangi utang pada "Uang di stok dikurangi utang"; di Kas dan Bank bagian Pembayaran hanya disebut, jadwalnya tidak dikurangi. Nilai klaim dan sumber dana dikirim ke akun berizin itu atau `dana.*`, sama seperti di Dana Marketing. Slide rapat untuk principal selalu disusun tanpa izin itu; slide internal terpisah dan ditolak server untuk akun tanpa izin.
- Kesepakatan (Q256): `principal_kesepakatan`; janji disusun dari catatan rapat oleh aturan biasa, bukan AI, dan baru diingatkan sesudah dikonfirmasi. Beranda: ubin `janji`.
- Izin (`IZIN_PROFIL`): `profil_principal.lihat`, `.angka`, `.catat`, `.atur`. SuPer AI: keahlian `principal` (Q257), nama dan nominal tidak dikirim ke AI.
- Uji: `lib/profil-principal/{aturan,profil-pg}.test.ts`, `lib/pptx.test.ts`, `tests/fiori-profil-principal.spec.ts` (API dipalsukan).

### Manajemen dan laba (27 Des 2026, owner Q267-Q284, Q295-Q342)
`/manajemen` (`?bagian=`, `?periode=`, `?tingkat=`, `?cari=`) -> `GET|POST /api/manajemen` -> `lib/manajemen/{lihat,db}.ts` (aturan murni `aturan.ts`, `ramal.ts`; pilihan rincian `pilihan.ts`); unduhan `GET /api/manajemen/unduh?jenis=pptx|xlsx` -> `lib/manajemen/berkas.ts`.
- Sumbernya jurnal Accurate per tanggal (`lib/manajemen/cermin.ts`, `jadwal.ts` lewat `instrumentation.ts`, di luar jam sinkron, tiga tanggal tiap putaran). Harga pokok faktur = nilai jurnalnya dikurangi penjualan sebelum potongan dan PPN, jadi jurnal faktur tidak dibuka satu per satu; totalnya dicocokkan dengan daftar faktur Accurate, yang berbeda, atau yang jurnalnya berubah dan diubah di Accurate sesudah dihitung, diambil ulang (paling banyak 40 tiap tanggal; sisanya memakai hitungan lama dan dilanjutkan 20 menit kemudian), dan yang belum cocok disebut belum dihitung. Retur dan jurnal lain dibaca rinciannya. Jurnal yang nilainya tidak berubah tidak dibuka lagi. Yang gagal dibaca memakai salinan lamanya, jumlahnya dicatat di `laba_hari.kurang` sehingga harinya belum dihitung selesai, lalu dicoba lagi 20 menit kemudian dan makin jarang.
- Tabel: `laba_faktur` (faktur dan retur), `laba_baris` (biaya dan aset tiap akun), `laba_jurnal`, `laba_hari` (tanggal yang sudah terbaca), `laba_barang` (harga pokok faktur dibagi ke barangnya menurut jumlah x harga beli, jumlahnya tetap), `laba_angka` (siap baca tiap masa dan tingkat), `laba_cocok` (perubahan saldo akun di Accurate dibanding hitungan sendiri).
- Laba mulai September 2026, karena rincian barang retur baru lengkap sejak itu. Gaji, sewa, penyusutan, dan bunga hampir tidak dicatat di Accurate, jadi layarnya menulis "Untung sesudah biaya yang tercatat", bukan laba bersih. Untung tiap principal, kategori, merek, dan barang adalah perkiraan; tiap faktur, toko, Sales, dan divisi dari jurnal.
- Penyebab perubahan (`sebabPerubahan`): jumlah semua sebab tepat sama dengan perubahan untungnya. Bulan berjalan dibandingkan dengan bulan lalu sampai hari kerja yang sama.
- Perkiraan penjualan (`ramal.ts`, `ramal_jual`): sisa bulan memakai bagian akhir tiga bulan sebelumnya, karena penjualan menumpuk di akhir bulan. Koreksi (`ramal_koreksi`) tidak menimpa hitungannya, dan ketepatan dinilai dari hitungan aslinya. `jual_lama` (penjualan harian Desember 2025 sampai Mei 2026, diisi sekali: arsip sampai tanggal divisinya pindah ke Accurate, sesudahnya faktur Accurate) hanya untuk pembanding tahun lalu; mulai Juni 2026 pembandingnya `omzet_barang_hari`.
- Anggaran (`anggaran`, `anggaran_ajuan`): pemakaian biaya dari semua jurnal di akunnya, pemakaian investasi dari jurnal yang dipasangkan. Pengajuan yang disetujui memesan anggaran sampai jurnalnya dipasangkan, supaya tidak terhitung dua kali. Satu jurnal bisa dipasangkan ke beberapa pengajuan selama nilainya di akun dan divisi pos itu masih bersisa; yang menutup kurang dari 90% nilainya hanya boleh dipasangkan oleh yang berwenang menyetujui, dengan alasan.
- Setiap bagian (`?bagian=semua`, `lib/manajemen/bagian.ts`, Q275/Q276): 12 bagian, tiap angka memakai hitungan layar asalnya dan membuka layar itu bila pembacanya berizin. Disimpan lima menit. Bagian yang gagal dibaca ditulis belum lengkap dan tidak menutup bagian lain.
- Favorit (`favorit.ts`, Q284): pilihan layar tiap akun di `app_setting` `manajemen_favorit:<akun>`, paling banyak 20. Yang disimpan hanya pilihannya, bukan angkanya.
- Perkiraan rinci (`rinci.ts`, `ramal_rinci` 0094, Q324-Q326): principal, kategori, barang, toko, dan kota, diisi ulang utuh begitu tanggal dasarnya berganti dan tiap tiga jam (`jadwal.ts`). Yang terlalu jarang terjual ditulis tanpa perkiraan. "Yang ikut memengaruhi" hanya hal yang tercatat; Lebaran, gajian, program baru, dan kenaikan harga dimasukkan lewat Koreksi.
- Untung dibanding modal (`modal.ts`, Q302): untung kotor 28 hari dibagi rata-rata piutang + persediaan - utang principal tiga bulan (`kas_modal`). Divisi yang modalnya ada tetapi tidak menjual tetap ikut, supaya jumlahnya sama dengan seluruh perusahaan.
- Untung rendah saat order (`untung-order.ts`, Q301): `POST /api/orders/preview` -> `untung`, `GET /api/orders/[id]/untung` -> `components/order/UntungTipis.tsx`. Harga beli LPB terakhir dibanding netto ditambah potongan tanggungan principal (`dukungan` dari FastAPI, `summary_rules.dukungan_principal`: programnya dicari per baris dari rantai persennya, dan yang tidak bisa dijelaskan tidak dianggap diganti), dengan batas di Batas untung. Barang bonus tidak dihitung. Hanya tanda, order tidak ditahan dan `sidik` tidak berubah. Pembuat order hanya menerima nama barangnya; persen untung dan batasnya hanya untuk `manajemen.lihat`. Gagal dihitung = tidak ada tanda, order tetap jalan.
- Izin (`IZIN_MANAJEMEN`): `manajemen.lihat`, `.catat` (petugas anggaran, tidak menerima angka laba), `.setuju`, `.atur`. Beranda: ubin `manajemen`. SuPer AI: keahlian `laba`; nama divisi disandikan dan rupiahnya tidak dikirim ke AI.
- Uji: `lib/manajemen/{aturan,manajemen-pg,bagian-pg}.test.ts`, `tests/fiori-manajemen.spec.ts` (API dipalsukan), `python_backend/test_dukungan_principal.py`.

### Tutup buku (27 Des 2026, owner Q552-Q586)
`/tutup-buku` (`?bagian=`, `?masa=`, `?akun=`) -> `GET|POST /api/tutup-buku` -> `lib/buku/{lihat,db,jurnal}.ts` (aturan murni `aturan.ts`, `cocok.ts`, `syarat.ts`); unduhan `GET /api/tutup-buku/unduh` -> `lib/buku/berkas.ts`. Tabel 0083.
- Accurate tetap satu-satunya pembukuan resmi (Q552). Tidak ada penulis ke Accurate: jurnal koreksi hanya dirancang dan disetujui di sini, dibuat orang di Accurate, lalu nomornya dicocokkan (`jurnal_rancang.nomor_jurnal`).
- Salinannya: `akun_saldo` (saldo semua akun tiap hari, karena Accurate hanya memberi saldo hari ini), `jurnal_daftar` + `jurnal_isi` (jurnal yang tidak dibuat dari faktur dan pembayaran biasa, beserta barisnya), `jurnal_hari` (tanggal yang sudah terbaca), `cocok_buku` (sisa tiap toko dan pemasok yang berbeda dengan Accurate). Diisi `lib/buku/{cermin,isi,jadwal}.ts` lewat `instrumentation.ts`, di luar jam sinkron.
- `jurnal_ubah` mencatat jurnal yang masuk, berubah, pindah tanggal, atau hilang pada bulan yang sudah ditutup, dengan nilai sebelum dan sesudahnya. Layar Tutup Buku dan Pemeriksaan membacanya.
- Syarat (`muatSyarat`): yang bisa dihitung diisi sendiri, sisanya dinyatakan orang (`tutup_isi`). Pernyataan gugur bila angkanya berubah (`sidik`). Triwulan dan tahun hanya merangkum bulannya.
- Nama pembuat jurnal tidak ada di jawaban Accurate, jadi tidak ditampilkan.
- Izin (`IZIN_BUKU`): `buku.lihat`, `.catat`, `.setuju`, `.atur`. Beranda: ubin `tutupBuku`. SuPer AI: keahlian `buku`, tidak mengirim apa pun ke AI.
- Uji: `lib/buku/{aturan,buku-pg}.test.ts`, `tests/fiori-tutup-buku.spec.ts` (API dipalsukan).

### Pemeriksaan (27 Des 2026, owner Q587-Q633)
`/pemeriksaan` (`?bagian=perlu|temuan|jadwal|risiko|laporan|telusuri|atur`, `?uji=`, `?id=`, `?q=`) -> `GET|POST /api/pemeriksaan` -> `lib/periksa/{lihat,db}.ts` (aturan murni `lib/periksa/aturan.ts`); foto bukti `GET /api/pemeriksaan/foto/[file]`. Tabel 0083.
- 20 pemeriksaan otomatis (`lib/periksa/uji.ts`, dijadwalkan `jadwal.ts` lewat `instrumentation.ts`) membaca salinan Accurate dan data AccAPI, lalu mengisi `uji_hasil`. Tiap pemeriksaan menyimpan kenapa muncul, kapan itu wajar, dan cara memastikannya (`UJI`). Layarnya selalu menulis "perlu diperiksa".
- Putusan (`uji_putusan`) berlaku selama isinya sama (`sidik`); bila datanya berubah, hasilnya muncul lagi. Batas dan pemeriksaan yang dimatikan ada di `app_setting('periksa')`, setiap perubahannya beralasan.
- Temuan (`temuan`, `temuan_event`): bagian yang diperiksa tidak bisa menutup temuannya sendiri, dan nilai transaksi, selisih, kemungkinan rugi, rugi terbukti, serta yang sudah kembali dipisah. Temuan rahasia hanya terlihat oleh pembuatnya, pemegang `periksa.rahasia`, dan penanggung jawabnya sesudah terbukti; tidak ikut di laporan.
- Pemeriksaan mendadak (`periksa`) hanya terlihat pemeriksa sampai dimulai. Laporan yang disahkan (`laporan_periksa`) disimpan apa adanya.
- Izin (`IZIN_PERIKSA`): `periksa.lihat`, `.catat` (pemeriksa), `.tanggapi` (hanya menjawab temuan miliknya, layarnya cuma bagian Temuan), `.rahasia`, `.atur`. Beranda: ubin `temuan`. SuPer AI: keahlian `periksa`, tidak mengirim apa pun ke AI.
- Foto bukti temuan dan pemeriksaan tidak ikut dihapus `cron/cleanup-uploads`.
- Uji: `lib/periksa/{aturan,periksa-pg}.test.ts`, `tests/fiori-pemeriksaan.spec.ts` (API dipalsukan).

### Karyawan dan kehadiran (27 Des 2026, owner Q343-Q371, Q414, Q432-Q434, Q438)
Petugas: `/karyawan` (`?bagian=karyawan|ringkasan|cocokkan|susunan|hadir|ajuan|rangkaian|surat|atur`, `?id=`) -> `GET|POST /api/karyawan` -> `lib/hr/{lihat,orang,rangkaian,absen,ajuan,surat,setelan}.ts` (aturan murni `aturan.ts`, `mesin.ts`); `GET /api/karyawan/{berkas,surat}/[id]`, `GET /api/karyawan/rekap?bulan=` (Excel). Semua akun: `/saya` (`?bagian=`) -> `GET|POST /api/saya` -> `lib/hr/{saya,absen,ajuan,aduan,rangkaian}.ts`. Tabel 0084 di skema `hr`, terpisah dari `public`.
- Satu orang bisa punya beberapa kode salesman di Accurate (`hr.kode`). Kodenya dibaca dari `accurate_employee`, dicocokkan orang di "Cocokkan kode", dan tidak ada yang ditulis ke Accurate. Nama yang sama hanya diusulkan, tidak digabung sendiri.
- Kehadiran (`lib/hr/hitung.ts`) dihitung saat dibaca dari absen `/saya`, laporan mesin absensi, kunjungan toko (`ao_control_daily`), dan perjalanan driver (`kirim_perjalanan`), lalu dibandingkan dengan jam kerja (`hr.pola`, `hr.pakai_pola`), hari libur (`kalender_kerja`), dan pengajuan yang disetujui. Tanpa jam kerja tidak ada yang dihitung terlambat. Kunjungan toko membuktikan masuk, tetapi kunjungan terakhir hanya keterangan, bukan jam pulang.
- Absen pulang sesudah tengah malam milik hari kerja kemarin bila absen masuknya kemarin dan belum lewat 18 jam (`tanggalKerja`). Yang lupa absen masuk ikut jadwalnya (`hariJadwal`: 4 jam sebelum jam masuk sampai 8 jam sesudah jam pulang). Ketukan mesin tanpa keterangan ditempatkan ke hari kerja dengan aturan yang sama (`hariKetukan`, `arahTunggal`), CSV selalu dibaca hari di depan, dan laporan harian yang memotong hari pukul 00.00 dikenali (`lib/hr/mesin.ts`). Laporan yang memuat jadwal dan jam scan memakai jam scannya. Nama di laporan yang belum ada di sini didaftarkan sekaligus lewat `orangMesin` (`lib/hr/orang.ts`) sesudah dipilih petugas; yang namanya sudah ada tidak dibuat dua kali. Laporan yang sama boleh dimasukkan lagi sesudah jam kerja dibetulkan: bacaan terbaru untuk ketukan yang sama yang dipakai (`BACAAN_TERBARU`), yang lama tetap tersimpan dan perubahannya tercatat di riwayat orangnya. Absen mesin milik pengunggah sendiri tidak ikut tersimpan.
- Libur di tengah cuti, izin, atau sakit dihitung libur, sehingga rekap sama dengan jatah yang terpakai. Petugas tidak bisa membetulkan absen, memasang kode Accurate, mengganti nomor mesin, atau mengatur jam kerja untuk dirinya sendiri.
- Absen memakai jam server; yang ditekan tanpa sinyal memakai jam tekannya sesudah selisih jam ponsel dikoreksi, paling lama tiga hari. Setiap absen disimpan dulu di `localStorage` "absen-antre" (`app/(dashboard)/saya/antrean.ts`) sebelum dikirim, dikirim berurutan, diulang dengan `id` yang sama, dan hanya diterima untuk akun yang menekannya. Absen yang menunggu pilihan kegiatan ikut tersimpan, dan tombolnya ditawarkan sesudah 5 detik bila data belum terbaca. Halaman `/saya` disimpan `public/sw.js`; datanya tidak.
- Karyawan tidak bisa mengajukan koreksi absen (Q367). Petugas kehadiran membetulkan dengan alasan, dan catatan aslinya tetap ada. Petugas tidak bisa membetulkan absennya sendiri.
- Data pribadi dan dokumen (`hr.berkas_isi`, di basis data) hanya terbaca pemiliknya dan pemegang `karyawan.pribadi`; tiap perubahannya dicatat di `hr.jejak`. Pengaduan hanya terbaca akun yang menulisnya dan penerima yang dipilihnya, dan keberadaannya tidak terlihat dari layar HRD. Petugas tidak bisa mengubah sambungan akunnya sendiri, dan akun orang yang data pribadinya sudah terisi hanya dipindahkan pemegang `karyawan.pribadi`.
- Izin (`IZIN_HR`): `karyawan.lihat`, `.kelola`, `.pribadi`, `.hadir`, `.aduan`, `.atur`. `/saya` untuk semua akun (`HALAMAN_SEMUA_AKUN`). Beranda: ubin `hrd` dan `saya`. SuPer AI tidak membaca data karyawan.
- Uji: `lib/hr/{aturan,mesin,hr-pg}.test.ts`, `tests/fiori-karyawan.spec.ts`, `tests/fiori-saya.spec.ts` (API dipalsukan), `tests/sw-luring.spec.ts`.

### Gaji dan insentif lewat gaji (27 Des 2026, owner Q372-Q384, Q395-Q405)
Petugas: `/gaji` (`?bagian=gajian|komponen|insentif|simulasi|tanya`, `?id=`, `?orang=`, `?bulan=`) -> `GET|POST /api/gaji` -> `lib/gaji/{lihat,periode,komponen,insentif,banding,unggah,simulasi,saya}.ts`; `GET /api/gaji/unduh` (Excel gajian, format isian, format nilai, format pembanding). Pemilik slip: `/saya?bagian=penghasilan` -> `GET /api/saya?bagian=penghasilan` -> `lib/gaji/saya.ts`. Aturan murni di `lib/gaji/aturan.ts`; bahan satu periode dimuat `lib/gaji/hitung.ts` `muatBahan`. Tabel 0085 di skema `hr`.
- Tidak ada pajak, iuran, atau tarif lembur bawaan. Semua komponen, cara hitung (`hr.gaji_aturan`), dan nilainya (`hr.gaji_nilai`) diisi petugas, bertanggal, dan baru dipakai sesudah disahkan. Komponen wajib yang belum punya nilai menahan orangnya, tidak dihitung nol.
- Hitungan dibaca dari absensi (`lib/hr/hitung.ts`), lembur yang sudah dilaporkan dan diterima, isian bulanan, angsuran, koreksi, dan hak insentif. Rentang absensi dan lembur boleh berbeda. Saat diperiksa dan disahkan semuanya dihitung lagi: bila hasilnya sudah berbeda (`sidikHasil`), langkahnya ditolak dan harus dihitung ulang.
- Gaji yang sudah disahkan tidak berubah lagi; kekurangan atau kelebihannya menjadi koreksi di periode berikutnya. "Siap dibayarkan" baru terbuka sesudah hitungan pernah dinyatakan sama dengan hitungan perusahaan (`hr.gaji_periode.sama_pada`). Aplikasi hanya mencatat pembayaran: tidak ada transfer, tidak ada SPPD (Q379 ditolak owner), tidak ada tulisan ke Accurate.
- Nilai insentif selalu dari `lib/insentif-hitung.ts`, hitungan yang sama dengan `/api/insentif-sales/{dashboard,spv-dashboard,sm-dashboard}`. Satu hak satu jalur: yang masuk gaji (`hr.insentif_hak`) ditolak di `/api/insentif-sales/payments` (`lib/gaji/jalur.ts`), dan yang sudah lunas di sana ditolak masuk gaji. Kunci `insentif_hak|...` dipakai kedua jalur. Terbayar lewat gaji menulis `incentive_payments` lunas dalam transaksi yang sama.
- Angsuran satu orang punya nomor pinjaman (`hr.gaji_nilai.pinjaman`): mengganti cicilannya meneruskan pinjaman yang sama, jadi yang sudah terpotong tidak terulang; lunas atau sudah dihentikan saat nilai barunya mulai berarti pinjaman baru (`pinjamanJalan`, dipakai server dan layar). Jam lembur yang tumpang tindih di beberapa pengajuan dihitung sekali, juga yang lewat tengah malam (`lemburPerHari`). Hanya satu komponen insentif yang boleh berlaku; lebih dari itu semua orang tertahan.
- Selisih insentif yang sudah dibayar diputuskan sekali, untuk penerimanya sendiri, paling banyak selisihnya sesudah PPh (`bedaBersih`). Hak yang dibagi: `/saya` hanya menampilkan bagian orang itu, juga di daftar insentif sebelumnya (`lib/hr/saya.ts`).
- Aksi yang ditolak di tengah transaksi membatalkan semua tulisannya: pakai `jalankan` (`lib/gudang/db.ts`), bukan `db.transaction` langsung, bila penolakannya dikembalikan sebagai `{ galat }`.
- Tidak ada yang bisa mengisi, menghubungkan, atau memasukkan insentif untuk dirinya sendiri; usulan sendiri untuk jabatan atau bagiannya sendiri juga disahkan orang lain (`usulSendiri`). Mengesahkan hitungan sendiri harus beralasan. Membuka rincian orang dan mengunduh dicatat di `hr.gaji_jejak`, yang hanya bisa ditambah.
- Izin (`IZIN_GAJI`): `gaji.lihat`, `.kelola`, `.periksa`, `.sahkan`, `.unduh`, `.bayar`. Petugas HRD tidak otomatis melihat gaji. Beranda: ubin `gaji`. SuPer AI tidak membaca data gaji.
- Uji: `lib/gaji/{aturan,unggah,gaji-pg}.test.ts`, `tests/fiori-gaji.spec.ts`, `tests/fiori-saya.spec.ts` (API dipalsukan).

### Penilaian, rekrutmen, dan pelatihan karyawan (28 Des 2026, owner Q385-Q394, Q406-Q431, Q435, Q436, Q440, Q441)
Petugas: `/penilaian` -> `/api/penilaian` -> `lib/kinerja/db.ts`; `/rekrutmen` -> `/api/rekrutmen` -> `lib/rekrutmen/db.ts`; `/pelatihan` -> `/api/pelatihan` -> `lib/pelatihan/db.ts`; `/karyawan?bagian=ringkasan` -> `lib/hr/ringkasan.ts`. Karyawan dan atasan: `/saya?bagian=kinerja|belajar|tim` -> `/api/saya`, dan untuk timnya `/api/penilaian?tim=1`. Aturan murni di `lib/{kinerja,rekrutmen,pelatihan}/aturan.ts`; putusan atas usulan di `lib/hr/usulan.ts`. Tabel 0086 di skema `hr`.
- Angka penilaian yang bisa dihitung diambil `lib/kinerja/sumber.ts`: penjualan, AO, EC, dan kunjungan dari hitungan Kinerja Sales apa adanya (`lib/kpi-sales-db.ts`, faktur Accurate), sisanya dari pengiriman, kasus, kehadiran, dan pelatihan. Yang belum ada datanya tidak dihitung nol: nilainya dari ukuran yang sudah ada, dan layar menyebut berapa persen bobotnya. Satu ukuran bisa dikeluarkan dari hitungan dengan alasan tertulis.
- Susunan penilaian per jabatan bertanggal dan disahkan; bulan lama tetap memakai susunan lamanya. Angka disalin saat penilaian dibuat atau dihitung ulang. Karyawan baru melihatnya sesudah dikirim, lalu menanggapi atau mengajukan keberatan per ukuran. Angka asli dan alasan pembetulannya tetap tampil.
- Nilai tidak menggerakkan apa pun: tidak ada promosi, sanksi, atau gaji yang membacanya (Q394). Tidak ada kandidat yang gugur otomatis dan lamarannya tidak dikirim ke layanan mana pun (Q410).
- Kandidat diterima = karyawan, masa kerja, penugasan, dan daftar pekerjaan karyawan baru dibuat dalam satu transaksi (`terima`). Akun aplikasi dan izinnya tetap dibuat Admin. Data pelamar hanya untuk HRD, yang menyetujui, dan pemohonnya.
- SOP tetap satu tempat (`super_ai_panduan`, kini dengan pemilik proses, pengecualian, dan dokumen pendukung). Materi hanya menautkannya dan ditandai bila SOP-nya sudah berganti versi. Kunci jawaban tidak pernah dikirim sebelum soalnya dijawab.
- Pelatihan yang belum lulus tampil di Akses Group sebagai bahan pertimbangan (`syaratIzin`), bukan pengunci izin (Q419).
- Ringkasan hanya jumlah per bagian tanpa nama, kecuali daftar yang segera habis. Biaya tenaga kerja hanya dikirim server kepada pemegang izin gaji.
- Izin: `kinerja.lihat`, `.kelola`, `.sahkan`; `rekrutmen.ajukan`, `.kelola`, `.sahkan`; `pelatihan.kelola`, `.sahkan`. Atasan menilai timnya tanpa izin tambahan. SuPer AI tidak membaca datanya.
- Uji: `lib/{kinerja,rekrutmen,pelatihan}/aturan.test.ts`, `lib/hr/{ringkasan,kinerja-pg}.test.ts`, `tests/fiori-{penilaian,rekrutmen,pelatihan,saya-kinerja}.spec.ts` (API dipalsukan, alat bantu `tests/helpers/hr.ts`).

### Alur Kerja (28 Des 2026, owner Q814-Q823, Q849)
`/alur` -> `/api/alur` -> `lib/alur/{db,kerja,lihat,peran,susun}.ts`. Aturan murni di `lib/alur/aturan.ts`. Tabel 0092.
- Alur hanya membagi pekerjaan antarorang: langkah, petugas, batas waktu, dan ke mana tiap hasil berlanjut. Tidak ada transaksi yang dibuat atau ditahan, dan tidak ada tulisan ke Accurate.
- Satu mesin (`maju`) menentukan langkah berikutnya untuk pekerjaan nyata (`lib/alur/kerja.ts`), percobaan (`telusuri`), pembandingan dengan pekerjaan lama (`putarUlang`), dan percobaan di layar. Langkah yang dituju beberapa langkah lain dibuka menurut `tunggu`: semua, salah satu, atau sekian selesai; persetujuan yang sedang diulang tidak dihitung. Garis yang mengembalikan ditentukan dari susunannya (`garisBalik`), sama untuk mesin, gambar, dan kalimatnya ("kembali ke"). Putaran yang punya beberapa pintu masuk, misalnya karena ada jalan pintas, dimulai dari langkah yang ditulis lebih dulu; percobaannya menyebutkan hasil mana yang mengembalikan. Alur yang tidak punya kemungkinan selesai tidak bisa diajukan.
- Petugas adalah jabatan, bagian, grup, atasan, atau yang memulai (`lib/alur/peran.ts`), dibaca saat dibutuhkan dari penugasan yang berlaku hari itu. Langkah yang petugasnya sudah tidak ada tampil di penanggung jawab alurnya supaya bisa dialihkan, atau di pengesah bila akun penanggung jawabnya sudah tidak aktif. Petugas menurut principal belum ada.
- Sebelum diajukan dan sebelum disahkan alurnya dicoba (`cobaRancangan`): semua pilihan hasil dijalankan, dan tiap langkah harus punya orang. Yang menahan adalah hitungannya (`kurangCoba`), bukan SuPer AI.
- Pekerjaan yang berjalan tetap memakai versinya. Pindah ke versi baru (`pindahVersi`) dipilih satu per satu dengan alasan, dan ditolak bila langkah yang sedang dikerjakan tidak ada di versi baru. Versi, pengesahan, dan penghentian memakai aturan yang sama dengan Pusat Aturan (`langkahAturan`).
- Menyelesaikan langkah mengunci pekerjaannya, jadi dua orang bersamaan tidak saling menimpa. Hasil yang mengembalikan ke langkah sebelumnya (`kembaliKe`) wajib bercatatan. Batas waktu dihitung dalam jam kerja (`lib/kasus/aturan`), 9 jam sehari.
- Langkah bersama (`alur_bersama`) disalin ke alur, tidak ditautkan. Bila isinya berubah, alur yang masih memakai isi lama disebutkan di layarnya.
- SuPer AI (`susunAi`) hanya mengisikan rancangan dari prosedur tertulis. Nama dan angka disamarkan sebelum dikirim. Petugas hanya dicocokkan dengan nama yang sama persis, kalimat yang memuat angka di luar prosedurnya dikosongkan (`adaAngkaKarangan`), dan batas waktu yang tidak tertulis di prosedurnya dikosongkan.
- Izin: `alur.view`, `.susun`, `.sahkan`. Halamannya terbuka untuk semua akun, tetapi tanpa izin hanya berisi tugasnya, pekerjaan yang diikutinya, dan alur yang boleh dimulainya. Pengesahannya ikut di Pusat Persetujuan, tugasnya dihitung di Halaman Saya.
- Uji: `lib/alur/{aturan,susun,alur-pg}.test.ts`, `tests/fiori-alur.spec.ts` (API dipalsukan).

### Pusat Aturan (28 Des 2026, owner Q824-Q833, Q845-Q852)
`/aturan` -> `/api/aturan` -> `lib/aturan/{db,lihat,mesin,berlaku,susun}.ts`. Aturan murni di `lib/aturan/aturan.ts`. Jadwal `lib/aturan/jalan.ts`. Tabel 0091.
- Yang berlaku (`daftarBerlaku`) membaca nilai yang sedang dipakai aplikasi langsung dari sumbernya, bukan salinan. Yang diatur di layar lain ditautkan ke layarnya; yang tertulis di kode diubah lewat usulan perbaikan. Batas untung hanya untuk izin `manajemen.*`, isi pemeriksaan hanya untuk `periksa.lihat`, dan batas uang Kas serta Urusan Umum hanya untuk yang bisa membuka layarnya.
- Aturan yang disusun orang memeriksa empat data tersalin dari Accurate (`KOLOM`: toko, nota, barang, utang) dan hanya memberi keterangan, saran, peringatan, atau tugas. Tidak ada transaksi yang ditahan dan tidak ada tulisan ke Accurate.
- Syarat dihitung di Postgres (`hitungKena`), dan hasilnya harus sama dengan `penuhi` yang dipakai untuk contoh penyusun. Menambah kolom berarti menambah `KOLOM` dan ekspresinya di `lib/aturan/mesin.ts`. Data kosong tidak pernah kena syarat angka.
- Sebelum diajukan dan sebelum disahkan aturannya dicoba terhadap data (`coba`). `kurangCoba` menolak bila contohnya tidak sesuai, sama persis atau bertabrakan dengan aturan lain, atau kena terlalu banyak. Tabrakan hanya boleh lewat pernyataan menggantikan aturan umum yang mengizinkannya.
- Versi baru (`salin`) memakai `kode` yang sama; versi lama berhenti sehari sebelum yang baru mulai (`potong_id`, `sampai_semula`), dan kembali seperti semula bila versi baru dihentikan sebelum mulai. Aturan umum yang masih digantikan sebagian tidak bisa mencabut izinnya. Penyusun tidak bisa mengesahkan rancangan atau pengecualian buatannya sendiri.
- Tiap jam di luar jam sinkron `putaranAturan` menulis `aturan_kena`; yang baru disahkan langsung diperiksa (`jalankanSegera`). Yang beres diberi `hilang_pada`; kena lagi berarti dibuka lagi dan penanganan lamanya dikosongkan. Pemeriksaan yang gagal atau kena terlalu banyak tidak menimpa hasil sebelumnya.
- SuPer AI (`susunAi`) hanya mengisikan rancangan dari kebijakan tertulis. Nama dan angka disamarkan sebelum dikirim, dan angka yang tidak ada di kebijakannya ditolak (`bacaJawaban`).
- Pelanggan 360 menampilkan aturan yang sedang kena pada tokonya (`catatanAturan`). Tugasnya dihitung di Halaman Saya. Pengesahan aturan dan pengecualiannya ikut di Pusat Persetujuan.
- Izin: `aturan.view`, `.susun`, `.sahkan`. Halamannya terbuka untuk semua akun, tetapi tanpa izin hanya berisi tugasnya sendiri dan aturan yang menjadi tanggung jawabnya.
- Uji: `lib/aturan/{aturan,susun,aturan-pg}.test.ts`, `tests/fiori-aturan.spec.ts` (API dipalsukan).

### Pekerjaan otomatis dan usulan perbaikan (28 Des 2026, owner Q834-Q843, Q854-Q863)
`/otomatis` -> `/api/otomatis` -> `lib/otomatis/db.ts`. `/perbaikan` -> `/api/perbaikan` -> `lib/perbaikan/{db,lihat,tahap}.ts`. Aturan murni di `lib/otomatis/aturan.ts` dan `lib/perbaikan/aturan.ts`. Tabel 0090.
- Daftar pekerjaan (`KERJA`) berisi guna, jadwal, tingkat risiko, dan boleh dijeda atau tidak. Menambah jadwal baru di `instrumentation.ts` atau `app/api/cron/*` wajib menambah barisnya dan membungkusnya dengan `terjadwal` atau `rute` (`lib/otomatis/catat.ts`). Pekerjaan yang tidak mengulang semua langkahnya tiap putaran memakai `pelangkah`: langkah yang gagal tetap menandai pekerjaannya gagal sampai langkah itu sendiri berhasil lagi. Jawaban 200 yang isinya gagal (`ok: false`, berkas ditolak portal) dicatat gagal (`jawabanGagal`).
- Pencatatnya menulis satu baris per pekerjaan per tanggal WITA (`otomatis_hari`): banyaknya berhasil, gagal, dilewati, dan sebab terakhir tanpa kunci atau token. Percobaan (`check`, `coba`, `pratinjau`) dan panggilan tanpa `CRON_SECRET` tidak dicatat. Catatan yang gagal ditulis tidak pernah menghentikan pekerjaannya.
- Terlambat dihitung saat dibaca (`harusSejak`), karena pekerjaan yang mati tidak pernah mencatat kegagalan. Yang berjalan di server di luar aplikasi (cadangan, pantau situs, tutup limit) hanya disebut keberadaannya (`DI_SERVER`).
- Jeda beralasan, paling lama 30 hari, lalu berjalan lagi sendiri. Hanya untuk kiriman laporan dan robot; yang menjaga data tetap benar tidak bisa dijeda. Layar ini tidak menjalankan pekerjaan apa pun.
- Usulan perbaikan terbuka untuk semua akun (`HALAMAN_SEMUA_AKUN`), juga dari menu profil ("Usulkan perbaikan", `?dari=` menu yang sedang dibuka). Hanya terbaca oleh pengusul, penanggung jawab, `perbaikan.nilai`, dan `perbaikan.semua` (`bolehLihat`).
- Diterima wajib dengan penanggung jawab, batas, dan ukuran beserta angka sekarang. Empat ukuran dihitung aplikasi dari catatan waktu yang ada (`ukurAplikasi`: batch order, `invoice_outbox_event`, `kasus`); lainnya diisi penilai dengan sumbernya. Angka sesudahnya dihitung mulai besoknya, minimal 7 hari, dan "terbukti" ditolak bila tidak membaik atau jumlah pekerjaannya berbeda lebih dari dua kali.
- Perkiraan jam bukan uang. Uang yang dihemat hanya dicatat bersama dasarnya, dan hanya terbaca penilai dan pimpinan.
- Izin: `otomatis.view`, `.atur`; `perbaikan.nilai`, `.semua`. Beranda: ubin `otomatis` dan `perbaikan` (`?jumlah=1`). Halaman Saya menghitung usulan yang dikerjakan akun itu.
- Uji: `lib/{otomatis,perbaikan}/aturan.test.ts`, `lib/perbaikan/perbaikan-pg.test.ts` (keduanya), `tests/fiori-{otomatis,perbaikan}.spec.ts` (API dipalsukan).

### Pusat Persetujuan dan rapat (28 Des 2026, owner Q745, Q752, Q763-Q773, Q794-Q803, Q1136)
`/persetujuan` -> `/api/persetujuan` -> `lib/persetujuan/{sumber,db,lihat}.ts`. `/rapat` -> `/api/rapat` -> `lib/rapat/{db,lihat}.ts`. Aturan murni di `lib/persetujuan/aturan.ts` dan `lib/rapat/aturan.ts`. Tabel 0089.
- Pusat Persetujuan tidak menyimpan salinan pengajuan: `muatTunggu` membacanya dari tabel tiap bagian saat layar dibuka. Empat belas jenis (`JENIS_SETUJU`) diputuskan di tempat lewat fungsi putusan milik bagiannya, dengan aktor yang hanya memegang izin yang dibutuhkan baris itu. Jenis lain hanya dihitung dan dibuka di layarnya (`muatBuka`), karena perlu membandingkan rincian.
- Isi yang dilihat harus sama dengan isi yang diputuskan: sidik SHA-256 isinya ikut dikirim dan dibandingkan lagi. Bukti ditulis ke `persetujuan_putus` sebelum putusannya dijalankan (`mulai`), hasilnya sesudahnya; yang tetap `mulai` berarti hasilnya belum pasti dan harus diperiksa.
- Menyetujui banyak sekaligus hanya untuk `MASSAL` (kemasan dan barcode), paling banyak 50. Yang gagal disebutkan satu per satu.
- Pengganti (`persetujuan_wakil`): jenis, batas nilai, dan paling lama 30 hari. Izin yang diwakili dibaca ulang tiap kali, jadi gugur sendiri saat izin aslinya dicabut atau akunnya dinonaktifkan. Hanya berlaku di Pusat Persetujuan; pengganti tidak memutuskan pengajuannya sendiri atau milik yang diwakilinya.
- Pertanyaan ke pengaju (`persetujuan_tanya`) dijawab di layar yang sama dan ikut dihitung di Halaman Saya.
- Rapat hanya terbaca yang diundang atau `rapat.semua`; rancangan notulennya hanya oleh ketua dan notulis. Ketua hanya bisa diganti oleh ketuanya sendiri selama akunnya aktif; `rapat.semua` memeriksa keputusan hanya bila akun ketuanya sudah tidak aktif. Ketua menerbitkan sekali, sesudah itu hanya bisa ditambah ralat (`umum_jejak`). Keputusannya menjadi tugas di Halaman Saya penanggung jawabnya dan selesai sesudah diperiksa ketua. Ruangannya memakai `umum_pesan` (`pesanTx`, `lepasPesan`).
- Usulan agenda (`usulanAgenda`) dan bahan angka (`bahanRapat`) hanya berisi yang memang boleh dilihat pembukanya di layar asalnya. Angkanya dari paket manajemen, yang membaca Accurate.
- Kasus: tabel bagian yang saling menunggu (`/kasus`, `hambatan`, hanya `kasus.atur`) dihitung dari permintaan bantuan, penyerahan, dan penantian pihak luar 90 hari terakhir dalam jam kerja. Kasus yang selesai bisa diusulkan menjadi panduan satu kali (`usulPanduan` -> `super_ai_panduan` berstatus draf); yang mengesahkan tetap penanggung jawab panduan.
- Serah terima: Profil karyawan (`sisaPekerjaan`) ikut menghitung keputusan rapat, rapat yang dipimpin, dokumen, pemeriksaan tempat, biaya rutin, dan laporan rusak yang masih dipegangnya. Hanya jumlahnya.
- Izin: `rapat.buat`, `rapat.semua`. Pusat Persetujuan tidak punya izin sendiri; tiap barisnya memakai izin bagiannya. Beranda: ubin `setuju` (`?jumlah=1`).
- Uji: `lib/persetujuan/{persetujuan,persetujuan-pg}.test.ts`, `lib/rapat/{rapat,rapat-pg}.test.ts`, `lib/kasus/{aturan,kasus-pg}.test.ts`, `tests/fiori-{persetujuan,rapat,kasus}.spec.ts` (API dipalsukan).

### Pemasok, dokumen, ruangan, dan biaya rutin (28 Des 2026, owner Q478-Q491, Q521, Q535-Q551, Q734-Q742)
`/pemasok` -> `/api/pemasok` -> `lib/pemasok/{db,lihat}.ts`. `/dokumen` -> `/api/dokumen` -> `lib/dokumen/{db,lihat}.ts`. Ruangan, pemeriksaan tempat, dan biaya rutin: `/umum?bagian=ruang|rutin` -> `/api/umum` -> `lib/umum/{tempat,rutin}.ts`; karyawan memesan dan memeriksa dari `/saya?bagian=ruang` -> `/api/saya` lewat fungsi yang sama. Aturan murni di `lib/pemasok/aturan.ts`, `lib/dokumen/aturan.ts`, `lib/umum/tempat-aturan.ts`. Tabel 0088.
- Pemasok yang ada di Accurate disalin tiap tiga jam (`lib/pemasok/cermin.ts` `salinPemasok`, dipanggil `lib/dana/jadwal.ts`, hanya membaca `vendor/list.do` dan `detail.do`). Namanya mengikuti Accurate. Yang hilang di sana hanya ditandai. Pemasok barang kantor atau jasa yang tidak ada di Accurate didaftarkan di aplikasi dan diperiksa orang lain.
- Rekening di sini adalah catatan yang sudah diperiksa. Mengesahkannya TIDAK mengubah rekening pembayaran di SPPD maupun di Accurate; bedanya dengan Accurate hanya ditandai. Nomor lengkap hanya terlihat oleh yang mengurusnya (`samarRekening`).
- Penilaian pemasok dihitung saat dibaca dari pesanan principal, barang datang, dan pembelian kantor setahun terakhir, dan tiap angkanya bisa ditelusuri ke transaksinya. Harga beli dibaca dari `gudang_lpb`, hanya untuk pemegang `pembelian.harga`. Nama pemasok yang diketik di pembelian kantor dicari dari yang paling lengkap (`cariNama`); yang cocok ke beberapa pemasok ditolak sampai ditulis lengkap.
- Berkas dokumen disimpan apa adanya di `dokumen_berkas` dengan sidik SHA-256 dan tidak pernah dihapus (`/api/dokumen/berkas/[id]`). Berkas yang sama persis ditolak kecuali bedanya ditulis. Dokumen rahasia hanya terbuka untuk pencatat, penanggung jawab, dan `dokumen.rahasia`; kerahasiaannya satu untuk semua versi sejak versinya disahkan (`samakanRahasia`); yang belum disahkan hanya menutup dirinya sendiri. Biaya rutin menyebut perjanjiannya hanya kepada yang boleh membukanya (`terbuka`).
- Dokumen untuk pihak luar (28 Des 2026, owner Q743, Q801; migrasi 0093): `dokumen.bagikan` -> `POST /api/dokumen { aksi: "bagikan" }` -> `lib/dokumen/luar.ts` `bagikanDokumen` -> gambar halaman bertanda nama penerima dari FastAPI `POST /dokumen/halaman` (`python_backend/routers/dokumen_halaman.py`) -> `dokumen_tautan`, `dokumen_tautan_halaman`. Kunci dan kode hanya dijawab sekali; yang disimpan sidiknya. Hanya dokumen berlaku, tidak rahasia, dan berberkas; paling lama 30 hari. Penerima tanpa akun: `/berbagi#<kunci>` -> `POST /api/berbagi { aksi: buka|halaman|berkas|setuju }` (kunci dan kode di badan permintaan, bukan alamat; Sentry mati di halaman itu). Lima kode salah mengunci tautannya. Dokumen yang diganti, berakhir, atau dirahasiakan menutup semua tautannya saat itu juga. Yang sudah diunduh tidak bisa ditarik.
- Persetujuan dokumen (`dokumen_setuju`, hanya ditambah): akun memakai sandinya (`auth.api.verifyPassword`, batas salah bersama halaman masuk), penerima luar memakai tautannya. Persetujuan menempel ke berkas yang dibaca, jadi berkas yang diganti menandainya "untuk berkas sebelumnya". Tanda tangan bersertifikat di dalam PDF dibaca saat dilampirkan (`lib/dokumen/sertifikat.ts` -> `dokumen_berkas.tanda`): nama, penerbit, masa berlaku, apakah isinya masih sama, dan apakah ada tambahan sesudahnya (`akhir`). Nama dan penerbitnya hanya tulisan di sertifikat itu sendiri, tidak diperiksa ke Komdigi, jadi layarnya tidak pernah menandainya hijau. Aplikasi tidak menerbitkan tanda tangan bersertifikat.
- Versi baru sebuah dokumen dicatat dulu dan baru menggantikan yang lama saat disahkan. Pengingat 60, 30, 14, dan 7 hari sebelum habis muncul di Halaman Saya penanggung jawabnya dan di Beranda.
- Pembelian kantor: ongkos kirim ikut menentukan yang termurah, dan jumlah penawaran paling sedikit menurut nilai diatur di Pengaturan (`umum_setelan.isi.tawar`). Kurang dari itu, atau bukan yang termurah, wajib beralasan.
- Hasil pemeriksaan tempat yang bermasalah menjadi laporan rusak (`umum_rusak`); laporan yang masih terbuka tidak dibuat dua kali.
- Nilai biaya rutin yang dihubungkan ke akun dibaca dari jurnal Accurate (`laba_baris`), jadi tidak bisa diketik. Yang belum dihubungkan dicatat dari tagihannya beserta nomor buktinya. Bulan yang jurnalnya belum terbaca tidak dianggap belum tercatat. Aplikasi tidak membayar apa pun.
- Izin: `pemasok.lihat`, `.kelola`, `.sahkan`; `dokumen.lihat`, `.kelola`, `.sahkan`, `.rahasia`, `.bagikan`; ruangan dan biaya rutin memakai `umum.kelola`, menghubungkan akun memakai `umum.atur`.
- Uji: `lib/pemasok/{aturan,pemasok-pg}.test.ts`, `lib/dokumen/{aturan,sertifikat}.test.ts`, `lib/umum/tempat-aturan.test.ts`, `python_backend/test_dokumen_halaman.py`, `tests/fiori-{pemasok,ruang,berbagi}.spec.ts` (API dipalsukan).

### Urusan umum: permintaan, barang kantor, aset, kendaraan, perbaikan (28 Des 2026, owner Q468-Q477, Q492-Q534)
Petugas: `/umum` -> `/api/umum` -> `lib/umum/{beli,aset,kendaraan,lihat}.ts`. Karyawan: `/saya?bagian=barang` -> `/api/saya` -> `lib/umum/saya.ts`, tulisannya lewat fungsi yang sama. Aturan murni di `lib/umum/aturan.ts`. Tabel `umum_*` 0087; `kirim_kendaraan` tetap daftar kendaraannya, dan asetnya menunjuk ke situ.
- Aplikasi tidak membeli, tidak membayar, dan tidak menulis ke Accurate. Nomor faktur, bukti bayar, dan nomor aset tetap di Accurate hanya dicatat. Nilai buku dan penyusutan tidak ditampilkan karena belum terbaca dari Accurate. Barang hilang atau rusak tidak memotong gaji siapa pun (Q501).
- Persetujuan pembelian: sampai batas di Pengaturan oleh `umum.setuju`, di atasnya (atau bila batas kosong) oleh `umum.setuju_atas`. Pembelian 14 hari terakhir dengan pemohon atau barang yang sama dijumlahkan (`serupa`) supaya tidak terpecah di bawah batas. Yang datang lebih mahal kembali menunggu persetujuan.
- Sisa barang kantor = jumlah `umum_gerak`, yang hanya bisa ditambah. Saran beli memakai pemakaian 90 hari dan baru dihitung sesudah catatannya 14 hari; sebelum itu hanya batas paling sedikit yang dipakai (`saranBeli`). Tidak pernah menjadi permintaan sendiri.
- Aset yang dibeli lewat permintaan langsung terdaftar per unit dan menunggu pemohonnya menekan Terima. Pemegang diambil dari serah terima terakhir yang diterima.
- Kendaraan ditahan (`lib/umum/kesiapan.ts`) bila kondisinya rusak, pemeriksaan terakhirnya tidak layak, atau sedang diperbaiki; `lib/pengiriman/db.ts` menolak menyusun dan memberangkatkannya. Kendaraan yang belum didaftarkan sebagai aset tidak ditahan. BBM yang menyimpang hanya ditandai untuk diperiksa. Kilometer yang salah ketik dibetulkan petugas (`betulkanKm`: catatan, serah terima, atau ban) dan catatan yang keliru dibatalkan (`batalCatat`); keduanya beralasan dan tertulis di riwayat.
- Label QR (`/api/umum/label?kode=`) dibuat `lib/umum/label.ts` tanpa layanan luar; isinya alamat `/saya?bagian=barang&kode=`, dan yang terlihat tetap menurut akun yang membukanya.
- Foto dan nota disimpan di `umum_berkas`, dibuka lewat `/api/umum/berkas/[id]` (pemegang izin, pengunggah, atau penerima asetnya).
- Izin (`IZIN_UMUM`): `umum.kelola`, `.setuju`, `.setuju_atas`, `.bayar`, `.atur`. Meminta, melapor, dan menerima barang tidak perlu izin. Beranda: ubin Urusan Umum (`?jumlah=1`).
- Uji: `lib/umum/{aturan,label,umum-pg}.test.ts`, `tests/fiori-umum.spec.ts`, kendaraan ditahan di `tests/fiori-pengiriman.spec.ts` (API dipalsukan).

### Ruang Kerja (shell Fiori sejak S1a, Oktober 2026)
```
DashboardLayout -> session + RBAC union -> SidebarLayout (identitas akun)
  -> config/workspace-navigation.ts: menu dalam 7 kelompok + Beranda
  -> navigasi samping Fiori (kelompok dari izin; bisa disembunyikan di desktop lewat NavToggle, 23 Des 2026) + cari menu Ctrl K; favorit/rail lama dihapus (S1a)
Beranda (Fiori, S1b) -> profil peran dari izin -> tile tugas (lib/beranda.ts, GET endpoint yang ada; profil kasir: /api/kasir/ringkasan, K3) + Pintasan + Pantauan + Semua aplikasi
  -> Admin Incaso (pelunasan.kirim, S6e-2b): tile Tidak pasti/Gagal + Pantauan dari GET /api/idempotency/summary?rows=1 (perDatabase,
     database aktif dari /api/auth/accurate-session); jawaban tanpa angka/daftar = galat, bukan 0
  -> tile Pemeriksaan: tautan dihitung dari isinya (lib/beranda.ts), jadi membuka tab yang memuat temuan itu
RootLayout -> app/globals.css (dasar Tailwind: target sentuh, fokus, reduced-motion) + app/fiori.css; semua isi di dalam .fiori
  (tema lama Office Calm/Neon/iOS/Surya pensiun, remap kelas Tailwind lama dihapus)
SidebarLayout (shell Fiori, S1a) -> shell bar: logo resmi, cari menu Ctrl K, tombol SuPer AI, menu profil (Mode/Density, SuPer AI, Keluar)
  -> navigasi samping dari izin; drawer ponsel (Dialog native); navigasi bawah = Beranda + 3 pintasan ROLE_PROFILES + Menu;
     profil = ★ grup utama (`profileFor`, peta nama preset S7-3), fallback tebakan izin (`roleProfile`)
```
Validasi: `npx tsx --test components/SidebarLayout.test.ts` dan
`npx playwright test tests/workspace-redesign.spec.ts tests/sidebar-tooltip-contrast.spec.ts`
pada server development lokal (navigasi, Ctrl K, menu profil, drawer/navigasi bawah ponsel, panel SuPer AI, kontras terang/gelap).
Referensi visual: `docs/design/surya-workspace-reference.png`.

### Design system Fiori (S0, Oktober 2026)
```
RootLayout -> app/fiori.css (token + kelas fi-*, di-scope ke .fiori; halaman lama tidak berubah)
  -> skrip pra-render components/fiori/scheme.ts: localStorage fiori-scheme/fiori-density/fiori-nav -> html[data-scheme|data-density|data-nav]
Halaman yang dimigrasi -> <FioriScope> (components/fiori/Scope.tsx: Inter + Geist Mono)
  -> components/fiori/core.tsx (presentasional) + interactive.tsx (dialog, form, filter bar, SchemeSwitcher)
/dev/ui-kit -> semua komponen x 6 keadaan; 404 di build produksi
```
Validasi: `npx playwright test tests/fiori-ui-kit.spec.ts` pada server development lokal (LOCAL_AUTH_BYPASS);
baseline di `tests/fiori-ui-kit.spec.ts-snapshots/`. Aturan: `docs/UI_DESIGN_SYSTEM.md`.
Rupa "Kaca Tenang" (23 Des 2026): token dan kelas `fi-*` di app/fiori.css, `Flow` (container query), `AnchorBar` (penanda bagian saat digulir),
`NavToggle`; halaman dan logic tidak berubah. Penjaga: components/fiori/kaca-tenang.test.ts menolak warna langsung di layar. Baseline `tests/fiori-ui-kit.spec.ts-snapshots/` perlu direkam ulang di Edge/Windows.
Warna hitam merah (30 Des 2026) mengikuti logo baru: `--shell` (bilah atas, panel masuk), `--accent` (menu aktif), kontrol hitam. Induk logo
`public/brand/logo_SP.png` -> `npm run generate-icons` (scripts/generate-icons.js) -> lambang, logo mendatar, `public/icons/*`, `app/favicon.ico`.
Arah visual tunggal untuk agen/skill desain: `DESIGN.md` (token + aturan, format design.md) dan `PRODUCT.md` (pengguna, prinsip).
Audit desain 001 (25 Okt 2026, 151 temuan + laporan akhir): `docs/audit/audit-desain-001-2026-10-25.md`. Semua halaman dashboard
kini Fiori (enam halaman lama master data/klaim/summary dimigrasi; spec `tests/fiori-master-lama.spec.ts`).
Format tampilan bersama: `lib/tampil.ts` (`KOSONG`, `tanggalWita`, `waktuWita` dd/mm/yyyy hh.mm WITA, `hariIniWita`, `sebabHttp`);
helper tanggal lokal per modul mendelegasikan ke sini. Hanya teks tampilan, tidak untuk nilai yang dikirim ke server.
ConfirmDialog menulis alasan nonaktif di kaki dialog kecuali teks yang sama sudah ada di isi dialog; Button `disabledReason` =
`aria-disabled` (tetap bisa di-Tab) + gelembung alasan, klik/submit ditahan.
Hasil browser desktop/mobile: `docs/design/surya-workspace-desktop.png`, `docs/design/surya-workspace-mobile.png`.
Checkpoint implementasi dan instruksi resume: `docs/SURYA_IMPLEMENTATION.md` (keputusan, bukti validasi, file yang disentuh, lingkungan uji, dan langkah berikutnya).
Status: UI redesign tervalidasi lokal. Audit build menemukan tracing `webhook-backfill -> next.config.ts` memasukkan kunci OCR lokal; pengemasan dihentikan dan salinan kunci di artefak dihapus. Lihat handover sebelum deployment.

### 0. Laporan Harian Sales & Stock
```
UI upload laporan harian
  -> python_backend/routers/laporan_harian.py
  -> laporan_harian.load_inputs() -> laporan_harian_pq.build_fix()  (replika query "2. To Format Laporan")
       penjualan = Rincian Faktur Penjualan INV / "1. Paste Data" (Paste Acc); retur = Rincian Retur Penjualan (No.Retur) /
       Rincian RJN; export Accurate yang judulnya beda dari sheet Paste dibaca per posisi kolom (seperti ditempel admin)
       atau FIX LAP PENJ jadi (fix_from_table)
  -> laporan_harian_pq.SalesBase  (replika query SalesBase "2.3 To SPV dan SM New": flag AO/EC/IA/Nota Retur/Batal)
  -> laporan_harian.load_stock() -> master_stock()  ("3. Stock" Sheet1; export Accurate dipetakan)
  -> laporan_harian.write_report_files() -> laporan_harian_pq.build_report() + write_workbook()
       -> 22 keyword LaporanAuto + JONAL, sama persis dengan arsip/sheet 2.3 (nilai, kolom, urutan baris, nama sheet, format)
  -> laporan_harian_manager.write_manager_report() -> Excel + HTML Pak Fahdhar untuk unduhan/screenshot
       -> agregasi JUMLAH net retur sekali, mapping cabang/principal -> SPV/SM; target periode belum tersedia tetap kosong
Paritas: laporan_harian_bandingkan.py <hasil> <arsip LaporanAuto> (sel demi sel); test_laporan_harian_pq.py
  (fixture + acuan dari Excel via laporan_harian_excel_pq.py)
```

### 1. Autentikasi & Guard Halaman
```
Browser -> /login page (app/(auth)/login/page.tsx; kerangka Fiori app/(auth)/layout.tsx untuk login/lupa/atur ulang/daftar)
  -> authClient.signIn.email -> /api/auth/sign-in/email (lib/auth.ts; 30 permintaan/15 menit/IP, login sukses ikut dihitung — satu kantor berbagi kuota)
  -> Better Auth + Drizzle Postgres (tabel user/session)
  -> window.location.assign("/") | galat generik (401) · "belum diverifikasi" (403) · "terlalu banyak percobaan dari jaringan ini" (429, sisa menit dari header X-Retry-After)
  ?error= (hari ini hanya /api/auth/callback tanpa sesi app) -> kalimat terpetakan; kode tak dikenal -> kalimat umum (teks query tidak dicetak)

Browser -> /forgot-password -> authClient.requestPasswordReset -> layar NETRAL identik (tanpa mengulang email)
  -> email tautan /api/auth/reset-password/<token> -> /reset-password?token=… | ?error=INVALID_TOKEN
  -> /reset-password: tanpa token/tak berlaku -> "Tautan tidak berlaku" + Minta tautan baru; sandi ≥ 6 + ketik ulang sama -> authClient.resetPassword

Browser -> any /dashboard/* route
  -> app/(dashboard)/layout.tsx [DashboardLayout]
  -> lib/auth.ts [auth.api.getSession]
  -> lib/rbac.ts [canAccessPath(pathname, role, permissions)]  ← page-level (legacy)
  -> [OK] render SidebarLayout | [FAIL] redirect /login atau /

Browser -> any /api/* route (modul baru)
  -> requirePermission(request, "module.action")              ← API-level (baru)
     -> auth.api.getSession
     -> getUserPermissions(userId)                            ← lib/rbac/resolve.ts
        -> DB: user_group + group_permission (sistem baru)
        -> permissionMapForUser(role, permissions)            ← legacy union
     -> perms.has(key) ? proceed : 403
```

**Sesi Accurate (S7-sesi, AM-033, 11 Okt 2026).** Masuk Accurate + pilih database tanpa Konsol: halaman `/sesi-accurate`
(pagePermissions `anyOf` = `SESI_ACCURATE_KEYS`: `api_wrapper.view` | `order.edit` | `pelunasan.kirim` | `finance.update` |
`finance.resolve_unknown`; tautan di menu profil). Kartu `components/accurate/SesiAccurate.tsx` dipakai juga oleh Konsol `/api-wrapper`.
```
Kartu "Masuk Accurate" -> GET /api/auth/accurate-login?returnTo=<daftar putih>
  -> Sec-Fetch-Site=cross-site -> alasan=lintas_situs; tanpa sesi app -> /login?error=…; baca sesi melempar -> alasan=galat_server
  -> state = randomBytes(32); Set-Cookie __Secure-accurate_oauth_state="<state>:<returnTo>" (HttpOnly, Secure, SameSite=Lax, 600 dtk, Path=/api/auth/callback)
  -> 307 https://account.accurate.id/oauth/authorize?client_id&redirect_uri&scope(TETAP, lib/accurate-oauth.ts)&state
Accurate -> GET /api/auth/callback?code&state
  -> baca sesi app melempar     -> alasan=galat_server (bukan 500)
  -> tanpa sesi app            -> /login?error=Accurate+login+requires+app+session (nilai lama, dibaca S7c)
  -> cookie state tidak ada     -> alasan=state_hilang   (code TIDAK ditukar)
  -> state query hilang/beda    -> alasan=state_beda     (code TIDAK ditukar; cookie DIBIARKAN: tab lain/pihak luar tak membatalkan)
  -> tanpa code / env kurang    -> alasan=tanpa_kode / konfigurasi
  -> POST oauth/token gagal / tanpa access_token -> alasan=tukar_token_gagal (log: status HTTP saja)
  -> exception                  -> alasan=galat_server (log: nama galat saja)
  -> sukses: upsertAccurateSession(token, database dikosongkan) -> accurate=connected
  -> cabang lain menghapus cookie; mendarat di halaman berkartu: returnTo=/api-wrapper -> /api-wrapper?…,
     selain itu -> /sesi-accurate?…[&returnTo=/pelunasan|/antrean-faktur|/finance] (tombol Kembali)
Kartu membaca ?accurate=&alasan= -> MessageStrip dari pemetaan kode (GALAT_ACCURATE), lalu membuang keduanya dari URL.
Route sesi (GET/DELETE accurate-session, GET db-list, POST open-db, accurate-login, callback) cukup sesi app — tidak ada kunci; tidak ada
route tulis baru. open-db sukses = {ok, databaseId, databaseAlias, host} (session database Accurate tidak ke peramban; GET dihapus).
Kartu: Ganti database (open-db menimpa), Keluar lewat konfirmasi, daftar kosong = keadaan kosong, 401 = tautan masuk ulang.
Gerbang klien: SidebarLayout menghitung ulang canAccessPathWithKeys(usePathname) — navigasi klien ke halaman terlarang = AccessDenied
(layout server tidak berjalan ulang pada navigasi klien; otoritas tetap server + guard API).
db-list/open-db galat = {ok:false, code, error netral}: SESI_BELUM_TERHUBUNG 400, DATABASE_ID_KOSONG 400, ACCURATE_MENOLAK 502
  (+accurateStatus), GALAT_SERVER 500 — isi jawaban Accurate/pesan exception tidak ke peramban maupun log.
```
**Token Accurate kedaluwarsa vs sesi habis (22 Nov 2026).** Keduanya HTTP 401; dibedakan dari badannya di `lib/accurate-401.ts`
(`invalid_token` / `Invalid access token` = token mati, selain itu = X-Session-ID habis). Badan 401 menggemakan token: tidak pernah ke
pesan, log, atau peramban.
```
Kredensial sistem (resolveSyncCredentials: cron sync, webhook, /api/faktur/[id], /api/items/stok, laporan principal)
  -> lib/sync fetchAccurate (AccuratePaginator, upsertMasterById, upsertSalesInvoiceById, lib/accurate-baca ambil, /api/faktur/[id])
       401 token mati -> TokenAccurateMati "Token Accurate kedaluwarsa. Masuk ulang Accurate di /sesi-accurate." (tanpa coba ulang)
       401 sesi habis -> creds.segarkanSesi() (ensureFreshAccurateSession: open-db.do; panggilan paralel berbagi satu) -> ulang SEKALI
                         -> masih 401 / tak bisa dibuka -> SesiAccurateHabis
  -> ensureFreshAccurateSession: 401 di lapis akun (db-list.do/open-db.do) = TokenAccurateMati -> resolveSyncCredentials {error: pesan token}
Sesi user: bacaAccurate (lib/accurate-forward) 401 -> galat berpesan; /api/proxy 401 -> HTTP 200 {s:false, d:[pesan], error, code:
  ACCURATE_TOKEN_MATI|ACCURATE_SESI_HABIS} (amplop ditolak = tidak terkirim; dulu badan Accurate diteruskan apa adanya)
Sesi user BACA (bacaAccurate + GET baca kanonik /api/proxy) -> forwardAccurateBaca: jatah ≤ 5/dtk per sesi (jarak 200 ms, per proses)
  + 429 / badan "melebihi toleransi … request per detik" diulang ≤ 4× (1/2/4/6 dtk, Retry-After ≤ 10 dtk); TULIS tidak pernah diulang
  (27 Nov 2026: 29/47 baris pelunasan ditahan HTTP 429 — token sesi Ari = token sinkron/webhook/kasir)
/sesi-accurate -> GET /api/auth/accurate-session?periksa=1 -> periksaToken (db-list.do, 8 dtk) -> token hidup|mati|tak_terperiksa
  -> mati = lencana "Token kedaluwarsa, masuk ulang" + Masuk ulang Accurate (Konsol: eksekusi terkunci); tanpa ?periksa (Pelunasan,
     Finance) = tidak ke Accurate, token null
Beranda (role admin) -> peringatanKredensialSistem (token sistem diperiksa, cache 5 menit per proses, dikosongkan saat masuk ulang)
  -> strip merah "Accurate terputus." + tautan Sesi Accurate; galat DB/jaringan = tanpa peringatan
Beranda (role admin) -> kabarBerhenti(webhookTerakhir()) (lib/accurate-webhook; jam ubah webhook_events.log, Senin-Sabtu 09.00-17.00 WITA,
  > 45 menit diam) -> strip kuning "Kabar otomatis dari Accurate berhenti." (24 Des 2026: kiriman pernah berhenti 36 jam tanpa ada yang tahu)
```
**Gerbang halaman Konsol (S7-sesi).** `proxy.ts` memasang `x-current-path` yang dibaca layout. Matcher lama `(?!api|…)` ikut melewatkan
halaman `/api-wrapper`, sehingga layout menilai "/" dan `dashboard.view` cukup membuka Konsol. Kini hanya `/api` dan `/api/...`
dikecualikan (`lib/proxy-matcher.test.ts`). **Dampak produksi saat rilis:** user tanpa `api_wrapper.view` (mis. Fakturist, Admin Incaso)
kehilangan Konsol (Akses ditolak); login Accurate + pilih database pindah ke `/sesi-accurate` (menu profil).

### 2. OFF Program Control — Buat & Submit Pengajuan
```
UI: OffProgramControlPage (tab supervisor)
  -> POST /api/off-program-control/batches
  -> batches/route.ts [POST]
     -> requireOffSession() — lib/off-program-control/helpers.ts
     -> canActorPerformOffAction(actor, "create_batch") — lib/off-program-control/access.ts
     -> getPrincipleByName() / findOffNoSuratConflicts() — lib/off-program-control/data.ts
     -> db.insert(offBatch) + db.insert(offBatchItem) — Drizzle SQLite
     -> writeOffAudit() — lib/off-program-control/helpers.ts
  <- { ok: true, batchId, noPengajuan }

Item (owner 3 Nov 2026, migrasi 0039): tipe program = 11 kelompok + "Lainnya" (lib/off-program-control/program-type.ts; type_note
  wajib untuk Lainnya, catatanTipeLainnya) — tipe CLM disimpan apa adanya, tipe tak dikenal → Lainnya (dulu Sample); beban
  "CL" (ditagih ke principal) | "DM" (beban distributor, tidak diklaim; NULL = CL); cara bayar Transfer | Tunai | Potong Tagihan
  (payments.ts normalizeOffPaymentMethod, PESAN_CARA_BAYAR). Pemandu UI: opc/Pemandu.tsx (Misi Anda + tur per peran,
  components/fiori/Tur.tsx), opc/PemilihTipe.tsx (saran sarankanTipe + "Uang ini dipakai untuk apa?"), BANTUAN_KOLOM (lib/opc-ui.ts),
  mode latihan /off-program-control/latihan (tanpa API).

UI: Supervisor submit batch
  -> POST /api/off-program-control/batches/[id]/submit
     -> canActorPerformOffAction(actor, "submit_batch")
     -> generateOffBatchPdf() — lib/off-program-control/pdf.ts [pdf-lib -> file system]
     -> db.update(offBatch, { status: "Submitted to SM" })
     -> writeOffAudit()
```

### 3. OFF Program Control — Approval Chain (SM → Claim → OM → Finance)
```
Peran OFF (lib/off-program-control/access.ts normalizeOffRole): S7-1b AM-026 (D-01 §C "manager bukan admin") — role `manager`
  = peran sendiri: PEMBACA 7 tab + audit_read/audit_export saja; tidak lolos periode tutup, tanpa alternatif role admin di refund.
  Admin tidak berubah. Ekspor CSV audit = audit_read ∧ audit_export. "Manager bukan admin" HANYA OPC (owner 12 Okt): Claim Workflow
  tetap memperlakukan Manager seperti sebelum S7-1b — requireClaimSession (lib/claim-workflow/access.ts) memetakan manager -> admin
  (kelola klaim, route close/items/void).

SM Approve:
  -> PATCH /api/off-program-control/batches/[id]/sm-approve
     -> canActorPerformOffAction(actor, "sm_approve")
     -> db.update(offBatch, { smStatus: "Approved by SM" })
     -> writeOffAudit()

Claim Review:
  -> PATCH /api/off-program-control/batches/[id]/claim-review
     -> canActorPerformOffAction(actor, "claim_review")
     -> db.update(offBatch, { claimStatus: "Approved" })
     -> writeOffAudit()

OM Approve:
  -> PATCH /api/off-program-control/batches/[id]/om-decision
     -> canActorPerformOffAction(actor, "om_approve")
     -> db.update(offBatch) — Claim Workflow TIDAK dibuat di sini
     -> writeOffAudit()

Buat Claim Workflow (tim Klaim, setelah OM Approved):
  -> POST /api/claim-workflow/from-off-batch/[offBatchId]
     -> hanya item beban CL; semua DM → 409 SEMUA_BEBAN_DISTRIBUTOR
     -> db.insert(claimWorkflow + claimSubmission per item + claimWorkflowItem) dalam satu transaksi

Verifikasi final (final-claim): No Claim wajib untuk item ber-No Surat dengan beban CL; item DM dikecualikan.

Finance Payment:
  -> POST /api/off-program-control/batches/[id]/finance-payment
     -> canActorPerformOffAction(actor, "finance_payment")
     -> canProcessFinancePayment(batch) — lib/off-program-control/workflow.ts
     -> [lampiran bank] lib/off-program-control/bukti-bank.ts: PDF/gambar diperiksa isinya, disimpan privat data/private/opc-bukti-bank/<paymentId>
        SEBELUM transaksi, dihapus bila transaksinya batal; dibuka lewat GET /api/off-program-control/payments/[paymentId]/proof?berkas=bank
     -> db.insert(offPayment) + db.update(offBatch, { financeStatus })
     -> writeOffAudit()
```

### 4. Claim Workflow — Input, Tax, Dokumen, Pembayaran
```
Satu klaim (claim_workflow) = banyak berkas (claim_submission, satu No Claim). Status, kunci edit, Tax, dokumen, pembayaran, dan penutupan
mengikuti BERKAS (owner 24 Des 2026, Q236): empat berkas bisa jalan selagi satu tertinggal di Draf. claim_workflow.status SELALU diturunkan
(deriveWorkflowAggregateStatus). Setiap transaksi klaim dimulai lockClaimWorkflow (uji lib/route-lock-order.test.ts).

UI: ClaimWorkflow detail page (/claim-workflow/[id])
  -> GET /api/claim-workflow/[id]
     -> requireClaimSession() + claim_workflow.view
     -> muatBerkas() — lib/claim-workflow/berkas-db.ts: berkas + item + tahap/riwayat Tax + alasan tertahan (isi, dokumen, siap) + alasanPutus

Input item klaim:
  -> PATCH /api/claim-workflow/[id]/items/[itemId]   (berkas Draft/Need Revision; versi item wajib)
     -> calculateClaimAmount() -> update item -> kosongkanDokumenBerkas() -> recalc berkas + klaim; PDF lama dihapus sesudah commit

Pemeriksaan Tax (owner 6 Nov + 24 Des 2026, Q236/Q237; 0067_claim_tax_review.sql SEBELUM image):
  -> POST /api/claim-workflow/[id]/tax { action: kirim|setujui|kembalikan, berkas: [{ id, sidik }], note? }
     -> kirim = claim_workflow.update; setujui/kembalikan = claim_workflow.tax_review (kapabilitas dicentang satu per satu, grup Tax)
     -> aksiTax() — lib/claim-workflow/tax-db.ts, di bawah kunci klaim: sidik harus cocok dengan isi sekarang (409 CLAIM_TAX_BERUBAH)
     -> putusan ditolak 403 untuk peran admin/claim, pemegang kunci pengelola klaim, pengirim, dan pengubah pajak berkas itu
     -> INSERT claim_tax_review (append-only; satu putusan per versi) + claim_audit_log tax_*
  Wajib Tax = ber-PPN/PPh, ATAU pernah dikirim ke Tax, ATAU memuat item yang pernah dikirim (pajak dinolkan tetap diperiksa).
  Tahap tidak disimpan: tahapTax() menghitungnya dari kejadian + sidik isi sekarang, jadi isi yang berubah langsung terkunci lagi.

Buat dokumen (satu-satunya pintu):
  -> POST /api/claim-workflow/[id]/documents/generate-all
     -> buatDokumenBerkas(): surat, ringkasan, kwitansi tiap berkas yang boleh -> { dibuat, tertahan: [{ submissionId, alasan }] }
     -> file runtime/claim-workflow/{klaim}/submissions/{berkas}/…; jalur di claim_submission (kolom PDF di claim_workflow tidak dipakai lagi)
  -> GET .../{claim-letter,summary,receipt} (gabungan, dirakit saat diunduh) dan .../submissions/[sid]/{…}; berkas terkunci Tax = 409

Status berkas:
  -> POST /api/claim-workflow/[id]/status { action, submissionIds, note? } -> ubahStatusBerkas() memakai claimWorkflowTransitions
     siap = No Claim + isi + lolos Tax + tiga PDF; satu berkas ditolak = tidak satu pun berubah; kembali ke draf menghapus PDF berkas itu

Record pembayaran dari principal:
  -> POST /api/claim-workflow/[id]/submissions/[sid]/payments (klaim satu berkas: /[id]/payments)
     -> db.insert(claimPayment) -> recalcSubmissionPaymentTotals() -> recalcWorkflowAggregateWithPayments()
```

### 5. Accurate ERP Sync & Proxy
```
UI: API Wrapper page (/api-wrapper)
  -> POST /api/proxy
     -> route.ts [POST] — forward ke Accurate API (sessionHost + Bearer apiKey) lewat lib/accurate-forward.ts
        (menolak 403 PURCHASE_PAYMENT_VIA_FINANCE tulis purchase-payment/(bulk-)save.do — hanya lewat command Finance di bawah;
         menolak 403 SALES_INVOICE_VIA_OUTBOX tulis sales-invoice/(bulk-)save.do — hanya lewat Antrean Faktur, S6-0d E4;
         tulis sales-receipt = cabang Pelunasan di bawah (pelunasan.kirim; api_wrapper.execute tidak diminta & tidak cukup);
         S7-1b AM-024: tulis LAIN = api_wrapper.execute (403 PERMISSION_REQUIRED {permission, sent:false}) + hanya save/bulk-save
         katalog Konsol config/accurateRoutes.js (isCatalogWrite; delete.do & endpoint tak dikenal 403 ENDPOINT_TIDAK_DIIZINKAN) —
         semua SEBELUM sesi Accurate/DB/jaringan; baca = GET jalur kanonik {list,detail,get-stock,list-stock}.do (isAccurateRead),
         cukup sesi app (Finance & Pelunasan membaca tanpa api_wrapper.*). [PROXY FIRE] tulis mencatat id pengguna.
         Owner 13 Nov 2026: tulis customer/(bulk-)save.do (isCustomerWrite) diperiksa lib/pelanggan-terlindungi SETELAH sesi:
         9 toko NKA/DC (C-IND051, C-IN0050, C-AL0063, C-AL0064, C-ALF052, C-IND080, C-IND086, C-IN0088, C-IN0087 [18 Nov] + varian divisi) tidak
         boleh suspended atau diberi customerLimitAmount[Value] / customerLimitAge[Value]; mematikan batas boleh. Baris ber-id
         dicari kodenya via GET customer/detail.do (4 bersamaan); tak terbaca = tolak. 403 PELANGGAN_TERLINDUNGI {sent:false}.
         Owner 19 Nov 2026 ("tetap lepas"): alat LUAR AccAPI (belum dikenal) mencentang ulang batas tiap 15 mnt (:03/:18/:33/:48 WIB);
         lib/sync (upsertMasterById customer = webhook, syncModule customer = cadangan) -> lepasTerlindungi: toko terlindungi yang
         batasnya tercentang -> customer/save.do {id, customerLimitAmount:false, customerLimitAge:false} (nominal dibiarkan); log
         `[pelanggan-terlindungi] … (webhook appKey <penyimpan>) -> dilepas`. Saklar env LEPAS_TERLINDUNGI=mati. Simpanan toko
         terlindungi tidak dihitung ke limit_menit_simpan (menit ramai pemulih Hendra).
         Owner 17 Nov 2026 (lib/pelanggan-hendra): SEBELUM itu, pelanggan yang catatan (notes) Accurate-nya memuat "Hendra" =
         keputusan manual — tulis APA PUN ke pelanggan itu ditolak 403 PELANGGAN_HENDRA {sent:false}. Identitas dibaca dari bentuk
         datar payload (flattenPayload): SEMUA id + SEMUA customerNo/no/number (juga di samping id). id -> detail.do; kode ->
         salinan customer / list.do; kode yang tidak ada = pelanggan baru, boleh. Tidak terbaca (gagal, jawaban tanpa objek
         pelanggan, payload teks) = 503 PELANGGAN_TAK_TERBACA {sent:false}.)
  Pengamat + pemulih limit pelanggan (lib/pelanggan-hendra; aturan pemulih owner 30 Nov 2026 MENGGANTI 17 Nov):
  - Pengamat di upsertPage customer (lib/sync; dipakai webhook upsertMasterById DAN sync list.do, field memuat `notes`):
    salinan dibaca sebelum upsert; tiap simpanan baru (lastUpdate berubah) menambah limit_menit_simpan[menit]; perubahan Limit
    Piutang/Hari pelanggan MANA PUN (kecuali toko terlindungi 13 Nov dan motoris pengecualian owner C-IBR007-HZ, C-KRI007*) dicatat
    di limit_hendra_ubah (lama, baru). Simpanan pemulih sendiri (berbalik persis baru -> dipulihkan_ke dari pemulihan `diproses`
    atau `dipulihkan` 2 hari terakhir) = `sistem`, tidak dihitung. Gagal = log saja.
  - Penanda Konsol: /api/proxy sesudah customer save.do/bulk-save.do sukses -> tandaiSimpananKonsol: detail.do tiap pelanggan
    payload -> baris limit_hendra_ubah `sistem` "simpanan Konsol AccAPI" (ON CONFLICT customer_id,last_update: `baru` -> `sistem`).
    Simpanan lewat Konsol = keputusan sah, tidak dikembalikan. Gagal = log saja.
  - Pemulih: GET /api/cron/pulih-limit-hendra (Bearer CRON_SECRET; cron VPS tiap 15 menit 07-21 WITA; ?coba=1 = laporan saja) dan
    otomatis di akhir /api/cron/sync-accurate (modul customer sukses); ditunda selama sync pelanggan berjalan. Peristiwa satu
    pelanggan = satu kesatuan, semuanya >= 15 menit sejak disimpan DAN sejak teramati. (1) Tanpa Accurate: menit ramai (hitungan
    pengamat >= 20 di menit itu atau sebelahnya) = impor massal -> DIPERTAHANKAN; acuan = keadaan sebelum rangkaian edit satuan
    terakhir sesudah impor terakhir (celah lama != baru sebelumnya = rangkaian baru) -> tidak melonggar terhadap acuan (pengetatan,
    hold 1/1, dilepas lalu dicentang ulang tutup.mjs) = `dibiarkan`. Lebih dari MAKS_TULIS (50) pelanggan perlu ditulis = tidak ada
    yang ditulis (gagal "BERHENTI"). (2) Melonggar: klaim -> SATU detail.do: catatan memuat Hendra = `dibiarkan`; sudah ketat lagi =
    `dibiarkan` tanpa tulis; selain itu catat dipulihkan_ke -> customer/save.do id + 4 kolom limit (+ defaultWarehouseId yang sudah
    ada) dengan HANYA pasangan kolom yang melonggar (piutang: centang+nilai; hari: centang+hari, dicentang 0 hari = terbuka) kembali
    ke acuan. Tulis gagal, tak terbaca, atau Accurate berubah tanpa peristiwa teramati = seluruh kelompok kembali `baru` (diulang
    utuh, paling lama 2 hari). Kolom lain tidak pernah dikembalikan. Env PULIH_LIMIT_HENDRA=mati = saklar darurat.
    Penutup otomatis lain di VPS (di luar git): /app/data/limit-umur/tutup.mjs (cron */15 7-21) mencentang ulang limit yang dilepas
    pada pelanggan non-Hendra dan mengembalikan hold OD60 ke baseline — selalu mengetatkan, jadi tidak bersilang dengan pemulih.
     <- JSON response
  Klien: lib/apiFetcher.ts classifyWriteError — 4xx + sent:false = rejected (tidak terkirim), bukan TIDAK PASTI; Konsol berhenti
  di tahap yang ditolak dan menampilkan pesan server.

DOME (DMS Heinz, dome651.sites.lcalink.com) — ROBOT HEINZ (jalur penuh: docs/ROBOT_HEINZ_DOME.md):
  Baca lewat lib/dome651 bacaDome(): GET ke daftar halaman BACA saja (+ satu POST baca: Refresh layar load plan); alamat tulis
     ditolak sebelum request. Tulis HANYA lewat tulisDome() (daftar TULIS sendiri, sesi yang sudah dibuka, tidak login ulang).
     laluKeluar() menggilirkan semua sesi Dome di proses (satu sesi per user) lalu GET /logout.
  Dua lapis login: Basic Auth pintu server + form sfGuard POST /login (di dalam bacaDome) -> cookie dome651_session di memori proses.
  ROBOT DOME (3 Des 2026, owner "Pastikan bisa jalan ya"): cron /api/cron/dome-pantau (urutan proses -> faktur -> pantau) | layar
     Robot Heinz › Kerjakan Dome POST /api/principal-order/dome/robot {aksi:"proses-atur"|"proses-jalankan", kering?} (order.create)
     -> lib/dome651-proses putaranProsesDome(): saklar + jam di data/dome-robot/proses.json (bawaan mati; 10:30/13:30/17:00/20:00
     WITA) -> prosesDome(): [jam penuh] 1 kredit isiKredit (Setujui Semua) -> 2 alokasi isiAlokasi (Auto Allocate FIFO) -> 3 approve
     isiApprove (Value < Rp75.000 tolak 906, 0 = 907) -> 4 load plan isiLoadPlan (semua SO, satu LP) -> [tiap putaran] 5 pick list
     (type 8, konsolidasi) -> 6 pick slip -> 7 pick list (invoice terbit) -> 8 despatch; gudang hanya baris prinsipal Heinz, satu
     dokumen per simpanan. Tiap simpanan dibuktikan dengan membaca ulang layar (dokumen hilang); simpanan terkirim yang tidak
     terbukti = MACET (proses.json `macet`, robot diam sampai Lanjutkan); galat sebelum kirim = bagian itu berhenti, gudang tetap.
     Izin saklar/jalankan/lanjut = kunci kapabilitas order.robot_dome. -> data/dome-robot/proses-terakhir.json + proses-riwayat.jsonl -> layar.
  SO DITAHAN (owner 3 Des 2026): langkah 1–3 tiap putaran; SO di layar Cek kredit dan SO ber-"Kurang" di layar Approve TIDAK
     diproses -> data/dome-robot/tertahan.json -> layar Robot Heinz › SO ditahan (per sales, tombol Kirim WA berisi pesanWaSales +
     No HP sales-hp.json, nama barang lewat lib/heinz-robot namaBarangHeinz) -> admin {aksi:"tahan-putus", putusan:"lanjut"|"batal"|
     "urung"} (order.robot_dome) -> keputusan/<jenis>-<soId>.json -> putaran berikutnya: kredit approve / tolak 803, stok aturan biasa /
     tolak 907 -> keputusan-riwayat.jsonl.
  Akun: /principal-order/robot-heinz -> POST /api/principal-order/dome/robot {aksi:"akun"} (order.create) -> simpanAkunDome(): uji
     GET /home harus memuat tautan logout, lalu data/dome-robot/akun.json (password AES-256-GCM, kunci = enkripsi token Accurate); cadangan env DOME651_USER/PASS.
  Pantau: cron VPS /api/cron/dome-pantau (CRON_SECRET; saklar DOME_ROBOT=mati) | POST {aksi:"baca"} -> pantauDome(): 8 layar
     (kredit, alokasi, approve, load plan, pick list, pick slip, konfirmasi pick list, despatch) -> jumlah dokumen unik menunggu ->
     data/dome-robot/terakhir.json + riwayat.jsonl + contoh/<langkah>_<waktu>.html (maks 3, saat ada antrean). GET (order.view) = layar.
  GET /api/principal-order/dome?dari=&sampai= (order.view) -> tarikLaporan(SLS0026, semua halaman reportListAjaxPager, jumlah baris
     wajib = total_records) -> ringkasSo() -> JSON per SO.
  lib/heinz-dome-invoice: baris ekspor DDIF_HH_CSV -> baris faktur Accurate (aturan Power Query Heinz.xlsx; 137/137 baris cocok
     30 Nov 2026), dipanggil lib/heinz-faktur.
  Pantau dan laporan tidak menulis ke Dome, DB, maupun Accurate.
  ROBOT FAKTUR HEINZ (owner 1 Des 2026: "user cuma login, robot yang kerjakan semuanya sampai masuk ke accurate, kembalikan error
     seperti kino"): cron /api/cron/dome-pantau (sesudah robot Dome) | layar Robot Heinz "Jalankan sekarang" / "Kirim 1 faktur (uji)"
     -> lib/heinz-robot putaranFakturHeinz(): sesi Accurate akun robot (data/heinz/akun-accurate.json, dihubungkan dari layar oleh
     pemilik sesi; database = ACCURATE_INVOICE_DB_ID; cekSesiBacaSaja) DIPERIKSA DULU -> lib/dome651 eksporInvoiceDome (POST
     invoiceExport DDIF_HH_CSV, tanggal invoice MULAI_ROBOT 2026-12-01..hari ini (Dome hanya memberi yang belum diekspor); Dome
     menandai invoice) -> zip disimpan data/heinz/ekspor/ -> tiap zip diolah ulang sampai semua invoice-nya di antrean (lalu ke ekspor/selesai/): lib/heinz-faktur susunFakturHeinz
     (pemetaan data/heinz/peta.json dari Heinz.xlsx admin yang diunggah di layar; gagal tertutup per invoice: mapping, jumlah baris,
     CS/SD, konversi satuan, gross × diskon × 1,11 = net Dome) -> lewati yang sudah di invoice_outbox (kunci HEINZ:<nomor invoice IN-…>) / pernah
     dibuang / sudah ada di cache faktur (nomor IN/SO di keterangan) -> resolveOrderBranch -> payloadHeinz (keterangan = IN-…, GD01,
     diskon tanpa nol, sales per baris, charField1 = kunci, detailNotes "<IN> baris N") -> antrekan() -> bila kirim otomatis aktif:
     sendQueuedInvoices(sesi akun robot, orderIds HEINZ:% saja, maks 20) — jalur kirim Kino (klaim, tidak pasti tidak diulang).
     Galat: data/heinz/terakhir.json + riwayat.jsonl (ditahan + alasan, galat ekspor/kirim) di layar; ditolak/tidak pasti di
     Antrean Faktur. Bukti aturan: ekspor 30 Nov -> 17/17 faktur + 137/137 baris sama dengan HZ02762–02778 di Accurate.

Antrean Faktur / outbox sales-invoice (S6-0d, DRAFT — zona tulis Accurate):
  antre: POST /api/principal-order/queue | /api/orders/{id}/invoice -> lib/invoice-outbox-actions antrekan()
     -> invoice_outbox(queued) + invoice_outbox_event `antre` (satu transaksi); kunci PERNAH dibuang -> cariFaktur dulu
  kirim: POST /api/invoice-outbox/send (order.edit) | GET /api/cron/post-invoices -> lib/invoice-sender sendQueuedInvoices
     -> sapuSending (sending > 15 mnt -> unknown + event `sapu`) -> rencanaKirim (kueri created_at, order_id; tanggal pilihan;
        tolak persen+rupiah) -> cekSesiBacaSaja (GET branch/list.do; gagal = batal tanpa klaim)
     -> per baris: CTE klaim queued->sending + event `kirim` (aktor) -> save.do -> classifySaveResponse:
        {s:true,r.id bulat positif}=posted; {s:false,d:[teks…]} non-5xx (bukan 401/403/429) = rejected; lainnya = unknown
        (klaim mensyaratkan payload yang diperiksa; yang dikirim = payload RETURNING klaim)
     -> owner 19 Nov 2026 (lib/gt-hitlist-npl): rejected HANYA batas piutang (tolakBatas: umur "lebih dari N hari" dan/atau nominal
        "Total piutang dan pesanan") + pelanggan outlet hit list (-KN) -> lolosBatasPiutang: customer list/detail.do + sales-invoice
        list.do (outstandingFilter) + detail.do tiap nota (nota hit list = semua baris SKU hit list) + sales-order list.do status
        NOT_EQUAL CLOSED (jeda baca 200 ms; Accurate maks 8 req/dtk per token) -> putuskan (order apa pun): nota hit list belum lunas
        tidak dihitung; order biasa/campuran: tidak boleh ada nota BUKAN hit list belum lunas >= N hari; piutang bukan hit list + pesanan
        terbuka + order <= limit; angka/halaman tak terbaca = ditahan. Order NPL (semua baris SKU hit list, owner 25 Nov 2026): piutang
        TIDAK dibaca/diperiksa, hanya toko hold OD (tokoHold: limit Rp 1 / 1 hari atau catatan Hold) yang ditahan -> customer/save.do lepas centang yang disebut Accurate -> save.do faktur SEKALI lagi ->
        pulihkan (baca dulu; tulis centang + nilai asal, maks 2x); Hendra/terlindungi tidak disentuh; maks 10 pemeriksaan / 4 menit per
        Kirim/cron, jeda 7 dtk antar-pelepasan (ambang impor massal Hendra); pemulihan gagal = kiriman berhenti + `gagalPulih`
        (ok:false) + catatan di panel hasil, kiriman berikutnya melewati pelanggan itu (24 jam) selama Accurate belum tercentang;
        jejak `gt_hitlist` di detail event; env GT_HITLIST_LOLOS=mati
     -> CTE hasil (WHERE state='sending') + event (status HTTP, potongan ≤ 500, kode galat)
  pratinjau BL-39: GET /api/invoice-outbox/send/preview -> pratinjauKirim (rencanaKirim yang sama + nilaiPayload)
  antre ulang/buang: POST /api/invoice-outbox -> aksiAntrean: resend = cariFaktur dulu (ketemu -> posted, tidak dikirim;
     gagal -> 409); discard = DELETE baris + event `buang` (salinan baris)
  tidak pasti: POST /api/invoice-outbox/resolve (order.resolve_unknown) -> selesaikanTidakPasti: pencarian langsung +
     alasan ≥ 15 -> posted (wajib ketemu) | rejected (wajib tidak_ketemu_dicek DAN kirim terakhir ≥ 15 mnt, jam DB) + event
  cariFaktur (lib/invoice-search, BACA SAJA): cache sales_invoice per customer_no + created_at ≥ antre −1 hari (hit cache
     dikonfirmasi 1 detail.do) -> list.do filter.customerId + filter.lastUpdate ≥ antre −10 mnt (TERBUKTI §I 10 Okt; tetap
     disaring ulang, batas 300 baris) -> charField1 di baris list.do diputuskan langsung (EQUAL); absen/kosong -> detail.do
     (≤ 25 calon): kepala, baris, lalu description "Order <kunci> |". Tanpa filter.charField1 (diabaikan Accurate).
  riwayat: invoice_outbox_event append-only (migrate-pg; trigger/REVOKE + E5 data lama = docs/handover/DDL_OUTBOX_EVENT.sql)
     baca: GET /api/invoice-outbox/riwayat?orderId= (order.view) -> bacaRiwayat: 200 TERBARU urut lama→baru + `terpotong`,
       tanpa salinan payload event `buang`
  overdue NPL (owner 30 Nov 2026): GET /api/invoice-outbox/overdue-npl?customerNo=C-XXX-KN (order.view, BACA SAJA, sesi Accurate
     pembaca pada ACCURATE_INVOICE_DB_ID) -> lib/gt-hitlist-npl pelangganAccurate baca+beban -> overdueNpl: nota >= batas hari
     dipilah npl / campur (nama barang di luar SKU hit list) / biasa; kolom "Overdue NPL" mengisinya otomatis, satu pelanggan
     per permintaan berurutan, hanya baris Ditolak "melewati batas piutang" pelanggan -KN
  UI (S6c Fiori): /antrean-faktur -> AntreanFaktur.tsx (kartu status = GET /api/invoice-outbox ?state= | ?overdue=1)
     Kirim = Dialog.KirimDialog: GET send/preview -> POST send { orderIds HASIL PRATINJAU, invoiceDate } -> hasil per order
     (Kirim memeriksa ulang pratinjau tepat sebelum POST; berubah = batal + dialog diperbarui; pilihan = baris yang terlihat)
     Selesaikan = GET /api/invoice-outbox/resolve?orderId= (cariTidakPasti, BACA SAJA: pencarian + salinan lokal + sisa
       masa tunggu, tanpa penyapu; sekaliJalan per penekan×order; sesi wajib pada ACCURATE_INVOICE_DB_ID terisi) -> POST resolve
       (mencari ulang; keputusan selalu dipilih petugas); Antre ulang/Buang (alasan wajib di layar) = POST /api/invoice-outbox;
     jawaban tidak pasti (putus/batas waktu, bukan JSON, >= 502 tanpa amplop {ok:false,error}) = "belum pasti" + muat ulang +
       tulis terkunci; Verifikasi balik = /api/invoice-verify
  Verifikasi balik (audit desain 001 No 6, owner 27 Okt 2026): POST /api/invoice-verify (order.edit) {orderId, jenis sales|isi, sidik, note}
     -> note WAJIB untuk kedua jenis (Terima sales = alasan dari dialog; tanpa kalimat bawaan lagi), maks. 500 karakter (lib/pencabutan; lebih = 400,
        tidak dipotong) -> upsert invoice_verify_note
     DELETE /api/invoice-verify (order.edit) {orderId, jenis, alasan} -> alasan 10..500 karakter (lib/pencabutan; di luar = 400 SEBELUM DB)
        -> db.transaction: DELETE invoice_verify_note ... RETURNING + INSERT pencabutan_log (jenis invoice_verify_note, kunci "<order_id>|<jenis>",
           baris_lama, alasan, oleh = email sesi); log gagal = DELETE batal. Jawaban {ok, dicabut}.
  Cabut konfirmasi order ganda (audit desain 001 No 18): DELETE /api/principal-order/dupe-ack?principal=&soNo= (order.create) + body {alasan}
     -> aturan alasan sama -> db.transaction: DELETE order_dupe_ack ... RETURNING + INSERT pencabutan_log (jenis order_dupe_ack,
        kunci "<principal>|<so_no>"). UI: LangkahBatch.tsx dialog Cabut (alasan wajib; batas sama ditolak di dialog). GET/POST dupe-ack tidak berubah.

Posting purchase-payment Finance (AM-014 / C.12, DRAFT):
  UI Finance (/finance, Fiori S6b: finance/posting.ts postingPurchasePayment — urutan & clientRef = recordKey lama; dialog pp)
  -> GET /api/auth/accurate-session (database terbuka; dialog pp membaca SEGAR, id = expectedDatabaseId; beda = berhenti
     sebelum tulis) -> FastAPI GET /payments/finance/data (baca ulang baris; nilai/faktur/status berubah = batal tanpa
     tulis, S6b B-5) -> FastAPI /payments/finance/mapping -> /payments/finance/proof
  -> POST /api/finance/purchase-payment (finance.update) {clientRef, expectedDatabaseId, payload} — tanpa expectedDatabaseId
     = 400, database sesi saat POST ≠ expectedDatabaseId = 409 {code: database_changed, claimed:false} SEBELUM klaim (S6b A-1)
     -> lib/accurate-write-attempt.ts runGuardedWrite: INSERT ... SELECT accurate_write_attempt state=sending
        generasi 0 (ADR-004 rilis A; subjek ber-reopen -> 409 reopened_use_repost {claimed:false}, tanpa klaim/kiriman) — unique partial index per
        himpunan faktur × generasi; attempt hidup -> 409 {live, generation, currentGeneration} SEBELUM kirim
     -> forwardAccurate purchase-payment/bulk-save.do (tanpa transaksi DB terbuka)
     -> classifyProviderReply -> posted / unknown / not_sent (C11: penolakan Accurate belum terbukti = unknown)
  -> UI melaporkan status ke FastAPI POST /payments/finance/update (payments.json) seperti semula
  Penyelesaian TIDAK PASTI: POST /api/finance/purchase-payment/resolve (atestasi manual + sumber cek;
    hanya finance.resolve_unknown). Gagal sebelum klaim = {claimed:false} (pasti tidak terkirim).
  payments.json: "failed" lama bergalat ambigu (timeout/502/504/non-JSON/jaringan) = unknown
    (shared.effective_post_status) -> terkunci sampai diselesaikan Finance.
  Ledger: pemegang finance.resolve_unknown tanpa finance.update menuntaskan /payments/finance/update HANYA untuk
    unknown -> posted/failed + catatan (S6-0e). Belum Transfer/Ajukan Ulang ditolak 409 bila posted/unknown (BL-49).
  Baca status: GET /api/finance/purchase-payment/attempts?invoices=… (finance.view, latestAttemptsBySubject; S6-0e).
  Pemilih tujuan (S6b): /api/proxy method GET vendor/list.do & purchase-payment/list.do (rekening bank = yang dipakai ≤ 1.000 pelunasan terakhir; glaccount/list.do ditolak insufficient_scope) — baca-saja, database Accurate sesi.

Idempotency guard (bulk sales receipt, API Wrapper; gerbang = endpoint routeConfig.path, bukan URL halaman):
  Orkestrasi klien = lib/pelunasan/kirim.ts kirimPelunasan (S6e-2): lock -> paket (bawaan 100; wizard 20) -> hasil per baris
     {terposting | gagal (sent:false) | tidak_pasti | ditahan} -> complete. Kontrak: docs/handover/S6e2-KONTRAK-API.md.
  -> POST /api/idempotency/lock — preview + kunci fingerprint (lib/sales-receipt-fingerprint.ts) di idempotency_log
     (pemilik lockId/lockedBy; non-preview butuh pelunasan.kirim; override hanya finance.override_duplicate + alasan ->
     idempotency_override, termasuk allowHistoryKeys = blockReason ACCURATE_HISTORY; kunci ISI_KODE_AKUN_ = 400)
  -> POST /api/proxy sales-receipt/bulk-save.do WAJIB idempotencyLockId + expectedDatabaseId (lib/sales-receipt-guard.ts):
     placeholder akun 400 -> pelunasan.kirim 403 -> database sesi ≠ expected 409 database_changed -> lock dinilai
     (dry-run) -> riwayat Accurate dibaca server (lib/pelunasan/pratinjau-ganda.ts periksaRiwayatAccurate, fail-closed,
     4 serentak, 60 dtk, baca lewat bacaAccurate = jatah + ulang 429) -> baris yang punya SATU faktur bernominal sama (per faktur, tanpa potongan, tanpa beda huruf)
     dengan pelunasan pelanggan+tanggal mana pun / tak terbaca tanpa override 409 ACCURATE_HISTORY ->
     baris milik lock ditandai SENDING -> kirim -> hasil per baris dicatat SERVER (classifySalesReceiptReply:
     s:true = SUCCESS, selain itu UNKNOWN — C11; server tidak pernah menyimpulkan FAILED)
  -> POST /api/idempotency/complete — klien hanya menaikkan; FAILED hanya untuk baris PROCESSING (belum dikirim)
  -> GET/POST /api/idempotency/resolve — Selesaikan tidak pasti (finance.resolve_unknown; cari dulu = kandidat pelunasan
     pelanggan+tanggal yang menyentuh faktur segmen key; tidak_ada ditolak 409 similar_found bila ada; terposting kandidat tak
     identik wajib acceptSimilar (409 similar_not_identical; hint takeover = override takeover lock; identik hanya bila sidik jari
     key terurai pasti: Σ bayar+potongan = amount baris, tanpa angka negatif); lalu CAS status +
     jejak idempotency_resolution, lib/idempotency-resolve.ts). Lock mencatat database di idempotency_log."databaseId" DAN
     idempotency_override.database_id (DDL_S6E2.sql); proxy menolak bila salah satunya ≠ database sesi
  -> cron kasir-pelunasan (15 menit, sesudah salinan segar) -> lib/pelunasan/tutup-terbukti.ts tutupTerbukti: baris UNKNOWN yang punya tepat SATU
     penerimaan di kasir_pelunasan (tanggal, himpunan faktur, dan nilai per faktur sama; salinan tanggal itu lengkap dan dibaca sesudah kirimannya;
     tidak mungkin milik kiriman lain; bukan kiriman yang diizinkan dobel) -> SUCCESS + jejak idempotency_resolution pelaku "sistem"
     (tetapkanPelunasan, CAS yang sama dengan Selesaikan). Tidak pernah menetapkan "tidak ada"; yang meragukan tetap untuk Finance. TANPA Accurate
  -> GET /api/idempotency/summary — Tidak pasti / Gagal boleh diulang (BL-41; pelunasan.kirim ATAU finance.resolve_unknown)
  Unggah (25 Nov 2026): Form Kerja Inc harian ("New Laporan AR\DD.xlsx"/"DDNKA.xlsx") dibaca APA ADANYA — lib/pelunasan-wizard.ts
     cariBarisHeader (header = baris ber-"Code Outlet"+"No. Nota", biasanya baris 4) + tanggalLaporan (D1 -> tanggal transaksi) +
     bersihkanHeader (nama kolom disamakan: Ket.Trf/Biaya Trf/BG/Pot.RT Gt/Pot.Lain/Ket.Potong/Ket.ALL Trx -> nama mesin); baris tanpa
     Code Outlet & No. Nota dibuang. Aturan jenis -> rekening/akun = lib/pelunasan/akun.ts (dipelajari dari ±55 rb pelunasan Accurate):
     Tunai 110102, TF Maybank 110105 / Permata 110106 / BRI 110108 / lain = pilihan, BG 110104, PPN retur (Pot. Lain "PPN") = pelunasan
     110118 terpisah, potongan Kwitansi & Pot. Lain klaim 110512, Biaya TF 600126 / BG 600123, selisih <= Rp100 -> 600136 (uang tidak
     diubah). Mesin (lib/pelunasan/alokasi.ts): pelanggan = pelanggan faktur Accurate (sufiks divisi), retur pelanggan sama = baris
     negatif di pelunasan Kas, beda pelanggan = ayat silang 110120 (faktur tidak dibayar dua kali), faktur pasti tak ada = dilewati.
     Retur RJN/SRT dicari tepat sales-invoice/list.do filter.number EQUAL (keyword bergaris miring diabaikan Accurate). Tinjau
     menampilkan Kelompok pelunasan (ringkasKelompok: per rekening, akun potongan, retur, ayat silang).
     Cek "sudah di Accurate": sisa piutang faktur ≈ 6_Saldo -> dikirim; ≈ 6_Saldo − bayar -> SUDAH_DI_ACCURATE (diinput sales/admin);
     lainnya -> PERLU_CEK (ditahan, Excel), KECUALI uang sudah masuk & retur belum (sisa ≤ retur berkas, RJN daftar baris itu masih ada
     yang belum terpakai, tidak melebihi sisa) -> hanya retur dikirim, kekurangan ke retur manual (27 Nov 2026). Sisa RJN Belum Lunas di
     Accurate = primeOwing NEGATIF (alokasi.sisaDok). Selisih yang tertinggal sendirian di Kas ikut dokumen ayat silang faktur. Jejak untuk Hermes: pratinjau -> POST /api/pelunasan/unggah (barisUnggah) -> pelunasan_unggah
     (0046); sesudah Kirim -> PATCH (terapkanHasilUnggah: status + nomor). Hermes (VPS, cron jaga-pelunasan 10/14/17 WITA Sen–Sab,
     docs/hermes/jaga-pelunasan.py, role hermes_ro) mencocokkan dengan kasir_pelunasan(_faktur): kurang/lebih dari berkas, rekening
     tidak sesuai Ket. Trf -> Telegram hanya saat berubah. Hermes TIDAK menulis ke Accurate.
     Laporan penyesuaian (25 Nov): langkah Jenis /pelunasan (Penyesuaian.tsx) -> GET /api/pelunasan/penyesuaian?tanggal= ->
     pelunasan_unggah terbaru per berkas + kasir_pelunasan(_faktur) tanggal itu -> bandingkanCaraBayar: uang faktur di Accurate masuk
     rekening di luar cara bayar berkas (BarisUnggah.cara; retur ber-RJN negatif, ayat silang 110120, potongan tidak dihitung) -> tabel
     + Excel. Hermes jaga-pelunasan memakai aturan yang sama (judul "Laporan penyesuaian").
     Laporan sesudah Kirim (30 Nov): cariFaktur ikut membaca lastPaymentDate (list.do yang sama, tanpa panggilan tambahan) ->
     alokasi.tanggalBeda = baris SUDAH_DI_ACCURATE / uang-sudah-retur-belum yang tanggal pelunasan terakhir fakturnya ≠ tanggal berkas
     (parsePelunasan counts.tanggalBeda; laporan saja, kiriman tidak berubah) -> Tinjau + Hasil "Tanggal pelunasan tidak sesuai".
     Rekonsiliasi akhir (30 Nov, sesudah kiriman NKA 27/11 terputus deploy): Hasil membaca ULANG sisa tiap faktur berkas
     (cari-faktur.bacaSisaFaktur, ≤ 5 baca/dtk, berkas besar ±2–3 mnt) -> pelunasan-wizard.rekonsiliasi: sisa Accurate vs seharusnya
     (Saldo − bayar per faktur + kekurangan retur yang dilunasi sesuai Accurate) = Cocok / Belum masuk / Sebagian / Lebih / Tidak
     terbaca / Tidak bisa dicek (tanpa Saldo), alasan dari status kiriman (alasanBelum) -> sheet "Cocok", "Belum Selesai",
     "Tanggal Tidak Sesuai", "Hasil Pelunasan". Kirim wizard: paket 20 (bagiPaket: pasangan ayat silang 110120 tidak dipisah),
     tungguSepi menit :00–:01/:15–:16/:30–:31/:45–:46, paket tanpa jawaban server aplikasi (5xx non-JSON / putus) diulang dengan lock
     yang sama (JEDA_ULANG_MS ±5 mnt; server hanya meneruskan baris PROCESSING, 409 sent:false sesudahnya = tetap tidak pasti).
     Sebelum tiap paket (2 Des): faktur yang dibayar >1 dokumen dibaca ulang sisanya (LangkahKirim.bacaSisaTerkini) -> kirim.rapikanLebihBayar:
     lebih bayar PECAHAN SEN (< Rp0,01, BATAS_PECAHAN) dipotong dari baris faktur dokumen terakhir sebagai potongan akun Selisih negatif (uang/cek tetap,
     pasangan 110120 seimbang); server menerima lewat identitas lock tanpa nominal (planSalesReceiptRows).
     Deteksi ganda per faktur (5 Des 2026): cari-faktur.bacaFakturSekaligus = list.do filter.number EQUAL val[0..99] (IN, ≤100 per
     panggilan; paket galat -> satu per satu); pelanggan pelunasan = pelanggan faktur Accurate bila Code Outlet ATAU CUSTOMER {kode}
     cocok (spasi diabaikan), lainnya PERLU_CEK "Pelanggan berbeda"; No. Cek > 50 huruf -> nomor cek saja (alokasi.nomorCek).
     lib/pelunasan/riwayat-faktur: sales-invoice/detail.do?number= receiptHistory (tak terdokumentasi resmi; bentuk tak dikenal =
     tidak terbaca; BG bertanggal jatuh tempo) -> bukti PERLU_CEK (Tinjau) + baris belum cocok di Hasil (layar & Excel), DUGAAN INPUT
     DOBEL = tanggal & nilai sama. parsePelunasan.sisaAwal (sisa saat Tinjau) -> kirim.sisaBerubah sebelum tiap paket: sisa faktur turun
     lebih dari kiriman menu sendiri = DITAHAN SISA_BERUBAH (+ pasangan ayat silang). Penjaga riwayat server pelanggan+tanggal tetap.
  UI (S6e-2b): /pelunasan wizard Jenis -> Unggah -> Akun -> Tinjau -> Hasil (app/(dashboard)/pelunasan/*); pratinjau membaca ulang sesi
     di akhir (database berganti selama pratinjau = dibuang); nomor Hasil = nomor terposting (item r.number / keputusan Selesaikan),
     nomor mirip di kolom Excel terpisah; galat lock dipetakan menurut
     GalatKirim.code; Selesaikan (Selesaikan.tsx: GET pencarian dulu -> POST keputusan; kode 409 menutup pilihan) dari Hasil dan dari
     daftar Perlu tindakan (?rows=1) di langkah Jenis

Data Sync (item/customer):
  -> lib/sync.ts [syncModule(moduleName, endpoint, creds)]
     -> AccuratePaginator() — generator async + 150ms throttle per page
     -> db.insert(item|customer).onConflictDoNothing() — SQLite local cache
     -> db.update(syncState, { lastPage, status })
```

### 6. Python FastAPI Backend (Validator & Payments)
```
Browser -> NEXT_PUBLIC_FASTAPI_BASE_URL (port 8000)
  -> python_backend/main.py [FastAPI app]
     -> /payments/upload — parse Excel LPB, simpan ke payments.json (?dry_run=1 = pratinjau; berkas backup DITOLAK)
     -> /payments/sppd/restore-backup — restore backup PAYMENTS (sppd.edit_settings + CSRF + ?dry_run=1)
     -> BL-05 shared.payment_lock_reason: Sudah Transfer / posted / unknown TERKUNCI di update, delete, clear,
        Excel SPPD (apply_sppd_excel_rows, ?dry_run=1), replace-principle-name (?dry_run=1) & auto-fix (dilewati)
     -> /payments/submissions (+/{id}) — baca Pengajuan & SPPD, berkas yang benar-benar ada (BL-50)
     -> /payments/submissions/{id}/regenerate-sppd — Buat ulang Word SPPD Bank Panin dengan sppd_no SAMA (urutan tidak naik),
        nilai per principal saat diajukan (cart_items), rekening master terkini, tanggal surat = tanggal bayar (nomor bulan lain:
        sppd_date / jam pengajuan WITA), setelan saat terbit (sppd_settings_used; data lama: setelan sekarang). payments.edit ∧ sppd.download + CSRF + lock
     -> /payments/sppd/preview-docx — Tes unduh contoh Word (sppd.view, BACA-SAJA): setelan di layar + penerima contoh,
        nomor CONTOH-, last_sequence & payments.json tidak berubah
     -> /payments/files/{nama} — .docx SPPD diunduh bernama nomor SPPD (SPPD_032-SPA-PDSB-XII-2026.docx), MIME Word, no-store
     -> cart/submit Bank Panin: TRF dengan nomor rekening kosong DITOLAK sebelum nomor terpakai (DF/VA lolos)
     -> VA per transaksi (Forisa MT, owner 9 Des 2026): master KETERANGAN "VA PER TRANSAKSI" -> wajib jenis VA; jenis VA =
        No. VA per rekaman (payload nomor_va, disimpan ke lpb.nomor_va, 8–30 digit), SPPD satu blok per nomor VA (nominal =
        jumlah invoice ber-VA itu; owner 19 Des 2026: satu VA boleh untuk beberapa invoice principal yang sama dalam satu
        pengajuan, VA milik principal/pengajuan lain ditolak; KECUALI URC yang VA-nya tetap, owner 28 Des 2026: boleh berulang di
        pengajuan URC berikutnya, shared._PRINCIPAL_VA_TETAP), potongan ditolak; buat ulang memakai VA tersimpan; ekspor/cadangan kolom "No VA"
     -> LPB LUNAS DI ACCURATE (owner 10 Des 2026: tidak bisa diajukan lagi; LPB = Faktur Pembelian Accurate, nomor sama):
        shared.baca_status_faktur -> Next POST /api/internal/faktur-pembelian (Bearer CRON_SECRET; kredensial sistem
        resolveSyncCredentials; lib/pembayaran/faktur-pembelian.ts: purchase-invoice/list.do primeOwing ≤ 0,5 = lunas, nomor
        pembayaran = detail.do lastPaymentId -> purchase-payment/detail.do, ≤150 per panggilan)
        -> POST /payments/lpb/status-accurate (tombol "Segarkan status Accurate" payments.edit + CSRF, atau X-Cron-Secret dari
           GET /api/cron/sync-lpb-accurate) = routers/payments jalankan_sinkron_lpb; JADWAL (owner 10 Des 2026) = penjadwal internal
           FastAPI (main.py startup -> jadwal_sinkron_lpb, tiap :00/:30 WITA 07–21, satu proses uvicorn; env LPB_SINKRON_OTOMATIS=0
           mematikan): accurate_status semua LPB (lunas/belum_lunas/draf/tidak_ada), rekaman DIAJUKAN yang
           lunas -> Sudah Transfer + posted (sumber lunas_di_accurate, nomor pembayaran Accurate menyusul bila belum terbaca);
           ringkasan di payments.json lpb_status_accurate -> GET /payments/data status_accurate
        -> payment_lock_reason: accurate_status lunas = "sudah lunas di Accurate (dd/mm/yyyy)"
        -> cart/create + cart/submit: cek LANGSUNG ke Accurate (LPB saja): lunas = 409 LUNAS_DI_ACCURATE (dicatat),
           tak terjawab = 424 STATUS_ACCURATE_TIDAK_PASTI, ledger tidak berubah
        -> cart/submit membandingkan lagi isi rekaman di kunci kedua: berubah atau terhapus = 409 REKAMAN_BERUBAH, tidak ada
           yang ditulis; cart-info menghitung total dari rekaman sekarang; rekaman kembar dihitung sekali
     -> LPB DARI ACCURATE (tahap 2, owner 10 Des 2026): sinkron yang sama -> shared.buat_lpb_dari_accurate: Faktur Pembelian
        LPB/ belum lunas yang belum ada -> rekaman baru (sumber accurate; Tgl/JT/Nilai WIN dari Accurate; principal = riwayat admin
        per kode nomor + vendor, lalu per vendor, lalu nama vendor Accurate; RBL/, RI., PRT., lunas, draf dilewati); tgl_setor
        kosong = "Belum disetor" -> tombol "Konfirmasi disetor" (/payments/update tgl_setor) atau unggah Excel yang MELENGKAPI
        (plan_lpb_upload "dilengkapi"; Nilai/Tgl WIN tetap Accurate); cart/create + cart/submit menolak LPB tanpa tgl_setor
        -> GET /payments/lpb/rincian-accurate?record_id= (payments.view) -> shared.baca_rincian_faktur -> Next internal
           {rincian: nomor} -> purchase-invoice/detail.do detailItem: barang, jumlah, satuan, harga, diskon, total, gudang
     -> PENDAMPING Rekaman (lib/payments-supervisor saranRekaman): invoice kembar berisiko + LPB terbuka yang fakturnya tidak ada di
        Accurate bisa "Tandai sudah dicek" -> POST /payments/saran/dicek (payments.update + CSRF) -> payments.json saran_dicek[kunci] =
        {sidik, by, at, catatan}; GET /payments/data saran_dicek {kunci: sidik}; tampil lagi bila sidik (rekaman + nilai) berubah
     -> principle_matcher.find_best_match: persis → persis tanpa tanda baca/spasi (GT/MT tetap beda; master "PT." Des 2026)
        → normalized key; penanda ganda = "ambiguous" (dulu "matched" tanpa data). Master rekening (*.xlsx) TIDAK di git
     -> /payments/finance/data — data finance approval; tahap 3 (owner 10 Des 2026): detail_invoices.invoiceNo = Faktur Pembelian
        Accurate (No. LPB) + invoicePrincipal, potongan, potonganRinci {klaim, pembelian} (boleh keduanya; jumlahnya = potongan, wajib di cart/submit `potongan_rinci` bila LPB berpotongan),
        catatan; vendor_accurate = pemasok faktur (sinkron); nilai_transfer (rute Bank Panin saja) = nominal yang TERCETAK di SPPD: rupiah bulat format_idr
        per baris surat (_nilai_transfer_sppd: cart_items + _sppd_rows_for_groups, sama dengan cart/submit) = uang yang keluar dari bank; kelebihan bayar dan
        pembulatan 600136 dihitung dari situ, bukan dari nilai bayar berpecahan; beda > Rp 0,51 per baris = ditahan (alasanTransfer)
        -> Finance "Transfer & posting": posting.ts bacaRencana (GET
        purchase-invoice/list.do sisa + pemasok + cabang) -> lib/finance-ui rencanaPelunasan (lunas penuh: paymentAmount = sisa, detailDiscount
        110507/710005 potongan + 600136 pembulatan ≤ Rp 1.000, cek = nilaiCek Σ(paymentAmount − diskon) persis 6 desimal, lebih transfer ≤ Rp 10.000 per faktur (BATAS_LEBIH_BAYAR) = Jurnal Umum (debit 210101 + vendorNo, kredit rekening pembayaran) yang dibuat server sesudah posting:
        /api/finance/jurnal-lebih-bayar -> lib/jurnal-lebih-bayar (nilai dari accurate_write_attempt.outcome.lebih_bayar, tanggal/rekening/pemasok/
        cabang dari purchase-payment/list.do, nomor LB.<nomor pembayaran> dicari dulu) -> journal-voucher/bulk-save.do; rekening = glaccount/list.do CASH_BANK, branchId = cabang faktur) -> /api/finance/purchase-payment (allowlist akun
        diskon + cek konsisten) -> purchase-payment/bulk-save.do; rekening bawaan rute Panin = rekening "Panin" di master
     -> /payments/finance/rinci-potongan — Finance mengubah pembagian klaim/pembelian satu pengajuan LPB, atau total potongan CBD (finance.update + post_accurate;
        total tetap; 409 bila posted/unknown/Ajukan Ulang; audit payments_finance_rinci_potongan)
     -> CBD ↔ LPB (owner 16 Des 2026): GET /payments/cbd/hubungan?submission_id=&principle= (payments.view | finance.view) + POST
        /payments/cbd/hubungkan {submission_id, principle, record_ids (daftar lengkap), sebelum} (finance.update | payments.update) ->
        LPB `cbd_*` (shared.kelompok_cbd/calon_lpb_cbd); dialog bersama payments/HubungkanCbd.tsx (Rekaman & Finance). Tanda "CBD …" di
        keterangan faktur Accurate (lib/pembayaran/faktur-pembelian tandaCbd) -> `accurate_cbd`, cart/create + cart/submit 409
        LPB_BERTANDA_CBD; bacaRencana + rute posting menolak faktur bertanda CBD kecuali clientRef "|CBD". finance/data: CBD terhubung -> detail_invoices = LPB-nya, `performa`, `lpb_terhubung`, `potongan_rinci`;
        `cbd_terbuka` + `lpb_cbd_lepas` (pengingat lintas tanggal). Posting: bacaRencana -> lib/finance-ui bagiCbd -> rencanaPelunasan
        (jalur LPB yang sama), transDate = tanggalCbd, keterangan "CBD TGL <transfer>". Sinkron lunas menutup CBD (_tutup_cbd_lunas)
     -> /payments/finance/proof — upload bukti transfer
     -> /validator/upload — upload data penjualan/channel
     -> /validator/run — validator_engine.py [compare expected vs actual]
     -> /sppd/generate — render_sppd_docx() — buat DOCX SPPD siap cetak A4: tab ekor & proofErr dibuang, baris field rata
        kiri (nama terlipat sejajar nilai), 4 baris per penerima keepNext/keepLines, penutup terikat tanda tangan, pindah halaman
        manual = pageBreakBefore tiap items_per_page (halaman 1 muat ±6), paraId unik, tulis atomik; dikunci test_sppd_docx_print.py
     -> nomor SPPD (shared.next_sppd_number): {seq:03d}/SPA/PDSB/{romawi}/{tahun}, tanggal surat = target_payment_date (tanggal BAYAR, owner
        16 Des 2026; dulu tanggal dibuat) -> bulan nomor + jatuh tempo bank ikut; > 60 hari dari hari ini = 400 (salah ketik tahun); urutan PER BULAN (owner
        14 Des 2026; dulu per tahun, D-05/C10): bulan baru mulai 001; di dalam satu bulan tidak pernah turun (setelan 409, restore
        backup hanya menaikkan); periode = sppd_settings.sequence_year + sequence_month (data lama: bulan dari nomor terbit);
        bulan lain = sppd_settings.sequence_lama + nomor terbit di ledger (surat 31 Des sesudah surat 1 Jan tidak memakai ulang nomor)
     -> auth.py — rate limiter login + security headers; izin = effectivePermissions dari Next /api/auth/verify (shared.user_has_permission)
```

### 6A. Repository Guardian & Risk Issue Sync
```
pull_request (fork/same repository)
  -> .github/workflows/pr-guardian.yml [contents:read; tanpa secrets/comment write]
  -> public Git fetch tanpa token untuk PR head + Guardian dari base SHA tepercaya secara terpisah
     [bootstrap pertama saja: exact SHA dari repository variable GUARDIAN_BOOTSTRAP_SHA]
  -> scripts/guardian/pr-guardian.mjs
       -> git diff --name-status -z (tanpa shell interpolation)
       -> classifyChanges() -> domain + LOW/MEDIUM/HIGH/CRITICAL
       -> selectChecks() -> lint/typecheck, Python compile, dan test repository yang benar-benar tersedia
       -> tests/guardian dipulihkan dari Guardian base tepercaya sebelum self-test agar PR tidak dapat melemahkan test-nya sendiri
       -> runChecks() -> hasil eksplisit PASSED/FAILED/NOT EXECUTED
       -> renderGuardianReport() -> PASS / PASS WITH WARNINGS / HUMAN REVIEW REQUIRED / BLOCKED
  -> job summary; required check gagal memblokir gate, sedangkan HIGH/CRITICAL wajib review manusia via branch rule + CODEOWNERS
  -> .github/CODEOWNERS menetapkan dua collaborator aktif terverifikasi sebagai owner seluruh repository

push SYSTEM_MAP.md ke main / workflow_dispatch
  -> .github/workflows/system-map-issues.yml [contents:read + issues:write; concurrency tunggal]
  -> scripts/guardian/system-map-issues.mjs
       -> extractRisks() hanya blok <!-- accapi-risk ... --> eksplisit
       -> planIssueSync() -> CREATE/UPDATE/SKIP/REOPEN/STALE
       -> hanya issue berlabel accapi-guardian yang boleh memiliki fingerprint otoritatif; marker issue publik tanpa label diabaikan
       -> CREATE wajib stabil pada 3 pembacaan API; batas integer 5 CREATE/25 mutasi; duplicate fingerprint fail-closed
       -> closed issue hanya REOPEN bila operator mengaktifkan allow_reopen
       -> source hilang ditandai VERIFICATION REQUIRED, tidak pernah auto-close
```

---

### 7. Dashboard Generator Desktop (Fase 2-8)
```
User -> dashboard-generator/app.py [pywebview desktop window]
  -> dashboard-generator/index.html [sidebar terkelompok + upload UI]
     -> Pembelian [Dashboard Pembelian, Retur Pembelian, dan Outstanding PO aktif]
     -> Penjualan / Laba Rugi [Dashboard Penjualan, Laba Rugi, Retur, Outstanding SO]
     -> Persediaan [Dashboard Posisi Stok, Analisa Stok]
     -> Keuangan [Dashboard Umur Hutang dan Umur Piutang aktif]
     -> Cross Analysis [Stok vs Analisa; Retur Jual vs Outs SO; Penjualan vs Laba Rugi; Kandidat Discontinue disembunyikan sementara, engine tetap ada]

Single report:
  -> Api.pick_file() [native dialog XLS/XLSX/CSV/TSV untuk seluruh dashboard aktif]
  -> Api.generate(path, selected_type)
     -> detector.detect_report_type_from_file(path, preferred_jenis=selected_type)
        [Excel: scan header semua sheet; CSV/TSV: baca header saja]
     -> CSV/TSV atau XLSX >=64 MiB: pilih adapter large menurut jenis laporan
        -> Penjualan: penjualan_large.build_data_from_file(path, sheet_names, header_rows)
        -> Pembelian/LabaRugi/Retur Penjualan/Retur Pembelian/OutstandingSO: large_operational.build_data_from_file(...)
        -> PosisiStok/AnalisaStok/OutstandingPO/UmurPiutang/UmurHutang: large_inventory_finance.build_data_from_file(...)
        [DuckDB memory limit 1 GB; CSV/TSV out-of-core; XLSX streaming 50.000 baris -> DB temporer]
     -> XLS/XLSX kecil: read_detected_sheets(path, result)
        [pandas.read_excel memakai offset header masing-masing sheet, baca kolom terpakai saja, concat jika >1 sheet]
     -> module.generate_dashboard(df) atau LARGE_RENDERERS[jenis](data)
         modules: pembelian, penjualan, labarugi, stok, analisa, retur, retur_pembelian, outstanding, outstanding_po, umur_piutang, umur_hutang
  <- HTML preview in iframe + optional export_html()

Cross-analysis + Data Alchemist (Fase 7+):
  -> Api.pick_files() [multi-file XLS/XLSX/CSV/TSV]
   -> Api.generate_cross(paths, cross_type)
     -> detector.detect_report_type_from_file(path) per file
     -> reject duplicate report type / unknown signature
      -> reject cepat bila 2+ jenis file tidak sama dengan kebutuhan menu yang dipilih
     -> bila salah satu CSV/TSV atau XLSX >=64 MiB:
        -> cross_large.build_cross_data_from_files(report_infos, cross_type)
        -> agregasi setiap sumber pada SKU/produk/customer di DuckDB sebelum join pandas
     -> selain itu: read_detected_sheets(path, result)
        -> CrossLifecycle: cross_lifecycle.build_data(...) -> render_html(...)
        -> Cross 2-file lama: cross_analysis.build_data(...) -> render_html(...)
         -> satu analisis spesifik per menu; CrossLifecycle memakai outer join tiga sumber pada Kode Barang
         -> export_rows berisi seluruh hasil gabungan, bukan hanya ranking HTML
  <- HTML preview + export_html()
  -> Api.export_cross_excel()
     -> cross_excel.write_cross_workbook(data, cross_type, path)
     -> Ringkasan formula-driven + detail penuh + chart prioritas + Kamus Data
  <- workbook .xlsx
```

| File | Fungsi Utama | Peran |
|---|---|---|
| `dashboard-generator/app.py` | `READ_COLUMNS`, `LARGE_RENDERERS`, `large_source_args`, `CROSS_REQUIREMENTS`, `Api.generate`, `Api.generate_cross`, `Api.export_cross_excel`, `main` | Entrypoint desktop; routing jalur kecil/besar, validasi kebutuhan 2+ laporan per Cross, simpan dataset Cross terakhir, export HTML/XLSX |
| `dashboard-generator/index.html` | `MENU_GROUPS`, `CROSS_TYPES`, `CROSS_FILE_COUNTS`, sidebar, picker, export handlers | Lima kelompok client; 14 menu aktif ditampilkan; CrossLifecycle disembunyikan sementara tetapi konfigurasi/engine 3 file tetap ada |
| `dashboard-generator/detector.py` | `detect_report_type_from_file`, `detect_report_sheets_from_file` | Signature kolom, bukan nama file; mengenali alias export Pembelian (`No.Jurnal`/Bruto/Pajak), PO langsung, Retur Pembelian, dan Umur Hutang; memilih sheet kanonik Pembelian/Master; header-offset per sheet; header-only CSV/TSV |
| `dashboard-generator/pembelian.py` | `build_data`, `render_html`, `generate_dashboard` | Pembelian setelah PPN: `Nilai Bruto - Nilai Disc + Nilai Pajak` bila DPP tidak tersedia, atau DPP + PPN unik dokumen; alokasi PPN proporsional; GOL/JENIS/PCL opsional dan kosong diberi notifikasi |
| `dashboard-generator/penjualan.py` | `build_data`, `render_html`, `generate_dashboard` | Penjualan setelah PPN (`Bruto - Diskon + Pajak`) untuk semua nilai; Ringkasan Market/Region/Gol/PCL; one-look dan formula hover |
| `dashboard-generator/penjualan_large.py` | `should_use_large_reader`, `build_data_from_file` | Engine DuckDB/streaming Penjualan multi-GB; offset header per sheet; schema parity Ringkasan Market/Region/Gol/PCL; filter footer `No Invoice` |
| `dashboard-generator/large_source.py` | `ColumnSpec`, `SourceMeta`, `open_large_source` | Reader bersama: CSV/TSV DuckDB out-of-core, XLSX read-only per 50.000 baris, XLS legacy fallback; DB temporer dan memory limit 1 GB |
| `dashboard-generator/large_operational.py` | `build_data_from_file` | Adapter large Pembelian, Laba Rugi, Retur Penjualan/Pembelian, dan Outstanding SO; HPP satuan dihitung di query sebagai HPP x Qty tanpa materialisasi tabel 5 GB |
| `dashboard-generator/large_inventory_finance.py` | `build_data_from_file` | Adapter large Posisi Stok, Analisa Stok, Outstanding PO, Umur Piutang, dan Umur Hutang; agregasi NULL-safe dan offset multi-sheet |
| `dashboard-generator/shared.py` + `assets/echarts.min.js` | `inline_echarts` | Chart ECharts dibundel lokal dan diinjeksi inline agar preview/export jalan offline tanpa CDN |
| `dashboard-generator/hpp.py` | `normalise_hpp_frame`, `hpp_sql_expression`, `hpp_uses_unit` | Kontrak HPP bersama: `Nilai HPP x Qty`; `JUM HPP` menjadi kontrol/fallback total dan tidak pernah dikalikan ulang |
| `dashboard-generator/labarugi.py` | `build_data`, `render_html`, `generate_dashboard` | Laba Rugi: `Nilai Jual - (HPP Satuan x Qty) - Biaya Lain = Laba`; rekonsiliasi ke HPP total sumber, Ringkasan Market/Gol, formula hover |
| `dashboard-generator/stok.py` + `analisa.py` | `build_data`, `render_html`, `generate_dashboard` | Dashboard persediaan: rekonsiliasi snapshot/nilai/qty, insight satu-lihat, formula KPI/chart saat hover tanpa menciptakan harga per unit semu |
| `dashboard-generator/retur.py` + `outstanding.py` | `build_data`, `render_html`, `generate_dashboard` | Retur memakai nilai setelah PPN (`Bruto - Disc + Pajak`); Outstanding SO menampilkan aging dari tanggal laporan dikurangi tanggal order; keduanya punya rekonsiliasi dan formula hover |
| `dashboard-generator/retur_pembelian.py` | `build_data`, `render_html`, `generate_dashboard` | Retur Pembelian setelah PPN: `Nilai Bruto - Nilai Disc + Nilai Pajak`, supplier/item/jenis/gudang, dan formula hover |
| `dashboard-generator/outstanding_po.py` | `build_data`, `render_html`, `generate_dashboard` | Outstanding PO menerima legacy `Sisa` + QC `Order-Kirim-Batal-Reject` atau export langsung `Qty Outstanding x Harga PO`; status PPN tidak diklaim tanpa kolom sumber |
| `dashboard-generator/umur_piutang.py` | `build_data`, `generate_dashboard` | Dashboard Umur Piutang: `Debit - Kredit/Retur = Piutang Net`, rekonsiliasi 5 aging bucket, formula hover; tanggal laporan mode hanya diklaim konsisten bila semua baris sama |
| `dashboard-generator/umur_hutang.py` | `build_data`, `render_html`, `generate_dashboard` | Dashboard Umur Hutang: `-Nilai` kredit sumber menjadi Hutang Net positif, rekonsiliasi 5 bucket aging, supplier/akun/kota, dan formula hover |
| `dashboard-generator/test_umur_piutang.py` | `main` | Self-check Umur Piutang dengan sample XLS nyata dan validasi output offline |
| `dashboard-generator/cross_analysis.py` | `has_supported_pair`, `build_data`, `render_html` | Stok memakai union/overlap Kode SKU; Retur memakai nilai setelah PPN; Penjualan-vs-Laba Rugi memakai HPP grain-aware dan merupakan rekonsiliasi selisih dengan kontrol periode |
| `dashboard-generator/cross_lifecycle.py` | `master_status_labels`, `build_data`, `build_from_aggregates`, `render_html` | Cross tiga sumber Penjualan × Posisi Stok × Master Barang; tujuh status item, guardrail periode 90 hari, formula hover, dan chart offline |
| `dashboard-generator/cross_excel.py` | `build_cross_workbook`, `write_cross_workbook` | Workbook Data Alchemist 2+ sumber dengan formula detail/ringkasan, filter/table, conditional formatting, chart, dan kamus definisi |
| `dashboard-generator/cross_large.py` | `should_use_large_cross`, `build_cross_data_from_files` | Cross multi-GB 2+ sumber; agregasi sebelum join, termasuk HPP satuan x Qty di DuckDB, dengan kontrak data sama untuk HTML/Excel |
| `dashboard-generator/test_procurement_finance_exports.py` | `main` | Self-check deteksi, formula, render offline, adapter large, dan sample nyata empat export baru |
| `dashboard-generator/PANDUAN_RUMUS_DASHBOARD.md` | panduan dashboard, mode multi-GB, roadmap Cross | Dokumen client untuk grain, rumus, status PPN, batas interpretasi, dan saran Data Alchemist |
| `dashboard-generator/test_cross_analysis.py` | `demo` | Self-check Fase 7 dengan 6 sample XLS nyata |
| `dashboard-generator/test_cross_excel.py` | `main` | Roundtrip tiga workbook Cross: detail penuh, formula audit, tabel, chart, dan sheet kamus |
| `dashboard-generator/test_cross_lifecycle.py` | `main` | Self-check Cross tiga laporan: tujuh klasifikasi, outer join SKU, parity DuckDB, HTML offline, dan Excel formula-driven |
| `dashboard-generator/test_pembelian.py` | `main` | Self-check PPN dokumen, dimensi opsional/notifikasi, formula setelah PPN, dan sample Faktur Pembelian nyata |
| `dashboard-generator/test_large_operational.py` + `test_large_inventory_finance.py` | `main` | Parity adapter large untuk delapan dashboard non-Penjualan lewat CSV/TSV/XLS/XLSX dan offset header/multi-sheet |
| `dashboard-generator/test_cross_large.py` + `test_large_app_routing.py` | `main` | Parity Cross large dan smoke routing API desktop untuk Cross dua maupun tiga laporan ke HTML/Excel-ready |
| `dashboard-generator/test_outstanding_po.py` | `main` | Self-check Outstanding PO termasuk formula QC dan catatan PPN |
| `dashboard-generator/test_multisheet_dashboard.py` | `demo` | Self-check workbook multi-sheet sejenis dibaca dan digabung ke dashboard |
| `dashboard-generator/test_no_company_branding.py` | `main` | Self-check agar source/output dashboard generator tidak membawa hardcoded nama perusahaan internal |
| `dashboard-generator/DashboardGenerator.spec` | PyInstaller build graph | Build satu-file `dist/DashboardGenerator.exe`; include UI/ECharts offline serta runtime pandas/xlrd/openpyxl/DuckDB untuk jalur file besar |

### 8. Rekapan Nota (Wave-Based Picking)
```
--- 8.1 Upload export Accurate (menggantikan paste manual) ---
UI /rekapan-nota -> upload "Rincian Faktur Penjualan" (.xlsx dari Accurate)
  -> POST /api/rekapan-nota/upload
     -> requirePermission("rekapan_nota.manage")
     -> lib/rekapan-nota/parse.ts : parseAccurateExport()
          * petakan per NAMA HEADER yang dinormalkan, bukan huruf kolom
            (export menyisipkan 1 kolom kosong di antara tiap kolom data)
          * filter JENIS_TRANSAKSI = "1. Penjualan Bruto"   (retur tidak masuk)
          * filter TANGGAL yang dipilih   (satu file memuat rentang, bukan 1 hari)
          * agregasi per (NO_NOTA, KODE_BARANG); turunkan konv_tersirat = QTY_SATUANKECIL / QTY
     -> satu transaksi, pg_advisory_xact_lock per tanggal (dua unggah serentak tanggal sama diserialkan)
     -> INSERT rekap_upload ... ON CONFLICT (sha256) DO NOTHING; file sama TIDAK ditolak: baris lamanya dipakai ulang
        dan file diproses ulang per nota (idempoten). Pool dari unggahan lebih baru (id lebih besar) tidak ditimpa
        file lama (kelas lebih_baru -> notaLebihBaru)
     -> BL-54: per nota vs pool tanggal itu (sidik = kode_cust + baris kode_barang/qty/satuan/qty_pcs/konv):
          belum ada            -> ditulis
          isi sama             -> dilewati (file sore memuat nota pagi; tidak ditulis ulang)
          berubah, belum wave  -> baris lama DIHAPUS, diganti isi terbaru
          berubah, di wave aktif -> pool TIDAK diubah; wave_exception REKONSILIASI_SELISIH (ref nota; "[sidik x]" di
                                    keterangan: selisih sama tidak membuka ulang, selisih BARU membuka lagi yang sudah ditutup)
     -> tulis wave_line_pool + upsert pick_group dimensi jenis_produk
  <- { uploadId, tanggal, jumlahNota, jumlahBaris, principal[], tanggalTersedia[],
       fileSama, notaBaru, notaSudahAda, notaLebihBaru, notaDiganti, notaSelisih[{noNota, waveId, wave}] }

--- 8.2 Menyusun & merilis wave ---
UI /rekapan-nota/wave/[id]
  -> GET  /api/rekapan-nota/pool?tanggal=...   (anti-join ke wave_assignment)
       * buang nota bertanda kanvas (outlet ber-area NON / LUAR KOTA IKUT, seperti TTF Excel — owner 19 Okt 2026)
       * area/grup outlet dari masterOutletSql(): kode outlet export (C-500003) cocok dengan customer persis ATAU
         berakhiran principal (C-500003-HZ, -KN, ...) — sama dengan COCOK_OUTLET impor master (20 Okt 2026)
  -> POST /api/rekapan-nota/wave/[id]/nota     INSERT ... ON CONFLICT DO NOTHING RETURNING
       * uq_nota_aktif menolak nota yang sudah aktif di wave lain -> 409 + identitas pemiliknya
       * simpan snapshot: snap_grup_all, snap_grup_gdi, snap_area, snap_pareto, snap_total_krt
       * pg_advisory_xact_lock_shared per tanggal (unggah = eksklusif): snapshot dibaca sesudah unggah yang
         sedang mengganti isi nota selesai
  -> PATCH /api/rekapan-nota/wave/[id] { aksi: "release" }
       -> lib/rekapan-nota/exception.ts : deteksiException()  (set-based, ON CONFLICT DO NOTHING)
       -> lib/rekapan-nota/wave-state.ts : transisiWave()     (release boleh dengan exception open;
                                                               confirm ditolak selama KONVERSI_* open)
       -> UPDATE wave ... WHERE id AND status = <lama>  (0 baris = layar lain lebih dulu -> 409; BL-25)
  -> PATCH /api/rekapan-nota/wave/[id] { aksi: "cancel", alasan }
       -> transaksi sama: UPDATE wave_assignment SET dilepas=true, dilepas_alasan='wave dibatalkan', at/by
          (semua nota aktif kembali ke pool; wave_event.payload.nota_kembali)
  -> PATCH /api/rekapan-nota/wave/[id]/exception { exceptionId, aksi: selesai|abaikan, alasan }   (BL-24)
       -> rekapan_nota.manage; abaikan wajib alasan >= 5 karakter; ditolak 409 pada wave batal
       -> UPDATE wave_exception SET status, resolved_at/by WHERE ... AND status='open' (0 baris -> 409)
       -> wave_event wave.exception_resolved {exception_id, jenis, ref_kode, status, alasan}
       -> GET detail menampilkan nilai master saat ini (item.isi_per_karton / customer.area) + penutupan
  * Penjaga isi (BL-25): tambah (draft), take-out / prioritas / set_grup (draft|released), tutup exception
    (bukan cancelled) membaca status wave FOR SHARE di transaksinya -> lib/rekapan-nota/wave-state.ts : tolakUbahIsi() -> 409

--- 8.3 Cetak (menggantikan 29+ sheet Print) ---
UI pilih pick_group -> /rekapan-nota/wave/[id]/cetak?grup=...   (server component, grup (cetak))
  -> lib/rekapan-nota/query.ts : buildRekapan()
       SATU CTE `baris`, DUA proyeksi:
         withdrawal : GROUP BY kode_barang  -> Total, Konv, Krt Desimal, Sat Bsr, Sat Kcl
         allocation : GROUP BY no_nota      -> Nomor Nota & Rayon
       (balance dijamin struktural: sumbernya satu)
       grup sedimensi di-OR, antar-dimensi di-AND (HNZ1 = Area 1/10/PGU DAN Non Pareto)
  -> DUA PANEL per halaman (owner 20 Okt 2026): withdrawal kiri, allocation (nota + rayon) kanan, dipaginasi
     sendiri-sendiri & bernomor sendiri (baris kanan tidak sejajar kiri); kop: No. RKP/<yymm>/<wave>/<grup> + jam cetak WITA;
     judul halaman = nama PDF (RKP-...-<grup>_<yyyymmdd-HHmm>)
  -> window.print(); kaki halaman memuat wave, grup, jumlah SKU, total pcs, waktu cetak
  CETAK SEMUA (owner 24 Okt 2026): /rekapan-nota/wave/[id]/cetak-semua -> lembarCetakSemua(): satu lembar per divisi
     (jenis produk; grup JP-* dibuat otomatis saat unggah), HEINZ ABC = HNZ1..n per grup area (non-pareto), HNZ(n+1) pareto,
     HNZ-ALL tanpa area; lalu key account (outlet_all selain Gabung) & MT GDI (outlet_gdi) lembar sendiri lintas divisi
     (nota itu keluar dari lembar divisi; outlet_all menang atas MT GDI); lalu TTF. Tiap lembar nomor & halaman sendiri;
     grup outlet_gdi (OG-*) hanya berlaku untuk baris GODREJ (owner 31 Okt 2026) -- di Cetak Semua maupun pilih grup manual;
     tombol aktif sesudah Rilis.
     Komponen bersama: app/(cetak)/rekapan-nota/LembarRekapan.tsx + LembarTtf.tsx.
  Isi per karton = ISI_SQL: konv dari transaksi > item.isi_per_karton (lembar Konversi) > rasio satuan karton Accurate.

--- 8.4 TTF (Tanda Terima Faktur) ---
/rekapan-nota/wave/[id]/ttf  -> lib/rekapan-nota/query.ts : buildTtf()
  -> agregasi per NO_NOTA atas wave yang sama
  -> Lembar = CEILING(jumlah_baris_nota / app_setting["rekapan.baris_per_lembar_faktur"])
  -> kolom SRB / Batal / Paraf / Tgl Antr dicetak KOSONG (diisi tangan di kertas)

--- 8.5 Take-out berapproval ---
PATCH /api/rekapan-nota/wave/[id]/nota { aksi: "takeout" }  -> butuh rekapan_nota.approve_takeout
  -> UPDATE wave_assignment SET dilepas=true, dilepas_alasan/at/by   (ck_takeout memaksa terisi)
  -> nota kembali ke pool; wave_event: wave.nota_released

--- 8.7 Penandaan nota kanvas (Q16) ---
UI /rekapan-nota/kanvas -> GET /api/rekapan-nota/kanvas?tanggal=...
  * daftar nota hari itu DIKELOMPOKKAN PER SALESMAN (di situlah nota kanvas menggumpal)
  -> POST   .../kanvas  multi-select; setelah tanda pertama, tawaran sekali:
       "Salesman M-XXX punya N nota lain hari ini - tandai semua?"
  -> DELETE .../kanvas  batal tandai; DITOLAK kalau notanya sudah di wave kanvas rilis
  * nota bertanda keluar dari pool reguler (R3.5); jumlahnya tetap DITAMPILKAN di layar
    penyusunan wave supaya hilangnya tidak diam-diam

--- 8.6 Usulan mapping area ---
GET /api/rekapan-nota/area   (antrean = outlet tanpa area yang punya nota HEINZ ABC saja; hanya Heinz dibagi
                              per area. Exception OUTLET_TANPA_AREA + kartu "Outlet tanpa area" ikut aturan sama — owner 19 Okt 2026)
  -> lib/rekapan-nota/area-suggest.ts : usulkanArea()
       1. Kel./Kec. di alamat -> area mayoritas di master  (LOO terukur 87,1%)
       2. fallback kemiripan token alamat+nama -> memakai damerau() dari lib/sales-history/fuzzy.ts
  -> POST .../area  (terima satuan atau massal untuk keyakinan TINGGI)
```

---

## Summary Program — Determinisme Pipeline (FASE 1–6 + Pass 3)

**Masalah:** surat program (foto/PDF scan) → Dataset Diskon (xlsx) + Form Summary (PDF) via OCR+LLM
non-deterministik: dokumen SAMA bisa keluar hasil BEDA tiap run (tier bergeser, varian ditebak,
baris ke-split, byte file beda). Solusi: buang keputusan LLM dari jalur yang harus pasti, ganti dgn
lookup/parser deterministik + freeze cache + snapshot regresi + netralisir non-determinisme
byte-level. Semua modul additive (jalur lama tetap sbg fallback). Refactor F10: logic ini semua
hidup di `python_backend/routers/summary.py` (BUKAN `main.py`, yang kini 559 baris app-setup saja).

```
surat (PDF) + principle_name → summary_manual_parse_pdf_ai (routers/summary.py)
  │
  ├─ baris_berkas — bila berkas `baris` (JSON baris draft) ikut diunggah: surat TIDAK dibaca, PDF tetap sumber,
  │    baris tidak dirapikan (kode diturunkan saat Simpan draf). Jalur darurat saat OCR mati (Mistral 402, Nov 2026)
  │
  ├─ kino_extraction / deterministic_extraction — surat berlapis teks, 0 panggilan API
  │
  └─ summary_mistral.extract — penyedia summary_ai (SUMMARY_AI_PROVIDER): router Ariaseta (bawaan) = OCR chat DeepSeek
       │  + anotasi json_object per halaman (skema diperiksa kode, kirim ulang sekali); mistral = OCR 4.1 + skema ketat
       │  perintah: surat_struktur.kontrak (principal ber-matcher, "salin saja") atau generik
       │  cache `mistral-v1`: kunci = pemilik + hash PDF + hash master + model/penyedia + versi
       │  + sidik perintah + editor → ganti perintah = OCR ulang sekali (berbayar)
       ▼
     Pass 3 self_correction.py :: verify_and_correct_rows — aktif bila MIMO_API_KEY diset
       (SUMMARY_SELF_CORRECT=0 mematikan; model SUMMARY_EDITOR_MODEL, default mimo-v2.6-flash)
       editor QA PATCH-BASED: model HANYA boleh kirim {id, field, to, alasan} atas field hasil
       salinan perintahnya (tanpa kode_barangs/source_quote); DILARANG tambah/hapus baris.
       `alasan` WAJIB kutipan yang benar-benar ada di teks OCR, selain itu patch dibuang.
       Tiap patch → peringatan "Baris N: … diubah editor QA"; editor gagal → rows utuh +
       peringatan "Editor QA tidak berjalan" (beda dari editor bersih = 0 patch).
       Yang dibekukan di cache = hasil terkoreksi (run ke-2 = 0 panggilan API).
  ▼
_apply_native_kelompok (principal ber-matcher; variant_resolver di dalamnya) / rapikan_baris (lainnya)
  ▼
draft Summary (summary_store.create_draft / append_rows)
  ▼
Simpan draf: kelompok/varian/gramasi/kemasan yang berubah melepas kode barang lama, lalu kode disusun ulang dari master (kode yang diketik orang tetap).
Satu PDF berisi beberapa surat: nomor, periode, dan besaran promo diambil per nomor surat (surat_struktur.awal_surat).
Varian, satuan, atau minimum yang tidak terbaca = catatan yang harus dibetulkan, bukan ALL VARIANT / PCS.
  ▼
summary_manual_generate → excel_rows (single source of truth utk Excel + PDF)
  │  guard V3b (cross-check gramasi), V4 (buang duplikat lintas-tier)
  ▼
[FASE 6] deterministic_output.py — netralisir non-determinisme BYTE-LEVEL (bukan cuma isi):
  enable_pdf_determinism() sblm doc.build (ReportLab rl_config.invariant=1 → CreationDate/
  doc-id reproducible). finalize_xlsx(path) setelah wb2.save (openpyxl timpa
  docProps/core.xml modified=now() tiap save + timestamp entry-zip acak → dipaku tetap).
  ▼
[FASE 5] golden_store.py :: golden_check_and_freeze
  input_key = sig(rows murni, SEBELUM mutasi apa pun) ; output_sig = sig(excel_rows).
  new = dibekukan | match = deterministik terbukti | drift = input SAMA output BEDA (regresi,
  dilaporkan, golden TIDAK ditimpa; refresh butuh approve_golden manual).
  response.determinism = new|match|drift
```

| File | Fungsi Utama | Peran |
|---|---|---|
| `python_backend/ocr_cache.py` | `ocr_cache_key`, `ocr_cache_get/put` | FASE 1 (jalur Gemini lama): **tidak dipanggil** jalur parse sejak pindah ke Mistral; cache yang berlaku kini `mistral-v1` di `summary_mistral` |
| `python_backend/variant_resolver.py` + `variant_mapping.json` | `load_variant_mapping`, `resolve_variant` | FASE 3/3b: resolusi varian via tabel deklaratif; None = fallback; anti-halusinasi |
| `python_backend/golden_store.py` | `canonical_signature`, `golden_check_and_freeze`, `approve_golden` | FASE 5: snapshot determinisme; deteksi drift output utk input identik; self-check `__main__` |
| `python_backend/deterministic_output.py` | `enable_pdf_determinism`, `finalize_xlsx` | FASE 6: paku non-determinisme BYTE-LEVEL (ReportLab doc-id/CreationDate; openpyxl zip-timestamp + `docProps/core.xml`). **Bug ditemukan+diperbaiki 2026-07-13**: `\1`/`\2` di replacement regex diikuti digit literal ditafsir Python `re` sbg backreference/octal → `docProps/core.xml` corrupt (file tak bisa dibuka) walau tetap "byte-identik" antar-run (self-check lama cuma cek hash, tak cek well-formed). Fix: `\g<1>`/`\g<2>`; self-check kini juga `load_workbook` ulang + parse XML. |
| `python_backend/self_correction.py` | `verify_and_correct_rows`, `mimo_post` | Pass 3 (arsitektur ala Reducto), dipanggil `summary_mistral.extract`: editor LLM QA PATCH-BASED via MiMo; whitelist field = field perintah, kutipan wajib ada di teks OCR, dilarang sentuh id/kode_barangs/jumlah baris; gagal apa pun → no-op + peringatan; `SUMMARY_SELF_CORRECT=0` utk nonaktifkan; uji `test_summary_editor.py` |
| `python_backend/prompts/prompt_summary_program.md` | SYSTEM PROMPT (§1), USER MESSAGE TEMPLATE (§2), catatan untuk kode (§3: validasi, expand rule → record per kode_barang, perakitan form ringkas) | Prompt ekstraksi surat program → JSON `summary_program` (detail aturan per item untuk setting sistem + metadata Form Summary ringkas). Jalur TERPISAH dari Mistral/MiMo di atas; dipanggil `summary_program.pesan` (chat `summary_ai`: Mistral json_schema strict, router json_object + `skema_salah`). Header doc = komentar HTML di atas file |
| `python_backend/prompts/summary_program.schema.json` | objek `summary_program`: `programs` → `sections` → `kolom` (maks. 6), `item_rules` (atomik: baris produk × kolom × segmen), `flags`, `validasi` | JSON Schema 2020-12 untuk output prompt di atas: `input_schema` tool / structured output + validasi sebelum simpan. Header doc = field `$comment`. Dipakai `summary_program.SKEMA`: response_format strict Mistral, atau diperiksa `summary_ai.skema_salah` untuk router |
| `python_backend/prompts/summary_program_referensi.md` | L01–L24 (aturan lintas principal), satu bagian per principal | Keputusan pemilik yang mengikat, dikirim ke prompt sebagai `{{REFERENSI_KEPUTUSAN}}` (lintas principal + bagian principal yang diproses), supaya peringatan yang sudah diputuskan tidak muncul lagi. Gerbang rilis = tidak ada flag kritis/perlu_cek; jawaban pemilik atas peringatan baru ditambahkan di sini. Header doc = komentar HTML di atas file |
| `python_backend/summary_ai.py` | `nama`, `model`, `kunci`, `post`, `chat`, `ocr_teks`, `teks_digital`, `tata_letak`, `gambar_tertempel`, `png_halaman`, `ambil_json`, `skema_salah` | Penyedia AI jalur Summary (14 Des 2026): `SUMMARY_AI_PROVIDER` = `ariaseta` (bawaan, `ARIASETA_API_KEY`, router OpenAI-compatible) atau `mistral` (cadangan, `MISTRAL_API_KEY`). Halaman PDF digital (lapisan teks, gambar < 10% halaman) dipakai teks aslinya bertanda `[TEKS DIGITAL PDF]` tanpa OCR, kecuali gambar tabel yang tertempel di badan halaman (di-OCR terpisah); halaman foto berukuran piksel di-render setara A4; halaman pindaian/foto: OCR router = chat gambar 200 dpi, `reasoning_effort` low → none bila kosong, cache per halaman. Pemeriksa satu `deepseek-v4-flash` + gambar (paket; pemilik 14 Des 2026). Paket Ariaseta hanya menanggung DeepSeek; `SUMMARY_PEMERIKSA_MODEL=gemini/gemini-3.8-flash` (saldo kredit, 402 bila kosong) = penjaga jauh lebih kuat (lolos tanpa tanda 9 vs 135). Pemeriksa subset JSON Schema untuk json_object. Uji di `test_summary_program.py` + `test_summary_editor.py` |
| `python_backend/summary_program.py` | `ekstrak`, `saring_lampiran`, `gaya`, `baca`, `sepakat`, `umum`, `_buang_area_lain`, `_samakan_kode`, `_syarat_faktur`, `jaga`, `fakta`, `gabung`, `validasi`, `rapikan` | Jalur Summary Program (30 Okt 2026; penyedia `summary_ai` sejak 14 Des 2026): teks digital / OCR per halaman (Mistral: + OCR tabel 300 dpi) → lampiran toko nasional disaring ke toko kita (kode `C-`; tanpa kode itu `SUMMARY_WILAYAH`) dan selalu dilaporkan sebagai flag → contoh gaya tulis dari Summary terakhir yang disetujui (angka disamarkan) → beberapa bacaan, satu panggilan per surat kecil (`SUMMARY_PER_BERKAS`, surat lain jadi konteks) (router: `deepseek-v4.1-flash-1017` + gambar dibaca `SUMMARY_SAMPEL_UTAMA` kali (bawaan 2) + `deepseek-v4-flash` + gambar; per bagian `sepakat()` memilih bacaan dengan fakta terbanyak yang juga dibaca bacaan lain, sisanya jadi pemeriksa; Mistral: `mistral-large-4` utama + dua `mistral-large-latest`) → aturan umum lintas principal (kode B/P kecuali P> Primarasa, L14 on faktur + hanger, kolom CR/"Cost Ratio" bukan potongan, "N+M" = beli N gratis M, L24 baris khusus area lain keluar + flag (seluruh program area lain = ditanya), L08, diskon % + bonus = diskon_persen, satuan bonus sinonim, "Rp per N satuan" = `nominal_per` paket, keterangan tanpa rujukan aturan internal, L09 batas atas strata potongan yang benefitnya naik) → penjaga G1–G4, G6–G11 (G9 periode lewat L06, G10 satuan PAK L23, G11 `_syarat_faktur`: surat mewajibkan potongan/bonus tertulis di faktur tetapi Form tidak memuatnya → ditambahkan ke keterangan + `perlu_cek`) + ingatan Summary yang disetujui; bacaan yang gagal dan email klaim yang berubah juga ditandai. Surat ≥ 4 halaman, atau jawaban yang terpotong di batas token, dibaca per halaman. Router: skema diperiksa kode (json_object) lalu kirim ulang sekali. Cache `summary-program-v1`. Ukuran akurasi: `tmp/ukur_mistral/LAPORAN.md` (14 Des 2026 susunan akhir: 97,3% cocok, lolos tanpa tanda 143 → 19 dari 1.749; optimistis; angka 15 Des di docstring); uji `test_summary_program.py` (Mistral + router tiruan) |
| `python_backend/summary_program_form.py` | `form_pdf`, `susun`, `baris_seksi`, `jenis_beban` | Form "Summary Program On Faktur" ringkas dengan ReportLab (Helvetica + Symbol): judul + kepala kolom tiap halaman, "Hal. x dari y" per principal, COKLAT/PINK/MERAH, catatan & peringatan di kolom Update keterangan, tanda tangan ikut blok terakhir; uji `test_summary_program_form.py` |
| `python_backend/routers/summary_program.py` | `POST /summary/program/ekstrak`, `/form`, `/setujui` | Endpoint jalur di atas. `setujui` = gerbang rilis (0 flag kritis/perlu_cek, kode di master) → simpan ke `summary-program-disetujui` (ingatan bulan berikutnya). Tidak menulis ke Accurate maupun promo_rule; uji `test_summary_program_router.py` |

Titik integrasi (F10: **BUKAN** `main.py`, lihat `python_backend/routers/summary.py`):
parse = `summary_manual_parse_pdf_ai` → `summary_mistral.extract` (Pass 3 di dalamnya) →
`_apply_native_kelompok`/`rapikan_baris`; generate = `apply_stable_corrections` +
`enable_pdf_determinism`/`finalize_xlsx` + golden check di `summary_manual_generate`.

---

## Clean Tree

```
AccAPI/_github_clean/
├── app/
│   ├── (auth)/
│   │   ├── layout.tsx                  # Kerangka Fiori: panel merek + kartu (S7c)
│   │   ├── login/page.tsx
│   │   ├── register/page.tsx
│   │   ├── forgot-password/page.tsx
│   │   └── reset-password/page.tsx
│   ├── global-error.tsx               # Root error boundary (render <html>/<body> sendiri)
│   ├── (dashboard)/
│   │   ├── layout.tsx                  # Auth guard + RBAC gate semua halaman dashboard (denied → <AccessDenied/>)
│   │   ├── error.tsx                   # Error boundary segmen dashboard (pesan rapi, tanpa stack)
│   │   ├── page.tsx                    # Home/dashboard utama
│   │   ├── off-program-control/
│   │   │   ├── page.tsx                # Server tipis: izin + FioriScope → OpcApp
│   │   │   ├── OpcApp.tsx              # Klien: peran OPC, navigasi ?tab=, lonceng/pencarian → ?batch=, penjaga draf
│   │   │   └── opc/                    # Bersama.tsx (hook data, Antrean, KerjaPeran FCL), ObjectPageBatch.tsx, peran/{Spv,Sm,Klaim,Om,Keuangan,Ringkasan,Audit}.tsx
│   │   ├── claim-workflow/
│   │   │   ├── page.tsx                # Daftar claim workflow
│   │   │   ├── [id]/page.tsx           # Detail + aksi per workflow
│   │   │   └── reports/page.tsx        # Laporan outstanding/paid
│   │   ├── payments/                   # Fiori S6a (it08): server tipis (izin + FioriScope) → klien
│   │   │   ├── page.tsx                # → Rekaman.tsx (+ RekamanDialog.tsx, HubungkanCbd.tsx): List Report, simpan per rekaman, dialog unggah/manual/keranjang/hapus
│   │   │   ├── bersama.tsx             # HTTP FastAPI (CSRF /api/me, kode status, "belum pasti"), RangkaPembayaran + subnavigasi, Pendamping, LembarSppd (A4)
│   │   │   ├── cart/[draftId]/         # page.tsx → Keranjang.tsx: Tinjau (rekening, nomor SPPD, tanggal WITA, pendamping, pratinjau A4) → Diajukan (Unduh Word)
│   │   │   ├── pengajuan/              # BL-50: page.tsx → Pengajuan.tsx (daftar); [id]/ → PengajuanDetail.tsx (Object Page)
│   │   │   └── sppd/page.tsx           # → ../FormatSppd.tsx (+ FormatSppdDialog.tsx): setelan, rekening, operasi Pratinjau → Terapkan
│   │   ├── api-wrapper/
│   │   │   ├── page.tsx                # UI proxy Accurate ERP
│   │   │   └── parsers/                # Parser bulk sales receipt
│   │   ├── finance/                # page.tsx (izin + tanggal WITA) · Finance.tsx (worklist + detail + dialog) · posting.ts (HTTP + orkestrasi)
│   │   ├── summary/page.tsx
│   │   ├── validator/page.tsx
│   │   ├── principles/page.tsx
│   │   ├── admin/users/                # User management + legacy RBAC editor
│   │   └── admin/groups/               # Dynamic RBAC: kelola Access Group + permission + member
│   └── api/
│       ├── auth/
│       │   ├── [...all]/route.ts       # Better Auth catch-all handler
│       │   ├── accurate-login/route.ts # Mulai OAuth Accurate: state + returnTo di cookie httpOnly (AM-033)
│       │   ├── callback/route.ts       # Accurate OAuth callback (cocokkan state, galat berkode)
│       │   ├── db-list/route.ts
│       │   └── open-db/route.ts
│       ├── off-program-control/
│       │   ├── batches/
│       │   │   ├── route.ts            # GET list + POST create
│       │   │   └── [id]/
│       │   │       ├── route.ts        # GET detail + PATCH edit
│       │   │       ├── submit/route.ts
│       │   │       ├── sm-approve/route.ts
│       │   │       ├── sm-return/route.ts
│       │   │       ├── claim-review/route.ts
│       │   │       ├── final-claim/route.ts
│       │   │       ├── om-decision/route.ts
│       │   │       ├── finance-payment/route.ts
│       │   │       ├── refund/route.ts
│       │   │       ├── pdf/route.ts
│       │   │       ├── kwitansi/route.ts
│       │   │       └── audit/route.ts
│       │   ├── periods/route.ts        # Status (GET) + tutup/buka kunci (POST) periode per principal
│       │   ├── principles/route.ts
│       │   ├── discount/route.ts
│       │   ├── payments/[paymentId]/proof/route.ts
│       │   └── audit/route.ts          # Audit log OPC (JSON audit_read; CSV + audit_export, S7-1b)
│       ├── claim-workflow/
│       │   ├── route.ts                # GET list (paginated/cursor)
│       │   ├── [id]/
│       │   │   ├── route.ts
│       │   │   ├── items/[itemId]/route.ts
│       │   │   ├── payments/route.ts + [paymentId]/void/route.ts
│       │   │   ├── claim-letter/route.ts
│       │   │   ├── receipt/route.ts
│       │   │   ├── summary/route.ts
│       │   │   ├── status/route.ts
│       │   │   ├── close/route.ts
│       │   │   ├── audit/route.ts
│       │   │   ├── documents/generate-all/route.ts
│       │   │   └── submissions/        # Multi No Claim (Phase R7+)
│       │   ├── from-off-batch/[offBatchId]/route.ts
│       │   ├── outstanding/route.ts
│       │   └── reports/                # outstanding/paid/summary (+ export)
│       ├── idempotency/
│       │   ├── lock/route.ts           # Kunci fingerprint bulk upload
│       │   └── complete/route.ts
│       ├── proxy/route.ts              # Proxy ke Accurate ERP API
│       ├── webhook/accurate/route.ts   # Terima webhook dari Accurate
│       └── admin/
│           ├── bootstrap/route.ts      # One-time admin setup
│           ├── users/permissions/route.ts
│           └── groups/
│               ├── route.ts            # GET list + POST create Access Group
│               └── [id]/
│                   ├── route.ts        # GET detail + PATCH sync perms + DELETE
│                   └── members/route.ts # POST add / DELETE remove user dari group
├── components/
│   ├── SidebarLayout.tsx               # Shell navigasi dashboard
│   ├── AccessDenied.tsx                # Pesan "Akses ditolak" eksplisit (guard layout + page admin)
│   ├── PWAInstallPrompt.tsx
│   ├── ServiceWorkerRegistration.tsx
│   ├── fiori/                          # Design system Fiori: Scope (font + .fiori), core, interactive, scheme
│   ├── off-program-control/
│   │   ├── OffGlobalSearch.tsx
│   │   └── OffNotificationBell.tsx
│   └── ui/                             # Dialog native bersama
├── lib/
│   ├── tampil.ts                       # Format tampilan bersama: KOSONG, tanggal/waktu WITA, hariIniWita, sebabHttp (+ tampil.test.ts)
│   ├── auth.ts                         # Konfigurasi Better Auth server
│   ├── auth-client.ts                  # Better Auth client (browser)
│   ├── rbac.ts                         # RBAC legacy (union layer selama transisi)
│   ├── rbac/
│   │   ├── registry.ts                 # PERMISSION_REGISTRY — sumber tunggal 111 key + KUNCI_PENSIUN (S7-1b)
│   │   ├── resolve.ts                  # getUserPermissions, requirePermission/H, resolveRequestPermissions/H
│   │   └── registry.test.ts            # Self-check: integritas registry + scan route.ts
│   ├── db.ts                           # Drizzle client singleton
│   ├── email.ts                        # nodemailer sendEmail
│   ├── sync.ts                         # AccuratePaginator + syncModule
│   ├── apiFetcher.ts                   # Fetch helper client-side
│   ├── fuzzySearch.ts
│   ├── pdf-text.ts                     # uppercasePageText helper PDF
│   ├── off-program-control/
│   │   ├── index.ts                    # Re-export barrel
│   │   ├── access.ts                   # resolveOffRole, canPerformOffAction
│   │   ├── dev-fixtures.ts              # `?mock=N` development-only; generator maksimum 2.000 batch OFF in-memory
│   │   ├── workflow.ts                 # canProcessFinancePayment, computeBatchProgress
│   │   ├── data.ts                     # getBatchWithItems, findOffNoSuratConflicts
│   │   ├── helpers.ts                  # requireOffSession, writeOffAudit, publicBatch
│   │   ├── payments.ts                 # computeOffPaymentSummary, computeOffFinancePaymentSummary
│   │   ├── pdf.ts                      # buildPdf (pengajuan OFF) + kwitansi
│   │   ├── reconciliation-pdf.ts       # PDF rekonsiliasi periode
│   │   ├── constants.ts                # offPrinciples, offFinanceStatuses, dll
│   │   ├── types.ts                    # OffBatchRow, OffItemRow, dll
│   │   ├── program-type.ts             # OFF_PROGRAM_TYPES, resolveProgramType
│   │   ├── search.ts                   # matchesSearch, buildSearchHaystack
│   │   ├── problematic.ts              # Validasi problem-code / item bermasalah
│   │   └── holidays.ts                 # Kalender hari libur nasional (deadline calc)
│   └── claim-workflow/
│       ├── index.ts                    # Re-export barrel
│       ├── access.ts                   # requireClaimSession, canActorReadClaimWorkflow
│       ├── calculations.ts             # Hitung DPP/PPN/PPh/nilaiKlaim
│       ├── audit.ts                    # writeClaimAudit
│       ├── pdf.ts                      # buildClaimLetterPdf (surat klaim)
│       ├── pdf-summary.ts              # buildClaimSummaryPdf
│       ├── pdf-receipt.ts              # buildClaimReceiptPdf
│       ├── reports.ts                  # Query laporan outstanding/paid
│       ├── submissions.ts              # Helper Multi No Claim (Phase R7a+)
│       ├── document-paths.ts           # Path builder dokumen klaim per submission
│       ├── no-claim-rules.ts           # Validasi aturan No Claim
│       ├── off-finance-gate.ts         # Gate: OPC harus lunas sebelum klaim tutup
│       ├── constants.ts                # Status list, label, dll
│       └── types.ts                    # ClaimWorkflowRow, ClaimSubmissionRow, dll
├── db/
│   └── schema.ts                       # Satu file Drizzle schema (semua tabel)
├── python_backend/
│   ├── main.py                         # FastAPI headless JSON API — validator, payments, SPPD, finance (auth via cookie Better Auth; UI/auth HTML dihapus #7)
│   ├── auth.py                         # Rate limiter login + security headers Python backend
│   ├── payments.py                     # Template row builder untuk Excel
│   ├── validator_engine.py             # Engine validasi data penjualan vs diskon
│   ├── principle_matcher.py            # Fuzzy matcher nama principal
│   └── prompts/                        # prompt_summary_program.md + summary_program.schema.json + summary_program_referensi.md (ekstraksi surat program → JSON; dipanggil summary_program.py)
├── scripts/
│   └── uji-pg.mjs                      # Semua uji yang butuh Postgres (npm run test:pg, CI uji-database); uji dilewati = gagal
├── config/                             # Konfigurasi static (principles, dll)
├── public/                             # Static assets, icons, SW
├── .env.example                        # Template env lengkap
├── .env.local                          # Env lokal aktif (tidak di-commit)
├── drizzle.config.ts                   # Drizzle kit config (schema + output migrations)
├── next.config.ts                      # Next.js config
├── docker-compose.yml                  # Deploy: frontend + backend; auth secret wajib diinjeksi tanpa fallback
├── .dockerignore                       # Keluarkan env/compose/runtime data dari build context
├── Dockerfile.frontend
├── Dockerfile.backend
└── proxy.ts                            # Pasang x-current-path untuk gerbang halaman (matcher: semua kecuali /api, /api/..., aset)
```

---

## Module Map (The Chapters)

### Repository Guardian Automation

| File | Fungsi Utama | Peran |
|---|---|---|
| `.github/workflows/pr-guardian.yml` | event PR, permission read-only, trusted-base checkout, job summary | Gate PR tanpa `pull_request_target`, secret, comment write, atau interpolasi metadata PR ke shell |
| `scripts/guardian/pr-guardian.mjs` | `changedFilesFromGit`, `classifyChanges`, `selectChecks`, `evaluateGuardian`, `renderGuardianReport` | Klasifikasi risiko dan eksekusi check deterministik; finance/payment/database/migration/seed tidak dapat turun di bawah CRITICAL, sedangkan auth/RBAC/Guardian/SYSTEM_MAP tidak dapat turun di bawah HIGH |
| `.github/workflows/system-map-issues.yml` | push path filter, manual dispatch, serialized issue mutation | Memisahkan permission `issues:write` dari PR Guardian dan mencegah run sync normal berlomba |
| `scripts/guardian/system-map-issues.mjs` | `extractRisks`, `planIssueSync`, `stabilizeCreatePlan`, `fetchManagedIssues`, `applyIssuePlan` | Sinkronisasi issue berbasis stable ID + label otoritatif, timeout API, spam guard, dan lifecycle tanpa auto-close |
| `tests/guardian/*.test.mjs` | simulasi classifier/report/sync | Self-check pure Node tanpa GitHub API atau DB production |

### Alur kerja agen (Claude Code, laptop dan cloud)

| File | Fungsi Utama | Peran |
|---|---|---|
| `CLAUDE.md` (mengimpor `AGENTS.md`) | aturan kerja, cabang dan rilis, area butuh persetujuan pemilik | Dimuat setiap sesi Claude Code |
| `.claude/skills/verify/SKILL.md` | `/verify` | Langkah uji per jenis perubahan, sama dengan gerbang CI ditambah uji layar |
| `playwright.cloud.config.ts` | proyek `chromium` + `webServer` | Uji layar di Linux/cloud; `playwright.config.ts` tetap untuk Edge di laptop |

### Auth & Session

| File | Fungsi Utama | Peran |
|---|---|---|
| `lib/auth.ts` | `auth` (betterAuth instance) | Konfigurasi server auth: email/password, admin plugin, adapter PostgreSQL, email reset/verify. S7-1: `disabledPaths` menutup 15 endpoint `/api/auth/admin/*` plugin dari browser (404; `auth.api.*` server-side tetap jalan); `revokeSessionsOnPasswordReset` (reset lupa sandi mencabut sesi lama) |
| `lib/auth-client.ts` | `authClient` | Client-side Better Auth hooks untuk browser |
| `lib/rbac.ts` | `canAccess`, `canAccessPath`, `permissionMapForUser`, `normalizeRole`, `canAccessPathWithKeys` (`anyOf`), `SESI_ACCURATE_KEYS`, `actionLabels`, `permissionModuleLabels`, `permissionKeyLabel`, `auditActionLabels` | RBAC legacy: preset per role (fallback user tanpa grup); `pagePermissions` boleh memuat `anyOf` (kunci alternatif, dipakai `/sesi-accurate`). S7-1: SATU sumber label izin (20 modul registry + 18 aksi OPC granular) & label aksi audit untuk layar S7a |
| `lib/accurate-oauth.ts` | `urlAuthorize`, `returnToAman`, `halamanMendarat`, `kabarAccurate`, `GALAT_ACCURATE` | Bagian murni OAuth Accurate (server+klien): scope tetap, daftar putih returnTo, kode galat → kalimat |
| `components/accurate/SesiAccurate.tsx` | `SesiAccurate` | Kartu Sesi Accurate bersama `/sesi-accurate` dan Konsol: status, Masuk, daftar/buka database, Keluar, kabar callback |
| `lib/rbac/registry.ts` | `PERMISSION_REGISTRY`, `allPermissionKeys`, `isValidPermissionKey`, `KUNCI_PENSIUN` | **Sumber tunggal** 111 permission key (`module.action`); `KUNCI_PENSIUN` (S7-1b) dibuang PATCH grup tanpa 400 + dihapus RBAC_S7_1B_PENSIUN.sql. Zero import — pure data. Test-guard scan semua route.ts saat CI |
| `lib/rbac/resolve.ts` | `getUserPermissions`, `getPrimaryGroup`, `requirePermission`, `requirePermissionH`, `resolveRequestPermissions`, `resolveRequestPermissionsH` | Resolver: grup (otoritatif) / legacy role bila tanpa grup. Guard endpoint default-deny. `getPrimaryGroup` (BL-63) = grup berbintang atau satu-satunya grup; dipakai layout + Beranda untuk profil (S7-3) |
| `lib/rbac/otorisasi.ts` | `transaksiOtorisasi`, `adminAktif`, `evaluasiPenjaga`, `mulaiUtama`/`selesaiUtama`, `pasangBintang`, `roleTurunan`, `GROUP_NAME_TO_ROLE` | S7-1: SATU penjaga BL-61 (admin = aktif + `users.manage` efektif; 409 `ADMIN_TERAKHIR`/`AKSES_SENDIRI`/`GRUP_TERAKHIR`) di dalam transaksi + `pg_advisory_xact_lock`; grup utama + penurunan `user.role` dari grup preset di transaksi yang sama. Kontrak `docs/handover/S7-KONTRAK-ADMIN-API.md` |
| `lib/rbac/riwayat.ts` | `jawabRiwayat` | Riwayat `permission_audit_log` per user/grup, keyset presisi mikrodetik |
| `lib/rbac/registry.test.ts` | self-check script | Validasi integritas registry + scan semua route.ts: gagal jika ada key tidak terdaftar. Jalankan: `node --experimental-strip-types lib/rbac/registry.test.ts` |
| `app/(dashboard)/layout.tsx` | `DashboardLayout`, `dynamic = "force-dynamic"` | Guard semua halaman dashboard: session check + RBAC path check; selalu render per request karena membaca header/session |
| `app/(dashboard)/admin/users/` | `Pengguna` (FCL Fiori) | **User (S7a)**: daftar (cari, saring grup/status) -> Object Page Grup (semua grup + bintang utama; tambah/keluarkan/bintang dengan peringatan role identitas), Keamanan (atur sandi bertopeng ketik dua kali, aktif/nonaktif), Riwayat berkursor; dialog buat user. Halaman: `users.view` ATAU `users.manage` (`users.view` = baca-saja, tulis = `users.manage` ditegakkan API); kalimat galat per `code` di `components/admin/admin-ui.ts`. `pagePermissions` `/admin/users` = `users.view` + `anyOf: [users.manage]` (layout dan gerbang klien SidebarLayout); `/admin/groups` = `users.manage` |
| `app/(dashboard)/admin/groups/` | `AksesGrup` (FCL Fiori) | **Akses Group (S7a)**: daftar grup -> Object Page (izin per modul 20 modul, label satu sumber `lib/rbac`; anggota; info; riwayat), footer Simpan -> dialog SELISIH izin (ditambah/dicabut, anggota terkena; mencabut `users.manage` = peringatan + tombol tegas, tanpa isian alasan karena server belum mencatatnya), hapus grup custom (ditolak bila preset/`GRUP_TERAKHIR`), grup baru. Bersama: `components/admin/{Bersama.tsx,admin-ui.ts}` |
| `app/api/auth/[...all]/route.ts` | Better Auth catch-all | Mount semua endpoint auth Better Auth |
| `app/api/admin/bootstrap/route.ts` | `POST` | One-time setup akun admin pertama via token |
| `app/api/admin/groups/route.ts` | `GET`, `POST` | List + buat Access Group; gate: `users.manage` |
| `app/api/admin/groups/[id]/route.ts` | `GET`, `PATCH`, `DELETE` | Detail + sync permission + hapus group (satu transaksi + penjaga BL-61; preset tak bisa diganti nama, `users.manage` preset Admin terkunci; hapus grup menghitung ulang grup utama/role tiap anggota); tulis `permission_audit_log`. PATCH menerima `ubahIzin {tambah, cabut}` yang diterapkan pada izin terkini; `permissions` penuh tetap diterima dari tab lama |
| `app/api/admin/groups/[id]/members/route.ts` | `POST`, `DELETE` | Assign/remove user dari group; penjaga BL-61 + grup utama/role satu transaksi; tulis `permission_audit_log` |
| `app/api/admin/groups/[id]/history/route.ts` | `GET` | Riwayat grup (`users.manage` \| `users.view`) |
| `app/api/admin/users/route.ts` | `POST` | BL-62 buat user: `auth.api.createUser` server-side (banned "sedang disiapkan") -> transaksi app (grup, bintang, role, buka ban, audit) -> kompensasi bila gagal |
| `app/api/admin/users/[id]/password/route.ts` | `POST` | Atur sandi (hasher Better Auth), cabut semua sesi, audit tanpa sandi |
| `app/api/admin/users/[id]/status/route.ts` | `POST` | Aktif/nonaktif (ban + cabut sesi; tidak menghapus) |
| `app/api/admin/users/[id]/primary-group/route.ts` | `PUT`, `DELETE` | BL-63 tandai/lepas bintang grup utama (dua langkah) -> `user.role` dari grup preset |
| `app/api/admin/users/[id]/history/route.ts` | `GET` | Riwayat user (`users.manage` \| `users.view`) |
| `app/api/admin/users/permissions/route.ts` | `GET` | Daftar user + semua grup + grup utama efektif (`users.manage` \| `users.view`) |

### OFF Program Control (OPC)

| File | Fungsi Utama | Peran |
|---|---|---|
| `lib/off-program-control/access.ts` | `resolveOffRole`, `getOffAccessibleTabs`, `canPerformOffAction` | Resolver role OPC domain-specific (7 role: admin/SPV/SM/claim/OM/finance/sales) |
| `lib/off-program-control/helpers.ts` | `requireOffSession`, `writeOffAudit`, `publicBatch`, `buildNoPengajuan` | Session resolver OPC, audit writer, serializer output batch |
| `lib/off-program-control/workflow.ts` | `canProcessFinancePayment`, `computeBatchProgress`, `hasMinimalFinalChecklist` | Guard transisi status workflow OPC |
| `lib/off-program-control/data.ts` | `getBatchWithItems`, `findOffNoSuratConflicts`, `isOffPeriodClosedForBatch` | Query compound batch+items, validasi duplikat No Surat, cek tutup periode |
| `lib/off-program-control/payments.ts` | `computeOffPaymentSummary`, `computeOffFinancePaymentSummary` | Kalkulasi total tunai/transfer, sisa bayar, status lunas |
| `lib/off-program-control/pdf.ts` | `buildPdf`, `generateOffBatchPdf`, `generateOffKwitansiPdf` | Cetak PDF pengajuan OPC (summary + kwitansi) via pdf-lib |
| `lib/off-program-control/reconciliation-pdf.ts` | `generateReconciliationPdf` | PDF rekonsiliasi periode per principal |
| `app/api/off-program-control/batches/route.ts` | `GET`, `POST` | Daftar + buat batch OPC (filter periode, search Elasticsearch/lokal) |
| `app/api/off-program-control/batches/[id]/route.ts` | `GET`, `PATCH` | Detail + revisi batch |
| `app/api/off-program-control/batches/[id]/submit/route.ts` | `POST` | Submit ke SM, generate PDF |
| `app/api/off-program-control/batches/[id]/sm-approve/route.ts` | `POST` | Persetujuan SM |
| `app/api/off-program-control/batches/[id]/claim-review/route.ts` | `POST` | Review & approve Claim |
| `app/api/off-program-control/batches/[id]/finance-payment/route.ts` | `POST` | Input pembayaran Finance + simpan bukti transfer dari bank |
| `lib/off-program-control/bukti-bank.ts` | `siapkanBuktiBank`, `simpanBuktiBank`, `bacaBuktiBank`, `denganBuktiBank` | Berkas bukti transfer dari bank per pembayaran (privat, bernama id pembayaran, tanpa kolom baru; disimpan selamanya); diuji `bukti-bank.test.ts` |
| `app/api/off-program-control/batches/[id]/refund/route.ts` | `GET`, `POST`, `PATCH` | Refund kelebihan bayar: catat dan verifikasi, satu transaksi di bawah kunci baris batch (jumlah tidak bisa melebihi selisih) |
| `app/api/off-program-control/periods/route.ts` | `GET`, `POST` | GET (audit desain 001 No 27): status penutupan `off_period_closure` per `?bulan=&tahun=[&principleCode=]` (sesi OPC + `off_program_control.view`; bulan/tahun tidak sah 400; baca-saja: status, penutup/pembuka + nama dari `user`, waktu) dipakai Ringkasan › Tutup periode (status nyata, Buka kunci untuk periode tertutup di server). POST close/unlock tidak berubah (izin `period_close`/`period_unlock`, total pengajuan = total klaim, audit per batch) |
| `app/(dashboard)/off-program-control/page.tsx` | `OffProgramControlPage` | Rute Fiori S4d: izin server (`resolveRequestPermissionsH`) + `FioriScope` → `OpcApp` |
| `app/(dashboard)/off-program-control/OpcApp.tsx` | `OpcApp` | Peran OPC sama dengan kode lama (sesi + `useLocalAuthRole` → `resolveOffRole`, SM hanya tab Sales Manager); navigasi `?tab=` lama; lonceng + pencarian membuka `?batch=` di kolom kedua untuk peran apa pun; `?mock=N` fixture dev; dialog "Tinggalkan perubahan?" + `useUnsavedGuard` |
| `app/(dashboard)/off-program-control/opc/Bersama.tsx` | `useDaftarBatch`, `useDetailBatch`, `KerjaPeran`, `Antrean`, `ambilOpc`, `tulisOpc` | Satu daftar 200 batch (polling 45 dtk + fokus tab, SLA `detectProblematicBatches`), detail batch (+ refund, audit per batch), worklist + saringan + FCL; header berisi KONTRAK untuk modul peran |
| `app/(dashboard)/off-program-control/opc/ObjectPageBatch.tsx` | `ObjectPageBatch` | Object Page batch: header + Flow 7 tahap + lewat SLA, Item, Validasi klaim, Pembayaran dan refund, Riwayat (log + enam sumbu status), Alur dokumen; slot `bagian`/`gantiItem`/`strip`/`aksi`/`pesanFooter`/`draf` |
| `app/(dashboard)/off-program-control/opc/peran/*.tsx` | `Spv`, `Sm`, `Klaim`, `Om`, `Keuangan`, `Ringkasan`, `Audit` | Satu modul per tab; header tiap modul mendaftar fitur lama yang dibawa (rentang baris kode lama) |
| `lib/opc-ui.ts` | `tahapBatch`, `infoTahap`, `alurBatch`, `PREDIKAT`, `TAMPILAN`, `tabTerlihat`, `saringBatch`, `izinAksi` | Murni: enam sumbu status → 7 tahap (Draf → SM → Klaim → OM → Bayar → Final → Selesai + Dikembalikan/Dibatalkan), predikat antrean salinan kode lama, label Indonesia, format WITA (uji: `lib/opc-ui.test.ts`) |

### Form Kontrol

| File | Fungsi Utama | Peran |
|---|---|---|
| `app/(dashboard)/form-kontrol/page.tsx` | `FormKontrolPage`, `loadScope`, `selectTab` | Memuat `/api/form-kontrol/my-scope` secara fail-closed; loading memakai skeleton, error punya retry, lalu tab dibuka sesuai role dan tersinkron ke query URL |
| `app/(dashboard)/form-kontrol/**` + `app/(dashboard)/sales/**` (Fiori S5) | `FormKontrol` (shell tab per peran), `TabAo` (Rute hari ini), `Kunjungan` + `FotoBukti` (wizard Check-in → Status → Order → Merchandising → Check-out, Kembali di tiap langkah; Order = halaman `visit/[custCode]/order`), `OrderSales`, `DashboardSpv`, tab tim; helper `shared.tsx` (`hariIniWita`, `ambilFk`/`tulisFk`, `useIzinFk`, `principalAwal`, `penjelasanTanpaJks`) dan `lapangan.ts` | Rute server tipis + FioriScope; tanggal "hari ini" dihitung WITA di klien dan dikirim ke server (BL-28 penetapan server belum); langkah wizard hanya maju sesudah persistence sukses; galat ≠ kosong; jawaban tidak pasti disebut |
| `lib/form-kontrol/{db,scope,constants}.ts` + `app/api/form-kontrol/*` (FK-MSM, 12 Okt 2026) | `getTodayRoute`, `getJksPrinciples`, `upsertJksRows`, `getJksList`, `getSpvDashboard`, `acknowledgeReport`, `resolveScope`, `kunciHari`/`hariBaku`, `kunciNama` | Impor JKS mode ganti (2 Nov 2026, `ganti=1`): baris aktif principal di berkas yang tak ada di berkas dinonaktifkan (tambahan salesman tetap); satu baris cacat = 400 tanpa menulis. Principal = JKS AKTIF cakupan (`my-scope.principles`; satu = langsung terpilih, tanpa JKS = penjelasan). Rute/laporan/saringan hari membandingkan KUNCI hari (huruf besar tanpa spasi/tanda: "SENIN"/"JUM'AT" terbaca) + pola minggu ter-trim; paritas minggu = `paritasMinggu` (keputusan owner 12 Okt: selang-seling dari acuan `ACUAN_MINGGU_GENAP` Senin 12 Okt 2026 = genap, BUKAN minggu ISO); unggah JKS menyimpan hari baku, hari tak dikenal (termasuk "1"/"-") ditolak per baris (`ditolak`). GET jks + frequency dibatasi cakupan server (SPV tim, salesman miliknya, admin semua; luar cakupan 403). Dashboard SPV dan Laporan Kunjungan: "Tidak dikunjungi" = tanpa check-in, "Belum ada hasil" = sudah check-in tanpa hasil (`tidakDikunjungi`, `belumAdaHasil` di constants.ts; owner 31 Des 2026; laporan yang sudah terkirim tidak menyimpan angka kedua). Dashboard SPV: nama SPV dari `resolveScope` (SPV tanpa `sales_profile` bisa; salesman/SM 403); nama SPV/SM dibandingkan upper(trim()), disimpan ter-trim (juga briefing, daftar SPV milik SM, Kontrol SM — satu baris per SPV); ack hanya tim sendiri. Briefing/Kontrol SM/sm-briefings: nama dari sesi (`namaSpvBoleh`/`namaSmBoleh` + `namaDalamCakupan`) — salesman hanya membaca briefing SPV-nya, SPV atas namanya, SM atas namanya + SPV bawahannya, admin semua; nama klien di luar cakupan = 403. Uji: `lib/form-kontrol/fk-msm{,-pg}.test.ts`, Playwright `tests/fiori-form-kontrol-msm.spec.ts` Impor JKS satu berkas = satu transaksi (kunci `jks_master:impor`): gagal di mana pun = tidak ada yang berubah. Semua rute membalas 500 lewat `galatRute` (nama rute + sebab di log, tanpa isi kiriman) |
| `app/api/form-kontrol/sales-profiles/route.ts` + `tabs/TabHierarki.tsx` (Hierarki Sales, owner 13 Okt 2026) | `namaAkunPeran` (scope.ts), `pilihNamaAkun`/`kunciNama` (constants.ts), `stripRoleSuffix` | Cakupan SPV/SM (`resolveScope`) = nama AKUN sesi tanpa akhiran "(SPV)"/"(SM)" dicocokkan `kunciNama` dengan `sales_profile.spv_name`/`sm_name`, jadi nama di Hierarki DIPILIH dari akun. `GET` (cakupan global saja, selain itu 403) -> `{ rows, spvOptions, smOptions }` = nama akun AKTIF (tidak banned; banned kedaluwarsa = aktif) ber-`user.role` spv/sm, akhiran dibuang, satu per nama, urut `localeCompare("id")`. `PUT { salesCode, spvName, smName }`: non-kosong WAJIB tepat satu akun aktif ber-role itu -> 400 `SPV_TIDAK_DIKENAL`/`SM_TIDAK_DIKENAL`, lebih dari satu (cakupan bocor) 409 `NAMA_GANDA`, bukan teks 400 `INPUT_TIDAK_VALID` (`{ ok:false, kode, error }`); kode sales tanpa profil 404 `PROFIL_TIDAK_ADA`; disimpan ejaan AKUN; kosong/null = melepas; 200 `{ success, spvName, smName }`. Draf baris dibandingkan `kunciNama` (ejaan lama "adnan" = akun "ADNAN" bukan perubahan). Layar: `<select>` "— kosong —" + akun; nilai tersimpan yang tak cocok = opsi "(tidak cocok dengan akun)" + peringatan baris "tidak melihat timnya" (kasus SYAMSUL vs akun SPV_SYAMSUL); galat berkode tampil di dialog (`pesanServer` meneruskan `error` bila ada `kode`). Uji: `fk-msm{,-pg}.test.ts` (Hierarki), `tests/fiori-lapangan-tim.spec.ts` |
| `lib/form-kontrol/luar-rute.ts` + `app/api/form-kontrol/luar-rute/**` + `app/(dashboard)/form-kontrol/tabs/LuarRute.tsx` (FK-MSM2, 12 Okt 2026; DRAFT zona §3 skema) | `tambahLuarRute`, `daftarLuarRute`, `konfirmasiLuarRute`, `periksaKeputusan`, `kodeJksUntuk` (constants), `TambahLuarRute`, `KonfirmasiLuarRute` | Kunjungan LUAR RUTE: Rute hari ini → "Tambah toko luar rute" (`PemilihPelanggan` O2 → `GET /api/customers/search`) → `POST /api/form-kontrol/luar-rute` `{salesCode, principle, date, customerNo}` (201 baru / 200 baris sama; HANYA salesman pemilik dari sesi `BUKAN_PEMILIK` 403; tanggal = hari ini WITA server `TANGGAL_BUKAN_HARI_INI` 400; pelanggan aktif cabang O1 `cakupanCabang` `PELANGGAN_TIDAK_DITEMUKAN` 404, galat tautan O1 diteruskan; principal = JKS aktif salesman, tanpa JKS = nama cabang Accurate (`my-scope.principalCabang`/`alasanCabang`) `PRINCIPAL_LUAR_CAKUPAN` 403; toko di rute JKS hari ini (kode pendek/lengkap, `cocokKodeRute`, hari + `paritasMinggu`) `SUDAH_DI_RUTE` 409; toko di JKS sendiri hari lain = `sudah_jks`) → `kunjungan_luar_rute` + audit `luar_rute/tambah`. `getTodayRoute`/`getVisitDetail`/`getSpvDashboard` memuat baris itu (`luarRute: true`; juga hari tanpa jadwal & salesman tanpa JKS; satu toko satu kartu: kode JKS persis sama = kartu JKS, kode berbeda tetapi cocok `cocokKodeRute` = kartu luar rute); check-in/status/merchandising = alur toko JKS (`ao_control_daily`, kunci cust_code LENGKAP). FK-MSM3 (13 Okt): `saveCheckin`/`upsertAoControl`/`saveMerchandising` (db.ts) menulis HANYA untuk toko di rute salesman pada tanggal itu — `galatBukanRute` di transaksi tulis yang sama: JKS aktif hari + pola minggu (kode persis, saringan getTodayRoute; tanpa kunci) atau baris luar rute belum batal `SELECT … FOR SHARE` (berserialisasi dengan batal FOR UPDATE: tulis dulu → batal 409 `SUDAH_DIKUNJUNGI`; batal dulu → tulis 409); toko yang SUDAH punya baris AO salesman itu pada tanggal itu tetap lolos (owner 13 Okt: status/merch lanjutan bila JKS dipindah hari; batal menolak toko ber-AO) → selain itu 409 `KUNJUNGAN_DIBATALKAN` (toko punya luar rute tanggal itu yang dibatalkan) / `BUKAN_RUTE_HARI_INI` (juga toko JKS hari lain / kode sembarang, dulu 200); kalimat menyebut nama toko (jks_master/luar rute), saran "tambahkan lewat Kunjungan luar rute" hanya bila route memberi `penulis` = salesman pemilik + tanggal hari ini WITA (SPV/admin, tanggal lain = kalimat lain); route `checkin`/`ao-control`/`merchandising` → `jawabGalat`; tanpa baris AO yatim. Check-in dan status = satu `INSERT … ON CONFLICT (idx_ao_unique)` (serentak tanpa 23505/500): check-in memperbarui kolom check-in saja, status kolom status/alasan + `is_visited` COALESCE (tidak ditimpa null). Layar: `ditolakBukanRute` (lapangan.ts, `GagalKirim.kode`) → Kunjungan diganti penjelasan (judul "Kunjungan luar rute ini sudah dibatalkan" / "Toko ini tidak ada di rute hari ini", isian tak tersimpan disebut, fokus ke penjelasan) + Rute hari ini `#luar-rute` (TambahLuarRute `id=luar-rute` digulir + tombol terfokus); Kirim status berhenti, menyebut toko yang belum dikirim, rute dimuat ulang; Toko Tidak Order dimuat ulang + strip tab "Alasan N toko tidak tersimpan" bernama toko, ketikan toko yang masih ada terbawa. Check-out (UPDATE saja) dan merchandising (tanpa indeks unik) tidak memakai ON CONFLICT. `GET /api/form-kontrol/visit` membawa `bukanRute: {kode, error} | null` dari penjaga yang sama (`cekRuteKunjungan` = `galatBukanRute` di luar transaksi) → Kunjungan langsung menampilkan penjelasan tanpa wizard/foto check-in ("Kunjungan tidak bisa dimulai dari layar ini"). Laporan harian → `GET /api/form-kontrol/luar-rute?salesCode=&date=` (cakupan `canAccessSales`; baris tanggal itu + `menunggu` tanggal lama yang sudah check-in; `jksSaya`/`jksLain`) → `POST /api/form-kontrol/luar-rute/konfirmasi` `{id, salesCode, keputusan: "jks", hari, mingguPattern: ganjil|genap|all}` atau `{keputusan: "tidak"}` (pemilik saja; `KEPUTUSAN_TIDAK_SAH` 400, `LUAR_RUTE_TIDAK_ADA` 404, `SUDAH_DIKONFIRMASI`/`SUDAH_DI_JKS` 409; toko SUDAH di JKS sendiri (unggahan kode pendek/lengkap, atau baris luar rute lain toko sama yang sudah dikonfirmasi — juga serentak: `onConflictDoUpdate setWhere is_active = false`) → baris ini jadi `sudah_jks` + audit `konfirmasi_sudah_jks` lalu 409 `SUDAH_DI_JKS`, untuk `jks` maupun `tidak`; `jks` wajib kunjungan nyata (check-in / hasil order-aktif-tidak order / merchandising; "tidak dikunjungi" bukan) 409 `BELUM_DIKUNJUNGI`; JKS salesman lain = `jksLain` peringatan, tetap ditulis) → transaksi + `FOR UPDATE`: baris `jks_master` salesman (kode pelanggan LENGKAP, hari baku, pola, channel JKS terbanyak/profil, frekuensi 4/2) + `jks_id` + `dikonfirmasi_*` + audit. "Nanti" = tidak memanggil (tetap `menunggu`, laporan tetap terkirim; dialog kirim menyebut jumlahnya). Pilihan minggu menandai "(minggu ini)" = `paritasMinggu(tanggal)`. Laporan harian: kartu "Luar rute dikunjungi" terpisah dari Total toko JKS (Order/Tidak order termasuk luar rute). Jejak: `getJksList.tambahanSalesman` (siapa/kapan/dari kunjungan) → Kontrol JKS kolom Asal "Ditambahkan salesman"; unggah JKS tidak menghapus baris tambahan, kecuali berkas memuat toko yang sama berkode JKS lain untuk salesman + principal sama DAN berhari (baris berkas tanpa hari tidak menggantikan) → baris tambahan DINONAKTIFKAN + `digantikan`. Batalkan (owner 13 Okt): kartu toko luar rute hari ini tanpa check-in/status → "Batalkan" (dialog) → `POST /api/form-kontrol/luar-rute/batal` `{id}` (pemilik dari SESI `BUKAN_MILIK` 403; `BUKAN_HARI_INI` 409 (WITA server); baris `ao_control_daily` apa pun (check-in, status, "tidak dikunjungi" dari Kirim status) atau merchandising toko itu hari itu `SUDAH_DIKUNJUNGI` 409; `SUDAH_DIBATALKAN`/`SUDAH_DIKONFIRMASI` 409; `LUAR_RUTE_TIDAK_ADA` 404) → `batalLuarRute` (FOR UPDATE; batal LUNAK `dibatalkan_pada/oleh` + audit `luar_rute/batal`, tanpa DELETE). Baris batal tidak dibaca rute/kunjungan/daftar konfirmasi/Dashboard SPV; konfirmasi 409 `SUDAH_DIBATALKAN`; tambah ulang toko sama = baris BARU (UNIQUE parsial). Jawaban tak pasti = dialog "belum pasti" + semua Batalkan dikunci sampai muat ulang; tombol hanya untuk luar rute tanpa check-in DAN tanpa baris AO apa pun (`adaStatus`), di baris bawah kartu. Konfirmasi di Laporan: 404/409/jawaban tak pasti → daftar dimuat ulang (baris jadi keadaan server); muat ulang gagal = strip "hasil sebelumnya" + Coba lagi; keputusan dikunci selama daftar tidak siap; kendali bernama toko, alasan nonaktif terlihat. Tambah luar rute tak pasti → rute dimuat ulang. Tanda prioritas belum dikirim (TabAo, FK-MSM3 R-7) = keinginan per toko dalam peta berkunci salesman|principal|tanggal (sessionStorage `fk-draf-prioritas`, hanya tanggal tampil; tanpa storage = di layar saja), bertahan melewati muat ulang rute, pindah principal, dan buka Kunjungan lalu kembali, diterapkan ke baris terbaru; saat rute termuat tanda untuk toko yang hilang dari rute / sudah punya hasil kunjungan GUGUR (`gugur`, tidak hidup lagi bila toko ditambah ulang) → strip "N tanda prioritas dibuang" bernama toko per sebab; strip ganti hari menyebut tanda belum dikirim yang tidak dibawa ke hari baru. Konfirmasi/Batalkan dikunci selama daftar/rute dimuat ulang (uji D7/B2). **Toko divisi lain (owner 29 Des 2026):** Sales mengetik kode lengkapnya → `GET /api/form-kontrol/luar-rute/toko?kode=` (`bacaTokoLain`) → `POST …/luar-rute` + `divisiLain: true` → langsung bisa dikunjungi; begitu hasil Order disimpan, `Kunjungan.tsx` (`./DaftarkanToko`) memanggil `POST …/luar-rute/daftar` → `daftarkanDiDivisi` menyalin pelanggannya ke divisi Sales di Accurate (sekali saja; toko khusus dan yang tidak aktif ditolak dengan penjelasan). Uji: `lib/form-kontrol/fk-msm2{,-pg}.test.ts` (FK-MSM3: halaman basi, kunci berserialisasi, serentak 15×, kesetaraan tulis ⇔ rute 15 tanggal, check-in ∥ status 30× + deterministik baris AO belum COMMIT, AO lolos, kalimat per penulis, GET visit `bukanRute`), Playwright `tests/fiori-form-kontrol-luar-rute.spec.ts` |
| `lib/form-kontrol/pencapaian.ts` + `app/api/form-kontrol/pencapaian/route.ts` + `app/(dashboard)/form-kontrol/{Pencapaian,BarisTarget}.tsx` (kartu siap screenshot di Laporan Kunjungan, owner 29 Des 2026) | `muatPencapaian`, `Pencapaian`, `TargetRingkas` | `GET ?salesCode=&date=` (`form_kontrol.view` + `canAccessSales`) memakai `muatSupervisorReview` untuk satu kode, jadi angkanya selalu sama dengan Supervisor Review (faktur Accurate, sebelum PPN), ditambah Value/AO/EC bulan berjalan dari `kinerjaSales`. `TabLaporan` memuatnya terpisah dari laporan: gagal dimuat tidak menahan pengisian laporan |
| `components/form-kontrol/camera-capture.tsx` | `CameraCapture` | Kamera/pratinjau foto dalam Dialog native; tetap terbuka dan dapat retry sampai callback upload+persistence resolve |
| `lib/form-kontrol/{noo,noo-aturan}.ts` + `app/api/form-kontrol/noo/**` + `tabs/{NooFormulir,TabNoo}.tsx` (NOO toko baru, owner 13 Okt 2026; zona §3 skema + DATA PRIBADI) | `buatNoo`, `daftarNoo`, `ambilNoo`, `hakNoo`/`bolehBacaNoo`/`lihatPembanding`, `putuskanNoo`, `tautkanNoo`, `kunjungiNoo`, `lihatKtp`, `bacaFotoToko`, `saranPelanggan`, `tolakOrderNoo`; murni `galatIsianNoo`/`periksaIsianNoo`, `normalHp`, `periksaNik`, `samarkanNik`, `isKodeNoo`; `olahFoto` (uploads.ts, `limitInputPixels` 40 MP); layar `useJagaPindah`, `useNooMenunggu` (shared.tsx) | **Alur 29 Des 2026 (0098, menggantikan uraian lama di bawah bila berbeda):** Sales mengisi data toko → `POST …/noo/periksa` (`lib/toko-baru/cek.ts` `cariTokoSama`: nama, alamat, titik, nomor HP; toko yang ada langsung bisa dikunjungi, pengajuan Sales lain diberitahukan) → data pemilik + KTP → SPV tim atau SM di atasnya `setujui` (KTP wajib dibuka dulu, dibuktikan audit `lihat_ktp`; Admin hanya bisa menolak, `bolehTolakSpv`) → Tax `setujui_tax` (`form_kontrol.noo_pajak`; KTP wajib dibuka, NIK dicari di Accurate) → Admin `daftarkan` (`lib/toko-baru/daftar.ts` `daftarkanNoo`: kode `C-` + tiga huruf + nomor yang belum pernah dipakai + akhiran divisi, MENULIS `customer/save.do` lewat `runGuardedWrite`, saklar `DAFTAR_PELANGGAN=mati`; kode yang ternyata dipakai toko lain di Accurate dilewati, dikenali dari NIK lewat `samaToko`; tolak dan hubungkan menelusuri kiriman yang belum pasti dulu, `tutupKiriman`) → `terdaftar` + jadwal kunjungan pengaju + kabar di Beranda Sales. Beban: nama semua toko disimpan di memori proses dan dibaca ulang bila ada pelanggan baru. Toko yang BELUM ada di Accurate. Rute hari ini → "Toko baru (belum ada di Accurate)" (`TambahNoo`, 390 px: nama toko, pemilik, alamat, HP, foto toko, GPS WAJIB `ambilLokasi` — izin ditolak dijelaskan, KTP = NIK 16 angka + nama + foto) → `POST /api/form-kontrol/noo` multipart `{id UUID klien, salesCode, principle, …, fotoToko, fotoKtp, pemilikSama?, alasanDuplikat?}` (`form_kontrol.submit`; salesman pemilik dari SESI `BUKAN_PEMILIK` 403; hari ini WITA server; cabang O1 `cakupanCabang`; principal JKS/cabang `PRINCIPAL_LUAR_CAKUPAN`; Content-Length > 2×5 MB + 512 KB = 413 `FOTO_TERLALU_BESAR` sebelum body dibaca; tanpa Content-Length (chunked/proxy) body dibaca bertahap dan diputus 413 di batas yang sama; foto > 40 MP `FOTO_TIDAK_SAH`; isian 400 `ISIAN_*`/`NIK_TIDAK_SAH`/`HP_TIDAK_SAH`/`GPS_WAJIB`/`FOTO_*` tanpa nilai pribadi; layar: galat per isian sesudah disentuh + "Ke isian yang belum benar"; id sama + isian sama = baris lama 200, isian berbeda 409 `ID_BEDA_ISI` {kodeNoo}, akun lain `ID_TERPAKAI`) → NIK/HP sama dengan NOO belum ditolak = 409 `NOO_DUPLIKAT` + `pembanding` (kode/toko/status HANYA NOO milik salesman itu; milik orang lain hanya `lain` [{cocok}] — bukan oracle NIK/HP→toko; tanpa NIK) kecuali `pemilikSama=ya` + alasan ≥ 10 (`duplikat_dengan`); foto `olahFoto` (rotate, `.flatten` putih, ≤ 1600 px; cap toko; pita KTP "KHUSUS PENDAFTARAN PELANGGAN · kode") ditulis BERURUTAN ke `data/private/noo/<uuid>.jpg` (NOO_DIR, di luar data/uploads → tidak tersaji route foto lama `app/api/uploads/form-kontrol/[file]` (#176), tidak disapu cron 90 hari); foto KTP + toko DISIMPAN SELAMANYA (owner 14 Okt 2026: tanpa penghapusan/retensi otomatis, juga sesudah terdaftar/ditolak); transaksi + `pg_advisory_xact_lock` → `noo_toko` + kunjungan `kunjungan_luar_rute` hari ini (cust_code = kode NOO `NOO-XXXXXXXX`, customer_id NULL) + audit `noo/buat` (tanpa NIK/HP); pengajuan GAGAL (termasuk tulis foto kedua gagal) = berkas yang sudah tertulis di-unlink — satu-satunya penghapusan berkas NOO. Formulir terisi: klik tab/menu DAN tombol Kembali peramban (entri riwayat penjaga + `popstate`) ditanya "Buang isian?" (`useJagaPindah`); galat isian diumumkan `aria-live`. Kunjungan NOO = alur luar rute biasa (check-in/status/merchandising/Batalkan/Dashboard SPV "Toko baru (NOO)"); kunjungan NOO (customer_id NULL + bentuk kode NOO) dikecualikan dari daftar/konfirmasi JKS luar rute (409 `NOO_BELUM_TERDAFTAR`, tanpa membaca noo_toko); ORDER/aktif untuk kode NOO = 409 `NOO_BELUM_TERDAFTAR` (`tolakOrderNoo` di ao-control POST; Kunjungan hanya TIDAK ORDER); NOO tidak masuk daftar toko Order Sales (`simpanRute`). Tab "Toko Baru (NOO)" (`TabNoo`): `GET /api/form-kontrol/noo?status=&salesCode=` + `GET …/noo/[id]?cari=` (`form_kontrol.view`; salesman miliknya, SPV/SM tim `resolveScope`, peran global hanya dengan `manage`/`noo_setujui`/`noo_ktp`/`noo_tautkan` — Manager preset melihat tanpa KTP/aksi; luar cakupan 404 `NOO_TIDAK_ADA`; NIK hanya `nikTersamar`, daftar tanpa HP/pemilik; `boleh` per baris; daftar: status aktif menunggu/disetujui SELALU lengkap, selesai terdaftar/ditolak 300 terbaru + `selesaiTerpotong`/`batasSelesai`; `duplikat` boolean, `duplikatDengan` + pembanding rincian hanya untuk non-salesman/salesman pemilik pembanding; galat muat ulang rincian/cari = strip galat + aksi dikunci, bukan kosong; lencana NOO menunggu di tab (dimuat ulang lewat event `fk:noo-berubah` sesudah aksi; tab berlencana digulir ke layar ponsel) + strip Dashboard SPV `useNooMenunggu`) · `GET …/[id]/foto-toko` (`private, no-store`) · `POST …/[id]/ktp` "Lihat KTP" (`hakNoo().ktp`: `form_kontrol.noo_ktp` grup Admin, SPV/SM pemegang `noo_setujui` untuk timnya (SM = pengganti, owner 13 Okt malam), pengaju selama menunggu; Admin Sales & Manager 403 `KTP_TIDAK_BOLEH`; audit `noo/lihat_ktp` {kode} SEBELUM NIK + foto data URL `no-store`; dialog selalu terpasang, isi KTP dibuang saat ditutup, fokus kembali ke tombol) · `POST …/[id]` `{aksi}`: `setujui`/`tolak` (`form_kontrol.noo_setujui` + cakupan non-salesman: SPV tim, SM atas SPV bawahannya, grup Admin; bukan pengaju `BUKAN_PEMUTUS`; FOR UPDATE + UPDATE bersyarat `status='menunggu_spv'` (dua lapis) `SUDAH_DIPUTUSKAN`; tolak alasan ≥ 5 `ALASAN_WAJIB`; duplikat WAJIB `konfirmasiPemilikSama` `KONFIRMASI_DUPLIKAT_WAJIB` + CHECK DB), `tautkan` (`form_kontrol.noo_tautkan` HANYA grup Admin, owner 13 Okt malam — `manage` Manager/Admin Sales tidak cukup; dari `disetujui` `BELUM_DISETUJUI`; FOR UPDATE + UPDATE bersyarat `status='disetujui'`; pelanggan ada/aktif/cabang sama `PELANGGAN_*`/`CABANG_BERBEDA`; sekali `PELANGGAN_SUDAH_TERTAUT` + UNIQUE; saran = pelanggan cabang sama yang masuk/berubah di sync sejak NOO diajukan, diurut kemiripan kata nama+alamat, atau `cari`), `kunjungi` (pengaju, menunggu/disetujui, hari ini; terdaftar `SUDAH_TERDAFTAR` → luar rute berkode pelanggan). Status menunggu_spv → menunggu_tax → disetujui → terdaftar; ditolak dari tiap tahap (final); audit `noo/setujui|tolak|tautkan` tanpa NIK/isi alasan. Izin baru (registry): `form_kontrol.noo_setujui` (preset SPV/SM), `form_kontrol.noo_ktp` + `form_kontrol.noo_tautkan` (KAPABILITAS; grup Admin) → `docs/handover/RBAC_PRESET_NOO.sql` (7 izin untuk SPV, SM, Admin, dan Tax; 4 audit grup). Retensi KTP: SIMPAN SELAMANYA (owner 14 Okt 2026); tidak ada kode yang menghapus KTP sesudah penautan. Uji: `lib/form-kontrol/noo{,-pg}.test.ts`, `lib/toko-baru/{aturan,accurate}.test.ts`, Playwright `tests/fiori-form-kontrol-noo.spec.ts` |
| `lib/supervisor-review/{kontrak,ringkas-faktur,ringkasan,db}.ts` + `app/api/supervisor-review/{route,koordinat/route}.ts` + `scripts/backfill-ringkas-faktur.mjs` (Supervisor Review SR-1 server, owner 16 Okt 2026; spec `docs/superpowers/specs/2026-10-16-supervisor-review-design.md`; zona §3 skema + sinkron) | `ringkasFaktur` (murni, tanpa impor), `hitungRingkasan`/`waUrl`/`haversineM`/`periksaKoordinat` (murni), `muatSupervisorReview`/`ringkasanKoordinat`/`simpanKoordinat`, `backfill` | Ringkasan harian per salesman untuk SPV/SM/Admin/Manager. Sinkron faktur (`lib/sync.ts` `SYNC_MODULES.sales_invoice.upsertPage` = webhook, webhook-backfill, invoice-outbox/send, cron list.do) mengisi `sales_invoice.salesman_id/qty_total/jumlah_item/dpp` lewat `ringkasFaktur` (masterSalesmanId; Σ quantityDefault, cadangan quantity×unitRatio; jumlah baris; Σ dppAmount); list.do tanpa detailItem = null -> `coalesce` mempertahankan (salesman: jawaban BER-rincian menang utuh). Backfill 60 hari per hari (id dulu, raw_data per 50 PK, hanya `qty_total IS NULL`, `--cek` menghitung, synced_at tetap; di container `node --experimental-strip-types`). `GET /api/supervisor-review?tanggal=&cabang=&principle=` (`supervisor_review.view`; DI LUAR /api/form-kontrol yang di-cache 5 mnt; `private, no-store`; tanggal bawaan `witaToday()`, salah = 400 `TANGGAL_TIDAK_SAH`): cakupan `resolveScope` (SPV tim, SM bawahan — tidak 403, Admin/Manager/admin_sales global; non-global kosong = `pesan HIERARKI_BELUM_TERTAUT`) -> sales_profile + cabang karyawan Accurate (branch) -> faktur INV `trans_date` dd/MM/yyyy -> orang `muatPetaOrang`/`orangDariSalesmanId` (gabungan bulan itu); `qty_total` NULL = `fakturBelumTerbaca` per cabang (cabang pelanggan); tanpa kode = baris "Tanpa salesman terpetakan" (global saja) -> JKS aktif (jadwal = filter `getTodayRoute`: kunci hari + pola minggu ∈ {all, paritasMinggu}) + `ao_control_daily` (checkin/checkout = UTC tanpa zona, dibaca Drizzle sebagai UTC -> ISO +08:00) + luar rute belum batal + noo_toko + toko_koordinat -> `hitungRingkasan` (EC = ORDER/aktif ∪ toko berfaktur, satu toko sekali; Call Non Rute = check-in di luar rencana + faktur tanpa check-in; toko faktur -> kode JKS `kodeJksUntuk`; TOTAL cabang dari jumlah; WhatsApp `wa.me/628…` + ≤ 15 toko terjadwal belum dikunjungi). Filter principle = `sales_profile.principle` (faktur tanpa salesman/belum terbaca disembunyikan). `GET/POST /api/supervisor-review/koordinat` (`form_kontrol.manage`): xlsx (kode toko, latitude, longitude; content-length/berkas > 5 MB = 413 sebelum body dibaca, > 20.000 baris = 400 `BARIS_TERLALU_BANYAK`) -> `periksaKoordinat` (kode JKS, angka/koma desimal, wilayah Indonesia, ganda) ditolak per baris Excel (`__rowNum__`), baris sah di-upsert; GET = toko JKS aktif / berkoordinat / ≤ 200 contoh tanpa koordinat. No HP: `/api/form-kontrol/sales-profiles` GET rows + `noHp`; PUT `noHp` opsional (`normalHp`; tidak sah 400 `NO_HP_TIDAK_SAH`; kiriman noHp saja tidak mengubah hierarki). Izin `supervisor_review.view` (menu Operasional Sales › Supervisor Review) -> `docs/handover/RBAC_PRESET_SUPERVISOR_REVIEW.sql` (SPV, SM, Manager, Admin). Uji: `lib/supervisor-review/{ringkas-faktur,ringkasan,supervisor-review-pg}.test.ts` |
| `lib/form-kontrol/{jks-webll,item-super,item-super-db}.ts` + `lib/supervisor-review/{kontrol,kontrol-db}.ts` + `app/api/form-kontrol/item-super/{route,saran/route}.ts` + `app/api/supervisor-review/kontrol/route.ts` + `tabs/{TabJks,TabItemSuper,TabHierarki,TabAo}.tsx` + `visit/[custCode]/Kunjungan.tsx` + `supervisor-review/Kontrol.tsx` (JKS Web-LL + dua tipe sales + Item Super, owner 13 Nov 2026; zona §3 skema `db/migrations/0041_jks_item_super.sql`) | `mingguSiklus`/`polaBerlaku`/`terjadwalPada`/`hariCocok`/`frekuensiBawaan`/`lokasiPerkiraan` (constants.ts, murni), `bacaJksWebLl`/`polaDariMinggu`/`tebakPeta`/`nilaiUntukPeta`, `bacaItemSuper`/`pilihSaran`/`periksaTawaran`/`tebakPetaItemSuper`, `gantiItemSuper`/`muatSaranKunjungan`/`riwayatBeliToko`/`tawaranBulan`, `isiKoordinatLapangan`, `hitungKontrol`/`muatKontrol` | **Siklus 4 minggu**: pola minggu JKS + `m1..m4` = minggu ke-((nomor minggu ISO 2026 − 1) mod 4)+1, berjalan terus dari acuan 12 Okt 2026 (= m2; 13 Nov 2026 = m2, 16 Nov = m3), selaras paritas (m1/m3 ganjil, m2/m4 genap); SATU saringan `polaBerlaku` di SQL (`db.ts polaMinggu`) dan TS (`terjadwalPada`: luar-rute, Supervisor Review). **F8**: `hari_kunjungan` "Senin, Kamis" (SQL `kunci = ANY(string_to_array(...))`); `hariBaku` membakukan beberapa hari, konfirmasi luar rute tetap satu hari. **Impor JKS Web-LL** (`POST /api/form-kontrol/jks`, sheet "JKS semua sales" dikenali otomatis): Admin memetakan SALESMAN berkas -> profil sales dan PRINCIPAL berkas -> principal JKS (tebakan `tebakPeta`, "Isi semua" untuk berkas MIX) -> `bacaJksWebLl` (M1..M4 -> pola, F1/F2/F4/F8 -> frekuensi 1/2/4/8, F8 dua baris -> satu baris, keterangan urutan/kategori/kelas A/target/status pindah/lokasi) -> SELALU mode ganti per principal (owner: "Diganti per principal"); galat apa pun / kode sales tak ada di Hierarki = 400 tanpa tulis; titik GPS lapangan -> `toko_koordinat` ON CONFLICT DO NOTHING (unggahan Admin tidak ditimpa) + audit `jks/impor_webll`. Rute hari ini: urutan JKS di dalam kelompok status, target, lencana `LencanaJks` (Kelas A, potensi, baru, lokasi perkiraan; status pindah sales TIDAK ditampilkan per toko sejak 14 Nov 2026 — hanya ringkasan SPV di Kontrol bulan ini). **Dua tipe sales** (`sales_profile.sumber_order`, tab Hierarki "Tipe input order", PUT `sumberOrder` tanpa menyentuh hierarki): `principal` -> langkah Status meminta nomor order di sistem principal (`ao-control` `nomorOrderPrincipal` -> `ao_control_daily.invoice_number`; status selain ORDER mengosongkan); `accapi` -> tautan Order Sales. **Item Super** (owner 22 Des 2026: dihitung sendiri, unggahan dihapus): barang yang membentuk 80% omzet 6 bulan penuh terakhir per principal x channel (GT | MT | OFFICE) + daftar per salesman; sumber faktur Accurate -> `omzet_barang_hari` (0055), jadwal malam 01.00-04.59 WITA `mulaiJadwalItemSuper`, daftar diganti tanggal 1-5 -> `GET /api/form-kontrol/item-super/saran` (channel toko JKS, daftar MT khusus sales bila ada; riwayat beli toko 90 hari dari History Penjualan SQLite `invoice_map.kode_cust` + `sales_history_item.kode_objek`; WAJIB = belum dibeli, maks 10, urut peringkat) -> langkah Merchandising: ditawarkan? -> dipesan? -> alasan `ALASAN_ITEM_SUPER` (Lainnya + catatan) -> `POST merchandising` `itemSuper[]` diperiksa ulang server (`periksaTawaran`, 400 `ITEM_SUPER_BELUM_LENGKAP`) dan ditulis di transaksi merchandising (`tawaran_item_super`). **Supervisor Review › Kontrol bulan ini** (`GET /api/supervisor-review/kontrol`, `supervisor_review.view`, cakupan + saringan sama): per salesman tanggal 1 s.d. tanggal tampilan — ORDER Form Kontrol vs faktur toko JKS (faktur salesman itu / tanpa salesman terpetakan; batas `BATAS_FAKTUR_HARI` accapi 1, principal 3 hari; lewat batas dirinci), toko pindahan / outlet potensi / kelas A sudah order, Σ target toko vs Σ total faktur (termasuk PPN), item super ditawarkan/dipesan + 3 alasan teratas, lokasi perkiraan. Uji: `lib/form-kontrol/jks-item-super.test.ts`, `lib/supervisor-review/kontrol.test.ts` |
| `lib/form-kontrol/{omzet-barang,saran-stok,stok-db,retur-db,pengganti,pengganti-db,beranda-sales,pola-beli,peluang,peluang-db}.ts` + `lib/{kalender-kerja,kpi-sales,kpi-sales-db}.ts` + `lib/super-ai/jelaskan.ts` + `app/api/form-kontrol/{stok,retur,tindak-lanjut,pengganti,beranda,kinerja,kalender,peluang,super-ai}/route.ts` + `app/(dashboard)/BerandaSales.tsx` + `form-kontrol/{SuperAi.tsx,tabs/{TabTindakLanjut,PenggantiSementara,TabKinerja,TabPeluang}.tsx}` + `visit/[custCode]/{StokSaran,ReturKunjungan,CekOutlet}.tsx` (Sales lapangan, owner 22 Des 2026; 0055-0057 zona §3 skema; tidak menulis Accurate) | `bacaBarangStok`/`simpanStokKunjungan`, `pilihanSaran`, `saranAlasan`/`susunAlasan`, `ajukanRetur`/`putuskanRetur`, `tugaskanPengganti`/`penggantiAktif`, `muatBeranda`, `kinerjaSales`/`rincianSales`, `segarkanPeluang`/`ubahPeluang`, `jelaskan` | **Stok sebelum hasil**: stok karton + satuan kecil -> kebutuhan harian 90 hari -> saran minimum/ideal/promo sampai kunjungan berikutnya; bisa dilewati beralasan. **Kondisi toko, cek outlet NKA, retur**: beberapa barang sekali isi; `ajukanRetur` melengkapi retur dan faktur toko itu dari Accurate (baca, paling lama ±30 detik, `lib/retur/sisa-db`), menghitung sisa yang boleh diretur (`lib/retur/sisa`), lalu langsung memutuskan disetujui, sebagian, atau ditolak tanpa Admin (owner 28 Des 2026); riwayat yang belum selesai dibaca = 409 `RIWAYAT_BELUM_LENGKAP`, diajukan ulang; belum membuat SRB. **Stok janggal** (> 20% di atas pembelian terbanyak sebulan): Sales ditanya dulu, lalu diperiksa SPV di Tindak Lanjut (`POST /api/form-kontrol/tindak-lanjut` -> `lib/form-kontrol/stok-cek-db`). **Alasan tagihan** hanya bisa dipilih saat order memang tertahan batas Accurate (`lib/form-kontrol/kredit-toko`, 409 `MASIH_BISA_ORDER`). **Pengganti**: SPV menugaskan <= 30 hari; `resolveScope.menggantikan` membuka rute itu saja selama masanya, kunjungan mencatat `petugas_id/nama`, nota tidak pindah (409 `NOTA_BELUM_DIALIHKAN`), pengganti tidak memutus hasilnya sendiri. **Beranda Sales**: rute hari ini + hari kerja berikutnya, nota, target; hanya cache. **Kinerja**: Value (DPP faktur), AO (toko berbeda), EC (toko x tanggal) terhadap laju Senin-Sabtu dikurangi libur + `kalender_kerja`; target resmi `sales_targets` belum ada = Value memakai jumlah `jks_master.target_toko` aktif (owner 22 Des), AO/EC kosong = belum dinilai; tidak dipakai insentif; usulan frekuensi diputus SPV, JKS tetap diubah Admin. **Peluang**: grup toko = kode dasar sama DAN nama sama; dihitung sekali per bulan sesudah jadwal Item Super; "berhasil" hanya dari faktur. **SuPer AI**: hanya menjelaskan fakta server yang disamarkan (tanpa nama, kode, rupiah) lewat Ariaseta DeepSeek (`ARIASETA_API_KEY`); jawaban dengan angka di luar fakta dibuang -> penjelasan aturan. Uji: `lib/kpi-sales*.test.ts`, `lib/form-kontrol/{saran-stok,stok-pg,peluang}.test.ts`, `tests/fiori-{form-kontrol-stok,sales-lapangan}.spec.ts` |
| `lib/form-kontrol/{constants,jks-webll}.ts` + `lib/form-kontrol/db.ts` `polaMinggu` + `app/(dashboard)/form-kontrol/shared.tsx` `LABEL_MINGGU` (pola tiga minggu F3, owner 14 Nov 2026) | `MINGGU_TIGA`, `polaBerlaku`, `polaDariMinggu`, `frekuensiBawaan` | Toko F3 Web-LL (akun MT; M1+M2+M3 dsb.) tersimpan `minggu_pattern` = `m123`/`m124`/`m134`/`m234` (kolom teks, tanpa migrasi). `polaBerlaku(tgl)` = all + paritas + minggu siklus + pola tiga minggu yang memuat minggu siklus itu; SQL rute (`polaMinggu`, `IN` daftar itu) dan saringan TS (`terjadwalPada`: luar rute, Supervisor Review) memakai daftar yang sama. Frekuensi F3 diterima parser impor (F1/F2/F3/F4/F8); frekuensi bawaan pola tiga minggu = 3 × hari. Uji: `lib/form-kontrol/jks-item-super.test.ts` |
| `app/api/form-kontrol/jks/hapus/route.ts` + `lib/form-kontrol/db.ts` (`ringkasanJksAktif`, `hapusJks`) + `tabs/TabJks.tsx` (Hapus JKS, owner 14 Nov 2026) | `ringkasanJksAktif`, `hapusJks`, `KATA_HAPUS_JKS` | Kontrol JKS → "Hapus JKS…" (izin `form_kontrol.manage`, sama dengan Impor): dialog memuat `GET /api/form-kontrol/jks/hapus` (baris aktif + tambahan salesman per principal), pilih satu principal atau semua, opsi pertahankan baris tambahan salesman (bawaan ya; baris ini tidak ada di berkas JKS), wajib ketik HAPUS (diperiksa layar dan server). `POST` = satu UPDATE `jks_master.is_active = false` (BUKAN DELETE, pola sama dengan impor mode ganti): toko hilang dari Rute hari ini sampai unggah ulang; `ao_control_daily`, luar rute, koordinat tidak disentuh; jejak `kontrol_audit_log` (entity jks, action hapus). Uji: `tests/fiori-lapangan-tim.spec.ts` |
| `lib/form-kontrol/{peta,gps}.ts` + `tabs/TabAo.tsx` + `visit/[custCode]/{Kunjungan,FotoBukti}.tsx` + `app/api/form-kontrol/{checkin,checkout}/route.ts` + `lib/supervisor-review/{ringkasan,kontrol,kontrol-db}.ts` + `app/(dashboard)/supervisor-review/{Rincian,Kontrol}.tsx` (jadwal harian + GPS kunjungan, owner 14 Nov 2026; 0042 zona §3 skema) | `urlPeta`, `alamatRingkas`, `teksRute`, `htmlRute`, `periksaGps`, `titikToko` (db.ts), `hitungKontrol` (gps, kunjunganJauh) | Rute hari ini: kepala menyebut minggu siklus M1–M4; tiap toko alamat, target, omzet rata-rata, Kelas A, tombol Google Maps (titik `toko_koordinat` → petunjuk arah; tanpa titik → cari nama + alamat); Bagikan rute (Web Share / wa.me) + Cetak rute (jendela cetak) sesuai urutan JKS. Kunjungan: alamat + Buka peta di kepala; GPS WAJIB saat check-in DAN check-out (FotoBukti `wajibLokasi` membaca lokasi sebelum unggah; server 400 `GPS_WAJIB`/`GPS_TIDAK_SAH`); titik check-out disimpan. Supervisor Review: rincian harian menampilkan jarak check-out ke toko (jauh > `JARAK_JAUH_M`); Kontrol bulan ini menambah analisa kunjungan GPS per salesman (kunjungan, rata-rata menit di toko, check-in/check-out jauh, tanpa GPS, < 5 menit) + rincian kunjungan jauh (bahan briefing). Pelacakan lokasi terus-menerus di luar check-in/check-out TIDAK ada (peramban tidak bisa melacak di latar belakang). |
| `lib/form-kontrol/{radius,lokasi,lokasi-db}.ts` + `app/api/form-kontrol/lokasi/route.ts` + `tabs/TabLokasi.tsx` (tab Validasi Lokasi) + `visit/[custCode]/FotoBukti.tsx` (radius titik toko, owner 14 Nov 2026; 0042 zona §3 skema) | `periksaRadius`, `kalimatLuarRadius`, `alasanAjuanSah`, `periksaLokasiKunjungan`, `cekRadiusKunjungan` (db.ts), `bacaStatusTitik`, `terapkanStatusTitik`, `daftarPengajuan`, `putuskanPengajuan`, `antreanLokasi`, `ringkasTitikCheckin`, `tetapkanTitik` | Check-in DAN check-out harus dalam radius titik toko: `toko_koordinat.status` fix = 100 m, validasi = 150 m (`RADIUS_M`, owner 30 Des 2026; semula 20/100 m), ditambah toleransi akurasi GPS maks. 15 m (`TOLERANSI_AKURASI_M`: jarak − min(akurasi, 15) ≤ batas); toko tanpa titik = tanpa batas (titik check-in dikumpulkan). Di luar radius tanpa alasan = 409 `DI_LUAR_RADIUS` (kalimat berisi jarak/batas/akurasi; layar: Coba lagi membaca GPS ulang), dengan alasan ≥ 10 huruf = kunjungan tersimpan + baris `pengajuan_lokasi` 'menunggu' (satu transaksi). Tab Validasi Lokasi (form_kontrol.manage = Admin/IT): ringkasan fix/validasi/tanpa titik; unggah berkas audit Web-LL `selisih_titik_alamat_<tgl>.xlsx` (sheet 1_SANGAT_BERBEDA / 2_BERBEDA / 3_ALAMAT_KELIRU → titik yang ada ditandai validasi; LATITUDE/LONGITUDE BENAR terisi → titik baru fix); pengajuan ke IT (memutus = role admin saja, bukan pengajunya sendiri; setujui + opsional pindah titik toko ke titik salesman = fix — tidak tercentang bawaan, atau tolak beralasan; pengajuan ulang tidak menimpa keputusan IT); antrean perbaikan lokasi (toko tanpa titik fix + titik check-in 90 hari: titik tengah median + sebaran; tetapkan titik tengah / satu titik check-in = fix). Supervisor Review: badge lokasi menunggu/ditolak/disetujui IT per kunjungan; Kontrol bulan ini menghitung pengajuan menunggu/ditolak per salesman. |
| `lib/form-kontrol/db.ts` `realisasiBulanToko` + `lib/form-kontrol/peta.ts` `teksRealisasi` + `tabs/TabAo.tsx` + `visit/[custCode]/Kunjungan.tsx` (realisasi toko bulan berjalan, owner 14 Nov 2026) | `realisasiBulanToko`, `teksRealisasi` | Rute hari ini + kunjungan menampilkan realisasi faktur Accurate per toko bulan berjalan s.d. tanggal rute: Σ total faktur INV (termasuk PPN, sama dengan target toko JKS) + jumlah faktur + % target; faktur dipilih lewat `sales_invoice.trans_date` (dd/MM/yyyy) tanggal 1..hari ini, `customer_no` = kode toko atau kode + akhiran cabang, dan `customer.branch_name` = principal rute (satu outlet satu customerNo per cabang). Kartu ringkasan rute: total realisasi vs total target toko di rute. Berbeda dengan Kontrol bulan ini Supervisor Review yang mengatribusikan faktur ke salesman (peta orang). |
| `lib/form-kontrol/order-kunjungan.ts` (murni) + `lib/form-kontrol/db.ts` (`simpanOrderKunjungan`, `bacaStokKunjungan`, `limitToko`) + `app/api/form-kontrol/order-kunjungan/route.ts` + `visit/[custCode]/{Kunjungan,ItemSuper,langkah}.tsx` + `visit/[custCode]/order/{page,OrderKunjungan,StokToko}.tsx` + `sales/OrderSales.tsx` (prop `kunjungan`) + `tabs/TabAo.tsx` (dua alur order salesman + limit kredit + Rute hari ini dirapikan, owner 14 Nov 2026; 0043 zona §3 skema) | `periksaStok`, `periksaRefOrder`, `gabungRefOrder`, `saranOrder`, `sisaLimit`, `ringkasLimit`, `simpanOrderKunjungan`, `limitToko`, `OrderKunjungan`, `StokToko`, `ItemSuperBlok`, `AngkaToko` | **Urutan ini berlaku hanya bila `NEXT_PUBLIC_JKS_ORDER_WEB=true`; urutan sekarang ada di bagian Pilot JKS (owner 28 Des 2026).** Wizard Kunjungan 5 langkah Check-in → Status → **Order** → Merchandising → Check-out. Status ORDER tersimpan → halaman `/form-kontrol/visit/[custCode]/order` dibuka OTOMATIS: Stok toko sekarang (riwayat pengambilan `GET /api/customers/riwayat-beli`, 10 barang teratas wajib diisi, riwayat tak terbaca = tidak wajib) → Item super WAJIB ditawarkan sebelum order → order. `sales_profile.sumber_order = accapi`: `OrderSales` mode kunjungan (isian barang + Kirim terkunci sampai stok + item super lengkap; `sebelumKirim` = `POST order-kunjungan` stok + item super, lalu FastAPI `/websales/orders`, lalu `POST order-kunjungan` `selesai.ref = websales:<id>`; gagal catat = "Catat ke kunjungan ini" tanpa kirim ulang). `principal`: tanpa isian order; "Sudah input order" (dialog) = `POST order-kunjungan` `selesai.ref = principal` (+ nomor order principal → `invoice_number`); TIDAK ada kiriman ke Accurate/Web Sales. Langkah Order selesai = `ao_control_daily.order_dicatat_pada` (0043, + `order_ref`); stok → tabel `stok_toko_kunjungan` (0043, tanpa DELETE). TIDAK ORDER melewati Order dan menjawab item super di Merchandising seperti semula. Limit kredit toko = pelanggan Accurate cabang = principal rute (`customer.credit_limit_amount` bila `credit_limit_enabled`, sisa = − `balance` sinkron terakhir) di kartu rute + kepala kunjungan/order. Rute hari ini: nomor urut JKS tidak tampil (bagikan/cetak tetap bernomor), kartu = kode + status, nama, status kunjungan, alamat, tiga angka (Target, Realisasi, Limit + sisa), saringan `.fi-segs`, Muat ulang = ikon di samping judul. Uji: `lib/form-kontrol/order-kunjungan.test.ts`, `tests/fiori-form-kontrol-order-kunjungan.spec.ts` |
| `lib/form-kontrol/{nota,nota-db,wajah,wajah-db}.ts` + `app/api/form-kontrol/{nota,tagihan,wajah-acuan}/route.ts` + `visit/[custCode]/{Kunjungan,Nota,FotoBukti,langkah}.tsx` + `app/(dashboard)/tagihan-kunjungan/**` + `python_backend/routers/wajah.py` + `sales/OrderSales.tsx` + `python_backend/routers/websales.py` (nota belum lunas, tagihan kunjungan, validasi wajah, merchandising nonaktif, kunci tanggal salesman; owner 16 Nov 2026; 0044 zona §3 skema) | `notaDariBaris`, `ringkasNota`, `periksaTagihan`, `bacaNotaToko`, `ringkasNotaRute`, `daftarTagihanKunjungan`, `nilaiWajah`, `periksaWajahCheckin`, `galatTanggalSalesman`, `pelangganCabang`, `PanelNota`, `IsianTagihan`, `TagihanKunjungan` | **Merchandising nonaktif** (`MERCHANDISING_AKTIF = false`, constants.ts): wizard Check-in → Status → [Order] → Check-out; item super kunjungan TIDAK ORDER tidak ditanya (ORDER tetap di halaman order). **Nota belum lunas**: `GET /api/form-kontrol/nota` (form_kontrol.view + cakupan) -> pelanggan cabang principal (`pelangganCabang`, sama dengan limit) -> Accurate `sales-invoice/list.do` LANGSUNG (identitas sinkron, `filter.customerId` + `outstandingFilter=true`, ≤ 3 halaman, 8 dtk) -> keluar = totalAmount, sisa = primeOwing (sesudah pelunasan Incaso), tertagih = keluar − sisa, umur = hari sejak tanggal faktur; Accurate gagal = cache `sales_invoice` (sumber "sinkron"); pembayaran per nota dari cache Kasir ↔ Incaso (`kasir_pelunasan(_faktur)`). Rute hari ini: ringkasan per toko dari cache (`ringkasNotaRute`, satu kueri; GET ao-control `nota`). **Tagihan kunjungan**: toko bernota -> langkah Status menanyakan Tertagih (nominal) / Tidak tertagih (`ALASAN_TIDAK_TERTAGIH`; toko tutup R15 otomatis) -> `POST ao-control` `tagihan` (`periksaTagihan`; absen = tidak diubah) -> `ao_control_daily.tagih_*` (0044, CHECK NOT VALID). Incaso: menu Keuangan › **Tagihan Kunjungan** (`/tagihan-kunjungan`, `IZIN_TAGIHAN_KUNJUNGAN` = pelunasan.kirim | kasir.view | form_kontrol.manage) -> `GET /api/form-kontrol/tagihan?tanggal=` -> saringan bawaan Tidak tertagih & tidak order + nota saat ini (cache). **Validasi wajah**: check-in = selfie kamera depan (`FotoBukti selfie`); sesudah check-in tersimpan `periksaWajahCheckin` -> foto UPLOAD_DIR -> FastAPI `POST /wajah/sidik` (cookie diteruskan; sesi login saja; OpenCV YuNet + SFace, model ONNX diunduh + sha256 di `Dockerfile.backend`) -> kosinus vs `wajah_acuan` (≥ 0,363 cocok) -> `ao_control_daily.wajah_status/skor`; belum ada acuan = selfie berwajah pertama jadi acuan; galat apa pun = `tidak_terbaca`; TIDAK PERNAH menahan check-in. Dashboard SPV: tanda `wajah_beda`/`wajah_tanpa`. Hierarki: foto acuan + Kosongkan (`POST /api/form-kontrol/wajah-acuan`, form_kontrol.manage, audit). **Kunci tanggal**: akun salesman (scope.salesCode) hanya menulis kunjungan bertanggal hari ini WITA server (`galatTanggalSalesman` di check-in/check-out/ao-control/merchandising/order-kunjungan/reports -> 409 `TANGGAL_BUKAN_HARI_INI`); Order Sales: isian tanggal hanya-baca + FastAPI `/websales/orders` menolak `order_date` ≠ hari ini WITA (409 `TANGGAL_BUKAN_HARI_INI`). Uji: `lib/form-kontrol/{nota,wajah}.test.ts`, `python_backend/{test_wajah,test_websales_pull}.py` |
| `lib/form-kontrol/{constants,db}.ts` + `app/api/form-kontrol/{kesiapan,ao-control}/route.ts` + `tabs/{TabAo,TabJks,KesiapanIdentitas}.tsx` + `visit/[custCode]/Kunjungan.tsx` (identitas rute P0.2, owner 21 Des 2026; baca-saja) | `statusPelanggan`, `keteranganPelanggan`, `bacaStatusPelanggan`, `pelangganCabang(...).status`, `statusKaryawanSales`, `kesiapanIdentitas` | Toko JKS dinilai terhadap pelanggan Accurate: satu baris aktif di cabang bernama principal = cocok; lebih = Kode ganda; ada tapi nonaktif = Nonaktif di Accurate; aktif hanya di divisi lain = Belum di divisi ini; selain itu = Tidak ada di Accurate (NOO tidak dinilai). Pencari limit/nota/riwayat (`pelangganCabang`) tetap aturan lama; kandidatnya kini dibaca dari semua divisi dan disaring di JS. Rute (`statusPelanggan` per baris GET ao-control) + Kunjungan (GET visit meneruskan `getVisitDetail` apa adanya) menampilkan penanda + kalimat; GET ao-control juga `karyawan` (karyawan Accurate salesman nonaktif/bukan salesman/tidak ada/belum ditautkan = strip; aturan sama dengan `cakupanCabang`). Laporan pagi/H−1: `GET /api/form-kontrol/kesiapan?tanggal=` (form_kontrol.view + peran admin/manager/admin_sales/sm/spv, cakupan `resolveScope`) -> bagian "Kesiapan identitas rute" di Kontrol JKS + CSV (kolom Keputusan & PIC). Uji: `lib/form-kontrol/identitas{,-nota-pg}.test.ts` |
| `lib/form-kontrol/{nota,nota-db}.ts` + `app/api/form-kontrol/{ao-control,nota,tagihan/form,tagihan/kasir}/route.ts` + `visit/[custCode]/{Kunjungan,Nota}.tsx` + `tabs/TabAo.tsx` + `app/(dashboard)/tagihan-kunjungan/{TagihanKunjungan,FormTagihan,CocokKasir}.tsx` (tagih per nota, Form Tagihan, cocok Kasir; owner 11 Des 2026; 0047 zona §3 skema) | `periksaTagihan`, `cocokNotaToko`, `hasilNotaForm`, `cocokSetoran`, `pastikanFormTagihan`, `muatFormTagihan`, `tagihanHariIni`, `fakturDiForm`, `ubahNotaForm`, `tambahNotaForm`, `cocokKasirHari`, `ruteSemuaSalesman` | **Tagih per nota**: Tertagih = centang nota belum lunas + nominal per nota (awal = sisa) + SATU cara bayar (tunai/transfer/giro) + foto bukti WAJIB semua cara (unggahan Form Kontrol) + nomor BG & jatuh tempo bila giro -> `POST ao-control` -> server membaca ulang nota toko (`bacaNotaToko`, Accurate/cache) dan menolak nota bukan milik toko / nominal > sisa + Rp 0,50 (`cocokNotaToko`, 409 `NOTA_TIDAK_COCOK`) -> `ao_control_daily.tagih_nota/cara/foto_url/giro_*` (0047, CHECK `ao_control_daily_tagih_bayar` NOT VALID); `tagih_nominal` = Σ nota. Bentuk lama (satu nominal) ditolak 400. **P0.4 Pembayaran (owner 21 Des 2026; Q113/Q1083/Q1084/Q1089)**: `pembayaran` = daftar INSTRUMEN (maks. `KOMPONEN_MAKS` 6; tunai satu baris; transfer = bank (awal Maybank) + nomor referensi boleh kosong; giro = nomor BG + jatuh tempo; foto bukti per instrumen WAJIB bila metodenya berulang — dua transfer/dua giro) disimpan di `ao_control_daily.tagih_pembayaran` (0052, jsonb; NULL = baris lama, `instrumenTagih` membangun dari rincian); rincian per nota membawa id instrumen (`komponen`); alokasi bawaan urut JATUH TEMPO (`notaDariBaris`). Tiga saldo: tiap nota tertagih menyimpan `sisaAwal` (sisa Accurate saat tagih pertama); `menungguPosting`/`menungguPostingFaktur` = Σ tagih kunjungan lain 90 hari − penurunan sisa Accurate sejak itu -> batas simpan `cocokNotaToko` = sisa − menunggu (dulu hanya kunjungan hari yang sama), panel nota (GET nota `menunggu`), Form Tagihan tidak membawa nota yang sudah diterima penuh dan menampilkan angka menunggu. Referensi/BG yang sama di kunjungan lain (180 hari) DITANDAI di Tagihan Kunjungan (`buktiGanda`), tidak ditolak. Uji: `lib/form-kontrol/pembayaran{,-pg}.test.ts`. **Form Tagihan**: `form_tagihan` (satu per tanggal × salesman, `uq_form_tagihan`) + `form_tagihan_nota` (snapshot nota, buang = `dibuang_pada`, nota fisik kembali = `kembali_pada`; tanpa DELETE). Disusun OTOMATIS sekali per hari saat GET ao-control hari ini / GET form pertama (`pastikanFormTagihan`: JKS aktif hari itu semua salesman -> pelanggan cabang -> SEMUA nota cache bersisa; tanpa cron). **Disiapkan H-1 (owner 30 Des 2026)**: di bagian Form Tagihan tanggal bisa dipilih sampai `batasFormTagihan` (`lib/form-kontrol/batas-form.ts`: dua hari kerja ke depan, supaya libur yang belum tercatat tidak menghalangi); GET tidak menyusun form mendatang, tombol Siapkan form (POST `siapkan` -> `siapkanFormTagihan`, form hari ini dipastikan ada dulu) yang menyusunnya sekali. Pagi harinya form itu tidak disusun ulang; layar menyebut nota yang lunas/berubah sejak disusun, `lengkapi_semua` (`lengkapiNota`) menarik nota baru sekaligus, `notaDipegangLain` memperingatkan nota yang masih dipegang salesman lain. Tanda kembali ditolak untuk tanggal mendatang. Uji: `lib/form-kontrol/siap-h1-pg.test.ts`, `tests/fiori-form-h1.spec.ts`. Hasil per nota DIHITUNG dari kunjungan hari itu (`hasilNotaForm`: tertagih / tidak tertagih / tidak dibayar / tidak dicatat / tidak dikunjungi). Incaso: Keuangan › Tagihan Kunjungan › Form Tagihan (`GET/POST /api/form-kontrol/tagihan/form`; ubah = `IZIN_UBAH_FORM_TAGIHAN` pelunasan.kirim | form_kontrol.manage): buang/pulihkan, tambah lewat nomor nota (hari ini atau form H-1), tandai kembali, cetak per salesman. Salesman: ringkasan "Tagihan hari ini" di Rute hari ini (`tagihan` di GET ao-control) + penanda "Di form tagihan" di panel nota (`diForm` GET nota). **Nota rebutan (P0.3, owner 21 Des 2026)**: nota yang diklaim rute beberapa salesman pada tanggal itu dibawa salesman faktur bila ia ikut mengklaim; bila tidak (atau salesman faktur kosong) `unikForm` tidak memberikannya ke siapa pun dan `catatRebutan` mencatatnya DIBUANG berpenanda `DIBUANG_REBUTAN` ("Sistem: nota rebutan") di form SETIAP pengklaim yang ada (penyusunan dan Lengkapi membaca klaim semua rute hari itu); Incaso memilih di "Nota rebutan menunggu keputusan" (`notaRebutanMenunggu`) = Pulihkan di form itu (`sudahDibawa` tetap satu nota aktif per tanggal). Tidak tercetak, tidak dihitung. Uji: `lib/form-kontrol/identitas{,-nota-pg}.test.ts`, `tests/fiori-identitas-nota-rebutan.spec.ts`. **Pemegang lintas hari (P0.3 butir 2, aturan (a) owner 21 Des 2026)**: nota tetap DIPEGANG salesman pada baris aktif terakhirnya (form sejak `PEMEGANG_LINTAS_HARI_MULAI`) sampai Incaso menandai kembali (`pemegangSebelumnya`); salesman lain tidak menerimanya di penyusunan, Lengkapi, tambah nomor, maupun Pulihkan, dan pemegang mengalahkan aturan rebutan. Incaso: daftar **Nota belum kembali** (`notaBelumKembali`, GET `belumKembali`, hanya yang masih belum lunas) + tombol "Tandai semua kembali" per form (`kembaliSemua`, POST `kembali_semua` + `fakturIds` = hanya nota yang tampil). Uji: `lib/form-kontrol/pemegang-pg.test.ts`. **Pembagian Incaso (owner 26 Des 2026; 0076)**: tiap Incaso memegang sales yang berbeda. `incaso_bagian` (jenis sales|toko, kode, incaso; dilepas = NULL, tanpa DELETE, jejak di kontrol_audit_log) -> `pencariIncaso` per NOTA: toko khusus menang atas sales, tidak ada = Belum dibagi. Pilihan "Incaso" (diingat di perangkat) menyaring Hasil kunjungan, Form Tagihan, nota rebutan, belum kembali, dan PDF di layar; bukan pembatas akses. **Akun Incaso (owner 30 Des 2026; 0099)**: baris `incaso_bagian` jenis `akun` (kode = user.id) membatasi akun ke satu Incaso DI SERVER (`lib/form-kontrol/incaso-akun.ts`: `batasIncaso` -> `saringForm` untuk GET, `bolehNota`/`bolehForm` untuk POST, 403 `BUKAN_BAGIAN_ANDA`); berlaku di keempat route `tagihan/**`, termasuk Cocok Kasir (orang yang salesnya ia pegang, angka utuh). Menyiapkan form tetap untuk semua salesman. Tanpa kaitan atau pemegang `users.manage` = tidak dibatasi; dikaitkan tetapi tidak memegang apa pun = kosong. Diatur pemegang `users.manage` di Pembagian Incaso › Akun Incaso; ganti nama ikut. Uji: `incaso-akun-pg.test.ts`. Diatur di Tagihan Kunjungan › Pembagian Incaso (`PembagianIncaso`, `GET/POST /api/form-kontrol/tagihan/incaso`, ubah = `IZIN_UBAH_FORM_TAGIHAN`): per baris, tempel dari Excel (semua atau tidak sama sekali), ganti nama. Cocok Kasir tetap semua sales. Uji: `lib/form-kontrol/incaso{,-pg}.test.ts`, `tests/fiori-form-incaso.spec.ts`. **Cocok Kasir**: `GET /api/form-kontrol/tagihan/kasir` (baca-saja) -> Σ tertagih per cara (ao_control_daily) vs setoran Kasir revisi terakhir per kode, dilipat ke ORANG (`muatPetaOrang` + `orangDariKode`, sama dengan Kasir) -> `cocokSetoran` (sen; cocok = sama atau dibulatkan ke atas Rp 100). Aturan klop/Tutup Kasir tidak disentuh. Uji: `lib/form-kontrol/nota.test.ts` |
| `lib/ringkasan-wa{,-db}.ts` + `app/api/form-kontrol/ringkasan-wa/route.ts` + `tabs/RingkasanWa.tsx` (di Hierarki) + `instrumentation.ts` (Ringkasan WA 16.30; owner 12 Des 2026) | `waktunyaKirim`, `susunPesanSpv`, `susunPesanSm`, `bacaGrupWa`, `muatBarisRingkasan`, `jalankanRingkasan`, `klaimHari`, `mulaiJadwalRingkasanWa` | Senin–Sabtu sejak 16.30 WITA: penjadwal `setInterval` 60 dtk di proses Next (hanya bila `WA_URL` terisi) -> `klaimHari` (UPSERT bersyarat `app_setting.wa_ringkasan_tanggal`, sekali per tanggal walau restart / banyak proses) -> `muatBarisRingkasan` (salesman ber-SPV/SM: rute JKS hari itu + luar rute, check-in, order, tertagih + jumlah nota, tidak tertagih, Form Tagihan aktif, laporan sore terkirim) -> satu pesan per grup terpetakan (`app_setting.wa_ringkasan_grup`: `SPV:<nama akun>` / `SM:<nama>` -> chatId `@g.us`) -> `POST {WA_URL}/api/sendText` (server WA sendiri = WAHA di VPS, header `X-Api-Key` = `WA_API_KEY`, sesi `WA_SESSION`). Gagal kirim TIDAK diulang otomatis; hasil terakhir (`wa_ringkasan_hasil`) tampil di Hierarki + tombol Kirim sekarang / Pratinjau (`form_kontrol.manage`, cakupan global). Tidak menulis ke Accurate. Uji: `lib/ringkasan-wa.test.ts` |
| `lib/form-kontrol/luring.ts` + `app/(dashboard)/form-kontrol/luring.ts` + `public/sw.js` + `visit/[custCode]/{Kunjungan,FotoBukti,Nota}.tsx` + `tabs/TabAo.tsx` + `app/api/form-kontrol/{checkin,checkout,nota}` + `app/api/upload/form-kontrol` (mode luring kunjungan; owner 12 Des 2026; 0048 zona §3 skema) | `waktuLuring`, `terapkanAntrean`, `gantiFotoLuring`, `antreLuring`, `jalankanAntrean`, `useAntreanLuring`, `siapkanLuring` | **Cakupan kunjungan saja** (check-in, status + tagih per nota, check-out + foto/GPS); order tetap butuh sinyal. Tulis yang gagal karena sinyal / jawaban tidak pasti (atau kunjungan yang masih punya antrean / foto di ponsel) -> IndexedDB `fk-luring` (kiriman + foto Blob; foto ditulis "luring:<id>"), langkah tetap maju; layar dibuka ulang = keadaan server + antrean (`terapkanAntrean`). Pengirim (`jalankanAntrean`, tiap 30 dtk / online / layar dibuka, `navigator.locks`): satu per satu menurut waktu antre — foto diunggah dulu (`waktuPerangkat` ikut; cap foto "jam ponsel (luring, tiba HH:MM)"), penanda diganti url, POST upsert (`ulangAman`). Sinyal/tidak pasti/401/429 = berhenti, dicoba lagi; ditolak server (mis. `TANGGAL_BUKAN_HARI_INI` — kiriman WAJIB hari yang sama, owner) = ditandai gagal, kiriman berikutnya kunjungan itu ditahan, salesman memilih Buang antrean. Server: `waktuPerangkat` sah (`waktuLuring`: tanggal WITA = tanggal kunjungan, tidak di masa depan ±2 mnt) -> `checkin_at`/`checkout_at` = jam perangkat (check-out tidak sebelum check-in), jam tiba di `checkin_terkirim_at`/`checkout_terkirim_at` (0048) -> Dashboard SPV bertanda "Diisi tanpa sinyal". Foto "luring:" ke check-in/out = 400 `FOTO_BELUM_TERUNGGAH`. Data tanpa sinyal: service worker = GET `/api/form-kontrol/*` (kecuali `tagihan`, layar uang) jaringan dulu + cadangan `DATA_CACHE`. **Sinyal macet (25 Des 2026):** layar lapangan memakai salinan bila server belum menjawab 3 detik (0,5 detik selama 15 detik sesudah terbukti macet); salinan membawa `x-tersimpan` dan layar menyebut jamnya lewat `DataTersimpan`; salinan yang lebih tua dari kiriman terakhir tidak dipakai selama 30 detik; layar kantor tetap menunggu server. Data dan halaman dibuang sesudah 2 hari, berkas statis sesudah 7 hari tidak dipakai. Rute hari ini (salesman pemilik, hari ini) mengirim `hangatkan` (halaman kunjungan + aset, visit, saran, reasons, nota `?sumber=sinkron` = data sinkron tanpa Accurate); yang sudah tersimpan hari itu dilewati, jadi persiapan yang terhenti dilanjutkan; keluar akun = `bersihkan` (antrean TIDAK dibuang). Radius titik toko diperiksa di ponsel saat tanpa sinyal (`periksaRadius`). Uji: `lib/form-kontrol/luring.test.ts`, `tests/fiori-form-kontrol-luring.spec.ts`, `tests/sw-luring.spec.ts` |
| `lib/form-kontrol/{terbuka,terbuka-db}.ts` + `app/api/form-kontrol/kunjungan-terbuka` + `app/(dashboard)/form-kontrol/KunciKunjungan.tsx` (Sales tetap di kunjungan sampai check-out; owner 28 Des 2026) | `bolehDibuka`, `gabungAntrean`, `kunjunganTerbuka`, `KunciKunjungan`, `useKunjunganTerbuka` | Dipasang `app/(dashboard)/layout.tsx` untuk akun berizin `form_kontrol.submit`; hanya akun ber-kode Sales yang mendapat daftar (SPV/Admin selalu kosong). Ada check-in hari ini (WITA) miliknya tanpa check-out -> menu, tab, dan tautan lain ditahan dialog, alamat lain yang dibuka langsung diganti layar "Selesaikan kunjungan dulu". Tetap terbuka: kunjungan itu + ordernya, `/kredit?lapor=`, `/pemulihan`. Server yang menentukan (`petugas_id`, bukan yang sudah jadi `kunjungan_susulan`, dan tokonya masih ada di JKS atau kunjungan luar rute), ditambah antrean ponsel milik akun itu; check-in yang ditolak server tidak mengunci, dan antreannya tetap dikirim selama terkunci; tanpa sinyal dipakai localStorage `fk-terbuka-<akun>`; semua gagal = tidak dikunci. Layar kunjungan yang sudah "Selesai" melepas kuncinya sendiri, dan daftar server yang datang terlambat tidak mengunci lagi kunjungan yang check-out-nya masih di ponsel saat daftar itu diminta (owner 31 Des 2026). **Penjaga server**: `saveCheckin(satuPerSatu)` di bawah kunci per petugas -> 409 `KUNJUNGAN_BELUM_SELESAI`; tidak berlaku untuk SPV, susulan, kiriman tertunda (`waktuPerangkat`), dan kunjungan yang check-out-nya masih di ponsel (`menungguKirim`). Jalan keluar bila ponsel rusak: SPV menyelesaikan check-out dari Rute hari ini. Uji: `terbuka.test.ts`, `fk-msm2-pg.test.ts` ("owner 28 Des"), `tests/fiori-form-kontrol-terbuka.spec.ts`. |
| `lib/form-kontrol/gps.ts` (`IZIN_LOKASI_BEBAS`) + `app/api/form-kontrol/{checkin,checkout,visit}/route.ts` + `visit/[custCode]/Kunjungan.tsx` + `lib/rbac/registry.ts` (izin Admin di luar lokasi; owner 12 Des 2026) | `periksaGps`, `periksaLokasiKunjungan`, `saveCheckin`, `saveCheckout` | Kapabilitas `form_kontrol.lokasi_bebas` ("Check-in/out di Luar Lokasi Toko", dicentang satu per satu, hanya grup Admin): check-in DAN check-out tanpa GPS wajib dan tanpa cek radius (tanpa 409 `DI_LUAR_RADIUS`, tanpa ajuan IT); koordinat TIDAK disimpan (lokasi kantor bukan bahan titik toko, `antreanLokasi`); `gps_flag` = `lokasi_bebas` (Dashboard SPV: "Di luar lokasi toko (izin Admin)"). GET visit `lokasiBebas` = layar tidak meminta GPS / radius ponsel; server yang menegakkan. Uji: `lib/rbac/registry.test.ts`, `tests/fiori-form-kontrol-lokasi-admin.spec.ts` |
| `lib/sales-invoice-change.ts` + tabel `sales_invoice_line_change` (0037) (pencatat perubahan rincian faktur, owner 23 Okt 2026; spec `docs/superpowers/specs/2026-10-23-perubahan-rincian-faktur-design.md`; zona §3 skema + sinkron) | `diffInvoiceLines`, `deletedInvoiceLines` (murni), `parsePrintedView` | `lib/sync.ts upsertSalesInvoiceById(id, creds, ctx)` (webhook / webhook-backfill / invoice-outbox/send) dalam SATU transaksi `pg_advisory_xact_lock(hashtextextended('sales_invoice:'||id,0))`: baca `raw_data` lama -> upsert -> INSERT selisih baris INV (kunci id baris + kode barang; `removed`/`added`/`changed`, faktur tiada -> `invoice_deleted`) di SAVEPOINT (gagal = log `[perubahan-faktur]`, cache tetap). `app_key` dari amplop webhook (`''` = orang di layar Accurate, NULL = penambal/kirim), `saved_at` = `timestamp` amplop (WIB), `printed_at` = `printedTimeView` (WIB), `base_qty_delta` = qty×rasio baru − lama (negatif = stok Accurate naik). Kolom pembanding: qty, satuan, rasio, harga, diskon %, diskon Rp, gudang. Uji: `lib/sales-invoice-change{,-pg}.test.ts` |
| `lib/laporan-sales/kontrak.ts` + `app/(dashboard)/laporan-sales/{page,LaporanSales}.tsx` + `tab/*.tsx` + `app/api/laporan-sales/<tab>/route.ts` + `lib/laporan-sales/<tab>.ts` (Laporan Sales, owner 20 Okt 2026; padanan fungsi EskaLink DMS3SFA `scratch/eskalink-dms3sfa/PETA-LAYAR-2026-10-20.md`) | `TAB`, `tabTerlihat`, `bulanSah`, `rentangBulan` (murni) | Satu halaman, enam tab, satu slice per tab; izin = kunci LAMA per tab (halaman `anyOf` IZIN_HALAMAN, `lib/rbac.ts`): Top 30 + Drop Size `sales_history.view` (Top 30 = SQLite History Penjualan; Drop Size = faktur INV `sales_invoice.dpp` × `customer.category_name`), Target vs Realisasi `insentif_sales.view_all` (target + progres insentif per cabang × principal, hitungan `lib/insentif-sales`), Monitoring Harian / Coverage Ganda / Tidak Order `supervisor_review.view` + cakupan `resolveScope` (faktur INV per pelanggan D1–D31; JKS aktif dilayani > 1 salesman; `ao_control_daily` tanpa order per `no_order_reason`). `?bulan=YYYY-MM`; cabang = cabang Accurate (= divisi principal). Baca-saja. Uji: `lib/laporan-sales/*.test.ts` |
| `components/ui/Dialog.tsx` | `Dialog` | Primitive modal native bersama: focus trap/restoration browser, Escape, label/deskripsi, dan backdrop opsional |
| `components/off-program-control/OffGlobalSearch.tsx` | `OffGlobalSearch` | Pencarian pengajuan OFF lewat "/" (diabaikan saat mengetik di isian atau dialog modal terbuka; Ctrl K milik cari menu shell); combobox/listbox mendukung Arrow, Home/End, Enter, dan Escape (hanya saat isian fokus); hasil membuka batch di kolom kedua tab aktif |
| `components/off-program-control/OffNotificationBell.tsx` | `OffNotificationBell` | Tombol berjumlah + popover masalah SLA per peran; "Buka pengajuan" = tautan nyata `?batch=` (tab baru bisa), klik biasa membuka batch di kolom kedua; Sembunyikan berlaku sampai muat ulang |
| `app/(dashboard)/insentif-sales/**` (Fiori S4c) | `InsentifSalesPage`, `InsentifRangka`, `usePeriode`, `useDashboard`, `aksesInsentif`, `halamanTerlihat` | Enam rute (Dashboard, `/saya`, `/pembayaran`, `/data-periode`, `/support`, `/pengaturan`); navigasi dari izin + identitas hierarki (server); periode/principal/cabang di query URL untuk semua halaman; `?view=` lama dialihkan; enam keadaan per layar, aksi tulis lewat ConfirmDialog |
| `app/globals.css` | dasar global | Tailwind + target sentuh 44 px, cincin fokus global, reduced-motion, PWA, `@theme inline` ke token Fiori; komponen dan token tampilan ada di `app/fiori.css` |

### Payments UI Safety

| File | Fungsi Utama | Peran |
|---|---|---|
| `app/(dashboard)/payments/Rekaman.tsx` | `simpanDraf`, tile/saringan, pilihan layar | Dibuka dengan yang perlu dikerjakan saja, urut jatuh tempo (31 Des 2026); kunci baris dari `locked_reason` server; draf isian disimpan SATU `/payments/update` per rekaman (hasil per baris); pilihan tidak dikirim sebagai `ajukan`; keranjang butuh draf kosong; jawaban tidak pasti = muat ulang + kunci tulis |
| `app/(dashboard)/payments/bersama.tsx` | `baca`, `tulis`, `sebab` | 401/403 diterjemahkan menurut kode status; 403 diulang sekali dengan token CSRF baru; putus/≥502/bukan JSON = "belum pasti" |
| `app/(dashboard)/payments/cart/[draftId]/Keranjang.tsx` | `ajukan` | Rekening (lookup) + nomor SPPD sebelum Ajukan; potongan angka ketat; submit tidak pasti → muat ulang; 404 = draf terpakai, terkunci; TRF + rekening kosong = Ajukan dikunci, DF/VA + rekening kosong = centang sadar; pratinjau surat A4 |
| `app/(dashboard)/payments/pengajuan/[id]/PengajuanDetail.tsx` | `buatUlang` | Unduh Word SPPD + Buat ulang Word SPPD (nomor sama) lewat ConfirmDialog; jawaban tidak pasti = muat ulang (aman diulang) |
| `app/(dashboard)/payments/FormatSppd.tsx` | `simpan` | Simpan terkunci saat setelan gagal/sedang dimuat (AM-019); nomor terakhir hanya dikirim bila diubah + `expected_last_sequence`; nomor tidak boleh turun dalam sebulan (D-05, per bulan sejak 14 Des 2026) |
| `lib/payments-daftar.ts` | `KELOMPOK_REKAMAN`, `kelompokDari`, `lolosStatus`, `jatuhTempo`, `urutKerja`, `rincianKelompok` | Sembilan status menjadi empat kelompok kotak, isi bawaan, dan urutan jatuh tempo daftar Rekaman; diuji `payments-daftar.test.ts` |
| `lib/payments-ui.ts` | `statusRekaman`, `kurangLengkap`, `izinPembayaran`, `pratinjauNomor` | Helper murni (cermin validasi cart/create, izin → alasan nonaktif, templat nomor SPPD); diuji `payments-ui.test.ts` |
| `lib/payments-supervisor.ts` | `saranRekaman`, `saranKeranjang`, `saranFormatSppd`, `suratSppd`, `perkiraanHalaman` | Pendamping deterministik (tanpa pustaka, O(n)): saran + aksi 1-klik di Rekaman/Keranjang/Format SPPD, isi surat SPPD A4 + perkiraan lembar (ukuran Word 16); diuji `payments-supervisor.test.ts` |

### Claim Workflow

| File | Fungsi Utama | Peran |
|---|---|---|
| `lib/claim-workflow/access.ts` | `requireClaimSession`, `canActorReadClaimWorkflow`, `jawabGalatKlaim`, `jawabPdf` | Aktor klaim (manager = admin), gate baca, jawaban galat berkode dan PDF |
| `lib/claim-workflow/tax.ts` | `wajibTax`, `tahapTax`, `teksSidik`, `alasanTaxDokumen`, `alasanBukanPemeriksa`, `bedaIsi` | Aturan Tax murni (dipakai server dan layar); uji `tax.test.ts` |
| `lib/claim-workflow/tax-db.ts` | `aksiTax`, `antreanTax`, `pelakuBerkas` | Kirim/setujui/kembalikan di bawah kunci klaim, antrean Tax; uji Postgres `tax-pg.test.ts` |
| `lib/claim-workflow/berkas-db.ts` | `muatBerkas`, `ubahStatusBerkas`, `buatDokumenBerkas`, `bacaDokumen`, `kosongkanDokumenBerkas` | Status dan dokumen per berkas, alasan tertahan |
| `lib/claim-workflow/calculations.ts` | `calculateClaimAmount`, `calculateRemainingAmount`, `recalcPaymentTotals` | Hitung DPP/PPN/PPh/nilai klaim per item dan sisa bayar |
| `lib/claim-workflow/pdf.ts` | `buildClaimLetterPdf` | Gambar surat klaim satu berkas (pdf-lib) |
| `lib/claim-workflow/pdf-summary.ts` | `buildClaimSummaryPdf` | Gambar ringkasan satu berkas (pdf-lib) |
| `lib/claim-workflow/pdf-receipt.ts` | `buildClaimReceiptPdf`, `buildCombinedClaimReceiptPdf` | Gambar kwitansi satu berkas / gabungan empat per halaman (pdf-lib) |
| `lib/claim-workflow/reports.ts` | `buildSummaryReport`, `buildPaidReport`, `buildOutstandingReport` | Laporan klaim per berkas + CSV; Summary memuat kolom Status Tax |
| `lib/claim-workflow/submissions.ts` | `lockClaimWorkflow`, `deriveWorkflowAggregateStatus`, `recalcWorkflowAggregateWithPayments` | Kunci klaim, total berkas, dan status klaim turunan |
| `lib/claim-workflow/document-paths.ts` | `buildSubmissionDocumentFilePath`, `isPathInsideClaimDocumentRoot` | Lokasi file dokumen per berkas |
| `lib/claim-workflow/no-claim-rules.ts` | `resolveNoClaimRule`, `buildNoClaimForPrinciple`, `validateNoClaimTemplate` | Pola No Claim per principal |
| `lib/claim-workflow/off-finance-gate.ts` | `getOffFinanceGateForNoClaim` | Gate: OPC harus sudah Paid sebelum No Claim diisi |
| `app/api/claim-workflow/route.ts` | `GET` | Daftar klaim + ringkasan berkas + antrean `taxMenunggu` |
| `app/api/claim-workflow/[id]/route.ts` | `GET` | Detail klaim per berkas |
| `app/api/claim-workflow/[id]/{status,tax,documents/generate-all}/route.ts` | `POST` | Status, pemeriksaan Tax, dan dokumen per berkas |
| `app/api/claim-workflow/[id]/{claim-letter,summary,receipt}/route.ts` | `GET` | Unduh PDF gabungan |
| `app/api/claim-workflow/[id]/payments/route.ts` | `GET`, `POST` | Pembayaran klaim satu berkas |
| `app/api/claim-workflow/[id]/submissions/` | routes | Berkas: buat, No Claim, pindah item, unduh PDF, pembayaran, tutup |
| `app/api/claim-workflow/reports/` | routes | Laporan + ekspor CSV outstanding/paid/summary |

### Accurate ERP Integration

| File | Fungsi Utama | Peran |
|---|---|---|
| `lib/sync.ts` | `AccuratePaginator`, `syncModule` | Sync paginated data Accurate ke SQLite lokal (item/customer) dengan checkpoint |
| `app/api/proxy/route.ts` | `POST` | Forward request ke Accurate API (autentikasi + payload flattening via `lib/accurate-forward.ts`); tolak tulis purchase-payment & sales-invoice; sales-receipt = `pelunasan.kirim`; tulis lain = `api_wrapper.execute` + katalog Konsol (S7-1b); tulis `customer/(bulk-)save.do` yang menonaktifkan atau memasang batas piutang / batas umur piutang pada 8 toko NKA/DC (`lib/pelanggan-terlindungi.ts`, owner 13 Nov 2026) = 403 `PELANGGAN_TERLINDUNGI` (id dicari via `customer/detail.do`; tak terbaca = tolak); tulis apa pun ke pelanggan bercatatan "Hendra" (`lib/pelanggan-hendra.ts`, owner 17 Nov 2026; id/customerNo/no/number) = 403 `PELANGGAN_HENDRA`, pelanggan tak terbaca = 503 `PELANGGAN_TAK_TERBACA`; customer save sukses = penanda `tandaiSimpananKonsol` (simpanan Konsol `sistem`, tidak dikembalikan pemulih limit, owner 30 Nov 2026) |
| `app/api/cron/pulih-limit-hendra/route.ts` | `GET` | Bearer CRON_SECRET. Memutuskan peristiwa `limit_hendra_ubah` (0045; owner 30 Nov 2026): impor massal (menit ramai di `limit_menit_simpan`) dipertahankan; edit satuan + catatan Hendra dibiarkan; edit satuan tanpa Hendra yang MELONGGARKAN Limit Piutang/Hari dikembalikan (save.do id + 4 kolom limit, hanya pasangan yang melonggar); simpanan Konsol = `sistem`; `?coba=1` laporan saja; env `PULIH_LIMIT_HENDRA=mati` mematikan. Juga dijalankan di akhir `sync-accurate` (modul customer sukses) |
| `app/api/finance/purchase-payment/route.ts` | `POST` | Command posting purchase-payment Finance (`finance.update` ∧ `finance.post_accurate`, S7-1c): database sesi wajib = `expectedDatabaseId` (409 `database_changed`), klaim `accurate_write_attempt` sebelum kirim, 409 bila attempt hidup |
| `app/api/finance/purchase-payment/resolve/route.ts` | `POST` | Atestasi manual attempt purchase-payment tidak pasti (alasan + sumber pemeriksaan) |
| `app/api/finance/purchase-payment/attempts/route.ts` | `GET` | Baca-saja status attempt terbaru per kelompok faktur (S6-0e; kontrak `docs/handover/S6-0e-KONTRAK-API.md`) |
| `app/api/auth/accurate-login/route.ts` | `GET` | Mulai OAuth2 Accurate: `state` acak + `returnTo` daftar putih di cookie httpOnly berumur 10 menit, 307 ke authorize (scope tetap) |
| `app/api/auth/callback/route.ts` | `GET` | OAuth2 callback dari Accurate: tolak state hilang/beda SEBELUM tukar code, simpan token, alihkan dengan `accurate=connected` atau `accurate=error&alasan=<kode>` |
| `app/api/faktur/route.ts` | `GET` | Daftar faktur dari cache `sales_invoice` (cari nomor/pelanggan, default hanya nomor mengandung INV, `?all=1` untuk semua) |
| `app/api/faktur/[id]/route.ts` | `GET` | Detail 1 faktur + baris item (qty/harga) live dari `sales-invoice/detail.do`; `?raw=1` menampilkan respons Accurate mentah |
| `app/api/webhook/accurate/route.ts` | `POST` | Terima webhook Accurate, SEMUA jenis dicentang sejak 24 Des 2026 (IP whitelist fail-closed + log rotasi). Diolah: `SALES_INVOICE` dan `SALES_INVOICE_OWING` tanpa pasangannya (`detail.do` -> `sales_invoice` + catat perubahan rincian INV ke `sales_invoice_line_change` dengan appKey/timestamp amplop), `CUSTOMER`, `ITEM`, `SALES_RETURN` (`detail.do` -> `sales_return`; dibuang hanya bila aksi DELETE dan Accurate tidak lagi mengembalikannya), `ITEM_QUANTITY` GD01 (nilainya langsung ke `item.quantity`, tanpa `detail.do`, sebelum yang lain) dan gudang lain (`gudang_stok`), `PURCHASE_INVOICE` (`gudang_lpb`), `ITEM_TRANSFER` (`gudang_pindah`), `ITEM_ADJUSTMENT` (menutup selisih hitungan yang sudah disetujui), `PURCHASE_ORDER` (`beli_po`). Jenis lain hanya dicatat. |
| `app/api/cron/webhook-backfill/route.ts` | `GET` | Membaca log hanya dari runtime path; dynamic file probe diabaikan oleh Turbopack tracing agar standalone image tidak menyalin seluruh repository. `?hantu=sisa` (P0.1, 21 Des 2026): calon hantu = faktur belum lunas di cache yang tidak ada di daftar belum lunas Accurate (`sisaBelumLunasAccurate`, list.do `outstandingFilter`); pagar `calonHantuSisa` (> 50 / > 2 % = berhenti, tanpa detail.do); vonis detail.do per faktur (tiada = cache dibuang, hidup = disegarkan); database sesi wajib = `ACCURATE_INVOICE_DB_ID`; faktur yang sisanya beda (`selisihSisa`: beda > 0,50, lunas di cache, belum ada) ikut disegarkan detail.do, maks 1.000 per putaran, yang gagal diulang sekali, 5 gagal berturut-turut = berhenti; tuntas = `catatSapuanSisa` (jam mulai), tidak tuntas = HTTP 503, jawaban `tuntas`/`beda`/`disegarkan`; sesudahnya `cocokkanAccurate` (`lib/cocok-accurate.ts`, owner 25 Des 2026; sendiri lewat `?hantu=semua`) membandingkan jumlah faktur dan retur per bulan serta pelanggan dan barang dengan Accurate, menelusuri hanya yang berbeda, membuang yang terbukti tiada, mengisi yang belum ada; `cocok` hanya bila jumlah akhir keduanya sama; selisih > 200 dokumen = berhenti tanpa mengubah apa pun, yang gagal dibaca dicoba dua kali, dan pemeriksaan per dokumen jenis itu berhenti bila daftarnya pun tidak terbaca atau sudah 20 menit; pelanggan terlindungi yang ikut diisi dilepas batasnya seperti di webhook; tidak cocok = HTTP 503 (jam sapuan sisa tetap dicatat); tanpa `hantu`/tanggal = faktur dari log webhook yang hilang, tanpa rincian, atau bertanda GAGAL; `?check=1` hanya melapor |
| `app/(dashboard)/api-wrapper/page.tsx` | UI | Antarmuka manual query/bulk-submit ke Accurate. Audit desain 001 (No 7/78/29, usulan G, 27 Okt 2026): log galat dan laporan Retur Manual tidak lagi diunduh otomatis (strip bertahan + tombol "Unduh log galat" / "Unduh retur manual (Excel)"; isi, sheet, nama berkas sama); tab Unggah Excel = Kirim nonaktif beralasan sampai berkas diunggah (tidak ada kiriman contoh payload bawaan endpoint); jalur Payload JSON (URL, method, body, urutan, idempotensi, override duplikat) tidak berubah |
| `app/(dashboard)/api-wrapper/parsers/` | `parsePurchaseReturnBulkSave` | Parse Excel ke payload bulk API Accurate; stok GD0BS retur pembelian dikurangi lintas baris dan sheet |
| `app/(dashboard)/api-wrapper/kirim-massal.ts` | `kirimMassal` | Kiriman massal Konsol selain pelunasan: nasib dibaca per baris, hanya baris yang jelas ditolak yang dikirim ulang; ada baris tidak pasti = paket itu tidak dikirim ulang |

### Python FastAPI Backend

| File | Fungsi Utama | Peran |
|---|---|---|
| `python_backend/main.py` | FastAPI headless JSON API | Validator, payments management, SPPD DOCX, finance. Auth via sesi Better Auth (cookie); auth paralel + UI HTML lama dihapus (#7) |
| `python_backend/validator_engine.py` | `extract_pdf_text_safe`, `read_upload_file_limited` | Engine ekstraksi & validasi data (PDF/Excel) |
| `python_backend/payments.py` | `lpb_upload_template_rows`, `validator_*_template_rows` | Template row builder untuk Excel upload |
| `python_backend/principle_matcher.py` | `find_best_match`, `normalize_principle_name` | Fuzzy matching nama principal antar dataset |
| `python_backend/auth.py` | `LoginRateLimiter`, `build_security_headers` | Rate limiter login + security headers Python backend |

### Idempotency & Utilities

| File | Fungsi Utama | Peran |
|---|---|---|
| `app/api/idempotency/lock/route.ts` | `POST` | Kunci fingerprint bulk upload sales receipt (cegah submit ganda) |
| `app/api/idempotency/complete/route.ts` | `POST` | Tandai idempotency key selesai diproses |
| `app/api/idempotency/resolve/route.ts` | `GET` | Pratinjau pencarian Selesaikan pelunasan tidak pasti (baca-saja) |
| `app/api/idempotency/summary/route.ts` | `GET` | Ringkasan pelunasan Tidak pasti / Gagal boleh diulang (Beranda BL-41) |
| `app/api/pelunasan/unggah/route.ts` | `POST`, `PATCH` | Jejak unggahan Pelunasan per baris berkas (pelunasan_unggah) untuk penjaga Hermes; izin pelunasan.kirim, PATCH hanya pembuat |
| `app/api/pelunasan/penyesuaian/route.ts` | `GET` | Laporan penyesuaian: faktur yang cara bayarnya di Accurate beda dari berkas (pelunasan_unggah vs kasir_pelunasan); pelunasan.kirim atau finance.view |
| `lib/fuzzySearch.ts` | `fuzzySearch` | Pencarian fuzzy in-memory fallback |
| `lib/pdf-text.ts` | `uppercasePageText` | Uppercase teks untuk header PDF |
| `lib/off-program-control/holidays.ts` | `isHoliday`, `getNextWorkday` | Kalender hari libur untuk kalkulasi deadline |

### Rekapan Nota

| File | Fungsi Utama | Peran |
|---|---|---|
| `lib/rekapan-nota/parse.ts` | `parseAccurateExport`, `normalizeHeader`, `deriveKonvTersirat` | Parser export Accurate, pure. Uji regresi: 131 nota HEINZ ABC 21 Agu 2026 vs `Paste Data Sore` -> 131/131 nota, 776 baris, nol selisih |
| `lib/rekapan-nota/classify.ts` | `resolveKlasifikasi`, `hitungPareto`, `klasifikasiSirup`, `isiPerKarton` | Aturan grup/area/pareto/sirup. Pure (eksklusi NON/LUAR KOTA dihapus 19 Okt 2026) |
| `lib/rekapan-nota/query.ts` | `buildRekapan`, `buildTtf`, `notaPool`, `ambilPickGroup`, `ambilSetting` | Satu CTE, dua proyeksi (withdrawal + allocation); pool anti-join; TTF |
| `lib/rekapan-nota/exception.ts` | `deteksiException`, `hitungExceptionOpen` | Deteksi set-based sekali per release, idempoten lewat `uq_wave_exception` |
| `lib/rekapan-nota/area-suggest.ts` | `parseKelKec`, `bangunIndeks`, `usulkanArea`, `usulkanSemua` | Usulan area; memakai `lib/sales-history/fuzzy.ts`, tidak menulis matcher baru |
| `lib/rekapan-nota/wave-state.ts` | `transisiWave`, `tolakUbahIsi` | State machine draft->released->confirmed/cancelled + penjaga ubah isi per status (BL-25). Pure. Daftar SEMUA mesin status + berkas aturannya: `docs/MESIN_STATUS.md` |
| `lib/rekapan-nota/wave-penjaga-pg.test.ts` | 10 uji PG | BL-24/25/54 pada route asli di skema sekali-pakai (migrasi 0002), termasuk 409 serentak deterministik; dilewati tanpa `AM040_DATABASE_URL` |
| `lib/rekapan-nota/parse.test.ts` + `rules.test.ts` + `area-suggest.test.ts` | 13 self-check | `npm run test:rekapan`. Uji file-based SKIP (bukan lulus diam-diam) kalau sumbernya tidak ada |
| `app/api/rekapan-nota/upload/route.ts` | `POST` | Upload + parse + isi pool, idempoten per sha256; nota yang sudah ada dilewati/diganti/jadi exception selisih (BL-54). Guard `rekapan_nota.manage` |
| `app/api/rekapan-nota/pool/route.ts` | `GET` | Nota tersedia per tanggal. Guard `rekapan_nota.view` |
| `app/api/rekapan-nota/wave/route.ts` | `GET`,`POST` | Daftar wave per tanggal; buat wave (N wave/hari, bukan 2 hardcode) |
| `app/api/rekapan-nota/wave/[id]/route.ts` | `GET`,`PATCH` | Detail wave; release/confirm/cancel bersyarat status lama (409); cancel melepas semua nota; pilih pick_group (409 pada wave tertutup) |
| `app/api/rekapan-nota/wave/[id]/nota/route.ts` | `POST`,`PATCH` | Tambah nota (409 + identitas pemilik), ubah prioritas, take-out berapproval; semua 409 pada wave tertutup |
| `app/api/rekapan-nota/wave/[id]/exception/route.ts` | `PATCH` | Tutup exception: Selesai / Abaikan + alasan (BL-24); 409 bila sudah ditutup |
| `app/api/rekapan-nota/area/route.ts` | `GET`,`POST` | Antrean mapping area + usulan; terima satuan/massal |
| `app/(dashboard)/rekapan-nota/page.tsx` | `RekapanNotaPage` | Wave monitor + upload export |
| `app/(dashboard)/rekapan-nota/wave/[id]/page.tsx` | `WavePage` | Susun wave dari pool, pilih grup cetak, rilis/konfirmasi |
| `app/(dashboard)/rekapan-nota/area/page.tsx` | `AreaMappingPage` | Antrean mapping area + terima massal TINGGI |
| `app/api/rekapan-nota/kanvas/route.ts` | `GET`,`POST`,`DELETE` | Nota per salesman + tandai/batal tandai kanvas. Menolak menandai nota yang sudah di wave reguler, dan menolak mencabut tanda yang sudah di wave kanvas rilis |
| `app/(dashboard)/rekapan-nota/kanvas/page.tsx` | `KanvasPage` | Penandaan kanvas: kelompok per salesman, multi-select, tawaran sekali "tandai semua nota salesman ini" |
| `app/(cetak)/layout.tsx` + `BingkaiCetak.tsx` | `CetakLayout`, `BingkaiCetak` | Grup route cetak: tanpa sidebar, guard `rekapan_nota.print` sendiri, CSS `@page`/`@media print`. Bilah Fiori di LAYAR pratinjau (judul + Wave #id, Kembali ke wave, Cetak = `window.print()`); `FioriScope.layar-saja` → `display:none` saat cetak, kertas tidak berubah |
| `app/(cetak)/rekapan-nota/wave/[id]/cetak/page.tsx` | `CetakRekapanPage` | SATU template lembar rekapan berparameter grup (server component) |
| `app/(cetak)/rekapan-nota/wave/[id]/ttf/page.tsx` | `CetakTtfPage` | SATU template TTF berparameter wave |

RBAC: module `rekapan_nota` (`view`/`manage`/`print`/`approve_takeout`) di `lib/rbac/registry.ts`
+ `lib/rbac.ts` (appModules, moduleLabels, moduleActions, pagePermissions `/rekapan-nota`, preset manager),
menu sidebar `Rekapan Nota`.


---

## Data & Config

### Env Config
- **`.env.example`** — template lengkap semua variabel (tidak mengandung secret)
- **`.env.local`** — env aktif lokal (tidak di-commit ke git)

**Variabel kunci:**

| Variabel | Fungsi |
|---|---|
| `DATABASE_URL` | PostgreSQL connection URL (`postgres://...`) untuk runtime Next.js |
| `BETTER_AUTH_URL` / `BETTER_AUTH_SECRET` | Base URL + secret Better Auth; secret wajib diinjeksi runtime, tanpa fallback di Compose atau image |
| `NEXT_PUBLIC_APP_URL` | URL publik Next.js (browser) |
| `NEXT_PUBLIC_FASTAPI_BASE_URL` | URL Python backend (browser) |
| `ACCURATE_CLIENT_ID` / `ACCURATE_CLIENT_SECRET` | OAuth2 Accurate |
| `ADMIN_SETUP_TOKEN` | Token one-time bootstrap admin pertama |
| `SMTP_*` | Konfigurasi email (host/port/user/pass/from) |
| `MIMO_API_KEY` | MiMo (OpenAI-compatible, `MIMO_BASE_URL` default `https://api.xiaomimimo.com/v1`): OCR vision Master Barang + editor QA Summary (opsional) |

### Skema Data (Tabel Inti & Relasi)

```
user ──────────────────────────── session (userId)
  │                                account (userId)
  │                                verification
  │
  └─ [auth only, tidak FK ke domain]

off_batch ──── off_batch_item (batchId)
  │        ├── off_payment (batchId)
  │        ├── off_refund (batchId)
  │        ├── off_notification (batchId)
  │        └── off_audit_log (batchId)
  │
  └─────────── off_period_closure (principleCode + bulan + tahun)

off_discount_submission ─── off_discount_audit_log (submissionId)

claim_workflow (offBatchId -> off_batch.id) [1:1 unique]
  ├── claim_workflow_item (claimWorkflowId)
  ├── claim_payment (claimWorkflowId)
  ├── claim_audit_log (claimWorkflowId)
  └── claim_submission (claimWorkflowId) [1:N, Phase R7+]
        ├── claim_workflow_item.claimSubmissionId
        ├── claim_payment.claimSubmissionId
        └── claim_tax_review (claimSubmissionId, versi, jenis) [append-only, 0067: kirim + isi | setujui | kembalikan]

sync_state [checkpoint per modul]
item [cache Accurate items]
customer [cache Accurate customers]
idempotency_log [fingerprint bulk upload; lockId/lockedBy] ── idempotency_override [jejak override Finance]
accurate_write_attempt [klaim tulis Accurate per subjek × generasi] ── accurate_write_attempt_reopen [repost D-15, rilis B]
  (FK melingkar + trigger immutability + REVOKE = DDL manual docs/handover/DDL_ADR004.sql, dijalankan saat deploy)

# Dynamic RBAC (additive — Fase 2/4; user.role & user.permissions TIDAK dihapus)
access_group ──── group_permission (group_id)   [permission_key = "module.action"]
  └──────────── user_group (group_id + user_id)  [akses user = UNION group; is_primary = bintang grup utama, maks. 1/user — S7-0, dibaca mulai S7-1/S7-3]
permission_audit_log [siapa ubah group/permission/user siapa, kapan; dibaca riwayat S7-1]

# Kunjungan luar rute (FK-MSM2; db/migrations/0034_kunjungan_luar_rute.sql sesudah 0033; DDL manual docs/handover/DDL_FK_MSM2.sql SESUDAH DDL_O1.sql, SEBELUM image)
kunjungan_luar_rute [(sales_code, cust_code, principle, tanggal) unik WHERE dibatalkan_pada IS NULL = satu toko luar rute AKTIF per salesman/hari;
  cust_code = customerNo Accurate LENGKAP; konfirmasi menunggu|jks|tidak|sudah_jks (CHECK; jks WAJIB jks_id + hari + pola + dikonfirmasi_pada);
  batal lunak dibatalkan_pada/oleh (CHECK berpasangan, baris jks tidak bisa batal); accapi_app SELECT/INSERT/UPDATE, TANPA DELETE (jejak)]
  └── jks_id -> jks_master.id (tanpa FK; jejak "ditambahkan salesman", jks_master tidak diubah bentuknya) · kunjungan = ao_control_daily (cust_code sama)
  migrate-pg entri "kunjungan_luar_rute (FK-MSM2)" (sudahAda pg_indexes + pg_attribute 4 kolom termasuk dibatalkan_pada; non-pemilik = SKIP sesudah DDL manual)

# NOO toko baru (owner 13 Okt 2026; db/migrations/0035_noo_toko.sql sesudah 0034; DDL manual docs/handover/DDL_NOO.sql SESUDAH DDL_FK_MSM2.sql, SEBELUM image;
#   izin ke grup docs/handover/RBAC_PRESET_NOO.sql SESUDAH image)
noo_toko [id = UUID klien (idempoten); kode NOO-XXXXXXXX unik; status menunggu_spv|menunggu_tax|disetujui|ditolak|terdaftar; 0098: kota, alamat_ktp, mirip, alasan_beda, pajak_*, ditolak_*, kode_outlet unik; DATA PRIBADI nik (16 angka) + foto_ktp
  (nama berkas acak di volume /app/data/private/noo, satu kolom per foto; DISIMPAN SELAMANYA, owner 14 Okt 2026); 7 CHECK (status, isi, pribadi, gps, duplikat — disetujui WAJIB duplikat_dikonfirmasi,
  keputusan, tautan); UNIQUE customer_id WHERE terisi = satu pelanggan satu NOO; indeks nik/no_hp WHERE belum ditolak (cek ganda);
  accapi_app SELECT/INSERT/UPDATE TANPA DELETE; Metabase TIDAK diberi]
  └── kode = kunjungan_luar_rute.cust_code (kunjungan NOO, customer_id NULL; tanpa FK) · customer_id -> customer.id sesudah ditautkan Admin (cabang sama)
  migrate-pg entri "noo_toko (NOO)" (sudahAda pg_indexes idx_noo_customer + pg_attribute 4 kolom)

# Supervisor Review (owner 16 Okt 2026; db/migrations/0036_supervisor_review.sql sesudah 0035; DDL manual docs/handover/DDL_SUPERVISOR_REVIEW.sql SEBELUM image;
#   lalu scripts/backfill-ringkas-faktur.mjs; izin ke grup docs/handover/RBAC_PRESET_SUPERVISOR_REVIEW.sql SESUDAH image)
sales_invoice + salesman_id bigint, qty_total numeric, jumlah_item integer, dpp numeric(18,2) [nullable tanpa default; NULL = rincian belum terbaca; diisi sinkron + backfill]
sales_profile + no_hp text [CHECK sales_profile_no_hp 08… (= noo_toko_pribadi); NULL boleh; diisi Admin di tab Hierarki]
toko_koordinat [cust_code PK = kode JKS; lat/lng NOT NULL, CHECK toko_koordinat_wilayah (lat -11…6, lng 95…141); diperbarui_pada/oleh; accapi_app SELECT/INSERT/UPDATE TANPA DELETE]
  migrate-pg entri "supervisor review (SR-1)" (sudahAda pg_attribute 4 + 1 kolom + pg_constraint 2 CHECK; lock_timeout 5 dtk + hak toko_koordinat bila
    accapi_app ada — produksi PUNYA DATABASE_MIGRATION_URL, jadi DDL manual lebih dulu agar entri ini SKIP dan ALTER tidak bersaing dengan kunci saat deploy)

# JKS Web-LL + dua tipe sales + Item Super (owner 13 Nov 2026; db/migrations/0041_jks_item_super.sql sesudah 0040 = entri migrate-pg "jks web-ll + item super";
#   DDL manual docs/handover/DDL_JKS_ITEM_SUPER.sql SEBELUM image bila tanpa DATABASE_MIGRATION_URL)
jks_master + urutan, kategori, kelas_a, target_toko, omzet_rata, status_jks, sales_sebelum, lokasi_dari [nullable tanpa default; NULL = JKS format lama];
  minggu_pattern + m1..m4 (siklus 4 minggu, constants.ts mingguSiklus) dan hari_kunjungan boleh "Senin, Kamis" (F8) — tanpa DDL
sales_profile + sumber_order text NOT NULL DEFAULT 'accapi' [CHECK sales_profile_sumber_order accapi | principal; nilai awal 'principal' SEKALI saat kolom
  dibuat untuk principle KINO/RECKITT/GODREJ/HEINZ/MOTASA/CUSSONS; diatur Admin di tab Hierarki]
ao_control_daily.invoice_number [dulu tidak dipakai] = nomor order di sistem principal (sales sumber_order principal)
ao_control_daily + checkout_lat, checkout_lng, checkout_accuracy (owner 14 Nov 2026; db/migrations/0042_gps_kunjungan.sql = entri migrate-pg "gps kunjungan";
  DDL manual docs/handover/DDL_GPS_KUNJUNGAN.sql SEBELUM image bila tanpa DATABASE_MIGRATION_URL) [double precision nullable tanpa default; NULL = baris lama;
  GPS check-in + check-out WAJIB di route (lib/form-kontrol/gps.ts); jarak ke toko_koordinat dihitung saat dibaca, tidak disimpan]
toko_koordinat + status text NOT NULL DEFAULT 'fix' [CHECK toko_koordinat_status fix | validasi; radius check-in/check-out 100 m / 150 m (kolom 0042)]
pengajuan_lokasi [(sales_code, cust_code, principle, tanggal, tahap checkin|checkout) unik; titik salesman + akurasi, titik toko + status_titik saat itu,
  jarak_m/radius_m, alasan (CHECK tidak kosong), status menunggu|disetujui|ditolak (CHECK), diputuskan_oleh/pada, catatan_putusan, titik_dipindah;
  ditulis bersama check-in/check-out di luar radius; accapi_app SELECT/INSERT/UPDATE TANPA DELETE (0042)]
item_super [(principle, channel GT|MT|OFFICE [0055; NKA = sisa daftar lama], sales_code '' = semua, kode_barang) unik; kode_lain text[] = varian digabung; peringkat; hitungan bulanan mengganti
  seluruh tabel (DELETE + INSERT satu transaksi); accapi_app SELECT/INSERT/DELETE, TANPA UPDATE]
tawaran_item_super [(sales_code, cust_code, principle, tanggal, kode_barang) unik; ditawarkan NOT NULL, dipesan NULL bila tidak ditawarkan, alasan wajib bila
  tidak dipesan (CHECK); ditulis di transaksi merchandising; accapi_app SELECT/INSERT/UPDATE TANPA DELETE]

# Sales lapangan (owner 22 Des 2026; db/migrations/0055_item_super_accurate.sql, 0056_kunjungan_stok_retur.sql, 0057_sales_lapangan.sql = tiga entri migrate-pg; hanya menambah, CHECK channel item_super dilonggarkan)
omzet_barang_hari [(tanggal, cabang, salesman_id, customer_no, item_no) PK; dpp, qty, faktur, bruto (0061; NULL = dihitung sebelumnya)] + omzet_hari_status [tanggal PK; faktur, tanpa_rincian, sidik = penanda basi]
rencana_kunjungan_hari [(tanggal, sales_code, principle) PK; toko, terjadwal, target] + kpi_pengesahan [id; kode, versi, keputusan, isi] + kpi_terbitan [(periode, ke) UNIQUE; isi, definisi] (0061; dua terakhir append-only)
barang_sementara [id; kode UNIQUE, (principal, kode_principal) UNIQUE selama menunggu] + barang_kemasan [id; item_no, principal, kode_principal, berlaku_sejak] + barang_ganti_nama [id; item_id UNIQUE selama berjalan] 1-n barang_sisa_lama [cek gudang, append-only] (0062)
barang_katalog [item_no PK; principal, jenis] + barang_relasi [(principal, jenis) asal/tujuan + hubungan UNIQUE] + barang_log [append-only] (0062); item.upc_no
ao_control_daily + stok_dicatat_pada, stok_lewat, kondisi_toko, kondisi_catatan, tujuan (0056), petugas_id, petugas_nama (0057; NULL = pemilik rute)
stok_toko_kunjungan + harga_satuan, saran (0056), maks_bulan, cek_* (0078); cek_outlet_kunjungan, retur_kunjungan (0056; + hitung 0078); riwayat_lama (0079, pembelian dan retur sebelum Accurate; hanya dibaca lib/retur/sisa-db)
pengganti_kunjungan [masa <= 30 hari, petugas <> pemilik (CHECK); dicabut_pada]; kalender_kerja [hanya tambah; baris terbaru berlaku; principle '' = semua]
usulan_frekuensi [(sales_code, cust_code, principle, periode) unik; disetujui | ditolak; + diterapkan_pada, tinjau_* (0065)]; tindakan_sales [id; sales_code, temuan, status, putaran, angka_awal/akhir, riwayat; UNIQUE (sales_code, principle, temuan) selama berjalan] (0065); peluang_jual [(periode, kode_toko, principle) unik; status CHECK]
  accapi_app: SELECT/INSERT/UPDATE TANPA DELETE; kalender_kerja SELECT/INSERT

# Operasional manual dan pemulihan (P0.5, owner 23 Des 2026; db/migrations/0058_pemulihan.sql = entri migrate-pg "pemulihan", SEBELUM image; hanya menambah; TANPA tulis Accurate)
kunjungan_susulan [id dari ponsel; langkah jsonb = isi asli; menunggu | disahkan | ditolak], insiden_gangguan [mulai, pulih, ditutup], dokumen_manual [nomor PK MAN-<tgl>-<unit>-<Fxx>-<urut>]
  kunjungan lewat hari / ditolak server -> luring.ts kirimSusulan -> POST /api/form-kontrol/susulan -> TabTindakLanjut SusulanSpv -> putuskanSusulan
    -> lib/form-kontrol/tulis.ts (tulisCheckin/tulisStok/tulisStatus/tulisCheckout; SATU jalur dengan route kunjungan biasa) dengan jam ponsel + petugas = pengirim
    uang: GET /susulan?pelunasan=<id> -> nota-db bacaFakturBayar (Accurate sales-invoice/detail.do, BACA) -> SPV mencentang pelunasan yang berasal dari uang ini -> tagih_nota.diposting (menungguPosting tidak menghitungnya lagi)
  /pemulihan (semua akun, lib/rbac HALAMAN_SEMUA_AKUN; menu profil "Cara manual" ?dari=<halaman>) -> lib/pemulihan/formulir-pdf.ts (F01-F20 di peramban; F01 dari JKS)
    GET|POST /api/pemulihan, /api/pemulihan/foto (pemulihan.isi | periksa | kelola) -> lib/pemulihan/db.ts; foto di data/private/pemulihan
    kandidatDuplikat = faktur, pelunasan, kunjungan, setoran, retur yang mirip (bantuan mencari, bukan keputusan)
  gangguan resmi -> lib/supervisor-review/kontrol.ts order.gangguan (ORDER tanpa faktur = menunggu pemulihan, faktur menyusul <= 3 hari dihitung)

# Jejak pencabutan (audit desain 001 No 6 dan 18, owner 27 Okt 2026; db/migrations/0038_pencabutan_log.sql = entri migrate-pg "pencabutan_log";
#   tanpa DATABASE_MIGRATION_URL jalankan 0038 sebagai role pemilik SEBELUM image: Cabut di dua route butuh tabel ini)
pencabutan_log [append-only: id bigserial, jenis (CHECK invoice_verify_note | order_dupe_ack), kunci, baris_lama jsonb (baris yang dicabut, kunci
  camelCase), alasan (CHECK btrim <> '', server 10..500), oleh (email sesi), waktu; indeks (jenis, kunci, id); tanpa FK; accapi_app SELECT/INSERT
  saja (REVOKE UPDATE/DELETE/TRUNCATE bila role ada)]
  └── ditulis dalam transaksi yang SAMA dengan DELETE invoice_verify_note (Verifikasi balik) / order_dupe_ack (Order Principal)

# Principal resmi (S7-0/S7-2 BL-64; DDL manual docs/handover/DDL_S7_0.sql lalu DDL_S7_2.sql SEBELUM image)
principal [code unik = kode OPC/Klaim, TETAP] ── principal_variant (principal_id + variant_key; '' = varian dasar)
  └──────────── principal_alias [id; alias_norm unik per kelompok: kode Master Barang | nama/label/kode OPC -> principal (+ varian); nilai WAJIB dari normalizer baku lib/principal/normalisasi.ts]
principal_log [append-only (trigger + REVOKE di DDL_S7_2): satu baris per buat/aktif/nonaktif/hapus, transaksi sama dengan perubahannya]
  Riwayat GET /api/principals/{id}/history (riwayatPrincipal) LEFT JOIN "user" ON user.id = principal_log.aktor -> `actorName` per baris (null untuk
  benih:… atau akun yang sudah tidak ada); layar Riwayat menulis nama, id akun hanya cadangan (audit desain 001 No 87).
  API app/api/principals/** (lib/principal/tulis.ts; kontrak docs/handover/S7-2-KONTRAK-PRINCIPAL-API.md): GET daftar/riwayat
  (principles.view), tulis (principles.upload; hapus alias principles.delete) — 409 berkode tanpa menimpa, 503 tanpa trigger penjaga.
  Resolver lib/principal/resolver.ts (ruang WAJIB nama | kode_master_barang; alias saja: cocok | tak_dikenal | ambigu; GET /api/principals/resolve).
  Layar S7b /data-principal (components/principal/*; menu Pengaturan; pagePermissions principles.view; tombol tulis disembunyikan tanpa principles.upload / principles.delete):
  daftar + Object Page (varian, alias, riwayat, Dipakai di = tautan). Rute lama (/principles, /principal-mapping) TIDAK dialihkan (menyusul).
  Laporan + benih: docs/handover/PRINCIPAL_EKSPOR.sql (psql -qAt di VPS, baca-saja -> 1 baris JSON) lalu OFFLINE npx tsx scripts/principal-laporan.mjs
  --dari-json (atau DATABASE_URL langsung, berkas SQL yang sama) -> laporan.md/json + benih.sql (INSERT ... ON CONFLICT DO NOTHING) untuk ditinjau owner.
  Pemakai S7-2b (lib/principal/pemakai.ts): Mapping Principal (PUT/impor/GET/DELETE app/api/principal-mapping/**) + Master Barang
  (createMaster/adapt_legacy) WAJIB principal dikenal alias (400 PRINCIPAL_TIDAK_DIKENAL + saran / 409 PRINCIPAL_NONAKTIF), disimpan dengan
  NAMA RESMI (nama varian | nama principal); kode Master Barang 2 karakter = alias kode_master_barang (400 KODE_MB_TIDAK_COCOK; tanpa kode
  otomatis). Python Master Principle, OPC/Klaim, Finance/SPPD belum beralih (langkah 3–5).
  Master Barang principal baru (owner 29 Des 2026): `lib/master-barang/legacy.ts` `bacaFormFix` membaca Form Master Barang apa adanya (kode dan
  nama ikut form, principal lain dilewati); `engine.ts` menyusun kode 14 karakter dan nama, lalu mencocokkannya dengan form (`FORM_BEDA`, `NAMA_BEDA`);
  `banding.ts` `bandingAccurate` membandingkan dengan semua barang Accurate dan master lain. Temuan nama atau kode dipastikan lewat satu konfirmasi
  3 tahap (`nama`) yang batal bila temuannya berubah; kesalahan pasti menahan finalisasi. Unggah ulang form mengganti barang
  yang kode, nama principal, dan isinya sama; barang lain tetap ada dan kode principal yang terpakai ganda disebut (`KODE_PCPL_GANDA`).
  Satu barang diubah atau dibuang lewat aksi `update_item`; `master_barang.awalan` (0096) = singkatan di depan nama. Barang tidak ditulis ke Accurate.
  Uji: `form.test.ts`, `banding.test.ts`, `master-pg.test.ts`, `tests/fiori-master-lama.spec.ts`.

# Kasir ↔ Incaso (hari kerja, tenggat posting, dan jatuh tempo giro mengikuti kalender_kerja lewat lib/kasir/kalender.ts, 31 Des 2026; K1a BL-59; skema + lib murni lib/kasir/rekonsiliasi.ts; pembaca K1b, UI K2; DDL manual docs/handover/DDL_K1A.sql SEBELUM image; kontrak docs/handover/KASIR-KONTRAK.md)
kasir_setoran [append-only; (tanggal, salesman_kode=ORANG, revisi) unik; revisi n+1 -> revisi n (FK komposit); tunai/transfer/giro >= 0; K2a: giro_nomor/giro_jatuh_tempo, bukti_transfer = nama berkas <uuid>.<jpg|png|pdf>]
kasir_selisih_catatan [append-only; angka pelunasan/setoran saat dijelaskan; '' = Tanpa salesman] · kasir_tak_teralokasi_catatan [append-only; per pelunasan, angka sisa]
kasir_hari_event [append-only; tutup (snapshot.terhalang WAJIB [] — owner T2) | kunci (otomatis 20.00 WITA, boleh terhalang) | buka(alasan >= 15)]
  izin ke grup: docs/handover/RBAC_PRESET_KASIR.sql SESUDAH RBAC_PRESET_BL37.sql (S7-1)
  S7-1b (urutan di header SQL): RBAC_S7_1B_CEK.sql baca-saja -> PK-1 owner (12 Okt: biarkan — KUNCI tidak menulis api_wrapper.*;
  Admin/Fakturist/Manager sudah memegang execute) -> RBAC_S7_1B_KUNCI.sql SEBELUM image -> image ->
  RBAC_S7_1B_PENSIUN.sql SESUDAH image -> CEK ulang (mode cek bawaan = ROLLBACK; terapkan PGOPTIONS='-c rbac.terapkan=1')
  S7-1c (PK-2: tegakkan = kunci lama ∧ baru di Python finance/payments/summary + POST /api/finance/purchase-payment):
  cadangan -> RBAC_S7_1C_KUNCI.sql (mode cek -> terapkan) SEBELUM image -> image (pasangan: lib/rbac/s7-1c-pg.test.ts)
kasir_pelunasan (database_id + pelunasan_id; chequeAmount, metode, last_update) ── kasir_pelunasan_faktur (faktur_id, master_salesman_id, invoice_payment) [cache K1b, TANPA raw_data]
pelunasan_unggah (id; database_id, tanggal, nama_berkas, dibuat_oleh, dikirim_pada, baris jsonb per baris berkas) [jejak /pelunasan, 0046; dibaca hermes_ro]
  masterSalesmanId -> accurate_employee.number -> sales_code_merge (merge, per bulan) -> ORANG; OTHERS dikeluarkan; Σ invoicePayment ≠ chequeAmount -> ember tak teralokasi; cheque uang < 0 -> ember nominal_negatif (K-1 a)
kasir_pelunasan_baca (database_id + tanggal; status berjalan|lengkap|sebagian|gagal, sebab (+hapus_massal), sisa_detail, ditolak, token lease 2 mnt, lengkap_pada, akun_sinkron, penuh_tertunda_pada) [K1b; DDL_K1A -> DDL_S7_2 -> DDL_K1B SEBELUM image; 0031 sesudah 0030]
  pembaca K1b (lib/kasir/baca-pelunasan.ts, identitas SINKRON resolveSyncCredentials; murni lib/kasir/pembaca.ts):
    POST /api/kasir/segarkan {tanggal, penuh?, konfirmasiHapus?} (kasir.view; penuh/konfirmasi = kasir.buka) | GET /api/cron/kasir-pelunasan (CRON_SECRET; hari ini WITA + mundur ke hari kerja sebelumnya; penuh=1 menunggu lease; sedang_dibaca = 202)
      -> lease (INSERT .. ON CONFLICT .. WHERE lease basi) -> sales-receipt/list.do filter transDate (fail-closed pageCount/rowCount) -> detail.do HANYA id baru/lastUpdate beda
         (≤ 4 serentak, 429 -> 2) -> upsert kasir_pelunasan + ganti _faktur per pelunasan (token FOR SHARE) -> hapus id hilang (daftar lengkap saja) -> status
    GET /api/kasir/segarkan?tanggal= (status tanpa Accurate) | muatPelunasanHari(databaseIdSinkron(), tanggal) -> Pelunasan[] untuk K2/K3 (Tutup hanya bila lengkap)
  server K2a (lib/kasir/hari.ts; kontrak KASIR-KONTRAK §8; DDL_K2A = kolom giro_nomor/giro_jatuh_tempo SESUDAH DDL_K1B; 0032):
    GET /api/kasir?tanggal=&orang= (kasir.view) -> [kunci 20.00 belum dicatat? catatKunciOtomatis] -> snapshot REPEATABLE READ: event + setoran + catatan
        + muatPelunasanDalam (cache sinkron) + muatPetaOrang -> rekonsiliasiHari -> bentukJawabanHari (angka Incaso HANYA bila status baca lengkap)
    POST /api/kasir/setoran (kasir.catat; JSON | multipart data+bukti; bacaBadanTerbatas ≤ 6 MB, chunked diputus -> 413) -> uraiSetoran (kolom ≤ Rp 100 miliar)
      -> [bukti: magic bytes, ≤ 5 MB -> normalkanBukti (sharp: gambar -> alfa diratakan putih -> JPEG ≤ 2000 px tanpa EXIF; PDF apa adanya) -> simpanBukti data/uploads/kasir-bukti/<uuid>]
      -> catatSetoran (total hari ≤ Rp 10 triliun sebelum INSERT; CHECK DB giro_wajib/bukti_wajib/form_wajib = jaring kedua)
    POST /api/kasir/jelaskan (kasir.catat) | POST /api/kasir/tutup (kasir.tutup) | POST /api/kasir/buka (kasir.buka) | GET /api/kasir/bukti?id= (kasir.view)
      tulis = transaksiHari: READ COMMITTED -> pg_advisory_xact_lock(hashtextextended('kasir:'||tanggal,0)) -> [tutup: SELECT kasir_pelunasan_baca FOR SHARE]
        -> muatDalam -> pastikanKunci (event kunci 'sistem' bila otomatis_20) -> bolehDiubah/statusHari -> hitung ulang -> INSERT (append-only)
        galat di dalam = rollback (pasti) | galat sesudah callback = 502 TIDAK_PASTI
  UI K2b /kasir (menu Keuangan › Kasir ↔ Incaso; app/(dashboard)/kasir: Kasir.tsx FCL + DialogKasir.tsx + bersama.ts):
    GET /api/kasir (hari) + ?orang= (rincian faktur) -> KPI/daftar orang/ember/non-kas; angka Incaso null = "belum terbaca" (bukan 0)
    Setoran… (JSON | multipart data+bukti) / Jelaskan… / Buka kembali… -> POST route K2a; jawaban PASTI vs TIDAK PASTI menurut §8.2 (bersama.nilaiJawab)
    Tutup hari… -> [!segarUntukTutup] POST /api/kasir/segarkan berulang (jeda 6 dtk, maks 20, Batal) -> GET -> dialog hanya bila penghalang kosong -> POST tutup {sidik}
    tidak pasti -> muat ulang + banding revisi/penjelasan/event, tanpa ulang otomatis; lewat kunciBerikutnya -> muat ulang sendiri
  P0.4 tahap 3 (owner 22 Des; kontrak KASIR-KONTRAK §10; 0053_kasir_tiga_sumber.sql SEBELUM image):
    muatDalam + ao_control_daily tertagih (laporan Sales) -> denganPenagih (uang ikut Sales yang melapor) -> rekonsiliasiHari tiga sumber
    setoran per kejadian: kasir_setoran.rincian (lib/kasir/kejadian.ts); `ganti` = koreksi satu kejadian, tanpa `ganti` = menambah
    kasus: tutupHari / cron kasir-pelunasan (perbaruiKasus) -> lib/kasir/kasus.ts rencanaKasus -> kasir_kasus + kasir_kasus_event (append-only)
    GET|POST /api/kasir/kasus (IZIN_KASUS_KASIR; tindak = pelunasan.kirim untuk Incaso, finance.update untuk Finance, kasir.buka keduanya) -> layar /kasus-kasir
  P0.4 tahap 4A daftar giro (owner 22 Des; kontrak KASIR-KONTRAK §11; 0054_giro.sql SEBELUM image):
    pembaca: detail.do chequeNo/chequeDate -> kasir_pelunasan.cheque_no/cheque_date (BANK_CHEQUE; baris lama dibaca ulang cron malam, tanggalBacaGiro)
    GET /api/kasir/giro (IZIN_KASUS_KASIR) -> lib/kasir/giro-db.ts muatLembar (kasir_pelunasan + kasir_setoran.rincian + ao_control_daily tagih) -> lib/kasir/giro.ts susunGiro
    POST /api/kasir/giro (disetor = kasir.catat; cair/ditolak = finance.update; kasir.buka semua) -> tandaiGiro -> giro_event [+ kasus giro_ditolak]
    ditolak -> lib/form-kontrol/nota-db.ts menungguPostingFaktur mengeluarkan bagian giro itu (nota ditagih lagi). TANPA tulis Accurate. Layar /giro
  P0.4 tahap 4B penutupan hari bertingkat (owner Q124, Q125, Q277, Q580, Q581, Q584, Q1090; kontrak KASIR-KONTRAK §12; 0066_tutup_hari.sql SEBELUM image):
    GET /api/tutup-hari[?tanggal=|?jumlah=1] (IZIN_TUTUP_HARI) -> lib/kasir/tutup-hari-db.ts (muatDalam + ao_control_daily check-in/out + form_tagihan_nota + tutup_hari_event)
        -> lib/kasir/tutup-hari.ts susunBagian: Sales (dihitung), Kasir (kasir_hari_event), Incaso, Finance, Accounting (pernyataan petugas); jumlah null = belum terbaca, bukan nol
    POST /api/tutup-hari (selesai/ajukan = petugas bagian; setuju = kasir.buka dan bukan pengaju; sidik basi = 409) -> transaksiHari (kunci yang sama dengan Kasir) -> INSERT tutup_hari_event
        setuju untuk Kasir = bukaDalam di transaksi yang sama. Sales selesai sendiri -> dicatat cron kasir-pelunasan (catatSalesSelesai). TANPA Accurate. Layar /tutup-hari (tautan di /kasir); tile Beranda tutupHari (kasir.buka, pelunasan.kirim, finance.update, kasir.tutup_accounting)
  K3 tile Beranda Kasir (profil kasir saja, ★ grup utama; kontrak KASIR-KONTRAK §9; lib/kasir/ringkasan.ts):
    GET /api/kasir/ringkasan?tanggal= (kasir.view, BACA-SAJA: tanpa Accurate, tanpa catat kunci otomatis) -> muatDalam (muatan sama dengan GET /api/kasir)
        + event Tutup jendela (hari ini + 7 hari kerja) -> bentukRingkasan: selisih (orang + ember belum dijelaskan), belumSetor, hariBelumDitutup (statusHari.sebab != tutup)
        Incaso belum lengkap -> selisih/belumSetor null -> tile "belum terbaca" (lib/beranda.ts SOURCES.kasir.valid wajib; bukan 0, bukan semua beres)
```

**Status Lifecycle offBatch:**
`Draft -> Submitted to SM -> [Returned by SM] -> Approved by SM -> Claim Approved -> Ready for OM -> Approved by OM -> Waiting Payment -> Partial Paid -> Paid -> [Cancelled / Cancelled by OM]`

**Status Lifecycle claimWorkflow:**
`Draft -> In Progress -> Submitted -> Paid -> Partially Paid -> Closed / Overpaid`

**Rekapan Nota (modul baru):**

```
rekap_upload ──── wave_line_pool (upload_id)      [sumber baris nota, dari export Accurate]
nota_kanvas [penanda manual; berkunci no_nota, selamat dari upload ulang]

wave ──── wave_assignment (wave_id)               [uq_nota_aktif: 1 nota = 1 penugasan aktif]
  │        └─ FK komposit (wave_id, wave_tipe) -> wave(id, tipe)
  │           + CHECK snap_kanvas = (wave_tipe = 'kanvas')
  ├──────── wave_pick_group (wave_id + pick_group_id)
  ├──────── wave_exception (wave_id)
  └──────── wave_event (wave_id)                  [append-only audit trail]

pick_group ──── pick_group_member (pick_group_id)
  dimensi: outlet_all | outlet_gdi | area | volume | jenis_produk | sirup
  17 grup di-seed migrasi; grup `jenis_produk` di-upsert dari data tiap upload

Kolom tambahan pada tabel existing (aditif):
  item.isi_per_karton, item.satuan_besar
  customer.area, customer.grup_all, customer.grup_gdi, customer.alamat
    (alamat WAJIB: Kel./Kec. di dalamnya adalah satu-satunya sinyal mesin usulan area.
     Cache Accurate tidak membawanya -> diisi dari `Master Area Heinz` saat impor master,
     lalu dijaga segar dari alamat yang ikut tiap baris nota saat upload.)

Parameter di app_setting (tabel existing, bukan tabel baru):
  rekapan.ambang_pareto_karton    = 50
  rekapan.baris_per_lembar_faktur = 13
  (rekapan.area_dikecualikan masih ada di tabel tetapi TIDAK dibaca lagi sejak 19 Okt 2026)

Status Lifecycle wave:
  Draft -> Released -> Confirmed / Cancelled
  (Released boleh jalan dengan exception open; Confirmed tidak, selama ada KONVERSI_* open)
```


### Migrasi & Seed

| File | Fungsi |
|---|---|
| `db/migrations/` | Output drizzle-kit (SQL migration files) |
| `scripts/uji-pg.mjs` | Menjalankan semua uji yang butuh Postgres (`npm run test:pg`, CI `uji-database`); uji dilewati = gagal. Uji yang mengatur hak peran didaftarkan di `SENDIRI` supaya jalan sendirian. |
| `scripts/seed-rbac-presets.ts` | Sinkron preset Dynamic RBAC termasuk `manage_hierarchy` dan Laporan Harian + backfill user_group (`node --experimental-strip-types`) — PostgreSQL; MENGGANTI izin grup preset (izin manual via UI hilang), wajib `RBAC_PRESET_SYNC=reset-preset-groups` |
| `db/migrations/0002_rekapan_nota.sql` | DDL modul Rekapan Nota (10 tabel + 6 enum + kolom item/customer) + seed 17 pick_group & 3 app_setting; idempoten |
| `scripts/apply-rekapan-migration.mjs` | Terapkan 0002 ke PostgreSQL LOKAL dalam satu transaksi (guard hostname; produksi manual dengan role ber-DDL) |
| `scripts/bandingkan-rekapan-excel.ts` | Kriteria lulus Fase 3: adu hasil AccAPI vs `Paste Data Sore` PER SKU PER GRUP (bukan grand total). Selisih wajib punya sebab yang dibuktikan ke DB; kalau tidak, exit 1. `npx tsx scripts/bandingkan-rekapan-excel.ts --wave <id>` |
| `scripts/import-rekapan-master.mjs` | Impor sekali `Konversi`/`Master Area Heinz`/`Pemisah` dari workbook ke item & customer; melaporkan yang tidak cocok, tidak menelannya |
| `scripts/sync-insentif-hierarchy.mjs` | Upsert assignment SPV→Sales dan SM→SPV dari target periode terbaru; tidak menebak identitas akun login |

### Output & Runtime Artifacts

| Path | Isi |
|---|---|
| `sqlite.db` | Snapshot/sumber migrasi dan rollback SQLite lama; bukan runtime route Next.js setelah D4 |
| `runtime/off-program-control/` | PDF pengajuan OPC |
| `runtime/claim-workflow/` | PDF surat klaim, ringkasan, kwitansi per berkas; dihapus saat isi/No Claim berkas berubah atau kembali ke draf |
| `runtime_logs/` | Log runtime (dipakai Python backend) |
| `data/uploads/kasir-bukti/` | Bukti setoran Transfer Kasir (K2a; `<uuid>.<jpg\|png\|pdf>`, volume data frontend, retensi permanen — cron cleanup-uploads tidak menyentuh) |
| `webhook_events.log` | Log event webhook Accurate (append-only) |

---

## External Integrations

| Service | Tipe | Modul Pemangil |
|---|---|---|
| **Accurate Online ERP** | REST API (OAuth2, Bearer token) | `lib/sync.ts`, `app/api/proxy/route.ts`, `app/api/auth/callback/route.ts` |
| **Accurate Webhook** | Inbound HTTP POST (IP whitelist) | `app/api/webhook/accurate/route.ts` |
| **Puratos SalesSync** | Outbound HTTP POST multipart (form login, tanpa TLS) | `lib/puratos/jalankan.ts` <- `app/api/cron/puratos-harian/route.ts` |
| **SMTP Email** | Outbound (nodemailer) | `lib/email.ts` <- `lib/auth.ts` (reset/verifikasi) |
| **Elasticsearch** (opsional) | REST search index | `lib/off-program-control/search.ts` <- `app/api/off-program-control/batches/route.ts` |
| **SumoPod AI / OpenAI** (opsional) | LLM/OCR API | `python_backend/main.py` (validator + dokumen) |

---

## Insentif Sales — Kalkulasi Insentif

> Diperbarui 2026-08-28 (audit modul kedua, 4 agent paralel). Temuan lengkap:
> [docs/handover/AUDIT_INSENTIF_SALES_2026-08-28.md](docs/handover/AUDIT_INSENTIF_SALES_2026-08-28.md).
> Sebelumnya tertulis "MT belum ada aturan insentif" dan "SPV belum di-wire" — keduanya sudah tidak benar.
>
> **Diperbaiki 19 Okt 2026 (BL-26):** `getScopeForUser` kini fail-closed: tanpa izin kelola dan tanpa `hierarchyRole` = cakupan kosong, Dashboard menampilkan "belum ditautkan" (C3).
>
> **Belum diperbaiki (menunggu persetujuan, lihat dokumen audit):** filter Principal/Cabang mengubah
> nominal mix (C1); default demo `NESTLE`/`BANDUNG` masih dipasang klien di `page.tsx:1250` sehingga
> M10 terbuka lagi untuk jalur upload Excel (C2); dan 4 endpoint uang tanpa row-level scope pada jalur tulis.

### Peta layer (trace-by-flow)

| Layer | Lokasi |
|---|---|
| **Entry point UI** | `app/(dashboard)/insentif-sales/` — rute server tipis (`page.tsx`, `saya/`, `pembayaran/`, `data-periode/`, `support/`, `pengaturan/`) → klien `Dashboard`, `Saya`, `Pembayaran`, `DataPeriode`(+`Kualitas`), `Support`, `Pengaturan`(+`Hierarki`); kerangka `Rangka.tsx`, rincian/PPh bersama `Rincian.tsx`; halaman per izin di `lib/insentif-ui.ts` (`HALAMAN`), peran dari `lib/insentif-akses.ts`. `?view=sm|spv|sales|finance|admin` lama dialihkan |
| **Handler/route** | `app/api/insentif-sales/*/route.ts` (20 route, daftar di bawah) |
| **Hitungan sebulan** | `lib/insentif-hitung.ts` (dipakai tiga route dashboard dan `lib/gaji/insentif.ts`, supaya nilainya selalu sama) |
| **Business logic (pure)** | `lib/insentif-sales-calc.ts` (GT), `lib/insentif-mt-calc.ts` (MT), `lib/insentif-spv-calc.ts` (SPV), `lib/insentif-sm-calc.ts` (SM), `lib/insentif-value-source.ts`, `lib/sales-code-merge.ts`, `lib/insentif-payee.ts`, `lib/excel-date.ts` (tanggal Excel, anti geser 1 hari) |
| **Setelan aturan** | `lib/insentif-settings.ts` + tabel `app_setting` — ambang Target AO GT/TT (`fixed240` \| `file`) + pengecualian **per baris per periode** (key `insentif_ao_file:YYYY-MM`, daftar `KODE\|PRINCIPAL`; tombol "Pakai target file" di tabel Input Support Principle → `PATCH /api/insentif-sales/targets/ao-file`, izin `upload_target` + cakupan tim) + principal yang tetap dihitung untuk **SPV** walau semua sales bawahannya `principle` (key `insentif_spv_ikut:YYYY-MM`, daftar `NAMA SPV|PRINCIPAL`; tombol di panel Input Support Principle - SPV → `PATCH /api/insentif-sales/spv-ikut`, hanya izin lihat-semua; dibaca `spv-dashboard` → `calculateInsentifSPV(…, ikutPaksa)`), daftar cabang NILAI_JUAL, daftar SM berhak, dan **semua konstanta uang** (`lib/insentif-konstanta.ts`, key `insentif_konstanta`: pool & bobot GT/MT, ambang bayar, ambang IA MT, rate SPV, strata SM, tarif PPh). Diubah lewat `PATCH /api/insentif-sales/settings` (izin `manage`) dari panel Admin → "Konstanta skema insentif". Gagal baca: dashboard (`getKonstanta`) jatuh ke bawaan `DEFAULT_KONSTANTA`; jalur tulis memakai `readKonstanta`/`readKonstantaVersi` yang MELEMPAR (AM-020), dan `GET settings` melabeli `konstantaSumber: "gagal_baca"` sehingga editor Pengaturan terkunci. Versi (AM-045): `konstantaVersi` = `updatedAt` ISO; `PATCH` konstanta wajib membawanya (tanpa → 400, beda → 409 `KONSTANTA_BERUBAH`, tulis bersyarat pada isi yang dibaca). Fungsi kalkulasi menerimanya sebagai parameter `k`, tanpa `k` memakai bawaan. |
| **Data access** | `lib/insentif-sales.ts` (`getTargetsForPeriod`, `computeMtdProgress`, `computeMtdByPrinciple`, `getMergeMap`), `lib/insentif-hierarchy-scope.ts` (row-level scope) |
| **Parser Excel** | `lib/insentif-sales-excel.ts` (`parseTargetExcel`), agregasi closing di browser (`page.tsx`) |
| **DB** | `sales_targets`, `sales_daily_progress`, `incentive_support`, `spv_support`, `incentive_payments`, `incentive_tiers`, `sales_code_merge`, `spv_sales_assignment`, `sm_spv_assignment`, `spv_sales_claim_request`, `app_setting` |

Route: `dashboard`, `spv-dashboard`, `sm-dashboard`, `progress`, `targets`, `targets/template`,
`support`, `spv-support`, `payments`, `payments/[id]`, `tiers`, `code-merge`, `spv-mismatch`,
`settings`, `unmatched`, `hierarchy/{spv-sales,spv-sales/requests,sm-spv,user-identity,my-identity}`.

**Aturan yang berubah sejak 2026-08-26:**
- **SPV: ambang 100% per principal.** `spvMultiplier` (`lib/insentif-spv-calc.ts`) menggantikan
  `percentageMultiplier`: di bawah 100% principal itu Rp 0, ≥100% dibayar rate penuh. Principal yang
  gagal target tetap dihitung sebagai principal yang dipegang. Fungsi terpisah dengan sengaja —
  berbagi dengan Sales/MT berarti mengubah aturan SPV ikut mengubah nominal Sales.
- **Target EC/AO/IA `sales_targets` kini `double precision`** (file target nyata berisi 204,8).
  `achieved_ec/ao/ia` di `sales_daily_progress` **masih `integer`** — risiko yang sama belum ditutup.
- **Target IA adalah rata-rata per outlet**, bukan total. Jangan dibagi lagi dengan target AO;
  `lib/insentif-mt-calc.ts` membandingkan `realisasi_ia/realisasi_ao` langsung ke `target_ia`.
- **Ambang AO GT/TT bisa dipindah** antara 240 dan Target AO file lewat setelan di atas.

### Empat skema insentif, dipisah peran + channel

| Skema | Berlaku | Logic | File |
|---|---|---|---|
| **GT/TT** — 2 KPI: AO 70% + Value 30%, pool konstanta | channel `GT`/`TT` | `computeExclusive` / `computeMix` | `lib/insentif-sales-calc.ts` |
| **MT** — 4 KPI bobot nominal: VALUE 350rb, EC 150rb, OA 150rb, IA 350rb | channel `MT` | `calculateInsentifMT` | `lib/insentif-mt-calc.ts` |
| **SPV** — murni Value, rate per principal | per `spv_name` | `calculateInsentifSPV` | `lib/insentif-spv-calc.ts` |
| **SM** — murni Value, strata FLAT (nominal, tidak dikali %) | per `sm_name`, whitelist | `calculateInsentifSM` | `lib/insentif-sm-calc.ts` |

**GT/TT:** pengali `<0.90→0`, `0.90–1.00→aktual`, `>1.00→cap 1.00`. Target AO konstan **240**
(khusus GT, bukan kolom AO target). Distributor bayar = `konstanta − total_support` (floor 0),
split 70/30 × pencapaian. Exclusive 1jt; mix n=2→1jt, 3→1.2jt, 4→1.4jt, 5→1.5jt, **n>5 cap 1.5jt**.
Value mix global dialokasikan proporsional `target_value` per principle.

**MT:** target OA diambil dari kolom AO file target per baris (bukan 240). **IA dinilai per outlet**
(`realisasi_ia / realisasi_ao` dibanding `target_ia`) — asumsi yang belum dikonfirmasi user.
MT mix memakai KONSTANTA_MIX milik GT, pool dibagi rata.

**SPV:** rate n=1 → flat 1.5jt; n=2..6 → `200rb + 1.2jt/n`; **n>6 DITAHAN 400rb** (tidak turun lagi).
Principal valid = minimal 1 baris sales bawahan berstatus skema. Support principle SPV yang
**LEBIH DARI** rate mengeluarkan principal itu dari hitungan n (pengecualian serentak, `resolveValidSet`).
Support sebagian → distributor bayar `rate − support`.

**SM:** `<90%→0`, `90–99,99%→1.5jt`, `100–109,99%→2.5jt`, `≥110%→3.5jt`. Whitelist
`SM_BERHAK_INSENTIF = ["HENDRIK"]` (substring, case-insensitive). **Semua status principal
dihitung, termasuk `principle`/ENERGIZER** — beda dari GT/MT/SPV. Baris `_OFFICE` dibuang
(`isOfficeRow`), dipakai juga oleh `spv-dashboard`.

### Acuan Value & normalisasi input

- `lib/insentif-value-source.ts` — default **DPP**; cabang **VINDA, KINO NON FOOD, MIX NON FOOD**
  pakai **NILAI_JUAL**. Jebakan yang dijaga test: `MIX FOOD` ≠ `MIX NON FOOD`, `KINO` ≠ `KINO NON FOOD`.
- `lib/sales-code-merge.ts` — pergantian orang meninggalkan 2 kode dengan prefiks rute sama.
  Penggabungan **tidak pernah otomatis**: keputusan `gabung`/`pisah` per periode di `sales_code_merge`,
  diterapkan saat agregasi MTD (`foldMerged`), jadi bisa diubah tanpa upload ulang.
- `AO`/`EC`/`Item Aktif` di file closing adalah **flag 0/1 per baris transaksi** → **SUM**, bukan MAX
  (diperbaiki di `5320b79`). Upload sudah mengagregasi per `(salesCode, principle, branch, tanggal)`
  di browser, POST `progress` idempoten per `(salesCode, principle, periode)`.

### Status Insentif & Tipe Sales

`status_insentif` ∈ `distributor_principle` (default) | `distributor` | `principle`.
Untuk GT/MT/SPV hanya 2 pertama ikut skema (`isSchemePrincipal`); `principle` (mis. ENERGIZER)
tidak dihitung. SM mengabaikan aturan ini. `tipe_sales` ∈ `mix` | `exclusive`.
Keduanya divalidasi di route lewat `normalizeStatus` / `normalizeTipe` (trust boundary → 400).

### Support

| Tabel | Untuk | Route | Kunci |
|---|---|---|---|
| `incentive_support` | Sales (GT & MT) | `/api/insentif-sales/support` | `salesCode + principle + period` |
| `spv_support` | SPV | `/api/insentif-sales/spv-support` | `spvName + principle + period` |

Support SPV **tidak bisa diturunkan** dari support sales (rasionya beda per principal) → input manual.
SM belum punya konsep support.

### Pembayaran (Finance)

`incentive_payments`, kunci upsert `sales_code + principle + period`. **SPV & SM dititipkan ke tabel
yang sama** lewat prefiks `sales_code`: `SPV:<nama>` / `SM:<nama>`, `principle` = `-`
(`lib/insentif-payee.ts` — `payeeCode` / `parsePayee` / `PAYEE_PRINCIPLE_ALL`). Tidak ada migrasi DB.
`GET /payments` menerima `month` **opsional** — tanpa `month` = seluruh tahun (dipakai strip 12 bulan).
UI Finance memakai key seleksi `salesCode::principle`, memproses dengan `Promise.allSettled`,
mempertahankan pilihan yang gagal, dan membedakan error API dari status `belum`.

### ⚠ `sales_daily_progress` punya DUA penulis — cakupan hapus sudah disamakan, sisanya belum

Cakupan DELETE kedua penulis sekarang **identik**: per `(salesCode, principle, periode, TANGGAL)`
(C1/M13 selesai). Akibatnya keduanya tidak lagi saling menghapus — mereka **berdampingan** dalam satu
periode, dan itu memunculkan masalah yang berbeda:

| Penulis | Isi `spv_name`? | Periode diturunkan dari |
|---|---|---|
| `app/api/insentif-sales/progress/route.ts` (upload closing, agregasi di browser) | ya (kolom GOLONGAN) | **dropdown UI**, bukan dari `date` — risiko salah bulan |
| `lib/laporan-harian/ingest.ts` (dipanggil `app/api/laporan-harian/upload/route.ts`) | **tidak** — NULL | dari `date` (python backend) |

Konsekuensi yang masih terbuka: baris dari Laporan Harian tak pernah muncul di `/spv-mismatch`
(`isNotNull(spvName)`), jadi panel itu melaporkan "0 ketidaksinkronan" untuk jalur yang justru dipakai
bersamaan. Dan tabel ini **tidak punya UNIQUE index**, sehingga retry upload setelah 502 bisa
menggandakan realisasi tanpa error (audit 2026-08-28, H5).

`maxDuration = 300` sudah dipasang di `POST /targets` dan `POST /progress`. Yang belum: keduanya masih
mengeksekusi satu statement per baris di dalam satu transaksi (~2.000 DELETE per upload closing).

**Upload ulang periode lama: HAPUS DULU.** `lib/excel-date.ts` (2026-08-27) memperbaiki tanggal yang
sebelumnya tersimpan mundur satu hari. Untuk file yang sama, `date` yang dihasilkan sekarang berbeda,
jadi upload ulang **menambah** alih-alih menimpa. Juli & Agustus 2026 sudah dihapus manual; Juni 2026
masih memuat 6 baris dari jalur lama.

### Prinsip WAJIB: data insentif diperlakukan seketat data Finance

Ditetapkan 2026-08-28. Ini bukan preferensi, ini standar penerimaan untuk setiap perubahan di modul ini.

1. **Row-level & column-level filter berbasis kepemilikan.** Sales/SPV/SM hanya boleh melihat data
   miliknya/timnya. Filter WAJIB berada di layer service/query (`getScopeForUser`), **bukan** di UI.
   Filter yang hanya menyembunyikan di layar adalah bug keamanan, bukan fitur.
2. **Least privilege per peran.** Siapa menghitung ulang, siapa meng-approve/menandai lunas, siapa
   hanya melihat — dibedakan permission, bukan satu peran generik.
3. **Audit trail untuk setiap perubahan angka**: siapa, kapan, **sebelum/sesudah**. Kolom
   "penulis terakhir" tidak memenuhi ini karena nilainya ditimpa. Modul lain sudah punya polanya
   (`offAuditLog`, `claimAuditLog`, `kontrolAuditLog`, `permissionAuditLog`); insentif belum.
4. **Agregat tidak boleh bisa di-drill-down** jadi angka personal orang lain tanpa otorisasi. Endpoint
   realisasi + support yang tak ter-scope memungkinkan rekonstruksi manual meski dashboard sudah
   memfilter — itu tetap pelanggaran.
5. **Filter harus konsisten di SEMUA entry point**, termasuk rekap, export, dan cetak. Celah paling
   umum: benar di endpoint dashboard, lupa di endpoint rekap. Di modul ini celahnya adalah
   `GET /payments`.

Status kepatuhan per endpoint: lihat tabel di
[AUDIT_INSENTIF_SALES_2026-08-28.md](docs/handover/AUDIT_INSENTIF_SALES_2026-08-28.md) bagian
"Filter data setara Finance".

### Alur end-to-end

```
Excel target (parseTargetExcel)  ─┐
                                  ├─> POST /targets ──> sales_targets
Excel closing (agregasi browser) ─┴─> POST /progress ─> sales_daily_progress
                                                            │
        getTargetsForPeriod + computeMtdProgress/ByPrinciple │ (+ getMergeMap → foldMerged)
                                                            ▼
   GET /dashboard (GT+MT per sales) · GET /spv-dashboard · GET /sm-dashboard
                                                            │
        Finance input support (incentive_support, spv_support)│
                                                            ▼
                        POST /payments (Sales + SPV + SM) ─> incentive_payments
```

### Self-check (semua pure, tanpa DB)

```bash
for t in insentif-sales-calc insentif-mt-calc insentif-spv-calc insentif-sm-calc insentif-konstanta insentif-pph \
         insentif-payee insentif-value-source sales-code-merge; do
  node --experimental-strip-types lib/$t.test.ts
done
```

Typecheck/lint lokal di working dir **tidak bisa dipercaya** (`.next/dev/types/routes.d.ts` bisa
terpotong dan membuat `tsc` berhenti sebelum memeriksa kode asli). Verifikasi wajib di worktree
bersih; acuan: lint **255 warning, 0 error**, `tsc --noEmit` exit 0.

### Hierarki SM → SPV → Sales (Bagian C — aktif sebagai override/fallback)

Tabel additive di `db/schema.ts`: `spvSalesAssignment` (`sales_code` UNIQUE → `spv_name`) dan `smSpvAssignment` (`spv_name` UNIQUE → `sm_name`). Key masih teks bebas (bukan FK ke `user.id`) — konsisten dgn `sales_targets.spv_name`/`sm_name` yang sudah ada, karena SPV/SM belum tentu punya akun login.

- CRUD: [/api/insentif-sales/hierarchy/spv-sales](app/api/insentif-sales/hierarchy/spv-sales/route.ts), [/api/insentif-sales/hierarchy/sm-spv](app/api/insentif-sales/hierarchy/sm-spv/route.ts). GET pakai `insentif_sales.view`; POST/DELETE pakai **`insentif_sales.manage_hierarchy`**, terdaftar di registry dan preset Admin/Admin Sales.
- UI: `HierarchyAssignmentSection` di `AdminView` (page.tsx) — 2 mini-form assign + list + hapus.
- Dashboard SPV dan row-level scope membaca assignment sebagai override, lalu fallback ke `sales_targets.spv_name/sm_name`. `scripts/sync-insentif-hierarchy.mjs` mengisi assignment awal dari target terbaru secara idempotent.
- Akun login dapat ditautkan melalui `user.hierarchyRole/hierarchyName`; null berarti belum discoping. Link akun tetap manual agar nama SPV/SM tidak ditebak.
- Dashboard utama menerima periode `month/year` dari URL dan menyediakan input bulan; pace historis=100%, masa depan=0%, bulan aktif mengikuti hari kerja berjalan.

---

## History Penjualan (Sales History)

Halaman browse riwayat penjualan dari data **Data_Penjualan** internal (2022-2025, jutaan baris item) plus mapping customer. Cascade aktif: **Tahun -> Principal -> Customer/Toko**; hanya referensi **INV/** yang ditampilkan (RJN/SRT dikeluarkan). **No Faktur** tampil sebagai row tabel faktur, lalu klik row membuka detail transaksi dengan qty+satuan dan diskon ganda (%/Rp).

**DB terpisah:** `sales-history-inv.db` (env `SALES_HISTORY_DATABASE_URL`, default `file:sales-history-inv.db`) - diisolasi dari `sqlite.db` ERP agar backup ERP tetap ramping. Tabel:
- `sales_history_item` (flat, 1 row/item dari `Data_Penjualan/**.xlsx`, termasuk qty+satuan), index `referensi`/`tanggal`/`customer_nama`/`source_file`.
- `customer_map` (kode -> nama, alamat, kota) dari `Mapping_Customer.xlsx` (sumber otoritatif nama/alamat). Kolom `region`/`npwp` dibuang 2026-06-27 (tak dipakai di kode mana pun; backup `sales-history-inv.db.bak`).
- `invoice_map` (referensi=NO_NOTA -> kode_cust, principal, tanggal) dari `Data_Penjualan/**.xlsx`, kolom `salesman` dibuang 2026-06-27 (tak dipakai), index `principal`/`kode_cust` plus composite `principal+kode_cust`, `principal+tanggal`, `kode_cust+tanggal`, `kode_cust+principal+tanggal`, `tanggal+principal`, dan `tanggal`.

Full rebuild besar memakai `scripts/build-sales-history-staging.mjs`: strategi latest-wins dari file mtime terbaru ke terlama, filter hanya `INV/`, skip referensi lama yang sudah muncul di file terbaru, lalu create index di akhir. `scripts/import-sales-mapping.mjs` tetap ada untuk incremental/backfill kecil dan opsional Elasticsearch, bukan jalur utama rebuild penuh.

**Cascade penuh:** Tahun -> Principal -> Customer/Toko -> tabel faktur -> detail. Dropdown bersumber dari `invoice_map`/`customer_map` (kecil, terindeks); seluruh read path membatasi `referensi LIKE 'INV/%'`. Tabel faktur membaca `invoice_map` + agregat `sales_history_item`; detail item dari `sales_history_item` hanya saat 1 faktur dipilih. Filter tahun memakai range `tanggal >= yyyy-01-01 AND tanggal < yyyy+1-01-01`, bukan `substr()` di WHERE, agar index tanggal tetap efektif. Join: `sales_history_item.referensi` = `invoice_map.referensi` = `NO_NOTA` (`INV/2401/AB0001`). Nama/alamat customer dari `customer_map` (data penjualan tidak ter-update). Search produk memakai Elasticsearch index `ELASTICSEARCH_SALES_HISTORY_INDEX` bila tersedia; fallback lokal memakai SQLite `LIKE` page refs tanpa count exact dan menandai `totalApproximate`.

| File | Fungsi Utama | Peran |
|---|---|---|
| `lib/sales-history/parse.ts` | `parseEfakturLines`, `splitCsvLine`, `parseFkContext`, `parseOfItem`, `parseIdrDate` | Parser pure CSV e-Faktur (FK/FAPR/OF). FAPR=penjual dan baris legenda di-skip. Self-check: `node --experimental-strip-types lib/sales-history/parse.ts` |
| `lib/sales-history/db.ts` | `salesDb`, `salesClient`, `salesHistoryItem`, `customerMap`, `invoiceMap`, `ensureSalesHistorySchema` | Klien libsql + Drizzle DB terpisah; schema idempotent (CREATE IF NOT EXISTS) |
| `lib/sales-history/service.ts` | `getSalesHistoryDatabaseStatus`, `listSalesHistoryYears`, `listSalesHistoryPrincipals`, `listSalesHistoryCustomers`, `listSalesHistoryInvoices`, `listSalesHistoryItems` | Service backend DB Sales History: status, cascade, tabel faktur, detail item, pagination, fallback SQLite product search |
| `lib/sales-history/search.ts` | `searchSalesHistoryRefsWithElasticsearch`, `ensureSalesHistoryElasticsearchIndex`, `bulkIndexSalesHistoryDocuments`, `getSalesHistoryElasticsearchStatus` | Adapter product search + backend indexing Elasticsearch via REST; **dormant** bila `ELASTICSEARCH_URL` unset → jatuh ke fuzzy SQLite |
| `lib/sales-history/fuzzy.ts` | `damerau`, `wordMatches`, `resolveFuzzyProduct`, `invalidateProductVocabulary` | Fuzzy product search toleran-typo (Damerau-Levenshtein di kamus nama unik ~11rb) pengganti Elasticsearch; dipakai `service.ts` via IN-clause berindeks. Self-check: `node lib/sales-history/fuzzy.ts` (#5) |
| `app/api/sales-history/route.ts` | `GET` | Root status backend: kesiapan DB, count customer/faktur/item, tahun, dan status Elasticsearch. Guard `sales_history.view` |
| `app/api/sales-history/import/route.ts` | `POST` | Impor CSV streaming (memori terbatas), idempotent per `source_file`; membuang salinan Accurate untuk faktur yang sama. Nama berkas `accurate` ditolak. Guard `sales_history.manage` |
| `lib/sales-history/accurate.ts` | `fakturKeHistory`, `namaPrincipal` | Pemeta murni faktur Accurate (`sales_invoice.raw_data` detail.do) -> baris History; principal = `charField1` master barang; ADNA SENTRAL NIAGA -> GUMINDO BOGAMANIS. Uji: `lib/sales-history/accurate.test.ts` |
| `app/api/cron/sales-history-accurate/route.ts` | `GET` | Cron (CRON_SECRET): salin faktur INV Postgres -> SQLite History, kursor keyset `(synced_at,id)` di tabel `sync_cursor`; `source_file='accurate'`; faktur yang sudah punya baris berkas closing/CSV dilewati. Jadwal 05.45 dan 18.45 WITA; ditulis per 50 faktur, hapusnya lewat `HAPUS_SALINAN`, karena SQLite ini menahan seluruh web selama menulis. Tidak menulis ke Accurate |
| `app/api/sales-history/years/route.ts` | `GET` | Daftar Tahun (cascade L1) dari invoice_map. Guard `sales_history.view` |
| `app/api/sales-history/principals/route.ts` | `GET` | Daftar Principal (cascade L2), opsional filter tahun. Guard `sales_history.view` |
| `app/api/sales-history/customers/route.ts` | `GET` | Customer per Tahun/Principal (cascade L3), join customer_map (nama/alamat fresh). Guard `sales_history.view` |
| `app/api/sales-history/search-index/route.ts` | `GET`, `POST` | Backend operasional Elasticsearch: status index dan bulk indexing cursor-based dari `sales-history-inv.db`. Guard `sales_history.manage` |
| `scripts/build-sales-history-staging.mjs` | script | Full rebuild DBA-grade: latest-wins, filter hanya `INV/`, skip duplikat lama sebelum insert item, lalu create index di akhir; output timestamped di `runtime/sales-history-build*`. |
| `scripts/import-sales-mapping.mjs` | script | Legacy/incremental backfill customer_map, invoice_map, sales_history_item untuk referensi `INV/` saja, termasuk satuan item; opsional bulk index Elasticsearch. Bisa dibatasi dengan `SALES_HISTORY_IMPORT_YEAR` / `SALES_HISTORY_IMPORT_FILE`, tapi tidak dipakai untuk rebuild penuh jutaan baris. |
| `app/(dashboard)/sales-history/page.tsx` | `SalesHistoryPage` | Cascade UI Tahun -> Principal -> Customer/Toko + search produk + tabel faktur INV + detail item fixed-layout qty+satuan |

RBAC: module `sales_history` (`view`/`export`/`manage`) di `lib/rbac/registry.ts` + `lib/rbac.ts` (appModules, pagePermissions `/sales-history`, preset), menu sidebar `History Penjualan`.

---

## Laporan Harian per SPV/SM/Principal (Daily Report Pipeline) — IMPLEMENTED (Tahap 0–4)

> UI dan API aktif pada route existing. Menggantikan pipeline Excel lama (Power Query `2.3 To SPV dan SM New.xlsx` + `generate_laporan_from_sheets.exe` + `kirim_laporan_gui.exe`).
> Tujuan: **1 kali upload → laporan per SPV/SM/principal (email) + feed dashboard sales**, tanpa buka Excel.

**Masalah lama (terukur):** refresh Power Query ~15–20 mnt + generate ~15 mnt (~35 mnt total). Sebab utama audit:
- Query `SalesBase` (baca `2. To Format Laporan.xlsx` = 132.120 baris × 63 kol; 8 `Table.NestedJoin` + 5 `Table.Group`) **dihitung ulang 22×** karena 22 query pakai `Source = SalesBase` **tanpa `Table.Buffer`**.
- Semua data di-load ke worksheet (bukan Data Model) → file **86 MB**, .xlsx (XML). 0 formula/0 conditional-format di sheet besar → recalc/volatile BUKAN penyebab.

**Alur target:**
```
UI: modul /laporan-harian
  -> POST /api/laporan-harian/upload  (multipart: penjualan wajib, retur dan stock opsional)
     -> requirePermission("laporan_harian.upload")
     -> teruskan ke python_backend FastAPI: POST /laporan-harian/process
        (cookie pemakai ikut diteruskan: ketiga endpoint FastAPI /laporan-harian/* memeriksa sesi + izin sendiri,
        process = upload, preview = view, file = view/send; router terjangkau internet lewat /fastapi)
        -> laporan_harian_pq.py = replika SETIA Power Query "2. To Format Laporan" + "2.3 To SPV dan SM New"
           (dibuktikan 26 Okt 2026: FIX tersimpan + 3. Stock -> 22 berkas = arsip LaporanAuto 24 Okt, 0 selisih):
           - urutan baris meniru mesin Power Query: Table.NestedJoin (baca kiri/kanan bergantian, baris tertampung
             keluar menurut kemunculan pertama kunci), Table.Sort = introsort .NET (tidak stabil), filter kolom
             sumber didorong ke bawah join (filter Mapping_PIC/ANI/prefix salesman MOTASA tidak)
           - "" vs null dipertahankan (Qty Los/Value Los baris INV kosong karena Number.From("") error)
           - tabel master (GOLONGAN, JENIS PRODUK, Mapping_PIC) di `laporan_harian_lookups.json`; PL_MR dan RECKITT
             LIST di CSV read-only `python_backend/`
        -> output: (a) berkas per keyword, (b) agregat progress harian (salesDailyProgress), (c) ringkasan per SPV
     -> keyword aktif `report_recipient` dicocokkan PERSIS ke 23 laporan (`REPORT_KEYWORDS`):
        SUMARTONO, MARTEN(+VOLUME_KG), SOFYAN, HEINZ(GOLONGAN ZUL & ARUL), SYAMSUL, STANLEY, YARMAN, RAMLY,
        RECKIT(+Devisi), ADNAN/IRMAN (NAMA SM; ADNAN menetapkan ulang GOLONGAN JONAL/ANI), ANI (principal MT/OFFICE),
        MUSTIKA RATU (format 20 kolom; stok diurutkan Nama Gudang = sortState tabel Excel), MOTASA MKS 1/2,
        FONTERRA (tanpa C-TUN020, stok GD01), URC, ABCPI, ENERGIZER, GODREJJ, MSM/DOLPHIN (= ADNAN difilter principal),
        JONAL (MT Jonal: principal kelompok Jonal, salesman _MT/OFFICE; sheet JONAL di 2.3);
        keyword lain dilaporkan `unmatched_report_keywords`
     -> tanggal run/nama file/subject memakai tanggal transaksi penjualan terakhir; retur lebih baru tidak menggesernya
     -> tulis file per keyword ke `LH_RUNTIME_DIR/<runId>/` (sheet `<Keyword>` + `<Keyword> STOCK`, TANGGAL format
        `yyyy-mm-dd h:mm:ss`, TGL_JT tanggal hanya FONTERRA/URC; MSM/DOLPHIN/MOTASA MKS 1/2 meniru arsip manual:
        `Sheet1`/`Sheet2`, tanggal angka seri). MSM ikut dibuat untuk unduhan walaupun tidak tercantum pada mapping email
        (container: `/app/python_backend/output/laporan-harian`, tersimpan di volume `accapi_backend_output`)
     -> tulis juga download-only `<tanggal>_2.To Format Laporan.xlsx` (snapshot FIX LAP PENJ, tidak
        pernah dikirim email; 63 kolom + sheet lookup JENIS PRODUK/GOLONGAN)
     -> `laporan_harian_manager.write_manager_report`: rekap JUMLAH termasuk pajak/net retur tanpa
        menggandakan overlap laporan SPV/SM; 12 kolom mengikuti sheet aktif template Pak Fahdhar
        `Paste Pivot Pencapaian April25`, B/G/H tersembunyi, ROUND/TRUNC dalam ribuan dengan cache;
        target periode tidak disalin dari bulan lama (J/K/L kosong, status missingTargets)
     -> ZIP arsip `<tanggal>_Laporan_Harian_Arsip.zip` memuat seluruh workbook dan HTML manager run
     -> normalisasi progress kosong salesCode -> `UNMAPPED:<branch>` + warning eksplisit (nilai tidak dibuang/tidak ditebak)
     -> feed dashboard: BULK replace ke sales_daily_progress (batch, hindari N+1)
     -> verifikasi coverage exact-key `salesCode|principle` terhadap target periode Insentif Sales;
        UI Laporan Harian dan Insentif Sales menampilkan status masuk/belum cocok tanpa menyalin target lama
  <- { ok, runId, ringkasan per SPV, daftar penerima (PREVIEW, belum kirim) }
UI: pilih `Semua penerima` atau `Pilih penerima tertentu` dari mapping email,
    dan pilihan `Laporan closing` (gated, confirm:true) -> POST /api/laporan-harian/[runId]/send
     -> server memvalidasi pilihan terhadap `report_run_recipient`, claim status `sending`,
        mengirim hanya yang dipilih, dan menandai sisanya `skipped` agar tidak terkirim saat retry
     -> requirePermission("laporan_harian.send")
     -> ambil file per-SPV/SM dari backend -> subject `[Laporan Harian|Laporan Closing] <tanggal transaksi terakhir>` -> kirim email (nodemailer)
     -> mode harian/closing dicatat di `report_run.note` saat claim pertama agar retry tidak dapat mengganti jenis subject
     -> penerima `failed` dapat di-retry tanpa mengirim ulang penerima yang sudah `sent`
UI: review file opsional -> GET /api/laporan-harian/[runId]/preview?file=...
     -> preview: FastAPI /laporan-harian/preview membaca maksimal 26 baris dengan
        python-calamine (openpyxl fallback)
        -> Next.js memilih 10 kolom kunci dan mengirim JSON kecil (tidak parse XLSX via SheetJS)
     -> download=1: Next.js meneruskan body FileResponse sebagai stream dan metadata range/size
        (tidak menahan seluruh XLSX di memori); `2.To Format`/arsip ZIP diunduh lewat jalur yang sama
     -> HTML bernama tepat `<tanggal>_Laporan_Pak_Fahdhar.html` ditampilkan inline dengan sandbox CSP;
        UI otomatis menyediakan tombol screenshot dan unduhan Excel Pak Fahdhar sesudah generate
```

Laporan ABCPI otomatis (SIAPI + email; FTP 26 Okt 2026 diganti SIAPI 14 Des 2026; pengganti otomasi Excel/FTP-ABC.exe di laptop):
```
cron VPS 20.00/21.00/22.00 WITA -> GET /api/cron/abcpi-harian (CRON_SECRET; ?tanggal= opsional)
UI /laporan-harian bagian "Laporan ABCPI" (KirimPrincipal.tsx kode "abcpi" + AkunSiapi.tsx) -> GET/POST /api/laporan-harian/abcpi
     (view: riwayat + akun SIAPI tanpa password + ?pratinjau=YYYY-MM-DD xlsx tanpa kirim; send: {tanggal, confirm:true, hanyaSiapi?};
     send {aksi:"akun", username, password} = uji login SIAPI lalu simpan data/abcpi/siapi-akun.json, password encryptSecret)
  -> lib/abcpi/jalankan.ts jalankanAbcpi: API Accurate BACA-SAJA (sesi sinkron) cabang ABC (branchId 550),
     transDate 1..tanggal: sales-invoice list+detail (INV/ saja), sales-return list+detail (tanpa RSJ),
     item/list-stock.do semua gudang + GD0BS
  -> lib/abcpi/laporan.ts: template ABCPI.xlsx 41 kolom (diskon bertingkat -> Disc1..5_Ext, EC=1 baris pertama
     tiap faktur, retur negatif, freegoods B bernilai 0) + stok (Baik = semua − GD0BS); kode principle dari
     lib/abcpi/peta-barang.json (daftar harga ABC PI), cadangan charField3 barang; barang tanpa kode = tidak dikirim;
     barang sama dalam satu dokumen tanpa diskon (baris/faktur) = satu baris (Qty & nilai dijumlah; portal ABC menolak
     "Duplikat identik"), berdiskon tetap terpisah + peringatan bila kembar persis (owner 7 Des 2026)
  -> arsip data/abcpi/<YYYY-MM>/SP_<tgl>_{SALES,STOCK}.csv + ABCPI_SP_<tgl>.xlsx, status per tanggal, log.jsonl
  -> lib/abcpi/siapi.ts unggah kedua CSV ke siapi.id (Aplikasi Distributor › Accurate, App 012) seperti layar Upload Data:
     POST /api/v1/login -> upload?mode=preview (galat/periode ≠ YYYYMM/idsap ≠ akun = berhenti, SIAPI tak tersentuh)
     -> mode=save_warnings bila ada warning (owner: lanjut + lapor) -> mode=delete_period (ulang selama batch ≥10000)
     -> mode=commit skip_delete -> logout; + email xlsx + CSV ke report_recipient keyword ABCPI; stok pakai asOfDate = tanggal laporan
  -> email ringkasan/galat ke admin. Akhir bulan dari cron = DITAHAN (berkas ke admin), kirim dari UI.
  Konfigurasi: data/abcpi/config.json {adminEmail} di volume data (bukan env); akun SIAPI dari form web (siapi-akun.json).
```

Laporan Enigma / Enesis — PT Marketama Indah (portal enigma.enesis.com, 26 Okt 2026; pengganti workbook "Format Report Enigma Enesis.xlsx"):
```
cron VPS 20.30/21.30/22.30 WITA -> GET /api/cron/enigma-harian (CRON_SECRET; ?tanggal= opsional) — akhir bulan DITAHAN (berkas ke email admin, unggah manual; owner 31 Okt 2026)
UI /laporan-harian bagian "Laporan Enigma" (KirimPrincipal.tsx kode "enigma") -> GET/POST /api/laporan-harian/enigma
  -> lib/enigma/jalankan.ts: Accurate cabang MIX FOOD (150) 1..tanggal; faktur INV + retur tanpa RSJ via detail.do per 200
     (cache sales_invoice TIDAK dipakai: list.do menaikkan last_update tanpa mengganti rincian); jatah laju bersama ABCPI (≤4 req/dtk)
     dan paling banyak 4 permintaan berjalan sekaligus untuk semua laporan (lib/accurate-baca denganSlot; 16 Des 2026 Enigma + Unitama
     bersamaan = 8 proses -> HTTP 429, uji lib/accurate-baca.test.ts)
  -> lib/enigma/laporan.ts: baris barang preferedVendorId 14150 (PT Marketama Indah), 33 kolom template_enigma.xlsx;
     PRICE_JUAL = Tabel1 (KRT harga karton, selain itu harga pcs), BRUTO = harga × qty, DISC_RUTIN = potongan × (1+PPN),
     NETTO = BRUTO − DISC; kode MI + harga + TYPE_OUTLET dari lib/enigma/peta.json (barang tanpa kode dilewati + peringatan)
  -> lib/enigma/portal.ts: login {subdist_id,password}, POST / multipart excel_file + __ncforminfo, tunggu status Riwayat Upload,
     baca /upload_detail/<id> -> email admin (success / validation_error + Detail log ringkas / gagal)
  Arsip + status + log.jsonl: data/enigma; konfigurasi data/enigma/config.json {subdistId, password, adminEmail} (volume).
  Cron hanya mengulang gagal teknis; validation_error tidak diunggah ulang otomatis.
```

Laporan Unitama Sari Mas — lapdis (portal lapdis.unitamasarimas.com "Backoffice USM", 3 Des 2026; pengganti Excel admin + unggah tangan):
```
Penjadwal Tugas Windows laptop owner "AccAPI\Lapdis Unitama" 19.30/20.30/21.30 WITA (owner 3 Des 2026: malam seperti ABCPI/Marketama) + 08.00/10.00 untuk laporan semalam yang gagal (owner 15 Des) -> scripts/robot-lapdis/unitama.mjs --kirim
  (dipasang di %USERPROFILE%\accapi-robot\lapdis, BUKAN %LOCALAPPDATA% yang dibelokkan aplikasi MSIX; config.json {server, tokenRobot, lapdis{email,password}, sertifikat{windows}})
  — unggah WAJIB sertifikat klien TLS (CA "USM Distributor Client CA") yang terpasang di Windows laptop owner (Personal, kunci tidak
    bisa diekspor): permintaan lapdis lewat curl.exe Windows (Schannel) --cert "CurrentUser\MY\<thumbprint>", tanpa sandi .p12;
    server menyusun data dan laptop mengunggah. Tanggal laporan = hari ini WITA (putaran sebelum 19.00 = kejaran
    laptop mati semalam -> kemarin); closing akhir bulan DITAHAN (email admin,
    kirim manual: unitama.mjs --kirim --paksa --tanggal YYYY-MM-DD); tanggal yang sudah terkirim dilewati (status/<tanggal>.json).
  Gagal menyambung (DNS/Wi-Fi laptop belum siap) saat mengambil Excel atau login lapdis dicoba lagi tiap 30 detik, total
  10 menit per putaran (tungguJaringan); unggahan sendiri tidak pernah diulang otomatis. Tugas boleh jalan saat baterai.
  -> GET /api/laporan-harian/unitama?tanggal= (Bearer tokenRobot data/unitama/config.json) -> Excel + X-Unitama-Baris/Dpp/Galat
  -> lapdis: GET /login (csrf + cookie Laravel) -> POST /login (ajax) -> POST /admin/laporan/check-headers (multipart file+_token;
     data.match/missing, data.locked = bulan dikunci SDA, data.multi_month = harus satu bulan) -> POST /admin/laporan (multipart;
     galat code client_cert_required) -> GET /admin/laporan/distributor (datatable) cocokkan laporan baru: report_histories[0].sum_dpp
     = jumlah DPP server ("Total Omset" lapdis = jumlah DPP, retur negatif) -> POST /logout
  -> POST /api/laporan-harian/unitama (Bearer) {tanggal,status,baris,dpp,portal,galat,peringatan} -> data/unitama/log.jsonl + email admin
     (owner 3 Des 2026 "apa pun hasilnya tetap dilaporkan": semua status diemail kecuali uji dan dilewati-tanpa-peringatan)
  -> tiap putaran --kirim: robot membandingkan status laporan kirimannya di datatable lapdis dengan status/lapdis.json dan melaporkan
     perubahan (diterima = Accepted, revisi = Need Revise + komentar USM, diperiksa = lainnya; dipantau s.d. Accepted / 45 hari)
cron VPS 12.30 WITA -> GET /api/cron/unitama-pantau (CRON_SECRET) -> lib/unitama/jalankan.pantauRobotUnitama: kemarin belum
  terkirim/ditahan/kosong-berperingatan oleh robot laptop (laptop mati, gagal, tak melapor) -> catat "tidak-jalan" + email admin (sekali)
UI /laporan-harian bagian "Laporan Unitama" (KirimPrincipal.tsx kode "unitama", tanpa tombol kirim) -> GET ?pratinjau= / riwayat
  -> lib/unitama/jalankan.ts: Accurate cabang MIX NON FOOD (250) 1..tanggal; faktur INV + retur tanpa RSJ via detail.do per 200;
     customer-category/list.do untuk JENISMARKET retur
  -> lib/unitama/laporan.ts: barang item.charField1 "UNITAMA SARI MAS, PT", 50 kolom berkas admin (Laporan Harian 2.3);
     TANGGAL/TGL_JT tanggal Excel numFmt 14 (Short Date); GOLONGAN STANLEY / NAMA SM IRMAN (konstanta, berkas admin Nov 2026)
```

Laporan Puratos — SalesSync (server puratos-eu.spot2d.com, 6 Nov 2026; pengganti sales_sync.exe + penyusunan manual di laptop):
```
cron VPS 10.00/11.00/12.00 WITA -> GET /api/cron/puratos-harian (CRON_SECRET; tanggal laporan D = H-1; ?tanggal= · ?pratinjau=1 tanpa kirim · ?ulang=1)
  -> lib/puratos/jalankan.ts kumpulkan: Accurate BACA-SAJA (sesi sinkron) cabang PURATOS (601), 45 hari D-44..D:
     faktur + retur (RSJ ikut) list+detail; master barang charField1/2 "PURATOS"; pelanggan & salesman sepanjang masa dari
     list.do (customer, masterSalesman) + customer/detail.do; stok item/list-stock.do asOfDate × GD01+GDLJ (hanya halaman kode Puratos)
  -> lib/puratos/laporan.ts susun: 5 CSV (sku, delivery+DUMMY, stocks, ttoptions, ta), kg = quantityDefault × pcs/satuan dasar × kg/pcs
     dari nama barang; barang lama + koreksi gramasi di lib/puratos/lama.json, pelanggan lama di volume data/puratos/pelanggan-lama.json
     (data pribadi, repo publik); validasi silang (gagal = tidak dikirim)
  -> arsip data/puratos/<YYYY-MM-DD>/*.csv + status.json; POST multipart satu per satu {__login, __password, ufile} ke
     http://puratos-eu.spot2d.com/upload/auto, sukses = 200 + "was accepted"; 11.00/12.00 kirim ulang berkas gagal dari arsip
  -> lib/puratos/salessync.ts: pengirim + log PERSIS sales_sync.exe 1.0.0 (format loguru, modul:fungsi:baris asli, jam WITA;
     Skipped = sudah diterima; arsip > 45 hari dihapus "Deleted old archive") -> data/puratos/logs/sales_sync.log + log.jsonl
  -> email admin: isi = log SalesSync putaran itu + lampiran sales_sync.log + 5 CSV (berhasil maupun gagal).
     Konfigurasi data/puratos/config.json {login, password, adminEmail} (volume).
```

Admin mapping: `/laporan-harian/mapping` -> `app/api/laporan-harian/mapping/route.ts` -> CRUD
`report_recipient` (keyword/emails/active) langsung dari Next.js, tanpa FastAPI. Permission
`laporan_harian.manage`. Keyword harus salah satu `REPORT_KEYWORDS` di `laporan_harian_pq.py` (nama laporan
LaporanAuto) -- halaman ini hanya mengatur siapa menerima email per keyword.

State machine pure: `lib/laporan-harian/send-state.ts`; self-check:
`node --experimental-strip-types lib/laporan-harian/send-state.test.ts`.
Normalisasi progress pure: `lib/laporan-harian/progress-normalize.ts`; self-check:
`node --experimental-strip-types lib/laporan-harian/progress-normalize.test.ts`.
Definisi laporan per keyword ada di `python_backend/laporan_harian_pq.py` (`build_report`). Sumber audit penerima ada di
`config/mapping_laporan.csv`; sinkronkan secara transaksional dengan
`node scripts/sync-laporan-recipients.mjs` agar tepat 21 keyword aktif dan keyword lama dinonaktifkan
(26 Okt 2026, keputusan owner: HENDRIK->IRMAN, YUDI->MARTEN, DENNY->STANLEY, SAHAR->ANI, tambah JONAL = MT Jonal).

Validasi paritas 26 Oktober 2026 (masukan + arsip LaporanAuto 24 Okt, salinan lokal, tanpa email/produksi):
`python python_backend/laporan_harian_bandingkan.py <folder hasil> <folder arsip> --tanggal 2026-10-24` -> 0 selisih.
Self-check: `python python_backend/test_laporan_harian_pq.py` (fixture `python_backend/fixtures/laporan_harian/`,
acuan dibuat Excel menjalankan query M owner lewat `laporan_harian_excel_pq.py`).
Simulasi menu web dengan tiga ekspor asli: `tests/laporan-harian-parity.spec.ts`, opt-in
`LAPORAN_PARITY_FILES=1`, `LAPORAN_PARITY_SOURCE_DIR`, dan `PLAYWRIGHT_BASE_URL` lokal.
File transaksi/bukti simulasi berada di `outputs/parity/` lokal dan tidak untuk disertakan ke Git.

---

## Dokumen Perencanaan (docs/)

| Path | Isi |
|---|---|
| `docs/prd/00-overview.md` | Peta visi Ops Control Tower dari 11 poster (`poster/`) + rantai dokumen lintas divisi |
| `docs/prd/01..10-*.md` | PRD per divisi: Audit, Incaso, Claim, Sales, Admin Gudang, Delivery, Gudang, Management Dashboard, Control Center, Fakturist — angka poster FIKTIF |
| `docs/audit/findings.md` | Fase B: gap vs PRD + tantangan atas kode yang sudah jalan (baseline, klaim, rollback, ranking) |

---

## Risks / Blind Spots

Blok `accapi-risk` di bawah adalah kontrak input eksplisit untuk automation issue. Wording boleh diperbarui, tetapi `id` tidak boleh diganti untuk risiko yang sama. Penghapusan blok hanya menandai issue sebagai `SOURCE NO LONGER DETECTED — VERIFICATION REQUIRED`; automation tidak menutup issue. Issue terkelola memakai label `accapi-guardian` dan `risk:P0..P3`; label terkelola tanpa fingerprint atau marker body yang rusak membuat sinkronisasi gagal tertutup.

<!-- accapi-risk
id: deploy-database-runtime-mismatch
title: Complete PostgreSQL runtime health and authenticated route verification
priority: P1
category: deployment-data-integrity
affected-area: Dockerfile.frontend, Coolify runtime environment, database startup migrations
business-impact: Finance and operational routes can fail or target the wrong storage when DATABASE_URL is absent or points to SQLite.
technical-impact: Application DB code uses PostgreSQL; live container 2026-09-08 terbukti memakai skema postgresql ke accapi-postgres dan SELECT 1 berhasil, tetapi frontend belum punya healthcheck dan route DB terautentikasi belum di-smoke-test.
acceptance-criteria: Add a frontend healthcheck and capture an authenticated read-only DB route smoke test in addition to the proven PostgreSQL connection before declaring runtime verification complete.
suggested-tests: Recreate the production container, inspect its effective environment without printing credentials, then smoke-test health plus one authenticated read-only DB route.
-->

<!-- accapi-risk
id: deploy-coolify-immutable-image
title: Make Coolify deploy the exact commit-SHA image
priority: P1
category: deployment-release-integrity
affected-area: GHCR image publication and Coolify webhook deployment
business-impact: Rollback and incident attribution remain ambiguous, and a failed half-build can leave frontend/backend latest tags from different revisions.
technical-impact: CI serializes runs and publishes immutable github.sha tags, but it pushes each mutable latest tag before both builds are known-good; Coolify consumes latest and running images have no source-revision label.
acceptance-criteria: Promote a coordinated frontend/backend release only after both builds succeed, make Coolify consume the triggering SHA or pinned digest pair, and expose the same source revision on both running containers.
suggested-tests: Force the second image build to fail and prove no deployable tag pair advances, then deploy two controlled revisions, verify both running digests/revision labels, and roll back to the prior pair.
-->

<!-- accapi-risk
id: guardian-branch-protection-required
title: Validate protected Guardian behavior with a real external fork PR
priority: P1
category: repository-security-validation
affected-area: GitHub external-fork workflow approval, branch rules, CODEOWNERS, and .github/workflows/pr-guardian.yml
business-impact: Without one real external-fork run, token/secret isolation and approval behavior remain inferred from configuration rather than end-to-end evidence.
technical-impact: Ruleset 22329681 is active with no bypass, strict Guardian check, CODEOWNERS review, and all_external_contributors workflow approval; negative and metadata attacks passed in same-repository PRs, but the repository has zero forks and no external account was available for a real fork test.
acceptance-criteria: A controlled external fork PR requires maintainer workflow approval, receives no secrets or write permission, runs the trusted-base Guardian, and remains unmergeable when its required check fails.
suggested-tests: From a non-collaborator fork, submit malicious title/body/filename plus a failing code change, inspect runner permissions and secret availability, then confirm the ruleset blocks merge.
-->

<!-- accapi-risk
id: production-dependency-high-advisories
title: Triage and remediate high-severity production dependency advisories
priority: P1
category: application-security
affected-area: xlsx workbook parsing in upload/reporting flows
business-impact: A hostile workbook may cause denial of service or prototype pollution in finance-sensitive import flows.
technical-impact: Better Auth, Next.js, Nodemailer, Sharp, PostCSS, Browserslist, fast-uri, nanoid, and brace-expansion findings were upgraded; npm audit --omit=dev now reports only xlsx, for which the npm registry has no fixed release.
acceptance-criteria: Replace xlsx or adopt a verified fixed SheetJS distribution, then run hostile-workbook and import/export regression tests until npm audit has no unaccepted HIGH production finding.
suggested-tests: Parse oversized, regex-adversarial, and prototype-pollution workbooks under CPU/memory/time limits, then rerun all upload/reporting regressions.
-->

<!-- accapi-risk
id: rotate-exposed-better-auth-secret
title: Rotate Better Auth secret exposed through Compose fallback and deployed image
priority: P0
category: authentication-secret-exposure
affected-area: docker-compose.yml, frontend image filesystem, GitHub Actions secret, Coolify runtime environment, active sessions
business-impact: A reusable authentication credential was committed and embedded in a readable production image, so session and token integrity cannot be trusted until rotation.
technical-impact: Live inspection on 2026-09-08 found the effective BETTER_AUTH_SECRET literal in /app/docker-compose.yml inside the running image; source fallback and future build-context inclusion are fixed, but the deployed credential and image remain compromised.
acceptance-criteria: Rotate BETTER_AUTH_SECRET in GitHub and Coolify, redeploy an image built after this fix, invalidate old sessions, and prove the old literal is absent from image files and runtime configuration.
suggested-tests: Scan the rebuilt image for the old secret without printing it, verify new and old session behavior, confirm login/logout, and inspect container health after redeploy.
-->

| Area | Catatan |
|---|---|
| **Python backend integrasi Next.js** | Tidak ada shared session antar Next.js dan FastAPI. FastAPI punya auth sendiri (`auth.py`); sinkronisasi user hanya via filesystem/env, bukan DB shared. |
| **Elasticsearch optional** | Jika env tidak di-set, search fallback ke in-memory fuzzy. Perilaku ini tidak eksplisit diuji di test script. |
| **PPh HOLD** | Kolom PPh disiapkan di schema tapi perhitungan final ditahan (`// PPh HOLD` tersebar di beberapa file). Belum aktif secara bisnis. |
| **Phase R7 (Multi No Claim)** | Fitur `claim_submission` tabel (R7a+) masih dalam rollout bertahap. Skrip uji R7 lama dan rute tanpa pemanggil (`[id]/no-claim`, `[id]/submissions`, `submissions/from-items`) dihapus 25 Des 2026. |
| **Webhook Accurate** | (Dikoreksi 2026-08-18) HIDUP, bukan lagi logger buntu. IP whitelist fail-closed; payload di-parse `lib/accurate-webhook.ts` (bentuk asli terbukti live 2026-08-11: array envelope `type: "SALES_INVOICE"` + `data[].salesInvoiceId`), tiap faktur di-`detail.do` lalu upsert lewat `upsertSalesInvoiceById`. Gagal sebagian -> 502 supaya Accurate retry (upsert idempoten). `webhook_events.log` dirotasi 1 slot pada 20 MB. Diagnostik: `GET /api/admin/accurate-webhook-history` (from/to wajib, jendela maks 24 jam). Perpanjangan masa aktif: `GET /api/cron/accurate-webhook-renew` -> `webhook-renew.do` tanpa parameter, balas `{s:true, d:"dd/MM/yyyy"}` = tanggal kedaluwarsa baru. **Masa aktif webhook hanya 7 hari** (terverifikasi live 2026-08-19), jadi cron VPS-nya HARIAN 04:00 — mingguan tidak punya margin kalau satu run gagal. Sejak 24 Des 2026 semua jenis dicentang (tabel route di atas). `ITEM_QUANTITY`, `STOCK_MUTATION`, dan `SALES_INVOICE_OWING` di log hanya jumlah barisnya (`payloadUntukLog`), dan penambal hanya membaca amplop `SALES_INVOICE` + penanda kita. `SALES_RECEIPT` tidak diolah: pelunasan dibaca cron kasir tiap 15 menit; pembelian dibaca jadwal LPB. Uji: `lib/webhook-jenis-pg.test.ts`. Nomor `RJN/*` (retur) ikut masuk lewat kanal `SALES_INVOICE` yang sama dan tersimpan di tabel `sales_invoice` — ini DISENGAJA (dikonfirmasi 2026-08-19): retur mengurangi piutang, jadi total piutang baru benar kalau keduanya satu tabel. Jangan 'perbaiki' dengan memfilternya keluar; halaman /faktur hanya menyembunyikannya di tampilan lewat filter INV. **Jenis dokumen di tabel `sales_invoice`** (hitungan live 2026-08-19): `INV` faktur penjualan 168.571 baris (+84,89 M), `RJN` retur 24.636 (-2,93 M), `SRT` **retur penjualan juga**, hanya beda penomoran (dikonfirmasi user 2026-08-19): 14.577 baris (-1,60 M), `DFT.*` draft 105 baris (nilai 0/null). Sisa tagihan ada di kolom `outstanding` (dari `primeOwing`); retur bernilai NEGATIF sehingga `sum(outstanding)` langsung = piutang bersih. Cross-check 2026-08-19: cache 80,37 M vs laporan Accurate 79,2 M (selisih 1,5%, sedang ditelusuri). **PENTING — nomor faktur TIDAK unik:** Accurate memakai ulang nomor faktur setelah faktur dihapus. Dibuktikan 2026-08-19: `INV/2608/MS01107` ada 2 baris — id 307620 (ZAKI TK, sudah dihapus di Accurate) dan id 311801 (NAYA TK, sah). Identitas yang bisa dipercaya hanya kolom `id`; jangan pakai `number` untuk join/matching. **Baris yatim:** `syncModule` hanya upsert, TIDAK pernah delete — faktur yang dihapus di Accurate menetap di cache (166 baris per 2026-08-19, dibersihkan manual, cadangan di tabel `sales_invoice_yatim_20260819`). Deteksinya: bandingkan `count(*)` cache dengan `sp.rowCount` dari list.do. |
| **`lib/sync.ts`** | (25 Des 2026) Faktur: putaran pertama sesudah 05.00 WITA membaca semua faktur, putaran berikutnya hanya yang `lastUpdate`-nya sejak awal putaran penuh itu (`sejakSapuanPenuh`, sync_state `sales_invoice_penuh`). Pelanggan dan retur, seperti faktur, hanya ditulis bila isinya berubah. (Fix F2/F3 2026-07-12) Hidup: registry 4 modul (item/customer/sales_invoice/sales_return), upsert `onConflictDoUpdate`, watermark `lastSyncTimestamp`. P0.1 (21 Des 2026): coba ulang per halaman list.do 3× (2/4/8 dtk; timeout, 429 + Retry-After, 5xx, batas laju s:false — tidak untuk 401/4xx/s:false lain), kunci advisory sesi per modul (putaran kedua `dilewati`, sync_state tidak disentuh), log `[sync] <modul> selesai: halaman a-b` / `GAGAL di halaman n` (pesan disaring), dan faktur hanya ditulis bila `fakturBerubah` (kolom layar/feed + raw detail.do; dulu raw list.do vs detail.do selalu beda -> 303 rb baris/putaran). Dipicu `GET /api/cron/sync-accurate` (Bearer CRON_SECRET) via cron VPS 4×/hari; sesudah modul customer sukses, route yang sama menjalankan pemulih limit pelanggan "Hendra" (`lib/pelanggan-hendra.ts`). Field customer memuat `notes` (17 Nov 2026) supaya `raw_data` dari sync tidak membuang catatan yang dibawa webhook. **Prasyarat: minimal 1 login OAuth Accurate oleh user ber-role `admin`** atau set `ACCURATE_SYNC_USER_ID` — fallback `resolveSyncCredentials()` hanya memilih sesi terbaru milik admin (insiden 2026-09-19: sesi fakturist merebut identitas cron, retur berhenti tersinkron). |
| **`config/`** | Folder berisi data statik (principles, dll) — tidak ter-trace penuh karena bukan TypeScript eksportabel; kemungkinan JSON/YAML. |
| **`runtime/` path** | `GET /api/cron/cleanup-runtime` membersihkan artefak regenerable dengan retensi terdaftar; arsip PDF OPC/claim sengaja dikecualikan. Production tetap memerlukan scheduler eksternal dan `CRON_SECRET`. |
| **`app/(dashboard)/finance/page.tsx`** | Memanggil Python FastAPI backend langsung via `NEXT_PUBLIC_FASTAPI_BASE_URL`. Jika backend mati, halaman finance tidak berfungsi. |
| **D4 env/deploy verifikasi parsial** | Dockerfile baru fail-closed pada URL non-PostgreSQL. Live container 2026-09-08 memakai PostgreSQL dan query konektivitas berhasil, tetapi belum ada healthcheck frontend atau authenticated DB-route smoke test. |
| **Rekapan Nota: sumber baris nota** | UPLOAD MANUAL export Accurate, bukan sync live. Kalau admin lupa upload, pool kosong dan wave tidak bisa disusun — gagalnya kelihatan, bukan diam-diam. Jalur upgrade: `sales-invoice/detail.do` per faktur (mahal, ~850 nota/hari). |
| **Rekapan Nota: master konversi** | Diimpor sekali dari sheet `Konversi` (8.173 SKU); export tidak membawa `QTYKONV`. Yang menjaga master tetap benar adalah `konv_tersirat` tiap upload (baseline: cocok 65/65 SKU). Item ganti kemasan -> exception `KONVERSI_BEDA_DENGAN_EXPORT`, bukan orang. |
| **Rekapan Nota: mapping area** | `Master Area Heinz` belum lengkap. Per 21 Agu 2026, 19 dari 131 nota Heinz tidak muncul di lembar HNZ mana pun karena outletnya belum dipetakan. Mesin usulan menutup ~79% (133/168) dengan LOO 87,1%; sisanya tetap antrean kerja manual, dan tidak ada yang dikarang. **Cakupan itu runtuh ke ~21% kalau `customer.alamat` kosong** — jalankan `scripts/import-rekapan-master.mjs` sebelum mengandalkan layar mapping. |
| **Rekapan Nota: nota kanvas** | Penandaan MANUAL lewat `/rekapan-nota/kanvas` (kelompok per salesman, multi-select, tawaran "tandai semua nota salesman ini"). Constraint DB membuat nota kanvas mustahil masuk wave reguler dan sebaliknya. Sisa risikonya orang, bukan sistem: kalau lupa ditandai, notanya ikut rekapan reguler padahal barangnya sudah keluar lewat pemindahan gudang. Peredamnya, layar penyusunan wave menampilkan berapa nota yang disembunyikan karena tanda itu — hilangnya tidak diam-diam. Deteksi otomatis dari GDG belum bisa dibuktikan (butuh export multi-gudang). |
| **Rekapan Nota: pembanding Excel tidak menyentuh lembar cetak** | `scripts/bandingkan-rekapan-excel.ts` mengadu AccAPI dengan DATA di `Paste Data Sore`, BUKAN dengan lembar `Print Rekapan Sore-*`. E2/E3/E4 (referensi sel bergeser, blok formula kependekan, filter pivot menua) hidup di lembar cetak itu, jadi kertas yang sampai ke gudang memang berbeda dari data yang menghasilkannya. "LULUS" berarti "AccAPI = Excel kalau Excel benar", bukan "AccAPI = kertas kemarin". |
| **Rekapan Nota: belum dibangun** | `wave_rekonsiliasi` + `ck_neraca` (PRD §3.7) dan `wave_print_log` + preset cetak (§3.8) sengaja ditunda. Neraca two-step tetap dijamin struktural (satu CTE), tapi rekonsiliasi terhadap file upload belum ada. |
| **Rekapan Nota: `item.no` tanpa index** | Cek `EXPLAIN` pada join `wave_line_pool -> item` sebelum menambah `ix_item_no`; jangan menambah index tanpa bukti. |
| **`rekprinciple.xlsx`** | File Excel di root — tidak jelas apakah dipakai runtime atau hanya referensi manual. |
| **Laporan Harian: stock Accurate & openpyxl** | File stock export Accurate tidak terbaca `openpyxl` (perlu `python-calamine` terpasang di server). |

---

## Summary Promo Editor (Manual) — `/summary`

On-demand (bukan cron). UI `app/(dashboard)/summary/page.tsx` hanya proxy tampilan; **semua logic di Python FastAPI**, tanpa DB. Alur: load Master Barang → upload surat PDF → ekstrak (Regex atau AI OCR) → edit grid → generate **Form PDF + Dataset Diskon xlsx** → download/email. Cache master & output = dict **in-memory** (`MANUAL_MASTER_CACHE`/`MANUAL_OUTPUTS`, hilang saat restart / pecah bila uvicorn multi-worker).

| Endpoint (`python_backend/main.py`) | Peran |
|---|---|
| `POST /summary/manual/master/upload` (6727), `load_principle/{pid}` (7355) | Parse `MASTER BARANG` → kelompok/variant/gramasi/items |
| `POST /summary/manual/parse_pdf_ai` (7584) | OCR gemini **per-halaman** → parse JSON deepseek → `_apply_native_kelompok` |
| `POST /summary/manual/parse_pdf_regex` (7403) | Regex `PROID-`; **guard**: PDF scan tanpa teks ditolak (bukan 0 baris diam) |
| `POST /summary/manual/generate` (6805) | Match item→master (dedupe by kode), consolidate, build Form PDF + Dataset xlsx |

**Audit 2026-07-08 (fix terpasang):** (4) dedupe Kode Barang kembar cegah baris/TIER_NO dobel; (2) filter principle diperbaiki (keyword match, bukan no-op); (5a) cap `doc[:10]`→`SUMMARY_MAX_OCR_PAGES`(40)+warning; (5b) OCR single-call (mentok `finish_reason=length`, buang ~12% teks) → **per-halaman** (finish=stop). Env: `SUMOPOD_OCR_MODEL` (default `gemini/gemini-2.5-flash`), `SUMOPOD_MODEL` parse (default `deepseek-v4-pro`).
