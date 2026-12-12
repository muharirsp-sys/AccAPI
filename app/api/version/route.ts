/*
 * Tujuan: Beri tahu commit mana yang sedang berjalan di container ini, supaya CI bisa memastikan deploy BENAR-BENAR berganti.
 * Caller: .github/workflows/deploy.yml (lewat scripts/wait-for-deploy.mjs) setelah webhook Coolify dipicu.
 * Dependensi: variabel lingkungan APP_COMMIT_SHA yang di-bake Dockerfile.frontend dari build-arg GIT_SHA.
 * Side Effects: tidak ada. Publik tanpa login; hanya memuat SHA commit (repo ini publik), tidak ada rahasia.
 */
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export function GET() {
    return NextResponse.json(
        { sha: process.env.APP_COMMIT_SHA || 'unknown' },
        { headers: { 'Cache-Control': 'no-store' } },
    );
}
