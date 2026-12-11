/*
 * Tujuan: Cocok Kasir (owner 11 Des 2026) di layar Incaso: per salesman, tertagih lapangan (hasil tagih Form Kontrol per cara bayar) dibanding
 *   setoran Kasir hari itu (revisi terakhir), selisih dan status. Baca-saja: Kasir tetap mencocokkan setoran dengan pelunasan Accurate di /kasir.
 * Caller: ./TagihanKunjungan.tsx (bagian "Cocok Kasir").
 * Dependensi: GET /api/form-kontrol/tagihan/kasir, components/fiori/{core,interactive}, lib/promo-ui (rupiah), lib/tampil (sebabHttp).
 * Main Functions: CocokKasir (default).
 * Side Effects: HTTP baca saja.
 */
"use client";

import { useCallback } from "react";
import { ListItem, MessageStrip, ResponsiveTable, StatusBadge, type Column } from "@/components/fiori/core";
import { useLoad, type Load } from "@/components/fiori/interactive";
import { rupiah } from "@/lib/promo-ui";
import { sebabHttp } from "@/lib/tampil";

type Uang = { tunai: number; transfer: number; giro: number; total: number };
type Baris = { orang: string; nama: string; kode: string[]; kunjungan: number; tertagih: Uang; setoran: Uang | null; selisih: Uang;
    status: "cocok" | "kurang" | "lebih" | "belum_setor" };

const STATUS: Record<Baris["status"], { tone: "pos" | "neg" | "warn" | "neu"; label: string }> = {
    cocok: { tone: "pos", label: "Cocok" }, kurang: { tone: "neg", label: "Setoran kurang" }, lebih: { tone: "warn", label: "Setoran lebih" },
    belum_setor: { tone: "neu", label: "Belum setor" },
};
const rincian = (u: Uang) => [["Tunai", u.tunai], ["Transfer", u.transfer], ["Giro", u.giro]].filter(([, v]) => Number(v) !== 0)
    .map(([k, v]) => `${k} ${rupiah(Number(v))}`).join(" · ");

export default function CocokKasir({ tanggal }: { tanggal: string }) {
    const loader = useCallback(async (): Promise<Load<Baris[]>> => {
        try {
            const r = await fetch(`/api/form-kontrol/tagihan/kasir?${new URLSearchParams({ tanggal })}`, { credentials: "include", cache: "no-store" });
            const d = await r.json().catch(() => null) as { ok?: boolean; rows?: Baris[]; error?: string } | null;
            if (r.ok && d?.ok && Array.isArray(d.rows)) return { status: "siap", data: d.rows };
            return { status: "galat", error: d?.error ?? `Cocok kasir gagal dimuat. ${sebabHttp(r.status)}` };
        } catch {
            return { status: "galat", error: `Cocok kasir gagal dimuat. ${sebabHttp(0)}` };
        }
    }, [tanggal]);
    const [load, muatUlang] = useLoad(loader);
    const rows = load.data ?? [];
    const jumlah = (f: (b: Baris) => number) => rows.reduce((a, b) => a + f(b), 0);
    const kolom: Column<Baris>[] = [
        { key: "sales", header: "Salesman", cell: (b) => <><b>{b.nama}</b><div className="fi-small fi-subtle fi-mono">{b.kode.join(", ")}</div></> },
        { key: "status", header: "Status", cell: (b) => <StatusBadge tone={STATUS[b.status].tone}>{STATUS[b.status].label}</StatusBadge> },
        { key: "tertagih", header: "Tertagih lapangan", align: "end", cell: (b) => <span className="fi-tnum"><b>{rupiah(b.tertagih.total)}</b>
            <div className="fi-small fi-subtle">{rincian(b.tertagih) || "Tidak ada"}{b.kunjungan ? ` · ${b.kunjungan} kunjungan` : ""}</div></span> },
        { key: "setoran", header: "Setoran Kasir", align: "end", cell: (b) => b.setoran
            ? <span className="fi-tnum"><b>{rupiah(b.setoran.total)}</b><div className="fi-small fi-subtle">{rincian(b.setoran) || "Nol"}</div></span> : "Belum ada" },
        { key: "selisih", header: "Selisih (setor − tagih)", align: "end", cell: (b) => <span className="fi-tnum"
            style={{ color: b.status === "kurang" ? "var(--neg)" : undefined }}><b>{rupiah(b.selisih.total)}</b>
            <div className="fi-small fi-subtle">{rincian(b.selisih)}</div></span> },
    ];
    return (
        <div className="grid gap-3">
            <p className="fi-small">
                Hasil tagih yang dicatat salesman di Form Kontrol dibanding setoran yang dicatat Kasir pada tanggal yang sama. Cocok bila sama, atau setoran
                dibulatkan ke atas ke Rp 100. Kasir tetap mencocokkan setoran dengan pelunasan Accurate di menu Kasir.
            </p>
            {rows.length > 0 && (
                <p className="fi-small fi-tnum" role="status">
                    Tertagih {rupiah(jumlah((b) => b.tertagih.total))} · setoran {rupiah(jumlah((b) => b.setoran?.total ?? 0))} ·
                    {" "}{rows.filter((b) => b.status !== "cocok").length} salesman perlu dicek
                </p>
            )}
            {load.status === "galat" && load.data && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
            <ResponsiveTable<Baris> title="Per salesman" count={rows.length} columns={kolom} rows={rows} rowKey={(b) => b.orang}
                status={load.status === "memuat" && !load.data ? "memuat" : load.status === "galat" && !load.data ? "galat" : "siap"}
                error={load.error} onRetry={muatUlang}
                mobileItem={(b) => <ListItem title={b.nama} doc={b.kode.join(", ")} amount={rupiah(b.selisih.total)}
                    badge={<StatusBadge tone={STATUS[b.status].tone}>{STATUS[b.status].label}</StatusBadge>}
                    meta={<>Tertagih {rupiah(b.tertagih.total)} · setoran {b.setoran ? rupiah(b.setoran.total) : "belum ada"}</>} />}
                empty={{ title: "Belum ada tagihan maupun setoran", message: "Belum ada hasil tagih tertagih atau setoran Kasir pada tanggal ini." }} />
        </div>
    );
}
