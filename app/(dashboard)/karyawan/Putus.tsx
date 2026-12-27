/*
 * Tujuan: Mengesahkan, menolak, atau menarik satu usulan dengan pola yang sama: siapa yang mengusulkan, tombol menurut izinnya, dan alasan yang wajib saat menolak atau mengesahkan usulan sendiri.
 * Caller: ../penilaian/Susunan, ../rekrutmen/Uraian, ../pelatihan/RinciMateri. Dependensi: ../gudang/bersama (DialogIsian), ../tutup-buku/bersama (IsianPanjang). Aturan servernya: lib/hr/usulan. Main Functions: TombolPutus, FormPutus. Side Effects: lewat `jalan`.
 */
"use client";

import { useState } from "react";
import { DialogIsian, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button } from "@/components/fiori/core";

export type Hasil = "sah" | "tolak" | "batal";
export const KATA: Record<Hasil, string> = { sah: "Sahkan", tolak: "Tolak", batal: "Tarik usulan" };
const JADI: Record<Hasil, string> = { sah: "Sudah disahkan", tolak: "Sudah ditolak", batal: "Usulannya sudah ditarik" };
export function TombolPutus({ nama, hak, onPilih }: { nama: string; hak: { kelola: boolean; sahkan: boolean }; onPilih: (h: Hasil) => void }) {
    return <span className="fi-btnrow fi-btnrow--teks" style={{ marginTop: 8 }}>{hak.sahkan && <Button aria-label={`Sahkan ${nama}`} onClick={() => onPilih("sah")}>Sahkan</Button>}{hak.sahkan && <Button variant="tertiary" aria-label={`Tolak ${nama}`} onClick={() => onPilih("tolak")}>Tolak</Button>}{hak.kelola && <Button variant="tertiary" aria-label={`Tarik usulan ${nama}`} onClick={() => onPilih("batal")}>Tarik usulan</Button>}</span>;
}
/** `sendiri` = yang mengesahkan juga yang mengusulkan; alasannya wajib. */
export function FormPutus({ nama, hasil, sendiri, akibat, jaga, jalan, onTutup, onJadi }: { nama: string; hasil: Hasil; sendiri: boolean; akibat: string; jaga: Jaga; jalan: (alasan: string) => Promise<unknown>; onTutup: () => void; onJadi: (teks: string) => void }) {
    const [alasan, setAlasan] = useState(""), wajib = hasil === "tolak" || (hasil === "sah" && sendiri);
    return (
        <DialogIsian jaga={jaga} terisi={alasan !== ""} open onClose={onTutup} title={`${KATA[hasil]} ${nama}?`} description={hasil === "sah" ? akibat : hasil === "tolak" ? "Penyusunnya melihat alasannya dan bisa mengusulkan lagi." : "Usulannya tidak lagi menunggu keputusan."} confirmLabel={KATA[hasil]} cancelLabel="Kembali" tone={hasil === "sah" ? "primary" : "negative"} confirmDisabled={wajib && !alasan.trim() ? "Tulis alasannya" : undefined} onConfirm={async () => { await jalan(alasan); onJadi(`${JADI[hasil]}: ${nama}.`); }}>
            <IsianPanjang label="Alasan" required={wajib} help={hasil === "sah" && sendiri ? "Wajib diisi karena Anda sendiri yang mengusulkannya." : undefined} maks={300} nilai={alasan} onUbah={setAlasan} />
        </DialogIsian>
    );
}
