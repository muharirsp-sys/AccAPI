/*
 * Tujuan: Dialog susun perjalanan atau ganti tanggal, kendaraan, driver, dan kernetnya selama belum berangkat (Q174).
 * Caller: ./Pengiriman, ./[id]/Rincian. Dependensi: GET ?bagian=susun, POST simpan /api/pengiriman, components/fiori. Main Functions: FormJalan. Side Effects: HTTP.
 */
"use client";

import { useCallback, useState } from "react";
import { Button, MessageStrip } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import type { dataSusun } from "@/lib/pengiriman/db";
import { bacaKirim, tindakKirim } from "./bersama";

type Susun = Awaited<ReturnType<typeof dataSusun>>;
type Isi = { id?: number; tanggal: string; kendaraanId: number; driverId: string; kernet: string };
export function FormJalan({ awal, hariIni, onTutup, onJadi, onKendaraan }: { awal?: Isi; hariIni: string; onTutup: () => void; onJadi: (id: number) => void; onKendaraan?: () => void }) {
    const [load, ulang] = useLoad(useCallback(() => bacaKirim<Susun>("?bagian=susun", "Daftar driver dan kendaraan gagal dimuat."), []));
    const [x, setX] = useState<Isi>(awal ?? { tanggal: hariIni, kendaraanId: 0, driverId: "", kernet: "" }), d = load.data, kendaraan = (d?.kendaraan ?? []).filter((k) => k.aktif || k.id === awal?.kendaraanId), dipilih = kendaraan.find((k) => k.id === x.kendaraanId);
    const kurang = !d ? "Menunggu daftar driver" : !x.tanggal ? "Isi tanggal kirim" : !x.kendaraanId ? "Pilih kendaraan" : dipilih?.halangan ? "Kendaraan ini belum boleh dipakai" : !x.driverId ? "Pilih driver" : undefined;
    return (
        <ConfirmDialog open onClose={onTutup} title={awal ? "Ubah perjalanan" : "Susun perjalanan"} description={awal ? undefined : "Sesudah ini Anda memilih faktur yang dimuat."} confirmLabel={awal ? "Simpan" : "Lanjut pilih faktur"} confirmDisabled={kurang}
            onConfirm={async () => { onJadi((await tindakKirim("simpan", { ...x })).id as number); }}>
            <div className="grid gap-3">
                {load.status === "galat" && <MessageStrip tone="neg" title="Daftar belum terbaca.">{load.error} <Button variant="tertiary" onClick={ulang}>Coba lagi</Button></MessageStrip>}
                {d && kendaraan.length === 0 && <MessageStrip tone="warn" title="Belum ada kendaraan.">Daftarkan dulu kendaraannya. {onKendaraan && <Button variant="tertiary" onClick={onKendaraan}>Buka Kendaraan</Button>}</MessageStrip>}
                {d && d.driver.length === 0 && <MessageStrip tone="warn" title="Belum ada akun driver.">Admin memberi izin Pengiriman, Driver ke grup akun driver di Kelola Akses Grup.</MessageStrip>}
                <FormField label="Tanggal kirim" required>{(a) => <input {...a} type="date" className="fi-input" min={hariIni} value={x.tanggal} onChange={(e) => setX({ ...x, tanggal: e.target.value })} />}</FormField>
                <FormField label="Kendaraan" required>{(a) => <select {...a} className="fi-input" value={x.kendaraanId || ""} onChange={(e) => { const k = kendaraan.find((v) => v.id === Number(e.target.value)); setX({ ...x, kendaraanId: k?.id ?? 0, driverId: x.driverId || (d?.driver.some((v) => v.id === k?.driverId) ? k!.driverId! : "") }); }}>
                    <option value="">Pilih kendaraan</option>{kendaraan.map((k) => <option key={k.id} value={k.id}>{k.plat} ({k.jenis}{k.kapasitasKg ? `, ${k.kapasitasKg.toLocaleString("id-ID")} kg` : ""}){k.halangan ? ", belum boleh dipakai" : ""}</option>)}</select>}</FormField>
                {dipilih?.halangan && <MessageStrip tone="warn" title="Belum boleh dipakai.">{dipilih.halangan} Pilih kendaraan lain.</MessageStrip>}
                <FormField label="Driver" required>{(a) => <select {...a} className="fi-input" value={x.driverId} onChange={(e) => setX({ ...x, driverId: e.target.value })}><option value="">Pilih driver</option>{(d?.driver ?? []).map((v) => <option key={v.id} value={v.id}>{v.nama}</option>)}</select>}</FormField>
                <FormField label="Kernet">{(a) => <input {...a} className="fi-input" maxLength={100} value={x.kernet} onChange={(e) => setX({ ...x, kernet: e.target.value })} />}</FormField>
            </div>
        </ConfirmDialog>
    );
}
