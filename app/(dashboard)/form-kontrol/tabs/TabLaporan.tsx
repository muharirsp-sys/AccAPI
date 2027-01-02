/*
 * Tujuan: "Laporan kunjungan" salesman (Fiori S5, it05): lima angka otomatis dari Form AO (WITA) + tindak lanjut, dikirim ke SPV lewat
 *   dialog; status dibaca SPV. Tanggal = Hari ini atau Kemarin (laporan yang terlewat), tanpa pemilih tanggal bebas. Galat muat ≠ nol.
 *   Owner 16 Nov 2026 (tidak ada input mundur tanggal): laporan Kemarin hanya DILIHAT; Kirim terkunci, server menolak 409 TANGGAL_BUKAN_HARI_INI.
 * Owner 29 Des 2026: kartu ../Pencapaian (angka Supervisor Review dari faktur Accurate) tampil paling atas dan tinggal di-screenshot; dimuat terpisah dari laporan.
 * Caller: form-kontrol/FormKontrol.tsx (shell tab, default export `({ scope })`). Bukan modul Laporan Harian (email ekspor Accurate).
 * Dependensi: GET/POST /api/form-kontrol/reports; ../shared (Scope, useIzinFk); ../lapangan (bacaFk, kirimFk, useHariBeku,
 *   kemarinDari); components/fiori/*; lib/rekapan-nota/ui (tanggalPanjang); lib/tampil (KOSONG, waktuWita).
 * Main Functions: TabLaporan, keLaporan.
 * Side Effects: HTTP GET laporan hari ini + kemarin; POST laporan {salesCode, date, tindakLanjut} (payload sama dengan kode lama) lalu
 *   muat ulang.
 *
 * Owner 31 Des 2026: "Tidak dikunjungi" hanya toko tanpa check-in; yang sudah check-in tanpa hasil = "Belum ada hasil" (tampil bila ada, sebelum dikirim).
 * Server menghitung ulang kelima angka saat laporan dikirim; sebelum dikirim GET mengembalikan angka LIVE (baris sintetis,
 * submittedAt null). Laporan yang sudah terkirim tidak dikirim ulang dari layar ini (sama dengan tombol "Sudah Disubmit" lama).
 * "Hari ini" dibekukan saat layar dibuka: lewat 00.00 tindak lanjut yang sedang diketik tidak hilang (strip menawarkan hari baru).
 * FK-MSM2: "Toko luar rute" (./LuarRute KonfirmasiLuarRute) — keputusan JKS per toko luar rute yang dikunjungi, sebelum tindak lanjut; yang
 * belum diputuskan ("nanti") disebut di dialog kirim tetapi TIDAK menahan kiriman.
 */
"use client";

import { useCallback, useId, useState, type ReactNode } from "react";
import { CalendarDays, Send } from "lucide-react";
import { Button, EmptyState, ErrorState, MessageStrip, Section, Skeleton, VariantNote } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad, useUnsavedGuard, type Load } from "@/components/fiori/interactive";
import { tanggalPanjang } from "@/lib/rekapan-nota/ui";
import { KOSONG, waktuWita } from "@/lib/tampil";
import { type Scope, useIzinFk } from "../shared";
import { bacaFk, kemarinDari, kirimFk, useHariBeku } from "../lapangan";
import { Pencapaian } from "../Pencapaian";
import { KonfirmasiLuarRute } from "./LuarRute";
import { namaSaja } from "@/lib/nama";

type Laporan = {
    totalJks: number; order: number; aktif: number; notOrder: number; notVisited: number;
    /** Sudah check-in, hasil belum diisi; angka live saja (0 pada laporan yang sudah terkirim). */
    belumHasil: number;
    tindakLanjut: string; submittedAt: string | null; spvAck: boolean; spvAckAt: string | null;
};
/** `kemarin` = "galat" bila laporan kemarin tidak terbaca (laporan hari ini tetap bisa dikirim). */
type Data = { hari: Laporan | null; kemarin: Laporan | null | "galat" };
type Pilih = "hari" | "kemarin";

const angka = (v: unknown) => (typeof v === "number" ? v : Number(v) || 0);

function keLaporan(d: Record<string, unknown>): Laporan | null {
    const row = (Array.isArray(d.rows) ? d.rows[0] : null) as Record<string, unknown> | null;
    if (!row) return null;
    return {
        totalJks: angka(row.totalTokoJks), order: angka(row.totalOrder), aktif: angka(row.totalActive),
        notOrder: angka(row.totalNotOrder), notVisited: angka(row.totalNotVisited), belumHasil: angka(row.totalBelumHasil),
        tindakLanjut: (row.tindakLanjut as string) ?? "",
        submittedAt: (row.submittedAt as string) ?? null,
        spvAck: Boolean(row.spvAck), spvAckAt: (row.spvAckAt as string) ?? null,
    };
}

export default function TabLaporan({ scope }: { scope: Scope }) {
    const judulId = useId();
    const salesCode = scope.salesCode ?? "";
    const beku = useHariBeku();
    const kemarin = kemarinDari(beku.hari);
    const [pilih, setPilih] = useState<Pilih>("hari");
    const tanggal = pilih === "hari" ? beku.hari : kemarin;
    const [dialog, setDialog] = useState(false);
    // Tanggal yang terkirim sesi ini: menutup jeda antara POST berhasil dan muat ulang (tombol tidak boleh aktif lagi).
    const [terkirimSesi, setTerkirimSesi] = useState<Record<string, boolean>>({});
    // Ketikan per tanggal; tetap ada saat berpindah Hari ini/Kemarin atau saat hari berganti.
    const [ketikan, setKetikan] = useState<Record<string, string>>({});
    const tanpaIzin = useIzinFk("submit");
    const [luarMenunggu, setLuarMenunggu] = useState(0);
    const [luarDikunjungi, setLuarDikunjungi] = useState<number | null>(null);

    const loader = useCallback(async (): Promise<Load<Data>> => {
        if (!salesCode) return { status: "siap", data: { hari: null, kemarin: null } };
        const url = (d: string) => `/api/form-kontrol/reports?salesCode=${encodeURIComponent(salesCode)}&date=${d}`;
        const [h, k] = await Promise.all([bacaFk(url(beku.hari), keLaporan), bacaFk(url(kemarin), keLaporan)]);
        if (h.status !== "siap") return { status: "galat", error: h.error };
        return { status: "siap", data: { hari: h.data ?? null, kemarin: k.status === "siap" ? k.data ?? null : "galat" } };
    }, [salesCode, beku.hari, kemarin]);
    const [load, muatUlang] = useLoad(loader);
    const data = load.data;
    const kemarinGalat = data?.kemarin === "galat";
    const lapKemarin = data && data.kemarin !== "galat" ? data.kemarin : null;
    const lap = pilih === "hari" ? data?.hari ?? null : lapKemarin;
    const terkirim = Boolean(lap?.submittedAt) || Boolean(terkirimSesi[tanggal]);

    const teks = ketikan[tanggal] ?? lap?.tindakLanjut ?? "";
    const draf = Object.entries(ketikan).some(([t, v]) => !terkirimSesi[t] && v !== ((t === beku.hari ? data?.hari : lapKemarin)?.tindakLanjut ?? ""));
    useUnsavedGuard(draf);
    const kemarinTertunda = Boolean(lapKemarin && !lapKemarin.submittedAt && !terkirimSesi[kemarin] && lapKemarin.totalJks > 0);

    // Owner 16 Nov 2026: "Salesman tidak boleh input apa pun mundur tanggal" — laporan kemarin hanya dilihat (server 409 TANGGAL_BUKAN_HARI_INI).
    const terkunci = !salesCode ? "Profil salesman belum terdaftar" : tanpaIzin ? tanpaIzin
        : pilih === "kemarin" ? "Laporan kemarin tidak bisa dikirim hari ini"
        : load.status !== "siap" ? (load.status === "galat" ? "Laporan gagal dimuat; muat ulang dulu" : "Menunggu laporan dimuat")
            : !lap ? "Laporan tanggal ini belum terbaca"
                : terkirim ? "Laporan tanggal ini sudah terkirim"
                    : !teks.trim() ? "Isi tindak lanjut dulu" : undefined;

    async function kirim() {
        const tgl = tanggal;
        await kirimFk("/api/form-kontrol/reports", { salesCode, date: tgl, tindakLanjut: teks }, { ulangAman: true });
        setDialog(false);
        setTerkirimSesi((s) => ({ ...s, [tgl]: true }));
        setKetikan((k) => { const n = { ...k }; delete n[tgl]; return n; });
        muatUlang();
    }

    let isi: ReactNode;
    if (!salesCode) {
        isi = <EmptyState title="Akun belum terhubung ke profil salesman"
            message="Laporan kunjungan dikirim oleh salesman. SPV membaca dan menandai laporan di Dashboard SPV. Hubungi admin bila akun ini seharusnya salesman." />;
    } else if (load.status === "galat" && !data) {
        isi = <ErrorState title="Laporan gagal dimuat" message={`${load.error} Angkanya belum ditampilkan supaya tidak dikira nol.`} onRetry={muatUlang} />;
    } else if (!data) {
        isi = <Skeleton rows={4} label="Memuat laporan" />;
    } else if (!lap) {
        isi = <ErrorState title="Laporan gagal dimuat"
            message={pilih === "kemarin" && kemarinGalat ? "Laporan kemarin belum terbaca. Angkanya belum ditampilkan supaya tidak dikira nol." : "Ringkasan laporan belum diterima dari server."}
            onRetry={muatUlang} />;
    } else {
        isi = (
            <div className={load.status === "memuat" ? "fi-busy grid gap-4" : "grid gap-4"} aria-busy={load.status === "memuat" || undefined}>
                {load.status === "galat" && (
                    <MessageStrip tone="neg" title="Gagal memuat ulang.">
                        {load.error} Yang tampil adalah hasil sebelumnya.{" "}
                        <button type="button" className="fi-btn fi-btn--tertiary" onClick={muatUlang}>Coba lagi</button>
                    </MessageStrip>
                )}
                {terkirim && (
                    <MessageStrip tone="pos" title={`Laporan kunjungan terkirim ke SPV${lap.submittedAt ? ` ${waktuWita(lap.submittedAt)} WITA` : ""}.`}>
                        {lap.spvAck ? `Sudah dibaca SPV${lap.spvAckAt ? ` ${waktuWita(lap.spvAckAt)} WITA` : ""}.` : "Menunggu dibaca SPV."}
                    </MessageStrip>
                )}
                <h3 className="fi-title-3">Kunjungan yang dilaporkan ke SPV</h3>
                {/* Dua kolom di ponsel dengan angka sedang: enam kartu satu kolom menumpuk jauh sebelum Tindak lanjut. */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {([["Total toko JKS", lap.totalJks], ["Luar rute dikunjungi", luarDikunjungi ?? KOSONG], ["Order", lap.order], ["Aktif", lap.aktif],
                        ["Tidak order", lap.notOrder], ["Tidak dikunjungi", lap.notVisited], ...(lap.belumHasil > 0 ? [["Belum ada hasil", lap.belumHasil] as const] : [])] as const).map(([l, v]) => (
                        <div key={l} className="fi-kc"><span>{l}</span><b className="fi-tnum" style={{ font: "var(--fs-title-2)" }}>{v}</b></div>
                    ))}
                </div>
                <p className="fi-small fi-muted">{terkirim ? "Angka saat laporan dikirim." : "Angka terisi otomatis dari Rute hari ini dan dihitung ulang saat dikirim."}
                    {" "}Order, Aktif, Tidak order, dan Tidak dikunjungi termasuk kunjungan luar rute. Total toko JKS hanya toko yang dijadwalkan.</p>
                <KonfirmasiLuarRute salesCode={salesCode} tanggal={tanggal} onMenunggu={setLuarMenunggu} onDikunjungi={setLuarDikunjungi} />
                <Section title="Tindak lanjut" subtitle="wajib">
                    <div className="fi-sect-in">
                        <FormField label="Tindak lanjut untuk SPV" required help="Toko yang belum order, rencana kunjungan ulang, hal yang perlu bantuan SPV, dll.">
                            {(a) => <textarea {...a} className="fi-input" rows={5} readOnly={terkirim} value={teks}
                                onChange={(e) => { const tgl = tanggal; const v = e.target.value; setKetikan((k) => ({ ...k, [tgl]: v })); }} />}
                        </FormField>
                        {draf && <p className="fi-draft" role="status">Tindak lanjut belum dikirim.</p>}
                        <div className="fi-btnrow">
                            <Button variant="primary" icon={<Send className="fi-icon" aria-hidden />} disabled={Boolean(terkunci)} disabledReason={terkunci} onClick={() => setDialog(true)}>
                                {terkirim ? "Sudah terkirim" : "Kirim laporan ke SPV…"}
                            </Button>
                            {terkunci && !terkirim && <span className="fi-small fi-why">{terkunci}</span>}
                        </div>
                    </div>
                </Section>
            </div>
        );
    }

    return (
        <section aria-labelledby={judulId} className="grid gap-4">
            <div className="grid gap-1">
                <h2 id={judulId} className="fi-title-2">Laporan kunjungan</h2>
                <p className="fi-small fi-muted flex flex-wrap items-center gap-x-3">
                    <CalendarDays className="fi-icon" aria-hidden /><span>{tanggalPanjang(tanggal)} · WITA</span>
                    {salesCode && <span><span className="fi-mono">{salesCode}</span>{scope.salesName ? ` ${namaSaja(scope.salesName)}` : ""}</span>}
                </p>
            </div>
            {salesCode && (
                <div className="flex flex-wrap gap-2" role="group" aria-label="Tanggal laporan">
                    {([["hari", "Hari ini"], ["kemarin", "Kemarin"]] as const).map(([k, label]) => (
                        <Button key={k} variant={pilih === k ? "primary" : "secondary"} aria-pressed={pilih === k} onClick={() => setPilih(k)}>{label}</Button>
                    ))}
                </div>
            )}
            {beku.berganti && (
                <MessageStrip tone="warn" title="Tanggal sudah berganti.">
                    Laporan dan isian di layar masih untuk {tanggalPanjang(beku.hari)}. Tidak ada yang dibuang.{" "}
                    <button type="button" className="fi-btn fi-btn--tertiary" onClick={() => { setPilih("hari"); beku.pakaiHariBaru(); }}>Muat {tanggalPanjang(beku.hariBaru)}</button>
                </MessageStrip>
            )}
            {pilih === "hari" && kemarinTertunda && (
                <MessageStrip tone="warn" title="Laporan kemarin belum terkirim.">
                    {tanggalPanjang(kemarin)} tidak dilaporkan dan sudah tidak bisa dikirim. Sampaikan langsung ke SPV.{" "}
                    <button type="button" className="fi-btn fi-btn--tertiary" onClick={() => setPilih("kemarin")}>Lihat laporan kemarin</button>
                </MessageStrip>
            )}
            {salesCode && <Pencapaian key={`${salesCode}|${tanggal}`} salesCode={salesCode} tanggal={tanggal} judul={pilih === "hari" ? "Pencapaian hari ini" : "Pencapaian kemarin"} />}
            {isi}
            <VariantNote bl="BL-28">Tanggal laporan (hari ini atau kemarin) mengikuti jam ponsel, WITA.</VariantNote>
            {lap && (
                <ConfirmDialog open={dialog} onClose={() => setDialog(false)} title={`Kirim laporan kunjungan ${pilih === "hari" ? "hari ini" : "kemarin"} ke SPV?`}
                    description="Laporan tanggal ini hanya bisa dikirim sekali. Angkanya dihitung ulang dari status kunjungan terakhir."
                    facts={[
                        ["Tanggal", `${tanggalPanjang(tanggal)} · WITA`],
                        ["Total toko JKS", String(lap.totalJks)],
                        ["Order · aktif", `${lap.order} · ${lap.aktif}`],
                        ["Tidak order", String(lap.notOrder)],
                        ["Tidak dikunjungi", String(lap.notVisited)],
                        ...(lap.belumHasil > 0 ? [["Belum ada hasil", `${lap.belumHasil} (sudah check-in, hasilnya belum diisi)`] as [string, string]] : []),
                        ...(luarMenunggu > 0 ? [["Toko luar rute menunggu keputusan", `${luarMenunggu} (boleh nanti)`] as [string, string]] : []),
                        ["Tindak lanjut", teks.trim().length > 80 ? `${teks.trim().slice(0, 80)}…` : teks.trim()],
                    ]}
                    confirmLabel="Kirim laporan" onConfirm={kirim} />
            )}
        </section>
    );
}
