/*
 * Tujuan: Buku satu sumber dana (owner Q241-Q243, Q246): saldo, tiap dana masuk dan pemakaiannya, izin bayar saat dana kurang, dan banding laporan principal.
 * Caller: ./DanaMarketing. Dependensi: GET /api/dana?bagian=rincian, POST mutasi|batal_mutasi|izinkan|pilih_sumber, ./Laporan. Main Functions: Rincian (default), FormMutasi, Izin. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu, angkaIsian, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { IsianRupiah } from "@/app/(dashboard)/kas-bank/bersama";
import { Button, DaftarNilai, KeyValues, ListItem, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { BATAS, JENIS_MUTASI, JENIS_SUMBER, perluSetuju, type JenisMutasi } from "@/lib/dana/aturan";
import type { BarisBuku, BarisSumber, IsiRincian } from "@/lib/dana/lihat";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalWita } from "@/lib/tampil";
import FormSumber from "./FormSumber";
import Laporan from "./Laporan";
import { proyeksi, susunan } from "./Saldo";
import { TandaMasa, arah, tindak, useDana, type Dasar } from "./bersama";

const TAHAP = { tercatat: { label: "Tercatat", tone: "pos" }, cadang: { label: "Dicadangkan", tone: "info" }, rencana: { label: "Menunggu persetujuan", tone: "neu" }, batal: { label: "Dibatalkan", tone: "neu" }, abai: { label: "Tidak dihitung", tone: "neu" } } as const;
const dicoret = (x: BarisBuku) => x.tahap === "batal" || x.tahap === "abai";
const berizin = (x: BarisBuku) => x.izin !== undefined && x.kurang !== undefined && x.kurang <= x.izin.nilai + BATAS.rupiah;
export default function Rincian({ id, d, hak, hariIni, principal, kabar, jaga, buka }: Dasar & { id: string }) {
    const [load, ulang] = useDana<IsiRincian>({ bagian: "rincian", id }), r = load.data, s = r?.sumber, [catat, setCatat] = useState(false), [ubah, setUbah] = useState(false), [batal, setBatal] = useState<BarisBuku | null>(null), [izin, setIzin] = useState<BarisBuku | null>(null), [lepas, setLepas] = useState<BarisBuku | null>(null);
    const { tampil, lagi } = useSebagian(r?.buku ?? [], id), jadi = (t: string) => { ulang(); kabar(t); };
    const aksi = (x: BarisBuku) => {
        if (x.mutasi && x.tahap !== "batal") return (perluSetuju(x.mutasi) ? hak.setuju : hak.catat || hak.setuju) ? <Button variant="tertiary" onClick={() => setBatal(x)}>Batalkan</Button> : null;
        if (x.kurang && !berizin(x) && hak.setuju) return <Button onClick={() => setIzin(x)}>Izinkan bayar</Button>;
        return x.kaitan && (hak.setuju || (hak.catat && !x.terkunci)) ? <Button variant="tertiary" onClick={() => setLepas(x)}>Lepaskan</Button> : null;
    };
    const ket = (x: BarisBuku) => [x.nomor, x.ket].filter(Boolean).join(". "), kurang = (x: BarisBuku) => (x.kurang ? berizin(x) ? `Dana kurang ${rupiah(x.kurang)}, diizinkan ${x.izin!.nama}: ${x.izin!.alasan}` : `Dana kurang ${rupiah(x.kurang)}` : "");
    const Tahap = ({ x }: { x: BarisBuku }) => (x.kurang && !berizin(x) ? <StatusBadge tone="neg">Dana kurang</StatusBadge> : <StatusBadge tone={TAHAP[x.tahap].tone}>{TAHAP[x.tahap].label}</StatusBadge>);
    return (
        <div className="grid gap-4">
            <div><Button variant="tertiary" onClick={() => buka("sumber", { principal })}>Kembali ke daftar sumber dana</Button></div>
            <Tunggu load={load} ulang={ulang} label="Buku sumber dana" />
            {s && r && <>
                <Section title={s.nama} subtitle={`${s.namaPrincipal}, ${JENIS_SUMBER[s.jenis].toLowerCase()}`} actions={hak.catat || hak.setuju ? <Button onClick={() => setUbah(true)}>Ubah</Button> : undefined}>
                    <div className="fi-sect-in lg:grid-cols-2" style={{ columnGap: 40, alignItems: "start" }}>
                        <div className="grid gap-3" style={{ alignContent: "start" }}>
                            <div><span className="fi-small fi-muted">Bisa dipakai</span><p className="fi-tile-v" data-tone={s.buku.tersedia < 0 ? "neg" : undefined} style={{ margin: 0 }}>{rupiah(s.buku.tersedia)}</p></div>
                            <p className="fi-small fi-muted" style={{ margin: 0 }}>{proyeksi(s.buku)}</p>
                            <DaftarNilai label="Susunan dana" items={susunan(s.buku)} />
                        </div>
                        <KeyValues align="start" items={[["Masa pakai", <span key="m" className="grid gap-1" style={{ justifyItems: "start" }}>{`${tanggalWita(s.mulai)} sampai ${tanggalWita(s.berakhir)}`}<TandaMasa masa={s.masa} aktif={s.aktif} /></span>], ["Surat", s.bukti], ["Hanya untuk", [s.cabang, s.area, s.merek, s.program].filter(Boolean).join(", ") || "Tidak dibatasi"], ["Boleh dipindah", s.bolehPindah ? "Boleh" : "Tidak"], ...(s.ketentuan ? [["Ketentuan", s.ketentuan] as [string, string]] : [])]} />
                    </div>
                </Section>
                <Section title="Buku dana" subtitle="Dana masuk dicatat petugas dengan bukti. Pemakaian diambil dari OFF Program dan Accurate" actions={(hak.catat || hak.setuju) && s.aktif ? <Button variant="primary" onClick={() => setCatat(true)}>Catat dana</Button> : undefined}>
                    <ResponsiveTable title="Catatan" count={r.buku.length} rows={[...tampil]} rowKey={(x) => x.id}
                        columns={[{ key: "t", header: "Tanggal", cell: (x) => tanggalWita(x.tanggal) }, { key: "m", header: "Catatan", cell: (x) => <><b>{x.macam}</b><br /><span className="fi-small fi-muted" style={{ overflowWrap: "anywhere" }}>{ket(x)}</span>{x.kurang && <><br /><span className="fi-small">{kurang(x)}</span></>}</> }, { key: "o", header: "Oleh", secondary: true, cell: (x) => x.oleh },
                            { key: "k", header: "Keadaan", cell: (x) => <Tahap x={x} /> }, { key: "n", header: "Nilai", align: "end", cell: (x) => (dicoret(x) ? <s>{arah(x.nilai)}</s> : arah(x.nilai)) }, ...(hak.catat || hak.setuju ? [{ key: "a", header: "Tindakan", cell: aksi }] : [])]}
                        mobileItem={(x) => <div className="grid gap-2"><ListItem nama={x.macam} amount={arah(x.nilai)} title={ket(x)} meta={[tanggalWita(x.tanggal), x.oleh, kurang(x)].filter(Boolean).join(". ")} badge={<Tahap x={x} />} />{aksi(x) && <div className="fi-btnrow" style={{ padding: "0 12px 10px" }}>{aksi(x)}</div>}</div>}
                        empty={{ title: "Belum ada catatan", message: "Mulai dari saldo awal menurut laporan principal yang terakhir." }} />
                    {lagi}
                </Section>
                <Laporan key={r.laporan.length} s={s} laporan={r.laporan} hak={hak} hariIni={hariIni} jaga={jaga} onJadi={jadi} />
                {catat && <FormMutasi s={s} hak={hak} hariIni={hariIni} jaga={jaga} onTutup={() => setCatat(false)} onJadi={(t) => { setCatat(false); jadi(t); }} />}
                {ubah && <FormSumber awal={s} principal={s.principal} daftar={d.principal} jaga={jaga} onTutup={() => setUbah(false)} onJadi={(_, nama) => { setUbah(false); jadi(`${nama} tersimpan.`); }} />}
            </>}
            <ConfirmDialog open={batal !== null} onClose={() => setBatal(null)} title="Batalkan catatan ini?" description="Saldonya dihitung ulang tanpa catatan ini. Catatan dan alasannya tetap tersimpan." facts={batal ? [["Catatan", batal.macam], ["Bukti", batal.nomor], ["Nilai", arah(batal.nilai)]] : []} reason={{ label: "Alasannya" }} confirmLabel="Batalkan catatan" cancelLabel="Kembali" tone="negative"
                onConfirm={async (alasan) => { await tindak("batal_mutasi", { id: batal!.id, alasan }); setBatal(null); jadi("Catatan dibatalkan."); }} />
            <ConfirmDialog open={izin !== null} onClose={() => setIzin(null)} title="Izinkan pembayaran ini?" description="Finance bisa membayar pengajuan ini walaupun dananya belum cukup. Bila kekurangannya bertambah, izinnya harus diberikan lagi." facts={izin ? [["Pengajuan", izin.nomor], ["Nilai", rupiah(Math.abs(izin.nilai))], ["Dana kurang", rupiah(izin.kurang ?? 0)]] : []} reason={{ label: "Asal dana tambahan", placeholder: "Misalnya tambahan dana yang sudah disetujui principal, nomor suratnya" }} confirmLabel="Izinkan bayar" cancelLabel="Kembali"
                onConfirm={async (alasan) => { await tindak("izinkan", { kaitanId: izin!.kaitan!.id, alasan, kurang: izin!.kurang }); setIzin(null); jadi(`Pembayaran ${izin!.nomor} diizinkan.`); }} />
            <ConfirmDialog open={lepas !== null} onClose={() => setLepas(null)} title="Lepaskan dari sumber dana ini?" description="Dokumennya tidak lagi memotong dana ini, dan tampil di Sumber tiap dokumen untuk dipilih lagi." facts={lepas ? [["Dokumen", lepas.nomor], ["Nilai", arah(lepas.nilai)]] : []} confirmLabel="Lepaskan" cancelLabel="Kembali" tone="negative"
                onConfirm={async () => { const k = lepas!.kaitan!; await tindak("pilih_sumber", { jenis: k.jenis, rujukan: k.rujukan, kaitanId: k.id, sumberId: null }); setLepas(null); jadi("Dokumen dilepas dari sumber dana ini."); }} />
        </div>
    );
}

const JELAS: Record<JenisMutasi, string> = { saldo_awal: "Sisa dana pada awal hari di tanggal ini, sesuai laporan principal. Pemakaian sebelum tanggal ini tidak dihitung lagi.", masuk: "Dana baru dari principal.", kembali: "Dana yang dikembalikan atau ditarik principal.", koreksi: "Pembetulan. Pakai tanda minus bila mengurangi." };
function FormMutasi({ s, hak, hariIni, jaga, onTutup, onJadi }: { s: BarisSumber; hak: Dasar["hak"]; hariIni: string; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: (t: string) => void }) {
    const pilih = (Object.keys(JENIS_MUTASI) as JenisMutasi[]).filter((j) => (perluSetuju(j) ? hak.setuju : hak.catat || hak.setuju) && !(j === "saldo_awal" && s.buku.awal !== 0)), semula = { jenis: pilih[0], tanggal: hariIni, nilai: "", bukti: "", keterangan: "" };
    const [f, setF] = useState(semula), [id] = useState(() => crypto.randomUUID()), minus = f.nilai.trim().startsWith("-"), polos = angkaIsian(f.nilai.trim().replace(/^-/, "")), nilai = polos === null ? null : minus ? -polos : polos, koreksi = f.jenis === "koreksi";
    const jadi = nilai === null ? null : s.buku.tersedia + (f.jenis === "kembali" ? -nilai : nilai);
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title="Catat dana" description={`${s.nama}, ${s.namaPrincipal}`} confirmLabel="Simpan"
            confirmDisabled={nilai === null || nilai === 0 || (minus && !koreksi) ? "Isi nilainya" : !f.tanggal ? "Isi tanggalnya" : f.tanggal > hariIni ? "Tanggalnya melewati hari ini" : f.jenis !== "saldo_awal" && s.awalPada && f.tanggal < s.awalPada ? `Tanggalnya sebelum saldo awal, ${tanggalWita(s.awalPada)}` : !f.bukti.trim() ? "Isi nomor buktinya" : koreksi && !f.keterangan.trim() ? "Tulis alasan koreksinya" : f.jenis === "kembali" && jadi! < 0 ? "Melebihi dana yang bisa dipakai" : undefined}
            facts={[["Bisa dipakai sekarang", rupiah(s.buku.tersedia)], ["Sesudah disimpan", jadi === null ? "-" : rupiah(jadi)]]} onConfirm={async () => { await tindak("mutasi", { id, sumberId: s.id, ...f, nilai }); onJadi(`${JENIS_MUTASI[f.jenis]} ${rupiah(Math.abs(nilai!))} tersimpan.`); }}>
            <Isian>
                <FormField label="Jenis" required help={JELAS[f.jenis]}>{(a) => <select {...a} className="fi-input" value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value as JenisMutasi })}>{pilih.map((j) => <option key={j} value={j}>{JENIS_MUTASI[j]}</option>)}</select>}</FormField>
                <IsianRupiah label="Nilai (Rp)" required nilai={f.nilai} onUbah={(v) => setF({ ...f, nilai: v })} />
                <FormField label="Tanggal" required>{(a) => <input {...a} type="date" className="fi-input" max={hariIni} value={f.tanggal} onChange={(e) => setF({ ...f, tanggal: e.target.value })} />}</FormField>
                <FormField label="Nomor bukti" required help="Nota kredit, surat, atau laporan principal.">{(a) => <input {...a} className="fi-input" maxLength={200} value={f.bukti} onChange={(e) => setF({ ...f, bukti: e.target.value })} />}</FormField>
            </Isian>
            <FormField label="Keterangan" required={koreksi}>{(a) => <input {...a} className="fi-input" maxLength={500} value={f.keterangan} onChange={(e) => setF({ ...f, keterangan: e.target.value })} />}</FormField>
        </DialogIsian>
    );
}
