/*
 * Tujuan: Form jadwal rapat: jenis, waktu, tempat atau ruangan, ketua, notulis, peserta, dan agendanya (owner Q764, Q765).
 * Caller: ./Daftar, ./Rinci. Dependensi: GET ?bagian=isian, POST simpan /api/rapat. Main Functions: Jadwal (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { beda } from "@/app/(dashboard)/gaji/bersama";
import { DialogIsian, Isian, POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Pilih, PilihOrang, Tanggal, Tulis, bulat, daftarIsi, uuid } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button } from "@/components/fiori/core";
import { BATAS_RAPAT, JENIS_RAPAT, type Agenda, type JenisRapat } from "@/lib/rapat/aturan";
import type { IsiRapat } from "@/lib/rapat/lihat";
import { hariIniWita, waktuWita } from "@/lib/tampil";
import { tindak, useRapat, waktuRapat, type DataIsian } from "./bersama";

type Rapat = IsiRapat["rapat"];
type Alat = { jaga: Jaga; onTutup: () => void; onJadi: (teks: string, id: string) => void };
const jamDari = (iso: string) => waktuWita(iso).slice(11).replace(".", ":");
/** Isi `simpan` dari rapat yang sudah ada, supaya mengubah satu hal tidak menghapus yang lain. */
export const kirimanRapat = (r: Rapat) => ({ id: r.id, versi: r.versi, jenis: r.jenis, judul: r.judul, principal: r.kodePrincipal, mulai: r.mulai, menit: r.menit, ruangId: r.ruangId, tempat: r.ruangId ? "" : r.tempat, ketuaId: r.ketuaId, notulisId: r.notulisId, peserta: r.peserta.map((p) => p.id), tamu: r.tamu, agenda: r.agenda });
/** `rapat` + `berikut` = jadwal baru dengan peserta yang sama; `rapat` saja = mengubah jadwalnya. */
/** `ketua` = yang membuka ini ketua rapatnya. */
export default function Jadwal({ rapat, berikut, ketua, ...alat }: Alat & { rapat?: Rapat; berikut?: string; ketua?: boolean }) {
    const [load, ulang] = useRapat<DataIsian>({ bagian: "isian" });
    return load.data ? <Form d={load.data} rapat={rapat} berikut={berikut} ketua={ketua} {...alat} /> : <DialogIsian jaga={alat.jaga} terisi={false} open onClose={alat.onTutup} title="Jadwal rapat" confirmLabel="Simpan" cancelLabel="Kembali" confirmDisabled="Pilihannya belum dimuat" onConfirm={() => {}}><Tunggu load={load} ulang={ulang} label="Pilihan" /></DialogIsian>;
}
function Form({ d, rapat, berikut, ketua, jaga, onTutup, onJadi }: Alat & { d: DataIsian; rapat?: Rapat; berikut?: string; ketua?: boolean }) {
    const ubah = berikut === undefined ? rapat : undefined, kenal = new Set(d.akun.map((x) => x.id)), tetap = Boolean(ubah && !ketua && kenal.has(ubah.ketuaId)), [id] = useState(() => ubah?.id ?? uuid()), [semula] = useState(() => ({ jenis: rapat?.jenis ?? "", principal: rapat?.kodePrincipal ?? "", judul: rapat?.judul ?? "", tanggal: berikut !== undefined ? (berikut >= d.hariIni ? berikut : "") : (rapat ? hariIniWita(new Date(rapat.mulai)) : ""), jam: rapat ? jamDari(rapat.mulai) : "", menit: String(rapat?.menit ?? 60), tempat: rapat?.ruangId && d.ruang.some((r) => r.id === rapat.ruangId) ? `ruang:${rapat.ruangId}` : "lain", lain: rapat && !rapat.ruangId ? rapat.tempat : "", ketuaId: rapat?.ketuaId ?? "", notulisId: rapat?.notulisId ?? "", /* Rapat baru hanya mengundang akun yang masih aktif. */ peserta: rapat?.peserta.map((p) => p.id).filter((x) => ubah || kenal.has(x)) ?? [], tamu: rapat?.tamu ?? "", agenda: (ubah?.agenda ?? []) as Agenda[] }));
    const [f, setF] = useState(semula), [butir, setButir] = useState(""), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), menit = bulat(f.menit), mulai = f.tanggal && f.jam ? `${f.tanggal}T${f.jam}:00+08:00` : "", nama = new Map([...rapat?.peserta ?? [], ...d.akun].map((x) => [x.id, x.nama])), lain = f.peserta.filter((x) => x !== f.ketuaId && x !== f.notulisId), ruang = d.ruang.find((r) => `ruang:${r.id}` === f.tempat), orang = new Set([f.ketuaId, f.notulisId, ...lain].filter(Boolean)).size;
    // Agenda yang sudah diketik tetapi belum ditekan Tambah ikut tersimpan.
    const agenda = butir.trim() ? [...f.agenda, { judul: butir.trim(), ref: "" }] : f.agenda, kurang = !f.jenis ? "Pilih jenis rapatnya" : f.jenis === "principal" && !f.principal ? "Pilih principalnya" : !f.judul.trim() ? "Isi judulnya" : !mulai ? "Isi tanggal dan jamnya" : !menit || menit < 5 || menit > BATAS_RAPAT.menit ? "Lamanya 5 sampai 720 menit" : !f.ketuaId ? "Pilih ketuanya" : !f.notulisId ? "Pilih notulisnya" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula) || butir !== ""} open onClose={onTutup} title={ubah ? `Ubah jadwal ${ubah.nomor}` : rapat ? "Jadwalkan rapat berikutnya" : "Jadwalkan rapat"} confirmLabel="Simpan jadwal" cancelLabel="Kembali" confirmDisabled={kurang}
            onConfirm={async () => {
                const h = await tindak("simpan", { id, ...(ubah ? { versi: ubah.versi } : {}), jenis: f.jenis, principal: f.jenis === "principal" ? f.principal : "", judul: f.judul, mulai, menit, ruangId: ruang?.id ?? null, tempat: f.lain, ketuaId: f.ketuaId, notulisId: f.notulisId, peserta: lain, tamu: f.tamu, agenda }) as { nomor: string };
                onJadi(`${h.nomor} ${ubah ? "diubah" : "dijadwalkan"}, ${waktuRapat({ mulai: new Date(mulai).toISOString(), menit: menit! })}.`, id);
            }}>
            <div className="grid gap-3">
                <Isian><Pilih label="Jenis rapat" nilai={f.jenis} onUbah={(jenis) => ada({ jenis: jenis as JenisRapat })} isi={daftarIsi(JENIS_RAPAT)} />{f.jenis === "principal" && <Pilih label="Principal" nilai={f.principal} onUbah={(principal) => ada({ principal })} isi={d.principal.map((p) => [p.kode, p.nama] as const)} />}</Isian>
                <Tulis label="Judul" maks={BATAS_RAPAT.judul} nilai={f.judul} onUbah={(judul) => ada({ judul })} />
                <Isian><Tanggal label="Tanggal" nilai={f.tanggal} onUbah={(tanggal) => ada({ tanggal })} /><Tulis label="Mulai (WITA)" tipe="time" nilai={f.jam} onUbah={(jam) => ada({ jam })} /></Isian>
                <Isian><Tulis label="Lama (menit)" mode="numeric" maks={3} nilai={f.menit} onUbah={(x) => ada({ menit: x })} />{d.ruang.length > 0 && <Pilih label="Ruangan" wajib={false} kosong="" nilai={f.tempat} onUbah={(tempat) => ada({ tempat })} isi={[["lain", "Tempat lain"], ...d.ruang.map((r) => [`ruang:${r.id}`, `${r.nama}${r.kapasitas ? `, ${r.kapasitas} orang` : ""}`] as const)]} help={ruang ? ruang.kapasitas && orang > ruang.kapasitas ? `Pesertanya ${orang} orang, lebih banyak dari daya tampungnya.` : "Ruangannya ikut dipesan." : undefined} />}</Isian>
                {!ruang && <Tulis label="Tempat" wajib={false} maks={BATAS_RAPAT.tempat} nilai={f.lain} onUbah={(x) => ada({ lain: x })} />}
                <Isian><PilihOrang label="Ketua" orang={tetap ? d.akun.filter((x) => x.id === f.ketuaId) : d.akun} nilai={f.ketuaId} onUbah={(ketuaId) => ada({ ketuaId })} help={tetap ? "Hanya ketuanya yang bisa menunjuk ketua lain." : undefined} /><PilihOrang label="Notulis" orang={d.akun} nilai={f.notulisId} onUbah={(notulisId) => ada({ notulisId })} /></Isian>
                <div className="grid gap-1">
                    <PilihOrang label="Tambah peserta" wajib={false} kosong="Pilih nama" orang={d.akun.filter((x) => !f.peserta.includes(x.id) && x.id !== f.ketuaId && x.id !== f.notulisId)} nilai="" onUbah={(x) => x && ada({ peserta: [...f.peserta, x] })} />
                    {lain.length > 0 && <ul style={POLOS} aria-label="Peserta">{lain.map((x) => <li key={x} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}><span style={{ overflowWrap: "anywhere", minWidth: 0 }}>{nama.get(x) ?? x}</span><Button variant="tertiary" aria-label={`Keluarkan ${nama.get(x) ?? x}`} onClick={() => ada({ peserta: f.peserta.filter((y) => y !== x) })}>Keluarkan</Button></li>)}</ul>}
                </div>
                <Tulis label="Tamu dari luar" wajib={false} maks={BATAS_RAPAT.tamu} nilai={f.tamu} onUbah={(tamu) => ada({ tamu })} help="Yang tidak punya akun, misalnya orang principal." />
                <div className="grid gap-1">
                    <Tulis label="Tambah agenda" wajib={false} maks={BATAS_RAPAT.butir} nilai={butir} onUbah={setButir} />
                    <span className="fi-btnrow"><Button disabled={!butir.trim() || f.agenda.length >= BATAS_RAPAT.agenda} disabledReason={butir.trim() ? `Paling banyak ${BATAS_RAPAT.agenda} agenda` : "Tulis agendanya dulu"} onClick={() => { ada({ agenda: [...f.agenda, { judul: butir.trim(), ref: "" }] }); setButir(""); }}>Tambah ke agenda</Button></span>
                    {f.agenda.length > 0 && <ol style={POLOS} aria-label="Agenda">{f.agenda.map((x, i) => <li key={`${i}-${x.judul}`} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}><span style={{ overflowWrap: "anywhere", minWidth: 0 }}>{i + 1}. {x.judul}</span><Button variant="tertiary" aria-label={`Hapus agenda ${x.judul}`} onClick={() => ada({ agenda: f.agenda.filter((_, j) => j !== i) })}>Hapus</Button></li>)}</ol>}
                </div>
                <Catatan>Hanya ketua, notulis, dan peserta yang bisa membuka rapat ini.</Catatan>
            </div>
        </DialogIsian>
    );
}
