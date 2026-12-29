/*
 * Tujuan: Langkah Telepon toko (owner 29 Des 2026), sesudah Stok: nomor yang tercatat dipastikan masih benar atau diganti; toko tanpa nomor wajib diminta. Yang belum dapat nomornya memilih alasan dan ditanya lagi
 *   pada kunjungan berikutnya.
 * Caller: ./Kunjungan.tsx. Dependensi: components/fiori, lib/form-kontrol/telepon. Main Functions: IsianTelepon, isiTeleponAwal, kurangTelepon, kirimanTelepon, bacaTelepon. Side Effects: tidak ada (menyimpan = Kunjungan).
 */
"use client";

import { Button, MessageStrip } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { ALASAN_TELEPON, labelAlasanTelepon, periksaNomor, teksTelepon, type TeleponToko } from "@/lib/form-kontrol/telepon";

/** `cara` kosong = nomor yang tercatat belum dijawab masih benar atau tidak. */
export type IsiTelepon = { cara: "" | "lama" | "isi" | "belum"; nomor: string; belum: string };
export const isiTeleponAwal = (t: TeleponToko | null): IsiTelepon => ({ cara: t?.nomor && !t.sudah ? "" : "isi", nomor: "", belum: "" });
export function kurangTelepon(isi: IsiTelepon): string | undefined {
    if (isi.cara === "") return "Pilih apakah nomornya masih benar";
    if (isi.cara === "belum") return isi.belum ? undefined : "Pilih alasannya";
    const cek = isi.cara === "isi" ? periksaNomor(isi.nomor) : null;
    return cek && "error" in cek ? cek.error : undefined;
}
export const kirimanTelepon = (isi: IsiTelepon, t: TeleponToko): { nomor: string } | { belum: string } => {
    if (isi.cara === "belum") return { belum: isi.belum };
    const cek = periksaNomor(isi.cara === "lama" ? t.nomor : isi.nomor);
    return { nomor: "nomor" in cek ? cek.nomor : "" };
};
/** `telepon` GET visit + jawaban yang masih di antrean ponsel; bentuk lain (server lama, gagal dibaca) = null, langkahnya tidak tampil. */
export function bacaTelepon(v: unknown, antre?: { nomor: string | null; belum: string | null }): TeleponToko | null {
    const t = v as TeleponToko | null;
    if (!t || typeof t.sudah !== "boolean") return null;
    return antre ? { nomor: antre.nomor ?? t.nomor, asal: antre.nomor ? "kunjungan" : t.asal, sudah: true, belum: antre.nomor ? null : antre.belum } : t;
}

const CARA = [["lama", "Masih benar"], ["isi", "Sudah ganti"], ["belum", "Belum tahu"]] as const;
export function IsianTelepon({ telepon: t, isi, ubah, terkunci }: { telepon: TeleponToko; isi: IsiTelepon; ubah: (x: IsiTelepon) => void; terkunci: boolean }) {
    const tanya = t.nomor !== null && !t.sudah;
    return (
        <div className="fi-panel grid gap-3">
            <h2 className="fi-title-3">Nomor telepon toko</h2>
            <p className="fi-small fi-muted" style={{ margin: 0 }}>Kantor memakai nomor ini untuk menghubungi toko langsung soal pesanan, tagihan, atau pengambilan barang. Utamakan nomor yang aktif di WhatsApp.</p>
            {t.belum && <MessageStrip tone="info" title="Nomornya belum didapat.">{labelAlasanTelepon(t.belum)}. Isi di bawah bila sekarang sudah dapat.</MessageStrip>}
            {t.nomor && <p style={{ margin: 0 }}>{t.asal === "accurate" ? "Nomor yang tercatat di Accurate: " : "Nomor sekarang: "}<b className="fi-tnum">{teksTelepon(t.nomor)}</b></p>}
            {tanya && <div><p className="fi-label" id="tanya-telepon">Tanyakan ke toko, apakah nomor ini masih dipakai?</p>
                <div className="fi-segs" role="group" aria-labelledby="tanya-telepon">{CARA.map(([k, label]) => <button key={k} type="button" aria-pressed={isi.cara === k} disabled={terkunci} onClick={() => ubah({ ...isi, cara: k })}>{label}</button>)}</div></div>}
            {isi.cara === "isi" && (
                <FormField label={t.nomor ? "Nomor yang baru" : "Nomor telepon toko"} required={!t.sudah} help="Nomor milik toko atau pemiliknya, bukan nomor Anda.">
                    {(a) => <input {...a} type="tel" inputMode="tel" autoComplete="off" maxLength={24} className="fi-input" value={isi.nomor} disabled={terkunci} onChange={(e) => ubah({ ...isi, nomor: e.target.value })} />}
                </FormField>
            )}
            {isi.cara === "belum" && (
                <FormField label="Kenapa belum dapat?" required help="Nomornya ditanyakan lagi pada kunjungan berikutnya.">
                    {(a) => <select {...a} className="fi-input" value={isi.belum} disabled={terkunci} onChange={(e) => ubah({ ...isi, belum: e.target.value })}>
                        <option value="">Pilih alasan</option>{ALASAN_TELEPON.map((x) => <option key={x.kode} value={x.kode}>{x.label}</option>)}</select>}
                </FormField>
            )}
            {!t.nomor && !t.sudah && <div><Button variant="tertiary" disabled={terkunci} onClick={() => ubah({ cara: isi.cara === "belum" ? "isi" : "belum", nomor: "", belum: "" })}>{isi.cara === "belum" ? "Batal, isi nomor" : "Belum dapat nomornya"}</Button></div>}
        </div>
    );
}
