/*
 * Tujuan: Sales yang sudah check-in tetap di kunjungan itu sampai check-out (owner 28 Des 2026). Menu, tab, dan tautan lain ditahan dengan penjelasan,
 *   dan halaman lain yang terbuka lewat Kembali atau alamat langsung diganti jalan kembali ke kunjungannya.
 * Caller: app/(dashboard)/layout.tsx (akun berizin form_kontrol.submit); useKunjunganTerbuka: visit/[custCode]/Kunjungan.tsx.
 * Dependensi: lib/form-kontrol/terbuka (murni), ./luring (antrean ponsel), ./visit/[custCode]/langkah (alamat), components/ui/Dialog.
 * Main Functions: KunciKunjungan (default), useKunjunganTerbuka.
 * Side Effects: GET /api/form-kontrol/kunjungan-terbuka; mengirim antrean ponsel selama terkunci; localStorage fk-terbuka-<akun> supaya kuncinya tetap ada tanpa sinyal (dibuang saat keluar akun).
 *
 * Yang ditolak server dan milik akun lain di ponsel yang sama tidak mengunci (gabungAntrean). Lewat tengah malam kuncinya lepas sendiri, juga tanpa sinyal.
 *
 * Catatan ponsel bisa tertinggal bila jawaban check-out hilang atau daftar server datang terlambat (owner 31 Des 2026). Karena itu layar kunjungan yang sudah
 * "Selesai" melepas kuncinya sendiri (Kunjungan.tsx, `tandai`), dan check-out yang masih di ponsel saat daftar diminta dianggap selesai (muat).
 *
 * Server yang menentukan bila terbaca; tanpa sinyal dipakai catatan ponsel. Tidak terbaca sama sekali = tidak dikunci. Check-in di toko lain tetap
 * ditolak server (saveCheckin), jadi kunci di layar ini hanya mencegah Sales meninggalkan kunjungan tanpa sengaja.
 */
"use client";

import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/fiori/core";
import { fioriClass } from "@/components/fiori/Scope";
import { kunciKunjungan } from "@/lib/form-kontrol/luring";
import { bolehDibuka, gabungAntrean, type KunjunganTerbuka } from "@/lib/form-kontrol/terbuka";
import { namaSaja } from "@/lib/nama";
import { hariIniWita, waktuWita } from "@/lib/tampil";
import { LURING_BERUBAH, daftarLuring, useAntreanLuring } from "./luring";
import { urlKunjungan } from "./visit/[custCode]/langkah";

const BERUBAH = "fk:terbuka", nama = (akun: string) => `fk-terbuka-${akun}`;
const baca = (akun: string) => { try { return localStorage.getItem(nama(akun)) ?? ""; } catch { return ""; } };
const urai = (teks: string, hari = hariIniWita()): KunjunganTerbuka[] => { try { return (JSON.parse(teks) as KunjunganTerbuka[]).filter((k) => k.date === hari); } catch { return []; } };
function simpan(akun: string, rows: KunjunganTerbuka[]) {
    try { if (rows.length) localStorage.setItem(nama(akun), JSON.stringify(rows)); else localStorage.removeItem(nama(akun)); } catch { return; }
    window.dispatchEvent(new Event(BERUBAH));
}
const langganan = (f: () => void) => {
    window.addEventListener(BERUBAH, f); window.addEventListener("storage", f);
    return () => { window.removeEventListener(BERUBAH, f); window.removeEventListener("storage", f); };
};

type Kunci = { terbuka: readonly KunjunganTerbuka[]; /** Check-in (true) atau check-out (false) baru saja tersimpan di server atau di ponsel. */ tandai: (k: KunjunganTerbuka, buka: boolean) => void };
const Ctx = createContext<Kunci>({ terbuka: [], tandai: () => {} });
export const useKunjunganTerbuka = () => useContext(Ctx);

const keterangan = (k: KunjunganTerbuka) => `Check-in pukul ${waktuWita(k.sejak).slice(-5)} WITA, belum check-out. Selesaikan dulu, baru menu lain terbuka lagi.`;
/** Layar tahan menggantikan halaman yang biasanya mengirim antrean: tanpa ini check-in yang tertunda tidak pernah sampai, atau tidak pernah ketahuan ditolak. */
function Pengirim() { useAntreanLuring(); return null; }
const BANTUAN = "Tidak bisa check-out dari ponsel ini? Minta SPV menyelesaikannya dari Rute hari ini.";

export default function KunciKunjungan({ userId, children }: { userId: string; children: ReactNode }) {
    const teks = useSyncExternalStore(langganan, () => baca(userId), () => "");
    const hari = hariIniWita(), terbuka = useMemo(() => (teks ? urai(teks, hari) : []), [teks, hari]);
    const [tanya, setTanya] = useState("");
    const urut = useRef(0), judul = useId();
    const path = usePathname(), sp = useSearchParams(), router = useRouter();

    const muat = useCallback(async () => {
        const ke = ++urut.current;
        try {
            // Dibaca sebelum meminta daftar: check-out yang terkirim selagi menunggu belum ada di jawaban server, dan sudah tidak ada lagi di antrean.
            const keluar = (await daftarLuring().catch(() => [])).filter((x) => x.jalur === "checkout");
            const r = await fetch("/api/form-kontrol/kunjungan-terbuka");
            if (!r.ok || r.headers.has("x-tersimpan")) return;
            const d = await r.json() as { rows?: KunjunganTerbuka[] }, antrean = await daftarLuring().catch(() => []);
            // Check-in atau check-out yang terjadi selagi menunggu lebih baru daripada jawaban ini.
            if (ke === urut.current && Array.isArray(d.rows)) simpan(userId, gabungAntrean(d.rows, [...antrean, ...keluar], urai(baca(userId))));
        } catch { /* tanpa sinyal: catatan ponsel tetap dipakai */ }
    }, [userId]);
    const tandai = useCallback((k: KunjunganTerbuka, buka: boolean) => {
        urut.current++;
        const lain = urai(baca(userId)).filter((x) => kunciKunjungan(x) !== kunciKunjungan(k));
        simpan(userId, buka ? [...lain, k] : lain);
    }, [userId]);

    useEffect(() => {
        const lihat = () => { if (document.visibilityState === "visible") void muat(); };
        void muat();
        window.addEventListener("online", lihat); window.addEventListener(LURING_BERUBAH, lihat); document.addEventListener("visibilitychange", lihat);
        return () => { window.removeEventListener("online", lihat); window.removeEventListener(LURING_BERUBAH, lihat); document.removeEventListener("visibilitychange", lihat); };
    }, [muat]);

    useEffect(() => {
        if (terbuka.length === 0) return;
        const klik = (e: MouseEvent) => {
            if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
            const a = (e.target as Element | null)?.closest?.<HTMLAnchorElement>("a[href]");
            if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
            const u = new URL(a.href, window.location.href);
            if (u.origin !== window.location.origin || u.pathname.startsWith("/api/") || (u.pathname === window.location.pathname && u.search === window.location.search)
                || bolehDibuka(u.pathname, u.searchParams, terbuka, hariIniWita()) || terbuka[0].date !== hariIniWita()) return;
            e.preventDefault();
            setTanya(kunciKunjungan(terbuka[0]));
            void muat(); // sudah diselesaikan SPV atau dari ponsel lain = kuncinya terbuka sendiri
        };
        window.addEventListener("click", klik, true);
        return () => window.removeEventListener("click", klik, true);
    }, [terbuka, muat]);

    const nilai = useMemo(() => ({ terbuka, tandai }), [terbuka, tandai]);
    const boleh = terbuka.length === 0 || bolehDibuka(path, sp, terbuka, hariIniWita());
    const k = terbuka.find((x) => kunciKunjungan(x) === tanya);
    const tutup = () => setTanya("");
    return (
        <Ctx.Provider value={nilai}>
            {terbuka.length > 0 && <Pengirim />}
            {boleh ? children : (
                <div className={`${fioriClass} fi-page`} style={{ maxWidth: "46rem" }}>
                    <header className="fi-page-head"><h1>Selesaikan kunjungan dulu</h1></header>
                    {terbuka.map((x) => (
                        <section key={kunciKunjungan(x)} className="fi-panel">
                            <h2 className="fi-title-3">{namaSaja(x.custName)}</h2>
                            <p>{keterangan(x)}</p>
                            <Link className="fi-btn fi-btn--primary" href={urlKunjungan(x)}>Lanjutkan kunjungan</Link>
                        </section>
                    ))}
                    <p className="fi-small fi-muted">{BANTUAN}</p>
                </div>
            )}
            <div className={fioriClass} style={{ display: "contents" }}>
                <Dialog open={Boolean(k)} onClose={tutup} labelledBy={judul} className="fi-dialog">
                    {k && <>
                        <header><h2 id={judul}>{`Kunjungan di ${namaSaja(k.custName)} belum selesai`}</h2></header>
                        <div className="fi-dialog-body"><p>{keterangan(k)}</p><p className="fi-small fi-muted">{BANTUAN}</p></div>
                        <footer><Button variant="primary" onClick={() => { tutup(); if (!boleh) router.push(urlKunjungan(k)); }}>Lanjutkan kunjungan</Button></footer>
                    </>}
                </Dialog>
            </div>
        </Ctx.Provider>
    );
}
