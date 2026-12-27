/*
 * Tujuan: Formulir dokumen (owner Q734-Q742): mencatat, membetulkan, atau membuat versi baru; memutuskan; mengatur yang mengurusnya; meminjamkan dokumen asli; dan mencatat dokumen yang datang lagi.
 * Caller: ./Daftar, ./Rinci. Dependensi: GET ?bagian=pilihan, POST simpan|langkah|atur|pinjam|terimaLagi /api/dokumen. Main Functions: FormDokumen, FormLangkah, FormAtur, FormPinjam, FormLagi. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian } from "@/app/(dashboard)/gudang/bersama";
import { Uang, angkaUang, beda } from "@/app/(dashboard)/gaji/bersama";
import { Catatan, IsianBerkas, Pilih, Tanggal, Tulis, daftarIsi, uuid } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Tunggu, keIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { BERMASA, ISIAN, JENIS_DOKUMEN, type JenisDokumen, type LangkahDokumen } from "@/lib/dokumen/aturan";
import { tanggalWita } from "@/lib/tampil";
import { tindak, useDokumen, type D, type IsiPilihan } from "./bersama";

const usePilihan = () => useDokumen<IsiPilihan>({ bagian: "pilihan" });
const TERIMA = "application/pdf,image/jpeg,image/png,.docx,.xlsx";
const Centang = ({ label, nilai, onUbah }: { label: string; nilai: boolean; onUbah: (v: boolean) => void }) => <label className="fi-check"><input type="checkbox" checked={nilai} onChange={(e) => onUbah(e.target.checked)} /> {label}</label>;
/** Pengingat sampai ke Halaman Saya, jadi yang belum punya akun diberi tahu. */
function Pic({ p, nilai, onUbah }: { p: IsiPilihan | undefined; nilai: string; onUbah: (id: string) => void }) {
    const k = p?.karyawan.find((x) => x.id === nilai);
    return <Pilih label="Penanggung jawab" wajib={false} kosong="Belum ada" help={k && !k.akun ? "Karyawan ini belum punya akun, jadi pengingatnya hanya terlihat petugas dokumen." : "Pengingat masa berlakunya muncul di Halaman Saya orang ini."} isi={(p?.karyawan ?? []).map((x) => [x.id, x.nama] as const)} nilai={nilai} onUbah={onUbah} />;
}
const SEMUA_VERSI = "Berlaku untuk semua versi dokumen ini, termasuk berkas lamanya.";
/** `ganti` = catat sebagai versi baru dari `d`; tanpa itu `d` dibetulkan. `beda` baru diminta sesudah server menemukan dokumen yang mirip. */
export function FormDokumen({ d, ganti, hariIni, jaga, onTutup, onJadi }: Omit<Bentuk, "onJadi"> & { d?: D; ganti?: boolean; hariIni: string; onJadi: (teks: string, id: string) => void }) {
    const [load, ulang] = usePilihan(), p = load.data, ubah = d && !ganti, [id] = useState(() => (ubah ? d.id : uuid())), [berkas, setBerkas] = useState<File | null>(null), [mirip, setMirip] = useState(false);
    const [semula] = useState({ jenis: d?.jenis ?? "" as JenisDokumen | "", judul: d?.judul ?? "", nomorAsli: ganti ? "" : d?.nomorAsli ?? "", dari: d?.dari ?? "", untuk: d?.untuk ?? "", tanggal: ganti ? hariIni : d?.tanggal ?? hariIni, mulai: ganti ? "" : d?.mulai ?? "", sampai: ganti ? "" : d?.sampai ?? "", tanpaBatas: d?.tanpaBatas ?? false, nilai: d?.nilai == null ? "" : keIsian(d.nilai), ringkas: d?.ringkas ?? {}, pemasokId: d?.pemasokId ?? "", asetId: d?.asetId ?? "", bagian: d?.bagian ?? "", picId: d?.picId ?? "", rahasia: d?.rahasia ?? false, simpanDi: d?.simpanDi ?? "", evaluasi: ganti ? "" : d?.evaluasi ?? "", ket: d?.ket ?? "", beda: "" });
    const [f, setF] = useState(semula), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), nilai = f.nilai.trim() ? angkaUang(f.nilai) : null, bermasa = f.jenis !== "" && BERMASA.includes(f.jenis), keluar = f.jenis === "keluar";
    const kurang = !f.jenis ? "Pilih jenis dokumennya" : !f.judul.trim() ? "Isi judulnya" : !f.tanggal || f.tanggal > hariIni ? "Isi tanggalnya, paling lambat hari ini" : f.mulai && f.sampai && f.sampai < f.mulai ? "Tanggal berakhir harus sesudah tanggal mulai" : f.nilai.trim() && nilai === null ? "Nilai harus angka bulat" : ubah && !beda(f, semula) && !berkas ? "Belum ada yang diubah" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula) || berkas !== null} open onClose={onTutup} title={ganti ? `Versi baru ${d!.nomor}` : d ? `Betulkan ${d.nomor}` : "Catat dokumen"} description={ganti ? `Versi ${d!.versi} tetap berlaku sampai versi baru ini disahkan.` : d ? undefined : "Berlaku sesudah diperiksa. Jangan menulis kata sandi atau kunci layanan di sini."} confirmLabel="Simpan" confirmDisabled={kurang}
            onConfirm={async () => { try { const r = await tindak("simpan", { ...f, id, baru: !ubah, versi: ubah ? d.diubah : "", gantiId: ganti ? d!.id : "", nilai, sampai: f.tanpaBatas ? "" : f.sampai }, berkas); onJadi(ubah ? "Catatannya tersimpan." : `${String(r.nomor)} dicatat dan menunggu diperiksa.`, id); } catch (e) { if (e instanceof Error && /^(Berkasnya|Nomor surat dan pengirimnya) sama/.test(e.message)) setMirip(true); throw e; } }}>
            <Pilih label="Jenis" isi={daftarIsi(JENIS_DOKUMEN)} nilai={f.jenis} onUbah={(x) => ada({ jenis: x as JenisDokumen | "" })} />
            <Tulis label="Judul" maks={160} help="Misalnya Sewa gudang 2027 atau STNK truk." nilai={f.judul} onUbah={(judul) => ada({ judul })} />
            <Isian><Tulis label="Nomor surat" wajib={false} maks={80} nilai={f.nomorAsli} onUbah={(nomorAsli) => ada({ nomorAsli })} /><Tanggal label="Tanggal surat" sampai={hariIni} nilai={f.tanggal} onUbah={(tanggal) => ada({ tanggal })} /></Isian>
            <Isian><Tulis label={keluar ? "Dibuat oleh" : "Dari"} wajib={false} maks={120} nilai={f.dari} onUbah={(dari) => ada({ dari })} /><Tulis label="Untuk" wajib={false} maks={120} nilai={f.untuk} onUbah={(untuk) => ada({ untuk })} /></Isian>
            {bermasa && <><Isian><Tanggal label="Mulai berlaku" wajib={false} nilai={f.mulai} onUbah={(mulai) => ada({ mulai })} />{!f.tanpaBatas && <Tanggal label="Berlaku sampai" wajib={false} help="Wajib ada sebelum disahkan." nilai={f.sampai} onUbah={(sampai) => ada({ sampai })} />}</Isian><Centang label="Tanpa batas waktu" nilai={f.tanpaBatas} onUbah={(tanpaBatas) => ada({ tanpaBatas })} /></>}
            <IsianBerkas label={ganti ? "Berkas versi baru" : ubah && d.berkasId ? "Ganti berkas" : "Berkas"} terima={TERIMA} help="PDF, foto, Word, atau Excel, paling besar 8 MB. Berkas lama tidak pernah dihapus." berkas={berkas} onUbah={setBerkas} />
            {f.jenis && ISIAN[f.jenis].map(([k, label]) => <IsianPanjang key={k} label={label} maks={600} nilai={f.ringkas[k] ?? ""} onUbah={(x) => ada({ ringkas: { ...f.ringkas, [k]: x } })} />)}
            <Tunggu load={load} ulang={ulang} label="Pilihan" />
            <Pic p={p} nilai={f.picId} onUbah={(picId) => ada({ picId })} />
            <details open={Boolean(d)}><summary>Pemasok, aset, nilai, dan tempat simpan</summary><div className="grid gap-4" style={{ paddingTop: 12 }}>
                <Pilih label="Pemasok" wajib={false} kosong="Tidak ada" isi={(p?.pemasok ?? []).map((x) => [x.id, x.nama] as const)} nilai={f.pemasokId} onUbah={(pemasokId) => ada({ pemasokId })} /><Pilih label="Aset atau kendaraan" wajib={false} kosong="Tidak ada" isi={(p?.aset ?? []).map((x) => [x.id, x.nama] as const)} nilai={f.asetId} onUbah={(asetId) => ada({ asetId })} />
                <Isian><Uang label="Nilai" wajib={false} nilai={f.nilai} onUbah={(x) => ada({ nilai: x })} /><Tanggal label="Ditinjau lagi" wajib={false} nilai={f.evaluasi} onUbah={(evaluasi) => ada({ evaluasi })} /></Isian>
                <Isian><Tulis label="Bagian" wajib={false} daftar={p?.bagian} nilai={f.bagian} onUbah={(bagian) => ada({ bagian })} /><Tulis label="Dokumen asli disimpan di" wajib={false} maks={120} daftar={p?.simpan} nilai={f.simpanDi} onUbah={(simpanDi) => ada({ simpanDi })} /></Isian>
                <IsianPanjang label="Catatan" maks={1000} nilai={f.ket} onUbah={(ket) => ada({ ket })} />
            </div></details>
            <Centang label="Rahasia: hanya penanggung jawab, pencatat, dan yang diberi izin dokumen rahasia" nilai={f.rahasia} onUbah={(rahasia) => ada({ rahasia })} />
            {d && d.rahasia !== f.rahasia && d.versi + (ganti ? 1 : 0) > 1 && <Catatan>Versi lamanya, termasuk berkasnya, {f.rahasia ? "ikut menjadi rahasia" : "ikut terbuka"} begitu versi ini disahkan.</Catatan>}
            {mirip && <IsianPanjang label="Bedanya dengan dokumen yang mirip" maks={300} help="Kosongkan bila suratnya memang sama." nilai={f.beda} onUbah={(x) => ada({ beda: x })} />}
        </DialogIsian>
    );
}
const LANGKAH: Record<LangkahDokumen, { tombol: string; jadi: string; ket?: string }> = { sah: { tombol: "Sahkan", jadi: "berlaku" }, tolak: { tombol: "Tolak", jadi: "ditolak" }, batal: { tombol: "Batalkan catatan", jadi: "dibatalkan" }, akhiri: { tombol: "Akhiri", jadi: "diakhiri", ket: "Untuk dokumen yang tidak dipakai lagi. Yang diperpanjang dicatat sebagai versi baru." } };
export function FormLangkah({ d, langkah, sendiri, lama, hariIni, jaga, onTutup, onJadi }: Bentuk & { d: D; langkah: LangkahDokumen; sendiri: boolean; /** Versi yang berhenti berlaku bila ini disahkan. */ lama?: D; hariIni: string }) {
    const [ket, setKet] = useState(""), x = LANGKAH[langkah], lewat = d.sampai !== null && d.sampai < hariIni, perlu = langkah !== "sah" || sendiri || lewat;
    return (
        <DialogIsian jaga={jaga} terisi={ket !== ""} open onClose={onTutup} title={`${x.tombol} ${d.nomor}${d.versi > 1 ? ` versi ${d.versi}` : ""}?`} cancelLabel="Kembali" tone={langkah === "sah" ? "primary" : "negative"} confirmLabel={x.tombol} confirmDisabled={perlu && !ket.trim() ? "Tulis alasannya" : undefined}
            description={langkah === "sah" ? [d.judul, d.sampai ? `berlaku sampai ${tanggalWita(d.sampai)}` : d.tanpaBatas && "tanpa batas waktu", lama && `versi ${lama.versi} berhenti berlaku`, lama && lama.rahasia !== d.rahasia && `semua versinya ${d.rahasia ? "menjadi rahasia" : "terbuka untuk umum"}`].filter(Boolean).join(", ") : x.ket} onConfirm={async () => { await tindak("langkah", { id: d.id, langkah, ket, versi: d.diubah }); onJadi(`${d.nomor} ${x.jadi}.`); }}>
            <IsianPanjang label={langkah !== "sah" ? "Alasan" : lewat ? "Kenapa disahkan walau masa berlakunya sudah lewat" : sendiri ? "Anda yang mencatatnya. Kenapa disahkan sendiri" : "Catatan"} required={perlu} nilai={ket} onUbah={setKet} />
        </DialogIsian>
    );
}
export function FormAtur({ d, jaga, onTutup, onJadi }: Bentuk & { d: D }) {
    const [load, ulang] = usePilihan(), p = load.data, [semula] = useState({ picId: d.picId ?? "", bagian: d.bagian, simpanDi: d.simpanDi, evaluasi: d.evaluasi ?? "", ket: d.ket, rahasia: d.rahasia }), [f, setF] = useState(semula), ada = (x: Partial<typeof f>) => setF({ ...f, ...x });
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title={`Ubah pengurus ${d.nomor}`} description="Isi dokumennya sendiri hanya berubah lewat versi baru." confirmLabel="Simpan" confirmDisabled={beda(f, semula) ? undefined : "Belum ada yang diubah"} onConfirm={async () => { await tindak("atur", { ...f, id: d.id, versi: d.diubah }); onJadi("Perubahannya tersimpan."); }}>
            <Tunggu load={load} ulang={ulang} label="Pilihan" />
            <Pic p={p} nilai={f.picId} onUbah={(picId) => ada({ picId })} />
            <Isian><Tulis label="Bagian" wajib={false} daftar={p?.bagian} nilai={f.bagian} onUbah={(bagian) => ada({ bagian })} /><Tanggal label="Ditinjau lagi" wajib={false} nilai={f.evaluasi} onUbah={(evaluasi) => ada({ evaluasi })} /></Isian>
            {!d.pinjam && <Tulis label="Dokumen asli disimpan di" wajib={false} maks={120} daftar={p?.simpan} nilai={f.simpanDi} onUbah={(simpanDi) => ada({ simpanDi })} />}
            <IsianPanjang label="Catatan" maks={1000} nilai={f.ket} onUbah={(ket) => ada({ ket })} />
            <Centang label="Rahasia: hanya penanggung jawab, pencatat, dan yang diberi izin dokumen rahasia" nilai={f.rahasia} onUbah={(rahasia) => ada({ rahasia })} />
            {d.rahasia !== f.rahasia && <Catatan>{SEMUA_VERSI}</Catatan>}
        </DialogIsian>
    );
}
export function FormPinjam({ d, jaga, onTutup, onJadi }: Bentuk & { d: D }) {
    const kembali = d.pinjam !== null, [load, ulang] = usePilihan(), p = load.data, [karyawanId, setK] = useState(""), [simpanDi, setSimpan] = useState(d.simpanDi), [ket, setKet] = useState("");
    return (
        <DialogIsian jaga={jaga} terisi={karyawanId !== "" || ket !== "" || simpanDi !== d.simpanDi} open onClose={onTutup} title={kembali ? "Dokumen asli sudah kembali?" : "Pinjamkan dokumen asli"} description={kembali ? `Dipinjam ${d.pinjam}. ${d.pinjamKet}` : `Sekarang disimpan di ${d.simpanDi}.`} cancelLabel="Kembali" confirmLabel={kembali ? "Sudah kembali" : "Pinjamkan"} confirmDisabled={kembali ? (simpanDi.trim() ? undefined : "Isi tempat simpannya") : !karyawanId ? "Pilih peminjamnya" : ket.trim() ? undefined : "Tulis untuk apa"}
            onConfirm={async () => { await tindak("pinjam", kembali ? { id: d.id, simpanDi, ket } : { id: d.id, karyawanId, ket }); onJadi(kembali ? "Dokumen asli sudah kembali." : "Peminjamannya tercatat."); }}>
            <Tunggu load={load} ulang={ulang} label="Pilihan" />
            {kembali ? <Tulis label="Disimpan di" maks={120} daftar={p?.simpan} nilai={simpanDi} onUbah={setSimpan} /> : <Pilih label="Dipinjam oleh" isi={(p?.karyawan ?? []).map((x) => [x.id, x.nama] as const)} nilai={karyawanId} onUbah={setK} />}
            <IsianPanjang label={kembali ? "Catatan" : "Untuk apa"} required={!kembali} maks={300} nilai={ket} onUbah={setKet} />
        </DialogIsian>
    );
}
/** Surat yang sama datang lagi lewat email, kurir, atau WhatsApp: riwayatnya bertambah, dokumennya tetap satu. */
export function FormLagi({ d, hariIni, jaga, onTutup, onJadi }: Bentuk & { d: D; hariIni: string }) {
    const [semula] = useState({ lewat: "", dari: d.dari, tanggal: hariIni, ket: "" }), [f, setF] = useState(semula), ada = (x: Partial<typeof f>) => setF({ ...f, ...x });
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title={`${d.nomor} diterima lagi`} description="Dicatat di riwayatnya, tanpa membuat dokumen kedua." confirmLabel="Simpan" confirmDisabled={!f.lewat.trim() ? "Isi lewat apa" : !f.dari.trim() ? "Isi pengirimnya" : !f.tanggal || f.tanggal > hariIni ? "Isi tanggalnya, paling lambat hari ini" : undefined} onConfirm={async () => { await tindak("terimaLagi", { ...f, id: d.id }); onJadi("Penerimaannya tercatat."); }}>
            <Isian><Tulis label="Lewat" maks={60} help="Misalnya email, kurir, atau diantar langsung." nilai={f.lewat} onUbah={(lewat) => ada({ lewat })} /><Tanggal label="Tanggal diterima" sampai={hariIni} nilai={f.tanggal} onUbah={(tanggal) => ada({ tanggal })} /></Isian>
            <Tulis label="Dari" maks={120} nilai={f.dari} onUbah={(dari) => ada({ dari })} /><IsianPanjang label="Catatan" maks={300} nilai={f.ket} onUbah={(ket) => ada({ ket })} />
        </DialogIsian>
    );
}
