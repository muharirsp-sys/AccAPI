/*
 * Tujuan: Bagian "Kesiapan identitas rute" di tab Kontrol JKS (P0.2, Q1042; owner 21 Des 2026): penugasan JKS satu tanggal yang tokonya belum
 *   cocok dengan pelanggan Accurate di divisinya, atau salesman-nya berkaryawan Accurate nonaktif/tak tertaut. Diperiksa H−1 dan pagi; CSV
 *   untuk keputusan Admin JKS (kolom Keputusan & PIC kosong).
 * Caller: tabs/TabJks.tsx.
 * Dependensi: GET /api/form-kontrol/kesiapan, lib/form-kontrol/constants (keteranganPelanggan, KALIMAT_KARYAWAN), components/fiori.
 * Side Effects: GET kesiapan; unduh CSV di peramban.
 */
"use client";

import { useCallback, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { Button, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge, type Column } from "@/components/fiori/core";
import { FormField, useLoad, type Load } from "@/components/fiori/interactive";
import { KALIMAT_KARYAWAN, bacaStatusPelanggan, keteranganPelanggan, type StatusKaryawan, type StatusPelanggan } from "@/lib/form-kontrol/constants";
import { tanggalPanjang } from "@/lib/rekapan-nota/ui";
import { ambilFk, hariIniWita } from "../shared";

type Masalah = { salesCode: string; principle: string; custCode: string; custName: string; pelanggan: StatusPelanggan | null; karyawan: StatusKaryawan | null };
type Ringkas = { penugasan: number; sales: number; cocok: number; ganda: number; nonaktif: number; divisiLain: number; tidakAda: number;
    karyawanBermasalah: number; terdampak: number; salesTerdampak: number };
type Data = { ringkas: Ringkas; masalah: Masalah[] };

const LABEL_KARYAWAN: Record<Exclude<StatusKaryawan, "aktif">, string> = {
    nonaktif: "Karyawan nonaktif", bukan_salesman: "Bukan salesman", tanpa_karyawan: "Tanpa karyawan", tidak_terhubung: "Belum ditautkan",
};
const ketToko = (m: Masalah) => m.pelanggan ? keteranganPelanggan(m.pelanggan, m.principle) : null;
const ketSales = (m: Masalah) => m.karyawan && m.karyawan !== "aktif" ? { label: LABEL_KARYAWAN[m.karyawan], kalimat: KALIMAT_KARYAWAN[m.karyawan] } : null;

function bacaData(d: Record<string, unknown>): Data {
    const r = (d.ringkas ?? {}) as Record<string, unknown>;
    const n = (k: keyof Ringkas) => typeof r[k] === "number" ? r[k] as number : 0;
    return {
        ringkas: { penugasan: n("penugasan"), sales: n("sales"), cocok: n("cocok"), ganda: n("ganda"), nonaktif: n("nonaktif"), divisiLain: n("divisiLain"),
            tidakAda: n("tidakAda"), karyawanBermasalah: n("karyawanBermasalah"), terdampak: n("terdampak"), salesTerdampak: n("salesTerdampak") },
        masalah: (Array.isArray(d.masalah) ? d.masalah as Record<string, unknown>[] : []).map((m) => ({
            salesCode: String(m.salesCode ?? ""), principle: String(m.principle ?? ""), custCode: String(m.custCode ?? ""), custName: String(m.custName ?? ""),
            pelanggan: bacaStatusPelanggan(m.pelanggan),
            karyawan: m.karyawan === "aktif" || (typeof m.karyawan === "string" && m.karyawan in KALIMAT_KARYAWAN) ? m.karyawan as StatusKaryawan : null,
        })),
    };
}

/** CSV titik koma + BOM (Excel id-ID), sama dengan unduhan Rekap Promo. */
function unduhCsv(tanggal: string, rows: Masalah[]) {
    const judul = ["Tanggal", "Kode Sales", "Principal", "Kode Toko", "Nama Toko", "Masalah toko", "Divisi terdaftar", "Masalah salesman", "Keterangan", "Keputusan", "PIC"];
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const isi = rows.map((m) => [tanggal, m.salesCode, m.principle, m.custCode, m.custName, ketToko(m)?.label ?? "",
        m.pelanggan?.status === "divisi_lain" ? m.pelanggan.divisi.join(", ") : "", ketSales(m)?.label ?? "",
        [ketToko(m)?.kalimat, ketSales(m)?.kalimat].filter(Boolean).join(" "), "", ""].map(esc).join(";"));
    const url = URL.createObjectURL(new Blob(["\uFEFF" + [judul.map(esc).join(";"), ...isi].join("\r\n")], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `kesiapan-identitas-${tanggal}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function KesiapanIdentitas() {
    const [tanggal, setTanggal] = useState(hariIniWita);
    const [load, muatUlang] = useLoad(useCallback(async (): Promise<Load<Data>> =>
        ambilFk(`/api/form-kontrol/kesiapan?${new URLSearchParams({ tanggal })}`, bacaData, "Laporan kesiapan gagal dimuat."), [tanggal]));
    const d = load.data;
    const kolom: Column<Masalah>[] = [
        { key: "toko", header: "Toko", cell: (m) => <>{m.custName}<span className="fi-sub fi-mono">{m.custCode}</span></> },
        { key: "sales", header: "Sales", cell: (m) => <>{m.salesCode}<span className="fi-sub">{m.principle}</span></> },
        { key: "masalah", header: "Masalah", cell: (m) => <span className="flex flex-wrap gap-1">
            {ketToko(m) && <StatusBadge tone="warn">{ketToko(m)!.label}</StatusBadge>}
            {ketSales(m) && <StatusBadge tone="neg">{ketSales(m)!.label}</StatusBadge>}
        </span> },
        { key: "ket", header: "Keterangan", secondary: true, cell: (m) => <span className="fi-small">{[ketToko(m)?.kalimat, ketSales(m)?.kalimat].filter(Boolean).join(" ")}</span> },
    ];
    return (
        <Section title="Kesiapan identitas rute" subtitle={tanggalPanjang(tanggal)}
            actions={<div className="fi-btnrow">
                <Button variant="tertiary" icon={<RefreshCw className="fi-icon" aria-hidden />} onClick={muatUlang}>Muat ulang</Button>
                <Button icon={<Download className="fi-icon" aria-hidden />} disabled={!d || d.masalah.length === 0}
                    disabledReason={!d ? "Laporan belum termuat." : "Tidak ada penugasan bermasalah."} onClick={() => d && unduhCsv(tanggal, d.masalah)}>Unduh CSV</Button>
            </div>}>
            <div className="fi-sect-in">
                <FormField label="Tanggal rute">
                    {(a) => <input {...a} type="date" className="fi-input" style={{ maxWidth: "12rem" }} value={tanggal} onChange={(e) => { if (e.target.value) setTanggal(e.target.value); }} />}
                </FormField>
                {d && <KeyValues align="start" items={[
                    ["Penugasan", `${d.ringkas.penugasan} toko · ${d.ringkas.sales} salesman`],
                    ["Cocok", String(d.ringkas.cocok)],
                    ["Belum di divisi ini", String(d.ringkas.divisiLain)],
                    ["Nonaktif di Accurate", String(d.ringkas.nonaktif)],
                    ["Tidak ada di Accurate", String(d.ringkas.tidakAda)],
                    ["Kode ganda", String(d.ringkas.ganda)],
                    ["Salesman bermasalah", String(d.ringkas.karyawanBermasalah)],
                ]} />}
                {d && d.ringkas.terdampak === 0 && d.ringkas.penugasan > 0 && (
                    <MessageStrip tone="pos" title="Semua toko rute siap.">Setiap toko cocok dengan satu pelanggan aktif di divisinya dan semua salesman berkaryawan Accurate aktif.</MessageStrip>
                )}
                {d && d.ringkas.terdampak > 0 && (
                    <MessageStrip tone="warn" title={`${d.ringkas.terdampak} penugasan (${d.ringkas.salesTerdampak} salesman) belum siap.`}>
                        Limit, nota, riwayat, atau order toko ini tidak tersedia di layar salesman. Unduh CSV, isi kolom Keputusan dan PIC, lalu perbaiki JKS atau
                        pelanggan Accurate sebelum rute berjalan.
                    </MessageStrip>
                )}
            </div>
            <ResponsiveTable title="Penugasan belum siap" count={d?.masalah.length} columns={kolom} rows={d?.masalah ?? []}
                    rowKey={(m) => `${m.salesCode}|${m.principle}|${m.custCode}`} status={load.status} error={load.error} onRetry={muatUlang}
                    empty={{ title: "Tidak ada penugasan bermasalah", message: d?.ringkas.penugasan ? "Semua toko rute tanggal ini siap." : "Tidak ada rute terjadwal pada tanggal ini." }}
                    mobileItem={(m) => <ListItem doc={<span className="fi-mono">{m.custCode}</span>} title={m.custName}
                        meta={`${m.salesCode} · ${m.principle} · ${[ketToko(m)?.kalimat, ketSales(m)?.kalimat].filter(Boolean).join(" ")}`}
                        badge={ketToko(m) ? <StatusBadge tone="warn">{ketToko(m)!.label}</StatusBadge> : ketSales(m) ? <StatusBadge tone="neg">{ketSales(m)!.label}</StatusBadge> : undefined} />} />
        </Section>
    );
}
