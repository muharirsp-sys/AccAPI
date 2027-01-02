/*
 * Tujuan: Komponen presentasional design system Fiori (tombol, badge, pesan, tile, list item, Object Page, tabel, FCL, keadaan).
 * Caller: Halaman yang sudah dimigrasi ke `.fiori` (lihat docs/UI_DESIGN_SYSTEM.md); app/(dashboard)/dev/ui-kit.
 * Dependensi: React, next/link, lucide-react, kelas `fi-*` di app/fiori.css.
 * Main Functions: Button, StatusBadge, MessageStrip, Tile, ListItem, ObjectPageHeader, Flow, AnchorBar, FooterToolbar,
 *   KeyValues, DaftarNilai, Nama, EmptyState, ErrorState, Skeleton, ResponsiveTable, FlexibleColumnLayout, Section, VariantNote.
 * Side Effects: Tidak ada; aksi diteruskan ke callback pemanggil. Button nonaktif beralasan hanya menampilkan gelembung alasan.
 *   AnchorBar membaca posisi gulir untuk menandai bagian yang sedang dibaca. ResponsiveTable memegang state buka/tutup baris rincian dan baru memasang isinya di tampilan yang terlihat; ListItem `href` + `onClick` = tautan nyata dengan klik biasa ke callback.
 */
// Modul klien: Button memegang state gelembung alasan. Semua pemakai sudah komponen klien; komponen server boleh merender
// komponen di sini selama props-nya bisa diserialisasi (tanpa fungsi).
"use client";

import { Fragment, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import Link from "next/link";
import { pisahNama } from "@/lib/nama";
import {
    ArrowDown, ArrowUp, ArrowUpDown, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CircleCheck, CircleDashed, CircleX,
    Inbox, Info, LoaderCircle, Pencil, RefreshCw, TriangleAlert, X,
} from "lucide-react";

export type Tone = "pos" | "neg" | "warn" | "info" | "neu";

const TONE_ICON = { pos: CircleCheck, neg: CircleX, warn: TriangleAlert, info: Info, neu: CircleDashed } as const;

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: "primary" | "secondary" | "tertiary" | "negative" | "icon";
    icon?: ReactNode;
    busy?: boolean;
    /**
     * Alasan tombol nonaktif. Tombol tetap bisa difokus (`aria-disabled`) sehingga alasan terbaca pembaca layar (dari `title`);
     * diketuk/Enter menampilkan alasan sebagai gelembung, `onClick` tidak dipanggil. Tulis juga di FooterToolbar bila itu aksi utama.
     */
    disabledReason?: string;
    count?: number;
};

/** Label kata kerja. Varian `icon` wajib `aria-label`. Satu `primary` per kelompok aksi. */
export function Button({ variant = "secondary", icon, busy, disabledReason, count, className = "", children, disabled, type = "button", title, onClick, ...rest }: ButtonProps) {
    const off = Boolean(disabled || busy);
    // Sibuk tetap `disabled` asli (penjaga kirim ganda). Nonaktif beralasan memakai aria-disabled: tetap di urutan Tab.
    const beralasan = off && !busy && Boolean(disabledReason);
    const [why, setWhy] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
    return (
        <>
            <button {...rest} type={type} className={`fi-btn fi-btn--${variant} ${className}`} disabled={off && !beralasan}
                aria-disabled={beralasan || undefined} aria-busy={busy || undefined}
                title={off && disabledReason ? disabledReason : title}
                onBlur={(e) => { setWhy(null); rest.onBlur?.(e); }}
                onClick={(e) => {
                    if (!beralasan) { onClick?.(e); return; }
                    e.preventDefault(); // juga menahan submit form dan popovertarget
                    // Alasan yang sudah tertulis di dekat tombol (pemanggil mengikatnya lewat aria-describedby) tidak diulang.
                    if (rest["aria-describedby"]) return;
                    const r = e.currentTarget.getBoundingClientRect();
                    const left = Math.max(8, Math.min(r.left, window.innerWidth - 296));
                    setWhy(r.bottom + 64 > window.innerHeight ? { left, bottom: window.innerHeight - r.top + 6 } : { left, top: r.bottom + 6 });
                    window.setTimeout(() => setWhy(null), 4000); // iOS tidak memfokus tombol yang diketuk, jadi blur tidak datang
                }}>
                {busy ? <LoaderCircle className="fi-icon fi-spin" aria-hidden /> : icon}
                {children}
                {count != null && <span className="fi-count">{count}</span>}
            </button>
            {/* Pembaca layar sudah mendapat alasan dari title (deskripsi aksesibel); gelembung ini untuk mata, terutama layar sentuh. */}
            {beralasan && why && <span className="fi-whypop" style={why} aria-hidden>{disabledReason}</span>}
        </>
    );
}

/** Status selalu ikon + label + warna semantik; tidak pernah warna saja. `wrap`: label panjang boleh turun baris (kolom sempit). */
export function StatusBadge({ tone, busy, wrap, children }: { tone: Tone; busy?: boolean; wrap?: boolean; children: ReactNode }) {
    const Icon = busy ? LoaderCircle : TONE_ICON[tone];
    return <span className="fi-badge" data-tone={tone} data-wrap={wrap || undefined}><Icon className={`fi-icon${busy ? " fi-spin" : ""}`} aria-hidden />{children}</span>;
}

/** Pesan di halaman. `neg` = role alert (galat); lainnya = role status. Galat validasi tidak memakai toast. */
export function MessageStrip({ tone, title, children, onClose }: { tone: Exclude<Tone, "neu">; title?: string; children?: ReactNode; onClose?: () => void }) {
    const Icon = TONE_ICON[tone];
    return (
        <div className="fi-strip" data-tone={tone} role={tone === "neg" ? "alert" : "status"}>
            <Icon className="fi-icon" aria-hidden />
            <div>{title && <b>{title} </b>}{children}</div>
            {onClose
                ? <button type="button" className="fi-btn fi-btn--icon" aria-label="Tutup pesan" onClick={onClose}><X className="fi-icon" aria-hidden /></button>
                : <span />}
        </div>
    );
}

type TileProps = {
    title: string; subtitle?: string; icon?: ReactNode; footer?: ReactNode;
    /** Angka besar hanya bila angka itu inti tugasnya. */
    value?: ReactNode; unit?: string; tone?: Tone;
    href?: string; onClick?: () => void;
};

export function Tile({ title, subtitle, icon, footer, value, unit, tone, href, onClick }: TileProps) {
    const body = (
        <>
            {icon && <span className="fi-tile-ico" aria-hidden>{icon}</span>}
            <span className="fi-tile-t">{title}</span>
            {subtitle && <span className="fi-tile-s">{subtitle}</span>}
            {value != null && <span className="fi-tile-v" data-tone={tone}>{value}{unit && <small>{unit}</small>}</span>}
            {footer && <span className="fi-tile-f">{footer}</span>}
        </>
    );
    return href ? <Link href={href} className="fi-tile">{body}</Link> : <button type="button" className="fi-tile" onClick={onClick}>{body}</button>;
}

/** Nama dari Accurate membawa kodenya ("TOKO A {C-01}", "SALES A_ CS2"): nama dulu, kode kecil sesudahnya. Isi lain lewat apa adanya. */
export function Nama({ children, tanpaKode }: { children: ReactNode; /** Kodenya sudah tampil di baris yang sama. */ tanpaKode?: boolean }) {
    const { nama, kode } = typeof children === "string" ? pisahNama(children) : { nama: "", kode: "" };
    if (!kode) return <>{children}</>;
    return tanpaKode ? <>{nama}</> : <>{nama} <span className="fi-kode">{kode}</span></>;
}

type ListItemProps = {
    /** Nomor dokumen atau kode (mono). Baris yang intinya orang atau toko memakai `nama`. */
    doc?: ReactNode; nama?: ReactNode; amount?: ReactNode; title?: ReactNode; meta?: ReactNode; badge?: ReactNode; current?: boolean; href?: string; onClick?: () => void;
};

/** Klik kiri tanpa tombol pengubah: tautan ditangani navigasi klien; klik tengah/Ctrl/Shift/Alt/Cmd dibiarkan ke peramban (tab baru). */
export const klikBiasa = (e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }) =>
    e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/**
 * Baris daftar ponsel dan item worklist (kolom pertama FCL). `href` + `onClick`: tautan nyata (bisa dibuka di tab baru dengan klik
 * tengah/Ctrl), sedangkan klik biasa memanggil `onClick` (navigasi klien pemanggil, mis. penjaga draf OPC).
 */
export function ListItem({ doc, nama, amount, title, meta, badge, current, href, onClick }: ListItemProps) {
    const orang = nama != null, utama = orang ? nama : title;
    const kode = typeof utama === "string" ? pisahNama(utama).kode : "", ada = (x: ReactNode) => typeof x === "string" && x.includes(kode);
    const isiUtama = <Nama tanpaKode={kode !== "" && (ada(orang ? title : doc) || ada(meta))}>{utama}</Nama>;
    const inner = (
        <>
            <span className="fi-li-r1"><span className={orang ? "fi-li-title" : "fi-li-doc"}>{orang ? isiUtama : doc}</span>{amount != null && <span className="fi-li-amt">{amount}</span>}</span>
            {title != null && <span className={orang ? "fi-li-sub" : "fi-li-title"}>{orang ? title : isiUtama}</span>}
            {(meta != null || badge != null) && <span className="fi-li-r3"><span>{meta}</span>{badge}</span>}
            {(href || onClick) && <ChevronRight className="fi-icon fi-chev" aria-hidden />}
        </>
    );
    const ariaCurrent = current ? "true" as const : undefined;
    if (href && onClick) {
        // Tanpa prefetch: daftar bisa ratusan baris ke rute yang sama dengan kueri berbeda.
        return (
            <Link href={href} prefetch={false} className="fi-li" aria-current={ariaCurrent}
                onClick={(e) => { if (!klikBiasa(e)) return; e.preventDefault(); onClick(); }}>
                {inner}
            </Link>
        );
    }
    if (href) return <Link href={href} className="fi-li" aria-current={ariaCurrent}>{inner}</Link>;
    if (onClick) return <button type="button" className="fi-li" aria-current={ariaCurrent} onClick={onClick}>{inner}</button>;
    return <div className="fi-li">{inner}</div>;
}

/** Nilai rata kanan tabular (angka). `align="start"` untuk nilai berupa kalimat, mis. fakta ConfirmDialog. */
export function KeyValues({ items, align }: { items: Array<[string, ReactNode]>; align?: "start" }) {
    return <dl className="fi-kv" data-align={align}>{items.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd><Nama>{v}</Nama></dd></Fragment>)}</dl>;
}

export type BarisNilai = { key: string; nama: ReactNode; ket?: ReactNode; nilai?: ReactNode; ketNilai?: ReactNode; nada?: "pos" | "neg" };
/** Daftar pendek: nama di kiri, nilai di kanan, keterangan masing-masing di bawahnya. Pengganti butir "nama: angka (angka menjadi angka)". */
export function DaftarNilai({ items, label }: { items: BarisNilai[]; label?: string }) {
    return (
        <ul className="fi-dn" aria-label={label}>{items.map((x) => (
            <li key={x.key}>
                <span className="fi-dn-1"><span><Nama>{x.nama}</Nama></span>{x.nilai != null && <b data-tone={x.nada}>{x.nilai}</b>}</span>
                {(x.ket != null || x.ketNilai != null) && <span className="fi-dn-2"><span>{x.ket}</span>{x.ketNilai != null && <span>{x.ketNilai}</span>}</span>}
            </li>
        ))}</ul>
    );
}

export type FlowStep = { label: string; state: "done" | "current" | "late" | "stop" | "todo" };
const STEP_SR: Record<FlowStep["state"], string> = { done: "selesai", current: "", late: "terlambat", stop: "berhenti", todo: "belum" };

/** Langkah status dokumen; langkah aktif memakai aria-current="step". Satu baris di wadah lebar, angka di atas label di wadah sempit. Bisa difokus: alur panjang digulir menyamping.
 *  `muat` = semua langkah terlihat di ponsel tanpa digulir; hanya untuk label dari kata pendek (paling panjang seukuran "Telepon"). */
export function Flow({ steps, label = "Tahap dokumen", muat }: { steps: FlowStep[]; label?: string; muat?: boolean }) {
    return (
        <div className="fi-flowbox"><ol className="fi-flow" data-muat={muat || undefined} aria-label={label} tabIndex={0}>
            {steps.map((step, index) => (
                <li key={step.label} data-state={step.state} aria-current={step.state === "current" || step.state === "late" ? "step" : undefined}>
                    <span className="fi-step" aria-hidden>{step.state === "done" ? <Check size={12} /> : index + 1}</span>
                    {step.label}
                    {STEP_SR[step.state] && <span className="sr-only"> ({STEP_SR[step.state]})</span>}
                </li>
            ))}
        </ol></div>
    );
}

type ObjectPageHeaderProps = {
    breadcrumbs?: Array<{ label: string; href?: string }>;
    title: ReactNode; status?: ReactNode; draft?: boolean; actions?: ReactNode;
    attributes?: Array<{ label: string; value: ReactNode }>;
    flow?: ReactNode;
    /** 2 bila halaman sudah punya h1 (mis. detail di kolom kedua FCL); bawaan 1. */
    headingLevel?: 1 | 2;
};

// ponytail: header tidak menciut saat digulir (dynamic page penuh); AnchorBar yang sticky. Tambah menciut bila Object Page panjang butuh.
export function ObjectPageHeader({ breadcrumbs, title, status, draft, actions, attributes, flow, headingLevel = 1 }: ObjectPageHeaderProps) {
    const Judul = headingLevel === 2 ? "h2" : "h1";
    return (
        <header className="fi-oph">
            {breadcrumbs?.length ? (
                <nav aria-label="Lokasi halaman">
                    <ol className="fi-crumb">
                        {breadcrumbs.map((b) => <li key={b.label}>{b.href ? <Link href={b.href}>{b.label}</Link> : <span aria-current="page">{b.label}</span>}</li>)}
                    </ol>
                </nav>
            ) : null}
            <div className="fi-oph-title">
                {/* tabIndex -1: tujuan fokus saat detail dibuka di ponsel (OPC, audit No 111); tidak masuk urutan Tab. */}
                <Judul tabIndex={-1}><Nama>{title}</Nama></Judul>
                {status}
                {draft && <span className="fi-draft"><Pencil className="fi-icon" aria-hidden />Draf belum disimpan</span>}
                {actions && <div className="fi-oph-acts">{actions}</div>}
            </div>
            {attributes?.length ? (
                <dl className="fi-attrs">{attributes.map((a) => <div key={a.label}><dt>{a.label}</dt><dd><Nama>{a.value}</Nama></dd></div>)}</dl>
            ) : null}
            {flow}
        </header>
    );
}

/** Navigasi bagian yang lengket; bagian yang sedang dibaca ditandai (aria-current="location"), juga saat halaman digulir sendiri. */
export function AnchorBar({ anchors }: { anchors: Array<{ id: string; label: string }> }) {
    const bar = useRef<HTMLElement>(null);
    const [aktif, setAktif] = useState(anchors[0]?.id);
    const kunci = anchors.map((a) => a.id).join(" ");
    useEffect(() => {
        let tunggu = 0;
        const hitung = () => {
            tunggu = 0;
            const nav = bar.current;
            if (!nav) return;
            // Dicari ulang tiap kali: bagian bisa dipasang ulang (batch lain, selesai memuat) tanpa AnchorBar ikut berganti.
            const ada = kunci.split(" ").map((id) => document.getElementById(id)).filter((el): el is HTMLElement => el !== null);
            const batas = nav.getBoundingClientRect().bottom + 32;
            const main = nav.closest("main");
            // Bagian terakhir yang pendek tidak pernah mencapai bilah: di dasar halaman bagian itulah yang aktif.
            const dasar = main ? main.scrollTop > 0 && main.scrollTop + main.clientHeight >= main.scrollHeight - 2 : false;
            const kini = dasar ? ada.at(-1) : ada.filter((el) => el.getBoundingClientRect().top <= batas).at(-1) ?? ada[0];
            if (kini) setAktif(kini.id);
        };
        const jadwalkan = () => { if (!tunggu) tunggu = requestAnimationFrame(hitung); };
        document.addEventListener("scroll", jadwalkan, { capture: true, passive: true }); // yang bergulir <main>, bukan window
        jadwalkan(); // halaman bisa sudah tergulir saat dipasang (tautan #bagian, digulir sebelum hidrasi)
        return () => { document.removeEventListener("scroll", jadwalkan, { capture: true }); cancelAnimationFrame(tunggu); };
    }, [kunci]);
    useEffect(() => {
        // Ponsel: tab aktif digeser ke dalam trek. scrollTo pada bilahnya sendiri, supaya halaman tidak ikut bergulir.
        const nav = bar.current, tab = nav?.querySelector<HTMLElement>("[aria-current]");
        if (nav && tab && nav.scrollWidth > nav.clientWidth) nav.scrollTo({ left: tab.offsetLeft - (nav.clientWidth - tab.offsetWidth) / 2 });
    }, [aktif]);
    return <nav ref={bar} className="fi-anchors" aria-label="Bagian halaman">{anchors.map((a) => <a key={a.id} href={`#${a.id}`} aria-current={a.id === aktif ? "location" : undefined}>{a.label}</a>)}</nav>;
}

/** Aksi final di kanan bawah. `message` = alasan tombol nonaktif / status draf, tampil sebagai teks. */
export function FooterToolbar({ message, children }: { message?: ReactNode; children: ReactNode }) {
    return <div className="fi-ftb"><p className="fi-ftb-msg">{message}</p>{children}</div>;
}

export function EmptyState({ title, message, action }: { title: string; message?: string; action?: ReactNode }) {
    return (
        <div className="fi-state" role="status">
            <span className="fi-state-ico" aria-hidden><Inbox className="fi-icon" /></span>
            <h3>{title}</h3>
            {message && <p>{message}</p>}
            {action}
        </div>
    );
}

/** Galat tidak pernah tampil sebagai kosong. */
export function ErrorState({ title = "Data gagal dimuat", message, onRetry }: { title?: string; message?: string; onRetry?: () => void }) {
    return (
        <div className="fi-state" role="alert">
            <span className="fi-state-ico" aria-hidden><TriangleAlert className="fi-icon" /></span>
            <h3>{title}</h3>
            {message && <p>{message}</p>}
            {onRetry && <Button icon={<RefreshCw className="fi-icon" aria-hidden />} onClick={onRetry}>Coba lagi</Button>}
        </div>
    );
}

export function Skeleton({ rows = 4, label = "Memuat data" }: { rows?: number; label?: string }) {
    return (
        <div className="fi-skel" role="status">
            <span className="sr-only">{label}</span>
            {Array.from({ length: rows }, (_, i) => <i key={i} aria-hidden style={{ width: `${Math.max(52, 94 - i * 9)}%` }} />)}
        </div>
    );
}

export type Column<T> = {
    key: string; header: string; cell: (row: T) => ReactNode;
    align?: "end";
    /** Disembunyikan di lebar < 760 px dan dipindah ke bawah kolom pertama (pop-in). */
    secondary?: boolean;
    sortable?: boolean;
};

type ResponsiveTableProps<T> = {
    title: string; count?: number; actions?: ReactNode;
    columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string;
    /** Isi satu baris di ponsel (< 600 px lebar wadah); biasanya <ListItem>. */
    mobileItem: (row: T) => ReactNode;
    status?: "memuat" | "siap" | "galat"; error?: string; onRetry?: () => void;
    /** Kalimat berbeda untuk "belum ada data" dan "tidak ada yang sesuai saringan" — pemanggil yang memilih. */
    empty: { title: string; message?: string; action?: ReactNode };
    sort?: { key: string; dir: "asc" | "desc" }; onSortChange?: (key: string) => void;
    selected?: ReadonlySet<string>; onSelectedChange?: (next: Set<string>) => void;
    /** Baris yang boleh dipilih; lainnya kotaknya nonaktif dan tidak ikut "Pilih semua". Bawaan: semua. */
    selectableRow?: (row: T) => boolean;
    /** Nama aksesibel kotak pilih per baris (bawaan: "Pilih <rincian.nama>" atau "Pilih <rowKey>"). */
    rowLabel?: (row: T) => string;
    /** Baris sisipan per baris, dibuka lewat tombol "Rincian <nama>" (kolom terakhir; di ponsel di bawah item). Dirender hanya saat dibuka, dan baru di tampilan yang terlihat. */
    rincian?: { isi: (row: T) => ReactNode; nama: (row: T) => string };
    /** Baris total (tfoot): isi per key kolom; kolom pertama tanpa isi memakai `label`. Di ponsel jadi daftar label-nilai. */
    foot?: { label: string; cells: Partial<Record<string, ReactNode>> };
};

/** Kolom berisi nama diberi lebar minimum (fiori.css .fi-kolnama): tanpa itu kolom kalimat di sebelahnya menjepitnya sampai nama patah per kata. */
const KOLOM_NAMA = /^(Outlet|Toko|Pelanggan|Customer|Nama|Barang|Produk|Program|Sales|Salesman|Penerima|No Surat|SO)\b/;

/**
 * Isi rincian baru dipasang saat tampilannya (tabel ATAU daftar ponsel) terlihat: rincian yang memuat data sendiri tidak meminta dua kali.
 * Sesudah itu tetap terpasang, supaya isian yang belum disimpan tidak hilang saat ponsel diputar atau kolomnya tertutup sebentar.
 */
function SaatTerlihat({ children }: { children: ReactNode }) {
    const ref = useRef<HTMLDivElement>(null);
    const [terlihat, setTerlihat] = useState(false);
    useEffect(() => {
        const el = ref.current!;
        const pantau = new ResizeObserver(() => { if (el.getClientRects().length) setTerlihat(true); });
        pantau.observe(el);
        return () => pantau.disconnect();
    }, []);
    return <div ref={ref}>{terlihat && children}</div>;
}

// ponytail: tabel desktop dan daftar ponsel dirender dua-duanya lalu dipilih lewat container query — DOM ganda.
// Cukup untuk halaman berpaginasi (≤ ratusan baris); virtualisasi bila satu halaman memuat ribuan baris.
export function ResponsiveTable<T>(props: ResponsiveTableProps<T>) {
    const { title, count, actions, columns, rows, rowKey, mobileItem, status = "siap", error, onRetry, empty, sort, onSortChange, selected, onSelectedChange, selectableRow, rowLabel, rincian, foot } = props;
    const id = useId();
    const [buka, setBuka] = useState<Record<string, boolean>>({});
    const selectable = Boolean(selected && onSelectedChange);
    const keys = rows.map(rowKey);
    const pickable = rows.map((row) => !selectableRow || selectableRow(row));
    const pickableKeys = keys.filter((_, i) => pickable[i]);
    const nSelected = selectable ? pickableKeys.filter((k) => selected!.has(k)).length : 0;
    const secondaryCols = columns.filter((c) => c.secondary);
    const toggle = (key: string) => {
        const next = new Set(selected);
        if (next.has(key)) next.delete(key); else next.add(key);
        onSelectedChange!(next);
    };
    const cls = (c: Column<T>) => `${c.align === "end" ? "fi-end" : KOLOM_NAMA.test(c.header) ? "fi-kolnama" : ""} ${c.secondary ? "fi-secondary" : ""}`;
    const nCol = columns.length + (selectable ? 1 : 0) + (rincian ? 1 : 0);
    const tombolRincian = (row: T, key: string, target: string) => (
        <Button variant="tertiary" aria-expanded={Boolean(buka[key])} aria-controls={buka[key] ? target : undefined} aria-label={`Rincian ${rincian!.nama(row)}`}
            icon={buka[key] ? <ChevronUp className="fi-icon" aria-hidden /> : <ChevronDown className="fi-icon" aria-hidden />}
            onClick={() => setBuka((b) => ({ ...b, [key]: !b[key] }))}>
            Rincian
        </Button>
    );

    let body: ReactNode;
    if (rows.length === 0 && status === "memuat") body = <Skeleton />;
    else if (rows.length === 0 && status === "galat") body = <ErrorState message={error} onRetry={onRetry} />;
    else if (rows.length === 0) body = <EmptyState {...empty} />;
    else body = (
        <div className={status === "memuat" ? "fi-busy" : undefined}>
            {/* Wadah gulir menyamping bisa difokus (kibor). role group bernama = caption; bukan region (231 kueri spec, audit No 140c). */}
            <div className="fi-tablescroll" tabIndex={0} role="group" aria-labelledby={`${id}-cap`}>
                <table className="fi-table">
                    <caption id={`${id}-cap`} className="sr-only">{title}</caption>
                    <thead>
                        <tr>
                            {selectable && (
                                <th className="fi-sel">
                                    <label className="fi-selhit">
                                        <input type="checkbox" aria-label="Pilih semua baris" disabled={pickableKeys.length === 0}
                                            checked={pickableKeys.length > 0 && nSelected === pickableKeys.length}
                                            ref={(el) => { if (el) el.indeterminate = nSelected > 0 && nSelected < pickableKeys.length; }}
                                            onChange={() => {
                                                // Hanya baris yang terlihat; pilihan di luar saringan tidak ikut berubah.
                                                const next = new Set(selected);
                                                for (const k of pickableKeys) { if (nSelected === pickableKeys.length) next.delete(k); else next.add(k); }
                                                onSelectedChange!(next);
                                            }} />
                                    </label>
                                </th>
                            )}
                            {columns.map((c) => {
                                const active = sort?.key === c.key;
                                const SortIcon = active ? (sort!.dir === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
                                return (
                                    <th key={c.key} scope="col" className={cls(c)}
                                        aria-sort={active ? (sort!.dir === "asc" ? "ascending" : "descending") : undefined}>
                                        {c.sortable && onSortChange
                                            ? <button type="button" onClick={() => onSortChange(c.key)}>{c.header}<SortIcon className="fi-icon" aria-hidden /></button>
                                            : c.header}
                                    </th>
                                );
                            })}
                            {rincian && <th scope="col" className="fi-end"><span className="sr-only">Rincian</span></th>}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row, i) => {
                            const key = keys[i];
                            const isSel = selectable && selected!.has(key);
                            const target = `${id}-t${i}`;
                            return (
                                <Fragment key={key}>
                                    <tr data-selected={isSel || undefined} data-buka={(rincian && buka[key]) || undefined}>
                                        {/* Kotak pilih TIDAK ikut membuka rincian: satu klik di kolom ini berarti satu hal saja. */}
                                        {selectable && <td className="fi-sel"><label className="fi-selhit"><input type="checkbox" aria-label={rowLabel ? rowLabel(row) : `Pilih ${rincian ? rincian.nama(row) : key}`} checked={isSel} disabled={!pickable[i]} onChange={() => toggle(key)} /></label></td>}
                                        {columns.map((c, ci) => (
                                            <td key={c.key} className={cls(c)}>
                                                <Nama>{c.cell(row)}</Nama>
                                                {ci === 0 && secondaryCols.length > 0 && (
                                                    <span className="fi-popin">{secondaryCols.map((s) => <span key={s.key}>{s.header}: <Nama>{s.cell(row)}</Nama></span>)}</span>
                                                )}
                                            </td>
                                        ))}
                                        {rincian && <td className="fi-end">{tombolRincian(row, key, target)}</td>}
                                    </tr>
                                    {rincian && buka[key] && <tr id={target} className="fi-rinci"><td colSpan={nCol}><SaatTerlihat>{rincian.isi(row)}</SaatTerlihat></td></tr>}
                                </Fragment>
                            );
                        })}
                    </tbody>
                    {foot && (
                        <tfoot>
                            <tr>
                                {selectable && <td />}
                                {columns.map((c, ci) => <td key={c.key} className={cls(c)}>{foot.cells[c.key] ?? (ci === 0 ? <b>{foot.label}</b> : null)}</td>)}
                                {rincian && <td />}
                            </tr>
                        </tfoot>
                    )}
                </table>
            </div>
            <ul className="fi-list" aria-label={title}>
                {rows.map((row, i) => (
                    <li key={keys[i]}>
                        {mobileItem(row)}
                        {rincian && (
                            <div className="fi-li-rinci">
                                {tombolRincian(row, keys[i], `${id}-m${i}`)}
                                {buka[keys[i]] && <div id={`${id}-m${i}`}><SaatTerlihat>{rincian.isi(row)}</SaatTerlihat></div>}
                            </div>
                        )}
                    </li>
                ))}
                {foot && (
                    <li className="grid gap-2 px-4 py-3">
                        <b>{foot.label}</b>
                        <KeyValues items={columns.filter((c) => foot.cells[c.key] != null).map((c) => [c.header, foot.cells[c.key]])} />
                    </li>
                )}
            </ul>
        </div>
    );

    return (
        <section className="fi-tablebox" aria-busy={(status === "memuat" && rows.length > 0) || undefined}>
            <div className="fi-tbar">
                <h2>{title}{count != null && <span> ({count})</span>}</h2>
                {actions}
            </div>
            {status === "galat" && rows.length > 0 && (
                <div style={{ padding: "12px 16px 0" }}>
                    <MessageStrip tone="neg" title="Gagal memuat ulang.">
                        {error} Yang tampil adalah hasil sebelumnya.{" "}
                        {onRetry && <button type="button" className="fi-btn fi-btn--tertiary" onClick={onRetry}>Coba lagi</button>}
                    </MessageStrip>
                </div>
            )}
            {body}
        </section>
    );
}

type FclProps = { list: ReactNode; detail: ReactNode; detailOpen: boolean; onBack?: () => void; listLabel?: string; detailLabel?: string };

/** Dua kolom di ≥ 1024 px; di bawahnya satu kolom (daftar ↔ detail) dengan tombol Kembali. */
export function FlexibleColumnLayout({ list, detail, detailOpen, onBack, listLabel = "Daftar", detailLabel = "Detail" }: FclProps) {
    return (
        <div className="fi-fcl" data-detail-open={detailOpen ? "true" : "false"}>
            <section className="fi-fcl-list" aria-label={listLabel}>{list}</section>
            <section className="fi-fcl-detail" aria-label={detailLabel}>
                {onBack && <Button variant="tertiary" className="fi-fcl-back" icon={<ChevronLeft className="fi-icon" aria-hidden />} onClick={onBack}>Kembali ke daftar</Button>}
                {detail}
            </section>
        </div>
    );
}

type SectionProps = { id?: string; title: string; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string };

/** Bagian Object Page / worklist: kepala (judul + keterangan + aksi) lalu isi. `ResponsiveTable` boleh langsung jadi anak. */
export function Section({ id, title, subtitle, actions, children, className = "" }: SectionProps) {
    return (
        <section id={id} className={`fi-sect fi-section ${className}`} aria-label={title}>
            <header>
                <h2>{title}</h2>
                {subtitle != null && <span>{subtitle}</span>}
                {actions && <div className="fi-sect-acts">{actions}</div>}
            </header>
            {children}
        </section>
    );
}

/** Catatan Admin (lipatan tertutup): batas perilaku hari ini dan usulannya untuk logic BL yang belum ada di main. */
export function VariantNote({ bl, children }: { bl: string; children: ReactNode }) {
    // Hanya Admin yang melihat kotak ini (fiori.css); kode BL tinggal di nama aksesibel untuk menelusuri usulannya.
    return (
        <aside className="fi-varbox" aria-label={`Usulan ${bl}`}>
            <details><summary>Catatan Admin</summary><p>{children}</p></details>
        </aside>
    );
}
