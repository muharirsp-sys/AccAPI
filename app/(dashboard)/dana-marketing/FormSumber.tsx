/*
 * Tujuan: Isian satu sumber dana (owner Q241, Q245): surat atau perjanjiannya, masa pakai, batas pemakaian, dan apakah boleh dipindah.
 * Caller: ./Saldo, ./Rincian. Dependensi: POST /api/dana aksi sumber. Main Functions: FormSumber (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian } from "@/app/(dashboard)/gudang/bersama";
import { FormField } from "@/components/fiori/interactive";
import { JENIS_SUMBER, type JenisSumber } from "@/lib/dana/aturan";
import type { BarisSumber, IsiDana } from "@/lib/dana/lihat";
import type { Jaga } from "@/app/(dashboard)/gudang/bersama";
import { PilihKode, tindak } from "./bersama";

const TEKS = { cabang: "Cabang", area: "Area", merek: "Merek", program: "Program" } as const;
export default function FormSumber({ awal, principal, daftar, jaga, onTutup, onJadi }: { awal: BarisSumber | null; principal: string; daftar: IsiDana["principal"]; jaga: Jaga; onTutup: () => void; onJadi: (id: string, nama: string, principal: string) => void }) {
    const semula = { principal: awal?.principal ?? principal, nama: awal?.nama ?? "", jenis: awal?.jenis ?? "anggaran" as JenisSumber, cabang: awal?.cabang ?? "", area: awal?.area ?? "", merek: awal?.merek ?? "", program: awal?.program ?? "", mulai: awal?.mulai ?? "", berakhir: awal?.berakhir ?? "", bolehPindah: awal?.bolehPindah ?? false, ketentuan: awal?.ketentuan ?? "", bukti: awal?.bukti ?? "", aktif: awal?.aktif ?? true };
    const [f, setF] = useState(semula), [id] = useState(() => awal?.id ?? crypto.randomUUID()), ubah = (x: Partial<typeof semula>) => setF({ ...f, ...x });
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={awal ? `Ubah ${awal.nama}` : "Tambah sumber dana"} description="Isi sesuai surat atau perjanjian dari principal." confirmLabel="Simpan"
            confirmDisabled={!f.principal ? "Pilih principalnya" : !f.nama.trim() ? "Isi nama sumber dananya" : !f.bukti.trim() ? "Isi nomor suratnya" : !f.mulai || !f.berakhir ? "Isi masa pakainya" : f.berakhir < f.mulai ? "Tanggal berakhir sebelum tanggal mulai" : f.bolehPindah && !f.ketentuan.trim() ? "Tulis ketentuan pemindahannya" : undefined}
            onConfirm={async () => { await tindak("sumber", { id, ...f, versi: awal?.versi ?? "" }); onJadi(id, f.nama.trim(), f.principal); }}>
            <Isian>
                <PilihKode daftar={daftar.filter((p) => p.aktif || p.code === f.principal)} nilai={f.principal} onUbah={(v) => ubah({ principal: v })} required disabled={awal !== null} />
                <FormField label="Nama sumber dana" required help="Misalnya Anggaran promo triwulan 1.">{(a) => <input {...a} className="fi-input" maxLength={120} value={f.nama} onChange={(e) => ubah({ nama: e.target.value })} />}</FormField>
                <FormField label="Jenis" required>{(a) => <select {...a} className="fi-input" value={f.jenis} onChange={(e) => ubah({ jenis: e.target.value as JenisSumber })}>{(Object.keys(JENIS_SUMBER) as JenisSumber[]).map((j) => <option key={j} value={j}>{JENIS_SUMBER[j]}</option>)}</select>}</FormField>
                <FormField label="Nomor surat atau perjanjian" required>{(a) => <input {...a} className="fi-input" maxLength={200} value={f.bukti} onChange={(e) => ubah({ bukti: e.target.value })} />}</FormField>
                <FormField label="Mulai berlaku" required>{(a) => <input {...a} type="date" className="fi-input" value={f.mulai} onChange={(e) => ubah({ mulai: e.target.value })} />}</FormField>
                <FormField label="Berakhir" required>{(a) => <input {...a} type="date" className="fi-input" min={f.mulai} value={f.berakhir} onChange={(e) => ubah({ berakhir: e.target.value })} />}</FormField>
            </Isian>
            <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }} className="grid gap-2">
                <legend className="fi-label" style={{ padding: 0, marginBottom: 6 }}>Hanya boleh dipakai untuk</legend>
                <p className="fi-help" style={{ margin: 0 }}>Kosongkan bila tidak dibatasi. Pengajuan untuk sumber yang dibatasi dipilih petugas, tidak otomatis.</p>
                <Isian>{(Object.keys(TEKS) as (keyof typeof TEKS)[]).map((k) => <FormField key={k} label={TEKS[k]}>{(a) => <input {...a} className="fi-input" maxLength={80} value={f[k]} onChange={(e) => ubah({ [k]: e.target.value })} />}</FormField>)}</Isian>
            </fieldset>
            <label className="fi-check"><input type="checkbox" checked={f.bolehPindah} onChange={(e) => ubah({ bolehPindah: e.target.checked })} /> Suratnya membolehkan dana ini dipindah ke sumber lain</label>
            <FormField label="Ketentuan pemakaian" required={f.bolehPindah} help="Salin bagian surat yang mengatur pemakaian, pemindahan, dan sisa dana.">{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={500} value={f.ketentuan} onChange={(e) => ubah({ ketentuan: e.target.value })} />}</FormField>
            {awal && <label className="fi-check"><input type="checkbox" checked={!f.aktif} onChange={(e) => ubah({ aktif: !e.target.checked })} /> Tutup sumber dana ini</label>}
        </DialogIsian>
    );
}
