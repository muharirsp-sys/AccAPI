import { monitorEventLoopDelay } from "node:perf_hooks";
import { pool } from "@/lib/db";

// Proses web satu thread: satu pekerjaan sinkron yang panjang menahan SEMUA permintaan. 18 Des 2026 (12 kejadian, 11.19–16.52 WITA)
// koneksi baru ke Postgres gagal "connection timeout" 10 dtk sementara Postgres menunggu kiriman dari proses ini — proses web yang
// tertahan, bukan slot koneksi yang habis. Riwayat CPU server tidak ada, jadi pelakunya tidak terbukti. Sejak ini jeda > 1 dtk dicatat
// tiap 10 dtk bersama keadaan pool dan memori, supaya kejadian berikutnya bisa dicocokkan dengan baris log di sekitarnya.
const proses = globalThis as typeof globalThis & { accapiPantauLoop?: boolean };
if (!proses.accapiPantauLoop && process.env.NODE_ENV === "production" && process.env.NEXT_PHASE !== "phase-production-build") {
    proses.accapiPantauLoop = true;
    const jeda = monitorEventLoopDelay({ resolution: 50 });
    jeda.enable();
    setInterval(() => {
        const tertahanMs = Math.round(jeda.max / 1e6);
        jeda.reset();
        if (tertahanMs >= 1000) {
            console.warn("[loop]", JSON.stringify({ tertahanMs, total: pool.totalCount, bebas: pool.idleCount, antre: pool.waitingCount,
                rssMb: Math.round(process.memoryUsage.rss() / 1_048_576) }));
        }
    }, 10_000).unref();
}

/** Log agregat tanpa isi transaksi, lokasi, atau identitas pengguna. */
function pantauJks(aksi: "login" | "rute" | "kunjungan" | "checkin" | "checkout" | "nota", mulai: number, status: number) {
    const ms = Math.round(performance.now() - mulai);
    if (ms >= 1000 || status >= 400 || pool.waitingCount > 0) {
        console.warn("[jks]", JSON.stringify({ aksi, ms, status, total: pool.totalCount, bebas: pool.idleCount, antre: pool.waitingCount }));
    }
    return ms;
}


export async function ukurJks(aksi: Parameters<typeof pantauJks>[0], req: Request, jalankan: (r: Request) => Promise<Response>) {
    const awal = performance.now();
    try {
        const response = await jalankan(req);
        const ms = pantauJks(aksi, awal, response.status);
        response.headers.set("Server-Timing", `app;dur=${ms}`);
        return response;
    } catch (error) {
        pantauJks(aksi, awal, 500);
        throw error;
    }
}
