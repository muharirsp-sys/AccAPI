/*
 * Tujuan: Tab Item Super Form Kontrol (owner 13 Nov 2026; 22 Des 2026 dihitung dari faktur Accurate): ringkasan daftar per principal × channel, isi
 *   daftar per principal, keadaan hitungan bulanan, dan tombol Hitung ulang.
 * Caller: form-kontrol/FormKontrol.tsx (tab "item-super").
 * Dependensi: GET/POST /api/form-kontrol/item-super, lib/form-kontrol/item-super (AMBANG_OMZET, MIN_TRANSAKSI_SALES), ../shared, components/fiori/*.
 * Main Functions: TabItemSuper (default).
 * Side Effects: POST (izin form_kontrol.manage) memulai hitung ulang di server; selama berjalan layar memuat keadaan tiap 5 detik.
 */
"use client";

import { useCallback, useEffect, useState } from "react";
import { Calculator, RefreshCw } from "lucide-react";
import { Button, ListItem, MessageStrip, ResponsiveTable, type Column } from "@/components/fiori/core";
import { FormField, useLoad, type Load } from "@/components/fiori/interactive";
import { AMBANG_OMZET, MIN_TRANSAKSI_SALES } from "@/lib/form-kontrol/item-super";
import { KOSONG, waktuWita } from "@/lib/tampil";
import { ambilFk, tulisFk, useIzinFk } from "../shared";

type Ringkas = { principle: string; channel: string; jumlahChannel: number; jumlahSales: number; periode: string; diunggahPada: string };
type Baris = { channel: string; salesCode: string; peringkat: number; kodeBarang: string; kodeLain: string[]; namaBarang: string;
    kontribusi: number | null; omzetRata: number | null; jumlahToko: number | null };
type Status = { periode: string; periodeDaftar: string | null; faktur: number; tanpaRincian: number; belum: number;
    kerja: { total: number; selesai: number; galat: string | null; berjalan: boolean } | null };

const rupiah = (n: number | null) => (n === null ? KOSONG : `Rp ${new Intl.NumberFormat("id-ID").format(Math.round(n))}`);
const angka = (n: number) => new Intl.NumberFormat("id-ID").format(n);

export default function TabItemSuper() {
    const izin = useIzinFk("manage");
    const [muat, muatUlang] = useLoad(useCallback(() => ambilFk("/api/form-kontrol/item-super",
        (j) => ({ ringkasan: (j.ringkasan ?? []) as Ringkas[], status: (j.status ?? null) as Status | null }), "Ringkasan item super belum berhasil dimuat."), []), { pertahankan: true });
    const ringkas = muat.data?.ringkasan ?? [];
    const st = muat.data?.status ?? null;
    const daftarPrincipal = [...new Set(ringkas.map((r) => r.principle))];
    const [pilih, setPilih] = useState("");
    const principal = pilih || daftarPrincipal[0] || "";
    const versi = ringkas[0]?.diunggahPada ?? "";   // daftar baru dari hitungan = isi dimuat ulang
    const [isi, muatIsi] = useLoad(useCallback(async (): Promise<Load<Baris[]>> => (principal
        ? ambilFk(`/api/form-kontrol/item-super?${new URLSearchParams({ principle: principal, versi })}`, (j) => (j.rows ?? []) as Baris[], "Daftar item super belum berhasil dimuat.")
        : { status: "siap", data: [] }), [principal, versi]), { pertahankan: true });
    const [memulai, setMemulai] = useState(false);
    const [galat, setGalat] = useState("");
    const berjalan = st?.kerja?.berjalan === true;
    useEffect(() => {
        if (!berjalan) return;
        const t = setTimeout(muatUlang, 5_000);
        return () => clearTimeout(t);
    }, [berjalan, muatUlang]);

    async function hitung() {
        setMemulai(true); setGalat("");
        try { await tulisFk("/api/form-kontrol/item-super", { body: {}, gagal: "Hitungan belum bisa dimulai." }); muatUlang(); }
        catch (e) { setGalat(e instanceof Error ? e.message : "Hitungan belum bisa dimulai."); }
        finally { setMemulai(false); }
    }

    const kolomRingkas: Column<Ringkas>[] = [
        { key: "p", header: "Principal", cell: (r) => r.principle },
        { key: "c", header: "Channel", cell: (r) => r.channel },
        { key: "j", header: "Item super", align: "end", cell: (r) => <span className="fi-tnum">{r.jumlahChannel}</span> },
        { key: "s", header: "Daftar per salesman", align: "end", secondary: true, cell: (r) => <span className="fi-tnum">{r.jumlahSales || KOSONG}</span> },
        { key: "per", header: "Periode", secondary: true, cell: (r) => r.periode },
        { key: "u", header: "Dihitung", secondary: true, cell: (r) => waktuWita(r.diunggahPada) },
    ];
    const kolomIsi: Column<Baris>[] = [
        { key: "c", header: "Channel", cell: (r) => <>{r.channel}{r.salesCode && <span className="fi-codes">sales {r.salesCode}</span>}</> },
        { key: "r", header: "#", align: "end", cell: (r) => <span className="fi-tnum">{r.peringkat}</span> },
        { key: "k", header: "Kode", cell: (r) => <><span className="fi-mono">{r.kodeBarang}</span>{r.kodeLain.length > 0 && <span className="fi-codes">varian: {r.kodeLain.join(", ")}</span>}</> },
        { key: "n", header: "Nama barang", cell: (r) => r.namaBarang },
        { key: "o", header: "Omzet rata-rata/bln", align: "end", secondary: true, cell: (r) => <span className="fi-tnum">{rupiah(r.omzetRata)}</span> },
        { key: "kt", header: "Kontribusi", align: "end", secondary: true, cell: (r) => <span className="fi-tnum">{r.kontribusi === null ? KOSONG : `${(r.kontribusi * 100).toFixed(1)}%`}</span> },
        { key: "t", header: "Toko beli", align: "end", secondary: true, cell: (r) => <span className="fi-tnum">{r.jumlahToko ?? KOSONG}</span> },
    ];

    return (
        <>
            <div className="fi-page-bar">
                <h2 className="fi-title-2">Item Super</h2>
                <span className="fi-spacer" />
                <Button variant="tertiary" icon={<RefreshCw className="fi-icon" aria-hidden />} onClick={() => { muatUlang(); muatIsi(); }}>Muat ulang</Button>
                <Button variant="primary" icon={<Calculator className="fi-icon" aria-hidden />} busy={memulai || berjalan} disabled={Boolean(izin) || berjalan}
                    disabledReason={izin ?? (berjalan ? "Hitungan sedang berjalan" : undefined)} onClick={() => void hitung()}>Hitung ulang</Button>
            </div>
            <p className="fi-small fi-muted">
                Item super adalah barang yang bersama-sama membentuk {AMBANG_OMZET * 100}% omzet 6 bulan penuh terakhir, dihitung per principal, lalu per channel
                (GT, MT, Office), lalu per salesman. Office berisi akun salesman kantor dan toko NKA. Salesman dengan kurang dari {MIN_TRANSAKSI_SALES} transaksi
                memakai daftar channel. Sumbernya faktur Accurate sebelum dikurangi retur; daftar berganti otomatis tiap awal bulan.
            </p>
            {st && (
                <p className="fi-small fi-tnum">
                    Periode {st.periode}: {angka(st.faktur)} faktur terhitung{st.tanpaRincian > 0 ? `, ${angka(st.tanpaRincian)} di antaranya tanpa rincian barang` : ""}.
                    {st.belum > 0 && ` ${st.belum} tanggal belum dihitung atau berubah.`}
                </p>
            )}
            {berjalan && st?.kerja && (
                <MessageStrip tone="info" title="Hitungan sedang berjalan.">
                    {st.kerja.total > 0 ? `${st.kerja.selesai} dari ${st.kerja.total} tanggal selesai.` : "Memeriksa faktur."} Boleh ditinggal; daftar lama tetap dipakai sampai selesai.
                </MessageStrip>
            )}
            {!berjalan && st?.kerja?.galat && <MessageStrip tone="neg" title="Hitungan terakhir gagal.">{st.kerja.galat}</MessageStrip>}
            {!berjalan && st && st.periodeDaftar !== null && st.periodeDaftar !== st.periode && (
                <MessageStrip tone="warn" title={`Daftar masih untuk ${st.periodeDaftar}.`}>Daftar {st.periode} dihitung otomatis malam ini, atau tekan Hitung ulang.</MessageStrip>
            )}
            {galat && <MessageStrip tone="neg" title="Belum dimulai.">{galat}</MessageStrip>}
            <ResponsiveTable title="Daftar per principal dan channel" count={ringkas.length} columns={kolomRingkas} rows={ringkas}
                rowKey={(r) => `${r.principle}|${r.channel}`} status={muat.status} error={muat.error} onRetry={muatUlang}
                mobileItem={(r) => <ListItem doc={r.channel} title={r.principle} amount={<span className="fi-tnum">{r.jumlahChannel} item</span>}
                    meta={`${r.periode}${r.jumlahSales ? ` · ${r.jumlahSales} daftar per salesman` : ""} · dihitung ${waktuWita(r.diunggahPada)}`} />}
                empty={{ title: "Belum ada item super", message: "Tekan Hitung ulang, atau tunggu hitungan otomatis malam ini." }} />
            {daftarPrincipal.length > 0 && (
                <>
                    <FormField label="Lihat isi principal">{(a) => (
                        <select {...a} className="fi-input" value={principal} onChange={(e) => setPilih(e.target.value)}>
                            {daftarPrincipal.map((p) => <option key={p} value={p}>{p}</option>)}
                        </select>
                    )}</FormField>
                    <ResponsiveTable title={`Item super ${principal}`} count={isi.data?.length ?? 0} columns={kolomIsi} rows={isi.data ?? []}
                        rowKey={(r) => `${r.channel}|${r.salesCode}|${r.kodeBarang}`} status={isi.status} error={isi.error} onRetry={muatIsi}
                        mobileItem={(r) => <ListItem doc={<span className="fi-mono">{r.kodeBarang}</span>} title={r.namaBarang} amount={<span className="fi-tnum">#{r.peringkat}</span>}
                            meta={`${r.channel}${r.salesCode ? ` · sales ${r.salesCode}` : ""} · ${rupiah(r.omzetRata)}/bln${r.kodeLain.length ? ` · varian ${r.kodeLain.join(", ")}` : ""}`} />}
                        empty={{ title: "Tidak ada item", message: "Principal ini belum punya daftar." }} />
                </>
            )}
        </>
    );
}
