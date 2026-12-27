/*
 * Tujuan: Pemeriksaan, bagian Sampel dan mendadak (owner Q589-Q591): sampel transaksi beserta alasan terpilihnya, pemeriksaan mendadak yang lingkupnya baru terlihat pada harinya, dan daftar yang diisi langsung di tempat lewat ponsel.
 * Caller: ./Pemeriksaan. Dependensi: GET /api/pemeriksaan?bagian=jadwal|butir, POST sampel|jadwal|mulai|butir|tambah|akhiri, ./bersama. Main Functions: Jadwal (default), Daftar, RinciJadwal, FormSampel, FormJadwal, FormButir. Side Effects: HTTP, kamera.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import Pindai, { bisaPindai } from "@/app/(dashboard)/gudang/Pindai";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang, angka, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, KeyValues, ListItem, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { CARA_SAMPEL, CONTOH_MENDADAK, JENIS_PERIKSA, MAKS_SAMPEL, STATUS_PERIKSA, SUMBER_SAMPEL, type CaraSampel, type SumberSampel } from "@/lib/periksa/aturan";
import type { BarisButir, BarisJadwal, isiJadwal, rinciJadwal } from "@/lib/periksa/lihat";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import FormTemuan from "./FormTemuan";
import { IsianFoto, LihatFoto, PilihBagian, tindak, usePeriksa, type Dasar, type Foto, type Hak } from "./bersama";

type Isi = Awaited<ReturnType<typeof isiJadwal>> & { hak: Hak; hariIni: string };
type IsiRinci = NonNullable<Awaited<ReturnType<typeof rinciJadwal>>> & { hak: Hak; hariIni: string };
export default function Jadwal({ id, ...x }: Dasar & { id: string }) { return id ? <RinciJadwal key={id} id={id} {...x} /> : <Daftar {...x} />; }
const Status = ({ p }: { p: BarisJadwal }) => <StatusBadge tone={STATUS_PERIKSA[p.status].tone}>{STATUS_PERIKSA[p.status].label}</StatusBadge>;
const maju = (p: BarisJadwal) => (p.status === "rencana" ? `${angka(p.jumlah)} hal` : `${angka(p.jumlah - p.belum)} dari ${angka(p.jumlah)} diperiksa${p.tidak ? `, ${angka(p.tidak)} tidak sesuai` : ""}`);
function Daftar({ buka, kabar, jaga }: Dasar) {
    const [load, ulang] = usePeriksa<Isi>({ bagian: "jadwal" }), d = load.data, [di, setDi] = useState<"sampel" | "jadwal" | null>(null), { tampil, lagi } = useSebagian(d?.rows ?? [], "");
    if (!d) return <Tunggu load={load} ulang={ulang} label="Sampel dan pemeriksaan" />;
    const ke = (p: { id: string }) => buka({ bagian: "jadwal", id: p.id }), tombol = d.hak.catat ? <span className="fi-btnrow"><Button onClick={() => setDi("sampel")}>Ambil sampel</Button><Button onClick={() => setDi("jadwal")}>Jadwalkan pemeriksaan</Button></span> : undefined, tutup = () => setDi(null);
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Sampel dan pemeriksaan" />
            <Section title="Sampel dan pemeriksaan" subtitle={d.rows.length ? `${angka(d.rows.filter((p) => p.status === "berjalan").length)} sedang diperiksa` : undefined} actions={d.rows.length ? tombol : undefined}>
                {!d.rows.length ? <EmptyState title="Belum ada sampel atau pemeriksaan" message="Sampel diambil dari transaksi Accurate. Pemeriksaan mendadak baru terlihat orang lain pada harinya." action={tombol} /> : <>
                    <ResponsiveTable title="Sampel dan pemeriksaan" count={d.rows.length} rows={tampil} rowKey={(p) => p.id} empty={{ title: "Belum ada" }}
                        columns={[{ key: "judul", header: "Pemeriksaan", cell: (p) => <>{p.judul}<br /><span className="fi-small fi-muted">{p.lingkup}</span></> }, { key: "jenis", header: "Jenis", secondary: true, cell: (p) => JENIS_PERIKSA[p.jenis] }, { key: "jadwal", header: "Tanggal", cell: (p) => tanggalWita(p.jadwal) }, { key: "maju", header: "Hasil", secondary: true, cell: maju }, { key: "status", header: "Status", cell: (p) => <Status p={p} /> }, { key: "aksi", header: "Tindakan", cell: (p) => <Button variant="tertiary" aria-label={`Buka ${p.judul}`} onClick={() => ke(p)}>Buka</Button> }]}
                        mobileItem={(p) => <ListItem nama={p.judul} amount={tanggalWita(p.jadwal)} title={p.lingkup} meta={`${JENIS_PERIKSA[p.jenis]}, ${maju(p)}`} badge={<Status p={p} />} onClick={() => ke(p)} />} />
                    {lagi}</>}
            </Section>
            {di === "sampel" && <FormSampel d={d} jaga={jaga} onTutup={tutup} onJadi={(id, n) => { tutup(); ke({ id }); kabar(`${angka(n)} transaksi terpilih.`); }} />}
            {di === "jadwal" && <FormJadwal d={d} jaga={jaga} onTutup={tutup} onJadi={() => { tutup(); ulang(); kabar("Pemeriksaan dijadwalkan."); }} />}
        </div>
    );
}
type Dialog = { d: Isi; jaga: Dasar["jaga"]; onTutup: () => void };
const cacah = (s: string) => (!s.trim() ? 0 : /^\d+$/.test(s.trim()) ? Number(s) : Number.NaN);
function FormSampel({ d, jaga, onTutup, onJadi }: Dialog & { onJadi: (id: string, n: number) => void }) {
    const semula = { judul: "", sumber: "faktur" as SumberSampel, dari: "", sampai: d.hariIni, divisi: "" }, [f, setF] = useState(semula), [n, setN] = useState<Record<CaraSampel, string>>({ besar: "5", perlu: "5", belum: "10", acak: "" }), [id] = useState(() => crypto.randomUUID());
    const jumlah = Object.fromEntries(Object.entries(n).map(([k, v]) => [k, cacah(v)])), total = Object.values(jumlah).reduce((s, x) => s + x, 0), judul = f.judul.trim() || `Sampel ${SUMBER_SAMPEL[f.sumber].toLowerCase()}`;
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title="Ambil sampel transaksi" description="Dipilih dari transaksi Accurate. Alasan terpilihnya tertulis di tiap baris." facts={[["Jumlah sampel", Number.isNaN(total) ? "-" : angka(total)]]} confirmLabel="Ambil sampel"
            confirmDisabled={!f.dari || !f.sampai ? "Pilih rentang tanggalnya" : f.sampai < f.dari || f.sampai > d.hariIni ? "Rentang tanggal sampai hari ini" : Number.isNaN(total) || total < 1 || total > MAKS_SAMPEL ? `Jumlah sampel 1 sampai ${MAKS_SAMPEL}` : undefined}
            onConfirm={async () => { const r = await tindak("sampel", { id, ...f, judul, jumlah }); onJadi(id, Number(r.terpilih ?? total)); }}>
            <Isian>
                <FormField label="Transaksi" required>{(a) => <select {...a} className="fi-input" value={f.sumber} onChange={(e) => setF({ ...f, sumber: e.target.value as SumberSampel })}>{Object.entries(SUMBER_SAMPEL).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select>}</FormField>
                <FormField label="Divisi">{(a) => <select {...a} className="fi-input" value={f.divisi} onChange={(e) => setF({ ...f, divisi: e.target.value })}><option value="">Semua divisi</option>{d.divisi.map((x) => <option key={x}>{x}</option>)}</select>}</FormField>
                <FormField label="Dari tanggal" required>{(a) => <input {...a} type="date" max={d.hariIni} className="fi-input" value={f.dari} onChange={(e) => setF({ ...f, dari: e.target.value })} />}</FormField>
                <FormField label="Sampai tanggal" required>{(a) => <input {...a} type="date" max={d.hariIni} className="fi-input" value={f.sampai} onChange={(e) => setF({ ...f, sampai: e.target.value })} />}</FormField>
                {(Object.keys(CARA_SAMPEL) as CaraSampel[]).map((c) => <FormField key={c} label={CARA_SAMPEL[c]} error={Number.isNaN(jumlah[c]) ? "Isi angka" : undefined}>{(a) => <input {...a} className="fi-input" inputMode="numeric" value={n[c]} onChange={(e) => setN({ ...n, [c]: e.target.value })} />}</FormField>)}
            </Isian>
            <FormField label="Judul" help={`Kosongkan untuk memakai "${judul}".`}>{(a) => <input {...a} className="fi-input" maxLength={160} value={f.judul} onChange={(e) => setF({ ...f, judul: e.target.value })} />}</FormField>
        </DialogIsian>
    );
}
function FormJadwal({ d, jaga, onTutup, onJadi }: Dialog & { onJadi: () => void }) {
    const semula = { jenis: "mendadak", judul: "", lingkup: "", bagian: "", jadwal: "", butir: "" }, [f, setF] = useState(semula), [id] = useState(() => crypto.randomUUID()), butir = [...new Set(f.butir.split("\n").map((x) => x.trim()).filter(Boolean))];
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title="Jadwalkan pemeriksaan" confirmLabel="Simpan jadwal"
            confirmDisabled={!f.judul.trim() ? "Tulis judulnya" : !f.lingkup.trim() ? "Tulis yang diperiksa" : !f.bagian ? "Pilih bagian yang diperiksa" : !f.jadwal || f.jadwal < d.hariIni ? "Pilih tanggal mulai hari ini" : !butir.length || butir.length > 100 ? "Isi 1 sampai 100 hal yang diperiksa" : undefined} onConfirm={async () => { await tindak("jadwal", { id, ...f, butir }); onJadi(); }}>
            <div className="fi-segs" role="group" aria-label="Jenis pemeriksaan">{(["mendadak", "rutin"] as const).map((j) => <button key={j} type="button" aria-pressed={f.jenis === j} onClick={() => setF({ ...f, jenis: j })}>{JENIS_PERIKSA[j]}</button>)}</div>
            {f.jenis === "mendadak" && <p className="fi-small fi-muted" style={{ margin: 0 }}>Hanya pemeriksa yang melihatnya sampai pemeriksaan dimulai.</p>}
            <FormField label="Judul" required>{(a) => <input {...a} list={`${id}-contoh`} autoComplete="off" className="fi-input" maxLength={160} value={f.judul} onChange={(e) => setF({ ...f, judul: e.target.value })} />}</FormField>
            <datalist id={`${id}-contoh`}>{CONTOH_MENDADAK.map((x) => <option key={x} value={x} />)}</datalist>
            <IsianPanjang label="Yang diperiksa" required help="Tempat, orang, atau dokumen yang termasuk." nilai={f.lingkup} onUbah={(lingkup) => setF({ ...f, lingkup })} />
            <Isian><PilihBagian label="Bagian yang diperiksa" nilai={f.bagian} onUbah={(bagian) => setF({ ...f, bagian })} /><FormField label="Tanggal" required>{(a) => <input {...a} type="date" min={d.hariIni} className="fi-input" value={f.jadwal} onChange={(e) => setF({ ...f, jadwal: e.target.value })} />}</FormField></Isian>
            <IsianPanjang label="Daftar yang diperiksa" required help="Satu hal tiap baris. Bisa ditambah waktu memeriksa." baris={5} maks={16000} nilai={f.butir} onUbah={(x) => setF({ ...f, butir: x })} />
        </DialogIsian>
    );
}
type DialogRinci = { jenis: "butir"; b: BarisButir; hasil: "sesuai" | "tidak" } | { jenis: "temuan"; b: BarisButir } | { jenis: "tambah" | "selesai" | "batal" | "mulai" };
function RinciJadwal({ id, buka, kabar, jaga }: Dasar & { id: string }) {
    const [load, muat] = usePeriksa<IsiRinci>({ bagian: "butir", id }), d = load.data, [di, setDi] = useState<DialogRinci | null>(null), [ringkasan, setRingkasan] = useState(""), [hanya, setHanya] = useState(false), rows = (d?.butir ?? []).filter((b) => !hanya || b.hasil === "belum"), { tampil, lagi } = useSebagian(rows, String(hanya)), kembali = <Button onClick={() => buka({ bagian: "jadwal" })}>Kembali ke semua pemeriksaan</Button>;
    if (!d) return <div className="grid gap-4"><span className="fi-btnrow">{kembali}</span><Tunggu load={load} ulang={muat} label="Pemeriksaan" /></div>;
    const p = d.jadwal, isi = d.hak.catat && p.status === "berjalan", tutup = () => setDi(null), selesai = (x: string) => { tutup(); muat(); kabar(x); }, belumHari = p.jadwal > d.hariIni;
    return (
        <div className="grid gap-4">
            <span className="fi-btnrow">{kembali}</span>
            <Tunggu load={load} ulang={muat} label="Pemeriksaan" />
            <Section title={p.judul} subtitle={JENIS_PERIKSA[p.jenis]} actions={<Status p={p} />}><div className="fi-sect-in">
                <KeyValues align="start" items={[["Yang diperiksa", p.lingkup], ["Bagian", p.bagian], ["Tanggal", tanggalWita(p.jadwal)], ["Dibuat", p.dibuat], ["Hasil", maju(p)], ...(p.ringkasan ? [[p.status === "batal" ? "Alasan dibatalkan" : "Ringkasan", `${p.ringkasan} (${p.selesai})`] as [string, string]] : [])]} />
                {d.hak.catat && (p.status === "rencana" || p.status === "berjalan") && <span className="fi-btnrow">
                    {p.status === "rencana" && <Button variant="primary" disabled={belumHari} disabledReason={belumHari ? "Belum tanggalnya" : undefined} onClick={() => setDi({ jenis: "mulai" })}>Mulai memeriksa</Button>}
                    {isi && <><Button variant="primary" disabled={p.belum > 0} disabledReason={p.belum ? `${angka(p.belum)} belum diperiksa` : undefined} onClick={() => setDi({ jenis: "selesai" })}>Selesaikan</Button><Button onClick={() => setDi({ jenis: "tambah" })}>Tambah yang diperiksa</Button></>}
                    <Button variant="tertiary" onClick={() => setDi({ jenis: "batal" })}>Batalkan</Button>
                </span>}
                {p.status === "rencana" && belumHari && <p className="fi-small fi-muted" style={{ margin: 0 }}>Bisa dimulai {tanggalWita(p.jadwal)}.</p>}
            </div></Section>
            <Section title="Daftar yang diperiksa" subtitle={maju(p)} actions={p.belum > 0 && p.belum < p.jumlah ? <Button variant="tertiary" onClick={() => setHanya(!hanya)}>{hanya ? "Tampilkan semua" : "Hanya yang belum"}</Button> : undefined}>
                <ul style={POLOS}>{tampil.map((b) => (
                    <Baris key={b.id} judul={b.rujukan} ket={[b.keterangan, b.nilai !== null && uang(b.nilai), b.alasan !== "Daftar pemeriksaan" && b.alasan].filter(Boolean).join(". ")} lencana={b.hasil === "belum" ? <StatusBadge tone="neu">Belum diperiksa</StatusBadge> : b.hasil === "sesuai" ? <StatusBadge tone="pos">Sesuai</StatusBadge> : <StatusBadge tone="neg">Tidak sesuai</StatusBadge>}>
                        {b.oleh && <p className="fi-small" style={{ margin: 0, overflowWrap: "anywhere" }}>{b.catatan}{b.catatan && " "}<span className="fi-muted">({b.oleh}, {waktuWita(b.pada)})</span></p>}
                        {b.foto && <LihatFoto file={b.foto} alt={`Foto bukti ${b.rujukan}`} />}
                        <span className="fi-btnrow">
                            {isi && (b.hasil === "belum" ? <><Sesuai b={b} onJadi={() => selesai(`${b.rujukan} sesuai.`)} /><Button onClick={() => setDi({ jenis: "butir", b, hasil: "tidak" })}>Tidak sesuai</Button></> : <Button variant="tertiary" onClick={() => setDi({ jenis: "butir", b, hasil: b.hasil as "sesuai" | "tidak" })}>Ubah hasil</Button>)}
                            {d.hak.catat && b.hasil === "tidak" && !b.temuan && <Button onClick={() => setDi({ jenis: "temuan", b })}>Jadikan temuan</Button>}
                            {p.jenis === "sampel" && <Button variant="tertiary" aria-label={`Telusuri ${b.rujukan}`} onClick={() => buka({ bagian: "telusuri", q: b.rujukan })}>Telusuri</Button>}
                        </span>
                        {b.temuan && <p className="fi-small fi-muted" style={{ margin: 0 }}>Masuk temuan {b.temuan}</p>}
                    </Baris>))}</ul>
                {lagi}
            </Section>
            {di?.jenis === "butir" && <FormButir b={di.b} awal={di.hasil} jaga={jaga} onTutup={tutup} onJadi={() => selesai(`Hasil ${di.b.rujukan} tersimpan.`)} />}
            {di?.jenis === "temuan" && <FormTemuan jaga={jaga} awal={{ judul: `${di.b.rujukan} tidak sesuai`, uraian: di.b.catatan, bagian: p.jenis === "sampel" ? "" : p.bagian, terkait: p.jenis === "sampel" ? [di.b.rujukan] : [], transaksi: di.b.nilai }} tambahan={{ butirId: di.b.id }} onTutup={tutup} onJadi={(n) => selesai(`Temuan ${n} dibuat.`)} />}
            {di?.jenis === "tambah" && <FormTambah id={id} jaga={jaga} onTutup={tutup} onJadi={(x) => selesai(`${x} ditambahkan.`)} />}
            {di?.jenis === "mulai" && <ConfirmDialog open onClose={tutup} title="Mulai memeriksa sekarang?" description="Sesudah dimulai, pemeriksaan ini terlihat oleh semua yang boleh membuka Pemeriksaan." confirmLabel="Mulai" onConfirm={async () => { await tindak("mulai", { id }); selesai("Pemeriksaan dimulai."); }} />}
            {(di?.jenis === "selesai" || di?.jenis === "batal") && <DialogIsian jaga={jaga} terisi={Boolean(ringkasan)} open onClose={() => { tutup(); setRingkasan(""); }} title={di.jenis === "batal" ? "Batalkan pemeriksaan ini?" : "Selesaikan pemeriksaan ini?"} description={di.jenis === "batal" ? "Yang sudah diisi tetap tersimpan." : maju(p)} confirmLabel={di.jenis === "batal" ? "Batalkan pemeriksaan" : "Selesaikan"} cancelLabel="Kembali" tone={di.jenis === "batal" ? "negative" : "primary"} confirmDisabled={ringkasan.trim() ? undefined : di.jenis === "batal" ? "Tulis alasannya" : "Tulis ringkasannya"} onConfirm={async () => { await tindak("akhiri", { id, batal: di.jenis === "batal", ringkasan }); setRingkasan(""); selesai(di.jenis === "batal" ? "Pemeriksaan dibatalkan." : "Pemeriksaan selesai."); }}><IsianPanjang label={di.jenis === "batal" ? "Alasan membatalkan" : "Ringkasan hasil"} required baris={4} maks={2000} nilai={ringkasan} onUbah={setRingkasan} /></DialogIsian>}
        </div>
    );
}
function Sesuai({ b, onJadi }: { b: BarisButir; onJadi: () => void }) {
    const [sibuk, setSibuk] = useState(false), [salah, setSalah] = useState("");
    return <><Button busy={sibuk} onClick={async () => { setSibuk(true); setSalah(""); try { await tindak("butir", { id: b.id, hasil: "sesuai", catatan: "", semula: b.hasil }); onJadi(); } catch (e) { setSalah(e instanceof Error ? e.message : "Belum tersimpan. Coba lagi."); } setSibuk(false); }}>Sesuai</Button>{salah && <span className="fi-msg" role="alert">{salah}</span>}</>;
}
function FormButir({ b, awal, jaga, onTutup, onJadi }: { b: BarisButir; awal: "sesuai" | "tidak"; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: () => void }) {
    const [hasil, setHasil] = useState(awal), [catatan, setCatatan] = useState(b.catatan), [foto, setFoto] = useState<Foto>(null);
    return (
        <DialogIsian jaga={jaga} terisi={catatan !== b.catatan || foto !== null} open onClose={onTutup} title={`Hasil ${b.rujukan}`} description={b.keterangan || undefined} confirmLabel="Simpan hasil" confirmDisabled={hasil === "tidak" && !catatan.trim() ? "Tulis apa yang tidak sesuai" : undefined} onConfirm={async () => { await tindak("butir", { id: b.id, hasil, catatan, semula: b.hasil }, foto); onJadi(); }}>
            <div className="fi-segs" role="group" aria-label="Hasil">{([["sesuai", "Sesuai"], ["tidak", "Tidak sesuai"]] as const).map(([k, n]) => <button key={k} type="button" aria-pressed={hasil === k} onClick={() => setHasil(k)}>{n}</button>)}</div>
            <IsianPanjang label={hasil === "tidak" ? "Yang tidak sesuai" : "Catatan"} required={hasil === "tidak"} baris={3} maks={1000} nilai={catatan} onUbah={setCatatan} />
            {b.foto && !foto && <p className="fi-small fi-muted" style={{ margin: 0 }}>Foto yang sudah ada tetap dipakai bila tidak diganti.</p>}
            <IsianFoto foto={foto} onFoto={setFoto} judul={b.rujukan} />
        </DialogIsian>
    );
}
function FormTambah({ id, jaga, onTutup, onJadi }: { id: string; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: (rujukan: string) => void }) {
    const [f, setF] = useState({ rujukan: "", keterangan: "" }), [pindai, setPindai] = useState(false);
    return (
        <>
            <DialogIsian jaga={jaga} terisi={Boolean(f.rujukan || f.keterangan)} open={!pindai} onClose={onTutup} title="Tambah yang diperiksa" confirmLabel="Tambah" confirmDisabled={f.rujukan.trim() ? undefined : "Isi nomor, barcode, atau namanya"} onConfirm={async () => { await tindak("tambah", { id, ...f }); onJadi(f.rujukan.trim()); }}>
                <FormField label="Nomor dokumen, barcode, atau nama" required>{(a) => <input {...a} className="fi-input" autoComplete="off" maxLength={160} value={f.rujukan} onChange={(e) => setF({ ...f, rujukan: e.target.value })} />}</FormField>
                {bisaPindai() && <span className="fi-btnrow"><Button onClick={() => setPindai(true)}>Pindai barcode</Button></span>}
                <FormField label="Keterangan">{(a) => <input {...a} className="fi-input" maxLength={300} value={f.keterangan} onChange={(e) => setF({ ...f, keterangan: e.target.value })} />}</FormField>
            </DialogIsian>
            {pindai && <Pindai onKode={(kode) => { setF((x) => ({ ...x, rujukan: kode })); setPindai(false); }} onTutup={() => setPindai(false)} />}
        </>
    );
}
