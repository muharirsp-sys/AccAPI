/*
 * Tujuan: Isian tiap tindakan pada usulan perbaikan (owner Q854-Q862): menerima beserta ukuran keberhasilannya, menolak, menggabung, mengubah penanggung jawab, menerapkan, menilai hasil, mengerjakan lagi, panduan, dan menarik.
 * Caller: ./Rinci. Dependensi: POST /api/perbaikan, lib/perbaikan/aturan. Main Functions: Langkahnya, TOMBOL. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian } from "@/app/(dashboard)/gudang/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Catatan, Pilih, PilihOrang, Tanggal, Tulis } from "@/app/(dashboard)/karyawan/bersama";
import { angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { geser } from "@/lib/hr/aturan";
import { BATAS_PERBAIKAN as B, HASIL_PERBAIKAN, UKURAN, WIDGET, WIDGET_SAH, hasilPerbaikan, kurangNilai, masaSesudah, type Ukur } from "@/lib/perbaikan/aturan";
import { hariIniWita } from "@/lib/tampil";
import { tindak } from "./bersama";
import { Ukuran, type DataRinci } from "./Rinci";

export const TOMBOL = { terima: "Terima", tolak: "Tidak dilanjutkan", gabung: "Gabungkan", atur: "Ubah penanggung jawab atau batas", terap: "Tandai sudah diterapkan", nilai: "Nilai hasilnya", buka: "Kerjakan lagi", widget: "Isi panduan", tarik: "Tarik usulan" } as const;
export type NamaLangkah = keyof typeof TOMBOL;
type Prop = Bentuk & { d: DataRinci; ke?: string };
/** Yang dikirim bersama setiap tindakan: usulannya dan versi yang sedang dilihat. */
const inti = (d: DataRinci) => ({ id: d.r.id, versi: d.r.versi });
const beda = (a: object, b: object) => JSON.stringify(a) !== JSON.stringify(b);

export function Langkahnya({ nama, ...p }: Prop & { nama: NamaLangkah }) {
    switch (nama) {
        case "terima": return <Terima {...p} />;
        case "gabung": return <Gabung {...p} />;
        case "atur": case "buka": return <Petugas nama={nama} {...p} />;
        case "nilai": return <Menilai {...p} />;
        case "widget": return <Panduan {...p} />;
        case "tolak": case "terap": return <Tulisan nama={nama} {...p} />;
        case "tarik": return <DialogIsian jaga={p.jaga} terisi={false} open onClose={p.onTutup} title="Tarik usulan ini?" description="Usulannya tidak dinilai lagi. Riwayatnya tetap tersimpan." tone="negative" confirmLabel="Tarik usulan" cancelLabel="Kembali" onConfirm={async () => { await tindak("tarik", inti(p.d)); p.onJadi("Usulan ditarik."); }} />;
    }
}
const sampai = (d: DataRinci) => geser(d.hariIni, 366);
function Terima({ d, jaga, onTutup, onJadi }: Prop) {
    const [semula] = useState({ picId: "", batas: "", jawaban: "", ukuran: "", ukurNama: "", ukurSatuan: "", ukurNilai: "", ukurJumlah: "", ukurArah: "turun", ukurSumber: "" }), [f, setF] = useState(semula), ubah = (x: Partial<typeof f>) => setF({ ...f, ...x }), sendiri = f.ukuran === "isi", nilai = angkaIsian(f.ukurNilai), jumlah = f.ukurJumlah.trim() ? angkaIsian(f.ukurJumlah) : null;
    const kurang = !f.picId || !f.batas ? "Pilih penanggung jawab dan batasnya" : !f.jawaban.trim() ? "Tulis jawaban untuk pengusul" : !f.ukuran ? "Pilih ukuran keberhasilannya" : sendiri && (!f.ukurNama.trim() || !f.ukurSatuan.trim() || nilai === null || nilai < 0) ? "Isi ukuran dan angka sekarang" : sendiri && f.ukurJumlah.trim() && (jumlah === null || !Number.isInteger(jumlah) || jumlah < 1) ? "Banyak pekerjaan harus angka bulat" : sendiri && !f.ukurSumber.trim() ? "Tulis dari mana angkanya" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title={`Terima ${d.r.nomor}`} confirmLabel="Terima usulan" cancelLabel="Kembali" confirmDisabled={kurang} onConfirm={async () => { await tindak("terima", { ...inti(d), ...f, ukurNilai: nilai, ukurJumlah: jumlah }); onJadi("Usulan diterima. Jawabannya terbaca oleh pengusulnya."); }}>
            <div className="grid gap-3">
                <Isian><PilihOrang label="Penanggung jawab" orang={d.calon} nilai={f.picId} onUbah={(picId) => ubah({ picId })} /><Tanggal label="Batas selesai" nilai={f.batas} onUbah={(batas) => ubah({ batas })} dari={d.hariIni} sampai={sampai(d)} /></Isian>
                <IsianPanjang label="Jawaban untuk pengusul" required nilai={f.jawaban} onUbah={(jawaban) => ubah({ jawaban })} maks={B.jawaban} />
                <Pilih label="Ukuran keberhasilan" nilai={f.ukuran} onUbah={(ukuran) => ubah({ ukuran })} isi={[...Object.entries(UKURAN).map(([k, u]) => [k, u.nama] as const), ["isi", "Diisi sendiri"]]} help={f.ukuran && !sendiri ? "Angka 28 hari terakhir dihitung aplikasi saat usulan ini diterima, lalu dibandingkan sesudah diterapkan." : "Dipilih sekarang supaya hasilnya bisa dibandingkan nanti."} />
                {sendiri && <>
                    <Tulis label="Yang diukur" nilai={f.ukurNama} onUbah={(ukurNama) => ubah({ ukurNama })} maks={120} help="Misalnya lama menyusun rekap harian." />
                    <Isian><Tulis label="Angka sekarang" nilai={f.ukurNilai} onUbah={(ukurNilai) => ubah({ ukurNilai })} mode="decimal" maks={18} /><Tulis label="Satuan" nilai={f.ukurSatuan} onUbah={(ukurSatuan) => ubah({ ukurSatuan })} maks={30} help="Misalnya menit atau kali." /><Pilih label="Diharapkan" kosong="" nilai={f.ukurArah} onUbah={(ukurArah) => ubah({ ukurArah })} isi={[["turun", "Turun"], ["naik", "Naik"]]} /></Isian>
                    <Isian><Tulis label="Dari berapa pekerjaan" wajib={false} nilai={f.ukurJumlah} onUbah={(ukurJumlah) => ubah({ ukurJumlah })} mode="numeric" maks={9} help="Dalam 28 hari terakhir. Kosongkan bila tidak tahu." /><Tulis label="Dari mana angkanya" nilai={f.ukurSumber} onUbah={(ukurSumber) => ubah({ ukurSumber })} maks={B.sumber} /></Isian>
                </>}
            </div>
        </DialogIsian>
    );
}
function Tulisan({ nama, d, jaga, onTutup, onJadi }: Prop & { nama: "tolak" | "terap" }) {
    const [isi, setIsi] = useState(""), tolak = nama === "tolak";
    return (
        <DialogIsian jaga={jaga} terisi={isi !== ""} open onClose={onTutup} title={tolak ? `Tidak melanjutkan ${d.r.nomor}` : `Tandai ${d.r.nomor} sudah diterapkan`} description={tolak ? undefined : "Sejak hari ini angkanya diukur lagi untuk menilai hasilnya."} tone={tolak ? "negative" : "primary"} confirmLabel={tolak ? "Tidak dilanjutkan" : "Sudah diterapkan"} cancelLabel="Kembali" confirmDisabled={isi.trim().length < 5 ? (tolak ? "Tulis alasannya" : "Tulis yang diubah") : undefined}
            onConfirm={async () => { await tindak(nama, { ...inti(d), [tolak ? "jawaban" : "ket"]: isi }); onJadi(tolak ? "Usulan tidak dilanjutkan. Alasannya terbaca oleh pengusulnya." : "Perbaikannya ditandai sudah diterapkan."); }}>
            <IsianPanjang label={tolak ? "Alasan untuk pengusul" : "Yang sudah diubah"} required nilai={isi} onUbah={setIsi} baris={3} maks={B.jawaban} />
        </DialogIsian>
    );
}
function Gabung({ d, ke = "", jaga, onTutup, onJadi }: Prop) {
    const [tuju, setTuju] = useState(ke);
    return (
        <DialogIsian jaga={jaga} terisi={tuju !== ke} open onClose={onTutup} title={`Gabungkan ${d.r.nomor}`} description="Tulisan aslinya tetap tersimpan, dan pengusulnya tahu usulan mana yang diikuti." confirmLabel="Gabungkan" cancelLabel="Kembali" confirmDisabled={tuju ? undefined : "Pilih usulan tujuannya"} onConfirm={async () => { await tindak("gabung", { ...inti(d), ke: tuju }); onJadi("Usulan digabung."); }}>
            {d.lain.length ? <Pilih label="Digabung ke" nilai={tuju} onUbah={setTuju} isi={d.lain.map((x) => [x.id, `${x.nomor}: ${x.judul}`] as const)} /> : <Catatan>Belum ada usulan lain yang masih berjalan.</Catatan>}
        </DialogIsian>
    );
}
function Petugas({ nama, d, jaga, onTutup, onJadi }: Prop & { nama: "atur" | "buka" }) {
    const lagi = nama === "buka", [semula] = useState({ picId: d.calon.some((x) => x.id === d.r.picId) ? d.r.picId! : "", batas: lagi || !d.r.batas || d.r.batas < d.hariIni ? "" : d.r.batas, alasan: "" }), [f, setF] = useState(semula), ubah = (x: Partial<typeof f>) => setF({ ...f, ...x });
    const kurang = !f.picId || !f.batas ? "Pilih penanggung jawab dan batasnya" : !lagi && f.picId === d.r.picId && f.batas === d.r.batas ? "Belum ada yang diubah" : f.alasan.trim().length < 5 ? (lagi ? "Tulis yang masih kurang" : "Tulis alasannya") : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title={lagi ? `Kerjakan lagi ${d.r.nomor}` : "Ubah penanggung jawab atau batas"} description={lagi ? "Penilaian yang lama tetap ada di riwayat. Angka sebelumnya tetap dipakai sebagai pembanding." : undefined} confirmLabel={lagi ? "Kerjakan lagi" : "Simpan perubahan"} cancelLabel="Kembali" confirmDisabled={kurang} onConfirm={async () => { await tindak(nama, { ...inti(d), ...f }); onJadi(lagi ? "Usulan dikerjakan lagi." : "Penanggung jawab dan batasnya diperbarui."); }}>
            <div className="grid gap-3">
                <Isian><PilihOrang label="Penanggung jawab" orang={d.calon} nilai={f.picId} onUbah={(picId) => ubah({ picId })} /><Tanggal label="Batas selesai" nilai={f.batas} onUbah={(batas) => ubah({ batas })} dari={d.hariIni} sampai={sampai(d)} /></Isian>
                <IsianPanjang label={lagi ? "Yang masih harus diperbaiki" : "Alasan"} required nilai={f.alasan} onUbah={(alasan) => ubah({ alasan })} maks={B.jawaban} />
            </div>
        </DialogIsian>
    );
}
function Menilai({ d, jaga, onTutup, onJadi }: Prop) {
    const asli = d.r.ukur!, sendiri = asli.kode === "isi", masa = masaSesudah(hariIniWita(new Date(d.r.diterapkanPada!)), d.hariIni), [semula] = useState({ hasil: "", ket: "", sesudah: "", jumlah: "", sumber: "", uang: "", uangDasar: "" }), [f, setF] = useState(semula), ubah = (x: Partial<typeof f>) => setF({ ...f, ...x });
    const nilai = angkaIsian(f.sesudah), jumlah = f.jumlah.trim() ? angkaIsian(f.jumlah) : null, uangnya = f.uang.trim() ? angkaIsian(f.uang) : null, terbukti = f.hasil === "terbukti", terisi = sendiri && f.sesudah.trim() !== "";
    const u: Ukur = { ...asli, sesudah: sendiri ? (masa && nilai !== null && nilai >= 0 ? { nilai, jumlah, ...masa, sumber: f.sumber } : undefined) : d.sesudah ?? undefined };
    const kurang = terisi && (nilai === null || nilai < 0 || !f.sumber.trim()) ? "Isi angka sesudah dan sumbernya" : f.jumlah.trim() && (jumlah === null || !Number.isInteger(jumlah) || jumlah < 1) ? "Banyak pekerjaan harus angka bulat" : !hasilPerbaikan(f.hasil) ? "Pilih hasilnya" : kurangNilai(f.hasil, u) ? "Angkanya belum mendukung" : f.ket.trim().length < 5 ? "Tulis penjelasannya" : terbukti && f.uang.trim() && (uangnya === null || uangnya <= 0 || !f.uangDasar.trim()) ? "Isi uang beserta dasarnya" : undefined, sebab = hasilPerbaikan(f.hasil) ? kurangNilai(f.hasil, u) : null;
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title={`Nilai hasil ${d.r.nomor}`} confirmLabel="Simpan penilaian" cancelLabel="Kembali" confirmDisabled={kurang} onConfirm={async () => { await tindak("nilai", { ...inti(d), hasil: f.hasil, ket: f.ket, ...(sendiri ? { sesudah: terisi ? nilai : null, jumlah, sumber: f.sumber } : { dilihat: d.sesudah?.nilai ?? null }), uang: terbukti ? uangnya : null, uangDasar: terbukti ? f.uangDasar : "" }); onJadi("Hasilnya dinilai."); }}>
            <div className="grid gap-3">
                <Ukuran u={u} terap />
                {sendiri && (masa ? <Isian><Tulis label="Angka sesudahnya" wajib={false} nilai={f.sesudah} onUbah={(sesudah) => ubah({ sesudah })} mode="decimal" maks={18} help={`Dalam ${asli.satuan}.`} /><Tulis label="Dari berapa pekerjaan" wajib={false} nilai={f.jumlah} onUbah={(x) => ubah({ jumlah: x })} mode="numeric" maks={9} /><Tulis label="Dari mana angkanya" wajib={terisi} nilai={f.sumber} onUbah={(sumber) => ubah({ sumber })} maks={B.sumber} /></Isian> : <Catatan>Angka sesudahnya bisa diisi mulai 8 hari sesudah diterapkan.</Catatan>)}
                <Pilih label="Hasil" nilai={f.hasil} onUbah={(hasil) => ubah({ hasil })} isi={Object.entries(HASIL_PERBAIKAN)} help={sebab ?? undefined} />
                <IsianPanjang label="Penjelasan" required nilai={f.ket} onUbah={(ket) => ubah({ ket })} maks={B.jawaban} />
                {terbukti && <Isian><Tulis label="Uang yang dihemat (Rp)" wajib={false} nilai={f.uang} onUbah={(uang) => ubah({ uang })} mode="numeric" maks={18} help="Hanya bila bisa dibuktikan. Waktu yang dihemat bukan uang." /><Tulis label="Dasar perhitungannya" wajib={f.uang.trim() !== ""} nilai={f.uangDasar} onUbah={(uangDasar) => ubah({ uangDasar })} maks={B.sumber} /></Isian>}
            </div>
        </DialogIsian>
    );
}
function Panduan({ d, jaga, onTutup, onJadi }: Prop) {
    const [semula] = useState(() => Object.fromEntries(WIDGET_SAH.map((k) => [k, d.r.widget[k] ?? ""]))), [f, setF] = useState(semula), berubah = beda(f, semula);
    return (
        <DialogIsian jaga={jaga} terisi={berubah} open onClose={onTutup} title="Panduan untuk perbaikan besar" confirmLabel="Simpan panduan" cancelLabel="Kembali" confirmDisabled={berubah ? undefined : "Belum ada yang diubah"} onConfirm={async () => { await tindak("widget", { ...inti(d), widget: f }); onJadi("Panduan disimpan."); }}>
            <div className="grid gap-3">{WIDGET_SAH.map((k) => <IsianPanjang key={k} label={WIDGET[k][0]} help={WIDGET[k][1]} nilai={f[k]} onUbah={(v) => setF({ ...f, [k]: v })} maks={B.widget} />)}</div>
        </DialogIsian>
    );
}
