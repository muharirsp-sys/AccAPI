/*
 * Tujuan: Permintaan, pembelian, dan penggantian uang (owner Q468-Q477): yang menunggu akun ini lebih dulu, lalu yang sedang berjalan, lalu yang sudah selesai.
 * Caller: ./Umum. Dependensi: GET ?bagian=permintaan, POST minta|langkahMinta|langkahBeli|putusGanti /api/umum, ./Beli, ./Isian. Main Functions: Permintaan (default), KetMinta. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Pilih, Tulis } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { BarisPonsel } from "@/app/(dashboard)/pengiriman/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { ARTI_STATUS, STATUS_PEMASOK } from "@/lib/pemasok/aturan";
import { tanggalWita } from "@/lib/tampil";
import { JENIS_MINTA, jumlahTawaran } from "@/lib/umum/aturan";
import type { BarisGanti, BarisMinta } from "@/lib/umum/lihat";
import { FormBeli, FormDatang } from "./Beli";
import { Foto, LencanaBeli, LencanaGanti, LencanaMinta, angka, jml, tindak, uang, useUmum, type Dasar, type Hak, type IsiBarang, type IsiPermintaan } from "./bersama";
import { FormMinta } from "./Isian";

type Beli = IsiPermintaan["beli"][number];
type Di = { jenis: "minta" } | { jenis: "beli"; rows: BarisMinta[] } | { jenis: "serah" | "tolak" | "tutup"; m: BarisMinta } | { jenis: "datang"; b: Beli } | { jenis: "putus"; b: Beli; langkah: "setuju" | "tolak" | "batal" } | { jenis: "ganti"; g: BarisGanti; putusan: "bayar" | "tolak" };
export const KetMinta = ({ m }: { m: BarisMinta }) => <>{m.spek && <Catatan>{m.spek}</Catatan>}<Catatan>{m.alasan}</Catatan>{m.mendesak && <Catatan>Mendesak: {m.mendesak}</Catatan>}{m.ket && <Catatan>{m.ket}</Catatan>}</>;
const siapa = (m: BarisMinta) => [m.stok ? "Tambah persediaan" : m.oleh, !m.stok && m.bagian, m.rusak && `untuk perbaikan ${m.rusak}`].filter(Boolean).join(", ");

export default function Permintaan({ kabar, jaga }: Dasar) {
    const [load, ulang] = useUmum<IsiPermintaan>({ bagian: "permintaan" }), d = load.data, [di, setDi] = useState<Di | null>(null), [pilih, setPilih] = useState<ReadonlySet<string>>(new Set());
    const baru = d?.minta.filter((m) => m.status === "diajukan") ?? [], selesai = d?.minta.filter((m) => m.status === "selesai" || m.status === "ditolak" || m.status === "batal") ?? [], { tampil, lagi } = useSebagian(baru, "baru"), lama = useSebagian(selesai, "selesai");
    if (!d) return <Tunggu load={load} ulang={ulang} label="Permintaan" />;
    const { hak } = d, tutup = () => setDi(null), form = { jaga, onTutup: tutup, onJadi: (t: string) => { tutup(); setPilih(new Set()); kabar(t); ulang(); } };
    const terpilih = baru.filter((m) => pilih.has(m.id)), menunggu = d.beli.filter((b) => b.status === "menunggu"), jalan = d.beli.filter((b) => b.status === "disetujui"), serah = d.minta.filter((m) => m.status === "diserahkan"), uangTunggu = d.ganti.filter((g) => g.status === "diajukan"), lamaBeli = d.beli.filter((b) => b.status === "datang" || b.status === "ditolak" || b.status === "batal"), lamaGanti = d.ganti.filter((g) => g.status !== "diajukan");
    const cukup = (m: BarisMinta) => !m.stok && (m.jenis === "barang" ? m.sisa === null || m.sisa >= m.jumlah : m.jenis === "aset" ? d.bebas.length >= m.jumlah : true);
    const tombol = (m: BarisMinta) => hak.kelola && <span className="fi-btnrow fi-btnrow--teks">{cukup(m) && <Button aria-label={`Penuhi ${m.nomor}`} onClick={() => setDi({ jenis: "serah", m })}>Penuhi</Button>}<Button variant={cukup(m) ? "tertiary" : "secondary"} aria-label={`Belikan ${m.nomor}`} onClick={() => setDi({ jenis: "beli", rows: [m] })}>Belikan</Button><Button variant="tertiary" aria-label={`Tolak ${m.nomor}`} onClick={() => setDi({ jenis: "tolak", m })}>Tolak</Button></span>;
    const sisa = (m: BarisMinta) => (m.sisa === null ? "" : m.sisa > 0 ? `Sisa ${jml(m.sisa, m.satuan)}` : "Sedang habis"), cepat = (m: BarisMinta) => (m.mendesak ? <StatusBadge tone="warn">Mendesak</StatusBadge> : null);
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Permintaan" />
            {menunggu.length > 0 && <Section title="Menunggu persetujuan" subtitle={`${angka(menunggu.length)} pembelian`}><ul style={POLOS}>{menunggu.map((b) => <SatuBeli key={b.id} b={b} minta={d.minta.filter((m) => m.beliId === b.id)} hak={hak} onPutus={(langkah) => setDi({ jenis: "putus", b, langkah })} />)}</ul></Section>}
            {uangTunggu.length > 0 && <Section title="Uang karyawan yang harus diganti" subtitle={uang(uangTunggu.reduce((n, g) => n + g.nilai, 0))}><ul style={POLOS}>{uangTunggu.map((g) => <SatuGanti key={g.id} g={g} aksi={hak.bayar && (g.karyawanId === hak.karyawanId ? <Catatan>Untuk Anda sendiri, jadi diputuskan orang Finance yang lain.</Catatan> : <span className="fi-btnrow fi-btnrow--teks"><Button aria-label={`Catat dibayar ${g.nama} ${g.notaNo}`} onClick={() => setDi({ jenis: "ganti", g, putusan: "bayar" })}>Catat dibayar</Button><Button variant="tertiary" aria-label={`Tolak ${g.nama} ${g.notaNo}`} onClick={() => setDi({ jenis: "ganti", g, putusan: "tolak" })}>Tolak</Button></span>)} />)}</ul></Section>}
            <ResponsiveTable title={terpilih.length ? `${angka(terpilih.length)} dipilih` : "Permintaan baru"} count={baru.length} rows={tampil} rowKey={(m) => m.id} rowLabel={(m) => `Pilih ${m.nomor}`} {...(hak.kelola && baru.length > 1 ? { selected: pilih, onSelectedChange: setPilih } : {})}
                actions={terpilih.length > 1 ? <Button variant="primary" onClick={() => setDi({ jenis: "beli", rows: terpilih })}>Belikan bersama ({angka(terpilih.length)})</Button> : hak.kelola ? <Button onClick={() => setDi({ jenis: "minta" })}>Buat permintaan</Button> : undefined}
                empty={{ title: "Tidak ada permintaan baru", message: "Permintaan karyawan dari Halaman Saya tampil di sini." }}
                columns={[{ key: "nama", header: "Barang atau jasa", cell: (m) => <><b>{jml(m.jumlah, m.satuan)} {m.nama}</b><div className="fi-small fi-muted">{m.nomor}, {JENIS_MINTA[m.jenis].toLowerCase()}</div><KetMinta m={m} /></> }, { key: "siapa", header: "Pemohon", secondary: true, cell: siapa }, { key: "tanggal", header: "Dibutuhkan", cell: (m) => <>{tanggalWita(m.sebelum)}{m.sebelum < d.hariIni && <div className="fi-small fi-muted">Sudah lewat</div>}{m.mendesak && <div>{cepat(m)}</div>}</> }, { key: "sisa", header: "Persediaan", cell: (m) => sisa(m) || "-" }, ...(hak.kelola ? [{ key: "aksi", header: "Tindakan", cell: tombol }] : [])]}
                mobileItem={(m) => <BarisPonsel nama={`${jml(m.jumlah, m.satuan)} ${m.nama}`} title={siapa(m)} meta={[`Dibutuhkan ${tanggalWita(m.sebelum)}`, sisa(m), m.alasan].filter(Boolean).join(". ")} badge={cepat(m) ?? undefined} aksi={tombol(m)} pilih={hak.kelola && baru.length > 1 ? { label: `Pilih ${m.nomor}`, set: pilih, kunci: m.id, ganti: setPilih } : undefined} />} />
            {lagi}
            {jalan.length > 0 && <Section title="Sudah disetujui, belum datang" subtitle={`${angka(jalan.length)} pembelian`}><ul style={POLOS}>{jalan.map((b) => <SatuBeli key={b.id} b={b} minta={d.minta.filter((m) => m.beliId === b.id)} hak={hak} onDatang={() => setDi({ jenis: "datang", b })} onPutus={(langkah) => setDi({ jenis: "putus", b, langkah })} />)}</ul></Section>}
            {serah.length > 0 && <Section title="Menunggu pemohon menekan Sudah diterima" subtitle={`${angka(serah.length)} permintaan`}><ul style={POLOS}>{serah.map((m) => <Baris key={m.id} judul={`${jml(m.jumlah, m.satuan)} ${m.nama}`} ket={`${m.nomor}, ${siapa(m)}`}>{hak.kelola && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Tutup ${m.nomor}`} onClick={() => setDi({ jenis: "tutup", m })}>Tutup tanpa konfirmasi</Button></span>}</Baris>)}</ul></Section>}
            {selesai.length > 0 && <Section title="Selesai 90 hari terakhir" subtitle={`${angka(selesai.length)} permintaan`}><ul style={POLOS}>{lama.tampil.map((m) => <Baris key={m.id} judul={`${jml(m.jumlah, m.satuan)} ${m.nama}`} ket={[m.nomor, siapa(m), m.nilai !== null && uang(m.nilai)].filter(Boolean).join(", ")} lencana={<LencanaMinta s={m.status} />}>{m.ket && <Catatan>{m.ket}</Catatan>}</Baris>)}</ul>{lama.lagi}</Section>}
            {lamaBeli.length > 0 && <Section title="Pembelian yang sudah selesai"><ul style={POLOS}>{lamaBeli.map((b) => <SatuBeli key={b.id} b={b} minta={d.minta.filter((m) => m.beliId === b.id)} hak={hak} />)}</ul></Section>}
            {lamaGanti.length > 0 && <Section title="Penggantian uang yang sudah diputuskan"><ul style={POLOS}>{lamaGanti.map((g) => <SatuGanti key={g.id} g={g} />)}</ul></Section>}
            {di?.jenis === "minta" && <Buat hariIni={d.hariIni} {...form} />}
            {di?.jenis === "beli" && <FormBeli rows={di.rows} {...form} />}
            {di?.jenis === "datang" && <FormDatang b={di.b} minta={d.minta.filter((m) => m.beliId === di.b.id)} hariIni={d.hariIni} {...form} />}
            {di?.jenis === "serah" && <Penuhi m={di.m} bebas={d.bebas} {...form} />}
            {(di?.jenis === "tolak" || di?.jenis === "tutup") && <Alasan m={di.m} tutup={di.jenis === "tutup"} {...form} />}
            {di?.jenis === "putus" && <PutusBeli b={di.b} langkah={di.langkah} sendiri={di.b.olehId === hak.id || d.minta.some((m) => m.beliId === di.b.id && (m.olehId === hak.id || (m.karyawanId !== null && m.karyawanId === hak.karyawanId)))} {...form} />}
            {di?.jenis === "ganti" && <PutusGanti g={di.g} bayar={di.putusan === "bayar"} {...form} />}
        </div>
    );
}
function Buat(p: Bentuk & { hariIni: string }) {
    const [load] = useUmum<IsiBarang>({ bagian: "barang" });
    return <FormMinta {...p} kirim={tindak} barang={(load.data?.rows ?? []).filter((b) => b.aktif).map((b) => ({ id: b.id, nama: b.nama, satuan: b.satuan, ada: b.sisa > 0 }))} />;
}
/** Keterangan dan syarat satu penawaran dalam satu kalimat. */
const syarat = (x: Beli["tawaran"][number]) => [x.ket, x.ongkir ? `termasuk ongkos kirim ${uang(x.ongkir)}` : "", x.garansi && `garansi ${x.garansi}`, x.lama && `dikirim ${x.lama}`, x.termin && `bayar ${x.termin}`].filter(Boolean).join(", ");
/** Satu pembelian: isinya, tawaran pemasok, dan kenapa tingkat persetujuannya begitu (Q473, Q475). */
function SatuBeli({ b, minta, hak, onPutus, onDatang }: { b: Beli; minta: BarisMinta[]; hak: Hak; onPutus?: (l: "setuju" | "tolak" | "batal") => void; onDatang?: () => void }) {
    const p = b.tawaran[b.pilih], t = b.tingkat, boleh = t && (t.atas ? hak.atas : hak.setuju || hak.atas), lain = b.tawaran.filter((_, i) => i !== b.pilih);
    return (
        <Baris judul={`${p?.pemasok ?? b.nomor}, ${uang(b.datangNilai ?? b.nilai)}`} ket={[b.nomor, `disusun ${b.oleh}`, tanggalWita(b.pada), b.datang && `datang ${tanggalWita(b.datang)}, faktur ${b.fakturNo}`].filter(Boolean).join(", ")} lencana={<LencanaBeli s={b.status} />}>
            <ul style={POLOS}>{minta.map((m) => <li key={m.id} style={{ overflowWrap: "anywhere" }}>{jml(m.jumlah, m.satuan)} {m.nama}{m.nilai !== null && `, ${uang(m.nilai)}`}<Catatan>{siapa(m)}. {m.alasan}</Catatan></li>)}</ul>
            {p && syarat(p) && <Catatan>{syarat(p)}</Catatan>}
            {lain.length > 0 && <Catatan>Tawaran lain: {lain.map((x) => `${x.pemasok} ${uang(jumlahTawaran(x))}${syarat(x) ? ` (${syarat(x)})` : ""}`).join("; ")}.</Catatan>}
            {b.statusPemasok && b.statusPemasok !== "aktif" && b.status === "menunggu" && <Catatan><b>Pemasok {STATUS_PEMASOK[b.statusPemasok].toLowerCase()}.</b> {ARTI_STATUS[b.statusPemasok]}</Catatan>}
            {b.status === "menunggu" && !b.pemasokSah && <Catatan>{b.pemasokSah === false ? "Pendaftaran pemasok ini belum disahkan." : "Pemasok ini belum ada di daftar pemasok."}</Catatan>}
            {b.alasan && <Catatan>Alasan memilih: {b.alasan}</Catatan>}
            {b.ulang && <Catatan>{b.ulang}</Catatan>}
            {t && t.dasar > b.nilai && <Catatan>Ada pembelian serupa dalam 14 hari ({b.serupa.map((x) => `${x.nomor} ${uang(x.nilai)}`).join(", ")}), jadi nilainya dihitung bersama: {uang(t.dasar)}.</Catatan>}
            {t && !(b.statusPemasok === "terbatas") && <Catatan>{t.batas === null ? "Batas nilai belum diatur, jadi diputuskan yang berwenang untuk nilai besar." : t.atas ? `Di atas batas ${uang(t.batas)}, jadi diputuskan yang berwenang untuk nilai besar.` : `Masih dalam batas ${uang(t.batas)}${b.mendesak ? " untuk yang mendesak" : ""}.`}</Catatan>}
            {b.putus && <Catatan>{b.status === "ditolak" ? "Tidak disetujui" : "Diputuskan"} {b.putus}{b.putusKet && `: ${b.putusKet}`}</Catatan>}
            {(boleh || (hak.kelola && onPutus) || onDatang || b.notaId) && <span className="fi-btnrow fi-btnrow--teks">
                {boleh && onPutus && <><Button aria-label={`Setujui ${b.nomor}`} onClick={() => onPutus("setuju")}>Setujui</Button><Button variant="tertiary" aria-label={`Tolak ${b.nomor}`} onClick={() => onPutus("tolak")}>Tolak</Button></>}
                {hak.kelola && onDatang && <Button aria-label={`Catat kedatangan ${b.nomor}`} onClick={onDatang}>Catat kedatangan</Button>}
                {hak.kelola && onPutus && <Button variant="tertiary" aria-label={`Batalkan ${b.nomor}`} onClick={() => onPutus("batal")}>Batalkan</Button>}
                <Foto id={b.notaId} label="Lihat nota" untuk={b.nomor} />
            </span>}
        </Baris>
    );
}
const SatuGanti = ({ g, aksi }: { g: BarisGanti; aksi?: React.ReactNode }) => (
    <Baris judul={`${g.nama}, ${uang(g.nilai)}`} ket={`${g.untuk}. Nota ${g.notaNo}, ${tanggalWita(g.tanggal)}`} lencana={<LencanaGanti s={g.status} />}>
        {g.ket && <Catatan>{g.ket}</Catatan>}{g.putus && <Catatan>{g.status === "dibayar" ? `Dibayar, bukti ${g.buktiNo}` : g.putusKet} ({g.putus})</Catatan>}
        <span className="fi-btnrow fi-btnrow--teks"><Foto id={g.notaId} label="Lihat nota" untuk={`${g.nama} ${g.notaNo}`} /></span>{aksi}
    </Baris>
);
function Penuhi({ m, bebas, jaga, onTutup, onJadi }: Bentuk & { m: BarisMinta; bebas: IsiPermintaan["bebas"] }) {
    const [load, ulang] = useUmum<IsiBarang>({ bagian: "barang" }), rows = (load.data?.rows ?? []).filter((b) => b.aktif && b.sisa > 0), [barangId, setBarang] = useState(m.barangId ?? ""), [aset, setAset] = useState<string[]>([]), [ket, setKet] = useState(""), unit = m.jenis === "aset" ? m.jumlah : 0;
    const b = rows.find((x) => x.id === barangId), kurang = m.jenis === "barang" ? (!b ? "Pilih barangnya" : b.sisa < m.jumlah ? `Sisa ${b.nama} hanya ${jml(b.sisa, b.satuan)}` : undefined) : m.jenis === "aset" ? (aset.filter(Boolean).length === unit ? undefined : unit > 1 ? `Pilih ${angka(unit)} aset` : "Pilih asetnya") : ket.trim() ? undefined : "Tulis cara memenuhinya";
    return (
        <DialogIsian jaga={jaga} terisi={barangId !== (m.barangId ?? "") || aset.some(Boolean) || ket !== ""} open onClose={onTutup} title={`Penuhi ${jml(m.jumlah, m.satuan)} ${m.nama}?`} description={m.jenis === "aset" ? `${m.oleh} menekan Terima di Halaman Saya sesudah menerima barangnya.` : `Untuk ${m.oleh}. Permintaannya selesai sesudah ia menekan Sudah diterima.`} confirmLabel="Catat diserahkan" confirmDisabled={kurang} onConfirm={async () => { await tindak("langkahMinta", { id: m.id, langkah: "serah", barangId: barangId || null, asetIds: aset, ket }); onJadi(`${m.nomor} dicatat diserahkan.`); }}>
            {m.jenis === "barang" && (load.data ? <Pilih label="Diambil dari" isi={rows.map((x) => [x.id, `${x.nama}, sisa ${jml(x.sisa, x.satuan)}`] as const)} nilai={barangId} onUbah={setBarang} /> : <Tunggu load={load} ulang={ulang} label="Barang kantor" />)}
            {Array.from({ length: unit }, (_, i) => <Pilih key={i} label={unit > 1 ? `Aset ke-${i + 1}` : "Aset yang diserahkan"} isi={bebas.filter((x) => x.id === aset[i] || !aset.includes(x.id)).map((x) => [x.id, `${x.kode} ${x.nama}${x.lokasi ? `, ${x.lokasi}` : ""}`] as const)} nilai={aset[i] ?? ""} onUbah={(x) => setAset(Array.from({ length: unit }, (_, j) => (j === i ? x : aset[j] ?? "")))} />)}
            <IsianPanjang label={m.jenis === "barang" || m.jenis === "aset" ? "Catatan" : "Cara memenuhinya"} required={m.jenis === "jasa" || m.jenis === "lain"} maks={300} nilai={ket} onUbah={setKet} />
        </DialogIsian>
    );
}
function Alasan({ m, tutup, jaga, onTutup, onJadi }: Bentuk & { m: BarisMinta; tutup: boolean }) {
    const [ket, setKet] = useState("");
    return <DialogIsian jaga={jaga} terisi={ket !== ""} open onClose={onTutup} title={tutup ? `Tutup ${m.nomor} tanpa konfirmasi pemohon?` : `Tolak permintaan ${m.nomor}?`} description={`${jml(m.jumlah, m.satuan)} ${m.nama}, ${siapa(m)}. ${tutup ? "Dipakai bila barangnya sudah diterima tetapi pemohonnya tidak bisa menekan sendiri." : "Alasannya terbaca pemohon."}`} cancelLabel="Kembali" tone={tutup ? "primary" : "negative"} confirmLabel={tutup ? "Tutup permintaan" : "Tolak permintaan"} confirmDisabled={ket.trim() ? undefined : "Tulis alasannya"} onConfirm={async () => { await tindak("langkahMinta", { id: m.id, langkah: tutup ? "terima" : "tolak", ket }); onJadi(`${m.nomor} ${tutup ? "ditutup" : "ditolak"}.`); }}><IsianPanjang label="Alasan" required maks={300} nilai={ket} onUbah={setKet} /></DialogIsian>;
}
const PUTUS = { setuju: ["Setujui", "disetujui"], tolak: ["Tolak", "ditolak"], batal: ["Batalkan", "dibatalkan"] } as const;
function PutusBeli({ b, langkah, sendiri, jaga, onTutup, onJadi }: Bentuk & { b: Beli; langkah: "setuju" | "tolak" | "batal"; sendiri: boolean }) {
    const [ket, setKet] = useState(""), wajib = langkah !== "setuju" || sendiri, [kata, jadi] = PUTUS[langkah];
    return <DialogIsian jaga={jaga} terisi={ket !== ""} open onClose={onTutup} title={`${kata} pembelian ${b.nomor}?`} description={langkah === "setuju" ? `${b.tawaran[b.pilih].pemasok}, ${uang(b.nilai)}.${sendiri ? " Anda sendiri yang menyusun atau memintanya, jadi tulis alasannya." : ""} Uangnya tidak dibayar dari sini.` : "Permintaannya kembali ke daftar permintaan baru."} cancelLabel="Kembali" tone={langkah === "setuju" ? "primary" : "negative"} confirmLabel={kata} confirmDisabled={wajib && !ket.trim() ? "Tulis alasannya" : undefined} onConfirm={async () => { await tindak("langkahBeli", { id: b.id, langkah, ket, dilihat: b.tingkat?.dasar ?? null }); onJadi(`${b.nomor} ${jadi}.`); }}><IsianPanjang label={wajib ? "Alasan" : "Catatan"} required={wajib} maks={300} nilai={ket} onUbah={setKet} /></DialogIsian>;
}
function PutusGanti({ g, bayar, jaga, onTutup, onJadi }: Bentuk & { g: BarisGanti; bayar: boolean }) {
    const [bukti, setBukti] = useState(""), [ket, setKet] = useState("");
    return <DialogIsian jaga={jaga} terisi={bukti !== "" || ket !== ""} open onClose={onTutup} title={bayar ? `Catat ${uang(g.nilai)} sudah dibayar ke ${g.nama}?` : `Tolak penggantian ${g.nama}?`} description={bayar ? "Dicatat sesudah uangnya benar-benar diserahkan atau ditransfer. Catatan ini tidak memindahkan uang." : "Alasannya terbaca orangnya."} cancelLabel="Kembali" tone={bayar ? "primary" : "negative"} confirmLabel={bayar ? "Catat dibayar" : "Tolak penggantian"} confirmDisabled={bayar ? (bukti.trim() ? undefined : "Isi nomor bukti bayarnya") : ket.trim() ? undefined : "Tulis alasannya"} onConfirm={async () => { await tindak("putusGanti", { id: g.id, putusan: bayar ? "bayar" : "tolak", buktiNo: bukti, ket }); onJadi(bayar ? `Penggantian ${g.nama} dicatat dibayar.` : `Penggantian ${g.nama} ditolak.`); }}>{bayar && <Tulis label="Nomor bukti bayar" maks={60} help="Nomor transfer atau bukti kas." nilai={bukti} onUbah={setBukti} />}<IsianPanjang label={bayar ? "Catatan" : "Alasan"} required={!bayar} maks={300} nilai={ket} onUbah={setKet} /></DialogIsian>;
}
