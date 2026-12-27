/*
 * Tujuan: Pemeriksaan, bagian Batas pemeriksaan (owner Q613, Q617): batas tiap pemeriksaan otomatis dan yang dimatikan. Tiap perubahan harus beralasan, dan hasilnya langsung dihitung ulang.
 * Caller: ./Pemeriksaan (hanya untuk yang mengatur). Dependensi: GET /api/pemeriksaan?bagian=uji, POST setelan, ./bersama. Main Functions: Atur (default), Form. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { POLOS, useIsian } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu, angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, FooterToolbar, Section } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { UJI, UJI_SAH, batasUji, type KunciUji } from "@/lib/periksa/aturan";
import type { isiUji } from "@/lib/periksa/lihat";
import { tindak, usePeriksa, type Dasar } from "./bersama";

type Isi = Awaited<ReturnType<typeof isiUji>>;
export default function Atur({ jaga, kabar }: Dasar) {
    const [load, ulang] = usePeriksa<Isi>({ bagian: "uji" }), d = load.data;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Batas pemeriksaan" />;
    return <><Tunggu load={load} ulang={ulang} label="Batas pemeriksaan" /><Form key={d.setelan.versi} s={d.setelan} jaga={jaga} onJadi={() => { ulang(); kabar("Batas pemeriksaan tersimpan dan hasilnya sudah dihitung ulang."); }} /></>;
}
function Form({ s, jaga, onJadi }: { s: Isi["setelan"]; jaga: Dasar["jaga"]; onJadi: () => void }) {
    const semula = { batas: Object.fromEntries(Object.entries(s.batas).map(([k, v]) => [k, angka(v)])) as Partial<Record<KunciUji, string>>, mati: s.mati }, [f, setF] = useState(semula), [tanya, setTanya] = useState(false), berubah = JSON.stringify(f) !== JSON.stringify(semula);
    useIsian(jaga, berubah);
    const salah = (k: KunciUji) => { const b = batasUji(k); if (!b) return undefined; const n = angkaIsian(f.batas[k] ?? ""); return n === null || n < 1 || n > b.maks || (!b.uang && !Number.isInteger(n)) ? `Isi 1 sampai ${angka(b.maks)}` : undefined; }, kurang = UJI_SAH.some(salah) ? "Ada batas yang belum benar" : !berubah ? "Belum ada yang diubah" : "";
    return (
        <div className="grid gap-4">
            <Section title="Batas pemeriksaan" subtitle="Yang dimatikan tidak dihitung dan tertulis di laporan"><ul style={POLOS}>{UJI_SAH.map((k) => { const b = batasUji(k), mati = f.mati.includes(k); return (
                <Baris key={k} judul={UJI[k].nama} ket={UJI[k].bagian}>
                    {b && <div style={{ maxWidth: 360 }}><FormField label={b.uang ? `${b.nama} (Rp)` : b.nama} error={salah(k)}>{(a) => <input {...a} className="fi-input" inputMode="numeric" disabled={mati} value={f.batas[k] ?? ""} onChange={(e) => setF({ ...f, batas: { ...f.batas, [k]: e.target.value } })} />}</FormField></div>}
                    <label className="fi-check"><input type="checkbox" checked={!mati} aria-label={`Jalankan ${UJI[k].nama}`} onChange={(e) => setF({ ...f, mati: e.target.checked ? f.mati.filter((x) => x !== k) : [...f.mati, k] })} /> Dijalankan tiap hari</label>
                </Baris>); })}</ul></Section>
            <FooterToolbar message={kurang || undefined}><Button disabled={!berubah} disabledReason={berubah ? undefined : "Belum ada yang diubah"} onClick={() => setF(semula)}>Kembalikan</Button><Button variant="primary" disabled={Boolean(kurang)} disabledReason={kurang || undefined} onClick={() => setTanya(true)}>Simpan batas</Button></FooterToolbar>
            {s.olehNama && <p className="fi-small fi-muted" style={{ margin: 0 }}>Terakhir diubah {s.olehNama}.</p>}
            <ConfirmDialog open={tanya} onClose={() => setTanya(false)} title="Ubah batas pemeriksaan?" description="Hasil pemeriksaan langsung dihitung ulang memakai batas baru." reason={{ label: "Alasan mengubah" }} confirmLabel="Simpan batas" onConfirm={async (alasan) => { await tindak("setelan", { versi: s.versi, batas: Object.fromEntries(UJI_SAH.filter((k) => batasUji(k)).map((k) => [k, angkaIsian(f.batas[k] ?? "")])), mati: f.mati, alasan }); setTanya(false); jaga.isian(false); onJadi(); }} />
        </div>
    );
}
