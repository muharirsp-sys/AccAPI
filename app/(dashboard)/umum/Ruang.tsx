/*
 * Tujuan: Ruangan di Urusan Umum (owner Q535-Q537, Q543): pesanan ruangan dan barang bersama, pemeriksaan tempat yang berulang, dan daftar ruangan.
 * Caller: ./Umum. Dependensi: GET ?bagian=tempat|pilihan, POST ruang|pesan|tutupPesan|cek|isiCek /api/umum, ./Tempat. Main Functions: Ruang (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { beda } from "@/app/(dashboard)/gaji/bersama";
import { Pilih, Tanggal, Tulis, bulat, uuid } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, Section, StatusBadge } from "@/components/fiori/core";
import { Lokasi } from "./Aset";
import { angka, tindak, usePilihan, useUmum, type Dasar, type IsiPilihan, type IsiTempat } from "./bersama";
import { FormIsiCek, FormPesan, SatuCek, SatuPesan, TutupPesan, type Cek, type Pesanan } from "./Tempat";

type R = IsiTempat["ruang"][number];
type Di = { jenis: "pesan" } | { jenis: "tutup"; p: Pesanan; status: "batal" | "kembali" } | { jenis: "ruang"; r?: R } | { jenis: "cek"; c?: Cek } | { jenis: "isi"; c: Cek };
export default function Ruang({ kabar, jaga }: Dasar) {
    const [load, ulang] = useUmum<IsiTempat>({ bagian: "tempat" }), [atur] = usePilihan(), d = load.data, [di, setDi] = useState<Di | null>(null);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Ruangan" />;
    const tutup = () => setDi(null), form = { jaga, onTutup: tutup, onJadi: (t: string) => { tutup(); kabar(t); ulang(); } }, kelola = d.hak.kelola, bisa = d.pilih.ruang.length + d.pilih.aset.length > 0, pesan = kelola && bisa ? <Button onClick={() => setDi({ jenis: "pesan" })}>Pesankan karyawan</Button> : undefined, daftar = kelola ? <Button onClick={() => setDi({ jenis: "ruang" })}>Daftarkan ruangan</Button> : undefined, buat = kelola ? <Button onClick={() => setDi({ jenis: "cek" })}>Buat pemeriksaan</Button> : undefined;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Ruangan" />
            <Section title="Pesanan" subtitle={d.pesanan.length ? `${angka(d.pesanan.length)} pesanan` : undefined} actions={pesan}>{d.pesanan.length ? <ul style={POLOS}>{d.pesanan.map((p) => <SatuPesan key={p.id} p={p} atur={kelola || p.milik} onTutup={(status) => setDi({ jenis: "tutup", p, status })} />)}</ul> : <EmptyState title="Belum ada pesanan" message={bisa ? "Karyawan memesan dari Halaman Saya, bagian Ruangan dan pemeriksaan." : "Daftarkan ruangan yang bisa dipesan, atau tandai asetnya di bagian Aset."} />}</Section>
            <Section title="Pemeriksaan tempat" subtitle={d.cek.length ? `${angka(d.cek.filter((c) => c.aktif && c.tanggal <= d.hariIni).length)} jatuh waktunya` : undefined} actions={d.cek.length ? buat : undefined}>{d.cek.length ? <ul style={POLOS}>{d.cek.map((c) => <SatuCek key={c.id} c={c} hariIni={d.hariIni} onIsi={kelola ? () => setDi({ jenis: "isi", c }) : undefined}>{kelola && <Button variant="tertiary" aria-label={`Ubah pemeriksaan ${c.nama}`} onClick={() => setDi({ jenis: "cek", c })}>Ubah</Button>}</SatuCek>)}</ul> : <EmptyState title="Belum ada pemeriksaan berkala" message="Misalnya alat pemadam sebulan sekali, atau kebersihan gudang seminggu sekali. Yang bermasalah menjadi laporan rusak." action={buat} />}</Section>
            <Section title="Ruangan" subtitle={d.ruang.length ? `${angka(d.ruang.filter((r) => r.aktif).length)} dipakai` : undefined} actions={d.ruang.length ? daftar : undefined}>{d.ruang.length ? <ul style={POLOS}>{d.ruang.map((r) => <Baris key={r.id} judul={r.nama} ket={[r.kapasitas && `${angka(r.kapasitas)} orang`, `${angka(r.aset)} aset`, r.pic ? `diurus ${r.pic}` : "belum ada penanggung jawabnya", r.rusak && `${angka(r.rusak)} laporan rusak`].filter(Boolean).join(", ")} lencana={!r.aktif ? <StatusBadge tone="neu">Tidak dipakai</StatusBadge> : r.bisaDipesan ? <StatusBadge tone="info">Bisa dipesan</StatusBadge> : undefined}>{r.ket && <span className="fi-small fi-muted">{r.ket}</span>}{kelola && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Ubah ruangan ${r.nama}`} onClick={() => setDi({ jenis: "ruang", r })}>Ubah</Button></span>}</Baris>)}</ul> : <EmptyState title="Belum ada ruangan yang terdaftar" message="Asetnya terhitung sendiri dari tempat yang tertulis di tiap aset." action={daftar} />}</Section>
            {di?.jenis === "pesan" && <FormPesan pilih={d.pilih} pesanan={d.pesanan} karyawan={atur.data?.karyawan ?? []} hariIni={d.hariIni} kirim={tindak} {...form} />}
            {di?.jenis === "tutup" && <TutupPesan p={di.p} status={di.status} kirim={tindak} {...form} />}
            {di?.jenis === "ruang" && <FormRuang r={di.r} p={atur.data} {...form} />}
            {di?.jenis === "cek" && <FormCek c={di.c} p={atur.data} hariIni={d.hariIni} {...form} />}
            {di?.jenis === "isi" && <FormIsiCek c={di.c} kirim={tindak} {...form} />}
        </div>
    );
}
const Pic = ({ p, nilai, onUbah, help }: { p: IsiPilihan | undefined; nilai: string; onUbah: (id: string) => void; help?: string }) => <Pilih label="Penanggung jawab" wajib={false} kosong="Belum ada" help={p?.karyawan.find((k) => k.id === nilai)?.akun === false ? "Karyawan ini belum punya akun, jadi tidak melihatnya di Halaman Saya." : help} isi={(p?.karyawan ?? []).map((k) => [k.id, k.nama] as const)} nilai={nilai} onUbah={onUbah} />;
function FormRuang({ r, p, jaga, onTutup, onJadi }: Bentuk & { r?: R; p: IsiPilihan | undefined }) {
    const [id] = useState(() => r?.id ?? uuid()), [semula] = useState({ nama: r?.nama ?? "", kapasitas: r?.kapasitas ? String(r.kapasitas) : "", picId: r?.picId ?? "", bisaDipesan: r?.bisaDipesan ?? true, ket: r?.ket ?? "", aktif: r?.aktif ?? true }), [f, setF] = useState(semula), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), kapasitas = f.kapasitas.trim() ? bulat(f.kapasitas) : null;
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title={r ? `Ubah ${r.nama}` : "Daftarkan ruangan"} confirmLabel="Simpan" confirmDisabled={!f.nama.trim() ? "Isi nama ruangannya" : f.kapasitas.trim() && !(kapasitas && kapasitas > 0 && kapasitas <= 1000) ? "Kapasitas harus jumlah orang" : r && !beda(f, semula) ? "Belum ada yang diubah" : undefined} onConfirm={async () => { await tindak("ruang", { ...f, id, baru: !r, versi: r?.diubah ?? "", kapasitas }); onJadi(`${f.nama.trim()} tersimpan.`); }}>
            <Isian><Lokasi pilihan={p} label="Nama ruangan" wajib nilai={f.nama} onUbah={(nama) => ada({ nama })} /><Tulis label="Kapasitas (orang)" wajib={false} mode="numeric" maks={4} nilai={f.kapasitas} onUbah={(x) => ada({ kapasitas: x })} /></Isian>
            <Pic p={p} nilai={f.picId} onUbah={(picId) => ada({ picId })} />
            <IsianPanjang label="Catatan" maks={600} help="Misalnya perlengkapan yang tersedia." nilai={f.ket} onUbah={(ket) => ada({ ket })} />
            <div className="grid gap-1"><label className="fi-check"><input type="checkbox" checked={f.bisaDipesan} onChange={(e) => ada({ bisaDipesan: e.target.checked })} /> Bisa dipesan karyawan</label>{r && <label className="fi-check"><input type="checkbox" checked={f.aktif} onChange={(e) => ada({ aktif: e.target.checked })} /> Masih dipakai</label>}</div>
        </DialogIsian>
    );
}
/** Satu hal tiap baris; yang sesudah titik dua adalah keadaan baiknya. */
const keButir = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean).map((x) => { const i = x.indexOf(":"); return i < 0 ? { nama: x, standar: "" } : { nama: x.slice(0, i).trim(), standar: x.slice(i + 1).trim() }; });
function FormCek({ c, p, hariIni, jaga, onTutup, onJadi }: Bentuk & { c?: Cek; p: IsiPilihan | undefined; hariIni: string }) {
    const [id] = useState(() => c?.id ?? uuid()), [semula] = useState({ nama: c?.nama ?? "", lokasi: c?.lokasi ?? "", butir: c?.butir.map((b) => (b.standar ? `${b.nama}: ${b.standar}` : b.nama)).join("\n") ?? "", tiap: c ? String(c.tiap) : "30", mulai: c?.mulai ?? hariIni, picId: c?.picId ?? "", aktif: c?.aktif ?? true }), [f, setF] = useState(semula), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), tiap = bulat(f.tiap), butir = keButir(f.butir);
    const kurang = !f.nama.trim() ? "Isi namanya" : !f.lokasi.trim() ? "Isi tempatnya" : !butir.length ? "Isi yang diperiksa" : butir.length > 40 ? "Paling banyak 40 hal" : butir.some((b) => !b.nama) ? "Ada baris tanpa nama hal yang diperiksa" : !tiap || tiap < 1 || tiap > 365 ? "Isi berapa hari sekali, 1 sampai 365" : !f.mulai ? "Isi tanggal pemeriksaan pertama" : c && !beda(f, semula) ? "Belum ada yang diubah" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title={c ? `Ubah ${c.nama}` : "Buat pemeriksaan"} confirmLabel="Simpan" confirmDisabled={kurang} onConfirm={async () => { await tindak("cek", { ...f, id, baru: !c, versi: c?.diubah ?? "", butir, tiap }); onJadi(`Pemeriksaan ${f.nama.trim()} tersimpan.`); }}>
            <Isian><Tulis label="Nama pemeriksaan" help="Misalnya Alat pemadam gudang." nilai={f.nama} onUbah={(nama) => ada({ nama })} /><Lokasi pilihan={p} wajib nilai={f.lokasi} onUbah={(lokasi) => ada({ lokasi })} /></Isian>
            <IsianPanjang label="Yang diperiksa" required baris={5} maks={9000} help="Satu hal tiap baris. Keadaan baiknya ditulis sesudah titik dua, misalnya Tekanan tabung: jarum di warna hijau." nilai={f.butir} onUbah={(x) => ada({ butir: x })} />
            <Isian><Tulis label="Berapa hari sekali" mode="numeric" maks={3} nilai={f.tiap} onUbah={(x) => ada({ tiap: x })} /><Tanggal label="Pertama kali diperiksa" nilai={f.mulai} onUbah={(mulai) => ada({ mulai })} /></Isian>
            <Pic p={p} help="Pemeriksaannya muncul di Halaman Saya orang ini saat jatuh waktunya." nilai={f.picId} onUbah={(picId) => ada({ picId })} />
            {c && <label className="fi-check"><input type="checkbox" checked={f.aktif} onChange={(e) => ada({ aktif: e.target.checked })} /> Masih dipakai</label>}
        </DialogIsian>
    );
}
