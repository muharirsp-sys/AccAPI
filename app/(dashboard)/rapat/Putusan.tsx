/*
 * Tujuan: Satu keputusan rapat beserta tindakannya (owner Q770-Q773): dilaporkan penanggung jawabnya, diperiksa ketua, dipindah, dibatalkan, dan dinilai dampaknya.
 * Caller: ./Rinci, ./Tugas. Dependensi: POST keputusan /api/rapat, GET ?bagian=isian. Main Functions: DaftarPutusan. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Catatan, PilihOrang, Tanggal } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, StatusBadge, type Tone } from "@/components/fiori/core";
import type { KeadaanKeputusan } from "@/lib/rapat/aturan";
import type { BarisPutusan } from "@/lib/rapat/lihat";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { tindak, useRapat, type DataIsian } from "./bersama";

const LENCANA: Record<KeadaanKeputusan, [Tone, string]> = { terlambat: ["neg", "Terlambat"], jalan: ["info", "Dikerjakan"], lapor: ["warn", "Menunggu diperiksa"], selesai: ["pos", "Selesai"], evaluasi: ["warn", "Saatnya dinilai dampaknya"], batal: ["neu", "Dibatalkan"] };
type Langkah = "lapor" | "selesai" | "kembali" | "batal" | "ubah" | "dampak";
/** [tombol, judul, pertanyaan, tombol kirim, pesan berhasil] */
const BENTUK: Record<Langkah, [string, string, string, string, string]> = {
    lapor: ["Laporkan hasil", "Laporkan hasilnya", "Hasil dan buktinya", "Kirim laporan", "Laporan dikirim ke ketua rapat."], selesai: ["Terima hasilnya", "Terima hasil ini?", "Catatan pemeriksaan", "Terima", "Keputusan dinyatakan selesai."], kembali: ["Kembalikan", "Kembalikan ke penanggung jawab", "Yang masih kurang", "Kembalikan", "Dikembalikan ke penanggung jawabnya."],
    batal: ["Batalkan", "Batalkan keputusan ini?", "Alasan", "Batalkan keputusan", "Keputusan dibatalkan."], ubah: ["Pindahkan atau mundurkan", "Ubah penanggung jawab atau batas waktu", "Alasan", "Simpan perubahan", "Penanggung jawab dan batas waktunya diperbarui."], dampak: ["Catat dampaknya", "Dampak setelah dijalankan", "Dampaknya, beserta angkanya bila ada", "Simpan dampak", "Dampaknya dicatat."],
};
const bisa = (k: BarisPutusan): Langkah[] => (k.status === "jalan" ? [...(k.milik ? ["lapor" as const] : []), ...(k.memeriksa ? ["ubah" as const, "batal" as const] : [])] : k.status === "lapor" ? (k.memeriksa ? ["selesai", "kembali", "batal"] : []) : k.keadaan === "evaluasi" && (k.memeriksa || k.milik) ? ["dampak"] : []);
/** `dari` = tuliskan asal rapatnya, untuk daftar yang mencampur beberapa rapat. */
export function DaftarPutusan({ rows, dari = false, jaga, onSelesai, label }: { rows: readonly BarisPutusan[]; dari?: boolean; jaga: Jaga; onSelesai: (teks: string) => void; label: string }) {
    const [di, setDi] = useState<{ k: BarisPutusan; langkah: Langkah } | null>(null);
    return <>
        <ul style={POLOS} aria-label={label}>{rows.map((k) => { const [nada, teks] = LENCANA[k.keadaan], tombol = bisa(k); return (
            <Baris key={k.id} judul={`${dari ? "" : `${k.urut}. `}${k.isi}`} ket={`${k.pic}, batas waktu ${tanggalWita(k.batas)}${dari ? `. ${k.nomor} ${k.judul}` : ""}`} lencana={<StatusBadge tone={nada}>{teks}</StatusBadge>}>
                {k.ukuran && <Catatan>Ukuran keberhasilan: {k.ukuran}</Catatan>}
                {k.dukungan && <Catatan>Dukungan yang diperlukan: {k.dukungan}</Catatan>}
                {k.hasil && <Catatan>Hasil{k.laporPada ? `, dilaporkan ${waktuWita(k.laporPada)} WITA` : ""}: {k.hasil}</Catatan>}
                {k.periksaKet && <Catatan>{k.status === "jalan" ? "Dikembalikan" : k.status === "batal" ? "Dibatalkan" : "Diperiksa"} {k.periksa}: {k.periksaKet}</Catatan>}
                {k.evaluasi && !k.dampak && k.status !== "batal" && <Catatan>Dampaknya dinilai {tanggalWita(k.evaluasi)}</Catatan>}
                {k.dampak && <Catatan>Dampak, dicatat {k.dampakOleh}: {k.dampak}</Catatan>}
                {tombol.length > 0 && <span className="fi-btnrow fi-btnrow--teks">{tombol.map((t, i) => <Button key={t} variant={i ? "tertiary" : "secondary"} aria-label={`${BENTUK[t][0]}: ${k.isi}`} onClick={() => setDi({ k, langkah: t })}>{BENTUK[t][0]}</Button>)}</span>}
            </Baris>); })}</ul>
        {di && <Langkahnya {...di} jaga={jaga} onTutup={() => setDi(null)} onJadi={(t) => { setDi(null); onSelesai(t); }} />}
    </>;
}
function Langkahnya({ k, langkah, jaga, onTutup, onJadi }: Bentuk & { k: BarisPutusan; langkah: Langkah }) {
    const [, judul, tanya, kirim, jadi] = BENTUK[langkah], awal = langkah === "lapor" ? k.hasil : "", [ket, setKet] = useState(awal), [picId, setPic] = useState(k.picId), [batas, setBatas] = useState(k.batas), sendiri = langkah === "selesai" && k.milik, perlu = langkah !== "selesai" || sendiri;
    const kurang = perlu && ket.trim().length < 5 ? (langkah === "lapor" ? "Tulis hasilnya" : langkah === "dampak" ? "Tulis dampaknya" : "Tulis penjelasannya") : langkah === "ubah" && (!picId || !batas) ? "Pilih penanggung jawab dan batas waktunya" : langkah === "ubah" && picId === k.picId && batas === k.batas ? "Belum ada yang diubah" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={ket !== awal || picId !== k.picId || batas !== k.batas} open onClose={onTutup} title={judul} confirmLabel={kirim} cancelLabel="Kembali" tone={langkah === "batal" ? "negative" : "primary"} confirmDisabled={kurang} onConfirm={async () => { await tindak("keputusan", { id: k.id, langkah, ket, ...(langkah === "ubah" ? { picId, batas } : {}) }); onJadi(jadi); }}>
            <div className="grid gap-3">
                <div style={{ overflowWrap: "anywhere" }}><b>{k.isi}</b><div className="fi-small fi-muted">{k.pic}, batas waktu {tanggalWita(k.batas)}</div></div>
                {(langkah === "selesai" || langkah === "kembali" || langkah === "dampak") && k.ukuran && <Catatan>Ukuran keberhasilan: {k.ukuran}</Catatan>}
                {(langkah === "selesai" || langkah === "kembali" || langkah === "dampak") && <Catatan>Hasil: {k.hasil}</Catatan>}
                {langkah === "ubah" && <Pindah nilai={picId} onUbah={setPic} batas={batas} onBatas={setBatas} sampai={k.evaluasi ?? undefined} />}
                <IsianPanjang label={tanya} required={perlu} nilai={ket} onUbah={setKet} baris={3} maks={1000} help={sendiri ? "Anda sendiri yang mengerjakannya, jadi buktinya harus ditulis." : undefined} />
            </div>
        </DialogIsian>
    );
}
function Pindah({ nilai, onUbah, batas, onBatas, sampai }: { nilai: string; onUbah: (v: string) => void; batas: string; onBatas: (v: string) => void; sampai?: string }) {
    const [load, ulang] = useRapat<DataIsian>({ bagian: "isian" });
    return load.data ? <Isian><PilihOrang label="Penanggung jawab" orang={load.data.akun} nilai={nilai} onUbah={onUbah} /><Tanggal label="Batas waktu" nilai={batas} onUbah={onBatas} dari={load.data.hariIni} sampai={sampai} /></Isian> : <Tunggu load={load} ulang={ulang} label="Pilihan" />;
}
