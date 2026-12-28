/*
 * Tujuan: Isian tiap tindakan pada aturan dan pengecualiannya (owner Q826, Q830, Q832, Q852): mengajukan, menarik, mengesahkan, mengembalikan, menghentikan, membatalkan, menyalin ke versi baru, mengusulkan, memutuskan, dan mencabut pengecualian, serta menandai tugas sudah ditangani.
 * Caller: ./{Rinci,Tugas}. Dependensi: POST /api/aturan, lib/aturan/aturan. Main Functions: Langkahnya, TOMBOL, Menangani. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian } from "@/app/(dashboard)/gudang/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Catatan, Tanggal, Tulis, rentang, uuid } from "@/app/(dashboard)/karyawan/bersama";
import { IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button } from "@/components/fiori/core";
import { BATAS_ATURAN as B, OBJEK, teksMasa } from "@/lib/aturan/aturan";
import type { BarisKecuali, BarisKena } from "@/lib/aturan/lihat";
import { geser } from "@/lib/hr/aturan";
import { tanggalWita } from "@/lib/tampil";
import { CariCatatan, tindak, titik, type Temuan } from "./bersama";
import type { DataRinci } from "./Rinci";

export const TOMBOL = { ajukan: "Ajukan untuk disahkan", tarik: "Tarik kembali", sahkan: "Sahkan", kembalikan: "Kembalikan ke penyusun", salin: "Buat versi baru", henti: "Hentikan aturan", batal: "Batalkan rancangan", kecuali: "Usulkan pengecualian", putus: "Putuskan", cabut: "Cabut" } as const;
export type NamaLangkah = keyof typeof TOMBOL;
type Prop = Omit<Bentuk, "onJadi"> & { d: DataRinci; x?: BarisKecuali; onJadi: (teks: string, ke?: string) => void };
const ALASAN = 5, inti = (d: DataRinci) => ({ id: d.r.id, versi: d.r.versi });

export function Langkahnya({ nama, ...p }: Prop & { nama: NamaLangkah }) {
    const { d, jaga, onTutup, onJadi } = p, judul = `${d.r.nomor} versi ${d.r.ke}`;
    switch (nama) {
        case "ajukan": return <DialogIsian jaga={jaga} terisi={false} open onClose={onTutup} title={`Ajukan ${judul}?`} description="Aturannya dicoba sekali lagi terhadap data saat ini, lalu menunggu disahkan orang lain. Selama menunggu, isinya tidak bisa diubah." confirmLabel="Ajukan" cancelLabel="Kembali" onConfirm={async () => { await tindak("ajukan", inti(d)); onJadi("Aturan diajukan dan menunggu disahkan."); }} />;
        case "tarik": return <DialogIsian jaga={jaga} terisi={false} open onClose={onTutup} title={`Tarik ${judul}?`} description="Aturannya kembali menjadi rancangan dan bisa diubah lagi." confirmLabel="Tarik kembali" cancelLabel="Kembali" onConfirm={async () => { await tindak("tarik", inti(d)); onJadi("Aturan ditarik kembali menjadi rancangan."); }} />;
        case "batal": return <DialogIsian jaga={jaga} terisi={false} open onClose={onTutup} title={`Batalkan rancangan ${judul}?`} description="Rancangannya tidak bisa dilanjutkan lagi. Riwayatnya tetap tersimpan." tone="negative" confirmLabel="Batalkan rancangan" cancelLabel="Kembali" onConfirm={async () => { await tindak("batal", inti(d)); onJadi("Rancangan dibatalkan."); }} />;
        case "salin": return <Salin {...p} />;
        case "kecuali": return <Mengecualikan {...p} />;
        case "putus": return <Memutuskan {...p} />;
        case "sahkan": case "kembalikan": case "henti": case "cabut": return <Tulisan nama={nama} {...p} />;
    }
}
function Salin({ d, jaga, onTutup, onJadi }: Prop) {
    const [baru] = useState(uuid), lama = d.versi.some((x) => x.ke > d.r.ke && x.keadaan !== "batal");
    return <DialogIsian jaga={jaga} terisi={false} open onClose={onTutup} title={lama ? `Pakai lagi isi versi ${d.r.ke}?` : `Buat versi baru ${d.r.nomor}?`} description="Isinya disalin ke rancangan baru. Versi yang sedang berlaku tetap berjalan sampai rancangan itu disahkan." confirmLabel="Buat rancangan" cancelLabel="Kembali" onConfirm={async () => { const h = await tindak("salin", { ...inti(d), baru }) as { id: string }; onJadi("Rancangan versi baru dibuat.", h.id); }} />;
}
const TULISAN = {
    sahkan: { judul: "Sahkan", label: "Catatan", wajib: false, isi: "catatan", jadi: "Aturan disahkan." }, kembalikan: { judul: "Kembalikan", label: "Yang harus dibetulkan", wajib: true, isi: "catatan", jadi: "Aturan dikembalikan ke penyusunnya." },
    henti: { judul: "Hentikan", label: "Alasan menghentikan", wajib: true, isi: "alasan", jadi: "Aturan dihentikan." }, cabut: { judul: "Cabut pengecualian", label: "Alasan mencabut", wajib: true, isi: "alasan", jadi: "Pengecualian dicabut." },
} as const;
function Tulisan({ nama, d, x, jaga, onTutup, onJadi }: Prop & { nama: keyof typeof TULISAN }) {
    const t = TULISAN[nama], [isi, setIsi] = useState(""), berjalan = d.versi.find((v) => v.id !== d.r.id && (v.keadaan === "berlaku" || v.keadaan === "nanti")), kini = d.versi.find((v) => v.id !== d.r.id && v.keadaan === "berlaku"), nanti = d.versi.find((v) => v.id !== d.r.id && v.keadaan === "nanti"), telat = d.r.mulai < d.hariIni;
    const ket = nama === "sahkan" ? `${teksMasa(telat ? { ...d.r, mulai: d.hariIni } : d.r)}.${telat ? " Tanggal mulai yang ditulis sudah lewat, jadi berlaku sejak hari ini." : ""}${berjalan ? ` Versi ${berjalan.ke} berhenti sehari sebelumnya.` : ""}${d.r.sampai ? ` Sesudah ${tanggalWita(d.r.sampai)} tidak ada versi yang berlaku sampai dibuat versi baru.` : ""}` : nama === "henti" ? (d.keadaan === "nanti" ? `Versi ini belum mulai.${kini ? ` Versi ${kini.ke} yang sekarang berlaku tetap berjalan.` : ""}` : `Pemeriksaannya berhenti dan ${d.r.tindakan === "tugas" ? "tugas yang belum ditangani ditutup" : "tandanya hilang dari layar"}. Riwayatnya tetap tersimpan.${nanti ? ` Versi ${nanti.ke} tetap mulai ${tanggalWita(nanti.mulai)}. Hentikan juga versi itu bila tidak ingin berlaku.` : ""}`) : nama === "cabut" ? `${x!.nama} diperiksa lagi seperti yang lain mulai pemeriksaan berikutnya.` : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={isi !== ""} open onClose={onTutup} title={`${t.judul} ${nama === "cabut" ? `untuk ${x!.nama}` : `${d.r.nomor} versi ${d.r.ke}`}`} description={ket} tone={nama === "henti" || nama === "cabut" ? "negative" : "primary"} confirmLabel={nama === "cabut" ? "Cabut pengecualian" : TOMBOL[nama]} cancelLabel="Kembali" confirmDisabled={t.wajib && isi.trim().length < ALASAN ? "Tulis penjelasannya" : undefined}
            onConfirm={async () => { if (nama === "cabut") await tindak("cabutKecuali", { id: x!.id, versi: x!.versi, alasan: isi }); else await tindak(nama, { ...inti(d), [t.isi]: isi }); onJadi(t.jadi); }}>
            <IsianPanjang label={t.label} required={t.wajib} nilai={isi} onUbah={setIsi} maks={B.ket} />
        </DialogIsian>
    );
}
function Mengecualikan({ d, jaga, onTutup, onJadi }: Prop) {
    const [id] = useState(uuid), [siapa, setSiapa] = useState<Temuan | null>(null), [semula] = useState({ alasan: "", bukti: "", mulai: d.hariIni, sampai: "" }), [f, setF] = useState(semula), ubah = (x: Partial<typeof f>) => setF({ ...f, ...x }), kata = OBJEK[d.r.objek][1], akhir = geser(f.mulai || d.hariIni, B.kecualiHari - 1);
    const kurang = !siapa ? `Pilih ${kata} yang dikecualikan` : f.alasan.trim().length < ALASAN ? "Tulis alasannya" : f.bukti.trim().length < ALASAN ? "Tulis buktinya" : !f.mulai || !f.sampai || f.mulai < d.hariIni || f.sampai < f.mulai || f.sampai > akhir ? "Isi masa berlakunya, paling lama setahun" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={siapa !== null || JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={`Usulkan pengecualian ${d.r.nomor}`} description="Berlaku sesudah disetujui orang lain, dan berakhir sendiri pada tanggal selesainya." confirmLabel="Kirim usulan" cancelLabel="Kembali" confirmDisabled={kurang} onConfirm={async () => { await tindak("kecuali", { id, aturanId: d.r.id, versi: d.r.versi, kunci: siapa!.kunci, ...f }); onJadi("Pengecualian diusulkan dan menunggu persetujuan."); }}>
            <div className="grid gap-3">
                {siapa ? <div className="fi-btnrow" style={{ justifyContent: "space-between" }}><span style={{ flex: "1 1 180px", minWidth: 0, overflowWrap: "anywhere" }}><b>{siapa.nama}</b><span className="fi-codes">{siapa.kunci}</span></span><Button onClick={() => setSiapa(null)}>Ganti</Button></div> : <CariCatatan objek={d.r.objek} label={`Cari ${kata}`} onPilih={setSiapa} />}
                <IsianPanjang label="Alasan" required nilai={f.alasan} onUbah={(alasan) => ubah({ alasan })} maks={B.ket} />
                <Tulis label="Bukti" nilai={f.bukti} onUbah={(bukti) => ubah({ bukti })} maks={B.sumber} help="Misalnya nomor surat atau hasil rapat." />
                <Isian><Tanggal label="Mulai" nilai={f.mulai} onUbah={(mulai) => ubah({ mulai })} dari={d.hariIni} /><Tanggal label="Selesai" nilai={f.sampai} onUbah={(sampai) => ubah({ sampai })} dari={f.mulai || d.hariIni} sampai={akhir} /></Isian>
            </div>
        </DialogIsian>
    );
}
function Memutuskan({ x, jaga, onTutup, onJadi }: Prop) {
    const [pilih, setPilih] = useState<"" | "ya" | "tidak">(""), [catatan, setCatatan] = useState(""), kecuali = x!;
    return (
        <DialogIsian jaga={jaga} terisi={pilih !== "" || catatan !== ""} open onClose={onTutup} title={`Pengecualian untuk ${kecuali.nama}`} description={`Diusulkan ${kecuali.olehNama}, ${rentang(kecuali.mulai, kecuali.sampai)}.`} confirmLabel="Simpan keputusan" cancelLabel="Kembali" confirmDisabled={!pilih ? "Pilih keputusannya" : pilih === "tidak" && catatan.trim().length < ALASAN ? "Tulis alasan menolak" : undefined}
            onConfirm={async () => { await tindak("putusKecuali", { id: kecuali.id, versi: kecuali.versi, setuju: pilih === "ya", catatan }); onJadi(pilih === "ya" ? "Pengecualian disetujui." : "Pengecualian ditolak."); }}>
            <div className="grid gap-3">
                <Catatan>Alasan: {titik(kecuali.alasan)} Bukti: {titik(kecuali.bukti)}</Catatan>
                <div role="radiogroup" aria-label="Keputusan" className="grid">{([["ya", "Setujui"], ["tidak", "Tolak"]] as const).map(([k, n]) => <label key={k} className="fi-check"><input type="radio" name="putus-kecuali" checked={pilih === k} onChange={() => setPilih(k)} />{n}</label>)}</div>
                <IsianPanjang label="Catatan" required={pilih === "tidak"} nilai={catatan} onUbah={setCatatan} maks={B.ket} />
            </div>
        </DialogIsian>
    );
}
export function Menangani({ t, jaga, onTutup, onJadi }: Bentuk & { t: Pick<BarisKena, "kode" | "kunci" | "nama"> }) {
    const [ket, setKet] = useState("");
    return (
        <DialogIsian jaga={jaga} terisi={ket !== ""} open onClose={onTutup} title={`${t.nama} sudah ditangani?`} description="Bila sesudah ini datanya sempat beres lalu kena lagi, tugasnya muncul lagi." confirmLabel="Tandai sudah ditangani" cancelLabel="Kembali" confirmDisabled={ket.trim().length < ALASAN ? "Tulis yang sudah dikerjakan" : undefined} onConfirm={async () => { await tindak("tangani", { kode: t.kode, kunci: t.kunci, ket }); onJadi(`${t.nama} ditandai sudah ditangani.`); }}>
            <IsianPanjang label="Yang sudah Anda kerjakan" required nilai={ket} onUbah={setKet} maks={B.ket} />
        </DialogIsian>
    );
}
