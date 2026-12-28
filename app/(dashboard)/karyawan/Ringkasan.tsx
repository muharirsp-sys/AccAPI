/*
 * Tujuan: Ringkasan organisasi satu bulan (owner Q406, Q440, Q441): jumlah orang, posisi kosong, permintaan karyawan, kehadiran, lembur beserta sebabnya, pelatihan, keluar masuk, yang hampir habis masa berlakunya, dan biaya tenaga kerja bagi yang berizin.
 * Caller: ./Karyawan. Dependensi: GET ?bagian=ringkasan /api/karyawan. Main Functions: Ringkasan (default). Side Effects: HTTP baca.
 */
"use client";

import { useState } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, angka, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, DaftarNilai, KeyValues, ListItem, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { namaBulan } from "@/lib/gaji/aturan";
import { IKATAN, SEBAB_LEMBUR, type Ikatan } from "@/lib/hr/aturan";
import type { Ringkasan as Data } from "@/lib/hr/ringkasan";
import { hariIniWita, tanggalWita } from "@/lib/tampil";
import { Catatan, Pilih, useKaryawan, type Dasar, type Hak } from "./bersama";

type Isi = Data & { hariIni: string; hak: Hak };
type Satu = Data["rows"][number];
const jam = (menit: number) => `${angka(Math.round((menit / 60) * 10) / 10)} jam`, latih = (r: Satu) => (r.wajib ? `${angka(r.lulus)} dari ${angka(r.wajib)}` : "-");
const bulanLalu = (kini: string) => Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(Number(kini.slice(0, 4)), Number(kini.slice(5, 7)) - 1 - i, 1)).toISOString().slice(0, 7));
export default function Ringkasan({ buka }: Pick<Dasar, "buka">) {
    const [kini] = useState(hariIniWita), [bulan, setBulan] = useState(kini.slice(0, 7)), [load, ulang] = useKaryawan<Isi>({ bagian: "ringkasan", bulan }), d = load.data;
    const pilih = <div style={{ maxWidth: 360 }}><Pilih label="Bulan" wajib={false} kosong="" isi={bulanLalu(kini).map((b) => [b, namaBulan(b)] as const)} nilai={bulan} onUbah={(b) => { if (b) setBulan(b); }} /></div>;
    if (!d) return <div className="grid gap-4">{pilih}<Tunggu load={load} ulang={ulang} label="Ringkasan" /></div>;
    const kosong = d.kosong.reduce((n, p) => n + p.posisi - p.isi, 0), minta = (x: Data["butuh"]["diajukan"]) => (x ? `${angka(x.orang)} orang, ${angka(x.permintaan)} permintaan${x.mendesak ? `, ${angka(x.mendesak)} mendesak` : ""}` : "Tidak ada"), masuk = d.ganti.reduce((n, g) => n + g.masuk, 0), keluar = d.ganti.reduce((n, g) => n + g.keluar, 0), orang = d.biaya?.reduce((n, b) => n + b.orang, 0) ?? 0;
    return (
        <div className="grid gap-4">
            {pilih}
            <Tunggu load={load} ulang={ulang} label="Ringkasan" />
            <Section title={`Karyawan per ${tanggalWita(d.sampai)}`}><div className="fi-sect-in"><KeyValues align="start" items={[["Bekerja", `${angka(d.orang)} orang`], ["Posisi kosong", kosong ? `${angka(kosong)} orang di ${angka(d.kosong.length)} jabatan` : "Tidak ada"], ["Menunggu persetujuan", minta(d.butuh.diajukan)], ["Sedang dicari", minta(d.butuh.dicari)], ["Keluar 12 bulan terakhir", `${angka(keluar)} orang${d.pergantian === null ? "" : `, ${angka(d.pergantian)}% dari jumlah karyawan`}`]]} />{d.pergantian === null && <Catatan>Persentase pergantian baru bisa dihitung sesudah ada data karyawan setahun sebelumnya.</Catatan>}</div></Section>
            <ResponsiveTable title={`Per bagian, ${namaBulan(d.bulan)}`} count={d.rows.length} rows={d.rows} rowKey={(r) => r.bagian} empty={{ title: "Belum ada karyawan yang terdaftar", message: "Angkanya terkumpul sendiri dari data karyawan.", action: <Button onClick={() => buka({ bagian: "karyawan" })}>Buka daftar karyawan</Button> }}
                columns={[{ key: "bagian", header: "Bagian", cell: (r) => r.bagian }, { key: "orang", header: "Orang", align: "end", cell: (r) => angka(r.orang) }, { key: "hadir", header: "Hari hadir", align: "end", cell: (r) => angka(r.hadir) }, { key: "telat", header: "Terlambat", align: "end", cell: (r) => `${angka(r.telat)} kali` }, { key: "absen", header: "Cuti, izin, sakit", align: "end", cell: (r) => `${angka(r.absen)} hari` }, { key: "belum", header: "Tanpa catatan", align: "end", cell: (r) => `${angka(r.belum)} hari` }, { key: "lembur", header: "Lembur", align: "end", cell: (r) => (r.lembur ? jam(r.lembur) : "-") }, { key: "latih", header: "Pelatihan wajib lulus", align: "end", secondary: true, cell: latih }]}
                mobileItem={(r) => <ListItem nama={r.bagian} amount={`${angka(r.orang)} orang`} title={`Hadir ${angka(r.hadir)} hari, terlambat ${angka(r.telat)} kali`} meta={[`Cuti, izin, sakit ${angka(r.absen)} hari`, r.belum && `tanpa catatan ${angka(r.belum)} hari`, r.lembur && `lembur ${jam(r.lembur)}`, r.wajib && `pelatihan wajib lulus ${latih(r)}`].filter(Boolean).join(", ")} />} />
            {(d.lembur.length > 0 || d.lemburBelumSelesai > 0) && <Section title="Lembur dan sebabnya" subtitle={d.lemburBelumSelesai ? `${angka(d.lemburBelumSelesai)} lembur belum dikonfirmasi jamnya dan belum dihitung` : undefined}>
                {d.saran.length > 0 && <ul style={POLOS}>{d.saran.map((s) => <Baris key={s.bagian} judul={s.bagian} ket={jam(s.menit)} lencana={<StatusBadge tone={s.proses ? "warn" : "info"}>{s.proses ? "Betulkan cara kerja" : "Pertimbangkan tambah orang"}</StatusBadge>}><span>{s.kalimat}</span></Baris>)}</ul>}
                {d.lembur.length > 0 && <div className="fi-sect-in"><DaftarNilai label="Lembur per bagian dan sebab" items={d.lembur.map((l) => ({ key: `${l.bagian}${l.sebab}`, nama: l.bagian || "Bagian belum diisi", ket: SEBAB_LEMBUR[l.sebab], nilai: jam(l.menit), ketNilai: `${angka(l.kali)} kali` }))} /></div>}
            </Section>}
            {d.kosong.length > 0 && <Section title="Posisi kosong"><div className="fi-sect-in"><DaftarNilai label="Posisi kosong" items={d.kosong.map((p) => ({ key: `${p.bagian}${p.jabatan}`, nama: p.jabatan, ket: p.bagian, nilai: `Kurang ${angka(p.posisi - p.isi)}`, ketNilai: `terisi ${angka(p.isi)} dari ${angka(p.posisi)}` }))} /></div></Section>}
            <Section title="Masuk dan keluar" subtitle={`12 bulan sampai ${namaBulan(d.bulan)}`}><div className="fi-sect-in">{masuk + keluar === 0 ? <Catatan>Belum ada yang tercatat masuk atau keluar.</Catatan> : <DaftarNilai label="Masuk dan keluar per bulan" items={d.ganti.filter((g) => g.masuk || g.keluar).reverse().map((g) => ({ key: g.bulan, nama: namaBulan(g.bulan), nilai: `${angka(g.masuk)} masuk, ${angka(g.keluar)} keluar` }))} />}</div></Section>
            {d.dekat.length > 0 && <Section title="Habis dalam 60 hari" subtitle="Kontrak, masa percobaan, dan dokumen"><ul style={POLOS}>{d.dekat.map((x) => <Baris key={`${x.karyawanId}${x.jenis}${x.judul}${x.tanggal}`} judul={x.nama} ket={`${x.jenis === "ikatan" ? IKATAN[x.judul as Ikatan] ?? x.judul : x.judul}, ${tanggalWita(x.tanggal)}`} lencana={<StatusBadge tone={x.sisa < 0 ? "neg" : x.sisa <= 14 ? "warn" : "neu"}>{x.sisa < 0 ? `Lewat ${-x.sisa} hari` : x.sisa === 0 ? "Hari ini" : `${x.sisa} hari lagi`}</StatusBadge>}><span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Buka ${x.nama}`} onClick={() => buka({ bagian: "karyawan", id: x.karyawanId })}>Buka</Button></span></Baris>)}</ul></Section>}
            {d.biaya && <Section title="Biaya tenaga kerja" subtitle={d.biaya.length ? `${angka(orang)} orang, dari gaji ${namaBulan(d.bulan)} yang sudah disetujui` : undefined}><div className="fi-sect-in">{!d.biaya.length ? <Catatan>Gaji {namaBulan(d.bulan)} belum disetujui.</Catatan> : <DaftarNilai label="Biaya tenaga kerja per bagian" items={[...d.biaya.map((b) => ({ key: b.bagian, nama: b.bagian, ket: `${angka(b.orang)} orang`, nilai: uang(b.hasil + b.beban), ketNilai: b.beban ? `termasuk ${uang(b.beban)} tanggungan perusahaan` : undefined })), { key: "jumlah", nama: <b>Jumlah</b>, nilai: uang(d.biaya.reduce((n, b) => n + b.hasil + b.beban, 0)) }]} />}</div></Section>}
        </div>
    );
}
