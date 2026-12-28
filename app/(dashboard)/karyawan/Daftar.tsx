/*
 * Tujuan: Daftar karyawan (owner Q343, Q345, Q354): cari, saring menurut keadaan dan bagian, pengingat kontrak dan dokumen, dan mendaftarkan orang yang tidak punya kode Accurate.
 * Caller: ./Karyawan. Dependensi: GET ?bagian=karyawan, POST daftarkan /api/karyawan. Main Functions: Daftar (default), FormOrang. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { FilterBar, FormField, useLoad } from "@/components/fiori/interactive";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { IKATAN, type Ikatan } from "@/lib/hr/aturan";
import type { Ingat, daftarAkun, isiKaryawan } from "@/lib/hr/lihat";
import { tanggalWita } from "@/lib/tampil";
import { Pilih, Tulis, tindak, useKaryawan, uuid, type Dasar, type Hak } from "./bersama";

type Isi = Awaited<ReturnType<typeof isiKaryawan>> & { hariIni: string; hak: Hak };
type Satu = Isi["rows"][number];
const KEADAAN = { bekerja: "Masih bekerja", kurang: "Data kerjanya belum lengkap", akan: "Akan mulai", keluar: "Sudah keluar" } as const;
type Keadaan = keyof typeof KEADAAN;
const kurang = (k: Satu) => k.bekerja && (!k.ikatan || !k.jabatan || !k.atasan);
const cocok = (k: Satu, x: Keadaan) => (x === "bekerja" ? k.bekerja : x === "kurang" ? kurang(k) : x === "akan" ? k.akanMulai : !k.bekerja && !k.akanMulai);
const lencana = (k: Satu) => (k.akanMulai ? <StatusBadge tone="info">Mulai {tanggalWita(k.mulai)}</StatusBadge> : !k.bekerja ? <StatusBadge tone="neu">Keluar {tanggalWita(k.selesai)}</StatusBadge> : k.ikatan ? <StatusBadge tone="pos">{IKATAN[k.ikatan]}</StatusBadge> : <StatusBadge tone="warn">Status belum diisi</StatusBadge>);
export default function Daftar({ kabar, jaga, buka }: Dasar) {
    const [load, ulang] = useKaryawan<Isi>({ bagian: "karyawan" }), d = load.data, [cari, setCari] = useState(""), [keadaan, setKeadaan] = useState<Keadaan | "">("bekerja"), [bagian, setBagian] = useState(""), [baru, setBaru] = useState(false);
    const q = cari.trim().toUpperCase(), rows = (d?.rows ?? []).filter((k) => (!keadaan || cocok(k, keadaan)) && (!bagian || k.bagian === bagian) && (!q || [k.nama, k.nomor, ...k.kode, k.jabatan].some((x) => x.toUpperCase().includes(q)))), { tampil, lagi } = useSebagian(rows, `${q}|${keadaan}|${bagian}`);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Karyawan" />;
    const daftarBagian = [...new Set(d.rows.map((k) => k.bagian).filter(Boolean))].sort(), belum = d.rows.filter(kurang).length, reset = () => { setCari(""); setKeadaan(""); setBagian(""); }, tambah = d.hak.kelola ? <Button onClick={() => setBaru(true)}>Daftarkan karyawan</Button> : undefined, lihat = (k: { id: string }) => buka({ bagian: "karyawan", id: k.id });
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Karyawan" />
            {d.belumCocok > 0 && <MessageStrip tone="info" title={`${angka(d.belumCocok)} kode salesman di Accurate belum dicocokkan dengan orangnya.`}>{d.hak.kelola ? <span className="fi-btnrow fi-btnrow--teks"><Button onClick={() => buka({ bagian: "cocokkan" })}>Cocokkan sekarang</Button></span> : "Petugas HRD yang mencocokkannya."}</MessageStrip>}
            <Pengingat rows={d.ingat} buka={lihat} />
            <FilterBar title="Karyawan" activeCount={Number(keadaan !== "") + Number(bagian !== "")} onReset={reset} actions={tambah}
                search={<FormField label="Cari">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" placeholder="Nama, nomor, atau kode Accurate" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField>}
                fields={<><Pilih label="Keadaan" wajib={false} kosong="Semua" isi={Object.entries(KEADAAN)} nilai={keadaan} onUbah={(v) => setKeadaan(v as Keadaan | "")} /><Pilih label="Bagian kerja" wajib={false} kosong="Semua bagian" isi={daftarBagian.map((b) => [b, b] as const)} nilai={bagian} onUbah={setBagian} /></>}
                chips={[...(keadaan ? [{ label: KEADAAN[keadaan], onRemove: () => setKeadaan("") }] : []), ...(bagian ? [{ label: bagian, onRemove: () => setBagian("") }] : [])]} />
            {belum > 0 && keadaan !== "kurang" && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={() => setKeadaan("kurang")}>{angka(belum)} orang belum lengkap status kerja, jabatan, atau atasannya</Button></span>}
            <ResponsiveTable title="Daftar karyawan" count={rows.length} rows={tampil} rowKey={(k) => k.id}
                empty={d.rows.length ? { title: "Tidak ada yang cocok", message: "Ubah kata yang dicari atau hapus filternya.", action: <Button onClick={reset}>Hapus filter</Button> } : { title: "Belum ada karyawan yang terdaftar", message: "Mulai dari kode salesman di Accurate, lalu daftarkan orang kantor, gudang, dan pengemudi satu per satu.", action: tambah }}
                columns={[
                    { key: "nama", header: "Nama", cell: (k) => <><a href={`/karyawan?bagian=karyawan&id=${k.id}`} onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); lihat(k); }}>{k.nama}</a><div className="fi-small fi-muted">{k.nomor}</div></> },
                    { key: "jabatan", header: "Jabatan", cell: (k) => (k.jabatan ? <>{k.jabatan}<div className="fi-small fi-muted">{k.bagian}</div></> : <span className="fi-muted">Belum diisi</span>) },
                    { key: "divisi", header: "Divisi", secondary: true, cell: (k) => k.divisi.join(", ") || <span className="fi-muted">Belum diisi</span> },
                    { key: "atasan", header: "Atasan", secondary: true, cell: (k) => k.atasan || <span className="fi-muted">Belum diisi</span> },
                    { key: "kode", header: "Kode Accurate", secondary: true, cell: (k) => <span className="fi-kode">{k.kode.join(", ")}</span> },
                    { key: "keadaan", header: "Status", cell: lencana },
                ]}
                mobileItem={(k) => <ListItem nama={k.nama} title={[k.jabatan || "Jabatan belum diisi", k.divisi.join(", ")].filter(Boolean).join(", ")} meta={k.nomor} badge={lencana(k)} href={`/karyawan?bagian=karyawan&id=${k.id}`} onClick={() => lihat(k)} />} />
            {lagi}
            {baru && <FormOrang jaga={jaga} onTutup={() => setBaru(false)} onJadi={(id, x) => { setBaru(false); jaga.isian(false); buka({ bagian: "karyawan", id }); kabar(x); }} />}
        </div>
    );
}
const sisaTeks = (n: number) => (n < 0 ? `Lewat ${-n} hari` : n === 0 ? "Hari ini" : `${n} hari lagi`);
function Pengingat({ rows, buka }: { rows: Ingat[]; buka: (k: { id: string }) => void }) {
    const [semua, setSemua] = useState(false), tampil = semua ? rows : rows.slice(0, 5);
    if (!rows.length) return null;
    return (
        <Section title="Segera berakhir" subtitle={`${angka(rows.length)} kontrak, masa percobaan, atau dokumen`}>
            <ul style={POLOS}>{tampil.map((r, i) => <Baris key={`${r.karyawanId}${i}`} judul={r.nama} ket={`${r.jenis === "ikatan" ? IKATAN[r.judul as Ikatan] : r.judul} berakhir ${tanggalWita(r.tanggal)}`} lencana={<span className="fi-btnrow fi-btnrow--teks"><StatusBadge tone={r.sisa < 0 ? "neg" : r.sisa <= 30 ? "warn" : "neu"}>{sisaTeks(r.sisa)}</StatusBadge><Button variant="tertiary" aria-label={`Buka profil ${r.nama}`} onClick={() => buka({ id: r.karyawanId })}>Buka profil</Button></span>} />)}</ul>
            {rows.length > 5 && <span className="fi-btnrow fi-btnrow--teks" style={{ padding: "8px 18px" }}><Button variant="tertiary" onClick={() => setSemua(!semua)}>{semua ? "Tampilkan 5 saja" : `Tampilkan ${angka(rows.length)}`}</Button></span>}
        </Section>
    );
}
export type OrangLama = { id: string; nama: string; noHp: string; userId: string | null; nomorMesin: string | null; versi: string };
/** Tanpa `lama` = mendaftarkan orang yang tidak punya kode di Accurate (kantor, gudang, pengemudi). */
export function FormOrang({ lama, jaga, onTutup, onJadi }: { lama?: OrangLama; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: (id: string, teks: string) => void }) {
    const semula = { nama: lama?.nama ?? "", noHp: lama?.noHp ?? "", userId: lama?.userId ?? "", nomorMesin: lama?.nomorMesin ?? "" }, [f, setF] = useState(semula), [id] = useState(() => lama?.id ?? uuid()), [akun] = useLoad(bacaAkun);
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={lama ? "Ubah data karyawan" : "Daftarkan karyawan"} description={lama ? undefined : "Untuk orang yang tidak punya kode salesman di Accurate. Yang punya kode didaftarkan di bagian Cocokkan kode."} confirmLabel={lama ? "Simpan perubahan" : "Daftarkan"} confirmDisabled={!f.nama.trim() ? "Isi namanya" : undefined}
            onConfirm={async () => { const r = await tindak(lama ? "ubah" : "daftarkan", { id, nama: f.nama, noHp: f.noHp, userId: f.userId || null, ...(lama ? { nomorMesin: f.nomorMesin, versi: lama.versi } : { kode: [] }) }); onJadi(id, lama ? "Data karyawan tersimpan." : `${f.nama.trim()} terdaftar dengan nomor ${String(r.nomor)}. Lanjutkan dengan masa kerja dan jabatannya.`); }}>
            <Tulis label="Nama lengkap" maks={120} nilai={f.nama} onUbah={(nama) => setF({ ...f, nama })} />
            <Isian><Tulis label="Nomor ponsel" wajib={false} mode="tel" maks={30} nilai={f.noHp} onUbah={(noHp) => setF({ ...f, noHp })} />{lama && <Tulis label="Nomor di mesin absensi" wajib={false} maks={40} nilai={f.nomorMesin} onUbah={(nomorMesin) => setF({ ...f, nomorMesin })} />}</Isian>
            <PilihAkun akun={akun.data} galat={akun.status === "galat"} pemilik={lama?.id} nilai={f.userId} onUbah={(userId) => setF({ ...f, userId })} />
        </DialogIsian>
    );
}
export type Akun = Awaited<ReturnType<typeof daftarAkun>>[number];
export const bacaAkun = () => baca("/api/karyawan?bagian=akun", (j) => j.rows as Akun[], "Daftar akun gagal dimuat.");
const PilihAkun = ({ akun, galat, pemilik, nilai, onUbah }: { akun?: Akun[]; galat: boolean; pemilik?: string; nilai: string; onUbah: (v: string) => void }) => <Pilih label="Akun aplikasi" wajib={false} kosong="Tidak punya akun" help={galat ? "Daftar akun gagal dimuat. Tutup lalu buka lagi." : akun ? "Diperlukan supaya orangnya bisa absen dan mengajukan cuti sendiri." : "Memuat daftar akun."} isi={(akun ?? []).filter((x) => !x.karyawanId || x.karyawanId === pemilik).map((x) => [x.id, x.nama] as const)} nilai={nilai} onUbah={onUbah} />;
