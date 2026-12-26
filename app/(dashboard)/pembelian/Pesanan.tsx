/*
 * Tujuan: Pesanan ke principal (owner Q456-Q463): menunggu jawaban, janji datang, yang sudah datang menurut LPB Accurate, sisa, dan selisih yang harus diselesaikan.
 * Caller: ./Pembelian. Dependensi: GET /api/pembelian?bagian=pesanan|pesanan_rinci, POST konfirmasi|batal_sisa|tutup|lpb. Main Functions: Pesanan (default), Rinci, FormJawaban. Side Effects: HTTP; unduhan berkas.
 */
"use client";

import { useState } from "react";
import { DialogIsian, GARIS, Isian, JumlahSatuan, POLOS, pesan, totalJumlah, useIsian, type IsiJumlah, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, DaftarNilai, EmptyState, FlexibleColumnLayout, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { rupiah } from "@/lib/laporan-harian/ui";
import { BAWAAN, KEADAAN, SELISIH, SUMBER, masihDitunggu, perluTindakan, selisihTerbuka } from "@/lib/pembelian/aturan";
import type { BarisRinci, LpbRinci, RinciPesanan, RingkasPesanan } from "@/lib/pembelian/db";
import { tanggalWita } from "@/lib/tampil";
import { CariBarangBeli, isiJumlah, satuanBesar, tindak, tulisJumlah, unduhExcel, useBeli, type Dasar, type Hak } from "./bersama";

const TAMPIL = { tindak: "Perlu ditindak", tunggu: "Masih ditunggu", semua: "Semua" } as const;
type Tampil = keyof typeof TAMPIL;
const masuk = (r: RingkasPesanan, t: Tampil) => (t === "semua" ? true : t === "tunggu" ? masihDitunggu(r.keadaan) : perluTindakan(r));
const janji = (r: RingkasPesanan) => (!masihDitunggu(r.keadaan) ? "" : r.janji ? `Janji datang ${tanggalWita(r.janji)}` : r.perkiraan ? `Perkiraan datang ${tanggalWita(r.perkiraan)}` : "Belum ada tanggal datang");
const Lencana = ({ r }: { r: RingkasPesanan }) => <span className="flex flex-wrap gap-1">{r.telat > 0 && <StatusBadge tone="neg">{`Lewat janji ${r.telat} hari`}</StatusBadge>}{selisihTerbuka(r).length > 0 && <StatusBadge tone="neg">Berbeda</StatusBadge>}<StatusBadge tone={KEADAAN[r.keadaan].tone}>{KEADAAN[r.keadaan].label}</StatusBadge></span>;
export default function Pesanan({ hak, kabar, jaga, id, onBuka, onBaru }: Dasar & { id: string; onBuka: (id: string) => void; onBaru: () => void }) {
    const [load, ulang] = useBeli<{ rows: RingkasPesanan[] }>({ bagian: "pesanan" }), d = load.data, [pilih, setPilih] = useState<Tampil | null>(null), ada = d?.rows.some(perluTindakan), tampil = pilih ?? (ada ? "tindak" : "tunggu"), rows = d?.rows.filter((r) => masuk(r, tampil)) ?? [];
    const lihat = (x: string) => { if (x !== id) jaga.tanya(() => onBuka(x)); };
    const daftar = (
        <Section title="Pesanan" subtitle={d ? `${d.rows.length} pesanan` : undefined} actions={hak.catat ? <Button onClick={onBaru}>Catat pesanan</Button> : undefined}>
            <Tunggu load={load} ulang={ulang} label="Pesanan" />
            {d && (d.rows.length === 0 ? <EmptyState title="Belum ada pesanan yang dicatat" message={hak.catat ? "Buat dari Saran beli, atau catat pesanan yang sudah dikirim ke principal." : "Petugas Pembelian yang mencatatnya."} /> : <>
                <div className="fi-sect-in"><FormField label="Tampilkan" help={tampil === "semua" ? `Pesanan yang sudah ditutup tampil ${BAWAAN.riwayatPesanan} hari sejak dipesan.` : undefined}>{(a) => <select {...a} className="fi-input" value={tampil} onChange={(e) => setPilih(e.target.value as Tampil)}>{(Object.keys(TAMPIL) as Tampil[]).map((t) => <option key={t} value={t}>{TAMPIL[t]} ({d.rows.filter((r) => masuk(r, t)).length})</option>)}</select>}</FormField></div>
                {rows.length === 0 ? <EmptyState title="Tidak ada pesanan yang sesuai" message="Pilih Semua untuk melihat pesanan yang sudah selesai." />
                    : <ul style={POLOS}>{rows.map((r) => <li key={r.id}><ListItem nama={r.pemasok} title={`${r.divisi}, ${r.barang} barang, dipesan ${tanggalWita(r.tanggal)}`} meta={[r.nomor, janji(r)].filter(Boolean).join(", ")} current={id === r.id} badge={<Lencana r={r} />} onClick={() => lihat(r.id)} /></li>)}</ul>}</>)}
        </Section>
    );
    return <FlexibleColumnLayout list={daftar} detailOpen={Boolean(id)} onBack={() => lihat("")} listLabel="Daftar pesanan" detailLabel="Rincian pesanan"
        detail={id ? <Rinci key={id} id={id} hak={hak} jaga={jaga} onUbah={(t) => { ulang(); kabar(t); }} /> : <EmptyState title="Pilih pesanan" message="Perbandingan dengan barang yang datang tampil di sini." />} />;
}

type AksiBuka = { jenis: "sisa"; b: BarisRinci } | { jenis: "tutup" } | { jenis: "lepas" | "pasang" | "otomatis"; lpbId: number; nomor: string };
function Rinci({ id, hak, jaga, onUbah }: { id: string; hak: Hak; jaga: Jaga; onUbah: (teks: string) => void }) {
    const [load, ulang] = useBeli<RinciPesanan>({ bagian: "pesanan_rinci", id }), [jawab, setJawab] = useState(false), [aksi, setAksi] = useState<AksiBuka | null>(null), d = load.data;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Rincian pesanan" />;
    const { p } = d, beda = selisihTerbuka(p), terbuka = p.keadaan !== "ditutup" && p.keadaan !== "batal", bisa = hak.catat && terbuka, selesai = (t: string) => { setAksi(null); setJawab(false); ulang(); onUbah(t); };
    if (jawab) return <FormJawaban d={d} jaga={jaga} onBatal={() => jaga.tanya(() => setJawab(false))} onJadi={() => selesai(`Jawaban principal untuk ${p.nomor} tersimpan.`)} />;
    const unduh = () => void unduhExcel(`Pesanan ${p.nomor} ${p.pemasok}`, d.baris.map((b) => ({ itemNo: b.itemNo, sementaraId: null, kodePrincipal: b.kodePrincipal, nama: b.nama, rasio: b.rasio, jumlah: b.dipesanN, saran: null, harga: b.harga })), hak.harga);
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Rincian pesanan" />
            <Section title={p.nomor} subtitle={`${p.pemasok}, ${p.divisi}`}>
                <div className="fi-sect-in grid gap-3">
                    <Lencana r={p} />
                    <KeyValues items={[["Dipesan", `${tanggalWita(p.tanggal)} lewat ${SUMBER[p.sumber]}, dicatat ${p.oleh}`], ["Nomor dari principal", p.nomorLuar || "Belum ada"], ["Janji datang", p.janji ? tanggalWita(p.janji) : "Belum ada"], ...(p.perkiraan ? [["Perkiraan dari pengiriman sebelumnya", tanggalWita(p.perkiraan)] as [string, string]] : []), ...(p.konfirmasi ? [["Jawaban principal dicatat", p.konfirmasi] as [string, string]] : []), ...(p.catatan ? [["Catatan", p.catatan] as [string, string]] : []), ...(p.tutup ? [["Ditutup", `${p.tutup.nama}: ${p.tutup.alasan}`] as [string, string]] : [])]} align="start" />
                    {p.keadaan === "nihil" && <MessageStrip tone="warn" title="Tidak ada lagi yang ditunggu.">Semua barangnya batal atau tidak disanggupi, dan belum ada yang datang. Tutup pesanan ini, atau perbarui jawaban principal bila tetap dikirim.</MessageStrip>}
                    {beda.length > 0 && <MessageStrip tone="warn" title="Ada yang berbeda dengan pesanan."><ul style={POLOS}>{beda.map((x) => <li key={x}>{SELISIH[x].label}. Diselesaikan {SELISIH[x].pihak}.</li>)}</ul></MessageStrip>}
                    <div className="fi-btnrow">{bisa && <Button variant={p.keadaan === "menunggu" ? "primary" : "secondary"} onClick={() => setJawab(true)}>{p.konfirmasi ? "Perbarui jawaban principal" : "Catat jawaban principal"}</Button>}
                        {bisa && <Button onClick={() => setAksi({ jenis: "tutup" })}>{masihDitunggu(p.keadaan) ? "Tutup pesanan" : beda.length ? "Tandai selisih selesai" : "Tutup pesanan"}</Button>}<Button variant="tertiary" onClick={unduh}>Unduh Excel</Button></div>
                </div>
                <ResponsiveTable title="Barang" count={d.baris.length} rows={d.baris} rowKey={(b) => String(b.baris)} status="siap"
                    columns={[{ key: "nama", header: "Barang", cell: (b) => <NamaBarang b={b} /> }, { key: "dipesan", header: "Dipesan", align: "end", cell: (b) => b.dipesan }, { key: "sanggup", header: "Disanggupi", align: "end", cell: (b) => b.dikonfirmasi ?? "-" }, { key: "lpb", header: "Datang (LPB)", align: "end", cell: (b) => <Datang b={b} /> },
                        ...(hak.harga ? [{ key: "harga", header: "Harga", align: "end" as const, cell: (b: BarisRinci) => <HargaBaris b={b} /> }] : []), { key: "sisa", header: "Sisa", align: "end", cell: (b) => <Sisa b={b} bisa={bisa} onBatal={() => setAksi({ jenis: "sisa", b })} /> }]}
                    mobileItem={(b) => <div className="grid gap-1"><ListItem doc={b.itemNo ?? "Belum punya kode"} title={b.ganti ? `${b.nama}, diganti ${b.ganti.nama}` : b.nama} amount={b.dipesan} meta={[b.alasan && `saran ${b.saran} (${b.alasan})`, b.dikonfirmasi && `disanggupi ${b.dikonfirmasi}`, b.lpb && `datang ${b.lpb}`, b.gudang && `dihitung gudang ${b.gudang}`, b.lebih && `lebih ${b.lebih}`].filter(Boolean).join(", ") || "belum datang"} /><div style={{ padding: "0 12px 8px" }}>{hak.harga && <HargaBaris b={b} />}<Sisa b={b} bisa={bisa} onBatal={() => setAksi({ jenis: "sisa", b })} /></div></div>}
                    empty={{ title: "Tidak ada barang" }} />
            </Section>
            <Section title="LPB untuk pesanan ini" subtitle="Dipasangkan otomatis menurut barang dan tanggalnya">
                {d.lpb.length === 0 ? <EmptyState title="Belum ada LPB" message="LPB muncul di sini otomatis sesudah dibuat di Accurate." /> : <ul style={POLOS}>{d.lpb.map((l) => <li key={l.lpbId} style={{ ...GARIS, padding: "10px 12px" }} className="grid gap-1">
                    <span><b>{l.nomor}</b>, {tanggalWita(l.tanggal)}, {l.barang} barang. {KETERANGAN[l.gudang]}</span>
                    {hak.catat && <span className="fi-btnrow"><Button variant="tertiary" onClick={() => setAksi({ jenis: "lepas", lpbId: l.lpbId, nomor: l.nomor })}>Bukan dari pesanan ini</Button>{l.ditentukan && <Button variant="tertiary" onClick={() => setAksi({ jenis: "otomatis", lpbId: l.lpbId, nomor: l.nomor })}>Pasangkan otomatis lagi</Button>}</span>}</li>)}</ul>}
                {d.lain.length > 0 && <div className="fi-sect-in"><h3 className="fi-label">Datang di LPB yang sama, tetapi tidak dipesan</h3><DaftarNilai label="Barang yang tidak dipesan" items={d.lain.map((l, i) => ({ key: String(i), nama: l.nama, ket: `${l.itemNo}, ${l.nomor}`, nilai: l.jumlah }))} /></div>}
                {d.nilai && d.nilai.sesuai + d.nilai.periksa > 0 && <div className="fi-sect-in"><KeyValues items={[["Nilai LPB yang sesuai pesanan", rupiah(d.nilai.sesuai)], ["Nilai LPB yang perlu diperiksa sebelum dibayar", rupiah(d.nilai.periksa)]]} /></div>}
                {bisa && d.calon.length > 0 && <div className="fi-sect-in"><details><summary className="fi-link">LPB lain yang mungkin untuk pesanan ini ({d.calon.length})</summary><ul style={POLOS}>{d.calon.map((c) => <li key={c.lpbId} style={GARIS} className="grid gap-1"><span><b>{c.nomor}</b>, {tanggalWita(c.tanggal)}, {c.sama} dari {c.barang} barang ada di pesanan ini</span><span><Button variant="tertiary" onClick={() => setAksi({ jenis: "pasang", lpbId: c.lpbId, nomor: c.nomor })}>Pasangkan</Button></span></li>)}</ul></details></div>}
            </Section>
            {aksi?.jenis === "sisa" && <BatalSisa b={aksi.b} p={p} jaga={jaga} onTutup={() => setAksi(null)} onJadi={() => selesai(`Sisa ${aksi.b.nama} dibatalkan.`)} />}
            {aksi?.jenis === "tutup" && <Tutup p={p} sisa={d.baris.some((b) => b.sisaN > 0)} jaga={jaga} onTutup={() => setAksi(null)} onJadi={() => selesai(`Pesanan ${p.nomor} ditutup.`)} />}
            {aksi && aksi.jenis !== "sisa" && aksi.jenis !== "tutup" && <ConfirmDialog open onClose={() => setAksi(null)} {...LPB[aksi.jenis](aksi.nomor)} onConfirm={async () => { await tindak("lpb", { lpbId: aksi.lpbId, pesananId: aksi.jenis === "pasang" ? id : "", otomatis: aksi.jenis === "otomatis" }); selesai(`${aksi.nomor} diperbarui.`); }} />}
        </div>
    );
}
const KETERANGAN: Record<LpbRinci["gudang"], string> = { cocok: "Sudah dihitung gudang.", beda: "Hitungan gudang berbeda.", belum: "Belum dicatat gudang." };
const LPB = {
    lepas: (n: string) => ({ title: `${n} bukan dari pesanan ini?`, description: "LPB ini tidak lagi dihitung untuk pesanan mana pun, sampai dipasangkan lagi.", confirmLabel: "Lepaskan" }),
    pasang: (n: string) => ({ title: `Pasangkan ${n} ke pesanan ini?`, description: "Seluruh barang di LPB ini dihitung untuk pesanan ini. Datanya di Accurate tidak berubah.", confirmLabel: "Pasangkan" }),
    otomatis: (n: string) => ({ title: `Pasangkan ${n} otomatis lagi?`, description: "LPB ini dipasangkan ke pesanan terlama yang masih menunggu barangnya.", confirmLabel: "Pasangkan otomatis" }),
};
const NamaBarang = ({ b }: { b: BarisRinci }) => <><span>{b.nama} <span className="fi-kode">{b.itemNo ?? "belum punya kode"}</span></span>{b.ganti && <span className="fi-small" style={{ display: "block" }}>Diganti {b.ganti.nama} <span className="fi-kode">{b.ganti.no}</span></span>}{b.alasan && <span className="fi-small fi-muted" style={{ display: "block" }}>Saran {b.saran}. {b.alasan}</span>}</>;
const Datang = ({ b }: { b: BarisRinci }) => <span className="grid">{b.lpb || "-"}{b.bonus && <span className="fi-small fi-muted">termasuk bonus {b.bonus}</span>}{b.lebih && <span className="fi-small" style={{ color: "var(--neg)" }}>lebih {b.lebih}</span>}{b.gudang && <span className="fi-small fi-muted">dihitung gudang {b.gudang}</span>}</span>;
const Sisa = ({ b, bisa, onBatal }: { b: BarisRinci; bisa: boolean; onBatal: () => void }) => <span className="grid" style={{ justifyItems: "end" }}>{b.sisa || (b.lpb ? "Lengkap" : "-")}{b.dibatalkan && <span className="fi-small fi-muted">dibatalkan {b.dibatalkan}</span>}{bisa && b.sisaN > 0 && <button type="button" className="fi-link" aria-label={`Batalkan sisa ${b.nama}`} onClick={onBatal}>Batalkan</button>}</span>;
/** Per satuan terbesar, supaya bisa dibandingkan dengan daftar harga principal. */
function HargaBaris({ b }: { b: BarisRinci }) {
    const s = satuanBesar(b.rasio), t = (n: number) => rupiah(n * s.isi);
    if (b.harga === null && b.hargaLpb === null) return <>-</>;
    return <span className="grid">{b.harga !== null ? `${t(b.harga)}${s.nama ? ` per ${s.nama}` : ""}` : "Tidak dicatat"}{b.hargaLpb !== null && <span className="fi-small" style={b.hargaNaik ? { color: "var(--neg)" } : undefined}>LPB {t(b.hargaLpb)}</span>}</span>;
}

function BatalSisa({ b, p, jaga, onTutup, onJadi }: { b: BarisRinci; p: RinciPesanan["p"]; jaga: Jaga; onTutup: () => void; onJadi: () => void }) {
    const semula = isiJumlah(b.sisaN, b.rasio), [isi, setIsi] = useState<IsiJumlah>(semula), [alasan, setAlasan] = useState(""), n = totalJumlah(isi, b.rasio);
    return <DialogIsian jaga={jaga} terisi={Boolean(alasan) || JSON.stringify(isi) !== JSON.stringify(semula)} open onClose={onTutup} title={`Batalkan sisa ${b.nama}?`} description={`Sisanya ${b.sisa}. Yang dibatalkan tidak lagi dihitung dalam perjalanan. Bila PO-nya sudah ada di Accurate, tutup juga di sana.`} confirmLabel="Batalkan sisa" cancelLabel="Kembali" tone="negative" confirmDisabled={!n ? "Isi jumlahnya" : n > b.sisaN ? "Melebihi sisa yang belum datang" : alasan.trim().length < 5 ? "Tulis alasannya, minimal 5 huruf" : undefined}
        onConfirm={async () => { await tindak("batal_sisa", { id: p.id, versi: p.versi, baris: b.baris, jumlah: n, alasan }); onJadi(); }}>
        <JumlahSatuan label="Jumlah yang dibatalkan" rasio={b.rasio} isi={isi} onUbah={setIsi} required />
        <FormField label="Alasan" required>{(a) => <input {...a} className="fi-input" maxLength={300} value={alasan} onChange={(e) => setAlasan(e.target.value)} />}</FormField>
    </DialogIsian>;
}
function Tutup({ p, sisa, jaga, onTutup, onJadi }: { p: RinciPesanan["p"]; sisa: boolean; jaga: Jaga; onTutup: () => void; onJadi: () => void }) {
    const [alasan, setAlasan] = useState("");
    return <DialogIsian jaga={jaga} terisi={Boolean(alasan)} open onClose={onTutup} title={`Tutup pesanan ${p.nomor}?`} description={`${sisa ? "Sisa yang belum datang tidak lagi ditunggu. " : ""}${sisa || p.keadaan === "nihil" ? "Bila PO-nya sudah ada di Accurate, tutup juga di sana. " : ""}Pesanan yang ditutup tidak bisa dibuka lagi.`} confirmLabel="Tutup pesanan" cancelLabel="Kembali" tone="negative" confirmDisabled={alasan.trim().length < 5 ? "Tulis alasannya, minimal 5 huruf" : undefined}
        onConfirm={async () => { await tindak("tutup", { id: p.id, versi: p.versi, alasan }); onJadi(); }}>
        <FormField label={selisihTerbuka(p).length ? "Penyelesaian selisihnya" : "Alasan"} required>{(a) => <input {...a} className="fi-input" maxLength={300} value={alasan} onChange={(e) => setAlasan(e.target.value)} />}</FormField>
    </DialogIsian>;
}

/** Yang disanggupi principal per barang (Q457, Q463). Yang tidak dikirim diisi 0. */
function FormJawaban({ d, jaga, onBatal, onJadi }: { d: RinciPesanan; jaga: Jaga; onBatal: () => void; onJadi: () => void }) {
    const { p } = d, semula = d.baris.map((b) => ({ isi: isiJumlah(b.harapN, b.rasio), ganti: b.ganti })), [baris, setBaris] = useState(semula), [janjiBaru, setJanji] = useState(p.janji ?? ""), [nomorLuar, setNomor] = useState(p.nomorLuar), [cari, setCari] = useState<number | null>(null), [sibuk, setSibuk] = useState(false), [salah, setSalah] = useState("");
    useIsian(jaga, JSON.stringify(baris) !== JSON.stringify(semula) || janjiBaru !== (p.janji ?? "") || nomorLuar !== p.nomorLuar);
    const jumlah = baris.map((x, i) => totalJumlah(x.isi, d.baris[i].rasio)), kosong = jumlah.findIndex((n) => n === null), kurang = kosong >= 0 ? `Isi jumlah ${d.baris[kosong].nama}, atau 0 bila tidak dikirim` : undefined;
    const ubah = (i: number, x: Partial<(typeof baris)[number]>) => setBaris((b) => b.map((y, j) => (j === i ? { ...y, ...x } : y)));
    async function simpan() {
        setSibuk(true); setSalah("");
        try { await tindak("konfirmasi", { id: p.id, versi: p.versi, janji: janjiBaru, nomorLuar, baris: baris.map((x, i) => ({ baris: d.baris[i].baris, dikonfirmasi: jumlah[i], ganti: x.ganti?.no ?? "" })) }); jaga.isian(false); onJadi(); } catch (e) { setSalah(pesan(e)); setSibuk(false); }
    }
    return (
        <Section title={`Jawaban principal untuk ${p.nomor}`} subtitle="Isi seluruh jumlah yang akan dikirim, termasuk yang sudah datang">
            <div className="fi-sect-in grid gap-3">
                <Isian><FormField label="Tanggal janji datang">{(a) => <input {...a} type="date" className="fi-input" min={p.tanggal} value={janjiBaru} onChange={(e) => setJanji(e.target.value)} />}</FormField>
                    <FormField label="Nomor dari principal">{(a) => <input {...a} className="fi-input" maxLength={80} value={nomorLuar} onChange={(e) => setNomor(e.target.value)} />}</FormField></Isian>
                <ul aria-label="Barang yang dijawab" style={POLOS}>{d.baris.map((b, i) => <li key={b.baris} className="grid gap-2" style={GARIS}>
                    <JumlahSatuan label={`${b.nama}, disanggupi`} rasio={b.rasio} isi={baris[i].isi} onUbah={(isi) => ubah(i, { isi })} help={`Dipesan ${tulisJumlah(b.dipesanN, b.rasio)}${b.dibatalkan ? `, sudah dibatalkan ${b.dibatalkan}` : ""}${b.lpb ? `, sudah datang ${b.lpb}` : ""}.`} required />
                    {cari === i ? <CariBarangBeli divisi={p.divisi} nilai={null} label="Barang penggantinya" onUbah={(x) => { if (x) { ubah(i, { ganti: { no: x.no, nama: x.nama } }); setCari(null); } }} />
                        : <span className="fi-btnrow">{baris[i].ganti ? <><span>Diganti <b>{baris[i].ganti!.nama}</b></span><Button variant="tertiary" onClick={() => ubah(i, { ganti: null })}>Tidak jadi diganti</Button></> : <Button variant="tertiary" onClick={() => setCari(i)}>Diganti barang lain</Button>}</span>}
                </li>)}</ul>
                {salah && <MessageStrip tone="neg" title="Belum tersimpan.">{salah}</MessageStrip>}
                <div className="fi-btnrow"><Button variant="primary" busy={sibuk} disabled={Boolean(kurang)} disabledReason={kurang} onClick={() => void simpan()}>Simpan jawaban</Button><Button variant="tertiary" onClick={onBatal}>Batal</Button></div>
            </div>
        </Section>
    );
}
