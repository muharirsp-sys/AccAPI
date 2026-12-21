/*
 * Tujuan: Tab Kontrol JKS (Fiori S5, it05 #20): daftar JKS aktif bersaring (principal, hari, kode sales) dengan halaman, impor Excel
 *   lewat dialog "Terapkan" berisi pratinjau ringan (nama berkas, baris terbaca, kolom dikenali/tidak) — BERKAS YANG SAMA dikirim
 *   ke server yang memetakan kolom (HEADER_MAP di route jks) — lalu hasil `imported` DAN `skipped`; templat kolom diunduh dari klien.
 * Caller: form-kontrol/FormKontrol.tsx (tab "jks").
 * Dependensi: ../shared (Scope [principles], HARI, JksRow, ambilFk, tulisFk, useIzinFk, labelPola), components/fiori/{core,interactive}, lib/tampil,
 *   xlsx (dimuat saat dipakai: pratinjau + templat).
 * Main Functions: TabJks (default), bacaPratinjau, unduhTemplat.
 * Side Effects: GET /api/form-kontrol/jks; POST /api/form-kontrol/jks (FormData `file`) lewat ConfirmDialog; unduh templat-jks.xlsx.
 * FK-MSM2: kolom Asal — baris hasil konfirmasi kunjungan luar rute bertanda "Ditambahkan salesman" (siapa, kapan, dari kunjungan tanggal
 * berapa; server `tambahanSalesman`); hasil impor melaporkan baris tambahan salesman yang DINONAKTIFKAN karena tokonya ada di berkas dengan
 * kode JKS lain (`digantikan`).
 * Hapus JKS (owner 14 Nov 2026, "agar bisa upload ulang JKS yang benar"): dialog pilih principal (atau semua) + jumlah baris dari
 * GET /api/form-kontrol/jks/hapus, opsi pertahankan baris tambahan salesman, ketik HAPUS; POST menonaktifkan baris (bukan DELETE).
 * P0.2 (owner 21 Des 2026): bagian Kesiapan identitas rute (tabs/KesiapanIdentitas.tsx) di atas tabel JKS.
 */
"use client";

import { useCallback, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, RefreshCw, Trash2, Upload } from "lucide-react";
import { Button, KeyValues, ListItem, MessageStrip, ResponsiveTable, Skeleton, StatusBadge, VariantNote, type Column } from "@/components/fiori/core";
import { ConfirmDialog, FilterBar, FormField, useLoad, type Load } from "@/components/fiori/interactive";
import { HARI, LencanaJks, ambilFk, labelPola, tulisFk, useIzinFk, type JksRow, type Scope } from "../shared";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { KOSONG, waktuWita } from "@/lib/tampil";
import { cariSheetWebLl, nilaiUntukPeta, tebakPeta, type PetaJks } from "@/lib/form-kontrol/jks-webll";
import { KATA_HAPUS_JKS } from "@/lib/form-kontrol/constants";
import KesiapanIdentitas from "./KesiapanIdentitas";

/**
 * Kolom templat + header yang dikenali server. ponytail: `alias` = salinan kunci HEADER_MAP di app/api/form-kontrol/jks/route.ts
 * (ternormalisasi: huruf kecil tanpa spasi/tanda), HANYA untuk pratinjau & templat — payload tetap berkas apa adanya. Batasnya:
 * bila HEADER_MAP berubah, pratinjau bisa salah menyebut kolom; pindahkan HEADER_MAP ke lib/form-kontrol (tracker AM) agar satu sumber.
 */
const KOLOM: { field: string; header: string; isi: string; alias: string[] }[] = [
    { field: "salesCode", header: "Kode Sales", isi: "Wajib", alias: ["salescode", "kodesales", "kodesalesman", "sales"] },
    { field: "salesName", header: "Nama Sales", isi: "", alias: ["salesname", "namasales", "namasalesman"] },
    { field: "custCode", header: "Kode Toko", isi: "Wajib", alias: ["custcode", "kodetoko", "kodecustomer", "kodepelanggan"] },
    { field: "custName", header: "Nama Toko", isi: "", alias: ["custname", "namatoko", "namacustomer", "namapelanggan"] },
    { field: "market", header: "Market", isi: "", alias: ["market"] },
    // Sel kosong tersimpan kosong (route membaca "", db `?? "TT"` hanya menangkap kolom yang tidak ada) — jadi wajib diisi.
    { field: "channel", header: "Channel", isi: "Wajib diisi: GT, TT, atau MT (sel kosong tersimpan tanpa channel)", alias: ["channel"] },
    { field: "alamat", header: "Alamat", isi: "", alias: ["alamat", "address"] },
    { field: "kota", header: "Kota", isi: "", alias: ["kota", "city"] },
    { field: "hariKunjungan", header: "Hari", isi: "Senin, Selasa, Rabu, Kamis, Jumat, atau Sabtu (huruf besar/kecil bebas; Jum'at = Jumat). Hari lain ditolak per baris", alias: ["hari", "harikunjungan", "day"] },
    { field: "mingguPattern", header: "Pola", isi: "ganjil, genap, atau all; isian lain dibaca all", alias: ["pola", "polaminggu", "minggupattern", "pattern"] },
    { field: "area", header: "Area", isi: "", alias: ["area"] },
    { field: "rayon", header: "Rayon", isi: "", alias: ["rayon"] },
    { field: "principle", header: "Principle", isi: "Wajib", alias: ["principle", "principal", "prinsipal"] },
    { field: "visitFrequency", header: "Frekuensi", isi: "1, 2, atau 4 kali per bulan; kosong = 4 untuk pola all, 2 untuk ganjil/genap", alias: ["freq", "frekuensi", "visitfrequency", "frequency"] },
];
const WAJIB = KOLOM.filter((k) => k.isi === "Wajib");
const normal = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, "");
const LIMIT = 50; // bawaan route GET jks

/**
 * `channelKosong` = jumlah baris dengan sel Channel kosong; null bila berkas tanpa kolom Channel (server memakai TT). `webll` = berkas JKS hasil
 * hitung Web-LL (sheet "JKS semua sales"): nilai SALESMAN/PRINCIPAL yang wajib dipetakan Admin sebelum Terapkan (owner 13 Nov 2026).
 */
type Pratinjau = { baris: number; dikenali: string[]; asing: string[]; wajibHilang: string[]; channelKosong: number | null;
    webll?: ReturnType<typeof nilaiUntukPeta> };
type ProfilSales = { salesCode: string; salesName: string; principle: string };
type DataJks = { rows: JksRow[]; total: number };
/** Baris berkas yang ditolak server karena hari kunjungan tidak dikenal (tidak ditulis). */
type Ditolak = { baris: number; custCode: string; hari: string };
/** Baris tambahan salesman (kode lengkap) yang dinonaktifkan karena tokonya ada di berkas dengan kode JKS lain (FK-MSM2). */
type Digantikan = { salesCode: string; principle: string; custCode: string; custName: string; kodeBerkas: string };
/** Mode ganti: baris lama per salesman yang dinonaktifkan karena tidak ada di berkas. */
type Dinonaktifkan = { salesCode: string; principle: string; jumlah: number };
/** Hapus JKS: ringkasan baris aktif per principal (dialog) dan hasil hapus. */
type RingkasJks = { principle: string; aktif: number; tambahan: number };
type HasilHapus = { jumlah: number; perPrincipal: { principle: string; baris: number; salesman: number }[]; pertahankanTambahan: boolean; jejakAudit: boolean };
const SEMUA = "__semua__";

/** "oleh SALES A · 12/10/2026 17.05 · kunjungan 12/10/2026": jejak baris JKS tambahan salesman. */
function jejak(t: NonNullable<JksRow["tambahanSalesman"]>): string {
    const kapan = waktuWita(t.pada);
    return `oleh ${t.oleh || "salesman"}${kapan !== KOSONG ? ` · ${kapan}` : ""} · kunjungan ${tanggalPendek(t.dariKunjungan)}`;
}

/** Baca ringan di peramban: baris dan header sheet pertama, persis cara server membacanya (sheet_to_json, defval ""). */
async function bacaPratinjau(file: File): Promise<Pratinjau> {
    const XLSX = await import("xlsx");
    const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
    const sheetWebLl = cariSheetWebLl(wb.SheetNames);
    if (sheetWebLl) {
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[sheetWebLl], { defval: "" });
        return { baris: rows.length, dikenali: [], asing: [], wajibHilang: [], channelKosong: null, webll: nilaiUntukPeta(rows) };
    }
    const sheet = wb.Sheets[wb.SheetNames[0]];
    if (!sheet) return { baris: 0, dikenali: [], asing: [], wajibHilang: WAJIB.map((k) => k.header), channelKosong: null };
    const mentah = (XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "" })[0] ?? []).map(String); // = kunci objek baris
    const header = mentah.map((h) => h.trim()).filter(Boolean);
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });
    const field = (h: string) => KOLOM.find((k) => k.alias.includes(normal(h)))?.field;
    const ada = new Set(header.map(field).filter(Boolean));
    // Server: header terakhir yang dipetakan ke channel menang (urutan kolom).
    const kolomChannel = mentah.filter((h) => field(h) === "channel").at(-1);
    return {
        baris: rows.length,
        channelKosong: kolomChannel === undefined ? null : rows.filter((r) => String(r[kolomChannel] ?? "").trim() === "").length,
        dikenali: header.filter((h) => field(h)),
        asing: header.filter((h) => !field(h)),
        wajibHilang: WAJIB.filter((k) => !ada.has(k.field)).map((k) => k.header),
    };
}

async function unduhTemplat() {
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();
    // Sheet pertama = yang dibaca server; petunjuk di sheet kedua supaya tidak ikut terimpor.
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([KOLOM.map((k) => k.header)]), "JKS");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Kolom", "Isi"], ...KOLOM.map((k) => [k.header, k.isi || "Opsional"])]), "Petunjuk");
    const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    const url = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "templat-jks.xlsx";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function TabJks({ scope }: { scope: Scope }) {
    const izinImpor = useIzinFk("manage");
    const semuaSales = scope.allowedSalesCodes === null;
    const [principle, setPrinciple] = useState("");
    const [hari, setHari] = useState("");
    const [sales, setSales] = useState("");
    const [page, setPage] = useState(1);
    const saring = (f: () => void) => { f(); setPage(1); };

    const [load, muatUlang] = useLoad(useCallback(async (): Promise<Load<DataJks>> => {
        // Cakupan (tim SPV / milik salesman) ditegakkan server dari sesi (FK-MSM butir 4), tidak dikirim dari sini.
        const p = new URLSearchParams();
        if (principle) p.set("principle", principle);
        if (hari) p.set("hari", hari);
        if (sales.trim()) p.set("salesCode", sales.trim());
        if (page > 1) p.set("page", String(page));
        return ambilFk(`/api/form-kontrol/jks?${p}`, (j) => ({ rows: (j.rows ?? []) as JksRow[], total: Number(j.total ?? 0) }), "Data JKS belum berhasil dimuat.");
    }, [principle, hari, sales, page]), { pertahankan: true });

    const rows = load.data?.rows ?? [];
    const total = load.data?.total ?? 0;
    const halaman = Math.max(1, Math.ceil(total / LIMIT));
    const tanpaHari = rows.filter((r) => !r.hariKunjungan).length;
    const aktif = Number(Boolean(principle)) + Number(Boolean(hari)) + Number(Boolean(sales.trim()));

    // Dialog impor: berkas + pratinjau milik halaman; dikosongkan tiap dialog dibuka.
    const [impor, setImpor] = useState(false);
    const [berkas, setBerkas] = useState<File | null>(null);
    const [pratinjau, setPratinjau] = useState<{ status: "kosong" | "membaca" | "siap" | "galat"; data?: Pratinjau }>({ status: "kosong" });
    const [hasil, setHasil] = useState<{ nama: string; imported: number; skipped: number; ditolak: Ditolak[]; digantikan: Digantikan[];
        dinonaktifkan: Dinonaktifkan[]; koordinatBaru?: number } | null>(null);
    const [ganti, setGanti] = useState(false);
    const [galatTemplat, setGalatTemplat] = useState("");
    // JKS Web-LL: profil sales (pilihan peta salesman) + peta pilihan Admin; tebakan awal dari nama (jks-webll.ts tebakPeta).
    const [profil, setProfil] = useState<ProfilSales[] | null>(null);
    const [galatProfil, setGalatProfil] = useState("");
    const [peta, setPeta] = useState<PetaJks>({ sales: {}, principal: {} });
    const [isiSemua, setIsiSemua] = useState("");

    const giliran = useRef(0); // pratinjau berkas yang sudah diganti tidak boleh menimpa pratinjau berkas terbaru
    const pilihBerkas = async (file: File | null) => {
        const ini = ++giliran.current;
        setBerkas(file);
        setGalatProfil("");
        if (!file) { setPratinjau({ status: "kosong" }); return; }
        setPratinjau({ status: "membaca" });
        let hasilBaca: typeof pratinjau;
        try { hasilBaca = { status: "siap", data: await bacaPratinjau(file) }; } catch { hasilBaca = { status: "galat" }; }
        if (hasilBaca.data?.webll) {
            const muat = await ambilFk("/api/form-kontrol/sales-profiles", (j) => (j.rows ?? []) as ProfilSales[], "Daftar profil sales belum berhasil dimuat.");
            if (ini !== giliran.current) return;
            if (muat.status === "siap") {
                setProfil(muat.data ?? []);
                setPeta(tebakPeta(hasilBaca.data.webll, muat.data ?? [], scope.principles ?? []));
            } else setGalatProfil(muat.error ?? "Daftar profil sales belum berhasil dimuat.");
        }
        if (ini === giliran.current) setPratinjau(hasilBaca);
    };
    const bukaImpor = () => { setBerkas(null); setPratinjau({ status: "kosong" }); setGanti(false); setPeta({ sales: {}, principal: {} }); setIsiSemua(""); setImpor(true); };

    // Hapus JKS: ringkasan dimuat tiap dialog dibuka (jumlah terkini, bukan dari daftar berhalaman).
    const [hapus, setHapus] = useState(false);
    const [ringkasHapus, setRingkasHapus] = useState<Load<RingkasJks[]>>({ status: "memuat" });
    const [pilihHapus, setPilihHapus] = useState(SEMUA);
    const [jagaTambahan, setJagaTambahan] = useState(true);
    const [ketikHapus, setKetikHapus] = useState("");
    const [hasilHapus, setHasilHapus] = useState<HasilHapus | null>(null);
    const bukaHapus = async () => {
        setPilihHapus(principle || SEMUA); setJagaTambahan(true); setKetikHapus(""); setRingkasHapus({ status: "memuat" }); setHapus(true);
        setRingkasHapus(await ambilFk("/api/form-kontrol/jks/hapus", (j) => (j.rows ?? []) as RingkasJks[], "Jumlah JKS aktif belum berhasil dimuat."));
    };
    const daftarHapus = ringkasHapus.data ?? [];
    const terpilih = pilihHapus === SEMUA ? daftarHapus : daftarHapus.filter((r) => r.principle === pilihHapus);
    const nAktif = terpilih.reduce((a, r) => a + r.aktif, 0);
    const nTambahan = terpilih.reduce((a, r) => a + r.tambahan, 0);
    const nHapus = nAktif - (jagaTambahan ? nTambahan : 0);
    const namaPilihan = pilihHapus === SEMUA ? "semua principal" : pilihHapus;
    const blokirHapus = ringkasHapus.status === "memuat" ? "Menunggu jumlah JKS aktif"
        : ringkasHapus.status === "galat" ? "Jumlah JKS aktif gagal dimuat; tutup lalu buka lagi"
        : nHapus === 0 ? "Tidak ada baris JKS aktif yang akan dihapus"
        : ketikHapus.trim().toUpperCase() !== KATA_HAPUS_JKS ? `Ketik ${KATA_HAPUS_JKS} untuk konfirmasi` : undefined;

    const webll = pratinjau.status === "siap" ? pratinjau.data?.webll : undefined;
    const belumSales = webll?.sales.filter((s) => !peta.sales[s.nilai]).length ?? 0;
    const belumPrincipal = webll?.principal.filter((p) => !peta.principal[p.nilai]?.trim()).length ?? 0;
    const blokirImpor = !berkas ? "Pilih berkas dulu"
        : pratinjau.status === "membaca" ? "Tunggu pratinjau selesai"
        : pratinjau.status === "galat" ? "Berkas tidak bisa dibaca sebagai Excel"
        : pratinjau.data?.baris === 0 ? "Berkas tidak berisi baris"
        : webll && galatProfil ? "Daftar profil sales gagal dimuat; pilih ulang berkasnya"
        : webll && (belumSales || belumPrincipal) ? `Petakan dulu ${[belumSales && `${belumSales} salesman`, belumPrincipal && `${belumPrincipal} principal`].filter(Boolean).join(" dan ")}`
        : undefined;

    const kolom: Column<JksRow>[] = [
        { key: "cust", header: "Kode toko", cell: (r) => <span className="fi-mono">{r.custCode}</span> },
        { key: "nama", header: "Nama toko", cell: (r) => r.custName },
        { key: "sales", header: "Salesman", secondary: true, cell: (r) => <><span className="fi-mono">{r.salesCode}</span>{r.salesName ? ` · ${r.salesName}` : ""}</> },
        { key: "market", header: "Market", secondary: true, cell: (r) => r.market || KOSONG },
        { key: "kota", header: "Kota", secondary: true, cell: (r) => r.kota || KOSONG },
        { key: "hari", header: "Hari", cell: (r) => r.hariKunjungan || <StatusBadge tone="warn">Belum diisi</StatusBadge> },
        { key: "pola", header: "Pola minggu", cell: (r) => labelPola(r.mingguPattern) },
        { key: "area", header: "Area", secondary: true, cell: (r) => r.area || KOSONG },
        { key: "rayon", header: "Rayon", secondary: true, cell: (r) => r.rayon || KOSONG },
        { key: "principle", header: "Principal", cell: (r) => r.principle },
        { key: "freq", header: "Frekuensi", align: "end", cell: (r) => <span className="fi-tnum">{r.visitFrequency}×/bln</span> },
        { key: "ket", header: "Keterangan", secondary: true, cell: (r) => <LencanaJks r={r} /> },
        { key: "asal", header: "Asal", cell: (r) => r.tambahanSalesman
            ? <span className="grid gap-1"><StatusBadge tone="info">Ditambahkan salesman</StatusBadge><span className="fi-small fi-muted">{jejak(r.tambahanSalesman)}</span></span>
            : "Unggahan" },
    ];

    return (
        <>
            <FilterBar
                title="Kontrol JKS"
                activeCount={aktif}
                chips={[
                    ...(principle ? [{ label: `Principal: ${principle}`, onRemove: () => saring(() => setPrinciple("")) }] : []),
                    ...(hari ? [{ label: `Hari: ${hari}`, onRemove: () => saring(() => setHari("")) }] : []),
                    ...(sales.trim() ? [{ label: `Kode sales: ${sales.trim()}`, onRemove: () => saring(() => setSales("")) }] : []),
                ]}
                onReset={() => saring(() => { setPrinciple(""); setHari(""); setSales(""); })}
                actions={
                    <div className="fi-btnrow">
                        <Button variant="tertiary" icon={<RefreshCw className="fi-icon" aria-hidden />} onClick={muatUlang}>Muat ulang</Button>
                        <Button icon={<Download className="fi-icon" aria-hidden />} onClick={() => { setGalatTemplat(""); unduhTemplat().catch(() => setGalatTemplat("Templat gagal dibuat di peramban ini. Coba lagi atau pakai peramban lain.")); }}>Unduh templat</Button>
                        <Button variant="tertiary" icon={<Trash2 className="fi-icon" aria-hidden />} disabled={Boolean(izinImpor)} disabledReason={izinImpor} onClick={() => void bukaHapus()}>Hapus JKS…</Button>
                        <Button variant="primary" icon={<Upload className="fi-icon" aria-hidden />} disabled={Boolean(izinImpor)} disabledReason={izinImpor} onClick={bukaImpor}>Impor Excel</Button>
                    </div>
                }
                search={semuaSales ? (
                    <FormField label="Kode sales">{(a) => <input {...a} className="fi-input" value={sales} onChange={(e) => saring(() => setSales(e.target.value))} placeholder="Semua salesman" />}</FormField>
                ) : undefined}
                fields={
                    <>
                        <FormField label="Principal">{(a) => (
                            <select {...a} className="fi-input" value={principle} onChange={(e) => saring(() => setPrinciple(e.target.value))}>
                                <option value="">Semua principal</option>
                                {(scope.principles ?? []).map((p) => <option key={p} value={p}>{p}</option>)}
                            </select>
                        )}</FormField>
                        <FormField label="Hari kunjungan">{(a) => (
                            <select {...a} className="fi-input" value={hari} onChange={(e) => saring(() => setHari(e.target.value))}>
                                <option value="">Semua hari</option>
                                {HARI.map((h) => <option key={h} value={h}>{h}</option>)}
                            </select>
                        )}</FormField>
                    </>
                }
            />
            {galatTemplat && <MessageStrip tone="neg" title="Templat gagal diunduh." onClose={() => setGalatTemplat("")}>{galatTemplat}</MessageStrip>}
            {hasilHapus && (
                <MessageStrip tone="pos" title={`${hasilHapus.jumlah} baris JKS dihapus.`} onClose={() => setHasilHapus(null)}>
                    {hasilHapus.perPrincipal.map((p) => `${p.principle} ${p.baris} baris (${p.salesman} salesman)`).join(", ")}.
                    {hasilHapus.pertahankanTambahan ? " Toko tambahan salesman tetap aktif." : ""} Toko itu tidak muncul di Rute hari ini sampai JKS
                    diunggah ulang lewat Impor Excel; riwayat kunjungan tetap tersimpan.
                    {hasilHapus.jejakAudit ? "" : " Catatan: jejak audit hapus gagal ditulis; laporkan ke IT."}
                </MessageStrip>
            )}
            {hasil && (
                <MessageStrip tone="pos" title="Impor JKS diterapkan." onClose={() => setHasil(null)}>
                    {hasil.nama}: {hasil.imported} baris ditulis, {hasil.skipped} baris dilewati
                    {hasil.skipped > 0 ? " (tanpa kode sales, kode toko, atau principal)" : ""}
                    {hasil.ditolak.length > 0 ? `, ${hasil.ditolak.length} baris ditolak` : ""}.
                    {hasil.koordinatBaru !== undefined ? ` ${hasil.koordinatBaru} titik GPS lapangan baru masuk Koordinat Toko (titik yang sudah ada tidak ditimpa).` : ""}
                </MessageStrip>
            )}
            {hasil && hasil.dinonaktifkan.length > 0 && (
                <MessageStrip tone="info" title={`${hasil.dinonaktifkan.reduce((n, d) => n + d.jumlah, 0)} baris JKS lama dinonaktifkan: tidak ada di berkas.`}>
                    {hasil.dinonaktifkan.map((d) => `${d.salesCode} ${d.jumlah}`).join(", ")}. Unggah ulang baris itu untuk mengaktifkannya lagi.
                </MessageStrip>
            )}
            {hasil && hasil.ditolak.length > 0 && (
                <MessageStrip tone="warn" title={`${hasil.ditolak.length} baris tidak ditulis: hari kunjungan tidak dikenal.`}>
                    Isi Senin–Sabtu, perbaiki barisnya di berkas lalu impor ulang:{" "}
                    {hasil.ditolak.slice(0, 20).map((d) => `baris ${d.baris} (${d.custCode}: "${d.hari}")`).join("; ")}
                    {hasil.ditolak.length > 20 ? `; dan ${hasil.ditolak.length - 20} baris lain` : ""}.
                </MessageStrip>
            )}
            {hasil && hasil.digantikan.length > 0 && (
                <MessageStrip tone="info" title={`${hasil.digantikan.length} baris tambahan salesman dinonaktifkan: tokonya ada di berkas dengan kode JKS lain.`}>
                    Supaya toko yang sama tidak dua kali di rute, baris berkas yang dipakai (jejak penambahannya tetap tersimpan):{" "}
                    {hasil.digantikan.slice(0, 20).map((d) => `${d.custName} (${d.custCode} → ${d.kodeBerkas}, ${d.salesCode})`).join("; ")}
                    {hasil.digantikan.length > 20 ? `; dan ${hasil.digantikan.length - 20} baris lain` : ""}.
                </MessageStrip>
            )}
            {tanpaHari > 0 && (
                <MessageStrip tone="warn" title={`${tanpaHari} toko di halaman ini belum punya hari kunjungan.`}>
                    Wajib dilengkapi: perbaiki kolom Hari di berkas JKS lalu impor ulang.
                </MessageStrip>
            )}
            {!semuaSales && <p className="fi-small fi-muted">Hanya JKS salesman dalam cakupan Anda.</p>}
            <KesiapanIdentitas />
            <ResponsiveTable
                title="JKS aktif"
                count={total}
                columns={kolom}
                rows={rows}
                rowKey={(r) => r.id}
                status={load.status}
                error={load.error}
                onRetry={muatUlang}
                empty={aktif
                    ? { title: "Tidak ada JKS yang sesuai saringan", message: "Ubah atau hapus saringan." }
                    : { title: "Belum ada data JKS", message: "Unduh templat, isi, lalu Impor Excel untuk memulai." }}
                mobileItem={(r) => (
                    <ListItem doc={<span className="fi-mono">{r.custCode}</span>} amount={<span className="fi-tnum">{r.visitFrequency}×/bln</span>}
                        title={r.custName}
                        meta={`${r.salesCode} · ${r.hariKunjungan || "Hari belum diisi"} · ${labelPola(r.mingguPattern)} · ${r.principle}${r.tambahanSalesman ? ` · ditambahkan salesman ${jejak(r.tambahanSalesman)}` : ""}`}
                        badge={!r.hariKunjungan ? <StatusBadge tone="warn">Belum diisi</StatusBadge> : r.tambahanSalesman ? <StatusBadge tone="info">Tambahan salesman</StatusBadge> : undefined} />
                )}
            />
            {halaman > 1 && (
                <div className="fi-btnrow">
                    <Button icon={<ChevronLeft className="fi-icon" aria-hidden />} disabled={page <= 1 || load.status === "memuat"} onClick={() => setPage((p) => p - 1)}>Sebelumnya</Button>
                    <span className="fi-small fi-tnum">Halaman {page} dari {halaman}</span>
                    <Button disabled={page >= halaman || load.status === "memuat"} onClick={() => setPage((p) => p + 1)}>Berikutnya<ChevronRight className="fi-icon" aria-hidden /></Button>
                </div>
            )}
            <ConfirmDialog
                open={impor}
                onClose={() => setImpor(false)}
                tag="Impor JKS"
                title="Terapkan berkas JKS?"
                description="Berkas dikirim apa adanya; server memetakan kolom lalu menulis per baris (kunci: kode sales + kode toko + principal). Baris yang sudah ada diganti isinya."
                confirmLabel="Terapkan"
                confirmDisabled={blokirImpor}
                onConfirm={async () => {
                    const fd = new FormData();
                    fd.append("file", berkas!);
                    if (ganti) fd.append("ganti", "1");
                    if (webll) fd.append("peta", JSON.stringify({ sales: peta.sales,
                        principal: Object.fromEntries(Object.entries(peta.principal).map(([k, v]) => [k, v.trim()])) }));
                    try {
                        const d = await tulisFk("/api/form-kontrol/jks", { body: fd, gagal: "Impor JKS gagal." });
                        setHasil({ nama: berkas!.name, imported: Number(d.imported ?? 0), skipped: Number(d.skipped ?? 0),
                            ditolak: Array.isArray(d.ditolak) ? d.ditolak as Ditolak[] : [], digantikan: Array.isArray(d.digantikan) ? d.digantikan as Digantikan[] : [],
                            dinonaktifkan: Array.isArray(d.dinonaktifkan) ? d.dinonaktifkan as Dinonaktifkan[] : [],
                            koordinatBaru: typeof d.koordinatBaru === "number" ? d.koordinatBaru : undefined });
                        setImpor(false);
                        muatUlang();
                    } catch (e) {
                        // Server menulis per baris tanpa transaksi: 500 bisa berarti sebagian baris sudah tersimpan.
                        if ((e as { status?: number }).status === 500) {
                            muatUlang();
                            throw new Error("Impor berhenti di tengah jalan; sebagian baris mungkin sudah tersimpan. Periksa daftar JKS sebelum mengulang.");
                        }
                        throw e;
                    }
                }}
            >
                <FormField label="Berkas JKS (.xlsx)" required help="Templat: sheet pertama dibaca. Berkas JKS Web-LL (JKS_<PRINCIPAL>_<tgl>.xlsx): sheet JKS semua sales dibaca otomatis.">{(a) => (
                    <input {...a} className="fi-input" type="file" accept=".xlsx,.xls" onChange={(e) => void pilihBerkas(e.target.files?.[0] ?? null)} />
                )}</FormField>
                {!webll && (
                    <label className="flex items-start gap-2" style={{ minHeight: 44 }}>
                        <input type="checkbox" checked={ganti} onChange={(e) => setGanti(e.target.checked)} style={{ width: 22, height: 22, marginTop: 2 }} />
                        <span>Ganti JKS lama: untuk setiap principal di berkas, toko yang tidak ada di berkas dinonaktifkan (semua salesman principal itu,
                            termasuk salesman yang tidak ada di berkas). Toko tambahan salesman dari kunjungan luar rute tetap. Satu baris bermasalah = batal seluruhnya.</span>
                    </label>
                )}
                {pratinjau.status === "membaca" && <Skeleton rows={2} label={`Membaca ${berkas?.name ?? "berkas"}`} />}
                {pratinjau.status === "galat" && <p className="fi-msg" role="alert">Berkas tidak bisa dibaca sebagai Excel. Pilih berkas .xlsx lain.</p>}
                {webll && (
                    <>
                        <MessageStrip tone="info" title={`Berkas JKS Web-LL: ${pratinjau.data!.baris} baris, siklus 4 minggu (M1–M4).`}>
                            JKS lama principal yang dipetakan DIGANTI (toko yang tidak ada di berkas dinonaktifkan; toko tambahan salesman tetap). Toko F8
                            (2× seminggu) jadi satu baris dua hari. Titik GPS lapangan masuk Koordinat Toko hanya untuk toko yang belum berkoordinat.
                            Satu baris bermasalah = tidak ada yang ditulis.
                        </MessageStrip>
                        {galatProfil && <MessageStrip tone="neg" title="Profil sales belum dimuat.">{galatProfil}</MessageStrip>}
                        <fieldset className="grid gap-2" style={{ border: 0, padding: 0, margin: 0 }}>
                            <legend className="fi-title-3">Salesman di berkas → kode sales ({webll.sales.length - belumSales} dari {webll.sales.length} terpetakan)</legend>
                            {webll.sales.map((s) => (
                                <FormField key={s.nilai} label={`${s.nilai} · ${s.baris} baris`} error={!peta.sales[s.nilai] ? "Pilih profil sales" : undefined}>{(a) => (
                                    <select {...a} className="fi-input" value={peta.sales[s.nilai] ?? ""}
                                        onChange={(e) => setPeta((p) => ({ ...p, sales: { ...p.sales, [s.nilai]: e.target.value } }))}>
                                        <option value="">Pilih profil sales</option>
                                        {(profil ?? []).map((p) => <option key={p.salesCode} value={p.salesCode}>{p.salesName} · {p.salesCode} · {p.principle}</option>)}
                                    </select>
                                )}</FormField>
                            ))}
                        </fieldset>
                        <fieldset className="grid gap-2" style={{ border: 0, padding: 0, margin: 0 }}>
                            <legend className="fi-title-3">Principal di berkas → principal JKS sistem ({webll.principal.length - belumPrincipal} dari {webll.principal.length} terpetakan)</legend>
                            <datalist id="principal-sistem">{(scope.principles ?? []).map((p) => <option key={p} value={p} />)}</datalist>
                            {webll.principal.length > 1 && (
                                <div className="fi-btnrow">
                                    <FormField label="Isi semua principal dengan">{(a) => (
                                        <input {...a} className="fi-input" list="principal-sistem" value={isiSemua} onChange={(e) => setIsiSemua(e.target.value)} placeholder="mis. MIX FOOD" />
                                    )}</FormField>
                                    <Button disabled={!isiSemua.trim()} disabledReason="Isi nama principal dulu"
                                        onClick={() => setPeta((p) => ({ ...p, principal: Object.fromEntries(webll.principal.map((x) => [x.nilai, isiSemua.trim()])) }))}>
                                        Isi semua
                                    </Button>
                                </div>
                            )}
                            {webll.principal.map((x) => (
                                <FormField key={x.nilai} label={`${x.nilai} · ${x.baris} baris`} error={!peta.principal[x.nilai]?.trim() ? "Isi principal sistem" : undefined}
                                    help="Pilih principal JKS yang sudah ada supaya rute, laporan, dan item super cocok; nama baru = principal JKS baru.">{(a) => (
                                    <input {...a} className="fi-input" list="principal-sistem" value={peta.principal[x.nilai] ?? ""}
                                        onChange={(e) => setPeta((p) => ({ ...p, principal: { ...p.principal, [x.nilai]: e.target.value } }))} />
                                )}</FormField>
                            ))}
                        </fieldset>
                    </>
                )}
                {pratinjau.status === "siap" && pratinjau.data && !webll && (
                    <>
                        <KeyValues items={[
                            ["Berkas", berkas?.name ?? KOSONG],
                            ["Baris terbaca", <span key="b" className="fi-tnum">{pratinjau.data.baris}</span>],
                            ["Kolom dikenali", pratinjau.data.dikenali.length ? `${pratinjau.data.dikenali.length}: ${pratinjau.data.dikenali.join(", ")}` : KOSONG],
                            ["Kolom tidak dikenali", pratinjau.data.asing.length ? `${pratinjau.data.asing.join(", ")} (diabaikan)` : KOSONG],
                        ]} />
                        {(pratinjau.data.channelKosong ?? 0) > 0 && (
                            <MessageStrip tone="warn" title={`Kolom Channel kosong di ${pratinjau.data.channelKosong} baris.`}>
                                Baris itu tersimpan tanpa channel (bukan TT). Isi GT, TT, atau MT bila perlu, lalu pilih ulang berkasnya.
                            </MessageStrip>
                        )}
                        {pratinjau.data.wajibHilang.length > 0 && (
                            <MessageStrip tone="warn" title={`Kolom wajib tidak ada: ${pratinjau.data.wajibHilang.join(", ")}.`}>
                                Server melewati baris tanpa kolom ini.
                            </MessageStrip>
                        )}
                    </>
                )}
                <VariantNote bl="it05 #20">
                    Pratinjau perubahan per baris (baru, berubah, tidak ada di berkas) belum ada di server: Terapkan langsung menulis, menjadikan
                    semua baris di berkas Aktif, dan membaca pola minggu yang tidak dikenal sebagai &quot;all&quot;.
                </VariantNote>
            </ConfirmDialog>

            <ConfirmDialog
                open={hapus}
                onClose={() => setHapus(false)}
                tag="Hapus JKS"
                tone="negative"
                title={`Hapus JKS ${namaPilihan}?`}
                description="Baris JKS dinonaktifkan, tidak dihapus permanen: toko principal itu hilang dari Rute hari ini dan Kontrol JKS sampai JKS diunggah ulang lewat Impor Excel (baris yang ada di berkas aktif lagi). Riwayat kunjungan, status order, dan koordinat toko tidak berubah. Sebaiknya di luar jam kunjungan salesman."
                confirmLabel="Hapus JKS"
                confirmDisabled={blokirHapus}
                factsAlign="start"
                facts={ringkasHapus.status === "siap" ? [
                    ["Principal", namaPilihan],
                    ["Baris dihapus", `${nHapus} dari ${nAktif} baris aktif`],
                    ...(nTambahan > 0 ? [["Tambahan salesman", jagaTambahan ? `${nTambahan} tetap aktif` : `${nTambahan} ikut dihapus`] as [string, string]] : []),
                ] : []}
                onConfirm={async () => {
                    const d = await tulisFk("/api/form-kontrol/jks/hapus", { body: { principle: pilihHapus === SEMUA ? null : pilihHapus,
                        pertahankanTambahan: jagaTambahan, konfirmasi: ketikHapus.trim() }, gagal: "JKS belum berhasil dihapus." });
                    setHasilHapus({ jumlah: Number(d.jumlah ?? 0), perPrincipal: (d.perPrincipal ?? []) as HasilHapus["perPrincipal"],
                        pertahankanTambahan: jagaTambahan, jejakAudit: d.jejakAudit !== false });
                    setHapus(false);
                    saring(() => setPrinciple(""));
                    muatUlang();
                }}
            >
                {ringkasHapus.status === "memuat" ? <Skeleton rows={2} label="Memuat jumlah JKS aktif" />
                    : ringkasHapus.status === "galat" ? <MessageStrip tone="neg" title="Jumlah JKS aktif gagal dimuat.">{ringkasHapus.error}</MessageStrip>
                    : daftarHapus.length === 0 ? <MessageStrip tone="info" title="Tidak ada JKS aktif.">Tidak ada yang perlu dihapus; langsung Impor Excel.</MessageStrip>
                    : (
                        <>
                            <FormField label="Principal" required>{(a) => (
                                <select {...a} className="fi-input" value={pilihHapus} onChange={(e) => setPilihHapus(e.target.value)}>
                                    <option value={SEMUA}>Semua principal ({daftarHapus.reduce((x, r) => x + r.aktif, 0)} baris)</option>
                                    {daftarHapus.map((r) => <option key={r.principle} value={r.principle}>{r.principle} ({r.aktif} baris)</option>)}
                                </select>
                            )}</FormField>
                            {nTambahan > 0 && (
                                <label className="flex items-start gap-3" style={{ minHeight: 44, cursor: "pointer" }}>
                                    <input type="checkbox" checked={jagaTambahan} onChange={(e) => setJagaTambahan(e.target.checked)}
                                        style={{ width: 22, height: 22, minHeight: 0, margin: "2px 0 0", accentColor: "var(--primary)" }} />
                                    <span className="fi-small">
                                        Pertahankan {nTambahan} toko tambahan salesman (dimasukkan ke JKS dari kunjungan luar rute). Baris ini tidak ada di berkas JKS,
                                        jadi bila ikut dihapus tidak kembali lewat unggah ulang.
                                    </span>
                                </label>
                            )}
                            <FormField label={`Ketik ${KATA_HAPUS_JKS} untuk konfirmasi`} required>{(a) => (
                                <input {...a} className="fi-input" value={ketikHapus} autoComplete="off" onChange={(e) => setKetikHapus(e.target.value)} placeholder={KATA_HAPUS_JKS} />
                            )}</FormField>
                        </>
                    )}
            </ConfirmDialog>
        </>
    );
}
