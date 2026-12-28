/*
 * Tujuan: Menambahkan SRB yang belum dibawa perjalanan mana pun, untuk pengambilan retur tanpa pengiriman ke toko itu (Q1078). Caller: ./Rincian.
 * Dependensi: GET /api/retur, components/fiori. Main Functions: PilihSrb. Side Effects: HTTP baca; penyimpanan oleh pemanggil.
 */
"use client";

import { useState } from "react";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { sisaAmbil } from "@/lib/retur/aturan";
import type { SrbRinci } from "@/lib/retur/db";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";

const muat = () => baca("/api/retur", (j) => j.srb as SrbRinci[], "Daftar SRB gagal dimuat.");
export function PilihSrb({ tanggal, onTutup, onPilih }: { tanggal: string; onTutup: () => void; onPilih: (s: SrbRinci) => Promise<void> }) {
    const [load, ulang] = useLoad(muat), [id, setId] = useState(0), rows = (load.data ?? []).filter((s) => s.status === "terbit" && s.perjalananId === null && s.berlakuSampai >= tanggal && s.baris.some((b) => sisaAmbil(b) > 0)), s = rows.find((x) => x.id === id);
    return (
        <ConfirmDialog open onClose={onTutup} title="Tambah SRB" description="SRB yang belum dibawa perjalanan lain dan masih berlaku pada tanggal kirim ini." confirmLabel="Tambahkan" confirmDisabled={s ? undefined : rows.length || !load.data ? "Pilih SRB-nya" : "Tidak ada SRB yang bisa ditambahkan"} onConfirm={async () => { if (s) await onPilih(s); }}>
            <Tunggu load={load} ulang={ulang} label="Daftar SRB" />
            {load.data && (rows.length === 0 ? <p style={{ margin: 0 }}>Tidak ada SRB yang menunggu diambil.</p>
                : <FormField label="SRB" required>{(a) => <select {...a} className="fi-input" value={id || ""} onChange={(e) => setId(Number(e.target.value))}><option value="">Pilih SRB</option>{rows.map((x) => <option key={x.id} value={x.id}>{x.toko}, {x.nomor}, sampai {tanggalPendek(x.berlakuSampai)}</option>)}</select>}</FormField>)}
            {s && <ul className="fi-small" style={{ margin: 0, paddingLeft: 18 }}>{s.baris.map((b) => <li key={b.returId}>{b.nama}: {b.jumlahDisetujui} {b.satuan}</li>)}</ul>}
        </ConfirmDialog>
    );
}
