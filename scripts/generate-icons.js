/**
 * Tujuan: Membuat semua turunan logo CV. Surya Perkasa (lambang, logo mendatar, ikon PWA, favicon) dari satu berkas induk.
 * Caller: npm run generate-icons, dijalankan tangan setelah logo induk diganti.
 * Dependensi: sharp; public/brand/logo_SP.png (induk 1333 x 1101 px, transparan: lambang di atas, tulisan di bawah).
 * Main Functions: ubin (lambang di atas ubin hitam), ico (favicon.ico berisi PNG), main.
 * Side Effects: Menimpa public/brand/logo_SP_mark.png, public/brand/logo_SP_lockup.png, public/icons/icon-*.png, favicon-*.png,
 *   apple-touch-icon.png, dan app/favicon.ico. Tangkapan layar PWA (screenshot-*.png) tidak dibuat di sini.
 */
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");

const AKAR = path.join(__dirname, "..");
const BRAND = path.join(AKAR, "public", "brand");
const ICONS = path.join(AKAR, "public", "icons");
const INDUK = path.join(BRAND, "logo_SP.png");
// Letak dua bagian di berkas induk; ikut berubah bila induknya diganti.
const LAMBANG = { left: 205, top: 0, width: 1043, height: 933 };
const TULISAN = { left: 0, top: 996, width: 1333, height: 105 };
const HITAM = "#0d0d0f"; // sama dengan --shell di app/fiori.css

const bagian = (kotak, ukuran) => sharp(INDUK).extract(kotak).resize(ukuran).png().toBuffer();

/** Lambang di tengah ubin hitam. `isi` = lebar lambang terhadap ubin; `lengkung` = radius sudut terhadap ubin. */
async function ubin(sisi, isi, lengkung) {
  const lambang = await bagian(LAMBANG, { width: Math.round(sisi * isi) });
  const r = Math.round(sisi * lengkung);
  const alas = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${sisi}" height="${sisi}"><rect width="${sisi}" height="${sisi}" rx="${r}" fill="${HITAM}"/></svg>`);
  return sharp(alas).composite([{ input: lambang, gravity: "centre" }]).png().toBuffer();
}

/** Bungkus PNG menjadi .ico (kepala 6 byte + 16 byte per gambar). */
function ico(gambar) {
  const kepala = Buffer.alloc(6 + 16 * gambar.length);
  kepala.writeUInt16LE(1, 2);
  kepala.writeUInt16LE(gambar.length, 4);
  let letak = kepala.length;
  gambar.forEach(({ sisi, png }, i) => {
    const p = 6 + 16 * i;
    kepala.writeUInt8(sisi % 256, p);
    kepala.writeUInt8(sisi % 256, p + 1);
    kepala.writeUInt16LE(1, p + 4);
    kepala.writeUInt16LE(32, p + 6);
    kepala.writeUInt32LE(png.length, p + 8);
    kepala.writeUInt32LE(letak, p + 12);
    letak += png.length;
  });
  return Buffer.concat([kepala, ...gambar.map((g) => g.png)]);
}

async function main() {
  const tulis = (nama, isi) => fs.writeFileSync(path.join(ICONS, nama), isi);

  fs.writeFileSync(path.join(BRAND, "logo_SP_mark.png"), await bagian(LAMBANG, { height: 128 }));
  // Logo mendatar 720 x 120: lambang, lalu tulisan setinggi 44 px di tengah.
  const lambang = await bagian(LAMBANG, { height: 120 });
  const tulisan = await bagian(TULISAN, { height: 44 });
  await sharp({ create: { width: 720, height: 120, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: lambang, left: 0, top: 0 }, { input: tulisan, left: 158, top: 38 }])
    .png().toFile(path.join(BRAND, "logo_SP_lockup.png"));

  for (const s of [72, 96, 128, 144, 152, 192, 384, 512]) tulis(`icon-${s}x${s}.png`, await ubin(s, 0.76, 0.18));
  // Maskable: Android memotong sampai lingkaran 80%, jadi lambang lebih kecil dan alas penuh. iOS membulatkan sendiri.
  for (const s of [192, 512]) tulis(`icon-maskable-${s}x${s}.png`, await ubin(s, 0.56, 0));
  tulis("apple-touch-icon.png", await ubin(180, 0.76, 0));
  const kecil = await Promise.all([16, 32, 48].map(async (sisi) => ({ sisi, png: await ubin(sisi, 0.9, 0.18) })));
  tulis("favicon-16x16.png", kecil[0].png);
  tulis("favicon-32x32.png", kecil[1].png);
  fs.writeFileSync(path.join(AKAR, "app", "favicon.ico"), ico(kecil));
  console.log("Logo dan ikon selesai dibuat.");
}

main().catch((galat) => { console.error(galat); process.exitCode = 1; });
