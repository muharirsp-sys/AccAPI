/*
 * Tujuan: Barang di order yang untungnya di bawah batas perusahaan (owner Q301). Hanya pemberitahuan: order tetap bisa disimpan. Persennya tampil bila server mengirimnya, yaitu kepada yang boleh melihat laba.
 * Caller: ./PanelPromo (Order Sales, Order Baru), app/(dashboard)/orders/OrderDetail. Dependensi: GET /api/orders/[id]/untung, lib/manajemen/untung-order (tipe), components/fiori. Main Functions: UntungTipis, UntungOrderTersimpan. Side Effects: HTTP.
 */
"use client";

import { useCallback } from "react";
import { MessageStrip, Nama } from "@/components/fiori/core";
import { useLoad, type Load } from "@/components/fiori/interactive";
import type { TandaUntung } from "@/lib/manajemen/untung-order";

const persen = (n: number) => `${(n * 100).toLocaleString("id-ID", { maximumFractionDigits: 1 })}%`.replace("-", "\u2212");
export function UntungTipis({ rows }: { rows: readonly TandaUntung[] | undefined }) {
    if (!rows?.length) return null;
    return (
        <MessageStrip tone="warn" title={`Untung ${rows.length} barang di bawah batas perusahaan.`}>Barang bonus belum ikut dihitung. Order tetap bisa dilanjutkan. Periksa lagi harga dan promonya, atau tanyakan ke SPV.
            <ul className="fi-titik">{rows.map((r) => <li key={`${r.code}|${r.unit}`}><Nama>{r.nama}</Nama> ({r.unit}){r.batas === undefined ? "" : r.untung == null ? `: dijual tanpa nilai, batasnya ${persen(r.batas)}` : `: untung ${persen(r.untung)}, batasnya ${persen(r.batas)}`}</li>)}</ul>
        </MessageStrip>
    );
}
/** Order yang sudah tersimpan. Diam bila tidak ada yang di bawah batas atau belum bisa diperiksa. */
export function UntungOrderTersimpan({ id }: { id: string }) {
    const [load] = useLoad(useCallback(async (): Promise<Load<TandaUntung[]>> => {
        try { const r = await fetch(`/api/orders/${encodeURIComponent(id)}/untung`, { cache: "no-store" }), j = await r.json() as { rows?: TandaUntung[] }; return r.ok ? { status: "siap", data: j.rows ?? [] } : { status: "galat", error: "" }; }
        catch { return { status: "galat", error: "" }; }
    }, [id]));
    return <UntungTipis rows={load.data} />;
}
