/*
 * Tujuan: Satu kunjungan sekali jalan (owner 28 Des 2026: "sales sudah check-in, sales tidak bisa pindah ke tab lain sebelum menyelesaikan check-in
 *   tersebut"), bagian MURNI: halaman yang tetap boleh dibuka selama kunjungan belum check-out, dan gabungan bacaan server dengan antrean di ponsel.
 * Caller: app/(dashboard)/form-kontrol/KunciKunjungan.tsx, ./terbuka-db.ts (tipe). Uji: ./terbuka.test.ts.
 * Dependensi: ./luring (kunciKunjungan, ItemLuring).
 * Main Functions: gabungAntrean, bolehDibuka.
 * Side Effects: tidak ada.
 */
import { kunciKunjungan, type ItemLuring } from "./luring";

export type KunjunganTerbuka = { salesCode: string; custCode: string; principle: string; date: string; custName: string; /** Jam check-in (ISO). */ sejak: string };

/**
 * Kunjungan terbuka menurut server + kiriman yang masih di ponsel: check-in yang belum terkirim ikut terbuka, check-out yang belum terkirim (juga yang
 * ditolak: Sales mengurusnya dari peringatannya sendiri) sudah selesai. Check-in yang ditolak server tidak mengunci: kunjungannya tidak ada di server dan
 * bisa tidak terbuka lagi, sedangkan jalan mengirimnya ke SPV ada di Rute hari ini. `milik` = catatan akun ini di ponsel, karena antreannya dipakai
 * bersama semua akun di ponsel itu: check-in akun lain tidak mengunci akun ini.
 */
export function gabungAntrean(server: readonly KunjunganTerbuka[], antrean: readonly ItemLuring[], milik: readonly KunjunganTerbuka[]): KunjunganTerbuka[] {
    const m = new Map(server.map((k) => [kunciKunjungan(k), k])), punya = new Set(milik.map(kunciKunjungan));
    for (const x of antrean) {
        const b = x.body as Record<string, unknown>, k = { salesCode: String(b.salesCode), custCode: String(b.custCode), principle: String(b.principle), date: String(b.date) };
        if (x.jalur === "checkin" && !x.gagal && punya.has(x.kunci) && !m.has(x.kunci)) m.set(x.kunci, { ...k, custName: x.namaToko ?? k.custCode, sejak: typeof b.waktuPerangkat === "string" ? b.waktuPerangkat : x.dibuatPada });
        if (x.jalur === "checkout") m.delete(x.kunci);
    }
    return [...m.values()];
}

const urai = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
/**
 * Halaman yang boleh dibuka selama ada kunjungan terbuka: kunjungan itu sendiri beserta ordernya, laporan "toko sudah bayar" yang dibuka dari notanya,
 * dan Cara manual (untuk saat sistem terganggu).
 */
export function bolehDibuka(path: string, q: { get(nama: string): string | null }, terbuka: readonly KunjunganTerbuka[], hariIni: string): boolean {
    const m = /^\/form-kontrol\/visit\/([^/]+)(?:\/order)?\/?$/.exec(path);
    if (m) return terbuka.some((k) => k.custCode === urai(m[1]) && k.salesCode === q.get("salesCode") && k.principle === q.get("principle") && k.date === (q.get("date") || hariIni));
    return path === "/pemulihan" || (path === "/kredit" && Boolean(q.get("lapor")));
}
