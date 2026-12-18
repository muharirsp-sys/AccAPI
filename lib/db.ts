import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

// D4 cutover: PostgreSQL. Rollback = kembalikan DATABASE_URL file:sqlite.db + revert branch.
//
// Timeout WAJIB eksplisit. Default `pg` adalah connectionTimeoutMillis: 0 = menunggu
// SELAMANYA saat pool habis, dan tanpa statement_timeout satu query nyangkut menahan
// koneksinya tanpa batas. Kombinasi itu yang bikin request "pending" bermenit-menit
// tanpa error: pool kering, semua request antre di belakangnya.
// Gunakan satu pool untuk semua entrypoint Next dalam proses yang sama.
const globalPg = globalThis as typeof globalThis & { accapiPg?: Pool };
function poolBaru() {
    const instance = new Pool({
        connectionString: process.env.DATABASE_URL,
        max: Number(process.env.PG_POOL_MAX || 20),
        // Sisakan beberapa koneksi hangat di produksi. Tanpa ini semua koneksi ditutup setelah 30 dtk sepi, sehingga permintaan
        // berikutnya (termasuk cek sesi login) harus membuka koneksi baru; 18 Des 2026 pembukaan itu yang gagal 10 dtk saat proses
        // web tertahan ("Failed to get session"). Koneksi hangat = permintaan menunggu, bukan galat. Di luar produksi 0, supaya
        // proses uji tetap bisa selesai sendiri.
        min: process.env.NODE_ENV === "production" ? Number(process.env.PG_POOL_MIN || 4) : 0,
        keepAlive: true,
        connectionTimeoutMillis: 10_000,
        idleTimeoutMillis: 30_000,
        // ponytail: satu angka global. Naikkan lewat env kalau ada satu statement (bukan satu
        // route) yang memang perlu lebih lama — job panjang biasanya banyak query pendek.
        statement_timeout: Number(process.env.PG_STATEMENT_TIMEOUT_MS || 60_000),
    });

    // Client idle yang diputus DB/proxy melempar error di luar konteks request; tanpa handler
    // ini prosesnya ikut mati.
    instance.on('error', (err) => {
        console.error('[pg] idle client error:', err.message);
    });

    return instance;
}
export const pool = process.env.NODE_ENV === "test" ? poolBaru() : (globalPg.accapiPg ??= poolBaru());
export const db = drizzle(pool);
