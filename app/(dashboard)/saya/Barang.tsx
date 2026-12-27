/*
 * Tujuan: Barang di Halaman Saya (owner Q468, Q476, Q498, Q499, Q511-Q519, Q524-Q528): yang menunggu ditekan, kendaraan yang dipakai, barang yang dipegang, permintaan, laporan rusak, dan uang yang harus diganti. `kode` = satu aset dari label QR.
 * Caller: ./Saya. Dependensi: GET ?bagian=barang[&kode=], POST minta|langkahMinta|ganti|jawabSerah|lapor|langkahRusak|kendaraan /api/saya, ../umum/Isian. Main Functions: Barang (default). Side Effects: HTTP.
 */
"use client";

import { useCallback, useState } from "react";
import { DialogIsian, Isian, POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Uang, angkaUang } from "@/app/(dashboard)/gaji/bersama";
import { Catatan, Tanggal, Tulis, uuid, type Kirim } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { FormKendaraan, FormLapor, FormMinta } from "@/app/(dashboard)/umum/Isian";
import { Foto, IsianFoto, LencanaGanti, LencanaKondisi, LencanaMinta, LencanaRusak, angka, denganFoto, jml, uang } from "@/app/(dashboard)/umum/bersama";
import { Button, EmptyState, KeyValues, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, useLoad } from "@/components/fiori/interactive";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { KONDISI, type JenisCatat } from "@/lib/umum/aturan";
import type { rinciAset } from "@/lib/umum/lihat";
import type { barangSaya } from "@/lib/umum/saya";

type Isi = Awaited<ReturnType<typeof barangSaya>> & { hariIni: string };
type Aset = NonNullable<Awaited<ReturnType<typeof rinciAset>>> & { hariIni: string; petugas: boolean };
type Pegang = Isi["pegang"][number];
type Minta = Isi["minta"][number];
type Rusak = Isi["rusak"][number];
type Mobil = Isi["kendaraan"][number];
type DiTekan = { jenis: "terima"; p: Pegang } | { jenis: "sampai"; m: Minta } | { jenis: "beres"; r: Rusak };
type DiAlasan = { jenis: "tolakSerah"; p: Pegang } | { jenis: "batalMinta"; m: Minta } | { jenis: "ulang" | "batalRusak"; r: Rusak };
type Di = { jenis: "minta" } | { jenis: "lapor"; asetId?: string } | { jenis: "ganti"; m: Minta } | { jenis: "mobil"; k: Mobil; c: JenisCatat } | DiTekan | DiAlasan;
type Alat = { jaga: Jaga; kirim: Kirim; onSelesai: (t: string) => void };
const apa = (r: Pick<Rusak, "kode" | "nama" | "lokasi">) => (r.kode ? `${r.kode} ${r.nama}` : r.lokasi);
export default function Barang({ kode, jaga, kirim: kirimAsal, onSelesai, onTutupKode }: Alat & { kode: string; onTutupKode: () => void }) {
    const [load, ulang] = useLoad(useCallback(() => baca("/api/saya?bagian=barang", (j) => j as unknown as Isi, "Barang Anda gagal dimuat."), []), { pertahankan: true }), d = load.data, [di, setDi] = useState<Di | null>(null), kirim = denganFoto(kirimAsal);
    const tutup = () => setDi(null), form = { jaga, onTutup: tutup, onJadi: (t: string) => { tutup(); onSelesai(t); ulang(); } };
    const lihat = kode ? <DariLabel kode={kode} onTutup={onTutupKode} onLapor={(asetId) => setDi({ jenis: "lapor", asetId })} /> : null;
    if (!d) return <div className="grid gap-4">{lihat}<Tunggu load={load} ulang={ulang} label="Barang Anda" /></div>;
    const terima = d.pegang.filter((p) => p.status === "menunggu"), pegang = d.pegang.filter((p) => p.status === "diterima"), sampai = d.minta.filter((m) => m.status === "diserahkan" && m.jenis !== "aset"), beres = d.rusak.filter((r) => r.status === "selesai"), perlu = terima.length + sampai.length + beres.length;
    const minta = d.minta.filter((m) => !sampai.includes(m)), rusak = d.rusak.filter((r) => r.status !== "selesai"), pilihan = new Map([...d.kendaraan.map((k) => [k.asetId, `${k.kode} ${k.plat}`] as const), ...pegang.map((p) => [p.asetId, `${p.kode} ${p.nama}`] as const)]);
    const bisaGanti = (m: Minta) => (m.statusBeli === "disetujui" || m.statusBeli === "datang") && m.nilai !== null && m.nilai > m.diganti;
    return (
        <div className="grid gap-4">
            {lihat}
            <Tunggu load={load} ulang={ulang} label="Barang Anda" />
            {d.terdaftar && <span className="fi-btnrow"><Button variant="primary" onClick={() => setDi({ jenis: "minta" })}>Minta barang atau jasa</Button><Button onClick={() => setDi({ jenis: "lapor" })}>Laporkan kerusakan</Button></span>}
            {perlu > 0 && <Section title="Perlu Anda tekan" subtitle={angka(perlu)}><ul style={POLOS}>
                {terima.map((p) => <Baris key={p.id} judul={`${p.kode} ${p.nama}`} ket={`Diserahkan ${p.dari || p.oleh}, ${waktuWita(p.pada)} WITA`}><Catatan>{[`Kondisi ${KONDISI[p.kondisi].toLowerCase()}`, p.kelengkapan && `kelengkapan ${p.kelengkapan}`, p.km !== null && `${angka(p.km)} km`, p.bbm && `BBM ${p.bbm}`, p.kembali && `dipinjam sampai ${tanggalWita(p.kembali)}`].filter(Boolean).join(", ")}</Catatan>{p.ket && <Catatan>{p.ket}</Catatan>}<span className="fi-btnrow fi-btnrow--teks"><Button aria-label={`Terima ${p.kode}`} onClick={() => setDi({ jenis: "terima", p })}>Terima</Button><Button variant="tertiary" aria-label={`Tidak sesuai ${p.kode}`} onClick={() => setDi({ jenis: "tolakSerah", p })}>Tidak sesuai</Button><Foto id={p.fotoId} untuk={p.kode} /></span></Baris>)}
                {sampai.map((m) => <Baris key={m.id} judul={`${jml(m.jumlah, m.satuan)} ${m.nama}`} ket={`Permintaan ${m.nomor} sudah diserahkan`}>{m.ket && <Catatan>{m.ket}</Catatan>}<span className="fi-btnrow fi-btnrow--teks"><Button aria-label={`Sudah diterima ${m.nomor}`} onClick={() => setDi({ jenis: "sampai", m })}>Sudah diterima</Button>{bisaGanti(m) && <Button variant="tertiary" aria-label={`Minta uang diganti ${m.nomor}`} onClick={() => setDi({ jenis: "ganti", m })}>Minta uang diganti</Button>}</span></Baris>)}
                {beres.map((r) => <Baris key={r.id} judul={apa(r)} ket={`Perbaikan ${r.nomor} selesai`}><Catatan>{r.tindakan}</Catatan><span className="fi-btnrow fi-btnrow--teks"><Button aria-label={`Sudah beres ${r.nomor}`} onClick={() => setDi({ jenis: "beres", r })}>Sudah beres</Button><Button variant="tertiary" aria-label={`Masih rusak ${r.nomor}`} onClick={() => setDi({ jenis: "ulang", r })}>Masih rusak</Button></span></Baris>)}
            </ul></Section>}
            {d.kendaraan.length > 0 && <Section title="Kendaraan yang saya pakai"><ul style={POLOS}>{d.kendaraan.map((k) => <Baris key={k.asetId} judul={k.plat} ket={[k.nama, k.km !== null && `${angka(k.km)} km`].filter(Boolean).join(", ")} lencana={k.halangan ? <StatusBadge tone="neg">Belum boleh dipakai</StatusBadge> : k.cekHariIni ? <StatusBadge tone="pos">Sudah diperiksa hari ini</StatusBadge> : <StatusBadge tone="warn">Belum diperiksa hari ini</StatusBadge>}>
                {k.halangan && <Catatan>{k.halangan}</Catatan>}<span className="fi-btnrow fi-btnrow--teks">{([["cek", "Periksa"], ["bbm", "Catat BBM"], ["biaya", "Catat biaya"], ["kejadian", "Lapor kejadian"]] as const).map(([c, n]) => <Button key={c} variant={c === "cek" && !k.cekHariIni ? "primary" : "secondary"} aria-label={`${n} ${k.plat}`} onClick={() => setDi({ jenis: "mobil", k, c })}>{n}</Button>)}</span>
            </Baris>)}</ul></Section>}
            <Section title="Barang yang saya pegang">{pegang.length ? <ul style={POLOS}>{pegang.map((p) => <Baris key={p.id} judul={`${p.kode} ${p.nama}`} ket={[p.merek, p.seri && `seri ${p.seri}`, p.kelengkapan, p.kembali && `dipinjam sampai ${tanggalWita(p.kembali)}`].filter(Boolean).join(", ")} lencana={p.rusak ? <StatusBadge tone="warn">Dilaporkan rusak</StatusBadge> : undefined}>{!p.rusak && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Laporkan rusak ${p.kode}`} onClick={() => setDi({ jenis: "lapor", asetId: p.asetId })}>Laporkan rusak</Button></span>}</Baris>)}</ul> : <EmptyState title="Belum ada barang perusahaan atas nama Anda" message="Barang yang diserahkan petugas umum tampil di sini sesudah Anda menekan Terima." />}</Section>
            {minta.length > 0 && <Section title="Permintaan saya"><ul style={POLOS}>{minta.map((m) => <Baris key={m.id} judul={`${jml(m.jumlah, m.satuan)} ${m.nama}`} ket={`${m.nomor}, dibutuhkan ${tanggalWita(m.sebelum)}`} lencana={<LencanaMinta s={m.status} />}>{m.ket && <Catatan>{m.ket}</Catatan>}{(m.status === "diajukan" || bisaGanti(m)) && <span className="fi-btnrow fi-btnrow--teks">{bisaGanti(m) && <Button variant="tertiary" aria-label={`Minta uang diganti ${m.nomor}`} onClick={() => setDi({ jenis: "ganti", m })}>Minta uang diganti</Button>}{m.status === "diajukan" && <Button variant="tertiary" aria-label={`Batalkan ${m.nomor}`} onClick={() => setDi({ jenis: "batalMinta", m })}>Batalkan</Button>}</span>}</Baris>)}</ul></Section>}
            {rusak.length > 0 && <Section title="Laporan rusak saya"><ul style={POLOS}>{rusak.map((r) => <Baris key={r.id} judul={apa(r)} ket={[r.nomor, waktuWita(r.pada) + " WITA"].join(", ")} lencana={<LencanaRusak s={r.status} />}><Catatan>{r.gejala}</Catatan>{r.status === "ditangani" && <Catatan>Dikerjakan {r.pelaksana}{r.janji ? `, diperkirakan selesai ${tanggalWita(r.janji)}` : ""}.</Catatan>}{r.tutupKet && <Catatan>{r.tutupKet}</Catatan>}{r.status === "dilapor" && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Batalkan ${r.nomor}`} onClick={() => setDi({ jenis: "batalRusak", r })}>Batalkan</Button></span>}</Baris>)}</ul></Section>}
            {d.ganti.length > 0 && <Section title="Uang saya yang diganti"><ul style={POLOS}>{d.ganti.map((g) => <Baris key={g.id} judul={uang(g.nilai)} ket={`${g.untuk}. Nota ${g.notaNo}, ${tanggalWita(g.tanggal)}`} lencana={<LencanaGanti s={g.status} />}>{(g.buktiNo || g.putusKet) && <Catatan>{[g.buktiNo && `Bukti ${g.buktiNo}`, g.putusKet].filter(Boolean).join(". ")}</Catatan>}</Baris>)}</ul></Section>}
            {di?.jenis === "minta" && <FormMinta barang={d.barang} hariIni={d.hariIni} kirim={kirim} {...form} />}
            {di?.jenis === "lapor" && <FormLapor aset={[...pilihan]} awal={di.asetId} kirim={kirim} {...form} />}
            {di?.jenis === "mobil" && <FormKendaraan asetId={di.k.asetId} nama={di.k.plat} jenis={di.c} cek={d.cek} km={di.k.km} bolehGanti={d.terdaftar} hariIni={d.hariIni} kirim={kirim} {...form} />}
            {di?.jenis === "ganti" && <Ganti m={di.m} hariIni={d.hariIni} kirim={kirim} {...form} />}
            {(di?.jenis === "tolakSerah" || di?.jenis === "ulang" || di?.jenis === "batalMinta" || di?.jenis === "batalRusak") && <Beralasan di={di} kirim={kirim} {...form} />}
            <Tekan di={di?.jenis === "terima" || di?.jenis === "sampai" || di?.jenis === "beres" ? di : null} kirim={kirim} onTutup={tutup} onJadi={form.onJadi} />
        </div>
    );
}
/** Tindakan tanpa isian: cukup ditekan sekali lagi. */
function Tekan({ di, kirim, onTutup, onJadi }: { di: DiTekan | null; kirim: Kirim; onTutup: () => void; onJadi: (t: string) => void }) {
    const x = !di ? null : "p" in di ? { judul: `Terima ${di.p.kode} ${di.p.nama}?`, ket: "Barangnya tercatat atas nama Anda sampai dikembalikan. Tekan Tidak sesuai bila kondisi atau kelengkapannya berbeda.", tombol: "Terima", kerja: () => kirim("jawabSerah", { id: di.p.id, jawab: "terima", ket: "" }), jadi: `${di.p.kode} sudah atas nama Anda.` }
        : "m" in di ? { judul: `${jml(di.m.jumlah, di.m.satuan)} ${di.m.nama} sudah diterima?`, ket: "Permintaannya selesai sesudah ini.", tombol: "Sudah diterima", kerja: () => kirim("langkahMinta", { id: di.m.id, langkah: "terima", ket: "" }), jadi: `${di.m.nomor} selesai.` }
        : { judul: `${apa(di.r)} sudah beres?`, ket: "Laporannya ditutup sesudah ini.", tombol: "Sudah beres", kerja: () => kirim("langkahRusak", { id: di.r.id, langkah: "setuju", ket: "" }), jadi: `${di.r.nomor} ditutup.` };
    return <ConfirmDialog open={x !== null} onClose={onTutup} title={x?.judul ?? ""} description={x?.ket} cancelLabel="Kembali" confirmLabel={x?.tombol ?? "Simpan"} onConfirm={async () => { if (!x) return; await x.kerja(); onJadi(x.jadi); }} />;
}
function Beralasan({ di, kirim, jaga, onTutup, onJadi }: Bentuk & { di: DiAlasan; kirim: Kirim }) {
    const [ket, setKet] = useState("");
    const x = "p" in di ? { judul: `${di.p.kode} tidak sesuai?`, isian: "Yang tidak sesuai", tombol: "Kirim", kerja: () => kirim("jawabSerah", { id: di.p.id, jawab: "tolak", ket }), jadi: "Petugas umum menerima catatan Anda." }
        : "m" in di ? { judul: `Batalkan permintaan ${di.m.nomor}?`, isian: "Alasan", tombol: "Batalkan permintaan", kerja: () => kirim("langkahMinta", { id: di.m.id, langkah: "batal", ket }), jadi: `${di.m.nomor} dibatalkan.` }
        : di.jenis === "ulang" ? { judul: `${apa(di.r)} masih rusak?`, isian: "Yang masih rusak", tombol: "Kirim", kerja: () => kirim("langkahRusak", { id: di.r.id, langkah: "ulang", ket }), jadi: `${di.r.nomor} dibuka lagi.` } : { judul: `Batalkan laporan ${di.r.nomor}?`, isian: "Alasan", tombol: "Batalkan laporan", kerja: () => kirim("langkahRusak", { id: di.r.id, langkah: "batal", ket }), jadi: `${di.r.nomor} dibatalkan.` };
    return <DialogIsian jaga={jaga} terisi={ket !== ""} open onClose={onTutup} title={x.judul} cancelLabel="Kembali" tone={x.tombol === "Kirim" ? "primary" : "negative"} confirmLabel={x.tombol} confirmDisabled={ket.trim() ? undefined : `Isi ${x.isian.toLowerCase()}`} onConfirm={async () => { await x.kerja(); onJadi(x.jadi); }}><IsianPanjang label={x.isian} required baris={3} maks={300} nilai={ket} onUbah={setKet} /></DialogIsian>;
}
/** Uang sendiri hanya diganti untuk pembelian yang sudah disetujui, paling banyak sebesar yang disetujui (Q476). */
function Ganti({ m, hariIni, kirim, jaga, onTutup, onJadi }: Bentuk & { m: Minta; hariIni: string; kirim: Kirim }) {
    const sisa = (m.nilai ?? 0) - m.diganti, [id] = useState(uuid), [tanggal, setTanggal] = useState(hariIni), [notaNo, setNota] = useState(""), [isi, setIsi] = useState(""), [ket, setKet] = useState(""), [foto, setFoto] = useState<File | null>(null), nilai = angkaUang(isi);
    const kurang = !tanggal || tanggal > hariIni ? "Isi tanggal notanya" : !notaNo.trim() ? "Isi nomor notanya" : !nilai ? "Isi jumlahnya" : nilai > sisa ? `Yang disetujui tinggal ${uang(sisa)}` : !foto ? "Lampirkan foto notanya" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={tanggal !== hariIni || notaNo !== "" || isi !== "" || ket !== "" || foto !== null} open onClose={onTutup} title="Minta uang Anda diganti" description={`${m.nomor} ${m.nama}. Paling banyak ${uang(sisa)}.`} confirmLabel="Kirim ke Finance" confirmDisabled={kurang} onConfirm={async () => { await kirim("ganti", { id, mintaId: m.id, tanggal, notaNo, nilai, ket }, foto); onJadi("Penggantian terkirim ke Finance."); }}>
            <Isian><Tanggal label="Tanggal nota" sampai={hariIni} nilai={tanggal} onUbah={setTanggal} /><Uang label="Jumlah yang dibayar" nilai={isi} onUbah={setIsi} /></Isian>
            <Tulis label="Nomor nota" maks={60} help="Tidak bernomor? Tulis nama toko dan jamnya." nilai={notaNo} onUbah={setNota} /><IsianFoto label="Foto nota" wajib berkas={foto} onUbah={setFoto} /><IsianPanjang label="Catatan" maks={300} nilai={ket} onUbah={setKet} />
        </DialogIsian>
    );
}
/** Dibuka dari label QR di barangnya. Yang bukan pemakainya hanya diberi tahu kodenya. */
function DariLabel({ kode, onTutup, onLapor }: { kode: string; onTutup: () => void; onLapor: (asetId: string) => void }) {
    const [load, ulang] = useLoad(useCallback(() => baca(`/api/saya?${new URLSearchParams({ bagian: "barang", kode })}`, (j) => j as unknown as Aset, "Label ini gagal dibuka."), [kode])), d = load.data, lagi = d?.rusak.find((r) => r.status === "dilapor" || r.status === "ditangani"), akhir = d?.serah.find((p) => p.status === "diterima");
    if (!d) return <Section title={`Label ${kode}`}><div className="fi-sect-in">{load.status === "galat" ? <><MessageStrip tone="info">{load.error}</MessageStrip><span className="fi-btnrow"><Button onClick={ulang}>Coba lagi</Button><Button variant="tertiary" onClick={onTutup}>Tutup</Button></span></> : <Tunggu load={load} ulang={ulang} label="Label" />}</div></Section>;
    return (
        <Section title={`${d.aset.kode} ${d.aset.nama}`} subtitle={<LencanaKondisi s={d.aset.kondisi} />} actions={<Button variant="tertiary" onClick={onTutup}>Tutup</Button>}><div className="fi-sect-in">
            {d.halangan && <MessageStrip tone="warn" title="Belum boleh dipakai.">{d.halangan}</MessageStrip>}
            <KeyValues align="start" items={[["Pemegang", akhir?.ke ?? "Petugas umum"], ["Tempat", d.aset.lokasi || "Belum diisi"], ["Merek dan seri", [d.aset.merek, d.aset.seri].filter(Boolean).join(", ") || "Belum diisi"], ["Kelengkapan", d.aset.kelengkapan || "Belum diisi"], ...(lagi ? [["Kerusakan", `${lagi.nomor}: ${lagi.gejala}`] as [string, string]] : [])]} />
            <span className="fi-btnrow">{!lagi && !d.petugas && <Button onClick={() => onLapor(d.aset.id)}>Laporkan rusak</Button>}{d.petugas && <a className="fi-btn fi-btn--secondary" href={`/umum?bagian=aset&id=${d.aset.id}`}>Buka di Urusan Umum</a>}<Foto id={d.aset.fotoId} untuk={d.aset.kode} /></span>
        </div></Section>
    );
}
