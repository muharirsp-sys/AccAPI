/*
 * Tujuan: Formulir pemasok (owner Q479-Q482, Q491): mendaftarkan dan membetulkan datanya, mengubah keadaannya, mengajukan pemeriksaan ulang, dan mengusulkan rekening beserta buktinya.
 * Caller: ./Daftar, ./Rinci. Dependensi: POST simpan|status|ulang|rekening /api/pemasok. Main Functions: FormPemasok, FormStatus, FormUlang, FormRekening. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian } from "@/app/(dashboard)/gudang/bersama";
import { beda } from "@/app/(dashboard)/gaji/bersama";
import { Catatan, IsianBerkas, Pilih, Tanggal, Tulis, daftarIsi, uuid } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { ARTI_STATUS, BENTUK, KELOMPOK_PEMASOK, STATUS_PEMASOK, syaratPemasok, type Bentuk as BentukUsaha, type KelompokPemasok, type StatusPemasok } from "@/lib/pemasok/aturan";
import { tindak, type IsiRinci } from "./bersama";

type P = IsiRinci["p"];
/** `beda` baru diminta sesudah server memberi tahu ada pemasok yang mirip. */
export function FormPemasok({ p, terkunci, jaga, onTutup, onJadi }: Omit<Bentuk, "onJadi"> & { p?: P; /** Ada di Accurate, jadi namanya mengikuti Accurate. */ terkunci?: boolean; onJadi: (teks: string, id: string) => void }) {
    const [id] = useState(() => p?.id ?? uuid()), [semula] = useState({ nama: p?.nama ?? "", bentuk: p?.bentuk ?? "badan" as BentukUsaha, kelompok: p?.kelompok ?? "" as KelompokPemasok | "", npwp: p?.npwp ?? "", alamat: p?.alamat ?? "", kontak: p?.kontak ?? "", telepon: p?.telepon ?? "", email: p?.email ?? "", ket: p?.ket ?? "", syarat: p?.syarat ?? [] as string[], alasan: "", beda: "" });
    const [f, setF] = useState(semula), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), [mirip, setMirip] = useState(false), daftar = f.kelompok ? syaratPemasok(f.kelompok, f.bentuk) : [];
    const kurang = !f.nama.trim() ? "Isi nama pemasoknya" : !f.kelompok ? "Pilih kelompoknya" : !p && !f.alasan.trim() ? "Tulis untuk apa didaftarkan" : p && !beda(f, semula) ? "Belum ada yang diubah" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title={p ? `Ubah ${p.kode}` : "Daftarkan pemasok"} description={p ? undefined : "Diperiksa orang lain sesudah disimpan. Pemasok untuk barang dagangan didaftarkan di Accurate dan masuk ke sini sendiri."} confirmLabel="Simpan" confirmDisabled={kurang}
            onConfirm={async () => { try { const r = await tindak("simpan", { ...f, id, baru: !p, versi: p?.versi ?? "", syarat: f.syarat.filter((s) => daftar.some((x) => x.nama === s)) }); onJadi(p ? "Data pemasok tersimpan." : `${String(r.kode)} terdaftar dan menunggu diperiksa.`, id); } catch (e) { if (e instanceof Error && e.message.startsWith("Mirip dengan")) setMirip(true); throw e; } }}>
            {terkunci ? <Catatan>{p!.nama}. Namanya mengikuti Accurate.</Catatan> : <Tulis label="Nama pemasok" maks={100} help="Seperti di nota atau fakturnya." nilai={f.nama} onUbah={(nama) => ada({ nama })} />}
            <Isian><Pilih label="Kelompok" isi={daftarIsi(KELOMPOK_PEMASOK)} nilai={f.kelompok} onUbah={(x) => ada({ kelompok: x as KelompokPemasok })} /><Pilih label="Bentuk usaha" kosong="" isi={daftarIsi(BENTUK)} nilai={f.bentuk} onUbah={(x) => ada({ bentuk: x as BentukUsaha })} /></Isian>
            <Isian><Tulis label="Nama yang dihubungi" wajib={false} nilai={f.kontak} onUbah={(kontak) => ada({ kontak })} /><Tulis label="Telepon" wajib={false} maks={40} mode="tel" nilai={f.telepon} onUbah={(telepon) => ada({ telepon })} /></Isian>
            <Isian><Tulis label="Email" wajib={false} maks={100} nilai={f.email} onUbah={(email) => ada({ email })} /><Tulis label={f.bentuk === "badan" ? "NPWP perusahaan" : "NPWP atau NIK pemilik"} wajib={false} maks={40} nilai={f.npwp} onUbah={(npwp) => ada({ npwp })} /></Isian>
            <IsianPanjang label="Alamat" maks={300} nilai={f.alamat} onUbah={(alamat) => ada({ alamat })} />
            {daftar.length > 0 && <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}><legend className="fi-label" style={{ padding: 0 }}>Yang sudah ada</legend>{daftar.map((s) => <label key={s.nama} className="fi-check"><input type="checkbox" checked={f.syarat.includes(s.nama)} onChange={(e) => ada({ syarat: e.target.checked ? [...f.syarat, s.nama] : f.syarat.filter((x) => x !== s.nama) })} /> {s.nama}{s.wajib ? "" : " (bila ada)"}</label>)}</fieldset>}
            <IsianPanjang label="Catatan" nilai={f.ket} onUbah={(ket) => ada({ ket })} />
            {!p && <IsianPanjang label="Untuk apa didaftarkan" required nilai={f.alasan} onUbah={(alasan) => ada({ alasan })} />}
            {mirip && <IsianPanjang label="Bedanya dengan pemasok yang mirip" maks={300} help="Kosongkan bila ternyata sama, lalu pakai yang sudah terdaftar." nilai={f.beda} onUbah={(x) => ada({ beda: x })} />}
        </DialogIsian>
    );
}
export function FormStatus({ p, jaga, onTutup, onJadi }: Bentuk & { p: P }) {
    const [status, setStatus] = useState<StatusPemasok | "">(""), [ket, setKet] = useState("");
    return (
        <DialogIsian jaga={jaga} terisi={status !== "" || ket !== ""} open onClose={onTutup} title={`Ubah keadaan ${p.kode}`} description={`Sekarang ${STATUS_PEMASOK[p.status].toLowerCase()}. Pembelian yang sudah berjalan dan pembayarannya tidak ikut tertahan.`} confirmLabel="Simpan" confirmDisabled={!status ? "Pilih keadaannya" : ket.trim() ? undefined : "Tulis alasannya"} onConfirm={async () => { await tindak("status", { id: p.id, status, ket, versi: p.versi }); onJadi(`Keadaan ${p.kode} tersimpan.`); }}>
            <Pilih label="Keadaan baru" help={status ? ARTI_STATUS[status] : undefined} isi={daftarIsi(STATUS_PEMASOK).filter(([k]) => k !== p.status)} nilai={status} onUbah={(x) => setStatus(x as StatusPemasok | "")} />
            <IsianPanjang label="Alasan" required nilai={ket} onUbah={setKet} />
        </DialogIsian>
    );
}
export function FormUlang({ p, jaga, onTutup, onJadi }: Bentuk & { p: P }) {
    const [id] = useState(uuid), [alasan, setAlasan] = useState("");
    return (
        <DialogIsian jaga={jaga} terisi={alasan !== ""} open onClose={onTutup} title={`Ajukan pemeriksaan ulang ${p.kode}`} description="Diperiksa orang lain. Selama menunggu, pemasok ini belum bisa dipilih untuk pembelian." confirmLabel="Ajukan" confirmDisabled={alasan.trim() ? undefined : "Tulis alasannya"} onConfirm={async () => { await tindak("ulang", { id, pemasokId: p.id, alasan }); onJadi(`${p.kode} menunggu diperiksa ulang.`); }}>
            <Catatan>{p.statusKet}</Catatan>
            <IsianPanjang label="Apa yang sudah dilengkapi atau berubah" required nilai={alasan} onUbah={setAlasan} />
        </DialogIsian>
    );
}
export function FormRekening({ p, rekening, hariIni, jaga, onTutup, onJadi }: Bentuk & { p: P; rekening: IsiRinci["rekening"]; hariIni: string }) {
    const pakai = rekening.filter((r) => !r.selesai), [id] = useState(uuid), [bukti, setBukti] = useState<File | null>(null), [semula] = useState({ gantiId: "", bank: "", nomor: "", atasNama: "", mulai: hariIni, pastikan: "", alasan: "", sama: "" }), [f, setF] = useState(semula), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), [dua, setDua] = useState(false);
    const kurang = !f.bank.trim() ? "Isi nama banknya" : !/^[\d\s.-]{5,40}$/.test(f.nomor.trim()) ? "Isi nomor rekeningnya" : !f.atasNama.trim() ? "Isi nama pemiliknya" : f.mulai < hariIni ? "Mulai dipakai paling cepat hari ini" : !f.pastikan.trim() ? "Tulis cara memastikannya" : !f.alasan.trim() ? "Tulis alasannya" : !bukti ? "Lampirkan buktinya" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula) || bukti !== null} open onClose={onTutup} title={`Usulkan rekening ${p.kode}`} description="Dipakai sesudah disahkan orang lain. Rekening pembayaran di SPPD dan Accurate tidak ikut berubah." confirmLabel="Kirim usulan" confirmDisabled={kurang}
            onConfirm={async () => { try { await tindak("rekening", { ...f, id, pemasokId: p.id }, bukti); onJadi("Usulan rekening menunggu diperiksa."); } catch (e) { if (e instanceof Error && e.message.startsWith("Nomor rekening itu dipakai")) setDua(true); throw e; } }}>
            {pakai.length > 0 && <Pilih label="Untuk apa" kosong="Menambah rekening" wajib={false} isi={pakai.map((r) => [r.id, `Mengganti ${r.bank} ${r.nomor}`] as const)} nilai={f.gantiId} onUbah={(gantiId) => ada({ gantiId })} />}
            <Isian><Tulis label="Bank" maks={60} nilai={f.bank} onUbah={(bank) => ada({ bank })} /><Tulis label="Nomor rekening" mode="numeric" maks={40} nilai={f.nomor} onUbah={(nomor) => ada({ nomor })} /></Isian>
            <Isian><Tulis label="Atas nama" maks={100} nilai={f.atasNama} onUbah={(atasNama) => ada({ atasNama })} /><Tanggal label="Mulai dipakai" dari={hariIni} nilai={f.mulai} onUbah={(mulai) => ada({ mulai })} /></Isian>
            <IsianPanjang label="Sudah dipastikan ke siapa, lewat apa" required maks={300} help="Hubungi lewat nomor lama, bukan nomor yang tertulis di surat perubahannya." nilai={f.pastikan} onUbah={(pastikan) => ada({ pastikan })} />
            <IsianPanjang label="Alasan" required nilai={f.alasan} onUbah={(alasan) => ada({ alasan })} />
            {dua && <IsianPanjang label="Kenapa satu rekening untuk dua pemasok" maks={300} nilai={f.sama} onUbah={(sama) => ada({ sama })} />}
            <IsianBerkas label="Surat atau bukti rekening" wajib berkas={bukti} onUbah={setBukti} />
        </DialogIsian>
    );
}
