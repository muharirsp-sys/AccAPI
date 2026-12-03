# Robot Heinz: Dome651 → Accurate

Keputusan owner (30 Nov 2026): **semua langkah dikerjakan robot**, berjalan di **server web-super.online** (bukan PC,
bukan lewat Claude). Dokumen ini = jalur yang harus dibangun. Semua isi di bawah dibaca langsung dari Dome 0.6.11
(baca-saja) dan dari Accurate, kecuali yang ditandai **BELUM TERLIHAT**.

Dome = `https://dome651.sites.lcalink.com/dome651.php`, **dua lapis login**: pintu server (HTTP Basic Auth, popup peramban)
lalu form login aplikasi sfGuard (`POST /login`, `signin[username]`/`signin[password]` + tersembunyi `dest_module`/`dest_action`/
`base_url`, sesi cookie `dome651_session`; sesi habis = halaman apa pun berganti form login dengan HTTP 200). Form biasa tanpa token
CSRF dan tanpa captcha → cukup HTTP dari server. Prinsipal Heinz: `company_principal=1_1` / `principal_id=1`.

## Satu putaran robot

Admin hari ini membuat 4–5 putaran per hari. Satu putaran = satu load plan = satu ekspor = satu impor Accurate
(contoh 30 Nov: LP-21260 = 17 SO = IN-217880…217896 = INV/2611/HZ02762…02778).

| # | Langkah | Layar (GET, baca) | Simpan (TULIS) | Aturan owner |
|---|---|---|---|---|
| 1 | Cek kredit | `accountsApproval/creditCheckView?company_principal=1_1&filter_option=-1&sales_representative=-1&Refresh=Refresh` | POST `accountsApproval/creditCheckUpdate` tombol `process`="Proses"; radio per SO kelas `approve`/`reject`/`nothing` (tolak membuka select alasan) | **Setujui semua** |
| 2 | Alokasi | `administrationSales/soAllocate?company_principal=1_1&gotprinc=Refresh` | POST `administrationSales/allocateSO`; isian per baris `<type>_<lineId>_quantities_<uomId>_quantity` | **Auto Allocate** = hitung di robot persis `js/administrationSales/soAllocateSuccess.js`: per produk, SO urut tampil dapat stok dulu, eaches dipecah ke UOM terbesar→terkecil memakai JSON `#unit_of_measurement_raw_quantities` |
| 3 | Approve | `administrationSales/soApprove?company_principal=1_1&sales_representative=-1&transaction_type=-1&retailer_status=&refresh=Refresh` | POST `administrationSales/approveSO` tombol `process`="Proses"; radio `sales_orders_<id>_*` nilai `approve`/`reject`/`nothing` | **Nilai < Rp75.000 → tolak**, sisanya **setujui semua** |
| 4 | Buat load plan | `warehouseOutbound/outLoadplan` | POST `warehouseOutbound/outLoadplan` tombol `create`="Buat load plan"; centang SO `salesOrderDeliveryMethods_<soId>_…`, `lpdate`, `truck`, `driver_code`, `driver`, `loading_bay` | Contoh admin: truk `dd1234`, supir D001 "rijal" |
| 5 | Buat pick list | `warehouseOutbound/outPickrelease` | POST `warehouseOutbound/pickReleaseLP`; `loadPlans[<lpId>]`, `type` (9 Tagihan / 8 LP masing-masing / 10 LP konsolidasi), tombol `pickStrategyInvoicePicks`="Pick per tagihan" atau `pickStrategyConsolidatedPicks` | Pilihan admin **BELUM TERLIHAT** |
| 6 | Konfirmasi pick slip | `warehouseOutbound/outPicking` | `warehouseOutbound/confirmPickSlip` (form GET) | |
| 7 | Konfirmasi pick list | `warehouseOutbound/outPickingConfirm` | **GET** `warehouseOutbound/confirmPickList` dengan `create_date` + `confirm` — GET YANG MENULIS, jangan pernah dipanggil saat "membaca" | |
| 8 | Despatch | `warehouseOutbound/outDespatch?principal_id=1&refresh=Refresh` | POST `warehouseOutbound/despatchLP` tombol `despatch`="Despatch" | Owner: robot juga |
| 9 | Ekspor invoice | `administrationSales/invoiceExportForm` | POST `administrationSales/invoiceExport`: `system_type=master_DDIF_params_invoice.yml` (DDIF_HH_CSV), `date_type=invoice`, `start_invoice_number`/`end_invoice_number` = nomor IN load plan itu, `principal_id=1`, `ignore_unfulfilled_sales_order_items=1`, `unit_of_measurements=1` → zip 2 CSV | |
| 10 | Faktur Accurate | — | `/api/principal-order/queue` → outbox → `cron/post-invoices` (verifikasi balik) | Lihat bagian Accurate |

Status SO (bitmask `soList`): 1 Draft, 2 Credit checked, 4 Approved, 8 Sent, 512 Rejected, 1024 Closed.
Status LP (`outList`): 1 Draft, 2 Released, 4 Picked, 8 Packed, 16 Despatched, 32 Cancelled.

## Faktur Accurate (TERBUKTI 137/137 baris, 30 Nov 2026)

Sama persis dengan Power Query `ToAccurateNew` di `Integrasi\Heinz\Heinz.xlsx` yang dipakai admin.

| Accurate | Sumber |
|---|---|
| `customerNo` | Mapping Kode Cust[`retailer_code`] + `-HZ` |
| cabang / `typeAutoNumber` | HEINZ (401) / "Faktur Penjualan Heinz" (302) → `INV/yymm/HZnnnnn` |
| `transDate` | `invoice_date` |
| `description` | `invoice_number` (IN-…), juga kunci anti-ganda |
| `taxable` / `inclusiveTax` | true / false |
| termin | tidak dikirim — bawaan pelanggan ("net 10") |
| `itemNo`, `quantity`, satuan | `lib/heinz-dome-invoice.ts` (FixB Kode/Qty/Sat Win) |
| `unitPrice` | FixB Harga **dibulatkan 1 desimal, menjauhi nol** (`satuDesimal`) |
| `itemDiscPercent` | token "a+b+c" yang > 0 dan ≤ 100, digabung "+" ("0+5+0" → "5") |
| `itemCashDiscount` | jumlah token > 100 (belum pernah muncul) |
| gudang | GD01 |
| sales per baris | Mapping Sales[`sales_representative_code`] (HEINZ6 → M-FDD, dst.) |

Total Accurate vs `net_value` Dome berselisih ≤ Rp1,28 per faktur karena pembulatan harga — sama dengan selama ini.

### Robot faktur (1 Des 2026)

Pengguna cukup login; robot mengerjakan ekspor → Accurate (`lib/heinz-robot`, tiap 10 menit bersama pantau):
1. Sekali: pemetaan dari Heinz.xlsx admin (layar Robot Heinz › Faktur ke Accurate; perbarui bila admin mengubah mapping), dan
   **Hubungkan akun Accurate saya** sesudah masuk Accurate di /sesi-accurate (database faktur). Sesi diuji baca-saja dulu.
2. Tiap putaran: sesi Accurate robot diperiksa DULU (ekspor menandai invoice di Dome), lalu Ekspor invoice DDIF_HH_CSV untuk
   invoice yang belum pernah diekspor sejak **1 Des 2026**; zip disimpan dan diolah ulang tiap putaran sampai semua invoice-nya masuk antrean (idempoten, tanpa batas umur).
3. Faktur → Antrean Faktur (kunci `HEINZ:<nomor invoice>`; satu SO bisa punya beberapa invoice) → bila **kirim otomatis** aktif: dikirim dengan sesi akun robot lewat jalur
   kirim Kino (hanya baris HEINZ). Uji pertama: tombol **Kirim 1 faktur (uji)**.
4. Galat seperti Kino: ditolak / tidak pasti di Antrean Faktur (tidak dikirim ulang otomatis); invoice yang ditahan (mapping, angka
   tidak konsisten, dsb.) + galat ekspor di layar Robot Heinz.

Tambahan dibanding impor admin: `charField1` = kunci dan `detailNotes` "<IN> baris N" (pencarian faktur tidak pasti + verifikasi
balik). Peralihan: sejak robot aktif admin BERHENTI mengekspor/mengimpor Heinz manual. Bukti aturan: ekspor 30 Nov = 17/17
faktur, 137/137 baris sama dengan HZ02762–02778.

## Robot Dome: kredit → despatch (3 Des 2026)

Owner 1 Des: "robot yang kerjakan semuanya dari awal sampai masuk ke accurate"; 3 Des: "Pastikan bisa jalan ya". Kode:
`lib/dome651-proses.ts` (isian + putaran), pintu tulis `tulisDome` di `lib/dome651.ts` (daftar TULIS sendiri), layar Robot Heinz ›
Kerjakan Dome, cron `dome-pantau` (urutan: proses → faktur → pantau).

- **Saklar** di layar (bawaan MATI). Aktif = tiap putaran cron (10 menit, 07–21 WITA) menuntaskan gudang 5–8; langkah 1–4 hanya
  pada **jam putaran penuh** (bawaan 10:30, 13:30, 17:00, 20:00 WITA meniru jam admin 28–30 Nov; bisa diubah di layar). Menyalakan /
  mengubah jam TIDAK menjalankan jam yang sudah lewat hari ini (slot itu ditandai tuntas). Slot ditandai tuntas bila langkah 1–4 tidak
  bergalat; galat baca = dicoba lagi 10 menit kemudian. Gudang tetap jalan walau 1–4 gagal baca. Saklar dibaca ulang sebelum tiap langkah.
- **Jalankan sekarang** = 1–8 sekali, walau mati/di luar jam (dialog konfirmasi). **Uji tanpa menyimpan** = baca semua layar + susun
  isian, tidak ada simpanan (hasilnya "Akan dikerjakan"; boleh juga saat macet).
- **Izin**: saklar, jam, Jalankan sekarang, Lanjutkan = kunci kapabilitas `order.robot_dome` (admin memegangnya; grup lain dicentang
  satu-satu di Akses Grup). Uji tanpa menyimpan, akun, baca = `order.create`.
- **MACET** = simpanan yang sudah DIKIRIM tetapi tidak terbukti (Dome menjawab tidak pasti/waktu habis, layar tidak bisa dibaca ulang,
  atau dokumennya masih tampil). Robot berhenti TOTAL (gudang juga), dicatat di `data/dome-robot/proses.json` (`macet`), cron diam,
  Jalankan sekarang ditolak, sampai manusia memeriksa layar Dome itu lalu menekan **Lanjutkan** — supaya tindakan yang tidak bisa
  dibatalkan (load plan, invoice) tidak pernah diulang otomatis. Penanda tulis-dulu `data/dome-robot/proses-kirim.json` dipasang
  sebelum tiap simpanan dan dilepas sesudah terbukti; yang tertinggal (server mati/deploy di tengah simpanan) = macet pada pemeriksaan
  berikutnya (di dalam antrean sesi, sebelum tiap langkah dan tiap dokumen gudang). Selama macet, tiap putaran cron dilaporkan gagal.
  Lanjutkan tidak memicu putaran penuh untuk jam yang sudah lewat.
- Isian = isian peramban, termasuk yang diubah JS layar: Setujui Semua kredit (jumlah berjalan + saldo diskresi `toCurrencyFormat`),
  Auto Allocate (FIFO per produk, UOM terbesar dulu, `previous_quantity` + `stock_quantity_on_hand` ikut), approve (Value < Rp75.000
  → tolak 906, Value 0 → 907; Value = nilai faktur sesudah barang kosong dipotong, 10/10 SO "Kurang" 1 Des cocok ±Rp1,11), load plan
  semua SO satu LP (truk dd1234, supir D001 "rijal", total berat/volume = jumlah float seperti JS), pick list type 8 + Pick
  konsolidasi, konfirmasi pick slip & pick list (GET; invoice terbit), despatch. Dicocokkan dengan halaman NYATA 1 Des: isian sama
  dengan yang diterima Dome hari itu (42 kredit, 10 alokasi, 49 approve, LP-21263 251,8706 kg, gudang).
- **Bukti = layar dibaca ulang**: sesudah tiap simpanan, dokumen yang dikirim harus hilang dari layar itu; masih tampil = MACET
  (di atas). Galat SEBELUM simpanan terkirim (layar berubah, angka tak terbaca, sesi habis) = putaran berhenti di bagian itu dan
  dicoba lagi putaran berikutnya; galat tampil di layar (seperti Kino).
- Gudang mengerjakan SEMUA dokumen berprinsipal "PT Heinz ABC Indonesia" di layarnya (juga yang dimulai admin), satu dokumen per
  simpanan, maks 20 per langkah per putaran. Baris tanpa prinsipal (LP-21261 kosong, rute NONE) tidak disentuh dan dicatat.
  Transfer order di layar load plan tidak dicentang (belum pernah terlihat; dicatat).
- Satu sesi Dome pada satu waktu (`laluKeluar` menggilirkan pantau/ekspor/proses/laporan); tulis tidak pernah login ulang (form
  login di jawaban = sesi habis, tidak ada yang tersimpan).
- **BELUM TERLIHAT**: baris LP Heinz di layar Buat pick list (hanya LP-21261 kosong yang pernah tertangkap). Bila kolom prinsipalnya
  ternyata kosong, robot melewatinya dengan catatan "Tidak disentuh" — terlihat di uji pertama.
- Peralihan: begitu diaktifkan, admin berhenti memproses Dome **dan** mengekspor/mengimpor Heinz manual.

### SO ditahan menunggu jawaban sales (owner 3 Des 2026)

"Kalau yang tidak ada masalah kredit dan alokasi, itu langsung bisa diproses, namun kalau yang ada, tetap harus di capture ke sales
dulu dan pada saat alokasi, jika ada stoknya 0, harus diinfo juga ke sales." Pilihan owner: SO kredit DITAHAN sampai sales menjawab;
SO barang kurang/kosong JUGA ditahan; sales Heinz belum punya akun aplikasi, jadi capture dikirim lewat tombol WA di layar Robot
Heinz dan ADMIN menekan Lanjutkan / Batalkan sesudah sales membalas; No HP sales diisi di layar itu.

- Langkah 1–3 jalan TIAP putaran saat aktif (SO tanpa masalah langsung diproses, keputusan dikerjakan ≤ 10 menit); load plan tetap
  di jam putaran penuh.
- **Kredit**: semua SO di layar Cek kredit = bermasalah kredit (Dome hanya menampilkan yang lewat batas/terlambat) -> Biarkan +
  masuk `data/dome-robot/tertahan.json` dengan toko, sales (nama di Dome), nilai, batas kredit, piutang, terlambat, saldo. Lanjutkan =
  setujui (JS layar persis seperti Setujui Semua untuk SO itu saja); Batalkan = tolak 803 (Outstanding Invoice).
- **Barang kurang**: Alokasi tetap Auto Allocate semua (stok dibagi FIFO); SO yang di layar Approve punya kolom "Kurang" (tooltip
  SKU/Asli/Order/Confirm) -> Biarkan + masuk daftar dengan barang yang kurang (SKU principal -> nama lewat Heinz.xlsx + master
  barang). Lanjutkan = aturan biasa (tetap ditolak bila < Rp75.000); Batalkan = tolak 907 (Out of stock).
- Keputusan = satu berkas per SO `data/dome-robot/keputusan/<kredit|stok>-<soId>.json` (siapa, kapan). Hanya SO yang ada di daftar
  ditahan terakhir yang bisa diputus; Urungkan selama belum dikerjakan. Sesudah putaran yang membaca kedua layar tanpa galat, keputusan
  yang dibaca di awal dihapus (dikerjakan, atau SO-nya sudah tidak tampil) dan dicatat di `keputusan-riwayat.jsonl`.
- Pesan WA per sales: daftar SO ditahan yang belum diputus + rincian, minta balasan LANJUT/BATAL per nomor SO (`pesanWaSales`).
  No HP + tautan WA hanya untuk pemegang `order.robot_dome`.
- Nomor SO Dome bisa tanpa akhiran ("SO-240559", ditemukan uji 3 Des) — semua pengenal memakai `NO_SO`.

## Mode baca (terpasang)

- Akun robot diisi admin di **Penjualan › Robot Heinz** (`/principal-order/robot-heinz`): user/password Dome + (opsional) user/password
  pintu server bila berbeda; kedua lapis diuji ke Dome dulu (GET /home harus memuat tautan Log out), lalu
  disimpan terenkripsi di `data/dome-robot/akun.json`. Password tidak pernah ditampilkan balik; Claude tidak pernah melihatnya.
- Cron VPS memanggil `/api/cron/dome-pantau` (tiap 10 menit 07–21 WITA): delapan layar di atas dibuka, jumlah dokumen yang menunggu
  dicatat (SO/LP/pick slip/pick list unik; load plan lewat POST Refresh — tanpa itu layarnya selalu kosong), dan saat ada antrean
  halamannya disimpan utuh (maks 3 per langkah) di `data/dome-robot/contoh/`. Saklar darurat: env `DOME_ROBOT=mati`.
- Semua request lewat `bacaDome()`: hanya GET ke daftar halaman baca; alamat tulis ditolak sebelum request.
- **Satu sesi per user** (30 Nov 2026, `js/sfGuardAuth/signinSuccess.js`): login kedua dengan user yang sama ditolak
  `simultaneous_log_in_error` ("Another user with this username is currently logged onto the system"). Robot menutup sesinya
  (GET `/logout`) sesudah uji login, sesudah setiap putaran, dan sesudah tarikan laporan; galat itu dilaporkan sebagai "akun
  sedang dipakai di tempat lain". Robot TIDAK memakai `utility/resetUserLogin` (menendang sesi orang). Tetap disarankan akun
  Dome khusus robot. Uji login memakai Daftar SO, bukan `/home` (akun ARI dijawab 403 di `/home`); 403 dilaporkan sebagai
  "akun tidak punya akses ke halaman X".
- "Harus 2x" di peramban terjawab (30 Nov 2026): pintu server menerima heinz (`/js/sidebar.js` = 200), lalu APLIKASI
  menjawab form login dengan status 401 (±2,7 KB, bukan halaman 401 Apache ±470 byte), sehingga peramban memunculkan popup lagi.
  Robot: 401 berisi form `signin[username]` = lanjut login aplikasi; 401 tanpa form = pintu menolak (galat menyebut user).
  Putaran yang berhenti mencatat sebabnya (`berhenti`).
- Server menjangkau Dome: dicek 30 Nov 2026 dari VPS dan dari kontainer frontend → 401 (minta login), tidak diblokir.

## Yang harus disiapkan / diputuskan sebelum robot menulis

1. **Akun Dome khusus robot** — diisi admin di layar Robot Heinz.
2. ~~Server bisa menjangkau Dome~~ — terbukti 30 Nov 2026.
3. **Jadwal putaran** (mis. tiap 30 menit jam kerja) dan **alasan tolak** yang dipilih untuk SO < Rp75.000; nilai yang
   dibandingkan = kolom "Value" layar Approve (BELUM dipastikan termasuk PPN atau tidak).
4. **Load plan**: satu LP per putaran untuk semua SO siap? truk/supir bawaan?
5. **Pick list**: "Pick per tagihan" atau "Pick konsolidasi" (tanya admin).
6. Peralihan: begitu robot mengekspor (langkah 9), admin berhenti mengekspor manual — ekspor robot menandai invoice
   "sudah diekspor" sehingga ekspor admin tanpa centang "termasuk yang diekspor sebelumnya" melewatinya.

## BELUM TERLIHAT (antrean kosong saat dibaca)

Nama isian persis untuk langkah 1, 2, 3, 4, 6, 8 hanya muncul bila ada baris menunggu — itulah yang ditangkap mode baca
(`data/dome-robot/contoh/`). Sesudah tertangkap, tiap langkah tulis dinyalakan satu per satu dengan uji 1 dokumen + baca ulang,
atas izin owner per langkah.
