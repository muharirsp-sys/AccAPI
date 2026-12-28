/*
 * Tujuan: Satu aset (owner Q498-Q523): identitas dan kondisinya, serah terima, perbaikan, biayanya, dan pelepasannya; untuk kendaraan juga pemeriksaan, BBM, ban, dan kejadian.
 * Caller: ./Umum. Dependensi: GET ?bagian=rinci|pilihan, POST aset|serahkan|jawabSerah|ban|lepas|putusLepas|kendaraan|batalCatat|betulkanKm|selesaiKejadian|lapor|bukaPesan /api/umum, ./Aset, ./Isian. Main Functions: RinciAset (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Uang, angkaUang } from "@/app/(dashboard)/gaji/bersama";
import { Catatan, Pilih, Tulis, daftarIsi, uuid } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, KeyValues, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog } from "@/components/fiori/interactive";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { CARA_LEPAS, JENIS_CATAT, KELOMPOK_ASET, KONDISI, MILIK, STATUS_PEGANG, type CaraLepas, type JenisCatat } from "@/lib/umum/aturan";
import { FormAset, FormSerah } from "./Aset";
import { Foto, IsianFoto, LencanaKondisi, LencanaLepas, LencanaRusak, Riwayat, angka, kmIsian, tindak, uang, usePilihan, useUmum, type Hak, type IsiAset, type IsiRinciAset, type Satu } from "./bersama";
import { FormKendaraan, FormLapor } from "./Isian";

type D = IsiRinciAset;
type Serah = D["serah"][number];
type Lepas = D["lepas"][number];
/** Kilometer yang salah ketik: di catatan kendaraan, serah terima, atau ban yang terpasang. */
type Salah = { untuk: "catat" | "serah" | "ban" | "tempuh"; id: string; apa: string; km: number | null; /** Pemeriksaan tidak layak: kilometernya boleh dibetulkan, catatannya tidak bisa dibatalkan. */ tetap?: boolean };
type Di = { jenis: "ubah" | "serah" | "lapor" | "lepas" | "pasang" | "pesan" } | { jenis: "batalSerah"; p: Serah } | { jenis: "catat"; c: JenisCatat } | { jenis: "selesaiKejadian"; id: string; ket: string } | { jenis: "betulkan"; k: Salah } | { jenis: "lepasBan"; b: { id: string; kode: string; nama: string } } | { jenis: "putusLepas"; l: Lepas; putusan: "setuju" | "tolak" | "batal" | "selesai" };
export default function RinciAset({ id, kabar, jaga, buka, onKembali }: Satu) {
    const [load, ulang] = useUmum<D>({ bagian: "rinci", id }), [atur, ulangAtur] = usePilihan(), d = load.data, [di, setDi] = useState<Di | null>(null);
    if (!d) return load.status === "galat" ? <><Tunggu load={load} ulang={ulang} label="Aset" /><Button onClick={onKembali}>Kembali ke daftar</Button></> : <Tunggu load={load} ulang={ulang} label="Aset" />;
    const { aset: a, hak } = d, tutup = () => setDi(null), form = { jaga, onTutup: tutup, onJadi: (t: string) => { tutup(); kabar(t); ulang(); } }, habis = a.kondisi === "hilang" || a.kondisi === "dilepas", mobil = a.kelompok === "kendaraan";
    const tunggu = d.serah.find((p) => p.status === "menunggu"), akhir = d.serah.find((p) => p.status === "diterima"), pemegang = akhir?.keId ? { id: akhir.keId, nama: akhir.ke ?? "" } : null, lepas = d.lepas.find((l) => l.status === "menunggu" || l.status === "disetujui"), buka1 = hak.kelola && !habis;
    const catat = (["cek", "bbm", "biaya", "kejadian"] as const).map((c) => <Button key={c} onClick={() => setDi({ jenis: "catat", c })}>{{ cek: "Periksa kendaraan", bbm: "Catat BBM", biaya: "Catat biaya", kejadian: "Catat kejadian" }[c]}</Button>);
    return (
        <div className="grid gap-4">
            <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={onKembali}>Kembali ke daftar</Button></span>
            <Tunggu load={load} ulang={ulang} label="Aset" />
            {d.halangan && <MessageStrip tone="warn" title="Belum boleh dipakai.">{d.halangan}</MessageStrip>}
            {d.ulangan.berulang && <MessageStrip tone="warn" title={`Rusak ${angka(d.ulangan.kali)} kali dalam 180 hari.`}>{d.ulangan.hari ? `Tidak bisa dipakai ${angka(d.ulangan.hari)} hari. ` : ""}Bandingkan biaya memperbaiki terus dengan menggantinya.</MessageStrip>}
            <Section title={`${a.kode} ${a.nama}`} subtitle={<LencanaKondisi s={a.kondisi} />} actions={buka1 ? <Button onClick={() => setDi({ jenis: "ubah" })}>Ubah</Button> : undefined}>
                <div className="fi-sect-in">
                    <KeyValues align="start" items={[["Pemegang", tunggu ? `Menunggu ${tunggu.ke} menekan Terima` : pemegang?.nama ?? "Petugas umum"], ["Tempat", a.lokasi || "Belum diisi"], ...(a.plat ? [["Nomor polisi", a.plat] as [string, string]] : []), ...(a.induk ? [["Terpasang di", a.induk] as [string, string]] : []), ...(a.kelompok === "ban" ? [["Sudah menempuh", `${angka(a.kmTotal)} km${a.induk ? ", belum termasuk pemasangan yang sekarang" : ""}`] as [string, string]] : []), ["Kelompok", KELOMPOK_ASET[a.kelompok]], ["Merek dan seri", [a.merek, a.seri].filter(Boolean).join(", ") || "Belum diisi"], ["Kelengkapan", a.kelengkapan || "Belum diisi"], ["Pemilik", a.milik === "sendiri" ? MILIK.sendiri : `${MILIK[a.milik]}, ${a.pemilik}`], ["Diperoleh", [a.perolehan && tanggalWita(a.perolehan), a.pemasok, a.fakturNo && `faktur ${a.fakturNo}`].filter(Boolean).join(", ") || "Belum diisi"], ["Harga beli", uang(a.harga)], ["Dipesan bersama", a.bisaDipesan ? "Bisa, lewat Halaman Saya" : "Tidak"], ["Garansi sampai", a.garansiSampai ? `${tanggalWita(a.garansiSampai)}${a.garansiSampai < d.hariIni ? ", sudah lewat" : ""}` : "Tidak dicatat"], ["Nomor aset di Accurate", a.asetAccurate || "Belum dihubungkan"]]} />
                    {a.ket && <Catatan>{a.ket}</Catatan>}
                    {buka1 && <span className="fi-btnrow">{!tunggu && !lepas && !a.indukId && (pemegang || a.kondisi !== "rusak") && <Button variant="primary" onClick={() => setDi({ jenis: "serah" })}>{pemegang ? "Catat serah terima" : "Serahkan ke karyawan"}</Button>}<Button onClick={() => setDi({ jenis: "lapor" })}>Laporkan rusak</Button><a className="fi-btn fi-btn--secondary" href={`/api/umum/label?kode=${a.kode}`} target="_blank" rel="noreferrer">Cetak label</a><Foto id={a.fotoId} untuk={a.kode} />{a.kelompok === "ban" && !a.indukId && a.kmTotal > 0 && <Button variant="tertiary" onClick={() => setDi({ jenis: "betulkan", k: { untuk: "tempuh", id: a.id, apa: `jarak tempuh ${a.kode}`, km: a.kmTotal } })}>Betulkan jarak tempuh</Button>}{(a.bisaDipesan || (!lepas && !a.indukId && a.kondisi !== "rusak")) && <Button variant="tertiary" onClick={() => setDi({ jenis: "pesan" })}>{a.bisaDipesan ? "Tutup pemesanan" : "Buka untuk dipesan"}</Button>}{!lepas && !tunggu && <Button variant="tertiary" onClick={() => setDi({ jenis: "lepas" })}>Ajukan dilepas</Button>}</span>}
                </div>
            </Section>
            {d.lepas.length > 0 && <Section title="Pelepasan aset"><ul style={POLOS}>{d.lepas.map((l) => <SatuLepas key={l.id} l={l} hak={hak} onPutus={(putusan) => setDi({ jenis: "putusLepas", l, putusan })} />)}</ul></Section>}
            {mobil && <Kendaraan d={d} catat={buka1 ? <span className="fi-btnrow">{catat}<Button variant="tertiary" onClick={() => setDi({ jenis: "pasang" })}>Pasang ban</Button></span> : null} onSelesai={(c) => setDi({ jenis: "selesaiKejadian", id: c.id, ket: c.ket })} onLepasBan={(b) => setDi({ jenis: "lepasBan", b })} onBetulkan={(k) => setDi({ jenis: "betulkan", k })} />}
            {d.biaya && <Biaya b={d.biaya} mobil={mobil} />}
            {d.rusak.length > 0 && <Section title="Perbaikan" subtitle={`${angka(d.rusak.length)} laporan`}><ul style={POLOS}>{d.rusak.map((r) => <Baris key={r.id} judul={r.gejala} ket={[r.nomor, tanggalWita(r.mulai), r.pelaksana, "biaya" in r ? uang(Number(r.biaya)) : ""].filter(Boolean).join(", ")} lencana={<LencanaRusak s={r.status} />}><span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Buka ${r.nomor}`} onClick={() => buka({ bagian: "perbaikan", id: r.id })}>Buka laporan</Button></span></Baris>)}</ul></Section>}
            <Section title="Serah terima">{d.serah.length ? <ul style={POLOS}>{d.serah.map((p) => <SatuSerah key={p.id} p={p} batal={buka1 && p.status === "menunggu" ? () => setDi({ jenis: "batalSerah", p }) : undefined} onKm={buka1 && p.km !== null && (p.status === "menunggu" || p.status === "diterima") ? () => setDi({ jenis: "betulkan", k: { untuk: "serah", id: p.id, apa: `kilometer serah terima ${tanggalWita(p.pada)}`, km: p.km } }) : undefined} />)}</ul> : <EmptyState title="Belum pernah diserahkan" />}</Section>
            <Riwayat rows={d.jejak} title="Riwayat perubahan" />
            {di?.jenis === "ubah" && <FormAset a={a} hariIni={d.hariIni} {...form} />}
            {di?.jenis === "serah" && <FormSerah a={a} pemegang={pemegang} km={d.kmAkhir} hariIni={d.hariIni} {...form} />}
            {di?.jenis === "batalSerah" && <BatalSerah p={di.p} kode={a.kode} {...form} />}
            {di?.jenis === "lapor" && <FormLapor aset={[[a.id, `${a.kode} ${a.nama}`]]} awal={a.id} kirim={tindak} {...form} />}
            {di?.jenis === "lepas" && <FormLepas id={a.id} nama={`${a.kode} ${a.nama}`} milik={a.milik === "sendiri"} {...form} />}
            {di?.jenis === "putusLepas" && <PutusLepas l={di.l} putusan={di.putusan} nama={`${a.kode} ${a.nama}`} sendiri={di.l.olehId === hak.id} {...form} />}
            {di?.jenis === "catat" && (atur.data ? <FormKendaraan asetId={a.id} nama={a.plat ?? a.nama} jenis={di.c} cek={atur.data.setelan.cek} km={d.kmAkhir} bolehGanti={hak.karyawanId !== null} hariIni={d.hariIni} kirim={tindak} {...form} /> : <Tunggu load={atur} ulang={ulangAtur} label="Hal yang diperiksa" />)}
            {di?.jenis === "selesaiKejadian" && <SelesaiKejadian id={di.id} apa={di.ket} {...form} />}
            {di?.jenis === "betulkan" && <Betulkan k={di.k} {...form} />}
            <ConfirmDialog open={di?.jenis === "pesan"} onClose={tutup} title={a.bisaDipesan ? `Tutup pemesanan ${a.kode}?` : `Buka ${a.kode} untuk dipesan?`} description={a.bisaDipesan ? "Karyawan tidak bisa memesannya lagi." : "Semua karyawan bisa memesannya dari Halaman Saya, paling lama 14 hari sekali pesan."} cancelLabel="Kembali" confirmLabel={a.bisaDipesan ? "Tutup pemesanan" : "Buka pemesanan"} onConfirm={async () => { await tindak("bukaPesan", { id: a.id, bisaDipesan: !a.bisaDipesan }); form.onJadi(a.bisaDipesan ? `${a.kode} tidak lagi bisa dipesan.` : `${a.kode} bisa dipesan karyawan.`); }} />
            {di?.jenis === "pasang" && <PasangBan mobil={a} km={d.kmAkhir} {...form} />}
            {di?.jenis === "lepasBan" && <LepasBan b={di.b} km={d.kmAkhir} {...form} />}
        </div>
    );
}
const SatuSerah = ({ p, batal, onKm }: { p: Serah; batal?: () => void; onKm?: () => void }) => (
    <Baris judul={`${p.dari ?? "Petugas umum"} ke ${p.ke ?? "petugas umum"}`} ket={[waktuWita(p.pada) + " WITA", `dicatat ${p.oleh}`, p.kembali && `dipinjam sampai ${tanggalWita(p.kembali)}`].filter(Boolean).join(", ")} lencana={<StatusBadge tone={{ menunggu: "warn", diterima: "pos", ditolak: "neg", batal: "neu" }[p.status] as "pos"}>{STATUS_PEGANG[p.status]}</StatusBadge>}>
        <Catatan>{[`Kondisi ${KONDISI[p.kondisi].toLowerCase()}`, p.kelengkapan && `kelengkapan ${p.kelengkapan}`, p.km !== null && `${angka(p.km)} km`, p.bbm && `BBM ${p.bbm}`].filter(Boolean).join(", ")}</Catatan>{p.ket && <Catatan>{p.ket}</Catatan>}{p.jawab && <Catatan>{p.diterima}: {p.jawab}</Catatan>}
        {(p.fotoId || batal || onKm) && <span className="fi-btnrow fi-btnrow--teks"><Foto id={p.fotoId} untuk={`serah terima ${tanggalWita(p.pada)}`} />{batal && <Button variant="tertiary" onClick={batal}>Batalkan penyerahan</Button>}{onKm && <Button variant="tertiary" aria-label={`Betulkan kilometer serah terima ${tanggalWita(p.pada)}`} onClick={onKm}>Betulkan kilometer</Button>}</span>}
    </Baris>
);
function Biaya({ b, mobil }: { b: NonNullable<D["biaya"]>; mobil: boolean }) {
    return <Section title="Biaya selama ini" subtitle={uang(b.total)}><div className="fi-sect-in"><KeyValues items={[["Perbaikan", uang(b.perbaikan)], ...(mobil ? [["BBM", uang(b.bbm)], ["Parkir, tol, dan lainnya", uang(b.lain)], ["Kejadian", uang(b.kejadian)], ["Jarak yang tercatat", b.jarak === null ? "Belum ada dua catatan kilometer" : `${angka(b.jarak)} km`], ["Biaya per kilometer", b.perKm === null ? "Belum bisa dihitung" : uang(b.perKm)], ["Biaya per perjalanan", b.perJalan === null ? "Belum ada perjalanan" : `${uang(b.perJalan)} (${angka(b.perjalanan)} perjalanan)`]] as [string, string][] : [])]} /><Catatan>Dijumlahkan dari pembelian, suku cadang, dan catatan kendaraan di sini. Tidak termasuk penyusutan dan yang dibayar di luar catatan ini.</Catatan></div></Section>;
}
type Catat = D["catatan"][number];
/** Pemeriksaan, BBM, biaya, kejadian, dan ban satu kendaraan. */
function Kendaraan({ d, catat, onSelesai, onLepasBan, onBetulkan }: { d: D; catat: React.ReactNode; onSelesai: (c: Catat) => void; onLepasBan: (b: D["ban"][number]) => void; onBetulkan: (k: Salah) => void }) {
    const [jenis, setJenis] = useState<JenisCatat | "">(""), rows = d.catatan.filter((c) => !jenis || c.jenis === jenis), { tampil, lagi } = useSebagian(rows, jenis), aneh = d.bbm.filter((x) => x.periksa), tanda = new Map(d.bbm.map((x) => [x.id, x]));
    const isi = (c: Catat) => (c.jenis === "cek" ? (c.layak ? "Layak jalan" : `Tidak layak jalan: ${(c.cek ?? []).filter((x) => !x.baik).map((x) => `${x.nama} (${x.ket})`).join(", ")}`) : c.jenis === "bbm" ? `${angka(c.liter ?? 0)} liter x ${uang(c.harga)}, ${uang(c.nilai)}` : c.jenis === "biaya" ? `${c.biaya}, ${uang(c.nilai)}` : `${c.ket}${c.nilai ? `, perkiraan ${uang(c.nilai)}` : ""}`);
    return (
        <Section title="Catatan kendaraan" subtitle={d.kmAkhir === null ? "Kilometer belum pernah dicatat" : `Kilometer terakhir ${angka(d.kmAkhir)}`}>
            <div className="fi-sect-in">
                {catat}
                {aneh.length > 0 && <MessageStrip tone="info" title={`${angka(aneh.length)} pengisian BBM berbeda jauh dari biasanya.`}>Periksa nota dan kilometernya. Bisa karena salah ketik, macet, atau muatan.</MessageStrip>}
                {d.ban.length > 0 && <div><b>Ban yang terpasang</b><ul style={POLOS}>{d.ban.map((b) => <Baris key={b.id} judul={`${b.kode} ${b.nama}`} ket={`Dipasang pada ${angka(b.kmPasang)} km${d.kmAkhir !== null && d.kmAkhir > b.kmPasang ? `, sudah menempuh ${angka(d.kmAkhir - b.kmPasang)} km` : ""}`}>{catat && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Lepas ${b.kode}`} onClick={() => onLepasBan(b)}>Lepas</Button><Button variant="tertiary" aria-label={`Betulkan kilometer ${b.kode}`} onClick={() => onBetulkan({ untuk: "ban", id: b.id, apa: `kilometer ${b.kode} saat dipasang`, km: b.kmPasang })}>Betulkan kilometer</Button></span>}</Baris>)}</ul></div>}
                {d.catatan.length > 0 && <div style={{ maxWidth: 260 }}><Pilih label="Tampilkan" wajib={false} kosong="Semua catatan" isi={daftarIsi(JENIS_CATAT)} nilai={jenis} onUbah={(x) => setJenis(x as JenisCatat | "")} /></div>}
            </div>
            {rows.length ? <ul style={POLOS}>{tampil.map((c) => { const t = tanda.get(c.id), apa = `${JENIS_CATAT[c.jenis].replace(/^./, (h) => h.toLowerCase())} ${tanggalWita(c.tanggal)}`, ubah = Boolean(catat) && c.batal === null, tetap = c.jenis === "cek" && !c.layak, selesaikan = d.hak.kelola && c.jenis === "kejadian" && !c.selesai && c.batal === null; return (
                <Baris key={c.id} judul={JENIS_CATAT[c.jenis]} ket={[tanggalWita(c.tanggal), c.km !== null && `${angka(c.km)} km`, c.notaNo && `nota ${c.notaNo}`, c.oleh].filter(Boolean).join(", ")} lencana={c.batal !== null ? <StatusBadge tone="neu">Dibatalkan</StatusBadge> : c.jenis === "cek" ? <StatusBadge tone={c.layak ? "pos" : "neg"}>{c.layak ? "Layak jalan" : "Tidak layak"}</StatusBadge> : c.jenis === "kejadian" ? <StatusBadge tone={c.selesai ? "pos" : "warn"}>{c.selesai ? "Selesai" : "Belum selesai"}</StatusBadge> : t?.periksa ? <StatusBadge tone="warn">Periksa notanya</StatusBadge> : undefined}>
                    <span style={{ overflowWrap: "anywhere" }}>{isi(c)}</span>{c.ket && c.jenis !== "kejadian" && <Catatan>{c.ket}</Catatan>}
                    {t && <Catatan>{angka(Math.round(t.perLiter * 10) / 10)} km per liter{t.biasa !== null && `, biasanya ${angka(Math.round(t.biasa * 10) / 10)}`}</Catatan>}
                    {c.selesai && <Catatan>Penyelesaian: {c.selesaiKet} ({c.selesai})</Catatan>}
                    {c.batal !== null && <Catatan>Dibatalkan {c.batal}: {c.batalKet}</Catatan>}
                    {(c.fotoId || ubah || selesaikan) && <span className="fi-btnrow fi-btnrow--teks"><Foto id={c.fotoId} label={c.jenis === "bbm" || c.jenis === "biaya" ? "Lihat nota" : "Lihat foto"} untuk={apa} />{selesaikan && <Button aria-label={`Selesaikan kejadian ${tanggalWita(c.tanggal)}`} onClick={() => onSelesai(c)}>Catat penyelesaian</Button>}{ubah && !(tetap && c.km === null) && <Button variant="tertiary" aria-label={`Betulkan ${apa}`} onClick={() => onBetulkan({ untuk: "catat", id: c.id, apa, km: c.km, tetap })}>Betulkan</Button>}</span>}
                </Baris>); })}</ul> : <EmptyState title={jenis ? "Belum ada catatan jenis ini" : "Belum ada catatan kendaraan"} />}{lagi}
        </Section>
    );
}
function SatuLepas({ l, hak, onPutus }: { l: Lepas; hak: Hak; onPutus: (p: "setuju" | "tolak" | "batal" | "selesai") => void }) {
    const jalan = l.status === "menunggu" || l.status === "disetujui";
    return (
        <Baris judul={CARA_LEPAS[l.cara]} ket={`Diajukan ${l.oleh}, ${tanggalWita(l.pada)}`} lencana={<LencanaLepas s={l.status} />}>
            <Catatan>{l.alasan}</Catatan>{l.taksiran !== null && <Catatan>Perkiraan nilai {uang(l.taksiran)}</Catatan>}{l.putus && <Catatan>{l.putus}{l.putusKet && `: ${l.putusKet}`}</Catatan>}{l.status === "selesai" && <Catatan>{[l.nilai !== null && `Hasil ${uang(l.nilai)}`, l.dokumen && `bukti ${l.dokumen}`].filter(Boolean).join(", ")}</Catatan>}
            {(l.fotoId || (jalan && (hak.atas || hak.kelola))) && <span className="fi-btnrow fi-btnrow--teks"><Foto id={l.fotoId} untuk="pengajuan pelepasan" />
                {l.status === "menunggu" && hak.atas && <><Button onClick={() => onPutus("setuju")}>Setujui</Button><Button variant="tertiary" onClick={() => onPutus("tolak")}>Tolak</Button></>}
                {l.status === "disetujui" && hak.kelola && <Button onClick={() => onPutus("selesai")}>Catat selesai</Button>}{jalan && hak.kelola && <Button variant="tertiary" onClick={() => onPutus("batal")}>Batalkan pengajuan</Button>}</span>}
        </Baris>
    );
}
function BatalSerah({ p, kode, jaga, onTutup, onJadi }: Bentuk & { p: Serah; kode: string }) {
    const [ket, setKet] = useState("");
    return <DialogIsian jaga={jaga} terisi={ket !== ""} open onClose={onTutup} title={`Batalkan penyerahan ${kode} ke ${p.ke}?`} description="Barangnya tetap tercatat di pemegang sebelumnya." cancelLabel="Kembali" tone="negative" confirmLabel="Batalkan penyerahan" confirmDisabled={ket.trim() ? undefined : "Tulis alasannya"} onConfirm={async () => { await tindak("jawabSerah", { id: p.id, jawab: "batal", ket }); onJadi("Penyerahan dibatalkan."); }}><IsianPanjang label="Alasan" required maks={300} nilai={ket} onUbah={setKet} /></DialogIsian>;
}
function FormLepas({ id: asetId, nama, milik, jaga, onTutup, onJadi }: Bentuk & { id: string; nama: string; milik: boolean }) {
    const [id] = useState(uuid), [cara, setCara] = useState<CaraLepas | "">(""), [alasan, setAlasan] = useState(""), [nilai, setNilai] = useState(""), [foto, setFoto] = useState<File | null>(null), taksiran = nilai.trim() ? angkaUang(nilai) : null;
    const kurang = !cara ? "Pilih caranya" : !alasan.trim() ? "Tulis alasannya" : nilai.trim() && taksiran === null ? "Perkiraan nilai harus angka" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={cara !== "" || alasan !== "" || nilai !== "" || foto !== null} open onClose={onTutup} title={`Ajukan ${nama} dilepas`} description="Diputuskan yang berwenang untuk nilai besar. Asetnya tetap tercatat sampai pelepasannya dicatat selesai." confirmLabel="Kirim pengajuan" confirmDisabled={kurang} onConfirm={async () => { await tindak("lepas", { id, asetId, cara, alasan, taksiran }, foto); onJadi("Pengajuan pelepasan terkirim."); }}>
            <Pilih label="Caranya" isi={daftarIsi(CARA_LEPAS).filter(([k]) => (milik ? k !== "kembali" : k === "kembali" || k === "hilang"))} nilai={cara} onUbah={(x) => setCara(x as CaraLepas)} />
            <IsianPanjang label={cara === "hilang" ? "Kapan terakhir terlihat dan kronologinya" : "Alasan"} required baris={3} maks={600} nilai={alasan} onUbah={setAlasan} />
            {cara !== "kembali" && <Uang label="Perkiraan nilai sekarang" wajib={false} nilai={nilai} onUbah={setNilai} />}
            <IsianFoto label="Foto keadaannya" berkas={foto} onUbah={setFoto} />
        </DialogIsian>
    );
}
const KATA = { setuju: ["Setujui", "disetujui"], tolak: ["Tolak", "ditolak"], batal: ["Batalkan", "dibatalkan"], selesai: ["Catat selesai", "dicatat selesai"] } as const;
function PutusLepas({ l, putusan, nama, sendiri, jaga, onTutup, onJadi }: Bentuk & { l: Lepas; putusan: keyof typeof KATA; nama: string; sendiri: boolean }) {
    const [ket, setKet] = useState(""), [isi, setIsi] = useState(""), [dokumen, setDokumen] = useState(""), selesai = putusan === "selesai", wajib = putusan === "tolak" || putusan === "batal" || (putusan === "setuju" && sendiri), nilai = isi.trim() ? angkaUang(isi) : null, bukti = l.cara !== "hilang";
    const kurang = selesai ? (l.cara === "jual" && !nilai ? "Isi hasil penjualannya" : isi.trim() && nilai === null ? "Nilai harus angka" : bukti && !dokumen.trim() ? "Isi nomor bukti atau berita acaranya" : undefined) : wajib && !ket.trim() ? "Tulis alasannya" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={ket !== "" || isi !== "" || dokumen !== ""} open onClose={onTutup} title={`${KATA[putusan][0]} pelepasan ${nama}?`} description={selesai ? `${CARA_LEPAS[l.cara]}. Sesudah ini asetnya tidak bisa diserahkan atau dipakai lagi di catatan.` : `${CARA_LEPAS[l.cara]}: ${l.alasan}`} cancelLabel="Kembali" tone={putusan === "tolak" || putusan === "batal" ? "negative" : "primary"} confirmLabel={KATA[putusan][0]} confirmDisabled={kurang}
            onConfirm={async () => { await tindak("putusLepas", { id: l.id, putusan, ket, nilai, dokumen }); onJadi(`Pelepasan ${nama} ${KATA[putusan][1]}.`); }}>
            {selesai && l.cara === "jual" && <Uang label="Hasil penjualan" nilai={isi} onUbah={setIsi} />}
            {selesai && <Tulis label="Nomor bukti atau berita acara" wajib={bukti} maks={100} nilai={dokumen} onUbah={setDokumen} />}
            {!selesai && <IsianPanjang label={wajib ? "Alasan" : "Catatan"} required={wajib} maks={300} nilai={ket} onUbah={setKet} />}
        </DialogIsian>
    );
}
function SelesaiKejadian({ id, apa, jaga, onTutup, onJadi }: Bentuk & { id: string; apa: string }) {
    const [ket, setKet] = useState("");
    return <DialogIsian jaga={jaga} terisi={ket !== ""} open onClose={onTutup} title="Catat penyelesaian kejadian" description={apa} confirmLabel="Simpan" confirmDisabled={ket.trim() ? undefined : "Tulis penyelesaiannya"} onConfirm={async () => { await tindak("selesaiKejadian", { id, ket }); onJadi("Penyelesaian kejadian tersimpan."); }}><IsianPanjang label="Penyelesaian" required baris={3} maks={1000} help="Biaya akhirnya, asuransi, dan keputusannya. Tidak ada potongan gaji dari sini." nilai={ket} onUbah={setKet} /></DialogIsian>;
}
/** Kilometer yang salah ketik. Pada catatan kendaraan, petugas juga bisa membatalkan catatannya. */
function Betulkan({ k, jaga, onTutup, onJadi }: Bentuk & { k: Salah }) {
    const [cara, setCara] = useState(k.untuk !== "catat" || k.tetap ? "km" : k.km === null ? "batal" : ""), [isi, setIsi] = useState(k.km === null ? "" : String(k.km)), [ket, setKet] = useState(""), km = kmIsian(isi), batal = cara === "batal";
    const kurang = !cara ? "Pilih yang salah" : !batal && km === null ? "Isi kilometernya" : !batal && km === k.km ? "Angkanya belum diubah" : ket.trim() ? undefined : "Tulis alasannya";
    return (
        <DialogIsian jaga={jaga} terisi={ket !== "" || (cara === "km" && isi !== String(k.km))} open onClose={onTutup} title={`Betulkan ${k.apa}`} description={batal ? "Catatannya tetap terbaca tetapi tidak dihitung lagi. Penggantian uangnya yang belum dibayar ikut ditolak, dan notanya bisa dicatat ulang." : k.km === null ? undefined : `Tercatat ${angka(k.km)} km. Angka lamanya tetap ada di riwayat.${k.tetap ? " Hasil tidak layaknya tidak bisa dibatalkan. Kalau keadaannya sudah berbeda, periksa lagi kendaraannya." : ""}`} cancelLabel="Kembali" tone={batal ? "negative" : "primary"} confirmLabel={batal ? "Batalkan catatan" : "Simpan"} confirmDisabled={kurang}
            onConfirm={async () => { await (batal ? tindak("batalCatat", { id: k.id, ket }) : tindak("betulkanKm", { untuk: k.untuk, id: k.id, km, ket })); onJadi(batal ? "Catatan dibatalkan." : "Kilometer dibetulkan."); }}>
            {k.untuk === "catat" && k.km !== null && !k.tetap && <Pilih label="Yang salah" isi={[["km", "Kilometernya saja"], ["batal", "Isi lainnya, jadi catatannya dibatalkan"]] as const} nilai={cara} onUbah={setCara} />}
            {cara === "km" && <Tulis label="Kilometer yang benar" mode="numeric" maks={9} nilai={isi} onUbah={setIsi} />}
            <IsianPanjang label="Alasan" required maks={300} nilai={ket} onUbah={setKet} />
        </DialogIsian>
    );
}
function PasangBan({ mobil, km: kmAkhir, jaga, onTutup, onJadi }: Bentuk & { mobil: D["aset"]; km: number | null }) {
    const [load, ulang] = useUmum<IsiAset>({ bagian: "aset" }), ban = (load.data?.rows ?? []).filter((a) => a.kelompok === "ban" && !a.induk && !a.pemegangId && !a.menunggu && (a.kondisi === "baik" || a.kondisi === "kurang")), [asetId, setAset] = useState(""), [isi, setIsi] = useState(""), [ket, setKet] = useState(""), km = kmIsian(isi);
    return (
        <DialogIsian jaga={jaga} terisi={asetId !== "" || isi !== "" || ket !== ""} open onClose={onTutup} title={`Pasang ban ke ${mobil.plat ?? mobil.kode}`} confirmLabel="Simpan" confirmDisabled={!asetId ? "Pilih bannya" : km === null ? "Isi kilometernya" : undefined} onConfirm={async () => { await tindak("ban", { asetId, indukId: mobil.id, km, ket }); onJadi("Ban dicatat terpasang."); }}>
            {load.data ? ban.length ? <Pilih label="Ban" isi={ban.map((b) => [b.id, `${b.kode} ${b.nama}${b.seri ? `, seri ${b.seri}` : ""}`] as const)} nilai={asetId} onUbah={setAset} /> : <MessageStrip tone="info" title="Belum ada ban yang tersedia.">Daftarkan bannya dulu di Aset dengan kelompok Ban kendaraan.</MessageStrip> : <Tunggu load={load} ulang={ulang} label="Daftar ban" />}
            <Tulis label="Kilometer kendaraan" mode="numeric" maks={9} help={kmAkhir === null ? undefined : `Catatan terakhir ${angka(kmAkhir)}.`} nilai={isi} onUbah={setIsi} /><Tulis label="Posisi atau catatan" wajib={false} maks={200} help="Misalnya depan kiri." nilai={ket} onUbah={setKet} />
        </DialogIsian>
    );
}
function LepasBan({ b, km: kmAkhir, jaga, onTutup, onJadi }: Bentuk & { b: { id: string; kode: string; nama: string }; km: number | null }) {
    const [isi, setIsi] = useState(""), [ket, setKet] = useState(""), km = kmIsian(isi);
    return <DialogIsian jaga={jaga} terisi={isi !== "" || ket !== ""} open onClose={onTutup} title={`Lepas ${b.kode} ${b.nama} dari kendaraan`} confirmLabel="Simpan" confirmDisabled={km === null ? "Isi kilometernya" : undefined} onConfirm={async () => { await tindak("ban", { asetId: b.id, indukId: null, km, ket }); onJadi(`${b.kode} dicatat dilepas.`); }}><Tulis label="Kilometer kendaraan" mode="numeric" maks={9} help={kmAkhir === null ? undefined : `Catatan terakhir ${angka(kmAkhir)}.`} nilai={isi} onUbah={setIsi} /><Tulis label="Catatan" wajib={false} maks={200} nilai={ket} onUbah={setKet} /></DialogIsian>;
}
