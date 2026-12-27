/*
 * Tujuan: Menulis atau memperbarui materi (owner Q414-Q420, Q428, Q429): bahannya, untuk siapa, soalnya, nilai lulus, batas mengerjakan, dan apakah yang sudah lulus harus mengulang. Selalu tersimpan sebagai rancangan yang menunggu pengesahan.
 * Caller: ./Materi, ./RinciMateri. Dependensi: POST materi /api/pelatihan, lib/pelatihan/aturan uraiSoal, lib/rbac (nama izin). Main Functions: FormMateri (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian } from "@/app/(dashboard)/gudang/bersama";
import { Centang } from "@/app/(dashboard)/gaji/bersama";
import { IsianBerkas, Pilih, Tulis, bulat, uuid } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { MAKS_SOAL, uraiSoal, type Soal } from "@/lib/pelatihan/aturan";
import { permissionModuleLabels } from "@/lib/rbac";
import { PERMISSION_MODULES, PERMISSION_REGISTRY } from "@/lib/rbac/registry";
import { izinPendek, tindak, type DaftarMateri, type SatuMateri } from "./bersama";

const soalBaru = (): Soal => ({ id: uuid(), kasus: "", tanya: "", pilihan: ["", ""], benar: -1, sebab: "" });
/** Pilihan kosong dibuang dan nomor jawabannya digeser, supaya kuncinya tetap menunjuk pilihan yang sama. */
const rapi = (s: Soal): Soal => { const benar = s.pilihan[s.benar]?.trim(), pilihan = s.pilihan.map((p) => p.trim()).filter(Boolean); return { ...s, pilihan, benar: benar ? pilihan.indexOf(benar) : -1 }; };
/** Tanpa `lama` = materi baru. `lama` berstatus rancangan = mengubahnya; selain itu = versi berikutnya. */
export default function FormMateri({ d, lama, jaga, onTutup, onJadi }: Bentuk & { d: Pick<DaftarMateri, "jabatan" | "sop" | "rows" | "lama">; lama?: SatuMateri["materi"] }) {
    const draf = lama?.status === "draf", versi = !lama ? 1 : draf ? lama.versi : Math.max(lama.versi, ...[...d.rows, ...d.lama].filter((m) => m.kode === lama.kode).map((m) => m.versi)) + 1, /** Ada versi yang sedang berlaku, jadi perubahannya perlu dijelaskan. */ berganti = Boolean(lama) && d.rows.some((m) => m.kode === lama!.kode && m.status === "terbit"), [id] = useState(() => (draf ? lama.id : uuid()));
    const [semula] = useState(() => ({ kode: lama?.kode ?? "", judul: lama?.judul ?? "", isi: lama?.isi ?? "", tautan: lama?.tautan ?? "", sopKode: lama?.sopKode ?? "", jabatan: lama?.jabatan ?? [], wajib: lama?.wajib ?? true, akses: lama?.akses ?? [], soal: lama?.soal ?? [], lulus: String(lama?.lulus ?? 80), batasHari: String(lama?.batasHari ?? 14), ulangBulan: lama?.ulangBulan ? String(lama.ulangBulan) : "", perubahan: draf ? lama.perubahan : "", ulangi: draf ? lama.ulangi : true, tanpaBerkas: false }));
    const [f, setF] = useState(semula), [berkas, setBerkas] = useState<File | null>(null), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), periksa = uraiSoal(f.soal.map(rapi)), lulus = bulat(f.lulus), batas = bulat(f.batasHari), ulang = f.ulangBulan.trim() ? bulat(f.ulangBulan) : null;
    const punyaBerkas = berkas !== null || (Boolean(lama?.berkas) && !f.tanpaBerkas), sopLama = f.sopKode && !d.sop.some((s) => s.kode === f.sopKode);
    const terpakai = lama ? undefined : d.rows.find((m) => m.kode === f.kode.trim().toUpperCase());
    const kurang = !/^[A-Z0-9-]{2,30}$/.test(f.kode.trim().toUpperCase()) ? "Isi kode materi: huruf, angka, atau tanda hubung" : terpakai ? `Kode ini sudah dipakai ${terpakai.judul}. Buka materi itu untuk mengubahnya` : !f.judul.trim() ? "Isi judul materinya" : f.tautan.trim() && !/^https:\/\/\S+$/.test(f.tautan.trim()) ? "Tautan harus diawali https://" : !f.isi.trim() && !f.tautan.trim() && !f.sopKode && !punyaBerkas ? "Isi bahannya: tulisan, SOP, berkas, atau tautan" : typeof periksa === "string" ? periksa : !lulus || lulus < 1 || lulus > 100 ? "Nilai lulus 1 sampai 100" : !batas || batas < 1 || batas > 365 ? "Batas mengerjakan 1 sampai 365 hari" : f.ulangBulan.trim() && (!ulang || ulang < 1 || ulang > 60) ? "Diulang tiap 1 sampai 60 bulan, atau kosongkan" : berganti && !f.perubahan.trim() ? "Tulis apa yang berubah" : undefined;
    const ganti = (i: number, x: Partial<Soal>) => ada({ soal: f.soal.map((s, n) => (n === i ? { ...s, ...x } : s)) });
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula) || berkas !== null} open onClose={onTutup} title={!lama ? "Tulis materi" : draf ? "Ubah rancangan" : `Versi ${versi}: ${lama.judul}`} description="Berlaku sesudah disahkan. Yang lama tetap tersimpan." confirmLabel="Simpan rancangan" confirmDisabled={kurang}
            onConfirm={async () => { await tindak("materi", { id, dariId: lama && !draf ? lama.id : null, dilihat: draf ? lama.pada : "", ...f, soal: periksa, lulus, batasHari: batas, ulangBulan: ulang }, berkas); onJadi(`Rancangan ${f.judul.trim()} tersimpan dan menunggu pengesahan.`); }}>
            <Isian>{lama ? null : <Tulis label="Kode materi" maks={30} help="Misalnya GDG-01. Tidak bisa diganti sesudah disimpan." nilai={f.kode} onUbah={(kode) => ada({ kode: kode.toUpperCase() })} />}<Tulis label="Judul" maks={120} nilai={f.judul} onUbah={(judul) => ada({ judul })} /></Isian>
            <Pilih label="SOP yang dipelajari" wajib={false} kosong="Tidak dari SOP" help={d.sop.length ? "Isi SOP yang berlaku ikut ditampilkan." : "Belum ada SOP yang berlaku. SOP ditulis di Panduan SuPer AI."} isi={[...d.sop.map((s) => [s.kode, `${s.judul} (${s.kode} versi ${s.versi})`] as const), ...(sopLama ? [[f.sopKode, `${f.sopKode}, sudah tidak berlaku`] as const] : [])]} nilai={f.sopKode} onUbah={(sopKode) => ada({ sopKode })} />
            <IsianPanjang label="Isi materi" baris={6} maks={12_000} nilai={f.isi} onUbah={(isi) => ada({ isi })} />
            <IsianBerkas label={lama?.berkas ? "Ganti berkas materi" : "Berkas materi"} berkas={berkas} onUbah={setBerkas} />
            {lama?.berkas && !berkas && <label className="fi-check"><input type="checkbox" checked={f.tanpaBerkas} onChange={(e) => ada({ tanpaBerkas: e.target.checked })} /> Lepaskan berkas yang lama</label>}
            <Tulis label="Tautan" wajib={false} maks={500} help="Misalnya video. Harus diawali https://" nilai={f.tautan} onUbah={(tautan) => ada({ tautan })} />
            {d.jabatan.length > 0 && <Centang label="Untuk jabatan" help="Kosongkan bila untuk semua karyawan." isi={d.jabatan.map((j) => [j.id, `${j.nama} (${j.bagian})`] as const)} nilai={f.jabatan} onUbah={(jabatan) => ada({ jabatan })} />}
            <label className="fi-check"><input type="checkbox" checked={f.wajib} onChange={(e) => ada({ wajib: e.target.checked })} /> Wajib dikerjakan</label>
            <Isian><Tulis label="Nilai lulus" mode="numeric" maks={3} nilai={f.lulus} onUbah={(x) => ada({ lulus: x })} /><Tulis label="Batas mengerjakan (hari)" mode="numeric" maks={3} help="Dihitung sejak berlaku, atau sejak memegang jabatannya." nilai={f.batasHari} onUbah={(batasHari) => ada({ batasHari })} /><Tulis label="Diulang tiap (bulan)" wajib={false} mode="numeric" maks={2} help="Kosongkan bila cukup sekali." nilai={f.ulangBulan} onUbah={(ulangBulan) => ada({ ulangBulan })} /></Isian>
            <PilihAkses nilai={f.akses} onUbah={(akses) => ada({ akses })} />
            {f.soal.map((s, i) => <SatuSoal key={s.id} s={s} no={i + 1} onUbah={(x) => ganti(i, x)} onHapus={() => ada({ soal: f.soal.filter((_, n) => n !== i) })} />)}
            <span className="fi-btnrow"><Button disabled={f.soal.length >= MAKS_SOAL} disabledReason={`Paling banyak ${MAKS_SOAL} soal`} onClick={() => ada({ soal: [...f.soal, soalBaru()] })}>Tambah soal</Button></span>
            {!f.soal.length && <p className="fi-help" style={{ margin: 0 }}>Tanpa soal, karyawan lulus dengan menyatakan sudah membaca dan memahami.</p>}
            {berganti && <><IsianPanjang label="Yang berubah dari versi sebelumnya" required maks={500} nilai={f.perubahan} onUbah={(perubahan) => ada({ perubahan })} /><label className="fi-check"><input type="checkbox" checked={f.ulangi} onChange={(e) => ada({ ulangi: e.target.checked })} /> Yang sudah lulus harus belajar lagi</label></>}
        </DialogIsian>
    );
}
/** Izin aplikasi yang mensyaratkan materi ini (Q419): Admin melihat siapa yang belum lulus saat membuka grupnya; izinnya sendiri tidak dicabut otomatis. */
function PilihAkses({ nilai, onUbah }: { nilai: readonly string[]; onUbah: (v: string[]) => void }) {
    return (
        <div className="grid gap-2">
            <FormField label="Diperlukan sebelum diberi izin aplikasi" help="Admin diingatkan bila anggota grup itu belum lulus. Izinnya tidak dicabut otomatis.">{(a) => <select {...a} className="fi-input" value="" onChange={(e) => { if (e.target.value) onUbah([...nilai, e.target.value]); }}><option value="">Pilih untuk menambah</option>{PERMISSION_MODULES.map((m) => <optgroup key={m} label={permissionModuleLabels[m]}>{(PERMISSION_REGISTRY[m] as readonly string[]).map((x) => `${m}.${x}`).filter((k) => !nilai.includes(k)).map((k) => <option key={k} value={k}>{izinPendek(k).split(" · ").at(-1)}</option>)}</optgroup>)}</select>}</FormField>
            {nilai.length > 0 && <ul className="fi-chips" aria-label="Izin yang memerlukan materi ini">{nilai.map((k) => <li key={k} className="fi-chip">{izinPendek(k)}<button type="button" aria-label={`Hapus ${izinPendek(k)}`} onClick={() => onUbah(nilai.filter((x) => x !== k))}>Hapus</button></li>)}</ul>}
        </div>
    );
}
function SatuSoal({ s, no, onUbah, onHapus }: { s: Soal; no: number; onUbah: (x: Partial<Soal>) => void; onHapus: () => void }) {
    return (
        <fieldset style={{ border: 0, borderTop: "1px solid var(--line)", padding: "12px 0 0", margin: 0, minWidth: 0, display: "grid", gap: 12 }}>
            <legend className="fi-label" style={{ padding: 0, float: "left", width: "100%" }}>Soal {no}</legend>
            <IsianPanjang label="Cerita kasus" maks={1500} help="Kosongkan bila pertanyaannya langsung." nilai={s.kasus} onUbah={(kasus) => onUbah({ kasus })} />
            <IsianPanjang label="Pertanyaan" required maks={500} nilai={s.tanya} onUbah={(tanya) => onUbah({ tanya })} />
            {s.pilihan.map((p, i) => (
                <div key={i} className="grid gap-1">
                    <Tulis label={`Pilihan ${i + 1}`} wajib={i < 2} maks={300} nilai={p} onUbah={(x) => onUbah({ pilihan: s.pilihan.map((y, n) => (n === i ? x : y)) })} />
                    <span className="fi-btnrow fi-btnrow--teks"><label className="fi-check"><input type="radio" name={`benar-${s.id}`} checked={s.benar === i} onChange={() => onUbah({ benar: i })} /> Jawaban yang benar</label>{s.pilihan.length > 2 && <Button variant="tertiary" aria-label={`Hapus pilihan ${i + 1} soal ${no}`} onClick={() => onUbah({ pilihan: s.pilihan.filter((_, n) => n !== i), benar: s.benar === i ? -1 : s.benar > i ? s.benar - 1 : s.benar })}>Hapus pilihan</Button>}</span>
                </div>))}
            <IsianPanjang label="Penjelasan jawabannya" maks={500} help="Tampil sesudah dijawab." nilai={s.sebab} onUbah={(sebab) => onUbah({ sebab })} />
            <span className="fi-btnrow">{s.pilihan.length < 6 && <Button onClick={() => onUbah({ pilihan: [...s.pilihan, ""] })}>Tambah pilihan</Button>}<Button variant="tertiary" aria-label={`Hapus soal ${no}`} onClick={onHapus}>Hapus soal</Button></span>
        </fieldset>
    );
}
