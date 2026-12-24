/*
 * Tujuan: Serah terima dua pihak (Q185, Q187, Q190): Kasir menerima uang COD, Incaso menerima nota asli dari gudang, dan nota asli yang belum kembali tetap terlihat.
 * Caller: ./Pengiriman. Dependensi: GET ?bagian=uang, POST terima_kasir|terima_incaso /api/pengiriman, components/fiori. Main Functions: Serah (default). Side Effects: HTTP.
 */
"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { Button, ListItem, MessageStrip, ResponsiveTable, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, useLoad } from "@/components/fiori/interactive";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { LABEL_COD, LABEL_NOTA, type MetodeCod } from "@/lib/pengiriman/aturan";
import type { NotaUang } from "@/lib/pengiriman/db";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { bacaKirim, BarisPonsel, rp, tindakKirim } from "./bersama";

export default function Serah({ kasir, incaso, petugas, onKabar }: { kasir: boolean; incaso: boolean; petugas: boolean; onKabar: (t: string) => void }) {
    const [load, ulang] = useLoad(useCallback(() => bacaKirim<{ uang: NotaUang[] }>("?bagian=uang", "Daftar nota dan uang gagal dimuat."), [])), rows = load.data?.uang;
    if (!rows) return <Tunggu load={load} ulang={ulang} label="Nota dan uang" />;
    const untuk = (u: NotaUang["untuk"]) => rows.filter((r) => r.untuk === u), sudah = (teks: string) => { onKabar(teks); ulang(); };
    return (
        <>
            <Tunggu load={load} ulang={ulang} label="Nota dan uang" />
            <Terima judul="Uang COD menunggu Kasir" rows={untuk("kasir")} boleh={kasir} aksi="terima_kasir" tombol="Terima uang" tanpaIzin="Penerimaannya dicatat Kasir." kosong="Tidak ada uang COD yang menunggu" sudah={sudah} />
            <Terima judul="Nota asli menunggu Incaso" rows={untuk("incaso")} boleh={incaso} aksi="terima_incaso" tombol="Terima nota" tanpaIzin="Penerimaannya dicatat Incaso." kosong="Tidak ada nota asli yang menunggu" sudah={sudah} />
            <ResponsiveTable<NotaUang> title="Nota asli belum kembali" count={untuk("pantau").length} rows={untuk("pantau")} rowKey={(r) => String(r.id)} empty={{ title: "Semua nota asli sudah kembali" }}
                columns={[{ key: "toko", header: "Toko", cell: (r) => <>{r.toko}<span className="fi-codes">{r.customerNo}</span></> }, { key: "nota", header: "Nota", cell: (r) => <>{petugas ? <Link href={`/pengiriman/${r.perjalananId}`}>{r.nomor}</Link> : r.nomor}<span className="fi-codes">{tanggalPendek(r.tanggalFaktur)}, {r.driver}</span></> },
                    { key: "status", header: "Keberadaan", cell: (r) => <><StatusBadge tone={r.nota === "hilang" ? "neg" : "warn"}>{LABEL_NOTA[r.nota]}</StatusBadge>{r.notaCatatan && <span className="fi-small" style={{ display: "block" }}>{r.notaCatatan}</span>}</> }, { key: "nilai", header: "Nilai", align: "end", cell: (r) => <span className="fi-tnum">{rp(r.nilai)}</span> }]}
                mobileItem={(r) => <ListItem href={petugas ? `/pengiriman/${r.perjalananId}` : undefined} doc={r.nomor} amount={rp(r.nilai)} title={r.toko} meta={r.notaCatatan ?? r.driver} badge={<StatusBadge tone={r.nota === "hilang" ? "neg" : "warn"}>{LABEL_NOTA[r.nota]}</StatusBadge>} />} />
        </>
    );
}

function Terima({ judul, rows, boleh, aksi, tombol, tanpaIzin, kosong, sudah }: { judul: string; rows: NotaUang[]; boleh: boolean; aksi: "terima_kasir" | "terima_incaso"; tombol: string; tanpaIzin: string; kosong: string; sudah: (t: string) => void }) {
    const [pilih, setPilih] = useState<Set<string>>(new Set()), [buka, setBuka] = useState(false), cod = aksi === "terima_kasir";
    const terpilih = rows.filter((r) => pilih.has(String(r.id))), total = terpilih.reduce((n, r) => n + (cod ? r.codNominal ?? 0 : r.nilai), 0), nilai = (r: NotaUang) => rp(cod ? r.codNominal ?? 0 : r.nilai), cara = (r: NotaUang) => (cod ? LABEL_COD[r.codMetode as MetodeCod] : r.divisi);
    return (
        <>
            {rows.length > 0 && !boleh && <MessageStrip tone="info">{judul}: {rows.length}. {tanpaIzin}</MessageStrip>}
            <ResponsiveTable<NotaUang> title={judul} count={rows.length} rows={rows} rowKey={(r) => String(r.id)} rowLabel={(r) => `${r.nomor} ${r.toko}`} empty={{ title: kosong }} {...(boleh && rows.length ? { selected: pilih, onSelectedChange: setPilih } : {})}
                actions={boleh && rows.length > 0 ? <Button variant="primary" disabled={!terpilih.length} disabledReason="Pilih notanya dulu" onClick={() => setBuka(true)}>{tombol}{terpilih.length ? ` (${terpilih.length})` : ""}</Button> : undefined}
                columns={[{ key: "toko", header: "Toko", cell: (r) => <>{r.toko}<span className="fi-codes">{r.customerNo}</span></> }, { key: "nota", header: "Nota", cell: (r) => <>{r.nomor}<span className="fi-codes">{tanggalPendek(r.tanggalFaktur)}</span></> },
                    { key: "driver", header: "Driver", secondary: true, cell: (r) => r.driver }, { key: "cara", header: cod ? "Cara bayar" : "Divisi", cell: cara }, { key: "nilai", header: cod ? "Uang diterima driver" : "Nilai", align: "end", cell: (r) => <span className="fi-tnum">{nilai(r)}</span> }]}
                mobileItem={(r) => <BarisPonsel doc={r.nomor} amount={nilai(r)} title={r.toko} meta={`${r.driver}, ${cara(r)}`} pilih={boleh ? { label: `Pilih ${r.nomor} ${r.toko}`, set: pilih, kunci: String(r.id), ganti: setPilih } : undefined} />} />
            <ConfirmDialog open={buka} onClose={() => setBuka(false)} title={cod ? "Terima uang COD?" : "Terima nota asli?"} description={cod ? "Hitung uangnya dulu. Penerimaan ini belum membuat pelunasan di Accurate." : "Pastikan lembar notanya ada di tangan Anda."}
                facts={[["Jumlah nota", String(terpilih.length)], [cod ? "Total uang" : "Total nilai", rp(total)]]} confirmLabel={tombol}
                onConfirm={async () => { await tindakKirim(aksi, { nota: terpilih.map((r) => r.id) }); setBuka(false); setPilih(new Set()); sudah(cod ? `Uang ${rp(total)} dari ${terpilih.length} nota sudah diterima.` : `${terpilih.length} nota asli sudah diterima.`); }} />
        </>
    );
}
