// Tujuan: Setelah webhook Coolify dipicu, TUNGGU sampai container produksi benar-benar menjalankan commit ini; picu ulang sekali bila macet; gagal keras bila tetap tidak berganti.
// Caller: .github/workflows/deploy.yml (langkah "Verify this commit is live", setelah langkah curl webhook).
// Dependensi: Node >= 18 (fetch), env DEPLOY_URL, EXPECTED_SHA, COOLIFY_WEBHOOK_URL, COOLIFY_TOKEN, SKIP_FIRST_TRIGGER=1; endpoint GET <DEPLOY_URL>/api/version.
// Main Functions: trigger(), runningSha(), main().
// Side Effects: POST ke webhook Coolify (1x awal + paling banyak 1x ulang). Tidak menulis apa pun lainnya.
//
// Latar: 11 Des 2026 job Coolify `CoolifyTask` (batas 600 dtk, tidak bisa diubah lewat setelan) kena TimeoutExceeded
// karena penarikan image dari GHCR macet; webhook tetap membalas "started" dan CI tetap hijau, padahal container lama
// tidak diganti. Skrip ini menutup celah itu: hijau hanya bila SHA yang berjalan = SHA yang dibangun.

const env = (k) => (process.env[k] || '').trim();
const base = env('DEPLOY_URL').replace(/\/+$/, '');
const expected = env('EXPECTED_SHA');
const hook = env('COOLIFY_WEBHOOK_URL');
const token = env('COOLIFY_TOKEN');
const WAIT_MS = Number(env('WAIT_MINUTES') || 13) * 60_000; // > batas 600 dtk CoolifyTask
const POLL_MS = Number(env('POLL_SECONDS') || 20) * 1000;
const RETRIES = Number(env('RETRIGGERS') || 1);
const SKIP_FIRST = env('SKIP_FIRST_TRIGGER') === '1'; // webhook awal sudah dipicu langkah curl sebelumnya

if (!base || !expected) {
  console.error('::error::DEPLOY_URL dan EXPECTED_SHA wajib diisi');
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toISOString().slice(11, 19);

async function trigger() {
  if (!hook) throw new Error('COOLIFY_WEBHOOK_URL kosong');
  const res = await fetch(hook, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.text()).slice(0, 200);
  if (!res.ok) throw new Error(`webhook Coolify membalas ${res.status}: ${body}`);
  console.log(`[${stamp()}] webhook Coolify: ${res.status} ${body}`);
}

async function runningSha() {
  try {
    const res = await fetch(`${base}/api/version`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return `HTTP ${res.status}`;
    const json = await res.json();
    return String(json.sha || 'kosong');
  } catch (e) {
    return `tak terjangkau (${e instanceof Error ? e.message : e})`; // container sedang diganti = wajar
  }
}

async function waitFor(deadline) {
  let last = '';
  while (Date.now() < deadline) {
    const sha = await runningSha();
    if (sha === expected) return true;
    if (sha !== last) console.log(`[${stamp()}] berjalan: ${sha} (menunggu ${expected.slice(0, 8)})`);
    last = sha;
    await sleep(POLL_MS);
  }
  return false;
}

async function main() {
  const current = await runningSha();
  if (current === expected) {
    console.log(`Commit ${expected.slice(0, 8)} sudah berjalan; tidak perlu memicu deploy.`);
    return;
  }
  console.log(`Sekarang berjalan: ${current}. ${SKIP_FIRST ? 'Menunggu' : 'Memicu'} deploy ${expected.slice(0, 8)}.`);
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    if (!(attempt === 0 && SKIP_FIRST)) await trigger();
    if (await waitFor(Date.now() + WAIT_MS)) {
      console.log(`Deploy terverifikasi: ${expected.slice(0, 8)} berjalan di ${base}`);
      return;
    }
    if (attempt < RETRIES) console.log(`::warning::Belum berganti setelah ${WAIT_MS / 60000} menit; memicu ulang (percobaan ${attempt + 2}).`);
  }
  console.error(`::error::Deploy TIDAK terverifikasi: ${base}/api/version tidak pernah menampilkan ${expected}. Cek Coolify (CoolifyTask timeout? tarik image GHCR lambat?) dan picu ulang manual.`);
  process.exit(1);
}

main().catch((e) => {
  console.error(`::error::${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
