import { createHash } from "node:crypto";
import { isIP } from "node:net";

// Satu proses frontend. Jangan catat email, alamat jaringan, atau isi permintaan.
const JENDELA = 900_000;
const gagal = new Map<string, number[]>();
const berlangsung = new Map<string, number>();
const antre: (() => void)[] = [];
let aktif = 0;
const kunci = (s: string) => createHash("sha256").update(s).digest("hex");

function batas(key: string, max: number, now: number) {
    const data = (gagal.get(key) ?? []).filter(t => now - t < JENDELA);
    if (data.length) gagal.set(key, data);
    else gagal.delete(key);
    if (data.length >= max) return Math.ceil((data[0] + JENDELA - now) / 1000);
    return data.length + (berlangsung.get(key) ?? 0) >= max ? 2 : 0;
}

const tolak = (detik: number) => Response.json({ message: "Terlalu banyak percobaan. Coba lagi sebentar." },
    { status: 429, headers: { "Retry-After": String(detik), "X-Retry-After": String(detik) } });

/** Batasi pekerjaan hash yang berjalan bersamaan. Kegagalan dibatasi per akun dan IP, tanpa mengunci kantor karena login sah. */
export async function loginBersama(req: Request, jalankan: () => Promise<Response>) {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip") || "";
    const jaringan = kunci("ip:" + (isIP(ip) ? ip : "lokal"));
    if (antre.length >= 180) return tolak(10);
    if (aktif >= 6) await new Promise<void>(resolve => antre.push(resolve));
    else aktif++;
    try {
        if (req.signal.aborted) return new Response(null, { status: 408 });
        const isi = await req.clone().json().catch(() => null);
        const akun = kunci("akun:" + (typeof isi?.email === "string" ? isi.email.trim().toLowerCase() : "kosong"));
        const now = Date.now();
        if (gagal.size > 4096) {
            for (const [key, ts] of gagal) if (now - ts[ts.length - 1] >= JENDELA) gagal.delete(key);
            if (gagal.size > 8192) return tolak(60);
        }
        // Satu kantor = satu IP: 105 Sales masuk di pagi yang sama, salah ketik sandi wajar. 30 gagal/15 mnt mengunci SEMUA orang di kantor,
        // jadi plafon jaringan 120; tebak sandi tetap tertahan plafon 6 gagal per akun.
        const tunggu = Math.max(batas(jaringan, 120, now), batas(akun, 6, now));
        if (tunggu) return tolak(tunggu);
        const keys = [akun, jaringan];
        for (const key of keys) berlangsung.set(key, (berlangsung.get(key) ?? 0) + 1);
        try {
            const res = await jalankan();
            if (res.ok) gagal.delete(akun);
            else if (res.status >= 400 && res.status < 500 && res.status !== 429) {
                for (const key of keys) gagal.set(key, [...(gagal.get(key) ?? []), Date.now()]);
            }
            return res;
        } finally {
            for (const key of keys) {
                const sisa = (berlangsung.get(key) ?? 1) - 1;
                if (sisa) berlangsung.set(key, sisa);
                else berlangsung.delete(key);
            }
        }
    } finally {
        const berikut = antre.shift();
        if (berikut) berikut(); else aktif--;
    }
}
