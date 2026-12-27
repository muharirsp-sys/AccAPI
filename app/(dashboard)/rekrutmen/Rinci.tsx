/*
 * Tujuan: Satu permintaan karyawan (owner Q405, Q406, Q409, Q410): isinya, persetujuannya, ukuran yang dipakai menilai, dan kandidatnya.
 * Caller: ./Rekrutmen. Dependensi: GET ?bagian=butuh, POST langkah|kandidat /api/rekrutmen. Main Functions: Rinci (default), FormKandidat. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Uang, angkaUang } from "@/app/(dashboard)/gaji/bersama";
import { Catatan, IsianBerkas, Pilih, Tanggal, Tulis, uuid } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, KeyValues, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { ASAL, alurButuh, type LangkahButuh } from "@/lib/rekrutmen/aturan";
import { tanggalWita } from "@/lib/tampil";
import { IsiUraian, LencanaButuh, LencanaKandidat, rataTeks, tindak, useRekrutmen, type IsiButuh, type IsiKandidat } from "./bersama";

export default function Rinci({ id, kabar, jaga, onKembali, onKandidat, onUraian }: { id: string; kabar: (t: string) => void; jaga: Jaga; onKembali: () => void; onKandidat: (id: string) => void; onUraian: () => void }) {
    const [load, ulang] = useRekrutmen<IsiButuh>({ bagian: "butuh", id }), d = load.data, [di, setDi] = useState<LangkahButuh | "kandidat" | null>(null), tutup = () => setDi(null), jadi = (t: string) => { setDi(null); kabar(t); ulang(); };
    const b = d?.butuh, berjalan = d?.kandidat.filter((k) => k.status === "berjalan").length ?? 0, diterima = d?.kandidat.filter((k) => k.status === "diterima").length ?? 0, bisa = (l: LangkahButuh) => d && alurButuh({ status: d.butuh.status, berjalan: 0 }, l, d.pihak, "x") === null;
    return (
        <div className="grid gap-4">
            <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={onKembali}>Kembali ke daftar permintaan</Button></span>
            <Tunggu load={load} ulang={ulang} label="Permintaan karyawan" />
            {d && b && <>
                <Section title={`${b.jumlah} ${b.jabatan}`} subtitle={b.nomor} actions={<LencanaButuh status={b.status} />}>
                    <div className="fi-sect-in" style={{ gap: 12 }}>
                        <KeyValues align="start" items={[["Dibutuhkan sebelum", <>{tanggalWita(b.sebelum)}{b.mendesak && <> <StatusBadge key="m" tone="warn">Mendesak</StatusBadge></>}</>], ["Diajukan", `${b.olehNama}, ${tanggalWita(b.pada)}`], ["Sudah diterima", `${diterima} dari ${b.jumlah} orang`], ...(b.anggaran !== null ? [["Anggaran gaji", `${uang(b.anggaran)} per orang sebulan`] as [string, string]] : []), ...(b.putusNama ? [[b.status === "batal" ? "Dibatalkan" : b.status === "ditolak" ? "Ditolak" : "Disetujui", `${b.putusNama}, ${tanggalWita(b.putusPada)}`] as [string, string]] : [])]} />
                        <div><b>Alasan</b><p style={{ margin: 0, whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{b.alasan}</p></div>
                        <div><b>Kemampuan yang dibutuhkan</b><p style={{ margin: 0, whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{b.kemampuan}</p></div>
                        {b.putusAlasan && <Catatan>{b.putusNama}: {b.putusAlasan}</Catatan>}
                        {(bisa("setuju") || bisa("batal")) && <span className="fi-btnrow">{bisa("setuju") && <Button variant="primary" onClick={() => setDi("setuju")}>Setujui</Button>}{bisa("tolak") && <Button onClick={() => setDi("tolak")}>Tolak</Button>}{bisa("batal") && <Button variant="tertiary" disabled={berjalan > 0} disabledReason={`Masih ada ${berjalan} kandidat yang diproses`} onClick={() => setDi("batal")}>Batalkan permintaan</Button>}</span>}
                        {bisa("batal") && berjalan > 0 && <Catatan>Permintaan ini bisa dibatalkan sesudah {berjalan} kandidat yang masih diproses diputuskan.</Catatan>}
                    </div>
                </Section>
                {d.uraian ? <Section title="Uraian jabatan" subtitle="Semua kandidat dinilai dengan ukuran yang sama"><div className="fi-sect-in"><details><summary>Lihat uraian dan yang dinilai</summary><IsiUraian isi={d.uraian} /></details></div></Section>
                    : (b.status === "diajukan" || b.status === "disetujui") && <MessageStrip tone="warn" title={`Uraian jabatan ${b.jabatan} belum disahkan.`}>Kandidat baru bisa dicatat sesudah uraiannya disahkan.{(d.hak.kelola || d.hak.sahkan) && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={onUraian}>Buka uraian jabatan</Button></span>}</MessageStrip>}
                {b.status === "terpenuhi" && berjalan > 0 && <MessageStrip tone="warn" title={`${berjalan} kandidat lain belum diputuskan.`}>Permintaannya sudah terpenuhi. Kabari mereka, lalu catat tidak dilanjutkan.</MessageStrip>}
                {b.status !== "diajukan" && (b.status === "disetujui" || d.kandidat.length > 0) && <Section title="Kandidat" subtitle={d.kandidat.length ? `${berjalan} masih diproses` : undefined} actions={d.hak.kelola && b.status === "disetujui" ? <Button disabled={!d.uraian} disabledReason="Uraian jabatannya belum disahkan" onClick={() => setDi("kandidat")}>Tambah kandidat</Button> : undefined}>
                    {d.kandidat.length ? <ul style={POLOS}>{d.kandidat.map((k) => (
                        <Baris key={k.id} judul={k.nama} ket={[k.asal, `melamar ${tanggalWita(k.melamar)}`, rataTeks(k.rata).toLowerCase()].join(", ")} lencana={<LencanaKandidat status={k.status} tahap={k.tahap} />}>
                            {k.alasan && <Catatan>{k.alasan}</Catatan>}
                            <span className="fi-btnrow fi-btnrow--teks"><Button variant={k.giliran ? "secondary" : "tertiary"} aria-label={`${k.giliran ? "Proses" : "Buka"} ${k.nama}`} onClick={() => onKandidat(k.id)}>{k.giliran ? "Proses" : "Buka"}</Button></span>
                        </Baris>))}</ul> : <EmptyState title="Belum ada kandidat" message={d.hak.kelola ? "Tambahkan pelamar yang masuk, dari mana pun datangnya." : "HRD menambahkan pelamar yang masuk."} />}
                </Section>}
                {di && di !== "kandidat" && <FormLangkah langkah={di} b={b} pemohon={d.pihak.pemohon} jaga={jaga} onTutup={tutup} onJadi={jadi} />}
                {di === "kandidat" && <FormKandidat butuhId={b.id} jabatan={b.jabatan} hariIni={d.hariIni} jaga={jaga} onTutup={tutup} onJadi={jadi} />}
            </>}
        </div>
    );
}
function FormLangkah({ langkah, b, pemohon, jaga, onTutup, onJadi }: Bentuk & { langkah: LangkahButuh; b: IsiButuh["butuh"]; pemohon: boolean }) {
    const [alasan, setAlasan] = useState(""), setuju = langkah === "setuju", wajib = !setuju || pemohon, kata = { setuju: ["Setujui permintaan ini?", "HRD mulai mencari sesudah disetujui.", "Setujui", "disetujui"], tolak: ["Tolak permintaan ini?", "Pemohon melihat alasannya.", "Tolak", "ditolak"], batal: ["Batalkan permintaan ini?", "Permintaannya ditutup dan tetap tersimpan.", "Batalkan permintaan", "dibatalkan"] }[langkah];
    return (
        <DialogIsian jaga={jaga} terisi={alasan !== ""} open onClose={onTutup} title={kata[0]} description={kata[1]} facts={[["Permintaan", `${b.jumlah} ${b.jabatan}`], ["Dibutuhkan sebelum", tanggalWita(b.sebelum)]]} confirmLabel={kata[2]} cancelLabel="Kembali" tone={setuju ? "primary" : "negative"} confirmDisabled={wajib && !alasan.trim() ? "Tulis alasannya" : undefined} onConfirm={async () => { await tindak("langkah", { id: b.id, langkah, alasan }); onJadi(`Permintaan ${b.nomor} ${kata[3]}.`); }}>
            <IsianPanjang label="Alasan" required={wajib} help={setuju && pemohon ? "Wajib diisi karena ini permintaan Anda sendiri." : undefined} maks={300} nilai={alasan} onUbah={setAlasan} />
        </DialogIsian>
    );
}
export function FormKandidat({ butuhId, jabatan, hariIni, lama, jaga, onTutup, onJadi }: Bentuk & { butuhId: string; jabatan: string; hariIni: string; lama?: IsiKandidat["kandidat"] }) {
    const [semula] = useState({ nama: lama?.nama ?? "", noHp: lama?.noHp ?? "", email: lama?.email ?? "", asal: lama?.asal ?? "", melamar: lama?.melamar ?? hariIni, biaya: lama?.biaya ? String(lama.biaya) : "" }), [f, setF] = useState(semula), [berkas, setBerkas] = useState<File | null>(null), [id] = useState(() => lama?.id ?? uuid()), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), terisi = JSON.stringify(f) !== JSON.stringify(semula) || berkas !== null;
    return (
        <DialogIsian jaga={jaga} terisi={terisi} open onClose={onTutup} title={lama ? "Ubah data kandidat" : "Tambah kandidat"} description={jabatan} confirmLabel={lama ? "Simpan" : "Tambah kandidat"}
            confirmDisabled={!f.nama.trim() ? "Isi nama kandidatnya" : !f.asal ? "Pilih dari mana datangnya" : !f.melamar || f.melamar > hariIni ? "Isi tanggal melamarnya, paling lambat hari ini" : f.biaya.trim() && angkaUang(f.biaya) === null ? "Biayanya harus angka bulat" : lama && !terisi ? "Belum ada yang diubah" : undefined}
            onConfirm={async () => { await tindak("kandidat", { id, butuhId, ...f, biaya: f.biaya.trim() ? angkaUang(f.biaya) : 0 }, berkas); onJadi(lama ? `Data ${f.nama.trim()} tersimpan.` : `${f.nama.trim()} masuk daftar kandidat.`); }}>
            <Tulis label="Nama lengkap" maks={120} nilai={f.nama} onUbah={(nama) => ada({ nama })} />
            <Isian>
                <Tulis label="Nomor ponsel" wajib={false} mode="tel" maks={30} nilai={f.noHp} onUbah={(noHp) => ada({ noHp })} /><Tulis label="Email" wajib={false} maks={120} nilai={f.email} onUbah={(email) => ada({ email })} />
                <Pilih label="Datang dari" isi={ASAL.map((x) => [x, x] as const)} nilai={f.asal} onUbah={(asal) => ada({ asal })} /><Tanggal label="Tanggal melamar" sampai={hariIni} nilai={f.melamar} onUbah={(melamar) => ada({ melamar })} />
                <Uang label="Biaya mencari kandidat ini" wajib={false} help="Misalnya biaya iklan atau penyalur." nilai={f.biaya} onUbah={(biaya) => ada({ biaya })} />
            </Isian>
            <IsianBerkas label={lama?.berkas ? "Ganti berkas lamaran" : "Berkas lamaran"} berkas={berkas} onUbah={setBerkas} />
        </DialogIsian>
    );
}
