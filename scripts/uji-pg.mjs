// Tujuan: Menjalankan semua uji yang butuh Postgres (berkas *.test.ts yang menyebut AM040_DATABASE_URL) tanpa boleh ada yang terlewat diam-diam.
// Caller: `npm run test:pg`; CI `deploy.yml` job uji-database. Lokal: siapkan basis data BARU seperti langkah job itu, lalu jalankan ini.
// Dependensi: git, tsx, AM040_DATABASE_URL (basis data uji, bukan produksi), serta `python` + requirements backend untuk uji order cabang.
// Main Functions: cari berkas, jalankan yang boleh berbarengan (2), lalu yang mengatur hak peran satu per satu; uji dilewati = gagal.
// Side Effects: skema/baris uji di basis data itu; keluar kode 1 bila ada uji gagal atau dilewati.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";

if (!process.env.AM040_DATABASE_URL) {
  console.error("::error::AM040_DATABASE_URL belum diisi, jadi uji database tidak bisa dijalankan.");
  process.exit(1);
}

// Peran Postgres berlaku untuk seluruh server, jadi berkas ini tidak boleh berbarengan dengan uji lain.
const SENDIRI = ["lib/invoice-outbox-event.test.ts", "lib/kasir/baca-pg.test.ts", "lib/order-cabang-pg.test.ts", "lib/pelunasan-ddl-pg.test.ts"];
const semua = execFileSync("git", ["grep", "-l", "--untracked", "AM040_DATABASE_URL", "--", "*.test.ts"], { encoding: "utf8" }).trim().split("\n");
const hilang = SENDIRI.filter((f) => !semua.includes(f));
if (hilang.length) throw new Error(`Daftar SENDIRI di scripts/uji-pg.mjs sudah usang: ${hilang.join(", ")}`);

let gagal = false;
for (const [bareng, berkas] of [[2, semua.filter((f) => !SENDIRI.includes(f))], [1, SENDIRI]]) {
  const anak = spawn(process.execPath, ["--import", "tsx", "--test", "--test-reporter=tap", `--test-concurrency=${bareng}`, ...berkas], { stdio: ["ignore", "pipe", "inherit"] });
  let keluaran = "";
  anak.stdout.setEncoding("utf8").on("data", (d) => { keluaran += d; process.stdout.write(d); });
  const [kode] = await once(anak, "close");
  const dilewati = keluaran.split("\n").filter((b) => /^\s*ok \d+ .*# SKIP/.test(b));
  for (const b of dilewati) console.error(`::error::Uji dilewati: ${b.trim()}`);
  gagal ||= kode !== 0 || dilewati.length > 0;
}
process.exitCode = gagal ? 1 : 0;
