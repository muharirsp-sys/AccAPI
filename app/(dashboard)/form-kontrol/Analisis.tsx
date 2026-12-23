/*
 * Tujuan: Potongan layar analisis Sales yang dipakai beberapa tab (P1.4): perkiraan akhir bulan, penyebab omzet berubah, simulasi strategi, dan bahan briefing SPV.
 * Caller: ./tabs/TabAnalisis.tsx, ./tabs/TabKinerja.tsx, ./tabs/TabBriefing.tsx. Dependensi: GET /api/form-kontrol/{analisis,kinerja,tindakan}, lib/analisis-sales, components/fiori, ./lapangan.
 * Main Functions: barisPerkiraan, UraianOmzet, SimulasiStrategi, BahanBriefing. Side Effects: HTTP baca saja.
 */
"use client";

import { useCallback, useState } from "react";
import { ErrorState, KeyValues, Section, Skeleton } from "@/components/fiori/core";
import { FormField, useLoad, type Load } from "@/components/fiori/interactive";
import { kalimatPerubahan, LABEL_SEBAB, simulasi, UNGKIT_MAKS, UNGKIT_MIN, type PerubahanOmzet, type Proyeksi, type Ungkit } from "@/lib/analisis-sales";
import type { BarisKinerja } from "@/lib/kpi-sales-db";
import type { BarisTindakan } from "@/lib/tindakan-sales-db";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { rupiahBulat as rupiah } from "@/lib/promo-ui";
import { ambilJson, sebabGagal } from "./lapangan";

const beda = (n: number) => `${n > 0 ? "+" : n < 0 ? "-" : ""}${rupiah(Math.abs(n))}`;
const persen = (n: number) => `${n.toLocaleString("id-ID")}%`;

/** Perkiraan akhir bulan sebagai baris KeyValues; selalu bersama kisarannya. */
export function barisPerkiraan(p: Proyeksi | null): [string, string][] {
    if (!p) return [];
    return [
        ["Perkiraan akhir bulan", p.nilai === null ? "Belum cukup hari kerja untuk diperkirakan" : `${rupiah(p.nilai)}${p.persenTarget === null ? "" : ` (${persen(p.persenTarget)} dari target)`}`],
        ...(p.nilai !== null && p.sisaHari > 0 ? [["Kisaran perkiraan", `${rupiah(p.rendah!)} sampai ${rupiah(p.tinggi!)}`] as [string, string]] : []),
        ...(p.perluPerHari !== null ? [["Perlu per hari kerja tersisa", p.perluPerHari === 0 ? "Target sudah tercapai" : `${rupiah(Math.ceil(p.perluPerHari))} selama ${p.sisaHari} hari, rata-rata sekarang ${rupiah(Math.round(p.perHari))}`] as [string, string]] : []),
    ];
}

/** `cari` = salesCode=… atau jenis=…&kunci=…; kosong = semua Sales dalam cakupan akun. */
export function UraianOmzet({ cari, nama }: { cari: string; nama: string }) {
    const [load, ulang] = useLoad(useCallback(async (): Promise<Load<PerubahanOmzet | null>> => {
        const r = await ambilJson(`/api/form-kontrol/analisis?lihat=omzet&${cari}`);
        return r.status === 200 && r.data?.ok === true ? { status: "siap", data: (r.data.omzet ?? null) as PerubahanOmzet | null } : { status: "galat", error: sebabGagal(r.status) };
    }, [cari]));
    if (load.data === undefined) return load.status === "galat" ? <ErrorState title="Penyebab omzet gagal dimuat" message={load.error} onRetry={ulang} /> : <Skeleton rows={3} label={`Memuat penyebab omzet ${nama}`} />;
    const d = load.data;
    if (!d) return <p className="fi-small fi-muted" style={{ margin: 0 }}>Belum ada faktur bulan ini untuk dibandingkan.</p>;
    const isi = (x: { kode: string; nama: string; kini: number; lalu: number }[]) => x.map((t) => <li key={t.kode}>{t.nama}: {beda(t.kini - t.lalu)} ({rupiah(t.lalu)} menjadi {rupiah(t.kini)})</li>);
    const turun = d.toko.filter((t) => t.kini < t.lalu), naik = d.toko.filter((t) => t.kini > t.lalu).reverse(), barang = d.barang.filter((b) => (d.kini < d.lalu ? b.kini < b.lalu : b.kini > b.lalu)).sort((a, z) => Math.abs(z.kini - z.lalu) - Math.abs(a.kini - a.lalu));
    const harga = d.barang.filter((b) => Math.abs(b.persenHarga ?? 0) >= 5);
    return (
        <div className="grid gap-3">
            <p style={{ margin: 0 }}>{kalimatPerubahan(d)}</p>
            <p className="fi-small fi-muted" style={{ margin: 0 }}>Dibandingkan sampai hari kerja yang sama bulan lalu{d.pembanding ? ` (${tanggalPendek(d.pembanding)})` : ", menurut kalender tiap principal"}. Omzet sebelum PPN.</p>
            {d.sebab.length > 0 && <KeyValues items={d.sebab.map((s): [string, string] => [LABEL_SEBAB[s.jenis], beda(s.nilai)])} />}
            <details><summary className="fi-small">Toko dan barang yang paling berpengaruh</summary>
                <div className="grid gap-3" style={{ paddingTop: 8 }}>
                    {turun.length > 0 && <div><b className="fi-small">Toko yang turun</b><ul style={{ margin: 0, paddingLeft: 18 }}>{isi(turun)}</ul></div>}
                    {naik.length > 0 && <div><b className="fi-small">Toko yang naik</b><ul style={{ margin: 0, paddingLeft: 18 }}>{isi(naik)}</ul></div>}
                    {barang.length > 0 && <div><b className="fi-small">Barang yang {d.kini < d.lalu ? "turun" : "naik"}</b><ul style={{ margin: 0, paddingLeft: 18 }}>{isi(barang)}</ul></div>}
                    {harga.length > 0 && <div><b className="fi-small">Harga bersih berubah 5% atau lebih</b><ul style={{ margin: 0, paddingLeft: 18 }}>{harga.map((b) => <li key={b.kode}>{b.nama}: {b.persenHarga! > 0 ? "naik" : "turun"} {persen(Math.abs(b.persenHarga!))}, pengaruhnya {beda(b.harga)}</li>)}</ul></div>}
                </div></details>
        </div>
    );
}

const UNGKIT: { k: keyof Ungkit; label: string; bantu: string }[] = [
    { k: "ao", label: "Toko aktif (%)", bantu: "Lebih banyak toko yang membeli" }, { k: "beli", label: "Transaksi per toko (%)", bantu: "Toko membeli lebih sering" }, { k: "nilai", label: "Nilai per transaksi (%)", bantu: "Lebih banyak barang per faktur" },
];
export function SimulasiStrategi({ proyeksi: p, nyata, target, ao, jksBelum }: { proyeksi: Proyeksi | null; nyata: number; target: number | null; ao: number; jksBelum: number }) {
    const [isi, setIsi] = useState<Record<keyof Ungkit, string>>({ ao: "10", beli: "0", nilai: "0" });
    if (!p || p.nilai === null) return <p className="fi-small fi-muted" style={{ margin: 0 }}>Simulasi terbuka setelah cukup hari kerja berjalan untuk memperkirakan akhir bulan.</p>;
    const angka = (k: keyof Ungkit) => { const n = Number(isi[k]); return isi[k].trim() !== "" && Number.isFinite(n) && n >= UNGKIT_MIN && n <= UNGKIT_MAKS ? n : null; };
    const u = { ao: angka("ao"), beli: angka("beli"), nilai: angka("nilai") }, sah = u.ao !== null && u.beli !== null && u.nilai !== null;
    const s = sah ? simulasi({ nyata, akhir: p.nilai }, u as Ungkit) : null, dariTarget = (n: number) => (target ? ` (${persen(Math.round((n / target) * 1000) / 10)} dari target)` : ""), tokoTambah = Math.round((ao * (u.ao ?? 0)) / 100);
    return (
        <div className="grid gap-3">
            <div className="fi-formgrid">{UNGKIT.map(({ k, label, bantu }) => <FormField key={k} label={label} help={bantu} error={angka(k) === null ? `Isi angka ${UNGKIT_MIN} sampai ${UNGKIT_MAKS}` : undefined}>{(a) =>
                <input {...a} className="fi-input" type="number" inputMode="numeric" min={UNGKIT_MIN} max={UNGKIT_MAKS} step={1} value={isi[k]} onChange={(e) => setIsi((v) => ({ ...v, [k]: e.target.value }))} />}</FormField>)}</div>
            {s && <div aria-live="polite"><KeyValues items={[
                ["Tanpa perubahan", `${rupiah(p.nilai)}${dariTarget(p.nilai)}`],
                ...(p.sisaHari > 0 ? [[`Mulai sekarang, ${p.sisaHari} hari kerja tersisa`, `${rupiah(s.bulanIni)}${dariTarget(s.bulanIni)}`] as [string, string]] : []),
                ["Bila berlaku sebulan penuh", `${rupiah(s.sebulan)}${dariTarget(s.sebulan)}`],
                ...(tokoTambah > 0 ? [["Toko yang perlu ditambah", `${tokoTambah.toLocaleString("id-ID")} toko, dari ${jksBelum.toLocaleString("id-ID")} toko JKS yang belum membeli`] as [string, string]] : []),
            ]} /></div>}
            <p className="fi-small fi-muted" style={{ margin: 0 }}>Hitungan sederhana dari kinerja sekarang, bukan janji hasil. Stok dan batas kredit toko tidak ikut dihitung.</p>
        </div>
    );
}

/** Bahan briefing SPV (Q68): Sales yang paling tertinggal dan tugas yang jatuh tempo. SPV tetap yang memutuskan isi briefingnya. */
export function BahanBriefing() {
    const [load, ulang] = useLoad(useCallback(async (): Promise<Load<{ baris: BarisKinerja[]; tugas: BarisTindakan[]; hariIni: string }>> => {
        const [k, t] = await Promise.all([ambilJson("/api/form-kontrol/kinerja"), ambilJson("/api/form-kontrol/tindakan")]);
        if (k.status !== 200 || !Array.isArray(k.data?.baris) || t.status !== 200 || !Array.isArray(t.data?.rows)) return { status: "galat", error: sebabGagal(k.status !== 200 ? k.status : t.status) };
        return { status: "siap", data: { baris: k.data.baris as BarisKinerja[], tugas: t.data.rows as BarisTindakan[], hariIni: String(t.data.hariIni) } };
    }, []));
    const d = load.data, tertinggal = (d?.baris ?? []).filter((b) => b.laju.value !== null && b.laju.value < 100).sort((a, z) => a.laju.value! - z.laju.value!).slice(0, 3);
    const jatuh = (d?.tugas ?? []).filter((t) => (t.status === "terbuka" && t.tenggat <= d!.hariIni) || (t.status === "dikerjakan" && t.tinjauMulai <= d!.hariIni));
    return (
        <Section id="bahan-briefing" title="Bahan briefing hari ini" subtitle="Dari Kinerja Sales dan tugas tim. Tidak ikut tersimpan ke briefing.">
            <div className="fi-sect-in">
                {!d ? (load.status === "galat" ? <ErrorState title="Bahan briefing gagal dimuat" message={load.error} onRetry={ulang} /> : <Skeleton rows={3} label="Memuat bahan briefing" />) : <>
                    <div><b>Sales yang paling tertinggal dari laju</b>
                        {tertinggal.length === 0 ? <p className="fi-small fi-muted" style={{ margin: 0 }}>Tidak ada Sales bertarget di bawah laju bulan ini.</p>
                            : <ul style={{ margin: 0, paddingLeft: 18 }}>{tertinggal.map((b) => <li key={b.salesCode}>{b.salesName}: {persen(b.laju.value!)} laju, {rupiah(b.nyata.value)}</li>)}</ul>}</div>
                    <div><b>Tugas dan pendampingan yang perlu dibahas</b>
                        {jatuh.length === 0 ? <p className="fi-small fi-muted" style={{ margin: 0 }}>Tidak ada yang jatuh tempo atau menunggu tinjauan.</p>
                            : <ul style={{ margin: 0, paddingLeft: 18 }}>{jatuh.slice(0, 8).map((t) => <li key={t.id}>{t.salesName}: {t.judul}, {t.status === "terbuka" ? `tenggat ${tanggalPendek(t.tenggat)}` : "hasil menunggu tinjauan"}</li>)}</ul>}</div>
                </>}
            </div>
        </Section>
    );
}
