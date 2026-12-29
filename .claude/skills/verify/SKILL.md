---
name: verify
description: Buktikan perubahan AccAPI (web-super) benar dengan menjalankannya, bukan dengan membacanya. Pakai sebelum menyebut pekerjaan selesai, sebelum membuka PR, dan setelah memperbaiki bug. Tidak perlu untuk perubahan yang hanya berisi dokumen.
---

<!--
Tujuan: Langkah uji ujung ke ujung untuk agen, di cloud maupun laptop, sesuai gerbang CI repo ini.
Caller: /verify, atau agen sendiri sebelum menyatakan selesai.
Dependensi: package.json, python_backend/requirements.txt, .github/workflows/deploy.yml, scripts/uji-pg.mjs, playwright.cloud.config.ts.
Main Functions: siapkan, cek statis, uji logika, uji database, uji layar, laporkan.
Side Effects: memasang dependensi dan membuat database uji LOKAL sekali pakai; tidak pernah menyentuh produksi atau Accurate.
-->

Jalankan semuanya dari root repo. Pilih langkah dari tabel; jangan menjalankan semuanya untuk perubahan kecil.

| Yang berubah | Langkah |
|---|---|
| `.ts` / `.tsx` apa pun | 1, 2, 3 |
| `python_backend/**` | 1, 4 |
| `db/**`, migrasi, SQL, berkas dengan uji `*-pg.test.ts` | 1, 2, 3, 5 |
| layar di `app/(dashboard)`, `app/(auth)`, `components/**` | 1, 2, 3, 6 |
| `.github/**`, `scripts/guardian/**` | 7 |

Lint, `npm test`, dan uji database bisa lebih dari 2 menit. Beri batas waktu 10 menit atau jalankan di latar belakang.

## 1. Siapkan

```bash
[ -d node_modules ] || npm ci
```

Untuk langkah 4 dan 5 pasang juga kebutuhan Python (CI memakai Python 3.12):

```bash
python3 -m venv /tmp/accapi-py && . /tmp/accapi-py/bin/activate
pip install -r python_backend/requirements.txt pyflakes pytest
```

## 2. Cek statis

```bash
npm run lint
npx tsc --noEmit
```

## 3. Uji logika

Mulai dari uji berkas yang disentuh, lalu semuanya:

```bash
npx tsx --test lib/NAMA.test.ts
npm test
```

## 4. Uji Python

```bash
npm run test:python
python -m pyflakes python_backend/*.py python_backend/routers/*.py | grep -E "undefined name|referenced before assignment"
```

Baris kedua harus kosong. Uji ini tidak memanggil Accurate atau AI berbayar.

## 5. Uji database

Selalu pakai database baru di mesin ini. Jangan pernah mengisi `AM040_DATABASE_URL` dengan alamat produksi.

```bash
service postgresql start
su postgres -c "psql -v ON_ERROR_STOP=1 -c \"ALTER USER postgres PASSWORD 'uji-lokal'\" -c 'DROP DATABASE IF EXISTS accapi_uji' -c 'CREATE DATABASE accapi_uji'"
export DATABASE_URL=postgres://postgres:uji-lokal@127.0.0.1:5432/accapi_uji
npx drizzle-kit push --force
node scripts/migrate-pg.mjs
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -f docs/handover/DDL_ADR004.sql
AM040_DATABASE_URL="$DATABASE_URL" npm run test:pg
```

Uji yang dilewati dihitung gagal. Itu disengaja.

## 6. Uji layar

Server dev dengan `LOCAL_AUTH_BYPASS=true` masuk sebagai admin tiruan dan hanya berlaku di localhost. Hampir semua uji `tests/fiori-*.spec.ts`
memalsukan API-nya, jadi tidak perlu database atau Accurate. Konfigurasi cloud menyalakan servernya sendiri:

```bash
npx playwright test --config playwright.cloud.config.ts tests/fiori-NAMA.spec.ts
```

- Selalu sebut nama spec-nya. Tanpa nama, Playwright ikut memuat uji yang butuh akun QA dan berhenti.
- Chrome dibaca dari `CHROME_PATH`. Bila kosong, coba `npx playwright install chromium` sekali. Bila itu ditolak, jangan cari jalan lain: tulis
  "uji layar belum dijalankan" di laporan.
- `npm run dev` menambahkan blok `nextjs-agent-rules` ke `AGENTS.md`. Kembalikan dengan `git checkout -- AGENTS.md` sebelum commit, kecuali
  perubahanmu memang di berkas itu.
- Lihat sendiri tangkapan layarnya di `test-results/`, untuk lebar ponsel (360 sampai 400 px), desktop, dan mode gelap.
- `tests/fiori-ui-kit.spec.ts` membandingkan gambar yang direkam di Edge Windows. Beda piksel di Linux bukan bukti layar rusak.
- Layar yang belum punya spec: tulis satu spec kecil dengan data contoh generik (PRINCIPLE A, SALES A).

## 7. Uji penjaga PR

```bash
node --test tests/guardian/*.test.mjs
```

## Coba rusakkan

Setelah jalur normal lulus, coba yang paling mungkin terjadi di lapangan untuk bagian yang diubah: klik kirim dua kali, jawaban server putus atau
502 (harus "tidak pasti", bukan "gagal"), angka 0 dan kosong, tanggal di batas hari WITA, berkas Excel dengan kolom hilang, akun tanpa izin.

## Yang tidak bisa dibuktikan di sini

Tulis ke Accurate, robot di laptop, portal principal, dan WhatsApp. Jangan mencobanya untuk menguji. Sebutkan bagian itu belum teruji dan apa yang
perlu dicek pemilik setelah rilis.

## Laporkan

Tulis perintah yang dijalankan dan ringkasan hasilnya. Bila tidak bisa dibangun atau dijalankan, tulis galatnya. Jangan menyebut selesai untuk
langkah yang tidak dijalankan.
