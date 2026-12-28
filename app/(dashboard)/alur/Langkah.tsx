/*
 * Tujuan: Isian tiap tindakan pada satu versi alur (owner Q815, Q822, Q823): mengajukan, menarik, mengesahkan, mengembalikan, menghentikan, membatalkan, membuat versi baru, dan memindahkan pekerjaan yang sedang berjalan.
 * Caller: ./Rinci. Dependensi: POST /api/alur, lib/aturan/aturan. Main Functions: Langkahnya, Memindahkan, TOMBOL. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian } from "@/app/(dashboard)/gudang/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { uuid } from "@/app/(dashboard)/karyawan/bersama";
import { IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { BATAS_ALUR as B, type LangkahVersi } from "@/lib/alur/aturan";
import { teksMasa } from "@/lib/aturan/aturan";
import { tanggalWita } from "@/lib/tampil";
import { tindak } from "./bersama";
import type { DataRinci } from "./Rinci";

export const TOMBOL = { ajukan: "Ajukan untuk disahkan", tarik: "Tarik kembali", sahkan: "Sahkan", kembalikan: "Kembalikan ke penyusun", salin: "Buat versi baru", henti: "Hentikan alur", batal: "Batalkan rancangan" } as const;
export type NamaLangkah = keyof typeof TOMBOL;
export const TOMBOL_LANGKAH: Record<LangkahVersi, readonly NamaLangkah[]> = { ubah: [], ajukan: ["ajukan"], tarik: ["tarik"], batal: ["batal"], putus: ["sahkan", "kembalikan"], henti: ["henti"], salin: ["salin"] };
type Prop = Omit<Bentuk, "onJadi"> & { d: DataRinci; onJadi: (teks: string, ke?: string) => void };
const ALASAN = 5, inti = (d: DataRinci) => ({ id: d.r.id, versi: d.r.versi });

export function Langkahnya({ nama, ...p }: Prop & { nama: NamaLangkah }) {
    const { d, jaga, onTutup, onJadi } = p, judul = `${d.r.nomor} versi ${d.r.ke}`;
    switch (nama) {
        case "ajukan": return <DialogIsian jaga={jaga} terisi={false} open onClose={onTutup} title={`Ajukan ${judul}?`} description="Alurnya dicoba sekali lagi, lalu menunggu disahkan orang lain. Selama menunggu, isinya tidak bisa diubah." confirmLabel="Ajukan" cancelLabel="Kembali" onConfirm={async () => { await tindak("ajukan", inti(d)); onJadi("Alur diajukan dan menunggu disahkan."); }} />;
        case "tarik": return <DialogIsian jaga={jaga} terisi={false} open onClose={onTutup} title={`Tarik ${judul}?`} description="Alurnya kembali menjadi rancangan dan bisa diubah lagi." confirmLabel="Tarik kembali" cancelLabel="Kembali" onConfirm={async () => { await tindak("tarik", inti(d)); onJadi("Alur ditarik kembali menjadi rancangan."); }} />;
        case "batal": return <DialogIsian jaga={jaga} terisi={false} open onClose={onTutup} title={`Batalkan rancangan ${judul}?`} description="Rancangannya tidak bisa dilanjutkan lagi. Riwayatnya tetap tersimpan." tone="negative" confirmLabel="Batalkan rancangan" cancelLabel="Kembali" onConfirm={async () => { await tindak("batal", inti(d)); onJadi("Rancangan dibatalkan."); }} />;
        case "salin": return <Salin {...p} />;
        case "sahkan": case "kembalikan": case "henti": return <Tulisan nama={nama} {...p} />;
    }
}
function Salin({ d, jaga, onTutup, onJadi }: Prop) {
    const [baru] = useState(uuid), lama = d.versi.some((x) => x.ke > d.r.ke && x.keadaan !== "batal");
    return <DialogIsian jaga={jaga} terisi={false} open onClose={onTutup} title={lama ? `Pakai lagi isi versi ${d.r.ke}?` : `Buat versi baru ${d.r.nomor}?`} description="Isinya disalin ke rancangan baru. Versi yang sedang berlaku tetap dipakai sampai rancangan itu disahkan." confirmLabel="Buat rancangan" cancelLabel="Kembali" onConfirm={async () => { const h = await tindak("salin", { ...inti(d), baru }) as { id: string }; onJadi("Rancangan versi baru dibuat.", h.id); }} />;
}
const TULISAN = {
    sahkan: { judul: "Sahkan", label: "Catatan", wajib: false, isi: "catatan", jadi: "Alur disahkan." }, kembalikan: { judul: "Kembalikan", label: "Yang harus dibetulkan", wajib: true, isi: "catatan", jadi: "Alur dikembalikan ke penyusunnya." }, henti: { judul: "Hentikan", label: "Alasan menghentikan", wajib: true, isi: "alasan", jadi: "Alur dihentikan." },
} as const;
function Tulisan({ nama, d, jaga, onTutup, onJadi }: Prop & { nama: keyof typeof TULISAN }) {
    const t = TULISAN[nama], [isi, setIsi] = useState(""), lain = d.versi.filter((v) => v.id !== d.r.id), kini = lain.find((v) => v.keadaan === "berlaku"), nanti = lain.find((v) => v.keadaan === "nanti"), tutup = kini ?? nanti, telat = d.r.mulai < d.hariIni, jalan = d.kerja.length ? ` ${d.kerja.length} pekerjaan yang sedang berjalan tetap diteruskan memakai versinya masing-masing.` : "";
    const ket = nama === "sahkan" ? `${teksMasa(telat ? { ...d.r, mulai: d.hariIni } : d.r)}.${telat ? " Tanggal mulai yang ditulis sudah lewat, jadi berlaku sejak hari ini." : ""}${tutup ? ` Versi ${tutup.ke} berhenti sehari sebelumnya.` : ""}${d.r.sampai ? ` Sesudah ${tanggalWita(d.r.sampai)} tidak ada versi yang berlaku sampai dibuat versi baru.` : ""}${jalan}`
        : nama === "henti" ? (d.keadaan === "nanti" ? `Versi ini belum mulai.${kini ? ` Versi ${kini.ke} yang sekarang berlaku tetap dipakai.` : ""}` : `Pekerjaan baru tidak bisa dimulai lagi dari alur ini.${jalan}${nanti ? ` Versi ${nanti.ke} tetap mulai ${tanggalWita(nanti.mulai)}. Hentikan juga versi itu bila tidak ingin berlaku.` : ""}`) : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={isi !== ""} open onClose={onTutup} title={`${t.judul} ${d.r.nomor} versi ${d.r.ke}`} description={ket} tone={nama === "henti" ? "negative" : "primary"} confirmLabel={TOMBOL[nama]} cancelLabel="Kembali" confirmDisabled={t.wajib && isi.trim().length < ALASAN ? "Tulis penjelasannya" : undefined} onConfirm={async () => { await tindak(nama, { ...inti(d), [t.isi]: isi }); onJadi(t.jadi); }}>
            <IsianPanjang label={t.label} required={t.wajib} nilai={isi} onUbah={setIsi} maks={B.catatan} />
        </DialogIsian>
    );
}
/** Pemindahan resmi ke versi ini (Q823): dipilih satu per satu, beralasan, dan semuanya pindah atau tidak ada yang pindah. */
export function Memindahkan({ d, jaga, onTutup, onJadi }: Bentuk & { d: DataRinci }) {
    const bisa = d.kerja.filter((k) => k.ke !== d.r.ke && !k.tahan), [pilih, setPilih] = useState<string[]>([]), [alasan, setAlasan] = useState("");
    return (
        <DialogIsian jaga={jaga} terisi={pilih.length > 0 || alasan !== ""} open onClose={onTutup} title={`Pindahkan pekerjaan ke versi ${d.r.ke}`} description="Langkah yang sudah selesai tidak berubah. Langkah berikutnya mengikuti versi ini. Bila salah satu tidak bisa dipindah, tidak ada yang dipindah." confirmLabel={pilih.length ? `Pindahkan ${pilih.length} pekerjaan` : "Pindahkan"} cancelLabel="Kembali" confirmDisabled={!pilih.length ? "Pilih pekerjaannya" : alasan.trim().length < ALASAN ? "Tulis alasannya" : undefined}
            onConfirm={async () => { const h = await tindak("pindah", { id: d.r.id, kerja: pilih, alasan }) as { jumlah: number }; onJadi(`${h.jumlah} pekerjaan dipindah ke versi ${d.r.ke}.`); }}>
            <div className="grid gap-3">
                <div role="group" aria-label="Pekerjaan yang dipindah" className="grid" style={{ maxHeight: 280, overflowY: "auto" }} tabIndex={0}>
                    {bisa.length > 1 && <label className="fi-check"><input type="checkbox" checked={pilih.length === bisa.length} onChange={(e) => setPilih(e.target.checked ? bisa.map((k) => k.id) : [])} /><b>Pilih semua</b></label>}
                    {bisa.map((k) => <label key={k.id} className="fi-check" style={{ padding: "4px 0" }}><input type="checkbox" checked={pilih.includes(k.id)} onChange={(e) => setPilih(e.target.checked ? [...pilih, k.id] : pilih.filter((x) => x !== k.id))} /><span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{k.judul}<span className="fi-codes">{k.nomor}, versi {k.ke}. {k.kini.join(", ")}</span></span></label>)}
                </div>
                <IsianPanjang label="Alasan" required nilai={alasan} onUbah={setAlasan} maks={B.catatan} />
            </div>
        </DialogIsian>
    );
}
