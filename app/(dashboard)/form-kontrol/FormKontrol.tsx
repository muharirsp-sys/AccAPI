/*
 * Tujuan: Shell klien Form Kontrol (Fiori S5, it05): memuat cakupan pengguna (my-scope) fail-closed, kepala halaman, navigasi tab
 *   per peran (TABS × scope.role, sama dengan hari ini; `?tab=` di URL), tautan Dashboard SPV, lalu merender tab aktif dengan
 *   kontrak `({ scope })`. Izin akun diteruskan ke tab lewat IzinFkCtx.
 * Caller: app/(dashboard)/form-kontrol/page.tsx.
 * Dependensi: ./shared (TABS, Scope, IzinFkCtx, ambilFk, DataTersimpan), ./tabs/* (dimuat saat dipakai), components/fiori/{core,interactive}.
 * Main Functions: FormKontrol (default).
 * Side Effects: GET /api/form-kontrol/my-scope; navigasi tab = router.replace lewat <Link replace>.
 */
"use client";

import { useCallback, useEffect, useMemo, useRef, type ComponentType } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname, useSearchParams } from "next/navigation";
import { BarChart3 } from "lucide-react";
import { EmptyState, ErrorState, MessageStrip, Skeleton, StatusBadge } from "@/components/fiori/core";
import { namaSaja } from "@/lib/nama";
import { useLoad, type Load } from "@/components/fiori/interactive";
import { DataTersimpan, IzinFkCtx, TABS, ambilFk, useNooMenunggu, type Scope, type TabKey } from "./shared";

const MemuatTab = () => <Skeleton rows={4} label="Memuat modul" />;
// next/dynamic mewajibkan objek opsi literal per panggilan. Tab L (ao, no-order, laporan) dan tab T dirender dengan kontrak yang sama: default export `({ scope }: { scope: Scope })`.
const TAB: Record<TabKey, ComponentType<{ scope: Scope }>> = {
    jks: dynamic(() => import("./tabs/TabJks"), { ssr: false, loading: MemuatTab }),
    koordinat: dynamic(() => import("./tabs/TabKoordinat"), { ssr: false, loading: MemuatTab }),
    telepon: dynamic(() => import("./tabs/TabTelepon"), { ssr: false, loading: MemuatTab }),
    lokasi: dynamic(() => import("./tabs/TabLokasi"), { ssr: false, loading: MemuatTab }),
    "item-super": dynamic(() => import("./tabs/TabItemSuper"), { ssr: false, loading: MemuatTab }),
    ao: dynamic(() => import("./tabs/TabAo"), { ssr: false, loading: MemuatTab }),
    "no-order": dynamic(() => import("./tabs/TabNoOrder"), { ssr: false, loading: MemuatTab }),
    laporan: dynamic(() => import("./tabs/TabLaporan"), { ssr: false, loading: MemuatTab }),
    "tindak-lanjut": dynamic(() => import("./tabs/TabTindakLanjut"), { ssr: false, loading: MemuatTab }),
    kinerja: dynamic(() => import("./tabs/TabKinerja"), { ssr: false, loading: MemuatTab }),
    analisis: dynamic(() => import("./tabs/TabAnalisis"), { ssr: false, loading: MemuatTab }),
    peluang: dynamic(() => import("./tabs/TabPeluang"), { ssr: false, loading: MemuatTab }),
    briefing: dynamic(() => import("./tabs/TabBriefing"), { ssr: false, loading: MemuatTab }),
    "sm-control": dynamic(() => import("./tabs/TabSmControl"), { ssr: false, loading: MemuatTab }),
    frekuensi: dynamic(() => import("./tabs/TabFrekuensi"), { ssr: false, loading: MemuatTab }),
    hierarki: dynamic(() => import("./tabs/TabHierarki"), { ssr: false, loading: MemuatTab }),
    noo: dynamic(() => import("./tabs/TabNoo"), { ssr: false, loading: MemuatTab }),
};

const LABEL_PERAN: Record<string, string> = {
    salesman: "Salesman", spv: "SPV", sm: "SM", admin: "Admin", manager: "Manager", admin_sales: "Admin Sales", staff: "Staf",
};
/** Peran yang melihat tautan Dashboard SPV = peran yang dilayani route spv-dashboard (SPV: timnya; admin/manager/admin_sales: memilih SPV). */
const PERAN_DASHBOARD_SPV = ["spv", "admin", "manager", "admin_sales"];
const GAGAL_AKSES = "Akses Form Kontrol belum bisa diperiksa.";

export default function FormKontrol({ permKeys }: { permKeys: string[] }) {
    const izin = useMemo(() => new Set(permKeys), [permKeys]);
    const pathname = usePathname();
    const sp = useSearchParams();

    const [load, muatUlang] = useLoad(useCallback(async (): Promise<Load<Scope>> => {
        const r = await ambilFk("/api/form-kontrol/my-scope", (j) => j as unknown as Scope, GAGAL_AKSES);
        // Fail-closed: tanpa peran yang terbaca, tidak ada modul yang dibuka (tidak menebak peran).
        if (r.status === "siap" && typeof r.data?.role !== "string") return { status: "galat", error: GAGAL_AKSES };
        return r;
    }, []));
    const scope = load.status === "siap" ? load.data : undefined;
    // Lencana tab Toko Baru = NOO menunggu tindakan akun ini (SPV/SM/Admin pemegang noo_setujui, Tax). ponytail: dihitung sekali per buka halaman.
    const pajak = izin.has("form_kontrol.noo_pajak");
    const nooMenunggu = useNooMenunggu(Boolean(scope && (pajak || (["spv", "sm", "admin"].includes(scope.role) && izin.has("form_kontrol.noo_setujui")))));

    // Tim Tax tidak memegang Sales: hanya memeriksa KTP toko baru, jadi tab lain tidak berisi apa pun untuknya.
    const hanyaPajak = pajak && scope?.allowedSalesCodes?.length === 0;
    const visibleTabs = scope ? TABS.filter((t) => (hanyaPajak ? t.key === "noo" : t.roles.includes(scope.role))) : [];
    // Tab yang diminta tidak tersedia untuk peran ini (mis. ?tab=merchandising lama) → tab pertama yang terlihat.
    const requested = sp.get("tab");
    const aktif = visibleTabs.find((t) => t.key === requested) ?? visibleTabs[0];
    const hrefTab = (key: TabKey) => {
        const p = new URLSearchParams(sp.toString());
        p.set("tab", key);
        return `${pathname}?${p}`;
    };
    const Tab = aktif ? TAB[aktif.key] : null;
    // Di ponsel bilah tab tergulir mendatar: tab Toko Baru berlencana (ada NOO menunggu, atau jumlahnya gagal dimuat) atau tab aktif digeser ke layar.
    const subnavRef = useRef<HTMLElement>(null);
    const aktifKey = aktif?.key;
    useEffect(() => {
        const nav = subnavRef.current;
        const a = nav?.querySelector<HTMLElement>(nooMenunggu ? 'a[data-tab="noo"]' : 'a[aria-current="page"]');
        if (!nav || !a) return;
        const n = nav.getBoundingClientRect(), r = a.getBoundingClientRect();
        if (r.right > n.right) nav.scrollLeft += r.right - n.right + 8;
        else if (r.left < n.left) nav.scrollLeft -= n.left - r.left + 8;
    }, [aktifKey, nooMenunggu]);

    const kepala = (
        <header className="fi-page-head">
            <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Operasional Sales</span></li><li><span aria-current="page">Form Kontrol</span></li></ol></nav>
            <div className="fi-page-bar">
                <h1>Form Kontrol</h1>
                {scope && <StatusBadge tone="neu">{LABEL_PERAN[scope.role] ?? scope.role}</StatusBadge>}
                <span className="fi-spacer" />
                {scope && PERAN_DASHBOARD_SPV.includes(scope.role) && (
                    <Link href="/form-kontrol/spv-dashboard" className="fi-btn fi-btn--secondary">
                        <BarChart3 className="fi-icon" aria-hidden />Dashboard SPV
                    </Link>
                )}
            </div>
            {scope?.allowedSalesCodes && scope.allowedSalesCodes.length > 0 && (
                <p>Hanya data Anda yang tampil{scope.salesName || scope.salesCode ? ` (${namaSaja(scope.salesName ?? scope.salesCode)})` : ""}.</p>
            )}
        </header>
    );

    if (!scope) {
        return (
            <div className="fi-page">
                {kepala}
                {load.status === "galat"
                    ? <ErrorState title={GAGAL_AKSES} message={`${(load.error ?? "").replace(GAGAL_AKSES, "").trim()} Halaman ini terbuka sesudah akses Anda berhasil diperiksa.`.trim()} onRetry={muatUlang} />
                    : <Skeleton rows={4} label="Memuat Form Kontrol" />}
            </div>
        );
    }

    return (
        <IzinFkCtx.Provider value={izin}>
            <div className="fi-page">
                {kepala}
                <DataTersimpan />
                {scope.allowedSalesCodes?.length === 0 && !hanyaPajak && (
                    <MessageStrip tone="warn" title="Akun Anda belum terhubung ke data sales.">
                        Rute, laporan, dan tim baru tampil sesudah admin mengisi profil Anda di tab Struktur Tim.
                    </MessageStrip>
                )}
                {visibleTabs.length > 1 && (
                    <nav ref={subnavRef} className="fi-subnav" aria-label="Modul Form Kontrol">
                        {visibleTabs.map((t) => (
                            <Link key={t.key} href={hrefTab(t.key)} replace scroll={false} data-tab={t.key} aria-current={t.key === aktif?.key ? "page" : undefined}
                                aria-label={t.key !== "noo" || !nooMenunggu ? undefined
                                    : nooMenunggu === "galat" ? `${t.label} (jumlah yang menunggu gagal dimuat)` : `${t.label} (${nooMenunggu} menunggu Anda)`}
                                title={t.key === "noo" && nooMenunggu === "galat" ? "Jumlah toko baru yang menunggu Anda gagal dimuat. Buka tab ini untuk memeriksa." : undefined}>
                                {t.label}
                                {t.key === "noo" && nooMenunggu ? <span className="fi-count" aria-hidden>{nooMenunggu === "galat" ? "!" : nooMenunggu}</span> : null}
                            </Link>
                        ))}
                    </nav>
                )}
                {Tab ? (
                    // Bukan landmark: tiap tab punya judul h2 dan (bila perlu) section bernama sendiri. Landmark berlabel sama dengan tab (mis. "Rute Hari Ini")
                    // di atas section "Rute hari ini" akan menjadi dua region kembar.
                    <div id="form-kontrol-panel" className="grid gap-4 min-w-0">
                        <Tab key={aktif!.key} scope={scope} />
                    </div>
                ) : (
                    <EmptyState title="Belum ada menu Form Kontrol untuk peran Anda" message="Hubungi admin bila ini keliru." />
                )}
            </div>
        </IzinFkCtx.Provider>
    );
}
