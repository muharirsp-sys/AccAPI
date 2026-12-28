/*
 * Tujuan: Dialog menghubungkan satu pengajuan CBD (bayar di muka) ke LPB yang datang kemudian (owner 16 Des 2026): satu CBD → satu atau
 *   beberapa LPB, satu LPB hanya untuk satu CBD. LPB terhubung terkunci di Pembayaran dan dilunasi lewat Transfer & posting CBD-nya.
 * Caller: app/(dashboard)/payments/Rekaman.tsx (admin pengelola SPPD), app/(dashboard)/finance/Finance.tsx (Finance).
 * Dependensi: ./bersama (baca, tulis), components/fiori/*, lib/finance-ui (cocokCbd), lib/payments-ui (tanggalTampil), lib/promo-ui (rupiah), lib/tampil (KOSONG).
 * Main Functions: DialogHubungkanCbd.
 * Side Effects: GET /payments/cbd/hubungan; POST /payments/cbd/hubungkan (finance.update ATAU payments.update, CSRF). Tidak menulis ke Accurate.
 */
"use client";

import { useCallback, useState } from "react";
import { Button, MessageStrip, Skeleton } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { cocokCbd } from "@/lib/finance-ui";
import { tanggalTampil } from "@/lib/payments-ui";
import { rupiah } from "@/lib/promo-ui";
import { KOSONG } from "@/lib/tampil";
import { baca, tulis } from "./bersama";

type LpbCbd = { record_id: string; no_lpb: string; principle: string; invoice_no: string; tanggal: string; nilai: number; cbd: string; lunas: boolean };
type Hubungan = {
    cbd: { submission_id: string; draft_id: string; principle: string; tanggal: string; transfer_date: string; dibayar: number; potongan: number; performa: string[]; terkunci: string };
    terhubung: LpbCbd[]; calon: LpbCbd[];
};

/** `onSelesai(pesan, tidakPasti)`: pemanggil menutup dialog dan memuat ulang datanya. Pasang hanya selama terbuka. */
export function DialogHubungkanCbd({ submissionId, principle, alasan, onClose, onSelesai }: {
    submissionId: string; principle: string; alasan?: string; onClose: () => void; onSelesai: (pesan: string, tidakPasti: boolean) => void;
}) {
    const [load, muat] = useLoad(useCallback(() => baca(`/payments/cbd/hubungan?submission_id=${encodeURIComponent(submissionId)}&principle=${encodeURIComponent(principle)}`,
        (d) => (d.cbd && Array.isArray(d.terhubung) && Array.isArray(d.calon) ? (d as unknown as Hubungan) : undefined)), [submissionId, principle]));
    const [pilihan, setPilihan] = useState<ReadonlySet<string> | null>(null);
    const [cari, setCari] = useState("");
    const data = load.status === "siap" ? load.data : null;
    const awal = (data?.terhubung ?? []).map((x) => x.record_id);
    const dipilih = pilihan ?? new Set(awal);
    const semua = [...(data?.terhubung ?? []), ...(data?.calon ?? [])];
    const q = cari.trim().toLowerCase();
    const tampil = q ? semua.filter((x) => dipilih.has(x.record_id) || [x.no_lpb, x.invoice_no, x.cbd].some((v) => v.toLowerCase().includes(q))) : semua;
    const total = semua.filter((x) => dipilih.has(x.record_id)).reduce((t, x) => t + x.nilai, 0);
    const c = data?.cbd;
    const selisih = c ? total - c.dibayar - c.potongan : 0;
    const berubah = dipilih.size !== awal.length || awal.some((id) => !dipilih.has(id));
    const blokir = alasan ?? (load.status === "memuat" ? "Memuat LPB…" : !data ? "LPB belum bisa dimuat." : c!.terkunci ? `${c!.terkunci} LPB-nya tidak bisa diubah.` : !berubah ? "Belum ada perubahan LPB." : undefined);
    const tukar = (id: string) => setPilihan(() => { const n = new Set(dipilih); if (n.has(id)) n.delete(id); else n.add(id); return n; });

    async function simpan() {
        const res = await tulis("/payments/cbd/hubungkan", { submission_id: submissionId, principle, record_ids: [...dipilih], sebelum: awal });
        if (res.ok) { onSelesai(dipilih.size ? `${dipilih.size} LPB terhubung ke CBD ${principle}.` : `Semua LPB dilepas dari CBD ${principle}.`, false); return; }
        if (res.tidakPasti) { onSelesai(res.error, true); return; }
        throw new Error(res.error);
    }

    return (
        <ConfirmDialog open onClose={onClose} tag="CBD" title={`Hubungkan CBD ${principle} ke LPB?`} confirmLabel="Simpan hubungan" confirmDisabled={blokir} onConfirm={simpan}
            description="Pilih LPB yang dibayar lewat CBD ini. LPB terhubung tidak bisa diajukan bayar lagi; pelunasannya lewat Transfer & posting CBD di Finance."
            facts={c ? [
                ["CBD", `${c.draft_id || c.submission_id} · ${c.performa.join(", ") || KOSONG}`],
                ["Tanggal", c.transfer_date ? `ditransfer ${tanggalTampil(c.transfer_date)}` : `tanggal bayar ${tanggalTampil(c.tanggal)}, belum ditandai ditransfer`],
                ["Dibayar", `${rupiah(c.dibayar)}${c.potongan ? ` + potongan ${rupiah(c.potongan)}` : ""}`],
                [`${dipilih.size} LPB dipilih`, <b key="t" className="fi-tnum">{rupiah(total)}</b>],
            ] : undefined}>
            {load.status === "memuat" && <Skeleton rows={4} label="Memuat LPB" />}
            {load.status === "galat" && <MessageStrip tone="neg" title="LPB belum bisa dimuat.">{load.error} <Button variant="tertiary" onClick={muat}>Coba lagi</Button></MessageStrip>}
            {data && semua.length === 0 && <MessageStrip tone="info" title="Belum ada LPB yang bisa dihubungkan.">LPB muncul di sini setelah Faktur Pembeliannya dibuat di Accurate dan masuk ke aplikasi (tiap 30 menit, atau tekan Muat ulang status Accurate di Pembayaran).</MessageStrip>}
            {semua.length > 8 && <FormField label="Cari LPB">{(a) => <input {...a} className="fi-input" type="search" placeholder="No. LPB, invoice, tanda CBD" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField>}
            {semua.length > 0 && (
                <ul aria-label="LPB untuk CBD ini" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 4, maxHeight: 280, overflowY: "auto" }}>
                    {tampil.map((x) => (
                        <li key={x.record_id}>
                            <label className="fi-check" style={{ display: "flex", alignItems: "start", paddingBlock: 4 }}>
                                <input type="checkbox" checked={dipilih.has(x.record_id)} disabled={Boolean(alasan || c?.terkunci)} onChange={() => tukar(x.record_id)} />
                                <span className="grid" style={{ flex: 1, minWidth: 0 }}>
                                    <span className="fi-mono">{x.no_lpb}</span>
                                    <span className="fi-small fi-subtle">{[tanggalTampil(x.tanggal), x.cbd || "tanpa tanda CBD", x.invoice_no && `invoice ${x.invoice_no}`, x.principle.toUpperCase() !== principle.toUpperCase() && x.principle, x.lunas && "lunas di Accurate"].filter(Boolean).join(" · ")}</span>
                                </span>
                                <span className="fi-tnum">{rupiah(x.nilai)}</span>
                            </label>
                        </li>
                    ))}
                </ul>
            )}
            {c && dipilih.size > 0 && (cocokCbd(selisih, dipilih.size)
                ? <MessageStrip tone="pos" title="Nilai LPB cocok dengan CBD-nya." />
                : selisih < 0 ? <MessageStrip tone="warn" title={`LPB masih kurang ${rupiah(-selisih)} dari CBD.`}>Boleh disimpan sekarang; posting ditahan sampai LPB sisanya datang dan dihubungkan.</MessageStrip>
                : <MessageStrip tone="warn" title={`LPB lebih ${rupiah(selisih)} daripada CBD.`}>Boleh disimpan; posting ditahan sampai selisihnya dijelaskan Finance sebagai potongan klaim atau pembelian.</MessageStrip>)}
        </ConfirmDialog>
    );
}
