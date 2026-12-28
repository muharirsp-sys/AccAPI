/*
 * Tujuan: Shell Fiori ruang kerja: shell bar (sembunyikan menu samping, logo resmi, cari menu Ctrl K, menu profil), navigasi samping dari
 *   izin, drawer + navigasi bawah ponsel per peran (profil dari ★ grup utama, fallback tebakan izin — S7-3).
 * Caller: app/(dashboard)/layout.tsx.
 * Dependensi: Better Auth client, RBAC, katalog workspace-navigation, components/fiori (token, SchemeSwitcher, NavToggle), components/super-ai (tombol, panel dimuat saat pertama dibuka).
 * Main Functions: SidebarLayout, useLocalAuthRole, usePermKeys, useUserId; drawer menutup saat kembali ke desktop.
 * Side Effects: Navigasi, sign-out (gagal = pesan di menu profil, tanpa pindah halaman), membuka panel SuPer AI;
 *   preferensi mode/kerapatan lewat SchemeSwitcher, menu samping lewat NavToggle.
 */
"use client";
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ClipboardList, KeyRound, Lightbulb, LoaderCircle, LogOut, Menu, MessageCircleQuestionMark, Search, X } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { canAccessPathWithKeys } from "@/lib/rbac";
import { HOME_ITEM, activeNavigationItem, navigationForPermissions, profileFor, roleShortcuts, type WorkspaceGroup, type WorkspaceItem } from "@/config/workspace-navigation";
import { fioriClass } from "@/components/fiori/Scope";
import { MessageStrip } from "@/components/fiori/core";
import { NavToggle, SchemeSwitcher } from "@/components/fiori/interactive";
import Dialog from "@/components/ui/Dialog";
import { BUKA_SUPER_AI, bukaSuperAi, type BukaSuperAi } from "@/components/super-ai/buka";
import { TombolSuperAi } from "@/components/super-ai/Tombol";
import AccessDenied from "@/components/AccessDenied";

// Dimuat saat pertama dibuka, bukan bersama halaman (owner Q906).
const PanelSuperAi = dynamic(() => import("@/components/super-ai/Panel"), { ssr: false });

const LocalAuthRoleContext = createContext<string | null>(null);
export function useLocalAuthRole() { return useContext(LocalAuthRoleContext); }
// Kunci izin efektif user (sama dengan sidebar) untuk MENAMPILKAN tombol; backend tetap otoritas (tinjauan S6-0a).
const PermKeysContext = createContext<ReadonlySet<string>>(new Set());
export function usePermKeys() { return useContext(PermKeysContext); }
const UserIdContext = createContext("");
export function useUserId() { return useContext(UserIdContext); }

/** `primaryGroup` = nama ★ grup utama (getPrimaryGroup); menentukan label peran + navigasi bawah, izin tetap `permKeys`. */
type ShellProps = { children: React.ReactNode; localAuthRole?: string | null; permKeys: string[]; primaryGroup?: string | null; userName?: string; userId?: string };

export default function SidebarLayout({ children, localAuthRole, permKeys, primaryGroup, userName = "Akun", userId = "" }: ShellProps) {
    const pathname = usePathname();
    const keys = useMemo(() => new Set(permKeys), [permKeys]);
    const groups = navigationForPermissions(href => canAccessPathWithKeys(href, keys));
    const items = groups.flatMap(group => group.items);
    const home = canAccessPathWithKeys("/", keys) ? [HOME_ITEM] : [];
    const active = activeNavigationItem(pathname, [...home, ...items]);
    // Gerbang klien: layout server tidak berjalan ulang pada navigasi klien atau pemasangan ulang dari cache (Back), jadi URL selalu dinilai
    // di sini dengan kunci yang sama (tinjauan #159). Otoritas tetap server; spec yang memalsukan permKeys harus menyisakan kunci gerbang halamannya.
    const pathDiizinkan = canAccessPathWithKeys(pathname, keys);
    const profile = profileFor(primaryGroup, keys);
    const roleLabel = profile?.label ?? "CV. Surya Perkasa";
    const [drawerOpen, setDrawerOpen] = useState(false);
    // Tutup drawer pada setiap pindah rute (klik tautan, Back, router.push) — disesuaikan saat render, bukan di effect.
    const [drawerPath, setDrawerPath] = useState(pathname);
    if (drawerPath !== pathname) { setDrawerPath(pathname); setDrawerOpen(false); }
    const avatarRef = useRef<HTMLButtonElement>(null);
    const drawerTitle = useId();
    const initials = userName.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();

    useEffect(() => {
        const desktop = window.matchMedia("(min-width: 768px)");
        const closeOnDesktop = () => { if (desktop.matches) setDrawerOpen(false); };
        desktop.addEventListener("change", closeOnDesktop);
        return () => desktop.removeEventListener("change", closeOnDesktop);
    }, []);

    // SuPer AI: satu panel untuk tombol atas, Cari menu, menu profil, dan tombol di halaman. Di /super-ai halamannya sendiri yang menjawab.
    const [asisten, setAsisten] = useState<{ terbuka: boolean; minta: { teks: string; n: number } | null } | null>(null);
    const kembaliRef = useRef<HTMLElement | null>(null);
    const diHalamanAi = pathname === "/super-ai", asistenTampil = Boolean(asisten?.terbuka) && !diHalamanAi;
    useEffect(() => {
        const buka = (e: Event) => {
            if (diHalamanAi) return;
            const d = (e as CustomEvent<BukaSuperAi>).detail;
            kembaliRef.current = d.kembali ?? null;
            setAsisten((a) => ({ terbuka: true, minta: d.tanya ? { teks: d.tanya, n: (a?.minta?.n ?? 0) + 1 } : a?.minta ?? null }));
        };
        window.addEventListener(BUKA_SUPER_AI, buka);
        return () => window.removeEventListener(BUKA_SUPER_AI, buka);
    }, [diHalamanAi]);
    const tutupAsisten = () => { setAsisten((a) => a && { ...a, terbuka: false }); (kembaliRef.current ?? avatarRef.current)?.focus(); };

    // Keluar: alurnya sama (signOut lalu ke /login); gagal tidak lagi diam-diam pindah halaman karena sesi bisa masih aktif.
    const [keluar, setKeluar] = useState<"diam" | "sibuk" | "gagal">("diam");
    const keluarSesi = async () => {
        if (keluar === "sibuk") return;
        setKeluar("sibuk");
        // Mode luring Form Kontrol (owner 12 Des 2026, public/sw.js): data rute/kunjungan yang disimpan service worker dibuang saat keluar;
        // antrean kunjungan yang belum terkirim (IndexedDB) TIDAK dibuang.
        try {
            navigator.serviceWorker?.controller?.postMessage({ tipe: "bersihkan" });
            for (const k of Object.keys(localStorage)) if (k.startsWith("fk-luring-siap-")) localStorage.removeItem(k);
        } catch { /* tanpa service worker / penyimpanan */ }
        const hasil = await authClient.signOut().catch((galat: unknown) => ({ error: galat }));
        if (hasil?.error) { setKeluar("gagal"); return; }
        // Baru dibuang sesudah benar-benar keluar: keluar yang gagal karena tanpa sinyal tidak boleh membuka kunci kunjungan yang belum selesai.
        try { for (const k of Object.keys(localStorage)) if (k.startsWith("fk-terbuka-")) localStorage.removeItem(k); } catch { /* tanpa penyimpanan */ }
        window.location.href = "/login";
    };

    const nav = (label: string, onNavigate?: () => void) => (
        <SideNav label={label} home={home} groups={groups} activeHref={active?.href} userName={userName} roleLabel={roleLabel} onNavigate={onNavigate} />
    );

    return <div className={`${fioriClass} fi-shell`}>
        <a className={`${fioriClass} fi-skip`} href="#workspace-content">Langsung ke konten</a>
        <header className={`${fioriClass} fi-shellbar`}>
            <button type="button" className="fi-btn fi-btn--icon fi-shell-menubtn" aria-label="Buka menu navigasi" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)}>
                <Menu className="fi-icon" aria-hidden />
            </button>
            <NavToggle />
            <Link href="/" prefetch={false} className="fi-logo" aria-label="CV. Surya Perkasa, ke Beranda" />
            <span className="fi-apptitle">Ruang Kerja</span>
            <button type="button" className="fi-shell-search" popoverTarget="fi-menu-search" aria-keyshortcuts="Control+K">
                <Search className="fi-icon" aria-hidden /><span>Cari menu…</span><kbd className="fi-kbd">Ctrl K</kbd>
            </button>
            <div className="fi-shell-acts">
                <button type="button" className="fi-btn fi-btn--icon fi-shell-searchbtn" popoverTarget="fi-menu-search" aria-label="Cari menu">
                    <Search className="fi-icon" aria-hidden />
                </button>
                <TombolSuperAi userId={userId} terbuka={asistenTampil} onBuka={(dari) => (asistenTampil ? tutupAsisten() : bukaSuperAi({ kembali: dari }))} />
                <button ref={avatarRef} type="button" className="fi-btn fi-btn--icon fi-btn--avatar" popoverTarget="fi-menu-profile" aria-label={`Menu profil ${userName}`}>
                    <span className="fi-avatar" aria-hidden>{initials}</span>
                </button>
            </div>
            <MenuSearch id="fi-menu-search" groups={groups} home={home} />
            <div id="fi-menu-profile" popover="auto" role="dialog" aria-label="Menu profil" className="fi-menu">
                <div className="fi-menu-prof"><span className="fi-avatar" aria-hidden>{initials}</span><div><b>{userName}</b><small>{roleLabel}</small></div></div>
                <hr />
                <div className="fi-menu-row"><SchemeSwitcher /></div>
                <hr />
                {/* S7-sesi (owner D-01 Q2): masuk Accurate + pilih database tanpa Konsol, untuk pemegang salah satu SESI_ACCURATE_KEYS. */}
                {canAccessPathWithKeys("/sesi-accurate", keys) && (
                    <Link href="/sesi-accurate" prefetch={false} className="fi-menu-item" onClick={() => document.getElementById("fi-menu-profile")?.hidePopover()}>
                        <KeyRound className="fi-icon" aria-hidden /><b>Sesi Accurate</b><small>Masuk dan pilih database</small>
                    </Link>
                )}
                {/* Cara manual tiap modul (owner 23 Des 2026, Q1142): formulir yang cocok dengan halaman ini. */}
                <Link href={`/pemulihan?dari=${encodeURIComponent(pathname)}`} prefetch={false} className="fi-menu-item" onClick={() => document.getElementById("fi-menu-profile")?.hidePopover()}>
                    <ClipboardList className="fi-icon" aria-hidden /><b>Cara manual</b><small>Formulir saat sistem terganggu</small>
                </Link>
                {/* Usulan perbaikan dari tiap menu (owner Q854): isiannya langsung terisi menu ini. */}
                <Link href={`/perbaikan?dari=${encodeURIComponent(pathname)}`} prefetch={false} className="fi-menu-item" onClick={() => document.getElementById("fi-menu-profile")?.hidePopover()}>
                    <Lightbulb className="fi-icon" aria-hidden /><b>Usulkan perbaikan</b><small>Untuk menu yang sedang dibuka</small>
                </Link>
                <button type="button" className="fi-menu-item" popoverTarget="fi-menu-profile" popoverTargetAction="hide" onClick={() => bukaSuperAi({ kembali: avatarRef.current })}>
                    <MessageCircleQuestionMark className="fi-icon" aria-hidden /><b>SuPer AI</b><small>Tanya tugas, data, dan cara kerja</small>
                </button>
                <button type="button" className="fi-menu-item" disabled={keluar === "sibuk"} aria-busy={keluar === "sibuk" || undefined} onClick={keluarSesi}>
                    {keluar === "sibuk" ? <LoaderCircle className="fi-icon fi-spin" aria-hidden /> : <LogOut className="fi-icon" aria-hidden />}
                    <b>Keluar</b><small>{keluar === "sibuk" ? "Mengakhiri sesi…" : "Akhiri sesi"}</small>
                </button>
                {keluar === "gagal" && (
                    <div className="fi-menu-row">
                        <MessageStrip tone="neg" title="Keluar belum berhasil.">
                            Sesi mungkin masih aktif. Coba lagi, atau <a href="/login">buka halaman masuk</a>.
                        </MessageStrip>
                    </div>
                )}
            </div>
        </header>
        {nav("Menu ruang kerja")}
        <Dialog open={drawerOpen} onClose={() => setDrawerOpen(false)} labelledBy={drawerTitle} className={`${fioriClass} fi-drawer`} closeOnBackdrop>
            <div className="fi-drawer-head">
                <h2 id={drawerTitle} className="fi-title-3">Menu</h2>
                <button type="button" className="fi-btn fi-btn--icon" aria-label="Tutup menu" onClick={() => setDrawerOpen(false)}><X className="fi-icon" aria-hidden /></button>
            </div>
            {drawerOpen && nav("Menu mobile", () => setDrawerOpen(false))}
        </Dialog>
        {/* `data-admin`: Admin = pemegang users.manage (definisi yang sama dengan penjaga "minimal satu admin" di lib/rbac/otorisasi). CSS `.fi-varbox`
            ("Catatan Admin", VariantNote) tersembunyi bawaan dan hanya tampil di bawah atribut ini; diputuskan di server
            (SSR) sehingga komponen server maupun klien tak perlu tahu perannya. */}
        <main id="workspace-content" tabIndex={-1} className="fi-shell-main" data-admin={keys.has("users.manage") ? "true" : undefined}>
            <LocalAuthRoleContext.Provider value={localAuthRole ?? null}><PermKeysContext.Provider value={keys}><UserIdContext.Provider value={userId}>{pathDiizinkan ? children : <AccessDenied />}</UserIdContext.Provider></PermKeysContext.Provider></LocalAuthRoleContext.Provider>
        </main>
        {asisten && <PermKeysContext.Provider value={keys}><PanelSuperAi userId={userId} tampil={asistenTampil} minta={asisten.minta} onTutup={tutupAsisten} /></PermKeysContext.Provider>}
        <nav className={`${fioriClass} fi-bnav`} aria-label="Navigasi utama">
            <div className="fi-bnav-tabs">
                {[...home, ...roleShortcuts(keys, items, 3, profile)].map(item => {
                    const Icon = item.icon;
                    return <Link key={item.href} href={item.href} prefetch={false} title={item.name} aria-current={active?.href === item.href ? "page" : undefined}>
                        <Icon className="fi-icon" aria-hidden /><span>{item.short ?? item.name.split(" ")[0]}</span>
                    </Link>;
                })}
            </div>
            <button type="button" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)}><Menu className="fi-icon" aria-hidden /><span>Menu</span></button>
        </nav>
    </div>;
}

function SideNav({ label, home, groups, activeHref, userName, roleLabel, onNavigate }: {
    label: string; home: WorkspaceItem[]; groups: WorkspaceGroup[]; activeHref?: string; userName: string; roleLabel: string; onNavigate?: () => void;
}) {
    const idPrefix = useId();
    const link = (item: WorkspaceItem) => {
        const Icon = item.icon;
        return <li key={item.href}><Link href={item.href} prefetch={false} onClick={onNavigate} aria-current={activeHref === item.href ? "page" : undefined}>
            <Icon className="fi-icon" aria-hidden />{item.name}
        </Link></li>;
    };
    // Tiap kelompok = daftar bernama (aria-labelledby) supaya pembaca layar mengumumkan "Keuangan, daftar, 6 item".
    return <nav className={`${fioriClass} fi-sidenav`} aria-label={label}>
        {home.length > 0 && <ul>{home.map(link)}</ul>}
        {groups.map(group => <div key={group.id}>
            <p id={`${idPrefix}-${group.id}`} className="fi-sidenav-grp">{group.name}</p>
            <ul aria-labelledby={`${idPrefix}-${group.id}`}>{group.items.map(link)}</ul>
        </div>)}
        {!home.length && !groups.length && <p className="fi-small fi-subtle">Belum ada modul yang dapat diakses. Hubungi admin.</p>}
        <p className="fi-sidenav-foot"><b>{userName}</b>{roleLabel}</p>
    </nav>;
}

/** Cari menu (Ctrl K): katalog menu yang sudah tersaring izin; pertanyaan dan nomor dokumen diteruskan ke SuPer AI. */
function MenuSearch({ id, groups, home }: { id: string; groups: WorkspaceGroup[]; home: WorkspaceItem[] }) {
    const [query, setQuery] = useState("");
    const ref = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLUListElement>(null);
    const router = useRouter();
    const entries = [...home.map(item => ({ item, group: "Beranda" })), ...groups.flatMap(group => group.items.map(item => ({ item, group: group.name })))];
    const q = query.trim().toLocaleLowerCase("id-ID");
    const hits = q ? entries.filter(entry => `${entry.group} ${entry.item.name}`.toLocaleLowerCase("id-ID").includes(q)) : entries;

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            // Ctrl K selalu milik cari menu ini, juga di OPC (pencarian pengajuan OPC memakai "/", audit No 142).
            // Selama dialog modal terbuka, shell bar inert: popover akan tampil tapi tak bisa dipakai.
            if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "k" && !event.defaultPrevented && !document.querySelector("dialog:modal")) {
                event.preventDefault();
                ref.current?.showPopover();
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);

    const close = () => { ref.current?.hidePopover(); setQuery(""); };
    const tanya = () => { const t = query.trim(); close(); bukaSuperAi(t.length >= 2 ? { tanya: t } : {}); };
    return <div id={id} ref={ref} popover="auto" role="dialog" aria-label="Cari menu" className="fi-menu fi-menu--search"
        onToggle={(event) => { if ((event.nativeEvent as ToggleEvent).newState === "open") inputRef.current?.focus(); else setQuery(""); }}>
        <div className="fi-menu-q">
            <input ref={inputRef} className="fi-input" type="search" aria-label="Cari menu" aria-controls={hits.length ? `${id}-list` : undefined} placeholder="Ketik nama menu" value={query}
                onChange={event => setQuery(event.target.value)}
                onKeyDown={event => {
                    if (event.key === "Enter" && q) { event.preventDefault(); if (hits[0]) { close(); router.push(hits[0].item.href); } else tanya(); }
                    if (event.key === "ArrowDown") { event.preventDefault(); listRef.current?.querySelector("a")?.focus(); }
                }} />
        </div>
        <h2>Menu</h2>
        {hits.length ? (
            <ul id={`${id}-list`} ref={listRef} onKeyDown={event => {
                if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                event.preventDefault();
                const links = [...(listRef.current?.querySelectorAll("a") ?? [])];
                const next = links.indexOf(document.activeElement as HTMLAnchorElement) + (event.key === "ArrowDown" ? 1 : -1);
                if (next < 0) inputRef.current?.focus(); else links[Math.min(next, links.length - 1)]?.focus();
            }}>
                {hits.map(({ item, group }) => {
                    const Icon = item.icon;
                    return <li key={item.href}><Link href={item.href} prefetch={false} className="fi-menu-item" onClick={close}><Icon className="fi-icon" aria-hidden /><b>{item.name}</b><small>{group}</small></Link></li>;
                })}
            </ul>
        ) : <p className="fi-menu-row fi-small" role="status">Menu “{query.trim()}” tidak ditemukan.</p>}
        <hr />
        <button type="button" className="fi-menu-item" onClick={tanya}><MessageCircleQuestionMark className="fi-icon" aria-hidden /><b>Tanya SuPer AI</b><small>{q ? `“${query.trim()}”` : "Tugas, nomor dokumen, atau cara kerja"}</small></button>
    </div>;
}
