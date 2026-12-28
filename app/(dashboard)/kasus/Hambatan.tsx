/*
 * Tujuan: Bagian yang saling menunggu (owner Q763): siapa menunggu siapa, berapa kasus, berapa lama rata-rata dalam jam kerja, dan kasus yang paling lama sebagai buktinya.
 * Caller: ./Kasus (kepala bagian). Dependensi: GET /api/kasus?hambatan=1. Main Functions: Hambatan (default). Side Effects: HTTP baca.
 */
"use client";

import { useCallback } from "react";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { Button, ListItem, ResponsiveTable } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { DIVISI, HARI_HAMBATAN, type Hambatan as Baris } from "@/lib/kasus/aturan";

const ke = (b: Baris) => (b.ke === "luar" ? "Pihak luar" : DIVISI[b.ke]), kini = (b: Baris) => (b.buka ? `${b.buka} masih menunggu` : "Semua sudah terjawab");
export default function Hambatan({ onBuka }: { onBuka: (id: number, selesai: boolean) => void }) {
    const [load, ulang] = useLoad(useCallback(() => baca("/api/kasus?hambatan=1", (j) => (j as unknown as { rows: Baris[] }).rows, "Data hambatan gagal dimuat."), [])), rows = load.data ?? [];
    const lama = (b: Baris) => <Button variant="tertiary" aria-label={`Buka ${b.lama.nomor}`} onClick={() => onBuka(b.lama.id, b.lama.selesai)}>{b.lama.nomor}, {b.lama.teks}</Button>;
    return (
        <div className="grid gap-3">
            <p className="fi-small fi-muted" style={{ margin: 0 }}>Dari permintaan bantuan, penyerahan, dan penantian pihak luar {HARI_HAMBATAN} hari terakhir, ditambah yang masih ditunggu sekarang. Lamanya dihitung dalam jam kerja.</p>
            <ResponsiveTable title="Bagian yang saling menunggu" rows={rows} rowKey={(b) => `${b.dari}:${b.ke}`} status={load.data ? "siap" : load.status} error={load.error} onRetry={ulang}
                columns={[{ key: "dari", header: "Bagian", cell: (b) => <b>{DIVISI[b.dari]}</b> }, { key: "ke", header: "Menunggu", cell: ke }, { key: "kasus", header: "Kasus", align: "end", cell: (b) => b.kasus }, { key: "buka", header: "Sekarang", cell: kini }, { key: "rata", header: "Rata-rata menunggu", align: "end", cell: (b) => b.rataTeks }, { key: "lama", header: "Paling lama", cell: lama }]}
                mobileItem={(b) => <ListItem onClick={() => onBuka(b.lama.id, b.lama.selesai)} doc={`${DIVISI[b.dari]} menunggu ${ke(b)}`} amount={`${b.kasus} kasus`} title={`Rata-rata ${b.rataTeks}`} meta={`${kini(b)}. Paling lama ${b.lama.nomor}, ${b.lama.teks}`} />}
                empty={{ title: "Belum ada yang saling menunggu", message: "Tabel ini terisi begitu ada kasus yang meminta bantuan bagian lain, diserahkan, atau menunggu pihak luar." }} />
        </div>
    );
}
