/*
 * Tujuan: Isian yang dipakai menyusun alur dan langkah bersama: memilih petugas menurut jabatan, bagian, atau grup, dan satu langkah beserta pilihan hasilnya (owner Q814-Q819).
 * Caller: ./{Susun,Berulang}. Dependensi: lib/alur/aturan. Main Functions: PilihPetugas, SatuLangkah, langkahBaru, keIsi, dariIsi. Side Effects: tidak ada.
 */
"use client";

import type { Dispatch } from "react";
import { Catatan, Pilih, Tulis, daftarIsi, uuid } from "@/app/(dashboard)/karyawan/bersama";
import { IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button } from "@/components/fiori/core";
import { BATAS_ALUR as B, PETUGAS, TUNGGU, namaPetugas, petugasSah, punyaDaftar, type JenisPetugas, type Langkah, type Tunggu } from "@/lib/alur/aturan";
import { MENIT_HARI } from "@/lib/kasus/aturan";

export type Pilihan = Record<"jabatan" | "bagian" | "grup", { id: string; nama: string }[]>;
export type IsiPetugas = { jenis: string; id: string; nama: string };
export type IsiHasil = { kunci: string; nama: string; ke: string[]; tutup: boolean };
/** `sebut` = sebutan petugasnya di prosedur tertulis yang belum cocok dengan daftar. */
export type IsiLangkah = { kode: string; nama: string; tugas: string; petugas: IsiPetugas; jam: string; tunggu: Tunggu["jenis"]; n: string; hasil: IsiHasil[]; bersama: Langkah["bersama"]; sebut: string };

export const KOSONG_PETUGAS: IsiPetugas = { jenis: "", id: "", nama: "" }, BANTU_JAM = `Satu hari kerja dihitung ${MENIT_HARI / 60} jam.`;
export const petugasKurang = (p: IsiPetugas) => !p.jenis || (petugasSah(p.jenis) && punyaDaftar(p.jenis) && !p.id);
export const hasilBaru = (nama = "", ke: string[] = [], tutup = false): IsiHasil => ({ kunci: uuid(), nama, ke, tutup });
export const langkahBaru = (x: Partial<IsiLangkah> = {}): IsiLangkah => ({ kode: uuid(), nama: "", tugas: "", petugas: KOSONG_PETUGAS, jam: "", tunggu: "semua", n: "", hasil: [hasilBaru("Selesai")], bersama: null, sebut: "", ...x });
export const keIsi = (l: Langkah): IsiLangkah => ({ ...l, petugas: { ...l.petugas }, jam: String(l.jam), tunggu: l.tunggu.jenis, n: l.tunggu.n ? String(l.tunggu.n) : "", hasil: l.hasil.map((h) => hasilBaru(h.nama, h.ke, h.tutup)), sebut: "" });
/** Bentuk yang dikirim dan dibaca `bacaLangkah`. Tujuan yang belum dipilih ikut terkirim sebagai teks kosong, jadi tertolak dengan keterangan. */
export const dariIsi = (l: IsiLangkah) => ({ kode: l.kode, nama: l.nama, tugas: l.tugas, petugas: l.petugas, jam: angkaIsian(l.jam), tunggu: { jenis: l.tunggu, n: angkaIsian(l.n) ?? 0 }, hasil: l.hasil.map(({ nama, ke, tutup }) => ({ nama, ke, tutup })), bersama: l.bersama });

/** Jenisnya dulu, lalu yang mana. Yang tersimpan tetapi sudah tidak ada di daftar tetap tampil supaya terlihat harus diganti. */
export function PilihPetugas<J extends string>({ label, jenis, nilai, pilihan, onUbah, help }: { label: string; jenis: readonly (readonly [J, string])[]; nilai: IsiPetugas; pilihan: Pilihan; onUbah: Dispatch<IsiPetugas>; help?: string }) {
    const j = nilai.jenis, daftar = j === "jabatan" || j === "bagian" || j === "grup" ? pilihan[j] : null, hilang = daftar && nilai.id && !daftar.some((o) => o.id === nilai.id);
    return <>
        <Pilih label={label} nilai={j} onUbah={(x) => onUbah({ jenis: x, id: "", nama: "" })} isi={jenis} help={help} />
        {daftar && <Pilih label={`${PETUGAS[j as JenisPetugas]} yang mana`} nilai={nilai.id} onUbah={(id) => onUbah({ jenis: j, id, nama: daftar.find((o) => o.id === id)?.nama ?? "" })} isi={[...daftar.map((o) => [o.id, o.nama] as const), ...(hilang ? [[nilai.id, `${nilai.nama} (sudah tidak ada)`] as const] : [])]} help={daftar.length ? undefined : "Belum ada isinya. Diisi dari data karyawan atau grup pengguna."} />}
    </>;
}
export const JENIS_PETUGAS = daftarIsi(PETUGAS) as (readonly [JenisPetugas, string])[];

const AKHIR = "#jalur", TUTUP = "#semua";
export function SatuLangkah({ l, ke, semua, pilihan, terbuka, onBuka, onUbah, onGeser, onHapus }: { l: IsiLangkah; ke: number; semua: readonly IsiLangkah[]; pilihan: Pilihan; terbuka: boolean; onBuka: () => void; onUbah: (x: Partial<IsiLangkah>) => void; onGeser: (arah: -1 | 1) => void; onHapus?: () => void }) {
    const nama = (x: IsiLangkah) => x.nama.trim() || `Langkah ${semua.indexOf(x) + 1}`, asal = semua.filter((x) => x.hasil.some((h) => h.ke.includes(l.kode))), judul = `Langkah ${ke}`, ubahHasil = (kunci: string, x: Partial<IsiHasil>) => onUbah({ hasil: l.hasil.map((h) => (h.kunci === kunci ? { ...h, ...x } : h)) });
    const tujuan = semua.map((x) => [x.kode, x.kode === l.kode ? "Ulangi langkah ini" : `Lanjut ke ${nama(x)}`] as const);
    return (
        <fieldset className="fi-sect-in grid gap-3" style={{ border: 0, borderTop: "1px solid var(--line)", margin: 0, minWidth: 0 }}>
            <legend className="sr-only">{judul}</legend>
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "6px 16px" }}>
                <div style={{ flex: "1 1 200px", minWidth: 0, overflowWrap: "anywhere" }}><b>{ke}. {l.nama.trim() || "Belum bernama"}</b>{!terbuka && <div className="fi-small fi-muted">{petugasKurang(l.petugas) ? "Petugasnya belum dipilih" : namaPetugas(l.petugas as Langkah["petugas"])}{l.jam && `, paling lama ${l.jam} jam kerja`}</div>}</div>
                <span className="fi-btnrow fi-btnrow--teks">
                    <Button variant="tertiary" aria-expanded={terbuka} aria-label={`${terbuka ? "Tutup" : "Ubah"} langkah ${ke}`} onClick={onBuka}>{terbuka ? "Tutup" : "Ubah"}</Button>
                    {ke > 1 && <Button variant="tertiary" aria-label={`Naikkan langkah ${ke}`} onClick={() => onGeser(-1)}>Naikkan</Button>}
                    {ke < semua.length && <Button variant="tertiary" aria-label={`Turunkan langkah ${ke}`} onClick={() => onGeser(1)}>Turunkan</Button>}
                    {onHapus && <Button variant="tertiary" aria-label={`Hapus langkah ${ke}`} onClick={onHapus}>Hapus</Button>}
                </span>
            </div>
            {terbuka && <>
                <div className="grid gap-3 sm:grid-cols-2"><Tulis label={`Nama langkah ${ke}`} nilai={l.nama} onUbah={(x) => onUbah({ nama: x })} maks={B.nama} help="Pakai kata kerja, misalnya Periksa dokumen." /><Tulis label="Batas waktu (jam kerja)" nilai={l.jam} onUbah={(jam) => onUbah({ jam })} mode="numeric" maks={4} help={BANTU_JAM} /></div>
                <div className="grid gap-3 sm:grid-cols-2"><PilihPetugas label="Dikerjakan oleh" jenis={JENIS_PETUGAS} nilai={l.petugas} pilihan={pilihan} onUbah={(petugas) => onUbah({ petugas })} help={l.sebut && petugasKurang(l.petugas) ? `Di prosedurnya tertulis "${l.sebut}".` : undefined} /></div>
                <IsianPanjang label="Yang harus dikerjakan" required nilai={l.tugas} onUbah={(tugas) => onUbah({ tugas })} maks={B.tugas} />
                {(asal.length > 1 || l.tunggu === "jumlah") && <div className="grid gap-3 sm:grid-cols-2"><Pilih label="Kapan langkah ini dibuka" nilai={l.tunggu} onUbah={(x) => onUbah({ tunggu: x as Tunggu["jenis"] })} kosong="" isi={daftarIsi(TUNGGU).filter(([k]) => asal.length > 2 || k !== "jumlah" || l.tunggu === "jumlah")} help={asal.length ? `Dituju ${asal.map(nama).join(", ")}.` : undefined} />{l.tunggu === "jumlah" && <Tulis label="Berapa langkah yang cukup" nilai={l.n} onUbah={(n) => onUbah({ n })} mode="numeric" maks={2} />}</div>}
                <div className="grid gap-3" role="group" aria-label={`Pilihan hasil langkah ${ke}`}>
                    <div><b>Pilihan hasil</b><Catatan>Petugas memilih salah satu saat menyelesaikan langkah ini. Tulis hasil yang biasa lebih dulu.</Catatan></div>
                    {l.hasil.map((h, i) => (
                        <div key={h.kunci} className="grid gap-3 sm:grid-cols-2" style={{ borderTop: i ? "1px solid var(--line)" : undefined, paddingTop: i ? 12 : 0 }}>
                            <Tulis label={`Hasil ${i + 1}`} nilai={h.nama} onUbah={(x) => ubahHasil(h.kunci, { nama: x })} maks={B.namaHasil} help="Misalnya Lengkap, Ditolak, atau Kembalikan." />
                            <div className="grid gap-2">
                                <Pilih label="Sesudah itu" kosong="" nilai={h.tutup ? TUTUP : h.ke[0] ?? AKHIR} onUbah={(x) => ubahHasil(h.kunci, x === TUTUP ? { ke: [], tutup: true } : x === AKHIR ? { ke: [], tutup: false } : { ke: [x, ...h.ke.slice(1).filter((k) => k !== x)], tutup: false })} isi={[[AKHIR, "Selesai di jalur ini"], [TUTUP, "Akhiri seluruh pekerjaan"], ...tujuan]} />
                                {h.ke.slice(1).map((k, n) => <div key={k} className="grid gap-1"><Pilih label={`Bersamaan dengan itu, ke-${n + 2}`} kosong="" nilai={k} onUbah={(x) => ubahHasil(h.kunci, { ke: h.ke.map((y) => (y === k ? x : y)) })} isi={tujuan.filter(([x]) => x === k || !h.ke.includes(x))} /><span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Hapus tujuan ke-${n + 2} hasil ${i + 1}`} onClick={() => ubahHasil(h.kunci, { ke: h.ke.filter((y) => y !== k) })}>Hapus tujuan ini</Button></span></div>)}
                            </div>
                            <span className="fi-btnrow fi-btnrow--teks sm:col-span-2">{h.ke.length > 0 && h.ke.length < semua.length && <Button variant="tertiary" aria-label={`Tambah langkah bersamaan untuk hasil ${i + 1}`} onClick={() => ubahHasil(h.kunci, { ke: [...h.ke, tujuan.find(([x]) => !h.ke.includes(x) && x !== l.kode)?.[0] ?? l.kode] })}>Tambah langkah bersamaan</Button>}{l.hasil.length > 1 && <Button variant="tertiary" aria-label={`Hapus hasil ${i + 1} langkah ${ke}`} onClick={() => onUbah({ hasil: l.hasil.filter((x) => x.kunci !== h.kunci) })}>Hapus hasil</Button>}</span>
                        </div>
                    ))}
                    {l.hasil.length < B.hasil && <span className="fi-btnrow"><Button aria-label={`Tambah hasil langkah ${ke}`} onClick={() => onUbah({ hasil: [...l.hasil, hasilBaru()] })}>Tambah hasil</Button></span>}
                </div>
            </>}
        </fieldset>
    );
}
