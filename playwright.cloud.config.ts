/*
 * Tujuan: Menjalankan uji layar di sesi cloud (Linux), tempat Microsoft Edge pada playwright.config.ts tidak tersedia.
 * Caller: skill verify (.claude/skills/verify/SKILL.md): `npx playwright test --config playwright.cloud.config.ts <spec>`.
 * Dependensi: @playwright/test, playwright.config.ts, Chrome lewat CHROME_PATH atau Chromium bawaan Playwright, `npm run dev`.
 * Main Functions: konfigurasi bawaan (proyek "chromium" + webServer).
 * Side Effects: menyalakan server dev lokal dengan LOCAL_AUTH_BYPASS=true (hanya berlaku di localhost dan bukan di build produksi).
 */
import { defineConfig, devices } from "@playwright/test";
import dasar from "./playwright.config";

const alamat = process.env.PLAYWRIGHT_BASE_URL || "http://localhost:3000";

export default defineConfig({
  ...dasar,
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], launchOptions: { executablePath: process.env.CHROME_PATH || undefined } },
    },
  ],
  webServer: {
    command: "npm run dev",
    url: alamat,
    reuseExistingServer: true,
    timeout: 180_000,
    env: { LOCAL_AUTH_BYPASS: "true" },
  },
});
